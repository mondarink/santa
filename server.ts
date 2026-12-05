import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AdminStateResponse,
  BroadcastAudience,
  DistrictPublicSummary,
  GiftStatus,
  MarketplaceType,
  MessengerChannel,
  NeighborLookupResponse,
  PublicStatsResponse,
} from './src/types.ts';
import {
  ALL_HOUSES,
  AUTO_EXCLUDE_DEADLINE_LABEL,
  DISTRICT_IDS,
  type DistrictId,
  findHouseById,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHousesByDistrict,
  getHouseName,
  getMaxEntrances,
  isAllowedPvzForMarketplace,
  isValidBuildingForDistrict,
  normalizeDistrictId,
  ORDER_DEADLINE_LABEL,
} from './src/lib/houses.ts';
import {
  createLinkToken,
  createPinCode,
  DB_ENGINE,
  deleteAffiliateOffer,
  deleteParticipantById,
  getActiveAffiliateOffers,
  getAllAffiliateOffers,
  getAllParticipants,
  getBroadcasts,
  getNotificationsCount,
  getNotificationsForParticipant,
  getParticipantRowById,
  getParticipantRowByNick,
  getSettings,
  incrementAffiliateOfferClick,
  initDatabase,
  insertBroadcast,
  insertParticipant,
  type ParticipantRow,
  reportIssueById,
  resetToDemoDataset,
  saveSettings,
  updatePairingAssignments,
  updateParticipantGiftStatus,
  updatePreferredMessenger,
  upsertAffiliateOffer,
  wipeAllData,
  wipeDistrictData,
} from './server/db.ts';
import {
  formatGiftStatusRussian,
  formatMarketplaceLabel,
  getEffectiveMaxBotUsername,
  isMaxEnabled,
  isTelegramEnabled,
  notifyParticipant,
  processConfirmPickedUp,
  processRecipientBadCode,
  processRecipientChooseDay,
  processSantaArrivedPvz,
  processSantaOrdered,
  processSantaSendCode,
  sendMaxText,
  sendTelegramText,
  startMaxPolling,
  startPickupDayReminderLoop,
  startTelegramPolling,
  TELEGRAM_BOT_USERNAME,
} from './server/messengers.ts';
import {
  excludeAndSpliceParticipant,
  runAutoExcludeSweep,
  startAutoExcludeLoop,
} from './server/automation.ts';
import {
  analyzeCatalogCoverage,
  formatRecommendationsForBot,
  matchGiftOffersForRecipient,
  matchGiftOffersWithDiagnostics,
  parseQuickOfferText,
} from './server/gifts.ts';
import {
  fetchTakprodamCommissionSummary,
  fetchTakprodamSources,
  getConfiguredSourceId,
  getTakprodamSubid,
  isTakprodamConfigured,
  resolveApprovedSourceId,
  startTakprodamAutoSyncLoop,
  syncTakprodamCatalog,
} from './server/takprodam.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD?.trim() || 'mandarin2026';
const USING_DEFAULT_PASSWORD = !process.env.ADMIN_PASSWORD?.trim();
const activeAdminTokens = new Set<string>();

function safePasswordEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function normalizeNick(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

function getShortHouseLabel(building: number): string {
  const district = normalizeDistrictId(undefined, building);
  if (district === 'svetly') {
    return getHouseName(building).replace(/^Подзолкова\s+/i, '').trim() || `дом ${building}`;
  }
  return getHouseName(building) || `дом ${building}`;
}

async function resolveUniqueNick(
  rawNick: string,
  building: number,
): Promise<{ nick: string; adjusted: boolean }> {
  const base = normalizeNick(rawNick);
  if (!(await getParticipantRowByNick(base))) {
    return { nick: base, adjusted: false };
  }
  const shortHouse = getShortHouseLabel(building);
  const withHouse = `${base} (${shortHouse})`;
  if (!(await getParticipantRowByNick(withHouse))) {
    return { nick: withHouse, adjusted: true };
  }
  for (let i = 2; i <= 99; i += 1) {
    const candidate = `${base} (${shortHouse} #${i})`;
    if (!(await getParticipantRowByNick(candidate))) {
      return { nick: candidate, adjusted: true };
    }
  }
  return { nick: `${base} (${Date.now().toString().slice(-4)})`, adjusted: true };
}

async function findParticipantByNickOrBaseAndPin(
  rawNick: string,
  pinCode: string,
): Promise<ParticipantRow | null> {
  const cleanNick = normalizeNick(rawNick);
  const cleanPin = pinCode.trim();
  const exact = await getParticipantRowByNick(cleanNick);
  if (exact && exact.pin_code === cleanPin) {
    return exact;
  }
  const all = await getAllParticipants();
  const lowerPrefix = `${cleanNick.toLowerCase()} (`;
  const matched = all.find(
    (p) => p.pinCode === cleanPin && p.nick.toLowerCase().startsWith(lowerPrefix),
  );
  if (matched) {
    return (await getParticipantRowById(matched.id)) ?? null;
  }
  return null;
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map(fn));
    results.push(...chunkResults);
  }
  return results;
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

async function resolveRecipientRowForSanta(
  row: ParticipantRow,
): Promise<ParticipantRow | undefined> {
  if (row.assigned_recipient_id) {
    const rec = await getParticipantRowById(row.assigned_recipient_id);
    if (rec) return rec;
  }
  if (row.is_reserve_santa) {
    const all = await getAllParticipants();
    const covered = all.find((p) => p.coveredByReserveId === row.id);
    if (covered) {
      return getParticipantRowById(covered.id);
    }
  }
  return undefined;
}

async function authenticateResident(
  req: express.Request,
  res: express.Response,
): Promise<ParticipantRow | null> {
  const { nick, pinCode } = req.body ?? {};
  const cleanNick = normalizeNick(String(nick ?? ''));
  const cleanPin = String(pinCode ?? '').trim();

  if (!cleanNick || !cleanPin) {
    res.status(400).json({ error: 'Введите имя (или @ник) и 4 цифры PIN-кода.' });
    return null;
  }

  const row = await findParticipantByNickOrBaseAndPin(cleanNick, cleanPin);
  if (!row) {
    res.status(401).json({ error: 'Неверное имя или PIN-код.' });
    return null;
  }

  return row;
}

async function buildAdminState(): Promise<AdminStateResponse & { dbEngine: 'postgres' | 'sqlite' }> {
  return {
    settings: await getSettings(),
    participants: await getAllParticipants(),
    broadcasts: await getBroadcasts(),
    offers: await getAllAffiliateOffers(),
    notificationsCount: await getNotificationsCount(),
    telegramBotEnabled: isTelegramEnabled(),
    telegramBotUsername: TELEGRAM_BOT_USERNAME,
    maxBotEnabled: isMaxEnabled(),
    maxBotUsername: getEffectiveMaxBotUsername(),
    usingDefaultPassword: USING_DEFAULT_PASSWORD,
    dbEngine: DB_ENGINE,
    takprodamConfigured: isTakprodamConfigured(),
    takprodamSourceId: getConfiguredSourceId(),
    takprodamSubid: getTakprodamSubid(),
  };
}

