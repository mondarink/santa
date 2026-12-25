import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import { generateVAPIDKeys } from 'web-push';
import { fileURLToPath } from 'url';
import type {
  AffiliateOffer,
  AffiliateSettings,
  BroadcastAudience,
  BroadcastLog,
  ChecklistItem,
  EventSettings,
  GiftStatus,
  HelperMember,
  MarketplaceType,
  MessengerChannel,
  OfferMetaSource,
  Participant,
  WaveVoteChoice,
} from '../src/types.ts';
import {
  ALL_HOUSES,
  computeEstimatedStorageDeadlineDate,
  DEFAULT_AUTO_EXCLUDE_ISO,
  type DistrictId,
  getDaysLeftUntilKrasnoyarskDate,
  getKrasnoyarskTodayIso,
  inferOrderEtaEndDate,
  normalizeDistrictId,
} from '../src/lib/houses.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_FILE = process.env.SANTA_DB_FILE?.trim() || path.join(DATA_DIR, 'santa.db');

export interface ParticipantRow {
  id: string;
  nick: string;
  district: string | null;
  building: number;
  entrance: number;
  interests: string;
  wishes: string;
  is_reserve_santa: number | boolean;
  consent_given: number | boolean;
  pin_code: string;
  preferred_messenger: string | null;
  telegram_link_token: string;
  telegram_chat_id: string | null;
  telegram_username: string | null;
  max_chat_id: string | null;
  max_display_name: string | null;
  pickup_code: string | null;
  assigned_recipient_id: string | null;
  gift_status: string;
  order_marketplace: string | null;
  order_pvz_address: string | null;
  order_eta_label: string | null;
  pickup_target_date: string | null;
  pickup_day_label: string | null;
  pickup_code_text: string | null;
  pickup_qr_image: string | null;
  santa_reminded_day: string | null;
  awaiting_bot_input: string | null;
  issue_note: string | null;
  covered_by_reserve_id: string | null;
  is_excluded: number | boolean;
  wave_group_id: string | null;
  wave_vote: string | null;
  wave_day1_date: string | null;
  wave_day2_date: string | null;
  wave_day3_date: string | null;
  wave_agreed_date: string | null;
  wave_vote_started_at: string | null;
  wave_code_submitted_at: string | null;
  wave_unlocked_at: string | null;
  ordered_at: string | null;
  fresh_code_requested_at: string | null;
  wave_reminded_mask: string | null;
  pvz_arrived_at: string | null;
  pvz_storage_deadline_date: string | null;
  pvz_storage_deadline_source: string | null;
  early_rescue_state: string | null;
  bot_blocked_at: string | null;
  bot_blocked_channel: string | null;
  bot_blocked_reason: string | null;
  emergency_phone: string | null;
  reordered_at: string | null;
  code_sent_at: string | null;
  picked_up_at: string | null;
  is_test: number | boolean;
  registered_at: string;
  is_demo: number | boolean;
}

function defaultSettings(): EventSettings {
  return {
    eventName: 'Тайный Санта',
    chatSize: 605,
    buildingsCount: ALL_HOUSES.length,
    budget: '800–1000 ₽',
    pickupLocation:
      'WB: 3в, 5а, 3и, 15б к1, 15б к4 · Ozon: 3в, 5б, 5а, 3и, 15б к1–к3 (без ваших личных заказов)',
    pickupHours: 'Ежедневно 09:00–21:00',
    registrationOpen: true,
    pairedAt: null,
    pvzAnnouncedAt: null,
    autoExcludeEnabled: true,
    autoExcludeDeadlineIso: DEFAULT_AUTO_EXCLUDE_ISO,
    autoExcludedAt: null,
    districts: {
      svetly: {
        registrationOpen: true,
        pairedAt: null,
        pvzAnnouncedAt: null,
        autoExcludedAt: null,
      },
      preobrazhensky: {
        registrationOpen: true,
        pairedAt: null,
        pvzAnnouncedAt: null,
        autoExcludedAt: null,
      },
    },
    helpers: [
      { id: 'h-1', nick: '@mondarink', building: 1, role: 'Главный организатор' },
      { id: 'h-2', nick: '@anna_helper', building: 5, role: 'Соорганизатор' },
    ],
    checklist: [
      { id: 'c-1', label: 'Написать анонс в дворовый чат (605 участников)', deadline: 'Сегодня', done: true },
      { id: 'c-2', label: 'Проверить ботов Telegram и MAX перед набором', deadline: 'До 5 дек', done: true },
      { id: 'c-3', label: 'Закрыть запись 10 дек и провести жеребьёвку 11 дек', deadline: '10–11 дек', done: false },
      { id: 'c-4', label: 'Контроль заказов на WB/Ozon (с 11 по 15 дек, авто-исключение 15 дек в 23:59)', deadline: '11–15 дек', done: false },
      { id: 'c-5', label: 'Авто-исключение не заказавших и перенос их подарков подопечным', deadline: '15–27 дек', done: false },
      { id: 'c-6', label: 'Удалить анкеты и личные данные после раздачи', deadline: '28+ дек', done: false },
    ],
    affiliate: {
      enabled: true,
      disclosureNote: 'Реклама · Партнёрская подборка организатора',
      ozonSearchDeeplinkTemplate: '',
      wbSearchDeeplinkTemplate: '',
      telegramPreviewMode: 'tracked',
    },
  };
}

function mapParticipant(row: ParticipantRow): Participant {
  const preferred: MessengerChannel =
    row.preferred_messenger === 'max' ? 'max' : 'telegram';
  const mp =
    row.order_marketplace === 'wb' || row.order_marketplace === 'ozon'
      ? row.order_marketplace
      : null;
  const buildingNum = Number(row.building);
  const district = normalizeDistrictId(row.district, buildingNum);
  return {
    id: row.id,
    nick: row.nick,
    district,
    building: buildingNum,
    entrance: Number(row.entrance),
    interests: row.interests,
    wishes: row.wishes,
    isReserveSanta: Boolean(row.is_reserve_santa),
    consentGiven: Boolean(row.consent_given),
    pinCode: row.pin_code,
    preferredMessenger: preferred,
    linkToken: row.telegram_link_token,
    telegramConnected: Boolean(row.telegram_chat_id),
    maxConnected: Boolean(row.max_chat_id),
    telegramUsername: row.telegram_username ?? null,
    telegramChatId: row.telegram_chat_id ?? null,
    maxDisplayName: row.max_display_name ?? null,
    pickupCode: row.pickup_code,
    assignedRecipientId: row.assigned_recipient_id,
    giftStatus: row.gift_status as GiftStatus,
    orderMarketplace: mp,
    orderPvzAddress: row.order_pvz_address ?? null,
    orderEtaLabel: row.order_eta_label ?? null,
    pickupTargetDate: row.pickup_target_date ?? null,
    pickupDayLabel: row.pickup_day_label ?? null,
    pickupCodeText: row.pickup_code_text ?? null,
    hasPickupQrImage: Boolean(row.pickup_qr_image),
    issueNote: row.issue_note,
    coveredByReserveId: row.covered_by_reserve_id,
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
    waveVoteStartedAt: row.wave_vote_started_at ?? null,
    waveCodeSubmittedAt: row.wave_code_submitted_at ?? null,
    waveUnlockedAt: row.wave_unlocked_at ?? null,
    orderedAt: row.ordered_at ?? null,
    freshCodeRequestedAt: row.fresh_code_requested_at ?? null,
    pvzArrivedAt: row.pvz_arrived_at ?? null,
    pvzStorageDeadlineDate: row.pvz_storage_deadline_date ?? null,
    pvzStorageDeadlineSource:
      row.pvz_storage_deadline_source === 'exact' || row.pvz_storage_deadline_source === 'estimated'
        ? row.pvz_storage_deadline_source
        : null,
    earlyRescueState: row.early_rescue_state ?? null,
    botBlockedAt: row.bot_blocked_at ?? null,
    botBlockedChannel:
      row.bot_blocked_channel === 'max' || row.bot_blocked_channel === 'telegram'
        ? row.bot_blocked_channel
        : null,
    botBlockedReason: row.bot_blocked_reason ?? null,
    emergencyPhone: row.emergency_phone ?? null,
    reorderedAt: row.reordered_at ?? null,
    isTest: Boolean(row.is_test),
    registeredAt: row.registered_at,
    isDemo: Boolean(row.is_demo),
  };
}

