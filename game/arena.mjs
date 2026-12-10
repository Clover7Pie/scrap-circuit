import { AIRPORT } from './arenas/airport.mjs';
import { ATOLL } from './arenas/atoll.mjs';
import { CITY } from './arenas/city.mjs';
import { CONSTRUCTION } from './arenas/construction.mjs';
import { FORTRESS } from './arenas/fortress.mjs';
import { SNOWFIELD } from './arenas/snowfield.mjs';
import { SPACEPORT } from './arenas/spaceport.mjs';
import { STADIUM } from './arenas/stadium.mjs';
import { WASTELAND } from './arenas/wasteland.mjs';
import { pick } from './catalog.mjs';

// 場地資料：每張場地一個檔案放在 arenas/（背景圖與地形格表一起），在這裡以代號登記。
// 世界座標 = 背景圖像素；一格 CELL 像素；地形種類 0 與 1 擋車、子彈與地雷，其餘是地板。
export const CELL = 8;
export const GRID = 128;
const LIST = [WASTELAND, CITY, ATOLL, SPACEPORT, CONSTRUCTION, SNOWFIELD, FORTRESS, STADIUM, AIRPORT];
export const ARENAS = Object.fromEntries(LIST.map(arena => [arena.id, arena]));
export const DEFAULT_ARENA = WASTELAND.id;
export const arenaById = id => ARENAS[id] ?? ARENAS[DEFAULT_ARENA];

// 這場戰鬥用哪張場地：BOSS 固定機場、試車場固定競技場，其他戰鬥用戰鬥的亂數從全部場地平均抽一張。
export function chooseArena(type, random = Math.random) {
  if (type === 'boss') return AIRPORT.id;
  if (type === 'test') return STADIUM.id;
  return pick(LIST, random).id;
}

const grids = new WeakMap();
function gridOf(arena) {
  let grid = grids.get(arena);
  if (!grid) {
    const types = Uint8Array.from(arena.terrain, char => parseInt(char, 32));
    grid = { types, solid: types.map(type => type < 2 ? 1 : 0) };
    grids.set(arena, grid);
  }
  return grid;
}

// 世界座標所在格的地形種類（0–31）；世界之外回傳 0（牆）。
export function terrainAt(arena, x, y) {
  const col = Math.floor(x / CELL);
  const row = Math.floor(y / CELL);
  if (col < 0 || row < 0 || col >= GRID || row >= GRID) return 0;
  return gridOf(arena).types[row * GRID + col];
}

// 半徑 pad 的圓（pad 為 0 時是一個點）離開世界或碰到任何擋車的格就算被擋。
export function arenaBlocked(arena, x, y, pad = 0) {
  const size = GRID * CELL;
  if (x - pad < 0 || y - pad < 0 || x + pad > size || y + pad > size) return true;
  const { solid } = gridOf(arena);
  const first = Math.floor((x - pad) / CELL);
  const last = Math.floor((x + pad) / CELL);
  const top = Math.floor((y - pad) / CELL);
  const bottom = Math.floor((y + pad) / CELL);
  for (let row = Math.max(0, top); row <= Math.min(GRID - 1, bottom); row++) {
    for (let col = Math.max(0, first); col <= Math.min(GRID - 1, last); col++) {
      if (!solid[row * GRID + col]) continue;
      const left = col * CELL;
      const above = row * CELL;
      const dx = x - Math.min(Math.max(x, left), left + CELL);
      const dy = y - Math.min(Math.max(y, above), above + CELL);
      if (dx * dx + dy * dy < pad * pad) return true;
      if (pad === 0 && x >= left && x < left + CELL && y >= above && y < above + CELL) return true;
    }
  }
  return false;
}
