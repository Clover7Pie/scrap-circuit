// 輪胎車的電腦打法（原作 A 型，0x06049640 起）。下面的角度、距離、機率與節拍都是從原作程式讀出來的，
// 屬於各車打法本身，不放進可調的數值表；等級隨樓層怎麼升在數值表（battle.cpuLevelFloors）。
import { WEAPONS, usableWeapon } from './catalog.mjs';

const DEG = Math.PI / 180;
const MAX_LEVEL = 8;
const STOPPED = 128; // 速度在這以下算停住了。
const REMOTE_WAIT = 1200; // 遙控炸彈放出去後最多等這麼多步就引爆。
const BACKOFF_STEPS = 90; // 戈爾貢飛彈出手後一邊倒車一邊保持射擊的步數。
// 脫困（本作補的）：貼著牆或障礙、STUCK_CHECK 步移動不到 STUCK_MOVE 點，就邊轉邊倒車 STUCK_REVERSE 步。
const STUCK_CHECK = 60;
const STUCK_MOVE = 16;
const STUCK_REVERSE = 45;

const angleDelta = (target, current) => Math.atan2(Math.sin(target - current), Math.cos(target - current));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const grow = ([base, per], level) => base + per * (level - 1);

// 樓層越高電腦越強：每 floorsPerLevel 層升 1 級，最高 8 級。
export const cpuLevel = (floor, floorsPerLevel) => Math.min(MAX_LEVEL, 1 + Math.floor(Math.max(0, floor - 1) / floorsPerLevel));

// 一條規則管一個按鍵（slot 是槽位索引，原作的 A B C X Y Z ＝ 0～5）。
// range：距離上限 [1 級, 每級增減]；odds：1～8 級各自的出手機率（%），沒有就不擲骰；aim：還要對準到幾度內；
// minLevel／only：哪些等級才用；keep：目標還在距離內就一直按著；again：放開後同一拍立刻再按；
// hold：最多按住幾步；follow：點一下，幾步後空中還有子彈頭就再點一次；remote：放出遙控炸彈，之後自己找時機引爆。
const ODDS = {
  buggySmoke: [10, 15, 20, 25, 30, 35, 40, 50],
  buggyBomb: [10, 25, 35, 45, 50, 65, 75, 80],
  buggyGun: [40, 45, 50, 55, 60, 70, 80, 90],
  buggySaw: [30, 35, 40, 45, 50, 60, 70, 90],
  buggyCluster: [25, 35, 45, 50, 60, 70, 75, 80],
  rallyNeutron: [5, 7, 10, 10, 40, 40, 70, 70],
  rollerWave: [25, 35, 45, 50, 60, 70, 75, 80],
  rollerDash: [35, 45, 55, 65, 75, 85, 90, 100],
  rollerMissile: [45, 50, 55, 60, 65, 75, 85, 95],
  trikeNapalm: [45, 50, 55, 60, 65, 70, 80, 90],
  trikeMine: [35, 40, 45, 50, 55, 60, 70, 80],
  trikeWave: [25, 35, 45, 50, 60, 70, 75, 80],
  busGun: [45, 55, 65, 70, 75, 80, 85, 90],
  busMissile: [35, 45, 55, 65, 75, 80, 90, 95],
  busFlameMissile: [55, 60, 65, 70, 75, 80, 85, 90],
  busMine: [15, 20, 25, 30, 35, 40, 45, 50],
};

const buggyGun = { slot: 1, range: [200, -2], aim: [40, -2], odds: ODDS.buggyGun };
const rallyGun = { slot: 1, minLevel: 2, range: [200, -2], again: true };
const rollerLaser = { slot: 1, only: level => level <= 2 || level >= 7, range: [200, -2] };
const trikeGun = { slot: 1, minLevel: 2, range: [200, -2], hold: [24, 2] };
const busGun = { slot: 1, range: [280, -3], aim: [20, 0], odds: ODDS.busGun };

