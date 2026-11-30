import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AdminStateResponse,
  BroadcastAudience,
  GiftStatus,
  MarketplaceType,
  MessengerChannel,
  NeighborLookupResponse,
  Participant,
  PublicStatsResponse,
} from './src/types.ts';
import {
  AUTO_EXCLUDE_DEADLINE_LABEL,
  getHouseName,
  getMaxEntrances,
  isAllowedPvzForMarketplace,
  ORDER_DEADLINE_LABEL,
  YARD_HOUSES,
} from './src/lib/houses.ts';
import {
  createLinkToken,
  createPinCode,
  DB_ENGINE,
  deleteParticipantById,
  getAllParticipants,
  getBroadcasts,
  getNotificationsCount,
  getNotificationsForParticipant,
  getParticipantRowById,
  getParticipantRowByNick,
  getSettings,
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
  wipeAllData,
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
  return getHouseName(building).replace(/^Подзолкова\s+/i, '').trim() || `дом ${building}`;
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
    notificationsCount: await getNotificationsCount(),
    telegramBotEnabled: isTelegramEnabled(),
    telegramBotUsername: TELEGRAM_BOT_USERNAME,
    maxBotEnabled: isMaxEnabled(),
    maxBotUsername: getEffectiveMaxBotUsername(),
    usingDefaultPassword: USING_DEFAULT_PASSWORD,
    dbEngine: DB_ENGINE,
  };
}

