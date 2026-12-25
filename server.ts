import 'dotenv/config';
import { spawn } from 'child_process';
import crypto from 'crypto';
import dns from 'dns';
import express from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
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
  WaveVoteChoice,
} from './src/types.ts';
import {
  ALL_HOUSES,
  AUTO_EXCLUDE_DEADLINE_LABEL,
  DISTRICT_IDS,
  type DistrictId,
  findHouseById,
  formatShortRuDate,
  formatWaveDayLabel,
  getAllowedPvzAddresses,
  getDaysLeftUntilKrasnoyarskDate,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHousesByDistrict,
  getHouseName,
  getKrasnoyarskTodayIso,
  getMaxEntrances,
  getShortPvzLabel,
  isAllowedPvzForMarketplace,
  isValidBuildingForDistrict,
  normalizeDistrictId,
  ORDER_DEADLINE_LABEL,
  parseUserStorageDateInput,
  resolveOrderEtaLabel,
} from './src/lib/houses.ts';
import {
  appendWaveRemindedToken,
  bindParticipantChats,
  clearWaveEscrowOnly,
  createLinkToken,
  createPinCode,
  DB_ENGINE,
  deleteAffiliateOffer,
  deleteParticipantById,
  deletePushSubscriptionByEndpoint,
  getActiveAffiliateOffers,
  getAffiliateOfferById,
  getAllAffiliateOffers,
  getAllParticipantRows,
  getAllParticipants,
  getBroadcasts,
  getNotificationsCount,
  getNotificationsForParticipant,
  getOrCreateWebPushVapidKeys,
  getParticipantRowById,
  getParticipantRowByNick,
  getParticipantsByWaveGroupId,
  getSettings,
  getTestNotifications,
  incrementAffiliateOfferClick,
  initDatabase,
  insertBroadcast,
  insertParticipant,
  type ParticipantRow,
  releaseSingleRescueMember,
  reportIssueById,
  resetToDemoDataset,
  saveSettings,
  setOrderedAtForTest,
  setParticipantEarlyRescueState,
  setParticipantEmergencyPhone,
  setWaveGroupDatesAdmin,
  unlockWaveMembers,
  updateGiftOrderEta,
  updatePairingAssignments,
  updateParticipantGiftStatus,
  updatePreferredMessenger,
  updatePvzStorageDeadline,
  upsertAffiliateOffer,
  upsertPushSubscription,
  wipeAllData,
  wipeDistrictData,
  wipeTestParticipants,
} from './server/db.ts';
import {
  buildOfferOutboundUrl,
  buildOrderEtaKeyboard,
  buildPvzStorageDeadlineKeyboard,
  buildTicketPickupCardForRecipient,
  buildWavePartitions,
  buildWaveSummaryForParticipant,
  formatGiftStatusRussian,
  formatMarketplaceLabel,
  getBotDiagnostics,
  getEffectiveMaxBotUsername,
  getPublicBaseUrl,
  isCodeTimestampFreshToday,
  isMaxEnabled,
  isTelegramEnabled,
  notifyAdminTelegram,
  notifyParticipant,
  ORDER_REMINDER_BUTTONS,
  processConfirmPickedUp,
  formatDrawAssignmentTexts,
  processRecipientBadCode,
  processRecipientChooseDay,
  processRecipientFakeCode,
  processRecipientThankYou,
  processSantaArrivedPvz,
  processSantaNudgeRecipientDay,
  processSantaOrdered,
  processSantaSendCode,
  processWaveVote,
  resolveTelegramChatForUsername,
  restartWaveVoteWithToday,
  runWaveSchedulerTick,
  sanitizePickupCodeText,
  sendDirectAdminMessageToParticipant,
  sendDrawPreviewToTelegram,
  sendMaxText,
  sendParticipantTgCardToAdmin,
  sendPhotoToAdminTelegram,
  sendTelegramText,
  executeGiftReorder,
  sendQuickAdminNudge,
  updateOrderEtaFromAdmin,
  sendTelegramTextDetailed,
  sendWebPushToParticipant,
  startMaxPolling,
  startPickupDayReminderLoop,
  startTelegramPolling,
  stopBotPolling,
  syncConnectedTelegramUsernames,
  TELEGRAM_BOT_USERNAME,
  triggerPvzEarlyRescue,
  type DrawPreviewScenario,
} from './server/messengers.ts';
import {
  buildSmartWavePartitions,
  excludeAndSpliceParticipant,
  insertUnassignedParticipantIntoWave,
  runAutoExcludeSweep,
  startAutoExcludeLoop,
} from './server/automation.ts';
import { renderAnonymizedWaveCirclePngDataUrl } from './server/waveCirclePng.ts';
import { normalizePickupImageDataUrl, normalizePickupImageDataUrlAsync } from './server/pickupCardPng.ts';
import {
  analyzeCatalogCoverage,
  matchGiftOffersForRecipient,
  matchGiftOffersWithDiagnostics,
  parseQuickOfferText,
} from './server/gifts.ts';
import { importOffersFromTelegramChannel } from './server/telegramImport.ts';
import { enrichOfferMetadataFromUrl, parseDeliveryHint } from './server/productMeta.ts';
import { renderGiftOfferThumbPng } from './server/giftThumb.ts';
import {
  renderPickupCardPngBuffer,
  type PickupCardVariant,
} from './server/pickupCardPng.ts';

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

function isRestrictedIpAddress(ip: string): boolean {
  if (!ip) return true;
  const normalized = ip.toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isRestrictedIpAddress(normalized.slice(7));
  }
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return true;
}

async function isPublicHttpUrlSafe(rawUrl: string): Promise<URL | null> {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    if (net.isIP(host)) {
      return isRestrictedIpAddress(host) ? null : parsed;
    }
    const records = await dns.promises.lookup(host, { all: true });
    if (!records || records.length === 0) return null;
    if (records.some((r) => isRestrictedIpAddress(r.address))) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeImageUrlInput(rawUrl: unknown): string {
  const s = typeof rawUrl === 'string' ? rawUrl.trim().slice(0, 1000) : '';
  if (!s || !/^https?:\/\/\S+$/i.test(s)) return '';
  try {
    const parsed = new URL(s);
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || isRestrictedIpAddress(host) && net.isIP(host) !== 0) {
      return '';
    }
    return parsed.href;
  } catch {
    return '';
  }
}

function extractMetaImageFromHtml(html: string, baseUrl: string): string {
  const metaMatches = html.match(/<meta\s+[^>]*>/gi) ?? [];
  for (const tag of metaMatches) {
    const isOgOrTwitter =
      /(?:property|name)\s*=\s*["'](?:og:image|og:image:secure_url|twitter:image|twitter:image:src)["']/i.test(
        tag,
      );
    if (!isOgOrTwitter) continue;
    const contentMatch = tag.match(/content\s*=\s*["']([^"']+)["']/i);
    if (!contentMatch?.[1]) continue;
    const rawCandidate = contentMatch[1].trim().replace(/&amp;/g, '&');
    if (!rawCandidate) continue;
    try {
      const resolved = new URL(rawCandidate, baseUrl).href;
      if (!/^https?:\/\//i.test(resolved)) continue;
      if (/captcha|favicon|logo|placeholder|badge|apple-touch-icon/i.test(resolved)) continue;
      return resolved.slice(0, 1000);
    } catch {
      continue;
    }
  }
  return '';
}

async function resolveOgImageForUrl(targetUrl: string): Promise<string> {
  try {
    let currentUrl = targetUrl.trim();
    for (let hop = 0; hop < 3; hop += 1) {
      const safeUrl = await isPublicHttpUrlSafe(currentUrl);
      if (!safeUrl) return '';
      const res = await fetch(safeUrl.href, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9',
        },
        signal: AbortSignal.timeout(3000),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return '';
        currentUrl = new URL(loc, safeUrl.href).href;
        continue;
      }
      if (!res.ok) return '';
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('application/xhtml')) return '';
      const html = (await res.text()).slice(0, 260_000);
      return extractMetaImageFromHtml(html, safeUrl.href);
    }
    return '';
  } catch {
    return '';
  }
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
    adminTelegramConfigured: Boolean(process.env.TELEGRAM_ADMIN_CHAT_ID?.trim()),
    botDiagnostics: getBotDiagnostics(),
  };
}