// 18 participants across all 7 real Podzolkova houses + 3 Reserve Santas
const DEMO_LIST: Array<{
  id: string;
  nick: string;
  building: number;
  entrance: number;
  interests: string;
  wishes: string;
  pin: string;
  preferred: MessengerChannel;
  isReserveSanta: boolean;
}> = [
  { id: 'p-1', nick: '@olga_3a', building: 1, entrance: 2, interests: 'Травяные чаи, свечи с ароматом хвои, тёплые носки', wishes: 'Что-нибудь уютное к зимнему вечеру. Без шоколада (аллергия).', pin: '1111', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-2', nick: '@denis_auto', building: 1, entrance: 1, interests: 'Авто, кофе в зёрнах, походные термосы', wishes: 'Буду рад хорошему молотому кофе или полезной мелочи в машину.', pin: '2222', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-3', nick: '@marina_books', building: 1, entrance: 3, interests: 'Детективы, закладки для книг, какао и зефир', wishes: 'Книжный блокнот, красивая кружка или хороший какао.', pin: '3333', preferred: 'max', isReserveSanta: false },
  { id: 'p-4', nick: '@artem_3b', building: 2, entrance: 1, interests: 'Бег зимой, баффы, настольные игры', wishes: 'Тёплый бафф на шею или компактная настолка.', pin: '4444', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-5', nick: '@sveta_3b', building: 2, entrance: 1, interests: 'Домашняя выпечка, формочки, специи для глинтвейна', wishes: 'Красивые формочки для печенья или набор пряностей.', pin: '5555', preferred: 'max', isReserveSanta: false },
  { id: 'p-6', nick: '@ilya_3v', building: 3, entrance: 1, interests: 'Головоломки, зелёный чай улун, минимализм', wishes: 'Интересная головоломка или пачка хорошего листового чая.', pin: '6666', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-7', nick: '@katya_3v', building: 3, entrance: 1, interests: 'Комнатные растения, керамика, мёд', wishes: 'Маленькое кашпо или баночка необычного мёда.', pin: '7777', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-8', nick: '@pavel_5', building: 4, entrance: 2, interests: 'Музыка, винил, крафтовый шоколад с морской солью', wishes: 'Плитка тёмного шоколада и тёплая открытка от соседа.', pin: '8888', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-9', nick: '@nina_5', building: 4, entrance: 3, interests: 'Вязание, травяные сборы, деревянный декор', wishes: 'Ёлочная игрушка из дерева или ароматный чай.', pin: '9999', preferred: 'max', isReserveSanta: false },
  { id: 'p-10', nick: '@maxim_5a', building: 5, entrance: 1, interests: 'Фотография, чёрный чай бергамот, пряники', wishes: 'Эрл Грей и вкусные имбирные пряники.', pin: '1010', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-11', nick: '@elena_5a', building: 5, entrance: 4, interests: 'Йога, эфирные масла, соль для ванны', wishes: 'Ароматическая соль для ванны или свеча с цитрусом.', pin: '1212', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-12', nick: '@roman_cat', building: 5, entrance: 5, interests: 'Кот Барсик, настолки, вкусный кофе', wishes: 'Вкусняшка для кота (без курицы) или дрип-пакеты кофе.', pin: '1313', preferred: 'max', isReserveSanta: false },
  { id: 'p-13', nick: '@tanya_5a', building: 5, entrance: 2, interests: 'Скетчинг, акварель, марципан', wishes: 'Хороший линер или карманный скетчбук.', pin: '1414', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-14', nick: '@sergey_5b', building: 6, entrance: 1, interests: 'Механические клавиатуры, матэ, тёмный шоколад', wishes: 'Пачка матэ или подставка под кружку.', pin: '1515', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-15', nick: '@vika_5b', building: 6, entrance: 1, interests: 'Пуэр, уютные пледы, мандарины', wishes: 'Мини-точа пуэра и новогодние носки.', pin: '1616', preferred: 'max', isReserveSanta: false },
  { id: 'p-16', nick: '@alex_5v', building: 7, entrance: 1, interests: 'Велопрогулки, мультитулы, ореховая паста', wishes: 'Баночка арахисовой пасты без сахара или термокружка.', pin: '1717', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-17', nick: '@julia_5v', building: 7, entrance: 1, interests: 'Специи, кухонные полотенца, оливковое масло', wishes: 'Красивое вафельное полотенце или мельница со специями.', pin: '1818', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-18', nick: '@dmitry_5a', building: 5, entrance: 3, interests: 'Столярка, мёд, тёплые варежки', wishes: 'Хорошие рабочие перчатки или вкусный иван-чай.', pin: '1919', preferred: 'telegram', isReserveSanta: false },
  { id: 'p-res-1', nick: '@mondarink', building: 1, entrance: 1, interests: 'Организация дворовых праздников', wishes: 'Подстраховка на случай нехватки подарка', pin: '0001', preferred: 'telegram', isReserveSanta: true },
  { id: 'p-res-2', nick: '@anna_helper', building: 5, entrance: 2, interests: 'Помощь соседям, упаковка подарков', wishes: 'Готова закрыть любой дом на подхвате', pin: '0002', preferred: 'telegram', isReserveSanta: true },
  { id: 'p-res-3', nick: '@igor_reserve', building: 4, entrance: 1, interests: 'Чай, кофе, сладости', wishes: 'Держу 2 универсальных подарочных набора в запасе', pin: '0003', preferred: 'max', isReserveSanta: true },
];

const DATABASE_URL = process.env.DATABASE_URL?.trim() || '';
export const DB_ENGINE: 'postgres' | 'sqlite' = DATABASE_URL ? 'postgres' : 'sqlite';

let pgPool: pg.Pool | null = null;
let sqliteDb: DatabaseSync | null = null;
const pgLockClients = new Map<number, pg.PoolClient>();
const pgLockPending = new Map<number, Promise<boolean>>();

function getSqlite(): DatabaseSync {
  if (!sqliteDb) {
    const dbDir = path.dirname(DB_FILE);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    sqliteDb = new DatabaseSync(DB_FILE);
    try {
      sqliteDb.exec('PRAGMA busy_timeout = 5000;');
    } catch {
      // Ignore if database is not yet initialized
    }
  }
  return sqliteDb;
}

function getPg(): pg.Pool {
  if (!pgPool) {
    pgPool = new pg.Pool({ connectionString: DATABASE_URL });
    pgPool.on('error', (err) => {
      console.error('[Postgres Pool] Idle client error (kept alive):', err.message);
    });
  }
  return pgPool;
}

export async function tryAcquirePgPollerLock(lockId: number): Promise<boolean> {
  if (DB_ENGINE !== 'postgres') return true;
  const inflight = pgLockPending.get(lockId);
  if (inflight) return inflight;

  const task = (async (): Promise<boolean> => {
    try {
      const existing = pgLockClients.get(lockId);
      if (existing) {
        try {
          await existing.query('SELECT 1');
          return true;
        } catch {
          pgLockClients.delete(lockId);
          try {
            existing.release(true);
          } catch {
            // ignore
          }
        }
      }

      const client = await getPg().connect();
      client.on('error', (err) => {
        console.warn('[Postgres Lock Client] Connection error:', err.message);
        if (pgLockClients.get(lockId) === client) {
          pgLockClients.delete(lockId);
        }
        try {
          client.release(true);
        } catch {
          // ignore
        }
      });

      try {
        const res = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [lockId]);
        if (res.rows[0]?.locked) {
          pgLockClients.set(lockId, client);
          return true;
        }
        client.release();
        return false;
      } catch (innerErr) {
        try {
          client.release(true);
        } catch {
          // ignore
        }
        throw innerErr;
      }
    } catch (err) {
      console.warn('[Postgres Lock] Advisory lock check failed:', err instanceof Error ? err.message : err);
      return true;
    } finally {
      pgLockPending.delete(lockId);
    }
  })();

  pgLockPending.set(lockId, task);
  return task;
}

export async function releasePgPollerLock(): Promise<void> {
  const entries = Array.from(pgLockClients.entries());
  pgLockClients.clear();
  for (const [, client] of entries) {
    try {
      await client.query('SELECT pg_advisory_unlock_all()');
    } catch {
      // ignore
    }
    try {
      client.release();
    } catch {
      // ignore
    }
  }
}

export async function initDatabase(): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    const pool = getPg();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        nick TEXT NOT NULL UNIQUE,
        district TEXT NOT NULL DEFAULT 'svetly',
        building INTEGER NOT NULL,
        entrance INTEGER NOT NULL,
        interests TEXT NOT NULL,
        wishes TEXT NOT NULL,
        is_reserve_santa INTEGER NOT NULL DEFAULT 0,
        consent_given INTEGER NOT NULL DEFAULT 1,
        pin_code TEXT NOT NULL,
        preferred_messenger TEXT NOT NULL DEFAULT 'telegram',
        telegram_link_token TEXT NOT NULL UNIQUE,
        telegram_chat_id TEXT,
        max_chat_id TEXT,
        pickup_code TEXT,
        assigned_recipient_id TEXT,
        gift_status TEXT NOT NULL DEFAULT 'pending',
        issue_note TEXT,
        covered_by_reserve_id TEXT,
        registered_at TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0
      );

      ALTER TABLE participants ADD COLUMN IF NOT EXISTS district TEXT NOT NULL DEFAULT 'svetly';
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS preferred_messenger TEXT NOT NULL DEFAULT 'telegram';
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS max_chat_id TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS telegram_username TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS max_display_name TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS order_marketplace TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS order_pvz_address TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS order_eta_label TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS pickup_target_date TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS pickup_day_label TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS pickup_code_text TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS pickup_qr_image TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS santa_reminded_day TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS awaiting_bot_input TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS is_excluded INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_group_id TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_vote TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_day1_date TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_day2_date TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_day3_date TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_agreed_date TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_vote_started_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_code_submitted_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_unlocked_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS ordered_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS fresh_code_requested_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS wave_reminded_mask TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS pvz_arrived_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS pvz_storage_deadline_date TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS pvz_storage_deadline_source TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS early_rescue_state TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS bot_blocked_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS bot_blocked_channel TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS bot_blocked_reason TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS emergency_phone TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS reordered_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS code_sent_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS picked_up_at TEXT;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS is_test INTEGER NOT NULL DEFAULT 0;
      UPDATE participants SET building = 8, district = 'svetly' WHERE building = 108;
      UPDATE participants SET district = 'svetly' WHERE building BETWEEN 1 AND 12 AND district <> 'svetly';
      UPDATE participants SET district = 'preobrazhensky' WHERE building >= 100 AND district <> 'preobrazhensky';

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        channel TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        delivery_status TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS broadcasts (
        id TEXT PRIMARY KEY,
        audience TEXT NOT NULL,
        template_title TEXT NOT NULL,
        message TEXT NOT NULL,
        recipient_count INTEGER NOT NULL,
        telegram_sent_count INTEGER NOT NULL DEFAULT 0,
        max_sent_count INTEGER NOT NULL DEFAULT 0,
        sent_at TEXT NOT NULL
      );

      ALTER TABLE broadcasts ADD COLUMN IF NOT EXISTS max_sent_count INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS affiliate_offers (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        marketplace TEXT NOT NULL,
        price_rub INTEGER NOT NULL,
        rating DOUBLE PRECISION NOT NULL DEFAULT 4.8,
        reviews_count INTEGER NOT NULL DEFAULT 0,
        delivery_days_max INTEGER NOT NULL DEFAULT 4,
        delivery_label TEXT NOT NULL DEFAULT '2–4 дня',
        keywords TEXT NOT NULL DEFAULT '',
        allergen_tags TEXT NOT NULL DEFAULT '',
        affiliate_url TEXT NOT NULL,
        is_universal INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        click_count INTEGER NOT NULL DEFAULT 0,
        legal_text TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        source_provider TEXT NOT NULL DEFAULT 'manual',
        commission_label TEXT NOT NULL DEFAULT '',
        price_source TEXT NOT NULL DEFAULT 'default',
        delivery_source TEXT NOT NULL DEFAULT 'default',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      ALTER TABLE affiliate_offers ADD COLUMN IF NOT EXISTS legal_text TEXT NOT NULL DEFAULT '';
      ALTER TABLE affiliate_offers ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '';
      ALTER TABLE affiliate_offers ADD COLUMN IF NOT EXISTS source_provider TEXT NOT NULL DEFAULT 'manual';
      ALTER TABLE affiliate_offers ADD COLUMN IF NOT EXISTS commission_label TEXT NOT NULL DEFAULT '';
      ALTER TABLE affiliate_offers ADD COLUMN IF NOT EXISTS price_source TEXT NOT NULL DEFAULT 'default';
      ALTER TABLE affiliate_offers ADD COLUMN IF NOT EXISTS delivery_source TEXT NOT NULL DEFAULT 'default';
      UPDATE affiliate_offers SET price_source = 'manual' WHERE price_rub <> 900 AND price_source = 'default';
      DELETE FROM affiliate_offers WHERE source_provider = 'takprodam';

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
    `);
  } else {
    const sdb = getSqlite();
    sdb.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        nick TEXT NOT NULL UNIQUE COLLATE NOCASE,
        district TEXT NOT NULL DEFAULT 'svetly',
        building INTEGER NOT NULL,
        entrance INTEGER NOT NULL,
        interests TEXT NOT NULL,
        wishes TEXT NOT NULL,
        is_reserve_santa INTEGER NOT NULL DEFAULT 0,
        consent_given INTEGER NOT NULL DEFAULT 1,
        pin_code TEXT NOT NULL,
        preferred_messenger TEXT NOT NULL DEFAULT 'telegram',
        telegram_link_token TEXT NOT NULL UNIQUE,
        telegram_chat_id TEXT,
        telegram_username TEXT,
        max_chat_id TEXT,
        max_display_name TEXT,
        pickup_code TEXT,
        assigned_recipient_id TEXT,
        gift_status TEXT NOT NULL DEFAULT 'pending',
        order_marketplace TEXT,
        order_pvz_address TEXT,
        order_eta_label TEXT,
        pickup_target_date TEXT,
        pickup_day_label TEXT,
        pickup_code_text TEXT,
        pickup_qr_image TEXT,
        santa_reminded_day TEXT,
        awaiting_bot_input TEXT,
        issue_note TEXT,
        covered_by_reserve_id TEXT,
        is_excluded INTEGER NOT NULL DEFAULT 0,
        wave_group_id TEXT,
        wave_vote TEXT,
        wave_day1_date TEXT,
        wave_day2_date TEXT,
        wave_day3_date TEXT,
        wave_agreed_date TEXT,
        wave_vote_started_at TEXT,
        wave_code_submitted_at TEXT,
        wave_unlocked_at TEXT,
        ordered_at TEXT,
        fresh_code_requested_at TEXT,
        wave_reminded_mask TEXT,
        pvz_arrived_at TEXT,
        pvz_storage_deadline_date TEXT,
        pvz_storage_deadline_source TEXT,
        early_rescue_state TEXT,
        code_sent_at TEXT,
        picked_up_at TEXT,
        is_test INTEGER NOT NULL DEFAULT 0,
        registered_at TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        delivery_status TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (participant_id) REFERENCES participants(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS broadcasts (
        id TEXT PRIMARY KEY,
        audience TEXT NOT NULL,
        template_title TEXT NOT NULL,
        message TEXT NOT NULL,
        recipient_count INTEGER NOT NULL,
        telegram_sent_count INTEGER NOT NULL DEFAULT 0,
        max_sent_count INTEGER NOT NULL DEFAULT 0,
        sent_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS affiliate_offers (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        marketplace TEXT NOT NULL,
        price_rub INTEGER NOT NULL,
        rating REAL NOT NULL DEFAULT 4.8,
        reviews_count INTEGER NOT NULL DEFAULT 0,
        delivery_days_max INTEGER NOT NULL DEFAULT 4,
        delivery_label TEXT NOT NULL DEFAULT '2–4 дня',
        keywords TEXT NOT NULL DEFAULT '',
        allergen_tags TEXT NOT NULL DEFAULT '',
        affiliate_url TEXT NOT NULL,
        is_universal INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        click_count INTEGER NOT NULL DEFAULT 0,
        legal_text TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        source_provider TEXT NOT NULL DEFAULT 'manual',
        commission_label TEXT NOT NULL DEFAULT '',
        price_source TEXT NOT NULL DEFAULT 'default',
        delivery_source TEXT NOT NULL DEFAULT 'default',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (participant_id) REFERENCES participants(id) ON DELETE CASCADE
      );
    `);

    // Safe column additions for existing SQLite files
    const pCols = sdb.prepare('PRAGMA table_info(participants)').all() as Array<{ name: string }>;
    const pColNames = new Set(pCols.map((c) => c.name));
    const extraCols = [
      "district TEXT NOT NULL DEFAULT 'svetly'",
      "preferred_messenger TEXT NOT NULL DEFAULT 'telegram'",
      'max_chat_id TEXT',
      'telegram_username TEXT',
      'max_display_name TEXT',
      'order_marketplace TEXT',
      'order_pvz_address TEXT',
      'order_eta_label TEXT',
      'pickup_target_date TEXT',
      'pickup_day_label TEXT',
      'pickup_code_text TEXT',
      'pickup_qr_image TEXT',
      'santa_reminded_day TEXT',
      'awaiting_bot_input TEXT',
      'is_excluded INTEGER NOT NULL DEFAULT 0',
      'wave_group_id TEXT',
      'wave_vote TEXT',
      'wave_day1_date TEXT',
      'wave_day2_date TEXT',
      'wave_day3_date TEXT',
      'wave_agreed_date TEXT',
      'wave_vote_started_at TEXT',
      'wave_code_submitted_at TEXT',
      'wave_unlocked_at TEXT',
      'ordered_at TEXT',
      'fresh_code_requested_at TEXT',
      'wave_reminded_mask TEXT',
      'pvz_arrived_at TEXT',
      'pvz_storage_deadline_date TEXT',
      'pvz_storage_deadline_source TEXT',
      'early_rescue_state TEXT',
      'bot_blocked_at TEXT',
      'bot_blocked_channel TEXT',
      'bot_blocked_reason TEXT',
      'emergency_phone TEXT',
      'reordered_at TEXT',
      'code_sent_at TEXT',
      'picked_up_at TEXT',
      'is_test INTEGER NOT NULL DEFAULT 0',
    ];
    for (const colDef of extraCols) {
      const colName = colDef.split(' ')[0];
      if (!pColNames.has(colName)) {
        sdb.exec(`ALTER TABLE participants ADD COLUMN ${colDef}`);
      }
    }
    sdb.exec(
      "UPDATE participants SET building = 8, district = 'svetly' WHERE building = 108; UPDATE participants SET district = 'svetly' WHERE building BETWEEN 1 AND 12 AND district <> 'svetly'; UPDATE participants SET district = 'preobrazhensky' WHERE building >= 100 AND district <> 'preobrazhensky'",
    );

    const bCols = sdb.prepare('PRAGMA table_info(broadcasts)').all() as Array<{ name: string }>;
    if (!bCols.some((c) => c.name === 'max_sent_count')) {
      sdb.exec('ALTER TABLE broadcasts ADD COLUMN max_sent_count INTEGER NOT NULL DEFAULT 0');
    }

    const aCols = sdb.prepare('PRAGMA table_info(affiliate_offers)').all() as Array<{ name: string }>;
    const aColNames = new Set(aCols.map((c) => c.name));
    const extraOfferCols = [
      "legal_text TEXT NOT NULL DEFAULT ''",
      "image_url TEXT NOT NULL DEFAULT ''",
      "source_provider TEXT NOT NULL DEFAULT 'manual'",
      "commission_label TEXT NOT NULL DEFAULT ''",
      "price_source TEXT NOT NULL DEFAULT 'default'",
      "delivery_source TEXT NOT NULL DEFAULT 'default'",
    ];
    for (const colDef of extraOfferCols) {
      const colName = colDef.split(' ')[0];
      if (!aColNames.has(colName)) {
        sdb.exec(`ALTER TABLE affiliate_offers ADD COLUMN ${colDef}`);
      }
    }
    sdb.exec(
      "UPDATE affiliate_offers SET price_source = 'manual' WHERE price_rub <> 900 AND price_source = 'default'; DELETE FROM affiliate_offers WHERE source_provider = 'takprodam'",
    );
  }

  await backfillLegacyPvzArrivalTimestamps();
  await sanitizeDirtyPickupCodeTexts();
  await seedDemoParticipants();
}

