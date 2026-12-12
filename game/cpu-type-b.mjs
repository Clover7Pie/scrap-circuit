import { WEAPONS } from './catalog.mjs';
import { cpuSlotReady, recoverCpu } from './cpu.mjs';
import { clearDriveLine, drivingRoute } from './cpu-route.mjs';

const DEG = Math.PI / 180;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const bearing = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const angleFrom = (angle, center) => Math.abs(Math.atan2(Math.sin(angle - center), Math.cos(angle - center)));
const near = (car, target, radius) => target && distance(car, target) <= radius;
const turnTo = (car, target) => target ? bearing(car, target) : car.angle;

// 原作 0x060714E0～0x06071676，從等級 1 到 8 的出手機率。
const COMMON = [1, 2, 3, 5, 10, 15, 25, 80];
const KREIS = [1, 2, 3, 8, 10, 15, 25, 80];
const TANK_DEVICE = [1, 2, 3, 10, 12, 15, 25, 80];
const HOVER_CLOSE = [2, 4, 6, 20, 30, 40, 50, 80];
const GUARD = {
  tkreis: [1, 3, 4, 18, 29, 39, 50, 95],
  mcannon: COMMON,
  mbt: [2, 3, 5, 15, 20, 30, 40, 90],
  hover: [1, 2, 3, 4, 8, 10, 20, 70],
};
const ENERGY = [10, 10, 10, 20, 30, 40, 50, 80];
const OMNI = {
  tkreis: { wait: level => 2 * level + 1, attack: level => 5 * level + 30, retreat: 32, cone: level => 80 + 10 * level },
  mcannon: { wait: level => 2 * level + 5, attack: level => 2 * level + 20, retreat: 48, cone: level => 160 + level },
};

export const TYPE_B_CARS = new Set(['mbt', 'hover', 'mcannon', 'tkreis']);

function closest(car, targets, center = 0, aperture = 180) {
  return targets.reduce((best, candidate) => {
    if (angleFrom(bearing(car, candidate), center) > aperture * DEG + 1e-8) return best;
    return !best || distance(car, candidate) < distance(car, best) ? candidate : best;
  }, null);
}

function steerAround(car, direction, world) {
  const ux = Math.cos(direction);
  const uy = Math.sin(direction);
  const blocked = [18, 38, 58].some(at => world.blocked(car.x + at * ux, car.y + at * uy, car.radius + 5));
  return blocked ? direction + world.detour(car, direction) : direction;
}

function steerTo(car, target, state, world) {
  if (!target) return steerAround(car, car.angle, world);
  if (clearDriveLine(car, target, car.radius, world.blocked)) {
    state.route = null;
    return bearing(car, target);
  }
  if (!state.route || state.thought >= state.route.retry || distance(target, state.route.target) > 48) {
    state.route = { target: { x: target.x, y: target.y }, retry: state.thought + 20,
      path: drivingRoute(car, target, world.size, world.blocked) };
  }
  const { path } = state.route;
  const ahead = path.slice(0, 6).findLastIndex(point => clearDriveLine(car, point, car.radius, world.blocked));
  if (ahead >= 0) {
    path.splice(0, ahead);
    if (distance(car, path[0]) <= 6) path.shift();
    if (path.length && clearDriveLine(car, path[0], car.radius, world.blocked)) return bearing(car, path[0]);
  }
  return steerAround(car, bearing(car, target), world);
}

function defend(car, state, level, world) {
  if (state.shieldLeft > 0) {
    state.shieldLeft--;
    return state.shield;
  }
  const range = car.kind === 'tkreis' ? 128 - 2 * level : car.kind === 'mcannon' ? 96 + 2 * level : 128 - level;
  const threat = world.incomingThreat(car, range);
  if (!threat) return 0;
  const energy = car.kind === 'tkreis' && threat.kind === 'beam';
  const slot = energy ? 3 : 0;
  const odds = energy ? ENERGY : GUARD[car.kind];
  if (!cpuSlotReady(car, slot, world.tuning) || world.random() * 100 >= odds[level - 1]) return 0;
  state.shield = 1 << slot;
  state.shieldLeft = Math.max(0, Math.floor(level / 4) - 1);
  return state.shield;
}

