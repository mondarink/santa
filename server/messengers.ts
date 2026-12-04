import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createNotificationRecord,
  getActiveAffiliateOffers,
  getActiveSantaForRecipient,
  getAllParticipants,
  getDuePickupReminders,
  getParticipantRowById,
  getParticipantRowByMaxChatId,
  getParticipantRowByTelegramChatId,
  getSettings,
  linkMaxByNick,
  linkMaxByToken,
  linkTelegramByNick,
  linkTelegramByToken,
  markCodeInvalidByRecipient,
  markGiftArrivedPvz,
  markGiftOrdered,
  markGiftPickedUp,
  saveGiftPickupCode,
  setAwaitingBotInput,
  setRecipientPickupDay,
  setSantaRemindedDay,
  type ParticipantRow,
} from './db.ts';
import {
  formatRecommendationsForBot,
  matchGiftOffersForRecipient,
} from './gifts.ts';
import {
  AUTO_EXCLUDE_DEADLINE_LABEL,
  type DistrictId,
  getAllowedPvzAddresses,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHouseName,
  getKrasnoyarskHour,
  getKrasnoyarskTodayIso,
  getPickupDayOptions,
  getShortPvzLabel,
  isAllowedPvzForMarketplace,
  normalizeDistrictId,
  ORDER_DEADLINE_LABEL,
} from '../src/lib/houses.ts';
import type { MarketplaceType } from '../src/types.ts';

const TG_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
export const TELEGRAM_BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME?.trim() || null;
const TELEGRAM_ADMIN_CHAT_ID = process.env.TELEGRAM_ADMIN_CHAT_ID?.trim() || '';
const TELEGRAM_INTERFACE = process.env.TELEGRAM_INTERFACE?.trim() || '';

const MAX_BOT_TOKEN = process.env.MAX_BOT_TOKEN?.trim() || '';
export const MAX_BOT_USERNAME = process.env.MAX_BOT_USERNAME?.trim() || null;
const CONFIGURED_MAX_API_BASE = (process.env.MAX_API_BASE?.trim() || '').replace(/\/+$/, '');
let activeMaxApiBase = CONFIGURED_MAX_API_BASE || 'https://platform-api.max.ru';
let detectedMaxUsername: string | null = MAX_BOT_USERNAME;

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