// front／rear：車頭正前方幾度內算前面、幾度以上算後面，其他是側面（不開火）。
// 前面的目標距離 charge 以上就衝過去；其他情況距離超過 keep 才靠近，否則開遠。
// shield：槽 1 護盾。radius 內有攻擊時，[1 級, 每級增加] 的偵測距離；odds 是張盾機率，hold ＋ 5×等級是續撐機率（5 級以上一定續撐）。
// forward／back：節拍表。計數器每 4 格一拍，有規則的拍子處理那個按鍵，其他拍子照等級快轉，到 wrap 歸零。
// 按下去節拍不前進，下一步放開才換拍，所以大部分裝備只是點一下；有 keep、hold 的會按住一陣子。
export const CPU_CARS = {
  buggy: {
    front: 40, rear: 135, charge: 60, keep: 180,
    shield: { radius: [70, 3], hold: 30, odds: [5, 10, 15, 25, 35, 55, 65, 85] },
    forward: { wrap: 129, beats: { 0: buggyGun, 8: { slot: 2, range: [380, -3], odds: ODDS.buggyCluster, follow: [30, -2] }, 16: buggyGun, 24: { slot: 4, range: [80, -2], odds: ODDS.buggySaw, keep: true } } },
    back: { wrap: 97, beats: { 0: { slot: 5, range: [110, -3], odds: ODDS.buggyBomb }, 8: { slot: 3, minLevel: 3, range: [135, 3], odds: ODDS.buggySmoke } } },
  },
  rally: {
    front: 50, rear: 130, charge: 60, keep: 160,
    shield: { radius: [70, 3], hold: 30, odds: [5, 10, 20, 30, 50, 55, 70, 85] },
    forward: { wrap: 60, beats: { 0: rallyGun, 3: rallyGun, 6: { slot: 2, range: [240, -4], odds: ODDS.rallyNeutron }, 9: rallyGun, 12: { slot: 4, minLevel: 4, range: [45, 3] } } },
    back: { wrap: 16, beats: { 0: { slot: 5, remote: true }, 2: { slot: 3, minLevel: 3, range: [80, -3], odds: Array(8).fill(10) } } },
  },
  roller: {
    front: 30, rear: 145, charge: 90, keep: 160, retreatThrottle: 96 / 256,
    shield: { radius: [70, 3], hold: 30, odds: [8, 14, 25, 35, 58, 70, 80, 90] },
    forward: { wrap: 96, beats: { 0: { slot: 4, range: [200, -3], aim: [32, -1], odds: ODDS.rollerDash }, 4: rollerLaser, 12: { slot: 2, minLevel: 3, range: [290, -2] }, 14: rollerLaser, 18: { slot: 3, range: [430, -4], odds: ODDS.rollerWave } } },
    back: { wrap: 97, beats: { 12: { slot: 5, range: [300, -2], odds: ODDS.rollerMissile } } },
  },
  trike: {
    front: 35, rear: 145, charge: 60, keep: 150,
    shield: { radius: [70, 3], hold: 30, odds: [5, 10, 20, 30, 50, 55, 70, 85] },
    forward: { wrap: 32, beats: { 0: trikeGun, 3: trikeGun, 6: { slot: 2, range: [430, -4], odds: ODDS.trikeWave } } },
    back: { wrap: 65, beats: { 0: { slot: 5, minLevel: 3, range: [120, 0], odds: ODDS.trikeNapalm }, 8: { slot: 3, range: [135, 3], odds: ODDS.trikeMine } } },
  },
  bus: {
    front: 35, rear: 145, charge: 160, keep: 200,
    shield: { radius: [100, 3], hold: 70, odds: [60, 65, 70, 75, 80, 85, 90, 100] },
    // 血量剩不到一半時：停車、放出戈爾貢飛彈、倒車拉開距離。
    gorgon: { slot: 3, range: [300, 2] },
    forward: { wrap: 48, beats: { 0: busGun, 6: busGun, 10: { slot: 2, range: [200, -2], odds: ODDS.busMissile } } },
    back: { wrap: 32, beats: { 0: { slot: 5, range: [230, -2], odds: ODDS.busFlameMissile }, 4: { slot: 4, odds: ODDS.busMine } } },
  },
};

const fresh = () => ({ counter: 0, sector: null, held: 0, last: 0, holding: 0, follow: null, remote: null, gorgon: null, shield: false });

// 繞路方向在左右之間來回跳時車子會原地抖動，倒出去換個角度。
export function recoverCpu(car, input, blocked) {
  const state = car.cpuRecovery ??= { mark: null, since: 0, reversing: 0, side: 1 };
  if (state.reversing > 0) {
    state.reversing--;
    input.throttle = -1;
    input.aim = car.angle + state.side * Math.PI / 2;
    return;
  }
  if (!state.mark || ++state.since >= STUCK_CHECK) {
    if (state.mark && distance(car, state.mark) < STUCK_MOVE && blocked(car.x, car.y, car.radius + 12)) {
      state.reversing = STUCK_REVERSE;
      state.side = -state.side;
    }
    state.mark = { x: car.x, y: car.y };
    state.since = 0;
  }
}

