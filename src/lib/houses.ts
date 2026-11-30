export interface YardHouse {
  id: number;
  name: string;
  shortName: string;
  entrances: number;
}

export const YARD_HOUSES: YardHouse[] = [
  { id: 1, name: 'Подзолкова 3а', shortName: '3а', entrances: 3 },
  { id: 2, name: 'Подзолкова 3б', shortName: '3б', entrances: 1 },
  { id: 3, name: 'Подзолкова 3в', shortName: '3в', entrances: 1 },
  { id: 4, name: 'Подзолкова 5', shortName: '5', entrances: 3 },
  { id: 5, name: 'Подзолкова 5а', shortName: '5а', entrances: 5 },
  { id: 6, name: 'Подзолкова 5б', shortName: '5б', entrances: 1 },
  { id: 7, name: 'Подзолкова 5в', shortName: '5в', entrances: 1 },
];

export const ORDER_DEADLINE_LABEL = '21 декабря';
export const AUTO_EXCLUDE_DEADLINE_LABEL = '24 декабря (20:00)';
export const DEFAULT_AUTO_EXCLUDE_ISO = '2026-12-24T20:00:00+07:00';

export const WB_PVZ_ADDRESSES = [
  'ул. Подзолкова, 3в',
  'ул. Подзолкова, 5а',
  'ул. Подзолкова, 3и',
] as const;

export const OZON_PVZ_ADDRESSES = [
  'ул. Подзолкова, 3в',
  'ул. Подзолкова, 5б',
  'ул. Подзолкова, 5а',
  'ул. Подзолкова, 3и',
] as const;

export const ALLOWED_PVZ_ADDRESSES = OZON_PVZ_ADDRESSES;

export function getAllowedPvzAddresses(marketplace: 'wb' | 'ozon' | null): readonly string[] {
  if (marketplace === 'wb') return WB_PVZ_ADDRESSES;
  if (marketplace === 'ozon') return OZON_PVZ_ADDRESSES;
  return [];
}

export function isAllowedPvzForMarketplace(marketplace: 'wb' | 'ozon', addr: string): boolean {
  return (getAllowedPvzAddresses(marketplace) as readonly string[]).includes(addr);
}

export function getShortPvzLabel(addr: string): string {
  return addr.replace(/^ул\.\s*Подзолкова,\s*/i, '').trim() || addr;
}

export function getHouseById(id: number): YardHouse {
  return YARD_HOUSES.find((h) => h.id === id) ?? YARD_HOUSES[0];
}

export function getHouseName(id: number): string {
  return getHouseById(id).name;
}

export function getHouseShortName(id: number): string {
  return getHouseById(id).shortName;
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