async function buildPublicStats(): Promise<PublicStatsResponse> {
  const settings = await getSettings();
  const participants = await getAllParticipants();
  const main = participants.filter((p) => !p.isReserveSanta && !p.isExcluded);
  const reserve = participants.filter((p) => p.isReserveSanta);
  return {
    eventName: settings.eventName,
    chatSize: settings.chatSize,
    buildingsCount: YARD_HOUSES.length,
    budget: settings.budget,
    pickupLocation: settings.pickupLocation,
    pickupHours: settings.pickupHours,
    registrationOpen: settings.registrationOpen,
    pairedAt: settings.pairedAt,
    pvzAnnouncedAt: settings.pvzAnnouncedAt,
    totalMainParticipants: main.length,
    totalReserveSantas: reserve.length,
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

  // ---- PUBLIC RESIDENT ENDPOINTS ----

  app.get('/api/public/stats', async (_req, res) => {
    res.json(await buildPublicStats());
  });

  app.post('/api/public/register', async (req, res) => {
    const settings = await getSettings();
    if (!settings.registrationOpen) {
      res.status(403).json({ error: 'Регистрация уже закрыта организатором.' });
      return;
    }

    const {
      nick,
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

    const bld = Math.min(YARD_HOUSES.length, Math.max(1, Number(building) || 1));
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

    const payload: NeighborLookupResponse = {
      participant: {
        id: row.id,
        nick: row.nick,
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
      notifications,
      settings: {
        pickupLocation: settings.pickupLocation,
        pickupHours: settings.pickupHours,
        pairedAt: settings.pairedAt,
        pvzAnnouncedAt: settings.pvzAnnouncedAt,
        telegramBotUsername: TELEGRAM_BOT_USERNAME,
        telegramBotEnabled: isTelegramEnabled(),
        maxBotUsername: getEffectiveMaxBotUsername(),
        maxBotEnabled: isMaxEnabled(),
      },
    };

    res.json(payload);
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
    if (!isAllowedPvzForMarketplace(marketplace, pvzAddress)) {
      res.status(400).json({
        error:
          marketplace === 'wb'
            ? 'Для Wildberries доступны только ПВЗ: Подзолкова 3в, 5а или 3и.'
            : 'Для Ozon доступны ПВЗ: Подзолкова 3в, 5б, 5а или 3и.',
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
    const bld = Math.min(YARD_HOUSES.length, Math.max(1, Number(building) || 1));
    const ent = Math.min(getMaxEntrances(bld), Math.max(1, Number(entrance) || 1));
    const messenger: MessengerChannel = preferredMessenger === 'max' ? 'max' : 'telegram';
    const resolved = await resolveUniqueNick(cleanNick, bld);
    const id = `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const pinCode = createPinCode();
    const linkToken = createLinkToken();

    await insertParticipant({
      id,
      nick: resolved.nick,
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

  // Random yard-wide derangement across all 7 Podzolkova houses (no forced same-house rule)
  app.post('/api/admin/pair', requireAdmin, async (_req, res) => {
    const participants = await getAllParticipants();
    const mainParticipants = participants.filter((p) => !p.isReserveSanta && !p.isExcluded);

    if (mainParticipants.length < 3) {
      res.status(400).json({
        error: 'Для жеребьёвки нужно минимум 3 активных основных участника (не считая резервных Сант).',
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
    settings.pairedAt = new Date().toISOString();
    settings.pvzAnnouncedAt = null;
    settings.autoExcludedAt = null;
    await saveSettings(settings);

    const byId = new Map(mainParticipants.map((p) => [p.id, p]));
    await runInBatches(mainParticipants, 8, async (santa) => {
      const recId = assignment.get(santa.id);
      const rec = recId ? byId.get(recId) : undefined;
      if (!rec) return;
      const recHouse = getHouseName(rec.building);

      await notifyParticipant({
        participantId: santa.id,
        title: 'Жеребьёвка «Тайного Санты» состоялась!',
        body:
          `🎄 Вы дарите подарок соседу: ${rec.nick} (${recHouse}, подъезд ${rec.entrance})\n` +
          `• Интересы: ${rec.interests}\n` +
          `• Пожелания: ${rec.wishes}\n\n` +
          `Как оформить заказ (бюджет 800–1000 ₽):\n` +
          `1. До ${ORDER_DEADLINE_LABEL} закажите подарок с БЫСТРОЙ доставкой по РФ (до 27 декабря, не из-за границы):\n` +
          `   • WB: ПВЗ 3в, 5а, 3и\n` +
          `   • Ozon: ПВЗ 3в, 5б, 5а, 3и\n` +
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

  // Reminder broadcast to Santas who haven't ordered yet (or general checkpoint reminder)
  app.post('/api/admin/announce-pvz', requireAdmin, async (req, res) => {
    const settings = await getSettings();
    if (!settings.pairedAt) {
      res.status(400).json({ error: 'Сначала проведите жеребьёвку, чтобы у участников появились пары.' });
      return;
    }

    const customNote = String(req.body?.note ?? '').trim().slice(0, 300);
    const participants = await getAllParticipants();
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

    const results = await runInBatches(recipientsList, 8, async (p) => {
      const body =
        `Напоминание от «Тайного Санты» (santa.cuddle.su):\n` +
        `До ${ORDER_DEADLINE_LABEL} оформите подарок (800–1000 ₽) с быстрой доставкой по РФ (до 27 дек, без зарубежных товаров):\n` +
        `• WB: ПВЗ 3в, 5а, 3и\n` +
        `• Ozon: ПВЗ 3в, 5б, 5а, 3и\n` +
        `Совет: выбирайте ПВЗ, где нет ваших личных покупок, чтобы сотрудник не выдал всё сразу.\n` +
        (customNote ? `\n${customNote}\n` : '') +
        `\n━━━━━━━━━━━━━━\n` +
        `⚠️ После заказа обязательно нажмите «Я заказал» в боте или на сайте! Иначе выдача вашего подарка закрыта, а ${AUTO_EXCLUDE_DEADLINE_LABEL} не заказавшие исключаются с переносом подарков.\n` +
        `━━━━━━━━━━━━━━`;

      return notifyParticipant({
        participantId: p.id,
        title: `Напоминание: закажите подарок до ${ORDER_DEADLINE_LABEL}!`,
        body,
      });
    });

    const tgSent = results.filter((r) => r.deliveredTelegram).length;
    const maxSent = results.filter((r) => r.deliveredMax).length;

    settings.pvzAnnouncedAt = new Date().toISOString();
    await saveSettings(settings);

    await insertBroadcast({
      id: `br-${Date.now()}`,
      audience: notOrderedSantas.length > 0 ? 'not_ordered' : 'main',
      templateTitle: `Напоминание заказать подарок (до ${ORDER_DEADLINE_LABEL})`,
      message:
        customNote ||
        `Напоминание оформить заказ до ${ORDER_DEADLINE_LABEL}: WB (3в, 5а, 3и) / Ozon (3в, 5б, 5а, 3и).`,
      recipientCount: recipientsList.length,
      telegramSentCount: tgSent,
      maxSentCount: maxSent,
      sentAt: new Date().toISOString(),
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

  app.post('/api/admin/auto-exclude', requireAdmin, async (_req, res) => {
    const settings = await getSettings();
    if (!settings.pairedAt) {
      res.status(400).json({ error: 'Сначала проведите жеребьёвку.' });
      return;
    }
    const result = await runAutoExcludeSweep({ triggeredBy: 'manual' });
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
      await notifyParticipant({
        participantId: coveredByReserveId,
        title: `Подстраховка соседа: ${existing.nick}`,
        body:
          `Организатор попросил вас выручить соседа ${existing.nick} (${recHouse}, подъезд ${existing.entrance}).\n` +
          `Интересы: ${existing.interests}\n` +
          `Пожелания: ${existing.wishes}\n\n` +
          `Закажите подарок (800–1000 ₽) с быстрой доставкой на WB (ПВЗ 3в, 5а, 3и) или Ozon (ПВЗ 3в, 5б, 5а, 3и), где нет ваших личных покупок, и отметьте кнопкой ниже:`,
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
        sanitized.push({
          id: String(item.id ?? `h-${Date.now()}`).slice(0, 60),
          nick,
          building: Math.min(YARD_HOUSES.length, Math.max(1, Number(item.building) || 1)),
          role: String(item.role ?? 'Помощник').trim().slice(0, 80) || 'Помощник',
          canAccessAdmin,
          adminCode: canAccessAdmin ? adminCode : null,
        });
      }
      nextHelpers = sanitized;
    }

    let nextDeadlineIso = current.autoExcludeDeadlineIso;
    let nextAutoExcludedAt = current.autoExcludedAt;
    if (typeof patch.autoExcludeDeadlineIso === 'string') {
      const parsedMs = Date.parse(patch.autoExcludeDeadlineIso);
      if (!Number.isFinite(parsedMs)) {
        res.status(400).json({ error: 'Некорректная дата авто-исключения.' });
        return;
      }
      nextDeadlineIso = patch.autoExcludeDeadlineIso;
      if (parsedMs > Date.now()) {
        nextAutoExcludedAt = null;
      }
    }
    if (patch.autoExcludedAt === null) {
      nextAutoExcludedAt = null;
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
      registrationOpen:
        typeof patch.registrationOpen === 'boolean'
          ? patch.registrationOpen
          : current.registrationOpen,
      autoExcludeEnabled:
        typeof patch.autoExcludeEnabled === 'boolean'
          ? patch.autoExcludeEnabled
          : current.autoExcludeEnabled,
      autoExcludeDeadlineIso: nextDeadlineIso,
      autoExcludedAt: nextAutoExcludedAt,
      checklist: Array.isArray(patch.checklist) ? patch.checklist : current.checklist,
      helpers: nextHelpers,
    };
    await saveSettings(updated);
    res.json(await buildAdminState());
  });

  app.post('/api/admin/broadcast', requireAdmin, async (req, res) => {
    const { audience, templateTitle, message } = req.body as {
      audience: BroadcastAudience;
      templateTitle: string;
      message: string;
    };

    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Текст рассылки не может быть пустым.' });
      return;
    }

    const participants = await getAllParticipants();
    const byId = new Map(participants.map((p) => [p.id, p]));
    const recipients = participants.filter((p) => {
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
      templateTitle: title,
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
    await wipeAllData();
    const settings = await getSettings();
    settings.pairedAt = null;
    settings.pvzAnnouncedAt = null;
    settings.autoExcludedAt = null;
    settings.registrationOpen = Boolean(req.body?.keepRegistrationOpen);
    await saveSettings(settings);
    res.json(await buildAdminState());
  });

  app.get('/api/admin/export/csv', requireAdmin, async (_req, res) => {
    const participants = await getAllParticipants();
    const byId = new Map(participants.map((p) => [p.id, p]));
    const header = [
      'Ник',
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

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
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