async function sanitizeDirtyPickupCodeTexts(): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET pickup_code_text = NULL
       WHERE pickup_code_text IS NOT NULL
         AND (
           LOWER(pickup_code_text) LIKE '%штрихкод%'
           OR LOWER(pickup_code_text) LIKE '%товаров%'
           OR LOWER(pickup_code_text) LIKE '%действует%'
           OR LOWER(pickup_code_text) LIKE '%покажите%'
           OR LOWER(pickup_code_text) LIKE '%wildberries%'
           OR LOWER(pickup_code_text) LIKE '%ozon%'
           OR LENGTH(pickup_code_text) > 24
         )`,
    );
  } else {
    const sdb = getSqlite();
    const rows = sdb
      .prepare('SELECT id, pickup_code_text FROM participants WHERE pickup_code_text IS NOT NULL')
      .all() as Array<{ id: string; pickup_code_text: string }>;
    const clearStmt = sdb.prepare('UPDATE participants SET pickup_code_text = NULL WHERE id = ?');
    for (const r of rows) {
      const lower = r.pickup_code_text.toLowerCase();
      if (
        lower.includes('штрихкод') ||
        lower.includes('товаров') ||
        lower.includes('действует') ||
        lower.includes('покажите') ||
        lower.includes('wildberries') ||
        lower.includes('ozon') ||
        r.pickup_code_text.length > 24
      ) {
        clearStmt.run(r.id);
      }
    }
  }
}

async function backfillLegacyPvzArrivalTimestamps(): Promise<void> {
  const nowIso = new Date().toISOString();
  // FIRST: Repair reordered-in-transit gifts (including rows poisoned by the old arrival backfill
  // loop below with an estimated deadline from before the reorder or while ETA is still in the future)
  const krTodayForRepair = getKrasnoyarskTodayIso();
  if (DB_ENGINE === 'postgres') {
    const reorderRes = await getPg().query<{
      id: string;
      reordered_at: string | null;
      pvz_arrived_at: string | null;
      pvz_storage_deadline_source: string | null;
      order_eta_label: string | null;
    }>(
      `SELECT id, reordered_at, pvz_arrived_at, pvz_storage_deadline_source, order_eta_label
       FROM participants
       WHERE reordered_at IS NOT NULL
         AND gift_status IN ('arrived_pvz', 'pickup_day_chosen')
         AND wave_code_submitted_at IS NULL
         AND code_sent_at IS NULL
         AND picked_up_at IS NULL`,
    );
    for (const r of reorderRes.rows) {
      const etaEnd = inferOrderEtaEndDate(r.order_eta_label);
      const isPoisonedByBackfill =
        !r.pvz_arrived_at ||
        (r.pvz_storage_deadline_source === 'estimated' &&
          Boolean(
            (r.reordered_at && r.pvz_arrived_at < r.reordered_at) ||
              (etaEnd && etaEnd > krTodayForRepair),
          ));
      if (!isPoisonedByBackfill) continue;
      await getPg().query(
        `UPDATE participants
         SET gift_status = 'ordered',
             pvz_arrived_at = NULL,
             pvz_storage_deadline_date = NULL,
             pvz_storage_deadline_source = NULL,
             pickup_target_date = NULL,
             pickup_day_label = NULL,
             issue_note = NULL,
             santa_reminded_day = NULL
         WHERE id = $1`,
        [r.id],
      );
    }
    await getPg().query(
      `UPDATE participants AS s
       SET early_rescue_state = 'active_owed'
       FROM participants AS r
       WHERE s.assigned_recipient_id = r.id
         AND s.early_rescue_state IN ('mutual_escrow', 'pledge_required')
         AND r.reordered_at IS NOT NULL
         AND r.pvz_arrived_at IS NULL`,
    );

    const res = await getPg().query<{
      id: string;
      order_marketplace: string | null;
      pvz_arrived_at: string | null;
      pvz_storage_deadline_date: string | null;
      early_rescue_state: string | null;
      wave_unlocked_at: string | null;
      wave_code_submitted_at: string | null;
    }>(
      `SELECT id, order_marketplace, pvz_arrived_at, pvz_storage_deadline_date, early_rescue_state, wave_unlocked_at, wave_code_submitted_at
       FROM participants
       WHERE gift_status IN ('arrived_pvz', 'pickup_day_chosen', 'code_sent', 'picked_up')
         AND (reordered_at IS NULL OR pvz_arrived_at IS NOT NULL)
         AND (pvz_arrived_at IS NULL OR pvz_storage_deadline_date IS NULL OR early_rescue_state IN ('pledge_required', 'mutual_escrow'))`,
    );
    for (const row of res.rows) {
      let arrivedAt = row.pvz_arrived_at;
      if (!arrivedAt) {
        const notifRes = await getPg().query<{ created_at: string }>(
          `SELECT created_at
           FROM notifications
           WHERE participant_id = $1
             AND (title LIKE '%приехал в ПВЗ%' OR title LIKE '%прибыли в ПВЗ%')
           ORDER BY created_at ASC
           LIMIT 1`,
          [row.id],
        );
        arrivedAt = notifRes.rows[0]?.created_at ?? nowIso;
      }
      const estDeadline = computeEstimatedStorageDeadlineDate(row.order_marketplace, arrivedAt);
      const effectiveDeadline = row.pvz_storage_deadline_date || estDeadline;
      const daysLeft = getDaysLeftUntilKrasnoyarskDate(effectiveDeadline);
      const shouldClearFalseRescue =
        daysLeft !== null &&
        daysLeft >= 4 &&
        (row.early_rescue_state === 'pledge_required' || row.early_rescue_state === 'mutual_escrow') &&
        !row.wave_unlocked_at &&
        !row.wave_code_submitted_at;
      await getPg().query(
        `UPDATE participants
         SET pvz_arrived_at = COALESCE(pvz_arrived_at, $1),
             pvz_storage_deadline_date = COALESCE(pvz_storage_deadline_date, $2),
             pvz_storage_deadline_source = COALESCE(pvz_storage_deadline_source, 'estimated'),
             early_rescue_state = CASE WHEN $4 THEN NULL ELSE early_rescue_state END
         WHERE id = $3`,
        [arrivedAt, estDeadline, row.id, shouldClearFalseRescue],
      );
    }
  } else {
    const sdb = getSqlite();
    const reorderRows = sdb
      .prepare(
        `SELECT id, reordered_at, pvz_arrived_at, pvz_storage_deadline_source, order_eta_label
         FROM participants
         WHERE reordered_at IS NOT NULL
           AND gift_status IN ('arrived_pvz', 'pickup_day_chosen')
           AND wave_code_submitted_at IS NULL
           AND code_sent_at IS NULL
           AND picked_up_at IS NULL`,
      )
      .all() as Array<{
      id: string;
      reordered_at: string | null;
      pvz_arrived_at: string | null;
      pvz_storage_deadline_source: string | null;
      order_eta_label: string | null;
    }>;
    for (const r of reorderRows) {
      const etaEnd = inferOrderEtaEndDate(r.order_eta_label);
      const isPoisonedByBackfill =
        !r.pvz_arrived_at ||
        (r.pvz_storage_deadline_source === 'estimated' &&
          Boolean(
            (r.reordered_at && r.pvz_arrived_at < r.reordered_at) ||
              (etaEnd && etaEnd > krTodayForRepair),
          ));
      if (!isPoisonedByBackfill) continue;
      sdb
        .prepare(
          `UPDATE participants
           SET gift_status = 'ordered',
               pvz_arrived_at = NULL,
               pvz_storage_deadline_date = NULL,
               pvz_storage_deadline_source = NULL,
               pickup_target_date = NULL,
               pickup_day_label = NULL,
               issue_note = NULL,
               santa_reminded_day = NULL
           WHERE id = ?`,
        )
        .run(r.id);
    }
    sdb
      .prepare(
        `UPDATE participants
         SET early_rescue_state = 'active_owed'
         WHERE early_rescue_state IN ('mutual_escrow', 'pledge_required')
           AND assigned_recipient_id IN (
             SELECT id FROM participants
             WHERE reordered_at IS NOT NULL AND pvz_arrived_at IS NULL
           )`,
      )
      .run();

    const rows = sdb
      .prepare(
        `SELECT id, order_marketplace, pvz_arrived_at, pvz_storage_deadline_date, early_rescue_state, wave_unlocked_at, wave_code_submitted_at
         FROM participants
         WHERE gift_status IN ('arrived_pvz', 'pickup_day_chosen', 'code_sent', 'picked_up')
           AND (reordered_at IS NULL OR pvz_arrived_at IS NOT NULL)
           AND (pvz_arrived_at IS NULL OR pvz_storage_deadline_date IS NULL OR early_rescue_state IN ('pledge_required', 'mutual_escrow'))`,
      )
      .all() as Array<{
      id: string;
      order_marketplace: string | null;
      pvz_arrived_at: string | null;
      pvz_storage_deadline_date: string | null;
      early_rescue_state: string | null;
      wave_unlocked_at: string | null;
      wave_code_submitted_at: string | null;
    }>;
    const findNotifStmt = sdb.prepare(
      `SELECT created_at
       FROM notifications
       WHERE participant_id = ?
         AND (title LIKE '%приехал в ПВЗ%' OR title LIKE '%прибыли в ПВЗ%')
       ORDER BY created_at ASC
       LIMIT 1`,
    );
    const updateStmt = sdb.prepare(
      `UPDATE participants
       SET pvz_arrived_at = COALESCE(pvz_arrived_at, ?),
           pvz_storage_deadline_date = COALESCE(pvz_storage_deadline_date, ?),
           pvz_storage_deadline_source = COALESCE(pvz_storage_deadline_source, 'estimated'),
           early_rescue_state = CASE WHEN ? THEN NULL ELSE early_rescue_state END
       WHERE id = ?`,
    );
    for (const row of rows) {
      let arrivedAt = row.pvz_arrived_at;
      if (!arrivedAt) {
        const notifRow = findNotifStmt.get(row.id) as { created_at: string } | undefined;
        arrivedAt = notifRow?.created_at ?? nowIso;
      }
      const estDeadline = computeEstimatedStorageDeadlineDate(row.order_marketplace, arrivedAt);
      const effectiveDeadline = row.pvz_storage_deadline_date || estDeadline;
      const daysLeft = getDaysLeftUntilKrasnoyarskDate(effectiveDeadline);
      const shouldClearFalseRescue =
        daysLeft !== null &&
        daysLeft >= 4 &&
        (row.early_rescue_state === 'pledge_required' || row.early_rescue_state === 'mutual_escrow') &&
        !row.wave_unlocked_at &&
        !row.wave_code_submitted_at;
      updateStmt.run(arrivedAt, estDeadline, shouldClearFalseRescue ? 1 : 0, row.id);
    }
  }

  // Repair wave members who accidentally got solo pickup_day_chosen before wave_agreed_date was resolved
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'arrived_pvz',
           pickup_target_date = NULL,
           pickup_day_label = NULL,
           santa_reminded_day = NULL
       WHERE wave_group_id IS NOT NULL
         AND wave_agreed_date IS NULL
         AND gift_status = 'pickup_day_chosen'
         AND early_rescue_state IS NULL
         AND wave_code_submitted_at IS NULL
         AND wave_unlocked_at IS NULL`,
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'arrived_pvz',
             pickup_target_date = NULL,
             pickup_day_label = NULL,
             santa_reminded_day = NULL
         WHERE wave_group_id IS NOT NULL
           AND wave_agreed_date IS NULL
           AND gift_status = 'pickup_day_chosen'
           AND early_rescue_state IS NULL
           AND wave_code_submitted_at IS NULL
           AND wave_unlocked_at IS NULL`,
      )
      .run();
  }

  // Repair reordered-in-transit gifts that were accidentally flipped to pickup_day_chosen
  // and switch any Santa stuck in mutual_escrow on a reordered-in-transit outgoing gift to pledge_required
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'ordered',
           pickup_target_date = NULL,
           pickup_day_label = NULL,
           issue_note = NULL,
           santa_reminded_day = NULL
       WHERE reordered_at IS NOT NULL
         AND pvz_arrived_at IS NULL
         AND gift_status = 'pickup_day_chosen'`,
    );
    await getPg().query(
      `UPDATE participants AS s
       SET early_rescue_state = 'active_owed'
       FROM participants AS r
       WHERE s.assigned_recipient_id = r.id
         AND s.early_rescue_state IN ('mutual_escrow', 'pledge_required')
         AND r.reordered_at IS NOT NULL
         AND r.pvz_arrived_at IS NULL`,
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'ordered',
             pickup_target_date = NULL,
             pickup_day_label = NULL,
             issue_note = NULL,
             santa_reminded_day = NULL
         WHERE reordered_at IS NOT NULL
           AND pvz_arrived_at IS NULL
           AND gift_status = 'pickup_day_chosen'`,
      )
      .run();
    getSqlite()
      .prepare(
        `UPDATE participants
         SET early_rescue_state = 'active_owed'
         WHERE early_rescue_state IN ('mutual_escrow', 'pledge_required')
           AND assigned_recipient_id IN (
             SELECT id FROM participants
             WHERE reordered_at IS NOT NULL AND pvz_arrived_at IS NULL
           )`,
      )
      .run();
  }
}

export async function getSettings(): Promise<EventSettings> {
  let rawValue: string | undefined;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT value FROM settings WHERE key = $1', ['event']);
    rawValue = res.rows[0]?.value as string | undefined;
  } else {
    const row = getSqlite().prepare('SELECT value FROM settings WHERE key = ?').get('event') as
      | { value: string }
      | undefined;
    rawValue = row?.value;
  }

  if (!rawValue) {
    const initial = defaultSettings();
    await saveSettings(initial);
    return initial;
  }

  const defaults = defaultSettings();
  const parsed = JSON.parse(rawValue) as EventSettings;
  let changed = false;
  if (parsed.eventName === 'Тайный Мандарин') {
    parsed.eventName = 'Тайный Санта';
    changed = true;
  }
  if (parsed.buildingsCount !== ALL_HOUSES.length) {
    parsed.buildingsCount = ALL_HOUSES.length;
    changed = true;
  }
  if (parsed.pvzAnnouncedAt === undefined) {
    parsed.pvzAnnouncedAt = null;
    changed = true;
  }
  if (
    !parsed.pickupLocation ||
    parsed.pickupLocation.includes('сотрудника-соседа') ||
    parsed.pickupLocation.includes('Корпус 1') ||
    parsed.pickupLocation.includes('стеллаж') ||
    parsed.pickupLocation.includes('Мандарин') ||
    !parsed.pickupLocation.includes('Ozon:') ||
    !parsed.pickupLocation.includes('15б')
  ) {
    parsed.pickupLocation = defaults.pickupLocation;
    changed = true;
  }
  if (!parsed.budget || parsed.budget.includes('хендмейд') || parsed.budget.includes('500')) {
    parsed.budget = defaults.budget;
    changed = true;
  }
  if (Array.isArray(parsed.helpers)) {
    for (const h of parsed.helpers) {
      if (h.role === 'Приёмка подарков и вахта') {
        h.role = 'Соорганизатор';
        changed = true;
      } else if (h.role === 'Резервный Санта и разбор проблем') {
        h.role = 'Соорганизатор';
        changed = true;
      }
    }
  }
  if (
    Array.isArray(parsed.checklist) &&
    parsed.checklist.some(
      (c) =>
        c.label.includes('стеллаж') ||
        c.label.includes('помощника') ||
        c.label.includes('поддомен') ||
        c.label.includes('резервных Сант') ||
        c.label.includes('цель 21 дек'),
    )
  ) {
    const doneMap = new Map(parsed.checklist.map((c) => [c.id, Boolean(c.done)]));
    parsed.checklist = defaults.checklist.map((c) => ({
      ...c,
      done: doneMap.get(c.id) ?? c.done,
    }));
    changed = true;
  }
  if (parsed.autoExcludeEnabled === undefined) {
    parsed.autoExcludeEnabled = true;
    changed = true;
  }
  if (
    !parsed.autoExcludeDeadlineIso ||
    parsed.autoExcludeDeadlineIso === '2026-12-24T20:00:00+07:00' ||
    parsed.autoExcludeDeadlineIso === '2026-12-18T20:00:00+07:00'
  ) {
    parsed.autoExcludeDeadlineIso = DEFAULT_AUTO_EXCLUDE_ISO;
    changed = true;
  }
  if (parsed.autoExcludedAt === undefined) {
    parsed.autoExcludedAt = null;
    changed = true;
  }
  if (!parsed.districts) {
    parsed.districts = {
      svetly: {
        registrationOpen: parsed.registrationOpen ?? true,
        pairedAt: parsed.pairedAt ?? null,
        pvzAnnouncedAt: parsed.pvzAnnouncedAt ?? null,
        autoExcludedAt: parsed.autoExcludedAt ?? null,
      },
      preobrazhensky: {
        registrationOpen: true,
        pairedAt: null,
        pvzAnnouncedAt: null,
        autoExcludedAt: null,
      },
    };
    changed = true;
  } else {
    if (!parsed.districts.svetly) {
      parsed.districts.svetly = {
        registrationOpen: parsed.registrationOpen ?? true,
        pairedAt: parsed.pairedAt ?? null,
        pvzAnnouncedAt: parsed.pvzAnnouncedAt ?? null,
        autoExcludedAt: parsed.autoExcludedAt ?? null,
      };
      changed = true;
    }
    if (!parsed.districts.preobrazhensky) {
      parsed.districts.preobrazhensky = {
        registrationOpen: true,
        pairedAt: null,
        pvzAnnouncedAt: null,
        autoExcludedAt: null,
      };
      changed = true;
    }
  }
  if (!parsed.affiliate) {
    parsed.affiliate = defaults.affiliate;
    changed = true;
  } else {
    if ('takprodamAutoSyncEnabled' in (parsed.affiliate as unknown as Record<string, unknown>)) {
      delete (parsed.affiliate as unknown as Record<string, unknown>).takprodamAutoSyncEnabled;
      changed = true;
    }
    if (
      parsed.affiliate.telegramPreviewMode !== 'tracked' &&
      parsed.affiliate.telegramPreviewMode !== 'direct'
    ) {
      parsed.affiliate.telegramPreviewMode = 'tracked';
      changed = true;
    }
  }
  if (changed) {
    await saveSettings(parsed);
  }
  return parsed;
}

export async function saveSettings(settings: EventSettings): Promise<void> {
  if (settings.districts?.svetly) {
    settings.registrationOpen = settings.districts.svetly.registrationOpen;
    settings.pairedAt = settings.districts.svetly.pairedAt;
    settings.pvzAnnouncedAt = settings.districts.svetly.pvzAnnouncedAt;
    settings.autoExcludedAt = settings.districts.svetly.autoExcludedAt;
  }
  const json = JSON.stringify(settings);
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
      ['event', json],
    );
  } else {
    getSqlite()
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run('event', json);
  }
}

export async function getAllParticipantRows(): Promise<ParticipantRow[]> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT * FROM participants ORDER BY registered_at DESC');
    return res.rows as ParticipantRow[];
  }
  return getSqlite()
    .prepare('SELECT * FROM participants ORDER BY registered_at DESC')
    .all() as unknown as ParticipantRow[];
}

export async function getAllParticipants(): Promise<Participant[]> {
  const rows = await getAllParticipantRows();
  return rows.map(mapParticipant);
}

export async function getParticipantRowById(id: string): Promise<ParticipantRow | undefined> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT * FROM participants WHERE id = $1', [id]);
    return res.rows[0] as ParticipantRow | undefined;
  }
  return getSqlite().prepare('SELECT * FROM participants WHERE id = ?').get(id) as unknown as
    | ParticipantRow
    | undefined;
}

export async function getParticipantRowByNick(nick: string): Promise<ParticipantRow | undefined> {
  const clean = nick.trim().replace(/\s+/g, ' ');
  if (!clean) return undefined;
  const bare = clean.startsWith('@') ? clean.slice(1) : clean;
  const withAt = `@${bare}`;

  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT * FROM participants WHERE LOWER(nick) = LOWER($1) OR LOWER(nick) = LOWER($2) OR LOWER(nick) = LOWER($3) LIMIT 1',
      [clean, bare, withAt],
    );
    return res.rows[0] as ParticipantRow | undefined;
  }
  return getSqlite()
    .prepare(
      'SELECT * FROM participants WHERE nick = ? COLLATE NOCASE OR nick = ? COLLATE NOCASE OR nick = ? COLLATE NOCASE LIMIT 1',
    )
    .get(clean, bare, withAt) as unknown as ParticipantRow | undefined;
}

export async function getParticipantsByTelegramChatId(
  chatId: string,
): Promise<ParticipantRow[]> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT * FROM participants WHERE telegram_chat_id = $1 ORDER BY is_test ASC, registered_at ASC',
      [chatId],
    );
    return res.rows as ParticipantRow[];
  }
  return getSqlite()
    .prepare(
      'SELECT * FROM participants WHERE telegram_chat_id = ? ORDER BY is_test ASC, registered_at ASC',
    )
    .all(chatId) as unknown as ParticipantRow[];
}

export async function getParticipantRowByTelegramChatId(
  chatId: string,
): Promise<ParticipantRow | undefined> {
  const rows = await getParticipantsByTelegramChatId(chatId);
  return rows[0];
}

export async function insertParticipant(params: {
  id: string;
  nick: string;
  district?: DistrictId;
  building: number;
  entrance: number;
  interests: string;
  wishes: string;
  isReserveSanta: boolean;
  preferredMessenger: MessengerChannel;
  pinCode: string;
  linkToken: string;
  registeredAt: string;
  isTest?: boolean;
  isDemo?: boolean;
}): Promise<void> {
  const district = normalizeDistrictId(params.district, params.building);
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `INSERT INTO participants (
        id, nick, district, building, entrance, interests, wishes,
        is_reserve_santa, consent_given, pin_code, preferred_messenger,
        telegram_link_token, telegram_chat_id, max_chat_id, pickup_code,
        assigned_recipient_id, gift_status, issue_note, covered_by_reserve_id,
        is_test, registered_at, is_demo
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10, $11, NULL, NULL, NULL, NULL, 'pending', NULL, NULL, $12, $13, $14)`,
      [
        params.id,
        params.nick,
        district,
        params.building,
        params.entrance,
        params.interests,
        params.wishes,
        params.isReserveSanta ? 1 : 0,
        params.pinCode,
        params.preferredMessenger,
        params.linkToken,
        params.isTest ? 1 : 0,
        params.registeredAt,
        params.isDemo ? 1 : 0,
      ],
    );
  } else {
    getSqlite()
      .prepare(
        `INSERT INTO participants (
          id, nick, district, building, entrance, interests, wishes,
          is_reserve_santa, consent_given, pin_code, preferred_messenger,
          telegram_link_token, telegram_chat_id, max_chat_id, pickup_code,
          assigned_recipient_id, gift_status, issue_note, covered_by_reserve_id,
          is_test, registered_at, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, NULL, NULL, NULL, NULL, 'pending', NULL, NULL, ?, ?, ?)`,
      )
      .run(
        params.id,
        params.nick,
        district,
        params.building,
        params.entrance,
        params.interests,
        params.wishes,
        params.isReserveSanta ? 1 : 0,
        params.pinCode,
        params.preferredMessenger,
        params.linkToken,
        params.isTest ? 1 : 0,
        params.registeredAt,
        params.isDemo ? 1 : 0,
      );
  }
}

export async function updatePreferredMessenger(
  id: string,
  messenger: MessengerChannel,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET preferred_messenger = $1 WHERE id = $2', [
      messenger,
      id,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET preferred_messenger = ? WHERE id = ?')
      .run(messenger, id);
  }
}

export async function deleteParticipantById(targetId: string): Promise<void> {
  const existing = await getParticipantRowById(targetId);
  const district: DistrictId = existing
    ? normalizeDistrictId(existing.district, Number(existing.building))
    : 'svetly';

  const existingIsTest = Boolean(existing?.is_test);
  if (DB_ENGINE === 'postgres') {
    const pool = getPg();
    const refRes = await pool.query(
      'SELECT COUNT(*)::int as cnt FROM participants WHERE assigned_recipient_id = $1',
      [targetId],
    );
    await pool.query('DELETE FROM participants WHERE id = $1', [targetId]);
    if (Number(refRes.rows[0]?.cnt || 0) > 0 && !existingIsTest) {
      await pool.query(
        `UPDATE participants SET
          assigned_recipient_id = NULL, pickup_code = NULL, gift_status = 'pending',
          order_marketplace = NULL, order_pvz_address = NULL, pickup_target_date = NULL,
          pickup_day_label = NULL, pickup_code_text = NULL, pickup_qr_image = NULL,
          santa_reminded_day = NULL, awaiting_bot_input = NULL,
          issue_note = NULL, covered_by_reserve_id = NULL,
          wave_group_id = NULL, wave_vote = NULL, wave_day1_date = NULL,
          wave_day2_date = NULL, wave_day3_date = NULL, wave_agreed_date = NULL, wave_vote_started_at = NULL,
          wave_code_submitted_at = NULL, wave_unlocked_at = NULL, ordered_at = NULL,
          fresh_code_requested_at = NULL, wave_reminded_mask = NULL
         WHERE district = $1 AND is_test = 0`,
        [district],
      );
      const settings = await getSettings();
      settings.districts[district].pairedAt = null;
      settings.districts[district].pvzAnnouncedAt = null;
      settings.districts[district].autoExcludedAt = null;
      await saveSettings(settings);
    }
  } else {
    const sdb = getSqlite();
    const hadRef = sdb
      .prepare('SELECT COUNT(*) as cnt FROM participants WHERE assigned_recipient_id = ?')
      .get(targetId) as { cnt: number };
    sdb.prepare('DELETE FROM participants WHERE id = ?').run(targetId);
    if (hadRef.cnt > 0 && !existingIsTest) {
      sdb
        .prepare(
          `UPDATE participants SET
            assigned_recipient_id = NULL, pickup_code = NULL, gift_status = 'pending',
            order_marketplace = NULL, order_pvz_address = NULL, pickup_target_date = NULL,
            pickup_day_label = NULL, pickup_code_text = NULL, pickup_qr_image = NULL,
            santa_reminded_day = NULL, awaiting_bot_input = NULL,
            issue_note = NULL, covered_by_reserve_id = NULL,
            wave_group_id = NULL, wave_vote = NULL, wave_day1_date = NULL,
            wave_day2_date = NULL, wave_day3_date = NULL, wave_agreed_date = NULL, wave_vote_started_at = NULL,
            wave_code_submitted_at = NULL, wave_unlocked_at = NULL, ordered_at = NULL,
            fresh_code_requested_at = NULL, wave_reminded_mask = NULL
           WHERE district = ? AND is_test = 0`,
        )
        .run(district);
      const settings = await getSettings();
      settings.districts[district].pairedAt = null;
      settings.districts[district].pvzAnnouncedAt = null;
      settings.districts[district].autoExcludedAt = null;
      await saveSettings(settings);
    }
  }
}

export async function updatePairingAssignments(
  updates: Array<{
    id: string;
    pickupCode: string | null;
    assignedRecipientId: string | null;
    waveGroupId?: string | null;
  }>,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    const pool = getPg();
    for (const u of updates) {
      await pool.query(
        `UPDATE participants
         SET pickup_code = $1, assigned_recipient_id = $2, wave_group_id = $3,
             gift_status = 'pending',
             order_marketplace = NULL, order_pvz_address = NULL, pickup_target_date = NULL,
             pickup_day_label = NULL, pickup_code_text = NULL, pickup_qr_image = NULL,
             santa_reminded_day = NULL, awaiting_bot_input = NULL,
             issue_note = NULL, covered_by_reserve_id = NULL,
             wave_vote = NULL, wave_day1_date = NULL, wave_day2_date = NULL, wave_day3_date = NULL,
             wave_agreed_date = NULL, wave_vote_started_at = NULL,
             wave_code_submitted_at = NULL, wave_unlocked_at = NULL,
             ordered_at = NULL, fresh_code_requested_at = NULL, wave_reminded_mask = NULL
         WHERE id = $4`,
        [u.pickupCode, u.assignedRecipientId, u.waveGroupId ?? null, u.id],
      );
    }
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET pickup_code = ?, assigned_recipient_id = ?, wave_group_id = ?,
           gift_status = 'pending',
           order_marketplace = NULL, order_pvz_address = NULL, pickup_target_date = NULL,
           pickup_day_label = NULL, pickup_code_text = NULL, pickup_qr_image = NULL,
           santa_reminded_day = NULL, awaiting_bot_input = NULL,
           issue_note = NULL, covered_by_reserve_id = NULL,
           wave_vote = NULL, wave_day1_date = NULL, wave_day2_date = NULL, wave_day3_date = NULL,
           wave_agreed_date = NULL, wave_vote_started_at = NULL,
           wave_code_submitted_at = NULL, wave_unlocked_at = NULL,
           ordered_at = NULL, fresh_code_requested_at = NULL, wave_reminded_mask = NULL
       WHERE id = ?`,
    );
    for (const u of updates) {
      stmt.run(u.pickupCode, u.assignedRecipientId, u.waveGroupId ?? null, u.id);
    }
  }
}

