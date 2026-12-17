export type DistrictId = 'svetly' | 'preobrazhensky';

export interface YardHouse {
  id: number;
  district: DistrictId;
  name: string;
  shortName: string;
  entrances: number;
}

export interface DistrictMeta {
  id: DistrictId;
  name: string;
  shortName: string;
  subtitle: string;
  wbPvzList: readonly string[];
  ozonPvzList: readonly string[];
  wbSummary: string;
  ozonSummary: string;
}

export const YARD_HOUSES: YardHouse[] = [
  { id: 1, district: 'svetly', name: 'Подзолкова 3а', shortName: '3а', entrances: 3 },
  { id: 2, district: 'svetly', name: 'Подзолкова 3б', shortName: '3б', entrances: 1 },
  { id: 3, district: 'svetly', name: 'Подзолкова 3в', shortName: '3в', entrances: 1 },
  { id: 4, district: 'svetly', name: 'Подзолкова 5', shortName: '5', entrances: 3 },
  { id: 5, district: 'svetly', name: 'Подзолкова 5а', shortName: '5а', entrances: 5 },
  { id: 6, district: 'svetly', name: 'Подзолкова 5б', shortName: '5б', entrances: 1 },
  { id: 7, district: 'svetly', name: 'Подзолкова 5в', shortName: '5в', entrances: 1 },
  { id: 8, district: 'svetly', name: 'Подзолкова 21', shortName: '21', entrances: 2 },
  { id: 9, district: 'svetly', name: 'Подзолкова 15б к1', shortName: '15б к1', entrances: 2 },
  { id: 10, district: 'svetly', name: 'Подзолкова 15б к2', shortName: '15б к2', entrances: 2 },
  { id: 11, district: 'svetly', name: 'Подзолкова 15б к3', shortName: '15б к3', entrances: 2 },
  { id: 12, district: 'svetly', name: 'Подзолкова 15б к4', shortName: '15б к4', entrances: 2 },
];

export const PREOBRAZ_HOUSES: YardHouse[] = [
  { id: 101, district: 'preobrazhensky', name: 'Подзолкова 4', shortName: 'Подзолкова 4', entrances: 10 },
  { id: 102, district: 'preobrazhensky', name: 'Подзолкова 6', shortName: 'Подзолкова 6', entrances: 9 },
  { id: 103, district: 'preobrazhensky', name: 'Подзолкова 8', shortName: 'Подзолкова 8', entrances: 9 },
  { id: 104, district: 'preobrazhensky', name: 'Подзолкова 10', shortName: 'Подзолкова 10', entrances: 12 },
  { id: 105, district: 'preobrazhensky', name: 'Подзолкова 12', shortName: 'Подзолкова 12', entrances: 15 },
  { id: 106, district: 'preobrazhensky', name: 'Подзолкова 19', shortName: 'Подзолкова 19', entrances: 1 },
  { id: 107, district: 'preobrazhensky', name: 'Подзолкова 20', shortName: 'Подзолкова 20', entrances: 2 },
  { id: 109, district: 'preobrazhensky', name: 'Подзолкова 22', shortName: 'Подзолкова 22', entrances: 2 },
  { id: 110, district: 'preobrazhensky', name: 'Подзолкова 24', shortName: 'Подзолкова 24', entrances: 2 },
  { id: 111, district: 'preobrazhensky', name: 'Подзолкова 26', shortName: 'Подзолкова 26', entrances: 2 },
  { id: 112, district: 'preobrazhensky', name: 'Подзолкова 28', shortName: 'Подзолкова 28', entrances: 2 },
  { id: 113, district: 'preobrazhensky', name: 'Ломако 1', shortName: 'Ломако 1', entrances: 2 },
  { id: 114, district: 'preobrazhensky', name: 'Ломако 1а', shortName: 'Ломако 1а', entrances: 3 },
  { id: 115, district: 'preobrazhensky', name: 'Ломако 2', shortName: 'Ломако 2', entrances: 12 },
  { id: 116, district: 'preobrazhensky', name: 'Ломако 4', shortName: 'Ломако 4', entrances: 10 },
  { id: 117, district: 'preobrazhensky', name: 'Ломако 6', shortName: 'Ломако 6', entrances: 9 },
  { id: 118, district: 'preobrazhensky', name: 'Ломако 8', shortName: 'Ломако 8', entrances: 13 },
  { id: 119, district: 'preobrazhensky', name: 'Ломако 10', shortName: 'Ломако 10', entrances: 9 },
  { id: 120, district: 'preobrazhensky', name: 'Ломако 12', shortName: 'Ломако 12', entrances: 12 },
  { id: 121, district: 'preobrazhensky', name: 'Ломако 14', shortName: 'Ломако 14', entrances: 16 },
  { id: 122, district: 'preobrazhensky', name: 'Ломако 16', shortName: 'Ломако 16', entrances: 12 },
  { id: 123, district: 'preobrazhensky', name: 'Авиаторов 43', shortName: 'Авиаторов 43', entrances: 2 },
  { id: 124, district: 'preobrazhensky', name: 'Авиаторов 43а', shortName: 'Авиаторов 43а', entrances: 3 },
  { id: 125, district: 'preobrazhensky', name: 'Авиаторов 45', shortName: 'Авиаторов 45', entrances: 1 },
  { id: 126, district: 'preobrazhensky', name: 'Авиаторов 47', shortName: 'Авиаторов 47', entrances: 1 },
];