async function buildPublicStats(): Promise<PublicStatsResponse> {
  const settings = await getSettings();
  const participants = await getAllParticipants();
  const main = participants.filter((p) => !p.isReserveSanta && !p.isExcluded);
  const reserve = participants.filter((p) => p.isReserveSanta);

  const districts = {} as Record<DistrictId, DistrictPublicSummary>;
  for (const d of DISTRICT_IDS) {
    const meta = getDistrictMeta(d);
    const dState = settings.districts?.[d] ?? {
      registrationOpen: d === 'svetly' ? settings.registrationOpen : true,
      pairedAt: d === 'svetly' ? settings.pairedAt : null,
      pvzAnnouncedAt: d === 'svetly' ? settings.pvzAnnouncedAt : null,
      autoExcludedAt: d === 'svetly' ? settings.autoExcludedAt : null,
    };
    districts[d] = {
      id: d,
      name: meta.name,
      shortName: meta.shortName,
      subtitle: meta.subtitle,
      buildingsCount: getHousesByDistrict(d).length,
      registrationOpen: dState.registrationOpen,
      pairedAt: dState.pairedAt,
      pvzAnnouncedAt: dState.pvzAnnouncedAt,
      totalMainParticipants: main.filter((p) => p.district === d).length,
    };
  }

  return {
    eventName: settings.eventName,
    chatSize: settings.chatSize,
    buildingsCount: ALL_HOUSES.length,
    budget: settings.budget,
    pickupLocation: settings.pickupLocation,
    pickupHours: settings.pickupHours,
    registrationOpen: settings.registrationOpen,
    pairedAt: settings.pairedAt,
    pvzAnnouncedAt: settings.pvzAnnouncedAt,
    totalMainParticipants: main.length,
    totalReserveSantas: reserve.length,
    districts,
    telegramBotUsername: TELEGRAM_BOT_USERNAME,
    telegramBotEnabled: isTelegramEnabled(),
    maxBotUsername: getEffectiveMaxBotUsername(),
    maxBotEnabled: isMaxEnabled(),
  };
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !activeAdminTokens.has(token)) {
    res.status(401).json({ error: 'Требуется вход администратора.' });
    return;
  }
  next();
}