export async function markAllGiftsReadyForPickup(): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      "UPDATE participants SET gift_status = 'ready_for_pickup' WHERE is_reserve_santa = 0 AND gift_status = 'pending'",
    );
  } else {
    getSqlite().exec(
      "UPDATE participants SET gift_status = 'ready_for_pickup' WHERE is_reserve_santa = 0 AND gift_status = 'pending'",
    );
  }
}

export async function updateParticipantGiftStatus(
  id: string,
  giftStatus: string,
  issueNote: string | null,
  coveredByReserveId: string | null,
): Promise<void> {
  const nowIso = new Date().toISOString();
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = $1,
           issue_note = $2,
           covered_by_reserve_id = $3,
           code_sent_at = CASE
             WHEN $1 = 'code_sent' THEN COALESCE(code_sent_at, $4)
             WHEN $1 IN ('pending', 'ordered', 'arrived_pvz', 'pickup_day_chosen') THEN NULL
             ELSE code_sent_at
           END,
           picked_up_at = CASE WHEN $1 = 'picked_up' THEN COALESCE(picked_up_at, $4) ELSE NULL END
       WHERE id = $5`,
      [giftStatus, issueNote, coveredByReserveId, nowIso, id],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = ?,
             issue_note = ?,
             covered_by_reserve_id = ?,
             code_sent_at = CASE
               WHEN ? = 'code_sent' THEN COALESCE(code_sent_at, ?)
               WHEN ? IN ('pending', 'ordered', 'arrived_pvz', 'pickup_day_chosen') THEN NULL
               ELSE code_sent_at
             END,
             picked_up_at = CASE WHEN ? = 'picked_up' THEN COALESCE(picked_up_at, ?) ELSE NULL END
         WHERE id = ?`,
      )
      .run(
        giftStatus,
        issueNote,
        coveredByReserveId,
        giftStatus,
        nowIso,
        giftStatus,
        giftStatus,
        nowIso,
        id,
      );
  }
}

export async function setParticipantExcluded(id: string, excluded: boolean): Promise<void> {
  const val = excluded ? 1 : 0;
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET is_excluded = $1 WHERE id = $2', [val, id]);
  } else {
    getSqlite().prepare('UPDATE participants SET is_excluded = ? WHERE id = ?').run(val, id);
  }
}

export async function reassignSantaRecipient(
  santaId: string,
  newRecipientId: string | null,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET assigned_recipient_id = $1 WHERE id = $2', [
      newRecipientId,
      santaId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET assigned_recipient_id = ? WHERE id = ?')
      .run(newRecipientId, santaId);
  }
}

export async function applyExcludedRecordState(params: {
  id: string;
  giftStatus: string;
  issueNote: string | null;
  clearIncomingGift: boolean;
}): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    if (params.clearIncomingGift) {
      await getPg().query(
        `UPDATE participants
         SET is_excluded = 1,
             assigned_recipient_id = NULL,
             gift_status = $1,
             issue_note = $2,
             order_marketplace = NULL,
             order_pvz_address = NULL,
             pickup_target_date = NULL,
             pickup_day_label = NULL,
             pickup_code_text = NULL,
             pickup_qr_image = NULL,
             santa_reminded_day = NULL,
             awaiting_bot_input = NULL,
             covered_by_reserve_id = NULL,
             wave_group_id = NULL,
             wave_vote = NULL,
             wave_day1_date = NULL,
             wave_day2_date = NULL,
             wave_day3_date = NULL,
             wave_agreed_date = NULL,
             wave_vote_started_at = NULL,
             wave_code_submitted_at = NULL,
             wave_unlocked_at = NULL,
             fresh_code_requested_at = NULL,
             wave_reminded_mask = NULL
         WHERE id = $3`,
        [params.giftStatus, params.issueNote, params.id],
      );
    } else {
      await getPg().query(
        `UPDATE participants
         SET is_excluded = 1,
             assigned_recipient_id = NULL,
             gift_status = $1,
             issue_note = $2,
             awaiting_bot_input = NULL,
             wave_group_id = NULL,
             wave_vote = NULL,
             wave_day1_date = NULL,
             wave_day2_date = NULL,
             wave_day3_date = NULL,
             wave_agreed_date = NULL,
             wave_vote_started_at = NULL,
             wave_code_submitted_at = NULL,
             wave_unlocked_at = NULL,
             fresh_code_requested_at = NULL,
             wave_reminded_mask = NULL
         WHERE id = $3`,
        [params.giftStatus, params.issueNote, params.id],
      );
    }
  } else {
    if (params.clearIncomingGift) {
      getSqlite()
        .prepare(
          `UPDATE participants
           SET is_excluded = 1,
               assigned_recipient_id = NULL,
               gift_status = ?,
               issue_note = ?,
               order_marketplace = NULL,
               order_pvz_address = NULL,
               pickup_target_date = NULL,
               pickup_day_label = NULL,
               pickup_code_text = NULL,
               pickup_qr_image = NULL,
               santa_reminded_day = NULL,
               awaiting_bot_input = NULL,
               covered_by_reserve_id = NULL,
               wave_group_id = NULL,
               wave_vote = NULL,
               wave_day1_date = NULL,
               wave_day2_date = NULL,
               wave_day3_date = NULL,
               wave_agreed_date = NULL,
               wave_vote_started_at = NULL,
               wave_code_submitted_at = NULL,
               wave_unlocked_at = NULL,
               fresh_code_requested_at = NULL,
               wave_reminded_mask = NULL
           WHERE id = ?`,
        )
        .run(params.giftStatus, params.issueNote, params.id);
    } else {
      getSqlite()
        .prepare(
          `UPDATE participants
           SET is_excluded = 1,
               assigned_recipient_id = NULL,
               gift_status = ?,
               issue_note = ?,
               awaiting_bot_input = NULL,
               wave_group_id = NULL,
               wave_vote = NULL,
               wave_day1_date = NULL,
               wave_day2_date = NULL,
               wave_day3_date = NULL,
               wave_agreed_date = NULL,
               wave_vote_started_at = NULL,
               wave_code_submitted_at = NULL,
               wave_unlocked_at = NULL,
               fresh_code_requested_at = NULL,
               wave_reminded_mask = NULL
           WHERE id = ?`,
        )
        .run(params.giftStatus, params.issueNote, params.id);
    }
  }
}

export async function applyTransferredGiftState(params: {
  recipientId: string;
  giftStatus: string;
  orderMarketplace: string | null;
  orderPvzAddress: string | null;
  coveredByReserveId: string | null;
  pvzArrivedAt?: string | null;
  pvzStorageDeadlineDate?: string | null;
  pvzStorageDeadlineSource?: string | null;
}): Promise<void> {
  const preserveWaveVote = params.giftStatus === 'arrived_pvz';
  const hasPvzMeta =
    params.pvzArrivedAt !== undefined ||
    params.pvzStorageDeadlineDate !== undefined ||
    params.pvzStorageDeadlineSource !== undefined;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = CASE WHEN $6 AND wave_agreed_date IS NOT NULL THEN 'pickup_day_chosen' ELSE $1 END,
           order_marketplace = $2,
           order_pvz_address = $3,
           covered_by_reserve_id = $4,
           pvz_arrived_at = CASE WHEN $7 THEN $8 ELSE pvz_arrived_at END,
           pvz_storage_deadline_date = CASE WHEN $7 THEN $9 ELSE pvz_storage_deadline_date END,
           pvz_storage_deadline_source = CASE WHEN $7 THEN $10 ELSE pvz_storage_deadline_source END,
           pickup_target_date = CASE WHEN $6 THEN wave_agreed_date ELSE NULL END,
           pickup_day_label = CASE WHEN $6 THEN pickup_day_label ELSE NULL END,
           pickup_code_text = NULL,
           pickup_qr_image = NULL,
           santa_reminded_day = NULL,
           wave_vote = CASE WHEN $6 THEN wave_vote ELSE NULL END,
           wave_day1_date = CASE WHEN $6 THEN wave_day1_date ELSE NULL END,
           wave_day2_date = CASE WHEN $6 THEN wave_day2_date ELSE NULL END,
           wave_day3_date = CASE WHEN $6 THEN wave_day3_date ELSE NULL END,
           wave_agreed_date = CASE WHEN $6 THEN wave_agreed_date ELSE NULL END,
           wave_vote_started_at = CASE WHEN $6 THEN wave_vote_started_at ELSE NULL END,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           fresh_code_requested_at = NULL,
           issue_note = NULL
       WHERE id = $5`,
      [
        params.giftStatus,
        params.orderMarketplace,
        params.orderPvzAddress,
        params.coveredByReserveId,
        params.recipientId,
        preserveWaveVote,
        hasPvzMeta,
        params.pvzArrivedAt ?? null,
        params.pvzStorageDeadlineDate ?? null,
        params.pvzStorageDeadlineSource ?? null,
      ],
    );
  } else {
    const keepInt = preserveWaveVote ? 1 : 0;
    const metaInt = hasPvzMeta ? 1 : 0;
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = CASE WHEN ? = 1 AND wave_agreed_date IS NOT NULL THEN 'pickup_day_chosen' ELSE ? END,
             order_marketplace = ?,
             order_pvz_address = ?,
             covered_by_reserve_id = ?,
             pvz_arrived_at = CASE WHEN ? = 1 THEN ? ELSE pvz_arrived_at END,
             pvz_storage_deadline_date = CASE WHEN ? = 1 THEN ? ELSE pvz_storage_deadline_date END,
             pvz_storage_deadline_source = CASE WHEN ? = 1 THEN ? ELSE pvz_storage_deadline_source END,
             pickup_target_date = CASE WHEN ? = 1 THEN wave_agreed_date ELSE NULL END,
             pickup_day_label = CASE WHEN ? = 1 THEN pickup_day_label ELSE NULL END,
             pickup_code_text = NULL,
             pickup_qr_image = NULL,
             santa_reminded_day = NULL,
             wave_vote = CASE WHEN ? = 1 THEN wave_vote ELSE NULL END,
             wave_day1_date = CASE WHEN ? = 1 THEN wave_day1_date ELSE NULL END,
             wave_day2_date = CASE WHEN ? = 1 THEN wave_day2_date ELSE NULL END,
             wave_day3_date = CASE WHEN ? = 1 THEN wave_day3_date ELSE NULL END,
             wave_agreed_date = CASE WHEN ? = 1 THEN wave_agreed_date ELSE NULL END,
             wave_vote_started_at = CASE WHEN ? = 1 THEN wave_vote_started_at ELSE NULL END,
             wave_code_submitted_at = NULL,
             wave_unlocked_at = NULL,
             fresh_code_requested_at = NULL,
             issue_note = NULL
         WHERE id = ?`,
      )
      .run(
        keepInt,
        params.giftStatus,
        params.orderMarketplace,
        params.orderPvzAddress,
        params.coveredByReserveId,
        metaInt,
        params.pvzArrivedAt ?? null,
        metaInt,
        params.pvzStorageDeadlineDate ?? null,
        metaInt,
        params.pvzStorageDeadlineSource ?? null,
        keepInt,
        keepInt,
        keepInt,
        keepInt,
        keepInt,
        keepInt,
        keepInt,
        keepInt,
        params.recipientId,
      );
  }
}

