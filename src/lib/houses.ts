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
export const AUTO_EXCLUDE_DEADLINE_LABEL = '18 декабря (20:00)';
export const DEFAULT_AUTO_EXCLUDE_ISO = '2026-12-18T20:00:00+07:00';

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

export function resolveOrderEtaLabel(keyOrText: string | null | undefined): string | null {
  const clean = (keyOrText ?? '').trim();
  if (!clean) return null;
  const preset = ORDER_ETA_OPTIONS.find((opt) => opt.key === clean);
  if (preset) return preset.label;
  return clean.slice(0, 60);
}

export function getMaxEntrances(buildingId: number): number {
  return getHouseById(buildingId).entrances;
}

export function getKrasnoyarskTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Krasnoyarsk',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getKrasnoyarskHour(): number {
  const str = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Krasnoyarsk',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  return Number(str) || 0;
}

export function getKrasnoyarskHourMinute(): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Krasnoyarsk',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') || 0;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0') || 0;
  return { hour, minute };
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
} {
  const todayIso = getKrasnoyarskTodayIso();
  const hour = getKrasnoyarskHour();
  // If earlier than 11:00 KRAT, offer Today vs Tomorrow; later offer Tomorrow vs After-tomorrow
  const startOffset = hour < 11 ? 0 : 1;
  const day1Date = addDaysToIso(todayIso, startOffset);
  const day2Date = addDaysToIso(todayIso, startOffset + 1);
  return {
    day1Date,
    day1Label: formatWaveDayLabel(day1Date),
    day2Date,
    day2Label: formatWaveDayLabel(day2Date),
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
