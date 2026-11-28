import { spawn } from 'node:child_process';
import {
  createNotificationRecord,
  getAllParticipants,
  getParticipantRowById,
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
const MAX_API_BASE = (process.env.MAX_API_BASE?.trim() || 'https://platform-api2.max.ru').replace(
  /\/+$/,
  '',
);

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

export async function sendMaxText(chatOrUserId: string, text: string): Promise<boolean> {
  if (!isMaxEnabled()) return false;
  try {
    const isUserTarget = chatOrUserId.startsWith('u:');
    const rawId = isUserTarget ? chatOrUserId.slice(2) : chatOrUserId;
    const paramName = isUserTarget ? 'user_id' : 'chat_id';

    const res = await fetch(
      `${MAX_API_BASE}/messages?${paramName}=${encodeURIComponent(rawId)}`,
      {
        method: 'POST',
        headers: {
          Authorization: MAX_BOT_TOKEN,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text }),
      },
    );
    return res.ok;
  } catch {
    return false;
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
    deliveredMax = await sendMaxText(row.max_chat_id, fullText);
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
    deliveredMax = await sendMaxText(row.max_chat_id, fullText);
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
        `Выдача: 25–27 декабря по кодовому слову «Тайный Санта».`,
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

          if (text.startsWith('/start ') || text.startsWith('snt_') || text.startsWith('tg_')) {
            const token = text.startsWith('/start ') ? text.slice(7).trim() : text;
            const row = await linkTelegramByToken(token, chatId);

            if (row) {
              await sendTelegramText(
                chatId,
                `Готово! Уведомления подключены для ${row.nick}.\n\n` +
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

let maxPollingStarted = false;
let maxMarker: number | null = null;

export function startMaxPolling(): void {
  if (!isMaxEnabled() || maxPollingStarted) return;
  maxPollingStarted = true;

  const poll = async () => {
    try {
      const markerParam = maxMarker !== null ? `&marker=${maxMarker}` : '';
      const res = await fetch(`${MAX_API_BASE}/updates?timeout=25${markerParam}`, {
        headers: { Authorization: MAX_BOT_TOKEN },
      });

      if (res.ok) {
        const data = (await res.json()) as {
          marker?: number | null;
          updates?: Array<{
            update_type: string;
            payload?: string | null;
            chat_id?: number;
            user?: { user_id?: number; id?: number; username?: string };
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
                  `Уведомления в MAX подключены для ${row.nick}!\n11 декабря сюда придёт ваш получатель, а 25 декабря — код для ПВЗ ВБ.`,
                );
                continue;
              }
            }

            const username = upd.user?.username ? `@${upd.user.username}` : null;
            if (username) {
              const row = await linkMaxByNick(username, rawChatId);
              if (row) {
                await sendMaxText(
                  rawChatId,
                  `Привет, ${row.nick}! Ваш MAX автоматически привязан к анкете «Тайного Санты».`,
                );
                continue;
              }
            }

            await sendMaxText(
              rawChatId,
              'Привет! Это бот «Тайного Санты» двора на Подзолкова.\nЗаполните анкету на santa.cuddle.su и нажмите «Подключить MAX» — или отправьте сюда ваш код привязки (snt_...).',
            );
          } else if (upd.update_type === 'message_created') {
            const text = upd.message?.body?.text?.trim() || '';
            const rawChatId = upd.message?.recipient?.chat_id
              ? String(upd.message.recipient.chat_id)
              : upd.message?.sender?.user_id || upd.message?.sender?.id
                ? `u:${upd.message.sender.user_id ?? upd.message.sender.id}`
                : '';
            if (!rawChatId || !text) continue;

            const cleanToken = text.startsWith('/start ') ? text.slice(7).trim() : text;
            if (cleanToken.startsWith('snt_') || cleanToken.startsWith('tg_')) {
              const row = await linkMaxByToken(cleanToken, rawChatId);
              if (row) {
                await sendMaxText(
                  rawChatId,
                  `Готово! Уведомления в MAX подключены для ${row.nick}. Ждите жеребьёвку 11 декабря!`,
                );
              } else {
                await sendMaxText(
                  rawChatId,
                  'Код привязки не найден. Проверьте код на сайте santa.cuddle.su.',
                );
              }
            }
          }
        }
      }
    } catch {
      // Retry silently
    }
    setTimeout(poll, 1500);
  };

  poll();
}