export async function clearParticipantIssueNote(id: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants SET gift_status = 'pending', issue_note = NULL WHERE id = $1`,
      [id],
    );
  } else {
    getSqlite()
      .prepare(`UPDATE participants SET gift_status = 'pending', issue_note = NULL WHERE id = ?`)
      .run(id);
  }
}

export async function resetGiftStateToPending(id: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'pending',
           order_marketplace = NULL,
           order_pvz_address = NULL,
           order_eta_label = NULL,
           pickup_target_date = NULL,
           pickup_day_label = NULL,
           pickup_code_text = NULL,
           pickup_qr_image = NULL,
           santa_reminded_day = NULL,
           wave_vote = NULL,
           wave_day1_date = NULL,
           wave_day2_date = NULL,
           wave_day3_date = NULL,
           wave_agreed_date = NULL,
           wave_vote_started_at = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           ordered_at = NULL,
           fresh_code_requested_at = NULL,
           pvz_arrived_at = NULL,
           pvz_storage_deadline_date = NULL,
           pvz_storage_deadline_source = NULL,
           early_rescue_state = NULL,
           issue_note = NULL,
           covered_by_reserve_id = NULL
       WHERE id = $1`,
      [id],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'pending',
             order_marketplace = NULL,
             order_pvz_address = NULL,
             order_eta_label = NULL,
             pickup_target_date = NULL,
             pickup_day_label = NULL,
             pickup_code_text = NULL,
             pickup_qr_image = NULL,
             santa_reminded_day = NULL,
             wave_vote = NULL,
             wave_day1_date = NULL,
             wave_day2_date = NULL,
             wave_day3_date = NULL,
             wave_agreed_date = NULL,
             wave_vote_started_at = NULL,
             wave_code_submitted_at = NULL,
             wave_unlocked_at = NULL,
             ordered_at = NULL,
             fresh_code_requested_at = NULL,
             pvz_arrived_at = NULL,
             pvz_storage_deadline_date = NULL,
             pvz_storage_deadline_source = NULL,
             early_rescue_state = NULL,
             issue_note = NULL,
             covered_by_reserve_id = NULL
         WHERE id = ?`,
      )
      .run(id);
  }
}

export async function reportIssueById(id: string, note: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET gift_status = $1, issue_note = $2 WHERE id = $3', [
      'issue',
      note,
      id,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET gift_status = ?, issue_note = ? WHERE id = ?')
      .run('issue', note, id);
  }
}

export async function getActiveSantaForRecipient(
  recipient: ParticipantRow,
): Promise<ParticipantRow | undefined> {
  if (recipient.covered_by_reserve_id) {
    const reserve = await getParticipantRowById(recipient.covered_by_reserve_id);
    if (reserve) return reserve;
  }
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT * FROM participants WHERE assigned_recipient_id = $1 LIMIT 1',
      [recipient.id],
    );
    return res.rows[0] as ParticipantRow | undefined;
  }
  return getSqlite()
    .prepare('SELECT * FROM participants WHERE assigned_recipient_id = ? LIMIT 1')
    .get(recipient.id) as unknown as ParticipantRow | undefined;
}

export async function markGiftOrdered(params: {
  recipientId: string;
  marketplace: 'wb' | 'ozon';
  pvzAddress: string;
  etaLabel?: string | null;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const hasEta = params.etaLabel !== undefined;
  const nextEta = params.etaLabel ?? null;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'ordered',
           order_marketplace = $1,
           order_pvz_address = $2,
           ordered_at = COALESCE(ordered_at, $3),
           order_eta_label = CASE WHEN $5::boolean THEN $6 ELSE order_eta_label END,
           issue_note = NULL
       WHERE id = $4`,
      [params.marketplace, params.pvzAddress, nowIso, params.recipientId, hasEta, nextEta],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'ordered',
             order_marketplace = ?,
             order_pvz_address = ?,
             ordered_at = COALESCE(ordered_at, ?),
             order_eta_label = CASE WHEN ? = 1 THEN ? ELSE order_eta_label END,
             issue_note = NULL
         WHERE id = ?`,
      )
      .run(
        params.marketplace,
        params.pvzAddress,
        nowIso,
        hasEta ? 1 : 0,
        nextEta,
        params.recipientId,
      );
  }
}

export async function updateGiftOrderPvzOnly(params: {
  recipientId: string;
  marketplace: 'wb' | 'ozon';
  pvzAddress: string;
}): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET order_marketplace = $1,
           order_pvz_address = $2
       WHERE id = $3`,
      [params.marketplace, params.pvzAddress, params.recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET order_marketplace = ?,
             order_pvz_address = ?
         WHERE id = ?`,
      )
      .run(params.marketplace, params.pvzAddress, params.recipientId);
  }
}

export async function updateGiftOrderEta(
  recipientId: string,
  etaLabel: string | null,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET order_eta_label = $1 WHERE id = $2', [
      etaLabel,
      recipientId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET order_eta_label = ? WHERE id = ?')
      .run(etaLabel, recipientId);
  }
}

export async function updateGiftOrderEtaAndResetNudges(
  recipientId: string,
  etaLabel: string | null,
): Promise<void> {
  const existing = await getParticipantRowById(recipientId);
  const keptMask = (existing?.wave_reminded_mask || '')
    .split(',')
    .map((t) => t.trim())
    .filter(
      (t) =>
        t &&
        !t.startsWith('last_eta_nudge:') &&
        !t.startsWith('reorder_eta_nudge:'),
    )
    .join(',');
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      'UPDATE participants SET order_eta_label = $1, wave_reminded_mask = $2 WHERE id = $3',
      [etaLabel, keptMask || null, recipientId],
    );
  } else {
    getSqlite()
      .prepare('UPDATE participants SET order_eta_label = ?, wave_reminded_mask = ? WHERE id = ?')
      .run(etaLabel, keptMask || null, recipientId);
  }
}

export async function markGiftArrivedPvz(params: {
  recipientId: string;
  marketplace?: 'wb' | 'ozon' | null;
  pvzAddress?: string | null;
  storageDeadlineDate?: string | null;
  storageDeadlineSource?: 'exact' | 'estimated' | null;
}): Promise<void> {
  const existing = await getParticipantRowById(params.recipientId);
  const nowIso = new Date().toISOString();
  const effectiveMp = params.marketplace ?? existing?.order_marketplace ?? null;
  const estDeadline = computeEstimatedStorageDeadlineDate(
    effectiveMp,
    existing?.pvz_arrived_at ?? nowIso,
  );
  const exactOverride = params.storageDeadlineDate ?? null;
  const nextSource = exactOverride ? params.storageDeadlineSource ?? 'exact' : null;

  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'arrived_pvz',
           order_marketplace = COALESCE($1, order_marketplace),
           order_pvz_address = COALESCE($2, order_pvz_address),
           pickup_target_date = NULL,
           pickup_day_label = NULL,
           santa_reminded_day = NULL,
           pvz_arrived_at = COALESCE(pvz_arrived_at, $4),
           pvz_storage_deadline_date = COALESCE($5, pvz_storage_deadline_date, $6),
           pvz_storage_deadline_source = COALESCE($7, pvz_storage_deadline_source, 'estimated')
       WHERE id = $3`,
      [
        params.marketplace ?? null,
        params.pvzAddress ?? null,
        params.recipientId,
        nowIso,
        exactOverride,
        estDeadline,
        nextSource,
      ],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'arrived_pvz',
             order_marketplace = COALESCE(?, order_marketplace),
             order_pvz_address = COALESCE(?, order_pvz_address),
             pickup_target_date = NULL,
             pickup_day_label = NULL,
             santa_reminded_day = NULL,
             pvz_arrived_at = COALESCE(pvz_arrived_at, ?),
             pvz_storage_deadline_date = COALESCE(?, pvz_storage_deadline_date, ?),
             pvz_storage_deadline_source = COALESCE(?, pvz_storage_deadline_source, 'estimated')
         WHERE id = ?`,
      )
      .run(
        params.marketplace ?? null,
        params.pvzAddress ?? null,
        nowIso,
        exactOverride,
        estDeadline,
        nextSource,
        params.recipientId,
      );
  }
}

export async function updatePvzStorageDeadline(
  recipientId: string,
  deadlineDate: string | null,
  source: 'exact' | 'estimated',
): Promise<void> {
  const nowIso = new Date().toISOString();
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET pvz_arrived_at = COALESCE(pvz_arrived_at, $1),
           pvz_storage_deadline_date = $2,
           pvz_storage_deadline_source = $3
       WHERE id = $4`,
      [nowIso, deadlineDate, source, recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET pvz_arrived_at = COALESCE(pvz_arrived_at, ?),
             pvz_storage_deadline_date = ?,
             pvz_storage_deadline_source = ?
         WHERE id = ?`,
      )
      .run(nowIso, deadlineDate, source, recipientId);
  }
}

export async function setParticipantEarlyRescueState(
  participantId: string,
  state: string | null,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET early_rescue_state = $1 WHERE id = $2', [
      state,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET early_rescue_state = ? WHERE id = ?')
      .run(state, participantId);
  }
}

export async function releaseSingleRescueMember(params: {
  recipientId: string;
  unlockedAt: string;
}): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET wave_unlocked_at = COALESCE(wave_unlocked_at, $1),
           code_sent_at = CASE WHEN gift_status = 'picked_up' THEN code_sent_at ELSE $1 END,
           gift_status = CASE WHEN gift_status = 'picked_up' THEN 'picked_up' ELSE 'code_sent' END,
           fresh_code_requested_at = NULL
       WHERE id = $2`,
      [params.unlockedAt, params.recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET wave_unlocked_at = COALESCE(wave_unlocked_at, ?),
             code_sent_at = CASE WHEN gift_status = 'picked_up' THEN code_sent_at ELSE ? END,
             gift_status = CASE WHEN gift_status = 'picked_up' THEN 'picked_up' ELSE 'code_sent' END,
             fresh_code_requested_at = NULL
         WHERE id = ?`,
      )
      .run(params.unlockedAt, params.unlockedAt, params.recipientId);
  }
}

export async function setRecipientPickupDay(params: {
  recipientId: string;
  targetDate: string;
  dayLabel: string;
}): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'pickup_day_chosen',
           pickup_target_date = $1,
           pickup_day_label = $2,
           santa_reminded_day = NULL
       WHERE id = $3`,
      [params.targetDate, params.dayLabel, params.recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'pickup_day_chosen',
             pickup_target_date = ?,
             pickup_day_label = ?,
             santa_reminded_day = NULL
         WHERE id = ?`,
      )
      .run(params.targetDate, params.dayLabel, params.recipientId);
  }
}

export async function saveGiftPickupCode(params: {
  recipientId: string;
  codeText: string | null;
  qrImage: string | null;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'code_sent',
           code_sent_at = $4,
           pickup_code_text = COALESCE($1, pickup_code_text),
           pickup_qr_image = COALESCE($2, pickup_qr_image)
       WHERE id = $3`,
      [params.codeText, params.qrImage, params.recipientId, nowIso],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'code_sent',
             code_sent_at = ?,
             pickup_code_text = COALESCE(?, pickup_code_text),
             pickup_qr_image = COALESCE(?, pickup_qr_image)
         WHERE id = ?`,
      )
      .run(nowIso, params.codeText, params.qrImage, params.recipientId);
  }
}

export async function markGiftPickedUp(recipientId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants SET gift_status = 'picked_up', picked_up_at = COALESCE(picked_up_at, $2), issue_note = NULL WHERE id = $1`,
      [recipientId, nowIso],
    );
    await getPg().query(
      `UPDATE participants
       SET early_rescue_state = 'completed'
       WHERE assigned_recipient_id = $1
         AND early_rescue_state IN ('pledge_required', 'active_owed', 'mutual_escrow')`,
      [recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants SET gift_status = 'picked_up', picked_up_at = COALESCE(picked_up_at, ?), issue_note = NULL WHERE id = ?`,
      )
      .run(nowIso, recipientId);
    getSqlite()
      .prepare(
        `UPDATE participants
         SET early_rescue_state = 'completed'
         WHERE assigned_recipient_id = ?
           AND early_rescue_state IN ('pledge_required', 'active_owed', 'mutual_escrow')`,
      )
      .run(recipientId);
  }
}

export async function markCodeInvalidByRecipient(recipientId: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants SET gift_status = 'pickup_day_chosen', code_sent_at = NULL WHERE id = $1`,
      [recipientId],
    );
  } else {
    getSqlite()
      .prepare(`UPDATE participants SET gift_status = 'pickup_day_chosen', code_sent_at = NULL WHERE id = ?`)
      .run(recipientId);
  }
}

export async function setAwaitingBotInput(
  participantId: string,
  state: string | null,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET awaiting_bot_input = $1 WHERE id = $2', [
      state,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET awaiting_bot_input = ? WHERE id = ?')
      .run(state, participantId);
  }
}

export async function setSantaRemindedDay(recipientId: string, dateIso: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET santa_reminded_day = $1 WHERE id = $2', [
      dateIso,
      recipientId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET santa_reminded_day = ? WHERE id = ?')
      .run(dateIso, recipientId);
  }
}

export async function getDuePickupReminders(todayIso: string): Promise<ParticipantRow[]> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      `SELECT * FROM participants
       WHERE is_reserve_santa = 0
         AND is_excluded = 0
         AND is_test = 0
         AND gift_status = 'pickup_day_chosen'
         AND pickup_target_date IS NOT NULL
         AND pickup_target_date <= $1
         AND (santa_reminded_day IS NULL OR santa_reminded_day <> $1)`,
      [todayIso],
    );
    return res.rows as ParticipantRow[];
  }
  return getSqlite()
    .prepare(
      `SELECT * FROM participants
       WHERE is_reserve_santa = 0
         AND is_excluded = 0
         AND is_test = 0
         AND gift_status = 'pickup_day_chosen'
         AND pickup_target_date IS NOT NULL
         AND pickup_target_date <= ?
         AND (santa_reminded_day IS NULL OR santa_reminded_day <> ?)`,
    )
    .all(todayIso, todayIso) as unknown as ParticipantRow[];
}

export async function getParticipantsByMaxChatId(chatId: string): Promise<ParticipantRow[]> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT * FROM participants WHERE max_chat_id = $1 ORDER BY is_test ASC, registered_at ASC',
      [chatId],
    );
    return res.rows as ParticipantRow[];
  }
  return getSqlite()
    .prepare('SELECT * FROM participants WHERE max_chat_id = ? ORDER BY is_test ASC, registered_at ASC')
    .all(chatId) as unknown as ParticipantRow[];
}

export async function getParticipantRowByMaxChatId(
  chatId: string,
): Promise<ParticipantRow | undefined> {
  const rows = await getParticipantsByMaxChatId(chatId);
  return rows[0];
}

export async function getParticipantsByWaveGroupId(
  waveGroupId: string,
): Promise<ParticipantRow[]> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT * FROM participants WHERE wave_group_id = $1 ORDER BY registered_at ASC',
      [waveGroupId],
    );
    return res.rows as ParticipantRow[];
  }
  return getSqlite()
    .prepare('SELECT * FROM participants WHERE wave_group_id = ? ORDER BY registered_at ASC')
    .all(waveGroupId) as unknown as ParticipantRow[];
}

export async function clearWaveGroupForSolo(memberIds: string[]): Promise<void> {
  if (memberIds.length === 0) return;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET wave_group_id = NULL,
           wave_vote = NULL,
           wave_day1_date = NULL,
           wave_day2_date = NULL,
           wave_day3_date = NULL,
           wave_agreed_date = NULL,
           wave_vote_started_at = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL
       WHERE id = ANY($1)`,
      [memberIds],
    );
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET wave_group_id = NULL,
           wave_vote = NULL,
           wave_day1_date = NULL,
           wave_day2_date = NULL,
           wave_day3_date = NULL,
           wave_agreed_date = NULL,
           wave_vote_started_at = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL
       WHERE id = ?`,
    );
    for (const id of memberIds) {
      stmt.run(id);
    }
  }
}

export async function setParticipantWaveGroupId(
  participantId: string,
  waveGroupId: string | null,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET wave_group_id = $1 WHERE id = $2', [
      waveGroupId,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET wave_group_id = ? WHERE id = ?')
      .run(waveGroupId, participantId);
  }
}

export async function setWaveVoteWindow(params: {
  memberIds: string[];
  day1Date: string;
  day2Date: string;
  day3Date?: string | null;
  voteStartedAt: string;
}): Promise<void> {
  if (params.memberIds.length === 0) return;
  const day3 = params.day3Date ?? null;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET wave_day1_date = $1,
           wave_day2_date = $2,
           wave_day3_date = $3,
           wave_vote_started_at = $4,
           wave_vote = NULL,
           wave_agreed_date = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL
       WHERE id = ANY($5)`,
      [params.day1Date, params.day2Date, day3, params.voteStartedAt, params.memberIds],
    );
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET wave_day1_date = ?,
           wave_day2_date = ?,
           wave_day3_date = ?,
           wave_vote_started_at = ?,
           wave_vote = NULL,
           wave_agreed_date = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL
       WHERE id = ?`,
    );
    for (const id of params.memberIds) {
      stmt.run(params.day1Date, params.day2Date, day3, params.voteStartedAt, id);
    }
  }
}

export async function restartWaveVoteWindow(params: {
  members: Array<{
    id: string;
    keepUnlockedAny: boolean;
    nextMask: string | null;
  }>;
  day1Date: string;
  day2Date: string;
  day3Date: string;
  voteStartedAt: string;
}): Promise<void> {
  if (params.members.length === 0) return;
  if (DB_ENGINE === 'postgres') {
    const pool = getPg();
    for (const m of params.members) {
      if (m.keepUnlockedAny) {
        await pool.query(
          `UPDATE participants
           SET wave_day1_date = $1,
               wave_day2_date = $2,
               wave_day3_date = $3,
               wave_vote_started_at = $4,
               wave_vote = 'any',
               wave_agreed_date = NULL
           WHERE id = $5`,
          [params.day1Date, params.day2Date, params.day3Date, params.voteStartedAt, m.id],
        );
      } else {
        await pool.query(
          `UPDATE participants
           SET wave_day1_date = $1,
               wave_day2_date = $2,
               wave_day3_date = $3,
               wave_vote_started_at = $4,
               wave_vote = NULL,
               wave_agreed_date = NULL,
               pickup_target_date = NULL,
               pickup_day_label = NULL,
               santa_reminded_day = NULL,
               wave_reminded_mask = $5,
               gift_status = CASE WHEN gift_status = 'pickup_day_chosen' THEN 'arrived_pvz' ELSE gift_status END
           WHERE id = $6`,
          [
            params.day1Date,
            params.day2Date,
            params.day3Date,
            params.voteStartedAt,
            m.nextMask,
            m.id,
          ],
        );
      }
    }
  } else {
    const unlockedStmt = getSqlite().prepare(
      `UPDATE participants
       SET wave_day1_date = ?,
           wave_day2_date = ?,
           wave_day3_date = ?,
           wave_vote_started_at = ?,
           wave_vote = 'any',
           wave_agreed_date = NULL
       WHERE id = ?`,
    );
    const activeStmt = getSqlite().prepare(
      `UPDATE participants
       SET wave_day1_date = ?,
           wave_day2_date = ?,
           wave_day3_date = ?,
           wave_vote_started_at = ?,
           wave_vote = NULL,
           wave_agreed_date = NULL,
           pickup_target_date = NULL,
           pickup_day_label = NULL,
           santa_reminded_day = NULL,
           wave_reminded_mask = ?,
           gift_status = CASE WHEN gift_status = 'pickup_day_chosen' THEN 'arrived_pvz' ELSE gift_status END
       WHERE id = ?`,
    );
    for (const m of params.members) {
      if (m.keepUnlockedAny) {
        unlockedStmt.run(params.day1Date, params.day2Date, params.day3Date, params.voteStartedAt, m.id);
      } else {
        activeStmt.run(
          params.day1Date,
          params.day2Date,
          params.day3Date,
          params.voteStartedAt,
          m.nextMask,
          m.id,
        );
      }
    }
  }
}

