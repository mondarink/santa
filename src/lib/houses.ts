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
