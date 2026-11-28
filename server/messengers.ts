import {
  createNotificationRecord,
  getParticipantRowById,
  linkMaxByNick,
  linkMaxByToken,
  linkTelegramByNick,
  linkTelegramByToken,
} from './db.ts';

const TG_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
export const TELEGRAM_BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME?.trim() || null;

const MAX_BOT_TOKEN = process.env.MAX_BOT_TOKEN?.trim() || '';
export const MAX_BOT_USERNAME = process.env.MAX_BOT_USERNAME?.trim() || null;
const MAX_API_BASE = (process.env.MAX_API_BASE?.trim() || 'https://platform-api2.max.ru').replace(
  /\/+$/,
  '',
);

export function isTelegramEnabled(): boolean {
  return TG_BOT_TOKEN.length > 10;
}

export function isMaxEnabled(): boolean {
  return MAX_BOT_TOKEN.length > 10;
}

export async function sendTelegramText(chatId: string, text: string): Promise<boolean> {
  if (!isTelegramEnabled()) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendMaxText(chatOrUserId: string, text: string): Promise<boolean> {
  if (!isMaxEnabled()) return false;
  try {
    // MAX Bot API: POST /messages?chat_id=... (or user_id=...) with Authorization: <token>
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

  // Deliver only to Telegram or MAX (whichever is preferred & linked, or fallback to linked one)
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
    deliveredTelegram = await sendTelegramText(row.telegram_chat_id, fullText);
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

let tgPollingStarted = false;
let tgOffset = 0;

export function startTelegramPolling(): void {
  if (!isTelegramEnabled() || tgPollingStarted) return;
  tgPollingStarted = true;

  const poll = async () => {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${TG_BOT_TOKEN}/getUpdates?timeout=25&offset=${tgOffset}`,
      );
      if (res.ok) {
        const data = (await res.json()) as {
          ok: boolean;
          result?: Array<{
            update_id: number;
            message?: {
              chat: { id: number };
              from?: { username?: string };
              text?: string;
            };
          }>;
        };

        for (const upd of data.result ?? []) {
          tgOffset = upd.update_id + 1;
          const msg = upd.message;
          if (!msg?.text) continue;

          const chatId = String(msg.chat.id);
          const text = msg.text.trim();

          if (text.startsWith('/start ') || text.startsWith('snt_') || text.startsWith('tg_')) {
            const token = text.startsWith('/start ') ? text.slice(7).trim() : text;
            const row = await linkTelegramByToken(token, chatId);

            if (row) {
              await sendTelegramText(
                chatId,
                `Уведомления в Telegram подключены для ${row.nick}!\nСюда придёт ваш получатель после жеребьёвки 11 декабря, напоминание до 24 декабря и сигнал, когда подарки будут в ПВЗ ВБ.`,
              );
            } else {
              await sendTelegramText(
                chatId,
                'Код привязки не найден. Откройте santa.cuddle.su, заполните анкету (или войдите по PIN) и нажмите «Подключить Telegram».',
              );
            }
          } else if (text === '/start') {
            const username = msg.from?.username ? `@${msg.from.username}` : null;
            if (username) {
              const row = await linkTelegramByNick(username, chatId);
              if (row) {
                await sendTelegramText(
                  chatId,
                  `Привет, ${row.nick}! Ваш Telegram автоматически привязан к анкете «Тайного Санты». Все уведомления будут приходить только сюда.`,
                );
                continue;
              }
            }
            await sendTelegramText(
              chatId,
              'Привет! Это бот уведомлений «Тайного Санты».\nЗаполните анкету на сайте santa.cuddle.su и нажмите «Подключить Telegram» — тогда вы получите пару и код выдачи подарка.',
            );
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
                  `Уведомления в MAX подключены для ${row.nick}!\nСюда придёт ваш получатель после жеребьёвки 11 декабря, напоминание до 24 декабря и сигнал, когда подарки будут в ПВЗ ВБ.`,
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
                  `Привет, ${row.nick}! Ваш MAX автоматически привязан к анкете «Тайного Санты». Все уведомления будут приходить сюда.`,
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
