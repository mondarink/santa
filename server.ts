import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AdminStateResponse,
  BroadcastAudience,
  GiftStatus,
  MessengerChannel,
  NeighborLookupResponse,
  Participant,
  PublicStatsResponse,
} from './src/types.ts';
import { getHouseName, getMaxEntrances, YARD_HOUSES } from './src/lib/houses.ts';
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
  markAllGiftsReadyForPickup,
  reportIssueById,
  resetToDemoDataset,
  saveSettings,
  updatePairingAssignments,
  updateParticipantGiftStatus,
  updatePreferredMessenger,
  wipeAllData,
} from './server/db.ts';
import {
  getEffectiveMaxBotUsername,
  isMaxEnabled,
  isTelegramEnabled,
  notifyParticipant,
  sendMaxText,
  sendTelegramText,
  startMaxPolling,
  startTelegramPolling,
  TELEGRAM_BOT_USERNAME,
} from './server/messengers.ts';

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

function generateUniqueCode(used: Set<string>): string {
  for (let attempt = 0; attempt < 5000; attempt += 1) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const code = `SNT-${num}`;
    if (!used.has(code)) {
      used.add(code);
      return code;
    }
  }
  const fallback = `SNT-${Date.now().toString().slice(-4)}`;
  used.add(fallback);
  return fallback;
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
  const main = participants.filter((p) => !p.isReserveSanta);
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
  app.use(express.json());

  if (isTelegramEnabled()) {
    startTelegramPolling();
  }
  if (isMaxEnabled()) {
    startMaxPolling();
  }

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

    const existing = await getParticipantRowByNick(cleanNick);
    if (existing) {
      res.status(409).json({
        error: `Ник ${cleanNick} уже участвует. Войдите в личный кабинет по своему PIN-коду.`,
      });
      return;
    }

    const bld = Math.min(YARD_HOUSES.length, Math.max(1, Number(building) || 1));
    const maxEnt = getMaxEntrances(bld);
    const ent = Math.min(maxEnt, Math.max(1, Number(entrance) || 1));
    const messenger: MessengerChannel = preferredMessenger === 'max' ? 'max' : 'telegram';

    const id = `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const pinCode = createPinCode();
    const linkToken = createLinkToken();
    const cleanInterests = String(interests ?? '').trim().slice(0, 280) || 'На усмотрение Санты';
    const cleanWishes =
      String(wishes ?? '').trim().slice(0, 280) || 'Любой приятный новогодний сюрприз';

    await insertParticipant({
      id,
      nick: cleanNick,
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
      nick: cleanNick,
      pinCode,
      preferredMessenger: messenger,
      linkToken,
      telegramBotUsername: TELEGRAM_BOT_USERNAME,
      maxBotUsername: getEffectiveMaxBotUsername(),
      stats: await buildPublicStats(),
    });
  });

  app.post('/api/public/lookup', async (req, res) => {
    const { nick, pinCode } = req.body ?? {};
    const cleanNick = normalizeNick(String(nick ?? ''));
    const cleanPin = String(pinCode ?? '').trim();

    if (!cleanNick || !cleanPin) {
      res.status(400).json({ error: 'Введите ник и 4-значный PIN-код.' });
      return;
    }

    const row = await getParticipantRowByNick(cleanNick);
    if (!row || row.pin_code !== cleanPin) {
      res.status(401).json({ error: 'Неверный ник или PIN-код.' });
      return;
    }

    const settings = await getSettings();
    const recRow = row.assigned_recipient_id
      ? await getParticipantRowById(row.assigned_recipient_id)
      : undefined;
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
        pickupCode: row.pickup_code,
        giftStatus: row.gift_status as GiftStatus,
        issueNote: row.issue_note,
      },
      recipient: recRow
        ? {
            nick: recRow.nick,
            building: Number(recRow.building),
            entrance: Number(recRow.entrance),
            interests: recRow.interests,
            wishes: recRow.wishes,
            pickupCode: recRow.pickup_code,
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
    const row = await getParticipantRowByNick(normalizeNick(String(nick ?? '')));
    if (!row || row.pin_code !== String(pinCode ?? '').trim()) {
      res.status(401).json({ error: 'Неверный ник или PIN-код.' });
      return;
    }
    const messenger: MessengerChannel = preferredMessenger === 'max' ? 'max' : 'telegram';
    await updatePreferredMessenger(row.id, messenger);
    res.json({ ok: true, preferredMessenger: messenger });
  });

  app.post('/api/public/report-issue', async (req, res) => {
    const { nick, pinCode, issueNote } = req.body ?? {};
    const row = await getParticipantRowByNick(normalizeNick(String(nick ?? '')));
    if (!row || row.pin_code !== String(pinCode ?? '').trim()) {
      res.status(401).json({ error: 'Неверный ник или PIN-код.' });
      return;
    }

    const note =
      String(issueNote ?? '').trim().slice(0, 280) || 'Сосед сообщил: не получил подарок';
    await reportIssueById(row.id, note);

    await notifyParticipant({
      participantId: row.id,
      title: 'Обращение передано организатору',
      body: `Организатор @mondarink получил ваше сообщение («${note}») и подключит резервного Санту при необходимости.`,
    });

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
    if (await getParticipantRowByNick(cleanNick)) {
      res.status(409).json({ error: `Участник ${cleanNick} уже зарегистрирован.` });
      return;
    }

    const bld = Math.min(YARD_HOUSES.length, Math.max(1, Number(building) || 1));
    const ent = Math.min(getMaxEntrances(bld), Math.max(1, Number(entrance) || 1));
    const messenger: MessengerChannel = preferredMessenger === 'max' ? 'max' : 'telegram';
    const id = `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const pinCode = createPinCode();
    const linkToken = createLinkToken();

    await insertParticipant({
      id,
      nick: cleanNick,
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
    const mainParticipants = participants.filter((p) => !p.isReserveSanta);

    if (mainParticipants.length < 3) {
      res.status(400).json({
        error: 'Для жеребьёвки нужно минимум 3 основных участника (не считая резервных Сант).',
      });
      return;
    }

    const usedCodes = new Set<string>();
    const codeById = new Map<string, string>();
    for (const p of mainParticipants) {
      codeById.set(p.id, generateUniqueCode(usedCodes));
    }

    const allShuffled = shuffle(mainParticipants);
    const assignment = new Map<string, string>();
    for (let i = 0; i < allShuffled.length; i += 1) {
      assignment.set(allShuffled[i].id, allShuffled[(i + 1) % allShuffled.length].id);
    }

    await updatePairingAssignments(
      participants.map((p) =>
        p.isReserveSanta
          ? { id: p.id, pickupCode: null, assignedRecipientId: null }
          : {
              id: p.id,
              pickupCode: codeById.get(p.id) ?? null,
              assignedRecipientId: assignment.get(p.id) ?? null,
            },
      ),
    );

    const settings = await getSettings();
    settings.pairedAt = new Date().toISOString();
    settings.pvzAnnouncedAt = null;
    await saveSettings(settings);

    const byId = new Map(mainParticipants.map((p) => [p.id, p]));
    await runInBatches(mainParticipants, 8, async (santa) => {
      const recId = assignment.get(santa.id);
      const rec = recId ? byId.get(recId) : undefined;
      if (!rec) return;
      const recCode = codeById.get(rec.id) ?? '';
      const santaCode = codeById.get(santa.id) ?? '';
      const recHouse = getHouseName(rec.building);

      await notifyParticipant({
        participantId: santa.id,
        title: 'Жеребьёвка «Тайного Санты» состоялась!',
        body:
          `Вы дарите подарок соседу ${rec.nick} (${recHouse}, подъезд ${rec.entrance}).\n` +
          `Интересы: ${rec.interests}\n` +
          `Пожелания: ${rec.wishes}\n\n` +
          `На бирке подарка напишите: ${rec.nick} и код ${recCode}.\n` +
          `Сдать подарок до 24 декабря: ${settings.pickupLocation} (скажите «Тайный Санта»).\n\n` +
          `Ваш личный код для получения своего подарка 25–27 дек: ${santaCode}`,
      });
    });

    res.json(await buildAdminState());
  });

  // One-click mass announcement that gifts are in PVZ WB (sent to Telegram/MAX with each person's pickup code)
  app.post('/api/admin/announce-pvz', requireAdmin, async (req, res) => {
    const settings = await getSettings();
    if (!settings.pairedAt) {
      res.status(400).json({ error: 'Сначала проведите жеребьёвку, чтобы у всех были коды выдачи.' });
      return;
    }

    const customNote = String(req.body?.note ?? '').trim().slice(0, 300);
    const participants = await getAllParticipants();
    const main = participants.filter((p) => !p.isReserveSanta);

    await markAllGiftsReadyForPickup();

    const results = await runInBatches(main, 8, async (p) => {
      const body =
        `Подарки «Тайного Санты» уже ждут вас в ${settings.pickupLocation} (${settings.pickupHours})!\n\n` +
        `Ваш личный код выдачи: ${p.pickupCode ?? ''}\n` +
        `Приходите 25–27 декабря, назовите сотруднику «Тайный Санта» и ваш код.\n` +
        (customNote ? `\n${customNote}\n` : '') +
        `\nЕсли коробка не нашлась — нажмите «Не получил подарок» в боте или на сайте santa.cuddle.su, сразу подключим резерв.`;

      return notifyParticipant({
        participantId: p.id,
        title: 'Подарок уже в ПВЗ ВБ — можно забирать!',
        body,
      });
    });

    const tgSent = results.filter((r) => r.deliveredTelegram).length;
    const maxSent = results.filter((r) => r.deliveredMax).length;

    settings.pvzAnnouncedAt = new Date().toISOString();
    await saveSettings(settings);

    await insertBroadcast({
      id: `br-${Date.now()}`,
      audience: 'main',
      templateTitle: 'Массовый сигнал: подарки в ПВЗ ВБ (с личным кодом)',
      message: `Подарки ждут в ${settings.pickupLocation}. Разосланы персональные коды SNT-XXXX.`,
      recipientCount: main.length,
      telegramSentCount: tgSent,
      maxSentCount: maxSent,
      sentAt: new Date().toISOString(),
    });

    res.json(await buildAdminState());
  });

  app.patch('/api/admin/participants/:id/status', requireAdmin, async (req, res) => {
    const { giftStatus, issueNote, coveredByReserveId } = req.body as {
      giftStatus?: GiftStatus;
      issueNote?: string | null;
      coveredByReserveId?: string | null;
    };

    const allowed: GiftStatus[] = ['pending', 'ready_for_pickup', 'picked_up', 'issue'];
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
        body: 'Организатор назначил резервного Санту для вашего подарка. Мы сообщим в мессенджер, как только коробка поступит в ПВЗ ВБ.',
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
    const recipients = participants.filter((p) => {
      if (audience === 'all') return true;
      if (audience === 'main') return !p.isReserveSanta;
      if (audience === 'reserve') return p.isReserveSanta;
      if (audience === 'issues') return p.giftStatus === 'issue';
      if (audience === 'unlinked') return !p.telegramConnected && !p.maxConnected;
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
      'PIN',
      'Мессенджер',
      'Бот_привязан',
      'Код_получателя',
      'Кому_дарит',
      'Код_на_бирку',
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
        p.pinCode,
        p.preferredMessenger === 'max' ? 'MAX' : 'Telegram',
        isLinked ? 'Да' : 'Нет',
        p.pickupCode ?? '',
        target?.nick ?? '',
        target?.pickupCode ?? '',
        p.giftStatus,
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

startServer();