function tank(car, state, level, targets, world, press) {
  const rear = closest(car, targets, car.angle + Math.PI, 30 + 3 * level);
  const target = rear ?? closest(car, targets, car.angle, 170);
  const outer = 384 + 10 * level;
  const range = target ? distance(car, target) : Infinity;
  const fleeing = rear && range >= 112 && range < outer;
  const toward = turnTo(car, target);
  state.aim = fleeing ? steerAround(car, toward + Math.PI, world) : steerTo(car, target, state, world);
  state.throttle = fleeing ? 1 : range >= outer && car.battery < world.tuning.battle.batteryMax / 16 ? 0 : .5;
  if (--state.reaction <= 0) press(5);

  const victim = closest(car, targets, car.angle, 170);
  if (!victim || !world.clearSegment(car, victim)) return;
  const aim = angleFrom(bearing(car, victim), car.angle + car.turret);
  if (distance(car, victim) < outer && aim <= world.tuning.enemy.turretFireAngle * DEG) press(2, [2, 5, 10, 40, 50, 60, 70, 80]);
  if (near(car, victim, 336 + 6 * level)) press(1, COMMON);
  if (near(car, victim, 96)) {
    press(3, TANK_DEVICE);
    press(4, TANK_DEVICE);
  }
}

function hover(car, state, level, targets, world, press) {
  const target = targets.find(unit => unit.id === state.target) ?? closest(car, targets, car.angle + Math.PI, 160 + level);
  state.target = target?.id;
  const toward = turnTo(car, target);
  const facing = angleFrom(toward, car.angle);
  state.aim = steerTo(car, target, state, world);
  if (car.bumped && Math.abs(car.speed) <= 21 && state.escape <= 0) state.escape = 50;
  const escaping = state.escape > 0;
  if (escaping) state.escape--;
  const aligned = angleFrom(state.aim, car.angle) < 5 * DEG;
  state.throttle = escaping || !target || (near(car, target, 512 + 20 * level) ? aligned : state.thought % 30 < 10) ? 1 : 0;
  if (!target || !world.clearSegment(car, target)) return;
  if (facing <= 60 * DEG) {
    if (near(car, target, 256 + 10 * level)) press(1, [2, 4, 6, 15, 20, 25, 40, 80]);
    if (near(car, target, 304 + 20 * level)) press(2, COMMON);
    if (near(car, target, 64 + 5 * level)) press(4, HOVER_CLOSE);
  }
  if (facing <= 100 * DEG && near(car, target, 128 + 10 * level)) press(5, HOVER_CLOSE);
}

function supplyTarget(car, state, level, world) {
  const lowPower = car.battery < world.tuning.battle.batteryMax;
  const needsAmmo = car.guns.some(gun => gun?.ammo != null && gun.ammo < world.tuning.weapons[gun.key].ammo);
  const items = world.supplies().filter(item => item.height === 0 && (item.kind === 'battery' ? lowPower : needsAmmo));
  const active = state.pickup && state.pickup.left-- > 0 && items.find(item => item.id === state.pickup.id);
  if (active) return active;
  state.pickup = null;
  const item = closest(car, items.filter(candidate => near(car, candidate, 128 + 32 * level)));
  if (item) state.pickup = { id: item.id, left: 5 * level + 30 };
  return item;
}

