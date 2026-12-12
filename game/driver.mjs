// 步行駕駛：獨立的場上單位，沒有裝甲、只有一個小碰撞圓。手槍沿用人物裝備。
// 彈體、爆風、火焰與電腦瞄準才能照打車的同一套處理；foot 用來分辨。
const FLEE_TURNS = [0, .8, -.8, 1.6, -1.6, 2.4, -2.4];
const FLEE_PROBE = 24;

export function footGeometry(radius) {
  return { front: { radius, offset: 0 }, rear: { radius: 0, offset: 0 } };
}

// car 是駕駛自己的車：隊伍、車種（決定畫哪一位駕駛）與顏色照車。
export function makeDriver(car, hp, rules, { x, y }) {
  return {
    id: 'd-' + car.id, owner: car.id, foot: true, name: car.name, team: car.team, kind: car.kind, color: car.color, pistol: car.pistol === true,
    x, y, angle: car.angle, hp, maxHp: rules.driverHp, radius: rules.driverRadius, geometry: footGeometry(rules.driverRadius),
    armor: { front: 0, rear: 0 }, guns: [], weight: 64, speed: 0, refSpeed: rules.driverSpeed,
    shield: 0, flash: 0, boost: 0, battery: 0, revive: 0, removed: false, stride: 0, gesture: 0,
    // air 是跳車後還在空中幾步（不能走、打不到）。
    air: 0, hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null, burn: 0, slow: 0, oil: null,
  };
}

// 下車或跳車的落點：車身兩側，被牆擋住就換車尾、車頭；四邊都擋住時站在車的位置。
export function footSpot(car, radius, blocked) {
  const away = car.radius + radius + 2;
  for (const turn of [Math.PI / 2, -Math.PI / 2, Math.PI, 0]) {
    const x = car.x + Math.cos(car.angle + turn) * away;
    const y = car.y + Math.sin(car.angle + turn) * away;
    if (!blocked(x, y, radius)) return { x, y };
  }
  return { x: car.x, y: car.y };
}

// 敵人駕駛只會逃：背對最近的威脅跑，前面是牆就依序往兩側找路。回傳和玩家輸入同樣格式的 { aim, throttle }。
export function fleeInput(driver, threats, blocked) {
  const input = { aim: null, throttle: 0, turn: 0, rotate: null };
  const distance = other => Math.hypot(other.x - driver.x, other.y - driver.y);
  if (!threats.length) return input;
  const nearest = threats.reduce((closest, next) => distance(next) < distance(closest) ? next : closest);
  const away = Math.atan2(driver.y - nearest.y, driver.x - nearest.x);
  const open = FLEE_TURNS.find(turn => !blocked(driver.x + Math.cos(away + turn) * FLEE_PROBE, driver.y + Math.sin(away + turn) * FLEE_PROBE, driver.radius));
  return open === undefined ? input : { ...input, aim: away + open, throttle: 1 };
}

// 走一步。鍵盤（有 rotate）：移動鍵是畫面的上下左右；滑鼠與電腦：面向 aim，油門決定前進或後退。
export function walk(driver, input, speed, blocked) {
  const keyboard = Number.isFinite(input.rotate);
  let dx = 0;
  let dy = 0;
  if (keyboard) [dx, dy] = [input.turn, -input.throttle];
  else if (input.aim !== null) {
    driver.angle = input.aim;
    [dx, dy] = [Math.cos(input.aim) * input.throttle, Math.sin(input.aim) * input.throttle];
  }
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) {
    driver.stride = 0;
    return;
  }
  if (keyboard) driver.angle = Math.atan2(dy, dx);
  const step = speed / 256 * Math.min(1, length) / length;
  const x = driver.x + dx * step;
  const y = driver.y + dy * step;
  if (!blocked(x, driver.y, driver.radius)) driver.x = x;
  if (!blocked(driver.x, y, driver.radius)) driver.y = y;
  driver.stride++;
}
