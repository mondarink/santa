import { spawn } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';
import {
  createNotificationRecord,
  getAllParticipants,
  getParticipantRowById,
  getParticipantRowByMaxChatId,
  getParticipantRowByTelegramChatId,
  getSettings,
  linkMaxByNick,
  linkMaxByToken,
  linkTelegramByNick,
  linkTelegramByToken,
  reportIssueById,
} from './db.ts';
import { getHouseName } from '../src/lib/houses.ts';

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

function buildMaxHttpsAgent(): https.Agent {
  const certs: string[] = [...tls.rootCertificates];
  const systemCaPaths = [
    '/etc/ssl/certs/ca-certificates.crt',
    '/etc/pki/tls/certs/ca-bundle.crt',
  ];
  for (const p of systemCaPaths) {
    try {
      if (fs.existsSync(p)) {
        certs.push(fs.readFileSync(p, 'utf8'));
      }
    } catch {
      // Ignore unreadable CA file
    }
  }
  return new https.Agent({
    ca: certs,
    keepAlive: true,
  });
}

const maxHttpsAgent = buildMaxHttpsAgent();

async function maxApiRequest(
  baseUrl: string,
  pathAndQuery: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  timeoutSec = 15,
): Promise<{ ok: boolean; status: number; text: string }> {
  const fullUrl = new URL(`${baseUrl}/${pathAndQuery.replace(/^\/+/, '')}`);
  const payloadStr = body !== undefined ? JSON.stringify(body) : undefined;

  return new Promise((resolve, reject) => {
    const req = https.request(
      fullUrl,
      {
        method,
        agent: maxHttpsAgent,
        headers: {
          Authorization: MAX_BOT_TOKEN,
          ...(payloadStr !== undefined
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payloadStr),
              }
            : {}),
        },
        timeout: timeoutSec * 1000,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: raw,
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`MAX API timeout after ${timeoutSec}s`));
    });
    req.on('error', reject);
    if (payloadStr !== undefined) {
      req.write(payloadStr);
    }
    req.end();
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

    const safeUrl = url.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    child.stdin.write(`url = "${safeUrl}"\nmax-time = "${timeoutSec}"\n`);
    child.stdin.end();
  });
}

export function isTelegramEnabled(): boolean {
  return TG_BOT_TOKEN.length > 10;
}

export function isMaxEnabled(): boolean {
  return MAX_BOT_TOKEN.length > 10;
}

interface TgInlineKeyboard {
  inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
}

