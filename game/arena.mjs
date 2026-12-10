import { WASTELAND } from './arenas/wasteland.mjs';

// 場地資料：每張場地一個檔案放在 arenas/（背景圖與地形格表一起），在這裡以代號登記。
// 世界座標 = 背景圖像素；一格 CELL 像素；地形種類 0 與 1 擋車、子彈與地雷，其餘是地板。
export const CELL = 8;
export const GRID = 128;
export const ARENAS = { [WASTELAND.id]: WASTELAND };
export const DEFAULT_ARENA = WASTELAND.id;
export const arenaById = id => ARENAS[id] ?? ARENAS[DEFAULT_ARENA];

// 這場戰鬥用哪張場地。目前只有荒野一張；之後加更多張時在這裡依戰鬥種類抽選。
export const chooseArena = () => DEFAULT_ARENA;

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