// 這一槽裝備已就緒，且有足夠電力與彈藥。
export function cpuSlotReady(car, slot, tuning) {
  const gun = car.guns[slot];
  if (!gun || !WEAPONS[gun.key]?.ready) return false;
  const spec = tuning.weapons[gun.key];
  return gun.cd === 0 && gun.ammo !== 0 && car.battery >= (spec.cost ?? spec.drain ?? 0);
}

function loaded(car, slot, tuning) {
  if (!cpuSlotReady(car, slot, tuning)) return false;
  const gun = car.guns[slot];
  return usableWeapon(gun) || tuning.weapons[gun.key].form === 'dash';
}

// rule 的條件是否成立。target 是 { range, off（目標偏離車頭或車尾幾度）, sight（中間沒有牆）}。
function wants(rule, car, level, target, world) {
  if (rule.minLevel && level < rule.minLevel || rule.only && !rule.only(level)) return false;
  if (!loaded(car, rule.slot, world.tuning)) return false;
  if (rule.range && target.range > grow(rule.range, level)) return false;
  if (rule.aim && target.off > grow(rule.aim, level)) return false;
  if (!target.sight) return false;
  return !rule.odds || world.random() * 100 < rule.odds[level - 1];
}

// 節拍前進一步；回傳這一步只按一下的鍵。
function beat(table, car, state, level, target, world) {
  const rule = table.beats[state.counter >> 2];
  if (!rule) {
    state.counter += (level + 1) >> 1;
    if (state.counter >= table.wrap) state.counter = 0;
    return 0;
  }
  const bit = 1 << rule.slot;
  if (rule.remote) {
    state.counter += 4;
    if (state.remote || !loaded(car, rule.slot, world.tuning)) return 0;
    state.remote = { slot: rule.slot, left: REMOTE_WAIT, fuse: null };
    return bit;
  }
  if (state.held & bit) {
    if (rule.keep && target.range <= grow(rule.range, level)) return 0;
    if (rule.hold && --state.holding > 0 && car.guns[rule.slot]?.ammo !== 0) return 0;
    state.held &= ~bit;
    state.counter += rule.again ? 2 : 4;
    return 0;
  }
  if (!wants(rule, car, level, target, world)) {
    state.counter += 4;
    return 0;
  }
  if (rule.follow) {
    state.counter += 4;
    state.follow = { slot: rule.slot, left: grow(rule.follow, level) };
    return bit;
  }
  state.held |= bit;
  if (rule.hold) state.holding = grow(rule.hold, level);
  return 0;
}

// 等著引爆的子彈頭與遙控炸彈。不看目標在哪一側。回傳這一步只按一下的鍵。
function sequences(car, state, level, world) {
  let tap = 0;
  const { follow, remote } = state;
  if (follow && --follow.left <= 0) {
    if (car.guns[follow.slot]?.followUp) tap |= 1 << follow.slot;
    state.follow = null;
  }
  if (remote) {
    const bomb = world.bomb(car, remote.slot);
    if (!bomb.live) state.remote = null;
    else if (remote.fuse === null) {
      if (bomb.near || --remote.left <= 0) remote.fuse = Math.max(0, 30 - 4 * (level - 1));
    } else if (remote.fuse-- <= 0) {
      tap |= 1 << remote.slot;
      state.remote = null;
    }
  }
  return tap;
}

// 槽 1 護盾：附近有攻擊（含開著發熱裝置的敵人）時按機率張開、續撐。
function guard(config, car, state, level, world) {
  const gun = car.guns[0];
  if (!gun || usableWeapon(gun) || world.tuning.weapons[gun.key].form !== 'hold') return 0;
  const { radius, hold, odds } = config.shield;
  if (state.shield && gun.active) {
    state.shield = (level > 4 || world.random() * 100 < hold + 5 * level) && world.threat(car, grow(radius, level));
  } else {
    state.shield = gun.cd === 0 && car.battery >= world.tuning.weapons[gun.key].drain &&
      world.threat(car, grow(radius, level)) && world.random() * 100 < odds[level - 1];
  }
  return state.shield ? 1 : 0;
}

