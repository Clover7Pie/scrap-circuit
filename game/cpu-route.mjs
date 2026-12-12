import { CELL } from './arena.mjs';

const PITCH = CELL * 2;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// 車心估算的通道每隔半格取樣，連同車身半徑一起避開牆和障礙物。
export function clearDriveLine(from, to, radius, blocked) {
  const count = Math.ceil(distance(from, to) / (CELL / 2));
  for (let i = 1; i <= count; i++) {
    const part = i / count;
    if (blocked(from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part, radius)) return false;
  }
  return true;
}

// 直路被封時找一條可行駛路線。目標附近太窄時，到最接近目標且車能到達的一格。
export function drivingRoute(car, target, size, blocked) {
  const side = Math.floor(size / PITCH);
  const count = side * side;
  const point = index => ({ x: (index % side + .5) * PITCH, y: (Math.floor(index / side) + .5) * PITCH });
  const status = new Int8Array(count);
  const isOpen = index => {
    if (!status[index]) {
      const { x, y } = point(index);
      status[index] = blocked(x, y, car.radius + 2) ? -1 : 1;
    }
    return status[index] === 1;
  };
  const col = Math.floor(car.x / PITCH);
  const row = Math.floor(car.y / PITCH);
  let start = -1;
  let startDistance = Infinity;
  for (let y = Math.max(0, row - 1); y <= Math.min(side - 1, row + 1); y++) {
    for (let x = Math.max(0, col - 1); x <= Math.min(side - 1, col + 1); x++) {
      const index = y * side + x;
      const candidate = point(index);
      const gap = distance(car, candidate);
      if (gap >= startDistance || !isOpen(index) || !clearDriveLine(car, candidate, car.radius, blocked)) continue;
      start = index;
      startDistance = gap;
    }
  }
  if (start < 0) return [];

  const queue = [start];
  const previous = new Int32Array(count).fill(-1);
  previous[start] = start;
  let best = start;
  let bestGap = distance(point(start), target);
  for (let head = 0; head < queue.length && bestGap > PITCH; head++) {
    const index = queue[head];
    const here = point(index);
    const column = index % side;
    for (const next of [index - side, index + side, column > 0 ? index - 1 : -1, column < side - 1 ? index + 1 : -1]) {
      if (next < 0 || next >= count || previous[next] !== -1 || !isOpen(next)) continue;
      const there = point(next);
      if (blocked((here.x + there.x) / 2, (here.y + there.y) / 2, car.radius + 2)) continue;
      previous[next] = index;
      queue.push(next);
      const gap = distance(there, target);
      if (gap < bestGap) {
        best = next;
        bestGap = gap;
      }
    }
  }
  const path = [];
  for (let index = best; index !== start; index = previous[index]) path.push(point(index));
  return path.reverse();
}