export const ALL_HOUSES: YardHouse[] = [...YARD_HOUSES, ...PREOBRAZ_HOUSES];

export const ORDER_DEADLINE_LABEL = '15 декабря';
export const AUTO_EXCLUDE_DEADLINE_LABEL = '15 декабря (23:59)';
export const DEFAULT_AUTO_EXCLUDE_ISO = '2026-12-15T23:59:00+07:00';

export const WB_PVZ_ADDRESSES = [
  'ул. Подзолкова, 3в',
  'ул. Подзолкова, 5а',
  'ул. Подзолкова, 3и',
  'ул. Подзолкова, 15б к1',
  'ул. Подзолкова, 15б к4',
] as const;

export const OZON_PVZ_ADDRESSES = [
  'ул. Подзолкова, 3в',
  'ул. Подзолкова, 5б',
  'ул. Подзолкова, 5а',
  'ул. Подзолкова, 3и',
  'ул. Подзолкова, 15б к1',
  'ул. Подзолкова, 15б к2',
  'ул. Подзолкова, 15б к3',
] as const;

export const PREOBRAZ_WB_PVZ_ADDRESSES = [
  'ул. Подзолкова, 6',
  'ул. Подзолкова, 10',
  'ул. Подзолкова, 12',
  'ул. Подзолкова, 19',
  'ул. Подзолкова, 20',
  'ул. Подзолкова, 22',
  'ул. Подзолкова, 24',
  'ул. Подзолкова, 26',
  'ул. Ломако, 2',
  'ул. Ломако, 12',
  'ул. Ломако, 16',
  'ул. Авиаторов, 43',
] as const;

export const PREOBRAZ_OZON_PVZ_ADDRESSES = [
  'ул. Подзолкова, 4',
  'ул. Подзолкова, 6',
  'ул. Подзолкова, 8',
  'ул. Подзолкова, 10',
  'ул. Подзолкова, 12',
  'ул. Подзолкова, 19',
  'ул. Подзолкова, 20',
  'ул. Подзолкова, 22',
  'ул. Подзолкова, 24',
  'ул. Ломако, 2',
  'ул. Ломако, 6',
  'ул. Ломако, 8',
  'ул. Авиаторов, 43',
] as const;