async function maxApiRequest(
  baseUrl: string,
  pathAndQuery: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  timeoutSec = 15,
): Promise<{ ok: boolean; status: number; text: string }> {
  const fullUrl = `${baseUrl}/${pathAndQuery.replace(/^\/+/, '')}`;
  const payloadStr = body !== undefined ? JSON.stringify(body) : undefined;

  return new Promise((resolve, reject) => {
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
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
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
): Promise<TgResponse> {
  const url = `https://api.telegram.org/bot${TG_BOT_TOKEN}/${pathAndQuery}`;

  if (!TELEGRAM_INTERFACE) {
    const res = await fetch(url, {
      method: body !== undefined ? 'POST' : 'GET',
      ...(body !== undefined
        ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
      signal: AbortSignal.timeout(timeoutSec * 1000),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  }

  return new Promise<TgResponse>((resolve, reject) => {
    const args = ['-sS', '-4', '--interface', TELEGRAM_INTERFACE, '-K', '-', '-w', '\n%{http_code}'];
    if (body !== undefined) {
      args.push('-X', 'POST', '-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body));
    }

    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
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

    if (buf.length === 0 || buf.length > 5 * 1024 * 1024) return null;
    const lowerPath = filePath.toLowerCase();
    const ext = lowerPath.endsWith('.png')
      ? 'image/png'
      : lowerPath.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    return `data:${ext};base64,${buf.toString('base64')}`;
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
  action: string;
}

type ButtonRows = BotActionButton[][];

interface TgInlineKeyboard {
  inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
}

const MAIN_MENU_BUTTONS: ButtonRows = [
  [
    { text: '🎁 Кому я дарю', action: 'santa_target' },
    { text: '🎀 Мой подарок', action: 'santa_my_gift' },
  ],
];

function toTgKeyboard(rows: ButtonRows): TgInlineKeyboard {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((btn) => ({ text: btn.text, callback_data: btn.action })),
    ),
  };
}

function toMaxAttachments(rows: ButtonRows) {
  return [
    {
      type: 'inline_keyboard',
      payload: {
        buttons: rows.map((row) =>
          row.map((btn) => ({ type: 'callback', text: btn.text, payload: btn.action })),
        ),
      },
    },
  ];
}

function parseImageDataUrl(dataUrl: string): { mime: string; ext: string; buffer: Buffer } | null {
  const match = /^data:(image\/(png|jpeg|jpg|webp));base64,(.+)$/i.exec(dataUrl.trim());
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

export async function sendTelegramText(
  chatId: string,
  text: string,
  replyMarkup?: TgInlineKeyboard,
): Promise<boolean> {
  if (!isTelegramEnabled()) return false;
  try {
    const res = await tgApiRequest(
      'sendMessage',
      {
        chat_id: chatId,
        text,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      },
      15,
    );
    if (!res.ok) {
      console.error(`[Telegram Bot] sendMessage HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    }
    return res.ok;
  } catch (err) {
    console.error('[Telegram Bot] sendMessage error:', err);
    return false;
  }
}

async function sendTelegramPhotoDataUrl(
  chatId: string,
  dataUrl: string,
  caption: string,
  replyMarkup?: TgInlineKeyboard,
): Promise<boolean> {
  if (!isTelegramEnabled()) return false;
  const parsed = parseImageDataUrl(dataUrl);
  if (!parsed) return false;

  const trimmedCaption = caption.slice(0, 1000);
  const url = `https://api.telegram.org/bot${TG_BOT_TOKEN}/sendPhoto`;

  if (!TELEGRAM_INTERFACE) {
    try {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('caption', trimmedCaption);
      if (replyMarkup) {
        form.append('reply_markup', JSON.stringify(replyMarkup));
      }
      form.append(
        'photo',
        new Blob([new Uint8Array(parsed.buffer)], { type: parsed.mime }),
        `qr.${parsed.ext}`,
      );

      const res = await fetch(url, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error(`[Telegram Bot] sendPhoto HTTP ${res.status}: ${errText.slice(0, 250)}`);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[Telegram Bot] sendPhoto fetch error:', err);
      return false;
    }
  }

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tmpFile = path.join(os.tmpdir(), `santa-qr-${stamp}.${parsed.ext}`);
  const tmpCaption = path.join(os.tmpdir(), `santa-cap-${stamp}.txt`);
  try {
    fs.writeFileSync(tmpFile, parsed.buffer);
    fs.writeFileSync(tmpCaption, trimmedCaption, 'utf8');
    const args = ['-sS', '-4', '--interface', TELEGRAM_INTERFACE, '-K', '-', '-w', '\n%{http_code}'];
    args.push('-F', `chat_id=${chatId}`, '-F', `caption=<${tmpCaption}`);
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
          resolve(false);
          return;
        }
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
      if (res.ok) return true;
      if (res.status === 400 && res.text.includes('attachment.not.ready') && attempt < delays.length - 1) {
        continue;
      }
      console.error(`[MAX Bot] sendPhoto HTTP ${res.status}: ${res.text.slice(0, 220)}`);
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

export async function notifyParticipant(params: {
  participantId: string;
  title: string;
  body: string;
  buttons?: ButtonRows;
  qrImageDataUrl?: string | null;
}): Promise<{ deliveredTelegram: boolean; deliveredMax: boolean }> {
  const row = await getParticipantRowById(params.participantId);
  if (!row) {
    return { deliveredTelegram: false, deliveredMax: false };
  }

  const fullText = `${params.title}\n\n${params.body}`;
  const buttons = params.buttons ?? MAIN_MENU_BUTTONS;
  let deliveredTelegram = false;
  let deliveredMax = false;

  const preferMax = row.preferred_messenger === 'max';

  const tryTelegram = async () => {
    if (!row.telegram_chat_id || !isTelegramEnabled()) return false;
    if (params.qrImageDataUrl) {
      const photoOk = await sendTelegramPhotoDataUrl(
        row.telegram_chat_id,
        params.qrImageDataUrl,
        fullText,
        toTgKeyboard(buttons),
      );
      if (photoOk) return true;
    }
    return sendTelegramText(row.telegram_chat_id, fullText, toTgKeyboard(buttons));
  };

  const tryMax = async () => {
    if (!row.max_chat_id || !isMaxEnabled()) return false;
    if (params.qrImageDataUrl) {
      const photoOk = await sendMaxPhotoDataUrl(
        row.max_chat_id,
        params.qrImageDataUrl,
        fullText,
        buttons,
      );
      if (photoOk) return true;
    }
    const extraQrNote = params.qrImageDataUrl
      ? '\n\n(Скриншот QR-кода также открыт в вашем кабинете на сайте santa.cuddle.su)'
      : '';
    return sendMaxText(row.max_chat_id, `${fullText}${extraQrNote}`, buttons);
  };

  if (preferMax && row.max_chat_id && isMaxEnabled()) {
    deliveredMax = await tryMax();
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'max',
      title: params.title,
      body: params.body,
      deliveryStatus: deliveredMax ? 'sent' : 'failed',
    });
  } else if (row.telegram_chat_id && isTelegramEnabled()) {
    deliveredTelegram = await tryTelegram();
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'telegram',
      title: params.title,
      body: params.body,
      deliveryStatus: deliveredTelegram ? 'sent' : 'failed',
    });
  } else if (row.max_chat_id && isMaxEnabled()) {
    deliveredMax = await tryMax();
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'max',
      title: params.title,
      body: params.body,
      deliveryStatus: deliveredMax ? 'sent' : 'failed',
    });
  } else {
    await createNotificationRecord({
      participantId: params.participantId,
      channel: preferMax ? 'max' : 'telegram',
      title: params.title,
      body: params.body,
      deliveryStatus: 'unlinked',
    });
  }

  return { deliveredTelegram, deliveredMax };
}

export async function notifyAdminTelegram(text: string): Promise<boolean> {
  if (!TELEGRAM_ADMIN_CHAT_ID || !isTelegramEnabled()) return false;
  return sendTelegramText(TELEGRAM_ADMIN_CHAT_ID, text);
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

export async function getOutgoingMutualBlocker(participant: ParticipantRow): Promise<{
  blocked: boolean;
  recipientNick?: string;
}> {
  if (participant.is_reserve_santa || !participant.assigned_recipient_id) {
    return { blocked: false };
  }
  const target = await getParticipantRowById(participant.assigned_recipient_id);
  if (
    target &&
    !target.covered_by_reserve_id &&
    (target.gift_status === 'pending' ||
      (target.gift_status === 'issue' && !target.order_marketplace))
  ) {
    return { blocked: true, recipientNick: target.nick };
  }
  return { blocked: false };
}

export async function processSantaOrdered(params: {
  santaId: string;
  marketplace: MarketplaceType;
  pvzAddress: string;
}): Promise<{ ok: boolean; error?: string }> {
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

  const district = normalizeDistrictId(rec.district, Number(rec.building));
  if (!isAllowedPvzForMarketplace(params.marketplace, params.pvzAddress, district)) {
    const allowedSummary = getDistrictPvzSummary(params.marketplace, district);
    return {
      ok: false,
      error: `Для ${formatMarketplaceLabel(params.marketplace)} (${getDistrictMeta(district).shortName}) доступны ПВЗ: ${allowedSummary}.`,
    };
  }

  await markGiftOrdered({
    recipientId: rec.id,
    marketplace: params.marketplace,
    pvzAddress: params.pvzAddress,
  });

  const mpLabel = formatMarketplaceLabel(params.marketplace);
  await notifyParticipant({
    participantId: rec.id,
    title: 'Ваш Тайный Санта уже заказал подарок!',
    body:
      `Подарок оформлен на ${mpLabel} и скоро поедет в ПВЗ.\n` +
      `Как только он прибудет в пункт выдачи, мы напишем вам и спросим, в какой день вам удобно его забрать.`,
    buttons: MAIN_MENU_BUTTONS,
  });

  return { ok: true };
}

export async function processSantaArrivedPvz(params: {
  santaId: string;
  marketplace?: MarketplaceType;
  pvzAddress?: string;
}): Promise<{ ok: boolean; error?: string }> {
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
  });

  const freshRec = (await getParticipantRowById(rec.id)) ?? rec;
  const recDistrict = normalizeDistrictId(freshRec.district, Number(freshRec.building));
  const mpLabel = formatMarketplaceLabel(freshRec.order_marketplace);
  const pvz = freshRec.order_pvz_address || 'пункт выдачи по адресу из заказа';
  const shortPvz = getShortPvzLabel(pvz, recDistrict);
  const dayOptions = getPickupDayOptions();

  const blocker = await getOutgoingMutualBlocker(freshRec);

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
        `Выберите день, когда пойдёте забирать подарок — утром этого дня пришлём свежий код выдачи:`,
    buttons: blocker.blocked
      ? [[{ text: '🛒 Отметить заказ соседу', action: 'santa_target' }]]
      : dayOptions.map((opt) => [
          {
            text: `📅 ${opt.label}`,
            action: `rec_day:${opt.offsetDays}`,
          },
        ]),
  });

  return { ok: true };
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
      await notifyParticipant({
        participantId: santa.id,
        title: `Получатель ${rec.nick} заберёт подарок СЕГОДНЯ!`,
        body:
          `Сосед выбрал день: ${chosen.label} (${mpLabel}, ${pvz}).\n\n` +
          `Откройте приложение ${mpLabel} и отправьте свежий код выдачи (цифры или скриншот QR-кода) — нажмите кнопку ниже или отправьте код через сайт santa.cuddle.su:`,
        buttons: [
          [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
          [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
        ],
      });
    } else {
      await notifyParticipant({
        participantId: santa.id,
        title: `Получатель ${rec.nick} выбрал день: ${chosen.label}`,
        body:
          `Он планирует зайти в ПВЗ (${mpLabel}, ${pvz}) в день: ${chosen.label}.\n\n` +
          `Сейчас ничего делать не нужно — утром нужного дня мы сами пришлём вам напоминание, чтобы вы отправили свежий код выдачи.`,
        buttons: MAIN_MENU_BUTTONS,
      });
    }
  }

  return { ok: true, dayLabel: chosen.label };
}

export async function processSantaSendCode(params: {
  santaId: string;
  codeText?: string | null;
  qrImage?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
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

  if (rec.gift_status !== 'pickup_day_chosen' && rec.gift_status !== 'code_sent') {
    return {
      ok: false,
      error:
        rec.gift_status === 'pending'
          ? 'Сначала выберите маркетплейс и ПВЗ, когда оформите заказ.'
          : rec.gift_status === 'ordered'
            ? 'Сначала нажмите «Подарок приехал в ПВЗ», когда заказ доедет.'
            : rec.gift_status === 'arrived_pvz'
              ? 'Ждём, пока получатель выберет день похода в ПВЗ — код понадобится именно в этот день.'
              : 'Подарок уже получен.',
    };
  }

  const todayIso = getKrasnoyarskTodayIso();
  if (rec.pickup_target_date && rec.pickup_target_date > todayIso) {
    return {
      ok: false,
      error: `Получатель планирует забрать подарок в день: ${rec.pickup_day_label || rec.pickup_target_date}. Код WB/Ozon обновляется каждый день, поэтому отправить его можно будет в этот день (мы пришлём вам напоминание утром).`,
    };
  }

  const cleanCode = params.codeText?.trim().slice(0, 60) || null;
  const cleanQr = params.qrImage?.trim() || null;
  if (!cleanCode && !cleanQr) {
    return { ok: false, error: 'Укажите цифры кода выдачи или прикрепите скриншот QR-кода.' };
  }

  await saveGiftPickupCode({
    recipientId: rec.id,
    codeText: cleanCode,
    qrImage: cleanQr,
  });

  const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const pvz = rec.order_pvz_address || 'ПВЗ по заказу';

  await notifyParticipant({
    participantId: rec.id,
    title: '🔑 Код выдачи вашего подарка!',
    body:
      `• ПВЗ: ${mpLabel} · ${getShortPvzLabel(pvz, recDistrict)}\n` +
      (cleanCode ? `• Код выдачи: ${cleanCode}\n` : '') +
      `\nПокажите код или QR-код сотруднику ПВЗ и заберите подарок.\n` +
      `После получения нажмите кнопку «✅ Я забрал подарок!» ниже:`,
    qrImageDataUrl: cleanQr,
    buttons: [
      [{ text: '✅ Я забрал подарок!', action: 'rec_picked_up' }],
      [{ text: '🔁 Код не подошёл / нужен новый', action: 'rec_bad_code' }],
    ],
  });

  return { ok: true };
}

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
    return { ok: true };
  }

  const rec = await getRecipientForSanta(actor);
  if (!rec) return { ok: false, error: 'Получатель не найден.' };
  await markGiftPickedUp(rec.id);
  await notifyParticipant({
    participantId: rec.id,
    title: 'Подарок отмечен как полученный 🎉',
    body: 'Ваш Тайный Санта отметил в приложении WB/Ozon, что подарок уже получен. С наступающим Новым годом!',
    buttons: MAIN_MENU_BUTTONS,
  });
  return { ok: true };
}

export async function processRecipientBadCode(recipientId: string): Promise<{ ok: boolean; error?: string }> {
  const rec = await getParticipantRowById(recipientId);
  if (!rec) return { ok: false, error: 'Участник не найден.' };
  if (rec.is_excluded) {
    return {
      ok: false,
      error: 'Вы исключены из игры организатором. Напишите @mondarink.',
    };
  }
  const blocker = await getOutgoingMutualBlocker(rec);
  if (blocker.blocked) {
    return {
      ok: false,
      error: `Сначала закажите подарок для соседа ${blocker.recipientNick || ''} и нажмите «Я заказал подарок».`,
    };
  }

  await markCodeInvalidByRecipient(rec.id);
  const santa = await getActiveSantaForRecipient(rec);
  const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
  const pvz = rec.order_pvz_address || 'ПВЗ';

  if (santa) {
    await notifyParticipant({
      participantId: santa.id,
      title: `⚠️ Получатель ${rec.nick} просит свежий код`,
      body:
        `Код в ${mpLabel} (${pvz}) не подошёл или обновился на новый день.\n` +
        `Откройте приложение ${mpLabel} и пришлите актуальный код выдачи (или скриншот QR) кнопкой ниже:`,
      buttons: [
        [{ text: '🔑 Отправить свежий код', action: 'santa_send_code' }],
        [{ text: '✅ Подарок уже забрали', action: 'santa_confirm_picked' }],
      ],
    });
  }

  return { ok: true };
}

// Background morning alarm for Santas when recipient's chosen pickup day arrives
let reminderLoopStarted = false;
export function startPickupDayReminderLoop(): void {
  if (reminderLoopStarted) return;
  reminderLoopStarted = true;

  const checkDue = async () => {
    try {
      const hour = getKrasnoyarskHour();
      if (hour < 9) return; // Wait until 09:00 Krasnoyarsk time

      const todayIso = getKrasnoyarskTodayIso();
      const dueRecipients = await getDuePickupReminders(todayIso);

      for (const rec of dueRecipients) {
        const santa = await getActiveSantaForRecipient(rec);
        await setSantaRemindedDay(rec.id, todayIso);
        if (!santa) continue;

        const mpLabel = formatMarketplaceLabel(rec.order_marketplace);
        const pvz = rec.order_pvz_address || 'ПВЗ';
        await notifyParticipant({
          participantId: santa.id,
          title: `Доброе утро! Сегодня ${rec.nick} идёт за подарком`,
          body:
            `Выбранный день получения (${rec.pickup_day_label || todayIso}) наступил! ПВЗ: ${mpLabel}, ${pvz}.\n\n` +
            `Пожалуйста, откройте приложение ${mpLabel} и отправьте получателю свежий код выдачи (цифры или фото QR-кода):`,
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
// BOT INTERACTIVE MESSAGE BUILDERS & ACTION HANDLERS (TG + MAX PARITY)
// ============================================================================

async function renderSantaTargetView(me: ParticipantRow): Promise<{
  text: string;
  buttons: ButtonRows;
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
  const baseCard =
    `🎁 Ваш получатель (${districtShort}): ${rec.nick} (${getHouseName(Number(rec.building))}, подъезд ${rec.entrance})\n` +
    `• Интересы: ${rec.interests}\n` +
    `• Пожелания: ${rec.wishes}\n\n`;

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
      { interests: rec.interests, wishes: rec.wishes },
      activeOffers,
      { limit: 3, affiliateSettings: settings.affiliate },
    );
    const recsBlock = formatRecommendationsForBot(recs, settings.affiliate?.disclosureNote);

    return {
      text:
        baseCard +
        (recsBlock ? `${recsBlock}\n` : '') +
        `Что нужно сделать до ${ORDER_DEADLINE_LABEL}:\n` +
        `1. Выберите подарок (800–1000 ₽) с быстрой доставкой по РФ (до 27 дек, без зарубежных товаров).\n` +
        `2. Оформите на один из ПВЗ (${districtShort}):\n` +
        `   • Wildberries: ${wbSummary}\n` +
        `   • Ozon: ${ozonSummary}\n\n` +
        `━━━━━━━━━━━━━━\n` +
        `⚠️ ВАЖНО ПРО ПВЗ И ПОДТВЕРЖДЕНИЕ\n` +
        `• Выбирайте ПВЗ, где нет ваших личных заказов — иначе сотрудник выдаст всё сразу по одному коду, и получатель может забрать ваши покупки.\n` +
        `• После оформления обязательно нажмите кнопку ниже! Без отметки получение вашего подарка закрыто, а ${AUTO_EXCLUDE_DEADLINE_LABEL} система удалит вас из игры и перенесёт ваш подарок другому соседу.\n` +
        `━━━━━━━━━━━━━━`,
      buttons: [
        [
          { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
          { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
        ],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    };
  }

  if (rec.gift_status === 'ordered') {
    return {
      text:
        baseCard +
        `📦 Статус: Заказ оформлен (${mpLabel}, ПВЗ ${pvz}).\n\n` +
        `Когда товар прибудет в пункт выдачи, нажмите кнопку ниже — мы спросим у получателя удобный день:`,
      buttons: [
        [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    };
  }

  if (rec.gift_status === 'arrived_pvz') {
    return {
      text:
        baseCard +
        `📍 Статус: Подарок в ПВЗ (${mpLabel}, ${pvz}).\n\n` +
        `Мы уже спросили у получателя, когда он пойдёт в ПВЗ. Напишем, как только он выберет день!`,
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  if (rec.gift_status === 'pickup_day_chosen') {
    const todayIso = getKrasnoyarskTodayIso();
    const isDayReached = !rec.pickup_target_date || rec.pickup_target_date <= todayIso;
    if (!isDayReached) {
      return {
        text:
          baseCard +
          `📅 Получатель выбрал день: ${rec.pickup_day_label || rec.pickup_target_date} (${mpLabel}, ${pvz}).\n\n` +
          `Сейчас ничего делать не нужно — утром нужного дня мы пришлём напоминание и откроем отправку кода.`,
        buttons: MAIN_MENU_BUTTONS,
      };
    }

    return {
      text:
        baseCard +
        `🔑 День получения наступил (${rec.pickup_day_label || 'сегодня'} · ${mpLabel}, ${pvz})!\n\n` +
        `Откройте приложение ${mpLabel} и отправьте свежий код выдачи (цифры или скриншот QR-кода):`,
      buttons: [
        [{ text: '🔑 Отправить код выдачи', action: 'santa_send_code' }],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    };
  }

  if (rec.gift_status === 'code_sent') {
    return {
      text:
        baseCard +
        `🔑 Код передан получателю (${rec.pickup_code_text || 'QR-код'}, ${mpLabel} · ${pvz}).\n\n` +
        `Если код обновился или заказ уже забрали — нажмите кнопку ниже:`,
      buttons: [
        [{ text: '✅ Заказ уже забрали', action: 'santa_confirm_picked' }],
        [{ text: '🔑 Отправить новый код', action: 'santa_send_code' }],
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
  if (!districtPairedAt) {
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
        `Оформите подарок до ${ORDER_DEADLINE_LABEL} и нажмите «Заказал на WB / Ozon» в разделе «🎁 Кому я дарю» — сразу после этого выдача откроется.\n` +
        `━━━━━━━━━━━━━━`,
      buttons: [[{ text: '🛒 Отметить заказ соседу', action: 'santa_target' }]],
    };
  }

  const mpLabel = formatMarketplaceLabel(me.order_marketplace);
  const pvz = me.order_pvz_address ? getShortPvzLabel(me.order_pvz_address, myDistrict) : 'ПВЗ';

  if (me.gift_status === 'pending') {
    return {
      text:
        `🎁 Статус: Ваш Тайный Санта выбирает и заказывает подарок!\n` +
        `Мы сразу напишем, когда заказ будет оформлен.\n\n` +
        `Ваш PIN для сайта santa.cuddle.su: ${me.pin_code}`,
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  if (me.gift_status === 'ordered') {
    return {
      text: `🛒 Статус: Подарок уже заказан (${mpLabel})! Ждём прибытия в ПВЗ — напишем, чтобы выбрать день получения.`,
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  if (me.gift_status === 'arrived_pvz') {
    const dayOptions = getPickupDayOptions();
    return {
      text: `📦 Подарок приехал в ПВЗ (${mpLabel} · ${pvz})!\n\nВыберите удобный день получения:`,
      buttons: dayOptions.map((opt) => [
        {
          text: `📅 ${opt.label}`,
          action: `rec_day:${opt.offsetDays}`,
        },
      ]),
    };
  }

  if (me.gift_status === 'pickup_day_chosen') {
    return {
      text:
        `📅 Выбранный день: ${me.pickup_day_label || 'скоро'} (${mpLabel} · ${pvz}).\n\n` +
        `Утром этого дня ваш Санта пришлёт сюда и на сайт свежий код выдачи!`,
      buttons: MAIN_MENU_BUTTONS,
    };
  }

  if (me.gift_status === 'code_sent') {
    return {
      text:
        `🔑 Пора за подарком!\n` +
        `• ПВЗ: ${mpLabel} · ${pvz}\n` +
        (me.pickup_code_text ? `• Код выдачи: ${me.pickup_code_text}\n` : '') +
        `\nПосле получения нажмите «✅ Я забрал подарок!»:`,
      buttons: [
        [{ text: '✅ Я забрал подарок!', action: 'rec_picked_up' }],
        [{ text: '🔁 Код не подошёл / нужен новый', action: 'rec_bad_code' }],
      ],
      qrImage: me.pickup_qr_image,
    };
  }

  if (me.gift_status === 'picked_up') {
    return {
      text: '🎉 Вы уже получили свой подарок! С наступающим Новым годом!',
      buttons: MAIN_MENU_BUTTONS,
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
  action: string,
): Promise<void> {
  const send = (text: string, buttons?: ButtonRows) =>
    channel === 'telegram'
      ? sendTelegramText(chatId, text, toTgKeyboard(buttons ?? MAIN_MENU_BUTTONS))
      : sendMaxText(chatId, text, buttons ?? MAIN_MENU_BUTTONS);

  const me =
    channel === 'telegram'
      ? await getParticipantRowByTelegramChatId(chatId)
      : await getParticipantRowByMaxChatId(chatId);

  if (!me) {
    await send(
      `Ваш ${channel === 'telegram' ? 'Telegram' : 'MAX'} пока не привязан к заявке.\n\n` +
        `Откройте сайт santa.cuddle.su, заполните анкету (или войдите по имени и PIN) и нажмите кнопку подключения бота.`,
    );
    return;
  }

  if (me.is_excluded) {
    await send(
      '⛔ Ваше участие в игре аннулировано, так как подарок соседу не был заказан вовремя.\n\nПо вопросам напишите @mondarink.',
      MAIN_MENU_BUTTONS,
    );
    return;
  }

  if (action === 'santa_target') {
    const view = await renderSantaTargetView(me);
    await send(view.text, view.buttons);
    return;
  }

  if (action === 'santa_my_gift' || action === 'santa_code') {
    const view = await renderMyGiftView(me);
    if (view.qrImage) {
      const ok =
        channel === 'telegram'
          ? await sendTelegramPhotoDataUrl(
              chatId,
              view.qrImage,
              view.text,
              toTgKeyboard(view.buttons),
            )
          : await sendMaxPhotoDataUrl(chatId, view.qrImage, view.text, view.buttons);
      if (ok) return;
    }
    await send(view.text, view.buttons);
    return;
  }

  if (action === 'santa_mp:wb' || action === 'santa_mp:ozon') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await send('🎲 Жеребьёвка пройдёт 11 декабря — сначала дождитесь распределения пар.');
      return;
    }
    if (rec.gift_status !== 'pending' && rec.gift_status !== 'ordered' && rec.gift_status !== 'issue') {
      await send('Заказ уже отмечен как приехавший в ПВЗ или выданный! Нажмите «🎁 Кому я дарю».');
      return;
    }
    const mp: MarketplaceType = action === 'santa_mp:ozon' ? 'ozon' : 'wb';
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    const mpLabel = formatMarketplaceLabel(mp);
    const pvzRows = buildPvzKeyboard(mp, recDistrict);

    await send(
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
      await send('🎲 Жеребьёвка пройдёт 11 декабря — сначала дождитесь распределения пар.');
      return;
    }
    if (rec.gift_status !== 'pending' && rec.gift_status !== 'ordered' && rec.gift_status !== 'issue') {
      await send('Этот этап уже пройден. Нажмите «🎁 Кому я дарю», чтобы увидеть текущий шаг.');
      return;
    }
    const [, mpRaw, idxRaw] = action.split(':');
    const mp: MarketplaceType = mpRaw === 'ozon' ? 'ozon' : 'wb';
    const recDistrict = normalizeDistrictId(rec.district, Number(rec.building));
    const allowedPvzs = getAllowedPvzAddresses(mp, recDistrict);
    const pvz = allowedPvzs[Number(idxRaw)];
    if (!pvz) {
      await send('Некорректный адрес ПВЗ. Нажмите «🎁 Кому я дарю» и выберите ПВЗ заново.', MAIN_MENU_BUTTONS);
      return;
    }
    const res = await processSantaOrdered({ santaId: me.id, marketplace: mp, pvzAddress: pvz });
    if (!res.ok) {
      await send(res.error || 'Не удалось сохранить заказ.');
      return;
    }
    await send(
      `✅ Отлично! Заказ отмечен:\n` +
        `• ПВЗ: ${formatMarketplaceLabel(mp)} · ${getShortPvzLabel(pvz, recDistrict)}\n\n` +
        `Мы сообщили получателю, что подарок в пути. Когда заказ прибудет в ПВЗ, нажмите кнопку ниже:`,
      [
        [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
        [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
      ],
    );
    return;
  }

  if (action === 'santa_arrived') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await send('Получатель пока не назначен.');
      return;
    }
    if (rec.gift_status === 'pending' || rec.gift_status === 'issue') {
      await send('Сначала отметьте, где и в какой ПВЗ вы заказали подарок (WB или Ozon).', [
        [
          { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
          { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
        ],
      ]);
      return;
    }
    if (rec.gift_status === 'arrived_pvz') {
      await send('Мы уже сообщили вашему получателю, что подарок в ПВЗ — ждём, пока он выберет день.');
      return;
    }
    if (rec.gift_status === 'pickup_day_chosen' || rec.gift_status === 'code_sent') {
      const view = await renderSantaTargetView(me);
      await send(view.text, view.buttons);
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await send('Этот подарок уже получен!');
      return;
    }
    const res = await processSantaArrivedPvz({ santaId: me.id });
    if (!res.ok) {
      await send(res.error || 'Не удалось обновить статус.');
      return;
    }
    await send(
      'Супер! Мы написали вашему получателю, что подарок приехал, и попросили выбрать день получения. Как только он выберет — сразу сообщим вам!',
    );
    return;
  }

  if (action.startsWith('rec_day:')) {
    if (me.gift_status !== 'arrived_pvz' && me.gift_status !== 'pickup_day_chosen') {
      await send(
        me.gift_status === 'picked_up'
          ? 'Вы уже отметили получение подарка!'
          : me.gift_status === 'code_sent'
            ? 'Код выдачи уже отправлен — если он устарел, нажмите «Код не подошёл».'
            : 'Выбрать день можно после того, как Санта отметит прибытие подарка в ПВЗ.',
      );
      return;
    }
    const offsetNum = Number(action.split(':')[1]);
    const offset: 0 | 1 | 2 = offsetNum === 1 ? 1 : offsetNum === 2 ? 2 : 0;
    const res = await processRecipientChooseDay({ recipientId: me.id, offsetDays: offset });
    if (!res.ok) {
      await send(res.error || 'Не удалось выбрать день.');
      return;
    }
    await send(
      `Записали! Вы выбрали: ${res.dayLabel}.\n${
        offset === 0
          ? 'Мы уже попросили вашего Санту прислать вам свежий код выдачи — ожидайте сообщение!'
          : 'Утром выбранного дня мы напомним вашему Санте, и код выдачи придёт прямо сюда и на сайт.'
      }`,
    );
    return;
  }

  if (action === 'santa_send_code') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await send('Получатель пока не назначен.');
      return;
    }
    if (rec.gift_status !== 'pickup_day_chosen' && rec.gift_status !== 'code_sent') {
      await send(
        rec.gift_status === 'pending'
          ? 'Сначала выберите WB/Ozon и ПВЗ после оформления заказа.'
          : rec.gift_status === 'ordered'
            ? 'Сначала нажмите «Подарок приехал в ПВЗ», когда заказ прибудет.'
            : rec.gift_status === 'arrived_pvz'
              ? 'Подождите, пока получатель выберет день похода в ПВЗ.'
              : 'Подарок уже получен.',
      );
      return;
    }
    const todayIso = getKrasnoyarskTodayIso();
    if (rec.pickup_target_date && rec.pickup_target_date > todayIso) {
      await send(
        `Получатель планирует пойти в ПВЗ ${rec.pickup_day_label || rec.pickup_target_date}. Код WB/Ozon действует только один день, поэтому отправить его можно будет утром выбранного дня (мы пришлём напоминание!).`,
      );
      return;
    }
    await setAwaitingBotInput(me.id, 'awaiting_wb_code');
    await send(
      'Напишите следующим сообщением цифровой код выдачи из приложения WB/Ozon (или пришлите скриншот QR-кода).\nМы сразу перешлём его получателю!',
      [[{ text: '❌ Отмена', action: 'santa_cancel_input' }]],
    );
    return;
  }

  if (action === 'santa_cancel_input') {
    await setAwaitingBotInput(me.id, null);
    await send('Хорошо, отменили ввод кода.', MAIN_MENU_BUTTONS);
    return;
  }

  if (action === 'rec_picked_up') {
    if (me.gift_status === 'picked_up') {
      await send('Вы уже отметили, что подарок получен! 🎄');
      return;
    }
    if (me.gift_status !== 'code_sent' && me.gift_status !== 'pickup_day_chosen' && me.gift_status !== 'arrived_pvz') {
      await send('Подтвердить получение можно после того, как подарок приедет в ПВЗ и вы получите код выдачи.');
      return;
    }
    await processConfirmPickedUp({ actorId: me.id, mode: 'recipient' });
    await send('Ура! Отметили, что подарок получен. С наступающим Новым годом! 🎄');
    return;
  }

  if (action === 'santa_confirm_picked') {
    const rec = await getRecipientForSanta(me);
    if (!rec) {
      await send('Получатель не найден.');
      return;
    }
    if (rec.gift_status === 'picked_up') {
      await send('Подарок уже отмечен как полученный! 🎄');
      return;
    }
    if (rec.gift_status !== 'code_sent') {
      await send('Отметить заказ забранным можно после отправки кода выдачи получателю.');
      return;
    }
    const res = await processConfirmPickedUp({ actorId: me.id, mode: 'santa' });
    await send(
      res.ok
        ? 'Спасибо! Отметили подарок как вручённый. С наступающим Новым годом! 🎄'
        : res.error || 'Не удалось подтвердить.',
    );
    return;
  }

  if (action === 'rec_bad_code') {
    if (me.gift_status === 'picked_up') {
      await send('Подарок уже отмечен как полученный!');
      return;
    }
    if (me.gift_status !== 'code_sent') {
      await send('Код выдачи ещё не отправлялся — сначала дождитесь кода от вашего Санты.');
      return;
    }
    await processRecipientBadCode(me.id);
    await send('Передали вашему Санте, что код не подошёл / устарел. Ожидайте свежий код сюда!');
    return;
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

  const send = (text: string, buttons?: ButtonRows) =>
    channel === 'telegram'
      ? sendTelegramText(chatId, text, toTgKeyboard(buttons ?? MAIN_MENU_BUTTONS))
      : sendMaxText(chatId, text, buttons ?? MAIN_MENU_BUTTONS);

  await setAwaitingBotInput(me.id, null);
  const res = await processSantaSendCode({
    santaId: me.id,
    codeText,
    qrImage,
  });

  if (!res.ok) {
    await send(res.error || 'Не удалось отправить код. Попробуйте ещё раз через меню.');
  } else {
    await send(
      'Готово! Код выдачи отправлен вашему получателю!\nКогда увидите в WB/Ozon, что заказ забрали (или если сосед забудет отметить), можно нажать кнопку «✅ Заказ уже забрали».',
      [
        [{ text: '✅ Заказ уже забрали', action: 'santa_confirm_picked' }],
        [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
      ],
    );
  }
  return true;
}

// ============================================================================
// TELEGRAM POLLING LOOP
// ============================================================================

let tgPollingStarted = false;
let tgOffset = 0;

export function startTelegramPolling(): void {
  if (!isTelegramEnabled() || tgPollingStarted) return;
  tgPollingStarted = true;

  const allowedUpdates = encodeURIComponent(JSON.stringify(['message', 'callback_query']));

  const initBot = async () => {
    try {
      await tgApiRequest('deleteWebhook?drop_pending_updates=false', undefined, 15);
      await tgApiRequest(
        'setMyCommands',
        {
          commands: [
            { command: 'start', description: 'Привязать анкету или открыть меню' },
            { command: 'give', description: 'Кому я дарю и управление заказом' },
            { command: 'gift', description: 'Статус моего подарка от Санты' },
            { command: 'pin', description: 'Напомнить PIN от сайта' },
            { command: 'stats', description: 'Статистика (для организатора)' },
          ],
        },
        15,
      );
      console.log(
        `[Telegram Bot] Polling started (@${TELEGRAM_BOT_USERNAME || 'bot'}, iface=${TELEGRAM_INTERFACE || 'default'})`,
      );
    } catch (err) {
      console.error('[Telegram Bot] Init error:', err);
    }
  };

  const poll = async () => {
    try {
      const res = await tgApiRequest(
        `getUpdates?timeout=25&offset=${tgOffset}&allowed_updates=${allowedUpdates}`,
        undefined,
        35,
      );
      if (res.ok) {
        const data = JSON.parse(res.text) as {
          ok: boolean;
          result?: Array<{
            update_id: number;
            message?: {
              chat: { id: number };
              from?: { username?: string };
              text?: string;
              caption?: string;
              photo?: Array<{ file_id: string; file_size?: number }>;
              document?: { file_id: string; mime_type?: string };
            };
            callback_query?: {
              id: string;
              data?: string;
              from?: { id: number };
              message?: { chat: { id: number } };
            };
          }>;
        };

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
              if (chatId && cb.data) {
                await handleBotAction('telegram', chatId, cb.data);
              }
              continue;
            }

            const msg = upd.message;
            if (!msg) continue;

            const chatId = String(msg.chat.id);
            const text = (msg.text || msg.caption || '').trim();
            const lower = text.toLowerCase();

            if (
              (lower === '/stats' || lower === 'stats') &&
              TELEGRAM_ADMIN_CHAT_ID &&
              chatId === TELEGRAM_ADMIN_CHAT_ID
            ) {
              const all = await getAllParticipants();
              const main = all.filter((p) => !p.isReserveSanta && !p.isExcluded);
              const svetlyCount = main.filter((p) => p.district === 'svetly').length;
              const preobrazCount = main.filter((p) => p.district === 'preobrazhensky').length;
              const ordered = main.filter((p) => p.giftStatus !== 'pending').length;
              const picked = main.filter((p) => p.giftStatus === 'picked_up').length;
              const excludedCount = all.filter((p) => p.isExcluded).length;
              await sendTelegramText(
                chatId,
                `📊 Статистика Тайного Санты:\n• Активных: ${main.length} (Светлый: ${svetlyCount}, Преображенский: ${preobrazCount})\n• Исключено: ${excludedCount}\n• Оформлены заказы: ${ordered}\n• Получены: ${picked}`,
              );
              continue;
            }

            const me = await getParticipantRowByTelegramChatId(chatId);

            const isCommand =
              lower.startsWith('/start') ||
              lower === '/give' ||
              lower === '/target' ||
              lower === '/gift' ||
              lower === '/code' ||
              lower === '/pin';

            if (!isCommand && me && me.awaiting_bot_input === 'awaiting_wb_code') {
              const largestPhoto =
                msg.photo && msg.photo.length > 0 ? msg.photo[msg.photo.length - 1] : null;
              const docImageId =
                msg.document?.file_id && msg.document.mime_type?.startsWith('image/')
                  ? msg.document.file_id
                  : null;
              const fileIdToFetch = largestPhoto?.file_id ?? docImageId;
              const qrImage = fileIdToFetch
                ? await downloadTelegramFileAsDataUrl(fileIdToFetch)
                : null;
              if (text || qrImage) {
                await handlePendingBotCodeInput('telegram', chatId, me, text || null, qrImage);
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
              const row = await linkTelegramByToken(token, chatId);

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
                    `⚠️ После заказа обязательно нажмите «Я заказал»! Без этой отметки выдача вашего подарка закрыта, а ${AUTO_EXCLUDE_DEADLINE_LABEL} система удалит не заказавших и перенесёт их подарки.\n` +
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
              if (me) {
                await sendTelegramText(
                  chatId,
                  `С возвращением, ${me.nick}! Уведомления подключены. Выберите действие кнопками ниже:`,
                  toTgKeyboard(MAIN_MENU_BUTTONS),
                );
                continue;
              }
              const username = msg.from?.username ? `@${msg.from.username}` : null;
              if (username) {
                const row = await linkTelegramByNick(username, chatId);
                if (row) {
                  await sendTelegramText(
                    chatId,
                    `Привет, ${row.nick}! Ваш Telegram привязан к «Тайному Санте» (PIN для сайта: ${row.pin_code}).`,
                    toTgKeyboard(MAIN_MENU_BUTTONS),
                  );
                  continue;
                }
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
      } else {
        console.error(`[Telegram Bot] getUpdates HTTP ${res.status}: ${res.text.slice(0, 200)}`);
      }
    } catch (err) {
      console.error('[Telegram Bot] Poll error:', err);
    }
    setTimeout(poll, 1500);
  };

  initBot().then(poll);
}

// ============================================================================
// MAX POLLING LOOP
// ============================================================================

let maxPollingStarted = false;
let maxMarker: number | null = null;

export function startMaxPolling(): void {
  if (!isMaxEnabled() || maxPollingStarted) return;
  maxPollingStarted = true;

  const initMaxBot = async () => {
    const candidates = CONFIGURED_MAX_API_BASE
      ? [CONFIGURED_MAX_API_BASE]
      : ['https://platform-api.max.ru', 'https://botapi.max.ru', 'https://platform-api2.max.ru'];

    for (const base of candidates) {
      try {
        const res = await maxApiRequest(base, 'me', 'GET', undefined, 10);
        if (res.ok) {
          const meData = JSON.parse(res.text) as { username?: string; name?: string };
          activeMaxApiBase = base;
          if (!detectedMaxUsername && meData.username) {
            detectedMaxUsername = meData.username.replace(/^@/, '');
          }
          console.log(
            `[MAX Bot] Polling started (@${detectedMaxUsername || meData.name || 'bot'}, api=${activeMaxApiBase})`,
          );
          return;
        }
        console.error(`[MAX Bot] /me on ${base} HTTP ${res.status}: ${res.text.slice(0, 160)}`);
      } catch (err) {
        console.error(`[MAX Bot] /me on ${base} error:`, err);
      }
    }
  };

  const poll = async () => {
    try {
      const markerParam = maxMarker !== null ? `&marker=${maxMarker}` : '';
      const res = await maxApiRequest(
        activeMaxApiBase,
        `updates?timeout=25${markerParam}`,
        'GET',
        undefined,
        35,
      );

      if (res.ok) {
        const data = JSON.parse(res.text) as {
          marker?: number | null;
          updates?: Array<{
            update_type: string;
            payload?: string | null;
            chat_id?: number;
            user?: { user_id?: number; id?: number; username?: string };
            callback?: {
              callback_id?: string;
              payload?: string;
              user?: { user_id?: number; id?: number };
            };
            message?: {
              recipient?: { chat_id?: number };
              sender?: { user_id?: number; id?: number; username?: string };
              body?: {
                text?: string;
                attachments?: Array<{ type?: string; payload?: { url?: string } }>;
              };
            };
          }>;
        };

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

              const payload = upd.payload?.trim() || '';
              if (payload) {
                const row = await linkMaxByToken(payload, rawChatId);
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
                      `⚠️ После заказа обязательно нажмите «Я заказал»! Без отметки выдача вашего подарка закрыта, а ${AUTO_EXCLUDE_DEADLINE_LABEL} не заказавшие удаляются с переносом подарка подопечному.\n` +
                      `━━━━━━━━━━━━━━`,
                  );
                  continue;
                }
              }

              const existing = await getParticipantRowByMaxChatId(rawChatId);
              if (existing) {
                await sendMaxText(
                  rawChatId,
                  `С возвращением, ${existing.nick}! Уведомления в MAX подключены. Выберите действие кнопками ниже:`,
                );
                continue;
              }

              const username = upd.user?.username ? `@${upd.user.username}` : null;
              if (username) {
                const row = await linkMaxByNick(username, rawChatId);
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

              const lower = text.toLowerCase();
              const me = await getParticipantRowByMaxChatId(rawChatId);

              const isCommand =
                lower === '/target' ||
                lower === '/give' ||
                lower === '/gift' ||
                lower === '/code' ||
                lower === '/pin' ||
                lower.startsWith('/start ') ||
                text.startsWith('snt_') ||
                text.startsWith('tg_');

              if (!isCommand && me && me.awaiting_bot_input === 'awaiting_wb_code') {
                const imgUrl = upd.message?.body?.attachments?.find(
                  (att) => att?.type === 'image' && typeof att?.payload?.url === 'string',
                )?.payload?.url;

                let maxQrImage: string | null = null;
                if (imgUrl) {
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
                    if (parsed.protocol === 'https:' && !isPrivateHost) {
                      const imgRes = await fetch(imgUrl, { signal: AbortSignal.timeout(15_000) });
                      if (imgRes.ok) {
                        const ct = imgRes.headers.get('content-type') || 'image/jpeg';
                        if (ct.startsWith('image/')) {
                          const ab = await imgRes.arrayBuffer();
                          if (ab.byteLength > 0 && ab.byteLength <= 5 * 1024 * 1024) {
                            const mime = ct.split(';')[0];
                            maxQrImage = `data:${mime};base64,${Buffer.from(ab).toString('base64')}`;
                          }
                        }
                      }
                    }
                  } catch {
                    // Fallback to text if attachment fetch fails
                  }
                }

                if (text || maxQrImage) {
                  await handlePendingBotCodeInput('max', rawChatId, me, text || null, maxQrImage);
                  continue;
                }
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
                if (me) {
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
                const row = await linkMaxByToken(cleanToken, rawChatId);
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
        console.error(`[MAX Bot] updates HTTP ${res.status}: ${res.text.slice(0, 200)}`);
      }
    } catch (err) {
      console.error('[MAX Bot] Poll error:', err);
    }
    setTimeout(poll, 1500);
  };

  initMaxBot().then(poll);
}
