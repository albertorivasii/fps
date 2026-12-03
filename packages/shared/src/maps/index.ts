// Map registry. To add a map: import its JSON and add one line to `maps`.
import type { MapData } from './schema';
import desertOutpost from './desert-outpost.json';
import downtownCrossroads from './downtown-crossroads.json';
import testBox from './test-box.json';
import drydock from './drydock.json';

export * from './schema';

const asMap = (json: unknown): MapData => json as MapData;

export const maps = {
  'test-box': asMap(testBox),
  drydock: asMap(drydock),
  'desert-outpost': asMap(desertOutpost),
  'downtown-crossroads': asMap(downtownCrossroads),
} as const satisfies Record<string, MapData>;

export type MapId = keyof typeof maps;

export const MAP_IDS = Object.keys(maps) as MapId[];

export function isMapId(id: string): id is MapId {
  return Object.prototype.hasOwnProperty.call(maps, id);
}

export function getMap(id: string): MapData | undefined {
  return isMapId(id) ? maps[id] : undefined;
}