export const DISTRICTS: Record<DistrictId, DistrictMeta> = {
  svetly: {
    id: 'svetly',
    name: 'Микрорайон Светлый',
    shortName: 'Светлый',
    subtitle: '12 домов (Подзолкова 3а–5в, 15б к1–к4, 21)',
    wbPvzList: WB_PVZ_ADDRESSES,
    ozonPvzList: OZON_PVZ_ADDRESSES,
    wbSummary: '3в, 5а, 3и, 15б к1, 15б к4',
    ozonSummary: '3в, 5б, 5а, 3и, 15б к1, 15б к2, 15б к3',
  },
  preobrazhensky: {
    id: 'preobrazhensky',
    name: 'Преображенский',
    shortName: 'Преображенский',
    subtitle: '25 домов (Подзолкова, Ломако, Авиаторов)',
    wbPvzList: PREOBRAZ_WB_PVZ_ADDRESSES,
    ozonPvzList: PREOBRAZ_OZON_PVZ_ADDRESSES,
    wbSummary: 'Подзолкова 6, 10, 12, 19, 20, 22, 24, 26; Ломако 2, 12, 16; Авиаторов 43',
    ozonSummary: 'Подзолкова 4, 6, 8, 10, 12, 19, 20, 22, 24; Ломако 2, 6, 8; Авиаторов 43',
  },
};

export const DISTRICT_IDS: DistrictId[] = ['svetly', 'preobrazhensky'];

export const ALLOWED_PVZ_ADDRESSES = OZON_PVZ_ADDRESSES;

export function normalizeDistrictId(raw?: string | null, building?: number | null): DistrictId {
  if (raw === 'preobrazhensky') return 'preobrazhensky';
  if (raw === 'svetly') {
    if (typeof building === 'number' && PREOBRAZ_HOUSES.some((h) => h.id === building)) {
      return 'preobrazhensky';
    }
    return 'svetly';
  }
  if (typeof building === 'number' && PREOBRAZ_HOUSES.some((h) => h.id === building)) {
    return 'preobrazhensky';
  }
  return 'svetly';
}

export function getDistrictMeta(district: DistrictId): DistrictMeta {
  return DISTRICTS[district] ?? DISTRICTS.svetly;
}

export function getHousesByDistrict(district: DistrictId): YardHouse[] {
  return district === 'preobrazhensky' ? PREOBRAZ_HOUSES : YARD_HOUSES;
}

export function getAllowedPvzAddresses(
  marketplace: 'wb' | 'ozon' | null,
  district: DistrictId = 'svetly',
): readonly string[] {
  const meta = getDistrictMeta(district);
  if (marketplace === 'wb') return meta.wbPvzList;
  if (marketplace === 'ozon') return meta.ozonPvzList;
  return [];
}

export function isAllowedPvzForMarketplace(
  marketplace: 'wb' | 'ozon',
  addr: string,
  district: DistrictId = 'svetly',
): boolean {
  return (getAllowedPvzAddresses(marketplace, district) as readonly string[]).includes(addr);
}

export function getDistrictPvzSummary(
  marketplace: 'wb' | 'ozon',
  district: DistrictId = 'svetly',
): string {
  const meta = getDistrictMeta(district);
  return marketplace === 'wb' ? meta.wbSummary : meta.ozonSummary;
}

export function getShortPvzLabel(addr: string, district?: DistrictId): string {
  if (
    district === 'svetly' ||
    (!district && /^ул\.\s*Подзолкова,\s*(3в|5а|5б|3и|15б\s*к[1-4])$/i.test(addr.trim()))
  ) {
    return addr.replace(/^ул\.\s*Подзолкова,\s*/i, '').trim() || addr;
  }
  return addr.replace(/^ул\.\s*/i, '').replace(/,\s*/g, ' ').trim() || addr;
}

export function findHouseById(id: number): YardHouse | undefined {
  return ALL_HOUSES.find((h) => h.id === id);
}

export function isValidBuildingForDistrict(buildingId: number, district: DistrictId): boolean {
  return getHousesByDistrict(district).some((h) => h.id === buildingId);
}

export function getHouseById(id: number): YardHouse {
  return ALL_HOUSES.find((h) => h.id === id) ?? YARD_HOUSES[0];
}

export function getHouseName(id: number): string {
  return getHouseById(id).name;
}

export function getHouseShortName(id: number): string {
  return getHouseById(id).shortName;
}

export const ORDER_ETA_OPTIONS = [
  { key: '13-14', label: '13–14 дек' },
  { key: '15-16', label: '15–16 дек' },
  { key: '17-18', label: '17–18 дек' },
  { key: '19-21', label: '19–21 дек' },
  { key: '22-25', label: '22–25 дек' },
  { key: 'unknown', label: 'Пока не точно' },
] as const;

