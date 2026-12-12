import { arenaBlocked, CELL, GRID } from './arena.mjs';
import { attackKindOf, seededRandom } from './catalog.mjs';

// 每個障礙物一個掉落代號：0 不掉、1 一半機率、2 必掉。取自原作各場地的物件清單。
const CONTENTS = {
  wasteland: { torch: [0] },
  city: { tree: [1, 1, 1], silverBarrel: [1, 1], orangeBarrel: [0] },
  atoll: { palm: [1, 1, 0, 1, 0, 1] },
  spaceport: { tank: [2], orangeBarrel: [0, 0], silverBarrel: [1, 1] },
  construction: { tank: [2, 2], torch: [0], silverBarrel: [1, 1] },
  snowfield: { orangeBarrel: [0, 0, 0], deadTree: [1, 1, 1] },
  fortress: { silverBarrel: [1, 1, 2, 0] },
  stadium: {},
  airport: { missile: [2, 0] },
};
const ARENA_SCALE = { wasteland: .75, city: .75, snowfield: .75 };

const gridsByArena = new WeakMap();
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const PITCH = CELL / 2;
const SIDE = GRID * 2;
const NEIGHBORS = [-1, 1, -SIDE, SIDE];

function driveGrid(arena, clearance) {
  let grid = gridsByArena.get(arena);
  if (grid?.clearance !== clearance) {
    const open = new Uint8Array(SIDE * SIDE);
    for (let index = 0; index < open.length; index++) {
      const x = index % SIDE * PITCH;
      const y = Math.floor(index / SIDE) * PITCH;
      open[index] = Number(!arenaBlocked(arena, x, y, clearance));
    }
    grid = { clearance, open };
    gridsByArena.set(arena, grid);
  }
  return grid.open.slice();
}

// 暫時封上障礙物佔到的格。原本經過這裡的路都會從邊緣進出，只要邊緣仍互通就沒有切斷通道。
function keepPassages(open, col, row, radius) {
  const cut = [];
  const span = Math.min(SIDE, Math.ceil(radius / PITCH));
  for (let y = Math.max(1, row - span); y <= Math.min(SIDE - 2, row + span); y++) {
    for (let x = Math.max(1, col - span); x <= Math.min(SIDE - 2, col + span); x++) {
      const index = y * SIDE + x;
      if (open[index] && Math.hypot(x - col, y - row) * PITCH < radius) {
        open[index] = 0;
        cut.push(index);
      }
    }
  }
  const edge = new Set();
  for (const index of cut) {
    for (const delta of NEIGHBORS) if (open[index + delta]) edge.add(index + delta);
  }
  if (edge.size < 2) return true;
  const first = edge.values().next().value;
  const seen = new Set([first]);
  const queue = [first];
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head];
    edge.delete(index);
    if (!edge.size) return true;
    for (const delta of NEIGHBORS) {
      const next = index + delta;
      if (!open[next] || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  for (const index of cut) open[index] = 1;
  return false;
}

export class BattleObstacles {
  #items = [];
  #effects;

  constructor(effects) {
    this.#effects = effects;
  }

  place(arena, specs, clearance, spawns, seed = 0) {
    const kinds = Object.entries(CONTENTS[arena.id]).sort(([a], [b]) => specs[b].radius - specs[a].radius);
    if (!kinds.length) return;
    // 擺放使用戰鬥種子的一條獨立亂數序列，抽位重試不影響出手時機與其他戰鬥結果。
    const random = seededRandom(seed);
    const open = driveGrid(arena, clearance);
    for (const [kind, dropCodes] of kinds) {
      const { hp } = specs[kind];
      const radius = specs[kind].radius * (ARENA_SCALE[arena.id] ?? 1);
      if (radius <= 0) continue;
      for (const [i, dropCode] of dropCodes.entries()) {
        const start = Math.floor(random() * open.length);
        const stride = 2 * Math.floor(random() * (open.length / 2)) + 1;
        for (let offset = 0; offset < open.length; offset++) {
          const index = (start + offset * stride) % open.length;
          if (!open[index]) continue;
          const col = index % SIDE;
          const row = Math.floor(index / SIDE);
          const site = { x: col * PITCH, y: row * PITCH };
          if (distance(site, arena.spawn) < radius + 2 * clearance + CELL ||
            spawns.some(spawn => distance(site, spawn) < radius + Math.max(clearance, spawn.radius) + CELL) ||
            this.#items.some(item => distance(site, item) < radius + item.radius + clearance + CELL) ||
            arenaBlocked(arena, site.x, site.y, radius + clearance + CELL) ||
            !keepPassages(open, col, row, radius + clearance)) continue;
          this.#items.push({ id: kind + '-' + i, kind, ...site, radius, hp, dropCode, hits: 0, seen: new WeakSet(), shake: 0, blink: 0, burning: 0 });
          break;
        }
      }
    }
  }

  blocked(x, y, pad) {
    return this.#items.some(item => Math.hypot(x - item.x, y - item.y) < pad + item.radius);
  }

  bump(x, y, pad, trees) {
    for (const item of this.#items) {
      if (item.hp === undefined && !item.hits && !item.shake && Math.hypot(x - item.x, y - item.y) < pad + item.radius) item.shake = trees.shakeSteps;
    }
  }

  advance() {
    for (const item of this.#items) {
      if (item.shake > 0) item.shake--;
      else if (item.blink > 0) item.blink--;
      if (item.burning > 0) item.burning--;
    }
  }

  hit(x, y, radius, attack, source, specs) {
    const kind = attackKindOf(attack);
    let touched = false;
    for (const item of this.#items) {
      if (item.gone || Math.hypot(x - item.x, y - item.y) > radius + item.radius) continue;
      touched = true;
      if (item.seen.has(source)) continue;
      item.seen.add(source);
      const spec = specs[item.kind];
      if (item.hp === undefined) {
        item.hits++;
        if (kind === 'fire' || item.hits >= specs.trees.hits) {
          item.gone = true;
          this.#effects.tree(item);
        } else if (kind === 'shell') {
          item.shake = specs.trees.shakeSteps;
          item.blink = specs.trees.blinkSteps;
        } else item.burning = specs.trees.fireSteps;
      } else {
        item.hp = kind === 'blast' || kind === 'fire' ? 0 : Math.max(0, item.hp - attack.damage);
        if (item.hp > 0) continue;
        item.gone = true;
        if (spec.rings) this.#effects.barrage(item, spec);
        else if (spec.blast) this.#effects.blast(item, spec.blast);
        if (spec.burn) this.#effects.fire(item, spec);
      }
      if (item.gone) this.#effects.destroyed(item);
    }
    if (touched) this.#items = this.#items.filter(item => !item.gone);
    return touched;
  }

  view(specs) {
    return this.#items.map(({ id, kind, x, y, radius, hp, hits, shake, blink, burning }) => ({
      id, kind, x, y, radius, hp, damaged: hp === undefined ? hits > 0 : hp <= specs[kind].damagedHp,
      shake, blink: !shake && blink > 0, burning: burning > 0,
    }));
  }
}