const TG_MAIN_KEYBOARD: TgInlineKeyboard = {
  inline_keyboard: [
    [
      { text: '🎁 Кому я дарю', callback_data: 'santa_target' },
      { text: '🔑 Мой код ПВЗ', callback_data: 'santa_code' },
    ],
    [{ text: '🆘 Не получил подарок', callback_data: 'santa_issue' }],
  ],
};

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
    return res.ok;
  } catch (err) {
    console.error('[Telegram Bot] sendMessage error:', err);
    return false;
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

const MAX_INLINE_ATTACHMENTS = [
  {
    type: 'inline_keyboard',
    payload: {
      buttons: [
        [
          { type: 'callback', text: '🎁 Кому я дарю', payload: 'santa_target' },
          { type: 'callback', text: '🔑 Мой код ПВЗ', payload: 'santa_code' },
        ],
        [{ type: 'callback', text: '🆘 Не получил подарок', payload: 'santa_issue' }],
      ],
    },
  },
];

export async function sendMaxText(
  chatOrUserId: string,
  text: string,
  withButtons = true,
): Promise<boolean> {
  if (!isMaxEnabled()) return false;
  try {
    const isUserTarget = chatOrUserId.startsWith('u:');
    const rawId = isUserTarget ? chatOrUserId.slice(2) : chatOrUserId;
    const paramName = isUserTarget ? 'user_id' : 'chat_id';

    const payload: Record<string, unknown> = { text };
    if (withButtons) {
      payload.attachments = MAX_INLINE_ATTACHMENTS;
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
}): Promise<{ deliveredTelegram: boolean; deliveredMax: boolean }> {
  const row = await getParticipantRowById(params.participantId);
  if (!row) {
    return { deliveredTelegram: false, deliveredMax: false };
  }

  const fullText = `${params.title}\n\n${params.body}`;
  let deliveredTelegram = false;
  let deliveredMax = false;

  const preferMax = row.preferred_messenger === 'max';

  if (preferMax && row.max_chat_id && isMaxEnabled()) {
    deliveredMax = await sendMaxText(row.max_chat_id, fullText, true);
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'max',
      title: params.title,
      body: params.body,
      deliveryStatus: deliveredMax ? 'sent' : 'failed',
    });
  } else if (row.telegram_chat_id && isTelegramEnabled()) {
    deliveredTelegram = await sendTelegramText(row.telegram_chat_id, fullText, TG_MAIN_KEYBOARD);
    await createNotificationRecord({
      participantId: params.participantId,
      channel: 'telegram',
      title: params.title,
      body: params.body,
      deliveryStatus: deliveredTelegram ? 'sent' : 'failed',
    });
  } else if (row.max_chat_id && isMaxEnabled()) {
    deliveredMax = await sendMaxText(row.max_chat_id, fullText, true);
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

async function handleTelegramActionForChat(chatId: string, action: string): Promise<void> {
  const me = await getParticipantRowByTelegramChatId(chatId);

  if (!me) {
    await sendTelegramText(
      chatId,
      'Ваш Telegram пока не привязан к анкете. Заполните анкету на santa.cuddle.su и нажмите кнопку «Подключить Telegram».',
    );
    return;
  }

  const settings = await getSettings();

  if (action === 'santa_target') {
    if (me.is_reserve_santa) {
      await sendTelegramText(
        chatId,
        'Вы записаны как Резервный Санта. Организатор напишет, если понадобится подстраховать соседа 25–27 декабря.',
        TG_MAIN_KEYBOARD,
      );
      return;
    }
    if (!me.assigned_recipient_id) {
      await sendTelegramText(
        chatId,
        'Жеребьёвка ещё не проведена — 11 декабря сюда придёт ваш получатель!',
        TG_MAIN_KEYBOARD,
      );
      return;
    }
    const rec = await getParticipantRowById(me.assigned_recipient_id);
    if (!rec) {
      await sendTelegramText(chatId, 'Получатель пока не назначен.', TG_MAIN_KEYBOARD);
      return;
    }
    await sendTelegramText(
      chatId,
      `Вы дарите подарок соседу: ${rec.nick} (${getHouseName(Number(rec.building))}, подъезд ${rec.entrance})\n` +
        `Интересы: ${rec.interests}\n` +
        `Пожелания: ${rec.wishes}\n\n` +
        `Бирка на коробке: ${rec.nick} · ${rec.pickup_code ?? ''}\n` +
        `Сдать до 24 декабря: ${settings.pickupLocation}`,
      TG_MAIN_KEYBOARD,
    );
  } else if (action === 'santa_code') {
    if (me.is_reserve_santa) {
      await sendTelegramText(
        chatId,
        'У резервных Сант нет личного кода получения — вы помогаете с подстраховкой.',
        TG_MAIN_KEYBOARD,
      );
      return;
    }
    if (!me.pickup_code) {
      await sendTelegramText(
        chatId,
        'Личный код выдачи появится здесь сразу после жеребьёвки 11 декабря.',
        TG_MAIN_KEYBOARD,
      );
      return;
    }
    await sendTelegramText(
      chatId,
      `Ваш код для получения подарка: ${me.pickup_code}\n` +
        `Пункт выдачи: ${settings.pickupLocation} (${settings.pickupHours})\n` +
        `Выдача: 25–27 декабря по кодовому слову «Тайный Санта».\n\n` +
        `Ваш PIN для входа на сайт: ${me.pin_code}`,
      TG_MAIN_KEYBOARD,
    );
  } else if (action === 'santa_issue') {
    await reportIssueById(me.id, 'Сосед нажал кнопку «Не получил подарок» в Telegram');
    await sendTelegramText(
      chatId,
      'Обращение передано организатору @mondarink! Подключим резервного Санту и свяжемся с вами.',
      TG_MAIN_KEYBOARD,
    );
    if (TELEGRAM_ADMIN_CHAT_ID) {
      await sendTelegramText(
        TELEGRAM_ADMIN_CHAT_ID,
        `Проблема с подарком: ${me.nick} (${getHouseName(Number(me.building))}, код ${me.pickup_code ?? '—'}) нажал «Не получил подарок».`,
      );
    }
  }
}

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
            { command: 'target', description: 'Кому я дарю подарок' },
            { command: 'code', description: 'Мой код выдачи в ПВЗ ВБ' },
            { command: 'issue', description: 'Сообщить, что подарок не получен' },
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

          if (upd.callback_query) {
            const cb = upd.callback_query;
            await answerTelegramCallback(cb.id);
            const chatId = cb.message?.chat?.id
              ? String(cb.message.chat.id)
              : cb.from?.id
                ? String(cb.from.id)
                : '';
            if (chatId && cb.data) {
              await handleTelegramActionForChat(chatId, cb.data);
            }
            continue;
          }

          const msg = upd.message;
          if (!msg?.text) continue;

          const chatId = String(msg.chat.id);
          const text = msg.text.trim();
          const lower = text.toLowerCase();

          if (
            (lower === '/stats' || lower === 'stats') &&
            TELEGRAM_ADMIN_CHAT_ID &&
            chatId === TELEGRAM_ADMIN_CHAT_ID
          ) {
            const all = await getAllParticipants();
            const main = all.filter((p) => !p.isReserveSanta);
            const tg = all.filter((p) => p.telegramConnected).length;
            const mx = all.filter((p) => p.maxConnected).length;
            const issues = main.filter((p) => p.giftStatus === 'issue').length;
            await sendTelegramText(
              chatId,
              `Статистика Тайного Санты:\n• Основных: ${main.length}\n• Резерв: ${all.length - main.length}\n• Привязано ТГ: ${tg}, MAX: ${mx}\n• Проблем: ${issues}`,
            );
            continue;
          }

          if (lower === '/target') {
            await handleTelegramActionForChat(chatId, 'santa_target');
            continue;
          }
          if (lower === '/code') {
            await handleTelegramActionForChat(chatId, 'santa_code');
            continue;
          }
          if (lower === '/issue') {
            await handleTelegramActionForChat(chatId, 'santa_issue');
            continue;
          }
          if (lower === '/pin') {
            const me = await getParticipantRowByTelegramChatId(chatId);
            await sendTelegramText(
              chatId,
              me
                ? `Ваш PIN для входа на сайт santa.cuddle.su: ${me.pin_code} (имя в заявке: ${me.nick})`
                : 'Сначала привяжите заявку на сайте santa.cuddle.su.',
              TG_MAIN_KEYBOARD,
            );
            continue;
          }

          if (text.startsWith('/start ') || text.startsWith('snt_') || text.startsWith('tg_')) {
            const token = text.startsWith('/start ') ? text.slice(7).trim() : text;
            const row = await linkTelegramByToken(token, chatId);

            if (row) {
              await sendTelegramText(
                chatId,
                `Готово! Уведомления подключены для ${row.nick} (ваш PIN для сайта: ${row.pin_code}).\n\n` +
                  `11 декабря сюда придёт анкета вашего получателя, а перед 25 декабря — сигнал с кодом, что подарки в ПВЗ ВБ.\n\n` +
                  `Управлять можно кнопками ниже:`,
                TG_MAIN_KEYBOARD,
              );
            } else {
              await sendTelegramText(
                chatId,
                'Код привязки не найден. Откройте santa.cuddle.su, заполните анкету (или войдите по PIN) и нажмите «Подключить Telegram».',
              );
            }
          } else if (lower === '/start') {
            const existing = await getParticipantRowByTelegramChatId(chatId);
            if (existing) {
              await sendTelegramText(
                chatId,
                `С возвращением, ${existing.nick}! Уведомления подключены. Выберите действие кнопками ниже:`,
                TG_MAIN_KEYBOARD,
              );
              continue;
            }
            const username = msg.from?.username ? `@${msg.from.username}` : null;
            if (username) {
              const row = await linkTelegramByNick(username, chatId);
              if (row) {
                await sendTelegramText(
                  chatId,
                  `Привет, ${row.nick}! Ваш Telegram привязан к «Тайному Санте». Все уведомления будут приходить сюда.`,
                  TG_MAIN_KEYBOARD,
                );
                continue;
              }
            }
            await sendTelegramText(
              chatId,
              'Привет! Это бот уведомлений «Тайного Санты» на Подзолкова.\n\nЗаполните анкету за 1 минуту на сайте santa.cuddle.su и нажмите «Подключить Telegram» — сюда придёт ваш получатель и код выдачи подарка.',
            );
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

async function handleMaxActionForChat(rawChatId: string, action: string): Promise<void> {
  const me = await getParticipantRowByMaxChatId(rawChatId);
  if (!me) {
    await sendMaxText(
      rawChatId,
      'Ваш MAX пока не привязан к заявке. Запишитесь на santa.cuddle.su и нажмите «Подключить MAX» — или отправьте сюда код привязки (snt_...).',
      false,
    );
    return;
  }

  const settings = await getSettings();

  if (action === 'santa_target') {
    if (me.is_reserve_santa) {
      await sendMaxText(
        rawChatId,
        'Вы записаны как запасной Санта. Организатор напишет, если понадобится подстраховать соседа 25–27 декабря.',
      );
      return;
    }
    if (!me.assigned_recipient_id) {
      await sendMaxText(
        rawChatId,
        'Жеребьёвка ещё впереди — 11 декабря сюда придёт ваш сосед и его пожелания!',
      );
      return;
    }
    const rec = await getParticipantRowById(me.assigned_recipient_id);
    if (!rec) {
      await sendMaxText(rawChatId, 'Получатель пока не назначен.');
      return;
    }
    await sendMaxText(
      rawChatId,
      `Вы дарите подарок соседу: ${rec.nick} (${getHouseName(Number(rec.building))}, подъезд ${rec.entrance})\n` +
        `Интересы: ${rec.interests}\n` +
        `Пожелания: ${rec.wishes}\n\n` +
        `Подпишите на коробке: ${rec.nick} · ${rec.pickup_code ?? ''}\n` +
        `Занести до 24 декабря: ${settings.pickupLocation}`,
    );
  } else if (action === 'santa_code') {
    if (me.is_reserve_santa) {
      await sendMaxText(
        rawChatId,
        'У запасных Сант нет личного кода получения — вы помогаете с подстраховкой.',
      );
      return;
    }
    if (!me.pickup_code) {
      await sendMaxText(
        rawChatId,
        'Личный код выдачи появится здесь сразу после жеребьёвки 11 декабря.',
      );
      return;
    }
    await sendMaxText(
      rawChatId,
      `Ваш код для получения подарка: ${me.pickup_code}\n` +
        `Пункт выдачи: ${settings.pickupLocation} (${settings.pickupHours})\n` +
        `Выдача: 25–27 декабря по кодовому слову «Тайный Санта».\n\n` +
        `Ваш PIN для входа на сайт: ${me.pin_code}`,
    );
  } else if (action === 'santa_issue') {
    await reportIssueById(me.id, 'Сосед нажал кнопку «Не получил подарок» в MAX');
    await sendMaxText(
      rawChatId,
      'Передали организатору @mondarink! Подключим запасного Санту и свяжемся с вами.',
    );
    if (TELEGRAM_ADMIN_CHAT_ID && isTelegramEnabled()) {
      await sendTelegramText(
        TELEGRAM_ADMIN_CHAT_ID,
        `Проблема с подарком (MAX): ${me.nick} (${getHouseName(Number(me.building))}, код ${me.pickup_code ?? '—'}) нажал «Не получил подарок».`,
      );
    }
  }
}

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
              body?: { text?: string };
            };
          }>;
        };

        if (typeof data.marker === 'number') {
          maxMarker = data.marker;
        }

        for (const upd of data.updates ?? []) {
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
              await handleMaxActionForChat(rawChatId, upd.callback.payload);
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
                await sendMaxText(
                  rawChatId,
                  `Готово! Уведомления в MAX подключены для ${row.nick} (PIN для сайта: ${row.pin_code}).\n\n` +
                    `11 декабря сюда придёт ваш получатель, а 25 декабря — код для ПВЗ ВБ.\n\nУправлять можно кнопками ниже:`,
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
              'Привет! Это бот «Тайного Санты» на Подзолкова.\nЗапишитесь на сайте santa.cuddle.su и нажмите «Подключить MAX» — или отправьте сюда код привязки (snt_...).',
              false,
            );
          } else if (upd.update_type === 'message_created') {
            const text = upd.message?.body?.text?.trim() || '';
            const rawChatId = upd.message?.recipient?.chat_id
              ? String(upd.message.recipient.chat_id)
              : upd.message?.sender?.user_id || upd.message?.sender?.id
                ? `u:${upd.message.sender.user_id ?? upd.message.sender.id}`
                : '';
            if (!rawChatId || !text) continue;

            const lower = text.toLowerCase();
            if (lower === '/target' || lower.includes('кому я дарю')) {
              await handleMaxActionForChat(rawChatId, 'santa_target');
              continue;
            }
            if (lower === '/code' || lower.includes('мой код')) {
              await handleMaxActionForChat(rawChatId, 'santa_code');
              continue;
            }
            if (lower === '/issue' || lower.includes('не получил')) {
              await handleMaxActionForChat(rawChatId, 'santa_issue');
              continue;
            }
            if (lower === '/pin' || lower.includes('пин') || lower === 'pin') {
              const me = await getParticipantRowByMaxChatId(rawChatId);
              await sendMaxText(
                rawChatId,
                me
                  ? `Ваш PIN для входа на сайт santa.cuddle.su: ${me.pin_code} (имя в заявке: ${me.nick})`
                  : 'Сначала привяжите заявку на сайте santa.cuddle.su.',
              );
              continue;
            }

            const cleanToken = text.startsWith('/start ') ? text.slice(7).trim() : text;
            if (cleanToken.startsWith('snt_') || cleanToken.startsWith('tg_')) {
              const row = await linkMaxByToken(cleanToken, rawChatId);
              if (row) {
                await sendMaxText(
                  rawChatId,
                  `Готово! Уведомления в MAX подключены для ${row.nick} (PIN: ${row.pin_code}). Ждите жеребьёвку 11 декабря!`,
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