export const DEFAULT_WB_STORAGE_DAYS = 12;
export const DEFAULT_OZON_STORAGE_DAYS = 14;

export function getDefaultStorageDays(marketplace: 'wb' | 'ozon' | string | null | undefined): number {
  return marketplace === 'ozon' ? DEFAULT_OZON_STORAGE_DAYS : DEFAULT_WB_STORAGE_DAYS;
}

export function getKrasnoyarskTodayIso(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Krasnoyarsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));
}

export function getKrasnoyarskHour(nowMs = Date.now()): number {
  const str = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Krasnoyarsk',
    hour: '2-digit',
    hour12: false,
  }).format(new Date(nowMs));
  return Number(str) || 0;
}

export function getKrasnoyarskHourMinute(nowMs = Date.now()): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Krasnoyarsk',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(nowMs));
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') || 0;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0') || 0;
  return { hour, minute };
}

export const QR_WINDOW_START_HOUR = 8;
export const QR_WINDOW_END_HOUR = 20;

export function isQrSubmissionWindowOpen(nowMs = Date.now()): {
  open: boolean;
  hour: number;
  minute: number;
} {
  const { hour, minute } = getKrasnoyarskHourMinute(nowMs);
  return {
    open: hour >= QR_WINDOW_START_HOUR && hour < QR_WINDOW_END_HOUR,
    hour,
    minute,
  };
}

export function addDaysToIso(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + days * 86400_000);
  return target.toISOString().slice(0, 10);
}

export function formatShortRuDate(dateIso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso);
  if (!match) return dateIso;
  const target = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
    .format(target)
    .replace('.', '');
}

function formatDateRangeLabel(startIso: string, endIso: string): string {
  const s = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startIso);
  const e = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endIso);
  if (!s || !e) return formatShortRuDate(endIso);
  const sDay = Number(s[3]);
  const eDay = Number(e[3]);
  if (s[2] === e[2]) {
    const endFormatted = formatShortRuDate(endIso);
    const monthPart = endFormatted.replace(/^\d+\s*/, '');
    return `${sDay}–${eDay} ${monthPart}`.trim();
  }
  return `${formatShortRuDate(startIso)} – ${formatShortRuDate(endIso)}`;
}

export function getDynamicOrderEtaOptions(nowMs = Date.now()): Array<{ key: string; label: string }> {
  const todayIso = getKrasnoyarskTodayIso(nowMs);
  return [
    { key: 'd0_1', label: formatDateRangeLabel(todayIso, addDaysToIso(todayIso, 1)) },
    { key: 'd2_3', label: formatDateRangeLabel(addDaysToIso(todayIso, 2), addDaysToIso(todayIso, 3)) },
    { key: 'd4_5', label: formatDateRangeLabel(addDaysToIso(todayIso, 4), addDaysToIso(todayIso, 5)) },
    { key: 'd6_8', label: formatDateRangeLabel(addDaysToIso(todayIso, 6), addDaysToIso(todayIso, 8)) },
    { key: 'd9_12', label: formatDateRangeLabel(addDaysToIso(todayIso, 9), addDaysToIso(todayIso, 12)) },
    { key: 'unknown', label: 'Пока не точно' },
  ];
}

export function resolveOrderEtaLabel(
  keyOrText: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  const clean = (keyOrText ?? '').trim();
  if (!clean) return null;
  const dynamicPreset = getDynamicOrderEtaOptions(nowMs).find((opt) => opt.key === clean);
  if (dynamicPreset) return dynamicPreset.label;
  const legacyPreset = ORDER_ETA_OPTIONS.find((opt) => opt.key === clean);
  if (legacyPreset) return legacyPreset.label;
  return clean.slice(0, 60);
}

export function computeEstimatedStorageDeadlineDate(
  marketplace: 'wb' | 'ozon' | string | null | undefined,
  arrivedAtIso?: string | null,
): string {
  const baseMs = arrivedAtIso && Number.isFinite(Date.parse(arrivedAtIso))
    ? Date.parse(arrivedAtIso)
    : Date.now();
  const arrivedDateIso = getKrasnoyarskTodayIso(baseMs);
  return addDaysToIso(arrivedDateIso, getDefaultStorageDays(marketplace));
}