export async function setParticipantWaveVote(
  participantId: string,
  vote: WaveVoteChoice,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET wave_vote = $1 WHERE id = $2', [
      vote,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET wave_vote = ? WHERE id = ?')
      .run(vote, participantId);
  }
}

export async function resolveWaveAgreedDay(params: {
  memberIds: string[];
  agreedDate: string;
  dayLabel: string;
}): Promise<void> {
  if (params.memberIds.length === 0) return;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET wave_agreed_date = $1,
           pickup_target_date = $1,
           pickup_day_label = $2,
           gift_status = CASE WHEN gift_status IN ('arrived_pvz', 'pickup_day_chosen') THEN 'pickup_day_chosen' ELSE gift_status END,
           santa_reminded_day = NULL
       WHERE id = ANY($3)`,
      [params.agreedDate, params.dayLabel, params.memberIds],
    );
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET wave_agreed_date = ?,
           pickup_target_date = ?,
           pickup_day_label = ?,
           gift_status = CASE WHEN gift_status IN ('arrived_pvz', 'pickup_day_chosen') THEN 'pickup_day_chosen' ELSE gift_status END,
           santa_reminded_day = NULL
       WHERE id = ?`,
    );
    for (const id of params.memberIds) {
      stmt.run(params.agreedDate, params.agreedDate, params.dayLabel, id);
    }
  }
}

export async function savePendingEscrowCode(params: {
  recipientId: string;
  codeText: string | null;
  qrImage: string | null;
  submittedAt: string;
}): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET pickup_code_text = $1,
           pickup_qr_image = COALESCE($2, pickup_qr_image),
           wave_code_submitted_at = $3,
           fresh_code_requested_at = NULL,
           gift_status = CASE
             WHEN gift_status = 'ordered' AND reordered_at IS NOT NULL AND pvz_arrived_at IS NULL THEN gift_status
             WHEN gift_status IN ('pending', 'ordered', 'arrived_pvz') THEN 'pickup_day_chosen'
             ELSE gift_status
           END
       WHERE id = $4`,
      [params.codeText, params.qrImage, params.submittedAt, params.recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET pickup_code_text = ?,
             pickup_qr_image = COALESCE(?, pickup_qr_image),
             wave_code_submitted_at = ?,
             fresh_code_requested_at = NULL,
             gift_status = CASE
               WHEN gift_status = 'ordered' AND reordered_at IS NOT NULL AND pvz_arrived_at IS NULL THEN gift_status
               WHEN gift_status IN ('pending', 'ordered', 'arrived_pvz') THEN 'pickup_day_chosen'
               ELSE gift_status
             END
         WHERE id = ?`,
      )
      .run(params.codeText, params.qrImage, params.submittedAt, params.recipientId);
  }
}

export async function unlockWaveMembers(params: {
  memberIds: string[];
  unlockedAt: string;
}): Promise<void> {
  if (params.memberIds.length === 0) return;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET wave_unlocked_at = COALESCE(wave_unlocked_at, $1),
           code_sent_at = CASE WHEN gift_status = 'picked_up' THEN code_sent_at ELSE $1 END,
           gift_status = CASE WHEN gift_status = 'picked_up' THEN 'picked_up' ELSE 'code_sent' END,
           fresh_code_requested_at = NULL
       WHERE id = ANY($2)`,
      [params.unlockedAt, params.memberIds],
    );
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET wave_unlocked_at = COALESCE(wave_unlocked_at, ?),
           code_sent_at = CASE WHEN gift_status = 'picked_up' THEN code_sent_at ELSE ? END,
           gift_status = CASE WHEN gift_status = 'picked_up' THEN 'picked_up' ELSE 'code_sent' END,
           fresh_code_requested_at = NULL
       WHERE id = ?`,
    );
    for (const id of params.memberIds) {
      stmt.run(params.unlockedAt, params.unlockedAt, id);
    }
  }
}

export async function resetWaveEscrowForTomorrow(params: {
  memberIds: string[];
  newTargetDate: string;
  newDayLabel: string;
}): Promise<void> {
  if (params.memberIds.length === 0) return;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET pickup_code_text = NULL,
           pickup_qr_image = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           code_sent_at = NULL,
           fresh_code_requested_at = NULL,
           wave_agreed_date = $1,
           pickup_target_date = $1,
           pickup_day_label = $2,
           santa_reminded_day = NULL,
           gift_status = CASE
             WHEN gift_status = 'picked_up' THEN 'picked_up'
             WHEN gift_status IN ('pending', 'ordered') AND reordered_at IS NOT NULL AND pvz_arrived_at IS NULL THEN gift_status
             ELSE 'pickup_day_chosen'
           END
       WHERE id = ANY($3)`,
      [params.newTargetDate, params.newDayLabel, params.memberIds],
    );
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET pickup_code_text = NULL,
           pickup_qr_image = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           code_sent_at = NULL,
           fresh_code_requested_at = NULL,
           wave_agreed_date = ?,
           pickup_target_date = ?,
           pickup_day_label = ?,
           santa_reminded_day = NULL,
           gift_status = CASE
             WHEN gift_status = 'picked_up' THEN 'picked_up'
             WHEN gift_status IN ('pending', 'ordered') AND reordered_at IS NOT NULL AND pvz_arrived_at IS NULL THEN gift_status
             ELSE 'pickup_day_chosen'
           END
       WHERE id = ?`,
    );
    for (const id of params.memberIds) {
      stmt.run(params.newTargetDate, params.newTargetDate, params.newDayLabel, id);
    }
  }
}

export async function clearWaveEscrowOnly(waveGroupId: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET pickup_code_text = NULL,
           pickup_qr_image = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           code_sent_at = NULL,
           fresh_code_requested_at = NULL,
           gift_status = CASE WHEN gift_status IN ('code_sent') THEN 'pickup_day_chosen' ELSE gift_status END
       WHERE wave_group_id = $1 AND is_excluded = 0`,
      [waveGroupId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET pickup_code_text = NULL,
             pickup_qr_image = NULL,
             wave_code_submitted_at = NULL,
             wave_unlocked_at = NULL,
             code_sent_at = NULL,
             fresh_code_requested_at = NULL,
             gift_status = CASE WHEN gift_status IN ('code_sent') THEN 'pickup_day_chosen' ELSE gift_status END
         WHERE wave_group_id = ? AND is_excluded = 0`,
      )
      .run(waveGroupId);
  }
}

export async function markFreshCodeRequested(
  recipientId: string,
  requestedAt: string,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'pickup_day_chosen',
           fresh_code_requested_at = $1,
           wave_code_submitted_at = NULL,
           code_sent_at = NULL,
           pickup_code_text = NULL,
           pickup_qr_image = NULL
       WHERE id = $2`,
      [requestedAt, recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'pickup_day_chosen',
             fresh_code_requested_at = ?,
             wave_code_submitted_at = NULL,
             code_sent_at = NULL,
             pickup_code_text = NULL,
             pickup_qr_image = NULL
         WHERE id = ?`,
      )
      .run(requestedAt, recipientId);
  }
}

export async function wipeExpiredCodesAtNight(recipientIds: string[]): Promise<void> {
  if (recipientIds.length === 0) return;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'pickup_day_chosen',
           pickup_code_text = NULL,
           pickup_qr_image = NULL,
           wave_code_submitted_at = NULL,
           code_sent_at = NULL
       WHERE id = ANY($1::text[])
         AND gift_status = 'code_sent'`,
      [recipientIds],
    );
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET gift_status = 'pickup_day_chosen',
           pickup_code_text = NULL,
           pickup_qr_image = NULL,
           wave_code_submitted_at = NULL,
           code_sent_at = NULL
       WHERE id = ?
         AND gift_status = 'code_sent'`,
    );
    for (const id of recipientIds) {
      stmt.run(id);
    }
  }
}

export async function wipeStalePendingEscrowCode(params: {
  recipientId: string;
  advanceToDate?: string | null;
  advanceToLabel?: string | null;
}): Promise<void> {
  const shouldAdvance = Boolean(params.advanceToDate && params.advanceToLabel);
  if (DB_ENGINE === 'postgres') {
    if (shouldAdvance) {
      await getPg().query(
        `UPDATE participants
         SET pickup_code_text = NULL,
             pickup_qr_image = NULL,
             wave_code_submitted_at = NULL,
             code_sent_at = NULL,
             wave_agreed_date = $1,
             pickup_target_date = $1,
             pickup_day_label = $2,
             santa_reminded_day = NULL
         WHERE id = $3`,
        [params.advanceToDate, params.advanceToLabel, params.recipientId],
      );
    } else {
      await getPg().query(
        `UPDATE participants
         SET pickup_code_text = NULL,
             pickup_qr_image = NULL,
             wave_code_submitted_at = NULL,
             code_sent_at = NULL,
             santa_reminded_day = NULL
         WHERE id = $1`,
        [params.recipientId],
      );
    }
  } else {
    if (shouldAdvance) {
      getSqlite()
        .prepare(
          `UPDATE participants
           SET pickup_code_text = NULL,
               pickup_qr_image = NULL,
               wave_code_submitted_at = NULL,
               code_sent_at = NULL,
               wave_agreed_date = ?,
               pickup_target_date = ?,
               pickup_day_label = ?,
               santa_reminded_day = NULL
           WHERE id = ?`,
        )
        .run(params.advanceToDate!, params.advanceToDate!, params.advanceToLabel!, params.recipientId);
    } else {
      getSqlite()
        .prepare(
          `UPDATE participants
           SET pickup_code_text = NULL,
               pickup_qr_image = NULL,
               wave_code_submitted_at = NULL,
               code_sent_at = NULL,
               santa_reminded_day = NULL
           WHERE id = ?`,
        )
        .run(params.recipientId);
    }
  }
}