function omni(car, state, level, targets, world, press) {
  const config = OMNI[car.kind];
  const kreis = car.kind === 'tkreis';
  const target = closest(car, targets, car.angle, config.cone(level));
  const range = target ? distance(car, target) : Infinity;
  const toward = turnTo(car, target);
  state.aim = toward;
  const threat = world.incomingThreat(car, (kreis ? 80 : 112) + 16 * level, kind => !kreis || (kind !== 'beam' && kind !== 'strike'));
  const item = !threat && supplyTarget(car, state, level, world);
  if (threat || item) {
    state.move = threat ? steerAround(car, bearing(threat, car), world) : steerTo(car, item, state, world);
    state.throttle = 1;
    return;
  }

  const attackTime = config.attack(level);
  const enter = (phase, left) => Object.assign(state, { phase, left });
  const clearShot = target && world.clearSegment(car, target);
  const canEngage = clearShot && range <= (kreis ? 336 : 368);
  const damaged = car.hp < state.lastHp;
  state.lastHp = car.hp;
  const expired = --state.left <= 0;
  let starting = false;
  if (!target) {
    enter('wait', config.wait(level));
  } else if (kreis && level >= 4 && car.battery < world.tuning.battle.batteryMax / 8) {
    if (state.phase !== 'retreat' || expired) enter('retreat', config.retreat);
  } else if (!canEngage && (state.phase === 'retreat' || kreis && state.phase !== 'wait')) {
    enter('wait', config.wait(level));
  } else if (state.phase === 'wait' && (expired || damaged) && canEngage) {
    enter('attack', attackTime);
    starting = true;
  } else if (state.phase === 'attack' && expired) {
    enter('retreat', config.retreat);
  } else if (expired) {
    enter('wait', config.wait(level));
  }

  const retreat = state.phase === 'retreat' || kreis && range < 110;
  state.move = retreat ? steerAround(car, toward + Math.PI, world) : steerTo(car, target, state, world);
  state.throttle = state.phase === 'attack' ? 1 : .75;

  if (!target) return;
  if (starting) press(5, kreis ? KREIS : COMMON);
  if (!clearShot) return;
  if (kreis) {
    if (range <= 592 && state.phase === 'attack' && state.left === Math.ceil(attackTime / 2)) press(2, KREIS);
    if (range <= 336) press(1, [3, 4, 8, 20, 30, 40, 50, 70]);
  } else {
    if (range <= 368 && car.hp * 2 <= car.maxHp) press(2, COMMON);
    if (range <= 368 && (state.phase !== 'attack' || !press(1, [6, 8, 10, 15, 20, 30, 40, 80]))) press(1, 2);
  }
  if (range <= 96 && (!kreis || state.phase !== 'wait') && state.frame >= state.flameReady && press(4, kreis ? KREIS : COMMON)) {
    state.flameReady = state.frame + (world.tuning.weapons[car.guns[4].key].life ?? 0) + 1;
    if (!kreis) state.spinUntil = state.thought + 15;
  }
}

// B 型每 8 步思考 2 次，依車號錯開。移動、按住的鍵與接招每一步仍有效。
export function driveTypeB(car, targets, input, world) {
  const level = Math.max(1, Math.min(8, car.cpuLevel ?? 1));
  const config = OMNI[car.kind];
  const state = car.cpuB ??= {
    frame: 0, thought: 0, aim: car.angle, move: car.angle, throttle: 0, held: 0,
    lastHp: car.hp, shield: 0, shieldLeft: 0, escape: 0, reaction: 700 - 2 * level,
    phase: 'wait', left: config?.wait(level) ?? 0, flameReady: 0, spinUntil: 0,
  };
  const armed = car.attack <= 0;
  let taps = 0;
  const press = (slot, odds = 100) => {
    if (!armed || taps & (1 << slot) || !cpuSlotReady(car, slot, world.tuning)) return false;
    const chance = Array.isArray(odds) ? odds[level - 1] : odds;
    if (chance < 100 && world.random() * 100 >= chance) return false;
    taps |= 1 << slot;
    return true;
  };
  const offset = (Number(car.id.slice(1)) || 0) * 2;
  if ((state.frame++ + offset) % 8 < 2) {
    state.thought++;
    if (config) omni(car, state, level, targets, world, press);
    else if (car.kind === 'mbt') tank(car, state, level, targets, world, press);
    else hover(car, state, level, targets, world, press);
    // T 級砲塔給點按，避免按住時鎖死砲塔。近戰和普通武器則維持到下一次思考。
    state.held = car.guns.reduce((mask, gun, slot) => gun && !WEAPONS[gun.key].turret && (taps & (1 << slot)) ? mask | (1 << slot) : mask, 0);
  }
  const spinning = state.thought < state.spinUntil && car.battery >= world.tuning.battle.batteryMax / 16;
  if (!spinning) state.spinUntil = 0;
  input.aim = spinning ? null : state.aim;
  input.throttle = spinning ? 0 : state.throttle;
  if (!spinning) recoverCpu(car, input, world.blocked);
  if (config && input.throttle >= 0) input.moveAim = state.move;
  input.press = taps;
  input.fire = armed ? state.held | defend(car, state, level, world) | (spinning ? 1 << 3 : 0) : 0;
}