export function getDaysLeftUntilKrasnoyarskDate(dateIso: string | null | undefined, nowMs = Date.now()): number | null {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;
  const todayIso = getKrasnoyarskTodayIso(nowMs);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [y, m, d] = dateIso.split('-').map(Number);
  const todayUtc = Date.UTC(ty, tm - 1, td, 12, 0, 0);
  const targetUtc = Date.UTC(y, m - 1, d, 12, 0, 0);
  return Math.round((targetUtc - todayUtc) / 86400_000);
}

export function buildPvzStorageDeadlineOptions(
  marketplace: 'wb' | 'ozon' | string | null | undefined,
  nowMs = Date.now(),
): Array<{ dateIso: string; label: string }> {
  const todayIso = getKrasnoyarskTodayIso(nowMs);
  const defaultDays = getDefaultStorageDays(marketplace);
  const offsets = Array.from(
    new Set([8, 9, 10, 11, 12, 13, 14, defaultDays]),
  ).sort((a, b) => a - b);
  return offsets.slice(0, 8).map((days) => {
    const dateIso = addDaysToIso(todayIso, days);
    return {
      dateIso,
      label: formatShortRuDate(dateIso),
    };
  });
}

const RU_MONTH_STEMS: Array<{ pattern: RegExp; month: number }> = [
  { pattern: /^янв/i, month: 1 },
  { pattern: /^фев/i, month: 2 },
  { pattern: /^мар/i, month: 3 },
  { pattern: /^апр/i, month: 4 },
  { pattern: /^ма[йя]/i, month: 5 },
  { pattern: /^июн/i, month: 6 },
  { pattern: /^июл/i, month: 7 },
  { pattern: /^авг/i, month: 8 },
  { pattern: /^сен/i, month: 9 },
  { pattern: /^окт/i, month: 10 },
  { pattern: /^ноя/i, month: 11 },
  { pattern: /^дек/i, month: 12 },
];

export function parseUserStorageDateInput(rawText: string, nowMs = Date.now()): string | null {
  const clean = rawText.toLowerCase().replace(/ё/g, 'е').trim();
  if (!clean) return null;

  const todayIso = getKrasnoyarskTodayIso(nowMs);
  const currentYear = Number(todayIso.slice(0, 4));
  const currentMonth = Number(todayIso.slice(5, 7));

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;

  const isoMatch = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(clean);
  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else {
    const numMatch = /(\d{1,2})[./\-\s]+(\d{1,2})(?:[./\-\s]+(\d{2,4}))?/.exec(clean);
    if (numMatch) {
      day = Number(numMatch[1]);
      month = Number(numMatch[2]);
      if (numMatch[3]) {
        const yNum = Number(numMatch[3]);
        year = yNum < 100 ? 2000 + yNum : yNum;
      }
    } else {
      const textMatch = /(\d{1,2})\s+([а-яa-z]+)/i.exec(clean);
      if (textMatch) {
        day = Number(textMatch[1]);
        const word = textMatch[2];
        const found = RU_MONTH_STEMS.find((m) => m.pattern.test(word));
        if (found) month = found.month;
      }
    }
  }

  if (!day || !month || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  if (!year) {
    if (currentMonth === 12 && month === 1) {
      year = currentYear + 1;
    } else if (currentMonth === 1 && month === 12) {
      year = currentYear - 1;
    } else {
      year = currentYear;
    }
  }

  const probe = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }

  const candidateIso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const diffDays = getDaysLeftUntilKrasnoyarskDate(candidateIso, nowMs);
  if (diffDays === null || diffDays < -5 || diffDays > 60) {
    return null;
  }
  return candidateIso;
}