async function startServer() {
  await initDatabase();

  const app = express();
  app.use(express.json({ limit: '4mb' }));

  if (isTelegramEnabled()) {
    startTelegramPolling();
  }
  if (isMaxEnabled()) {
    startMaxPolling();
  }
  startPickupDayReminderLoop();
  startAutoExcludeLoop();
  startTakprodamAutoSyncLoop();

  // ---- PUBLIC RESIDENT ENDPOINTS ----

  app.get('/api/public/stats', async (_req, res) => {
    res.json(await buildPublicStats());
  });

  app.post('/api/public/register', async (req, res) => {
    const settings = await getSettings();
    const {
      nick,
      district: rawDistrict,
      building,
      entrance,
      interests,
      wishes,
      isReserveSanta,
      preferredMessenger,
      consentGiven,
    } = req.body ?? {};

    const parsedBuilding = Number(building);
    const district = normalizeDistrictId(
      typeof rawDistrict === 'string' ? rawDistrict : undefined,
      Number.isFinite(parsedBuilding) ? parsedBuilding : undefined,
    );
    const districtOpen = settings.districts?.[district]?.registrationOpen ?? settings.registrationOpen;
    if (!districtOpen) {
      res.status(403).json({
        error: `Регистрация для района «${getDistrictMeta(district).shortName}» уже закрыта организатором.`,
      });
      return;
    }

    const cleanNick = normalizeNick(String(nick ?? ''));
    if (!cleanNick || cleanNick.length < 2) {
      res.status(400).json({ error: 'Укажите имя или @ник (минимум 2 символа).' });
      return;
    }
    if (!consentGiven) {
      res.status(400).json({
        error: 'Необходимо согласие на участие и удаление данных после раздачи.',
      });
      return;
    }

    if (
      building !== undefined &&
      building !== null &&
      !isValidBuildingForDistrict(parsedBuilding, district)
    ) {
      res.status(400).json({ error: 'Указанный дом не относится к выбранному району.' });
      return;
    }

    const districtHouses = getHousesByDistrict(district);
    const bld = isValidBuildingForDistrict(parsedBuilding, district)
      ? parsedBuilding
      : districtHouses[0].id;
    const maxEnt = getMaxEntrances(bld);
    const ent = Math.min(maxEnt, Math.max(1, Number(entrance) || 1));
    const messenger: MessengerChannel = preferredMessenger === 'max' ? 'max' : 'telegram';

    const resolved = await resolveUniqueNick(cleanNick, bld);
    const id = `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const pinCode = createPinCode();
    const linkToken = createLinkToken();
    const cleanInterests = String(interests ?? '').trim().slice(0, 280) || 'На усмотрение Санты';
    const cleanWishes =
      String(wishes ?? '').trim().slice(0, 280) || 'Любой приятный новогодний сюрприз';

    await insertParticipant({
      id,
      nick: resolved.nick,
      district,
      building: bld,
      entrance: ent,
      interests: cleanInterests,
      wishes: cleanWishes,
      isReserveSanta: Boolean(isReserveSanta),
      preferredMessenger: messenger,
      pinCode,
      linkToken,
      registeredAt: new Date().toISOString(),
      isDemo: false,
    });

    res.status(201).json({
      nick: resolved.nick,
      nameAdjusted: resolved.adjusted,
      district,
      pinCode,
      preferredMessenger: messenger,
      linkToken,
      telegramBotUsername: TELEGRAM_BOT_USERNAME,
      maxBotUsername: getEffectiveMaxBotUsername(),
      stats: await buildPublicStats(),
    });
  });

  app.post('/api/public/lookup', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    const settings = await getSettings();
    const recRow = await resolveRecipientRowForSanta(row);
    const notifications = await getNotificationsForParticipant(row.id);
    const myDistrict = normalizeDistrictId(row.district, Number(row.building));
    const dSettings = settings.districts?.[myDistrict];

    let recommendedGifts: NeighborLookupResponse['recommendedGifts'] = undefined;
    if (
      recRow &&
      !row.is_excluded &&
      (recRow.gift_status === 'pending' || recRow.gift_status === 'issue')
    ) {
      const activeOffers = await getActiveAffiliateOffers();
      const matched = matchGiftOffersForRecipient(
        { interests: recRow.interests, wishes: recRow.wishes },
        activeOffers,
        { limit: 3, affiliateSettings: settings.affiliate },
      );
      if (matched.length > 0) {
        recommendedGifts = matched;
      }
    }

    const payload: NeighborLookupResponse = {
      participant: {
        id: row.id,
        nick: row.nick,
        district: myDistrict,
        building: Number(row.building),
        entrance: Number(row.entrance),
        interests: row.interests,
        wishes: row.wishes,
        isReserveSanta: Boolean(row.is_reserve_santa),
        pinCode: row.pin_code,
        preferredMessenger: row.preferred_messenger === 'max' ? 'max' : 'telegram',
        linkToken: row.telegram_link_token,
        telegramConnected: Boolean(row.telegram_chat_id),
        maxConnected: Boolean(row.max_chat_id),
        giftStatus: row.gift_status as GiftStatus,
        orderMarketplace:
          row.order_marketplace === 'wb' || row.order_marketplace === 'ozon'
            ? row.order_marketplace
            : null,
        orderPvzAddress: row.order_pvz_address ?? null,
        pickupTargetDate: row.pickup_target_date ?? null,
        pickupDayLabel: row.pickup_day_label ?? null,
        pickupCodeText: row.pickup_code_text ?? null,
        pickupQrImage: row.pickup_qr_image ?? null,
        issueNote: row.issue_note,
        isExcluded: Boolean(row.is_excluded),
      },
      recipient: recRow
        ? {
            id: recRow.id,
            nick: recRow.nick,
            district: normalizeDistrictId(recRow.district, Number(recRow.building)),
            building: Number(recRow.building),
            entrance: Number(recRow.entrance),
            interests: recRow.interests,
            wishes: recRow.wishes,
            giftStatus: recRow.gift_status as GiftStatus,
            orderMarketplace:
              recRow.order_marketplace === 'wb' || recRow.order_marketplace === 'ozon'
                ? recRow.order_marketplace
                : null,
            orderPvzAddress: recRow.order_pvz_address ?? null,
            pickupTargetDate: recRow.pickup_target_date ?? null,
            pickupDayLabel: recRow.pickup_day_label ?? null,
            pickupCodeText: recRow.pickup_code_text ?? null,
            hasPickupQrImage: Boolean(recRow.pickup_qr_image),
          }
        : null,
      recommendedGifts,
      affiliateDisclosure: settings.affiliate?.disclosureNote,
      notifications,
      settings: {
        pickupLocation: settings.pickupLocation,
        pickupHours: settings.pickupHours,
        pairedAt: dSettings ? dSettings.pairedAt : settings.pairedAt,
        pvzAnnouncedAt: dSettings ? dSettings.pvzAnnouncedAt : settings.pvzAnnouncedAt,
        telegramBotUsername: TELEGRAM_BOT_USERNAME,
        telegramBotEnabled: isTelegramEnabled(),
        maxBotUsername: getEffectiveMaxBotUsername(),
        maxBotEnabled: isMaxEnabled(),
      },
    };

    res.json(payload);
  });

  app.post('/api/public/affiliate-click', async (req, res) => {
    const offerId = String(req.body?.offerId ?? '').trim().slice(0, 80);
    if (offerId && !offerId.startsWith('fallback-')) {
      try {
        await incrementAffiliateOfferClick(offerId);
      } catch (err) {
        console.warn('[AffiliateClick] Error incrementing click:', err);
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/public/remind-pin', async (req, res) => {
    const cleanNick = normalizeNick(String(req.body?.nick ?? ''));
    if (!cleanNick) {
      res.status(400).json({ error: 'Сначала введите ваше имя или @ник из заявки.' });
      return;
    }

    const row = await getParticipantRowByNick(cleanNick);
    if (!row) {
      res.status(404).json({
        error:
          'Заявка с таким именем не найдена, либо вы её не привязывали. Если забыли и имя, и PIN — напишите организатору @mondarink.',
      });
      return;
    }

    const pinText = `Напоминание от «Тайного Санты»:\nВаш PIN для входа на сайт santa.cuddle.su: ${row.pin_code} (имя в заявке: ${row.nick}).`;

    if (row.telegram_chat_id && isTelegramEnabled()) {
      const ok = await sendTelegramText(row.telegram_chat_id, pinText);
      if (ok) {
        res.json({ ok: true, message: 'Отправили ваш PIN в привязанный Telegram!' });
        return;
      }
    }

    if (row.max_chat_id && isMaxEnabled()) {
      const ok = await sendMaxText(row.max_chat_id, pinText, false);
      if (ok) {
        res.json({ ok: true, message: 'Отправили ваш PIN в привязанный MAX!' });
        return;
      }
    }

    res.status(400).json({
      error:
        'К этой заявке не был привязан бот Telegram или MAX — восстановить PIN автоматически нельзя. Напишите организатору @mondarink, он посмотрит ваш PIN.',
    });
  });

  app.post('/api/public/messenger-preference', async (req, res) => {
    const { nick, pinCode, preferredMessenger } = req.body ?? {};
    const row = await findParticipantByNickOrBaseAndPin(
      String(nick ?? ''),
      String(pinCode ?? ''),
    );
    if (!row) {
      res.status(401).json({ error: 'Неверное имя или PIN-код.' });
      return;
    }
    const messenger: MessengerChannel = preferredMessenger === 'max' ? 'max' : 'telegram';
    await updatePreferredMessenger(row.id, messenger);
    res.json({ ok: true, preferredMessenger: messenger });
  });

  app.post('/api/public/report-issue', async (req, res) => {
    const { nick, pinCode, issueNote } = req.body ?? {};
    const row = await findParticipantByNickOrBaseAndPin(
      String(nick ?? ''),
      String(pinCode ?? ''),
    );
    if (!row) {
      res.status(401).json({ error: 'Неверное имя или PIN-код.' });
      return;
    }

    const note =
      String(issueNote ?? '').trim().slice(0, 280) || 'Сосед сообщил: вопрос по заказу';
    await reportIssueById(row.id, note);

    await notifyParticipant({
      participantId: row.id,
      title: 'Обращение передано организатору',
      body: `Организатор @mondarink получил ваше сообщение («${note}») и поможет разобраться.`,
    });

    res.json({ ok: true });
  });

  // Step 3a: Santa ordered gift on WB or Ozon to marketplace-specific allowed PVZ
  app.post('/api/public/gift/ordered', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({
        error: 'Вы исключены из игры организатором, так как подарок не был заказан вовремя.',
      });
      return;
    }

    if (!row.telegram_chat_id && !row.max_chat_id) {
      res.status(400).json({ error: 'Сначала выполните Шаг 2 — подключите Telegram или MAX.' });
      return;
    }

    const marketplace = req.body?.marketplace;
    const pvzAddress = String(req.body?.pvzAddress ?? '').trim();
    if (marketplace !== 'wb' && marketplace !== 'ozon') {
      res.status(400).json({ error: 'Выберите маркетплейс: Wildberries или Ozon.' });
      return;
    }
    const rec = await resolveRecipientRowForSanta(row);
    const targetDistrict = normalizeDistrictId(
      rec?.district ?? row.district,
      Number(rec?.building ?? row.building),
    );
    if (!isAllowedPvzForMarketplace(marketplace, pvzAddress, targetDistrict)) {
      res.status(400).json({
        error:
          marketplace === 'wb'
            ? `Для Wildberries (${getDistrictMeta(targetDistrict).shortName}) доступны только ПВЗ: ${getDistrictPvzSummary('wb', targetDistrict)}.`
            : `Для Ozon (${getDistrictMeta(targetDistrict).shortName}) доступны ПВЗ: ${getDistrictPvzSummary('ozon', targetDistrict)}.`,
      });
      return;
    }

    const result = await processSantaOrdered({
      santaId: row.id,
      marketplace: marketplace as MarketplaceType,
      pvzAddress,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось сохранить заказ.' });
      return;
    }
    res.json({ ok: true });
  });

  // Step 3b: Santa marks order arrived at PVZ
  app.post('/api/public/gift/arrived', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }

    if (!row.telegram_chat_id && !row.max_chat_id) {
      res.status(400).json({ error: 'Сначала выполните Шаг 2 — подключите Telegram или MAX.' });
      return;
    }

    const rec = await resolveRecipientRowForSanta(row);
    if (!rec) {
      res.status(400).json({ error: 'Получатель пока не назначен.' });
      return;
    }
    if (rec.gift_status === 'pending') {
      res.status(400).json({
        error: 'Сначала отметьте, где вы заказали подарок (WB/Ozon и адрес ПВЗ).',
      });
      return;
    }

    const result = await processSantaArrivedPvz({ santaId: row.id });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось обновить статус.' });
      return;
    }
    res.json({ ok: true });
  });

  // Step 4a: Recipient picks day (Сегодня / Завтра / Послезавтра)
  app.post('/api/public/gift/choose-day', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({
        error: 'Ваше участие аннулировано организатором — получение подарка закрыто.',
      });
      return;
    }

    if (!row.telegram_chat_id && !row.max_chat_id) {
      res.status(400).json({ error: 'Сначала выполните Шаг 2 — подключите Telegram или MAX.' });
      return;
    }

    if (row.gift_status !== 'arrived_pvz' && row.gift_status !== 'pickup_day_chosen') {
      res.status(400).json({
        error: 'Выбрать день можно только после того, как подарок приедет в ПВЗ.',
      });
      return;
    }

    const offsetRaw = Number(req.body?.offsetDays);
    if (offsetRaw !== 0 && offsetRaw !== 1 && offsetRaw !== 2) {
      res.status(400).json({ error: 'Выберите день: Сегодня, Завтра или Послезавтра.' });
      return;
    }

    const result = await processRecipientChooseDay({
      recipientId: row.id,
      offsetDays: offsetRaw,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось выбрать день.' });
      return;
    }
    res.json({ ok: true, dayLabel: result.dayLabel });
  });

  // Step 3c: Santa sends fresh pickup code & optional QR screenshot
  app.post('/api/public/gift/send-code', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }

    if (!row.telegram_chat_id && !row.max_chat_id) {
      res.status(400).json({ error: 'Сначала выполните Шаг 2 — подключите Telegram или MAX.' });
      return;
    }

    const rawCode = typeof req.body?.codeText === 'string' ? req.body.codeText.trim().slice(0, 60) : '';
    const rawQr = typeof req.body?.qrImage === 'string' ? req.body.qrImage.trim() : '';

    if (rawQr) {
      const validDataUrl = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(rawQr);
      if (!validDataUrl || rawQr.length > 3_000_000) {
        res.status(400).json({
          error: 'Некорректный файл QR-кода (разрешены PNG/JPG/WEBP до 2 МБ).',
        });
        return;
      }
    }

    if (!rawCode && !rawQr) {
      res.status(400).json({ error: 'Введите цифры кода выдачи или загрузите скриншот QR-кода.' });
      return;
    }

    const result = await processSantaSendCode({
      santaId: row.id,
      codeText: rawCode || null,
      qrImage: rawQr || null,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить код.' });
      return;
    }
    res.json({ ok: true });
  });

  // Step 4b / 3d: Recipient confirms pickup, or Santa confirms order picked up in app
  app.post('/api/public/gift/picked-up', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }

    const role = req.body?.role === 'santa' ? 'santa' : 'recipient';
    const result = await processConfirmPickedUp({ actorId: row.id, mode: role });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось подтвердить получение.' });
      return;
    }
    res.json({ ok: true });
  });

  // Step 4c: Recipient asks Santa for a fresh code
  app.post('/api/public/gift/bad-code', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }

    const result = await processRecipientBadCode(row.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось запросить новый код.' });
      return;
    }
    res.json({ ok: true });
  });

  // ---- ADMIN AUTH ENDPOINTS ----

  app.post('/api/admin/login', async (req, res) => {
    const submitted = String(req.body?.password ?? '').trim();
    if (!submitted) {
      res.status(401).json({ error: 'Введите пароль администратора.' });
      return;
    }

    let authorized = safePasswordEquals(submitted, ADMIN_PASSWORD);
    if (!authorized && submitted.length >= 6) {
      const settings = await getSettings();
      authorized = settings.helpers.some(
        (h) =>
          Boolean(h.canAccessAdmin) &&
          typeof h.adminCode === 'string' &&
          h.adminCode.trim().length >= 6 &&
          safePasswordEquals(submitted, h.adminCode.trim()),
      );
    }

    if (!authorized) {
      res.status(401).json({ error: 'Неверный пароль организатора или соорганизатора.' });
      return;
    }
    const token = crypto.randomBytes(24).toString('hex');
    activeAdminTokens.add(token);
    res.json({ token, state: await buildAdminState() });
  });

  app.post('/api/admin/logout', requireAdmin, (req, res) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    activeAdminTokens.delete(token);
    res.json({ ok: true });
  });

  app.get('/api/admin/state', requireAdmin, async (_req, res) => {
    res.json(await buildAdminState());
  });

  app.post('/api/admin/participants', requireAdmin, async (req, res) => {
    const {
      nick,
      district: rawDistrict,
      building,
      entrance,
      interests,
      wishes,
      isReserveSanta,
      preferredMessenger,
      consentGiven,
    } = req.body ?? {};

    const cleanNick = normalizeNick(String(nick ?? ''));
    if (!cleanNick || cleanNick.length < 2) {
      res.status(400).json({ error: 'Укажите имя или @ник (минимум 2 символа).' });
      return;
    }
    if (!consentGiven) {
      res.status(400).json({
        error: 'Необходимо согласие на участие и удаление данных после раздачи.',
      });
      return;
    }
    const parsedBuilding = Number(building);
    const district = normalizeDistrictId(
      typeof rawDistrict === 'string' ? rawDistrict : undefined,
      Number.isFinite(parsedBuilding) ? parsedBuilding : undefined,
    );
    const districtHouses = getHousesByDistrict(district);
    const bld = isValidBuildingForDistrict(parsedBuilding, district)
      ? parsedBuilding
      : districtHouses[0].id;
    const ent = Math.min(getMaxEntrances(bld), Math.max(1, Number(entrance) || 1));
    const messenger: MessengerChannel = preferredMessenger === 'max' ? 'max' : 'telegram';
    const resolved = await resolveUniqueNick(cleanNick, bld);
    const id = `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const pinCode = createPinCode();
    const linkToken = createLinkToken();

    await insertParticipant({
      id,
      nick: resolved.nick,
      district,
      building: bld,
      entrance: ent,
      interests: String(interests ?? '').trim().slice(0, 280) || 'На усмотрение Санты',
      wishes: String(wishes ?? '').trim().slice(0, 280) || 'Любой приятный новогодний сюрприз',
      isReserveSanta: Boolean(isReserveSanta),
      preferredMessenger: messenger,
      pinCode,
      linkToken,
      registeredAt: new Date().toISOString(),
      isDemo: false,
    });

    res.status(201).json({ state: await buildAdminState() });
  });

  app.delete('/api/admin/participants/:id', requireAdmin, async (req, res) => {
    await deleteParticipantById(req.params.id);
    res.json(await buildAdminState());
  });

  // Random district-isolated derangement (Svetly pairs inside Svetly; Preobrazhensky pairs inside Preobrazhensky)
  app.post('/api/admin/pair', requireAdmin, async (req, res) => {
    const district = normalizeDistrictId(
      typeof req.body?.district === 'string' ? req.body.district : undefined,
    );
    const meta = getDistrictMeta(district);
    const participants = (await getAllParticipants()).filter((p) => p.district === district);
    const mainParticipants = participants.filter((p) => !p.isReserveSanta && !p.isExcluded);

    if (mainParticipants.length < 3) {
      res.status(400).json({
        error: `В районе «${meta.shortName}» нужно минимум 3 активных основных участника для жеребьёвки.`,
      });
      return;
    }

    const allShuffled = shuffle(mainParticipants);
    const assignment = new Map<string, string>();
    for (let i = 0; i < allShuffled.length; i += 1) {
      assignment.set(allShuffled[i].id, allShuffled[(i + 1) % allShuffled.length].id);
    }

    await updatePairingAssignments(
      participants.map((p) =>
        p.isReserveSanta || p.isExcluded
          ? { id: p.id, pickupCode: null, assignedRecipientId: null }
          : {
              id: p.id,
              pickupCode: null,
              assignedRecipientId: assignment.get(p.id) ?? null,
            },
      ),
    );

    const settings = await getSettings();
    const pairedAt = new Date().toISOString();
    settings.districts[district] = {
      registrationOpen: settings.districts?.[district]?.registrationOpen ?? true,
      pairedAt,
      pvzAnnouncedAt: null,
      autoExcludedAt: null,
    };
    if (district === 'svetly') {
      settings.pairedAt = pairedAt;
      settings.pvzAnnouncedAt = null;
      settings.autoExcludedAt = null;
    }
    await saveSettings(settings);

    const wbSummary = getDistrictPvzSummary('wb', district);
    const ozonSummary = getDistrictPvzSummary('ozon', district);
    const activeOffers = await getActiveAffiliateOffers();
    const byId = new Map(mainParticipants.map((p) => [p.id, p]));
    await runInBatches(mainParticipants, 8, async (santa) => {
      const recId = assignment.get(santa.id);
      const rec = recId ? byId.get(recId) : undefined;
      if (!rec) return;
      const recHouse = getHouseName(rec.building);
      const recs = matchGiftOffersForRecipient(
        { interests: rec.interests, wishes: rec.wishes },
        activeOffers,
        { limit: 3, affiliateSettings: settings.affiliate },
      );
      const recsBlock = formatRecommendationsForBot(recs, settings.affiliate?.disclosureNote);

      await notifyParticipant({
        participantId: santa.id,
        title: `Жеребьёвка «Тайного Санты» (${meta.shortName}) состоялась!`,
        body:
          `🎄 Вы дарите подарок соседу: ${rec.nick} (${recHouse}, подъезд ${rec.entrance})\n` +
          `• Интересы: ${rec.interests}\n` +
          `• Пожелания: ${rec.wishes}\n` +
          (recsBlock ? `${recsBlock}\n` : '\n') +
          `Как оформить заказ (бюджет 800–1000 ₽, район ${meta.shortName}):\n` +
          `1. До ${ORDER_DEADLINE_LABEL} закажите подарок с БЫСТРОЙ доставкой по РФ (до 27 декабря, не из-за границы):\n` +
          `   • WB: ${wbSummary}\n` +
          `   • Ozon: ${ozonSummary}\n` +
          `2. Выбирайте ПВЗ, где нет ваших личных заказов — иначе сотрудник выдаст все посылки по одному коду сразу.\n` +
          `3. Когда заказ приедет в ПВЗ, нажмите «Подарок приехал в ПВЗ» и затем передайте код в выбранный соседом день.\n\n` +
          `━━━━━━━━━━━━━━\n` +
          `⚠️ Сразу после заказа нажмите «Заказал на WB / Ozon» (кнопки ниже или сайт santa.cuddle.su)! Пока вы не отметите заказ, получение вашего подарка закрыто, а ${AUTO_EXCLUDE_DEADLINE_LABEL} система исключает не заказавших и переносит их подарки подопечным.\n` +
          `━━━━━━━━━━━━━━`,
        buttons: [
          [
            { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
            { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
          ],
          [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
        ],
      });
    });

    res.json(await buildAdminState());
  });

  // Reminder broadcast to Santas who haven't ordered yet (or general checkpoint reminder) per district
  app.post('/api/admin/announce-pvz', requireAdmin, async (req, res) => {
    const settings = await getSettings();
    const district = normalizeDistrictId(
      typeof req.body?.district === 'string' ? req.body.district : undefined,
    );
    const meta = getDistrictMeta(district);
    if (!settings.districts?.[district]?.pairedAt) {
      res.status(400).json({
        error: `Сначала проведите жеребьёвку для района «${meta.shortName}», чтобы у участников появились пары.`,
      });
      return;
    }

    const customNote = String(req.body?.note ?? '').trim().slice(0, 300);
    const participants = (await getAllParticipants()).filter((p) => p.district === district);
    const byId = new Map(participants.map((p) => [p.id, p]));
    const notOrderedSantas = participants.filter((p) => {
      if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
      const target = byId.get(p.assignedRecipientId);
      return Boolean(
        target &&
          !target.coveredByReserveId &&
          (target.giftStatus === 'pending' ||
            (target.giftStatus === 'issue' && !target.orderMarketplace)),
      );
    });
    const recipientsList =
      notOrderedSantas.length > 0
        ? notOrderedSantas
        : participants.filter((p) => !p.isReserveSanta && !p.isExcluded);

    const wbSummary = getDistrictPvzSummary('wb', district);
    const ozonSummary = getDistrictPvzSummary('ozon', district);
    const activeOffers = await getActiveAffiliateOffers();

    const results = await runInBatches(recipientsList, 8, async (p) => {
      const targetRec = p.assignedRecipientId ? byId.get(p.assignedRecipientId) : undefined;
      const recs = targetRec
        ? matchGiftOffersForRecipient(
            { interests: targetRec.interests, wishes: targetRec.wishes },
            activeOffers,
            { limit: 3, affiliateSettings: settings.affiliate },
          )
        : [];
      const recsBlock = targetRec
        ? formatRecommendationsForBot(recs, settings.affiliate?.disclosureNote)
        : '';

      const body =
        `Напоминание от «Тайного Санты» · ${meta.shortName} (santa.cuddle.su):\n` +
        `До ${ORDER_DEADLINE_LABEL} оформите подарок (800–1000 ₽) с быстрой доставкой по РФ (до 27 дек, без зарубежных товаров):\n` +
        `• WB: ${wbSummary}\n` +
        `• Ozon: ${ozonSummary}\n` +
        `Совет: выбирайте ПВЗ, где нет ваших личных покупок, чтобы сотрудник не выдал всё сразу.\n` +
        (recsBlock ? `${recsBlock}` : '') +
        (customNote ? `\n${customNote}\n` : '') +
        `\n━━━━━━━━━━━━━━\n` +
        `⚠️ После заказа обязательно нажмите «Я заказал» в боте или на сайте! Иначе выдача вашего подарка закрыта, а ${AUTO_EXCLUDE_DEADLINE_LABEL} не заказавшие исключаются с переносом подарков.\n` +
        `━━━━━━━━━━━━━━`;

      return notifyParticipant({
        participantId: p.id,
        title: `Напоминание (${meta.shortName}): закажите подарок до ${ORDER_DEADLINE_LABEL}!`,
        body,
      });
    });

    const tgSent = results.filter((r) => r.deliveredTelegram).length;
    const maxSent = results.filter((r) => r.deliveredMax).length;

    const announcedAt = new Date().toISOString();
    settings.districts[district].pvzAnnouncedAt = announcedAt;
    if (district === 'svetly') {
      settings.pvzAnnouncedAt = announcedAt;
    }
    await saveSettings(settings);

    await insertBroadcast({
      id: `br-${Date.now()}`,
      audience: notOrderedSantas.length > 0 ? 'not_ordered' : 'main',
      templateTitle: `Напоминание заказать подарок (${meta.shortName}, до ${ORDER_DEADLINE_LABEL})`,
      message:
        customNote ||
        `Напоминание (${meta.shortName}) оформить заказ до ${ORDER_DEADLINE_LABEL}: WB (${wbSummary}) / Ozon (${ozonSummary}).`,
      recipientCount: recipientsList.length,
      telegramSentCount: tgSent,
      maxSentCount: maxSent,
      sentAt: announcedAt,
    });

    res.json(await buildAdminState());
  });

  app.post('/api/admin/participants/:id/exclude', requireAdmin, async (req, res) => {
    const existing = await getParticipantRowById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Участник не найден.' });
      return;
    }

    const excluded = Boolean(req.body?.excluded);
    await excludeAndSpliceParticipant(existing.id, excluded);
    res.json(await buildAdminState());
  });

  app.post('/api/admin/auto-exclude', requireAdmin, async (req, res) => {
    const settings = await getSettings();
    const rawDistrict = req.body?.district;
    const district: DistrictId | undefined =
      rawDistrict === 'svetly' || rawDistrict === 'preobrazhensky' ? rawDistrict : undefined;

    const hasPaired = district
      ? Boolean(settings.districts?.[district]?.pairedAt)
      : DISTRICT_IDS.some((d) => Boolean(settings.districts?.[d]?.pairedAt));
    if (!hasPaired) {
      res.status(400).json({ error: 'Сначала проведите жеребьёвку.' });
      return;
    }
    const result = await runAutoExcludeSweep({ triggeredBy: 'manual', district });
    res.json({ state: await buildAdminState(), result });
  });

  app.patch('/api/admin/participants/:id/status', requireAdmin, async (req, res) => {
    const { giftStatus, issueNote, coveredByReserveId } = req.body as {
      giftStatus?: GiftStatus;
      issueNote?: string | null;
      coveredByReserveId?: string | null;
    };

    const allowed: GiftStatus[] = [
      'pending',
      'ordered',
      'arrived_pvz',
      'pickup_day_chosen',
      'code_sent',
      'picked_up',
      'issue',
      'ready_for_pickup',
    ];
    if (giftStatus && !allowed.includes(giftStatus)) {
      res.status(400).json({ error: 'Некорректный статус подарка.' });
      return;
    }

    const existing = await getParticipantRowById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Участник не найден.' });
      return;
    }

    const nextStatus = giftStatus ?? existing.gift_status;
    const nextNote = issueNote !== undefined ? issueNote : existing.issue_note;
    const nextReserve =
      coveredByReserveId !== undefined ? coveredByReserveId : existing.covered_by_reserve_id;

    await updateParticipantGiftStatus(req.params.id, nextStatus, nextNote, nextReserve);

    if (coveredByReserveId && coveredByReserveId !== existing.covered_by_reserve_id) {
      await notifyParticipant({
        participantId: existing.id,
        title: 'Подключился резервный Санта',
        body: 'Организатор назначил резервного Санту для вашего подарка. Мы сразу сообщим в мессенджер, как только подарок будет заказан на WB/Ozon и приедет в ПВЗ.',
      });

      const recHouse = getHouseName(Number(existing.building));
      const recDistrict = normalizeDistrictId(existing.district, Number(existing.building));
      const [activeOffers, currentSettings] = await Promise.all([
        getActiveAffiliateOffers(),
        getSettings(),
      ]);
      const recs = matchGiftOffersForRecipient(
        { interests: existing.interests, wishes: existing.wishes },
        activeOffers,
        { limit: 3, affiliateSettings: currentSettings.affiliate },
      );
      const recsBlock = formatRecommendationsForBot(
        recs,
        currentSettings.affiliate?.disclosureNote,
      );
      await notifyParticipant({
        participantId: coveredByReserveId,
        title: `Подстраховка соседа: ${existing.nick}`,
        body:
          `Организатор попросил вас выручить соседа ${existing.nick} (${recHouse}, подъезд ${existing.entrance}).\n` +
          `Интересы: ${existing.interests}\n` +
          `Пожелания: ${existing.wishes}\n` +
          (recsBlock ? `${recsBlock}\n` : '\n') +
          `Закажите подарок (800–1000 ₽) с быстрой доставкой на WB (${getDistrictPvzSummary('wb', recDistrict)}) или Ozon (${getDistrictPvzSummary('ozon', recDistrict)}), где нет ваших личных покупок, и отметьте кнопкой ниже:`,
        buttons: [
          [
            { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
            { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
          ],
        ],
      });
    }

    res.json(await buildAdminState());
  });

  app.patch('/api/admin/settings', requireAdmin, async (req, res) => {
    const current = await getSettings();
    const patch = req.body ?? {};

    let nextHelpers = current.helpers;
    if (Array.isArray(patch.helpers)) {
      const sanitized: typeof current.helpers = [];
      for (const item of patch.helpers) {
        if (!item || typeof item !== 'object') continue;
        const nick = String(item.nick ?? '').trim().slice(0, 80);
        if (!nick) continue;
        const canAccessAdmin = Boolean(item.canAccessAdmin);
        const adminCode =
          typeof item.adminCode === 'string' ? item.adminCode.trim().slice(0, 64) : '';
        if (canAccessAdmin && adminCode.length < 6) {
          res.status(400).json({
            error: `Код доступа в админку для ${nick} должен быть не короче 6 символов.`,
          });
          return;
        }
        const matchedHouse = findHouseById(Number(item.building));
        sanitized.push({
          id: String(item.id ?? `h-${Date.now()}`).slice(0, 60),
          nick,
          building: matchedHouse ? matchedHouse.id : 1,
          role: String(item.role ?? 'Помощник').trim().slice(0, 80) || 'Помощник',
          canAccessAdmin,
          adminCode: canAccessAdmin ? adminCode : null,
        });
      }
      nextHelpers = sanitized;
    }

    let nextDeadlineIso = current.autoExcludeDeadlineIso;
    let nextAutoExcludedAt = current.autoExcludedAt;
    const nextDistricts = {
      svetly: { ...current.districts.svetly },
      preobrazhensky: { ...current.districts.preobrazhensky },
    };

    if (typeof patch.autoExcludeDeadlineIso === 'string') {
      const parsedMs = Date.parse(patch.autoExcludeDeadlineIso);
      if (!Number.isFinite(parsedMs)) {
        res.status(400).json({ error: 'Некорректная дата авто-исключения.' });
        return;
      }
      nextDeadlineIso = patch.autoExcludeDeadlineIso;
      if (parsedMs > Date.now()) {
        nextAutoExcludedAt = null;
        nextDistricts.svetly.autoExcludedAt = null;
        nextDistricts.preobrazhensky.autoExcludedAt = null;
      }
    }
    if (patch.autoExcludedAt === null) {
      nextAutoExcludedAt = null;
      nextDistricts.svetly.autoExcludedAt = null;
      nextDistricts.preobrazhensky.autoExcludedAt = null;
    }

    if (typeof patch.registrationOpen === 'boolean') {
      nextDistricts.svetly.registrationOpen = patch.registrationOpen;
    }

    if (patch.districts && typeof patch.districts === 'object') {
      for (const d of DISTRICT_IDS) {
        const dp = patch.districts[d];
        if (!dp || typeof dp !== 'object') continue;
        if (typeof dp.registrationOpen === 'boolean') {
          nextDistricts[d].registrationOpen = dp.registrationOpen;
        }
        if (dp.autoExcludedAt === null) {
          nextDistricts[d].autoExcludedAt = null;
        }
      }
    }

    let nextAffiliate = current.affiliate ?? {
      enabled: true,
      disclosureNote: 'Реклама · Партнёрская подборка организатора',
      ozonSearchDeeplinkTemplate: '',
      wbSearchDeeplinkTemplate: '',
    };
    if (patch.affiliate && typeof patch.affiliate === 'object') {
      const ap = patch.affiliate as Record<string, unknown>;
      const sanitizeTpl = (val: unknown): string => {
        const s = typeof val === 'string' ? val.trim().slice(0, 600) : '';
        if (!s) return '';
        return /^https?:\/\//i.test(s) ? s : '';
      };
      nextAffiliate = {
        enabled: typeof ap.enabled === 'boolean' ? ap.enabled : nextAffiliate.enabled,
        disclosureNote:
          typeof ap.disclosureNote === 'string'
            ? ap.disclosureNote.trim().slice(0, 120) || nextAffiliate.disclosureNote
            : nextAffiliate.disclosureNote,
        ozonSearchDeeplinkTemplate:
          ap.ozonSearchDeeplinkTemplate !== undefined
            ? sanitizeTpl(ap.ozonSearchDeeplinkTemplate)
            : nextAffiliate.ozonSearchDeeplinkTemplate,
        wbSearchDeeplinkTemplate:
          ap.wbSearchDeeplinkTemplate !== undefined
            ? sanitizeTpl(ap.wbSearchDeeplinkTemplate)
            : nextAffiliate.wbSearchDeeplinkTemplate,
      };
    }

    const updated = {
      ...current,
      pickupLocation:
        typeof patch.pickupLocation === 'string'
          ? patch.pickupLocation.slice(0, 180)
          : current.pickupLocation,
      pickupHours:
        typeof patch.pickupHours === 'string'
          ? patch.pickupHours.slice(0, 80)
          : current.pickupHours,
      registrationOpen: nextDistricts.svetly.registrationOpen,
      autoExcludeEnabled:
        typeof patch.autoExcludeEnabled === 'boolean'
          ? patch.autoExcludeEnabled
          : current.autoExcludeEnabled,
      autoExcludeDeadlineIso: nextDeadlineIso,
      autoExcludedAt: nextDistricts.svetly.autoExcludedAt ?? nextAutoExcludedAt,
      districts: nextDistricts,
      checklist: Array.isArray(patch.checklist) ? patch.checklist : current.checklist,
      helpers: nextHelpers,
      affiliate: nextAffiliate,
    };
    await saveSettings(updated);
    res.json(await buildAdminState());
  });

  app.post('/api/admin/broadcast', requireAdmin, async (req, res) => {
    const { audience, templateTitle, message, district } = req.body as {
      audience: BroadcastAudience;
      templateTitle: string;
      message: string;
      district?: DistrictId | 'all';
    };

    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Текст рассылки не может быть пустым.' });
      return;
    }

    const participants = await getAllParticipants();
    const byId = new Map(participants.map((p) => [p.id, p]));
    const filterDistrict = district === 'svetly' || district === 'preobrazhensky' ? district : 'all';

    const recipients = participants.filter((p) => {
      if (filterDistrict !== 'all' && p.district !== filterDistrict) return false;
      if (audience === 'all') return true;
      if (audience === 'main') return !p.isReserveSanta && !p.isExcluded;
      if (audience === 'reserve') return p.isReserveSanta;
      if (audience === 'issues') return p.giftStatus === 'issue';
      if (audience === 'unlinked') return !p.telegramConnected && !p.maxConnected && !p.isExcluded;
      if (audience === 'not_ordered') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            (target.giftStatus === 'pending' ||
              (target.giftStatus === 'issue' && !target.orderMarketplace)),
        );
      }
      return false;
    });

    const cleanMessage = message.trim().slice(0, 1200);
    const title = templateTitle || 'Сообщение организатора';

    const broadcastResults = await runInBatches(recipients, 8, (p) =>
      notifyParticipant({
        participantId: p.id,
        title,
        body: cleanMessage,
      }),
    );
    const telegramSentCount = broadcastResults.filter((r) => r.deliveredTelegram).length;
    const maxSentCount = broadcastResults.filter((r) => r.deliveredMax).length;

    await insertBroadcast({
      id: `br-${Date.now()}`,
      audience,
      templateTitle:
        filterDistrict === 'all' ? title : `${title} (${getDistrictMeta(filterDistrict).shortName})`,
      message: cleanMessage,
      recipientCount: recipients.length,
      telegramSentCount,
      maxSentCount,
      sentAt: new Date().toISOString(),
    });

    res.status(201).json(await buildAdminState());
  });

  app.post('/api/admin/seed-demo', requireAdmin, async (_req, res) => {
    await resetToDemoDataset();
    res.json(await buildAdminState());
  });

  app.post('/api/admin/wipe', requireAdmin, async (req, res) => {
    const rawDistrict = req.body?.district;
    const targetDistrict: DistrictId | null =
      rawDistrict === 'svetly' || rawDistrict === 'preobrazhensky' ? rawDistrict : null;
    const keepRegOpen = Boolean(req.body?.keepRegistrationOpen);
    if (targetDistrict) {
      await wipeDistrictData(targetDistrict);
      const settings = await getSettings();
      settings.districts[targetDistrict] = {
        registrationOpen: keepRegOpen,
        pairedAt: null,
        pvzAnnouncedAt: null,
        autoExcludedAt: null,
      };
      if (targetDistrict === 'svetly') {
        settings.pairedAt = null;
        settings.pvzAnnouncedAt = null;
        settings.autoExcludedAt = null;
        settings.registrationOpen = keepRegOpen;
      }
      await saveSettings(settings);
    } else {
      await wipeAllData();
      const settings = await getSettings();
      settings.pairedAt = null;
      settings.pvzAnnouncedAt = null;
      settings.autoExcludedAt = null;
      settings.registrationOpen = keepRegOpen;
      for (const d of DISTRICT_IDS) {
        settings.districts[d] = {
          registrationOpen: keepRegOpen,
          pairedAt: null,
          pvzAnnouncedAt: null,
          autoExcludedAt: null,
        };
      }
      await saveSettings(settings);
    }
    res.json(await buildAdminState());
  });

  // ---- AFFILIATE CATALOG ENDPOINTS (/admin) ----

  app.post('/api/admin/offers', requireAdmin, async (req, res) => {
    const body = req.body ?? {};
    const title = String(body.title ?? '').trim();
    const affiliateUrl = String(body.affiliateUrl ?? '').trim();
    if (title.length < 3) {
      res.status(400).json({ error: 'Укажите название товара (минимум 3 символа).' });
      return;
    }
    if (!/^https?:\/\/\S+/i.test(affiliateUrl)) {
      res.status(400).json({ error: 'Вставьте реальную ссылку (начинается с https:// или http://).' });
      return;
    }
    const marketplace: MarketplaceType = body.marketplace === 'wb' ? 'wb' : 'ozon';
    await upsertAffiliateOffer({
      id: typeof body.id === 'string' ? body.id : undefined,
      title,
      marketplace,
      priceRub: Number(body.priceRub) || 900,
      rating: Number(body.rating) || 4.8,
      reviewsCount: Number(body.reviewsCount) || 0,
      deliveryDaysMax: Number(body.deliveryDaysMax) || 4,
      deliveryLabel: String(body.deliveryLabel ?? '').trim() || `до ${Number(body.deliveryDaysMax) || 4} дн.`,
      keywords: String(body.keywords ?? ''),
      allergenTags: String(body.allergenTags ?? ''),
      affiliateUrl,
      isUniversal: Boolean(body.isUniversal),
      isActive: body.isActive !== false,
    });
    res.status(201).json(await buildAdminState());
  });

  app.put('/api/admin/offers/:id', requireAdmin, async (req, res) => {
    const body = req.body ?? {};
    const title = String(body.title ?? '').trim();
    const affiliateUrl = String(body.affiliateUrl ?? '').trim();
    if (title.length < 3) {
      res.status(400).json({ error: 'Укажите название товара (минимум 3 символа).' });
      return;
    }
    if (!/^https?:\/\/\S+/i.test(affiliateUrl)) {
      res.status(400).json({ error: 'Некорректная партнёрская ссылка (ожидается https://...).' });
      return;
    }
    const marketplace: MarketplaceType = body.marketplace === 'wb' ? 'wb' : 'ozon';
    await upsertAffiliateOffer({
      id: req.params.id,
      title,
      marketplace,
      priceRub: Number(body.priceRub) || 900,
      rating: Number(body.rating) || 4.8,
      reviewsCount: Number(body.reviewsCount) || 0,
      deliveryDaysMax: Number(body.deliveryDaysMax) || 4,
      deliveryLabel: String(body.deliveryLabel ?? '').trim() || `до ${Number(body.deliveryDaysMax) || 4} дн.`,
      keywords: String(body.keywords ?? ''),
      allergenTags: String(body.allergenTags ?? ''),
      affiliateUrl,
      isUniversal: Boolean(body.isUniversal),
      isActive: body.isActive !== false,
    });
    res.json(await buildAdminState());
  });

  app.post('/api/admin/offers/bulk', requireAdmin, async (req, res) => {
    const rawText = String(req.body?.lines ?? '').trim();
    if (!rawText) {
      res.status(400).json({ error: 'Вставьте хотя бы одну строку для импорта.' });
      return;
    }

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));

    let addedCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];

    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length < 3) {
        skippedCount += 1;
        errors.push(`Строка ${idx + 1}: нужно минимум 3 поля через «|» (Название | ozon/wb | ... | ссылка).`);
        continue;
      }

      // Allow flexible formats: either 9 fields or simplified 4+ fields where URL is the last field
      const url = parts[parts.length - 1];
      if (!/^https?:\/\/\S+/i.test(url)) {
        skippedCount += 1;
        errors.push(`Строка ${idx + 1}: в конце строки должна быть ссылка https://...`);
        continue;
      }

      const title = parts[0];
      const mpRaw = (parts[1] || 'ozon').toLowerCase();
      const marketplace: MarketplaceType = mpRaw.includes('wb') || mpRaw.includes('wild') ? 'wb' : 'ozon';
      const priceRub = parts.length >= 4 ? Number(parts[2].replace(/[^\d]/g, '')) || 900 : 900;
      const rating = parts.length >= 5 ? Number(parts[3].replace(',', '.')) || 4.8 : 4.8;
      const reviewsCount = parts.length >= 6 ? Number(parts[4].replace(/[^\d]/g, '')) || 0 : 0;
      const deliveryRaw = parts.length >= 7 ? parts[5] : '3';
      const deliveryDaysMax = Number(deliveryRaw.replace(/[^\d]/g, '')) || 4;
      const deliveryLabel = /[а-яa-z]/i.test(deliveryRaw)
        ? deliveryRaw
        : `до ${deliveryDaysMax} дн.`;
      const keywords = parts.length >= 8 ? parts[6] : title;
      const allergenTags = parts.length >= 9 ? parts[7] : '';
      const isUniversal = /сюрприз|универсал/i.test(`${title} ${keywords}`);

      await upsertAffiliateOffer({
        title,
        marketplace,
        priceRub,
        rating,
        reviewsCount,
        deliveryDaysMax,
        deliveryLabel,
        keywords,
        allergenTags,
        affiliateUrl: url,
        isUniversal,
        isActive: true,
      });
      addedCount += 1;
    }

    res.json({
      addedCount,
      skippedCount,
      errors,
      state: await buildAdminState(),
    });
  });

  app.post('/api/admin/offers/quick-import', requireAdmin, async (req, res) => {
    const rawText = String(req.body?.text ?? '').trim();
    if (!rawText) {
      res.status(400).json({ error: 'Вставьте хотя бы одну строку с названием и ссылкой.' });
      return;
    }

    const { items, errors } = parseQuickOfferText(rawText);
    for (const item of items) {
      await upsertAffiliateOffer({
        ...item,
        isActive: true,
      });
    }

    res.json({
      addedCount: items.length,
      skippedCount: errors.length,
      errors,
      state: await buildAdminState(),
    });
  });

  app.get('/api/admin/offers/coverage', requireAdmin, async (_req, res) => {
    const [participants, offers, settings] = await Promise.all([
      getAllParticipants(),
      getAllAffiliateOffers(),
      getSettings(),
    ]);
    res.json(analyzeCatalogCoverage(participants, offers, settings.affiliate));
  });

  app.post('/api/admin/offers/preview', requireAdmin, async (req, res) => {
    const participantId = typeof req.body?.participantId === 'string' ? req.body.participantId : '';
    let interests = String(req.body?.interests ?? '');
    let wishes = String(req.body?.wishes ?? '');

    if (participantId) {
      const row = await getParticipantRowById(participantId);
      if (row) {
        interests = row.interests;
        wishes = row.wishes;
      }
    }

    const [activeOffers, settings] = await Promise.all([
      getActiveAffiliateOffers(),
      getSettings(),
    ]);
    const result = matchGiftOffersWithDiagnostics(
      { interests, wishes },
      activeOffers,
      { limit: 3, affiliateSettings: settings.affiliate },
    );
    res.json({ interests, wishes, ...result });
  });

  app.delete('/api/admin/offers/:id', requireAdmin, async (req, res) => {
    await deleteAffiliateOffer(req.params.id);
    res.json(await buildAdminState());
  });

  // ---- TAKPRODAM PUBLISHER API v2 (/admin) ----

  app.get('/api/admin/takprodam/status', requireAdmin, async (_req, res) => {
    if (!isTakprodamConfigured()) {
      res.json({
        configured: false,
        sourceId: null,
        subid: getTakprodamSubid(),
        sources: [],
        commissions: null,
      });
      return;
    }

    try {
      const [sources, commissions] = await Promise.all([
        fetchTakprodamSources(),
        fetchTakprodamCommissionSummary().catch(() => null),
      ]);
      res.json({
        configured: true,
        sourceId: resolveApprovedSourceId(sources),
        subid: getTakprodamSubid(),
        sources,
        commissions,
      });
    } catch (err) {
      res.status(502).json({
        configured: true,
        sourceId: getConfiguredSourceId(),
        subid: getTakprodamSubid(),
        sources: [],
        commissions: null,
        error: err instanceof Error ? err.message : 'Не удалось подключиться к API Такпродам.',
      });
    }
  });

  app.post('/api/admin/takprodam/sync', requireAdmin, async (req, res) => {
    const body = req.body ?? {};
    const minPrice = Number(body.minPrice) || 400;
    const maxPrice = Number(body.maxPrice) || 1350;
    const includePromotions = body.includePromotions !== false;
    const favoritesOnly = Boolean(body.favoritesOnly);
    const rawMps = Array.isArray(body.marketplaces) ? body.marketplaces : [];
    const marketplaces: Array<'Ozon' | 'Wildberries'> = [];
    if (rawMps.includes('Ozon')) marketplaces.push('Ozon');
    if (rawMps.includes('Wildberries')) marketplaces.push('Wildberries');

    try {
      const sync = await syncTakprodamCatalog({
        minPrice,
        maxPrice,
        includePromotions,
        favoritesOnly,
        marketplaces: marketplaces.length > 0 ? marketplaces : ['Ozon', 'Wildberries'],
      });
      res.json({
        sync,
        state: await buildAdminState(),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Ошибка синхронизации с API Такпродам.',
      });
    }
  });

  app.get('/api/admin/export/csv', requireAdmin, async (_req, res) => {
    const participants = await getAllParticipants();
    const byId = new Map(participants.map((p) => [p.id, p]));
    const header = [
      'Ник',
      'Район',
      'Дом',
      'Подъезд',
      'Роль',
      'Исключён',
      'PIN',
      'Мессенджер',
      'Бот_привязан',
      'Кому_дарит',
      'Маркетплейс',
      'Адрес_ПВЗ',
      'День_получения',
      'Код_выдачи',
      'Статус_подарка',
      'Интересы',
      'Пожелания',
    ];

    const escapeCsv = (val: string | number | boolean | null | undefined) => {
      const str = String(val ?? '').replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows = participants.map((p) => {
      const target = p.assignedRecipientId ? byId.get(p.assignedRecipientId) : undefined;
      const isLinked = p.telegramConnected || p.maxConnected;
      return [
        p.nick,
        getDistrictMeta(p.district).shortName,
        getHouseName(p.building),
        p.entrance,
        p.isReserveSanta ? 'Резервный Санта' : 'Участник',
        p.isExcluded ? 'Да' : 'Нет',
        p.pinCode,
        p.preferredMessenger === 'max' ? 'MAX' : 'Telegram',
        isLinked ? 'Да' : 'Нет',
        target?.nick ?? '',
        p.orderMarketplace ? formatMarketplaceLabel(p.orderMarketplace) : '',
        p.orderPvzAddress ?? '',
        p.pickupDayLabel ?? '',
        p.pickupCodeText ?? '',
        formatGiftStatusRussian(p.giftStatus),
        p.interests,
        p.wishes,
      ]
        .map(escapeCsv)
        .join(';');
    });

    const csvContent = '\uFEFF' + [header.join(';'), ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="santa-cuddle-export.csv"');
    res.send(csvContent);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, dbEngine: DB_ENGINE });
  });

  const httpServer = http.createServer(app);

  const isPreoRequest = (req: express.Request): boolean => {
    const p = req.path.toLowerCase();
    if (p === '/preo' || p === '/preo/') return true;
    const raw = String(req.query.r ?? req.query.district ?? '').trim().toLowerCase();
    return raw === 'preo' || raw === 'preobrazhensky' || raw === 'p';
  };

  const rewriteHtmlForDistrict = (html: string, preo: boolean): string => {
    if (!preo) return html;
    return html
      .replace(/<title>[\s\S]*?<\/title>/i, '<title>Тайный Санта — Преображенский</title>')
      .replace(
        /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
        '<meta name="description" content="Новогодний «Тайный Санта» для соседей Преображенского: запись на сайте, привязка бота ТГ/MAX, жеребьёвка и заказ подарка на WB или Ozon с передачей кода выдачи." />',
      )
      .replace(
        /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
        '<meta property="og:title" content="Тайный Санта — Преображенский" />',
      )
      .replace(
        /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
        '<meta property="og:description" content="Новогодний обмен подарками среди соседей Преображенского: заказ на WB/Ozon в ближайший ПВЗ и передача кода выдачи через бота." />',
      );
  };

  if (process.env.NODE_ENV !== 'production') {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        },
        appType: 'spa',
      }),
    );

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        if (
          req.method === 'GET' &&
          (req.path === '/' || req.path === '/preo' || req.path === '/preo/')
        ) {
          const rawHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf-8');
          const transformed = await vite.transformIndexHtml(req.originalUrl, rawHtml);
          const finalHtml = rewriteHtmlForDistrict(transformed, isPreoRequest(req));
          res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').end(finalHtml);
          return;
        }
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath, { index: false }));
    app.get('*', (req, res) => {
      const html = fs.readFileSync(path.join(distPath, 'index.html'), 'utf-8');
      res
        .status(200)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(rewriteHtmlForDistrict(html, isPreoRequest(req)));
    });
  }

  const portArgIdx = process.argv.indexOf('--port');
  const cliPort = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1]) : NaN;
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
  const PORT =
    Number.isFinite(cliPort) && cliPort > 0
      ? cliPort
      : Number.isFinite(envPort) && envPort > 0 && envPort !== nginxPort
        ? envPort
        : defaultAppPort;

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT} (DB: ${DB_ENGINE})`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught exception:', err);
});

startServer();