export async function resetNightUnlockedWaveToToday(params: {
  memberIds: string[];
  todayIso: string;
  todayLabel: string;
}): Promise<void> {
  if (params.memberIds.length === 0) return;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET pickup_code_text = NULL,
           pickup_qr_image = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           code_sent_at = NULL,
           fresh_code_requested_at = NULL,
           wave_agreed_date = $1,
           pickup_target_date = $1,
           pickup_day_label = $2,
           santa_reminded_day = NULL,
           gift_status = CASE
             WHEN gift_status = 'picked_up' THEN 'picked_up'
             WHEN gift_status IN ('pending', 'ordered') AND reordered_at IS NOT NULL AND pvz_arrived_at IS NULL THEN gift_status
             ELSE 'pickup_day_chosen'
           END
       WHERE id = ANY($3)`,
      [params.todayIso, params.todayLabel, params.memberIds],
    );
  } else {
    const stmt = getSqlite().prepare(
      `UPDATE participants
       SET pickup_code_text = NULL,
           pickup_qr_image = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           code_sent_at = NULL,
           fresh_code_requested_at = NULL,
           wave_agreed_date = ?,
           pickup_target_date = ?,
           pickup_day_label = ?,
           santa_reminded_day = NULL,
           gift_status = CASE
             WHEN gift_status = 'picked_up' THEN 'picked_up'
             WHEN gift_status IN ('pending', 'ordered') AND reordered_at IS NOT NULL AND pvz_arrived_at IS NULL THEN gift_status
             ELSE 'pickup_day_chosen'
           END
       WHERE id = ?`,
    );
    for (const id of params.memberIds) {
      stmt.run(params.todayIso, params.todayIso, params.todayLabel, id);
    }
  }
}

export async function clearFreshCodeRequestedAndSave(params: {
  recipientId: string;
  codeText: string | null;
  qrImage: string | null;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'code_sent',
           pickup_code_text = $1,
           pickup_qr_image = COALESCE($2, pickup_qr_image),
           wave_code_submitted_at = $3,
           wave_unlocked_at = COALESCE(wave_unlocked_at, $3),
           code_sent_at = $3,
           fresh_code_requested_at = NULL,
           issue_note = NULL
       WHERE id = $4`,
      [params.codeText, params.qrImage, nowIso, params.recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'code_sent',
             pickup_code_text = ?,
             pickup_qr_image = COALESCE(?, pickup_qr_image),
             wave_code_submitted_at = ?,
             wave_unlocked_at = COALESCE(wave_unlocked_at, ?),
             code_sent_at = ?,
             fresh_code_requested_at = NULL,
             issue_note = NULL
         WHERE id = ?`,
      )
      .run(params.codeText, params.qrImage, nowIso, nowIso, nowIso, params.recipientId);
  }
}

export async function appendWaveRemindedToken(
  participantId: string,
  token: string,
): Promise<void> {
  const row = await getParticipantRowById(participantId);
  if (!row) return;
  const existing = (row.wave_reminded_mask || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (existing.includes(token)) return;
  existing.push(token);
  const nextMask = existing.slice(-40).join(',');
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET wave_reminded_mask = $1 WHERE id = $2', [
      nextMask,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET wave_reminded_mask = ? WHERE id = ?')
      .run(nextMask, participantId);
  }
}

export async function setWaveGroupDatesAdmin(params: {
  waveGroupId: string;
  targetDate: string;
  dayLabel: string;
}): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET wave_agreed_date = $1,
           pickup_target_date = $1,
           pickup_day_label = $2,
           wave_vote = COALESCE(wave_vote, 'day1'),
           gift_status = CASE WHEN gift_status IN ('arrived_pvz', 'pickup_day_chosen') THEN 'pickup_day_chosen' ELSE gift_status END,
           santa_reminded_day = NULL
       WHERE wave_group_id = $3 AND is_excluded = 0`,
      [params.targetDate, params.dayLabel, params.waveGroupId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET wave_agreed_date = ?,
             pickup_target_date = ?,
             pickup_day_label = ?,
             wave_vote = COALESCE(wave_vote, 'day1'),
             gift_status = CASE WHEN gift_status IN ('arrived_pvz', 'pickup_day_chosen') THEN 'pickup_day_chosen' ELSE gift_status END,
             santa_reminded_day = NULL
         WHERE wave_group_id = ? AND is_excluded = 0`,
      )
      .run(params.targetDate, params.targetDate, params.dayLabel, params.waveGroupId);
  }
}

export async function bindParticipantChats(params: {
  id: string;
  telegramChatId?: string | null;
  telegramUsername?: string | null;
  maxChatId?: string | null;
  maxDisplayName?: string | null;
}): Promise<void> {
  if (params.telegramChatId !== undefined) {
    if (DB_ENGINE === 'postgres') {
      await getPg().query(
        `UPDATE participants
         SET telegram_chat_id = $1,
             telegram_username = COALESCE($2, telegram_username),
             preferred_messenger = CASE WHEN $1 IS NOT NULL THEN 'telegram' ELSE preferred_messenger END
         WHERE id = $3`,
        [params.telegramChatId, params.telegramUsername ?? null, params.id],
      );
    } else {
      getSqlite()
        .prepare(
          `UPDATE participants
           SET telegram_chat_id = ?,
               telegram_username = COALESCE(?, telegram_username),
               preferred_messenger = CASE WHEN ? IS NOT NULL THEN 'telegram' ELSE preferred_messenger END
           WHERE id = ?`,
        )
        .run(params.telegramChatId, params.telegramUsername ?? null, params.telegramChatId, params.id);
    }
  }
  if (params.maxChatId !== undefined) {
    if (DB_ENGINE === 'postgres') {
      await getPg().query(
        `UPDATE participants
         SET max_chat_id = $1,
             max_display_name = COALESCE($2, max_display_name)
         WHERE id = $3`,
        [params.maxChatId, params.maxDisplayName ?? null, params.id],
      );
    } else {
      getSqlite()
        .prepare(
          `UPDATE participants
           SET max_chat_id = ?,
               max_display_name = COALESCE(?, max_display_name)
           WHERE id = ?`,
        )
        .run(params.maxChatId, params.maxDisplayName ?? null, params.id);
    }
  }
}

export async function setParticipantBotBlocked(
  id: string,
  channel: MessengerChannel,
  reason: string,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const cleanReason = reason.trim().slice(0, 180);
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET bot_blocked_at = COALESCE(bot_blocked_at, $1),
           bot_blocked_channel = $2,
           bot_blocked_reason = $3
       WHERE id = $4`,
      [nowIso, channel, cleanReason, id],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET bot_blocked_at = COALESCE(bot_blocked_at, ?),
             bot_blocked_channel = ?,
             bot_blocked_reason = ?
         WHERE id = ?`,
      )
      .run(nowIso, channel, cleanReason, id);
  }
}

export async function clearParticipantBotBlocked(id: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET bot_blocked_at = NULL,
           bot_blocked_channel = NULL,
           bot_blocked_reason = NULL
       WHERE id = $1 AND bot_blocked_at IS NOT NULL`,
      [id],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET bot_blocked_at = NULL,
             bot_blocked_channel = NULL,
             bot_blocked_reason = NULL
         WHERE id = ? AND bot_blocked_at IS NOT NULL`,
      )
      .run(id);
  }
}

export async function setParticipantEmergencyPhone(
  id: string,
  phone: string | null,
): Promise<void> {
  const clean = phone ? phone.trim().slice(0, 32) : null;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(`UPDATE participants SET emergency_phone = $1 WHERE id = $2`, [clean, id]);
  } else {
    getSqlite().prepare(`UPDATE participants SET emergency_phone = ? WHERE id = ?`).run(clean, id);
  }
}

export async function applyGiftReorder(params: {
  recipientId: string;
  marketplace: MarketplaceType;
  pvzAddress: string;
  etaLabel: string;
  etaEndDate?: string | null;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = await getParticipantRowById(params.recipientId);
  const keptMask = (existing?.wave_reminded_mask || '')
    .split(',')
    .map((t) => t.trim())
    .filter(
      (t) =>
        t &&
        !t.startsWith('pickup_confirm_') &&
        !t.startsWith('pickup_santa_check:') &&
        !t.startsWith('santa_nudge_in_pvz:') &&
        !t.startsWith('pvz_warn5:') &&
        !t.startsWith('pvz_rescue2:') &&
        !t.startsWith('pledge_safety_release:') &&
        !t.startsWith('reorder_eta_nudge:'),
    )
    .join(',');

  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `UPDATE participants
       SET gift_status = 'ordered',
           order_marketplace = $1,
           order_pvz_address = $2,
           order_eta_label = $3,
           ordered_at = $4,
           reordered_at = $4,
           pvz_arrived_at = NULL,
           pvz_storage_deadline_date = NULL,
           pvz_storage_deadline_source = NULL,
           pickup_target_date = NULL,
           pickup_day_label = NULL,
           pickup_code_text = NULL,
           pickup_qr_image = NULL,
           code_sent_at = NULL,
           wave_code_submitted_at = NULL,
           wave_unlocked_at = NULL,
           fresh_code_requested_at = NULL,
           santa_reminded_day = NULL,
           issue_note = NULL,
           wave_reminded_mask = $5
       WHERE id = $6`,
      [params.marketplace, params.pvzAddress, params.etaLabel, nowIso, keptMask || null, params.recipientId],
    );
  } else {
    getSqlite()
      .prepare(
        `UPDATE participants
         SET gift_status = 'ordered',
             order_marketplace = ?,
             order_pvz_address = ?,
             order_eta_label = ?,
             ordered_at = ?,
             reordered_at = ?,
             pvz_arrived_at = NULL,
             pvz_storage_deadline_date = NULL,
             pvz_storage_deadline_source = NULL,
             pickup_target_date = NULL,
             pickup_day_label = NULL,
             pickup_code_text = NULL,
             pickup_qr_image = NULL,
             code_sent_at = NULL,
             wave_code_submitted_at = NULL,
             wave_unlocked_at = NULL,
             fresh_code_requested_at = NULL,
             santa_reminded_day = NULL,
             issue_note = NULL,
             wave_reminded_mask = ?
         WHERE id = ?`,
      )
      .run(
        params.marketplace,
        params.pvzAddress,
        params.etaLabel,
        nowIso,
        nowIso,
        keptMask || null,
        params.recipientId,
      );
  }
}

export async function wipeTestParticipants(): Promise<number> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('DELETE FROM participants WHERE is_test = 1 RETURNING id');
    return res.rowCount || 0;
  }
  const sdb = getSqlite();
  const cntRow = sdb
    .prepare('SELECT COUNT(*) as cnt FROM participants WHERE is_test = 1')
    .get() as { cnt: number };
  sdb.prepare('DELETE FROM participants WHERE is_test = 1').run();
  return Number(cntRow?.cnt || 0);
}

export async function getTestNotifications(limit = 60): Promise<
  Array<{
    id: string;
    participantId: string;
    participantNick: string;
    channel: MessengerChannel;
    title: string;
    body: string;
    deliveryStatus: string;
    createdAt: string;
  }>
> {
  const safeLimit = Math.max(1, Math.min(200, Math.round(limit)));
  let rows: Array<{
    id: string;
    participant_id: string;
    nick: string;
    channel: string;
    title: string;
    body: string;
    delivery_status: string;
    created_at: string;
  }>;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      `SELECT n.id, n.participant_id, p.nick, n.channel, n.title, n.body, n.delivery_status, n.created_at
       FROM notifications n
       INNER JOIN participants p ON p.id = n.participant_id
       WHERE p.is_test = 1
       ORDER BY n.created_at DESC
       LIMIT $1`,
      [safeLimit],
    );
    rows = res.rows;
  } else {
    rows = getSqlite()
      .prepare(
        `SELECT n.id, n.participant_id, p.nick, n.channel, n.title, n.body, n.delivery_status, n.created_at
         FROM notifications n
         INNER JOIN participants p ON p.id = n.participant_id
         WHERE p.is_test = 1
         ORDER BY n.created_at DESC
         LIMIT ?`,
      )
      .all(safeLimit) as typeof rows;
  }
  return rows.map((r) => ({
    id: r.id,
    participantId: r.participant_id,
    participantNick: r.nick,
    channel: r.channel === 'max' ? 'max' : 'telegram',
    title: r.title,
    body: r.body,
    deliveryStatus: r.delivery_status,
    createdAt: r.created_at,
  }));
}

export async function setOrderedAtForTest(
  participantId: string,
  orderedAtIso: string,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET ordered_at = $1 WHERE id = $2', [
      orderedAtIso,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET ordered_at = ? WHERE id = ?')
      .run(orderedAtIso, participantId);
  }
}

export async function setWaveVoteStartedAtForTest(
  participantId: string,
  startedAtIso: string,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET wave_vote_started_at = $1 WHERE id = $2', [
      startedAtIso,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET wave_vote_started_at = ? WHERE id = ?')
      .run(startedAtIso, participantId);
  }
}

export async function setFreshCodeRequestedAtForTest(
  participantId: string,
  requestedAtIso: string,
): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE participants SET fresh_code_requested_at = $1 WHERE id = $2', [
      requestedAtIso,
      participantId,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE participants SET fresh_code_requested_at = ? WHERE id = ?')
      .run(requestedAtIso, participantId);
  }
}

export interface LinkedBotUser {
  id: string;
  nick: string;
  pin_code: string;
  district: DistrictId;
  building: number;
}

export async function updateParticipantMessengerProfile(
  id: string,
  patch: { telegramUsername?: string | null; maxDisplayName?: string | null },
): Promise<void> {
  const tgUsername =
    patch.telegramUsername !== undefined
      ? patch.telegramUsername?.trim().replace(/^@/, '') || null
      : undefined;
  const maxName =
    patch.maxDisplayName !== undefined ? patch.maxDisplayName?.trim() || null : undefined;

  if (tgUsername !== undefined) {
    if (DB_ENGINE === 'postgres') {
      await getPg().query('UPDATE participants SET telegram_username = $1 WHERE id = $2', [
        tgUsername,
        id,
      ]);
    } else {
      getSqlite()
        .prepare('UPDATE participants SET telegram_username = ? WHERE id = ?')
        .run(tgUsername, id);
    }
  }
  if (maxName !== undefined) {
    if (DB_ENGINE === 'postgres') {
      await getPg().query('UPDATE participants SET max_display_name = $1 WHERE id = $2', [
        maxName,
        id,
      ]);
    } else {
      getSqlite()
        .prepare('UPDATE participants SET max_display_name = ? WHERE id = ?')
        .run(maxName, id);
    }
  }
}

export async function linkTelegramByToken(
  token: string,
  chatId: string,
  telegramUsername?: string | null,
): Promise<LinkedBotUser | null> {
  const cleanUser = telegramUsername ? telegramUsername.trim().replace(/^@/, '') || null : null;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      "UPDATE participants SET telegram_chat_id = $1, preferred_messenger = 'telegram', telegram_username = COALESCE($3, telegram_username) WHERE telegram_link_token = $2 RETURNING id, nick, pin_code, district, building",
      [chatId, token, cleanUser],
    );
    const r = res.rows[0] as
      | { id: string; nick: string; pin_code: string; district: string | null; building: number }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      nick: r.nick,
      pin_code: r.pin_code,
      building: Number(r.building),
      district: normalizeDistrictId(r.district, Number(r.building)),
    };
  }
  const sdb = getSqlite();
  const row = sdb
    .prepare('SELECT id, nick, pin_code, district, building FROM participants WHERE telegram_link_token = ?')
    .get(token) as
    | { id: string; nick: string; pin_code: string; district: string | null; building: number }
    | undefined;
  if (!row) return null;
  sdb
    .prepare(
      "UPDATE participants SET telegram_chat_id = ?, preferred_messenger = 'telegram', telegram_username = COALESCE(?, telegram_username) WHERE id = ?",
    )
    .run(chatId, cleanUser, row.id);
  return {
    id: row.id,
    nick: row.nick,
    pin_code: row.pin_code,
    building: Number(row.building),
    district: normalizeDistrictId(row.district, Number(row.building)),
  };
}

export async function linkTelegramByNick(
  nick: string,
  chatId: string,
  telegramUsername?: string | null,
): Promise<LinkedBotUser | null> {
  const cleanUser = telegramUsername ? telegramUsername.trim().replace(/^@/, '') || null : null;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      "UPDATE participants SET telegram_chat_id = $1, preferred_messenger = 'telegram', telegram_username = COALESCE($3, telegram_username) WHERE LOWER(nick) = LOWER($2) RETURNING id, nick, pin_code, district, building",
      [chatId, nick, cleanUser],
    );
    const r = res.rows[0] as
      | { id: string; nick: string; pin_code: string; district: string | null; building: number }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      nick: r.nick,
      pin_code: r.pin_code,
      building: Number(r.building),
      district: normalizeDistrictId(r.district, Number(r.building)),
    };
  }
  const sdb = getSqlite();
  const row = sdb
    .prepare('SELECT id, nick, pin_code, district, building FROM participants WHERE nick = ? COLLATE NOCASE')
    .get(nick) as
    | { id: string; nick: string; pin_code: string; district: string | null; building: number }
    | undefined;
  if (!row) return null;
  sdb
    .prepare(
      "UPDATE participants SET telegram_chat_id = ?, preferred_messenger = 'telegram', telegram_username = COALESCE(?, telegram_username) WHERE id = ?",
    )
    .run(chatId, cleanUser, row.id);
  return {
    id: row.id,
    nick: row.nick,
    pin_code: row.pin_code,
    building: Number(row.building),
    district: normalizeDistrictId(row.district, Number(row.building)),
  };
}

export async function linkMaxByToken(
  token: string,
  chatId: string,
  maxDisplayName?: string | null,
): Promise<LinkedBotUser | null> {
  const cleanMaxName = maxDisplayName?.trim() || null;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      "UPDATE participants SET max_chat_id = $1, preferred_messenger = 'max', max_display_name = COALESCE($3, max_display_name) WHERE telegram_link_token = $2 RETURNING id, nick, pin_code, district, building",
      [chatId, token, cleanMaxName],
    );
    const r = res.rows[0] as
      | { id: string; nick: string; pin_code: string; district: string | null; building: number }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      nick: r.nick,
      pin_code: r.pin_code,
      building: Number(r.building),
      district: normalizeDistrictId(r.district, Number(r.building)),
    };
  }
  const sdb = getSqlite();
  const row = sdb
    .prepare('SELECT id, nick, pin_code, district, building FROM participants WHERE telegram_link_token = ?')
    .get(token) as
    | { id: string; nick: string; pin_code: string; district: string | null; building: number }
    | undefined;
  if (!row) return null;
  sdb
    .prepare(
      "UPDATE participants SET max_chat_id = ?, preferred_messenger = 'max', max_display_name = COALESCE(?, max_display_name) WHERE id = ?",
    )
    .run(chatId, cleanMaxName, row.id);
  return {
    id: row.id,
    nick: row.nick,
    pin_code: row.pin_code,
    building: Number(row.building),
    district: normalizeDistrictId(row.district, Number(row.building)),
  };
}

export async function linkMaxByNick(
  nick: string,
  chatId: string,
  maxDisplayName?: string | null,
): Promise<LinkedBotUser | null> {
  const cleanMaxName = maxDisplayName?.trim() || null;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      "UPDATE participants SET max_chat_id = $1, preferred_messenger = 'max', max_display_name = COALESCE($3, max_display_name) WHERE LOWER(nick) = LOWER($2) RETURNING id, nick, pin_code, district, building",
      [chatId, nick, cleanMaxName],
    );
    const r = res.rows[0] as
      | { id: string; nick: string; pin_code: string; district: string | null; building: number }
      | undefined;
    if (!r) return null;
    return {
      id: r.id,
      nick: r.nick,
      pin_code: r.pin_code,
      building: Number(r.building),
      district: normalizeDistrictId(r.district, Number(r.building)),
    };
  }
  const sdb = getSqlite();
  const row = sdb
    .prepare('SELECT id, nick, pin_code, district, building FROM participants WHERE nick = ? COLLATE NOCASE')
    .get(nick) as
    | { id: string; nick: string; pin_code: string; district: string | null; building: number }
    | undefined;
  if (!row) return null;
  sdb
    .prepare(
      "UPDATE participants SET max_chat_id = ?, preferred_messenger = 'max', max_display_name = COALESCE(?, max_display_name) WHERE id = ?",
    )
    .run(chatId, cleanMaxName, row.id);
  return {
    id: row.id,
    nick: row.nick,
    pin_code: row.pin_code,
    building: Number(row.building),
    district: normalizeDistrictId(row.district, Number(row.building)),
  };
}

export async function wipeDistrictData(district: DistrictId): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('DELETE FROM participants WHERE district = $1', [district]);
  } else {
    getSqlite().prepare('DELETE FROM participants WHERE district = ?').run(district);
  }
}

export async function wipeAllData(): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('DELETE FROM push_subscriptions; DELETE FROM notifications; DELETE FROM broadcasts; DELETE FROM participants;');
  } else {
    getSqlite().exec('DELETE FROM push_subscriptions; DELETE FROM notifications; DELETE FROM broadcasts; DELETE FROM participants;');
  }
}

export async function seedDemoParticipants(): Promise<void> {
  let count = 0;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT COUNT(*)::int as cnt FROM participants');
    count = Number(res.rows[0]?.cnt || 0);
  } else {
    count = (
      getSqlite().prepare('SELECT COUNT(*) as cnt FROM participants').get() as { cnt: number }
    ).cnt;
  }
  if (count > 0) return;

  await insertDemoDataset();
}

export async function resetToDemoDataset(): Promise<void> {
  await wipeAllData();
  await saveSettings(defaultSettings());
  await insertDemoDataset();
}

async function insertDemoDataset(): Promise<void> {
  const now = new Date('2026-11-28T10:00:00Z').toISOString();
  for (const item of DEMO_LIST) {
    await insertParticipant({
      id: item.id,
      nick: item.nick,
      building: item.building,
      entrance: item.entrance,
      interests: item.interests,
      wishes: item.wishes,
      isReserveSanta: item.isReserveSanta,
      preferredMessenger: item.preferred,
      pinCode: item.pin,
      linkToken: `snt_${item.id.replace(/[^a-z0-9]/gi, '')}`,
      registeredAt: now,
      isDemo: true,
    });
  }
}

export async function createNotificationRecord(params: {
  participantId: string;
  channel: 'telegram' | 'max';
  title: string;
  body: string;
  deliveryStatus: 'sent' | 'failed' | 'unlinked';
}): Promise<void> {
  const id = `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `INSERT INTO notifications (id, participant_id, channel, title, body, delivery_status, is_read, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 0, $7)`,
      [id, params.participantId, params.channel, params.title, params.body, params.deliveryStatus, now],
    );
  } else {
    getSqlite()
      .prepare(
        `INSERT INTO notifications (id, participant_id, channel, title, body, delivery_status, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        id,
        params.participantId,
        params.channel,
        params.title,
        params.body,
        params.deliveryStatus,
        now,
      );
  }
}

export async function insertBroadcast(params: {
  id: string;
  audience: BroadcastAudience;
  templateTitle: string;
  message: string;
  recipientCount: number;
  telegramSentCount: number;
  maxSentCount: number;
  sentAt: string;
}): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `INSERT INTO broadcasts (id, audience, template_title, message, recipient_count, telegram_sent_count, max_sent_count, sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        params.id,
        params.audience,
        params.templateTitle,
        params.message,
        params.recipientCount,
        params.telegramSentCount,
        params.maxSentCount,
        params.sentAt,
      ],
    );
  } else {
    getSqlite()
      .prepare(
        `INSERT INTO broadcasts (id, audience, template_title, message, recipient_count, telegram_sent_count, max_sent_count, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.id,
        params.audience,
        params.templateTitle,
        params.message,
        params.recipientCount,
        params.telegramSentCount,
        params.maxSentCount,
        params.sentAt,
      );
  }
}

export async function getBroadcasts(): Promise<BroadcastLog[]> {
  let rows: Array<{
    id: string;
    audience: string;
    template_title: string;
    message: string;
    recipient_count: number;
    telegram_sent_count: number;
    max_sent_count: number;
    sent_at: string;
  }>;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT * FROM broadcasts ORDER BY sent_at DESC LIMIT 50');
    rows = res.rows;
  } else {
    rows = getSqlite()
      .prepare('SELECT * FROM broadcasts ORDER BY sent_at DESC LIMIT 50')
      .all() as typeof rows;
  }

  return rows.map((r) => ({
    id: r.id,
    audience: r.audience as BroadcastAudience,
    templateTitle: r.template_title,
    message: r.message,
    recipientCount: Number(r.recipient_count),
    telegramSentCount: Number(r.telegram_sent_count),
    maxSentCount: Number(r.max_sent_count || 0),
    sentAt: r.sent_at,
  }));
}

export async function getNotificationsCount(): Promise<number> {
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      "SELECT COUNT(*)::int as cnt FROM notifications WHERE delivery_status = 'sent'",
    );
    return Number(res.rows[0]?.cnt || 0);
  }
  const row = getSqlite()
    .prepare("SELECT COUNT(*) as cnt FROM notifications WHERE delivery_status = 'sent'")
    .get() as { cnt: number };
  return row.cnt;
}

export async function getNotificationsForParticipant(participantId: string): Promise<
  Array<{
    id: string;
    channel: MessengerChannel;
    title: string;
    body: string;
    createdAt: string;
  }>
> {
  let rows: Array<{
    id: string;
    channel: string;
    title: string;
    body: string;
    created_at: string;
  }>;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT id, channel, title, body, created_at FROM notifications WHERE participant_id = $1 ORDER BY created_at DESC LIMIT 20',
      [participantId],
    );
    rows = res.rows;
  } else {
    rows = getSqlite()
      .prepare(
        'SELECT id, channel, title, body, created_at FROM notifications WHERE participant_id = ? ORDER BY created_at DESC LIMIT 20',
      )
      .all(participantId) as typeof rows;
  }

  return rows.map((r) => ({
    id: r.id,
    channel: r.channel === 'max' ? 'max' : 'telegram',
    title: r.title,
    body: r.body,
    createdAt: r.created_at,
  }));
}

export function createPinCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export function createLinkToken(): string {
  return `snt_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

interface AffiliateOfferRow {
  id: string;
  title: string;
  marketplace: string;
  price_rub: number;
  rating: number;
  reviews_count: number;
  delivery_days_max: number;
  delivery_label: string;
  keywords: string;
  allergen_tags: string;
  affiliate_url: string;
  is_universal: number | boolean;
  is_active: number | boolean;
  click_count: number;
  legal_text: string | null;
  image_url: string | null;
  source_provider: string | null;
  commission_label: string | null;
  price_source?: string | null;
  delivery_source?: string | null;
  created_at: string;
  updated_at: string;
}

function normalizeOfferMetaSource(raw: unknown, fallback: OfferMetaSource = 'default'): OfferMetaSource {
  if (raw === 'manual' || raw === 'fetched' || raw === 'parsed' || raw === 'default') {
    return raw;
  }
  return fallback;
}

function mapAffiliateOffer(row: AffiliateOfferRow): AffiliateOffer {
  const mp: MarketplaceType = row.marketplace === 'wb' ? 'wb' : 'ozon';
  const priceRub = Number(row.price_rub);
  const defaultPriceSrc: OfferMetaSource = priceRub !== 900 ? 'parsed' : 'default';
  return {
    id: row.id,
    title: row.title,
    marketplace: mp,
    priceRub,
    priceSource: normalizeOfferMetaSource(row.price_source, defaultPriceSrc),
    rating: Number(Number(row.rating).toFixed(1)),
    reviewsCount: Number(row.reviews_count),
    deliveryDaysMax: Number(row.delivery_days_max),
    deliveryLabel: row.delivery_label,
    deliverySource: normalizeOfferMetaSource(row.delivery_source, 'default'),
    keywords: row.keywords,
    allergenTags: row.allergen_tags,
    affiliateUrl: row.affiliate_url,
    isUniversal: Boolean(row.is_universal),
    isActive: Boolean(row.is_active),
    clickCount: Number(row.click_count || 0),
    legalText: row.legal_text?.trim() || '',
    imageUrl: row.image_url?.trim() || '',
    sourceProvider: 'manual',
    commissionLabel: row.commission_label?.trim() || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getAllAffiliateOffers(): Promise<AffiliateOffer[]> {
  let rows: AffiliateOfferRow[];
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT * FROM affiliate_offers ORDER BY created_at DESC');
    rows = res.rows as AffiliateOfferRow[];
  } else {
    rows = getSqlite()
      .prepare('SELECT * FROM affiliate_offers ORDER BY created_at DESC')
      .all() as unknown as AffiliateOfferRow[];
  }
  return rows.map(mapAffiliateOffer);
}

export async function getActiveAffiliateOffers(): Promise<AffiliateOffer[]> {
  let rows: AffiliateOfferRow[];
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT * FROM affiliate_offers WHERE is_active = 1 ORDER BY rating DESC, reviews_count DESC',
    );
    rows = res.rows as AffiliateOfferRow[];
  } else {
    rows = getSqlite()
      .prepare(
        'SELECT * FROM affiliate_offers WHERE is_active = 1 ORDER BY rating DESC, reviews_count DESC',
      )
      .all() as unknown as AffiliateOfferRow[];
  }
  return rows.map(mapAffiliateOffer);
}

export async function getAffiliateOfferById(id: string): Promise<AffiliateOffer | undefined> {
  const cleanId = id.trim();
  if (!cleanId) return undefined;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT * FROM affiliate_offers WHERE id = $1 LIMIT 1', [cleanId]);
    const row = res.rows[0] as AffiliateOfferRow | undefined;
    return row ? mapAffiliateOffer(row) : undefined;
  }
  const row = getSqlite()
    .prepare('SELECT * FROM affiliate_offers WHERE id = ? LIMIT 1')
    .get(cleanId) as unknown as AffiliateOfferRow | undefined;
  return row ? mapAffiliateOffer(row) : undefined;
}

export async function upsertAffiliateOffer(input: {
  id?: string;
  title: string;
  marketplace: MarketplaceType;
  priceRub: number;
  priceSource?: OfferMetaSource;
  rating: number;
  reviewsCount: number;
  deliveryDaysMax: number;
  deliveryLabel: string;
  deliverySource?: OfferMetaSource;
  keywords: string;
  allergenTags: string;
  affiliateUrl: string;
  isUniversal: boolean;
  isActive: boolean;
  legalText?: string;
  imageUrl?: string;
  sourceProvider?: 'manual';
  commissionLabel?: string;
}): Promise<AffiliateOffer> {
  const now = new Date().toISOString();
  const id = input.id?.trim() || `off-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const marketplace: MarketplaceType = input.marketplace === 'wb' ? 'wb' : 'ozon';
  const priceRub = Math.max(100, Math.min(20000, Math.round(Number(input.priceRub) || 900)));
  const priceSource: OfferMetaSource = input.priceSource ?? (priceRub !== 900 ? 'parsed' : 'default');
  const rating = Math.max(1, Math.min(5, Math.round((Number(input.rating) || 4.8) * 10) / 10));
  const reviewsCount = Math.max(0, Math.round(Number(input.reviewsCount) || 0));
  const deliveryDaysMax = Math.max(1, Math.min(30, Math.round(Number(input.deliveryDaysMax) || 4)));
  const deliveryLabel = input.deliveryLabel.trim().slice(0, 60) || `до ${deliveryDaysMax} дн.`;
  const deliverySource: OfferMetaSource = input.deliverySource ?? 'default';
  const title = input.title.trim().slice(0, 140);
  const keywords = input.keywords.trim().slice(0, 400);
  const allergenTags = input.allergenTags.trim().slice(0, 240);
  const affiliateUrl = input.affiliateUrl.trim().slice(0, 1000);
  const isUniversal = input.isUniversal ? 1 : 0;
  const isActive = input.isActive ? 1 : 0;
  const legalText = String(input.legalText ?? '').trim().slice(0, 400);
  const rawImg = String(input.imageUrl ?? '').trim().slice(0, 1000);
  const imageUrl = /^https?:\/\/\S+/i.test(rawImg) ? rawImg : '';
  const sourceProvider = 'manual';
  const commissionLabel = String(input.commissionLabel ?? '').trim().slice(0, 80);

  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      `INSERT INTO affiliate_offers (
        id, title, marketplace, price_rub, rating, reviews_count,
        delivery_days_max, delivery_label, keywords, allergen_tags,
        affiliate_url, is_universal, is_active, click_count,
        legal_text, image_url, source_provider, commission_label,
        price_source, delivery_source, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, $14, $15, $16, $17, $18, $19, $20, $20)
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        marketplace = EXCLUDED.marketplace,
        price_rub = EXCLUDED.price_rub,
        rating = EXCLUDED.rating,
        reviews_count = EXCLUDED.reviews_count,
        delivery_days_max = EXCLUDED.delivery_days_max,
        delivery_label = EXCLUDED.delivery_label,
        keywords = EXCLUDED.keywords,
        allergen_tags = EXCLUDED.allergen_tags,
        affiliate_url = EXCLUDED.affiliate_url,
        is_universal = EXCLUDED.is_universal,
        is_active = EXCLUDED.is_active,
        legal_text = EXCLUDED.legal_text,
        image_url = EXCLUDED.image_url,
        source_provider = EXCLUDED.source_provider,
        commission_label = EXCLUDED.commission_label,
        price_source = EXCLUDED.price_source,
        delivery_source = EXCLUDED.delivery_source,
        updated_at = EXCLUDED.updated_at
      RETURNING *`,
      [
        id,
        title,
        marketplace,
        priceRub,
        rating,
        reviewsCount,
        deliveryDaysMax,
        deliveryLabel,
        keywords,
        allergenTags,
        affiliateUrl,
        isUniversal,
        isActive,
        legalText,
        imageUrl,
        sourceProvider,
        commissionLabel,
        priceSource,
        deliverySource,
        now,
      ],
    );
    return mapAffiliateOffer(res.rows[0] as AffiliateOfferRow);
  }

  const sdb = getSqlite();
  sdb
    .prepare(
      `INSERT INTO affiliate_offers (
        id, title, marketplace, price_rub, rating, reviews_count,
        delivery_days_max, delivery_label, keywords, allergen_tags,
        affiliate_url, is_universal, is_active, click_count,
        legal_text, image_url, source_provider, commission_label,
        price_source, delivery_source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        marketplace = excluded.marketplace,
        price_rub = excluded.price_rub,
        rating = excluded.rating,
        reviews_count = excluded.reviews_count,
        delivery_days_max = excluded.delivery_days_max,
        delivery_label = excluded.delivery_label,
        keywords = excluded.keywords,
        allergen_tags = excluded.allergen_tags,
        affiliate_url = excluded.affiliate_url,
        is_universal = excluded.is_universal,
        is_active = excluded.is_active,
        legal_text = excluded.legal_text,
        image_url = excluded.image_url,
        source_provider = excluded.source_provider,
        commission_label = excluded.commission_label,
        price_source = excluded.price_source,
        delivery_source = excluded.delivery_source,
        updated_at = excluded.updated_at`,
    )
    .run(
      id,
      title,
      marketplace,
      priceRub,
      rating,
      reviewsCount,
      deliveryDaysMax,
      deliveryLabel,
      keywords,
      allergenTags,
      affiliateUrl,
      isUniversal,
      isActive,
      legalText,
      imageUrl,
      sourceProvider,
      commissionLabel,
      priceSource,
      deliverySource,
      now,
      now,
    );

  const row = sdb
    .prepare('SELECT * FROM affiliate_offers WHERE id = ?')
    .get(id) as unknown as AffiliateOfferRow;
  return mapAffiliateOffer(row);
}

export async function deleteAffiliateOffer(id: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('DELETE FROM affiliate_offers WHERE id = $1', [id]);
  } else {
    getSqlite().prepare('DELETE FROM affiliate_offers WHERE id = ?').run(id);
  }
}

export async function incrementAffiliateOfferClick(id: string): Promise<void> {
  if (DB_ENGINE === 'postgres') {
    await getPg().query('UPDATE affiliate_offers SET click_count = click_count + 1 WHERE id = $1', [
      id,
    ]);
  } else {
    getSqlite()
      .prepare('UPDATE affiliate_offers SET click_count = click_count + 1 WHERE id = ?')
      .run(id);
  }
}

export async function deleteAffiliateOffersByIds(ids: string[]): Promise<number> {
  const cleanIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length === 0) return 0;

  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'DELETE FROM affiliate_offers WHERE id = ANY($1::text[])',
      [cleanIds],
    );
    return Number(res.rowCount ?? 0);
  }

  const sdb = getSqlite();
  let deleted = 0;
  const stmt = sdb.prepare('DELETE FROM affiliate_offers WHERE id = ?');
  for (const id of cleanIds) {
    const info = stmt.run(id);
    deleted += Number(info.changes ?? 0);
  }
  return deleted;
}

export async function saveTelegramUsernameChatId(
  username: string,
  chatId: string,
): Promise<void> {
  const cleanUser = username.trim().replace(/^@/, '').toLowerCase();
  const cleanChat = chatId.trim();
  if (!cleanUser || !cleanChat) return;
  const key = `tg_username_chat:${cleanUser}`;
  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
      [key, cleanChat],
    );
  } else {
    getSqlite()
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run(key, cleanChat);
  }
}

export async function getTelegramUsernameChatId(username: string): Promise<string | null> {
  const cleanUser = username.trim().replace(/^@/, '').toLowerCase();
  if (!cleanUser) return null;
  const key = `tg_username_chat:${cleanUser}`;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT value FROM settings WHERE key = $1', [key]);
    const val = res.rows[0]?.value;
    return typeof val === 'string' && val.trim() ? val.trim() : null;
  }
  const row = getSqlite().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value?: string }
    | undefined;
  return row?.value?.trim() || null;
}

export interface PushSubscriptionRecord {
  id: string;
  participantId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
  createdAt: string;
}

let cachedVapidKeys: { publicKey: string; privateKey: string; subject: string } | null = null;

function isValidVapidKeyPair(publicKey: string, privateKey: string): boolean {
  try {
    const pubBuf = Buffer.from(publicKey, 'base64url');
    const privBuf = Buffer.from(privateKey, 'base64url');
    return pubBuf.length === 65 && privBuf.length === 32;
  } catch {
    return false;
  }
}

export async function getOrCreateWebPushVapidKeys(): Promise<{
  publicKey: string;
  privateKey: string;
  subject: string;
}> {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@santa.cuddle.su';
  if (envPub && envPriv && isValidVapidKeyPair(envPub, envPriv)) {
    return { publicKey: envPub, privateKey: envPriv, subject };
  }
  if (cachedVapidKeys) return cachedVapidKeys;

  let rawValue: string | undefined;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query('SELECT value FROM settings WHERE key = $1', ['web_push_vapid']);
    rawValue = res.rows[0]?.value as string | undefined;
  } else {
    const row = getSqlite()
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('web_push_vapid') as { value?: string } | undefined;
    rawValue = row?.value;
  }

  if (rawValue) {
    try {
      const parsed = JSON.parse(rawValue) as { publicKey?: string; privateKey?: string };
      if (
        parsed.publicKey &&
        parsed.privateKey &&
        isValidVapidKeyPair(parsed.publicKey, parsed.privateKey)
      ) {
        cachedVapidKeys = {
          publicKey: parsed.publicKey,
          privateKey: parsed.privateKey,
          subject,
        };
        return cachedVapidKeys;
      }
    } catch {
      // Regenerate below
    }
  }

  const generated = generateVAPIDKeys();
  const serialized = JSON.stringify({
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
  });

  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
      ['web_push_vapid', serialized],
    );
  } else {
    getSqlite()
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      )
      .run('web_push_vapid', serialized);
  }

  cachedVapidKeys = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
  };
  return cachedVapidKeys;
}

export async function upsertPushSubscription(params: {
  participantId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}): Promise<void> {
  const id = `psh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  const ua = (params.userAgent || '').slice(0, 180);

  if (DB_ENGINE === 'postgres') {
    await getPg().query(
      `INSERT INTO push_subscriptions (id, participant_id, endpoint, p256dh, auth, user_agent, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT(endpoint) DO UPDATE SET
         participant_id = EXCLUDED.participant_id,
         p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth,
         user_agent = EXCLUDED.user_agent`,
      [id, params.participantId, params.endpoint, params.p256dh, params.auth, ua, now],
    );
  } else {
    getSqlite()
      .prepare(
        `INSERT INTO push_subscriptions (id, participant_id, endpoint, p256dh, auth, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           participant_id = excluded.participant_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           user_agent = excluded.user_agent`,
      )
      .run(id, params.participantId, params.endpoint, params.p256dh, params.auth, ua, now);
  }
}

export async function deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
  if (!endpoint) return;
  if (DB_ENGINE === 'postgres') {
    await getPg().query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  } else {
    getSqlite().prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
  }
}

export async function getPushSubscriptionsForParticipant(
  participantId: string,
): Promise<PushSubscriptionRecord[]> {
  let rows: Array<{
    id: string;
    participant_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    user_agent: string;
    created_at: string;
  }>;
  if (DB_ENGINE === 'postgres') {
    const res = await getPg().query(
      'SELECT * FROM push_subscriptions WHERE participant_id = $1 ORDER BY created_at DESC',
      [participantId],
    );
    rows = res.rows;
  } else {
    rows = getSqlite()
      .prepare('SELECT * FROM push_subscriptions WHERE participant_id = ? ORDER BY created_at DESC')
      .all(participantId) as typeof rows;
  }
  return rows.map((r) => ({
    id: r.id,
    participantId: r.participant_id,
    endpoint: r.endpoint,
    p256dh: r.p256dh,
    auth: r.auth,
    userAgent: r.user_agent,
    createdAt: r.created_at,
  }));
}

export type { AffiliateSettings, ChecklistItem, HelperMember };