async function buildPublicStats(): Promise<PublicStatsResponse> {
  const settings = await getSettings();
  const participants = (await getAllParticipants()).filter((p) => !p.isTest);
  const main = participants.filter((p) => !p.isReserveSanta && !p.isExcluded);
  const reserve = participants.filter((p) => p.isReserveSanta);
  const orderedCount = main.filter(
    (p) => p.giftStatus !== 'pending' && !(p.giftStatus === 'issue' && !p.orderMarketplace),
  ).length;
  const arrivedCount = main.filter(
    (p) =>
      p.giftStatus === 'arrived_pvz' ||
      p.giftStatus === 'pickup_day_chosen' ||
      p.giftStatus === 'code_sent' ||
      p.giftStatus === 'picked_up',
  ).length;
  const pickedUpCount = main.filter((p) => p.giftStatus === 'picked_up').length;
  if (pickedUpCount >= 1 && !settings.virtualPickupStartedAt) {
    const allRows = await getAllParticipantRows();
    const earliestPickedAt = allRows
      .filter(
        (r) =>
          !r.is_test &&
          !r.is_reserve_santa &&
          !r.is_excluded &&
          r.gift_status === 'picked_up' &&
          r.picked_up_at,
      )
      .map((r) => r.picked_up_at as string)
      .sort()[0];
    settings.virtualPickupStartedAt = earliestPickedAt || new Date().toISOString();
    await saveSettings(settings);
  } else if (pickedUpCount < 1 && settings.virtualPickupStartedAt) {
    settings.virtualPickupStartedAt = null;
    await saveSettings(settings);
  }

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
    autoExcludeEnabled: settings.autoExcludeEnabled,
    autoExcludeDeadlineIso: settings.autoExcludeDeadlineIso,
    totalMainParticipants: main.length,
    totalReserveSantas: reserve.length,
    orderedCount,
    arrivedCount,
    pickedUpCount,
    virtualPickupStartedAt: settings.virtualPickupStartedAt ?? null,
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
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  // Express 4 does not catch rejected promises returned by async route handlers.
  // Wrap async route registrations so any unhandled rejection routes cleanly to error middleware
  // instead of hanging requests until Nginx returns 502/504.
  const wrapAsyncHandler = (fn: unknown): unknown => {
    if (typeof fn !== 'function' || fn.length >= 4) return fn;
    return function wrappedHandler(
      this: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) {
      try {
        const result = (fn as express.RequestHandler).call(this, req, res, next) as unknown;
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          (result as Promise<unknown>).catch(next);
        }
      } catch (err) {
        next(err);
      }
    };
  };

  for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
    const orig = app[method].bind(app);
    (app as unknown as Record<string, (...args: unknown[]) => unknown>)[method] = (
      routePath: unknown,
      ...handlers: unknown[]
    ) => {
      if (method === 'get' && handlers.length === 0) {
        return (orig as (key: unknown) => unknown)(routePath);
      }
      const wrapped = handlers.map((h) =>
        Array.isArray(h) ? h.map(wrapAsyncHandler) : wrapAsyncHandler(h),
      );
      return (orig as (path: unknown, ...rest: unknown[]) => unknown)(routePath, ...wrapped);
    };
  }

  app.get('/sw.js', (_req, res) => {
    const distSw = path.join(__dirname, 'dist', 'sw.js');
    const publicSw = path.join(__dirname, 'public', 'sw.js');
    const swPath =
      process.env.NODE_ENV === 'production' && fs.existsSync(distSw) ? distSw : publicSw;
    if (!fs.existsSync(swPath)) {
      res.status(404).type('application/javascript').send('// sw not found');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(swPath);
  });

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

  app.get('/api/preview/pickup-card.png', (req, res) => {
    const rawVariant = typeof req.query.variant === 'string' ? req.query.variant : 'ticket';
    const variant: PickupCardVariant =
      rawVariant === 'emerald' || rawVariant === 'pass' ? rawVariant : 'ticket';
    const rawMp = typeof req.query.mp === 'string' ? req.query.mp : 'wb';
    const marketplace: MarketplaceType = rawMp === 'ozon' ? 'ozon' : 'wb';

    const png = renderPickupCardPngBuffer({
      variant,
      recipientNick: '@marina_k',
      marketplace,
      pvzAddress:
        marketplace === 'ozon'
          ? 'ул. Героев Донбасса, д. 1 (Светлый)'
          : 'ул. Героев Донбасса, д. 5 (Светлый)',
      pickupHours: '09:00–21:00',
      dayLabel: 'Сегодня, 18 дек',
      codeText: marketplace === 'ozon' ? '58104' : '49217',
      waveLabel: 'Светлый · Волна 2',
    });

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.send(png);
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

    const isDistrictPaired = Boolean(settings.districts?.[district]?.pairedAt ?? settings.pairedAt);
    if (isDistrictPaired) {
      void notifyAdminTelegram(
        `🆕 Поздняя регистрация после жеребьёвки (${getDistrictMeta(district).shortName}): ${resolved.nick} (${getHouseName(bld)}, подъезд ${ent})\n` +
          `• Зайдите в /admin → Участники и нажмите «Встроить в круг».`,
      ).catch(() => {});
    }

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

    const [settings, recRow, notifications, allRows] = await Promise.all([
      getSettings(),
      resolveRecipientRowForSanta(row),
      getNotificationsForParticipant(row.id),
      getAllParticipantRows(),
    ]);
    const myDistrict = normalizeDistrictId(row.district, Number(row.building));
    const dSettings = settings.districts?.[myDistrict];
    const waveSummary = await buildWaveSummaryForParticipant(row, allRows);
    const recipientWaveSummary = !recRow
      ? null
      : recRow.wave_group_id && recRow.wave_group_id === row.wave_group_id && waveSummary
        ? waveSummary
        : await buildWaveSummaryForParticipant(recRow, allRows);

    // STRICT ESCROW MASKING: never expose incoming pickup code/QR until wave unlocks simultaneously
    const waveLocked = Boolean(
      row.wave_group_id &&
        !row.wave_unlocked_at &&
        row.gift_status !== 'code_sent' &&
        row.gift_status !== 'picked_up',
    );
    const todayKrasnoyarskIso = getKrasnoyarskTodayIso();

    let recommendedGifts: NeighborLookupResponse['recommendedGifts'] = undefined;
    if (
      recRow &&
      !row.is_excluded &&
      (recRow.gift_status === 'pending' || recRow.gift_status === 'issue')
    ) {
      const activeOffers = await getActiveAffiliateOffers();
      const matched = matchGiftOffersForRecipient(
        { id: recRow.id, nick: recRow.nick, interests: recRow.interests, wishes: recRow.wishes },
        activeOffers,
        { limit: 3, affiliateSettings: settings.affiliate },
      );
      if (matched.length > 0) {
        recommendedGifts = matched;
      }
    }

    const effectivePairedAt =
      (dSettings ? dSettings.pairedAt : settings.pairedAt) ||
      (row.is_test && row.assigned_recipient_id ? row.registered_at : null);

    const waveHasEarlyRescue = Boolean(
      row.wave_group_id &&
        allRows.some(
          (m) =>
            m.wave_group_id === row.wave_group_id &&
            !m.is_excluded &&
            !m.is_reserve_santa &&
            Boolean(m.early_rescue_state),
        ),
    );
    const emergencyPhoneRequested = Boolean(
      waveHasEarlyRescue &&
        !row.emergency_phone &&
        recRow &&
        !recRow.is_excluded &&
        !recRow.covered_by_reserve_id &&
        (recRow.gift_status === 'ordered' || recRow.gift_status === 'not_ordered'),
    );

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
        orderEtaLabel: row.order_eta_label ?? null,
        pvzArrivedAt: row.pvz_arrived_at ?? null,
        pvzStorageDeadlineDate: row.pvz_storage_deadline_date ?? null,
        pvzStorageDeadlineSource:
          row.pvz_storage_deadline_source === 'exact' || row.pvz_storage_deadline_source === 'estimated'
            ? row.pvz_storage_deadline_source
            : null,
        earlyRescueState:
          row.early_rescue_state === 'pledge_required' ||
          row.early_rescue_state === 'active_owed' ||
          row.early_rescue_state === 'mutual_escrow' ||
          row.early_rescue_state === 'completed'
            ? row.early_rescue_state
            : null,
        pickupTargetDate: row.pickup_target_date ?? null,
        pickupDayLabel: row.pickup_day_label ?? null,
        pickupCodeText: waveLocked ? null : sanitizePickupCodeText(row.pickup_code_text),
        pickupQrImage: waveLocked
          ? null
          : (normalizePickupImageDataUrl(row.pickup_qr_image) ?? row.pickup_qr_image ?? null),
        issueNote: row.issue_note,
        isExcluded: Boolean(row.is_excluded),
        waveGroupId: row.wave_group_id ?? null,
        waveVote:
          row.wave_vote === 'day1' ||
          row.wave_vote === 'day2' ||
          row.wave_vote === 'day3' ||
          row.wave_vote === 'any'
            ? row.wave_vote
            : null,
        waveDay1Date: row.wave_day1_date ?? null,
        waveDay2Date: row.wave_day2_date ?? null,
        waveDay3Date: row.wave_day3_date ?? null,
        waveAgreedDate: row.wave_agreed_date ?? null,
        waveCodeSubmittedAt: row.wave_code_submitted_at ?? null,
        waveUnlockedAt: row.wave_unlocked_at ?? null,
        freshCodeRequestedAt: row.fresh_code_requested_at ?? null,
        santaThanksSent: (row.wave_reminded_mask ?? '').split(',').includes('santa_thanks_sent'),
        prePickupVerified: (row.wave_reminded_mask ?? '').split(',').includes('pvz_paid_ok'),
        botBlockedAt: row.bot_blocked_at ?? null,
        botBlockedChannel:
          row.bot_blocked_channel === 'max' || row.bot_blocked_channel === 'telegram'
            ? row.bot_blocked_channel
            : null,
        botBlockedReason: row.bot_blocked_reason ?? null,
        emergencyPhone: row.emergency_phone ?? null,
        emergencyPhoneRequested,
        reorderedAt: row.reordered_at ?? null,
        isTest: Boolean(row.is_test),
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
            orderEtaLabel: recRow.order_eta_label ?? null,
            pvzArrivedAt: recRow.pvz_arrived_at ?? null,
            pvzStorageDeadlineDate: recRow.pvz_storage_deadline_date ?? null,
            pvzStorageDeadlineSource:
              recRow.pvz_storage_deadline_source === 'exact' ||
              recRow.pvz_storage_deadline_source === 'estimated'
                ? recRow.pvz_storage_deadline_source
                : null,
            earlyRescueState:
              recRow.early_rescue_state === 'pledge_required' ||
              recRow.early_rescue_state === 'active_owed' ||
              recRow.early_rescue_state === 'mutual_escrow' ||
              recRow.early_rescue_state === 'completed'
                ? recRow.early_rescue_state
                : null,
            pickupTargetDate: recRow.pickup_target_date ?? null,
            pickupDayLabel: recRow.pickup_day_label ?? null,
            pickupCodeText:
              !row.is_test &&
              recRow.gift_status === 'pickup_day_chosen' &&
              recRow.wave_code_submitted_at &&
              !isCodeTimestampFreshToday(recRow.wave_code_submitted_at)
                ? null
                : sanitizePickupCodeText(recRow.pickup_code_text),
            hasPickupQrImage:
              !row.is_test &&
              recRow.gift_status === 'pickup_day_chosen' &&
              recRow.wave_code_submitted_at &&
              !isCodeTimestampFreshToday(recRow.wave_code_submitted_at)
                ? false
                : Boolean(recRow.pickup_qr_image),
            waveGroupId: recRow.wave_group_id ?? null,
            waveCodeSubmittedAt:
              !row.is_test &&
              recRow.gift_status === 'pickup_day_chosen' &&
              recRow.wave_code_submitted_at &&
              !isCodeTimestampFreshToday(recRow.wave_code_submitted_at)
                ? null
                : (recRow.wave_code_submitted_at ?? null),
            waveUnlockedAt: recRow.wave_unlocked_at ?? null,
            freshCodeRequestedAt: recRow.fresh_code_requested_at ?? null,
            waveVote:
              recRow.wave_vote === 'day1' ||
              recRow.wave_vote === 'day2' ||
              recRow.wave_vote === 'day3' ||
              recRow.wave_vote === 'any'
                ? recRow.wave_vote
                : null,
          }
        : null,
      wave: waveSummary,
      recipientWave: recipientWaveSummary,
      isDayReached:
        Boolean(recRow?.fresh_code_requested_at) ||
        !recRow?.pickup_target_date ||
        recRow.pickup_target_date <= todayKrasnoyarskIso,
      recommendedGifts,
      affiliateDisclosure: settings.affiliate?.disclosureNote,
      notifications,
      settings: {
        pickupLocation: settings.pickupLocation,
        pickupHours: settings.pickupHours,
        pairedAt: effectivePairedAt,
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

  const escapeHtmlAttr = (value: string): string =>
    value
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const bgOfferEnrichLastTry = new Map<string, number>();

  interface TgCrawlerHit {
    ts: number;
    kind: 'og' | 'image';
    offerId: string;
    ua: string;
    ipHint: string;
    imageMode?: 'local' | 'cdn' | 'thumb';
  }
  const tgCrawlerHits: TgCrawlerHit[] = [];

  function recordTgCrawlerHit(hit: Omit<TgCrawlerHit, 'ts'>): void {
    tgCrawlerHits.unshift({
      ts: Date.now(),
      ...hit,
      ua: hit.ua.slice(0, 120),
      ipHint: hit.ipHint.slice(0, 48),
    });
    if (tgCrawlerHits.length > 20) {
      tgCrawlerHits.length = 20;
    }
  }

  function detectRawImageMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
    if (buf.length < 12) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return 'image/webp';
    }
    return null;
  }

  async function convertWebpToJpeg(buf: Buffer): Promise<Buffer | null> {
    return new Promise((resolve) => {
      try {
        const child = spawn('ffmpeg', [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'webp',
          '-i',
          'pipe:0',
          '-frames:v',
          '1',
          '-f',
          'image2',
          '-vcodec',
          'mjpeg',
          '-q:v',
          '3',
          'pipe:1',
        ]);
        const chunks: Buffer[] = [];
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try {
              child.kill('SIGKILL');
            } catch {
              // ignore
            }
            resolve(null);
          }
        }, 3000);

        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.on('error', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        });
        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (code === 0 && chunks.length > 0) {
            const out = Buffer.concat(chunks);
            if (detectRawImageMime(out) === 'image/jpeg') {
              resolve(out);
              return;
            }
          }
          resolve(null);
        });
        child.stdin.write(buf);
        child.stdin.end();
      } catch {
        resolve(null);
      }
    });
  }

  interface CachedProxyImage {
    buffer: Buffer;
    mime: string;
    expiresAt: number;
    source: 'local' | 'cdn';
    imageUrl: string;
  }
  const giftImageProxyCache = new Map<string, CachedProxyImage>();

  async function resolveGiftImageBinary(offer: {
    id: string;
    title: string;
    keywords: string;
    marketplace: MarketplaceType;
    priceRub: number;
    priceSource?: 'default' | 'parsed' | 'fetched' | 'manual';
    imageUrl?: string;
  }): Promise<{ buffer: Buffer; mime: string; mode: 'local' | 'cdn' | 'thumb' }> {
    const rawImg = offer.imageUrl?.trim() || '';

    // 1. Local stored photo (/api/gift-photo/...)
    const localMatch = rawImg.match(/\/api\/gift-photo\/([a-zA-Z0-9._-]+\.(?:jpg|jpeg|png|webp))(?:\?.*)?$/i);
    if (localMatch?.[1]) {
      const localPath = path.join(process.cwd(), 'data', 'offer-photos', localMatch[1]);
      if (fs.existsSync(localPath)) {
        try {
          const buf = fs.readFileSync(localPath);
          const mime = detectRawImageMime(buf);
          if (mime) {
            return { buffer: buf, mime, mode: 'local' };
          }
        } catch {
          // fallback below
        }
      }
    }

    // 2. Cached CDN image
    const cached = giftImageProxyCache.get(offer.id);
    if (cached && cached.imageUrl === rawImg && cached.expiresAt > Date.now()) {
      return { buffer: cached.buffer, mime: cached.mime, mode: cached.source };
    }

    // 3. External CDN URL fetch (fast 1.5s timeout so Telegram crawler never times out)
    if (rawImg && /^https?:\/\/\S+/i.test(rawImg)) {
      try {
        const safeUrl = await isPublicHttpUrlSafe(rawImg);
        if (safeUrl) {
          const referer =
            offer.marketplace === 'wb' ? 'https://www.wildberries.ru/' : 'https://www.ozon.ru/';
          const imgRes = await fetch(safeUrl.href, {
            method: 'GET',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'image/jpeg,image/png,image/webp,image/*,*/*;q=0.8',
              Referer: referer,
            },
            signal: AbortSignal.timeout(1500),
          });
          if (imgRes.ok) {
            const ab = await imgRes.arrayBuffer();
            if (ab.byteLength > 256 && ab.byteLength <= 5 * 1024 * 1024) {
              let buf: Buffer = Buffer.from(ab);
              let mime = detectRawImageMime(buf);
              if (mime === 'image/webp') {
                const jpg = await convertWebpToJpeg(buf);
                if (jpg) {
                  buf = jpg;
                  mime = 'image/jpeg';
                }
              }
              if (mime) {
                if (giftImageProxyCache.size >= 120) {
                  const oldestKey = giftImageProxyCache.keys().next().value;
                  if (oldestKey) giftImageProxyCache.delete(oldestKey);
                }
                giftImageProxyCache.set(offer.id, {
                  buffer: buf,
                  mime,
                  expiresAt: Date.now() + 30 * 60 * 1000,
                  source: 'cdn',
                  imageUrl: rawImg,
                });
                return { buffer: buf, mime, mode: 'cdn' };
              }
            }
          }
        }
      } catch {
        // Fallback to generated square thumbnail
      }
    }

    // 4. Clean 240x240 generated PNG fallback
    const png = renderGiftOfferThumbPng({
      id: offer.id,
      title: offer.title,
      keywords: offer.keywords,
      marketplace: offer.marketplace === 'wb' ? 'wb' : 'ozon',
      priceRub: offer.priceRub,
      priceSource: offer.priceSource,
    });
    return { buffer: png, mime: 'image/png', mode: 'thumb' };
  }

  app.get('/api/gift-photo/:filename', (req, res) => {
    const rawName = String(req.params.filename ?? '').trim();
    if (!/^[a-zA-Z0-9._-]+\.(?:jpg|jpeg|png|webp)$/i.test(rawName)) {
      res.status(404).send('Not found');
      return;
    }
    const filePath = path.join(process.cwd(), 'data', 'offer-photos', rawName);
    if (!fs.existsSync(filePath)) {
      res.status(404).send('Not found');
      return;
    }
    const ext = path.extname(rawName).toLowerCase();
    const mime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(filePath);
  });

  app.get('/api/gift-image/:id', async (req, res) => {
    const rawId = String(req.params.id ?? '')
      .replace(/\.(?:png|jpe?g)$/i, '')
      .trim()
      .slice(0, 80);
    if (!rawId || rawId.startsWith('fallback-')) {
      res.status(404).send('Not found');
      return;
    }
    const offer = await getAffiliateOfferById(rawId);
    if (!offer) {
      res.status(404).send('Not found');
      return;
    }
    const resolved = await resolveGiftImageBinary(offer);
    const ua = String(req.headers['user-agent'] ?? '');
    if (
      /telegrambot|twitterbot|facebookexternalhit|vkshare|whatsapp|slackbot|discordbot|applebot|bot\b|crawler|spider|preview|curl|wget/i.test(
        ua,
      )
    ) {
      recordTgCrawlerHit({
        kind: 'image',
        offerId: offer.id,
        ua,
        ipHint: String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? ''),
        imageMode: resolved.mode,
      });
    }
    res
      .status(200)
      .setHeader('Content-Type', resolved.mime)
      .setHeader('Content-Length', String(resolved.buffer.length))
      .setHeader('X-Gift-Image-Mode', resolved.mode)
      .setHeader('Cache-Control', 'public, max-age=3600')
      .send(resolved.buffer);
  });

  app.get(['/api/gift-thumb/:id.png', '/api/gift-thumb/:id'], async (req, res) => {
    const rawId = String(req.params.id ?? '').replace(/\.png$/i, '').trim().slice(0, 80);
    if (!rawId || rawId.startsWith('fallback-')) {
      res.status(404).send('Not found');
      return;
    }
    const offer = await getAffiliateOfferById(rawId);
    if (!offer) {
      res.status(404).send('Not found');
      return;
    }
    const png = renderGiftOfferThumbPng({
      id: offer.id,
      title: offer.title,
      keywords: offer.keywords,
      marketplace: offer.marketplace === 'wb' ? 'wb' : 'ozon',
      priceRub: offer.priceRub,
      priceSource: offer.priceSource,
    });
    res
      .status(200)
      .setHeader('Content-Type', 'image/png')
      .setHeader('Cache-Control', 'public, max-age=3600')
      .send(png);
  });

  app.get('/api/gift-go/:id', async (req, res) => {
    const offerId = String(req.params.id ?? '').trim().slice(0, 80);
    if (!offerId || offerId.startsWith('fallback-')) {
      res.status(404).send('Not found');
      return;
    }

    const offer = await getAffiliateOfferById(offerId);
    if (!offer || !/^https?:\/\/\S+/i.test(offer.affiliateUrl)) {
      res.status(404).send('Offer not found');
      return;
    }

    const ua = String(req.headers['user-agent'] ?? '');
    const isPreviewOrBot =
      req.method === 'HEAD' ||
      /telegrambot|twitterbot|facebookexternalhit|vkshare|whatsapp|slackbot|discordbot|applebot|bot\b|crawler|spider|preview|curl|wget|headless/i.test(
        ua,
      );

    if (isPreviewOrBot) {
      recordTgCrawlerHit({
        kind: 'og',
        offerId: offer.id,
        ua,
        ipHint: String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? ''),
      });

      const mpName = offer.marketplace === 'wb' ? 'Wildberries' : 'Ozon';
      const descParts: string[] = [];
      if (offer.priceSource && offer.priceSource !== 'default') {
        descParts.push(`${offer.priceRub} ₽`);
      }
      if (
        offer.deliverySource &&
        offer.deliverySource !== 'default' &&
        offer.deliveryLabel?.trim()
      ) {
        descParts.push(offer.deliveryLabel.trim());
      }
      if (offer.rating) {
        descParts.push(`★${offer.rating.toFixed(1)}`);
      }
      if (descParts.length === 0) {
        descParts.push(`Подарок для Тайного Санты на ${mpName}`);
      } else if (descParts.length === 1) {
        descParts.push(`Подборка Тайного Санты · ${mpName}`);
      }

      const titleText = offer.title?.trim() || `Товар на ${mpName}`;
      const descText = descParts.join(' · ');
      const rawVersion = typeof req.query.v === 'string' ? req.query.v.trim() : '';
      const versionSuffix = /^[a-z0-9_-]{1,24}$/i.test(rawVersion) ? `?v=${rawVersion}` : '';
      const publicBase = getPublicBaseUrl();
      const externalImageUrl =
        offer.imageUrl && /^https?:\/\/\S+/i.test(offer.imageUrl)
          ? offer.imageUrl.trim()
          : '';
      const proxiedImageUrl = `${publicBase}/api/gift-image/${encodeURIComponent(offer.id)}.png${versionSuffix}`;
      const hasExternalOrLocalImg = Boolean(externalImageUrl);
      const selfUrl = `${publicBase}/api/gift-go/${encodeURIComponent(offer.id)}${versionSuffix}`;

      const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtmlAttr(titleText)}</title>
  <meta name="description" content="${escapeHtmlAttr(descText)}" />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="ru_RU" />
  <meta property="og:site_name" content="${escapeHtmlAttr(mpName)}" />
  <meta property="og:title" content="${escapeHtmlAttr(titleText)}" />
  <meta property="og:description" content="${escapeHtmlAttr(descText)}" />
  <meta property="og:url" content="${escapeHtmlAttr(selfUrl)}" />
  <meta property="og:image" content="${escapeHtmlAttr(proxiedImageUrl)}" />
  ${!hasExternalOrLocalImg ? '<meta property="og:image:type" content="image/png" />\n  <meta property="og:image:width" content="240" />\n  <meta property="og:image:height" content="240" />' : ''}
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${escapeHtmlAttr(titleText)}" />
  <meta name="twitter:description" content="${escapeHtmlAttr(descText)}" />
  <meta name="twitter:image" content="${escapeHtmlAttr(proxiedImageUrl)}" />
</head>
<body>
  <h1>${escapeHtmlAttr(titleText)}</h1>
  <p>${escapeHtmlAttr(descText)}</p>
  <p><a href="${escapeHtmlAttr(offer.affiliateUrl)}">${escapeHtmlAttr(titleText)}</a></p>
</body>
</html>`;

      res
        .status(200)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .setHeader('Cache-Control', 'public, max-age=120')
        .send(html);

      // Non-blocking background enrichment at most once per hour if image is still missing
      if (!externalImageUrl) {
        const lastTry = bgOfferEnrichLastTry.get(offer.id) ?? 0;
        if (Date.now() - lastTry > 60 * 60 * 1000) {
          bgOfferEnrichLastTry.set(offer.id, Date.now());
          void (async () => {
            try {
              const fetched = await enrichOfferMetadataFromUrl(offer.affiliateUrl, offer.marketplace);
              if (!fetched) return;
              const nextImageUrl = offer.imageUrl || fetched.imageUrl || '';
              const validPrice =
                typeof fetched.priceRub === 'number' &&
                fetched.priceRub >= 100 &&
                fetched.priceRub <= 20000
                  ? fetched.priceRub
                  : undefined;
              const nextPriceRub =
                offer.priceSource === 'default' && validPrice ? validPrice : offer.priceRub;
              const nextPriceSource =
                offer.priceSource === 'default' && validPrice ? 'fetched' : offer.priceSource;
              const nextDeliveryLabel =
                offer.deliverySource === 'default' && fetched.deliveryLabel
                  ? fetched.deliveryLabel
                  : offer.deliveryLabel;
              const nextDeliveryDays =
                offer.deliverySource === 'default' && fetched.deliveryDaysMax
                  ? fetched.deliveryDaysMax
                  : offer.deliveryDaysMax;
              const nextDeliverySource =
                offer.deliverySource === 'default' && fetched.deliveryLabel
                  ? 'fetched'
                  : offer.deliverySource;
              if (
                nextImageUrl !== (offer.imageUrl || '') ||
                nextPriceRub !== offer.priceRub ||
                nextDeliveryLabel !== offer.deliveryLabel
              ) {
                await upsertAffiliateOffer({
                  ...offer,
                  priceRub: nextPriceRub,
                  priceSource: nextPriceSource,
                  deliveryDaysMax: nextDeliveryDays,
                  deliveryLabel: nextDeliveryLabel,
                  deliverySource: nextDeliverySource,
                  imageUrl: nextImageUrl,
                });
              }
            } catch {
              // Ignore background enrichment failure
            }
          })();
        }
      }
      return;
    }

    try {
      await incrementAffiliateOfferClick(offer.id);
    } catch (err) {
      console.warn('[GiftGo] Error incrementing click:', err);
    }

    res.redirect(302, offer.affiliateUrl);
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

  app.get('/api/public/push-key', async (_req, res) => {
    try {
      const vapid = await getOrCreateWebPushVapidKeys();
      res.json({ enabled: true, publicKey: vapid.publicKey });
    } catch {
      res.status(500).json({ enabled: false, error: 'Не удалось подготовить ключ уведомлений.' });
    }
  });

  app.post('/api/public/push-subscribe', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    const sub = req.body?.subscription as
      | { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
      | undefined;
    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';

    const decodeKeyLen = (val: string) => {
      try {
        const b64 = val.replace(/-/g, '+').replace(/_/g, '/');
        return Buffer.from(b64, 'base64').length;
      } catch {
        return 0;
      }
    };

    if (
      !/^https:\/\/\S+$/i.test(endpoint) ||
      decodeKeyLen(p256dh) !== 65 ||
      decodeKeyLen(auth) < 16
    ) {
      res.status(400).json({ error: 'Некорректная подписка на push-уведомления.' });
      return;
    }

    await upsertPushSubscription({
      participantId: row.id,
      endpoint,
      p256dh,
      auth,
      userAgent: String(req.headers['user-agent'] ?? ''),
    });

    // Respond immediately without waiting on external FCM/Apple/Mozilla push endpoints
    // so slow or blocked outbound push connections can never stall the site or trigger 502/504.
    if (req.body?.sendWelcome) {
      void sendWebPushToParticipant(
        row.id,
        {
          title: 'Тайный Санта — уведомления включены',
          body: 'Теперь важные сообщения по игре (и напоминания о боте) придут прямо в браузер!',
          url: '/',
          tag: 'santa-welcome',
        },
        { timeoutMs: 4500 },
      ).catch(() => 0);
    }

    res.json({ ok: true });
  });

  app.post('/api/public/push-unsubscribe', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (endpoint) {
      await deletePushSubscriptionByEndpoint(endpoint);
    }
    res.json({ ok: true });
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

    if (!row.is_test) {
      const rowDistrict = normalizeDistrictId(row.district, Number(row.building));
      void notifyAdminTelegram(
        `🆘 Обращение с сайта (${getDistrictMeta(rowDistrict).shortName}) от ${row.nick}:\n«${note}»`,
      ).catch(() => {});
    }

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

    const etaLabel =
      typeof req.body?.etaLabel === 'string'
        ? resolveOrderEtaLabel(req.body.etaLabel)
        : undefined;
    const result = await processSantaOrdered({
      santaId: row.id,
      marketplace: marketplace as MarketplaceType,
      pvzAddress,
      ...(etaLabel !== undefined ? { etaLabel } : {}),
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось сохранить заказ.' });
      return;
    }
    res.json({
      ok: true,
      ...(result.updated
        ? {
            message: result.changed
              ? 'Новый ПВЗ сохранён и получателю отправлено уведомление!'
              : 'Адрес ПВЗ остался прежним.',
          }
        : {}),
    });
  });

  // Step 3a+: Santa silently sets/updates estimated arrival date for an existing ordered gift (no extra notifications)
  app.post('/api/public/gift/eta', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;
    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }
    const rec = await resolveRecipientRowForSanta(row);
    if (!rec) {
      res.status(400).json({ error: 'Получатель пока не назначен.' });
      return;
    }
    if (rec.gift_status !== 'ordered') {
      res.status(400).json({ error: 'Срок доставки можно указать, пока подарок в пути.' });
      return;
    }
    const etaLabel = resolveOrderEtaLabel(
      typeof req.body?.etaLabel === 'string' ? req.body.etaLabel : null,
    );
    await updateGiftOrderEta(rec.id, etaLabel);
    res.json({
      ok: true,
      etaLabel,
      message: etaLabel
        ? `Примерную дату доставки сохранили: ${etaLabel}`
        : 'Примерная дата доставки очищена.',
    });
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

    const rawDeadline =
      typeof req.body?.storageDeadlineDate === 'string'
        ? parseUserStorageDateInput(req.body.storageDeadlineDate)
        : null;
    const result = await processSantaArrivedPvz({
      santaId: row.id,
      ...(rawDeadline
        ? { storageDeadlineDate: rawDeadline, storageDeadlineSource: 'exact' as const }
        : {}),
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось обновить статус.' });
      return;
    }
    const mpLbl = result.mpLabel || 'WB/Ozon';
    const message = result.inWave
      ? result.voteStarted
        ? `Все подарки круга (${result.waveTotal}/${result.waveTotal}) в ПВЗ — выберите общий день на Шаге 5! Скриншот QR заранее НЕ делайте: код на ${mpLbl} меняется каждый день.`
        : `Подарок отмечен в ПВЗ (${result.waveArrived ?? 1} из ${result.waveTotal ?? 3} в кругу)! Ждём остальные посылки. Скриншот QR заранее НЕ сохраняйте — свежий код понадобится только утром в день выдачи.`
      : `Подарок отмечен в ПВЗ! Ждём, когда получатель выберет день. Скриншот QR заранее НЕ делайте — код на ${mpLbl} обновляется каждые сутки.`;
    res.json({ ok: true, message, storageDeadlineDate: result.storageDeadlineDate ?? null });
  });

  // Step 3b+: Santa sets exact "Забрать до" storage deadline date from WB/Ozon app
  app.post('/api/public/gift/storage-deadline', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;
    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }
    const rec = await resolveRecipientRowForSanta(row);
    if (!rec) {
      res.status(400).json({ error: 'Получатель пока не назначен.' });
      return;
    }
    if (
      rec.gift_status !== 'arrived_pvz' &&
      rec.gift_status !== 'pickup_day_chosen' &&
      rec.gift_status !== 'code_sent'
    ) {
      res.status(400).json({ error: 'Срок хранения можно указать после прибытия заказа в ПВЗ.' });
      return;
    }
    const parsedIso = parseUserStorageDateInput(String(req.body?.storageDeadlineDate ?? ''));
    if (!parsedIso) {
      res.status(400).json({ error: 'Укажите корректную дату хранения (например, 26.12).' });
      return;
    }
    const daysLeft = getDaysLeftUntilKrasnoyarskDate(parsedIso);
    if (daysLeft !== null && daysLeft <= 6 && req.body?.confirmShort !== true) {
      res.status(400).json({
        error: `Вы указали очень близкую дату (до ${formatShortRuDate(parsedIso)}, осталось ${daysLeft} дн.). Укажите именно крайний срок возврата «Забрать до ...» из WB/Ozon, а не желаемый день выдачи.`,
        needsConfirmation: true,
        parsedDate: parsedIso,
        daysLeft,
      });
      return;
    }
    await updatePvzStorageDeadline(rec.id, parsedIso, 'exact');
    if (
      daysLeft !== null &&
      daysLeft >= 4 &&
      (rec.early_rescue_state === 'pledge_required' || rec.early_rescue_state === 'mutual_escrow') &&
      !rec.wave_unlocked_at &&
      !rec.wave_code_submitted_at
    ) {
      await setParticipantEarlyRescueState(rec.id, null);
    }
    res.json({
      ok: true,
      storageDeadlineDate: parsedIso,
      message: `Подтверждена дата «Забрать до ${formatShortRuDate(parsedIso)}»!`,
    });
  });

  // Step 4+: Recipient accepts early rescue pledge in web cabinet
  app.post('/api/public/gift/rescue-pledge', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;
    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }
    await setParticipantEarlyRescueState(row.id, 'active_owed');
    if (row.wave_code_submitted_at && row.gift_status !== 'code_sent' && row.gift_status !== 'picked_up') {
      await releaseSingleRescueMember({
        recipientId: row.id,
        unlockedAt: new Date().toISOString(),
      });
    }
    res.json({
      ok: true,
      message: row.wave_code_submitted_at
        ? 'Обязательство принято — код выдачи открыт!'
        : 'Обязательство принято — как только Санта отправит код, он сразу откроется!',
    });
  });

  // Step 3b+: Santa nudges recipient to choose pickup day
  app.post('/api/public/gift/nudge-day', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }

    const result = await processSantaNudgeRecipientDay(row.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить напоминание.' });
      return;
    }
    res.json({ ok: true, unlinked: Boolean(result.unlinked) });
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

    if (req.body?.verifiedPvzAndPaid === true) {
      await appendWaveRemindedToken(row.id, 'pvz_paid_ok');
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

    const rawCode = sanitizePickupCodeText(
      typeof req.body?.codeText === 'string' ? req.body.codeText.trim().slice(0, 60) : '',
    );
    const rawQr = typeof req.body?.qrImage === 'string' ? req.body.qrImage.trim() : '';

    let normalizedQr: string | null = null;
    if (rawQr) {
      const validDataUrl = /^data:(?:image\/(?:png|jpeg|jpg|webp|heic|heif|avif|bmp|gif|tiff)|application\/octet-stream)?;base64,[A-Za-z0-9+/=\s]+$/i.test(rawQr);
      if (!validDataUrl || rawQr.length > 28_000_000) {
        res.status(400).json({
          error: 'Некорректный файл QR-кода (разрешены PNG/JPG/WEBP/HEIC до 20 МБ).',
        });
        return;
      }
      normalizedQr = await normalizePickupImageDataUrlAsync(rawQr);
      if (!normalizedQr) {
        res.status(400).json({
          error: 'Не удалось обработать это изображение — попробуйте обычный скриншот экрана.',
        });
        return;
      }
    }

    if (!normalizedQr) {
      res.status(400).json({
        error:
          'Прикрепите свежий скриншот QR-кода (WB) или штрих-кода (Ozon) — просто цифры без скриншота не принимаются.',
      });
      return;
    }

    const result = await processSantaSendCode({
      santaId: row.id,
      codeText: rawCode || null,
      qrImage: normalizedQr,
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
    const isSvetlyRecipient =
      role === 'recipient' &&
      normalizeDistrictId(row.district, Number(row.building)) === 'svetly';
    res.json({
      ok: true,
      ...(isSvetlyRecipient
        ? {
            message:
              'Ура! Подарок получен! С наступающим Новым годом! Загляните в общий чат «Светлого» и расскажите соседям, что пришло и что понравилось — вашему Тайному Санте будет очень приятно!',
          }
        : {}),
    });
  });

  // Step 4b+: Recipient sends warm thank-you message to their Santa (and admin live feed)
  app.post('/api/public/gift/thanks', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;
    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }
    const messageText = typeof req.body?.message === 'string' ? req.body.message : '';
    const result = await processRecipientThankYou({
      recipientId: row.id,
      messageText,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить сообщение.' });
      return;
    }
    res.json({
      ok: true,
      message: '💌 Передали ваши тёплые слова вашему Тайному Санте!',
    });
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

  // Step 5 (Wave): Vote for Day 1 / Day 2 / Any day
  app.post('/api/public/gift/wave-vote', async (req, res) => {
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

    const voteRaw = req.body?.vote;
    if (voteRaw !== 'day1' && voteRaw !== 'day2' && voteRaw !== 'day3' && voteRaw !== 'any') {
      res.status(400).json({ error: 'Выберите один из вариантов дня выдачи или «Любой день».' });
      return;
    }

    if (req.body?.verifiedPvzAndPaid === true) {
      await appendWaveRemindedToken(row.id, 'pvz_paid_ok');
    }
    const result = await processWaveVote({
      participantId: row.id,
      vote: voteRaw as WaveVoteChoice,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось сохранить голос.' });
      return;
    }
    res.json({ ok: true, resolvedDate: result.resolvedDate ?? null });
  });

  // Step 5: Report fake / broken pickup code to organizer immediately
  app.post('/api/public/gift/report-fake', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }

    const result = await processRecipientFakeCode(row.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить жалобу.' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/public/emergency-phone', async (req, res) => {
    const row = await authenticateResident(req, res);
    if (!row) return;

    if (row.is_excluded) {
      res.status(403).json({ error: 'Ваше участие аннулировано организатором.' });
      return;
    }

    const rawPhone = String(req.body?.phone ?? '').trim();
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      res.status(400).json({ error: 'Укажите корректный номер телефона (минимум 10 цифр).' });
      return;
    }

    let normalized = rawPhone.slice(0, 32);
    if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
      const d = digits.slice(1);
      normalized = `+7 ${d.slice(0, 3)} ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
    } else if (digits.length === 10) {
      normalized = `+7 ${digits.slice(0, 3)} ${digits.slice(3, 6)}-${digits.slice(6, 8)}-${digits.slice(8, 10)}`;
    }

    await setParticipantEmergencyPhone(row.id, normalized);

    if (!row.is_test) {
      const recRow = await resolveRecipientRowForSanta(row);
      void notifyAdminTelegram(
        `📱 Экстренный телефон (из ЛК) от ${row.nick}: ${normalized}` +
          (recRow ? ` (подарок для ${recRow.nick})` : ''),
      ).catch(() => {});
    }

    res.json({ ok: true, emergencyPhone: normalized });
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

  // Random district-isolated pairing into 3-4 person release waves (excludes isTest)
  app.post('/api/admin/pair', requireAdmin, async (req, res) => {
    const district = normalizeDistrictId(
      typeof req.body?.district === 'string' ? req.body.district : undefined,
    );
    const meta = getDistrictMeta(district);
    const participants = (await getAllParticipants()).filter(
      (p) => p.district === district && !p.isTest,
    );
    const mainParticipants = participants.filter((p) => !p.isReserveSanta && !p.isExcluded);

    if (mainParticipants.length < 3) {
      res.status(400).json({
        error: `В районе «${meta.shortName}» нужно минимум 3 активных основных участника для жеребьёвки.`,
      });
      return;
    }

    const waveChunks = buildSmartWavePartitions(mainParticipants);
    const assignment = new Map<string, string>();
    const waveIdByMember = new Map<string, string>();
    const stamp = Date.now().toString(36).slice(-5);

    waveChunks.forEach((chunk, idx) => {
      const waveId = `w-${district}-${stamp}-${idx + 1}`;
      for (let i = 0; i < chunk.length; i += 1) {
        assignment.set(chunk[i].id, chunk[(i + 1) % chunk.length].id);
        waveIdByMember.set(chunk[i].id, waveId);
      }
    });

    await updatePairingAssignments(
      participants.map((p) =>
        p.isReserveSanta || p.isExcluded
          ? { id: p.id, pickupCode: null, assignedRecipientId: null, waveGroupId: null }
          : {
              id: p.id,
              pickupCode: null,
              assignedRecipientId: assignment.get(p.id) ?? null,
              waveGroupId: waveIdByMember.get(p.id) ?? null,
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

    const activeOffers = await getActiveAffiliateOffers();
    const byId = new Map(mainParticipants.map((p) => [p.id, p]));
    await runInBatches(mainParticipants, 8, async (santa) => {
      const recId = assignment.get(santa.id);
      const rec = recId ? byId.get(recId) : undefined;
      if (!rec) return;
      const recs = matchGiftOffersForRecipient(
        { id: rec.id, nick: rec.nick, interests: rec.interests, wishes: rec.wishes },
        activeOffers,
        { limit: 3, affiliateSettings: settings.affiliate },
      );

      const drawMsg = formatDrawAssignmentTexts({
        recipientNick: rec.nick,
        building: rec.building,
        entrance: rec.entrance,
        district,
        interests: rec.interests,
        wishes: rec.wishes,
        recommendationsCount: recs.length,
      });

      await notifyParticipant({
        participantId: santa.id,
        title: drawMsg.title,
        body: drawMsg.body,
        telegramHtml: drawMsg.telegramHtml,
        buttons: [
          [
            { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
            { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
          ],
          [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
        ],
        recommendations: recs,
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
    const participants = (await getAllParticipants()).filter(
      (p) => p.district === district && !p.isTest,
    );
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
            { id: targetRec.id, nick: targetRec.nick, interests: targetRec.interests, wishes: targetRec.wishes },
            activeOffers,
            { limit: 3, affiliateSettings: settings.affiliate },
          )
        : [];

      const body =
        `Напоминание от «Тайного Санты» · ${meta.shortName} (santa.cuddle.su):\n` +
        `До ${ORDER_DEADLINE_LABEL} оформите подарок (800–1000 ₽) с быстрой доставкой по РФ (до 27 дек, без зарубежных товаров):\n` +
        `• WB: ${wbSummary}\n` +
        `• Ozon: ${ozonSummary}\n` +
        `Совет: выбирайте ПВЗ, где нет ваших личных покупок, чтобы сотрудник не выдал всё сразу.\n` +
        (customNote ? `\n${customNote}\n` : '') +
        `\n━━━━━━━━━━━━━━\n` +
        `⚠️ После заказа обязательно нажмите «Я заказал» в боте или на сайте (без этого выбор дня закрыт, а ${AUTO_EXCLUDE_DEADLINE_LABEL} не заказавшие исключаются с переносом подарков).\n` +
        `━━━━━━━━━━━━━━` +
        (recs.length > 0 ? `\n\n👇 Подходящие варианты подарка — в подборке ниже:` : '');

      return notifyParticipant({
        participantId: p.id,
        title: `Напоминание (${meta.shortName}): закажите подарок до ${ORDER_DEADLINE_LABEL}!`,
        body,
        recommendations: recs,
        buttons: notOrderedSantas.length > 0 ? ORDER_REMINDER_BUTTONS : undefined,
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

  app.post('/api/admin/participants/:id/insert-into-wave', requireAdmin, async (req, res) => {
    const result = await insertUnassignedParticipantIntoWave(req.params.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось встроить участника в волну.' });
      return;
    }
    res.json({ state: await buildAdminState(), result });
  });

  app.post('/api/admin/participants/:id/message', requireAdmin, async (req, res) => {
    const rawText = String(req.body?.text ?? '').trim();
    if (!rawText) {
      res.status(400).json({ error: 'Введите текст сообщения.' });
      return;
    }
    if (rawText.length > 1000) {
      res.status(400).json({ error: 'Сообщение слишком длинное (максимум 1000 символов).' });
      return;
    }
    const rawChannel = req.body?.channel;
    const channel: 'telegram' | 'max' | 'auto' =
      rawChannel === 'telegram' || rawChannel === 'max' ? rawChannel : 'auto';

    const result = await sendDirectAdminMessageToParticipant({
      participantId: req.params.id,
      channel,
      text: rawText,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить сообщение.' });
      return;
    }
    res.json({ ok: true, channel: result.channel });
  });

  app.post('/api/admin/participants/:id/tg-card', requireAdmin, async (req, res) => {
    const result = await sendParticipantTgCardToAdmin(req.params.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить контакт в Telegram.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/admin/participants/:id/pickup-qr', requireAdmin, async (req, res) => {
    const row = await getParticipantRowById(req.params.id);
    if (!row) {
      res.status(404).json({ error: 'Участник не найден.' });
      return;
    }
    const cleanCode = sanitizePickupCodeText(row.pickup_code_text);
    const normalizedQr = normalizePickupImageDataUrl(row.pickup_qr_image) ?? row.pickup_qr_image ?? null;
    const cardImage =
      normalizedQr || cleanCode
        ? buildTicketPickupCardForRecipient(row, {
            codeText: cleanCode,
            qrImageDataUrl: normalizedQr,
          }).cardImageDataUrl
        : null;
    res.json({
      recipientId: row.id,
      nick: row.nick,
      giftStatus: row.gift_status,
      marketplace: row.order_marketplace ?? null,
      pvzAddress: row.order_pvz_address ?? null,
      codeText: cleanCode,
      qrImage: normalizedQr,
      cardImage,
      submittedAt: row.wave_code_submitted_at ?? null,
      unlockedAt: row.wave_unlocked_at ?? null,
    });
  });

  app.post('/api/admin/participants/:id/request-fresh-code', requireAdmin, async (req, res) => {
    const row = await getParticipantRowById(req.params.id);
    if (!row) {
      res.status(404).json({ error: 'Участник не найден.' });
      return;
    }
    if (row.gift_status === 'picked_up') {
      res.status(400).json({ error: 'Подарок уже отмечен как полученный.' });
      return;
    }
    const result = await processRecipientBadCode(row.id, { byAdmin: true });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось запросить свежий код.' });
      return;
    }
    await notifyParticipant({
      participantId: row.id,
      title: '🔄 Организатор запросил свежий код у вашего Санты',
      body: 'Мы отправили вашему Тайному Санте кнопку для загрузки нового скриншота QR / штрих-кода. Как только он отправит свежий скрин — новый талон сразу придёт сюда (если ждёте до завтра, утром бот напомнит Санте).',
    });
    res.json(await buildAdminState());
  });

  app.post('/api/admin/participants/:id/upload-qr', requireAdmin, async (req, res) => {
    const rec = await getParticipantRowById(req.params.id);
    if (!rec) {
      res.status(404).json({ error: 'Получатель не найден.' });
      return;
    }
    if (rec.gift_status === 'picked_up') {
      res.status(400).json({ error: 'Подарок уже отмечен как полученный.' });
      return;
    }

    const rawQr = typeof req.body?.qrImage === 'string' ? req.body.qrImage.trim() : '';
    if (
      !rawQr ||
      !/^data:(?:image\/(?:png|jpeg|jpg|webp|heic|heif|avif|bmp|gif|tiff)|application\/octet-stream)?;base64,[A-Za-z0-9+/=\s]+$/i.test(rawQr) ||
      rawQr.length > 28_000_000
    ) {
      res.status(400).json({ error: 'Прикрепите корректное изображение QR / штрих-кода (PNG/JPG/WEBP/HEIC до 20 МБ).' });
      return;
    }
    const normalizedQr = await normalizePickupImageDataUrlAsync(rawQr);
    if (!normalizedQr) {
      res.status(400).json({ error: 'Не удалось распознать изображение — попробуйте другой формат или скриншот.' });
      return;
    }
    const rawCode = sanitizePickupCodeText(
      typeof req.body?.codeText === 'string' ? req.body.codeText.trim().slice(0, 60) : '',
    );

    const allRows = await getAllParticipantRows();
    const santa =
      (rec.covered_by_reserve_id
        ? allRows.find((r) => r.id === rec.covered_by_reserve_id)
        : undefined) ??
      allRows.find((r) => !r.is_excluded && !r.is_reserve_santa && r.assigned_recipient_id === rec.id);

    if (!santa) {
      res.status(400).json({ error: 'Не найден активный Санта для этого получателя.' });
      return;
    }

    const result = await processSantaSendCode({
      santaId: santa.id,
      qrImage: normalizedQr,
      codeText: rawCode || null,
      byAdmin: true,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось загрузить скриншот.' });
      return;
    }

    res.json({
      ok: true,
      mode: result.mode ?? 'direct_sent',
      submittedCount: result.submittedCount ?? null,
      totalCount: result.totalCount ?? null,
      state: await buildAdminState(),
    });
  });

  app.post('/api/admin/sync-messenger-profiles', requireAdmin, async (_req, res) => {
    const result = await syncConnectedTelegramUsernames(true);
    res.json({
      ok: true,
      checkedCount: result.checkedCount,
      updatedCount: result.updatedCount,
      state: await buildAdminState(),
    });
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

  // ---- ADMIN WAVE INSPECTOR ACTIONS (/admin) ----

  app.post('/api/admin/waves/:waveId/force-today', requireAdmin, async (req, res) => {
    const waveId = String(req.params.waveId ?? '').trim();
    if (!waveId) {
      res.status(400).json({ error: 'Не указан ID волны.' });
      return;
    }
    const members = await getParticipantsByWaveGroupId(waveId);
    if (members.length === 0) {
      res.status(404).json({ error: 'Волна не найдена.' });
      return;
    }
    const todayIso = getKrasnoyarskTodayIso();
    const dayLabel = formatWaveDayLabel(todayIso);
    await setWaveGroupDatesAdmin({
      waveGroupId: waveId,
      targetDate: todayIso,
      dayLabel,
    });
    await runWaveSchedulerTick({ simulatePhase: 'tick_0900', targetWaveId: waveId });
    res.json(await buildAdminState());
  });

  app.post('/api/admin/waves/:waveId/restart-vote', requireAdmin, async (req, res) => {
    const waveId = String(req.params.waveId ?? '').trim();
    if (!waveId) {
      res.status(400).json({ error: 'Не указан ID волны.' });
      return;
    }
    const result = await restartWaveVoteWithToday(waveId);
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось обновить голосование волны.' });
      return;
    }
    res.json(await buildAdminState());
  });

  app.post('/api/admin/waves/:waveId/force-unlock', requireAdmin, async (req, res) => {
    const waveId = String(req.params.waveId ?? '').trim();
    const members = (await getParticipantsByWaveGroupId(waveId)).filter(
      (m) => !m.is_excluded && !m.is_reserve_santa,
    );
    if (members.length === 0) {
      res.status(404).json({ error: 'Активные участники в волне не найдены.' });
      return;
    }
    const unlockable = members.filter(
      (m) => Boolean(m.pickup_code_text || m.pickup_qr_image),
    );
    if (unlockable.length === 0) {
      res.status(400).json({ error: 'В этой волне пока не сдан ни один код в сейф.' });
      return;
    }
    const nowIso = new Date().toISOString();
    await unlockWaveMembers({
      memberIds: unlockable.map((m) => m.id),
      unlockedAt: nowIso,
    });
    for (const member of unlockable) {
      if (member.gift_status === 'picked_up') continue;
      const ticket = buildTicketPickupCardForRecipient(member);
      await notifyParticipant({
        participantId: member.id,
        title: '🔓 Организатор открыл готовые коды вашей волны — забирайте подарки!',
        body: ticket.caption,
        qrImageDataUrl: ticket.cardImageDataUrl,
        buttons: ticket.buttons,
      });
    }
    res.json(await buildAdminState());
  });

  app.post('/api/admin/waves/:waveId/reset-codes', requireAdmin, async (req, res) => {
    const waveId = String(req.params.waveId ?? '').trim();
    if (!waveId) {
      res.status(400).json({ error: 'Не указан ID волны.' });
      return;
    }
    await clearWaveEscrowOnly(waveId);
    res.json(await buildAdminState());
  });

  // ---- ADMIN TEST SANDBOX ENDPOINTS (/admin -> Тест) ----

  app.get('/api/admin/test/notifications', requireAdmin, async (_req, res) => {
    res.json({ notifications: await getTestNotifications(80) });
  });

  app.post('/api/admin/test/seed-trio', requireAdmin, async (req, res) => {
    const district = normalizeDistrictId(
      typeof req.body?.district === 'string' ? req.body.district : 'svetly',
    );
    const addOne = Boolean(req.body?.addOne);
    const existingAll = await getAllParticipants();
    const existingTest = existingAll.filter((p) => p.isTest);
    const districtHouses = getHousesByDistrict(district);
    const stamp = Date.now().toString(36).slice(-5);

    const names = addOne
      ? ['Тест-Даша', 'Тест-Игорь', 'Тест-Оля', 'Тест-Макс']
      : ['Тест-Аня', 'Тест-Артём', 'Тест-Полина'];

    const itemsToCreate = addOne
      ? [names[existingTest.length % names.length]]
      : names;

    for (let i = 0; i < itemsToCreate.length; i += 1) {
      const baseNick = itemsToCreate[i];
      const existingSame = existingTest.filter((t) => t.nick.startsWith(baseNick)).length;
      const desiredNick = existingSame > 0 ? `${baseNick} #${existingSame + 1}` : baseNick;
      const house = districtHouses[(existingTest.length + i) % districtHouses.length];
      const resolved = await resolveUniqueNick(desiredNick, house.id);
      const id = `t${stamp}${i}${Math.random().toString(36).slice(2, 4)}`;
      await insertParticipant({
        id,
        nick: resolved.nick,
        district,
        building: house.id,
        entrance: 1,
        interests: i === 0 ? 'Чай и свечи' : i === 1 ? 'Кофе и книги' : 'Плед и сладкое',
        wishes: 'Любой приятный новогодний сюрприз (тест)',
        isReserveSanta: false,
        preferredMessenger: 'telegram',
        pinCode: createPinCode(),
        linkToken: createLinkToken(),
        registeredAt: new Date().toISOString(),
        isDemo: false,
        isTest: true,
      });
    }

    res.status(201).json(await buildAdminState());
  });

  app.post('/api/admin/test/bind', requireAdmin, async (req, res) => {
    const {
      participantId,
      bindAdminTelegram,
      copyFromParticipantId,
      telegramChatId,
      maxChatId,
      unbind,
    } = req.body ?? {};
    const targetId = String(participantId ?? '').trim();
    const row = await getParticipantRowById(targetId);
    if (!row || !row.is_test) {
      res.status(404).json({ error: 'Тестовый участник не найден.' });
      return;
    }

    if (unbind) {
      await bindParticipantChats({
        id: row.id,
        telegramChatId: null,
        telegramUsername: null,
        maxChatId: null,
        maxDisplayName: null,
      });
      res.json(await buildAdminState());
      return;
    }

    if (bindAdminTelegram) {
      const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim();
      if (!adminChatId) {
        res.status(400).json({
          error: 'TELEGRAM_ADMIN_CHAT_ID не задан в .env — привяжите через «Скопировать чат у живого участника» или Deep Link бота.',
        });
        return;
      }
      await bindParticipantChats({
        id: row.id,
        telegramChatId: adminChatId,
        telegramUsername: 'admin',
      });
      res.json(await buildAdminState());
      return;
    }

    if (typeof copyFromParticipantId === 'string' && copyFromParticipantId.trim()) {
      const src = await getParticipantRowById(copyFromParticipantId.trim());
      if (!src) {
        res.status(404).json({ error: 'Исходный участник для копирования чата не найден.' });
        return;
      }
      if (!src.telegram_chat_id && !src.max_chat_id) {
        res.status(400).json({ error: 'У выбранного участника ещё не привязан Telegram или MAX.' });
        return;
      }
      await bindParticipantChats({
        id: row.id,
        telegramChatId: src.telegram_chat_id ?? undefined,
        telegramUsername: src.telegram_username ?? undefined,
        maxChatId: src.max_chat_id ?? undefined,
        maxDisplayName: src.max_display_name ?? undefined,
      });
      res.json(await buildAdminState());
      return;
    }

    const patch: Parameters<typeof bindParticipantChats>[0] = { id: row.id };
    if (telegramChatId !== undefined) {
      const cleanTg = String(telegramChatId ?? '').trim();
      if (cleanTg && !/^-?\d{4,20}$/.test(cleanTg)) {
        res.status(400).json({ error: 'Telegram chat_id должен состоять из цифр.' });
        return;
      }
      patch.telegramChatId = cleanTg || null;
    }
    if (maxChatId !== undefined) {
      const cleanMax = String(maxChatId ?? '').trim();
      if (cleanMax && !/^-?\d{3,24}$/.test(cleanMax)) {
        res.status(400).json({ error: 'MAX chat_id должен состоять из цифр.' });
        return;
      }
      patch.maxChatId = cleanMax || null;
    }
    await bindParticipantChats(patch);
    res.json(await buildAdminState());
  });

  app.post('/api/admin/test/pair', requireAdmin, async (_req, res) => {
    const testParticipants = (await getAllParticipants()).filter((p) => p.isTest);
    const testMain = testParticipants.filter((p) => !p.isReserveSanta && !p.isExcluded);
    if (testMain.length < 3) {
      res.status(400).json({
        error: 'Для тестовой волны нужно минимум 3 тестовых участника. Нажмите «Создать тройку».',
      });
      return;
    }

    const chunks = buildWavePartitions(testMain);
    const assignment = new Map<string, string>();
    const waveIdByMember = new Map<string, string>();
    const stamp = Date.now().toString(36).slice(-5);

    chunks.forEach((chunk, idx) => {
      const waveId = `w-test-${stamp}-${idx + 1}`;
      for (let i = 0; i < chunk.length; i += 1) {
        assignment.set(chunk[i].id, chunk[(i + 1) % chunk.length].id);
        waveIdByMember.set(chunk[i].id, waveId);
      }
    });

    await updatePairingAssignments(
      testParticipants.map((p) =>
        p.isReserveSanta || p.isExcluded
          ? { id: p.id, pickupCode: null, assignedRecipientId: null, waveGroupId: null }
          : {
              id: p.id,
              pickupCode: null,
              assignedRecipientId: assignment.get(p.id) ?? null,
              waveGroupId: waveIdByMember.get(p.id) ?? null,
            },
      ),
    );

    const byId = new Map(testMain.map((p) => [p.id, p]));
    const [activeOffers, settings] = await Promise.all([
      getActiveAffiliateOffers(),
      getSettings(),
    ]);
    await runInBatches(testMain, 8, async (santa) => {
      const recId = assignment.get(santa.id);
      const rec = recId ? byId.get(recId) : undefined;
      if (!rec) return;
      const meta = getDistrictMeta(rec.district);
      const recs = matchGiftOffersForRecipient(
        { id: rec.id, nick: rec.nick, interests: rec.interests, wishes: rec.wishes },
        activeOffers,
        { limit: 3, affiliateSettings: settings.affiliate },
      );
      await notifyParticipant({
        participantId: santa.id,
        title: `Тестовая жеребьёвка (${meta.shortName}) состоялась!`,
        body:
          `🎄 Вы дарите подарок: ${rec.nick} (${getHouseName(rec.building)}, под. ${rec.entrance})\n` +
          `• Интересы: ${rec.interests}\n` +
          `• Пожелания: ${rec.wishes}\n\n` +
          `Нажимайте реальные кнопки ниже или в веб-разделе «Тест» для проверки всей волны!` +
          (recs.length > 0 ? `\n\n👇 Подходящие варианты подарка — в подборке ниже:` : ''),
        buttons: [
          [
            { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
            { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
          ],
          [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
        ],
        recommendations: recs,
      });
    });

    res.json(await buildAdminState());
  });

  app.post('/api/admin/test/act', requireAdmin, async (req, res) => {
    const {
      participantId,
      waveId,
      action,
      marketplace,
      pvzAddress,
      vote,
      codeText,
      simulatePhase,
    } = req.body ?? {};
    const actionStr = String(action ?? '').trim();

    let row: ParticipantRow | undefined;
    if (participantId) {
      row = await getParticipantRowById(String(participantId));
      if (!row || !row.is_test) {
        res.status(404).json({ error: 'Тестовый участник не найден.' });
        return;
      }
    }

    let result: unknown = { ok: true };

    if (actionStr === 'tick') {
      const allowedPhases = new Set([
        'tick_vote6h',
        'tick_vote12h',
        'tick_0900',
        'tick_1200',
        'tick_1330',
        'tick_1405',
        'tick_1700',
        'tick_1930_nudge',
        'tick_2130',
        'tick_2200',
        'tick_1930',
        'tick_4d',
        'tick_fresh2h',
      ]);
      const phase = String(simulatePhase ?? '').trim();
      if (!allowedPhases.has(phase)) {
        res.status(400).json({ error: 'Неизвестная фаза планировщика.' });
        return;
      }
      result = await runWaveSchedulerTick({
        onlyTest: true,
        simulatePhase: phase as Parameters<typeof runWaveSchedulerTick>[0] extends infer O
          ? O extends { simulatePhase?: infer P }
            ? P
            : never
          : never,
        targetWaveId: typeof waveId === 'string' && waveId.trim() ? waveId.trim() : undefined,
      });
    } else {
      if (!row) {
        res.status(400).json({ error: 'Не указан participantId.' });
        return;
      }
      if (actionStr === 'ordered') {
        const rec = await resolveRecipientRowForSanta(row);
        if (!rec) {
          res.status(400).json({ error: 'Сначала проведите тестовую жеребьёвку.' });
          return;
        }
        const mp: MarketplaceType = marketplace === 'ozon' ? 'ozon' : 'wb';
        const targetDistrict = normalizeDistrictId(rec.district, Number(rec.building));
        const pvz =
          typeof pvzAddress === 'string' && pvzAddress.trim()
            ? pvzAddress.trim()
            : getAllowedPvzAddresses(mp, targetDistrict)[0];
        result = await processSantaOrdered({ santaId: row.id, marketplace: mp, pvzAddress: pvz });
      } else if (actionStr === 'arrived_pvz') {
        result = await processSantaArrivedPvz({ santaId: row.id });
      } else if (actionStr === 'wave_vote') {
        if (vote !== 'day1' && vote !== 'day2' && vote !== 'day3' && vote !== 'any') {
          res.status(400).json({ error: 'Укажите vote: day1 | day2 | day3 | any.' });
          return;
        }
        result = await processWaveVote({ participantId: row.id, vote });
      } else if (actionStr === 'send_code') {
        const clean =
          typeof codeText === 'string' && codeText.trim()
            ? codeText.trim().slice(0, 30)
            : String(Math.floor(10000 + Math.random() * 89999));
        result = await processSantaSendCode({ santaId: row.id, codeText: clean });
      } else if (actionStr === 'picked_up') {
        result = await processConfirmPickedUp({ actorId: row.id, mode: 'recipient' });
      } else if (actionStr === 'fresh_code') {
        result = await processRecipientBadCode(row.id);
      } else if (actionStr === 'fake_code') {
        result = await processRecipientFakeCode(row.id);
      } else if (actionStr === 'exclude') {
        await excludeAndSpliceParticipant(row.id, !row.is_excluded);
        result = { ok: true, excluded: !row.is_excluded };
      } else if (actionStr === 'backdate_ordered_5d') {
        await setOrderedAtForTest(row.id, new Date(Date.now() - 5 * 86400_000).toISOString());
        result = { ok: true };
      } else {
        res.status(400).json({ error: 'Неизвестное тестовое действие.' });
        return;
      }

      if (
        result &&
        typeof result === 'object' &&
        'ok' in result &&
        (result as { ok?: boolean }).ok === false
      ) {
        res.status(400).json({
          error: (result as { error?: string }).error || 'Тестовое действие отклонено.',
        });
        return;
      }
    }

    res.json({
      ok: true,
      result,
      notifications: await getTestNotifications(80),
      state: await buildAdminState(),
    });
  });

  app.post('/api/admin/test/wipe', requireAdmin, async (_req, res) => {
    const deletedCount = await wipeTestParticipants();
    res.json({ ok: true, deletedCount, state: await buildAdminState() });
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
        { id: existing.id, nick: existing.nick, interests: existing.interests, wishes: existing.wishes },
        activeOffers,
        { limit: 3, affiliateSettings: currentSettings.affiliate },
      );
      await notifyParticipant({
        participantId: coveredByReserveId,
        title: `Подстраховка соседа: ${existing.nick}`,
        body:
          `Организатор попросил вас выручить соседа ${existing.nick} (${recHouse}, подъезд ${existing.entrance}).\n` +
          `Интересы: ${existing.interests}\n` +
          `Пожелания: ${existing.wishes}\n\n` +
          `Закажите подарок (800–1000 ₽) с быстрой доставкой на WB (${getDistrictPvzSummary('wb', recDistrict)}) или Ozon (${getDistrictPvzSummary('ozon', recDistrict)}), где нет ваших личных покупок, и отметьте кнопкой ниже:` +
          (recs.length > 0 ? `\n\n👇 Подходящие варианты подарка — в подборке ниже:` : ''),
        buttons: [
          [
            { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
            { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
          ],
        ],
        recommendations: recs,
      });
    }

    res.json(await buildAdminState());
  });

  app.patch('/api/admin/participants/:id/storage-deadline', requireAdmin, async (req, res) => {
    const existing = await getParticipantRowById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Участник не найден.' });
      return;
    }
    const parsedIso = parseUserStorageDateInput(String(req.body?.storageDeadlineDate ?? ''));
    if (!parsedIso) {
      res.status(400).json({ error: 'Некорректная дата хранения (формат ГГГГ-ММ-ДД или ДД.ММ).' });
      return;
    }
    const source: 'exact' | 'estimated' = req.body?.source === 'estimated' ? 'estimated' : 'exact';
    await updatePvzStorageDeadline(existing.id, parsedIso, source);
    const daysLeft = getDaysLeftUntilKrasnoyarskDate(parsedIso);
    if (
      daysLeft !== null &&
      daysLeft >= 4 &&
      (existing.early_rescue_state === 'pledge_required' ||
        existing.early_rescue_state === 'mutual_escrow') &&
      !existing.wave_unlocked_at &&
      !existing.wave_code_submitted_at
    ) {
      await setParticipantEarlyRescueState(existing.id, null);
    }
    res.json(await buildAdminState());
  });

  app.post('/api/admin/participants/:id/rescue-early', requireAdmin, async (req, res) => {
    const result = await triggerPvzEarlyRescue(req.params.id, { force: true });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось запустить досрочную выдачу.' });
      return;
    }
    res.json({ ok: true, mode: result.mode ?? null, state: await buildAdminState() });
  });

  app.post('/api/admin/participants/:id/reorder', requireAdmin, async (req, res) => {
    const mpRaw = req.body?.marketplace;
    const marketplace = mpRaw === 'wb' || mpRaw === 'ozon' ? mpRaw : undefined;
    const pvzAddress =
      typeof req.body?.pvzAddress === 'string' && req.body.pvzAddress.trim()
        ? req.body.pvzAddress.trim()
        : undefined;
    const etaDays =
      typeof req.body?.etaDays === 'number' && Number.isFinite(req.body.etaDays)
        ? Math.max(0, Math.min(21, Math.round(req.body.etaDays)))
        : 1;
    const result = await executeGiftReorder({
      recipientId: req.params.id,
      marketplace,
      pvzAddress,
      etaDays,
      actor: 'admin',
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось оформить перезаказ.' });
      return;
    }
    res.json({ ok: true, state: await buildAdminState() });
  });

  app.post('/api/admin/participants/:id/quick-nudge', requireAdmin, async (req, res) => {
    const templateKey =
      typeof req.body?.templateKey === 'string' ? req.body.templateKey.trim() : 'custom';
    const title = typeof req.body?.title === 'string' ? req.body.title : '';
    const body = typeof req.body?.body === 'string' ? req.body.body : '';
    const result = await sendQuickAdminNudge({
      participantId: req.params.id,
      templateKey,
      title,
      body,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось отправить уведомление.' });
      return;
    }
    res.json({
      ok: true,
      deliveredTelegram: Boolean(result.deliveredTelegram),
      deliveredMax: Boolean(result.deliveredMax),
      deliveredPush: Number(result.deliveredPush || 0),
    });
  });

  app.post('/api/admin/participants/:id/order-eta', requireAdmin, async (req, res) => {
    const etaLabel = typeof req.body?.etaLabel === 'string' ? req.body.etaLabel : '';
    const notifyRecipient = req.body?.notifyRecipient !== false;
    const notifySanta = Boolean(req.body?.notifySanta);
    const result = await updateOrderEtaFromAdmin({
      recipientId: req.params.id,
      etaLabel,
      notifyRecipient,
      notifySanta,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error || 'Не удалось обновить дату доставки.' });
      return;
    }
    res.json({
      ok: true,
      etaLabel: result.etaLabel,
      recipientNotified: Boolean(result.recipientNotified),
      santaNotified: Boolean(result.santaNotified),
      state: await buildAdminState(),
    });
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
      telegramPreviewMode: 'tracked' as const,
    };
    if (patch.affiliate && typeof patch.affiliate === 'object') {
      const ap = patch.affiliate as Record<string, unknown>;
      const sanitizeTpl = (val: unknown): string => {
        const s = typeof val === 'string' ? val.trim().slice(0, 600) : '';
        if (!s) return '';
        return /^https?:\/\//i.test(s) ? s : '';
      };
      const nextPreviewMode: 'tracked' | 'direct' =
        ap.telegramPreviewMode === 'direct'
          ? 'direct'
          : ap.telegramPreviewMode === 'tracked'
            ? 'tracked'
            : (nextAffiliate.telegramPreviewMode ?? 'tracked');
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
        telegramPreviewMode: nextPreviewMode,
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
    const { audience, templateTitle, message, district, attachWaveCircle } = req.body as {
      audience: BroadcastAudience;
      templateTitle: string;
      message: string;
      district?: DistrictId | 'all';
      attachWaveCircle?: boolean;
    };

    if (!message || !message.trim()) {
      res.status(400).json({ error: 'Текст рассылки не может быть пустым.' });
      return;
    }

    const participants = (await getAllParticipants()).filter((p) => !p.isTest);
    const byId = new Map(participants.map((p) => [p.id, p]));
    const filterDistrict = district === 'svetly' || district === 'preobrazhensky' ? district : 'all';

    const waitingForOrderIds = new Set<string>();
    for (const s of participants) {
      if (s.isReserveSanta || s.isExcluded || !s.assignedRecipientId) continue;
      const target = byId.get(s.assignedRecipientId);
      if (
        target &&
        !target.isReserveSanta &&
        !target.isExcluded &&
        !target.coveredByReserveId &&
        (target.giftStatus === 'pending' || (target.giftStatus === 'issue' && !target.orderMarketplace))
      ) {
        waitingForOrderIds.add(target.id);
      }
    }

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
      if (audience === 'ordered_no_eta') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            target.giftStatus === 'ordered' &&
            (!target.orderEtaLabel || target.orderEtaLabel === 'Пока не точно'),
        );
      }
      if (audience === 'arrived_no_storage_date') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            (target.giftStatus === 'arrived_pvz' || target.giftStatus === 'pickup_day_chosen') &&
            target.pvzStorageDeadlineSource !== 'exact',
        );
      }
      if (audience === 'wave_waiting') {
        return (
          !p.isReserveSanta &&
          !p.isExcluded &&
          Boolean(p.waveGroupId) &&
          !p.waveVoteStartedAt &&
          !p.waveAgreedDate &&
          p.giftStatus !== 'picked_up'
        );
      }
      if (audience === 'active_orders') {
        if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
        const target = byId.get(p.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            ['ordered', 'arrived_pvz', 'pickup_day_chosen', 'code_sent'].includes(target.giftStatus),
        );
      }
      if (audience === 'waiting_for_order') return waitingForOrderIds.has(p.id);
      return false;
    });

    const cleanMessage = message.trim().slice(0, 1200);
    const title = templateTitle || 'Сообщение организатора';
    const shouldAttachCircle = Boolean(attachWaveCircle);
    const allRowsForCircles = shouldAttachCircle ? await getAllParticipantRows() : [];
    const rowByIdForCircles = new Map(allRowsForCircles.map((r) => [r.id, r]));

    const broadcastResults = await runInBatches(recipients, 8, async (p) => {
      let buttons = undefined as ReturnType<typeof buildOrderEtaKeyboard> | undefined;
      if (audience === 'ordered_no_eta') {
        buttons = buildOrderEtaKeyboard('santa_set_eta');
      } else if (audience === 'arrived_no_storage_date' && p.assignedRecipientId) {
        const target = byId.get(p.assignedRecipientId);
        buttons = buildPvzStorageDeadlineKeyboard(target?.orderMarketplace);
      }

      let circleImageDataUrl: string | null = null;
      let recipientBody = cleanMessage;
      if (shouldAttachCircle) {
        const pRow = rowByIdForCircles.get(p.id);
        if (pRow) {
          const wave = await buildWaveSummaryForParticipant(pRow, allRowsForCircles);
          if (wave && wave.circle) {
            circleImageDataUrl = renderAnonymizedWaveCirclePngDataUrl({
              meNick: p.nick,
              wave,
            });
            const inTransitCnt = Math.max(0, wave.totalMembers - wave.arrivedCount);
            const statTail =
              `\n\n📊 ${wave.waveLabel || 'Ваш круг'}: в ПВЗ ${wave.arrivedCount} из ${wave.totalMembers}` +
              (inTransitCnt > 0 && wave.latestEtaLabel
                ? ` · ждём остальные примерно до ${wave.latestEtaLabel}`
                : inTransitCnt === 0
                  ? ' · все подарки круга в ПВЗ'
                  : '');
            recipientBody = `${cleanMessage.slice(0, 820)}${statTail}`;
          }
        }
      }

      return notifyParticipant({
        participantId: p.id,
        title,
        body: recipientBody,
        ...(circleImageDataUrl ? { circleImageDataUrl } : {}),
        ...(buttons ? { buttons } : {}),
      });
    });

    if (audience === 'waiting_for_order' && recipients.length > 0) {
      const settings = await getSettings();
      const nudgeToken = `rec_wait_nudge:${settings.autoExcludeDeadlineIso}`;
      await runInBatches(recipients, 8, (p) => appendWaveRemindedToken(p.id, nudgeToken));
    }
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

  app.post('/api/admin/broadcast/preview-circle', requireAdmin, async (req, res) => {
    const {
      participantId,
      templateTitle,
      message,
      sendToAdminTelegram,
    } = req.body as {
      participantId?: string;
      templateTitle?: string;
      message?: string;
      sendToAdminTelegram?: boolean;
    };

    const allRows = await getAllParticipantRows();
    const candidates = allRows.filter(
      (r) => !r.is_excluded && !r.is_reserve_santa && Boolean(r.wave_group_id),
    );
    const preferred =
      (participantId ? candidates.find((c) => c.id === participantId) : undefined) ??
      candidates.find((c) => !c.is_test) ??
      candidates[0];

    let meNick = preferred?.nick || '@пример_участника';
    let wave = preferred ? await buildWaveSummaryForParticipant(preferred, allRows) : null;

    if (!wave || !wave.circle) {
      wave = {
        waveGroupId: 'preview-1',
        waveLabel: 'Круг №1 (пример)',
        totalMembers: 4,
        orderedCount: 4,
        arrivedCount: 2,
        pickedUpCount: 0,
        votedCount: 0,
        submittedCount: 0,
        day1Date: null,
        day2Date: null,
        agreedDate: null,
        myVote: null,
        myCodeSubmitted: false,
        recipientCodeSubmitted: false,
        unlocked: false,
        voteStartedAt: null,
        latestEtaDateIso: '2026-12-21',
        latestEtaLabel: '21 дек',
        unknownEtaCount: 0,
        circle: {
          waveLabel: 'Круг №1 (пример)',
          nodes: [
            {
              slot: 0,
              isMe: true,
              label: meNick,
              outgoingMissing: false,
              outgoingCodeSubmitted: false,
              incomingKind: 'pvz',
              incomingDaysLeft: 10,
            },
            {
              slot: 1,
              isMe: false,
              label: 'Сосед #2',
              outgoingMissing: false,
              outgoingCodeSubmitted: false,
              incomingKind: 'pvz',
              incomingDaysLeft: 11,
            },
            {
              slot: 2,
              isMe: false,
              label: 'Сосед #3',
              outgoingMissing: false,
              outgoingCodeSubmitted: false,
              incomingKind: 'ordered',
              incomingDaysLeft: null,
            },
            {
              slot: 3,
              isMe: false,
              label: 'Сосед #4',
              outgoingMissing: false,
              outgoingCodeSubmitted: false,
              incomingKind: 'ordered',
              incomingDaysLeft: null,
            },
          ],
          edges: [
            {
              fromSlot: 0,
              toSlot: 1,
              kind: 'pvz',
              shortLabel: 'В ПВЗ · 11д',
              detailLabel: 'В ПВЗ · хранение ещё 11 дн.',
            },
            {
              fromSlot: 1,
              toSlot: 2,
              kind: 'ordered',
              shortLabel: 'до 21 дек',
              detailLabel: 'Едет в ПВЗ · примерно 19–21 дек',
            },
            {
              fromSlot: 2,
              toSlot: 3,
              kind: 'ordered',
              shortLabel: 'до 19 дек',
              detailLabel: 'Едет в ПВЗ · примерно 17–19 дек',
            },
            {
              fromSlot: 3,
              toSlot: 0,
              kind: 'pvz',
              shortLabel: 'В ПВЗ · 10д',
              detailLabel: 'В ПВЗ · хранение ещё 10 дн.',
            },
          ],
        },
      };
    }

    const imageDataUrl = renderAnonymizedWaveCirclePngDataUrl({ meNick, wave });
    if (!imageDataUrl) {
      res.status(500).json({ error: 'Не удалось сформировать PNG-схему круга.' });
      return;
    }

    const cleanTitle = (templateTitle || 'Прогресс вашего круга').trim();
    const cleanBody = (
      message ||
      'Делимся текущим прогрессом вашей волны «Тайного Санты». На схеме показан только ваш ник — остальные участники скрыты.'
    )
      .trim()
      .slice(0, 820);
    const inTransitCnt = Math.max(0, wave.totalMembers - wave.arrivedCount);
    const statTail =
      `📊 ${wave.waveLabel || 'Ваш круг'}: в ПВЗ ${wave.arrivedCount} из ${wave.totalMembers}` +
      (inTransitCnt > 0 && wave.latestEtaLabel
        ? ` · ждём остальные примерно до ${wave.latestEtaLabel}`
        : inTransitCnt === 0
          ? ' · все подарки круга в ПВЗ'
          : '');
    const caption = `${cleanTitle}\n\n${cleanBody}\n\n${statTail}`.slice(0, 990);

    let sentToTelegram = false;
    let telegramError: string | undefined;
    if (sendToAdminTelegram) {
      const tgResult = await sendPhotoToAdminTelegram({
        photoDataUrl: imageDataUrl,
        caption,
      });
      sentToTelegram = tgResult.ok;
      telegramError = tgResult.error;
    }

    res.json({
      ok: true,
      imageDataUrl,
      caption,
      participantNick: meNick,
      waveLabel: wave.waveLabel || 'Круг',
      isSample: !preferred,
      sentToTelegram,
      ...(telegramError ? { telegramError } : {}),
    });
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
    const explicitImageUrl = sanitizeImageUrlInput(body.imageUrl);
    const resolvedImageUrl = explicitImageUrl || (await resolveOgImageForUrl(affiliateUrl));
    const parsedPrice = Number(body.priceRub);
    const parsedDeliveryDays = Number(body.deliveryDaysMax);
    const rawDeliveryLabel = String(body.deliveryLabel ?? '').trim();
    await upsertAffiliateOffer({
      id: typeof body.id === 'string' ? body.id : undefined,
      title,
      marketplace,
      priceRub: parsedPrice || 900,
      priceSource: Number.isFinite(parsedPrice) && parsedPrice > 0 ? 'manual' : 'default',
      rating: Number(body.rating) || 4.8,
      reviewsCount: Number(body.reviewsCount) || 0,
      deliveryDaysMax: parsedDeliveryDays || 4,
      deliveryLabel: rawDeliveryLabel || `до ${parsedDeliveryDays || 4} дн.`,
      deliverySource: rawDeliveryLabel ? 'manual' : 'default',
      keywords: String(body.keywords ?? ''),
      allergenTags: String(body.allergenTags ?? ''),
      affiliateUrl,
      imageUrl: resolvedImageUrl,
      sourceProvider: 'manual',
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
    const explicitImageUrl = sanitizeImageUrlInput(body.imageUrl);
    const parsedPrice = Number(body.priceRub);
    const rawDeliveryLabel = String(body.deliveryLabel ?? '').trim();
    await upsertAffiliateOffer({
      id: req.params.id,
      title,
      marketplace,
      priceRub: parsedPrice || 900,
      priceSource: 'manual',
      rating: Number(body.rating) || 4.8,
      reviewsCount: Number(body.reviewsCount) || 0,
      deliveryDaysMax: Number(body.deliveryDaysMax) || 4,
      deliveryLabel: rawDeliveryLabel || `до ${Number(body.deliveryDaysMax) || 4} дн.`,
      deliverySource: 'manual',
      keywords: String(body.keywords ?? ''),
      allergenTags: String(body.allergenTags ?? ''),
      affiliateUrl,
      imageUrl: explicitImageUrl,
      legalText: typeof body.legalText === 'string' ? body.legalText : undefined,
      sourceProvider: 'manual',
      commissionLabel: typeof body.commissionLabel === 'string' ? body.commissionLabel : undefined,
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
      const parsedBulkPrice = parts.length >= 4 ? Number(parts[2].replace(/[^\d]/g, '')) : 0;
      const priceRub = parsedBulkPrice >= 100 ? parsedBulkPrice : 900;
      const rating = parts.length >= 5 ? Number(parts[3].replace(',', '.')) || 4.8 : 4.8;
      const reviewsCount = parts.length >= 6 ? Number(parts[4].replace(/[^\d]/g, '')) || 0 : 0;
      const deliveryRaw = parts.length >= 7 ? parts[5] : '';
      const deliveryDaysMax = Number(deliveryRaw.replace(/[^\d]/g, '')) || 4;
      const deliveryLabel = /[а-яa-z]/i.test(deliveryRaw)
        ? deliveryRaw
        : `до ${deliveryDaysMax} дн.`;
      const keywords = parts.length >= 8 ? parts[6] : title;
      const allergenTags = parts.length >= 9 ? parts[7] : '';
      const isUniversal = /сюрприз|универсал/i.test(`${title} ${keywords}`);
      const imageUrl = await resolveOgImageForUrl(url);

      await upsertAffiliateOffer({
        title,
        marketplace,
        priceRub,
        priceSource: parsedBulkPrice >= 100 ? 'parsed' : 'default',
        rating,
        reviewsCount,
        deliveryDaysMax,
        deliveryLabel,
        deliverySource: deliveryRaw ? 'parsed' : 'default',
        keywords,
        allergenTags,
        affiliateUrl: url,
        imageUrl,
        sourceProvider: 'manual',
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
    await runInBatches(items, 5, async (item) => {
      const meta = await enrichOfferMetadataFromUrl(item.affiliateUrl, item.marketplace);
      const imageUrl = meta.imageUrl || (await resolveOgImageForUrl(item.affiliateUrl));
      await upsertAffiliateOffer({
        ...item,
        priceRub: item.priceSource === 'default' && meta.priceRub ? meta.priceRub : item.priceRub,
        priceSource:
          item.priceSource === 'default' && meta.priceRub ? 'fetched' : item.priceSource,
        deliveryDaysMax:
          item.deliverySource === 'default' && meta.deliveryDaysMax
            ? meta.deliveryDaysMax
            : item.deliveryDaysMax,
        deliveryLabel:
          item.deliverySource === 'default' && meta.deliveryLabel
            ? meta.deliveryLabel
            : item.deliveryLabel,
        deliverySource:
          item.deliverySource === 'default' && meta.deliveryLabel
            ? 'fetched'
            : item.deliverySource,
        rating: meta.rating ?? item.rating,
        reviewsCount:
          typeof meta.reviewsCount === 'number' && meta.reviewsCount > 0
            ? meta.reviewsCount
            : item.reviewsCount,
        imageUrl,
        sourceProvider: 'manual',
        isActive: true,
      });
    });

    res.json({
      addedCount: items.length,
      skippedCount: errors.length,
      errors,
      state: await buildAdminState(),
    });
  });

  app.post('/api/admin/offers/refresh-meta', requireAdmin, async (req, res) => {
    const mode = req.body?.mode === 'missing' ? 'missing' : 'all';
    const allOffers = await getAllAffiliateOffers();
    const targets = allOffers.filter((offer) => {
      if (!/^https?:\/\//i.test(offer.affiliateUrl)) return false;
      if (mode === 'missing') {
        return (
          offer.priceSource === 'default' ||
          offer.deliverySource === 'default' ||
          !offer.imageUrl
        );
      }
      return true;
    });

    let updatedPriceCount = 0;
    let updatedDeliveryCount = 0;
    let updatedImageCount = 0;
    let antibotBlockedCount = 0;

    await runInBatches(targets, 6, async (offer) => {
      const meta = await enrichOfferMetadataFromUrl(offer.affiliateUrl, offer.marketplace);
      if (meta.blockedByAntibot) {
        antibotBlockedCount += 1;
      }

      const nextPriceRub = meta.priceRub ?? offer.priceRub;
      const nextPriceSource = meta.priceRub ? 'fetched' : (offer.priceSource ?? 'default');
      if (meta.priceRub) updatedPriceCount += 1;

      const nextDeliveryLabel = meta.deliveryLabel ?? offer.deliveryLabel;
      const nextDeliveryDaysMax = meta.deliveryDaysMax ?? offer.deliveryDaysMax;
      const nextDeliverySource = meta.deliveryLabel
        ? 'fetched'
        : (offer.deliverySource ?? 'default');
      if (meta.deliveryLabel) updatedDeliveryCount += 1;

      const nextImageUrl = offer.imageUrl || meta.imageUrl || '';
      if (!offer.imageUrl && meta.imageUrl) updatedImageCount += 1;

      if (
        meta.priceRub ||
        meta.deliveryLabel ||
        (!offer.imageUrl && meta.imageUrl) ||
        meta.rating ||
        meta.reviewsCount
      ) {
        await upsertAffiliateOffer({
          id: offer.id,
          title: offer.title,
          marketplace: offer.marketplace,
          priceRub: nextPriceRub,
          priceSource: nextPriceSource,
          rating: meta.rating ?? offer.rating,
          reviewsCount:
            typeof meta.reviewsCount === 'number' && meta.reviewsCount > 0
              ? meta.reviewsCount
              : offer.reviewsCount,
          deliveryDaysMax: nextDeliveryDaysMax,
          deliveryLabel: nextDeliveryLabel,
          deliverySource: nextDeliverySource,
          keywords: offer.keywords,
          allergenTags: offer.allergenTags,
          affiliateUrl: offer.affiliateUrl,
          isUniversal: offer.isUniversal,
          isActive: offer.isActive,
          legalText: offer.legalText,
          imageUrl: nextImageUrl,
          sourceProvider: 'manual',
          commissionLabel: offer.commissionLabel,
        });
      }
    });

    res.json({
      totalProcessed: targets.length,
      updatedPriceCount,
      updatedDeliveryCount,
      updatedImageCount,
      antibotBlockedCount,
      state: await buildAdminState(),
    });
  });

  app.post('/api/admin/offers/batch-meta', requireAdmin, async (req, res) => {
    const rawUpdates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    if (rawUpdates.length === 0) {
      res.status(400).json({ error: 'Нет строк для обновления.' });
      return;
    }

    const allOffers = await getAllAffiliateOffers();
    const byId = new Map(allOffers.map((o) => [o.id, o]));
    let updatedCount = 0;

    for (const item of rawUpdates.slice(0, 300)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const existing = byId.get(id);
      if (!existing) continue;

      const rawPrice = Number(rec.priceRub);
      const hasValidPrice = Number.isFinite(rawPrice) && rawPrice >= 100 && rawPrice <= 20000;
      const nextPriceRub = hasValidPrice ? Math.round(rawPrice) : existing.priceRub;
      const priceChanged = hasValidPrice && nextPriceRub !== existing.priceRub;

      const rawDelivery = typeof rec.deliveryLabel === 'string' ? rec.deliveryLabel.trim() : '';
      const deliveryChanged = Boolean(rawDelivery && rawDelivery !== existing.deliveryLabel);
      const parsedDel = rawDelivery ? parseDeliveryHint(rawDelivery) : null;
      const nextDeliveryLabel = rawDelivery ? rawDelivery.slice(0, 60) : existing.deliveryLabel;
      const nextDeliveryDaysMax = parsedDel?.deliveryDaysMax ?? existing.deliveryDaysMax;

      const rawImg = rec.imageUrl !== undefined ? sanitizeImageUrlInput(rec.imageUrl) : existing.imageUrl;
      const imageChanged = rec.imageUrl !== undefined && rawImg !== (existing.imageUrl || '');

      if (!priceChanged && !deliveryChanged && !imageChanged) continue;

      await upsertAffiliateOffer({
        id: existing.id,
        title: existing.title,
        marketplace: existing.marketplace,
        priceRub: nextPriceRub,
        priceSource: priceChanged ? 'manual' : existing.priceSource,
        rating: existing.rating,
        reviewsCount: existing.reviewsCount,
        deliveryDaysMax: nextDeliveryDaysMax,
        deliveryLabel: nextDeliveryLabel,
        deliverySource: deliveryChanged ? 'manual' : existing.deliverySource,
        keywords: existing.keywords,
        allergenTags: existing.allergenTags,
        affiliateUrl: existing.affiliateUrl,
        isUniversal: existing.isUniversal,
        isActive: existing.isActive,
        legalText: existing.legalText,
        imageUrl: rawImg,
        sourceProvider: 'manual',
        commissionLabel: existing.commissionLabel,
      });
      updatedCount += 1;
    }

    res.json({
      updatedCount,
      state: await buildAdminState(),
    });
  });

  app.post('/api/admin/offers/match-text-meta', requireAdmin, async (req, res) => {
    const rawText = String(req.body?.rawText ?? '').trim();
    if (!rawText) {
      res.status(400).json({ error: 'Вставьте список товаров с ценами, сроками доставки или JSON с Ozon.' });
      return;
    }

    const allOffers = await getAllAffiliateOffers();
    const normTokens = (str: string) =>
      str
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[^a-zа-я0-9]+/gi, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3);

    const offerIndex = allOffers.map((offer) => ({
      offer,
      tokens: new Set(normTokens(offer.title)),
    }));

    interface ParsedMetaChunk {
      url?: string;
      imageUrl?: string;
      priceRub?: number;
      deliveryLabel?: string;
      deliveryDaysMax?: number;
      text: string;
    }

    const chunks: ParsedMetaChunk[] = [];
    const extractLinePrice = (line: string): number | undefined => {
      const m = line.match(/(\d[\d\s\u00a0\u202f]{1,5})\s*(?:₽|руб\.?|р(?:\b|(?=\s|$)))/i);
      if (!m?.[1]) return undefined;
      const n = Math.round(Number(m[1].replace(/[\s\u00a0\u202f]/g, '')));
      return n >= 100 && n <= 20000 ? n : undefined;
    };

    // Support direct JSON array exported from the browser Ozon helper snippet
    let parsedJsonArray: unknown[] | null = null;
    if (rawText.startsWith('[') && rawText.endsWith(']')) {
      try {
        const candidate = JSON.parse(rawText);
        if (Array.isArray(candidate)) parsedJsonArray = candidate;
      } catch {
        parsedJsonArray = null;
      }
    }

    if (parsedJsonArray) {
      for (const entry of parsedJsonArray) {
        if (!entry || typeof entry !== 'object') continue;
        const obj = entry as Record<string, unknown>;
        const titleStr = typeof obj.title === 'string' ? obj.title.trim() : '';
        const urlStr = typeof obj.url === 'string' ? obj.url.trim() : undefined;
        const imgStr = sanitizeImageUrlInput(obj.imageUrl ?? obj.img ?? obj.image);
        const rawP = typeof obj.priceRub === 'number' ? obj.priceRub : extractLinePrice(String(obj.price ?? ''));
        const validP =
          typeof rawP === 'number' && Number.isFinite(rawP) && rawP >= 100 && rawP <= 20000
            ? Math.round(rawP)
            : undefined;
        const delStr = typeof obj.delivery === 'string' ? obj.delivery : String(obj.deliveryLabel ?? '');
        const del = delStr ? parseDeliveryHint(delStr) : null;
        if (titleStr || urlStr) {
          chunks.push({
            url: urlStr,
            imageUrl: imgStr || undefined,
            priceRub: validP,
            deliveryLabel: del?.deliveryLabel ?? (delStr.trim() ? delStr.trim().slice(0, 60) : undefined),
            deliveryDaysMax: del?.deliveryDaysMax,
            text: `${titleStr} ${delStr}`.trim(),
          });
        }
      }
    } else {
      // Group lines into logical entries (either one-line items or multi-line copied Ozon cards)
      const rawLines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      let pendingLines: string[] = [];

      const flushPending = () => {
        if (pendingLines.length === 0) return;
        const joined = pendingLines.join(' ').trim();
        const allUrls = joined.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
        let imgCandidate = '';
        let productCandidate = '';
        for (const rawU of allUrls) {
          const cleanU = rawU.replace(/[),.;]+$/, '');
          if (/\.(?:jpg|jpeg|png|webp)(?:\?|$)|(?:ir|cdn\d*)\.ozone\.ru|wbbasket\.ru/i.test(cleanU)) {
            if (!imgCandidate) imgCandidate = sanitizeImageUrlInput(cleanU);
          } else if (!productCandidate) {
            productCandidate = cleanU;
          }
        }
        const price = extractLinePrice(joined);
        const del = parseDeliveryHint(joined);
        if (productCandidate || imgCandidate || price || del) {
          chunks.push({
            url: productCandidate || undefined,
            imageUrl: imgCandidate || undefined,
            priceRub: price,
            deliveryLabel: del?.deliveryLabel,
            deliveryDaysMax: del?.deliveryDaysMax,
            text: joined,
          });
        }
        pendingLines = [];
      };

      for (const line of rawLines) {
        const hasUrl = /https?:\/\/\S+/i.test(line);
        const hasPrice = extractLinePrice(line) !== undefined;
        const hasDel = parseDeliveryHint(line) !== null;
        const hasEnoughWords = normTokens(line).length >= 2;

        if ((hasUrl || (hasPrice && hasEnoughWords)) && pendingLines.length === 0) {
          pendingLines.push(line);
          flushPending();
          continue;
        }

        pendingLines.push(line);
        if (hasUrl || (pendingLines.length >= 2 && (hasPrice || hasDel))) {
          const joinedSoFar = pendingLines.join(' ');
          if (normTokens(joinedSoFar).length >= 2 && (extractLinePrice(joinedSoFar) || parseDeliveryHint(joinedSoFar))) {
            flushPending();
          }
        }
      }
      flushPending();
    }

    let matchedCount = 0;
    let updatedPriceCount = 0;
    let updatedDeliveryCount = 0;
    let updatedImageCount = 0;
    const matchedIds = new Set<string>();

    for (const chunk of chunks) {
      if (!chunk.priceRub && !chunk.deliveryLabel && !chunk.imageUrl) continue;

      let matchedOffer = chunk.url
        ? allOffers.find((o) => o.affiliateUrl.trim() === chunk.url)
        : undefined;

      if (!matchedOffer) {
        const cTokens = normTokens(chunk.text);
        if (cTokens.length === 0) continue;
        let bestScore = 0;
        let bestCandidate: (typeof offerIndex)[number] | null = null;
        for (const entry of offerIndex) {
          let hits = 0;
          for (const t of cTokens) {
            if (entry.tokens.has(t)) hits += 1;
          }
          if (hits === 0) continue;
          const score = hits / Math.max(1, Math.min(cTokens.length, entry.tokens.size));
          if (hits >= 2 && score > bestScore) {
            bestScore = score;
            bestCandidate = entry;
          } else if (hits === 1 && cTokens.length <= 3 && entry.tokens.size <= 3 && score > bestScore) {
            bestScore = score;
            bestCandidate = entry;
          }
        }
        if (bestCandidate && bestScore >= 0.34) {
          matchedOffer = bestCandidate.offer;
        }
      }

      if (!matchedOffer || matchedIds.has(matchedOffer.id)) continue;
      matchedIds.add(matchedOffer.id);
      matchedCount += 1;

      const nextPriceRub = chunk.priceRub ?? matchedOffer.priceRub;
      const nextPriceSource = chunk.priceRub ? 'parsed' : matchedOffer.priceSource;
      if (chunk.priceRub) updatedPriceCount += 1;

      const nextDeliveryLabel = chunk.deliveryLabel ?? matchedOffer.deliveryLabel;
      const nextDeliveryDaysMax = chunk.deliveryDaysMax ?? matchedOffer.deliveryDaysMax;
      const nextDeliverySource = chunk.deliveryLabel ? 'parsed' : matchedOffer.deliverySource;
      if (chunk.deliveryLabel) updatedDeliveryCount += 1;

      const nextImageUrl = chunk.imageUrl || matchedOffer.imageUrl;
      if (chunk.imageUrl && chunk.imageUrl !== matchedOffer.imageUrl) updatedImageCount += 1;

      await upsertAffiliateOffer({
        id: matchedOffer.id,
        title: matchedOffer.title,
        marketplace: matchedOffer.marketplace,
        priceRub: nextPriceRub,
        priceSource: nextPriceSource,
        rating: matchedOffer.rating,
        reviewsCount: matchedOffer.reviewsCount,
        deliveryDaysMax: nextDeliveryDaysMax,
        deliveryLabel: nextDeliveryLabel,
        deliverySource: nextDeliverySource,
        keywords: matchedOffer.keywords,
        allergenTags: matchedOffer.allergenTags,
        affiliateUrl: matchedOffer.affiliateUrl,
        isUniversal: matchedOffer.isUniversal,
        isActive: matchedOffer.isActive,
        legalText: matchedOffer.legalText,
        imageUrl: nextImageUrl,
        sourceProvider: 'manual',
        commissionLabel: matchedOffer.commissionLabel,
      });
    }

    res.json({
      matchedCount,
      updatedPriceCount,
      updatedDeliveryCount,
      updatedImageCount,
      state: await buildAdminState(),
    });
  });

  app.post('/api/admin/offers/import-telegram', requireAdmin, async (req, res) => {
    const channel = String(req.body?.channel ?? '').trim();
    if (!channel) {
      res.status(400).json({ error: 'Укажите адрес канала (например, @my_channel или https://t.me/my_channel).' });
      return;
    }

    try {
      const result = await importOffersFromTelegramChannel(channel);
      res.json({
        ...result,
        state: await buildAdminState(),
      });
    } catch (err) {
      console.warn('[Telegram Channel Import] Failed:', err instanceof Error ? err.message : err);
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Не удалось загрузить посты из Telegram-канала.',
      });
    }
  });

  app.get('/api/admin/offers/coverage', requireAdmin, async (_req, res) => {
    const [participants, offers, settings] = await Promise.all([
      getAllParticipants(),
      getAllAffiliateOffers(),
      getSettings(),
    ]);
    res.json(
      analyzeCatalogCoverage(
        participants.filter((p) => !p.isTest),
        offers,
        settings.affiliate,
      ),
    );
  });

  app.post('/api/admin/offers/preview', requireAdmin, async (req, res) => {
    const participantId = typeof req.body?.participantId === 'string' ? req.body.participantId : '';
    let interests = String(req.body?.interests ?? '');
    let wishes = String(req.body?.wishes ?? '');
    let nick = '';

    if (participantId) {
      const row = await getParticipantRowById(participantId);
      if (row) {
        nick = row.nick;
        interests = row.interests;
        wishes = row.wishes;
      }
    }

    const [activeOffers, settings] = await Promise.all([
      getActiveAffiliateOffers(),
      getSettings(),
    ]);
    const result = matchGiftOffersWithDiagnostics(
      { id: participantId || undefined, nick: nick || undefined, interests, wishes },
      activeOffers,
      { limit: 3, affiliateSettings: settings.affiliate },
    );
    res.json({ interests, wishes, ...result });
  });

  app.post('/api/admin/offers/:id/photo', requireAdmin, async (req, res) => {
    const offerId = String(req.params.id ?? '').trim().slice(0, 80);
    const offer = await getAffiliateOfferById(offerId);
    if (!offer) {
      res.status(404).json({ error: 'Товар не найден.' });
      return;
    }

    const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
    const match = rawDataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) {
      res.status(400).json({ error: 'Ожидается изображение JPEG, PNG или WebP.' });
      return;
    }

    let buf: Buffer;
    try {
      buf = Buffer.from(match[2], 'base64');
    } catch {
      res.status(400).json({ error: 'Не удалось прочитать файл изображения.' });
      return;
    }
    if (!buf.length || buf.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Размер фото не должен превышать 5 МБ.' });
      return;
    }

    let mime = detectRawImageMime(buf);
    if (!mime) {
      res.status(400).json({ error: 'Файл не похож на корректное фото JPEG, PNG или WebP.' });
      return;
    }

    if (mime === 'image/webp') {
      const converted = await convertWebpToJpeg(buf);
      if (converted) {
        buf = converted;
        mime = 'image/jpeg';
      }
    }

    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
    const fileName = `upload-${hash}.${ext}`;
    const photosDir = path.join(process.cwd(), 'data', 'offer-photos');
    fs.mkdirSync(photosDir, { recursive: true });
    fs.writeFileSync(path.join(photosDir, fileName), buf);

    const nextImageUrl = `${getPublicBaseUrl()}/api/gift-photo/${fileName}`;
    giftImageProxyCache.delete(offer.id);

    await upsertAffiliateOffer({
      ...offer,
      imageUrl: nextImageUrl,
      sourceProvider: 'manual',
    });

    res.json({
      ok: true,
      imageUrl: nextImageUrl,
      state: await buildAdminState(),
    });
  });

  app.get('/api/admin/offers/tg-preview-status', requireAdmin, async (_req, res) => {
    const settings = await getSettings();
    res.json({
      ok: true,
      previewMode: settings.affiliate?.telegramPreviewMode === 'direct' ? 'direct' : 'tracked',
      recentHits: tgCrawlerHits.slice(0, 15),
    });
  });

  app.post('/api/admin/offers/test-tg-preview', requireAdmin, async (req, res) => {
    const targetUsername =
      String(req.body?.targetUsername ?? 'mondarink').trim().replace(/^@/, '') || 'mondarink';
    const requestedOfferId = typeof req.body?.offerId === 'string' ? req.body.offerId.trim() : '';

    const chatId = await resolveTelegramChatForUsername(targetUsername);
    if (!isTelegramEnabled()) {
      res.status(400).json({ error: 'Telegram-бот не включён на сервере.' });
      return;
    }
    if (!chatId) {
      const botHint = TELEGRAM_BOT_USERNAME ? `@${TELEGRAM_BOT_USERNAME}` : 'вашего Telegram-бота';
      res.status(400).json({
        error: `Бот ещё не знает chat_id для @${targetUsername}. Напишите ${botHint} /start или /test_draw.`,
      });
      return;
    }

    const [activeOffers, settings] = await Promise.all([
      getActiveAffiliateOffers(),
      getSettings(),
    ]);
    const offer =
      (requestedOfferId ? activeOffers.find((o) => o.id === requestedOfferId) : undefined) ??
      activeOffers.find((o) => Boolean(o.imageUrl?.trim())) ??
      activeOffers[0];

    if (!offer || !/^https?:\/\//i.test(offer.affiliateUrl)) {
      res.status(400).json({ error: 'В каталоге нет активного товара с корректной ссылкой.' });
      return;
    }

    const previewMode: 'tracked' | 'direct' =
      settings.affiliate?.telegramPreviewMode === 'direct' ? 'direct' : 'tracked';
    const mpShort = offer.marketplace === 'wb' ? 'WB' : 'Ozon';
    const hasRealPrice = offer.priceSource && offer.priceSource !== 'default';
    const hasRealDelivery =
      offer.deliverySource && offer.deliverySource !== 'default' && Boolean(offer.deliveryLabel?.trim());
    const metaParts: string[] = [];
    if (hasRealPrice) metaParts.push(`${offer.priceRub} ₽`);
    if (hasRealDelivery) metaParts.push(offer.deliveryLabel.trim());

    const targetUrl =
      previewMode === 'direct'
        ? offer.affiliateUrl.trim()
        : buildOfferOutboundUrl({
            id: offer.id,
            title: offer.title,
            marketplace: offer.marketplace,
            priceRub: offer.priceRub,
            priceSource: offer.priceSource,
            rating: offer.rating,
            reviewsCount: offer.reviewsCount,
            deliveryDaysMax: offer.deliveryDaysMax,
            deliveryLabel: offer.deliveryLabel,
            deliverySource: offer.deliverySource,
            affiliateUrl: offer.affiliateUrl,
            matchReason: 'Тест превью',
            imageUrl: offer.imageUrl,
            legalText: offer.legalText,
          });

    const escHtml = (v: string) =>
      v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const escAttr = (v: string) =>
      v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const linkLabel =
      metaParts.length > 0 ? `Открыть на ${mpShort} · ${metaParts.join(' · ')}` : `Открыть на ${mpShort}`;
    const legalLine = offer.legalText?.trim() ? `\n<i>${escHtml(offer.legalText.trim())}</i>` : '';
    const messageHtml = `1️⃣ <a href="${escAttr(targetUrl)}">${escHtml(linkLabel)}</a>${legalLine}`;

    const beforeTs = Date.now();
    const sendResult = await sendTelegramTextDetailed(
      chatId,
      messageHtml,
      undefined,
      'HTML',
      {
        is_disabled: false,
        url: targetUrl,
        prefer_small_media: true,
        show_above_text: false,
      },
      true,
    );

    let recentForOffer: TgCrawlerHit[] = [];
    if (sendResult.ok && previewMode === 'tracked') {
      const deadline = Date.now() + 2200;
      while (Date.now() < deadline) {
        recentForOffer = tgCrawlerHits.filter(
          (h) => h.ts >= beforeTs - 500 && h.offerId === offer.id,
        );
        const hasOg = recentForOffer.some((h) => h.kind === 'og');
        const hasImg = recentForOffer.some((h) => h.kind === 'image');
        if (hasOg && hasImg) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      recentForOffer = tgCrawlerHits.filter(
        (h) => h.ts >= beforeTs - 500 && h.offerId === offer.id,
      );
    }

    const ogHit = recentForOffer.some((h) => h.kind === 'og');
    const imgHit = recentForOffer.some((h) => h.kind === 'image');

    let verdict:
      | 'ok_crawler'
      | 'crawler_og_only'
      | 'crawler_blocked'
      | 'direct_sent'
      | 'send_failed' = 'send_failed';
    let verdictText = 'Не удалось отправить тестовую карточку через Telegram Bot API.';

    if (!sendResult.ok) {
      verdict = 'send_failed';
      verdictText = `Ошибка отправки Telegram (${sendResult.status || 'сеть'}): ${sendResult.rawError || 'нет ответа'}`;
    } else if (previewMode === 'direct') {
      verdict = 'direct_sent';
      verdictText =
        'Карточка отправлена в режиме прямых ссылок Ozon/WB (без нашего сервера). Проверьте превью в Telegram — обычно сам Telegram показывает фото товара.';
    } else if (ogHit && imgHit) {
      verdict = 'ok_crawler';
      verdictText =
        'Отлично: краулер Telegram успешно скачал и страницу товара, и картинку с нашего сервера! Компактная карточка с миниатюрой должна отобразиться в боте.';
    } else if (ogHit && !imgHit) {
      verdict = 'crawler_og_only';
      verdictText =
        'Краулер Telegram открыл страницу товара, но ещё не скачал картинку (возможен кэш Telegram или таймаут). Проверьте сообщение в боте или переключитесь на прямые ссылки.';
    } else if (sendResult.hasWebPagePreview) {
      verdict = 'ok_crawler';
      verdictText =
        'Telegram вернул готовое веб-превью из своего кэша. Проверьте компактную карточку в чате с ботом.';
    } else {
      verdict = 'crawler_blocked';
      verdictText =
        'Карточка ушла, но краулер Telegram не достучался до нашего домена (возможна сетевая блокировка или кэш без превью). Рекомендуем в 1 тап переключить режим на «Прямые ссылки Ozon/WB».';
    }

    res.json({
      ok: sendResult.ok,
      previewMode,
      targetUsername,
      targetUrl,
      offer: {
        id: offer.id,
        title: offer.title,
        marketplace: offer.marketplace,
        hasImage: Boolean(offer.imageUrl?.trim()),
      },
      sendResult,
      crawlerHits: recentForOffer,
      verdict,
      verdictText,
    });
  });

  app.delete('/api/admin/offers/:id', requireAdmin, async (req, res) => {
    await deleteAffiliateOffer(req.params.id);
    res.json(await buildAdminState());
  });

  app.post('/api/admin/test/send-draw-preview', requireAdmin, async (req, res) => {
    const rawScenario = String(req.body?.scenario ?? 'coffee');
    const scenario: DrawPreviewScenario | 'all' =
      rawScenario === 'car_brush' ||
      rawScenario === 'surprise' ||
      rawScenario === 'custom' ||
      rawScenario === 'all'
        ? rawScenario
        : 'coffee';
    const targetUsername =
      String(req.body?.targetUsername ?? 'mondarink').trim().replace(/^@/, '') || 'mondarink';
    const customInterests =
      typeof req.body?.customInterests === 'string' ? req.body.customInterests : undefined;
    const customWishes =
      typeof req.body?.customWishes === 'string' ? req.body.customWishes : undefined;
    const previewOnly = Boolean(req.body?.previewOnly);

    const chatId = await resolveTelegramChatForUsername(targetUsername);
    if (!previewOnly && (!chatId || !isTelegramEnabled())) {
      const botHint = TELEGRAM_BOT_USERNAME ? `@${TELEGRAM_BOT_USERNAME}` : 'вашего Telegram-бота';
      const result = await sendDrawPreviewToTelegram({
        chatId: '',
        scenario,
        customInterests,
        customWishes,
      });
      res.status(400).json({
        error: !isTelegramEnabled()
          ? 'Telegram-бот не включён в .env на сервере.'
          : `Бот ещё не знает chat_id для @${targetUsername}. Откройте ${botHint} в Telegram и отправьте команду /test_draw (или /start) — сразу после этого кнопка заработает!`,
        targetFound: false,
        targetUsername,
        previews: result.previews,
      });
      return;
    }

    const result = await sendDrawPreviewToTelegram({
      chatId: previewOnly ? '' : (chatId ?? ''),
      scenario,
      customInterests,
      customWishes,
    });
    res.json({
      ok: previewOnly ? true : result.sentCount > 0,
      targetFound: Boolean(chatId),
      targetUsername,
      sentCount: result.sentCount,
      previews: result.previews,
    });
  });

  app.get('/api/admin/export/csv', requireAdmin, async (_req, res) => {
    const participants = (await getAllParticipants()).filter((p) => !p.isTest);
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
    res.json({
      ok: true,
      dbEngine: DB_ENGINE,
      bots: getBotDiagnostics(),
    });
  });

  const httpServer = http.createServer(app);
  httpServer.on('error', (err) => {
    console.error('[HTTP Server] Error:', err);
  });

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
      const indexPath = path.join(distPath, 'index.html');
      if (!fs.existsSync(indexPath)) {
        res
          .status(503)
          .type('text/plain; charset=utf-8')
          .send('Сборка приложения не найдена (dist/index.html). Выполните npm run build.');
        return;
      }
      const html = fs.readFileSync(indexPath, 'utf-8');
      res
        .status(200)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(rewriteHtmlForDistrict(html, isPreoRequest(req)));
    });
  }

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      console.error(
        `[Express Error] ${req.method} ${req.originalUrl}:`,
        err instanceof Error ? err.stack || err.message : err,
      );
      if (res.headersSent) {
        next(err);
        return;
      }
      if (req.path.startsWith('/api/')) {
        res.status(500).json({ error: 'Внутренняя ошибка сервера. Попробуйте ещё раз.' });
        return;
      }
      res.status(500).type('text/plain; charset=utf-8').send('Internal Server Error');
    },
  );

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

  let shuttingDown = false;
  const handleShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Process] ${signal} received, shutting down bots and HTTP server cleanly...`);
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 2500);
    forceTimer.unref();

    try {
      await stopBotPolling();
    } catch {
      // ignore
    }
    httpServer.close(() => {
      clearTimeout(forceTimer);
      process.exit(0);
    });
  };

  process.once('SIGINT', () => {
    void handleShutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void handleShutdown('SIGTERM');
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught exception:', err);
});

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