export function inferOrderEtaEndDate(
  etaLabel: string | null | undefined,
  nowMs = Date.now(),
): string | null {
  const clean = (etaLabel ?? '').toLowerCase().replace(/ё/g, 'е').trim();
  if (!clean || /не точно|уточн/i.test(clean)) return null;

  const directIso = parseUserStorageDateInput(clean, nowMs);
  if (directIso) return directIso;

  const rangeWithWordMatch = /(\d{1,2})\s*[–—-]\s*(\d{1,2})\s+([а-яa-z]+)/i.exec(clean);
  if (rangeWithWordMatch) {
    return parseUserStorageDateInput(`${rangeWithWordMatch[2]} ${rangeWithWordMatch[3]}`, nowMs);
  }
  return null;
}

export function getMaxEntrances(buildingId: number): number {
  return getHouseById(buildingId).entrances;
}

export function formatWaveDayLabel(dateIso: string): string {
  const todayIso = getKrasnoyarskTodayIso();
  const tomorrowIso = addDaysToIso(todayIso, 1);
  const afterTomorrowIso = addDaysToIso(todayIso, 2);
  const shortDate = formatShortRuDate(dateIso);
  if (dateIso === todayIso) return `Сегодня (${shortDate})`;
  if (dateIso === tomorrowIso) return `Завтра (${shortDate})`;
  if (dateIso === afterTomorrowIso) return `Послезавтра (${shortDate})`;
  return shortDate;
}

export function getWaveVoteDayPair(): {
  day1Date: string;
  day1Label: string;
  day2Date: string;
  day2Label: string;
  day3Date: string;
  day3Label: string;
} {
  const todayIso = getKrasnoyarskTodayIso();
  const day1Date = todayIso;
  const day2Date = addDaysToIso(todayIso, 1);
  const day3Date = addDaysToIso(todayIso, 2);
  return {
    day1Date,
    day1Label: formatWaveDayLabel(day1Date),
    day2Date,
    day2Label: formatWaveDayLabel(day2Date),
    day3Date,
    day3Label: formatWaveDayLabel(day3Date),
  };
}

export interface PickupDayOption {
  offsetDays: 0 | 1 | 2;
  dateIso: string;
  label: string;
  shortLabel: string;
}

export function getPickupDayOptions(): PickupDayOption[] {
  const todayIso = getKrasnoyarskTodayIso();
  const [y, m, d] = todayIso.split('-').map(Number);
  const baseUtc = Date.UTC(y, m - 1, d, 12, 0, 0);

  const prefixes = ['Сегодня', 'Завтра', 'Послезавтра'] as const;
  return ([0, 1, 2] as const).map((offset) => {
    const target = new Date(baseUtc + offset * 86400_000);
    const dateIso = target.toISOString().slice(0, 10);
    const formattedDate = new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    })
      .format(target)
      .replace('.', '');
    return {
      offsetDays: offset,
      dateIso,
      label: `${prefixes[offset]} (${formattedDate})`,
      shortLabel: prefixes[offset],
    };
  });
}

function pluralRu(n: number, forms: [string, string, string]): string {
  const abs = Math.abs(Math.floor(n)) % 100;
  const mod10 = abs % 10;
  if (abs >= 11 && abs <= 19) return forms[2];
  if (mod10 === 1) return forms[0];
  if (mod10 >= 2 && mod10 <= 4) return forms[1];
  return forms[2];
}

export function formatDeadlineCountdownRu(deadlineIso: string, nowMs = Date.now()): string {
  const deadlineMs = Date.parse(deadlineIso);
  if (!Number.isFinite(deadlineMs)) return 'совсем немного времени';
  const diffMs = deadlineMs - nowMs;
  if (diffMs <= 0) return 'меньше часа';
  const totalHours = Math.floor(diffMs / 3600_000);
  if (totalHours < 1) return 'меньше часа';
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days > 0 && hours > 0) {
    return `${days} ${pluralRu(days, ['день', 'дня', 'дней'])} и ${hours} ${pluralRu(hours, ['час', 'часа', 'часов'])}`;
  }
  if (days > 0) {
    return `${days} ${pluralRu(days, ['день', 'дня', 'дней'])}`;
  }
  return `${hours} ${pluralRu(hours, ['час', 'часа', 'часов'])}`;
}