// 朝 desired 方向開；前方被擋就繞路，要轉很大的角度時只踩一部分油門。
function steer(car, input, desired, world, slow = world.tuning.enemy.turnSlowThrottle) {
  const blocked = world.blocked(car.x + Math.cos(desired) * 58, car.y + Math.sin(desired) * 58, car.radius + 8);
  input.aim = desired + (blocked ? world.detour(car, desired) : 0);
  const sharp = Math.abs(angleDelta(input.aim, car.angle)) >= world.tuning.enemy.turnSlowAngle * DEG;
  // 輪胎車要有速度才轉得動：還沒到最低可轉向速度時踩滿，否則貼著牆的重車（壓路機）會永遠轉不出來。
  const rolling = Math.abs(car.speed) >= (world.tuning.cars[car.kind].steer.minSpeed ?? 0);
  input.throttle = sharp && rolling ? slow : 1;
}

// 武裝巴士放戈爾貢飛彈的一整套動作。回傳這一步只按一下的鍵。
function gorgonRun(config, car, state, level, target, world, input) {
  const run = state.gorgon;
  const forward = () => target.armed ? beat(config.forward, car, state, level, target, world) : 0;
  if (run.stage === 'brake') {
    if (Math.abs(car.speed) <= STOPPED) {
      run.stage = 'launch';
      state.held = 0;
      return 0;
    }
    input.throttle = -Math.sign(car.speed);
    return forward();
  }
  if (run.stage === 'launch') {
    run.stage = 'backoff';
    return target.armed ? 1 << config.gorgon.slot : 0;
  }
  if (--run.left <= 0) {
    state.gorgon = null;
    state.sector = null;
  }
  steer(car, input, target.bearing, world);
  input.throttle = -input.throttle;
  return forward();
}

// 想一步，把要按的鍵與行駛寫進 input。aimAt 是最近、沒隱形的對手（沒有就是 null）。
export function driveCpu(car, aimAt, input, world) {
  const config = CPU_CARS[car.kind];
  const state = car.cpu ??= fresh();
  const level = Math.max(1, Math.min(MAX_LEVEL, car.cpuLevel ?? 1));
  // 開場的第一次出手延遲內什麼鍵都不按，只開車。
  const armed = car.attack <= 0;
  let tap = armed ? sequences(car, state, level, world) : 0;

  if (!aimAt) {
    // 找不到目標：放開武器，照車頭方向開，碰到牆就轉向。
    Object.assign(state, { held: 0, sector: null, gorgon: null });
    steer(car, input, car.angle, world);
  } else {
    const range = distance(car, aimAt);
    const bearing = Math.atan2(aimAt.y - car.y, aimAt.x - car.x);
    const rel = Math.abs(angleDelta(bearing, car.angle)) / DEG;
    const sector = rel <= config.front + 1e-6 ? 'forward' : rel >= config.rear - 1e-6 ? 'back' : 'side';
    const target = {
      range, bearing, armed, off: sector === 'back' ? 180 - rel : rel,
      // 往後放的東西不用看得到目標；往前打的中間不能隔著牆。
      sight: sector !== 'forward' || world.clearSegment(car, aimAt),
    };

    if (state.gorgon) tap |= gorgonRun(config, car, state, level, target, world, input);
    else {
      if (sector !== state.sector) Object.assign(state, { sector, counter: 0, held: 0 });
      const nuke = config.gorgon && sector === 'forward' && armed && car.hp < car.maxHp / 2 &&
        loaded(car, config.gorgon.slot, world.tuning) && range <= grow(config.gorgon.range, level);
      if (nuke) {
        state.gorgon = { stage: 'brake', left: BACKOFF_STEPS };
        state.counter = 0;
      } else if (sector !== 'side' && armed) tap |= beat(config[sector], car, state, level, target, world);

      const approach = sector === 'forward' && range >= config.charge || range > config.keep;
      steer(car, input, approach ? bearing : bearing + Math.PI, world, approach ? undefined : config.retreatThrottle);
    }
  }

  // 戈爾貢飛彈那一套本來就要停車、倒車，不算卡住。
  if (!state.gorgon) recoverCpu(car, input, world.blocked);

  const held = state.held | (armed ? guard(config, car, state, level, world) : 0);
  input.fire = held | tap;
  input.press = held & ~state.last | tap;
  state.last = held;
}
