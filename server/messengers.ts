import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sendNotification as sendWebPushNotification } from 'web-push';
import {
  appendWaveRemindedToken,
  applyGiftReorder,
  clearFreshCodeRequestedAndSave,
  clearParticipantBotBlocked,
  clearWaveGroupForSolo,
  createNotificationRecord,
  deletePushSubscriptionByEndpoint,
  getActiveAffiliateOffers,
  getActiveSantaForRecipient,
  getAllParticipantRows,
  getAllParticipants,
  getDuePickupReminders,
  getOrCreateWebPushVapidKeys,
  getParticipantRowById,
  getParticipantRowByMaxChatId,
  getParticipantRowByTelegramChatId,
  getParticipantsByMaxChatId,
  getParticipantsByTelegramChatId,
  getParticipantsByWaveGroupId,
  getPushSubscriptionsForParticipant,
  getSettings,
  getTelegramUsernameChatId,
  linkMaxByNick,
  linkMaxByToken,
  linkTelegramByNick,
  linkTelegramByToken,
  markFreshCodeRequested,
  markGiftArrivedPvz,
  markGiftOrdered,
  markGiftPickedUp,
  releasePgPollerLock,
  releaseSingleRescueMember,
  reportIssueById,
  resetNightUnlockedWaveToToday,
  resetWaveEscrowForTomorrow,
  resolveWaveAgreedDay,
  restartWaveVoteWindow,
  savePendingEscrowCode,
  saveTelegramUsernameChatId,
  setAwaitingBotInput,
  setParticipantBotBlocked,
  setParticipantEarlyRescueState,
  setParticipantEmergencyPhone,
  setParticipantWaveVote,
  setRecipientPickupDay,
  setSantaRemindedDay,
  setWaveVoteWindow,
  tryAcquirePgPollerLock,
  unlockWaveMembers,
  updateGiftOrderEta,
  updateGiftOrderPvzOnly,
  updateParticipantMessengerProfile,
  updateGiftOrderEtaAndResetNudges,
  updatePvzStorageDeadline,
  upsertAffiliateOffer,
  wipeExpiredCodesAtNight,
  wipeStalePendingEscrowCode,
  type ParticipantRow,
} from './db.ts';
import {
  describeGiftOfferForSanta,
  matchGiftOffersWithDiagnostics,
  matchGiftOffersForRecipient,
  parseQuickOfferText,
} from './gifts.ts';
import {
  deterministicTelegramOfferId,
  extractOffersFromTelegramPosts,
  fetchTelegramPostPreview,
} from './telegramImport.ts';
import { enrichOfferMetadataFromUrl } from './productMeta.ts';
import {
  addDaysToIso,
  AUTO_EXCLUDE_DEADLINE_LABEL,
  buildPvzStorageDeadlineOptions,
  buildWaitingRecipientReassuranceMessage,
  computeEstimatedStorageDeadlineDate,
  DISTRICT_IDS,
  type DistrictId,
  formatShortRuDate,
  formatWaveDayLabel,
  getAllowedPvzAddresses,
  getDaysLeftUntilKrasnoyarskDate,
  getDistrictMeta,
  getDistrictPvzSummary,
  getDynamicOrderEtaOptions,
  getHouseName,
  getHouseShortName,
  getKrasnoyarskHour,
  getKrasnoyarskHourMinute,
  getKrasnoyarskTodayIso,
  getPickupDayOptions,
  getShortPvzLabel,
  getWaveVoteDayPair,
  inferOrderEtaEndDate,
  isAllowedPvzForMarketplace,
  isQrSubmissionWindowOpen,
  normalizeDistrictId,
  ORDER_DEADLINE_LABEL,
  parseUserStorageDateInput,
  QR_WINDOW_END_HOUR,
  QR_WINDOW_START_HOUR,
  resolveOrderEtaLabel,
} from '../src/lib/houses.ts';
import type {
  MarketplaceType,
  RecommendedGiftItem,
  WaveCircleEdgeKind,
  WaveCircleEdgeSummary,
  WaveCircleNodeSummary,
  WaveStatusSummary,
  WaveVoteChoice,
} from '../src/types.ts';
import { renderAnonymizedWaveCirclePngDataUrl } from './waveCirclePng.ts';
import {
  detectRasterMimeFromBuffer,
  normalizePickupImageDataUrl,
  normalizePickupImageDataUrlAsync,
  renderPickupCardPngDataUrl,
} from './pickupCardPng.ts';

const TG_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
export const TELEGRAM_BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME?.trim() || null;
const TELEGRAM_ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
const TELEGRAM_INTERFACE = process.env.TELEGRAM_INTERFACE?.trim() || '';

const MAX_BOT_TOKEN = process.env.MAX_BOT_TOKEN?.trim() || '';
export const MAX_BOT_USERNAME = process.env.MAX_BOT_USERNAME?.trim() || null;
const CONFIGURED_MAX_API_BASE = (process.env.MAX_API_BASE?.trim() || '').replace(/\/+$/, '');
let activeMaxApiBase = CONFIGURED_MAX_API_BASE || 'https://platform-api.max.ru';
let detectedMaxUsername: string | null = MAX_BOT_USERNAME;

const BOT_POLLING_DISABLED =
  /^(1|true|yes|off)$/i.test((process.env.DISABLE_BOT_POLLING ?? '').trim()) ||
  /^(0|false|no|off)$/i.test((process.env.BOT_POLLING_ENABLED ?? '').trim());

export type BotPollerStatus =
  | 'unconfigured'
  | 'disabled'
  | 'starting'
  | 'polling'
  | 'conflict_409'
  | 'standby_lock'
  | 'error';

export interface BotChannelDiagnostics {
  enabled: boolean;
  pollingEnabled: boolean;
  status: BotPollerStatus;
  username: string | null;
  apiBase?: string;
  conflictCount: number;
  lastError: string | null;
  lastErrorAt: string | null;
  lastOkAt: string | null;
  lastUpdateAt: string | null;
}

export interface BotDiagnosticsSnapshot {
  pid: number;
  pollingDisabledByEnv: boolean;
  telegram: BotChannelDiagnostics;
  max: BotChannelDiagnostics;
}

const botDiag: {
  telegram: Omit<BotChannelDiagnostics, 'enabled' | 'pollingEnabled' | 'username'>;
  max: Omit<BotChannelDiagnostics, 'enabled' | 'pollingEnabled' | 'username' | 'apiBase'>;
} = {
  telegram: {
    status: TG_BOT_TOKEN.length > 10 ? (BOT_POLLING_DISABLED ? 'disabled' : 'starting') : 'unconfigured',
    conflictCount: 0,
    lastError: null,
    lastErrorAt: null,
    lastOkAt: null,
    lastUpdateAt: null,
  },
  max: {
    status: MAX_BOT_TOKEN.length > 10 ? (BOT_POLLING_DISABLED ? 'disabled' : 'starting') : 'unconfigured',
    conflictCount: 0,
    lastError: null,
    lastErrorAt: null,
    lastOkAt: null,
    lastUpdateAt: null,
  },
};

export function getBotDiagnostics(): BotDiagnosticsSnapshot {
  return {
    pid: process.pid,
    pollingDisabledByEnv: BOT_POLLING_DISABLED,
    telegram: {
      enabled: isTelegramEnabled(),
      pollingEnabled: isTelegramEnabled() && !BOT_POLLING_DISABLED,
      username: TELEGRAM_BOT_USERNAME,
      ...botDiag.telegram,
    },
    max: {
      enabled: isMaxEnabled(),
      pollingEnabled: isMaxEnabled() && !BOT_POLLING_DISABLED,
      username: getEffectiveMaxBotUsername(),
      apiBase: activeMaxApiBase,
      ...botDiag.max,
    },
  };
}

export function getEffectiveMaxBotUsername(): string | null {
  return detectedMaxUsername || MAX_BOT_USERNAME;
}

function escapeCurlConfigValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function formatMarketplaceLabel(mp: string | null | undefined): string {
  if (mp === 'ozon') return 'Ozon';
  if (mp === 'wb') return 'Wildberries';
  return 'WB / Ozon';
}

export function formatGiftStatusRussian(status: string): string {
  switch (status) {
    case 'ordered':
      return 'Заказан на WB/Ozon';
    case 'arrived_pvz':
      return 'В ПВЗ — ждём выбор дня';
    case 'pickup_day_chosen':
      return 'День выбран — ждём код';
    case 'code_sent':
      return 'Код передан получателю';
    case 'picked_up':
      return 'Подарок получен';
    case 'issue':
      return 'Проблема / подстраховка';
    default:
      return 'Ждёт заказа';
  }
}

function isAbortLikeError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true;
    if (/aborted|abort/i.test(err.message)) return true;
  }
  return false;
}

async function maxApiRequest(
  baseUrl: string,
  pathAndQuery: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  timeoutSec = 15,
  abortSignal?: AbortSignal,
): Promise<{ ok: boolean; status: number; text: string }> {
  const fullUrl = `${baseUrl}/${pathAndQuery.replace(/^\/+/, '')}`;
  const payloadStr = body !== undefined ? JSON.stringify(body) : undefined;

  return new Promise((resolve, reject) => {
    if (abortSignal?.aborted) {
      const abortErr = new Error('MAX API request aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    const args = ['-sS', '-K', '-', '-w', '\n%{http_code}'];
    if (method === 'POST') {
      args.push('-X', 'POST');
    }
    if (payloadStr !== undefined) {
      args.push('-H', 'Content-Type: application/json', '--data-binary', payloadStr);
    }

    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        const abortErr = new Error('MAX API request aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      }
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      abortSignal?.removeEventListener('abort', onAbort);
    };

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      cleanup();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code) => {
      cleanup();
      if (settled) return;
      settled = true;
      if (code !== 0) {
        reject(new Error(`curl exited ${code}: ${stderr.trim() || 'network error'}`));
        return;
      }
      const idx = stdout.lastIndexOf('\n');
      const bodyText = idx >= 0 ? stdout.slice(0, idx) : stdout;
      const status = idx >= 0 ? Number(stdout.slice(idx + 1).trim()) || 0 : 0;
      resolve({
        ok: status >= 200 && status < 300,
        status,
        text: bodyText,
      });
    });

    const configLines = [
      `url = "${escapeCurlConfigValue(fullUrl)}"`,
      `header = "Authorization: ${escapeCurlConfigValue(MAX_BOT_TOKEN)}"`,
      `max-time = "${timeoutSec}"`,
    ];
    child.stdin.write(`${configLines.join('\n')}\n`);
    child.stdin.end();
  });
}

interface TgResponse {
  ok: boolean;
  status: number;
  text: string;
}

async function tgApiRequest(
  pathAndQuery: string,
  body?: unknown,
  timeoutSec = 15,
  abortSignal?: AbortSignal,
): Promise<TgResponse> {
  const url = `https://api.telegram.org/bot${TG_BOT_TOKEN}/${pathAndQuery}`;

  if (!TELEGRAM_INTERFACE) {
    const signal = abortSignal
      ? AbortSignal.any([AbortSignal.timeout(timeoutSec * 1000), abortSignal])
      : AbortSignal.timeout(timeoutSec * 1000);
    const res = await fetch(url, {
      method: body !== undefined ? 'POST' : 'GET',
      ...(body !== undefined
        ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
      signal,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  }

  return new Promise<TgResponse>((resolve, reject) => {
    if (abortSignal?.aborted) {
      const abortErr = new Error('Telegram API request aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }

    const args = ['-sS', '-4', '--interface', TELEGRAM_INTERFACE, '-K', '-', '-w', '\n%{http_code}'];
    if (body !== undefined) {
      args.push('-X', 'POST', '-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
    }

    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      if (!settled) {
        settled = true;
        const abortErr = new Error('Telegram API request aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      }
    };
    abortSignal?.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      abortSignal?.removeEventListener('abort', onAbort);
    };

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      cleanup();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code) => {
      cleanup();
      if (settled) return;
      settled = true;
      if (code !== 0) {
        reject(new Error(`curl exited ${code}: ${stderr.trim() || 'network error'}`));
        return;
      }
      const idx = stdout.lastIndexOf('\n');
      const bodyText = idx >= 0 ? stdout.slice(0, idx) : stdout;
      const status = idx >= 0 ? Number(stdout.slice(idx + 1).trim()) || 0 : 0;
      resolve({
        ok: status >= 200 && status < 300,
        status,
        text: bodyText,
      });
    });

    child.stdin.write(`url = "${escapeCurlConfigValue(url)}"\nmax-time = "${timeoutSec}"\n`);
    child.stdin.end();
  });
}

async function downloadTelegramFileAsDataUrl(fileId: string): Promise<string | null> {
  if (!isTelegramEnabled()) return null;
  try {
    const infoRes = await tgApiRequest(`getFile?file_id=${encodeURIComponent(fileId)}`, undefined, 15);
    if (!infoRes.ok) return null;
    const info = JSON.parse(infoRes.text) as { ok?: boolean; result?: { file_path?: string } };
    const filePath = info.result?.file_path;
    if (!filePath) return null;

    const fileUrl = `https://api.telegram.org/file/bot${TG_BOT_TOKEN}/${filePath}`;
    let buf: Buffer;

    if (!TELEGRAM_INTERFACE) {
      const res = await fetch(fileUrl, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return null;
      buf = Buffer.from(await res.arrayBuffer());
    } else {
      buf = await new Promise<Buffer>((resolve, reject) => {
        const args = ['-sS', '-4', '--interface', TELEGRAM_INTERFACE, '-K', '-'];
        const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
        const chunks: Buffer[] = [];
        let stderr = '';
        child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('close', (code) => {
          if (code !== 0) {
            reject(new Error(stderr || `curl exited ${code}`));
            return;
          }
          resolve(Buffer.concat(chunks));
        });
        child.stdin.write(`url = "${escapeCurlConfigValue(fileUrl)}"\nmax-time = "20"\n`);
        child.stdin.end();
      });
    }

    if (buf.length === 0 || buf.length > 20 * 1024 * 1024) return null;
    const normalized = await normalizePickupImageDataUrlAsync(buf);
    if (normalized) return normalized;
    const lowerPath = filePath.toLowerCase();
    const magicMime = detectRasterMimeFromBuffer(buf);
    const ext =
      magicMime ||
      (lowerPath.endsWith('.png')
        ? 'image/png'
        : lowerPath.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg');
    return ext === 'image/png' || ext === 'image/jpeg'
      ? `data:${ext};base64,${buf.toString('base64')}`
      : null;
  } catch (err) {
    console.error('[Telegram Bot] download file error:', err);
    return null;
  }
}

export function isTelegramEnabled(): boolean {
  return TG_BOT_TOKEN.length > 10;
}

export function isMaxEnabled(): boolean {
  return MAX_BOT_TOKEN.length > 10;
}

export interface BotActionButton {
  text: string;
  action?: string;
  url?: string;
}

type ButtonRows = BotActionButton[][];

interface TgInlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

interface TgInlineKeyboard {
  inline_keyboard: TgInlineKeyboardButton[][];
}

const MAIN_MENU_BUTTONS: ButtonRows = [
  [
    { text: '🎁 Кому я дарю', action: 'santa_target' },
    { text: '🎀 Мой подарок', action: 'santa_my_gift' },
  ],
];

export const ORDER_REMINDER_BUTTONS: ButtonRows = [
  [
    { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
    { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
  ],
  [
    { text: '📅 Закажу сегодня', action: 'ord_plan:today' },
    { text: '📆 Закажу завтра', action: 'ord_plan:tomorrow' },
  ],
  [
    { text: '⏳ Закажу позже', action: 'ord_plan:later' },
    { text: '🎁 Кому я дарю', action: 'santa_target' },
  ],
];

function toTgKeyboard(rows: ButtonRows): TgInlineKeyboard {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((btn) =>
        btn.url
          ? { text: btn.text, url: btn.url }
          : { text: btn.text, callback_data: btn.action || '' },
      ),
    ),
  };
}

function toMaxAttachments(rows: ButtonRows) {
  return [
    {
      type: 'inline_keyboard',
      payload: {
        buttons: rows.map((row) =>
          row.map((btn) =>
            btn.url
              ? { type: 'link', text: btn.text, url: btn.url }
              : { type: 'callback', text: btn.text, payload: btn.action || '' },
          ),
        ),
      },
    },
  ];
}

function parseImageDataUrl(dataUrl: string): { mime: string; ext: string; buffer: Buffer } | null {
  const normalized = normalizePickupImageDataUrl(dataUrl) ?? dataUrl.trim();
  const match = /^data:(image\/(png|jpeg|jpg|webp));base64,(.+)$/i.exec(normalized);
  if (!match) return null;
  const rawSub = match[2].toLowerCase();
  const mime = rawSub === 'jpg' ? 'image/jpeg' : `image/${rawSub}`;
  const ext = rawSub === 'png' ? 'png' : rawSub === 'webp' ? 'webp' : 'jpg';
  try {
    const buffer = Buffer.from(match[3], 'base64');
    if (buffer.length === 0) return null;
    return { mime, ext, buffer };
  } catch {
    return null;
  }
}

function buildPvzKeyboard(mp: MarketplaceType, district: DistrictId): ButtonRows {
  const allowedPvzs = getAllowedPvzAddresses(mp, district);
  const rows: ButtonRows = [];
  const labels = allowedPvzs.map((addr) => getShortPvzLabel(addr, district));
  const useSingleColumn = district !== 'svetly' || labels.some((l) => l.length > 8);

  if (useSingleColumn) {
    for (let i = 0; i < allowedPvzs.length; i += 1) {
      rows.push([{ text: `📍 ${labels[i]}`, action: `santa_pvz:${mp}:${i}` }]);
    }
  } else if (allowedPvzs.length === 3) {
    rows.push(
      labels.map((label, i) => ({
        text: `📍 ${label}`,
        action: `santa_pvz:${mp}:${i}`,
      })),
    );
  } else {
    for (let i = 0; i < allowedPvzs.length; i += 2) {
      const row = [{ text: `📍 ${labels[i]}`, action: `santa_pvz:${mp}:${i}` }];
      if (allowedPvzs[i + 1]) {
        row.push({
          text: `📍 ${labels[i + 1]}`,
          action: `santa_pvz:${mp}:${i + 1}`,
        });
      }
      rows.push(row);
    }
  }
  rows.push([{ text: '↩️ Назад', action: 'santa_target' }]);
  return rows;
}

export function buildOrderEtaKeyboard(actionPrefix: string, backAction?: string): ButtonRows {
  const options = getDynamicOrderEtaOptions();
  const rows: ButtonRows = [];
  for (let i = 0; i < options.length; i += 2) {
    const row: BotActionButton[] = [];
    const first = options[i];
    if (first) {
      row.push({
        text: first.key === 'unknown' ? `❔ ${first.label}` : `📅 ${first.label}`,
        action: `${actionPrefix}:${first.key}`,
      });
    }
    const second = options[i + 1];
    if (second) {
      row.push({
        text: second.key === 'unknown' ? `❔ ${second.label}` : `📅 ${second.label}`,
        action: `${actionPrefix}:${second.key}`,
      });
    }
    rows.push(row);
  }
  if (backAction) {
    rows.push([{ text: '↩️ Назад', action: backAction }]);
  }
  return rows;
}

export function buildPvzStorageDeadlineKeyboard(
  marketplace?: string | null,
  backAction?: string,
): ButtonRows {
  const mp = marketplace === 'wb' || marketplace === 'ozon' ? marketplace : null;
  const options = buildPvzStorageDeadlineOptions(mp);
  const rows: ButtonRows = [];
  for (let i = 0; i < options.length; i += 2) {
    const row: BotActionButton[] = [];
    const first = options[i];
    if (first) {
      row.push({
        text: `до ${first.label}`,
        action: `santa_set_storage:${first.dateIso}`,
      });
    }
    const second = options[i + 1];
    if (second) {
      row.push({
        text: `до ${second.label}`,
        action: `santa_set_storage:${second.dateIso}`,
      });
    }
    rows.push(row);
  }
  rows.push([{ text: '✍️ Написать свою дату (ДД.ММ)', action: 'santa_type_storage' }]);
  if (backAction) {
    rows.push([{ text: '↩️ Назад', action: backAction }]);
  }
  return rows;
}

export function getEffectivePvzDeadlineDate(row: ParticipantRow): string {
  if (row.pvz_storage_deadline_date && /^\d{4}-\d{2}-\d{2}$/.test(row.pvz_storage_deadline_date)) {
    return row.pvz_storage_deadline_date;
  }
  const mp = row.order_marketplace === 'wb' || row.order_marketplace === 'ozon' ? row.order_marketplace : null;
  const baseIso = row.pvz_arrived_at || new Date().toISOString();
  return computeEstimatedStorageDeadlineDate(mp, baseIso);
}

function formatDaysLeftRu(daysLeft: number | null): string {
  if (daysLeft === null) return 'скоро';
  if (daysLeft <= 0) return 'сегодня последний день!';
  if (daysLeft === 1) return '1 день';
  if (daysLeft >= 2 && daysLeft <= 4) return `${daysLeft} дня`;
  return `${daysLeft} дн.`;
}

export interface SendTelegramTextDetailedResult {
  ok: boolean;
  status: number;
  messageId?: number;
  hasWebPagePreview: boolean;
  linkPreviewUrl?: string;
  webPageTitle?: string;
  webPageDescription?: string;
  webPageHasPhoto?: boolean;
  rawError?: string;
}

function isTelegramBotBlockError(status: number, rawError: string): boolean {
  return status === 403 && /bot was blocked|user is deactivated|chat not found/i.test(rawError);
}

function isMaxBotBlockError(status: number, rawError: string): boolean {
  return status === 403 && /chat\.denied|dialog\.suspended|blocked|forbidden/i.test(rawError);
}

async function markChatBlocked(
  channel: 'telegram' | 'max',
  chatId: string,
  reason: string,
): Promise<void> {
  const rows =
    channel === 'telegram'
      ? await getParticipantsByTelegramChatId(chatId)
      : await getParticipantsByMaxChatId(chatId);
  for (const row of rows) {
    if (!row.bot_blocked_at || row.bot_blocked_channel !== channel) {
      await setParticipantBotBlocked(row.id, channel, reason);
    }
  }
}

async function clearChatBlocked(
  channel: 'telegram' | 'max',
  chatId: string,
  forceAll = false,
): Promise<void> {
  const rows =
    channel === 'telegram'
      ? await getParticipantsByTelegramChatId(chatId)
      : await getParticipantsByMaxChatId(chatId);
  for (const row of rows) {
    if (
      row.bot_blocked_at &&
      (forceAll || !row.bot_blocked_channel || row.bot_blocked_channel === channel)
    ) {
      await clearParticipantBotBlocked(row.id);
    }
  }
}

export async function sendTelegramTextDetailed(
  chatId: string,
  text: string,
  replyMarkup?: TgInlineKeyboard,
  parseMode?: 'HTML' | 'MarkdownV2',
  linkPreviewOptions?: {
    is_disabled?: boolean;
    url?: string;
    prefer_large_media?: boolean;
    prefer_small_media?: boolean;
    show_above_text?: boolean;
  },
  disableNotification?: boolean,
): Promise<SendTelegramTextDetailedResult> {
  if (!isTelegramEnabled()) {
    return { ok: false, status: 0, hasWebPagePreview: false, rawError: 'Telegram bot disabled' };
  }
  try {
    const res = await tgApiRequest(
      'sendMessage',
      {
        chat_id: chatId,
        text,
        ...(parseMode ? { parse_mode: parseMode } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        ...(linkPreviewOptions ? { link_preview_options: linkPreviewOptions } : {}),
        ...(disableNotification ? { disable_notification: true } : {}),
      },
      15,
    );
    if (!res.ok) {
      console.error(`[Telegram Bot] sendMessage HTTP ${res.status}: ${res.text.slice(0, 200)}`);
      if (isTelegramBotBlockError(res.status, res.text)) {
        void markChatBlocked('telegram', chatId, `HTTP ${res.status}: ${res.text.slice(0, 140)}`).catch(() => {});
      }
      return {
        ok: false,
        status: res.status,
        hasWebPagePreview: false,
        rawError: res.text.slice(0, 300),
      };
    }
    void clearChatBlocked('telegram', chatId).catch(() => {});

    let messageId: number | undefined;
    let hasWebPagePreview = false;
    let linkPreviewUrl: string | undefined;
    let webPageTitle: string | undefined;
    let webPageDescription: string | undefined;
    let webPageHasPhoto: boolean | undefined;

    try {
      const parsed = JSON.parse(res.text) as {
        ok?: boolean;
        result?: {
          message_id?: number;
          link_preview_options?: { is_disabled?: boolean; url?: string };
          web_page?: {
            url?: string;
            title?: string;
            description?: string;
            photo?: unknown;
          };
        };
      };
      const msg = parsed.result;
      messageId = msg?.message_id;
      if (msg?.web_page) {
        hasWebPagePreview = true;
        linkPreviewUrl = msg.web_page.url;
        webPageTitle = msg.web_page.title;
        webPageDescription = msg.web_page.description;
        webPageHasPhoto = Boolean(msg.web_page.photo);
      } else if (msg?.link_preview_options && msg.link_preview_options.is_disabled === false) {
        linkPreviewUrl = msg.link_preview_options.url;
      }
    } catch {
      // Ignore parse error
    }

    return {
      ok: true,
      status: res.status,
      messageId,
      hasWebPagePreview,
      linkPreviewUrl,
      webPageTitle,
      webPageDescription,
      webPageHasPhoto,
    };
  } catch (err) {
    console.error('[Telegram Bot] sendMessage error:', err);
    return {
      ok: false,
      status: 0,
      hasWebPagePreview: false,
      rawError: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function sendTelegramText(
  chatId: string,
  text: string,
  replyMarkup?: TgInlineKeyboard,
  parseMode?: 'HTML' | 'MarkdownV2',
  linkPreviewOptions?: {
    is_disabled?: boolean;
    url?: string;
    prefer_large_media?: boolean;
    prefer_small_media?: boolean;
    show_above_text?: boolean;
  },
  disableNotification?: boolean,
): Promise<boolean> {
  const result = await sendTelegramTextDetailed(
    chatId,
    text,
    replyMarkup,
    parseMode,
    linkPreviewOptions,
    disableNotification,
  );
  return result.ok;
}

async function sendTelegramPhotoBuffer(
  chatId: string,
  photo: { buffer: Buffer; mime: string; ext: string; filename?: string },
  caption: string,
  replyMarkup?: TgInlineKeyboard,
  parseMode?: 'HTML',
  disableNotification?: boolean,
): Promise<boolean> {
  if (!isTelegramEnabled()) return false;
  if (!photo.buffer || photo.buffer.length === 0) return false;

  const trimmedCaption = caption.slice(0, 1000);
  const url = `https://api.telegram.org/bot${TG_BOT_TOKEN}/sendPhoto`;
  const fname = photo.filename || `photo.${photo.ext}`;

  if (!TELEGRAM_INTERFACE) {
    try {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('caption', trimmedCaption);
      if (parseMode) {
        form.append('parse_mode', parseMode);
      }
      if (disableNotification) {
        form.append('disable_notification', 'true');
      }
      if (replyMarkup) {
        form.append('reply_markup', JSON.stringify(replyMarkup));
      }
      form.append(
        'photo',
        new Blob([new Uint8Array(photo.buffer)], { type: photo.mime }),
        fname,
      );

      const res = await fetch(url, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`[Telegram Bot] sendPhoto HTTP ${res.status}: ${errText.slice(0, 250)}`);
        if (isTelegramBotBlockError(res.status, errText)) {
          void markChatBlocked('telegram', chatId, `HTTP ${res.status}: ${errText.slice(0, 140)}`).catch(() => {});
        }
        return false;
      }
      void clearChatBlocked('telegram', chatId).catch(() => {});
      return true;
    } catch (err) {
      console.error('[Telegram Bot] sendPhoto fetch error:', err);
      return false;
    }
  }

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tmpFile = path.join(os.tmpdir(), `santa-img-${stamp}.${photo.ext}`);
  const tmpCaption = path.join(os.tmpdir(), `santa-cap-${stamp}.txt`);
  try {
    fs.writeFileSync(tmpFile, photo.buffer);
    fs.writeFileSync(tmpCaption, trimmedCaption, 'utf8');
    const args = ['-sS', '-4', '--interface', TELEGRAM_INTERFACE, '-K', '-', '-w', '\n%{http_code}'];
    args.push('-F', `chat_id=${chatId}`, '-F', `caption=<${tmpCaption}`);
    if (parseMode) {
      args.push('-F', `parse_mode=${parseMode}`);
    }
    if (disableNotification) {
      args.push('-F', 'disable_notification=true');
    }
    if (replyMarkup) {
      args.push('-F', `reply_markup=${JSON.stringify(replyMarkup)}`);
    }
    args.push('-F', `photo=@${tmpFile}`);

    return await new Promise<boolean>((resolve) => {
      const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('error', (err) => {
        console.error('[Telegram Bot] sendPhoto spawn error:', err);
        resolve(false);
      });
      child.on('close', (code) => {
        if (code !== 0) {
          console.error(`[Telegram Bot] sendPhoto curl exit ${code}: ${stderr.slice(0, 200)}`);
          resolve(false);
          return;
        }
        const idx = stdout.lastIndexOf('\n');
        const bodyText = idx >= 0 ? stdout.slice(0, idx) : stdout;
        const status = idx >= 0 ? Number(stdout.slice(idx + 1).trim()) || 0 : 0;
        if (status < 200 || status >= 300) {
          console.error(`[Telegram Bot] sendPhoto HTTP ${status}: ${bodyText.slice(0, 250)}`);
          if (isTelegramBotBlockError(status, bodyText)) {
            void markChatBlocked('telegram', chatId, `HTTP ${status}: ${bodyText.slice(0, 140)}`).catch(() => {});
          }
          resolve(false);
          return;
        }
        void clearChatBlocked('telegram', chatId).catch(() => {});
        resolve(true);
      });
      child.stdin.write(`url = "${escapeCurlConfigValue(url)}"\nmax-time = "25"\n`);
      child.stdin.end();
    });
  } catch (err) {
    console.error('[Telegram Bot] sendPhoto error:', err);
    return false;
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      if (fs.existsSync(tmpCaption)) fs.unlinkSync(tmpCaption);
    } catch {
      // Ignore cleanup error
    }
  }
}

async function sendTelegramPhotoDataUrl(
  chatId: string,
  dataUrl: string,
  caption: string,
  replyMarkup?: TgInlineKeyboard,
): Promise<boolean> {
  const parsed = parseImageDataUrl(dataUrl);
  if (!parsed) return false;
  return sendTelegramPhotoBuffer(
    chatId,
    { ...parsed, filename: `qr.${parsed.ext}` },
    caption,
    replyMarkup,
  );
}

async function answerTelegramCallback(callbackQueryId: string, text?: string): Promise<void> {
  if (!isTelegramEnabled()) return;
  try {
    await tgApiRequest(
      'answerCallbackQuery',
      {
        callback_query_id: callbackQueryId,
        ...(text ? { text } : {}),
      },
      10,
    );
  } catch {
    // Ignore
  }
}

async function uploadMaxImageDataUrl(dataUrl: string): Promise<string | null> {
  if (!isMaxEnabled()) return null;
  const parsed = parseImageDataUrl(dataUrl);
  if (!parsed) return null;

  try {
    const step1 = await maxApiRequest(activeMaxApiBase, 'uploads?type=image', 'POST', undefined, 15);
    if (!step1.ok) {
      console.error(`[MAX Bot] /uploads HTTP ${step1.status}: ${step1.text.slice(0, 200)}`);
      return null;
    }
    const step1Data = JSON.parse(step1.text) as { url?: string; upload_url?: string; token?: string };
    const uploadUrl = step1Data.url || step1Data.upload_url;
    if (!uploadUrl) {
      console.error('[MAX Bot] /uploads missing upload URL:', step1.text.slice(0, 200));
      return null;
    }

    const form = new FormData();
    form.append('data', new Blob([new Uint8Array(parsed.buffer)], { type: parsed.mime }), `qr.${parsed.ext}`);
    const uploadRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: { Authorization: MAX_BOT_TOKEN },
      body: form,
      signal: AbortSignal.timeout(25_000),
    });
    const uploadText = await uploadRes.text();
    if (!uploadRes.ok) {
      console.error(`[MAX Bot] CDN upload HTTP ${uploadRes.status}: ${uploadText.slice(0, 200)}`);
      return null;
    }

    let step2Token: string | null = null;
    try {
      const step2Json = JSON.parse(uploadText) as {
        token?: string;
        file?: { token?: string };
        photos?: Record<string, { token?: string }>;
      };
      const firstPhotoToken = step2Json.photos
        ? Object.values(step2Json.photos).find((p) => typeof p?.token === 'string')?.token
        : undefined;
      step2Token = step2Json.token || firstPhotoToken || step2Json.file?.token || null;
    } catch {
      step2Token = null;
    }

    return step2Token || (typeof step1Data.token === 'string' ? step1Data.token : null);
  } catch (err) {
    console.error('[MAX Bot] image upload error:', err);
    return null;
  }
}

async function sendMaxPhotoDataUrl(
  chatOrUserId: string,
  dataUrl: string,
  text: string,
  customButtons?: ButtonRows | false,
): Promise<boolean> {
  if (!isMaxEnabled()) return false;
  const imageToken = await uploadMaxImageDataUrl(dataUrl);
  if (!imageToken) return false;

  try {
    const isUserTarget = chatOrUserId.startsWith('u:');
    const rawId = isUserTarget ? chatOrUserId.slice(2) : chatOrUserId;
    const paramName = isUserTarget ? 'user_id' : 'chat_id';

    const attachments: Array<Record<string, unknown>> = [
      { type: 'image', payload: { token: imageToken } },
    ];
    if (customButtons !== false) {
      attachments.push(...toMaxAttachments(customButtons ?? MAIN_MENU_BUTTONS));
    }

    const payload = { text, attachments };
    const delays = [0, 800, 1500];
    for (let attempt = 0; attempt < delays.length; attempt += 1) {
      if (delays[attempt] > 0) {
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
      const res = await maxApiRequest(
        activeMaxApiBase,
        `messages?${paramName}=${encodeURIComponent(rawId)}`,
        'POST',
        payload,
        15,
      );
      if (res.ok) {
        void clearChatBlocked('max', chatOrUserId).catch(() => {});
        return true;
      }
      if (res.status === 400 && res.text.includes('attachment.not.ready') && attempt < delays.length - 1) {
        continue;
      }
      console.error(`[MAX Bot] sendPhoto HTTP ${res.status}: ${res.text.slice(0, 220)}`);
      if (isMaxBotBlockError(res.status, res.text)) {
        void markChatBlocked('max', chatOrUserId, `HTTP ${res.status}: ${res.text.slice(0, 140)}`).catch(() => {});
      }
      return false;
    }
    return false;
  } catch (err) {
    console.error('[MAX Bot] sendPhoto error:', err);
    return false;
  }
}

export async function sendMaxText(
  chatOrUserId: string,
  text: string,
  customButtons?: ButtonRows | false,
): Promise<boolean> {
  if (!isMaxEnabled()) return false;
  try {
    const isUserTarget = chatOrUserId.startsWith('u:');
    const rawId = isUserTarget ? chatOrUserId.slice(2) : chatOrUserId;
    const paramName = isUserTarget ? 'user_id' : 'chat_id';

    const payload: Record<string, unknown> = { text };
    if (customButtons !== false) {
      payload.attachments = toMaxAttachments(customButtons ?? MAIN_MENU_BUTTONS);
    }

    const res = await maxApiRequest(
      activeMaxApiBase,
      `messages?${paramName}=${encodeURIComponent(rawId)}`,
      'POST',
      payload,
      15,
    );
    if (!res.ok) {
      console.error(`[MAX Bot] sendMessage HTTP ${res.status}: ${res.text.slice(0, 200)}`);
      if (isMaxBotBlockError(res.status, res.text)) {
        void markChatBlocked('max', chatOrUserId, `HTTP ${res.status}: ${res.text.slice(0, 140)}`).catch(() => {});
      }
    } else {
      void clearChatBlocked('max', chatOrUserId).catch(() => {});
    }
    return res.ok;
  } catch (err) {
    console.error('[MAX Bot] sendMessage error:', err);
    return false;
  }
}

async function answerMaxCallback(callbackId: string): Promise<void> {
  if (!isMaxEnabled()) return;
  try {
    await maxApiRequest(
      activeMaxApiBase,
      `answers?callback_id=${encodeURIComponent(callbackId)}`,
      'POST',
      {},
      10,
    );
  } catch {
    // Ignore
  }
}

function prefixButtonsForParticipant(
  participantId: string,
  rows: ButtonRows,
): ButtonRows {
  return rows.map((row) =>
    row.map((btn) => {
      if (btn.url) return btn;
      const act = btn.action || '';
      return {
        text: btn.text,
        action: act.includes('|') ? act : `${participantId}|${act}`,
      };
    }),
  );
}

function escapeTgHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeTgAttr(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shortenGiftLabel(title: string, maxLen = 62): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${lastSpace > 18 ? cut.slice(0, lastSpace) : cut}…`;
}

export function getPublicBaseUrl(): string {
  const candidates = [process.env.PUBLIC_URL, process.env.APP_URL];
  for (const raw of candidates) {
    const val = raw?.trim().replace(/\/+$/, '') || '';
    if (
      val &&
      /^https?:\/\//i.test(val) &&
      val !== 'MY_APP_URL' &&
      !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(val)
    ) {
      return val;
    }
  }
  return 'https://santa.cuddle.su';
}

export function buildOfferOutboundUrl(item: RecommendedGiftItem): string {
  const direct = item.affiliateUrl.trim();
  if (!item.isSearchFallback && item.id && !item.id.startsWith('fallback-')) {
    const sig = crypto
      .createHash('sha1')
      .update(
        `og4|${item.title}|${item.priceRub}|${item.priceSource ?? ''}|${item.deliveryLabel}|${item.imageUrl ?? ''}`,
      )
      .digest('hex')
      .slice(0, 6);
    return `${getPublicBaseUrl()}/api/gift-go/${encodeURIComponent(item.id)}?v=${sig}`;
  }
  return direct;
}

export async function sendGiftRecommendationCards(
  channel: 'telegram' | 'max',
  chatId: string,
  recommendations: RecommendedGiftItem[],
  trailingButtons?: ButtonRows,
): Promise<number> {
  if (!chatId || !recommendations || recommendations.length === 0) return 0;

  const top = recommendations
    .slice(0, 3)
    .filter((item) => /^https?:\/\//i.test(item.affiliateUrl?.trim() || ''));
  if (top.length === 0) return 0;

  const numEmojis = ['1️⃣', '2️⃣', '3️⃣'];

  if (channel === 'telegram') {
    const settings = await getSettings();
    const previewMode = settings.affiliate?.telegramPreviewMode === 'direct' ? 'direct' : 'tracked';
    let sentCount = 0;

    for (let idx = 0; idx < top.length; idx += 1) {
      if (idx > 0) {
        await new Promise((r) => setTimeout(r, 350));
      }

      const item = top[idx];
      const num = numEmojis[idx] ?? `${idx + 1}.`;
      const mpShort = item.marketplace === 'wb' ? 'WB' : 'Ozon';
      const hasRealPrice = !item.isSearchFallback && item.priceSource !== 'default';
      const hasRealDelivery =
        !item.isSearchFallback &&
        item.deliverySource !== 'default' &&
        Boolean(item.deliveryLabel?.trim());

      const metaBits: string[] = [];
      if (hasRealPrice) {
        metaBits.push(`${item.priceRub} ₽`);
      } else if (item.isSearchFallback) {
        metaBits.push('800–1000 ₽');
      }
      if (hasRealDelivery) {
        metaBits.push(item.deliveryLabel.trim());
      }

      const targetUrl =
        previewMode === 'direct' ? item.affiliateUrl.trim() : buildOfferOutboundUrl(item);
      const linkLabel = item.isSearchFallback
        ? `${shortenGiftLabel(item.title, 62)} · ${metaBits.join(' · ')}`
        : metaBits.length > 0
          ? `Открыть на ${mpShort} · ${metaBits.join(' · ')}`
          : `Открыть на ${mpShort}`;
      const safeHref = escapeTgAttr(targetUrl);
      const legalLine = item.legalText?.trim()
        ? `\n<i>${escapeTgHtml(item.legalText.trim())}</i>`
        : '';
      const messageHtml = `${num} <a href="${safeHref}">${escapeTgHtml(linkLabel)}</a>${legalLine}`;

      const isLast = idx === top.length - 1;
      const replyMarkup =
        isLast && trailingButtons && trailingButtons.length > 0
          ? toTgKeyboard(trailingButtons)
          : undefined;

      const ok = await sendTelegramText(
        chatId,
        messageHtml,
        replyMarkup,
        'HTML',
        {
          is_disabled: false,
          url: targetUrl,
          prefer_small_media: true,
          show_above_text: false,
        },
        true,
      );
      if (ok) sentCount += 1;
    }

    return sentCount;
  }

  const giftButtons: ButtonRows = top.map((item, idx) => {
    const mpShort = item.marketplace === 'wb' ? 'WB' : 'Ozon';
    const hasRealPrice = !item.isSearchFallback && item.priceSource !== 'default';
    const priceLabel = hasRealPrice ? ` · ${item.priceRub} ₽` : '';
    return [
      {
        text: `🛒 ${idx + 1}. ${shortenGiftLabel(item.title, 26)} (${mpShort}${priceLabel})`,
        url: buildOfferOutboundUrl(item),
      },
    ];
  });
  const combinedButtons: ButtonRows = trailingButtons?.length
    ? [...giftButtons, ...trailingButtons]
    : giftButtons;

  const plainLines = top.map((item, idx) => {
    const num = numEmojis[idx] ?? `${idx + 1}.`;
    const { hook, description } = describeGiftOfferForSanta(item);
    const shortDesc = item.shortDescription?.trim() || description;
    const priceText = item.isSearchFallback
      ? '800–1000 ₽'
      : item.priceSource === 'default'
        ? `цена на ${item.marketplace === 'wb' ? 'WB' : 'Ozon'}`
        : `${item.priceRub} ₽`;
    const deliveryText =
      !item.isSearchFallback && item.deliverySource !== 'default' && item.deliveryLabel?.trim()
        ? ` · ${item.deliveryLabel.trim()}`
        : '';
    const legalLine = item.legalText?.trim() ? `\n    (${item.legalText.trim()})` : '';
    return `${num} ${shortenGiftLabel(item.title, 62)} — ${priceText}${deliveryText}\n    ${hook}. ${shortDesc}${legalLine}`;
  });
  const plainText =
    `🎁 Подходящие варианты подарка\n\n` +
    plainLines.join('\n\n') +
    `\n\nНажмите на нужный вариант ниже, чтобы открыть товар:`;

  const ok = await sendMaxText(chatId, plainText, combinedButtons);
  return ok ? 1 : 0;
}

export async function sendWebPushToParticipant(
  participantId: string,
  payload: { title: string; body: string; url?: string; tag?: string },
  options?: { timeoutMs?: number },
): Promise<number> {
  const timeoutMs = Math.max(1500, Math.min(10_000, options?.timeoutMs ?? 4500));
  try {
    const subs = await getPushSubscriptionsForParticipant(participantId);
    if (subs.length === 0) return 0;

    const vapid = await getOrCreateWebPushVapidKeys();
    const jsonPayload = JSON.stringify({
      title: payload.title.slice(0, 120),
      body: payload.body.slice(0, 320),
      url: payload.url || '/',
      tag: payload.tag || 'santa-notice',
    });

    const results = await Promise.allSettled(
      subs.map(async (sub) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const sendPromise = sendWebPushNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            jsonPayload,
            {
              TTL: 86400,
              timeout: timeoutMs,
              vapidDetails: {
                subject: vapid.subject,
                publicKey: vapid.publicKey,
                privateKey: vapid.privateKey,
              },
            },
          );
          // Prevent unhandled rejection if timeout triggers before sendPromise settles
          sendPromise.catch(() => {});

          await Promise.race([
            sendPromise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                reject(new Error(`WebPush request timeout (${timeoutMs}ms)`));
              }, timeoutMs + 500);
            }),
          ]);
          return true;
        } catch (err: unknown) {
          const statusCode =
            typeof err === 'object' && err !== null && 'statusCode' in err
              ? Number((err as { statusCode?: unknown }).statusCode)
              : 0;
          const errMsg = err instanceof Error ? err.message : String(err);
          const isMalformedSub =
            /p256dh|auth|endpoint|VAPID|not a valid/i.test(errMsg) &&
            !/timeout/i.test(errMsg);
          if (statusCode === 400 || statusCode === 404 || statusCode === 410 || isMalformedSub) {
            await deletePushSubscriptionByEndpoint(sub.endpoint).catch(() => {});
          } else {
            console.warn('[WebPush] Send error:', errMsg);
          }
          return false;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }),
    );

    return results.filter((r) => r.status === 'fulfilled' && r.value).length;
  } catch (err) {
    console.warn('[WebPush] Unexpected error:', err instanceof Error ? err.message : err);
    return 0;
  }
}

export async function notifyParticipant(params: {
  participantId: string;
  title: string;
  body: string;
  telegramHtml?: string;
  buttons?: ButtonRows;
  qrImageDataUrl?: string | null;
  circleImageDataUrl?: string | null;
  recommendations?: RecommendedGiftItem[];
}): Promise<{ deliveredTelegram: boolean; deliveredMax: boolean; deliveredPush?: number }> {
  const row = await getParticipantRowById(params.participantId);
  if (!row) {
    return { deliveredTelegram: false, deliveredMax: false, deliveredPush: 0 };
  }

  let isSharedChat = Boolean(row.is_test);
  if (!isSharedChat && row.telegram_chat_id) {
    const sameTg = await getParticipantsByTelegramChatId(row.telegram_chat_id);
    if (sameTg.length > 1) isSharedChat = true;
  }
  if (!isSharedChat && row.max_chat_id) {
    const sameMax = await getParticipantsByMaxChatId(row.max_chat_id);
    if (sameMax.length > 1) isSharedChat = true;
  }

  const effectiveTitle = isSharedChat ? `[${row.is_test ? '🧪 ' : '👤 '}${row.nick}] ${params.title}` : params.title;
  const fullText = `${effectiveTitle}\n\n${params.body}`;
  const rawButtons = params.buttons ?? MAIN_MENU_BUTTONS;
  const buttons = isSharedChat ? prefixButtonsForParticipant(row.id, rawButtons) : rawButtons;

  const photoDataUrl = params.qrImageDataUrl || params.circleImageDataUrl || null;
  const validRecs = !photoDataUrl
    ? (params.recommendations ?? []).filter((r) => /^https?:\/\//i.test(r.affiliateUrl?.trim() || ''))
    : [];
  const deferButtonsBelowGifts = validRecs.length > 0 && buttons.length > 0;

  let deliveredTelegram = false;
  let deliveredMax = false;

  const preferMax = row.preferred_messenger === 'max';

  const tryTelegram = async () => {
    if (!row.telegram_chat_id || !isTelegramEnabled()) return false;
    const mainMarkup = deferButtonsBelowGifts ? undefined : toTgKeyboard(buttons);
    if (photoDataUrl) {
      const photoOk = await sendTelegramPhotoDataUrl(
        row.telegram_chat_id,
        photoDataUrl,
        fullText,
        mainMarkup,
      );
      if (photoOk) return true;
    }
    if (params.telegramHtml) {
      const prefix = isSharedChat
        ? `<b>[${row.is_test ? '🧪 ' : '👤 '}${escapeTgHtml(row.nick)}]</b> `
        : '';
      return sendTelegramText(
        row.telegram_chat_id,
        `${prefix}${params.telegramHtml}`,
        mainMarkup,
        'HTML',
        { is_disabled: true },
      );
    }
    return sendTelegramText(row.telegram_chat_id, fullText, mainMarkup);
  };

  const tryMax = async () => {
    if (!row.max_chat_id || !isMaxEnabled()) return false;
    const mainButtons = deferButtonsBelowGifts ? false : buttons;
    if (photoDataUrl) {
      const photoOk = await sendMaxPhotoDataUrl(
        row.max_chat_id,
        photoDataUrl,
        fullText,
        mainButtons,
      );
      if (photoOk) return true;
    }
    const extraQrNote = params.qrImageDataUrl
      ? '\n\n(Скриншот QR-кода также открыт в вашем кабинете на сайте santa.cuddle.su)'
      : '';
    return sendMaxText(row.max_chat_id, `${fullText}${extraQrNote}`, mainButtons);
  };

  if (preferMax && row.max_chat_id && isMaxEnabled()) {
    deliveredMax = await tryMax();
    if (deliveredMax && validRecs.length > 0) {
      const sentCards = await sendGiftRecommendationCards(
        'max',
        row.max_chat_id,
        validRecs,
        deferButtonsBelowGifts ? buttons : undefined,
      );
      if (deferButtonsBelowGifts && sentCards === 0) {
        await sendMaxText(row.max_chat_id, '👇 Отметить заказ и статус:', buttons);
      }
    }
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'max',
      title: effectiveTitle,
      body: params.body,
      deliveryStatus: deliveredMax ? 'sent' : 'failed',
    });
  } else if (row.telegram_chat_id && isTelegramEnabled()) {
    deliveredTelegram = await tryTelegram();
    if (deliveredTelegram && validRecs.length > 0) {
      const sentCards = await sendGiftRecommendationCards(
        'telegram',
        row.telegram_chat_id,
        validRecs,
        deferButtonsBelowGifts ? buttons : undefined,
      );
      if (deferButtonsBelowGifts && sentCards === 0) {
        await sendTelegramText(row.telegram_chat_id, '👇 Отметить заказ и статус:', toTgKeyboard(buttons));
      }
    }
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'telegram',
      title: effectiveTitle,
      body: params.body,
      deliveryStatus: deliveredTelegram ? 'sent' : 'failed',
    });
  } else if (row.max_chat_id && isMaxEnabled()) {
    deliveredMax = await tryMax();
    if (deliveredMax && validRecs.length > 0) {
      const sentCards = await sendGiftRecommendationCards(
        'max',
        row.max_chat_id,
        validRecs,
        deferButtonsBelowGifts ? buttons : undefined,
      );
      if (deferButtonsBelowGifts && sentCards === 0) {
        await sendMaxText(row.max_chat_id, '👇 Отметить заказ и статус:', buttons);
      }
    }
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'max',
      title: effectiveTitle,
      body: params.body,
      deliveryStatus: deliveredMax ? 'sent' : 'failed',
    });
  } else {
    await createNotificationRecord({
      participantId: params.participantId,
      channel: preferMax ? 'max' : 'telegram',
      title: effectiveTitle,
      body: params.body,
      deliveryStatus: 'unlinked',
    });
  }

  const pushPromise = sendWebPushToParticipant(
    params.participantId,
    {
      title: effectiveTitle,
      body: params.body,
      url: '/',
      tag: 'santa-notice',
    },
    { timeoutMs: 4000 },
  ).catch(() => 0);

  let pushTimer: ReturnType<typeof setTimeout> | null = null;
  const deliveredPush = await Promise.race([
    pushPromise,
    new Promise<number>((resolve) => {
      pushTimer = setTimeout(() => resolve(0), 1200);
    }),
  ]);
  if (pushTimer) clearTimeout(pushTimer);

  if (deliveredTelegram || deliveredMax) {
    if (row.bot_blocked_at) {
      const successChannel = deliveredTelegram ? 'telegram' : 'max';
      if (!row.bot_blocked_channel || row.bot_blocked_channel === successChannel) {
        await clearParticipantBotBlocked(row.id).catch(() => {});
      }
    }
  }

  return { deliveredTelegram, deliveredMax, deliveredPush };
}

export async function notifyAdminTelegram(
  text: string,
  buttons?: ButtonRows,
): Promise<boolean> {
  if (!isTelegramEnabled()) return false;
  const adminChatId =
    TELEGRAM_ADMIN_CHAT_ID || (await resolveTelegramChatForUsername('mondarink'));
  if (!adminChatId) return false;
  return sendTelegramText(
    adminChatId,
    text,
    buttons ? toTgKeyboard(buttons) : undefined,
  );
}

const ADMIN_CONTROL_BUTTONS: ButtonRows = [
  [
    { text: '📊 Все круги', action: 'admin_waves' },
    { text: '⏳ Кто не заказал (/dolg)', action: 'admin_dolg' },
  ],
];

function formatWaveLabelForAdmin(waveGroupId: string | null | undefined): string {
  if (!waveGroupId) return 'Вне круга';
  const numMatch = waveGroupId.match(/-(\d+)$/);
  return numMatch ? `Круг №${numMatch[1]}` : `Круг ${waveGroupId}`;
}

function isGiftOrderedStatus(row: ParticipantRow): boolean {
  return row.gift_status !== 'pending' && !(row.gift_status === 'issue' && !row.order_marketplace);
}

async function buildLiveControlSnapshot(
  district: DistrictId,
  waveGroupId?: string | null,
): Promise<{
  districtShort: string;
  totalActive: number;
  totalOrdered: number;
  totalArrived: number;
  totalPickedUp: number;
  districtActive: number;
  districtOrdered: number;
  districtArrived: number;
  districtPickedUp: number;
  waveLabel: string | null;
  waveTotal: number;
  waveOrdered: number;
  waveArrived: number;
  waveCodeSubmitted: number;
  wavePickedUp: number;
  wavePendingOrderNicks: string[];
}> {
  const allRows = await getAllParticipantRows();
  const active = allRows.filter((r) => !r.is_test && !r.is_excluded && !r.is_reserve_santa);
  const byId = new Map(allRows.map((r) => [r.id, r]));

  const districtRows = active.filter(
    (r) => normalizeDistrictId(r.district, Number(r.building)) === district,
  );
  const waveMembers = waveGroupId
    ? active.filter((r) => r.wave_group_id === waveGroupId)
    : [];

  const wavePendingOrderNicks: string[] = [];
  let waveOrdered = 0;
  for (const m of waveMembers) {
    const target = m.assigned_recipient_id ? byId.get(m.assigned_recipient_id) : undefined;
    if (!target || target.covered_by_reserve_id || isGiftOrderedStatus(target)) {
      waveOrdered += 1;
    } else {
      wavePendingOrderNicks.push(m.nick);
    }
  }

  return {
    districtShort: getDistrictMeta(district).shortName,
    totalActive: active.length,
    totalOrdered: active.filter(isGiftOrderedStatus).length,
    totalArrived: active.filter((r) => isGiftArrivedOrBeyond(r.gift_status)).length,
    totalPickedUp: active.filter((r) => r.gift_status === 'picked_up').length,
    districtActive: districtRows.length,
    districtOrdered: districtRows.filter(isGiftOrderedStatus).length,
    districtArrived: districtRows.filter((r) => isGiftArrivedOrBeyond(r.gift_status)).length,
    districtPickedUp: districtRows.filter((r) => r.gift_status === 'picked_up').length,
    waveLabel: waveGroupId ? formatWaveLabelForAdmin(waveGroupId) : null,
    waveTotal: waveMembers.length,
    waveOrdered,
    waveArrived: waveMembers.filter((r) => isGiftArrivedOrBeyond(r.gift_status)).length,
    waveCodeSubmitted: waveMembers.filter(
      (r) =>
        Boolean(r.wave_code_submitted_at) ||
        r.gift_status === 'code_sent' ||
        r.gift_status === 'picked_up',
    ).length,
    wavePickedUp: waveMembers.filter((r) => r.gift_status === 'picked_up').length,
    wavePendingOrderNicks,
  };
}

async function buildAdminWavesReportText(): Promise<string> {
  const allRows = await getAllParticipantRows();
  const active = allRows.filter((r) => !r.is_test && !r.is_excluded && !r.is_reserve_santa);
  const byId = new Map(allRows.map((r) => [r.id, r]));
  const excludedCount = allRows.filter((r) => !r.is_test && r.is_excluded).length;

  const lines: string[] = [
    `📊 Контроль Тайного Санты (живые участники):`,
    `• Активных: ${active.length} | Исключено: ${excludedCount}`,
    `• Заказали: ${active.filter(isGiftOrderedStatus).length}/${active.length}`,
    `• В ПВЗ и далее: ${active.filter((r) => isGiftArrivedOrBeyond(r.gift_status)).length}/${active.length}`,
    `• Забрали подарки: ${active.filter((r) => r.gift_status === 'picked_up').length}/${active.length}`,
  ];

  for (const d of DISTRICT_IDS) {
    const dRows = active.filter((r) => normalizeDistrictId(r.district, Number(r.building)) === d);
    if (dRows.length === 0) continue;
    const dMeta = getDistrictMeta(d);
    const waveMap = new Map<string, ParticipantRow[]>();
    const soloRows: ParticipantRow[] = [];
    for (const r of dRows) {
      if (r.wave_group_id) {
        const list = waveMap.get(r.wave_group_id) ?? [];
        list.push(r);
        waveMap.set(r.wave_group_id, list);
      } else {
        soloRows.push(r);
      }
    }

    const sortedWaves = [...waveMap.entries()].sort((a, b) => {
      const na = Number(a[0].match(/-(\d+)$/)?.[1] ?? 0);
      const nb = Number(b[0].match(/-(\d+)$/)?.[1] ?? 0);
      return na - nb;
    });

    const waveSummaries: Array<{ line: string; allOrdered: boolean }> = [];
    for (const [wId, members] of sortedWaves) {
      let orderedCnt = 0;
      for (const m of members) {
        const t = m.assigned_recipient_id ? byId.get(m.assigned_recipient_id) : undefined;
        if (!t || t.covered_by_reserve_id || isGiftOrderedStatus(t)) orderedCnt += 1;
      }
      const allOrdered = members.length > 0 && orderedCnt === members.length;
      const arrivedCnt = members.filter((m) => isGiftArrivedOrBeyond(m.gift_status)).length;
      const pickedCnt = members.filter((m) => m.gift_status === 'picked_up').length;
      const agreed = members.find((m) => m.wave_agreed_date)?.wave_agreed_date;
      const unlocked = members.every(
        (m) => Boolean(m.wave_unlocked_at) || m.gift_status === 'code_sent' || m.gift_status === 'picked_up',
      );
      const stageBadge =
        pickedCnt === members.length
          ? '🏆 всё вручено'
          : unlocked
            ? '🔓 коды открыты'
            : agreed
              ? `📅 ${formatWaveDayLabel(agreed)}`
              : arrivedCnt === members.length
                ? '🗳 голос за день'
                : allOrdered
                  ? '✅ все купили'
                  : '🛒 заказывают';

      waveSummaries.push({
        allOrdered,
        line: `• ${formatWaveLabelForAdmin(wId)} (${members.length} чел): купили ${orderedCnt}/${members.length}, ПВЗ ${arrivedCnt}/${members.length}, забрали ${pickedCnt}/${members.length} — ${stageBadge}`,
      });
    }

    const fullyOrderedWaves = waveSummaries.filter((w) => w.allOrdered).length;
    lines.push(
      `\n🏘 ${dMeta.shortName}: заказано ${dRows.filter(isGiftOrderedStatus).length}/${dRows.length} · волн купили полностью: ${fullyOrderedWaves}/${sortedWaves.length} · в ПВЗ ${dRows.filter((r) => isGiftArrivedOrBeyond(r.gift_status)).length}/${dRows.length} · вручено ${dRows.filter((r) => r.gift_status === 'picked_up').length}/${dRows.length}`,
    );
    for (const ws of waveSummaries) {
      lines.push(ws.line);
    }

    if (soloRows.length > 0) {
      const soloOrd = soloRows.filter(isGiftOrderedStatus).length;
      const soloPick = soloRows.filter((r) => r.gift_status === 'picked_up').length;
      lines.push(`• Вне кругов (${soloRows.length} чел): заказано ${soloOrd}/${soloRows.length}, забрали ${soloPick}/${soloRows.length}`);
    }
  }

  return lines.join('\n').slice(0, 3900);
}

function extractLatestOrderPlanLabel(maskStr: string | null | undefined): string | null {
  const mask = parseRemindedMask(maskStr);
  let latestDate = '';
  let latestPlan: string | null = null;
  for (const token of mask) {
    if (!token.startsWith('ord_plan:')) continue;
    const parts = token.split(':');
    const key = parts[1];
    const dateIso = parts[2] ?? '';
    if (dateIso >= latestDate) {
      latestDate = dateIso;
      latestPlan =
        key === 'today'
          ? 'Закажу сегодня'
          : key === 'tomorrow'
            ? 'Закажу завтра'
            : 'Закажу позже';
    }
  }
  if (!latestPlan) return null;
  const dm = latestDate.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return dm ? `${latestPlan} (${dm[2]}.${dm[1]})` : latestPlan;
}

async function buildAdminDolgReportText(): Promise<string> {
  const allRows = await getAllParticipantRows();
  const active = allRows.filter((r) => !r.is_test && !r.is_excluded && !r.is_reserve_santa);
  const byId = new Map(allRows.map((r) => [r.id, r]));

  const laggards: Array<{
    district: DistrictId;
    santa: ParticipantRow;
    target: ParticipantRow;
    plan: string | null;
  }> = [];

  for (const santa of active) {
    if (!santa.assigned_recipient_id) continue;
    const target = byId.get(santa.assigned_recipient_id);
    if (!target || target.covered_by_reserve_id) continue;
    if (isGiftOrderedStatus(target)) continue;
    laggards.push({
      district: normalizeDistrictId(santa.district, Number(santa.building)),
      santa,
      target,
      plan: extractLatestOrderPlanLabel(santa.wave_reminded_mask),
    });
  }

  if (laggards.length === 0) {
    return `🎉 В активных кругах все ${active.length} чел. уже оформили заказы! Должников нет.`;
  }

  const lines: string[] = [
    `⏳ Кто ещё НЕ заказал подарок (${laggards.length} из ${active.length} активных):`,
  ];

  for (const d of DISTRICT_IDS) {
    const list = laggards.filter((item) => item.district === d);
    if (list.length === 0) continue;
    const dMeta = getDistrictMeta(d);
    lines.push(`\n🏘 ${dMeta.shortName} (${list.length} чел.):`);
    for (const { santa, target, plan } of list) {
      const waveShort = santa.wave_group_id ? formatWaveLabelForAdmin(santa.wave_group_id) : 'Вне круга';
      const linkBadge = santa.telegram_chat_id
        ? 'ТГ'
        : santa.max_chat_id
          ? 'MAX'
          : '⚠️ нет бота';
      const planBadge = plan ? `💬 ${plan}` : 'молчит';
      lines.push(
        `• ${santa.nick} (${getHouseShortName(Number(santa.building))}, ${waveShort}) → ${target.nick} · ${linkBadge} · ${planBadge}`,
      );
    }
  }

  const full = lines.join('\n');
  if (full.length <= 3900) return full;
  return `${full.slice(0, 3830)}\n… и ещё (список обрезан, всего ${laggards.length})`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function extractMaxDisplayName(user?: {
  first_name?: string;
  last_name?: string;
  name?: string;
  username?: string;
}): string | null {
  if (!user) return null;
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  const base = fullName || user.name?.trim() || '';
  const uname = user.username ? `@${user.username.replace(/^@/, '')}` : '';
  if (base && uname && !base.includes(uname)) {
    return `${base} (${uname})`;
  }
  return base || uname || null;
}

export async function syncConnectedTelegramUsernames(force = false): Promise<{
  checkedCount: number;
  updatedCount: number;
}> {
  if (!isTelegramEnabled()) {
    return { checkedCount: 0, updatedCount: 0 };
  }
  const all = await getAllParticipants();
  const targets = all.filter(
    (p) =>
      p.telegramConnected &&
      p.telegramChatId &&
      /^-?\d+$/.test(p.telegramChatId) &&
      (force || !p.telegramUsername),
  );
  let checkedCount = 0;
  let updatedCount = 0;
  for (const p of targets) {
    if (!p.telegramChatId) continue;
    checkedCount += 1;
    try {
      const res = await tgApiRequest(
        `getChat?chat_id=${encodeURIComponent(p.telegramChatId)}`,
        undefined,
        10,
      );
      if (res.ok) {
        const parsed = JSON.parse(res.text) as {
          ok?: boolean;
          result?: { username?: string };
        };
        const uname = parsed.result?.username?.trim().replace(/^@/, '') || null;
        if (uname && uname !== (p.telegramUsername ?? null)) {
          await updateParticipantMessengerProfile(p.id, { telegramUsername: uname });
          updatedCount += 1;
        }
      }
    } catch {
      // Ignore individual getChat errors
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  return { checkedCount, updatedCount };
}

export async function sendDirectAdminMessageToParticipant(params: {
  participantId: string;
  channel?: 'telegram' | 'max' | 'auto';
  text: string;
}): Promise<{ ok: boolean; channel?: 'telegram' | 'max'; error?: string }> {
  const row = await getParticipantRowById(params.participantId);
  if (!row) {
    return { ok: false, error: 'Участник не найден.' };
  }
  const cleanText = params.text.trim();
  if (!cleanText) {
    return { ok: false, error: 'Введите текст сообщения.' };
  }

  const requested = params.channel ?? 'auto';
  let targetChannel: 'telegram' | 'max' | null = null;

  if (requested === 'telegram') {
    if (!row.telegram_chat_id) return { ok: false, error: 'У участника не подключён Telegram-бот.' };
    if (!isTelegramEnabled()) return { ok: false, error: 'Telegram-бот сейчас отключён.' };
    targetChannel = 'telegram';
  } else if (requested === 'max') {
    if (!row.max_chat_id) return { ok: false, error: 'У участника не подключён MAX-бот.' };
    if (!isMaxEnabled()) return { ok: false, error: 'MAX-бот сейчас отключён.' };
    targetChannel = 'max';
  } else {
    if (row.preferred_messenger === 'max' && row.max_chat_id && isMaxEnabled()) {
      targetChannel = 'max';
    } else if (row.telegram_chat_id && isTelegramEnabled()) {
      targetChannel = 'telegram';
    } else if (row.max_chat_id && isMaxEnabled()) {
      targetChannel = 'max';
    } else {
      return { ok: false, error: 'Участник ещё не подключил ни Telegram-бота, ни MAX-бота.' };
    }
  }

  const title = '✉️ Сообщение от организатора Тайного Санты';
  const body = `${cleanText}\n\nЕсли нужно ответить организатору, напишите в дворовый чат или в личку @mondarink.`;
  const fullText = `${title}\n\n${body}`;

  const sent =
    targetChannel === 'telegram' && row.telegram_chat_id
      ? await sendTelegramText(row.telegram_chat_id, fullText, toTgKeyboard(MAIN_MENU_BUTTONS))
      : row.max_chat_id
        ? await sendMaxText(row.max_chat_id, fullText, MAIN_MENU_BUTTONS)
        : false;

  await createNotificationRecord({
    participantId: row.id,
    channel: targetChannel,
    title,
    body,
    deliveryStatus: sent ? 'sent' : 'failed',
  });

  if (!sent) {
    return {
      ok: false,
      channel: targetChannel,
      error: `Не удалось доставить сообщение в ${targetChannel === 'telegram' ? 'Telegram' : 'MAX'} (возможно, бот заблокирован).`,
    };
  }
  return { ok: true, channel: targetChannel };
}

export async function sendParticipantTgCardToAdmin(
  participantId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!TELEGRAM_ADMIN_CHAT_ID || !isTelegramEnabled()) {
    return {
      ok: false,
      error: 'Не настроен TELEGRAM_ADMIN_CHAT_ID или Telegram-бот отключён.',
    };
  }
  const row = await getParticipantRowById(participantId);
  if (!row) {
    return { ok: false, error: 'Участник не найден.' };
  }
  if (!row.telegram_chat_id || !/^-?\d+$/.test(row.telegram_chat_id)) {
    return { ok: false, error: 'У участника не подключён Telegram-бот.' };
  }

  const dMeta = getDistrictMeta(normalizeDistrictId(row.district, Number(row.building)));
  const uname = row.telegram_username?.trim().replace(/^@/, '') || null;
  const userLink = uname
    ? `https://t.me/${encodeURIComponent(uname)}`
    : `tg://user?id=${row.telegram_chat_id}`;
  const html =
    `👤 <b>Контакт участника:</b> <a href="${userLink}">${escapeHtml(row.nick)}</a>\n` +
    (uname ? `• Username в ТГ: @${escapeHtml(uname)}\n` : '• Username в ТГ: скрыт / не задан (ссылка ведёт по ID)\n') +
    `• Адрес: ${escapeHtml(dMeta.shortName)}, ${escapeHtml(getHouseName(Number(row.building)))}, подъезд ${Number(row.entrance)}\n` +
    `• Статус подарка: ${escapeHtml(formatGiftStatusRussian(row.gift_status))}`;

  const ok = await sendTelegramText(TELEGRAM_ADMIN_CHAT_ID, html, undefined, 'HTML');
  if (!ok) {
    return { ok: false, error: 'Не удалось отправить карточку в ваш Telegram.' };
  }
  return { ok: true };
}

export async function sendPhotoToAdminTelegram(params: {
  photoDataUrl: string;
  caption: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isTelegramEnabled()) {
    return { ok: false, error: 'Telegram-бот отключён (не задан TELEGRAM_BOT_TOKEN).' };
  }
  const adminChatId =
    TELEGRAM_ADMIN_CHAT_ID || (await resolveTelegramChatForUsername('mondarink'));
  if (!adminChatId) {
    return {
      ok: false,
      error: 'Не найден чат администратора (@mondarink или TELEGRAM_ADMIN_CHAT_ID).',
    };
  }
  const ok = await sendTelegramPhotoDataUrl(adminChatId, params.photoDataUrl, params.caption);
  if (!ok) {
    return { ok: false, error: 'Не удалось отправить фото-пример в ваш Telegram.' };
  }
  return { ok: true };
}

// ============================================================================
// SHARED MARKETPLACE DELIVERY WORKFLOW (USED BY WEB, TELEGRAM BOT & MAX BOT)
// ============================================================================

async function getRecipientForSanta(santa: ParticipantRow): Promise<ParticipantRow | undefined> {
  if (santa.assigned_recipient_id) {
    const rec = await getParticipantRowById(santa.assigned_recipient_id);
    if (rec) return rec;
  }
  if (santa.is_reserve_santa) {
    const all = await getAllParticipants();
    const covered = all.find((p) => p.coveredByReserveId === santa.id);
    if (covered) {
      return getParticipantRowById(covered.id);
    }
  }
  return undefined;
}

export function buildWavePartitions<T>(items: T[]): T[][] {
  if (items.length <= 5) {
    return items.length > 0 ? [items] : [];
  }
  const rem = items.length % 3;
  const numFourChunks = rem === 0 ? 0 : rem === 1 ? 1 : 2;
  const fourStart = items.length - numFourChunks * 4;
  const chunks: T[][] = [];
  for (let i = 0; i < fourStart; i += 3) {
    chunks.push(items.slice(i, i + 3));
  }
  for (let i = fourStart; i < items.length; i += 4) {
    chunks.push(items.slice(i, i + 4));
  }
  return chunks;
}

function isGiftArrivedOrBeyond(status: string): boolean {
  return (
    status === 'arrived_pvz' ||
    status === 'pickup_day_chosen' ||
    status === 'code_sent' ||
    status === 'picked_up'
  );
}

function parseRemindedMask(mask: string | null | undefined): Set<string> {
  return new Set(
    (mask || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

function getAnonymizedGiftEdgeVisual(rec: ParticipantRow): {
  kind: WaveCircleEdgeKind;
  shortLabel: string;
  detailLabel: string;
  daysLeft: number | null;
} {
  if (rec.covered_by_reserve_id) {
    return {
      kind: 'done',
      shortLabel: 'Резерв',
      detailLabel: 'Закрыто резервным Сантой',
      daysLeft: null,
    };
  }
  if (rec.gift_status === 'issue' || !isGiftOrderedStatus(rec)) {
    return {
      kind: 'missing',
      shortLabel: rec.gift_status === 'issue' && rec.order_marketplace ? 'Уточнение' : 'Не заказан',
      detailLabel: rec.gift_status === 'issue' ? 'Есть уточнение по заказу' : 'Подарок ещё оформляется',
      daysLeft: null,
    };
  }
  if (rec.gift_status === 'ordered') {
    const etaEnd = inferOrderEtaEndDate(rec.order_eta_label);
    const hasEta = Boolean(rec.order_eta_label && rec.order_eta_label !== 'Пока не точно');
    return {
      kind: 'ordered',
      shortLabel: etaEnd ? `до ${formatShortRuDate(etaEnd)}` : 'Едет',
      detailLabel: hasEta
        ? `Едет в ПВЗ · примерно ${rec.order_eta_label}`
        : 'Едет в ПВЗ · дата доставки уточняется',
      daysLeft: null,
    };
  }
  if (rec.gift_status === 'picked_up') {
    return {
      kind: 'done',
      shortLabel: 'Получен',
      detailLabel: 'Подарок уже получен',
      daysLeft: null,
    };
  }
  if (rec.gift_status === 'code_sent') {
    return {
      kind: 'done',
      shortLabel: 'Код открыт',
      detailLabel: 'Код выдачи открыт',
      daysLeft: null,
    };
  }

  const effIso = getEffectivePvzDeadlineDate(rec);
  const daysLeft = getDaysLeftUntilKrasnoyarskDate(effIso);
  const isUrgent = daysLeft !== null && daysLeft <= 2 && !rec.early_rescue_state;
  const daysSuffix = daysLeft !== null ? ` · ${daysLeft}д` : '';
  if (isUrgent) {
    return {
      kind: 'urgent',
      shortLabel: `ПВЗ${daysSuffix}`,
      detailLabel: `В ПВЗ (до ${formatShortRuDate(effIso)})`,
      daysLeft,
    };
  }
  return {
    kind: 'pvz',
    shortLabel: `В ПВЗ${daysSuffix}`,
    detailLabel: `В ПВЗ${daysLeft !== null ? ` · хранение ещё ${daysLeft} дн.` : ''}`,
    daysLeft,
  };
}

function hasParticipantCodeSubmitted(m: ParticipantRow): boolean {
  if (m.gift_status === 'picked_up') {
    return Boolean(m.wave_unlocked_at || m.pickup_code_text || m.pickup_qr_image);
  }
  const hasFreshPending = m.is_test
    ? Boolean(m.wave_code_submitted_at)
    : isCodeTimestampFreshToday(m.wave_code_submitted_at);
  if (m.gift_status === 'code_sent') {
    return m.is_test ? true : hasFreshPending || isCodeTimestampFreshToday(m.wave_unlocked_at);
  }
  return hasFreshPending;
}

export async function buildWaveSummaryForParticipant(
  me: ParticipantRow,
  allRows?: ParticipantRow[],
): Promise<WaveStatusSummary | null> {
  if (!me.wave_group_id || me.is_reserve_santa || me.is_excluded) {
    return null;
  }
  const waveRows = allRows
    ? allRows.filter(
        (r) => r.wave_group_id === me.wave_group_id && !r.is_excluded && !r.is_reserve_santa,
      )
    : (await getParticipantsByWaveGroupId(me.wave_group_id)).filter(
        (r) => !r.is_excluded && !r.is_reserve_santa,
      );
  if (waveRows.length < 2) {
    return null;
  }

  const byId = new Map((allRows ?? waveRows).map((r) => [r.id, r]));
  const waveById = new Map(waveRows.map((r) => [r.id, r]));
  const myTarget = me.assigned_recipient_id
    ? (byId.get(me.assigned_recipient_id) ?? (await getParticipantRowById(me.assigned_recipient_id)))
    : undefined;

  // Order cycle starting from `me` (slot 0) without exposing other participants' IDs or nicks
  const orderedMembers: ParticipantRow[] = [];
  const visited = new Set<string>();
  let cursor: ParticipantRow | undefined = waveById.get(me.id) ?? me;
  while (cursor && !visited.has(cursor.id)) {
    orderedMembers.push(cursor);
    visited.add(cursor.id);
    const next: ParticipantRow | undefined = cursor.assigned_recipient_id
      ? waveById.get(cursor.assigned_recipient_id)
      : undefined;
    cursor = next && !visited.has(next.id) ? next : undefined;
  }
  for (const r of waveRows) {
    if (!visited.has(r.id)) {
      orderedMembers.push(r);
      visited.add(r.id);
    }
  }

  const slotById = new Map(orderedMembers.map((m, idx) => [m.id, idx]));

  let orderedCount = 0;
  let latestEtaDateIso: string | null = null;
  let rawFallbackEta: string | null = null;
  let unknownEtaCount = 0;

  for (const m of waveRows) {
    if (m.covered_by_reserve_id || isGiftOrderedStatus(m)) {
      orderedCount += 1;
    }
    if (m.gift_status === 'ordered') {
      const endIso = inferOrderEtaEndDate(m.order_eta_label);
      if (endIso) {
        if (!latestEtaDateIso || endIso > latestEtaDateIso) {
          latestEtaDateIso = endIso;
        }
      } else {
        unknownEtaCount += 1;
        if (!rawFallbackEta && m.order_eta_label && m.order_eta_label !== 'Пока не точно') {
          rawFallbackEta = m.order_eta_label;
        }
      }
    }
  }

  const arrivedCount = waveRows.filter((m) => isGiftArrivedOrBeyond(m.gift_status)).length;
  const pickedUpCount = waveRows.filter((m) => m.gift_status === 'picked_up').length;
  const votedCount = waveRows.filter((m) => Boolean(m.wave_vote)).length;
  const submittedCount = waveRows.filter(hasParticipantCodeSubmitted).length;

  const day1Date = waveRows.find((m) => m.wave_day1_date)?.wave_day1_date ?? null;
  const day2Date = waveRows.find((m) => m.wave_day2_date)?.wave_day2_date ?? null;
  const day3Date = waveRows.find((m) => m.wave_day3_date)?.wave_day3_date ?? null;
  const agreedDate = waveRows.find((m) => m.wave_agreed_date)?.wave_agreed_date ?? null;
  const voteStartedAt = waveRows.find((m) => m.wave_vote_started_at)?.wave_vote_started_at ?? null;
  const unlocked =
    Boolean(me.wave_unlocked_at) ||
    waveRows.every(
      (m) =>
        Boolean(m.wave_unlocked_at) ||
        m.gift_status === 'code_sent' ||
        m.gift_status === 'picked_up',
    );

  const myVote: WaveVoteChoice | null =
    me.wave_vote === 'day1' ||
    me.wave_vote === 'day2' ||
    me.wave_vote === 'day3' ||
    me.wave_vote === 'any'
      ? me.wave_vote
      : null;

  const waveLabel = formatWaveLabelForAdmin(me.wave_group_id);
  const latestEtaLabel = latestEtaDateIso
    ? formatShortRuDate(latestEtaDateIso)
    : rawFallbackEta;

  const circleNodes: WaveCircleNodeSummary[] = orderedMembers.map((member, slot) => {
    const outgoingTarget = member.assigned_recipient_id
      ? (byId.get(member.assigned_recipient_id) ?? orderedMembers[(slot + 1) % orderedMembers.length])
      : orderedMembers[(slot + 1) % orderedMembers.length];
    const outgoingMissing = Boolean(
      outgoingTarget && !outgoingTarget.covered_by_reserve_id && !isGiftOrderedStatus(outgoingTarget),
    );
    const outgoingCodeSubmitted = Boolean(outgoingTarget && hasParticipantCodeSubmitted(outgoingTarget));
    const incomingVis = getAnonymizedGiftEdgeVisual(member);
    return {
      slot,
      isMe: member.id === me.id,
      label: member.id === me.id ? me.nick : `Сосед #${slot + 1}`,
      outgoingMissing,
      outgoingCodeSubmitted,
      incomingKind: incomingVis.kind,
      incomingDaysLeft: incomingVis.daysLeft,
    };
  });

  const circleEdges: WaveCircleEdgeSummary[] = orderedMembers.map((santa, fromSlot) => {
    const fallbackNextSlot = (fromSlot + 1) % orderedMembers.length;
    const recipient =
      (santa.assigned_recipient_id ? byId.get(santa.assigned_recipient_id) : undefined) ??
      orderedMembers[fallbackNextSlot];
    const matchedSlot = recipient ? slotById.get(recipient.id) : undefined;
    const toSlot = matchedSlot !== undefined ? matchedSlot : fallbackNextSlot;
    const vis = recipient ? getAnonymizedGiftEdgeVisual(recipient) : getAnonymizedGiftEdgeVisual(santa);
    return {
      fromSlot,
      toSlot,
      kind: vis.kind,
      shortLabel: vis.shortLabel,
      detailLabel: vis.detailLabel,
    };
  });

  return {
    waveGroupId: me.wave_group_id,
    waveLabel,
    totalMembers: waveRows.length,
    orderedCount,
    arrivedCount,
    pickedUpCount,
    votedCount,
    submittedCount,
    day1Date,
    day2Date,
    day3Date,
    agreedDate,
    myVote,
    myCodeSubmitted: Boolean(myTarget && hasParticipantCodeSubmitted(myTarget)),
    recipientCodeSubmitted: Boolean(me.wave_code_submitted_at),
    unlocked,
    voteStartedAt,
    latestEtaDateIso,
    latestEtaLabel,
    unknownEtaCount,
    circle: {
      waveLabel,
      nodes: circleNodes,
      edges: circleEdges,
    },
  };
}

export async function resolveWaveVoteIfComplete(waveGroupId: string): Promise<string | null> {
  const members = (await getParticipantsByWaveGroupId(waveGroupId)).filter(
    (m) => !m.is_excluded && !m.is_reserve_santa,
  );
  if (members.length < 2) return null;

  const existingAgreed = members.find((m) => m.wave_agreed_date)?.wave_agreed_date;
  if (existingAgreed) return existingAgreed;

  // Auto-count already rescued / unlocked members as 'any' so they don't stall remaining wave members
  for (const m of members) {
    if (!m.wave_vote && (m.wave_unlocked_at || m.gift_status === 'code_sent' || m.gift_status === 'picked_up')) {
      await setParticipantWaveVote(m.id, 'any');
      m.wave_vote = 'any';
    }
  }

  if (members.some((m) => !m.wave_vote)) {
    return null;
  }

  const day1 = members.find((m) => m.wave_day1_date)?.wave_day1_date;
  const day2 = members.find((m) => m.wave_day2_date)?.wave_day2_date;
  const day3 = members.find((m) => m.wave_day3_date)?.wave_day3_date ?? null;
  if (!day1 || !day2) return null;

  const day1Count = members.filter((m) => m.wave_vote === 'day1').length;
  const day2Count = members.filter((m) => m.wave_vote === 'day2').length;
  const day3Count = day3 ? members.filter((m) => m.wave_vote === 'day3').length : 0;

  const candidates: Array<{ date: string; count: number }> = [
    { date: day1, count: day1Count },
    { date: day2, count: day2Count },
    ...(day3 ? [{ date: day3, count: day3Count }] : []),
  ];
  const winner = candidates.reduce((best, cur) => (cur.count > best.count ? cur : best), candidates[0]);
  const agreedDate = winner.date;
  const agreedLabel = formatWaveDayLabel(agreedDate);

  await resolveWaveAgreedDay({
    memberIds: members.map((m) => m.id),
    agreedDate,
    dayLabel: agreedLabel,
  });

  const todayIso = getKrasnoyarskTodayIso();
  const qrWindow = isQrSubmissionWindowOpen();
  const isTodayMorningReady = agreedDate === todayIso && qrWindow.open;

  for (const m of members) {
    // Members who already got rescued early don't need instructions for receiving their own gift again
    if (m.wave_unlocked_at || m.gift_status === 'code_sent' || m.gift_status === 'picked_up') {
      continue;
    }

    const votedDate =
      m.wave_vote === 'day1'
        ? day1
        : m.wave_vote === 'day2'
          ? day2
          : m.wave_vote === 'day3'
            ? day3
            : null;
    const isMinority = Boolean(votedDate && votedDate !== agreedDate);
    const votedLaterThanAgreed = Boolean(votedDate && votedDate > agreedDate);
    const votedLabel = votedDate ? formatWaveDayLabel(votedDate) : agreedLabel;

    if (isTodayMorningReady && qrWindow.hour >= 9) {
      await appendWaveRemindedToken(m.id, `day0900:${agreedDate}`);
    }

    if (isMinority && votedLaterThanAgreed) {
      await notifyParticipant({
        participantId: m.id,
        title: `📅 День вашей группы: ${agreedLabel} (по большинству)`,
        body:
          `Большинство участников вашей группы выбрало день: ${agreedLabel}.\n\n` +
          `📌 Что делать дальше:\n` +
          `1. ${isTodayMorningReady ? 'Сегодня (до 20:00)' : `Утром ${agreedLabel} (с 08:00 до 20:00, напоминание придёт в 09:00)`} в ПВЗ идти не нужно — просто откройте приложение WB/Ozon и отправьте свежий скриншот QR-кода / штрих-кода для вашего получателя.\n` +
          (isTodayMorningReady
            ? ''
            : `⚠️ Заранее скриншот делать не нужно — на WB и Ozon коды обновляются каждые сутки.\n`) +
          `2. Ваш собственный подарок спокойно подождёт в ПВЗ до ${votedLabel}. Утром ${votedLabel} спокойно из дома нажмите «Нужен свежий код» — ваш Санта пришлёт актуальный код, и вы заберёте подарок!`,
        buttons: isTodayMorningReady
          ? [
              [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
              [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
            ]
          : MAIN_MENU_BUTTONS,
      });
    } else if (isMinority && isTodayMorningReady) {
      await notifyParticipant({
        participantId: m.id,
        title: `📅 День вашей группы — сегодня (${agreedLabel}) по большинству`,
        body:
          `Большинство участников выбрало ${agreedLabel} (вы голосовали за ${votedLabel}).\n\n` +
          `📌 Что делать сейчас (приём скриншотов открыт с 08:00 до 20:00, ПВЗ работают до 21:00):\n` +
          `1. Откройте приложение WB/Ozon и отправьте свежий сегодняшний скриншот QR-кода / штрих-кода для вашего получателя.\n` +
          `2. Как только все сдадут коды, ваш подарок тоже откроется — сможете забрать сегодня или запросить свежий код утром другого дня!`,
        buttons: [
          [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
          [{ text: '⏳ Отправлю чуть позже', action: 'santa_personal_later' }],
        ],
      });
    } else if (isMinority) {
      await notifyParticipant({
        participantId: m.id,
        title: `📅 День вашей группы зафиксирован: ${agreedLabel} (по большинству)`,
        body:
          `Вы голосовали за ${votedLabel}, но большинство участников группы выбрало ${agreedLabel}.\n\n` +
          `📌 Что делать дальше:\n` +
          `1. Общий обмен кодами пройдёт ${agreedLabel} (приём скриншотов с 08:00 до 20:00) — заранее скриншот сохранять не нужно, код на WB/Ozon действует только один день.\n` +
          `2. Утром ${agreedLabel} в 09:00 бот пришлёт напоминание: отправите свежий скриншот получателю, и после сдачи всех кодов откроется ваш подарок!`,
        buttons: MAIN_MENU_BUTTONS,
      });
    } else if (isTodayMorningReady) {
      await notifyParticipant({
        participantId: m.id,
        title: `📅 День вашей группы — сегодня (${agreedLabel})!`,
        body:
          `Группа выбрала день выдачи: ${agreedLabel}!\n\n` +
          `📌 Что делать сейчас (приём скриншотов с 08:00 до 20:00, ПВЗ работают до 21:00):\n` +
          `1. Убедитесь, что на этом ПВЗ нет ваших личных заказов.\n` +
          `2. Откройте приложение WB/Ozon прямо сейчас и отправьте свежий сегодняшний скриншот QR-кода или штрих-кода кнопкой ниже.\n` +
          `3. Как только все участники группы сдадут коды, подарки откроются всем одновременно!`,
        buttons: [
          [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
          [{ text: '⏳ Отправлю чуть позже', action: 'santa_personal_later' }],
        ],
      });
    } else {
      await notifyParticipant({
        participantId: m.id,
        title: `📅 Общий день выдачи зафиксирован: ${agreedLabel}`,
        body:
          `Голосование завершено — ваша группа выбрала ${agreedLabel}!\n\n` +
          `📌 Что делать дальше:\n` +
          `1. Сейчас ничего отправлять и сохранять не нужно.\n` +
          `⚠️ Не делайте скриншот QR-кода заранее: на WB и Ozon коды обновляются каждые сутки, и ночной или вчерашний скриншот утром уже не сработает.\n` +
          `2. В нужный день с 08:00 до 20:00 (в 09:00 бот пришлёт напоминание) откройте приложение, отправьте свежий скриншот — и когда сдадут все, подарки откроются одновременно!`,
        buttons: MAIN_MENU_BUTTONS,
      });
    }
  }

  const isTestWave = members.some((m) => Boolean(m.is_test));
  if (!isTestWave) {
    const firstDistrict = normalizeDistrictId(members[0].district, Number(members[0].building));
    void notifyAdminTelegram(
      `📅 ${formatWaveLabelForAdmin(waveGroupId)} (${getDistrictMeta(firstDistrict).shortName}) согласовал день выдачи: ${agreedLabel}\n` +
        `• Участники (${members.length}): ${members.map((m) => m.nick).join(', ')}`,
      ADMIN_CONTROL_BUTTONS,
    ).catch(() => {});
  }

  return agreedDate;
}

export async function evaluateWaveReadiness(waveGroupId: string): Promise<void> {
  const members = (await getParticipantsByWaveGroupId(waveGroupId)).filter(
    (m) => !m.is_excluded && !m.is_reserve_santa,
  );
  if (members.length < 2) {
    if (members.length === 1) {
      await clearWaveGroupForSolo([members[0].id]);
    }
    return;
  }

  const alreadyStarted = members.some((m) => Boolean(m.wave_vote_started_at) || Boolean(m.wave_agreed_date));
  if (alreadyStarted) {
    const agreedDate = members.find((m) => m.wave_agreed_date)?.wave_agreed_date;
    if (!agreedDate) {
      await resolveWaveVoteIfComplete(waveGroupId);
    }
    const refreshedAfterResolve = !agreedDate
      ? (await getParticipantsByWaveGroupId(waveGroupId)).filter((m) => !m.is_excluded && !m.is_reserve_santa)
      : members;
    const finalAgreedDate = refreshedAfterResolve.find((m) => m.wave_agreed_date)?.wave_agreed_date;
    const agreedLabel = refreshedAfterResolve.find((m) => m.pickup_day_label)?.pickup_day_label;
    if (finalAgreedDate && agreedLabel) {
      const missingSync = refreshedAfterResolve.filter((m) => m.gift_status === 'arrived_pvz');
      if (missingSync.length > 0) {
        await resolveWaveAgreedDay({
          memberIds: missingSync.map((m) => m.id),
          agreedDate: finalAgreedDate,
          dayLabel: agreedLabel,
        });
      }
    }
    return;
  }

  const allArrived = members.every((m) => isGiftArrivedOrBeyond(m.gift_status));
  if (!allArrived) {
    return;
  }

  for (const m of members) {
    const blocker = await getOutgoingMutualBlocker(m);
    if (blocker.blocked) return;
  }

  const { day1Date, day2Date, day3Date } = getWaveVoteDayPair();
  const voteStartedAt = new Date().toISOString();

  await setWaveVoteWindow({
    memberIds: members.map((m) => m.id),
    day1Date,
    day2Date,
    day3Date,
    voteStartedAt,
  });

  for (const m of members) {
    if (m.wave_unlocked_at || m.gift_status === 'code_sent' || m.gift_status === 'picked_up') {
      await setParticipantWaveVote(m.id, 'any');
      continue;
    }
    const prompt = await buildWaveVotePromptPayload({
      member: m,
      day1Date,
      day2Date,
      day3Date,
      mode: 'initial',
    });
    await notifyParticipant({
      participantId: m.id,
      title: prompt.title,
      body: prompt.body,
      buttons: prompt.buttons,
    });
  }
  await resolveWaveVoteIfComplete(waveGroupId);
}

export async function restartWaveVoteWithToday(waveGroupId: string): Promise<{
  ok: boolean;
  error?: string;
  notifiedCount?: number;
}> {
  const members = (await getParticipantsByWaveGroupId(waveGroupId)).filter(
    (m) => !m.is_excluded && !m.is_reserve_santa,
  );
  if (members.length < 2) {
    return { ok: false, error: 'В волне меньше 2 активных участников.' };
  }

  const hasUnlockedOrPickedUp = members.some(
    (m) =>
      !m.early_rescue_state &&
      (Boolean(m.wave_unlocked_at) || m.gift_status === 'code_sent' || m.gift_status === 'picked_up'),
  );
  if (hasUnlockedOrPickedUp) {
    return {
      ok: false,
      error: 'В этой волне коды уже открыты или подарки получены — переголосование недоступно.',
    };
  }

  const allArrived = members.every((m) => isGiftArrivedOrBeyond(m.gift_status));
  if (!allArrived) {
    return {
      ok: false,
      error: 'Обновить выбор дня можно, когда все подарки этой волны прибудут в ПВЗ.',
    };
  }

  const { day1Date, day2Date, day3Date } = getWaveVoteDayPair();
  const voteStartedAt = new Date().toISOString();

  await restartWaveVoteWindow({
    members: members.map((m) => {
      const keepUnlockedAny = Boolean(
        m.wave_unlocked_at || m.gift_status === 'code_sent' || m.gift_status === 'picked_up',
      );
      const filteredTokens = (m.wave_reminded_mask || '')
        .split(',')
        .map((s) => s.trim())
        .filter(
          (t) =>
            Boolean(t) &&
            t !== 'vote6h' &&
            t !== 'vote12h' &&
            !t.startsWith('day0900:') &&
            !t.startsWith('day1200:') &&
            !t.startsWith('day1330:') &&
            !t.startsWith('day1700:') &&
            !t.startsWith('day1930:'),
        );
      return {
        id: m.id,
        keepUnlockedAny,
        nextMask: filteredTokens.length > 0 ? filteredTokens.join(',') : null,
      };
    }),
    day1Date,
    day2Date,
    day3Date,
    voteStartedAt,
  });

  const refreshed = (await getParticipantsByWaveGroupId(waveGroupId)).filter(
    (m) => !m.is_excluded && !m.is_reserve_santa,
  );

  let notifiedCount = 0;
  for (const m of refreshed) {
    if (m.wave_unlocked_at || m.gift_status === 'code_sent' || m.gift_status === 'picked_up') {
      continue;
    }
    const prompt = await buildWaveVotePromptPayload({
      member: m,
      day1Date,
      day2Date,
      day3Date,
      mode: 'restarted',
    });
    await notifyParticipant({
      participantId: m.id,
      title: prompt.title,
      body: prompt.body,
      buttons: prompt.buttons,
    });
    notifiedCount += 1;
  }

  await resolveWaveVoteIfComplete(waveGroupId);
  return { ok: true, notifiedCount };
}

export async function buildWaveVotePromptPayload(params: {
  member: ParticipantRow;
  day1Date: string;
  day2Date: string;
  day3Date?: string | null;
  mode: 'initial' | 'nudge' | 'reminder6h' | 'view' | 'restarted';
}): Promise<{ title: string; body: string; buttons: ButtonRows }> {
  const { member, day1Date, day2Date, day3Date, mode } = params;
  const myDistrict = normalizeDistrictId(member.district, Number(member.building));
  const myMpLabel = formatMarketplaceLabel(member.order_marketplace);
  const myShortPvz = member.order_pvz_address
    ? getShortPvzLabel(member.order_pvz_address, myDistrict)
    : 'ПВЗ';

  const rec = await getRecipientForSanta(member);
  const recDistrict = rec ? normalizeDistrictId(rec.district, Number(rec.building)) : myDistrict;
  const hasOutgoingOrder = Boolean(rec && rec.order_marketplace && rec.order_pvz_address);
  const recMpLabel = rec ? formatMarketplaceLabel(rec.order_marketplace) : 'WB/Ozon';
  const recShortPvz =
    rec && rec.order_pvz_address ? getShortPvzLabel(rec.order_pvz_address, recDistrict) : 'ПВЗ';

  const hasVerified = parseRemindedMask(member.wave_reminded_mask).has('pvz_paid_ok');
  const day1Label = formatWaveDayLabel(day1Date);
  const day2Label = formatWaveDayLabel(day2Date);
  const day3Label = day3Date ? formatWaveDayLabel(day3Date) : null;
  const daysCount = day3Label ? 3 : 2;
  const needsCheck = hasOutgoingOrder && !hasVerified;

  const title =
    mode === 'restarted'
      ? '🗳️ Обновлён выбор дня — теперь можно выбрать и СЕГОДНЯ!'
      : mode === 'initial'
        ? '📦 Все подарки вашей волны прибыли в ПВЗ!'
        : mode === 'reminder6h'
          ? '⏰ Напоминание: выберите день получения подарка'
          : '🔔 Напоминание: проголосуйте за день выдачи!';

  if (needsCheck && rec) {
    const intro =
      mode === 'restarted'
        ? `Добавили в голосование вариант «${day1Label}» — подарок можно забрать уже сегодня!\nВаш подарок в ${myMpLabel} (${myShortPvz}), и посылки остальных соседей в кругу тоже на месте.\n\n`
        : mode === 'initial'
          ? `Ваш подарок в ${myMpLabel} (${myShortPvz}), и посылки остальных соседей в кругу тоже уже на месте.\n\n`
          : mode === 'reminder6h'
            ? `Все подарки вашей волны в ПВЗ (${myMpLabel} · ${myShortPvz}).\n\n`
            : `Все подарки вашей волны уже в ПВЗ (${myMpLabel} · ${myShortPvz}).\n\n`;

    return {
      title,
      body:
        intro +
        `⚠️ Перед тем как выбрать день выдачи, откройте приложение ${recMpLabel} и проверьте ваш отправленный заказ для ${rec.nick}:\n` +
        `1️⃣ Правильный ли ПВЗ указан: ${recMpLabel} · ${recShortPvz}\n` +
        `2️⃣ Оплачен ли товар заранее (не «оплата при получении», чтобы при заборе не возникло проблем).\n\n` +
        `Если всё верно — подтвердите кнопкой ниже и сразу выберете удобный день:`,
      buttons: [
        [{ text: '✅ Проверил: ПВЗ верный, товар оплачен', action: 'wave_check_ok' }],
        [{ text: '📍 Исправить ПВЗ заказа', action: 'santa_change_pvz' }],
        [{ text: '🆘 Товар не оплачен / проблема', action: 'santa_unpaid_help' }],
        [{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }],
      ],
    };
  }

  const outgoingCheckLine =
    hasOutgoingOrder && rec
      ? `✅ Ваш заказ для ${rec.nick}: ${recMpLabel} · ${recShortPvz}.\n`
      : '';

  const body =
    mode === 'restarted'
      ? `Добавили возможность забрать подарок прямо сегодня (${day1Label})!\n` +
        `Все подарки вашей волны уже в ПВЗ (${myMpLabel} · ${myShortPvz}).\n` +
        outgoingCheckLine +
        `\nВыберите любой удобный день кнопками ниже (сегодня, завтра, послезавтра или любой из 3 дней — победит большинство):`
      : mode === 'initial'
        ? `Ваш подарок в ${myMpLabel} (${myShortPvz}), и посылки остальных соседей в вашей волне выдачи тоже уже на месте.\n` +
          outgoingCheckLine +
          `\n📌 Как всё будет происходить дальше:\n` +
          `1. Выберите удобный день кнопками ниже (победит большинство).\n` +
          `2. ⚠️ НЕ делайте скриншот QR-кода заранее! На WB и Ozon код действует только один день.\n` +
          `3. Приём скриншотов работает с 08:00 до 20:00 (ПВЗ открыты до 21:00). В выбранный день в 09:00 бот пришлёт напоминание (если выбрали «Сегодня» — можно отправить сразу, если сейчас с 08:00 до 20:00): откроете ${myMpLabel} и пришлёте свежий сегодняшний скриншот. Как только сдадут все — подарки откроются одновременно!\n` +
          `(Если в этот день не сможете зайти в ПВЗ — всё равно отправьте код со своего телефона для соседа, а свой подарок заберёте на следующий день, нажав утром дома «Нужен свежий код».)`
        : mode === 'reminder6h'
          ? `Все подарки вашей волны в ПВЗ (${myMpLabel} · ${myShortPvz}).\n` +
            outgoingCheckLine +
            `\nНажмите один из вариантов ниже (через 6 ч. выбор автоматически засчитается как «Любой день»):`
          : mode === 'view'
            ? `📦 Все подарки вашей волны в ПВЗ (${myMpLabel} · ${myShortPvz})!\n` +
              outgoingCheckLine +
              `\nВыберите один из ${daysCount} дней (победит большинство):`
            : `Все подарки вашей волны уже в ПВЗ (${myMpLabel} · ${myShortPvz}).\n` +
              outgoingCheckLine +
              `\nВыберите удобный день из ${daysCount} вариантов ниже:`;

  return {
    title,
    body,
    buttons: [
      [{ text: `📅 ${day1Label}`, action: 'wave_vote:day1' }],
      [{ text: `📅 ${day2Label}`, action: 'wave_vote:day2' }],
      ...(day3Label ? [[{ text: `📅 ${day3Label}`, action: 'wave_vote:day3' }]] : []),
      [{ text: `✅ Могу в любой из ${daysCount} дней`, action: 'wave_vote:any' }],
      ...(hasOutgoingOrder && rec?.gift_status !== 'picked_up'
        ? [[{ text: '📍 Исправить ПВЗ заказа', action: 'santa_change_pvz' }]]
        : []),
      [{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }],
    ],
  };
}

export async function processWaveVote(params: {
  participantId: string;
  vote: WaveVoteChoice;
}): Promise<{ ok: boolean; error?: string; resolvedDate?: string }> {
  const rec = await getParticipantRowById(params.participantId);
  if (!rec) return { ok: false, error: 'Участник не найден.' };
  if (rec.is_excluded) {
    return { ok: false, error: 'Вы исключены организатором из игры. Получение подарка аннулировано.' };
  }
  if (!rec.wave_group_id) {
    return { ok: false, error: 'Для вашей заявки используется стандартный выбор дня.' };
  }

  const blocker = await getOutgoingMutualBlocker(rec);
  if (blocker.blocked) {
    return {
      ok: false,
      error: `Сначала закажите подарок для соседа ${blocker.recipientNick || ''} до ${ORDER_DEADLINE_LABEL} и нажмите «Я заказал подарок».`,
    };
  }

  if (rec.wave_agreed_date) {
    return {
      ok: false,
      error: `Общий день вашей волны уже зафиксирован: ${rec.pickup_day_label || rec.wave_agreed_date}.`,
    };
  }

  if (!rec.wave_day1_date || !rec.wave_day2_date) {
    return {
      ok: false,
      error: 'Голосование волны откроется автоматически, как только в ПВЗ приедет последний подарок вашей волны.',
    };
  }
  if (params.vote === 'day3' && !rec.wave_day3_date) {
    return {
      ok: false,
      error: 'В этом голосовании доступны 2 дня или вариант «Любой день».',
    };
  }

  await setParticipantWaveVote(rec.id, params.vote);
  const resolvedDate = await resolveWaveVoteIfComplete(rec.wave_group_id);
  return { ok: true, resolvedDate: resolvedDate ?? undefined };
}

export async function processDeliveryCheckReply(params: {
  santaId: string;
  reply: 'transit' | 'delay';
}): Promise<{ ok: boolean; error?: string }> {
  const santa = await getParticipantRowById(params.santaId);
  if (!santa) return { ok: false, error: 'Участник не найден.' };
  const rec = await getRecipientForSanta(santa);
  if (params.reply === 'delay') {
    await notifyAdminTelegram(
      `⚠️ Задержка / отмена доставки!\n• Санта: ${santa.nick}\n• Получатель: ${rec?.nick || '—'}\n• Площадка: ${formatMarketplaceLabel(rec?.order_marketplace)}`,
    );
  }
  return { ok: true };
}

export async function processRecipientFakeCode(
  recipientId: string,
): Promise<{ ok: boolean; error?: string }> {
  const rec = await getParticipantRowById(recipientId);
  if (!rec) return { ok: false, error: 'Участник не найден.' };
  if (rec.is_excluded) {
    return { ok: false, error: 'Вы исключены организатором из игры.' };
  }
  const santa = await getActiveSantaForRecipient(rec);
  const note = `Сигнал: код не работает / фейк (от Санты ${santa?.nick || '?'})`;
  await reportIssueById(rec.id, note);

  await notifyAdminTelegram(
    `🚨 СРОЧНО: Получатель ${rec.nick} сообщил, что код выдачи не работает / фейк!\n` +
      `• Санта: ${santa?.nick || '—'}\n` +
      `• Площадка: ${formatMarketplaceLabel(rec.order_marketplace)} · ${rec.order_pvz_address || 'ПВЗ'}\n` +
      `• Введённый код: ${rec.pickup_code_text || (rec.pickup_qr_image ? 'только QR-скриншот' : 'нет')}\n` +
      `• Откройте карточку участника в админке и свяжитесь в TG/MAX.`,
  );

  return { ok: true };
}

export async function getOutgoingMutualBlocker(participant: ParticipantRow): Promise<{
  blocked: boolean;
  recipientNick?: string;
}> {
  if (participant.is_reserve_santa || !participant.assigned_recipient_id) {
    return { blocked: false };
  }
  const target = await getParticipantRowById(participant.assigned_recipient_id);
  if (!target || target.covered_by_reserve_id || target.is_excluded) {
    return { blocked: false };
  }
  const notOrdered =
    target.gift_status === 'pending' ||
    (target.gift_status === 'issue' && !target.order_marketplace);
  return {
    blocked: notOrdered,
    recipientNick: target.nick,
  };
}

const nudgeCooldownMap = new Map<string, number>();
const NUDGE_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export async function processSantaNudgeRecipientDay(
  santaId: string,
): Promise<{ ok: boolean; error?: string; unlinked?: boolean }> {
  const santa = await getParticipantRowById(santaId);
  if (!santa) return { ok: false, error: 'Участник не найден.' };
  if (santa.is_excluded) {
    return { ok: false, error: 'Вы исключены из игры организатором. Напишите @mondarink.' };
  }
  const rec = await getRecipientForSanta(santa);
  if (!rec) return { ok: false, error: 'Получатель пока не назначен.' };
  if (rec.gift_status !== 'arrived_pvz') {
    return {
      ok: false,
      error:
        rec.gift_status === 'pickup_day_chosen' || rec.gift_status === 'code_sent'
          ? 'День получения уже выбран!'
          : 'Напомнить о выборе дня можно после того, как вы отметите прибытие подарка в ПВЗ.',
    };
  }

  const lastNudge = nudgeCooldownMap.get(santa.id) ?? 0;
  const remainingMs = NUDGE_COOLDOWN_MS - (Date.now() - lastNudge);
  if (remainingMs > 0) {
    const mins = Math.max(1, Math.ceil(remainingMs / 60_000));
    const hours = Math.floor(mins / 60);
    return {
      ok: false,
      error: `Напоминание уже отправлялось недавно. Повторить можно через ${hours > 0 ? `${hours} ч.` : `${mins} мин.`}`,
    };
  }

  nudgeCooldownMap.set(santa.id, Date.now());
  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const pvz = rec.order_pvz_address ? getShortPvzLabel(rec.order_pvz_address, recDistrict) : 'ПВЗ';

  if (rec.wave_group_id) {
    if (!rec.wave_day1_date || !rec.wave_day2_date) {
      return {
        ok: false,
        error:
          'Голосование за общий день в вашей волне откроется автоматически, как только приедут все подарки круга. Пока выбирать день рано!',
      };
    }
    const prompt = await buildWaveVotePromptPayload({
      member: rec,
      day1Date: rec.wave_day1_date,
      day2Date: rec.wave_day2_date,
      day3Date: rec.wave_day3_date,
      mode: 'nudge',
    });
    const delivery = await notifyParticipant({
      participantId: rec.id,
      title: prompt.title,
      body: prompt.body,
      buttons: prompt.buttons,
    });
    return { ok: true, unlinked: !delivery.deliveredTelegram && !delivery.deliveredMax };
  }

  const dayOptions = getPickupDayOptions();
  const delivery = await notifyParticipant({
    participantId: rec.id,
    title: '🔔 Подарок ждёт вас в ПВЗ — выберите день!',
    body:
      `Ваш Тайный Санта напоминает, что подарок уже лежит в ПВЗ (${mpLabel} · ${pvz}).\n\n` +
      `Нажмите кнопку дня ниже, когда планируете зайти за ним:`,
    buttons: dayOptions.map((opt) => [
      {
        text: `📅 ${opt.label}`,
        action: `rec_day:${opt.offsetDays}`,
      },
    ]),
  });

  if (!delivery.deliveredTelegram && !delivery.deliveredMax) {
    return {
      ok: true,
      unlinked: true,
    };
  }
  return { ok: true };
}

export async function processSantaOrdered(params: {
  santaId: string;
  marketplace: MarketplaceType;
  pvzAddress: string;
  etaLabel?: string | null;
}): Promise<{ ok: boolean; error?: string; updated?: boolean; changed?: boolean }> {
  const santa = await getParticipantRowById(params.santaId);
  if (!santa) return { ok: false, error: 'Участник не найден.' };
  if (santa.is_excluded) {
    return {
      ok: false,
      error:
        'Вы исключены из игры организатором, так как подарок не был заказан вовремя. Напишите @mondarink.',
    };
  }

  const rec = await getRecipientForSanta(santa);
  if (!rec) return { ok: false, error: 'Получатель пока не назначен (ждём жеребьёвку 11 декабря).' };

  if (rec.gift_status === 'picked_up') {
    return {
      ok: false,
      error: 'Подарок уже отмечен как полученный — изменить адрес ПВЗ нельзя.',
    };
  }

  const district = normalizeDistrictId(rec.district, Number(rec.building));
  if (!isAllowedPvzForMarketplace(params.marketplace, params.pvzAddress, district)) {
    const allowedSummary = getDistrictPvzSummary(params.marketplace, district);
    return {
      ok: false,
      error: `Для ${formatMarketplaceLabel(params.marketplace)} (${getDistrictMeta(district).shortName}) доступны ПВЗ: ${allowedSummary}.`,
    };
  }

  const isAlreadyInPvzOrLater =
    rec.gift_status === 'arrived_pvz' ||
    rec.gift_status === 'pickup_day_chosen' ||
    rec.gift_status === 'code_sent';
  const wasAlreadyOrdered = rec.gift_status === 'ordered' || isAlreadyInPvzOrLater;
  const changed =
    wasAlreadyOrdered &&
    (rec.order_marketplace !== params.marketplace || rec.order_pvz_address !== params.pvzAddress);

  if (isAlreadyInPvzOrLater) {
    await updateGiftOrderPvzOnly({
      recipientId: rec.id,
      marketplace: params.marketplace,
      pvzAddress: params.pvzAddress,
    });
  } else {
    await markGiftOrdered({
      recipientId: rec.id,
      marketplace: params.marketplace,
      pvzAddress: params.pvzAddress,
      ...(params.etaLabel !== undefined ? { etaLabel: params.etaLabel } : {}),
    });
  }

  const mpLabel = formatMarketplaceLabel(params.marketplace);
  const shortPvz = getShortPvzLabel(params.pvzAddress, district);
  const cleanEta =
    params.etaLabel && params.etaLabel !== 'Пока не точно' ? params.etaLabel : null;

  if (!wasAlreadyOrdered) {
    await notifyParticipant({
      participantId: rec.id,
      title: 'Ваш Тайный Санта уже заказал подарок!',
      body:
        `Подарок оформлен на ${mpLabel} и скоро поедет в ПВЗ.` +
        (cleanEta ? `\n📅 Ориентировочно приедет: ${cleanEta}.` : '') +
        `\nКогда посылки в вашей волне выдачи доедут в ПВЗ, мы предложим выбрать удобный день получения.`,
      buttons: MAIN_MENU_BUTTONS,
    });
  } else if (changed) {
    await notifyParticipant({
      participantId: rec.id,
      title: isAlreadyInPvzOrLater
        ? '📍 Тайный Санта уточнил адрес ПВЗ для вашего подарка'
        : '📍 Тайный Санта изменил ПВЗ ближе к вашему дому!',
      body: isAlreadyInPvzOrLater
        ? `Ваш Тайный Санта поправил адрес пункта выдачи: ${mpLabel} · ${shortPvz}. Проверьте, что это удобный ПВЗ для получения.`
        : `Ваш Тайный Санта перезаказал подарок на более удобный пункт выдачи: ${mpLabel} · ${shortPvz}.\n\n` +
          `Когда посылка приедет в этот ПВЗ, мы сразу напишем и откроем выбор дня получения.`,
      buttons: MAIN_MENU_BUTTONS,
    });
  }

  if (santa.wave_group_id) {
    try {
      const waveMembers = (await getParticipantsByWaveGroupId(santa.wave_group_id)).filter(
        (m) => !m.is_excluded && !m.is_reserve_santa && Boolean(m.assigned_recipient_id),
      );
      if (waveMembers.length >= 2) {
        const allRows = await getAllParticipantRows();
        const byId = new Map(allRows.map((r) => [r.id, r]));
        const pendingPairs: Array<{ santaRow: ParticipantRow; targetRow: ParticipantRow }> = [];

        for (const m of waveMembers) {
          const targetRow = m.assigned_recipient_id ? byId.get(m.assigned_recipient_id) : undefined;
          if (
            targetRow &&
            !targetRow.covered_by_reserve_id &&
            (targetRow.gift_status === 'pending' ||
              (targetRow.gift_status === 'issue' && !targetRow.order_marketplace))
          ) {
            pendingPairs.push({ santaRow: m, targetRow });
          }
        }

        if (pendingPairs.length === 1) {
          const { santaRow: lastSanta, targetRow: lastTarget } = pendingPairs[0];
          const nudgeToken = `last_order_nudge:${santa.wave_group_id}:${lastTarget.id}`;
          const mask = parseRemindedMask(lastSanta.wave_reminded_mask);
          if (lastSanta.id !== santa.id && !mask.has(nudgeToken)) {
            await appendWaveRemindedToken(lastSanta.id, nudgeToken);
            const orderedInWave = waveMembers.length - 1;
            const targetHouse = getHouseName(Number(lastTarget.building));
            await notifyParticipant({
              participantId: lastSanta.id,
              title: `⚡ В вашем кругу заказали уже ${orderedInWave} из ${waveMembers.length} — остались только вы!`,
              body:
                `Все остальные участники вашего круга (${orderedInWave} из ${waveMembers.length}) уже оформили заказы на WB/Ozon.\n\n` +
                `Чтобы ваш круг быстрее получил посылки и смог выбрать день выдачи, пожалуйста, поторопитесь с заказом для ${lastTarget.nick} (${targetHouse}) и нажмите «Заказал на WB» или «Заказал на Ozon»!`,
              buttons: [
                [
                  { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
                  { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
                ],
                [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
              ],
            });
          }
        }
      }
    } catch (err) {
      console.error('[Last Order Nudge] Error:', err);
    }
  }

  if (!santa.is_test && !rec.is_test) {
    try {
      const snap = await buildLiveControlSnapshot(district, santa.wave_group_id || rec.wave_group_id);
      if (!wasAlreadyOrdered) {
        const waveLine =
          snap.waveLabel && snap.waveTotal > 0
            ? `\n• ${snap.waveLabel}: купили ${snap.waveOrdered} из ${snap.waveTotal}` +
              (snap.waveOrdered === snap.waveTotal
                ? ' ✅ Весь круг купил!'
                : snap.wavePendingOrderNicks.length > 0 && snap.wavePendingOrderNicks.length <= 2
                  ? ` (ждём: ${snap.wavePendingOrderNicks.join(', ')})`
                  : '')
            : '';
        void notifyAdminTelegram(
          `🛒 Новый заказ (${snap.districtShort}): ${santa.nick} → ${rec.nick}\n` +
            `• ПВЗ: ${mpLabel} · ${shortPvz}` +
            (params.etaLabel ? `\n• Приедет: ${params.etaLabel}` : '') +
            waveLine +
            `\n• По району: ${snap.districtOrdered}/${snap.districtActive} | Всего: ${snap.totalOrdered}/${snap.totalActive}`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      } else if (changed) {
        void notifyAdminTelegram(
          `📍 Смена ПВЗ (${snap.districtShort}): ${santa.nick} → ${rec.nick}\n` +
            `• Новый ПВЗ: ${mpLabel} · ${shortPvz}`,
        ).catch(() => {});
      }
    } catch (err) {
      console.warn('[Admin Control Feed] Ordered notice error:', err);
    }
  }

  return { ok: true, updated: wasAlreadyOrdered, changed };
}

export async function processSantaArrivedPvz(params: {
  santaId: string;
  marketplace?: MarketplaceType;
  pvzAddress?: string;
  storageDeadlineDate?: string | null;
  storageDeadlineSource?: 'exact' | 'estimated' | null;
  skipSantaPrompt?: boolean;
}): Promise<{
  ok: boolean;
  error?: string;
  inWave?: boolean;
  voteStarted?: boolean;
  waveArrived?: number;
  waveTotal?: number;
  mpLabel?: string;
  storageDeadlineDate?: string;
  santaHasOwedEarlyRescue?: boolean;
}> {
  const santa = await getParticipantRowById(params.santaId);
  if (!santa) return { ok: false, error: 'Участник не найден.' };
  if (santa.is_excluded) {
    return {
      ok: false,
      error: 'Вы исключены из игры организатором. По вопросам напишите @mondarink.',
    };
  }

  const rec = await getRecipientForSanta(santa);
  if (!rec) return { ok: false, error: 'Получатель пока не назначен.' };

  await markGiftArrivedPvz({
    recipientId: rec.id,
    marketplace: params.marketplace ?? null,
    pvzAddress: params.pvzAddress ?? null,
    storageDeadlineDate: params.storageDeadlineDate ?? null,
    storageDeadlineSource: params.storageDeadlineSource ?? null,
  });

  const freshRec = (await getParticipantRowById(rec.id)) ?? rec;
  const effectiveStorageDeadline = getEffectivePvzDeadlineDate(freshRec);
  const santaHasOwedEarlyRescue = santa.early_rescue_state === 'active_owed';
  const recDistrict = normalizeDistrictId(freshRec.district, Number(freshRec.building));
  const mpLabel = formatMarketplaceLabel(freshRec.order_marketplace);
  const pvz = freshRec.order_pvz_address || 'пункт выдачи по адресу из заказа';
  const shortPvz = getShortPvzLabel(pvz, recDistrict);
  const blocker = await getOutgoingMutualBlocker(freshRec);

  if (santa.early_rescue_state === 'mutual_escrow') {
    await notifyParticipant({
      participantId: santa.id,
      title: `🔑 Оба подарка в ПВЗ — отправьте код для ${freshRec.nick}!`,
      body:
        `Вы отметили прибытие подарка для ${freshRec.nick}. Теперь, чтобы открылся ваш срочный подарок, отправьте для ${freshRec.nick} свежий сегодняшний скриншот QR-кода / штрих-кода (принимаем с 08:00 до 20:00):`,
      buttons: [[{ text: `🔑 Отправить код для ${freshRec.nick}`, action: 'santa_send_code' }]],
    });
  } else if (santaHasOwedEarlyRescue) {
    await notifyParticipant({
      participantId: santa.id,
      title: `🔔 Подарок для ${freshRec.nick} в ПВЗ — вы уже забирали свой досрочно`,
      body:
        `Напоминаем: вы уже получили свой подарок досрочно вне волны.\n` +
        `Когда откроется выдача для ${freshRec.nick} (или прямо сейчас, если можно выдать сразу), обязательно отправьте код выдачи!`,
      buttons: [
        [{ text: `🔑 Отправить код для ${freshRec.nick}`, action: 'santa_send_code' }],
        [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
      ],
    });
  }

  if (freshRec.reordered_at) {
    await notifyParticipant({
      participantId: freshRec.id,
      title: '📦 Ваш перезаказанный подарок приехал в ПВЗ!',
      body:
        `Пункт выдачи: ${mpLabel} · ${shortPvz} (09:00–21:00).\n\n` +
        `Мы уже попросили вашего Санту отправить свежий скрин выдачи — как только он загрузит его, код откроется вам сразу! Если скрин задерживается, нажмите кнопку ниже:`,
      buttons: [
        [{ text: '🔑 Напомнить о скрине', action: 'rec_bad_code' }],
        ...MAIN_MENU_BUTTONS,
      ],
    });
    if (!params.skipSantaPrompt) {
      await notifyParticipant({
        participantId: santa.id,
        title: `📦 Перезаказанный подарок для ${freshRec.nick} в ПВЗ!`,
        body:
          `Отправьте свежий сегодняшний скрин выдачи прямо сейчас (с 08:00 до 20:00) — он откроется для ${freshRec.nick} сразу, без ожидания круга.`,
        buttons: [
          [{ text: `🔑 Отправить скрин для ${freshRec.nick}`, action: 'santa_send_code' }],
        ],
      });
    }
    if (!santa.is_test && !freshRec.is_test) {
      void notifyAdminTelegram(
        `📦 Перезаказанный подарок в ПВЗ: ${santa.nick} → ${freshRec.nick} (${mpLabel} · ${shortPvz}). Санте отправлен запрос на свежий скрин — откроется получателю сразу.`,
      ).catch(() => {});
    }
    return {
      ok: true,
      inWave: false,
      mpLabel,
      storageDeadlineDate: effectiveStorageDeadline,
      santaHasOwedEarlyRescue,
    };
  }

  if (freshRec.wave_group_id) {
    const hadVoteBefore = Boolean(freshRec.wave_vote_started_at);
    await evaluateWaveReadiness(freshRec.wave_group_id);
    const afterEval = (await getParticipantRowById(freshRec.id)) ?? freshRec;
    const waveSummary = await buildWaveSummaryForParticipant(afterEval);
    if (!santa.is_test && !freshRec.is_test) {
      try {
        const snap = await buildLiveControlSnapshot(recDistrict, freshRec.wave_group_id);
        const allArrivedNow = snap.waveTotal > 0 && snap.waveArrived === snap.waveTotal;
        void notifyAdminTelegram(
          `📦 Подарок в ПВЗ (${snap.districtShort}): ${santa.nick} → ${freshRec.nick}\n` +
            `• ПВЗ: ${mpLabel} · ${shortPvz}\n` +
            `• ${snap.waveLabel || 'Круг'}: в ПВЗ ${snap.waveArrived} из ${snap.waveTotal}` +
            (allArrivedNow && !hadVoteBefore && afterEval.wave_vote_started_at
              ? ' 🗳 Все в ПВЗ — запущено голосование за день!'
              : '') +
            `\n• По району в ПВЗ+: ${snap.districtArrived}/${snap.districtActive}`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      } catch (err) {
        console.warn('[Admin Control Feed] Arrived notice error:', err);
      }
    }
    if (afterEval.wave_vote_started_at) {
      return {
        ok: true,
        inWave: true,
        voteStarted: true,
        waveArrived: waveSummary?.arrivedCount,
        waveTotal: waveSummary?.totalMembers,
        mpLabel,
        storageDeadlineDate: effectiveStorageDeadline,
        santaHasOwedEarlyRescue,
      };
    }

    if (waveSummary) {
      const waveMembers = (await getParticipantsByWaveGroupId(freshRec.wave_group_id)).filter(
        (m) => !m.is_excluded && !m.is_reserve_santa,
      );
      const notArrived = waveMembers.filter((m) => !isGiftArrivedOrBeyond(m.gift_status));
      const isLastGiftRemaining =
        waveSummary.totalMembers >= 3 && notArrived.length === 1;
      const lastTarget = isLastGiftRemaining ? notArrived[0] : null;
      const lastGiftToken = lastTarget
        ? `wave_last_gift:${freshRec.wave_group_id}:${lastTarget.id}`
        : null;
      const shouldBroadcastLastGift = Boolean(
        lastTarget &&
          lastGiftToken &&
          !parseRemindedMask(lastTarget.wave_reminded_mask).has(lastGiftToken),
      );

      if (shouldBroadcastLastGift && lastTarget && lastGiftToken) {
        await appendWaveRemindedToken(lastTarget.id, lastGiftToken);
      }

      const lastEtaText =
        lastTarget?.gift_status === 'ordered' &&
        lastTarget.order_eta_label &&
        lastTarget.order_eta_label !== 'Пока не точно'
          ? `Ориентировочная дата доставки последнего подарка: ${lastTarget.order_eta_label}.`
          : lastTarget?.gift_status === 'ordered'
            ? 'Дата доставки последнего подарка пока уточняется.'
            : 'Последний подарок ещё оформляется.';

      const freshCirclePng =
        !blocker.blocked
          ? renderAnonymizedWaveCirclePngDataUrl({ meNick: freshRec.nick, wave: waveSummary })
          : null;

      await notifyParticipant({
        participantId: freshRec.id,
        title: isLastGiftRemaining
          ? `📦 Ваш подарок в ПВЗ! В кругу остался последний (${waveSummary.arrivedCount}/${waveSummary.totalMembers})`
          : '📦 Ваш подарок приехал в ПВЗ!',
        body:
          (blocker.blocked
            ? `Подарок уже ждёт вас в ${mpLabel} (${shortPvz}).\n\n` +
              `━━━━━━━━━━━━━━\n` +
              `🔒 ВЫДАЧА ВРЕМЕННО ЗАКРЫТА\n` +
              `Вы ещё не заказали подарок соседу ${blocker.recipientNick || ''}.\n` +
              `Оформите заказ до ${ORDER_DEADLINE_LABEL} и нажмите «Я заказал», иначе выбор дня в вашей волне не откроется.\n` +
              `━━━━━━━━━━━━━━`
            : `Пункт выдачи: ${mpLabel} · ${shortPvz}\n\n` +
              (isLastGiftRemaining
                ? `🎉 В вашей волне уже в ПВЗ ${waveSummary.arrivedCount} из ${waveSummary.totalMembers} подарков — остался всего 1 последний!\n` +
                  `${lastEtaText}\n\n` +
                  `Как только он доедет, бот сразу пришлёт кнопки выбора общего дня выдачи. Заранее ничего делать не нужно!`
                : `📌 Что будет дальше:\n` +
                  `1. В вашей волне выдачи прибыли ${waveSummary.arrivedCount} из ${waveSummary.totalMembers} подарков.` +
                  (waveSummary.latestEtaLabel
                    ? ` Самая поздняя ожидаемая доставка: до ${waveSummary.latestEtaLabel}.`
                    : '') +
                  `\n2. Ждём прибытия оставшихся посылок круга — как только все доедут, бот сразу пришлёт кнопки голосования за общий день выдачи.\n` +
                  `3. Затем утром выбранного дня ваш Санта пришлёт свежий код выдачи сюда (заранее ничего просить и идти в ПВЗ не нужно).`)),
        circleImageDataUrl: freshCirclePng,
        buttons: blocker.blocked
          ? [[{ text: '🛒 Отметить заказ соседу', action: 'santa_target' }]]
          : [
              [{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }],
              ...MAIN_MENU_BUTTONS,
            ],
      });

      if (shouldBroadcastLastGift && lastTarget) {
        const allRowsForWave = await getAllParticipantRows();
        for (const member of waveMembers) {
          if (member.id === freshRec.id) continue;
          const memberSummary = await buildWaveSummaryForParticipant(member, allRowsForWave);
          const memberPng = memberSummary
            ? renderAnonymizedWaveCirclePngDataUrl({ meNick: member.nick, wave: memberSummary })
            : null;
          const isWaitingRecipient = member.id === lastTarget.id;
          await notifyParticipant({
            participantId: member.id,
            title: isWaitingRecipient
              ? `⏳ В вашем круге осталось дождаться только 1 подарок (${waveSummary.arrivedCount}/${waveSummary.totalMembers} в ПВЗ)`
              : `🔥 В круге остался последний подарок (${waveSummary.arrivedCount} из ${waveSummary.totalMembers} в ПВЗ)!`,
            body: isWaitingRecipient
              ? `В вашей волне выдачи почти все подарки уже в ПВЗ (${waveSummary.arrivedCount} из ${waveSummary.totalMembers}). Ждём последний (ваш подарок).\n` +
                `${lastEtaText}\n\n` +
                `Как только он доедет до ПВЗ, откроем выбор общего дня для всей группы!`
              : `В вашей волне выдачи уже ${waveSummary.arrivedCount} из ${waveSummary.totalMembers} подарков в ПВЗ — остался всего 1!\n` +
                `${lastEtaText}\n\n` +
                `Как только он приедет, бот сразу пришлёт кнопки голосования за общий день выдачи.`,
            circleImageDataUrl: memberPng,
            buttons: [
              [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
              [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
            ],
          });
        }

        const lastSanta = await getActiveSantaForRecipient(lastTarget);
        if (lastSanta && lastTarget.gift_status === 'ordered') {
          const lastSantaEtaToken = `last_eta_nudge:${freshRec.wave_group_id}:${lastTarget.id}`;
          const lastSantaMask = parseRemindedMask(lastSanta.wave_reminded_mask);
          const hasEta = Boolean(lastTarget.order_eta_label && lastTarget.order_eta_label !== 'Пока не точно');
          if (!hasEta && !lastSantaMask.has(lastSantaEtaToken)) {
            await appendWaveRemindedToken(lastSanta.id, lastSantaEtaToken);
            await notifyParticipant({
              participantId: lastSanta.id,
              title: `⏳ В круге все ждут только ваш заказ для ${lastTarget.nick}!`,
              body:
                `В вашей волне выдачи в ПВЗ уже ${waveSummary.arrivedCount} из ${waveSummary.totalMembers} подарков — осталась только ваша посылка.\n\n` +
                `Если она уже приехала — нажмите «Подарок приехал в ПВЗ». Если ещё едет — укажите примерную дату доставки, чтобы группа понимала, до какого числа ждать:`,
              buttons: [
                [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
                [{ text: '📅 Уточнить дату доставки', action: 'santa_edit_eta' }],
              ],
            });
          }
        }
      }

      return {
        ok: true,
        inWave: true,
        voteStarted: false,
        waveArrived: waveSummary.arrivedCount,
        waveTotal: waveSummary.totalMembers,
        mpLabel,
        storageDeadlineDate: effectiveStorageDeadline,
        santaHasOwedEarlyRescue,
      };
    }
  }

  if (!santa.is_test && !freshRec.is_test) {
    try {
      const snap = await buildLiveControlSnapshot(recDistrict, null);
      void notifyAdminTelegram(
        `📦 Подарок в ПВЗ (${snap.districtShort}): ${santa.nick} → ${freshRec.nick} (вне круга)\n` +
          `• ПВЗ: ${mpLabel} · ${shortPvz}\n` +
          `• По району в ПВЗ+: ${snap.districtArrived}/${snap.districtActive}`,
        ADMIN_CONTROL_BUTTONS,
      ).catch(() => {});
    } catch (err) {
      console.warn('[Admin Control Feed] Solo arrived notice error:', err);
    }
  }

  const dayOptions = getPickupDayOptions();
  await notifyParticipant({
    participantId: rec.id,
    title: '📦 Ваш подарок приехал в ПВЗ!',
    body: blocker.blocked
      ? `Подарок уже ждёт вас в ПВЗ ${mpLabel} (${shortPvz}).\n\n` +
        `━━━━━━━━━━━━━━\n` +
        `🔒 ВЫДАЧА ВРЕМЕННО ЗАКРЫТА\n` +
        `Вы ещё не заказали подарок соседу ${blocker.recipientNick || ''} (или не нажали «Я заказал»).\n` +
        `Оформите заказ до ${ORDER_DEADLINE_LABEL} и отметьте его в «🎁 Кому я дарю» — сразу после этого откроется выбор дня.\n` +
        `━━━━━━━━━━━━━━`
      : `Пункт выдачи: ${mpLabel} · ${shortPvz}\n\n` +
        `Выберите день, когда пойдёте забирать подарок — утром этого дня ваш Санта пришлёт свежий сегодняшний код выдачи:`,
    buttons: blocker.blocked
      ? [[{ text: '🛒 Отметить заказ соседу', action: 'santa_target' }]]
      : dayOptions.map((opt) => [
          {
            text: `📅 ${opt.label}`,
            action: `rec_day:${opt.offsetDays}`,
          },
        ]),
  });

  return {
    ok: true,
    inWave: false,
    mpLabel,
    storageDeadlineDate: effectiveStorageDeadline,
    santaHasOwedEarlyRescue,
  };
}

export async function processRecipientChooseDay(params: {
  recipientId: string;
  offsetDays: 0 | 1 | 2;
}): Promise<{ ok: boolean; error?: string; dayLabel?: string }> {
  const rec = await getParticipantRowById(params.recipientId);
  if (!rec) return { ok: false, error: 'Участник не найден.' };
  if (rec.is_excluded) {
    return {
      ok: false,
      error:
        'Вы исключены организатором из игры, так как подарок не был заказан вовремя. Получение подарка аннулировано.',
    };
  }

  if (rec.wave_group_id) {
    if (!rec.wave_day1_date || !rec.wave_day2_date) {
      return {
        ok: false,
        error:
          'Вы участвуете в волне выдачи — голосование за общий день откроется автоматически, как только в ПВЗ приедут все подарки вашего круга.',
      };
    }
    const mappedVote: WaveVoteChoice =
      params.offsetDays === 0
        ? 'day1'
        : params.offsetDays === 1
          ? 'day2'
          : rec.wave_day3_date
            ? 'day3'
            : 'day2';
    const res = await processWaveVote({ participantId: rec.id, vote: mappedVote });
    return { ok: res.ok, error: res.error, dayLabel: res.resolvedDate ? formatWaveDayLabel(res.resolvedDate) : undefined };
  }

  const blocker = await getOutgoingMutualBlocker(rec);
  if (blocker.blocked) {
    return {
      ok: false,
      error: `Сначала закажите подарок для соседа ${blocker.recipientNick || ''} на WB/Ozon (до ${ORDER_DEADLINE_LABEL}) и нажмите «Я заказал подарок»! Без вашего заказа получение подарка заблокировано.`,
    };
  }

  const options = getPickupDayOptions();
  const chosen = options.find((o) => o.offsetDays === params.offsetDays) ?? options[0];

  await setRecipientPickupDay({
    recipientId: rec.id,
    targetDate: chosen.dateIso,
    dayLabel: chosen.label,
  });

  const santa = await getActiveSantaForRecipient(rec);
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const pvz = rec.order_pvz_address || 'ПВЗ';

  if (santa) {
    if (chosen.offsetDays === 0) {
      const qrWindow = isQrSubmissionWindowOpen();
      await notifyParticipant({
        participantId: santa.id,
        title: `Получатель ${rec.nick} планирует забрать подарок сегодня!`,
        body: qrWindow.open
          ? `Сосед выбрал день: ${chosen.label} (${mpLabel}, ${pvz}).\n\n` +
            `Откройте приложение ${mpLabel} и отправьте свежий сегодняшний скриншот QR-кода или штрих-кода (приём открыт с 08:00 до 20:00, не используйте вчерашние скриншоты):`
          : `Сосед выбрал день: ${chosen.label} (${mpLabel}, ${pvz}).\n\n` +
            `Приём скриншотов работает с 08:00 до 20:00 (чтобы код не устарел за ночь). В 08:00 откроется отправка, а в 09:00 бот пришлёт напоминание.`,
        buttons: qrWindow.open
          ? [
              [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
              [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
            ]
          : MAIN_MENU_BUTTONS,
      });
    } else {
      await notifyParticipant({
        participantId: santa.id,
        title: `Получатель ${rec.nick} выбрал день: ${chosen.label}`,
        body:
          `Он планирует зайти в ПВЗ (${mpLabel}, ${pvz}) в день: ${chosen.label}.\n\n` +
          `📌 Что делать дальше:\n` +
          `1. Сейчас ничего отправлять и сохранять не нужно — на WB и Ozon коды меняются каждые сутки.\n` +
          `2. Утром нужного дня (с 08:00 до 20:00, напоминание придёт в 09:00) откройте ${mpLabel} и отправьте свежий сегодняшний скриншот.`,
        buttons: MAIN_MENU_BUTTONS,
      });
    }
  }

  if (!rec.is_test && !santa?.is_test) {
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    void notifyAdminTelegram(
      `📅 Выбран день получения (${getDistrictMeta(recDistrict).shortName}): ${rec.nick} → ${chosen.label}\n` +
        `• Санта: ${santa?.nick || '—'} · ${mpLabel}`,
    ).catch(() => {});
  }

  return { ok: true, dayLabel: chosen.label };
}

function toKrasnoyarskIsoDate(utcIso: string): string {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return getKrasnoyarskTodayIso();
  return new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
}

function toKrasnoyarskHour(utcIso: string): number {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return getKrasnoyarskHourMinute().hour;
  return new Date(ms + 7 * 3600_000).getUTCHours();
}

const GRACE_MORNING_DATE_ISO = '2026-12-17';
const GRACE_MORNING_START_HOUR = 5;

export function isCodeTimestampFreshToday(
  utcIso: string | null | undefined,
  todayIso = getKrasnoyarskTodayIso(),
): boolean {
  if (!utcIso) return false;
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) return false;
  const dayIso = toKrasnoyarskIsoDate(utcIso);
  const hr = toKrasnoyarskHour(utcIso);
  const minHour =
    todayIso === GRACE_MORNING_DATE_ISO ? GRACE_MORNING_START_HOUR : QR_WINDOW_START_HOUR;
  return dayIso === todayIso && hr >= minHour && hr < QR_WINDOW_END_HOUR;
}

export function buildQrWindowClosedMessage(hour: number, minute = 0): string {
  const timeStr = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  if (hour < QR_WINDOW_START_HOUR) {
    return (
      `⏳ Сейчас ${timeStr} (по Красноярску) — приём скриншотов открывается в 08:00 и работает до 20:00.\n\n` +
      `Коды на WB и Ozon обновляются каждые сутки, поэтому ночные скриншоты к утру не действуют. Отправьте свежий скриншот после 08:00 (в 09:00 бот ещё раз напомнит).`
    );
  }
  return (
    `🌙 Сейчас ${timeStr} (по Красноярску) — приём скриншотов работает с 08:00 до 20:00.\n\n` +
    `Вечером и ночью скриншоты не принимаются: в 21:00 ПВЗ закрываются, а за ночь код WB/Ozon перестанет действовать. Отправьте свежий скриншот завтра утром с 08:00 (в 09:00 бот пришлёт напоминание).`
  );
}

export function sanitizePickupCodeText(rawCode: string | null | undefined): string | null {
  if (!rawCode) return null;
  const normalized = rawCode.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;

  const lower = normalized.toLowerCase();
  const hasBoilerplate =
    lower.includes('штрихкод') ||
    lower.includes('штрих-код') ||
    lower.includes('qr-код') ||
    lower.includes('товаров') ||
    lower.includes('действует') ||
    lower.includes('покажите') ||
    lower.includes('получения') ||
    lower.includes('wildberries') ||
    lower.includes('ozon') ||
    lower.includes('сотрудник') ||
    lower.includes('пункт') ||
    lower.includes('кассе') ||
    lower.includes('заказа') ||
    lower.includes('http://') ||
    lower.includes('https://');

  if (hasBoilerplate) {
    const match = /\b(\d{4,10}(?:-\d{3,6})?)\b/.exec(normalized);
    return match ? match[1] : null;
  }

  const spaceCount = (normalized.match(/ /g) || []).length;
  if (normalized.length > 24 || spaceCount > 2) {
    return null;
  }

  return normalized;
}

export function buildTicketPickupCardForRecipient(
  member: ParticipantRow,
  overrides?: {
    codeText?: string | null;
    qrImageDataUrl?: string | null;
    extraCaption?: string | null;
  },
): {
  cardImageDataUrl: string;
  caption: string;
  buttons: ButtonRows;
} {
  const recDistrict = normalizeDistrictId(member.district, Number(member.building));
  const mp: MarketplaceType | null =
    member.order_marketplace === 'ozon'
      ? 'ozon'
      : member.order_marketplace === 'wb'
        ? 'wb'
        : null;
  const mpLabel = formatMarketplaceLabel(member.order_marketplace);
  const pvz = member.order_pvz_address || 'ПВЗ по заказу';
  const shortPvz = getShortPvzLabel(pvz, recDistrict);
  const codeText = sanitizePickupCodeText(
    overrides?.codeText !== undefined ? overrides.codeText : member.pickup_code_text,
  );
  const qrImage =
    overrides?.qrImageDataUrl !== undefined
      ? overrides.qrImageDataUrl
      : member.pickup_qr_image;

  const todayIso = getKrasnoyarskTodayIso();
  const dayLabel =
    member.pickup_day_label ||
    (member.wave_agreed_date === todayIso
      ? `Сегодня, ${formatShortRuDate(todayIso)}`
      : formatShortRuDate(todayIso));

  const waveLabel = member.wave_group_id
    ? `${getDistrictMeta(recDistrict).shortName} · ${formatWaveLabelForAdmin(member.wave_group_id)}`
    : getDistrictMeta(recDistrict).shortName;

  const cardImageDataUrl = renderPickupCardPngDataUrl({
    variant: 'ticket',
    recipientNick: member.nick,
    marketplace: mp,
    pvzAddress: shortPvz,
    pickupHours: '09:00–21:00',
    dayLabel,
    codeText,
    qrImageDataUrl: qrImage,
    waveLabel,
    hideQrIfEmpty: true,
  });

  const caption =
    `• ПВЗ: ${mpLabel} · ${shortPvz} (09:00–21:00)\n` +
    (codeText ? `• Код выдачи: ${codeText}\n` : '') +
    `\n💳 Если в ПВЗ скажут «товар не оплачен» — НЕ отказывайтесь! Скажите сотруднику: «Спишите с привязанной карты» (деньги у Санты на карте есть).\n` +
    `⏳ Код действует только сегодня! Если пойдёте в другой день — утром из дома нажмите «Нужен свежий код».\n` +
    `После получения нажмите «✅ Я забрал подарок!»` +
    (overrides?.extraCaption || '');

  const buttons: ButtonRows = [
    [{ text: '✅ Я забрал подарок!', action: 'rec_picked_up' }],
    ...(qrImage ? [[{ text: '📸 Открыть оригинал скрина', action: 'rec_raw_qr' }]] : []),
    [{ text: '🔁 Нужен свежий код (на другой день)', action: 'rec_bad_code' }],
    [{ text: '🔄 Отказ / нужен перезаказ', action: 'rec_reorder_prompt' }],
  ];

  return { cardImageDataUrl, caption, buttons };
}

export async function executeGiftReorder(params: {
  recipientId: string;
  marketplace?: MarketplaceType;
  pvzAddress?: string;
  etaDays?: number;
  etaLabel?: string;
  actor?: 'santa' | 'admin';
}): Promise<{ ok: boolean; error?: string; etaLabel?: string; pvzAddress?: string; marketplace?: MarketplaceType }> {
  const rec = await getParticipantRowById(params.recipientId);
  if (!rec) return { ok: false, error: 'Получатель не найден.' };
  if (rec.is_excluded) return { ok: false, error: 'Участник исключён.' };
  if (rec.gift_status === 'picked_up') {
    return { ok: false, error: 'Подарок уже отмечен как полученный.' };
  }

  const prevMpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const mp: MarketplaceType =
    params.marketplace ||
    (rec.order_marketplace === 'ozon' ? 'ozon' : 'wb');
  const pvzAddress = (params.pvzAddress || rec.order_pvz_address || '').trim();
  if (!pvzAddress) {
    return { ok: false, error: 'Не указан адрес ПВЗ.' };
  }

  const todayIso = getKrasnoyarskTodayIso();
  const safeDays = typeof params.etaDays === 'number' && params.etaDays >= 0 && params.etaDays <= 21
    ? params.etaDays
    : 1;
  const targetDateIso = addDaysToIso(todayIso, safeDays);
  const etaLabel =
    params.etaLabel?.trim() ||
    (safeDays === 1
      ? `Завтра, ${formatShortRuDate(targetDateIso)}`
      : safeDays === 2
        ? `Послезавтра, ${formatShortRuDate(targetDateIso)}`
        : formatShortRuDate(targetDateIso));

  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  const newMpLabel = formatMarketplaceLabel(mp);
  const shortPvz = getShortPvzLabel(pvzAddress, recDistrict);

  await applyGiftReorder({
    recipientId: rec.id,
    marketplace: mp,
    pvzAddress,
    etaLabel,
    etaEndDate: targetDateIso,
  });

  await notifyParticipant({
    participantId: rec.id,
    title: '🔄 Ваш подарок перезаказали!',
    body:
      `Предыдущий заказ (${prevMpLabel}) не удалось получить, но для вас оформляют новый:\n` +
      `• ПВЗ: ${newMpLabel} · ${shortPvz}\n` +
      `• Примерная доставка: ${etaLabel}\n\n` +
      `Спокойно ждите уведомления — как только посылка приедет в ПВЗ, Санта сразу отправит свежий скрин выдачи, и он откроется вам без ожидания круга!`,
    buttons: MAIN_MENU_BUTTONS,
  });

  const santa = await getActiveSantaForRecipient(rec);
  let releasedSantaEarly = false;
  if (
    santa &&
    (santa.early_rescue_state === 'mutual_escrow' ||
      santa.early_rescue_state === 'pledge_required')
  ) {
    await setParticipantEarlyRescueState(santa.id, 'active_owed');
    releasedSantaEarly = true;
  }

  if (params.actor === 'admin' && santa) {
    await notifyParticipant({
      participantId: santa.id,
      title: `🔄 Инструкция по перезаказу для ${rec.nick}`,
      body:
        `Организатор отметил перезаказ подарка для ${rec.nick}:\n` +
        `• ПВЗ: ${newMpLabel} · ${shortPvz}\n` +
        `• Ожидаемая доставка: ${etaLabel}\n\n` +
        `Что нужно сделать:\n` +
        `1. Если новый заказ ещё не оформлен — закажите подарок на указанный ПВЗ (с привязанной картой).\n` +
        `2. Как только посылка приедет в ПВЗ — нажмите кнопку «📦 Подарок приехал в ПВЗ» ниже.\n` +
        `3. Сразу после этого отправьте свежий сегодняшний скрин выдачи — он откроется ${rec.nick} мгновенно, а коды остальных участников круга останутся открытыми.` +
        (releasedSantaEarly
          ? `\n\nВаш собственный подарок теперь можно забрать сразу — не нужно ждать, пока приедет перезаказ для ${rec.nick}!`
          : ''),
      buttons: [
        [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
        [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
      ],
    });
  }

  if (!rec.is_test) {
    const actorLine =
      params.actor === 'admin'
        ? 'Оформлено из админки (инструкция отправлена Санте, уведомление получателю).'
        : 'Оформлено Сантой в боте (уведомление отправлено получателю).';
    void notifyAdminTelegram(
      `🔄 Перезаказ подарка\n` +
        `• Кто перезаказывает (Санта): ${santa?.nick || 'не назначен'}\n` +
        `• Кому (Получатель): ${rec.nick}\n` +
        `• ПВЗ: ${newMpLabel} · ${shortPvz}\n` +
        `• Ожидается: ${etaLabel}\n` +
        (releasedSantaEarly
          ? `• ${santa?.nick} переведён(а) в active_owed — может забрать свой подарок сразу, не дожидаясь перезаказа.\n`
          : '') +
        `• ${actorLine} Остальные коды круга не затронуты.`,
    ).catch(() => {});
  }

  return { ok: true, etaLabel, pvzAddress, marketplace: mp };
}

export async function updateOrderEtaFromAdmin(params: {
  recipientId: string;
  etaLabel: string;
  notifyRecipient?: boolean;
  notifySanta?: boolean;
}): Promise<{
  ok: boolean;
  error?: string;
  etaLabel?: string;
  recipientNotified?: boolean;
  santaNotified?: boolean;
}> {
  const rec = await getParticipantRowById(params.recipientId);
  if (!rec) return { ok: false, error: 'Получатель не найден.' };
  const cleanEta = params.etaLabel.trim().slice(0, 80);
  if (!cleanEta) return { ok: false, error: 'Укажите новую дату доставки.' };

  await updateGiftOrderEtaAndResetNudges(rec.id, cleanEta);

  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const shortPvz = getShortPvzLabel(rec.order_pvz_address || 'ПВЗ', recDistrict);

  let recipientNotified = false;
  if (params.notifyRecipient !== false) {
    const r = await notifyParticipant({
      participantId: rec.id,
      title: '🚚 Обновлён срок доставки вашего подарка',
      body:
        `Ваш Тайный Санта сообщил, что доставка в ПВЗ (${mpLabel} · ${shortPvz}) сдвинулась.\n\n` +
        `• Новая примерная дата прибытия: ${cleanEta}\n\n` +
        `Спокойно ждите уведомления — как только посылка приедет в ПВЗ, мы сразу сообщим!`,
      buttons: MAIN_MENU_BUTTONS,
    });
    recipientNotified = Boolean(r.deliveredTelegram || r.deliveredMax || (r.deliveredPush ?? 0) > 0);
  }

  let santaNotified = false;
  if (params.notifySanta) {
    const santa = await getActiveSantaForRecipient(rec);
    if (santa) {
      const s = await notifyParticipant({
        participantId: santa.id,
        title: `🚚 Обновлён срок доставки для ${rec.nick}`,
        body:
          `Мы отметили новую примерную дату доставки для ${rec.nick} (${mpLabel} · ${shortPvz}): ${cleanEta}.\n\n` +
          `Как только посылка приедет — нажмите «📦 Подарок приехал в ПВЗ» ниже!`,
        buttons: [
          [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
          [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
        ],
      });
      santaNotified = Boolean(s.deliveredTelegram || s.deliveredMax || (s.deliveredPush ?? 0) > 0);
    }
  }

  return { ok: true, etaLabel: cleanEta, recipientNotified, santaNotified };
}

export async function sendQuickAdminNudge(params: {
  participantId: string;
  templateKey: string;
  title: string;
  body: string;
}): Promise<{
  ok: boolean;
  error?: string;
  deliveredTelegram?: boolean;
  deliveredMax?: boolean;
  deliveredPush?: number;
}> {
  const row = await getParticipantRowById(params.participantId);
  if (!row) return { ok: false, error: 'Участник не найден.' };
  const cleanTitle = params.title.trim().slice(0, 140);
  const cleanBody = params.body.trim().slice(0, 1800);
  if (!cleanBody) return { ok: false, error: 'Текст уведомления пуст.' };

  let buttons: ButtonRows = MAIN_MENU_BUTTONS;
  if (
    params.templateKey === 'santa_send_code' ||
    params.templateKey === 'santa_owed_code'
  ) {
    buttons = [
      [{ text: '🔑 Отправить свежий скрин', action: 'santa_send_code' }],
      [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
    ];
  } else if (
    params.templateKey === 'santa_eta_delay' ||
    params.templateKey === 'santa_reorder_remind'
  ) {
    buttons = [
      [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
      [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
    ];
  } else if (params.templateKey === 'santa_phone') {
    buttons = [
      [{ text: '📱 Оставить телефон для связи', action: 'santa_send_emergency_phone' }],
      ...MAIN_MENU_BUTTONS,
    ];
  } else if (params.templateKey === 'rec_pickup_urgent') {
    buttons = [
      [{ text: '✅ Я забрал подарок!', action: 'rec_picked_up' }],
      [{ text: '🔁 Нужен свежий код', action: 'rec_bad_code' }],
    ];
  } else if (params.templateKey === 'rec_mark_picked_up') {
    buttons = [
      [{ text: '✅ Я забрал подарок!', action: 'rec_picked_up' }],
      ...MAIN_MENU_BUTTONS,
    ];
  } else if (params.templateKey === 'rec_pledge') {
    buttons = [
      [{ text: '✅ Обязуюсь выдать код по приезду', action: 'rec_rescue_pledge' }],
    ];
  }

  const res = await notifyParticipant({
    participantId: row.id,
    title: cleanTitle || '📩 Сообщение от организатора',
    body: cleanBody,
    buttons,
  });

  return {
    ok: true,
    deliveredTelegram: res.deliveredTelegram,
    deliveredMax: res.deliveredMax,
    deliveredPush: res.deliveredPush,
  };
}

export async function sendCuddlePromoIfEligible(participantId: string): Promise<boolean> {
  const row = await getParticipantRowById(participantId);
  if (!row || row.is_excluded || row.is_reserve_santa || row.issue_note) return false;
  if (row.gift_status !== 'picked_up') return false;
  if (!row.telegram_chat_id && !row.max_chat_id) return false;

  const mask = parseRemindedMask(row.wave_reminded_mask);
  if (mask.has('cuddle_promo_sent')) return false;
  await appendWaveRemindedToken(row.id, 'cuddle_promo_sent');

  await notifyParticipant({
    participantId: row.id,
    title: '💌 Понравился сюрприз в ПВЗ? Попробуйте Cuddle!',
    body:
      `Рады, что подарок дошёл и всё прошло отлично! Если вам понравилась сама идея неожиданного сюрприза через ПВЗ — загляните в мой второй сервис Cuddle (cuddle.su): «Открытки, которые обнимают» 💛\n\n` +
      `• Напишем тёплую открытку от руки, запечатаем сургучом и отправим через Ozon в любой город РФ — у близкого человека неожиданно появится оплаченный заказ в ПВЗ (можно анонимно)\n` +
      `• По Красноярску доставим курьером на следующий день, или мгновенно в TG/MAX за 5 минут\n` +
      `• Текст составляем по вашим подсказкам о человеке (без шаблонов), цены — от 79 ₽\n\n` +
      `Порадуйте близких или друзей тёплым приветом без повода:`,
    buttons: [
      [{ text: '💌 Посмотреть открытки на cuddle.su', url: 'https://cuddle.su' }],
      ...MAIN_MENU_BUTTONS,
    ],
  });
  return true;
}

export async function processSantaSendCode(params: {
  santaId: string;
  codeText?: string | null;
  qrImage?: string | null;
  byAdmin?: boolean;
}): Promise<{
  ok: boolean;
  error?: string;
  mode?: 'escrow_pending' | 'wave_unlocked' | 'direct_sent';
  submittedCount?: number;
  totalCount?: number;
}> {
  const santa = await getParticipantRowById(params.santaId);
  if (!santa) return { ok: false, error: 'Участник не найден.' };
  if (santa.is_excluded) {
    return {
      ok: false,
      error: 'Вы исключены из игры организатором. По вопросам напишите @mondarink.',
    };
  }

  const rec = await getRecipientForSanta(santa);
  if (!rec) return { ok: false, error: 'Получатель пока не назначен.' };

  const canResendOnIssue = rec.gift_status === 'issue' && Boolean(rec.order_marketplace);
  const recIsEarlyRescue = Boolean(
    rec.early_rescue_state &&
      ['mutual_escrow', 'pledge_required', 'active_owed', 'completed'].includes(rec.early_rescue_state),
  );
  const santaIsMutualOrOwedRescue =
    santa.early_rescue_state === 'mutual_escrow' || santa.early_rescue_state === 'active_owed';
  const allowRescueCodeSend =
    (recIsEarlyRescue || santaIsMutualOrOwedRescue) &&
    (rec.gift_status === 'arrived_pvz' ||
      rec.gift_status === 'pickup_day_chosen' ||
      rec.gift_status === 'code_sent');

  if (
    !params.byAdmin &&
    rec.gift_status !== 'pickup_day_chosen' &&
    rec.gift_status !== 'code_sent' &&
    !canResendOnIssue &&
    !allowRescueCodeSend
  ) {
    return {
      ok: false,
      error:
        rec.gift_status === 'pending' || rec.gift_status === 'issue'
          ? 'Сначала выберите маркетплейс и ПВЗ, когда оформите заказ.'
          : rec.gift_status === 'ordered'
            ? 'Сначала нажмите «Подарок приехал в ПВЗ», когда заказ доедет.'
            : rec.gift_status === 'arrived_pvz'
              ? 'Ждём, пока все подарки волны приедут и будет выбран общий день выдачи.'
              : 'Подарок уже получен.',
    };
  }
  if (params.byAdmin && rec.gift_status === 'picked_up') {
    return { ok: false, error: 'Подарок уже отмечен как полученный.' };
  }

  const qrWindow = isQrSubmissionWindowOpen();
  if (!santa.is_test && !params.byAdmin && !qrWindow.open) {
    return {
      ok: false,
      error: buildQrWindowClosedMessage(qrWindow.hour, qrWindow.minute),
    };
  }

  const todayIso = getKrasnoyarskTodayIso();
  if (
    !allowRescueCodeSend &&
    !rec.fresh_code_requested_at &&
    rec.pickup_target_date &&
    rec.pickup_target_date > todayIso
  ) {
    return {
      ok: false,
      error: `Выдача запланирована на ${rec.pickup_day_label || rec.pickup_target_date}. Код WB/Ozon действует один день, поэтому отправить его нужно будет в день выдачи (приём с 08:00 до 20:00, напоминание придёт в 09:00).`,
    };
  }

  const cleanCode = sanitizePickupCodeText(params.codeText);
  const cleanQr = params.qrImage?.trim() || null;
  if (!cleanQr && !santa.is_test) {
    return {
      ok: false,
      error:
        'Нужен обязательно свежий сегодняшний скриншот QR-кода (WB) или штрих-кода (Ozon) — просто цифры без скриншота не принимаются.',
    };
  }
  if (!cleanCode && !cleanQr) {
    return { ok: false, error: 'Прикрепите свежий скриншот QR-кода (WB) или штрих-кода (Ozon).' };
  }

  const nowIso = new Date().toISOString();

  // Case A: Santa (`santa`) is the rescued recipient submitting their OWN outgoing code during mutual 1-on-1 escrow
  if (santa.early_rescue_state === 'mutual_escrow' && !rec.wave_unlocked_at) {
    await savePendingEscrowCode({
      recipientId: rec.id,
      codeText: cleanCode,
      qrImage: cleanQr,
      submittedAt: nowIso,
    });
    const freshSanta = (await getParticipantRowById(santa.id)) ?? santa;
    const freshRec = (await getParticipantRowById(rec.id)) ?? rec;

    const santaHasFreshCode =
      freshSanta.gift_status === 'code_sent' ||
      (freshSanta.is_test
        ? Boolean(freshSanta.wave_code_submitted_at)
        : isCodeTimestampFreshToday(freshSanta.wave_code_submitted_at, todayIso));

    if (santaHasFreshCode) {
      await releaseSingleRescueMember({ recipientId: freshSanta.id, unlockedAt: nowIso });
      await releaseSingleRescueMember({ recipientId: freshRec.id, unlockedAt: nowIso });
      await setParticipantEarlyRescueState(freshSanta.id, 'completed');

      const santaTicket = buildTicketPickupCardForRecipient(freshSanta, {
        extraCaption: `\n\nВы отправили код для ${freshRec.nick}, а ваш Санта загрузил код для вас — оба подарка открыты одновременно!`,
      });
      await notifyParticipant({
        participantId: freshSanta.id,
        title: '🔓 Взаимный обмен выполнен — ваш срочный подарок открыт!',
        body: santaTicket.caption,
        qrImageDataUrl: santaTicket.cardImageDataUrl,
        buttons: santaTicket.buttons,
      });

      const recTicket = buildTicketPickupCardForRecipient(freshRec);
      await notifyParticipant({
        participantId: freshRec.id,
        title: '🔑 Код выдачи вашего подарка (досрочный обмен)!',
        body: recTicket.caption,
        qrImageDataUrl: recTicket.cardImageDataUrl,
        buttons: recTicket.buttons,
      });

      if (!freshSanta.is_test && !freshRec.is_test) {
        void notifyAdminTelegram(
          `🔓 Взаимное спасение ПВЗ завершено!\n• ${freshSanta.nick} сдал код для ${freshRec.nick} — оба подарка открыты без риска обмана.`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      }
      return { ok: true, mode: 'direct_sent' };
    }

    const santaOfRescued = await getActiveSantaForRecipient(freshSanta);
    if (santaOfRescued) {
      await notifyParticipant({
        participantId: santaOfRescued.id,
        title: `⚡ ${freshSanta.nick} уже сдал код — отправьте код для него!`,
        body:
          `${freshSanta.nick} уже загрузил свой код для ${freshRec.nick}. Чтобы срочный подарок для ${freshSanta.nick} не уехал обратно из ПВЗ, отправьте свежий сегодняшний скриншот QR-кода / штрих-кода кнопкой ниже:`,
        buttons: [[{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }]],
      });
    }
    return { ok: true, mode: 'escrow_pending', submittedCount: 1, totalCount: 2 };
  }

  // Case B: Recipient (`rec`) is under early PVZ rescue and not yet released
  if (recIsEarlyRescue && !rec.wave_unlocked_at && rec.gift_status !== 'code_sent') {
    if (rec.early_rescue_state === 'mutual_escrow') {
      await savePendingEscrowCode({
        recipientId: rec.id,
        codeText: cleanCode,
        qrImage: cleanQr,
        submittedAt: nowIso,
      });
      const recOutgoing = rec.assigned_recipient_id
        ? await getParticipantRowById(rec.assigned_recipient_id)
        : null;
      const recOutgoingSubmitted = Boolean(
        recOutgoing &&
          (recOutgoing.gift_status === 'code_sent' ||
            recOutgoing.gift_status === 'picked_up' ||
            (recOutgoing.is_test
              ? Boolean(recOutgoing.wave_code_submitted_at)
              : isCodeTimestampFreshToday(recOutgoing.wave_code_submitted_at, todayIso))),
      );

      if (recOutgoing && recOutgoingSubmitted) {
        await releaseSingleRescueMember({ recipientId: rec.id, unlockedAt: nowIso });
        if (!recOutgoing.wave_unlocked_at && recOutgoing.gift_status !== 'code_sent' && recOutgoing.gift_status !== 'picked_up') {
          await releaseSingleRescueMember({ recipientId: recOutgoing.id, unlockedAt: nowIso });
          const outTicket = buildTicketPickupCardForRecipient(recOutgoing);
          await notifyParticipant({
            participantId: recOutgoing.id,
            title: '🔑 Код выдачи вашего подарка!',
            body: outTicket.caption,
            qrImageDataUrl: outTicket.cardImageDataUrl,
            buttons: outTicket.buttons,
          });
        }
        await setParticipantEarlyRescueState(rec.id, 'completed');
        const recTicket = buildTicketPickupCardForRecipient(rec, {
          codeText: cleanCode,
          qrImageDataUrl: cleanQr,
          extraCaption: `\n\nВы уже отправили код для ${recOutgoing.nick}, а ваш Санта загрузил код для вас — забирайте подарок!`,
        });
        await notifyParticipant({
          participantId: rec.id,
          title: '🔓 Взаимный обмен — ваш срочный подарок открыт!',
          body: recTicket.caption,
          qrImageDataUrl: recTicket.cardImageDataUrl,
          buttons: recTicket.buttons,
        });
        return { ok: true, mode: 'direct_sent' };
      }

      await notifyParticipant({
        participantId: rec.id,
        title: `🔐 Ваш Санта уже загрузил код от вашего срочного подарка!`,
        body:
          `Срок хранения вашего подарка скоро закончится, и ваш Санта уже сдал код.\n\n` +
          `🛡️ Правило честного обмена: ваш подарок для ${recOutgoing?.nick || 'соседа'} тоже уже лежит в ПВЗ — отправьте свежий сегодняшний скриншот QR-кода / штрих-кода для ${recOutgoing?.nick || 'него'}, и сразу после этого оба подарка откроются одновременно!`,
        buttons: [
          [{ text: `🔑 Отправить код для ${recOutgoing?.nick || 'соседа'}`, action: 'santa_send_code' }],
        ],
      });
      return { ok: true, mode: 'escrow_pending', submittedCount: 1, totalCount: 2 };
    }

    if (rec.early_rescue_state === 'pledge_required') {
      const daysLeft = getDaysLeftUntilKrasnoyarskDate(getEffectivePvzDeadlineDate(rec));
      const { hour: krHour } = getKrasnoyarskHourMinute();
      const shouldWaitForPledge =
        daysLeft !== null && (daysLeft > 2 || (daysLeft > 0 && krHour < 12));
      if (shouldWaitForPledge) {
        await savePendingEscrowCode({
          recipientId: rec.id,
          codeText: cleanCode,
          qrImage: cleanQr,
          submittedAt: nowIso,
        });
        await notifyParticipant({
          participantId: rec.id,
          title: '🔐 Код вашего срочного подарка уже загружен — подтвердите обязательство!',
          body:
            `Срок хранения вашего подарка в ПВЗ скоро закончится, и ваш Санта уже отправил код.\n\n` +
            `Нажмите кнопку ниже, чтобы подтвердить, что обязательно выдадите код вашему получателю, как только его заказ доедет — сразу после нажатия ваш код откроется (иначе при сроке ≤2 дн. он откроется автоматически в 12:00 с контролем обязательства).`,
          buttons: [
            [{ text: '✅ Обязуюсь выдать код по приезду', action: 'rec_rescue_pledge' }],
          ],
        });
        return { ok: true, mode: 'escrow_pending', submittedCount: 1, totalCount: 2 };
      }
      // Deadline / 12:00 safety net: release immediately with active_owed flag
      await setParticipantEarlyRescueState(rec.id, 'active_owed');
    }

    await releaseSingleRescueMember({ recipientId: rec.id, unlockedAt: nowIso });
    await clearFreshCodeRequestedAndSave({
      recipientId: rec.id,
      codeText: cleanCode,
      qrImage: cleanQr,
    });
    const rescueTicket = buildTicketPickupCardForRecipient(rec, {
      codeText: cleanCode,
      qrImageDataUrl: cleanQr,
      extraCaption: '\n\n(Открыт досрочно вне группы, чтобы посылка не уехала обратно; не забудьте потом выдать код вашему получателю!)',
    });
    await notifyParticipant({
      participantId: rec.id,
      title: '🚨 Досрочная выдача: срочно заберите подарок из ПВЗ!',
      body: rescueTicket.caption,
      qrImageDataUrl: rescueTicket.cardImageDataUrl,
      buttons: rescueTicket.buttons,
    });
    if (!santa.is_test && !rec.is_test) {
      void notifyAdminTelegram(
        `🚨 Досрочная выдача ПВЗ: ${santa.nick} → ${rec.nick}\n• Код открыт вне волны (статус защиты: ${rec.early_rescue_state}).`,
        ADMIN_CONTROL_BUTTONS,
      ).catch(() => {});
    }
    return { ok: true, mode: 'direct_sent' };
  }

  // Case C: Reordered gift -> open new code immediately without re-locking or affecting anyone else in the wave
  if (rec.reordered_at && !rec.wave_unlocked_at && rec.gift_status !== 'code_sent') {
    await releaseSingleRescueMember({ recipientId: rec.id, unlockedAt: nowIso });
    await clearFreshCodeRequestedAndSave({
      recipientId: rec.id,
      codeText: cleanCode,
      qrImage: cleanQr,
    });
    const reorderTicket = buildTicketPickupCardForRecipient(rec, {
      codeText: cleanCode,
      qrImageDataUrl: cleanQr,
      extraCaption: '\n\n(Новый код для перезаказанного подарка — остальные участники круга не затронуты!)',
    });
    await notifyParticipant({
      participantId: rec.id,
      title: '🔑 Новый код выдачи перезаказанного подарка!',
      body: reorderTicket.caption,
      qrImageDataUrl: reorderTicket.cardImageDataUrl,
      buttons: reorderTicket.buttons,
    });
    if (!santa.is_test && !rec.is_test) {
      void notifyAdminTelegram(
        `🔓 Код по перезаказу открыт: ${santa.nick} → ${rec.nick}.`,
      ).catch(() => {});
    }
    return { ok: true, mode: 'direct_sent' };
  }

  const waveMembers = rec.wave_group_id
    ? (await getParticipantsByWaveGroupId(rec.wave_group_id)).filter(
        (m) => !m.is_excluded && !m.is_reserve_santa,
      )
    : [];

  // Escrow flow if recipient is in an active wave that has not yet unlocked simultaneously
  if (rec.wave_group_id && waveMembers.length >= 2 && !rec.wave_unlocked_at) {
    // Before counting escrow submissions, wipe any stale yesterday/night codes from non-test wave members
    if (!santa.is_test) {
      for (const m of waveMembers) {
        if (m.id === rec.id) continue;
        if (m.gift_status === 'picked_up' || m.gift_status === 'code_sent') continue;
        const hasAnySavedCode = Boolean(
          m.wave_code_submitted_at || m.pickup_qr_image || m.pickup_code_text,
        );
        if (hasAnySavedCode && !isCodeTimestampFreshToday(m.wave_code_submitted_at, todayIso)) {
          await wipeStalePendingEscrowCode({ recipientId: m.id });
        }
      }
    }

    const alreadyUnlockedIds = new Set(
      waveMembers
        .filter((m) => Boolean(m.wave_unlocked_at) || m.gift_status === 'code_sent' || m.gift_status === 'picked_up')
        .map((m) => m.id),
    );
    await savePendingEscrowCode({
      recipientId: rec.id,
      codeText: cleanCode,
      qrImage: cleanQr,
      submittedAt: nowIso,
    });

    const refreshedMembers = (await getParticipantsByWaveGroupId(rec.wave_group_id)).filter(
      (m) => !m.is_excluded && !m.is_reserve_santa,
    );
    const totalCount = refreshedMembers.length;
    const submittedCount = refreshedMembers.filter(hasParticipantCodeSubmitted).length;

    if (submittedCount < totalCount) {
      const earlyReleased = await releaseReadyEarlyRescueMembers(rec.wave_group_id);
      if (earlyReleased > 0) {
        const refreshedRec = await getParticipantRowById(rec.id);
        if (refreshedRec?.wave_unlocked_at || refreshedRec?.gift_status === 'code_sent') {
          return { ok: true, mode: 'direct_sent' };
        }
      }
      // Progress notice to Santas of this wave's remaining recipients (even if cross-wave spliced) without revealing any code
      const allActive = (await getAllParticipantRows()).filter(
        (r) => !r.is_excluded && !r.is_reserve_santa,
      );
      const santaByRecId = new Map<string, ParticipantRow>();
      for (const s of allActive) {
        if (s.assigned_recipient_id) santaByRecId.set(s.assigned_recipient_id, s);
      }
      for (const targetRec of refreshedMembers) {
        if (hasParticipantCodeSubmitted(targetRec)) continue;
        const pendingSanta = santaByRecId.get(targetRec.id);
        if (!pendingSanta || pendingSanta.id === santa.id) continue;
        await notifyParticipant({
          participantId: pendingSanta.id,
          title: `🔐 В вашей группе уже сдано кодов: ${submittedCount} из ${totalCount}`,
          body:
            `Один из соседей уже загрузил свой код выдачи.\n\n` +
            `Отправьте свежий сегодняшний скриншот QR-кода или штрих-кода для ${targetRec.nick} (приём открыт с 08:00 до 20:00). Как только коды сдадут все ${totalCount} участников, подарки откроются одновременно!`,
          buttons: [
            [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
            [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
          ],
        });
      }
      if (!santa.is_test && !rec.is_test) {
        const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
        void notifyAdminTelegram(
          `🔐 Код в сейфе (${formatWaveLabelForAdmin(rec.wave_group_id)}, ${getDistrictMeta(recDistrict).shortName}): ${santa.nick} → ${rec.nick}\n` +
            `• Сдано кодов в кругу: ${submittedCount} из ${totalCount}`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      }
      return { ok: true, mode: 'escrow_pending', submittedCount, totalCount };
    }

    // All members submitted -> UNLOCK SIMULTANEOUSLY!
    await unlockWaveMembers({
      memberIds: refreshedMembers.map((m) => m.id),
      unlockedAt: nowIso,
    });

    const unlockedMembers = (await getParticipantsByWaveGroupId(rec.wave_group_id)).filter(
      (m) => !m.is_excluded && !m.is_reserve_santa,
    );
    for (const member of unlockedMembers) {
      if (member.gift_status === 'picked_up' || alreadyUnlockedIds.has(member.id)) continue;
      const votedDate =
        member.wave_vote === 'day1'
          ? member.wave_day1_date
          : member.wave_vote === 'day2'
            ? member.wave_day2_date
            : member.wave_vote === 'day3'
              ? member.wave_day3_date
              : null;
      const minorityNote =
        votedDate && member.wave_agreed_date && votedDate > member.wave_agreed_date
          ? `\n\nЕсли сегодня пойти в ПВЗ не получится — ничего страшного: утром в выбранный вами день (${formatWaveDayLabel(votedDate)}) спокойно из дома нажмите «Нужен свежий код».`
          : '';

      const ticket = buildTicketPickupCardForRecipient(member, {
        extraCaption: minorityNote || null,
      });

      await notifyParticipant({
        participantId: member.id,
        title: '🎉 Все участники группы сдали коды — сегодня можно за подарком!',
        body: ticket.caption,
        qrImageDataUrl: ticket.cardImageDataUrl,
        buttons: ticket.buttons,
      });
    }

    if (!santa.is_test && !rec.is_test) {
      const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
      void notifyAdminTelegram(
        `🔓 КРУГ ОТКРЫТ! ${formatWaveLabelForAdmin(rec.wave_group_id)} (${getDistrictMeta(recDistrict).shortName})\n` +
          `• ${santa.nick} сдал последний код (${submittedCount}/${totalCount}) — коды открыты всем одновременно!`,
        ADMIN_CONTROL_BUTTONS,
      ).catch(() => {});
    }

    return { ok: true, mode: 'wave_unlocked', submittedCount, totalCount };
  }

  // Direct / fresh code send (post-unlock or non-wave participant)
  await clearFreshCodeRequestedAndSave({
    recipientId: rec.id,
    codeText: cleanCode,
    qrImage: cleanQr,
  });

  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const pvz = rec.order_pvz_address || 'ПВЗ по заказу';
  const freshTicket = buildTicketPickupCardForRecipient(rec, {
    codeText: cleanCode,
    qrImageDataUrl: cleanQr,
  });

  await notifyParticipant({
    participantId: rec.id,
    title: '🔑 Свежий код выдачи вашего подарка!',
    body: freshTicket.caption,
    qrImageDataUrl: freshTicket.cardImageDataUrl,
    buttons: freshTicket.buttons,
  });

  if (!santa.is_test && !rec.is_test) {
    void notifyAdminTelegram(
      `🔑 Код передан (${getDistrictMeta(recDistrict).shortName}): ${santa.nick} → ${rec.nick}\n` +
        `• ПВЗ: ${mpLabel} · ${getShortPvzLabel(pvz, recDistrict)}`,
    ).catch(() => {});
  }

  return { ok: true, mode: 'direct_sent' };
}

const SVETLY_PICKUP_CHAT_INVITE =
  '\n\n🎄 Делитесь новогодним настроением! Загляните в наш общий чат микрорайона «Светлый» и напишите пару слов соседям (можно с фото), что именно попалось и что понравилось — вашему Тайному Санте и всему двору будет очень приятно! ✨';

export async function processConfirmPickedUp(params: {
  actorId: string;
  mode: 'recipient' | 'santa';
}): Promise<{ ok: boolean; error?: string }> {
  const actor = await getParticipantRowById(params.actorId);
  if (!actor) return { ok: false, error: 'Участник не найден.' };
  if (actor.is_excluded) {
    return {
      ok: false,
      error: 'Вы исключены из игры организатором. Напишите @mondarink.',
    };
  }

  if (params.mode === 'recipient') {
    if (actor.gift_status === 'picked_up') {
      return { ok: true };
    }
    if (actor.gift_status !== 'code_sent' && !actor.wave_unlocked_at) {
      return {
        ok: false,
        error: 'Подтвердить получение можно только после того, как откроется код выдачи подарка.',
      };
    }
    const blocker = await getOutgoingMutualBlocker(actor);
    if (blocker.blocked) {
      return {
        ok: false,
        error: `Сначала закажите подарок для соседа ${blocker.recipientNick || ''} и нажмите «Я заказал подарок».`,
      };
    }
    await markGiftPickedUp(actor.id);
    const santa = await getActiveSantaForRecipient(actor);
    if (santa) {
      await notifyParticipant({
        participantId: santa.id,
        title: `🎉 ${actor.nick} забрал ваш подарок!`,
        body: 'Получатель подтвердил получение подарка. Спасибо за участие в «Тайном Санте»!',
        buttons: MAIN_MENU_BUTTONS,
      });
    }
    if (!actor.is_test && !santa?.is_test) {
      try {
        const actorDistrict = normalizeDistrictId(actor.district, Number(actor.building));
        const snap = await buildLiveControlSnapshot(actorDistrict, actor.wave_group_id);
        const waveLine =
          snap.waveLabel && snap.waveTotal > 0
            ? `\n• ${snap.waveLabel}: забрали ${snap.wavePickedUp} из ${snap.waveTotal}` +
              (snap.wavePickedUp === snap.waveTotal ? ' 🏆 Весь круг получил подарки!' : '')
            : '';
        void notifyAdminTelegram(
          `🎉 ПОДАРОК ПОЛУЧЕН (${snap.districtShort})!\n` +
            `• ${actor.nick} забрал(а) подарок от ${santa?.nick || 'Тайного Санты'} (подтвердил получатель)` +
            waveLine +
            `\n• По району: ${snap.districtPickedUp}/${snap.districtActive} | Всего: ${snap.totalPickedUp}/${snap.totalActive}`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      } catch (err) {
        console.warn('[Admin Control Feed] Picked up notice error:', err);
      }
    }
    return { ok: true };
  }

  const rec = await getRecipientForSanta(actor);
  if (!rec) return { ok: false, error: 'Получатель не найден.' };
  if (rec.gift_status === 'picked_up') {
    return { ok: true };
  }
  if (rec.gift_status !== 'code_sent' && !rec.wave_unlocked_at) {
    return {
      ok: false,
      error: 'Отметить заказ забранным можно только после открытия кода выдачи получателю.',
    };
  }
  await markGiftPickedUp(rec.id);
  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  await notifyParticipant({
    participantId: rec.id,
    title: 'Подарок отмечен как полученный 🎉',
    body:
      'Ваш Тайный Санта отметил в приложении WB/Ozon, что подарок уже получен. С наступающим Новым годом!' +
      (recDistrict === 'svetly' ? SVETLY_PICKUP_CHAT_INVITE : ''),
    buttons: [
      [{ text: '💌 Передать спасибо Санте', action: 'rec_thanks' }],
      ...MAIN_MENU_BUTTONS,
    ],
  });
  if (!actor.is_test && !rec.is_test) {
    try {
      const snap = await buildLiveControlSnapshot(recDistrict, rec.wave_group_id);
      const waveLine =
        snap.waveLabel && snap.waveTotal > 0
          ? `\n• ${snap.waveLabel}: забрали ${snap.wavePickedUp} из ${snap.waveTotal}` +
            (snap.wavePickedUp === snap.waveTotal ? ' 🏆 Весь круг получил подарки!' : '')
          : '';
      void notifyAdminTelegram(
        `🎉 ПОДАРОК ПОЛУЧЕН (${snap.districtShort})!\n` +
          `• ${rec.nick} забрал(а) подарок от ${actor.nick} (отметил Санта)` +
          waveLine +
          `\n• По району: ${snap.districtPickedUp}/${snap.districtActive} | Всего: ${snap.totalPickedUp}/${snap.totalActive}`,
        ADMIN_CONTROL_BUTTONS,
      ).catch(() => {});
    } catch (err) {
      console.warn('[Admin Control Feed] Santa picked up notice error:', err);
    }
  }
  return { ok: true };
}

export async function processRecipientThankYou(params: {
  recipientId: string;
  messageText: string;
}): Promise<{ ok: boolean; error?: string }> {
  const rec = await getParticipantRowById(params.recipientId);
  if (!rec) return { ok: false, error: 'Участник не найден.' };
  if (rec.is_excluded) {
    return { ok: false, error: 'Ваше участие аннулировано организатором.' };
  }
  if (rec.gift_status !== 'picked_up') {
    return { ok: false, error: 'Сначала подтвердите, что получили подарок.' };
  }
  const mask = parseRemindedMask(rec.wave_reminded_mask);
  if (mask.has('santa_thanks_sent')) {
    return { ok: false, error: 'Вы уже отправили тёплое спасибо своему Тайному Санте!' };
  }
  const cleanText = params.messageText.replace(/\s+/g, ' ').trim().slice(0, 400);
  if (cleanText.length < 3) {
    return { ok: false, error: 'Напишите хотя бы пару слов (от 3 символов).' };
  }

  await appendWaveRemindedToken(rec.id, 'santa_thanks_sent');
  const recHouse = getHouseName(Number(rec.building));
  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  const districtShort = getDistrictMeta(recDistrict).shortName;
  const santa = await getActiveSantaForRecipient(rec);

  if (santa) {
    await notifyParticipant({
      participantId: santa.id,
      title: `💌 Тёплое спасибо от ${rec.nick}!`,
      body:
        `Ваш получатель ${rec.nick} (${recHouse}) забрал(а) подарок и передаёт вам:\n\n` +
        `«${cleanText}»\n\n` +
        `Спасибо, что подарили новогоднее настроение! 🎄`,
      buttons: MAIN_MENU_BUTTONS,
    });
  }

  if (!rec.is_test && !santa?.is_test) {
    void notifyAdminTelegram(
      `💌 СПАСИБО САНТЕ (${districtShort})!\n` +
        `• От кого: ${rec.nick} (${recHouse})\n` +
        `• Кому (Санта): ${santa?.nick || '—'}\n` +
        `• Сообщение: «${cleanText}»`,
      ADMIN_CONTROL_BUTTONS,
    ).catch(() => {});
  }

  if (!rec.is_test && !rec.issue_note) {
    setTimeout(() => {
      void sendCuddlePromoIfEligible(rec.id).catch((err) => {
        console.warn('[Cuddle promo] Delayed send error:', err);
      });
    }, 2500);
  }

  return { ok: true };
}

export async function processRecipientBadCode(
  recipientId: string,
  options?: { byAdmin?: boolean; silentAuto?: boolean },
): Promise<{ ok: boolean; error?: string }> {
  const rec = await getParticipantRowById(recipientId);
  if (!rec) return { ok: false, error: 'Участник не найден.' };
  if (rec.is_excluded) {
    return {
      ok: false,
      error: 'Вы исключены из игры организатором. Напишите @mondarink.',
    };
  }
  if (!options?.byAdmin) {
    const blocker = await getOutgoingMutualBlocker(rec);
    if (blocker.blocked) {
      return {
        ok: false,
        error: `Сначала закажите подарок для соседа ${blocker.recipientNick || ''} и нажмите «Я заказал подарок».`,
      };
    }
  }

  const nowIso = new Date().toISOString();
  await markFreshCodeRequested(rec.id, nowIso);
  const santa = await getActiveSantaForRecipient(rec);
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const pvz = rec.order_pvz_address || 'ПВЗ';

  if (santa) {
    await notifyParticipant({
      participantId: santa.id,
      title: options?.silentAuto
        ? `☀️ Доброе утро! Для ${rec.nick} нужен свежий скриншот QR`
        : `🔄 Сосед ${rec.nick} собирается в ПВЗ — нужен свежий код`,
      body: options?.silentAuto
        ? `Вчерашний код выдачи для ${rec.nick} (${mpLabel}, ${pvz}) уже не действует и был удалён.\n\n` +
          `• Если в приложении ${mpLabel} посылка ещё ждёт в ПВЗ — отправьте свежий сегодняшний скриншот QR-кода / штрих-кода (принимаем с 08:00 до 20:00).\n` +
          `• Если в приложении ${mpLabel} заказ уже выдан — нажмите «📦 ${rec.nick} уже забрал(а) заказ».`
        : `Получатель ${rec.nick} запросил свежий код из дома перед походом в ПВЗ (${mpLabel}, ${pvz}).\n\n` +
          `Откройте приложение ${mpLabel} и отправьте свежий сегодняшний скриншот QR-кода или штрих-кода (принимаем с 08:00 до 20:00):`,
      buttons: [
        [{ text: `🔑 Отправить свежий код для ${rec.nick}`, action: 'santa_send_code' }],
        [{ text: `📦 ${rec.nick} уже забрал(а) заказ`, action: 'santa_confirm_picked' }],
      ],
    });
  }

  if (!rec.is_test && !santa?.is_test && !options?.silentAuto) {
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    void notifyAdminTelegram(
      `🔄 Запрос свежего кода (${getDistrictMeta(recDistrict).shortName}): ${rec.nick} ждёт новый код от ${santa?.nick || '—'} (${mpLabel} · ${pvz})`,
    ).catch(() => {});
  }

  return { ok: true };
}

export async function runWaveSchedulerTick(options?: {
  simulatePhase?:
    | 'tick_vote6h'
    | 'tick_vote12h'
    | 'tick_0900'
    | 'tick_1200'
    | 'tick_1330'
    | 'tick_1405'
    | 'tick_1700'
    | 'tick_1930_nudge'
    | 'tick_2130'
    | 'tick_2200'
    | 'tick_1930'
    | 'tick_4d'
    | 'tick_eta_overdue'
    | 'tick_fresh2h';
  onlyTest?: boolean;
  targetWaveId?: string;
}): Promise<{ actionsTriggered: number; summary: string[] }> {
  const allRows = await getAllParticipantRows();
  const activeRows = allRows.filter((r) => {
    if (r.is_excluded || r.is_reserve_santa) return false;
    if (options?.onlyTest !== undefined && Boolean(r.is_test) !== options.onlyTest) return false;
    if (options?.targetWaveId && r.wave_group_id !== options.targetWaveId) return false;
    return true;
  });

  const byId = new Map(allRows.map((r) => [r.id, r]));
  const todayIso = getKrasnoyarskTodayIso();
  const todayLabel = formatWaveDayLabel(todayIso);
  const { hour, minute } = getKrasnoyarskHourMinute();
  const nowMs = Date.now();
  const sim = options?.simulatePhase;
  let actionsTriggered = 0;
  const summary: string[] = [];

  // 0. Automatic cleanup of stale (yesterday or nighttime <08:00 / >=20:00) QR screenshots & codes
  let staleCleanupRan = false;
  if (!sim) {
    const initialWaves = new Map<string, ParticipantRow[]>();
    const initialSantaByRec = new Map<string, ParticipantRow>();
    for (const r of allRows) {
      if (!r.is_excluded && !r.is_reserve_santa && r.assigned_recipient_id) {
        initialSantaByRec.set(r.assigned_recipient_id, r);
      }
    }
    for (const r of activeRows) {
      if (!r.wave_group_id) continue;
      const list = initialWaves.get(r.wave_group_id) ?? [];
      list.push(r);
      initialWaves.set(r.wave_group_id, list);
    }

    // 0a. Reset waves that unlocked yesterday or overnight (no picked_up and no fresh today code)
    for (const [waveId, members] of initialWaves.entries()) {
      if (members.length < 2) continue;
      const anyPickedUp = members.some((m) => m.gift_status === 'picked_up');
      if (anyPickedUp) continue;
      const anyUnlockedOrSent = members.some(
        (m) => Boolean(m.wave_unlocked_at) || m.gift_status === 'code_sent',
      );
      if (!anyUnlockedOrSent) continue;

      const hasAnyFreshToday = members.some((m) =>
        isCodeTimestampFreshToday(m.code_sent_at || m.wave_code_submitted_at || m.wave_unlocked_at, todayIso),
      );
      if (hasAnyFreshToday) continue;

      const memberIdsToReset = members.map((m) => m.id);
      await resetNightUnlockedWaveToToday({
        memberIds: memberIdsToReset,
        todayIso,
        todayLabel,
      });
      staleCleanupRan = true;
      actionsTriggered += 1;
      summary.push(`Очищен ночной/вчерашний круг ${waveId} — коды сброшены на ${todayLabel}`);
      console.log(`[Stale QR Cleanup] Reset night/yesterday unlocked wave ${waveId} (${memberIdsToReset.length} members)`);
    }

    // 0b. Clear stale pending escrow codes (from yesterday or <08:00 / >=20:00) on individual recipients
    const postWaveResetRows = staleCleanupRan ? await getAllParticipantRows() : allRows;
    const postWaveActive = postWaveResetRows.filter((r) => {
      if (r.is_excluded || r.is_reserve_santa) return false;
      if (options?.onlyTest !== undefined && Boolean(r.is_test) !== options.onlyTest) return false;
      if (options?.targetWaveId && r.wave_group_id !== options.targetWaveId) return false;
      return true;
    });

    for (const r of postWaveActive) {
      if (r.gift_status === 'picked_up') continue;

      if (r.gift_status === 'code_sent') {
        const sentIso = r.code_sent_at || r.wave_code_submitted_at || r.wave_unlocked_at || '';
        const isYesterdayOrNight = !sentIso || !isCodeTimestampFreshToday(sentIso, todayIso);
        if (isYesterdayOrNight) {
          await wipeExpiredCodesAtNight([r.id]);
          staleCleanupRan = true;
          summary.push(`Удалён вчерашний/ночной QR у ${r.nick}`);
        }
        continue;
      }

      if (!r.wave_unlocked_at) {
        const hasAnyCodeData = Boolean(
          r.wave_code_submitted_at || r.pickup_qr_image || r.pickup_code_text,
        );
        if (hasAnyCodeData && !isCodeTimestampFreshToday(r.wave_code_submitted_at, todayIso)) {
          const pastDate = Boolean(
            (r.wave_agreed_date && r.wave_agreed_date < todayIso) ||
              (r.pickup_target_date && r.pickup_target_date < todayIso),
          );
          await wipeStalePendingEscrowCode({
            recipientId: r.id,
            advanceToDate: pastDate ? todayIso : null,
            advanceToLabel: pastDate ? todayLabel : null,
          });
          staleCleanupRan = true;
          summary.push(`Удалён ночной/вчерашний скриншот в сейфе для ${r.nick}`);

          // If daytime 09:00–19:59 and the 09:00 reminder token was already marked earlier today, notify Santa once
          if (hour >= 9 && hour < QR_WINDOW_END_HOUR) {
            const santaForRec = r.covered_by_reserve_id
              ? postWaveResetRows.find((x) => x.id === r.covered_by_reserve_id)
              : initialSantaByRec.get(r.id);
            if (santaForRec) {
              const mask = parseRemindedMask(santaForRec.wave_reminded_mask);
              const staleToken = `stale_escrow_cleared:${todayIso}:${r.id}`;
              if (mask.has(`day0900:${todayIso}`) && !mask.has(staleToken)) {
                await appendWaveRemindedToken(santaForRec.id, staleToken);
                const mpLabel = formatMarketplaceLabel(r.order_marketplace);
                const pvz = r.order_pvz_address || 'ПВЗ';
                await notifyParticipant({
                  participantId: santaForRec.id,
                  title: `☀️ Нужен свежий сегодняшний скриншот QR для ${r.nick}`,
                  body:
                    `Ваш предыдущий скриншот для ${r.nick} (${mpLabel}, ${pvz}) был отправлен вчера или ночью, поэтому к утру он уже не действует и был удалён.\n\n` +
                    `Пожалуйста, откройте ${mpLabel} прямо сейчас и отправьте свежий сегодняшний скриншот (приём открыт с 08:00 до 20:00):`,
                  buttons: [[{ text: '🔑 Отправить свежий код', action: 'santa_send_code' }]],
                });
                actionsTriggered += 1;
              }
            }
          }
        }
      }
    }
  }

  // Group active wave members by wave_group_id (using fresh data if cleanup ran)
  const postCleanupRows = staleCleanupRan ? await getAllParticipantRows() : allRows;
  const postCleanupActive = staleCleanupRan
    ? postCleanupRows.filter((r) => {
        if (r.is_excluded || r.is_reserve_santa) return false;
        if (options?.onlyTest !== undefined && Boolean(r.is_test) !== options.onlyTest) return false;
        if (options?.targetWaveId && r.wave_group_id !== options.targetWaveId) return false;
        return true;
      })
    : activeRows;

  const waveGroups = new Map<string, ParticipantRow[]>();
  for (const r of postCleanupActive) {
    if (!r.wave_group_id) continue;
    const list = waveGroups.get(r.wave_group_id) ?? [];
    list.push(r);
    waveGroups.set(r.wave_group_id, list);
  }

  // 1. Vote timeouts (6h nudge & 12h auto-any)
  for (const [waveId, members] of waveGroups.entries()) {
    if (members.length < 2) continue;
    const voteStartedAt = members.find((m) => m.wave_vote_started_at)?.wave_vote_started_at;
    const agreed = members.find((m) => m.wave_agreed_date)?.wave_agreed_date;
    const day1 = members.find((m) => m.wave_day1_date)?.wave_day1_date;
    const day2 = members.find((m) => m.wave_day2_date)?.wave_day2_date;
    const day3 = members.find((m) => m.wave_day3_date)?.wave_day3_date ?? null;
    if (!voteStartedAt || agreed || !day1 || !day2) continue;

    const elapsedMs = nowMs - Date.parse(voteStartedAt);
    const should12h = sim === 'tick_vote12h' || (!sim && Number.isFinite(elapsedMs) && elapsedMs >= 12 * 3600_000);
    const should6h =
      sim === 'tick_vote6h' || (!sim && Number.isFinite(elapsedMs) && elapsedMs >= 6 * 3600_000 && !should12h);

    if (should12h) {
      let autoSetCount = 0;
      for (const m of members) {
        if (!m.wave_vote) {
          await setParticipantWaveVote(m.id, 'any');
          await appendWaveRemindedToken(m.id, 'vote12h');
          autoSetCount += 1;
          actionsTriggered += 1;
        }
      }
      if (autoSetCount > 0) {
        await resolveWaveVoteIfComplete(waveId);
        summary.push(`Волна ${waveId}: авто-голос «любой день» для ${autoSetCount} не ответивших`);
      }
    } else if (should6h) {
      for (const m of members) {
        const mask = parseRemindedMask(m.wave_reminded_mask);
        if (!m.wave_vote && !mask.has('vote6h')) {
          await appendWaveRemindedToken(m.id, 'vote6h');
          const prompt = await buildWaveVotePromptPayload({
            member: m,
            day1Date: day1,
            day2Date: day2,
            day3Date: day3,
            mode: 'reminder6h',
          });
          await notifyParticipant({
            participantId: m.id,
            title: prompt.title,
            body: prompt.body,
            buttons: prompt.buttons,
          });
          actionsTriggered += 1;
          summary.push(`Напомнили проголосовать ${m.nick} (6ч)`);
        }
      }
    }
  }

  // 2. Wave Pickup Day schedule (08:00-20:00 window; reminders at 09:00, 12:00, 13:45, 17:00, 19:00; 20:00 evening escrow reset)
  const freshWaveRows = options?.simulatePhase || staleCleanupRan ? await getAllParticipantRows() : allRows;
  const freshActive = freshWaveRows.filter((r) => {
    if (r.is_excluded || r.is_reserve_santa) return false;
    if (options?.onlyTest !== undefined && Boolean(r.is_test) !== options.onlyTest) return false;
    if (options?.targetWaveId && r.wave_group_id !== options.targetWaveId) return false;
    return true;
  });
  const freshWaves = new Map<string, ParticipantRow[]>();
  for (const r of freshActive) {
    if (!r.wave_group_id) continue;
    const list = freshWaves.get(r.wave_group_id) ?? [];
    list.push(r);
    freshWaves.set(r.wave_group_id, list);
  }

  const santaByRecId = new Map<string, ParticipantRow>();
  const freshById = new Map(freshWaveRows.map((r) => [r.id, r]));
  for (const r of freshWaveRows) {
    if (!r.is_excluded && !r.is_reserve_santa && r.assigned_recipient_id) {
      santaByRecId.set(r.assigned_recipient_id, r);
    }
  }

  for (const [waveId, members] of freshWaves.entries()) {
    if (members.length < 2) continue;
    const agreedDate = members.find((m) => m.wave_agreed_date)?.wave_agreed_date;
    if (!agreedDate) continue;
    const isUnlocked = members.every(
      (m) => Boolean(m.wave_unlocked_at) || m.gift_status === 'code_sent' || m.gift_status === 'picked_up',
    );
    if (isUnlocked) continue;

    const dayDue = sim
      ? ['tick_0900', 'tick_1200', 'tick_1330', 'tick_1405', 'tick_1700', 'tick_1930_nudge', 'tick_2130', 'tick_2200'].includes(sim)
      : agreedDate <= todayIso;
    if (!dayDue) continue;

    const doEveningReset =
      sim === 'tick_2200' ||
      sim === 'tick_2130' ||
      sim === 'tick_1405' ||
      (!sim && hour >= QR_WINDOW_END_HOUR);
    const do1900Nudge =
      sim === 'tick_1930_nudge' ||
      (!sim && !doEveningReset && hour >= 19 && hour < QR_WINDOW_END_HOUR);
    const do1700 = sim === 'tick_1700' || (!sim && !doEveningReset && !do1900Nudge && hour >= 17 && hour < QR_WINDOW_END_HOUR);
    const do1345 =
      sim === 'tick_1330' ||
      (!sim && !doEveningReset && !do1900Nudge && !do1700 && (hour > 13 || (hour === 13 && minute >= 45)) && hour < QR_WINDOW_END_HOUR);
    const do1200 =
      sim === 'tick_1200' ||
      (!sim && !doEveningReset && !do1900Nudge && !do1700 && !do1345 && hour >= 12 && hour < QR_WINDOW_END_HOUR);
    const do0900 =
      sim === 'tick_0900' ||
      (!sim && !doEveningReset && !do1900Nudge && !do1700 && !do1345 && !do1200 && hour >= 9 && hour < QR_WINDOW_END_HOUR);

    if (doEveningReset) {
      const membersNeedingReset = members.filter(
        (m) => !m.wave_unlocked_at && m.gift_status !== 'code_sent' && m.gift_status !== 'picked_up',
      );
      if (membersNeedingReset.length === 0) continue;

      const alreadyCutoff = membersNeedingReset.every((m) => {
        const mask = parseRemindedMask(m.wave_reminded_mask);
        return mask.has(`cutoff2000:${todayIso}`) || mask.has(`cutoff2200:${todayIso}`);
      });
      if (!alreadyCutoff) {
        const laggardSantas: string[] = [];
        const honestSantas: ParticipantRow[] = [];
        const lazySantas: ParticipantRow[] = [];

        for (const recMember of membersNeedingReset) {
          await appendWaveRemindedToken(recMember.id, `cutoff2000:${todayIso}`);
          const santaForRec = recMember.covered_by_reserve_id
            ? freshById.get(recMember.covered_by_reserve_id)
            : santaByRecId.get(recMember.id);
          if (!santaForRec) continue;
          const targetSubmitted = sim
            ? Boolean(recMember.wave_code_submitted_at)
            : isCodeTimestampFreshToday(recMember.wave_code_submitted_at, todayIso);
          if (targetSubmitted) {
            honestSantas.push(santaForRec);
          } else {
            lazySantas.push(santaForRec);
            laggardSantas.push(santaForRec.nick);
          }
        }

        const tomorrowIso = addDaysToIso(todayIso, 1);
        const tomorrowLabel = formatWaveDayLabel(tomorrowIso);
        await resetWaveEscrowForTomorrow({
          memberIds: membersNeedingReset.map((m) => m.id),
          newTargetDate: tomorrowIso,
          newDayLabel: tomorrowLabel,
        });

        for (const h of honestSantas) {
          await notifyParticipant({
            participantId: h.id,
            title: '🌙 20:00 — приём кодов на сегодня закрыт, переносим на завтра',
            body:
              `Сегодня до 20:00 не все участники вашей группы успели отправить коды. Чтобы вчерашние скриншоты не оказались недействительными утром, ваш сегодняшний код не показывался получателю и был сброшен.\n\n` +
              `Выдача перенесена на завтра (${tomorrowLabel}). Приём свежих скриншотов откроется завтра в 08:00, а в 09:00 бот пришлёт напоминание.`,
            buttons: MAIN_MENU_BUTTONS,
          });
          actionsTriggered += 1;
        }
        for (const l of lazySantas) {
          await notifyParticipant({
            participantId: l.id,
            title: '⚠️ Приём кодов на сегодня закрылся — группа ждёт ваш код завтра!',
            body:
              `Приём скриншотов работает с 08:00 до 20:00, а ваш код сегодня так и не поступил. Чтобы ни у кого не осталось старых нерабочих кодов, все загруженные сегодня скриншоты сброшены, а выдача группы перенесена на завтра (${tomorrowLabel}).\n\n` +
              `Завтра с 08:00 откроется отправка свежего скриншота (в 09:00 бот напомнит) — остальные соседи очень ждут!`,
            buttons: MAIN_MENU_BUTTONS,
          });
          actionsTriggered += 1;
        }
        await notifyAdminTelegram(
          `⏰ Вечерний сброс 20:00 по группе ${waveId} (приём закрыт до 08:00):\n• Код не сдали: ${laggardSantas.join(', ') || '—'}\n• Коды остальных сброшены без показа, перенос на ${tomorrowLabel}.`,
        );
        summary.push(`Сброс 20:00 по ${waveId}: перенос на ${tomorrowLabel}, не сдали: ${laggardSantas.join(', ')}`);
      }
      continue;
    }

    for (const target of members) {
      const hasFreshSubmission = sim
        ? Boolean(target.wave_code_submitted_at)
        : isCodeTimestampFreshToday(target.wave_code_submitted_at, todayIso);
      if (hasFreshSubmission || target.gift_status === 'code_sent' || target.gift_status === 'picked_up') {
        continue;
      }
      const santaForRec = target.covered_by_reserve_id
        ? freshById.get(target.covered_by_reserve_id)
        : santaByRecId.get(target.id);
      if (!santaForRec) continue;
      const mask = parseRemindedMask(santaForRec.wave_reminded_mask);
      const mpLabel = formatMarketplaceLabel(target.order_marketplace);
      const pvz = target.order_pvz_address || 'ПВЗ';

      if (do1900Nudge && !mask.has(`cutoff1930:${todayIso}`)) {
        await appendWaveRemindedToken(santaForRec.id, `cutoff1930:${todayIso}`);
        await notifyParticipant({
          participantId: santaForRec.id,
          title: '🔥 Срочно: через час (в 20:00) закроется приём кодов!',
          body:
            `Вся ваша группа не может забрать подарки, потому что не хватает только вашего кода для ${target.nick} (${mpLabel}, ${pvz}).\n\n` +
            `Откройте ${mpLabel} прямо сейчас и отправьте свежий сегодняшний скриншот QR / штрих-кода — приём закроется в 20:00 (а ПВЗ работают до 21:00). Если не успеть до 20:00, сегодняшние коды сбросятся, и всё перенесётся на завтра.`,
          buttons: [
            [{ text: '🔑 Отправить код прямо сейчас', action: 'santa_send_code' }],
          ],
        });
        actionsTriggered += 1;
        summary.push(`Срочное напоминание 19:00 для ${santaForRec.nick}`);
      } else if (do1700 && !mask.has(`cutoff1700:${todayIso}`)) {
        await appendWaveRemindedToken(santaForRec.id, `cutoff1700:${todayIso}`);
        await notifyParticipant({
          participantId: santaForRec.id,
          title: '🚨 17:00 — до закрытия приёма кодов осталось 3 часа!',
          body:
            `Соседи из вашей группы уже отправили свои коды и ждут только ваш код для ${target.nick} (${mpLabel}, ${pvz}).\n\n` +
            `Приём скриншотов открыт до 20:00 (а ПВЗ работают до 21:00). Откройте ${mpLabel} и отправьте свежий сегодняшний скриншот прямо сейчас, чтобы все успели забрать подарки сегодня!`,
          buttons: [
            [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
          ],
        });
        actionsTriggered += 1;
        summary.push(`Вечернее напоминание 17:00 для ${santaForRec.nick}`);
      } else if (do1345 && !mask.has(`cutoff1330:${todayIso}`)) {
        await appendWaveRemindedToken(santaForRec.id, `cutoff1330:${todayIso}`);
        await notifyParticipant({
          participantId: santaForRec.id,
          title: '⏰ Уже почти 14:00 — группа ждёт ваш код!',
          body:
            `Остальные участники уже сдают коды, а от вас ещё нет скриншота для ${target.nick} (${mpLabel}, ${pvz}).\n\n` +
            `Откройте ${mpLabel} и отправьте свежий сегодняшний скриншот QR / штрих-кода — чем быстрее сдадите, тем скорее вся группа сможет забрать подарки сегодня!`,
          buttons: [
            [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
          ],
        });
        actionsTriggered += 1;
        summary.push(`Напоминание 13:45 для ${santaForRec.nick}`);
      } else if (do1200 && !mask.has(`cutoff1200:${todayIso}`)) {
        await appendWaveRemindedToken(santaForRec.id, `cutoff1200:${todayIso}`);
        await notifyParticipant({
          participantId: santaForRec.id,
          title: '🔔 Полдень — группа ждёт ваш код выдачи!',
          body:
            `Другие участники уже отправляют коды. Пожалуйста, откройте ${mpLabel} прямо сейчас (не берите вчерашний скриншот — нужен сегодняшний!) и отправьте свежий скриншот QR / штрих-кода для ${target.nick} (${pvz}).`,
          buttons: [
            [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
          ],
        });
        actionsTriggered += 1;
        summary.push(`Напоминание 12:00 для ${santaForRec.nick}`);
      } else if (do0900 && !mask.has(`day0900:${todayIso}`)) {
        await appendWaveRemindedToken(santaForRec.id, `day0900:${todayIso}`);
        await notifyParticipant({
          participantId: santaForRec.id,
          title: `☀️ Доброе утро! Сегодня день выдачи вашей группы (${target.pickup_day_label || todayIso})`,
          body:
            `⚠️ Проверьте, чтобы на ПВЗ ${mpLabel} (${pvz}) не было ваших личных заказов.\n\n` +
            `Откройте приложение ${mpLabel} и отправьте свежий сегодняшний скриншот QR-кода или штрих-кода (принимаем с 08:00 до 20:00). Не используйте вчерашние скриншоты — коды меняются каждые сутки.\n\n` +
            `Чем раньше все участники отправят коды, тем быстрее откроются подарки (ПВЗ работают до 21:00).`,
          buttons: [
            [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
            [{ text: '⏳ Отправлю чуть позже', action: 'santa_personal_later' }],
          ],
        });
        actionsTriggered += 1;
        summary.push(`Утро 09:00 для ${santaForRec.nick}`);
      }
    }
  }

  // 3. Evening 19:30 unpicked reminder (ПВЗ работают до 21:00 — просить свежий код утром ДОМА, не у ПВЗ!)
  const do1930 = sim === 'tick_1930' || (!sim && (hour > 19 || (hour === 19 && minute >= 30)));
  if (do1930) {
    for (const r of freshActive) {
      if (r.gift_status !== 'code_sent') continue;
      const mask = parseRemindedMask(r.wave_reminded_mask);
      const token = `evening1930:${todayIso}`;
      if (mask.has(token)) continue;
      await appendWaveRemindedToken(r.id, token);
      await notifyParticipant({
        participantId: r.id,
        title: '⏰ До закрытия ПВЗ осталось ~1,5 часа (до 21:00)',
        body:
          `Подарок ждёт вас в ПВЗ. Если сегодня уже не успеваете — ничего страшного!\n\n` +
          `❄️ Не ходите завтра к ПВЗ на мороз без актуального кода: завтра утром спокойно из дома откройте бот, нажмите «Нужен свежий код», дождитесь нового кода от вашего Санты — и только потом идите забирать!`,
        buttons: [
          [{ text: '✅ Я уже забрал подарок!', action: 'rec_picked_up' }],
          [{ text: '🔁 Запросить свежий код', action: 'rec_bad_code' }],
        ],
      });
      actionsTriggered += 1;
      summary.push(`Вечернее 19:30 для ${r.nick}`);
    }
  }

  // 4. Delivery 4-day check (ordered > 4d & hour >= 18)
  const do4d = sim === 'tick_4d' || (!sim && hour >= 18);
  if (do4d) {
    for (const r of freshActive) {
      if (r.gift_status !== 'ordered') continue;
      const orderedMs = r.ordered_at ? Date.parse(r.ordered_at) : NaN;
      const past4Days = sim === 'tick_4d' || (Number.isFinite(orderedMs) && nowMs - orderedMs >= 4 * 24 * 3600_000);
      if (!past4Days) continue;
      const santa = await getActiveSantaForRecipient(r);
      if (!santa) continue;
      const santaMask = parseRemindedMask(santa.wave_reminded_mask);
      if (santaMask.has('delivery4d')) continue;
      await appendWaveRemindedToken(santa.id, 'delivery4d');
      await notifyParticipant({
        participantId: santa.id,
        title: `📦 Как едет подарок для ${r.nick}?`,
        body: `Прошло уже 4 дня с оформления заказа. Выберите статус доставки, чтобы волна знала обстановку:`,
        buttons: [
          [{ text: '🚚 Ещё едет, всё ок', action: 'santa_dcheck:transit' }],
          [{ text: '📦 Уже приехал в ПВЗ!', action: 'santa_arrived' }],
          [{ text: '⚠️ Задержка / отмена заказа', action: 'santa_dcheck:delay' }],
        ],
      });
      actionsTriggered += 1;
      summary.push(`Проверка доставки 4д для Санты ${santa.nick}`);
    }
  }

  // 4b. Overdue or missing ETA clarification check (daytime 11:00–20:59 Krasnoyarsk)
  const doEtaCheck = sim === 'tick_eta_overdue' || (!sim && hour >= 11 && hour < 21);
  if (doEtaCheck) {
    for (const r of freshActive) {
      if (r.gift_status !== 'ordered') continue;
      const orderedMs = r.ordered_at ? Date.parse(r.ordered_at) : NaN;
      const etaEndIso = inferOrderEtaEndDate(r.order_eta_label, nowMs);
      const santa = await getActiveSantaForRecipient(r);
      if (!santa) continue;
      const santaMask = parseRemindedMask(santa.wave_reminded_mask);

      if (etaEndIso && (etaEndIso < todayIso || sim === 'tick_eta_overdue')) {
        const past10h =
          sim === 'tick_eta_overdue' ||
          !Number.isFinite(orderedMs) ||
          nowMs - orderedMs >= 10 * 3600_000;
        if (!past10h) continue;
        const token = `eta_overdue:${etaEndIso}`;
        if (santaMask.has(token)) continue;
        await appendWaveRemindedToken(santa.id, token);
        await notifyParticipant({
          participantId: santa.id,
          title: `📦 Подарок для ${r.nick} уже в ПВЗ?`,
          body:
            `Вы указывали примерную дату доставки (${r.order_eta_label}), и этот срок уже прошёл.\n\n` +
            `Если посылка уже готова к выдаче — нажмите «Подарок приехал в ПВЗ». Если доставка задерживается — обновите примерный срок, чтобы волна знала, сколько ещё ждать:`,
          buttons: [
            [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
            [{ text: '📅 Уточнить дату доставки', action: 'santa_edit_eta' }],
          ],
        });
        actionsTriggered += 1;
        summary.push(`Уточнение просроченной даты доставки для Санты ${santa.nick}`);
      } else if (!etaEndIso && r.wave_group_id) {
        const past24h = Number.isFinite(orderedMs) && nowMs - orderedMs >= 24 * 3600_000;
        if (!past24h) continue;
        const waveHasArrived = freshActive.some(
          (m) => m.wave_group_id === r.wave_group_id && isGiftArrivedOrBeyond(m.gift_status),
        );
        if (!waveHasArrived) continue;
        const token = 'eta_missing_wave';
        if (santaMask.has(token)) continue;
        await appendWaveRemindedToken(santa.id, token);
        await notifyParticipant({
          participantId: santa.id,
          title: `📅 Уточните примерную дату доставки для ${r.nick}`,
          body:
            `Часть подарков в вашем кругу уже в ПВЗ! Подскажите ориентировочно, когда приедет ваша посылка — это поможет соседям понимать сроки ожидания:`,
          buttons: buildOrderEtaKeyboard('santa_set_eta', 'santa_target'),
        });
        actionsTriggered += 1;
        summary.push(`Запрос примерной даты доставки в волне для Санты ${santa.nick}`);
      }
    }
  }

  // 5. Night 22:00 expired-QR wipe + Yes/No check for unlocked unpicked gifts
  const doNightQrWipe = sim === 'tick_2200' || (!sim && hour >= 22);
  if (doNightQrWipe) {
    const toWipe: ParticipantRow[] = [];
    for (const r of freshActive) {
      if (r.gift_status !== 'code_sent') continue;
      const sentIsoStr = r.code_sent_at || r.wave_unlocked_at || '';
      const sentDayIso = sentIsoStr ? toKrasnoyarskIsoDate(sentIsoStr) : '';
      const sentHour = sentIsoStr ? toKrasnoyarskHour(sentIsoStr) : 0;
      const issuedBeforeCutoff =
        sim === 'tick_2200' || !sentIsoStr || sentDayIso < todayIso || sentHour < 22;
      if (!issuedBeforeCutoff) continue;
      const mask = parseRemindedMask(r.wave_reminded_mask);
      if (mask.has(`night_qr_wipe:${todayIso}`)) continue;
      toWipe.push(r);
    }
    if (toWipe.length > 0) {
      await wipeExpiredCodesAtNight(toWipe.map((r) => r.id));
      for (const r of toWipe) {
        await appendWaveRemindedToken(r.id, `night_qr_wipe:${todayIso}`);
        await notifyParticipant({
          participantId: r.id,
          title: '🌙 22:00 — ПВЗ закрылись, старый код удалён',
          body:
            `Срок действия сегодняшнего QR-кода закончился (ПВЗ работают до 21:00), поэтому мы удалили его на ночь, чтобы завтра никто не пошёл с нерабочим кодом.\n\n` +
            `Вы успели сегодня забрать свой подарок?`,
          buttons: [
            [{ text: '✅ Да, уже забрал!', action: 'rec_picked_up' }],
            [{ text: '❌ Нет, заберу завтра', action: 'rec_bad_code' }],
          ],
        });
        actionsTriggered += 1;
        summary.push(`Ночная очистка QR 22:00 для ${r.nick}`);
      }
    }
  }

  // 6. Morning 09:00 auto-request fresh QR if recipient was silent after yesterday/night wipe
  if (!sim && hour >= 9 && hour < QR_WINDOW_END_HOUR) {
    const morningRefreshedRows = await getAllParticipantRows();
    for (const r of morningRefreshedRows) {
      if (r.is_excluded || r.is_reserve_santa) continue;
      if (options?.onlyTest !== undefined && Boolean(r.is_test) !== options.onlyTest) continue;
      if (options?.targetWaveId && r.wave_group_id !== options.targetWaveId) continue;
      if (!r.wave_unlocked_at || r.gift_status !== 'pickup_day_chosen' || r.fresh_code_requested_at) {
        continue;
      }
      const mask = parseRemindedMask(r.wave_reminded_mask);
      if (mask.has(`silent_qr_auto:${todayIso}`)) continue;
      const wipedOnEarlierDay = Array.from(mask).some((tok) => {
        const m = tok.match(/^night_qr_wipe:(\d{4}-\d{2}-\d{2})$/);
        return Boolean(m && m[1] < todayIso);
      });
      const unlockedNotFreshToday = !isCodeTimestampFreshToday(r.wave_unlocked_at, todayIso);
      if (!wipedOnEarlierDay && !unlockedNotFreshToday) continue;

      await appendWaveRemindedToken(r.id, `silent_qr_auto:${todayIso}`);
      await appendWaveRemindedToken(r.id, `fresh_morning:${todayIso}`);
      await processRecipientBadCode(r.id, { byAdmin: true, silentAuto: true });
      await notifyParticipant({
        participantId: r.id,
        title: '☀️ Доброе утро! Запросили для вас свежий QR-код',
        body:
          `Вчерашний или ночной QR-код уже не действует, поэтому мы удалили его и сами запросили свежий код на сегодня у вашего Санты.\n\n` +
          `Как только Санта пришлёт скриншот (приём с 08:00 до 20:00), новый код сразу придёт сюда. А если вчера вы уже забрали подарок — нажмите кнопку ниже:`,
        buttons: [
          [{ text: '✅ Я уже забрал подарок!', action: 'rec_picked_up' }],
          ...MAIN_MENU_BUTTONS,
        ],
      });
      actionsTriggered += 1;
      summary.push(`Автозапрос свежего QR 09:00 для ${r.nick}`);
    }
  }

  // 7. Fresh code SLA escalation (2h same-day + 09:00 & 14:00 follow-ups until Santa sends fresh QR within 08:00–20:00)
  const doFresh2h = sim === 'tick_fresh2h' || !sim;
  if (doFresh2h) {
    const latestActive = (await getAllParticipantRows()).filter((r) => {
      if (r.is_excluded || r.is_reserve_santa) return false;
      if (options?.onlyTest !== undefined && Boolean(r.is_test) !== options.onlyTest) return false;
      if (options?.targetWaveId && r.wave_group_id !== options.targetWaveId) return false;
      return true;
    });
    for (const r of latestActive) {
      if (!r.fresh_code_requested_at || r.gift_status === 'picked_up' || r.gift_status === 'code_sent') continue;
      const reqMs = Date.parse(r.fresh_code_requested_at);
      const reqDayIso = toKrasnoyarskIsoDate(r.fresh_code_requested_at);
      const santa = await getActiveSantaForRecipient(r);
      const mask = parseRemindedMask(r.wave_reminded_mask);

      // 09:00 & 14:00 daytime follow-ups (only 09:00–19:59)
      if (!sim && hour >= 9 && hour < QR_WINDOW_END_HOUR) {
        const morningToken = `fresh_morning:${todayIso}`;
        const dayToken = `fresh_day:${todayIso}`;
        if ((reqDayIso < todayIso || !isCodeTimestampFreshToday(r.fresh_code_requested_at, todayIso)) && !mask.has(morningToken)) {
          await appendWaveRemindedToken(r.id, morningToken);
          if (santa) {
            await notifyParticipant({
              participantId: santa.id,
              title: `☀️ Доброе утро! ${r.nick} ждёт свежий скриншот QR на сегодня`,
              body:
                `Ваш получатель ${r.nick} ещё не смог забрать подарок (вчерашний код не подошёл/устарел) и ждёт новый сегодняшний скриншот QR или штрих-кода.\n\n` +
                `Откройте приложение и отправьте свежий скриншот (принимаются с 08:00 до 20:00):`,
              buttons: [
                [{ text: `🔑 Отправить свежий код для ${r.nick}`, action: 'santa_send_code' }],
                [{ text: `📦 ${r.nick} уже забрал(а) заказ`, action: 'santa_confirm_picked' }],
              ],
            });
          }
          actionsTriggered += 1;
          summary.push(`Утреннее напоминание свежего кода для ${santa?.nick || r.nick}`);
          continue;
        } else if (
          hour >= 14 &&
          !mask.has(dayToken) &&
          (reqDayIso < todayIso || (Number.isFinite(reqMs) && nowMs - reqMs >= 4 * 3600_000))
        ) {
          await appendWaveRemindedToken(r.id, dayToken);
          if (santa) {
            await notifyParticipant({
              participantId: santa.id,
              title: `🔔 Напоминание: ${r.nick} всё ещё ждёт свежий скриншот QR`,
              body:
                `Получатель ${r.nick} ждёт новый код выдачи для получения подарка в ПВЗ. Пожалуйста, откройте приложение и отправьте свежий сегодняшний скриншот (приём открыт до 20:00):`,
              buttons: [
                [{ text: `🔑 Отправить свежий код для ${r.nick}`, action: 'santa_send_code' }],
                [{ text: `📦 ${r.nick} уже забрал(а) заказ`, action: 'santa_confirm_picked' }],
              ],
            });
          }
          await notifyAdminTelegram(
            `⏰ Санта ${santa?.nick || '—'} до 14:00 так и не прислал свежий QR-код для ${r.nick} (можно связаться в админке).`,
          );
          actionsTriggered += 1;
          summary.push(`Дневное напоминание свежего кода для ${santa?.nick || r.nick}`);
          continue;
        }
      }

      const past2h =
        sim === 'tick_fresh2h' ||
        (Number.isFinite(reqMs) &&
          nowMs - reqMs >= 2 * 3600_000 &&
          hour >= 9 &&
          hour < QR_WINDOW_END_HOUR &&
          isCodeTimestampFreshToday(r.fresh_code_requested_at, todayIso));
      if (!past2h) continue;
      const token = `fresh2h:${r.fresh_code_requested_at}`;
      if (mask.has(token)) continue;
      await appendWaveRemindedToken(r.id, token);
      if (santa) {
        await notifyParticipant({
          participantId: santa.id,
          title: `⏰ ${r.nick} уже 2 часа ждёт свежий код!`,
          body: `Сосед запросил свежий код перед выходом в ПВЗ. Откройте приложение и отправьте свежий сегодняшний скриншот QR или штрих-кода (принимаются с 08:00 до 20:00):`,
          buttons: [
            [{ text: `🔑 Отправить свежий код для ${r.nick}`, action: 'santa_send_code' }],
            [{ text: `📦 ${r.nick} уже забрал(а) заказ`, action: 'santa_confirm_picked' }],
          ],
        });
      }
      await notifyAdminTelegram(
        `⏰ Санта ${santa?.nick || '—'} уже >2 часов не отправляет свежий QR-код для ${r.nick} (запрос из дома).`,
      );
      actionsTriggered += 1;
      summary.push(`Эскалация свежего кода (2ч) для ${r.nick}`);
    }
  }

  return { actionsTriggered, summary };
}

async function runUnorderedOrderEscalationTick(): Promise<void> {
  const todayIso = getKrasnoyarskTodayIso();
  const { hour } = getKrasnoyarskHourMinute();
  // Send only during reasonable daytime hours in Krasnoyarsk (09:00 - 20:59)
  if (hour < 9 || hour >= 21) return;

  type OrderStage = {
    token: string;
    build: (params: { recNick: string; recHouse: string }) => { title: string; body: string };
  };

  let stage: OrderStage | null = null;
  if (todayIso === '2026-12-12' && hour >= 18) {
    stage = {
      token: 'ord_nudge:dec12_eve',
      build: ({ recNick, recHouse }) => ({
        title: '🌙 Вечернее напоминание: удобно заказать в выходной',
        body:
          `Добрый вечер! Напоминаем, что ваш сосед ${recNick} (${recHouse}) всё ещё ждёт заказа подарка (WB или Ozon, 800–1000 ₽).\n\n` +
          `Пока выходные, проще спокойно выбрать подарок сегодня вечером или завтра — в понедельник в рабочих делах может быть не до этого. Как закажете, нажмите кнопку ниже!`,
      }),
    };
  } else if (todayIso === '2026-12-12' && hour >= 12) {
    stage = {
      token: 'ord_nudge:dec12',
      build: ({ recNick, recHouse }) => ({
        title: '🎁 Небольшое напоминание о Тайном Санте',
        body:
          `Привет! Напоминаем, что вы дарите подарок соседу ${recNick} (${recHouse}).\n\n` +
          `Выбирать можно любой подарок с WB или Ozon (800–1000 ₽) — подборки были просто для идей. Как закажете, нажмите кнопку ниже!`,
      }),
    };
  } else if (todayIso === '2026-12-13' && hour >= 12) {
    stage = {
      token: 'ord_nudge:dec13',
      build: ({ recNick, recHouse }) => ({
        title: '📅 Воскресенье — завтра рабочая неделя, закажите сегодня',
        body:
          `Привет! Напоминаем про подарок для соседа ${recNick} (${recHouse}).\n\n` +
          `Завтра уже понедельник и рабочая суета, а время на заказ закончится уже 15 декабря в 23:59 (кто не закажет — автоматически выбывает). Проще оформить заказ на WB или Ozon сегодня в выходной на ПВЗ вашего района без ваших личных заказов — и сразу отметить его кнопкой ниже:`,
      }),
    };
  } else if (todayIso === '2026-12-14' && hour >= 19) {
    stage = {
      token: 'ord_nudge:dec14_eve',
      build: ({ recNick, recHouse }) => ({
        title: '🌙 Вечер 14 дек: завтра в 23:59 закроем заказы!',
        body:
          `Добрый вечер! Напоминаем про подарок для ${recNick} (${recHouse}).\n\n` +
          `Завтра (15 декабря) в 23:59 приём заказов закроется: если не оформить заказ на WB/Ozon и не нажать «Заказал», вы автоматически будете исключены из игры и НЕ получите свой подарок (а подарок, который готовили для вас, перейдёт другому соседу).\n\n` +
          `Удобнее оформить заказ сегодня вечером, чтобы завтра в делах не забыть. Если уже заказали — просто нажмите кнопку ниже:`,
      }),
    };
  } else if (todayIso === '2026-12-14' && hour >= 12) {
    stage = {
      token: 'ord_nudge:dec14',
      build: ({ recNick, recHouse }) => ({
        title: '⚠️ Завтра (15 дек в 23:59) последний день заказа подарков!',
        body:
          `Напоминаем про подарок для ${recNick} (${recHouse}). Завтра, 15 декабря в 23:59, приём заказов закроется: все, кто не закажет подарок и не нажмёт кнопку «Заказал», будут автоматически исключены из игры и НЕ получат свой подарок (а подарок, который ждал их, передадут другим соседям).\n\n` +
          `Оформите заказ на WB или Ozon на ПВЗ вашего района без личных покупок и сразу отметьте его кнопкой ниже:`,
      }),
    };
  } else if (todayIso === '2026-12-15' && hour >= 19) {
    stage = {
      token: 'ord_nudge:dec15_eve',
      build: ({ recNick, recHouse }) => ({
        title: '🚨 Осталось меньше 5 часов до закрытия заказов (сегодня в 23:59)!',
        body:
          `Сегодня в 23:59 система автоматически исключит из игры всех, кто не заказал подарок и не отметил заказ — вы будете исключены и НЕ получите свой подарок (а его передадут другому участнику).\n\n` +
          `Чтобы остаться в игре и получить свой подарок, оформите заказ для ${recNick} (${recHouse}) на WB или Ozon и нажмите «Заказал» прямо сейчас:`,
      }),
    };
  } else if (todayIso === '2026-12-15' && hour >= 12) {
    stage = {
      token: 'ord_nudge:dec15',
      build: ({ recNick, recHouse }) => ({
        title: '⏳ Сегодня (15 дек) последний день! В 23:59 авто-исключение',
        body:
          `Ваш сосед ${recNick} (${recHouse}) всё ещё ждёт заказа подарка. Успейте оформить и отметить заказ сегодня до 23:59 — иначе в полночь вы будете автоматически исключены из игры и НЕ получите свой подарок, а подарок, который ждал вас, передадут другому соседу.\n\n` +
          `Если уже заказали — просто нажмите кнопку ниже прямо сейчас:`,
      }),
    };
  }

  if (!stage) return;

  const settings = await getSettings();
  const deadlineMs = Date.parse(settings.autoExcludeDeadlineIso);
  if (settings.autoExcludeEnabled && Number.isFinite(deadlineMs) && Date.now() >= deadlineMs) {
    return;
  }

  const allRows = await getAllParticipantRows();
  const byId = new Map(allRows.map((r) => [r.id, r]));
  const nowMs = Date.now();

  for (const santa of allRows) {
    if (santa.is_test || santa.is_excluded || santa.is_reserve_santa || !santa.assigned_recipient_id) {
      continue;
    }
    const district = normalizeDistrictId(santa.district, Number(santa.building));
    const pairedAtStr = settings.districts?.[district]?.pairedAt ?? settings.pairedAt;
    if (!pairedAtStr) continue;
    const pairedMs = Date.parse(pairedAtStr);
    if (Number.isFinite(pairedMs) && nowMs - pairedMs < 2 * 3600_000) continue;

    const target = byId.get(santa.assigned_recipient_id);
    if (!target || target.covered_by_reserve_id) continue;
    const stillNeedsOrder =
      target.gift_status === 'pending' ||
      (target.gift_status === 'issue' && !target.order_marketplace);
    if (!stillNeedsOrder) continue;

    const mask = parseRemindedMask(santa.wave_reminded_mask);
    if (mask.has(stage.token)) continue;

    await appendWaveRemindedToken(santa.id, stage.token);
    const { title, body } = stage.build({
      recNick: target.nick,
      recHouse: getHouseName(Number(target.building)),
    });
    await notifyParticipant({
      participantId: santa.id,
      title,
      body,
      buttons: ORDER_REMINDER_BUTTONS,
    });
  }
}

async function runWaitingRecipientReassuranceTick(): Promise<void> {
  const { hour } = getKrasnoyarskHourMinute();
  // Send only during reasonable daytime hours in Krasnoyarsk (09:00 - 20:59)
  if (hour < 9 || hour >= 21) return;

  const settings = await getSettings();
  if (!settings.autoExcludeEnabled) return;

  const deadlineMs = Date.parse(settings.autoExcludeDeadlineIso);
  if (!Number.isFinite(deadlineMs)) return;

  const nowMs = Date.now();
  const remainingMs = deadlineMs - nowMs;
  // Trigger automatically in the final ~28 hours before cutoff (at least 2h before deadline)
  if (remainingMs <= 2 * 3600_000 || remainingMs > 28 * 3600_000) return;

  const nudgeToken = `rec_wait_nudge:${settings.autoExcludeDeadlineIso}`;
  const allRows = await getAllParticipantRows();
  const byId = new Map(allRows.map((r) => [r.id, r]));

  for (const santa of allRows) {
    if (santa.is_test || santa.is_excluded || santa.is_reserve_santa || !santa.assigned_recipient_id) {
      continue;
    }
    const district = normalizeDistrictId(santa.district, Number(santa.building));
    const districtState = settings.districts?.[district];
    const pairedAtStr = districtState?.pairedAt ?? settings.pairedAt;
    if (!pairedAtStr || districtState?.autoExcludedAt) continue;

    const pairedMs = Date.parse(pairedAtStr);
    if (Number.isFinite(pairedMs) && nowMs - pairedMs < 12 * 3600_000) continue;

    const target = byId.get(santa.assigned_recipient_id);
    if (!target || target.is_test || target.is_excluded || target.is_reserve_santa) continue;
    if (target.covered_by_reserve_id) continue;
    const stillNeedsOrder =
      target.gift_status === 'pending' ||
      (target.gift_status === 'issue' && !target.order_marketplace);
    if (!stillNeedsOrder) continue;

    const targetMask = parseRemindedMask(target.wave_reminded_mask);
    if (targetMask.has(nudgeToken)) continue;

    await appendWaveRemindedToken(target.id, nudgeToken);
    const { title, body } = buildWaitingRecipientReassuranceMessage(
      settings.autoExcludeDeadlineIso,
      nowMs,
    );
    await notifyParticipant({
      participantId: target.id,
      title,
      body,
    });
  }
}

export async function triggerPvzEarlyRescue(
  recipientId: string,
  options?: { force?: boolean },
): Promise<{
  ok: boolean;
  error?: string;
  mode?: 'mutual_escrow' | 'pledge_required' | 'completed';
}> {
  const rec = await getParticipantRowById(recipientId);
  if (!rec) return { ok: false, error: 'Участник не найден.' };
  if (rec.is_excluded) return { ok: false, error: 'Участник исключён.' };
  if (rec.gift_status === 'code_sent' || rec.gift_status === 'picked_up') {
    return { ok: false, error: 'Код уже открыт или подарок уже получен.' };
  }
  if (rec.gift_status !== 'arrived_pvz' && rec.gift_status !== 'pickup_day_chosen') {
    return { ok: false, error: 'Досрочная выдача доступна только для подарка, который уже в ПВЗ.' };
  }

  const deadlineDate = getEffectivePvzDeadlineDate(rec);
  const daysLeft = getDaysLeftUntilKrasnoyarskDate(deadlineDate);
  if (!options?.force && (daysLeft === null || daysLeft > 2)) {
    return { ok: false, error: `До возврата ещё ${formatDaysLeftRu(daysLeft)}.` };
  }

  const santaC = await getActiveSantaForRecipient(rec);
  const recOutgoing = rec.assigned_recipient_id
    ? await getParticipantRowById(rec.assigned_recipient_id)
    : null;
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const recDist = normalizeDistrictId(rec.district, Number(rec.building));
  const shortPvz = getShortPvzLabel(rec.order_pvz_address || 'ПВЗ', recDist);
  const deadlineShort = formatShortRuDate(deadlineDate);
  const daysLeftText = formatDaysLeftRu(daysLeft);

  const outgoingAlreadyFulfilled = Boolean(
    !recOutgoing ||
      recOutgoing.is_excluded ||
      recOutgoing.covered_by_reserve_id ||
      recOutgoing.wave_code_submitted_at ||
      recOutgoing.gift_status === 'code_sent' ||
      recOutgoing.gift_status === 'picked_up',
  );

  const outgoingAlreadyInPvz = Boolean(
    recOutgoing &&
      !outgoingAlreadyFulfilled &&
      (recOutgoing.gift_status === 'arrived_pvz' || recOutgoing.gift_status === 'pickup_day_chosen'),
  );

  let mode: 'mutual_escrow' | 'pledge_required' | 'completed' = 'pledge_required';
  if (outgoingAlreadyFulfilled) {
    mode = 'completed';
  } else if (outgoingAlreadyInPvz) {
    mode = 'mutual_escrow';
  } else {
    mode = 'pledge_required';
  }

  await setParticipantEarlyRescueState(rec.id, mode);

  if (mode === 'mutual_escrow' && recOutgoing) {
    if (santaC) {
      await notifyParticipant({
        participantId: santaC.id,
        title: `🚨 Срочно: до конца хранения подарка для ${rec.nick} осталось ${daysLeftText} (до ${deadlineShort})`,
        body:
          `Волна ещё ждёт другие заказы, поэтому система автоматически включила безопасную досрочную выдачу для ${rec.nick} (${mpLabel} · ${shortPvz}).\n\n` +
          `🛡️ Защита от обмана: мы НЕ покажем ваш код ${rec.nick}, пока ${rec.nick} сам не загрузит код от подарка для своего соседа (${recOutgoing.nick}). Отправьте свежий сегодняшний скриншот QR / штрих-кода кнопкой ниже (принимаем с 08:00 до 20:00):`,
        buttons: [[{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }]],
      });
    }
    await notifyParticipant({
      participantId: rec.id,
      title: `🚨 Заберите подарок досрочно (хранение до ${deadlineShort}, осталось ${daysLeftText})`,
      body:
        `Ваш подарок в ${mpLabel} (${shortPvz}) может уехать обратно на склад.\n\n` +
        `Чтобы забрать его вне волны без риска задержки: подарок, который вы дарите (${recOutgoing.nick}), уже тоже приехал в ПВЗ. Отправьте сначала код для ${recOutgoing.nick} — и как только ваш Санта сдаст ваш код, оба подарка откроются одновременно!`,
      buttons: [
        [{ text: `🔑 Отправить код для ${recOutgoing.nick}`, action: 'santa_send_code' }],
      ],
    });
  } else if (mode === 'pledge_required' && recOutgoing) {
    if (santaC) {
      await notifyParticipant({
        participantId: santaC.id,
        title: `🚨 До возврата подарка для ${rec.nick} осталось ${daysLeftText} (до ${deadlineShort})`,
        body:
          `Чтобы подарок (${mpLabel} · ${shortPvz}) не уехал обратно на склад, система включила досрочную выдачу вне волны.\n\n` +
          `Подарок, который дарит ${rec.nick}, ещё в пути, поэтому мы попросим его подтвердить обязательство выдать код по приезду. Отправьте свежий сегодняшний скриншот QR / штрих-кода кнопкой ниже (принимаем с 08:00 до 20:00):`,
        buttons: [[{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }]],
      });
    }
    await notifyParticipant({
      participantId: rec.id,
      title: `🚨 Нужно срочно забрать подарок (до ${deadlineShort}, осталось ${daysLeftText})`,
      body:
        `Ваш подарок в ${mpLabel} (${shortPvz}) скоро истекает по сроку хранения! Чтобы он не уехал обратно, мы откроем его вам досрочно до окончания волны.\n\n` +
        `Ваш подарок для ${recOutgoing.nick} сейчас ещё едет в ПВЗ. Нажмите кнопку ниже, чтобы подтвердить честный обмен: вы получите свой код сразу, как его отправит ваш Санта, и обязуетесь сразу выдать код для ${recOutgoing.nick}, когда его заказ приедет! Если не подтвердить до 12:00, код откроется автоматически с контролем обязательства.`,
      buttons: [
        [{ text: '✅ Обязуюсь выдать код по приезду посылки', action: 'rec_rescue_pledge' }],
      ],
    });
  } else {
    if (santaC) {
      await notifyParticipant({
        participantId: santaC.id,
        title: `🚨 Срочно: до конца хранения для ${rec.nick} осталось ${daysLeftText} (до ${deadlineShort})`,
        body:
          `${rec.nick} свою часть уже выполнил(а). Чтобы подарок (${mpLabel} · ${shortPvz}) не уехал обратно, отправьте свежий сегодняшний скриншот QR / штрих-кода кнопкой ниже (с 08:00 до 20:00) — код сразу откроется получателю!`,
        buttons: [[{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }]],
      });
    }
  }

  // Transparently notify the entire circle and request emergency phone from any delayed Santa(s)
  const notifiedIds = new Set<string>([rec.id]);
  if (santaC) notifiedIds.add(santaC.id);
  const delayedSantasRequested: string[] = [];

  if (rec.wave_group_id) {
    const waveMembers = await getParticipantsByWaveGroupId(rec.wave_group_id);
    const waveById = new Map(waveMembers.map((m) => [m.id, m]));
    for (const member of waveMembers) {
      if (member.is_excluded || member.is_reserve_santa) continue;
      const outRec = member.assigned_recipient_id ? waveById.get(member.assigned_recipient_id) : undefined;
      const isDelayedSender = Boolean(
        outRec &&
          !outRec.is_excluded &&
          !outRec.covered_by_reserve_id &&
          (outRec.gift_status === 'ordered' || outRec.gift_status === 'not_ordered'),
      );

      if (isDelayedSender && outRec) {
        delayedSantasRequested.push(member.nick);
        const needPhone = !member.emergency_phone;
        const alreadySentBase = notifiedIds.has(member.id);
        await notifyParticipant({
          participantId: member.id,
          title: needPhone
            ? `📱 В вашем кругу досрочная выдача — оставьте экстренный телефон`
            : `ℹ️ В вашем кругу запущена досрочная выдача`,
          body:
            (alreadySentBase ? '' : `У одного из участников вашего круга истекает срок хранения подарка (до ${deadlineShort}, осталось ${daysLeftText}). Чтобы посылка не уехала обратно на склад, система открывает досрочную выдачу.\n\n`) +
            `Ваш подарок для ${outRec.nick} сейчас ещё в пути, поэтому мы предупреждаем всех участников круга о ситуации.` +
            (needPhone
              ? `\n\nЧтобы не было риска задержки или недоразумений, пожалуйста, оставьте свой номер телефона строго для организатора (соседям он НЕ показывается). Также можно указать его в личном кабинете на сайте santa.cuddle.su.`
              : `\n\nВаш контакт для экстренной связи уже сохранён у организатора — спасибо! Как только посылка для ${outRec.nick} приедет в ПВЗ, сразу отправьте свежий скриншот QR / штрих-кода.`),
          buttons: needPhone
            ? [[{ text: '📱 Оставить телефон для связи', action: 'santa_send_emergency_phone' }]]
            : MAIN_MENU_BUTTONS,
        });
        notifiedIds.add(member.id);
      } else if (!notifiedIds.has(member.id)) {
        await notifyParticipant({
          participantId: member.id,
          title: `ℹ️ В вашем кругу досрочная выдача (до ${deadlineShort})`,
          body:
            `У одного из подарков в вашем кругу истекает срок хранения (осталось ${daysLeftText}), поэтому система запустила досрочную выдачу, чтобы посылка не уехала обратно.\n\n` +
            `Участник, чей подарок ещё едет в ПВЗ, предупреждён — организатор держит обмен на контроле и запрашивает экстренный контакт для связи.`,
          buttons: MAIN_MENU_BUTTONS,
        });
        notifiedIds.add(member.id);
      }
    }
  }

  if (!rec.is_test && !santaC?.is_test) {
    void notifyAdminTelegram(
      `🚨 АВТО-СПАСЕНИЕ ПВЗ (${daysLeftText}, до ${deadlineShort}): ${rec.nick}\n` +
        `• Санта: ${santaC?.nick || '—'} · ${mpLabel} · ${shortPvz}\n` +
        `• Защита обмена: ${
          mode === 'mutual_escrow'
            ? `взаимный сейф с ${recOutgoing?.nick}`
            : mode === 'pledge_required'
              ? `подписка-обязательство (ждём посылку для ${recOutgoing?.nick})`
              : 'свой код уже сдан — прямая выдача'
        }` +
        (delayedSantasRequested.length > 0
          ? `\n• Запрошен экстр. телефон у: ${delayedSantasRequested.join(', ')}`
          : ''),
      ADMIN_CONTROL_BUTTONS,
    ).catch(() => {});
  }

  return { ok: true, mode };
}

async function releaseReadyEarlyRescueMembers(waveGroupId: string): Promise<number> {
  const members = (await getParticipantsByWaveGroupId(waveGroupId)).filter(
    (m) => !m.is_excluded && !m.is_reserve_santa,
  );
  if (members.length < 2) return 0;

  const hasEarlyUnlockContext = members.some(
    (m) =>
      Boolean(m.early_rescue_state) ||
      Boolean(m.wave_unlocked_at) ||
      m.gift_status === 'code_sent' ||
      m.gift_status === 'picked_up',
  );
  if (!hasEarlyUnlockContext) return 0;

  const byId = new Map(members.map((m) => [m.id, m]));
  const todayIso = getKrasnoyarskTodayIso();
  const nowIso = new Date().toISOString();
  let released = 0;

  for (const m of members) {
    if (m.wave_unlocked_at || m.gift_status === 'code_sent' || m.gift_status === 'picked_up') continue;
    if (m.early_rescue_state === 'pledge_required' || m.early_rescue_state === 'mutual_escrow') continue;

    const hasIncomingFresh = m.is_test
      ? Boolean(m.wave_code_submitted_at)
      : isCodeTimestampFreshToday(m.wave_code_submitted_at, todayIso);
    if (!hasIncomingFresh) continue;

    const outRec = m.assigned_recipient_id ? byId.get(m.assigned_recipient_id) : undefined;
    const outgoingFulfilled = Boolean(
      !outRec ||
        outRec.is_excluded ||
        outRec.covered_by_reserve_id ||
        outRec.gift_status === 'picked_up' ||
        outRec.gift_status === 'code_sent' ||
        Boolean(outRec.wave_unlocked_at) ||
        (outRec.is_test
          ? Boolean(outRec.wave_code_submitted_at)
          : isCodeTimestampFreshToday(outRec.wave_code_submitted_at, todayIso)),
    );
    if (!outgoingFulfilled) continue;

    await releaseSingleRescueMember({ recipientId: m.id, unlockedAt: nowIso });
    released += 1;
    const freshM = (await getParticipantRowById(m.id)) ?? m;
    const ticket = buildTicketPickupCardForRecipient(freshM, {
      extraCaption:
        '\n\n(Вы уже сдали код для своего получателя, и ваш Санта тоже загрузил код — ваш подарок открыт досрочно!)',
    });
    await notifyParticipant({
      participantId: freshM.id,
      title: '🔓 Ваш код выдачи открыт!',
      body: ticket.caption,
      qrImageDataUrl: ticket.cardImageDataUrl,
      buttons: ticket.buttons,
    });
    if (!freshM.is_test) {
      void notifyAdminTelegram(
        `🔓 Досрочный код открыт (${formatWaveLabelForAdmin(waveGroupId)}): ${freshM.nick} (свою часть уже сдал(а), не держим в сейфе).`,
        ADMIN_CONTROL_BUTTONS,
      ).catch(() => {});
    }
  }

  return released;
}

export async function runPvzStorageMonitorTick(): Promise<void> {
  const { hour } = getKrasnoyarskHourMinute();
  if (hour < 9 || hour >= QR_WINDOW_END_HOUR) return;

  const allRows = await getAllParticipantRows();
  const byId = new Map(allRows.map((r) => [r.id, r]));
  const santaByRecId = new Map<string, ParticipantRow>();
  for (const r of allRows) {
    if (!r.is_excluded && !r.is_reserve_santa && r.assigned_recipient_id) {
      santaByRecId.set(r.assigned_recipient_id, r);
    }
  }

  const todayIso = getKrasnoyarskTodayIso();
  const nowMs = Date.now();

  for (const rec of allRows) {
    if (rec.is_test || rec.is_excluded || rec.is_reserve_santa) continue;
    const santa = rec.covered_by_reserve_id
      ? byId.get(rec.covered_by_reserve_id)
      : santaByRecId.get(rec.id);

    // 1) Monitor active_owed / mutual_escrow follow-through once rescued recipient's outgoing gift arrives
    if (rec.early_rescue_state === 'active_owed' || rec.early_rescue_state === 'mutual_escrow') {
      const recOutgoing = rec.assigned_recipient_id ? byId.get(rec.assigned_recipient_id) : undefined;
      if (
        !recOutgoing ||
        recOutgoing.is_excluded ||
        recOutgoing.covered_by_reserve_id ||
        recOutgoing.gift_status === 'picked_up' ||
        recOutgoing.gift_status === 'code_sent'
      ) {
        if (recOutgoing?.gift_status === 'picked_up') {
          await setParticipantEarlyRescueState(rec.id, 'completed');
        }
      } else if (
        recOutgoing.gift_status === 'arrived_pvz' ||
        recOutgoing.gift_status === 'pickup_day_chosen'
      ) {
        if (!recOutgoing.wave_code_submitted_at) {
          const arrivedMs = recOutgoing.pvz_arrived_at ? Date.parse(recOutgoing.pvz_arrived_at) : NaN;
          const hoursInPvz = Number.isFinite(arrivedMs) ? (nowMs - arrivedMs) / 3600_000 : 0;
          const recMask = parseRemindedMask(rec.wave_reminded_mask);
          const dailyToken = `owed_remind:${todayIso}`;
          if (!recMask.has(dailyToken)) {
            await appendWaveRemindedToken(rec.id, dailyToken);
            await notifyParticipant({
              participantId: rec.id,
              title: `🔔 Подарок для ${recOutgoing.nick} уже в ПВЗ — отправьте код выдачи!`,
              body:
                `Напоминаем: вы уже забрали свой подарок досрочно.\n` +
                `Подарок для вашего получателя ${recOutgoing.nick} уже ждёт в ПВЗ — пожалуйста, откройте приложение и отправьте свежий сегодняшний скриншот QR / штрих-кода кнопкой ниже (с 08:00 до 20:00):`,
              buttons: [[{ text: `🔑 Отправить код для ${recOutgoing.nick}`, action: 'santa_send_code' }]],
            });
          }
          const adminOverdueToken = `early_owed_overdue:${recOutgoing.id}`;
          if (hoursInPvz >= 48 && !recMask.has(adminOverdueToken)) {
            await appendWaveRemindedToken(rec.id, adminOverdueToken);
            void notifyAdminTelegram(
              `⚠️ КОНТРОЛЬ ЧЕСТНОСТИ: ${rec.nick} уже получил(а) свой подарок досрочно, но >2 дней не сдаёт код для ${recOutgoing.nick} (уже в ПВЗ)!`,
              ADMIN_CONTROL_BUTTONS,
            ).catch(() => {});
          }
        }
      }
    }

    // 2) Monitor PVZ storage deadline for gifts not yet released
    if (rec.gift_status !== 'arrived_pvz' && rec.gift_status !== 'pickup_day_chosen') continue;
    const deadlineDate = getEffectivePvzDeadlineDate(rec);
    const daysLeft = getDaysLeftUntilKrasnoyarskDate(deadlineDate);
    const recMask = parseRemindedMask(rec.wave_reminded_mask);

    // 12:00 (when <=2 days left) or last-day automatic safety release if Santa submitted code while recipient didn't tap pledge
    if (
      rec.early_rescue_state === 'pledge_required' &&
      daysLeft !== null &&
      (daysLeft <= 0 || (daysLeft <= 2 && hour >= 12)) &&
      rec.wave_code_submitted_at &&
      !rec.wave_unlocked_at
    ) {
      const safetyToken = `pledge_safety_release:${deadlineDate}`;
      if (!recMask.has(safetyToken)) {
        await appendWaveRemindedToken(rec.id, safetyToken);
        await setParticipantEarlyRescueState(rec.id, 'active_owed');
        await releaseSingleRescueMember({ recipientId: rec.id, unlockedAt: new Date().toISOString() });
        const releaseReasonText =
          daysLeft <= 0
            ? `Сегодня истекает срок хранения в ПВЗ (${formatShortRuDate(deadlineDate)})`
            : `До конца хранения в ПВЗ осталось ${formatDaysLeftRu(daysLeft)} (до ${formatShortRuDate(deadlineDate)}) и уже 12:00`;
        const safetyTicket = buildTicketPickupCardForRecipient(rec, {
          extraCaption: `\n\n${releaseReasonText}, поэтому код выдачи открыт автоматически — не забудьте потом отправить код вашему получателю!`,
        });
        await notifyParticipant({
          participantId: rec.id,
          title:
            daysLeft <= 0
              ? '🚨 ПОСЛЕДНИЙ ДЕНЬ ХРАНЕНИЯ В ПВЗ — забирайте подарок сегодня!'
              : `🚨 Срок хранения заканчивается (${formatDaysLeftRu(daysLeft)}) — код выдачи открыт!`,
          body: safetyTicket.caption,
          qrImageDataUrl: safetyTicket.cardImageDataUrl,
          buttons: safetyTicket.buttons,
        });
        void notifyAdminTelegram(
          `🚨 АВТО-СБРОС СЕЙФА (${daysLeft <= 0 ? 'последний день' : `12:00, ост. ${formatDaysLeftRu(daysLeft)}`}): ${rec.nick} (код открыт, чтобы посылка не уехала, обязательство на контроле).`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      }
      continue;
    }

    // 4-5 days remaining: ask Santa if storage can be extended in WB/Ozon app + warn admin
    if (daysLeft !== null && daysLeft >= 3 && daysLeft <= 5 && santa) {
      const warnToken = `pvz_warn5:${rec.id}:${deadlineDate}`;
      const santaMask = parseRemindedMask(santa.wave_reminded_mask);
      if (!santaMask.has(warnToken)) {
        await appendWaveRemindedToken(santa.id, warnToken);
        const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
        const recDist = normalizeDistrictId(rec.district, Number(rec.building));
        const shortPvz = getShortPvzLabel(rec.order_pvz_address || 'ПВЗ', recDist);
        const isExact = rec.pvz_storage_deadline_source === 'exact';
        await notifyParticipant({
          participantId: santa.id,
          title: `⏳ До конца хранения подарка в ПВЗ осталось ${formatDaysLeftRu(daysLeft)} (до ${formatShortRuDate(deadlineDate)})`,
          body:
            `Подарок для ${rec.nick} в ${mpLabel} (${shortPvz}) лежит в ПВЗ${isExact ? '' : ' (ориентир 12/14 дн.)'}.\n\n` +
            `Пожалуйста, загляните в приложение ${mpLabel}: до какого точного числа написано «Забрать до» и можно ли продлить хранение? Если до 1–2 дней волна ещё не выдастся, бот сам откроет безопасную досрочную выдачу.`,
          buttons: [
            [{ text: '📆 Указать / продлить дату «Забрать до»', action: 'santa_edit_storage' }],
            [{ text: '⏳ Продлить нельзя', action: 'santa_cannot_extend' }],
          ],
        });
        void notifyAdminTelegram(
          `⏳ Срок хранения ПВЗ (${formatDaysLeftRu(daysLeft)}, до ${formatShortRuDate(deadlineDate)}, ${isExact ? 'подтверждено' : 'приблизительно'}): ${santa.nick} → ${rec.nick} (${mpLabel} · ${shortPvz})`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      }
      continue;
    }

    // 1-2 days remaining: automatic early rescue only when storage deadline is confirmed or real arrival timestamp exists
    if (
      daysLeft !== null &&
      daysLeft <= 2 &&
      (rec.pvz_storage_deadline_source === 'exact' || Boolean(rec.pvz_arrived_at))
    ) {
      const rescueToken = `pvz_rescue2:${deadlineDate}`;
      if (!recMask.has(rescueToken) && !rec.early_rescue_state) {
        await appendWaveRemindedToken(rec.id, rescueToken);
        await triggerPvzEarlyRescue(rec.id);
      }
    }
  }

  // 3) Check waves where a participant blocked the bot and still hasn't delivered while other gifts expire soon
  const wavesMap = new Map<string, ParticipantRow[]>();
  for (const r of allRows) {
    if (r.is_test || r.is_excluded || r.is_reserve_santa || !r.wave_group_id) continue;
    const list = wavesMap.get(r.wave_group_id) ?? [];
    list.push(r);
    wavesMap.set(r.wave_group_id, list);
  }

  for (const [waveId, members] of wavesMap.entries()) {
    if (members.length < 2) continue;
    await releaseReadyEarlyRescueMembers(waveId);
    let minDaysLeft: number | null = null;
    let minDeadlineDate = '';
    for (const m of members) {
      if (m.gift_status !== 'arrived_pvz' && m.gift_status !== 'pickup_day_chosen') continue;
      if (m.pvz_storage_deadline_source !== 'exact' && !m.pvz_arrived_at) continue;
      const d = getEffectivePvzDeadlineDate(m);
      const dl = getDaysLeftUntilKrasnoyarskDate(d);
      if (dl !== null && (minDaysLeft === null || dl < minDaysLeft)) {
        minDaysLeft = dl;
        minDeadlineDate = d;
      }
    }
    if (minDaysLeft === null || minDaysLeft > 5 || !minDeadlineDate) continue;

    for (const santa of members) {
      if (!santa.bot_blocked_at || !santa.assigned_recipient_id) continue;
      const target = byId.get(santa.assigned_recipient_id);
      if (!target || target.is_excluded || target.covered_by_reserve_id) continue;
      if (target.gift_status !== 'ordered' && target.gift_status !== 'not_ordered') continue;

      const santaMask = parseRemindedMask(santa.wave_reminded_mask);
      const channelLabel = santa.bot_blocked_channel === 'max' ? 'MAX' : 'Telegram';
      const waveLabel = santa.wave_group_id ? `волна ${santa.wave_group_id.slice(-4)}` : 'волна';

      if (minDaysLeft <= 3) {
        const autoToken = `blocked_auto_excl:${minDeadlineDate}`;
        if (!santaMask.has(autoToken)) {
          await appendWaveRemindedToken(santa.id, autoToken);
          const { excludeAndSpliceBatch } = await import('./automation.ts');
          await excludeAndSpliceBatch([santa.id], 'auto', { reason: 'bot_blocked_storage' });
        }
        break;
      } else {
        const warnToken = `blocked_warn5:${minDeadlineDate}`;
        if (!santaMask.has(warnToken)) {
          await appendWaveRemindedToken(santa.id, warnToken);
          void notifyAdminTelegram(
            `🚫 РИСК ПОТЕРИ ПОДАРКА (${waveLabel}): ${santa.nick} заблокировал(а) бота (${channelLabel}), а подарок для ${target.nick} ещё в пути.\n` +
              `До возврата посылок в кругу осталось ${formatDaysLeftRu(minDaysLeft)} (до ${formatShortRuDate(minDeadlineDate)}). ` +
              `Если за ≤3 дн. бот не будет разблокирован и заказ не приедет — система автоматически исключит ${santa.nick} и перераспределит подарки внутри круга.`,
            ADMIN_CONTROL_BUTTONS,
          ).catch(() => {});
        }
      }
    }
  }
}

async function runPostPickupFollowupsTick(): Promise<void> {
  const { hour } = getKrasnoyarskHourMinute();
  // Send gentle reminders & promos only in Krasnoyarsk daytime (10:00–20:59)
  if (hour < 10 || hour >= 21) return;

  const allRows = await getAllParticipantRows();
  const byId = new Map(allRows.map((r) => [r.id, r]));
  const santaByRecId = new Map<string, ParticipantRow>();
  for (const r of allRows) {
    if (!r.is_excluded && !r.is_reserve_santa && r.assigned_recipient_id) {
      santaByRecId.set(r.assigned_recipient_id, r);
    }
  }
  const todayIso = getKrasnoyarskTodayIso();
  const nowMs = Date.now();

  for (const p of allRows) {
    if (p.is_test || p.is_excluded || p.is_reserve_santa) continue;

    // 1. Participant got their code, did NOT request fresh code for tomorrow, and hasn't tapped "Я забрал подарок!"
    if (p.gift_status === 'code_sent' && !p.fresh_code_requested_at) {
      const sentIso = p.code_sent_at || p.wave_unlocked_at;
      const sentMs = sentIso ? Date.parse(sentIso) : NaN;
      if (sentIso && Number.isFinite(sentMs)) {
        const elapsedHours = (nowMs - sentMs) / 3600_000;
        const sentDayIso = toKrasnoyarskIsoDate(sentIso);
        const day2Iso = addDaysToIso(sentDayIso, 2);
        const day4Iso = addDaysToIso(sentDayIso, 4);
        const mask = parseRemindedMask(p.wave_reminded_mask);
        const recDist = normalizeDistrictId(p.district, Number(p.building));
        const mpLabel = formatMarketplaceLabel(p.order_marketplace);
        const shortPvz = getShortPvzLabel(p.order_pvz_address || 'ПВЗ по заказу', recDist);
        const santa = p.covered_by_reserve_id
          ? byId.get(p.covered_by_reserve_id)
          : santaByRecId.get(p.id);

        if (elapsedHours >= 96 && todayIso >= day4Iso) {
          const token4 = `pickup_confirm_r4:${sentDayIso}`;
          if (!mask.has(token4)) {
            await appendWaveRemindedToken(p.id, token4);
            const deadlineDate = getEffectivePvzDeadlineDate(p);
            const daysLeft = getDaysLeftUntilKrasnoyarskDate(deadlineDate);
            const deadlineHint =
              daysLeft !== null
                ? ` (хранение примерно до ${formatShortRuDate(deadlineDate)}, осталось ${formatDaysLeftRu(daysLeft)})`
                : '';
            await notifyParticipant({
              participantId: p.id,
              title: '⚠️ Подарок всё ещё ждёт вас в ПВЗ!',
              body:
                `Код выдачи открылся ${formatShortRuDate(sentDayIso)} (прошло 4 дня)${deadlineHint}, но отметки «Получен» пока нет.\n\n` +
                `Пожалуйста, не тяните с походом в ${mpLabel} (${shortPvz}), чтобы подарок не уехал обратно на склад! Если уже забрали — отметьте кнопкой ниже, если нужен актуальный код — запросите свежий:`,
              buttons: [
                [{ text: '✅ Да, я забрал подарок!', action: 'rec_picked_up' }],
                [{ text: '🔁 Нужен свежий код на сегодня', action: 'rec_bad_code' }],
              ],
            });
            void notifyAdminTelegram(
              `⏳ 4 дня без отметки о получении: ${p.nick} (Санта: ${santa?.nick || '—'}, ${mpLabel} · ${shortPvz}, код открыт ${formatShortRuDate(sentDayIso)}${deadlineHint}).`,
              ADMIN_CONTROL_BUTTONS,
            ).catch(() => {});
          }
        } else if (elapsedHours >= 48 && todayIso >= day2Iso) {
          const token2 = `pickup_confirm_r2:${sentDayIso}`;
          if (!mask.has(token2)) {
            await appendWaveRemindedToken(p.id, token2);
            await notifyParticipant({
              participantId: p.id,
              title: '🔔 Напоминание: вы уже забрали подарок из ПВЗ?',
              body:
                `Код выдачи приходил ${formatShortRuDate(sentDayIso)} (уже 2 дня назад), и вы не запрашивали свежий код.\n\n` +
                `Если уже забрали посылку в ${mpLabel} (${shortPvz}) и просто забыли нажать кнопку — отметьте это прямо сейчас (Санте сразу придёт радостная отметка).\n` +
                `А если ещё собираетесь зайти в ПВЗ — нажмите «Нужен свежий код», чтобы получить актуальный код на сегодня:`,
              buttons: [
                [{ text: '✅ Да, я забрал подарок!', action: 'rec_picked_up' }],
                [{ text: '🔁 Нужен свежий код на сегодня', action: 'rec_bad_code' }],
              ],
            });
          }
          const santaCheckToken = `pickup_santa_check:${sentDayIso}`;
          if (santa && !mask.has(santaCheckToken)) {
            await appendWaveRemindedToken(p.id, santaCheckToken);
            await notifyParticipant({
              participantId: santa.id,
              title: `📦 Проверьте статус в ${mpLabel}: ${p.nick} уже забрал(а) подарок?`,
              body:
                `Код выдачи для ${p.nick} (${shortPvz}) открылся ${formatShortRuDate(sentDayIso)}, но отметки о получении пока нет.\n\n` +
                `Загляните, пожалуйста, в приложение ${mpLabel}: заказ уже «Получен» или всё ещё лежит в ПВЗ?`,
              buttons: [
                [{ text: '✅ В приложении «Получен»', action: 'santa_confirm_picked' }],
                [{ text: '⏳ Ещё лежит в ПВЗ', action: 'santa_still_in_pvz' }],
              ],
            });
          }
        } else if (elapsedHours >= 24 && todayIso > sentDayIso) {
          const token1 = `pickup_confirm_r1:${sentDayIso}`;
          if (!mask.has(token1)) {
            await appendWaveRemindedToken(p.id, token1);
            await notifyParticipant({
              participantId: p.id,
              title: '🎁 Вы уже забрали свой подарок?',
              body:
                `Вчера (${formatShortRuDate(sentDayIso)}) открылся ваш код выдачи в ${mpLabel} (${shortPvz}), и вы не запрашивали замену.\n\n` +
                `Если подарок уже у вас, но вы забыли отметить — нажмите «✅ Да, я забрал подарок!» ниже.\n` +
                `А если забираете сегодня — нажмите «🔁 Нужен свежий код» (старый вчерашний код уже не подойдёт):`,
              buttons: [
                [{ text: '✅ Да, я забрал подарок!', action: 'rec_picked_up' }],
                [{ text: '🔁 Нужен свежий код на сегодня', action: 'rec_bad_code' }],
              ],
            });
          }
        }
      }
      continue;
    }

    // 2. Participant picked up gift cleanly (no issue): send gentle cuddle.su promo once (~20 min after pickup if not sent after thank-you)
    if (p.gift_status === 'picked_up' && !p.issue_note && p.picked_up_at) {
      const pickedMs = Date.parse(p.picked_up_at);
      if (!Number.isFinite(pickedMs) || nowMs - pickedMs < 20 * 60_000) continue;
      const mask = parseRemindedMask(p.wave_reminded_mask);
      if (!mask.has('cuddle_promo_sent')) {
        await sendCuddlePromoIfEligible(p.id);
      }
    }
  }
}

// Background scheduler for wave voting timeouts, 09:00/12:00/13:45/17:00/19:00 nudges & 22:00 reset, 19:30 evening, 4d delivery & 2h SLA
let reminderLoopStarted = false;
export function startPickupDayReminderLoop(): void {
  if (reminderLoopStarted) return;
  reminderLoopStarted = true;

  const checkDue = async () => {
    try {
      await runWaveSchedulerTick({ onlyTest: false });
      await runPvzStorageMonitorTick();
      await runUnorderedOrderEscalationTick();
      await runWaitingRecipientReassuranceTick();
      await runPostPickupFollowupsTick();

      // Legacy fallback for non-wave / Reserve Santa recipients
      const hour = getKrasnoyarskHour();
      if (hour < 9 || hour >= QR_WINDOW_END_HOUR) return;

      const todayIso = getKrasnoyarskTodayIso();
      const dueRecipients = await getDuePickupReminders(todayIso);

      for (const rec of dueRecipients) {
        if (rec.wave_group_id) continue;
        const santa = await getActiveSantaForRecipient(rec);
        await setSantaRemindedDay(rec.id, todayIso);
        if (!santa) continue;

        const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
        const pvz = rec.order_pvz_address || 'ПВЗ';
        await notifyParticipant({
          participantId: santa.id,
          title: `☀️ Доброе утро! Сегодня ${rec.nick} идёт за подарком`,
          body:
            `Выбранный день получения (${rec.pickup_day_label || todayIso}) наступил! ПВЗ: ${mpLabel}, ${pvz}.\n\n` +
            `Пожалуйста, откройте приложение ${mpLabel} и отправьте получателю свежий сегодняшний скриншот QR-кода или штрих-кода (принимаем с 08:00 до 20:00):`,
          buttons: [
            [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
            [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
          ],
        });
      }
    } catch (err) {
      console.error('[Reminder Loop] Error:', err);
    }
  };

  setTimeout(() => void checkDue(), 15_000);
  setInterval(() => void checkDue(), 5 * 60_000);
}

// ============================================================================
// DRAW MESSAGE BUILDER & @MONDARKINK TG PREVIEW HELPERS
// ============================================================================

export type DrawPreviewScenario = 'coffee' | 'car_brush' | 'surprise' | 'custom';

export const DRAW_PREVIEW_PRESETS: Record<
  'coffee' | 'car_brush' | 'surprise',
  {
    label: string;
    nick: string;
    building: number;
    entrance: number;
    district: DistrictId;
    interests: string;
    wishes: string;
  }
> = {
  coffee: {
    label: '☕ Кофе',
    nick: 'Мария (тест)',
    building: 3,
    entrance: 1,
    district: 'svetly',
    interests: 'кофе, уютные вечера, чтение',
    wishes: 'Кофе в зёрнах или дрип-пакеты',
  },
  car_brush: {
    label: '🚗 Щётка для авто',
    nick: 'Алексей (тест)',
    building: 105,
    entrance: 2,
    district: 'preobrazhensky',
    interests: 'автомобиль, зимние поездки',
    wishes: 'Щётка для авто со скребком от снега',
  },
  surprise: {
    label: '🎁 Сюрприз',
    nick: 'Ольга (тест)',
    building: 7,
    entrance: 1,
    district: 'svetly',
    interests: 'уют, дом, приятные мелочи',
    wishes: 'Любой новогодний сюрприз на ваш вкус',
  },
};

export function formatDrawAssignmentTexts(params: {
  recipientNick: string;
  building: number;
  entrance: number;
  district: DistrictId;
  interests: string;
  wishes: string;
  recommendationsCount: number;
  isTestPreview?: boolean;
}): { title: string; body: string; telegramHtml: string } {
  const meta = getDistrictMeta(params.district);
  const wbSummary = getDistrictPvzSummary('wb', params.district);
  const ozonSummary = getDistrictPvzSummary('ozon', params.district);
  const recHouse = getHouseName(params.building);

  const title = `Жеребьёвка «Тайного Санты» (${meta.shortName}) состоялась!`;
  const testPrefix = params.isTestPreview
    ? '🧪 [ТЕСТ-ПРЕВЬЮ УВЕДОМЛЕНИЯ 11 ДЕКАБРЯ]\n\n'
    : '';

  const body =
    testPrefix +
    `🎄 Ваш получатель — ${params.recipientNick} (${recHouse}, подъезд ${params.entrance})\n` +
    `🤍 Интересы: ${params.interests}\n` +
    `🎁 Пожелания: ${params.wishes}\n\n` +
    `📌 Короткая инструкция (800–1000 ₽):\n` +
    `• Закажите до ${ORDER_DEADLINE_LABEL} с быстрой доставкой по РФ (до 27 дек):\n` +
    `  — WB: ${wbSummary}\n` +
    `  — Ozon: ${ozonSummary}\n` +
    `• Выбирайте ПВЗ, где нет ваших личных покупок.\n` +
    `• Когда посылки группы приедут, выберете день выдачи и загрузите коды — чем быстрее, тем раньше откроются подарки (ПВЗ до 21:00).\n` +
    `⚠️ После заказа нажмите «Я заказал» ниже (иначе исключение ${AUTO_EXCLUDE_DEADLINE_LABEL}).` +
    (params.recommendationsCount > 0
      ? `\n\n👇 Варианты подарка под анкету:`
      : '');

  const testHtmlPrefix = params.isTestPreview
    ? `\n🧪 <i>Тест-превью уведомления 11 декабря</i>`
    : '';
  const telegramHtml =
    `🎄 <b>Жеребьёвка «Тайного Санты» (${escapeTgHtml(meta.shortName)}) состоялась!</b>` +
    testHtmlPrefix +
    `\n\nВаш получатель — <b>${escapeTgHtml(params.recipientNick)}</b> (${escapeTgHtml(recHouse)}, подъезд ${params.entrance})\n` +
    `🤍 <b>Интересы:</b> ${escapeTgHtml(params.interests)}\n` +
    `🎁 <b>Пожелания:</b> ${escapeTgHtml(params.wishes)}\n\n` +
    `<blockquote>📌 <b>Короткая инструкция (800–1000 ₽):</b>\n` +
    `• Закажите до <b>${escapeTgHtml(ORDER_DEADLINE_LABEL)}</b> с быстрой доставкой по РФ (до 27 дек):\n` +
    `  — <b>WB:</b> ${escapeTgHtml(wbSummary)}\n` +
    `  — <b>Ozon:</b> ${escapeTgHtml(ozonSummary)}\n` +
    `• Выбирайте ПВЗ, где нет ваших личных покупок.\n` +
    `• Когда посылки группы приедут, выберете день выдачи и загрузите коды — чем быстрее, тем раньше откроются подарки (ПВЗ до 21:00).\n` +
    `⚠️ После заказа нажмите «Я заказал» ниже (иначе исключение ${escapeTgHtml(AUTO_EXCLUDE_DEADLINE_LABEL)}).</blockquote>` +
    (params.recommendationsCount > 0
      ? `\n\n👇 <b>Варианты подарка под анкету:</b>`
      : '');

  return { title, body, telegramHtml };
}

export async function buildDrawNotificationBody(params: {
  recipientId?: string;
  recipientNick: string;
  building: number;
  entrance: number;
  district: DistrictId;
  interests: string;
  wishes: string;
  isTestPreview?: boolean;
}): Promise<{
  title: string;
  body: string;
  telegramHtml: string;
  buttons: ButtonRows;
  recommendations: RecommendedGiftItem[];
  recommendationsCount: number;
  wbCount: number;
  ozonCount: number;
}> {
  const [activeOffers, settings] = await Promise.all([
    getActiveAffiliateOffers(),
    getSettings(),
  ]);

  const diag = matchGiftOffersWithDiagnostics(
    { id: params.recipientId, nick: params.recipientNick, interests: params.interests, wishes: params.wishes },
    activeOffers,
    { limit: 3, affiliateSettings: settings.affiliate },
  );

  const { title, body, telegramHtml } = formatDrawAssignmentTexts({
    recipientNick: params.recipientNick,
    building: params.building,
    entrance: params.entrance,
    district: params.district,
    interests: params.interests,
    wishes: params.wishes,
    recommendationsCount: diag.recommendations.length,
    isTestPreview: params.isTestPreview,
  });

  const buttons: ButtonRows = [
    [
      { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
      { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
    ],
    [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
  ];

  return {
    title,
    body,
    telegramHtml,
    buttons,
    recommendations: diag.recommendations,
    recommendationsCount: diag.recommendations.length,
    wbCount: diag.recommendations.filter((r) => r.marketplace === 'wb').length,
    ozonCount: diag.recommendations.filter((r) => r.marketplace === 'ozon').length,
  };
}

export async function resolveTelegramChatForUsername(username?: string): Promise<string | null> {
  const clean = (username || 'mondarink').trim().replace(/^@/, '').toLowerCase();
  if (clean) {
    const saved = await getTelegramUsernameChatId(clean);
    if (saved) return saved;

    const rows = await getAllParticipantRows();
    const matched = rows.find(
      (r) =>
        Boolean(r.telegram_chat_id) &&
        ((r.telegram_username && r.telegram_username.trim().replace(/^@/, '').toLowerCase() === clean) ||
          r.nick.trim().replace(/^@/, '').toLowerCase() === clean),
    );
    if (matched?.telegram_chat_id) {
      return matched.telegram_chat_id;
    }
  }

  if (TELEGRAM_ADMIN_CHAT_ID && (!clean || clean === 'mondarink')) {
    return TELEGRAM_ADMIN_CHAT_ID;
  }
  return null;
}

async function isAuthorizedTelegramAdmin(chatId: string, tgUsername?: string | null): Promise<boolean> {
  if (TELEGRAM_ADMIN_CHAT_ID && chatId === TELEGRAM_ADMIN_CHAT_ID) return true;
  const clean = tgUsername?.trim().replace(/^@/, '').toLowerCase() || '';
  if (clean === 'mondarink') return true;
  const mondarinkChat = await getTelegramUsernameChatId('mondarink');
  if (mondarinkChat && mondarinkChat === chatId) return true;
  const settings = await getSettings();
  if (clean && settings.helpers?.some((h) => h.nick.trim().replace(/^@/, '').toLowerCase() === clean)) {
    return true;
  }
  return false;
}

const ADMIN_TEST_DRAW_BUTTONS: ButtonRows = [
  [
    { text: '☕ Тест: Кофе', action: 'admin_test_draw:coffee' },
    { text: '🚗 Тест: Щётка для авто', action: 'admin_test_draw:car_brush' },
  ],
  [
    { text: '🎁 Тест: Сюрприз', action: 'admin_test_draw:surprise' },
    { text: '📦 Все 3 сразу', action: 'admin_test_draw:all' },
  ],
];

export async function sendDrawPreviewToTelegram(params: {
  chatId: string;
  scenario: DrawPreviewScenario | 'all';
  customInterests?: string;
  customWishes?: string;
}): Promise<{
  sentCount: number;
  previews: Array<{
    scenario: string;
    label: string;
    title: string;
    body: string;
    recommendations: RecommendedGiftItem[];
    recommendationsCount: number;
    wbCount: number;
    ozonCount: number;
  }>;
}> {
  const scenariosToSend: Array<'coffee' | 'car_brush' | 'surprise' | 'custom'> =
    params.scenario === 'all'
      ? ['coffee', 'car_brush', 'surprise']
      : [params.scenario];

  const previews: Array<{
    scenario: string;
    label: string;
    title: string;
    body: string;
    recommendations: RecommendedGiftItem[];
    recommendationsCount: number;
    wbCount: number;
    ozonCount: number;
  }> = [];

  let sentCount = 0;
  for (const sc of scenariosToSend) {
    const preset = sc === 'custom' ? DRAW_PREVIEW_PRESETS.coffee : DRAW_PREVIEW_PRESETS[sc];
    const interests =
      sc === 'custom' && params.customInterests?.trim()
        ? params.customInterests.trim()
        : preset.interests;
    const wishes =
      sc === 'custom' && params.customWishes?.trim()
        ? params.customWishes.trim()
        : preset.wishes;

    const payload = await buildDrawNotificationBody({
      recipientNick: sc === 'custom' ? 'Сосед (тест)' : preset.nick,
      building: preset.building,
      entrance: preset.entrance,
      district: preset.district,
      interests,
      wishes,
      isTestPreview: true,
    });

    const fullText = `${payload.title}\n\n${payload.body}`;
    previews.push({
      scenario: sc,
      label: sc === 'custom' ? 'Свой запрос' : preset.label,
      title: payload.title,
      body: payload.body,
      recommendations: payload.recommendations,
      recommendationsCount: payload.recommendationsCount,
      wbCount: payload.wbCount,
      ozonCount: payload.ozonCount,
    });

    if (params.chatId) {
      const hasRecs = payload.recommendations.length > 0;
      const ok = await sendTelegramText(
        params.chatId,
        payload.telegramHtml,
        hasRecs ? undefined : toTgKeyboard(payload.buttons),
        'HTML',
        { is_disabled: true },
      );
      if (ok) {
        sentCount += 1;
        if (hasRecs) {
          const cardsSent = await sendGiftRecommendationCards(
            'telegram',
            params.chatId,
            payload.recommendations,
            payload.buttons,
          );
          sentCount += cardsSent;
          if (cardsSent === 0) {
            await sendTelegramText(params.chatId, '👇 Отметить заказ и статус:', toTgKeyboard(payload.buttons));
          }
        }
      }
    }
  }

  return { sentCount, previews };
}

// ============================================================================
// BOT INTERACTIVE MESSAGE BUILDERS & ACTION HANDLERS (TG + MAX PARITY)
// ============================================================================

async function renderSantaTargetView(me: ParticipantRow): Promise<{
  text: string;
  telegramHtml?: string;
  buttons: ButtonRows;
  recommendations?: RecommendedGiftItem[];
}> {
  if (me.is_excluded) {
    return {
      text:
        '⛔ Ваше участие в «Тайном Санте» аннулировано, так как подарок соседу не был заказан вовремя.\n\n' +
        'По всем вопросам напишите @mondarink.',
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  const rec = await getRecipientForSanta(me);
  if (!rec) {
    return {
      text: '🎲 Жеребьёвка пройдёт 11 декабря — сразу после неё сюда придёт анкета вашего получателя и его пожелания!',
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  const districtShort = getDistrictMeta(recDistrict).shortName;
  const recHouse = getHouseName(Number(rec.building));
  const baseCard =
    `🎁 Ваш получатель (${districtShort}): ${rec.nick} (${recHouse}, подъезд ${rec.entrance})\n` +
    `🤍 Интересы: ${rec.interests}\n` +
    `🎁 Пожелания: ${rec.wishes}\n\n`;

  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const pvz = rec.order_pvz_address ? getShortPvzLabel(rec.order_pvz_address, recDistrict) : '—';
  const wbSummary = getDistrictPvzSummary('wb', recDistrict);
  const ozonSummary = getDistrictPvzSummary('ozon', recDistrict);

  if (rec.gift_status === 'pending' || rec.gift_status === 'issue') {
    const [activeOffers, settings] = await Promise.all([
      getActiveAffiliateOffers(),
      getSettings(),
    ]);
    const recs = matchGiftOffersForRecipient(
      { id: rec.id, nick: rec.nick, interests: rec.interests, wishes: rec.wishes },
      activeOffers,
      { limit: 3, affiliateSettings: settings.affiliate },
    );

    const telegramHtml =
      `🎁 <b>Ваш получатель (${escapeTgHtml(districtShort)}):</b> <b>${escapeTgHtml(rec.nick)}</b> (${escapeTgHtml(recHouse)}, подъезд ${rec.entrance})\n` +
      `🤍 <b>Интересы:</b> ${escapeTgHtml(rec.interests)}\n` +
      `🎁 <b>Пожелания:</b> ${escapeTgHtml(rec.wishes)}\n\n` +
      `<blockquote>📌 <b>Короткая инструкция (800–1000 ₽):</b>\n` +
      `• Закажите до <b>${escapeTgHtml(ORDER_DEADLINE_LABEL)}</b> с быстрой доставкой по РФ (до 27 дек):\n` +
      `  — <b>WB:</b> ${escapeTgHtml(wbSummary)}\n` +
      `  — <b>Ozon:</b> ${escapeTgHtml(ozonSummary)}\n` +
      `• Выбирайте ПВЗ без ваших личных заказов.\n` +
      `⚠️ После заказа нажмите «Я заказал» ниже (иначе исключение ${escapeTgHtml(AUTO_EXCLUDE_DEADLINE_LABEL)}).</blockquote>` +
      (recs.length > 0 ? `\n\n👇 <b>Варианты подарка под анкету:</b>` : '');

    return {
      text:
        baseCard +
        `📌 КОРОТКАЯ ИНСТРУКЦИЯ (800–1000 ₽):\n` +
        `• Закажите до ${ORDER_DEADLINE_LABEL} с быстрой доставкой по РФ (до 27 дек):\n` +
        `  — WB: ${wbSummary}\n` +
        `  — Ozon: ${ozonSummary}\n` +
        `• Выбирайте ПВЗ, где нет ваших личных покупок.\n` +
        `⚠️ После заказа нажмите «Я заказал» ниже (иначе исключение ${AUTO_EXCLUDE_DEADLINE_LABEL}).` +
        (recs.length > 0 ? `\n\n👇 Варианты подарка под анкету:` : ''),
      telegramHtml,
      buttons: [
        [
          { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
          { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
        ],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
      recommendations: recs,
    };
  }

  if (rec.gift_status === 'ordered') {
    const etaLine =
      rec.order_eta_label && rec.order_eta_label !== 'Пока не точно'
        ? `📅 Примерно приедет: ${rec.order_eta_label}\n`
        : `📅 Дата доставки ещё не указана — укажите, чтобы волна знала сроки!\n`;
    return {
      text:
        baseCard +
        `📦 Статус: Заказ оформлен (${mpLabel}, ПВЗ ${pvz}).\n` +
        etaLine +
        `\n📌 Что делать дальше:\n` +
        `1. Когда в приложении ${mpLabel} статус станет «Готов к выдаче» — нажмите кнопку «📦 Подарок приехал в ПВЗ» ниже.\n` +
        `2. ⚠️ Код и скриншот QR сейчас делать НЕ нужно — на WB/Ozon они меняются каждый день, свежий код понадобится только в день выдачи.\n` +
        `Укажите дату прибытия или измените ПВЗ кнопками ниже:`,
      buttons: [
        [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
        [
          {
            text:
              rec.order_eta_label && rec.order_eta_label !== 'Пока не точно'
                ? '📅 Изменить дату доставки'
                : '📅 Когда приедет товар',
            action: 'santa_edit_eta',
          },
          { text: '📍 Изменить ПВЗ', action: 'santa_change_pvz' },
        ],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    };
  }

  const deadlineDate = getEffectivePvzDeadlineDate(rec);
  const daysLeft = getDaysLeftUntilKrasnoyarskDate(deadlineDate);
  const storageLine =
    rec.gift_status !== 'picked_up'
      ? `⏳ Хранится в ПВЗ до ${formatShortRuDate(deadlineDate)} (${formatDaysLeftRu(daysLeft)}, ${
          rec.pvz_storage_deadline_source === 'exact' ? 'подтверждено вами' : 'приблизительно 12/14 дн.'
        }).\n`
      : '';

  if (rec.gift_status === 'arrived_pvz') {
    const isUrgentRescueSend =
      Boolean(rec.reordered_at) ||
      me.early_rescue_state === 'mutual_escrow' ||
      me.early_rescue_state === 'active_owed' ||
      (rec.early_rescue_state &&
        ['mutual_escrow', 'pledge_required', 'active_owed', 'completed'].includes(rec.early_rescue_state));
    const recWave = await buildWaveSummaryForParticipant(rec);
    if (recWave && !rec.reordered_at) {
      const remainingCount = Math.max(0, recWave.totalMembers - recWave.arrivedCount);
      const etaHint = recWave.latestEtaLabel
        ? ` · примерно ждём до ${recWave.latestEtaLabel}${
            recWave.unknownEtaCount && recWave.unknownEtaCount > 0
              ? ` (ещё ${recWave.unknownEtaCount} без точной даты)`
              : ''
          }`
        : recWave.unknownEtaCount && recWave.unknownEtaCount > 0
          ? ' · примерные даты доставки уточняются'
          : '';
      const waitNote = isUrgentRescueSend
        ? `🚨 Включена досрочная выдача — можете отправить свежий скриншот QR / штрих-кода картинкой прямо сейчас!\n`
        : !recWave.day1Date || !recWave.day2Date
          ? `1. Ждём прибытия всех подарков круга: в ПВЗ уже ${recWave.arrivedCount} из ${recWave.totalMembers}, осталось ${remainingCount}${
              remainingCount === 1 && recWave.totalMembers >= 3 ? ' (последний подарок!)' : ''
            }${etaHint}. Как только все приедут — сразу откроется голосование за общий день!\n`
          : `1. Голосование за день уже идёт (${recWave.votedCount} из ${recWave.totalMembers} проголосовали${
              rec.wave_vote ? ', ваш получатель уже проголосовал' : ''
            }) — как только определят день, бот напишет вам.\n`;
      return {
        text:
          baseCard +
          `📍 Статус: Подарок уже в ПВЗ (${mpLabel}, ${pvz}).\n` +
          storageLine +
          `\n📌 Что делать дальше:\n` +
          waitNote +
          `2. Заранее скриншот QR-кода делать не нужно — на WB и Ozon он обновляется каждые сутки.\n` +
          `3. В день выдачи (приём с 08:00 до 20:00, в 09:00 бот напомнит) откроете ${mpLabel} и отправите свежий сегодняшний скриншот.`,
        buttons: [
          ...(isUrgentRescueSend
            ? [[{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }]]
            : recWave.day1Date && recWave.day2Date && !rec.wave_vote
              ? [[{ text: '🔔 Напомнить проголосовать за день', action: 'santa_nudge_day' }]]
              : []),
          [
            { text: '📆 Указать «Забрать до»', action: 'santa_edit_storage' },
            { text: '📍 Исправить ПВЗ', action: 'santa_change_pvz' },
          ],
          [{ text: '🔄 Перезаказал(а) подарок', action: 'santa_reorder' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }
    return {
      text:
        baseCard +
        `📍 Статус: Подарок в ПВЗ (${mpLabel}, ${pvz}).\n` +
        storageLine +
        `\n📌 Что дальше:\n` +
        `1. Ждём, пока получатель выберет удобный день — мы напишем, как только он ответит.\n` +
        `2. Заранее скриншот QR делать не нужно (на WB и Ozon коды обновляются каждые сутки). Свежий скриншот отправите в день выдачи с 08:00 до 20:00.`,
      buttons: [
        ...(isUrgentRescueSend
          ? [[{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }]]
          : [[{ text: '🔔 Напомнить выбрать день', action: 'santa_nudge_day' }]]),
        [
          { text: '📆 Указать «Забрать до»', action: 'santa_edit_storage' },
          { text: '📍 Исправить ПВЗ', action: 'santa_change_pvz' },
        ],
        ...MAIN_MENU_BUTTONS,
      ],
    };
  }

  if (rec.gift_status === 'pickup_day_chosen') {
    const todayIso = getKrasnoyarskTodayIso();
    const isUrgentRescueTarget = Boolean(
      rec.early_rescue_state &&
        ['mutual_escrow', 'pledge_required', 'active_owed', 'completed'].includes(rec.early_rescue_state),
    );
    const isDayReached =
      Boolean(rec.fresh_code_requested_at) ||
      isUrgentRescueTarget ||
      me.early_rescue_state === 'mutual_escrow' ||
      me.early_rescue_state === 'active_owed' ||
      !rec.pickup_target_date ||
      rec.pickup_target_date <= todayIso;
    if (!isDayReached) {
      return {
        text:
          baseCard +
          `📅 День выдачи группы: ${rec.pickup_day_label || rec.pickup_target_date} (${mpLabel}, ${pvz}).\n` +
          storageLine +
          `\n📌 Что делать дальше:\n` +
          `1. Сейчас ничего отправлять и сохранять не нужно.\n` +
          `2. Заранее скриншот QR-кода делать не нужно — на WB и Ozon он обновляется каждые сутки.\n` +
          `3. В нужный день с 08:00 до 20:00 (в 09:00 бот пришлёт напоминание) откройте ${mpLabel} и отправьте свежий скриншот.`,
        buttons: [
          [{ text: '📆 Указать / продлить «Забрать до»', action: 'santa_edit_storage' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }

    const hasFreshSavedCode = me.is_test
      ? Boolean(rec.wave_code_submitted_at)
      : isCodeTimestampFreshToday(rec.wave_code_submitted_at, todayIso);
    if (hasFreshSavedCode && !rec.wave_unlocked_at && !rec.fresh_code_requested_at) {
      const waveSummary = await buildWaveSummaryForParticipant(me);
      return {
        text:
          baseCard +
          `🔐 Ваш свежий сегодняшний код уже загружен (${waveSummary ? `${waveSummary.submittedCount}/${waveSummary.totalMembers}` : '1'})!\n` +
          storageLine +
          `\n📌 Что дальше: просто ждите — как только все участники группы сдадут коды, получатели увидят их одновременно.`,
        buttons: [
          [{ text: '📆 Указать / продлить «Забрать до»', action: 'santa_edit_storage' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }

    const qrWindow = isQrSubmissionWindowOpen();
    if (!me.is_test && !qrWindow.open) {
      return {
        text:
          baseCard +
          `⏳ День выдачи: ${rec.pickup_day_label || 'сегодня'} (${mpLabel}, ${pvz}).\n` +
          storageLine +
          `\n${buildQrWindowClosedMessage(qrWindow.hour, qrWindow.minute)}`,
        buttons: [
          [{ text: '📆 Указать / продлить «Забрать до»', action: 'santa_edit_storage' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }

    return {
      text:
        baseCard +
        `🔑 Пора отправить код выдачи (${rec.pickup_day_label || 'сегодня'} · ${mpLabel}, ${pvz})!\n` +
        storageLine +
        `\nОткройте приложение ${mpLabel} прямо сейчас и пришлите свежий сегодняшний скриншот QR-кода или штрих-кода (принимаем с 08:00 до 20:00):`,
      buttons: [
        [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
        [{ text: '📆 Указать / продлить «Забрать до»', action: 'santa_edit_storage' }],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    };
  }

  if (rec.gift_status === 'code_sent') {
    const cleanSentCode = sanitizePickupCodeText(rec.pickup_code_text);
    return {
      text:
        baseCard +
        `🔑 Код для ${rec.nick} передан (${cleanSentCode || 'скриншот QR'}, ${mpLabel} · ${pvz}).\n` +
        storageLine +
        `\nЕсли в приложении обновился код или ${rec.nick} уже забрал(а) посылку — выберите ниже:`,
      buttons: [
        [{ text: `📦 ${rec.nick} уже забрал(а) заказ`, action: 'santa_confirm_picked' }],
        [{ text: `🔑 Отправить новый код для ${rec.nick}`, action: 'santa_send_code' }],
        [{ text: '🔄 Перезаказал(а) подарок', action: 'santa_reorder' }],
      ],
    };
  }

  return {
    text: baseCard + `🎉 Подарок вручён! Спасибо за участие в «Тайном Санте»!`,
    buttons: MAIN_MENU_BUTTONS,
  };
}

async function renderMyGiftView(me: ParticipantRow): Promise<{
  text: string;
  buttons: ButtonRows;
  qrImage?: string | null;
}> {
  if (me.is_excluded) {
    return {
      text:
        '⛔ Вы исключены из игры, так как подарок соседу не был заказан вовремя.\n\n' +
        'Получение подарка аннулировано. По вопросам напишите @mondarink.',
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  const settings = await getSettings();
  const myDistrict = normalizeDistrictId(me.district, Number(me.building));
  const districtPairedAt = settings.districts?.[myDistrict]?.pairedAt ?? settings.pairedAt;
  if (!districtPairedAt && !me.is_test && !me.assigned_recipient_id) {
    return {
      text:
        `🎲 Жеребьёвка (${getDistrictMeta(myDistrict).shortName}) пройдёт 11 декабря — после неё здесь появится статус вашего подарка.\n\n` +
        `Ваш PIN для входа на сайт santa.cuddle.su: ${me.pin_code}`,
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  const blocker = await getOutgoingMutualBlocker(me);
  if (blocker.blocked) {
    const incomingHint =
      me.gift_status === 'arrived_pvz' ||
      me.gift_status === 'pickup_day_chosen' ||
      me.gift_status === 'code_sent'
        ? '✅ Ваш подарок уже приехал в ПВЗ и ждёт!'
        : me.gift_status === 'ordered'
          ? '🛒 Ваш Санта уже оформил заказ для вас.'
          : '🎁 Ваш Санта скоро закажет подарок.';

    return {
      text:
        `${incomingHint}\n\n` +
        `━━━━━━━━━━━━━━\n` +
        `🔒 ПОЛУЧЕНИЕ ПОКА ЗАКРЫТО\n` +
        `Вы ещё не отметили заказ для соседа ${blocker.recipientNick || ''}.\n\n` +
        `Оформите подарок до ${ORDER_DEADLINE_LABEL} и нажмите «Заказал на WB / Ozon» в разделе «🎁 Кому я дарю» — сразу откроется выбор дня и получение вашего подарка.\n` +
        `━━━━━━━━━━━━━━`,
      buttons: [[{ text: '🛒 Отметить заказ соседу', action: 'santa_target' }]],
    };
  }

  const mpLabel = formatMarketplaceLabel(me.order_marketplace);
  const pvz = me.order_pvz_address ? getShortPvzLabel(me.order_pvz_address, myDistrict) : 'ПВЗ';
  const wave = await buildWaveSummaryForParticipant(me);

  const formatWaveProgressBlock = (w: WaveStatusSummary): string => {
    const orderedCnt = w.orderedCount ?? w.arrivedCount;
    const inTransitCnt = Math.max(0, w.totalMembers - w.arrivedCount);
    const lines: string[] = [
      `👥 ${w.waveLabel || 'Ваш круг'} (${w.totalMembers} чел.):`,
      `• Заказано: ${orderedCnt} из ${w.totalMembers}`,
      `• Уже в ПВЗ: ${w.arrivedCount} из ${w.totalMembers}`,
    ];
    if (inTransitCnt > 0) {
      if (w.latestEtaLabel) {
        lines.push(`• Ещё в пути (${inTransitCnt}): ждём примерно до ${w.latestEtaLabel}`);
      } else {
        lines.push(`• Ещё в пути: ${inTransitCnt} шт.`);
      }
      if (w.unknownEtaCount && w.unknownEtaCount > 0) {
        lines.push(`• Без точной даты: ${w.unknownEtaCount} шт.`);
      }
    }
    return lines.join('\n');
  };

  if (me.gift_status === 'pending') {
    return {
      text:
        `🎁 Статус: Ваш Тайный Санта выбирает и заказывает подарок!\n` +
        `Мы сразу напишем, когда заказ будет оформлен.\n\n` +
        (wave ? `${formatWaveProgressBlock(wave)}\n\n` : '') +
        `Ваш PIN для сайта santa.cuddle.su: ${me.pin_code}`,
      buttons: wave
        ? [[{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }], ...MAIN_MENU_BUTTONS]
        : MAIN_MENU_BUTTONS,
    };
  }

  if (me.gift_status === 'ordered') {
    const myEta =
      me.order_eta_label && me.order_eta_label !== 'Пока не точно'
        ? ` Примерно приедет: ${me.order_eta_label}.`
        : '';
    return {
      text:
        `🛒 Статус: Ваш подарок уже заказан (${mpLabel})!${myEta}\n` +
        `Ждём прибытия в ПВЗ — напишем, чтобы выбрать день получения.` +
        (wave ? `\n\n${formatWaveProgressBlock(wave)}` : ''),
      buttons: wave
        ? [[{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }], ...MAIN_MENU_BUTTONS]
        : MAIN_MENU_BUTTONS,
    };
  }

  if (me.gift_status === 'arrived_pvz') {
    if (me.early_rescue_state === 'mutual_escrow') {
      return {
        text:
          `🚨 Срок хранения вашего подарка в ПВЗ (${mpLabel} · ${pvz}) скоро заканчивается!\n\n` +
          `Подарок, который дарите вы, уже тоже приехал в ПВЗ. Отправьте сначала свежий сегодняшний скриншот QR / штрих-кода для вашего получателя (принимаем с 08:00 до 20:00) — и ваш подарок сразу откроется вне волны:`,
        buttons: [
          [{ text: '🔑 Отправить код получателю', action: 'santa_send_code' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }
    if (me.early_rescue_state === 'pledge_required') {
      return {
        text:
          `🚨 Срок хранения вашего подарка в ПВЗ (${mpLabel} · ${pvz}) скоро заканчивается!\n\n` +
          `Ваш подарок для соседа ещё в пути. Подтвердите обязательство выдать код по приезду его посылки — и мы сразу откроем вам подарок, как только ваш Санта отправит код:`,
        buttons: [
          [{ text: '✅ Обязуюсь выдать код по приезду', action: 'rec_rescue_pledge' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }
    if (wave) {
      if (!wave.day1Date || !wave.day2Date) {
        return {
          text:
            `📦 Ваш подарок приехал в ПВЗ (${mpLabel} · ${pvz})!\n\n` +
            `${formatWaveProgressBlock(wave)}\n\n` +
            `Как только приедут остальные подарки круга, сразу откроем выбор общего дня и выдадим коды всем одновременно!`,
          buttons: [
            [{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }],
            ...MAIN_MENU_BUTTONS,
          ],
        };
      }
      if (!wave.myVote) {
        const prompt = await buildWaveVotePromptPayload({
          member: me,
          day1Date: wave.day1Date,
          day2Date: wave.day2Date,
          day3Date: wave.day3Date,
          mode: 'view',
        });
        return {
          text: prompt.body,
          buttons: prompt.buttons,
        };
      }
      return {
        text:
          `✅ Ваш голос учтён! Ждём голоса остальных участников волны (${wave.votedCount}/${wave.totalMembers}).`,
        buttons: [
          [{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }

    const dayOptions = getPickupDayOptions();
    return {
      text:
        `📦 Подарок приехал в ПВЗ (${mpLabel} · ${pvz})!\n\n` +
        `Выберите удобный день получения — утром этого дня ваш Санта пришлёт свежий код выдачи:`,
      buttons: dayOptions.map((opt) => [
        {
          text: `📅 ${opt.label}`,
          action: `rec_day:${opt.offsetDays}`,
        },
      ]),
    };
  }

  if (me.gift_status === 'pickup_day_chosen') {
    if (me.early_rescue_state === 'mutual_escrow') {
      return {
        text:
          `🚨 Идёт досрочный безопасный обмен (срочный ПВЗ ${mpLabel} · ${pvz})!\n\n` +
          (me.wave_code_submitted_at
            ? 'Ваш Санта уже загрузил код для вас! Отправьте код для вашего получателя, и оба кода откроются сразу:'
            : 'Отправьте код для вашего получателя и дождитесь кода от вашего Санты:'),
        buttons: [
          [{ text: '🔑 Отправить код получателю', action: 'santa_send_code' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }
    if (me.early_rescue_state === 'pledge_required') {
      return {
        text:
          `🚨 Досрочная выдача (срочный ПВЗ ${mpLabel} · ${pvz})!\n\n` +
          `Подтвердите обязательство выдать код своему получателю по приезду его посылки — сразу после этого откроется ваш код:`,
        buttons: [
          [{ text: '✅ Обязуюсь выдать код по приезду', action: 'rec_rescue_pledge' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }
    if (me.fresh_code_requested_at) {
      return {
        text:
          `🔄 Запрос на свежий код уже отправлен вашему Санте (${mpLabel} · ${pvz})!\n\n` +
          `Дождитесь сообщения с кодом дома перед выходом в ПВЗ.`,
        buttons: MAIN_MENU_BUTTONS,
      };
    }
    if (wave && !wave.unlocked) {
      return {
        text:
          `📅 Общий день волны: ${me.pickup_day_label || 'скоро'} (${mpLabel} · ${pvz}).\n` +
          `🔐 Кодов в сейфе волны: ${wave.submittedCount} из ${wave.totalMembers}.\n\n` +
          (wave.recipientCodeSubmitted
            ? 'Код для вас уже в сейфе! Подарки откроются всем одновременно, как только сдадут все.'
            : 'В выбранный день чем быстрее все сдадут коды, тем раньше они откроются одновременно (ПВЗ работают до 21:00)!'),
        buttons: [
          ...(!wave.myCodeSubmitted
            ? [[{ text: '🔑 Отправить код получателю', action: 'santa_send_code' }]]
            : []),
          [{ text: '⭕ Схема моего круга', action: 'my_wave_circle' }],
          ...MAIN_MENU_BUTTONS,
        ],
      };
    }
    return {
      text:
        `📅 Выбранный день: ${me.pickup_day_label || 'скоро'} (${mpLabel} · ${pvz}).\n\n` +
        `Утром этого дня ваш Санта пришлёт свежий код выдачи!`,
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  if (me.gift_status === 'code_sent') {
    if (wave && !wave.unlocked) {
      return {
        text:
          `🔐 Идёт сбор кодов волны (${wave.submittedCount}/${wave.totalMembers}). Подарок откроется сразу после сдачи всех кодов!`,
        buttons: MAIN_MENU_BUTTONS,
      };
    }
    const ticket = buildTicketPickupCardForRecipient(me);
    return {
      text: `🔑 Пора за подарком!\n\n${ticket.caption}`,
      buttons: ticket.buttons,
      qrImage: ticket.cardImageDataUrl,
    };
  }

  if (me.gift_status === 'picked_up') {
    const thanksSent = parseRemindedMask(me.wave_reminded_mask).has('santa_thanks_sent');
    return {
      text:
        '🎉 Вы уже получили свой подарок! С наступающим Новым годом!' +
        (myDistrict === 'svetly' ? SVETLY_PICKUP_CHAT_INVITE : ''),
      buttons: thanksSent
        ? MAIN_MENU_BUTTONS
        : [[{ text: '💌 Передать спасибо Санте', action: 'rec_thanks' }], ...MAIN_MENU_BUTTONS],
    };
  }

  return {
    text: 'По вашему подарку есть уточнение — свяжитесь с организатором @mondarink.',
    buttons: MAIN_MENU_BUTTONS,
  };
}

async function handleBotAction(
  channel: 'telegram' | 'max',
  chatId: string,
  rawAction: string,
  tgUsername?: string | null,
): Promise<void> {
  const send = (text: string, buttons?: ButtonRows | false) =>
    channel === 'telegram'
      ? sendTelegramText(
          chatId,
          text,
          buttons === false ? undefined : toTgKeyboard(buttons ?? MAIN_MENU_BUTTONS),
        )
      : sendMaxText(
          chatId,
          text,
          buttons === false ? false : (buttons ?? MAIN_MENU_BUTTONS),
        );

  if (
    channel === 'telegram' &&
    (rawAction === 'admin_test_menu' ||
      rawAction === 'admin_waves' ||
      rawAction === 'admin_dolg' ||
      rawAction.startsWith('admin_test_draw:'))
  ) {
    const allowed = await isAuthorizedTelegramAdmin(chatId, tgUsername);
    if (!allowed) {
      await send('Эта команда доступна только организатору (@mondarink).');
      return;
    }
    if (rawAction === 'admin_waves') {
      const report = await buildAdminWavesReportText();
      await sendTelegramText(chatId, report, toTgKeyboard(ADMIN_CONTROL_BUTTONS));
      return;
    }
    if (rawAction === 'admin_dolg') {
      const report = await buildAdminDolgReportText();
      await sendTelegramText(chatId, report, toTgKeyboard(ADMIN_CONTROL_BUTTONS));
      return;
    }
    if (rawAction === 'admin_test_menu') {
      await sendTelegramText(
        chatId,
        '🧪 Выберите сценарий жеребьёвки (11 декабря) — сейчас пришлю вам точное сообщение, какое получат участники с вашими реферальными ссылками:',
        toTgKeyboard(ADMIN_TEST_DRAW_BUTTONS),
      );
      return;
    }
    const scRaw = rawAction.slice('admin_test_draw:'.length);
    const sc: DrawPreviewScenario | 'all' =
      scRaw === 'car_brush' || scRaw === 'surprise' || scRaw === 'all' ? scRaw : 'coffee';
    await sendDrawPreviewToTelegram({ chatId, scenario: sc });
    return;
  }

  const candidates =
    channel === 'telegram'
      ? await getParticipantsByTelegramChatId(chatId)
      : await getParticipantsByMaxChatId(chatId);

  if (candidates.length === 0) {
    await send(
      `Ваш ${channel === 'telegram' ? 'Telegram' : 'MAX'} пока не привязан к заявке.\n\n` +
        `Откройте сайт santa.cuddle.su, заполните анкету (или войдите по имени и PIN) и нажмите кнопку подключения бота.`,
    );
    return;
  }

  let targetId: string | null = null;
  let action = rawAction;
  if (rawAction.includes('|')) {
    const idx = rawAction.indexOf('|');
    targetId = rawAction.slice(0, idx).trim();
    action = rawAction.slice(idx + 1).trim();
  }

  if (!targetId && candidates.length > 1) {
    const pickerAction = action === 'santa_my_gift' || action === 'santa_code' ? 'santa_my_gift' : 'santa_target';
    const pickerButtons = candidates.map((c) => [
      {
        text: `${c.is_test ? '🧪 ' : '👤 '}${c.nick}`,
        action: `${c.id}|${pickerAction}`,
      },
    ]);
    await send(
      `👥 К вашему чату подключено ${candidates.length} анкет. Выберите, от чьего лица выполнить действие:`,
      pickerButtons,
    );
    return;
  }

  const me = targetId
    ? candidates.find((c) => c.id === targetId)
    : candidates[0];

  if (!me) {
    await send('Эта кнопка относится к другой или удалённой анкете.', MAIN_MENU_BUTTONS);
    return;
  }

  const isMultiAccount = candidates.length > 1 || Boolean(me.is_test);
  const sendForMe = (text: string, buttons?: ButtonRows) =>
    send(text, isMultiAccount ? prefixButtonsForParticipant(me.id, buttons ?? MAIN_MENU_BUTTONS) : buttons);

  if (me.is_excluded) {
    await sendForMe(
      '⛔ Ваше участие в игре аннулировано, так как подарок соседу не был заказан вовремя.\n\nПо вопросам напишите @mondarink.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_target') {
    const view = await renderSantaTargetView(me);
    const outButtons = isMultiAccount ? prefixButtonsForParticipant(me.id, view.buttons) : view.buttons;
    const hasRecs = Boolean(view.recommendations?.length);
    const sentOk =
      channel === 'telegram' && view.telegramHtml
        ? await sendTelegramText(
            chatId,
            view.telegramHtml,
            hasRecs ? undefined : toTgKeyboard(outButtons),
            'HTML',
            { is_disabled: true },
          )
        : await send(view.text, hasRecs ? false : outButtons);
    if (sentOk && hasRecs) {
      const sentCards = await sendGiftRecommendationCards(
        channel,
        chatId,
        view.recommendations!,
        outButtons,
      );
      if (sentCards === 0) {
        await sendForMe('👇 Отметить заказ и статус:', view.buttons);
      }
    }
    return;
  }

  if (action === 'santa_my_gift' || action === 'santa_code') {
    const view = await renderMyGiftView(me);
    const outButtons = isMultiAccount ? prefixButtonsForParticipant(me.id, view.buttons) : view.buttons;
    if (view.qrImage) {
      const ok =
        channel === 'telegram'
          ? await sendTelegramPhotoDataUrl(
              chatId,
              view.qrImage,
              view.text,
              toTgKeyboard(outButtons),
            )
          : await sendMaxPhotoDataUrl(chatId, view.qrImage, view.text, outButtons);
      if (ok) return;
    }
    await send(view.text, outButtons);
    return;
  }

  if (action === 'my_wave_circle') {
    const wave = await buildWaveSummaryForParticipant(me);
    if (!wave || !wave.circle) {
      await sendForMe(
        'Вы сейчас не состоите в волновом круге выдачи (или круг ещё не сформирован).',
        MAIN_MENU_BUTTONS,
      );
      return;
    }
    const pngDataUrl = renderAnonymizedWaveCirclePngDataUrl({ meNick: me.nick, wave });
    const inTransitCnt = Math.max(0, wave.totalMembers - wave.arrivedCount);
    const caption =
      `⭕ ${wave.waveLabel || 'Ваш круг выдачи'} (${wave.totalMembers} чел.)\n` +
      `На схеме показан только ваш ник — все остальные соседи скрыты.\n\n` +
      `• Заказано: ${wave.orderedCount ?? wave.arrivedCount} из ${wave.totalMembers}\n` +
      `• В ПВЗ: ${wave.arrivedCount} из ${wave.totalMembers}` +
      (inTransitCnt > 0 && wave.latestEtaLabel
        ? `\n• Ждём остальные примерно до: ${wave.latestEtaLabel}`
        : inTransitCnt === 0
          ? `\n• Все подарки круга уже в ПВЗ!`
          : '');
    const circleButtons: ButtonRows = [
      [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }, { text: '🎁 Кому я дарю', action: 'santa_target' }],
    ];
    const outButtons = isMultiAccount ? prefixButtonsForParticipant(me.id, circleButtons) : circleButtons;
    if (pngDataUrl) {
      const ok =
        channel === 'telegram'
          ? await sendTelegramPhotoDataUrl(chatId, pngDataUrl, caption, toTgKeyboard(outButtons))
          : await sendMaxPhotoDataUrl(chatId, pngDataUrl, caption, outButtons);
      if (ok) return;
    }
    await send(caption, outButtons);
    return;
  }

  if (action === 'wave_check_ok') {
    await appendWaveRemindedToken(me.id, 'pvz_paid_ok');
    const freshMe = (await getParticipantRowById(me.id)) ?? me;
    const wave = await buildWaveSummaryForParticipant(freshMe);
    if (!wave || !wave.day1Date || !wave.day2Date) {
      await sendForMe(
        '✅ Проверка сохранена! Как только все подарки круга приедут в ПВЗ, откроется выбор дня выдачи.',
        MAIN_MENU_BUTTONS,
      );
      return;
    }
    if (wave.agreedDate) {
      await sendForMe(
        `✅ Проверка сохранена! Общий день вашей волны уже зафиксирован: ${formatWaveDayLabel(wave.agreedDate)}.`,
        MAIN_MENU_BUTTONS,
      );
      return;
    }
    if (wave.myVote) {
      await sendForMe(
        `✅ Проверка сохранена! Ваш голос уже учтён (${wave.votedCount}/${wave.totalMembers}).`,
        MAIN_MENU_BUTTONS,
      );
      return;
    }
    const prompt = await buildWaveVotePromptPayload({
      member: freshMe,
      day1Date: wave.day1Date,
      day2Date: wave.day2Date,
      day3Date: wave.day3Date,
      mode: 'view',
    });
    await sendForMe(prompt.body, prompt.buttons);
    return;
  }

  if (action === 'santa_unpaid_help') {
    const rec = await getRecipientForSanta(me);
    const mpLabel = formatMarketplaceLabel(rec?.order_marketplace);
    await sendForMe(
      `💳 Если заказ для ${rec?.nick || 'соседа'} сейчас с «оплатой при получении»:\n\n` +
        `1. Если на привязанной карте уже есть деньги — ничего отменять не нужно! Получателю достаточно сказать сотруднику ПВЗ: «Спишите с привязанной карты».\n` +
        `2. Если удобнее оплатить заранее — откройте приложение ${mpLabel} и оплатите заказ онлайн.`,
      [
        [{ text: '✅ Понятно — перейти к выбору дня', action: 'wave_check_ok' }],
        [{ text: '↩️ Назад', action: 'santa_my_gift' }],
      ],
    );
    return;
  }

  if (action === 'rec_reorder_prompt') {
    await sendForMe(
      `💳 Если в ПВЗ сказали «товар не оплачен» — НЕ отказывайтесь!\n` +
        `Попробуйте сказать сотруднику: «Спишите с привязанной карты» (деньги у Санты на карте есть).\n\n` +
        `Если вы уже отказались от заказа и нужен перезаказ — нажмите кнопку ниже, мы сразу передадим Санте:`,
      [
        [{ text: '🔄 Да, отказался — нужен перезаказ', action: 'rec_reorder_confirm' }],
        [{ text: '↩️ Отмена', action: 'santa_my_gift' }],
      ],
    );
    return;
  }

  if (action === 'rec_reorder_confirm') {
    const santa = await getActiveSantaForRecipient(me);
    if (santa) {
      await notifyParticipant({
        participantId: santa.id,
        title: `🔄 ${me.nick} не смог(ла) забрать подарок (нужен перезаказ)`,
        body:
          `Получатель ${me.nick} отметил(а), что произошёл отказ на ПВЗ.\n\n` +
          `Оформите новый заказ (если на карте есть деньги — при новом заборе получатель сможет попросить списать с привязанной карты). Как только закажете — нажмите кнопку ниже, укажите ПВЗ и когда примерно приедет:`,
        buttons: [[{ text: '🔄 Перезаказал(а) подарок', action: 'santa_reorder' }]],
      });
    }
    if (!me.is_test) {
      void notifyAdminTelegram(
        `🔄 Отказ на ПВЗ: ${me.nick} запросил(а) перезаказ у Санты (${santa?.nick || '—'}).`,
      ).catch(() => {});
    }
    await sendForMe(
      'Передали вашему Санте! Как только он оформит новый заказ, сюда придёт новая дата доставки и статус.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_reorder') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель не найден.', MAIN_MENU_BUTTONS);
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await sendForMe('Подарок уже отмечен как полученный!', MAIN_MENU_BUTTONS);
      return;
    }
    const recDist = normalizeDistrictId(rec.district, Number(rec.building));
    const mpLbl = formatMarketplaceLabel(rec.order_marketplace);
    const shortPvz = rec.order_pvz_address ? getShortPvzLabel(rec.order_pvz_address, recDist) : '';
    const btns: ButtonRows = [];
    if (rec.order_marketplace && rec.order_pvz_address) {
      btns.push([{ text: `✅ Тот же ПВЗ: ${mpLbl} · ${shortPvz}`, action: 'sr_p:s' }]);
    }
    btns.push([
      { text: '🛒 Другой ПВЗ WB', action: 'sr_m:wb' },
      { text: '🛒 Другой ПВЗ Ozon', action: 'sr_m:oz' },
    ]);
    btns.push([{ text: '↩️ Отмена', action: 'santa_target' }]);
    await sendForMe(
      `🔄 Перезаказ подарка для ${rec.nick}.\n\nКуда едет новый заказ?`,
      btns,
    );
    return;
  }

  if (action === 'sr_m:wb' || action === 'sr_m:oz') {
    const rec = await getRecipientForSanta(me);
    if (!rec) return;
    const mp: MarketplaceType = action === 'sr_m:wb' ? 'wb' : 'ozon';
    const mpShort = mp === 'wb' ? 'wb' : 'oz';
    const recDist = normalizeDistrictId(rec.district, Number(rec.building));
    const addrs = getAllowedPvzAddresses(mp, recDist);
    const btns: ButtonRows = addrs.map((addr, idx) => [
      { text: `📍 ${getShortPvzLabel(addr, recDist)}`, action: `sr_v:${mpShort}:${idx}` },
    ]);
    btns.push([{ text: '↩️ Назад', action: 'santa_reorder' }]);
    await sendForMe(`Выберите новый ПВЗ ${formatMarketplaceLabel(mp)}:`, btns);
    return;
  }

  if (action === 'sr_p:s' || action.startsWith('sr_v:')) {
    const rec = await getRecipientForSanta(me);
    if (!rec) return;
    const tail = action === 'sr_p:s' ? 's' : action.slice(5); // e.g. 'wb:0' or 'oz:1'
    const todayIso = getKrasnoyarskTodayIso();
    await sendForMe(
      '📅 Когда примерно приедет новый заказ?',
      [
        [{ text: `Завтра (${formatShortRuDate(addDaysToIso(todayIso, 1))})`, action: `sr_e:${tail}:1` }],
        [{ text: `Послезавтра (${formatShortRuDate(addDaysToIso(todayIso, 2))})`, action: `sr_e:${tail}:2` }],
        [
          { text: `Через 3 дня (${formatShortRuDate(addDaysToIso(todayIso, 3))})`, action: `sr_e:${tail}:3` },
          { text: `Через 4 дня (${formatShortRuDate(addDaysToIso(todayIso, 4))})`, action: `sr_e:${tail}:4` },
        ],
        [{ text: '↩️ Назад', action: 'santa_reorder' }],
      ],
    );
    return;
  }

  if (action.startsWith('sr_e:')) {
    const rec = await getRecipientForSanta(me);
    if (!rec) return;
    const parts = action.split(':'); // ['sr_e', 's', '1'] or ['sr_e', 'wb', '0', '2']
    const days = Number(parts[parts.length - 1]) || 1;
    let mp: MarketplaceType | undefined;
    let pvzAddress: string | undefined;
    if (parts[1] !== 's') {
      mp = parts[1] === 'oz' ? 'ozon' : 'wb';
      const idx = Number(parts[2]) || 0;
      const recDist = normalizeDistrictId(rec.district, Number(rec.building));
      const addrs = getAllowedPvzAddresses(mp, recDist);
      pvzAddress = addrs[idx] || addrs[0];
    }
    const res = await executeGiftReorder({
      recipientId: rec.id,
      marketplace: mp,
      pvzAddress,
      etaDays: days,
      actor: 'santa',
    });
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось оформить перезаказ.', MAIN_MENU_BUTTONS);
      return;
    }
    const recDist = normalizeDistrictId(rec.district, Number(rec.building));
    await sendForMe(
      `✅ Перезаказ оформлен!\n` +
        `• ПВЗ: ${formatMarketplaceLabel(res.marketplace)} · ${getShortPvzLabel(res.pvzAddress || '', recDist)}\n` +
        `• Примерная доставка: ${res.etaLabel}\n\n` +
        `Получателю ${rec.nick} отправили уведомление. Когда посылка приедет в ПВЗ — нажмите «📦 Подарок приехал в ПВЗ», а потом отправьте свежий скрин (остальной круг не затрагивается!).`,
      [
        [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
        ...MAIN_MENU_BUTTONS,
      ],
    );
    return;
  }

  if (action === 'santa_unpaid_report') {
    const rec = await getRecipientForSanta(me);
    const recDistrict = normalizeDistrictId(rec?.district ?? me.district, Number(rec?.building ?? me.building));
    const mpLabel = formatMarketplaceLabel(rec?.order_marketplace);
    const pvz = rec?.order_pvz_address ? getShortPvzLabel(rec.order_pvz_address, recDistrict) : 'ПВЗ';
    if (!me.is_test) {
      void notifyAdminTelegram(
        `🚨 Проверка ПВЗ/оплаты перед выбором дня!\n` +
          `• Участник: ${me.nick}\n` +
          `• Подарок для: ${rec?.nick || '—'} (${mpLabel} · ${pvz})\n` +
          `• Проблема: товар не оплачен / нужна помощь организатора.`,
      ).catch(() => {});
    }
    await sendForMe(
      '🆘 Передали организатору @mondarink, что заказ требует проверки оплаты. Он свяжется с вами в ближайшее время!',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action.startsWith('wave_vote:')) {
    const choice = action.split(':')[1];
    if (choice !== 'day1' && choice !== 'day2' && choice !== 'day3' && choice !== 'any') {
      await sendForMe('Некорректный выбор дня.');
      return;
    }
    await appendWaveRemindedToken(me.id, 'pvz_paid_ok');
    const res = await processWaveVote({ participantId: me.id, vote: choice });
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось сохранить голос.');
      return;
    }
    if (res.resolvedDate) {
      // resolveWaveVoteIfComplete already sent detailed decision notifications to all members
      return;
    }
    const wave = await buildWaveSummaryForParticipant(me);
    await sendForMe(
      `✅ Голос записан! Проголосовали ${wave?.votedCount ?? 1} из ${wave?.totalMembers ?? 3} участников круга.\n\n` +
        `📌 Что дальше: как только ответят остальные, бот зафиксирует общий день и в нужное утро (в 09:00) напомнит отправить свежий код. Заранее скриншот QR сохранять не нужно!`,
    );
    return;
  }

  if (action === 'santa_personal_later') {
    await sendForMe(
      '✅ Отлично! Напомним: как будете готовы сдать код выдачи (чем быстрее, тем лучше; ПВЗ до 21:00) — нажмите кнопку ниже.',
      [[{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }]],
    );
    return;
  }

  if (action === 'santa_dcheck:transit' || action === 'santa_dcheck:delay') {
    const reply = action === 'santa_dcheck:delay' ? 'delay' : 'transit';
    await processDeliveryCheckReply({ santaId: me.id, reply });
    await sendForMe(
      reply === 'delay'
        ? '⚠️ Поняли, сообщили организатору про задержку доставки. Он свяжется с вами или скорректирует волну.'
        : '📦 Отлично, спасибо! Когда посылка приедет на ПВЗ — нажмите «Подарок приехал в ПВЗ» в меню.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'rec_fake_code') {
    await processRecipientFakeCode(me.id);
    await sendForMe(
      '🚨 Сигнал отправлен организатору @mondarink! Он проверит код и поможет решить проблему.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_change_pvz') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('🎲 Жеребьёвка пройдёт 11 декабря — сначала дождитесь распределения пар.');
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await sendForMe('Подарок уже отмечен как полученный — изменить адрес ПВЗ нельзя.', MAIN_MENU_BUTTONS);
      return;
    }
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    const currentLine =
      rec.order_pvz_address
        ? `\n\nСейчас указан: ${formatMarketplaceLabel(rec.order_marketplace)} · ${getShortPvzLabel(rec.order_pvz_address, recDistrict)}`
        : '';
    await sendForMe(
      `📍 Выберите маркетплейс заказа для ${rec.nick} — затем выберите правильный ПВЗ.${currentLine}`,
      [
        [
          { text: '🛒 Wildberries', action: 'santa_mp:wb' },
          { text: '🛒 Ozon', action: 'santa_mp:ozon' },
        ],
        [{ text: '↩️ Назад', action: rec.gift_status === 'arrived_pvz' ? 'santa_my_gift' : 'santa_target' }],
      ],
    );
    return;
  }

  if (action.startsWith('ord_plan:')) {
    const planRaw = action.split(':')[1];
    const planKey = planRaw === 'today' || planRaw === 'tomorrow' ? planRaw : 'later';
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('🎲 Жеребьёвка ещё не проведена.');
      return;
    }
    if (isGiftOrderedStatus(rec)) {
      await sendForMe(
        `Вы уже отметили заказ для ${rec.nick}! Нажмите «🎁 Кому я дарю», чтобы посмотреть текущий статус.`,
        MAIN_MENU_BUTTONS,
      );
      return;
    }

    const planLabels: Record<'today' | 'tomorrow' | 'later', { short: string; reply: string }> = {
      today: {
        short: 'Закажу сегодня',
        reply:
          'Отлично, передали организатору, что закажете сегодня! 👍\n\n' +
          'Как только оформите на WB или Ozon, сразу нажмите кнопку «🛒 Заказал» ниже — иначе круг не сможет перейти к выбору дня выдачи.',
      },
      tomorrow: {
        short: 'Закажу завтра',
        reply:
          'Принято, передали организатору, что закажете завтра! 📅\n\n' +
          'Как оформите заказ на WB или Ozon, обязательно нажмите кнопку ниже, чтобы подтвердить участие:',
      },
      later: {
        short: 'Закажу позже',
        reply:
          'Хорошо, передали организатору! ⏳\n\n' +
          'Главное — успеть оформить и отметить заказ до 15 декабря (23:59), иначе система автоматически исключит анкету и передаст подарок для вас другому соседу.',
      },
    };

    const todayIso = getKrasnoyarskTodayIso();
    const dedupeToken = `ord_plan:${planKey}:${todayIso}`;
    const mask = parseRemindedMask(me.wave_reminded_mask);
    const alreadySentSameToday = mask.has(dedupeToken);
    if (!alreadySentSameToday) {
      await appendWaveRemindedToken(me.id, dedupeToken);
    }

    await sendForMe(planLabels[planKey].reply, [
      [
        { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
        { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
      ],
      [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
    ]);

    if (!me.is_test && !alreadySentSameToday) {
      const meDistrict = normalizeDistrictId(me.district, Number(me.building));
      const snap = await buildLiveControlSnapshot(meDistrict, me.wave_group_id);
      const waveLine = snap.waveLabel
        ? `🔄 Круг: ${snap.waveLabel} — заказали ${snap.waveOrdered} из ${snap.waveTotal}`
        : `🏠 Вне круга`;
      void notifyAdminTelegram(
        `💬 Отклик по напоминанию о заказе!\n` +
          `👤 Участник: ${me.nick} (${getHouseName(Number(me.building))}, ${snap.districtShort})\n` +
          `${waveLine}\n` +
          `📌 Ответ: «${planLabels[planKey].short}»\n` +
          `🎁 Дарит для: ${rec.nick} (${getHouseName(Number(rec.building))})\n` +
          `📊 По району заказали: ${snap.districtOrdered} из ${snap.districtActive}`,
        ADMIN_CONTROL_BUTTONS,
      );
    }
    return;
  }

  if (action === 'santa_mp:wb' || action === 'santa_mp:ozon') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('🎲 Жеребьёвка пройдёт 11 декабря — сначала дождитесь распределения пар.');
      return;
    }
    if (rec.gift_status !== 'pending' && rec.gift_status !== 'ordered' && rec.gift_status !== 'issue') {
      await sendForMe('Заказ уже отмечен как приехавший в ПВЗ или выданный! Нажмите «🎁 Кому я дарю».');
      return;
    }
    const mp: MarketplaceType = action === 'santa_mp:ozon' ? 'ozon' : 'wb';
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    const mpLabel = formatMarketplaceLabel(mp);
    const pvzRows = buildPvzKeyboard(mp, recDistrict);

    await sendForMe(
      `📍 Выберите дом с ПВЗ ${mpLabel} (${getDistrictMeta(recDistrict).shortName}), куда заказали подарок:\n\n` +
        `━━━━━━━━━━━━━━\n` +
        `⚠️ На выбранном ПВЗ не должно быть ваших личных заказов — иначе сотрудник отдаст все посылки по одному коду сразу.\n` +
        `━━━━━━━━━━━━━━`,
      pvzRows,
    );
    return;
  }

  if (action.startsWith('santa_pvz:')) {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('🎲 Жеребьёвка пройдёт 11 декабря — сначала дождитесь распределения пар.');
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await sendForMe('Этот подарок уже получен — изменить адрес ПВЗ нельзя. Нажмите «🎁 Кому я дарю», чтобы увидеть текущий шаг.');
      return;
    }
    const [, mpRaw, idxRaw] = action.split(':');
    const mp: MarketplaceType = mpRaw === 'ozon' ? 'ozon' : 'wb';
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    const allowedPvzs = getAllowedPvzAddresses(mp, recDistrict);
    const pvz = allowedPvzs[Number(idxRaw)];
    if (!pvz) {
      await sendForMe('Некорректный адрес ПВЗ. Нажмите «🎁 Кому я дарю» и выберите ПВЗ заново.', MAIN_MENU_BUTTONS);
      return;
    }
    const shortPvz = getShortPvzLabel(pvz, recDistrict);

    const isAlreadyArrivedOrLater =
      rec.gift_status === 'arrived_pvz' ||
      rec.gift_status === 'pickup_day_chosen' ||
      rec.gift_status === 'code_sent';

    // If changing PVZ for an already-ordered or already-arrived gift, update PVZ immediately without re-asking ETA
    if (rec.gift_status === 'ordered' || isAlreadyArrivedOrLater) {
      const res = await processSantaOrdered({ santaId: me.id, marketplace: mp, pvzAddress: pvz });
      if (!res.ok) {
        await sendForMe(res.error || 'Не удалось сохранить заказ.');
        return;
      }
      if (isAlreadyArrivedOrLater) {
        const myWave = await buildWaveSummaryForParticipant(me);
        const canVoteNow = Boolean(myWave?.day1Date && myWave?.day2Date && !myWave.myVote && !myWave.agreedDate);
        await sendForMe(
          `✅ Адрес ПВЗ обновлён!\n` +
            `• Новый ПВЗ для ${rec.nick}: ${formatMarketplaceLabel(mp)} · ${shortPvz}\n\n` +
            (res.changed
              ? 'Мы уже отправили вашему получателю уведомление о смене ПВЗ.\n'
              : 'Адрес остался прежним.\n') +
            (canVoteNow
              ? 'Если заказ также уже полностью оплачен — нажмите кнопку ниже, чтобы сразу перейти к выбору дня выдачи:'
              : 'Можете вернуться в меню или к карточке подарка:'),
          canVoteNow
            ? [
                [{ text: '✅ ПВЗ верный, товар оплачен — выбрать день', action: 'wave_check_ok' }],
                [{ text: '🆘 Товар не оплачен / проблема', action: 'santa_unpaid_help' }],
              ]
            : MAIN_MENU_BUTTONS,
        );
        return;
      }
      await sendForMe(
        `✅ Адрес ПВЗ обновлён!\n` +
          `• Новый ПВЗ: ${formatMarketplaceLabel(mp)} · ${shortPvz}\n\n` +
          (res.changed
            ? 'Мы уже отправили вашему получателю уведомление о смене ПВЗ.\n'
            : 'Адрес остался прежним.\n') +
          `📌 Когда посылка приедет в ПВЗ («Готов к выдаче») — нажмите кнопку ниже (скринить QR заранее не нужно, код меняется каждый день):`,
        [
          [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
          [
            { text: '📍 Изменить ПВЗ', action: 'santa_change_pvz' },
            { text: '📅 Когда приедет', action: 'santa_edit_eta' },
          ],
          [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
        ],
      );
      return;
    }

    await sendForMe(
      `📅 Шаг 2 из 2: Когда примерно приедет подарок в ПВЗ (${formatMarketplaceLabel(mp)} · ${shortPvz})?\n\n` +
        `Выберите примерную дату доставки, чтобы завершить отметку заказа:`,
      buildOrderEtaKeyboard(`santa_eta:${mp}:${idxRaw}`, `santa_mp:${mp}`),
    );
    return;
  }

  if (action.startsWith('santa_eta:')) {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('🎲 Жеребьёвка пройдёт 11 декабря — сначала дождитесь распределения пар.');
      return;
    }
    if (rec.gift_status !== 'pending' && rec.gift_status !== 'ordered' && rec.gift_status !== 'issue') {
      await sendForMe('Этот этап уже пройден. Нажмите «🎁 Кому я дарю», чтобы увидеть текущий шаг.');
      return;
    }
    const [, mpRaw, idxRaw, etaKey] = action.split(':');
    const mp: MarketplaceType = mpRaw === 'ozon' ? 'ozon' : 'wb';
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    const allowedPvzs = getAllowedPvzAddresses(mp, recDistrict);
    const pvz = allowedPvzs[Number(idxRaw)];
    if (!pvz) {
      await sendForMe('Некорректный адрес ПВЗ. Нажмите «🎁 Кому я дарю» и выберите ПВЗ заново.', MAIN_MENU_BUTTONS);
      return;
    }
    const etaLabel = resolveOrderEtaLabel(etaKey);
    const res = await processSantaOrdered({
      santaId: me.id,
      marketplace: mp,
      pvzAddress: pvz,
      etaLabel,
    });
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось сохранить заказ.');
      return;
    }
    const shortPvz = getShortPvzLabel(pvz, recDistrict);
    await sendForMe(
      `✅ Отлично! Заказ отмечен:\n` +
        `• ПВЗ: ${formatMarketplaceLabel(mp)} · ${shortPvz}\n` +
        (etaLabel ? `• Примерно приедет: ${etaLabel}\n\n` : '\n') +
        `📌 Что делать дальше:\n` +
        `1. Мы уже сообщили получателю, что подарок в пути.\n` +
        `2. Как только в приложении ${formatMarketplaceLabel(mp)} появится статус «Готов к выдаче» — нажмите «📦 Подарок приехал в ПВЗ» ниже.\n` +
        `3. ⚠️ Скриншот QR и цифры кода сейчас сохранять НЕ нужно — у WB/Ozon они меняются каждые сутки, свежий код понадобится только в день выдачи!`,
      [
        [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
        [
          { text: '📍 Изменить ПВЗ', action: 'santa_change_pvz' },
          { text: '📅 Изменить дату', action: 'santa_edit_eta' },
        ],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    );
    return;
  }

  if (action === 'santa_edit_eta') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель пока не назначен.');
      return;
    }
    if (rec.gift_status !== 'ordered') {
      await sendForMe('Указать примерную дату доставки можно только пока заказ ещё в пути.', MAIN_MENU_BUTTONS);
      return;
    }
    await sendForMe(
      `📅 Когда примерно приедет подарок для ${rec.nick}?\n\n` +
        (rec.order_eta_label ? `Сейчас указано: ${rec.order_eta_label}.\n` : '') +
        `Это помогает нам заранее согласовать выдачу в вашем кругу, чтобы другие посылки не залежались в ПВЗ до возврата.\n` +
        `Выберите примерный срок:`,
      buildOrderEtaKeyboard('santa_set_eta', 'santa_target'),
    );
    return;
  }

  if (action.startsWith('santa_set_eta:')) {
    const rec = await getRecipientForSanta(me);
    if (!rec || rec.gift_status !== 'ordered') {
      await sendForMe('Обновить срок доставки можно только пока подарок ещё в пути.', MAIN_MENU_BUTTONS);
      return;
    }
    const etaKey = action.slice('santa_set_eta:'.length);
    const etaLabel = resolveOrderEtaLabel(etaKey);
    await updateGiftOrderEta(rec.id, etaLabel);
    await sendForMe(
      `✅ Примерный срок доставки сохранён: ${etaLabel || 'не указано'}.\n` +
        `Спасибо! Когда посылка доедет в ПВЗ — нажмите кнопку ниже:`,
      [
        [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
        [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
      ],
    );
    return;
  }

  if (action === 'santa_edit_storage') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель пока не назначен.');
      return;
    }
    if (
      rec.gift_status !== 'arrived_pvz' &&
      rec.gift_status !== 'pickup_day_chosen' &&
      rec.gift_status !== 'code_sent'
    ) {
      await sendForMe('Срок хранения в ПВЗ можно указать после прибытия заказа в ПВЗ.', MAIN_MENU_BUTTONS);
      return;
    }
    const curDeadline = getEffectivePvzDeadlineDate(rec);
    const mpLbl = formatMarketplaceLabel(rec.order_marketplace);
    await sendForMe(
      `📆 Крайний срок возврата товара в ${mpLbl} (НЕ желаемая дата выдачи!)\n\n` +
        `Сейчас записано: до ${formatShortRuDate(curDeadline)} (${
          rec.pvz_storage_deadline_source === 'exact' ? 'подтверждено вами' : 'приблизительно 12/14 дн.'
        }).\n\n` +
        `⚠️ Не выбирайте ближайшие дни «чтобы быстрее» — иначе бот подумает, что посылка вот-вот уедет обратно на склад, и откроет коды раньше волны.\n` +
        `Откройте заказ в ${mpLbl} и укажите точное число из строки «Забрать до ...» (обычно +12–14 дней от приезда):`,
      buildPvzStorageDeadlineKeyboard(rec.order_marketplace, 'santa_target'),
    );
    return;
  }

  if (action.startsWith('santa_set_storage:') || action.startsWith('santa_confirm_storage:')) {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель пока не назначен.');
      return;
    }
    if (
      rec.gift_status !== 'arrived_pvz' &&
      rec.gift_status !== 'pickup_day_chosen' &&
      rec.gift_status !== 'code_sent'
    ) {
      await sendForMe('Срок хранения можно обновить, пока подарок в ПВЗ.', MAIN_MENU_BUTTONS);
      return;
    }
    const isConfirmed = action.startsWith('santa_confirm_storage:');
    const deadlineDate = action
      .slice((isConfirmed ? 'santa_confirm_storage:' : 'santa_set_storage:').length)
      .trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(deadlineDate)) {
      await sendForMe('Некорректный формат даты.', MAIN_MENU_BUTTONS);
      return;
    }
    const daysLeft = getDaysLeftUntilKrasnoyarskDate(deadlineDate);
    if (!isConfirmed && daysLeft !== null && daysLeft <= 6) {
      const mpLbl = formatMarketplaceLabel(rec.order_marketplace);
      await sendForMe(
        `⚠️ Стоп! Вы выбрали очень близкую дату — до ${formatShortRuDate(deadlineDate)} (осталось всего ${formatDaysLeftRu(daysLeft)}).\n\n` +
          `Это НЕ желаемый день выдачи подарка!\n` +
          `Если подтвердить такую близкую дату, система решит, что товар вот-вот уедет обратно на склад, и запустит досрочную выдачу раньше вашей волны.\n\n` +
          `В приложении ${mpLbl} в строке «Забрать до ...» действительно написано именно до ${formatShortRuDate(deadlineDate)}?`,
        [
          [
            {
              text: `✅ Да, в ${mpLbl} именно до ${formatShortRuDate(deadlineDate)}`,
              action: `santa_confirm_storage:${deadlineDate}`,
            },
          ],
          [{ text: '↩️ Нет, выберу реальный срок хранения', action: 'santa_edit_storage' }],
        ],
      );
      return;
    }
    await updatePvzStorageDeadline(rec.id, deadlineDate, 'exact');
    if (
      daysLeft !== null &&
      daysLeft >= 4 &&
      (rec.early_rescue_state === 'pledge_required' || rec.early_rescue_state === 'mutual_escrow') &&
      !rec.wave_unlocked_at &&
      !rec.wave_code_submitted_at
    ) {
      await setParticipantEarlyRescueState(rec.id, null);
    }
    await sendForMe(
      `✅ Подтвердили дату «Забрать до ${formatShortRuDate(deadlineDate)}» (осталось ${formatDaysLeftRu(daysLeft)})!\n` +
        `Мы будем следить за этим крайним сроком, чтобы посылка спокойно дождалась выдачи и не уехала обратно.`,
      [
        [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
        ...MAIN_MENU_BUTTONS,
      ],
    );
    return;
  }

  if (action === 'santa_type_storage') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель пока не назначен.');
      return;
    }
    for (const c of candidates) {
      if (c.id !== me.id && c.awaiting_bot_input) {
        await setAwaitingBotInput(c.id, null);
      }
    }
    await setAwaitingBotInput(me.id, 'awaiting_pvz_storage_date');
    await sendForMe(
      `✍️ Напишите дату из строки «Забрать до ...» в заказе WB/Ozon для ${rec.nick} (это крайний срок возврата товара на склад, НЕ день выдачи).\n\n` +
        `Например: 26.12 или 26 декабря`,
      [[{ text: '❌ Отмена', action: 'santa_cancel_input' }]],
    );
    return;
  }

  if (action === 'santa_cannot_extend') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель пока не назначен.', MAIN_MENU_BUTTONS);
      return;
    }
    const curDeadline = getEffectivePvzDeadlineDate(rec);
    const daysLeft = getDaysLeftUntilKrasnoyarskDate(curDeadline);
    const token = `cannot_extend:${curDeadline}`;
    const mask = parseRemindedMask(me.wave_reminded_mask);
    if (!mask.has(token)) {
      await appendWaveRemindedToken(me.id, token);
      if (!me.is_test && !rec.is_test) {
        void notifyAdminTelegram(
          `⏳ Продлить хранение нельзя: ${me.nick} → ${rec.nick} (до ${formatShortRuDate(curDeadline)}, осталось ${formatDaysLeftRu(daysLeft)}). Система сработает за 1–2 дня.`,
        ).catch(() => {});
      }
    }
    if (daysLeft !== null && daysLeft <= 2 && (rec.gift_status === 'arrived_pvz' || rec.gift_status === 'pickup_day_chosen')) {
      await triggerPvzEarlyRescue(rec.id);
      await sendForMe(
        `Поняли! До возврата осталось ${formatDaysLeftRu(daysLeft)}, поэтому прямо сейчас включили безопасную досрочную выдачу — инструкции отправлены.`,
        MAIN_MENU_BUTTONS,
      );
    } else {
      await sendForMe(
        `Поняли, отметили! Если за 1–2 дня до ${formatShortRuDate(curDeadline)} волна ещё не выдастся, бот автоматически запустит досрочную выдачу, чтобы подарок не уехал обратно.`,
        MAIN_MENU_BUTTONS,
      );
    }
    return;
  }

  if (action === 'santa_transfer_ok') {
    if (!me.is_test) {
      const rec = await getRecipientForSanta(me);
      void notifyAdminTelegram(
        `✅ Перенос подарка подтверждён: ${me.nick} → ${rec?.nick || '—'} (подарок подходит).`,
      ).catch(() => {});
    }
    await sendForMe(
      'Отлично, спасибо! Продолжаем в обычном режиме — как только наступит время выдачи, бот пришлёт уведомление. 🎄',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_transfer_bad') {
    const rec = await getRecipientForSanta(me);
    if (!me.is_test) {
      void notifyAdminTelegram(
        `⚠️ Перенос подарка НЕ подходит: ${me.nick} → ${rec?.nick || '—'}. Пожалуйста, свяжитесь с ${me.nick} и помогите скорректировать.`,
        ADMIN_CONTROL_BUTTONS,
      ).catch(() => {});
    }
    await sendForMe(
      'Поняли, сразу передали организатору! Он посмотрит пожелания и поможет скорректировать подарок или замену.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_send_emergency_phone') {
    for (const c of candidates) {
      if (c.id !== me.id && c.awaiting_bot_input) {
        await setAwaitingBotInput(c.id, null);
      }
    }
    await setAwaitingBotInput(me.id, 'awaiting_emergency_phone');
    await sendForMe(
      '📱 Отправьте следующим сообщением ваш номер телефона (например, +7 999 123-45-67).\n\nОн нужен строго для экстренной связи организатора и НЕ показывается соседям.',
      [[{ text: '❌ Отмена', action: 'santa_cancel_input' }]],
    );
    return;
  }

  if (action === 'rec_rescue_pledge') {
    if (me.gift_status === 'code_sent' || me.gift_status === 'picked_up') {
      await sendForMe('Ваш код выдачи уже открыт!', MAIN_MENU_BUTTONS);
      return;
    }
    await setParticipantEarlyRescueState(me.id, 'active_owed');
    const freshMe = (await getParticipantRowById(me.id)) ?? me;
    if (freshMe.wave_code_submitted_at) {
      const nowIso = new Date().toISOString();
      await releaseSingleRescueMember({ recipientId: freshMe.id, unlockedAt: nowIso });
      const pledgeTicket = buildTicketPickupCardForRecipient(freshMe, {
        extraCaption: '\n\n(Досрочное получение по обязательству: не забудьте потом выдать код вашему получателю, как только его посылка доедет!)',
      });
      if (channel === 'telegram') {
        const sentPhoto = await sendTelegramPhotoDataUrl(
          chatId,
          pledgeTicket.cardImageDataUrl,
          `✅ Обязательство принято — вот ваш талон выдачи!\n\n${pledgeTicket.caption}`,
          toTgKeyboard(pledgeTicket.buttons),
        );
        if (!sentPhoto) {
          await sendForMe(
            `✅ Обязательство принято!\n\n${pledgeTicket.caption}`,
            pledgeTicket.buttons,
          );
        }
      } else {
        const sentPhoto = await sendMaxPhotoDataUrl(
          chatId,
          pledgeTicket.cardImageDataUrl,
          `✅ Обязательство принято — вот ваш талон выдачи!\n\n${pledgeTicket.caption}`,
          pledgeTicket.buttons,
        );
        if (!sentPhoto) {
          await sendForMe(
            `✅ Обязательство принято!\n\n${pledgeTicket.caption}`,
            pledgeTicket.buttons,
          );
        }
      }
    } else {
      await sendForMe(
        `✅ Обязательство принято!\n\n` +
          `Мы уже попросили вашего Санту отправить код выдачи. Как только он его пришлёт — код сразу откроется вам (без ожидания волны).`,
        MAIN_MENU_BUTTONS,
      );
    }
    return;
  }

  if (action === 'santa_arrived') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель пока не назначен.');
      return;
    }
    if (rec.gift_status === 'pending' || rec.gift_status === 'issue') {
      await sendForMe('Сначала отметьте, где и в какой ПВЗ вы заказали подарок (WB или Ozon).', [
        [
          { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
          { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
        ],
      ]);
      return;
    }
    if (rec.gift_status === 'arrived_pvz') {
      const curDeadline = getEffectivePvzDeadlineDate(rec);
      await sendForMe(
        `Мы уже отметили, что подарок в ПВЗ!\n` +
          `⏳ Срок хранения: до ${formatShortRuDate(curDeadline)}.\n\n` +
          `📌 Что дальше: ждём голосование за общий день выдачи в вашем кругу.\n` +
          `⚠️ НЕ сохраняйте сейчас скриншот QR и цифры кода — они меняются каждый день. Если хотите уточнить точную дату «Забрать до» из приложения WB/Ozon — выберите ниже:`,
        buildPvzStorageDeadlineKeyboard(rec.order_marketplace, 'santa_target'),
      );
      return;
    }
    if (rec.gift_status === 'pickup_day_chosen' || rec.gift_status === 'code_sent') {
      const view = await renderSantaTargetView(me);
      const outButtons = isMultiAccount ? prefixButtonsForParticipant(me.id, view.buttons) : view.buttons;
      const hasRecs = Boolean(view.recommendations?.length);
      const sentOk =
        channel === 'telegram' && view.telegramHtml
          ? await sendTelegramText(
              chatId,
              view.telegramHtml,
              hasRecs ? undefined : toTgKeyboard(outButtons),
              'HTML',
              { is_disabled: true },
            )
          : await send(view.text, hasRecs ? false : outButtons);
      if (sentOk && hasRecs) {
        const sentCards = await sendGiftRecommendationCards(
          channel,
          chatId,
          view.recommendations!,
          outButtons,
        );
        if (sentCards === 0) {
          await sendForMe('👇 Отметить заказ и статус:', view.buttons);
        }
      }
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await sendForMe('Этот подарок уже получен!');
      return;
    }
    const res = await processSantaArrivedPvz({ santaId: me.id, skipSantaPrompt: true });
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось обновить статус.');
      return;
    }
    const mpLbl = res.mpLabel || 'WB/Ozon';
    const estDate = res.storageDeadlineDate ? formatShortRuDate(res.storageDeadlineDate) : '';
    if (rec.reordered_at) {
      await sendForMe(
        `✅ Отметили прибытие перезаказанного подарка в ПВЗ!\n` +
          `Получателю ${rec.nick} сообщили. Отправьте свежий сегодняшний скрин QR/штрих-кода прямо сейчас (с 08:00 до 20:00) — он откроется ${rec.nick} сразу, остальной круг не затрагивается!`,
        [
          [{ text: `🔑 Отправить скрин для ${rec.nick}`, action: 'santa_send_code' }],
          [{ text: '📆 Указать «Забрать до»', action: 'santa_edit_storage' }],
        ],
      );
    } else if (res.inWave && res.voteStarted) {
      await sendForMe(
        `✅ Отметили прибытие в ПВЗ — все подарки вашего круга (${res.waveTotal}/${res.waveTotal}) уже на месте!\n\n` +
          `📌 Что делать дальше:\n` +
          `1. Прямо сейчас вам пришли кнопки для выбора общего дня выдачи (победит большинство) — нажмите удобный день.\n` +
          `2. ⚠️ НЕ делайте скриншот QR-кода и НЕ запоминайте цифры заранее! На WB и Ozon код действует только один день — вчерашний скриншот утром уже не сработает.\n` +
          `3. Приём скриншотов открыт с 08:00 до 20:00. В день выдачи в 09:00 бот сам пришлёт напоминание: тогда откроете ${mpLbl} и отправите свежий сегодняшний код!`,
      );
    } else if (res.inWave) {
      await sendForMe(
        `✅ Отметили прибытие в ПВЗ! В вашем кругу на месте ${res.waveArrived ?? 1} из ${res.waveTotal ?? 3} подарков.\n\n` +
          `📌 Что будет дальше:\n` +
          `1. Ждём, пока приедут остальные подарки круга — сразу после этого бот пришлёт голосование на 2 дня для выбора общего дня выдачи.\n` +
          `2. ⚠️ НЕ сохраняйте сейчас скриншот QR и цифры кода! На WB/Ozon коды меняются каждый день, вчерашний скриншот не сработает.\n` +
          `3. Когда настанет день выдачи, бот сам напомнит — просто откроете ${mpLbl} и отправите свежий сегодняшний код!`,
      );
    } else {
      await sendForMe(
        `✅ Отметили прибытие в ПВЗ!\n\n` +
          `📌 Что дальше:\n` +
          `1. Получателю уже отправлены кнопки выбора дня.\n` +
          `2. ⚠️ НЕ делайте скриншот QR заранее — код на WB/Ozon действует только один день.\n` +
          `3. Когда сосед выберет день, бот напишет вам — тогда откроете ${mpLbl} и отправите свежий сегодняшний код!`,
      );
    }
    // Ask Santa for the exact "Забрать до" date from their WB/Ozon app (fallback 12/14 days already saved)
    await sendForMe(
      `📆 Необязательно, но полезно: какой крайний срок хранения написан в приложении ${mpLbl}?\n\n` +
        `⚠️ Это НЕ день выдачи подарка, а последняя дата «Забрать до ...», после которой заказ уедет обратно на склад (не выбирайте ближайшие дни «для скорости»).\n` +
        `Если не ответите — мы уже записали ориентир до ${estDate}:`,
      buildPvzStorageDeadlineKeyboard(rec.order_marketplace),
    );
    return;
  }

  if (action.startsWith('rec_day:')) {
    if (me.gift_status !== 'arrived_pvz' && me.gift_status !== 'pickup_day_chosen') {
      await sendForMe(
        me.gift_status === 'picked_up'
          ? 'Вы уже отметили получение подарка!'
          : me.gift_status === 'code_sent'
            ? 'Код выдачи уже отправлен — если он устарел, нажмите «Нужен свежий код».'
            : 'Выбрать день можно после того, как Санта отметит прибытие подарка в ПВЗ.',
      );
      return;
    }
    const offsetNum = Number(action.split(':')[1]);
    const offset: 0 | 1 | 2 = offsetNum === 1 ? 1 : offsetNum === 2 ? 2 : 0;
    const res = await processRecipientChooseDay({ recipientId: me.id, offsetDays: offset });
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось выбрать день.');
      return;
    }
    await sendForMe(
      `✅ Записали ваш выбор дня${res.dayLabel ? `: ${res.dayLabel}` : ''}!\n\n` +
        (offset === 0
          ? 'Мы уже попросили вашего Санту прислать свежий сегодняшний код выдачи — он придёт сюда!'
          : 'Утром выбранного дня мы напомним вашему Санте, и свежий код выдачи придёт сюда.'),
    );
    return;
  }

  if (action === 'santa_send_code') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель пока не назначен.');
      return;
    }
    const recIsEarlyRescue = Boolean(
      rec.early_rescue_state &&
        ['mutual_escrow', 'pledge_required', 'active_owed', 'completed'].includes(rec.early_rescue_state),
    );
    const santaIsMutualOrOwed =
      me.early_rescue_state === 'mutual_escrow' || me.early_rescue_state === 'active_owed';
    const allowRescueSend =
      (Boolean(rec.reordered_at) || recIsEarlyRescue || santaIsMutualOrOwed) &&
      (rec.gift_status === 'arrived_pvz' ||
        rec.gift_status === 'pickup_day_chosen' ||
        rec.gift_status === 'code_sent');

    if (
      rec.gift_status !== 'pickup_day_chosen' &&
      rec.gift_status !== 'code_sent' &&
      !allowRescueSend
    ) {
      await sendForMe(
        rec.gift_status === 'pending'
          ? 'Сначала выберите WB/Ozon и ПВЗ после оформления заказа.'
          : rec.gift_status === 'ordered'
            ? 'Сначала нажмите «Подарок приехал в ПВЗ», когда заказ прибудет.'
            : rec.gift_status === 'arrived_pvz'
              ? 'Ждём, пока все подарки волны приедут и будет выбран общий день выдачи.'
              : 'Подарок уже получен.',
      );
      return;
    }
    const todayIso = getKrasnoyarskTodayIso();
    if (
      !allowRescueSend &&
      !rec.fresh_code_requested_at &&
      rec.pickup_target_date &&
      rec.pickup_target_date > todayIso
    ) {
      await sendForMe(
        `📅 День выдачи вашей группы: ${rec.pickup_day_label || rec.pickup_target_date}.\n\n` +
          `Заранее скриншот делать не нужно — у WB и Ozon код меняется каждые сутки. В нужное утро (с 08:00 до 20:00, в 09:00 бот пришлёт напоминание) откроется отправка свежего скриншота.`,
      );
      return;
    }

    const qrWindow = isQrSubmissionWindowOpen();
    if (!me.is_test && !qrWindow.open) {
      await sendForMe(buildQrWindowClosedMessage(qrWindow.hour, qrWindow.minute), MAIN_MENU_BUTTONS);
      return;
    }

    // Clear awaiting state on sibling accounts sharing this chat so the right account captures the next message
    for (const c of candidates) {
      if (c.id !== me.id && c.awaiting_bot_input) {
        await setAwaitingBotInput(c.id, null);
      }
    }
    await setAwaitingBotInput(me.id, 'awaiting_wb_code');
    const mpLbl = formatMarketplaceLabel(rec.order_marketplace);
    await sendForMe(
      `📸 Откройте приложение ${mpLbl} прямо сейчас и отправьте следующим сообщением:\n\n` +
        `• Свежий сегодняшний скриншот QR-кода (WB) или штрих-кода (Ozon) картинкой!\n` +
        `• Приём открыт с 08:00 до 20:00. Просто цифры без скриншота не принимаются.\n\n` +
        `Получатель: ${rec.nick}.\n` +
        `Не присылайте вчерашний или ночной скриншот — к утру такой код на ПВЗ уже не действует.`,
      [[{ text: '❌ Отмена', action: 'santa_cancel_input' }]],
    );
    return;
  }

  if (action === 'santa_cancel_input') {
    const wasThanks = me.awaiting_bot_input === 'awaiting_santa_thanks';
    const wasStorage = me.awaiting_bot_input === 'awaiting_pvz_storage_date';
    const wasPhone = me.awaiting_bot_input === 'awaiting_emergency_phone';
    await setAwaitingBotInput(me.id, null);
    await sendForMe(
      wasThanks
        ? 'Хорошо, можно отправить тёплые слова Санте позже из раздела «🎀 Мой подарок».'
        : wasStorage
          ? 'Хорошо, отменили ввод даты хранения.'
          : wasPhone
            ? 'Хорошо, отменили ввод телефона. Его можно оставить позже в личном кабинете на santa.cuddle.su.'
            : 'Хорошо, отменили ввод кода.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_nudge_day') {
    const res = await processSantaNudgeRecipientDay(me.id);
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось отправить напоминание.', MAIN_MENU_BUTTONS);
    } else if (res.unlinked) {
      await sendForMe(
        'Напоминание сохранили в личном кабинете соседа на santa.cuddle.su (у него ещё не привязан бот).',
        MAIN_MENU_BUTTONS,
      );
    } else {
      await sendForMe('Напомнили соседу выбрать день выдачи!', MAIN_MENU_BUTTONS);
    }
    return;
  }

  if (action === 'rec_picked_up') {
    if (me.gift_status === 'picked_up') {
      const thanksSent = parseRemindedMask(me.wave_reminded_mask).has('santa_thanks_sent');
      await sendForMe(
        'Вы уже отметили, что подарок получен! 🎄',
        thanksSent
          ? MAIN_MENU_BUTTONS
          : [[{ text: '💌 Передать спасибо Санте', action: 'rec_thanks' }], ...MAIN_MENU_BUTTONS],
      );
      return;
    }
    if (me.gift_status !== 'code_sent' && !me.wave_unlocked_at) {
      await sendForMe('Подтвердить получение можно только после того, как откроется код выдачи вашего подарка.');
      return;
    }
    const res = await processConfirmPickedUp({ actorId: me.id, mode: 'recipient' });
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось подтвердить получение.');
      return;
    }
    const myDistrict = normalizeDistrictId(me.district, Number(me.building));
    await sendForMe(
      'Ура! Отметили, что подарок получен. С наступающим Новым годом! 🎄' +
        (myDistrict === 'svetly' ? SVETLY_PICKUP_CHAT_INVITE : ''),
      [[{ text: '💌 Передать спасибо Санте', action: 'rec_thanks' }], ...MAIN_MENU_BUTTONS],
    );
    return;
  }

  if (action === 'rec_thanks') {
    if (me.gift_status !== 'picked_up') {
      await sendForMe('Отправить спасибо Санте можно сразу после получения подарка!');
      return;
    }
    if (parseRemindedMask(me.wave_reminded_mask).has('santa_thanks_sent')) {
      await sendForMe('💌 Вы уже передали тёплое спасибо своему Тайному Санте!', MAIN_MENU_BUTTONS);
      return;
    }
    for (const c of candidates) {
      if (c.id !== me.id && c.awaiting_bot_input) {
        await setAwaitingBotInput(c.id, null);
      }
    }
    await setAwaitingBotInput(me.id, 'awaiting_santa_thanks');
    await sendForMe(
      '💌 Напишите следующим сообщением пару тёплых слов или отзыв о подарке — мы сразу передадим их вашему Тайному Санте!\n\nИли выберите готовый ответ кнопкой ниже:',
      [
        [{ text: '🎄 Спасибо за чудесный подарок!', action: 'rec_thanks_preset:1' }],
        [{ text: '🎁 Всё очень понравилось, вы супер!', action: 'rec_thanks_preset:2' }],
        [{ text: '❌ Не сейчас', action: 'santa_cancel_input' }],
      ],
    );
    return;
  }

  if (action === 'rec_thanks_preset:1' || action === 'rec_thanks_preset:2') {
    await setAwaitingBotInput(me.id, null);
    const presetText =
      action === 'rec_thanks_preset:1'
        ? 'Спасибо за чудесный подарок! Очень приятно!'
        : 'Всё супер, подарок очень понравился! Вы супер!';
    const res = await processRecipientThankYou({ recipientId: me.id, messageText: presetText });
    await sendForMe(
      res.ok
        ? '💌 Передали ваши тёплые слова вашему Тайному Санте! С наступающим Новым годом! 🎄'
        : res.error || 'Не удалось отправить сообщение.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_confirm_picked') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель не найден.');
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await sendForMe('Подарок уже отмечен как полученный! 🎄');
      return;
    }
    if (rec.gift_status !== 'code_sent' && !rec.wave_unlocked_at) {
      await sendForMe('Отметить заказ забранным можно после открытия кода выдачи получателю.');
      return;
    }
    const res = await processConfirmPickedUp({ actorId: me.id, mode: 'santa' });
    await sendForMe(
      res.ok
        ? `Спасибо! Отметили, что получатель ${rec.nick} уже забрал(а) ваш подарок. 🎄\n(Если нажали случайно вместо своего подарка — напишите @mondarink, а ваш собственный подарок открывается в «🎀 Мой подарок».)`
        : res.error || 'Не удалось подтвердить.',
    );
    return;
  }

  if (action === 'santa_still_in_pvz') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await sendForMe('Получатель не найден.', MAIN_MENU_BUTTONS);
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await sendForMe('Подарок уже отмечен как полученный! 🎄', MAIN_MENU_BUTTONS);
      return;
    }
    const todayIso = getKrasnoyarskTodayIso();
    const recMask = parseRemindedMask(rec.wave_reminded_mask);
    const nudgeToken = `santa_nudge_in_pvz:${todayIso}`;
    const recDist = normalizeDistrictId(rec.district, Number(rec.building));
    const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
    const shortPvz = getShortPvzLabel(rec.order_pvz_address || 'ПВЗ по заказу', recDist);
    const deadlineDate = getEffectivePvzDeadlineDate(rec);
    const daysLeft = getDaysLeftUntilKrasnoyarskDate(deadlineDate);
    const deadlineLine =
      daysLeft !== null
        ? `\nСрок хранения в ПВЗ примерно до ${formatShortRuDate(deadlineDate)} (осталось ${formatDaysLeftRu(daysLeft)}).`
        : '';

    if (!recMask.has(nudgeToken)) {
      await appendWaveRemindedToken(rec.id, nudgeToken);
      await notifyParticipant({
        participantId: rec.id,
        title: '⏳ Ваш подарок всё ещё ждёт в ПВЗ — заберите его скорее!',
        body:
          `Ваш Тайный Санта проверил приложение ${mpLabel}: посылка в ${shortPvz} всё ещё не получена.${deadlineLine}\n\n` +
          `Пожалуйста, зайдите в ПВЗ в ближайшее время, чтобы подарок не уехал обратно! Если забираете сегодня — сначала запросите свежий код кнопкой ниже. Если уже забрали — отметьте это:`,
        buttons: [
          [{ text: '🔁 Нужен свежий код на сегодня', action: 'rec_bad_code' }],
          [{ text: '✅ Я уже забрал подарок!', action: 'rec_picked_up' }],
        ],
      });
      if (!me.is_test && !rec.is_test) {
        void notifyAdminTelegram(
          `⏳ Санта подтвердил: подарок ещё лежит в ПВЗ — ${me.nick} → ${rec.nick} (${mpLabel} · ${shortPvz}). Напомнили получателю.`,
          ADMIN_CONTROL_BUTTONS,
        ).catch(() => {});
      }
      await sendForMe(
        `Спасибо, что проверили! Отправили ${rec.nick} срочное напоминание забрать подарок и предупредили организатора.`,
        MAIN_MENU_BUTTONS,
      );
    } else {
      await sendForMe(
        `Спасибо! Сегодня мы уже отправили ${rec.nick} напоминание забрать подарок и держим ситуацию на контроле.`,
        MAIN_MENU_BUTTONS,
      );
    }
    return;
  }

  if (action === 'rec_raw_qr') {
    const unlocked =
      me.gift_status === 'code_sent' ||
      me.gift_status === 'picked_up' ||
      Boolean(me.wave_unlocked_at);
    if (!unlocked) {
      await sendForMe(
        'Оригинал скриншота станет доступен после открытия кодов вашей волны.',
        MAIN_MENU_BUTTONS,
      );
      return;
    }
    const rawQr = normalizePickupImageDataUrl(me.pickup_qr_image);
    if (!rawQr) {
      await sendForMe(
        'Санта передал только цифровой код (без картинки) или скриншот пока ещё не загружен.',
        MAIN_MENU_BUTTONS,
      );
      return;
    }
    const myDistrict = normalizeDistrictId(me.district, Number(me.building));
    const mpLabel = formatMarketplaceLabel(me.order_marketplace);
    const shortPvz = me.order_pvz_address
      ? getShortPvzLabel(me.order_pvz_address, myDistrict)
      : 'ПВЗ по заказу';
    const cleanCode = sanitizePickupCodeText(me.pickup_code_text);
    const caption =
      `📸 Оригинал скриншота от вашего Санты\n` +
      `• ПВЗ: ${mpLabel} · ${shortPvz} (09:00–21:00)\n` +
      (cleanCode ? `• Код: ${cleanCode}\n` : '') +
      `\nОткройте картинку на весь экран и покажите на кассе ПВЗ.`;
    const outBtns: ButtonRows = [
      [{ text: '✅ Я забрал подарок!', action: 'rec_picked_up' }],
      [{ text: '🔁 Нужен свежий код (на другой день)', action: 'rec_bad_code' }],
    ];
    const finalBtns = isMultiAccount ? prefixButtonsForParticipant(me.id, outBtns) : outBtns;
    const sentOk =
      channel === 'telegram'
        ? await sendTelegramPhotoDataUrl(chatId, rawQr, caption, toTgKeyboard(finalBtns))
        : await sendMaxPhotoDataUrl(chatId, rawQr, caption, finalBtns);
    if (!sentOk) {
      await sendForMe(
        'Не удалось отправить фото в чат — откройте оригинал скриншота в вашем личном кабинете на сайте santa.cuddle.su (Шаг 5).',
        outBtns,
      );
    }
    return;
  }

  if (action === 'rec_bad_code') {
    if (me.gift_status === 'picked_up') {
      await sendForMe('Подарок уже отмечен как полученный!');
      return;
    }
    if (
      me.gift_status !== 'code_sent' &&
      !me.wave_unlocked_at &&
      !(me.reordered_at && me.gift_status === 'arrived_pvz')
    ) {
      await sendForMe('Код выдачи ещё не открывался — сначала дождитесь открытия кодов вашей волны.');
      return;
    }
    const res = await processRecipientBadCode(me.id);
    if (!res.ok) {
      await sendForMe(res.error || 'Не удалось запросить свежий код.');
      return;
    }
    await sendForMe(
      '✅ Запрос отправлен вашему Санте! Подождите дома, пока придёт свежий код (и только потом идите в ПВЗ).',
    );
    return;
  }
}

async function findImplicitCodeTargetSanta(
  candidates: ParticipantRow[],
): Promise<ParticipantRow | null> {
  const todayIso = getKrasnoyarskTodayIso();
  const ready: ParticipantRow[] = [];
  for (const c of candidates) {
    if (c.is_excluded || c.is_reserve_santa || !c.assigned_recipient_id) continue;
    const rec = await getRecipientForSanta(c);
    if (!rec || rec.is_excluded || rec.gift_status === 'picked_up') continue;
    const isUrgent = Boolean(
      rec.reordered_at ||
        rec.fresh_code_requested_at ||
        (rec.early_rescue_state &&
          ['mutual_escrow', 'pledge_required', 'active_owed', 'completed'].includes(
            rec.early_rescue_state,
          )) ||
        c.early_rescue_state === 'mutual_escrow' ||
        c.early_rescue_state === 'active_owed',
    );
    const dayReached = !rec.pickup_target_date || rec.pickup_target_date <= todayIso;
    if (
      isUrgent ||
      (rec.gift_status === 'pickup_day_chosen' && dayReached) ||
      rec.gift_status === 'code_sent' ||
      (rec.gift_status === 'issue' && Boolean(rec.order_marketplace))
    ) {
      ready.push(c);
    }
  }
  return ready.length === 1 ? ready[0] : null;
}

type MaxAttachment = {
  type?: string;
  payload?: {
    url?: string;
    token?: string;
    filename?: string;
    name?: string;
    mime_type?: string;
    photos?: Array<{ url?: string; width?: number; height?: number }>;
  };
  filename?: string;
};

function extractMaxImageUrl(attachments?: MaxAttachment[]): string | undefined {
  if (!Array.isArray(attachments)) return undefined;
  for (const att of attachments) {
    if (!att) continue;
    let directUrl = typeof att.payload?.url === 'string' ? att.payload.url.trim() : undefined;
    if (!directUrl && Array.isArray(att.payload?.photos) && att.payload.photos.length > 0) {
      const sorted = [...att.payload.photos]
        .filter((p) => typeof p?.url === 'string' && p.url.trim().length > 0)
        .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0));
      directUrl = sorted[0]?.url?.trim();
    }
    if (!directUrl) continue;
    if (att.type === 'image') return directUrl;
    if (att.type === 'file') {
      const mimeHint = (att.payload?.mime_type || '').toLowerCase();
      if (mimeHint.startsWith('image/')) return directUrl;
      const fn = (att.filename || att.payload?.filename || att.payload?.name || directUrl).toLowerCase();
      if (/\.(png|jpe?g|webp|heic|heif|avif|bmp|gif|tiff?)(\?|$)/i.test(fn)) {
        return directUrl;
      }
      // Signed MAX CDN file URLs may omit filename extensions; allow unless clearly non-image
      const nonImageExt = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv|mp4|mov|avi|mkv|mp3|ogg|wav|m4a)(\?|$)/i.test(fn);
      if (!nonImageExt && (!att.filename && !att.payload?.filename || !/\.[a-z0-9]{2,5}(\?|$)/i.test(fn))) {
        return directUrl;
      }
    }
  }
  return undefined;
}

async function downloadUrlViaCurl(url: string, authHeader?: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const args = ['-sS', '-L', '-4', '-f', '-K', '-'];
    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let oversized = false;
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > 25 * 1024 * 1024) {
        oversized = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      console.warn('[MAX Bot] curl spawn error:', err.message);
      resolve(null);
    });
    child.on('close', (code) => {
      if (oversized || code !== 0 || chunks.length === 0) {
        console.warn('[MAX Bot] curl attachment failed:', code, oversized ? 'oversized' : stderr.trim().slice(0, 160));
        resolve(null);
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    const configLines = [
      `url = "${escapeCurlConfigValue(url)}"`,
      `user-agent = "Mozilla/5.0 (compatible; SantaBot/1.0)"`,
      `max-time = "25"`,
    ];
    if (authHeader) {
      configLines.push(`header = "Authorization: ${escapeCurlConfigValue(authHeader)}"`);
    }
    child.stdin.write(`${configLines.join('\n')}\n`);
    child.stdin.end();
  });
}

async function downloadMaxAttachmentAsDataUrl(imgUrl: string): Promise<string | null> {
  try {
    const parsed = new URL(imgUrl);
    const host = parsed.hostname.toLowerCase();
    const isPrivateHost =
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || isPrivateHost) {
      console.warn('[MAX Bot] Rejected attachment URL protocol/host:', parsed.protocol, host);
      return null;
    }

    const canSendMaxToken = (host === 'max.ru' || host.endsWith('.max.ru')) && Boolean(MAX_BOT_TOKEN);
    const baseHeaders: Record<string, string> = {
      Accept: 'image/*,*/*;q=0.8',
      'User-Agent': 'Mozilla/5.0 (compatible; SantaBot/1.0)',
    };

    let buf: Buffer | null = null;
    let headerCt = '';

    try {
      let imgRes = await fetch(imgUrl, {
        headers: baseHeaders,
        signal: AbortSignal.timeout(25_000),
      });
      if ((imgRes.status === 401 || imgRes.status === 403) && canSendMaxToken) {
        imgRes = await fetch(imgUrl, {
          headers: { ...baseHeaders, Authorization: MAX_BOT_TOKEN },
          signal: AbortSignal.timeout(25_000),
        });
      }
      if (imgRes.ok) {
        headerCt = (imgRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const ab = await imgRes.arrayBuffer();
        if (ab.byteLength > 0 && ab.byteLength <= 25 * 1024 * 1024) {
          buf = Buffer.from(ab);
        } else {
          console.warn('[MAX Bot] fetch attachment empty or >25MB:', ab.byteLength, headerCt, host);
        }
      } else {
        console.warn('[MAX Bot] fetch attachment HTTP error (trying curl fallback):', imgRes.status, host);
      }
    } catch (fetchErr) {
      console.warn(
        '[MAX Bot] fetch attachment threw (trying curl fallback):',
        host,
        fetchErr instanceof Error ? fetchErr.message : fetchErr,
      );
    }

    if (!buf) {
      buf = await downloadUrlViaCurl(imgUrl, canSendMaxToken ? MAX_BOT_TOKEN : undefined);
    }
    if (!buf || buf.length === 0 || buf.length > 25 * 1024 * 1024) {
      return null;
    }

    const normalized = await normalizePickupImageDataUrlAsync(buf);
    if (normalized) return normalized;

    const magicMime = detectRasterMimeFromBuffer(buf);
    const mime =
      magicMime ||
      (headerCt.startsWith('image/') && headerCt !== 'image/*' ? headerCt : null);
    if (!mime) {
      console.warn(
        '[MAX Bot] Unrecognized attachment format:',
        host,
        'bytes=',
        buf.length,
        'ct=',
        headerCt || 'none',
        'head=',
        buf.subarray(0, 16).toString('hex'),
      );
      return null;
    }
    const fallbackNorm = await normalizePickupImageDataUrlAsync(`data:${mime};base64,${buf.toString('base64')}`);
    if (!fallbackNorm) {
      console.warn('[MAX Bot] normalizePickupImageDataUrlAsync failed:', mime, buf.length, host);
    }
    return fallbackNorm;
  } catch (err) {
    console.warn('[MAX Bot] downloadMaxAttachmentAsDataUrl error:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function handlePendingBotCodeInput(
  channel: 'telegram' | 'max',
  chatId: string,
  me: ParticipantRow,
  codeText: string | null,
  qrImage: string | null,
): Promise<boolean> {
  if (me.awaiting_bot_input !== 'awaiting_wb_code') return false;

  const candidates =
    channel === 'telegram'
      ? await getParticipantsByTelegramChatId(chatId)
      : await getParticipantsByMaxChatId(chatId);
  const isMulti = candidates.length > 1 || Boolean(me.is_test);

  const send = (text: string, buttons?: ButtonRows) => {
    const outBtns = buttons ?? MAIN_MENU_BUTTONS;
    const finalBtns = isMulti ? prefixButtonsForParticipant(me.id, outBtns) : outBtns;
    return channel === 'telegram'
      ? sendTelegramText(chatId, text, toTgKeyboard(finalBtns))
      : sendMaxText(chatId, text, finalBtns);
  };

  const qrWindow = isQrSubmissionWindowOpen();
  if (!me.is_test && !qrWindow.open) {
    await setAwaitingBotInput(me.id, null);
    await send(buildQrWindowClosedMessage(qrWindow.hour, qrWindow.minute), MAIN_MENU_BUTTONS);
    return true;
  }

  if (!qrImage && !me.is_test) {
    await send(
      '📸 Просто цифры не принимаются — нужен свежий сегодняшний скриншот QR-кода (WB) или штрих-кода (Ozon) картинкой.\n\n' +
        'Сделайте скриншот в приложении и отправьте его фото сюда:',
      [[{ text: '❌ Отмена', action: 'santa_cancel_input' }]],
    );
    return true;
  }

  await setAwaitingBotInput(me.id, null);
  const res = await processSantaSendCode({
    santaId: me.id,
    codeText: sanitizePickupCodeText(codeText),
    qrImage,
  });

  if (!res.ok) {
    await send(res.error || 'Не удалось отправить код. Попробуйте ещё раз через меню.');
  } else if (res.mode === 'escrow_pending') {
    await send(
      `🔐 Готово! Ваш скриншот сохранён (${res.submittedCount} из ${res.totalCount}).\n` +
        `Как только остальные участники группы сдадут свои коды, подарки откроются всем одновременно!`,
      MAIN_MENU_BUTTONS,
    );
  } else if (res.mode === 'wave_unlocked') {
    await send(
      `🎉 Вы сдали финальный код (${res.submittedCount}/${res.totalCount}) — вся группа открылась одновременно! Можете забирать и свой подарок.`,
      [
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
        [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
      ],
    );
  } else {
    await send(
      'Готово! Свежий код выдачи отправлен вашему получателю!',
      [
        [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    );
  }
  return true;
}

async function handlePendingBotThanksInput(
  channel: 'telegram' | 'max',
  chatId: string,
  me: ParticipantRow,
  text: string,
): Promise<boolean> {
  if (me.awaiting_bot_input !== 'awaiting_santa_thanks') return false;
  const candidates =
    channel === 'telegram'
      ? await getParticipantsByTelegramChatId(chatId)
      : await getParticipantsByMaxChatId(chatId);
  const isMulti = candidates.length > 1 || Boolean(me.is_test);
  const send = (outText: string, buttons?: ButtonRows) => {
    const outBtns = buttons ?? MAIN_MENU_BUTTONS;
    const finalBtns = isMulti ? prefixButtonsForParticipant(me.id, outBtns) : outBtns;
    return channel === 'telegram'
      ? sendTelegramText(chatId, outText, toTgKeyboard(finalBtns))
      : sendMaxText(chatId, outText, finalBtns);
  };

  const trimmed = text.trim();
  if (trimmed.length < 3) {
    await send('Напишите хотя бы пару слов для вашего Санты (или нажмите отмену):', [
      [{ text: '🎄 Спасибо за чудесный подарок!', action: 'rec_thanks_preset:1' }],
      [{ text: '❌ Отмена', action: 'santa_cancel_input' }],
    ]);
    return true;
  }

  await setAwaitingBotInput(me.id, null);
  const res = await processRecipientThankYou({ recipientId: me.id, messageText: trimmed });
  await send(
    res.ok
      ? '💌 Передали ваши тёплые слова вашему Тайному Санте! С наступающим Новым годом! 🎄'
      : res.error || 'Не удалось отправить сообщение.',
    MAIN_MENU_BUTTONS,
  );
  return true;
}

async function handlePendingBotStorageDateInput(
  channel: 'telegram' | 'max',
  chatId: string,
  me: ParticipantRow,
  text: string,
): Promise<boolean> {
  if (me.awaiting_bot_input !== 'awaiting_pvz_storage_date') return false;
  const candidates =
    channel === 'telegram'
      ? await getParticipantsByTelegramChatId(chatId)
      : await getParticipantsByMaxChatId(chatId);
  const isMulti = candidates.length > 1 || Boolean(me.is_test);
  const send = (outText: string, buttons?: ButtonRows) => {
    const outBtns = buttons ?? MAIN_MENU_BUTTONS;
    const finalBtns = isMulti ? prefixButtonsForParticipant(me.id, outBtns) : outBtns;
    return channel === 'telegram'
      ? sendTelegramText(chatId, outText, toTgKeyboard(finalBtns))
      : sendMaxText(chatId, outText, finalBtns);
  };

  const parsedIso = parseUserStorageDateInput(text);
  if (!parsedIso) {
    await send(
      'Не получилось распознать дату 😅\nНапишите её в формате «26.12» или «26 декабря» (или нажмите «Отмена»):',
      [[{ text: '❌ Отмена', action: 'santa_cancel_input' }]],
    );
    return true;
  }

  const rec = await getRecipientForSanta(me);
  await setAwaitingBotInput(me.id, null);
  if (!rec) {
    await send('Получатель не найден.', MAIN_MENU_BUTTONS);
    return true;
  }

  const daysLeft = getDaysLeftUntilKrasnoyarskDate(parsedIso);
  if (daysLeft !== null && daysLeft <= 6) {
    const mpLbl = formatMarketplaceLabel(rec.order_marketplace);
    await send(
      `⚠️ Стоп! Вы написали очень близкую дату — до ${formatShortRuDate(parsedIso)} (осталось всего ${formatDaysLeftRu(daysLeft)}).\n\n` +
        `Напоминаем: это НЕ желаемый день выдачи! Если подтвердить такую близкую дату, система подумает, что посылка скоро уедет обратно на склад, и откроет коды раньше волны.\n\n` +
        `В приложении ${mpLbl} в строке «Забрать до ...» действительно написано именно до ${formatShortRuDate(parsedIso)}?`,
      [
        [
          {
            text: `✅ Да, в ${mpLbl} именно до ${formatShortRuDate(parsedIso)}`,
            action: `santa_confirm_storage:${parsedIso}`,
          },
        ],
        [{ text: '↩️ Нет, выберу реальный срок хранения', action: 'santa_edit_storage' }],
      ],
    );
    return true;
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
  await send(
    `✅ Подтвердили дату «Забрать до ${formatShortRuDate(parsedIso)}» (осталось ${formatDaysLeftRu(daysLeft)})!\n` +
      `Мы будем следить за этим крайним сроком, чтобы посылка не уехала обратно.`,
    [[{ text: '🎁 Кому я дарю', action: 'santa_target' }], ...MAIN_MENU_BUTTONS],
  );
  return true;
}

async function handlePendingBotEmergencyPhoneInput(
  channel: 'telegram' | 'max',
  chatId: string,
  me: ParticipantRow,
  text: string,
): Promise<boolean> {
  if (me.awaiting_bot_input !== 'awaiting_emergency_phone') return false;
  const candidates =
    channel === 'telegram'
      ? await getParticipantsByTelegramChatId(chatId)
      : await getParticipantsByMaxChatId(chatId);
  const isMulti = candidates.length > 1 || Boolean(me.is_test);
  const send = (outText: string, buttons?: ButtonRows) => {
    const outBtns = buttons ?? MAIN_MENU_BUTTONS;
    const finalBtns = isMulti ? prefixButtonsForParticipant(me.id, outBtns) : outBtns;
    return channel === 'telegram'
      ? sendTelegramText(chatId, outText, toTgKeyboard(finalBtns))
      : sendMaxText(chatId, outText, finalBtns);
  };

  const digits = text.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    await send(
      'Не получилось распознать номер телефона 😅\nПришлите, пожалуйста, минимум 10 цифр (например, +7 999 123-45-67) или нажмите «Отмена»:',
      [[{ text: '❌ Отмена', action: 'santa_cancel_input' }]],
    );
    return true;
  }

  let normalized = text.trim().slice(0, 32);
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    const d = digits.slice(1);
    normalized = `+7 ${d.slice(0, 3)} ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
  } else if (digits.length === 10) {
    normalized = `+7 ${digits.slice(0, 3)} ${digits.slice(3, 6)}-${digits.slice(6, 8)}-${digits.slice(8, 10)}`;
  }

  await setParticipantEmergencyPhone(me.id, normalized);
  await setAwaitingBotInput(me.id, null);

  if (!me.is_test) {
    const rec = await getRecipientForSanta(me);
    void notifyAdminTelegram(
      `📱 Экстренный телефон от ${me.nick}: ${normalized}` + (rec ? ` (подарок для ${rec.nick})` : ''),
    ).catch(() => {});
  }

  await send(
    `✅ Спасибо! Сохранили номер ${normalized} строго для организатора (соседи его не видят).\n` +
      `Как только ваш заказ приедет в ПВЗ, обязательно отметьте это в боте или на сайте!`,
    MAIN_MENU_BUTTONS,
  );
  return true;
}

// ============================================================================
// TELEGRAM BOT FORWARDED OFFER IMPORT (/import)
// ============================================================================

interface TelegramMessageEntityLike {
  type: string;
  offset: number;
  length: number;
  url?: string;
}

export interface TelegramImportMessageLike {
  text?: string;
  caption?: string;
  entities?: TelegramMessageEntityLike[];
  caption_entities?: TelegramMessageEntityLike[];
  forward_origin?: {
    type?: string;
    message_id?: number;
    chat?: { id?: number; type?: string; title?: string; username?: string };
  };
  forward_from_chat?: { id?: number; type?: string; title?: string; username?: string };
  forward_from_message_id?: number;
  reply_markup?: {
    inline_keyboard?: Array<Array<{ text?: string; url?: string }>>;
  };
}

export function extractOfferTextFromTelegramMessage(msg: TelegramImportMessageLike): string {
  const baseText = (msg.text || msg.caption || '').trim();
  const entities = msg.entities ?? msg.caption_entities ?? [];
  const extraParts: string[] = [];

  for (const ent of entities) {
    if (ent.type !== 'text_link' || !ent.url) continue;
    const url = ent.url.trim();
    if (!/^https?:\/\//i.test(url)) continue;
    if (/^https?:\/\/(?:t\.me|telegram\.me)\//i.test(url)) continue;
    if (!baseText.includes(url)) {
      extraParts.push(url);
    }
  }

  for (const row of msg.reply_markup?.inline_keyboard ?? []) {
    for (const btn of row) {
      const url = btn.url?.trim() || '';
      if (!/^https?:\/\//i.test(url)) continue;
      if (/^https?:\/\/(?:t\.me|telegram\.me)\//i.test(url)) continue;
      if (!baseText.includes(url) && !extraParts.includes(url)) {
        const label = (btn.text || '').trim();
        const usefulLabel =
          label && !/купить|открыть|перейти|ссылка|ozon|wb|заказать/i.test(label) ? label : '';
        extraParts.push([usefulLabel, url].filter(Boolean).join(' '));
      }
    }
  }

  return [baseText, ...extraParts].filter(Boolean).join('\n');
}

const telegramAdminImportUntil = new Map<string, number>();

interface PendingTelegramImportBatch {
  importedCount: number;
  skippedCount: number;
  sampleTitles: string[];
  sampleErrors: string[];
  timer: ReturnType<typeof setTimeout> | null;
}

const telegramImportBatchByChat = new Map<string, PendingTelegramImportBatch>();

function queueTelegramImportBatchSummary(
  chatId: string,
  importedTitles: string[],
  errors: string[],
): void {
  const existing = telegramImportBatchByChat.get(chatId) ?? {
    importedCount: 0,
    skippedCount: 0,
    sampleTitles: [],
    sampleErrors: [],
    timer: null,
  };

  if (existing.timer) {
    clearTimeout(existing.timer);
  }

  existing.importedCount += importedTitles.length;
  existing.skippedCount += errors.length;
  for (const t of importedTitles) {
    if (existing.sampleTitles.length < 5 && !existing.sampleTitles.includes(t)) {
      existing.sampleTitles.push(t);
    }
  }
  for (const e of errors) {
    if (existing.sampleErrors.length < 3) {
      existing.sampleErrors.push(e);
    }
  }

  existing.timer = setTimeout(async () => {
    const snap = telegramImportBatchByChat.get(chatId);
    telegramImportBatchByChat.delete(chatId);
    if (!snap) return;

    try {
      const activeTotal = (await getActiveAffiliateOffers()).length;
      const lines: string[] = [
        `✅ Импорт в каталог завершён: сохранено ${snap.importedCount} шт. (всего активных в каталоге: ${activeTotal}).`,
      ];
      if (snap.sampleTitles.length > 0) {
        lines.push(
          `Примеры: ${snap.sampleTitles.join(' · ')}${
            snap.importedCount > snap.sampleTitles.length
              ? ` и ещё ${snap.importedCount - snap.sampleTitles.length}`
              : ''
          }`,
        );
      }
      if (snap.skippedCount > 0) {
        lines.push(`Пропущено строк/постов без ссылки или названия: ${snap.skippedCount}`);
        for (const err of snap.sampleErrors) {
          lines.push(`• ${err}`);
        }
      }
      lines.push('Можете переслать ещё посты или завершить режим командой /import_stop.');
      await sendTelegramText(chatId, lines.join('\n'));
    } catch (err) {
      console.error('[Telegram Bot] Failed to send import batch summary:', err);
    }
  }, 1600);

  telegramImportBatchByChat.set(chatId, existing);
}

// ============================================================================
// POLLING LOCKS & SHUTDOWN COORDINATION
// ============================================================================

const PG_LOCK_ID_TELEGRAM = 84729101;
const PG_LOCK_ID_MAX = 84729102;
const heldLockFiles = new Set<string>();

function getBotLockFilePath(channel: 'telegram' | 'max', token: string): string {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex').slice(0, 10);
  return path.join(process.cwd(), 'data', `.bot-poller-${channel}-${tokenHash}.pid`);
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    return code === 'EPERM';
  }
}

function tryAcquireLocalBotLock(channel: 'telegram' | 'max', token: string): boolean {
  const lockPath = getBotLockFilePath(channel, token);
  try {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    if (fs.existsSync(lockPath)) {
      const existingRaw = fs.readFileSync(lockPath, 'utf-8').trim();
      const existingPid = Number(existingRaw);
      if (existingPid === process.pid) {
        heldLockFiles.add(lockPath);
        return true;
      }
      if (Number.isInteger(existingPid) && existingPid > 0 && isProcessAlive(existingPid)) {
        return false;
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore race
      }
    }
    fs.writeFileSync(lockPath, `${process.pid}\n`, { flag: 'wx' });
    heldLockFiles.add(lockPath);
    return true;
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'EEXIST') {
      try {
        const currentPid = Number(fs.readFileSync(lockPath, 'utf-8').trim());
        return currentPid === process.pid;
      } catch {
        return false;
      }
    }
    // Fail-open on read-only filesystems
    return true;
  }
}

function releaseLocalBotLocks(): void {
  for (const lockPath of heldLockFiles) {
    try {
      if (fs.existsSync(lockPath)) {
        const pid = Number(fs.readFileSync(lockPath, 'utf-8').trim());
        if (pid === process.pid) {
          fs.unlinkSync(lockPath);
        }
      }
    } catch {
      // ignore
    }
  }
  heldLockFiles.clear();
}

// ============================================================================
// TELEGRAM POLLING LOOP
// ============================================================================

let tgPollingStarted = false;
let tgShutdownRequested = false;
let tgOffset = 0;
let tgPollTimer: ReturnType<typeof setTimeout> | null = null;
let tgPollAbortController: AbortController | null = null;

export function startTelegramPolling(): void {
  if (!isTelegramEnabled()) {
    botDiag.telegram.status = 'unconfigured';
    return;
  }
  if (BOT_POLLING_DISABLED) {
    botDiag.telegram.status = 'disabled';
    console.log('[Telegram Bot] Polling disabled via DISABLE_BOT_POLLING (send-only mode).');
    return;
  }
  if (tgPollingStarted) return;
  tgPollingStarted = true;
  tgShutdownRequested = false;
  botDiag.telegram.status = 'starting';

  const allowedUpdates = encodeURIComponent(JSON.stringify(['message', 'callback_query']));
  let tgCommandsInitialized = false;
  let tgConsecutiveErrors = 0;
  let lastLoggedTgErrorAt = 0;
  let loggedStandbyLock = false;

  const acquireBothLocks = async (): Promise<boolean> => {
    const localOk = tryAcquireLocalBotLock('telegram', TG_BOT_TOKEN);
    if (!localOk) return false;
    const pgOk = await tryAcquirePgPollerLock(PG_LOCK_ID_TELEGRAM);
    if (!pgOk) return false;
    return true;
  };

  const initBot = async () => {
    if (tgShutdownRequested || tgCommandsInitialized) return;
    try {
      await tgApiRequest('deleteWebhook?drop_pending_updates=false', undefined, 15, tgPollAbortController?.signal);
      await tgApiRequest(
        'setMyCommands',
        {
          commands: [
            { command: 'start', description: 'Привязать анкету или открыть меню' },
            { command: 'give', description: 'Кому я дарю и управление заказом' },
            { command: 'gift', description: 'Статус моего подарка от Санты' },
            { command: 'pin', description: 'Напомнить PIN от сайта' },
            { command: 'import', description: 'Импорт товаров из постов (организатор)' },
            { command: 'test_draw', description: 'Тест жеребьёвки 11 дек (организатор)' },
            { command: 'stats', description: 'Статистика (для организатора)' },
          ],
        },
        15,
        tgPollAbortController?.signal,
      );
      tgCommandsInitialized = true;
      console.log(
        `[Telegram Bot] Polling started (@${TELEGRAM_BOT_USERNAME || 'bot'}, iface=${TELEGRAM_INTERFACE || 'default'})`,
      );
      void syncConnectedTelegramUsernames(false);
    } catch (err) {
      if (!isAbortLikeError(err)) {
        console.error('[Telegram Bot] Init error:', err);
      }
    }
  };

  const scheduleNext = (delayMs: number) => {
    if (tgShutdownRequested) return;
    if (tgPollTimer) clearTimeout(tgPollTimer);
    tgPollTimer = setTimeout(() => {
      void poll();
    }, delayMs);
  };

  const poll = async () => {
    if (tgShutdownRequested) return;

    const locked = await acquireBothLocks();
    if (!locked) {
      botDiag.telegram.status = 'standby_lock';
      botDiag.telegram.lastError =
        'Другой процесс на этом сервере/БД уже опрашивает Telegram (режим ожидания без 409).';
      if (!loggedStandbyLock) {
        loggedStandbyLock = true;
        console.warn('[Telegram Bot] Poller lock held by another process — staying in standby mode.');
      }
      scheduleNext(30_000);
      return;
    }
    loggedStandbyLock = false;

    if (!tgCommandsInitialized) {
      await initBot();
    }
    if (tgShutdownRequested) return;

    tgPollAbortController = new AbortController();
    let nextDelayMs = 800;

    try {
      const res = await tgApiRequest(
        `getUpdates?timeout=25&offset=${tgOffset}&allowed_updates=${allowedUpdates}`,
        undefined,
        35,
        tgPollAbortController.signal,
      );
      if (tgShutdownRequested) return;

      if (res.ok) {
        tgConsecutiveErrors = 0;
        botDiag.telegram.status = 'polling';
        botDiag.telegram.lastError = null;
        botDiag.telegram.lastOkAt = new Date().toISOString();

        const data = JSON.parse(res.text) as {
          ok: boolean;
          result?: Array<{
            update_id: number;
            message?: {
              chat: { id: number };
              from?: { username?: string };
              text?: string;
              caption?: string;
              entities?: TelegramMessageEntityLike[];
              caption_entities?: TelegramMessageEntityLike[];
              forward_origin?: {
                type?: string;
                message_id?: number;
                chat?: { id?: number; type?: string; title?: string; username?: string };
              };
              forward_from_chat?: { id?: number; type?: string; title?: string; username?: string };
              forward_from_message_id?: number;
              reply_markup?: {
                inline_keyboard?: Array<Array<{ text?: string; url?: string }>>;
              };
              photo?: Array<{ file_id: string; file_size?: number }>;
              document?: { file_id: string; mime_type?: string };
            };
            callback_query?: {
              id: string;
              data?: string;
              from?: { id: number; username?: string };
              message?: { chat: { id: number } };
            };
          }>;
        };

        if ((data.result?.length ?? 0) > 0) {
          botDiag.telegram.lastUpdateAt = new Date().toISOString();
        }

        for (const upd of data.result ?? []) {
          tgOffset = upd.update_id + 1;
          try {
            if (upd.callback_query) {
              const cb = upd.callback_query;
              await answerTelegramCallback(cb.id);
              const chatId = cb.message?.chat?.id
                ? String(cb.message.chat.id)
                : cb.from?.id
                  ? String(cb.from.id)
                  : '';
              const cleanCbUname = cb.from?.username?.trim().replace(/^@/, '') || null;
              if (chatId && cleanCbUname) {
                await saveTelegramUsernameChatId(cleanCbUname, chatId).catch(() => {});
                const linkedRow = await getParticipantRowByTelegramChatId(chatId);
                if (linkedRow && linkedRow.telegram_username !== cleanCbUname) {
                  await updateParticipantMessengerProfile(linkedRow.id, {
                    telegramUsername: cleanCbUname,
                  });
                }
              }
              if (chatId) {
                await clearChatBlocked('telegram', chatId, true).catch(() => {});
              }
              if (chatId && cb.data) {
                await handleBotAction('telegram', chatId, cb.data, cleanCbUname);
              }
              continue;
            }

            const msg = upd.message;
            if (!msg) continue;

            const chatId = String(msg.chat.id);
            const tgFromUsername = msg.from?.username?.trim().replace(/^@/, '') || null;
            if (tgFromUsername) {
              await saveTelegramUsernameChatId(tgFromUsername, chatId).catch(() => {});
            }
            const text = (msg.text || msg.caption || '').trim();
            const lower = text.toLowerCase();

            if (lower === '/test_draw' || lower === '/testdraw') {
              await handleBotAction('telegram', chatId, 'admin_test_menu', tgFromUsername);
              continue;
            }

            if (
              (lower === '/stats' || lower === 'stats' || lower === '/waves' || lower === '/circles') &&
              (await isAuthorizedTelegramAdmin(chatId, tgFromUsername))
            ) {
              const report = await buildAdminWavesReportText();
              await sendTelegramText(
                chatId,
                report,
                toTgKeyboard(ADMIN_CONTROL_BUTTONS),
              );
              continue;
            }

            if (
              (lower === '/dolg' || lower === '/pending') &&
              (await isAuthorizedTelegramAdmin(chatId, tgFromUsername))
            ) {
              const report = await buildAdminDolgReportText();
              await sendTelegramText(
                chatId,
                report,
                toTgKeyboard(ADMIN_CONTROL_BUTTONS),
              );
              continue;
            }

            if (
              (lower === '/import' || lower === '/import_offers') &&
              (await isAuthorizedTelegramAdmin(chatId, tgFromUsername))
            ) {
              telegramAdminImportUntil.set(chatId, Date.now() + 30 * 60 * 1000);
              await sendTelegramText(
                chatId,
                '📥 Режим импорта товаров включён на 30 минут.\n\n' +
                  'Просто перешлите сюда посты из вашего канала (можно выделить и переслать сразу все 87 постов пачкой) или отправьте текст со ссылками — я автоматически вытащу названия, цены, площадки WB/Ozon, erid и разложу теги под анкеты участников.\n\n' +
                  'Когда закончите — можно отправить /import_stop.',
              );
              continue;
            }

            if (
              (lower === '/import_stop' || lower === '/stop_import') &&
              (await isAuthorizedTelegramAdmin(chatId, tgFromUsername))
            ) {
              telegramAdminImportUntil.delete(chatId);
              await sendTelegramText(chatId, '✅ Режим импорта товаров выключен.');
              continue;
            }

            const tgCandidates = await getParticipantsByTelegramChatId(chatId);
            const me = tgCandidates[0];
            if (me) {
              await clearChatBlocked('telegram', chatId, true).catch(() => {});
            }
            if (me && tgFromUsername && me.telegram_username !== tgFromUsername) {
              for (const row of tgCandidates) {
                if (row.telegram_username !== tgFromUsername) {
                  await updateParticipantMessengerProfile(row.id, {
                    telegramUsername: tgFromUsername,
                  });
                }
              }
            }

            const isCommand =
              lower.startsWith('/start') ||
              lower === '/give' ||
              lower === '/target' ||
              lower === '/gift' ||
              lower === '/code' ||
              lower === '/pin' ||
              lower === '/import' ||
              lower === '/import_offers' ||
              lower === '/import_stop' ||
              lower === '/stop_import' ||
              lower === '/test_draw' ||
              lower === '/testdraw' ||
              lower === '/stats' ||
              lower === '/waves' ||
              lower === '/circles' ||
              lower === '/dolg' ||
              lower === '/pending';

            const isForwardedFromChannel = Boolean(
              msg.forward_from_chat?.type === 'channel' ||
                msg.forward_origin?.type === 'channel' ||
                msg.forward_origin?.chat?.type === 'channel',
            );
            const isAdminImportActive =
              (telegramAdminImportUntil.get(chatId) ?? 0) > Date.now();

            if (
              !isCommand &&
              (isForwardedFromChannel || isAdminImportActive) &&
              (await isAuthorizedTelegramAdmin(chatId, tgFromUsername))
            ) {
              const extractedOfferText = extractOfferTextFromTelegramMessage(msg);
              if (/https?:\/\/\S+/i.test(extractedOfferText)) {
                let parsed = parseQuickOfferText(extractedOfferText);
                let resolvedPhotoUrl = '';

                const msgPhotoFileId =
                  msg.photo && msg.photo.length > 0
                    ? msg.photo[msg.photo.length - 1].file_id
                    : msg.document?.file_id && msg.document.mime_type?.startsWith('image/')
                      ? msg.document.file_id
                      : null;

                if (msgPhotoFileId && parsed.items[0]?.affiliateUrl) {
                  const dataUrl = await downloadTelegramFileAsDataUrl(msgPhotoFileId);
                  const parsedImg = dataUrl ? parseImageDataUrl(dataUrl) : null;
                  if (parsedImg) {
                    try {
                      const photosDir = path.join(process.cwd(), 'data', 'offer-photos');
                      fs.mkdirSync(photosDir, { recursive: true });
                      const fileIdHash = deterministicTelegramOfferId(parsed.items[0].affiliateUrl);
                      const fileName = `${fileIdHash}.${parsedImg.ext}`;
                      fs.writeFileSync(path.join(photosDir, fileName), parsedImg.buffer);
                      resolvedPhotoUrl = `${getPublicBaseUrl()}/api/gift-photo/${fileName}`;
                    } catch (err) {
                      console.warn('[Telegram Import] Failed saving offer photo:', err);
                    }
                  }
                }

                const fwdUsername =
                  msg.forward_origin?.chat?.username || msg.forward_from_chat?.username;
                const fwdMsgId =
                  msg.forward_origin?.message_id || msg.forward_from_message_id;
                if (fwdUsername && fwdMsgId && (parsed.items.length === 0 || !resolvedPhotoUrl)) {
                  const previewPost = await fetchTelegramPostPreview(fwdUsername, fwdMsgId);
                  if (previewPost) {
                    if (!resolvedPhotoUrl && previewPost.photoUrl) {
                      resolvedPhotoUrl = previewPost.photoUrl;
                    }
                    if (parsed.items.length === 0) {
                      const extractedPreview = extractOffersFromTelegramPosts([previewPost]);
                      if (extractedPreview.items.length > 0) {
                        parsed = {
                          items: extractedPreview.items,
                          errors: extractedPreview.errors,
                        };
                        if (!resolvedPhotoUrl) {
                          resolvedPhotoUrl = extractedPreview.items[0]?.imageUrl || '';
                        }
                      }
                    }
                  }
                }

                const savedTitles: string[] = [];
                for (const item of parsed.items) {
                  let itemImage =
                    'imageUrl' in item && typeof item.imageUrl === 'string' && item.imageUrl
                      ? item.imageUrl
                      : resolvedPhotoUrl;
                  let priceRub = item.priceRub;
                  let priceSource = item.priceSource;
                  let deliveryDaysMax = item.deliveryDaysMax;
                  let deliveryLabel = item.deliveryLabel;
                  let deliverySource = item.deliverySource;
                  let rating = item.rating;
                  let reviewsCount = item.reviewsCount;

                  if (priceSource === 'default' || deliverySource === 'default' || !itemImage) {
                    const fetched = await enrichOfferMetadataFromUrl(
                      item.affiliateUrl,
                      item.marketplace,
                    );
                    if (fetched.priceRub && priceSource === 'default') {
                      priceRub = fetched.priceRub;
                      priceSource = 'fetched';
                    }
                    if (fetched.deliveryLabel && deliverySource === 'default') {
                      deliveryLabel = fetched.deliveryLabel;
                      deliveryDaysMax = fetched.deliveryDaysMax ?? deliveryDaysMax;
                      deliverySource = 'fetched';
                    }
                    if (fetched.rating) rating = fetched.rating;
                    if (typeof fetched.reviewsCount === 'number' && fetched.reviewsCount > 0) {
                      reviewsCount = fetched.reviewsCount;
                    }
                    if (!itemImage && fetched.imageUrl) {
                      itemImage = fetched.imageUrl;
                    }
                  }

                  await upsertAffiliateOffer({
                    id: deterministicTelegramOfferId(item.affiliateUrl),
                    title: item.title,
                    marketplace: item.marketplace,
                    priceRub,
                    priceSource,
                    rating,
                    reviewsCount,
                    deliveryDaysMax,
                    deliveryLabel,
                    deliverySource,
                    keywords: item.keywords,
                    allergenTags: item.allergenTags,
                    affiliateUrl: item.affiliateUrl,
                    legalText: item.legalText,
                    imageUrl: itemImage,
                    sourceProvider: 'manual',
                    isUniversal: item.isUniversal,
                    isActive: true,
                  });
                  savedTitles.push(item.title);
                }
                if (savedTitles.length > 0 || parsed.errors.length > 0) {
                  queueTelegramImportBatchSummary(chatId, savedTitles, parsed.errors);
                  continue;
                }
              } else if (isAdminImportActive && extractedOfferText) {
                queueTelegramImportBatchSummary(chatId, [], [
                  `Не найдена ссылка (http/https) в сообщении: «${extractedOfferText.slice(0, 60)}»`,
                ]);
                continue;
              }
            }

            const awaitingThanks = tgCandidates.find(
              (c) => c.awaiting_bot_input === 'awaiting_santa_thanks',
            );
            if (!isCommand && awaitingThanks && text) {
              await handlePendingBotThanksInput('telegram', chatId, awaitingThanks, text);
              continue;
            }

            const awaitingStorageDate = tgCandidates.find(
              (c) => c.awaiting_bot_input === 'awaiting_pvz_storage_date',
            );
            if (!isCommand && awaitingStorageDate && text) {
              await handlePendingBotStorageDateInput('telegram', chatId, awaitingStorageDate, text);
              continue;
            }

            const awaitingEmergencyPhone = tgCandidates.find(
              (c) => c.awaiting_bot_input === 'awaiting_emergency_phone',
            );
            if (!isCommand && awaitingEmergencyPhone && text) {
              await handlePendingBotEmergencyPhoneInput('telegram', chatId, awaitingEmergencyPhone, text);
              continue;
            }

            const largestPhoto =
              msg.photo && msg.photo.length > 0 ? msg.photo[msg.photo.length - 1] : null;
            const docImageId =
              msg.document?.file_id && msg.document.mime_type?.startsWith('image/')
                ? msg.document.file_id
                : null;
            const tgFileIdToFetch = largestPhoto?.file_id ?? docImageId;

            const awaitingMe = tgCandidates.find(
              (c) => c.awaiting_bot_input === 'awaiting_wb_code',
            );
            if (!isCommand && awaitingMe) {
              const qrImage = tgFileIdToFetch
                ? await downloadTelegramFileAsDataUrl(tgFileIdToFetch)
                : null;
              if (tgFileIdToFetch && !qrImage) {
                await sendTelegramText(
                  chatId,
                  '⚠️ Не удалось загрузить эту картинку (возможно, файл больше 5 МБ). Пожалуйста, отправьте обычный скриншот поменьше или загрузите его на сайте santa.cuddle.su.',
                  toTgKeyboard(MAIN_MENU_BUTTONS),
                );
                continue;
              }
              if (text || qrImage || tgFileIdToFetch) {
                await handlePendingBotCodeInput('telegram', chatId, awaitingMe, text || null, qrImage);
                continue;
              }
            } else if (!isCommand && tgFileIdToFetch && tgCandidates.length > 0) {
              const implicitSanta = await findImplicitCodeTargetSanta(tgCandidates);
              if (implicitSanta) {
                const qrImage = await downloadTelegramFileAsDataUrl(tgFileIdToFetch);
                if (!qrImage) {
                  await sendTelegramText(
                    chatId,
                    '⚠️ Не удалось загрузить эту картинку (возможно, файл больше 5 МБ). Пожалуйста, отправьте обычный скриншот поменьше или загрузите его на сайте santa.cuddle.su.',
                    toTgKeyboard(MAIN_MENU_BUTTONS),
                  );
                  continue;
                }
                await handlePendingBotCodeInput(
                  'telegram',
                  chatId,
                  { ...implicitSanta, awaiting_bot_input: 'awaiting_wb_code' },
                  text || null,
                  qrImage,
                );
                continue;
              }
            }

            if (lower === '/give' || lower === '/target') {
              await handleBotAction('telegram', chatId, 'santa_target');
              continue;
            }
            if (lower === '/gift' || lower === '/code') {
              await handleBotAction('telegram', chatId, 'santa_my_gift');
              continue;
            }
            if (lower === '/pin') {
              await sendTelegramText(
                chatId,
                me
                  ? `Ваш PIN для входа на сайт santa.cuddle.su: ${me.pin_code} (имя в заявке: ${me.nick})`
                  : 'Сначала привяжите заявку на сайте santa.cuddle.su.',
                toTgKeyboard(MAIN_MENU_BUTTONS),
              );
              continue;
            }

            if (text.startsWith('/start ') || text.startsWith('snt_') || text.startsWith('tg_')) {
              const token = text.startsWith('/start ') ? text.slice(7).trim() : text;
              const row = await linkTelegramByToken(token, chatId, tgFromUsername);

              if (row) {
                const dMeta = getDistrictMeta(row.district);
                const wbList = getDistrictPvzSummary('wb', row.district);
                const ozonList = getDistrictPvzSummary('ozon', row.district);
                await sendTelegramText(
                  chatId,
                  `✅ Готово! Telegram подключён для ${row.nick} (${dMeta.shortName})\n` +
                    `• Ваш PIN для сайта: ${row.pin_code}\n\n` +
                    `11 декабря сюда придёт карточка вашего получателя.\n` +
                    `Заказываем подарок (800–1000 ₽) до ${ORDER_DEADLINE_LABEL} туда, где нет ваших личных покупок:\n` +
                    `• WB: ${wbList}\n` +
                    `• Ozon: ${ozonList}\n\n` +
                    `━━━━━━━━━━━━━━\n` +
                    `⚠️ После заказа обязательно нажмите «Я заказал» (без этого получение вашего подарка закрыто, а ${AUTO_EXCLUDE_DEADLINE_LABEL} не заказавшие исключаются с переносом подарков).\n` +
                    `━━━━━━━━━━━━━━`,
                  toTgKeyboard(MAIN_MENU_BUTTONS),
                );
              } else {
                await sendTelegramText(
                  chatId,
                  'Код привязки не найден. Откройте santa.cuddle.su, заполните анкету (или войдите по PIN) и нажмите «Подключить Telegram».',
                );
              }
            } else if (lower === '/start') {
              const isAdm = await isAuthorizedTelegramAdmin(chatId, tgFromUsername);
              if (tgCandidates.length > 1) {
                await sendTelegramText(
                  chatId,
                  `👥 К вашему Telegram подключено ${tgCandidates.length} анкет (включая тестовые). Выберите анкету:`,
                  toTgKeyboard([
                    ...tgCandidates.map((c) => [
                      { text: `${c.is_test ? '🧪 ' : '👤 '}${c.nick}`, action: `${c.id}|santa_target` },
                    ]),
                    ...(isAdm
                      ? [
                          ...ADMIN_CONTROL_BUTTONS,
                          [{ text: '🧪 Тест жеребьёвки 11 дек', action: 'admin_test_menu' }],
                        ]
                      : []),
                  ]),
                );
                continue;
              }
              if (me) {
                const startBtns = Boolean(me.is_test)
                  ? prefixButtonsForParticipant(me.id, MAIN_MENU_BUTTONS)
                  : MAIN_MENU_BUTTONS;
                await sendTelegramText(
                  chatId,
                  `С возвращением, ${me.nick}! Уведомления подключены. Выберите действие кнопками ниже:`,
                  toTgKeyboard([
                    ...startBtns,
                    ...(isAdm
                      ? [
                          ...ADMIN_CONTROL_BUTTONS,
                          [{ text: '🧪 Тест жеребьёвки 11 дек', action: 'admin_test_menu' }],
                        ]
                      : []),
                  ]),
                );
                continue;
              }
              const username = tgFromUsername ? `@${tgFromUsername}` : null;
              if (username) {
                const row = await linkTelegramByNick(username, chatId, tgFromUsername);
                if (row) {
                  await sendTelegramText(
                    chatId,
                    `Привет, ${row.nick}! Ваш Telegram привязан к «Тайному Санте» (PIN для сайта: ${row.pin_code}).`,
                    toTgKeyboard([
                      ...MAIN_MENU_BUTTONS,
                      ...(isAdm
                        ? [
                            ...ADMIN_CONTROL_BUTTONS,
                            [{ text: '🧪 Тест жеребьёвки 11 дек', action: 'admin_test_menu' }],
                          ]
                        : []),
                    ]),
                  );
                  continue;
                }
              }
              if (isAdm) {
                await sendTelegramText(
                  chatId,
                  'Привет, организатор! Ваш Telegram запомнен для контроля (@mondarink).\n\nДоступные команды: /waves (все круги) и /dolg (кто ещё не заказал):',
                  toTgKeyboard([...ADMIN_CONTROL_BUTTONS, ...ADMIN_TEST_DRAW_BUTTONS]),
                );
                continue;
              }
              await sendTelegramText(
                chatId,
                'Привет! Это бот «Тайного Санты» (мкр. Светлый и Преображенский).\n\nЗаполните анкету за 1 минуту на сайте santa.cuddle.su и нажмите «Подключить Telegram» — сюда придёт всё по игре!',
              );
            }
          } catch (updErr) {
            console.error('[Telegram Bot] Update handling error:', updErr);
          }
        }
      } else if (res.status === 409) {
        tgConsecutiveErrors += 1;
        botDiag.telegram.conflictCount += 1;
        botDiag.telegram.status = 'conflict_409';
        botDiag.telegram.lastErrorAt = new Date().toISOString();
        botDiag.telegram.lastError =
          'Telegram 409 Conflict: другой сервер или процесс уже опрашивает этот же TELEGRAM_BOT_TOKEN.';
        if (tgConsecutiveErrors === 1 || tgConsecutiveErrors % 5 === 0) {
          console.error(
            `[Telegram Bot] 409 Conflict (#${botDiag.telegram.conflictCount}): another instance is polling the same bot token. Backing off cleanly.`,
          );
          await tgApiRequest('deleteWebhook?drop_pending_updates=false', undefined, 10, tgPollAbortController.signal).catch(
            () => {},
          );
        }
        nextDelayMs =
          Math.min(60_000, Math.round(10_000 * Math.pow(1.6, Math.min(4, tgConsecutiveErrors - 1)))) +
          Math.floor(Math.random() * 2000);
      } else {
        tgConsecutiveErrors += 1;
        botDiag.telegram.status = 'error';
        botDiag.telegram.lastErrorAt = new Date().toISOString();
        botDiag.telegram.lastError = `HTTP ${res.status}: ${res.text.slice(0, 160)}`;
        if (Date.now() - lastLoggedTgErrorAt > 30_000) {
          lastLoggedTgErrorAt = Date.now();
          console.error(`[Telegram Bot] getUpdates HTTP ${res.status}: ${res.text.slice(0, 200)}`);
        }
        nextDelayMs = Math.min(30_000, 2000 * Math.pow(2, Math.min(4, tgConsecutiveErrors - 1)));
      }
    } catch (err) {
      if (tgShutdownRequested || isAbortLikeError(err)) {
        return;
      }
      tgConsecutiveErrors += 1;
      botDiag.telegram.status = 'error';
      botDiag.telegram.lastErrorAt = new Date().toISOString();
      botDiag.telegram.lastError = err instanceof Error ? err.message : String(err);
      if (Date.now() - lastLoggedTgErrorAt > 30_000) {
        lastLoggedTgErrorAt = Date.now();
        console.error('[Telegram Bot] Poll error:', err);
      }
      nextDelayMs = Math.min(30_000, 2000 * Math.pow(2, Math.min(4, tgConsecutiveErrors - 1)));
    } finally {
      tgPollAbortController = null;
    }

    scheduleNext(nextDelayMs);
  };

  void poll();
}

// ============================================================================
// MAX POLLING LOOP
// ============================================================================

let maxPollingStarted = false;
let maxShutdownRequested = false;
let maxMarker: number | null = null;
let maxPollTimer: ReturnType<typeof setTimeout> | null = null;
let maxPollAbortController: AbortController | null = null;

export function startMaxPolling(): void {
  if (!isMaxEnabled()) {
    botDiag.max.status = 'unconfigured';
    return;
  }
  if (BOT_POLLING_DISABLED) {
    botDiag.max.status = 'disabled';
    console.log('[MAX Bot] Polling disabled via DISABLE_BOT_POLLING (send-only mode).');
    return;
  }
  if (maxPollingStarted) return;
  maxPollingStarted = true;
  maxShutdownRequested = false;
  botDiag.max.status = 'starting';

  let maxInitialized = false;
  let maxConsecutiveErrors = 0;
  let lastLoggedMaxErrorAt = 0;
  let loggedMaxStandby = false;

  const acquireBothLocks = async (): Promise<boolean> => {
    const localOk = tryAcquireLocalBotLock('max', MAX_BOT_TOKEN);
    if (!localOk) return false;
    const pgOk = await tryAcquirePgPollerLock(PG_LOCK_ID_MAX);
    if (!pgOk) return false;
    return true;
  };

  const initMaxBot = async () => {
    if (maxShutdownRequested || maxInitialized) return;
    const candidates = CONFIGURED_MAX_API_BASE
      ? [CONFIGURED_MAX_API_BASE]
      : ['https://platform-api.max.ru', 'https://botapi.max.ru', 'https://platform-api2.max.ru'];

    for (const base of candidates) {
      if (maxShutdownRequested) return;
      try {
        const res = await maxApiRequest(base, 'me', 'GET', undefined, 10, maxPollAbortController?.signal);
        if (res.ok) {
          const meData = JSON.parse(res.text) as { username?: string; name?: string };
          activeMaxApiBase = base;
          if (!detectedMaxUsername && meData.username) {
            detectedMaxUsername = meData.username.replace(/^@/, '');
          }
          maxInitialized = true;
          console.log(
            `[MAX Bot] Polling started (@${detectedMaxUsername || meData.name || 'bot'}, api=${activeMaxApiBase})`,
          );
          return;
        }
        console.error(`[MAX Bot] /me on ${base} HTTP ${res.status}: ${res.text.slice(0, 160)}`);
      } catch (err) {
        if (isAbortLikeError(err)) return;
        console.error(`[MAX Bot] /me on ${base} error:`, err);
      }
    }
  };

  const scheduleNext = (delayMs: number) => {
    if (maxShutdownRequested) return;
    if (maxPollTimer) clearTimeout(maxPollTimer);
    maxPollTimer = setTimeout(() => {
      void poll();
    }, delayMs);
  };

  const poll = async () => {
    if (maxShutdownRequested) return;

    const locked = await acquireBothLocks();
    if (!locked) {
      botDiag.max.status = 'standby_lock';
      botDiag.max.lastError = 'Другой процесс на этом сервере/БД уже опрашивает MAX.';
      if (!loggedMaxStandby) {
        loggedMaxStandby = true;
        console.warn('[MAX Bot] Poller lock held by another process — staying in standby mode.');
      }
      scheduleNext(30_000);
      return;
    }
    loggedMaxStandby = false;

    if (!maxInitialized) {
      await initMaxBot();
    }
    if (maxShutdownRequested) return;

    maxPollAbortController = new AbortController();
    let nextDelayMs = 800;

    try {
      const markerParam = maxMarker !== null ? `&marker=${maxMarker}` : '';
      const res = await maxApiRequest(
        activeMaxApiBase,
        `updates?timeout=25${markerParam}`,
        'GET',
        undefined,
        35,
        maxPollAbortController.signal,
      );
      if (maxShutdownRequested) return;

      if (res.ok) {
        maxConsecutiveErrors = 0;
        botDiag.max.status = 'polling';
        botDiag.max.lastError = null;
        botDiag.max.lastOkAt = new Date().toISOString();

        const data = JSON.parse(res.text) as {
          marker?: number | null;
          updates?: Array<{
            update_type: string;
            payload?: string | null;
            chat_id?: number;
            user?: {
              user_id?: number;
              id?: number;
              username?: string;
              first_name?: string;
              last_name?: string;
              name?: string;
            };
            callback?: {
              callback_id?: string;
              payload?: string;
              user?: {
                user_id?: number;
                id?: number;
                username?: string;
                first_name?: string;
                last_name?: string;
                name?: string;
              };
            };
            message?: {
              recipient?: { chat_id?: number };
              sender?: {
                user_id?: number;
                id?: number;
                username?: string;
                first_name?: string;
                last_name?: string;
                name?: string;
              };
              body?: {
                text?: string;
                attachments?: MaxAttachment[];
              };
            };
          }>;
        };

        if ((data.updates?.length ?? 0) > 0) {
          botDiag.max.lastUpdateAt = new Date().toISOString();
        }

        if (typeof data.marker === 'number') {
          maxMarker = data.marker;
        }

        for (const upd of data.updates ?? []) {
          try {
            if (upd.update_type === 'message_callback' && upd.callback) {
              if (upd.callback.callback_id) {
                await answerMaxCallback(upd.callback.callback_id);
              }
              const rawChatId = upd.message?.recipient?.chat_id
                ? String(upd.message.recipient.chat_id)
                : upd.callback.user?.user_id || upd.callback.user?.id
                  ? `u:${upd.callback.user.user_id ?? upd.callback.user.id}`
                  : '';
              const maxName = extractMaxDisplayName(upd.callback.user ?? upd.user);
              if (rawChatId && maxName) {
                const existing = await getParticipantRowByMaxChatId(rawChatId);
                if (existing && existing.max_display_name !== maxName) {
                  await updateParticipantMessengerProfile(existing.id, { maxDisplayName: maxName });
                }
              }
              if (rawChatId) {
                await clearChatBlocked('max', rawChatId, true).catch(() => {});
              }
              if (rawChatId && upd.callback.payload) {
                await handleBotAction('max', rawChatId, upd.callback.payload);
              }
              continue;
            }

            if (upd.update_type === 'bot_started') {
              const rawChatId = upd.chat_id
                ? String(upd.chat_id)
                : upd.user?.user_id || upd.user?.id
                  ? `u:${upd.user.user_id ?? upd.user.id}`
                  : '';
              if (!rawChatId) continue;

              const maxName = extractMaxDisplayName(upd.user);
              const payload = upd.payload?.trim() || '';
              if (payload) {
                const row = await linkMaxByToken(payload, rawChatId, maxName);
                if (row) {
                  const dMeta = getDistrictMeta(row.district);
                  const wbList = getDistrictPvzSummary('wb', row.district);
                  const ozonList = getDistrictPvzSummary('ozon', row.district);
                  await sendMaxText(
                    rawChatId,
                    `✅ Готово! MAX подключён для ${row.nick} (${dMeta.shortName})\n` +
                      `• Ваш PIN для сайта: ${row.pin_code}\n\n` +
                      `11 декабря сюда придёт карточка вашего получателя.\n` +
                      `Заказываем подарок (800–1000 ₽) до ${ORDER_DEADLINE_LABEL} туда, где нет ваших личных покупок:\n` +
                      `• WB: ${wbList}\n` +
                      `• Ozon: ${ozonList}\n\n` +
                      `━━━━━━━━━━━━━━\n` +
                      `⚠️ После заказа обязательно нажмите «Я заказал» (без этого получение вашего подарка закрыто, а ${AUTO_EXCLUDE_DEADLINE_LABEL} не заказавшие удаляются с переносом подарков).\n` +
                      `━━━━━━━━━━━━━━`,
                  );
                  continue;
                }
              }

              const maxStartedCandidates = await getParticipantsByMaxChatId(rawChatId);
              const existing = maxStartedCandidates[0];
              if (existing) {
                await clearChatBlocked('max', rawChatId, true).catch(() => {});
                if (maxName && existing.max_display_name !== maxName) {
                  await updateParticipantMessengerProfile(existing.id, { maxDisplayName: maxName });
                }
                if (maxStartedCandidates.length > 1) {
                  await sendMaxText(
                    rawChatId,
                    `👥 К вашему MAX подключено ${maxStartedCandidates.length} анкет. Выберите анкету:`,
                    maxStartedCandidates.map((c) => [
                      { text: `${c.is_test ? '🧪 ' : '👤 '}${c.nick}`, action: `${c.id}|santa_target` },
                    ]),
                  );
                } else {
                  await sendMaxText(
                    rawChatId,
                    `С возвращением, ${existing.nick}! Уведомления в MAX подключены. Выберите действие кнопками ниже:`,
                  );
                }
                continue;
              }

              const username = upd.user?.username ? `@${upd.user.username}` : null;
              if (username) {
                const row = await linkMaxByNick(username, rawChatId, maxName);
                if (row) {
                  await sendMaxText(
                    rawChatId,
                    `Привет, ${row.nick}! Ваш MAX привязан к «Тайному Санте» (PIN для сайта: ${row.pin_code}).`,
                  );
                  continue;
                }
              }

              await sendMaxText(
                rawChatId,
                'Привет! Это бот «Тайного Санты» (мкр. Светлый и Преображенский).\nЗапишитесь на сайте santa.cuddle.su и нажмите «Подключить MAX» — или отправьте сюда код привязки (snt_...).',
                false,
              );
            } else if (upd.update_type === 'message_created') {
              const text = upd.message?.body?.text?.trim() || '';
              const rawChatId = upd.message?.recipient?.chat_id
                ? String(upd.message.recipient.chat_id)
                : upd.message?.sender?.user_id || upd.message?.sender?.id
                  ? `u:${upd.message.sender.user_id ?? upd.message.sender.id}`
                  : '';
              if (!rawChatId) continue;

              const maxName = extractMaxDisplayName(upd.message?.sender ?? upd.user);
              const lower = text.toLowerCase();
              const maxCandidates = await getParticipantsByMaxChatId(rawChatId);
              const me = maxCandidates[0];
              if (me) {
                await clearChatBlocked('max', rawChatId, true).catch(() => {});
              }
              if (me && maxName) {
                for (const row of maxCandidates) {
                  if (row.max_display_name !== maxName) {
                    await updateParticipantMessengerProfile(row.id, { maxDisplayName: maxName });
                  }
                }
              }

              const isCommand =
                lower === '/target' ||
                lower === '/give' ||
                lower === '/gift' ||
                lower === '/code' ||
                lower === '/pin' ||
                lower.startsWith('/start ') ||
                text.startsWith('snt_') ||
                text.startsWith('tg_');

              const awaitingMaxThanks = maxCandidates.find(
                (c) => c.awaiting_bot_input === 'awaiting_santa_thanks',
              );
              if (!isCommand && awaitingMaxThanks && text) {
                await handlePendingBotThanksInput('max', rawChatId, awaitingMaxThanks, text);
                continue;
              }

              const awaitingMaxStorageDate = maxCandidates.find(
                (c) => c.awaiting_bot_input === 'awaiting_pvz_storage_date',
              );
              if (!isCommand && awaitingMaxStorageDate && text) {
                await handlePendingBotStorageDateInput('max', rawChatId, awaitingMaxStorageDate, text);
                continue;
              }

              const awaitingMaxEmergencyPhone = maxCandidates.find(
                (c) => c.awaiting_bot_input === 'awaiting_emergency_phone',
              );
              if (!isCommand && awaitingMaxEmergencyPhone && text) {
                await handlePendingBotEmergencyPhoneInput('max', rawChatId, awaitingMaxEmergencyPhone, text);
                continue;
              }

              const imgUrl = extractMaxImageUrl(upd.message?.body?.attachments);

              const awaitingMaxMe = maxCandidates.find(
                (c) => c.awaiting_bot_input === 'awaiting_wb_code',
              );
              if (!isCommand && awaitingMaxMe) {
                const maxQrImage = imgUrl ? await downloadMaxAttachmentAsDataUrl(imgUrl) : null;
                if (imgUrl && !maxQrImage) {
                  await sendMaxText(
                    rawChatId,
                    '⚠️ Не удалось загрузить прикреплённое фото из MAX (файл слишком большой или формат не распознан). Пожалуйста, отправьте обычный скриншот поменьше или загрузите его на сайте santa.cuddle.su.',
                  );
                  continue;
                }
                if (text || maxQrImage || imgUrl) {
                  await handlePendingBotCodeInput('max', rawChatId, awaitingMaxMe, text || null, maxQrImage);
                  continue;
                }
              } else if (!isCommand && imgUrl && maxCandidates.length > 0) {
                const implicitMaxSanta = await findImplicitCodeTargetSanta(maxCandidates);
                if (implicitMaxSanta) {
                  const maxQrImage = await downloadMaxAttachmentAsDataUrl(imgUrl);
                  if (!maxQrImage) {
                    await sendMaxText(
                      rawChatId,
                      '⚠️ Не удалось загрузить прикреплённое фото из MAX (файл слишком большой или формат не распознан). Пожалуйста, отправьте обычный скриншот поменьше или загрузите его на сайте santa.cuddle.su.',
                    );
                    continue;
                  }
                  await handlePendingBotCodeInput(
                    'max',
                    rawChatId,
                    { ...implicitMaxSanta, awaiting_bot_input: 'awaiting_wb_code' },
                    text || null,
                    maxQrImage,
                  );
                  continue;
                }
                await sendMaxText(
                  rawChatId,
                  'Чтобы отправить скриншот QR-кода, сначала нажмите «🔑 Отправить код выдачи» в разделе «🎁 Кому я дарю» (или выберите анкету, если у вас их несколько).',
                );
                continue;
              }

              if (lower === '/target' || lower === '/give' || lower.includes('кому я дарю')) {
                await handleBotAction('max', rawChatId, 'santa_target');
                continue;
              }
              if (lower === '/gift' || lower === '/code' || lower.includes('мой подарок')) {
                await handleBotAction('max', rawChatId, 'santa_my_gift');
                continue;
              }
              if (lower === '/pin' || lower.includes('пин') || lower === 'pin') {
                await sendMaxText(
                  rawChatId,
                  me
                    ? `Ваш PIN для входа на сайт santa.cuddle.su: ${me.pin_code} (имя в заявке: ${me.nick})`
                    : 'Сначала привяжите заявку на сайте santa.cuddle.su.',
                );
                continue;
              }

              if (lower === '/start') {
                if (maxCandidates.length > 1) {
                  await sendMaxText(
                    rawChatId,
                    `👥 К вашему MAX подключено ${maxCandidates.length} анкет. Выберите анкету:`,
                    maxCandidates.map((c) => [
                      { text: `${c.is_test ? '🧪 ' : '👤 '}${c.nick}`, action: `${c.id}|santa_target` },
                    ]),
                  );
                } else if (me) {
                  await sendMaxText(
                    rawChatId,
                    `С возвращением, ${me.nick}! Уведомления в MAX подключены. Выберите действие кнопками ниже:`,
                  );
                } else {
                  await sendMaxText(
                    rawChatId,
                    'Привет! Это бот «Тайного Санты» (мкр. Светлый и Преображенский).\nЗапишитесь на сайте santa.cuddle.su и нажмите «Подключить MAX» — или отправьте сюда код привязки (snt_...).',
                    false,
                  );
                }
                continue;
              }

              const cleanToken = text.startsWith('/start ') ? text.slice(7).trim() : text;
              if (cleanToken.startsWith('snt_') || cleanToken.startsWith('tg_')) {
                const row = await linkMaxByToken(cleanToken, rawChatId, maxName);
                if (row) {
                  await sendMaxText(
                    rawChatId,
                    `✅ Готово! Уведомления в MAX подключены для ${row.nick} (PIN: ${row.pin_code}). Ждите жеребьёвку 11 декабря!`,
                  );
                } else {
                  await sendMaxText(
                    rawChatId,
                    'Код привязки не найден. Проверьте код на сайте santa.cuddle.su.',
                    false,
                  );
                }
              }
            }
          } catch (updErr) {
            console.error('[MAX Bot] Update handling error:', updErr);
          }
        }
      } else {
        maxConsecutiveErrors += 1;
        if (res.status === 409) {
          botDiag.max.conflictCount += 1;
          botDiag.max.status = 'conflict_409';
          botDiag.max.lastError = 'MAX 409 Conflict: другой экземпляр использует этот MAX_BOT_TOKEN.';
        } else {
          botDiag.max.status = 'error';
          botDiag.max.lastError = `HTTP ${res.status}: ${res.text.slice(0, 160)}`;
        }
        botDiag.max.lastErrorAt = new Date().toISOString();
        if (Date.now() - lastLoggedMaxErrorAt > 30_000) {
          lastLoggedMaxErrorAt = Date.now();
          console.error(`[MAX Bot] updates HTTP ${res.status}: ${res.text.slice(0, 200)}`);
        }
        nextDelayMs =
          res.status === 409 || res.status === 429
            ? Math.min(60_000, 10_000 * Math.pow(1.5, Math.min(4, maxConsecutiveErrors - 1)))
            : Math.min(30_000, 2000 * Math.pow(2, Math.min(4, maxConsecutiveErrors - 1)));
      }
    } catch (err) {
      if (maxShutdownRequested || isAbortLikeError(err)) {
        return;
      }
      maxConsecutiveErrors += 1;
      botDiag.max.status = 'error';
      botDiag.max.lastErrorAt = new Date().toISOString();
      botDiag.max.lastError = err instanceof Error ? err.message : String(err);
      if (Date.now() - lastLoggedMaxErrorAt > 30_000) {
        lastLoggedMaxErrorAt = Date.now();
        console.error('[MAX Bot] Poll error:', err);
      }
      nextDelayMs = Math.min(30_000, 2000 * Math.pow(2, Math.min(4, maxConsecutiveErrors - 1)));
    } finally {
      maxPollAbortController = null;
    }

    scheduleNext(nextDelayMs);
  };

  void poll();
}

export async function stopBotPolling(): Promise<void> {
  tgShutdownRequested = true;
  maxShutdownRequested = true;
  tgPollingStarted = false;
  maxPollingStarted = false;

  if (tgPollTimer) {
    clearTimeout(tgPollTimer);
    tgPollTimer = null;
  }
  if (maxPollTimer) {
    clearTimeout(maxPollTimer);
    maxPollTimer = null;
  }

  try {
    tgPollAbortController?.abort();
  } catch {
    // ignore
  }
  try {
    maxPollAbortController?.abort();
  } catch {
    // ignore
  }
  tgPollAbortController = null;
  maxPollAbortController = null;

  releaseLocalBotLocks();
  await releasePgPollerLock().catch(() => {});
}