export function formatAutoExcludeDeadlineShort(deadlineIso: string): string {
  const deadlineMs = Date.parse(deadlineIso);
  if (!Number.isFinite(deadlineMs)) return '15 декабря в 23:59';
  const d = new Date(deadlineMs);
  const datePart = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: 'Asia/Krasnoyarsk',
  }).format(d);
  const timePart = new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Krasnoyarsk',
  }).format(d);
  return `${datePart} в ${timePart}`;
}

export function buildWaitingRecipientReassuranceMessage(
  deadlineIso: string,
  nowMs = Date.now(),
): { title: string; body: string } {
  const countdown = formatDeadlineCountdownRu(deadlineIso, nowMs);
  const deadlineText = formatAutoExcludeDeadlineShort(deadlineIso);
  return {
    title: '🎄 Не волнуйтесь — без подарка никто не останется',
    body:
      `Привет! Видим, что ваш подарок пока ещё в статусе «Ожидает заказа», и хотим сразу вас успокоить — переживать не нужно.\n\n` +
      `Многие соседи оформляют заказы ближе к вечеру или в последний день, и бот уже напоминает вашему Санте про выбор подарка.\n\n` +
      `До закрытия приёма заказов (${deadlineText}) осталось ${countdown}. Если до этого момента ваш текущий Санта так и не закажет подарок, он автоматически выбывает из игры, а система сразу перенаправит к вам уже купленный подарок от другого участника (или подключится резервный Санта).\n\n` +
      `Так что без подарка вы точно не останетесь — главное, чтобы ваш собственный заказ для соседа тоже был оформлен вовремя. Как только статус обновится, бот сразу пришлёт уведомление!`,
  };
}

interface ParsedYardAddress {
  street: 'podzolkova' | 'lomako' | 'aviatorov' | 'other';
  num: number;
  letter: string;
  korpus: number;
}

function parseYardAddress(raw: string): ParsedYardAddress {
  const clean = raw.toLowerCase().replace(/ё/g, 'е').trim();
  const street: ParsedYardAddress['street'] = /ломако/.test(clean)
    ? 'lomako'
    : /авиатор/.test(clean)
      ? 'aviatorov'
      : /подзолков/.test(clean) || /^\d/.test(clean)
        ? 'podzolkova'
        : 'other';

  const m = /(\d+)\s*([а-яa-z])?(?:\s*(?:к|корп\.?|стр\.?)\s*(\d+))?/i.exec(clean);
  return {
    street,
    num: m ? Number(m[1]) || 0 : 0,
    letter: m?.[2]?.toLowerCase() ?? '',
    korpus: m?.[3] ? Number(m[3]) || 0 : 0,
  };
}

export function scoreParsedAddressPair(a: ParsedYardAddress, b: ParsedYardAddress): number {
  if (a.street === 'other' || b.street === 'other' || a.num === 0 || b.num === 0) return 0;
  if (a.street !== b.street) return 0;

  if (a.num === b.num && a.letter === b.letter && a.korpus === b.korpus) {
    return 1200; // Exact same building
  }
  if (a.num === b.num && a.letter === b.letter) {
    // Same complex, adjacent korpus (e.g. 15б к1 vs 15б к2)
    return Math.max(700, 950 - Math.abs(a.korpus - b.korpus) * 80);
  }
  if (a.num === b.num) {
    // Same number, different letter (e.g. 5 vs 5а, 3в vs 3и)
    return 800;
  }

  const diff = Math.abs(a.num - b.num);
  if (diff <= 2) return 650; // Adjacent house numbers (e.g. Ломако 2 vs 4, Подзолкова 3 vs 5)
  if (diff <= 4) return 480;
  if (diff <= 8) return 320;
  return 180; // Same street
}

export function scorePvzProximityToBuilding(
  pvzAddress: string | null | undefined,
  buildingId: number,
): number {
  if (!pvzAddress || !pvzAddress.trim()) return 0;
  const houseName = getHouseName(buildingId);
  return scoreParsedAddressPair(parseYardAddress(pvzAddress), parseYardAddress(houseName));
}

export function scoreBuildingsProximity(buildingA: number, buildingB: number): number {
  return scoreParsedAddressPair(
    parseYardAddress(getHouseName(buildingA)),
    parseYardAddress(getHouseName(buildingB)),
  );
}
