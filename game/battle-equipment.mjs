import { WEAPONS, canAutoFire, clamp, usableWeapon, weaponStats } from './catalog.mjs';

export const SHOT_PITCH = 2; // 子彈最多前進這麼遠就檢查一次碰撞，避免穿過碰撞區。
const DEG = Math.PI / 180;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleDelta = (target, current) => Math.atan2(Math.sin(target - current), Math.cos(target - current));

export class BattleEquipment {
  shots = [];
  #blasts = [];
  #world;

  constructor(world) {
    this.#world = world;
  }

  aimAndFire(car, cars, tuning) {
    const { input } = car;
    this.#aimTurret(car, cars, tuning);
    car.guns.forEach((gun, index) => {
      // 還沒做出行為的裝備只佔重量與容量。
      if (!usableWeapon(gun)) return;
      gun.cd = Math.max(0, gun.cd - 1);
      const spec = tuning.weapons[gun.key];
      const bit = 1 << index;
      const auto = gun.auto === true && canAutoFire(gun, tuning);
      const triggered = (input.press & bit) || (spec.mode === 'auto' && (input.fire & bit)) || auto;
      if (triggered && gun.cd === 0 && (auto || gun.ammo !== 0)) this.#fire(car, gun, spec, index, tuning);
      // 連發打到一半停手超過一組的冷卻時間，下次重新從第一發算起。
      else if (gun.fired && gun.cd === 0 && !(input.fire & bit) && ++gun.idle >= spec.cooldown) gun.fired = 0;
    });
  }

  advance(cars, tuning) {
    this.#advanceShots(cars, tuning);
    this.#advanceBlasts(cars);
  }

  viewShots() {
    return this.shots.map(({ id, x, y, angle, color, team, key, flown, flight }) => ({ id, x, y, angle, color, team, key, drop: flown > flight }));
  }

  // T 級主砲的砲塔角度相對於車頭。砲塔對準最近的敵人，沒有敵人時轉回車頭。
  // 按住該槽的發射鍵時停止轉向（原作 0x0605D03C）。
  #aimTurret(car, cars, tuning) {
    const slot = car.guns.findIndex(gun => gun && WEAPONS[gun.key].turret);
    if (slot < 0) { car.turret = 0; return; }
    if (car.input.fire & 1 << slot) return;
    const enemies = cars.filter(other => other.team !== car.team && other.hp > 0 && !other.removed);
    const target = enemies.length ? enemies.reduce((closest, next) => distance(car, next) < distance(car, closest) ? next : closest) : null;
    const { turretTurn, turretReturn } = tuning.battle;
    const rate = (target ? turretTurn : turretReturn) * DEG;
    const wanted = target ? Math.atan2(target.y - car.y, target.x - car.x) - car.angle : 0;
    car.turret = angleDelta(car.turret + clamp(angleDelta(wanted, car.turret), -rate, rate), 0);
  }

  #fire(car, gun, spec, index, tuning) {
    const angle = car.angle + (gun.mount === 'rear' ? Math.PI : 0) + (WEAPONS[gun.key].turret ? car.turret : 0);
    // 主砲的砲口在車前方，距離隨車身大小；其他武器在固定的距離，依槽位左右錯開。
    const { size, scale } = tuning.cars[car.kind].hit;
    const forward = spec.muzzle ? spec.muzzle * size * scale / 256 / 65536 : 26;
    const side = spec.muzzle ? 0 : (index % 3 - 1) * 8;
    const x = car.x + Math.cos(angle) * forward - Math.sin(car.angle) * side;
    const y = car.y + Math.sin(angle) * forward + Math.cos(car.angle) * side;
    const { damage, cooldown } = weaponStats(gun, car, tuning);
    gun.cd = Math.round(cooldown);
    if (spec.burst) {
      gun.fired = (gun.fired ?? 0) + 1;
      gun.idle = 0;
      if (gun.fired < spec.burst) gun.cd = spec.burstInterval;
      else gun.fired = 0;
    }
    // 車身和砲口之間隔著牆時打在牆上。車輛的命中判定從砲口開始。
    const wall = this.#wallBetween(car, { x, y });
    // 自動發射與電腦車（ammo: null）彈藥無限；霰彈一顆耗 1 彈，剩不到一整組就射剩下的。
    const spends = gun.ammo !== null && gun.auto !== true;
    const pellets = Math.min(spec.pellets ?? 1, spends ? gun.ammo : Infinity);
    if (spends) gun.ammo -= pellets;
    for (let pellet = 0; pellet < pellets; pellet++) {
      // 第一顆正前，之後左、右各偏 spread 度。
      const turned = angle + (pellet ? (pellet % 2 ? -1 : 1) * Math.ceil(pellet / 2) * spec.spread * DEG : 0);
      const shot = { ...spec, id: this.#world.nextId(), owner: car.id, team: car.team, key: gun.key, x, y, angle: turned, damage, pitch: spec.speed / 60, flown: 0 };
      if (wall) this.#explode({ ...shot, ...wall }, false, tuning);
      else this.shots.push(shot);
    }
    this.#world.addEffect({ kind: 'flash', ...(wall ?? { x, y }), angle, size: 17, life: .10, color: spec.color });
  }

  // from 走到 to（含 to）路上第一個在牆裡的點；沒有牆是 null。
  #wallBetween(from, to) {
    const count = Math.ceil(distance(from, to) / SHOT_PITCH);
    for (let i = 1; i <= count; i++) {
      const x = from.x + (to.x - from.x) * i / count;
      const y = from.y + (to.y - from.y) * i / count;
      if (this.#world.blocked(x, y)) return { x, y };
    }
    return null;
  }

  // 子彈逐段檢查牆壁和車輛，射手本人除外。停頓或無敵中的車會讓子彈穿過。
  #advanceShots(cars, tuning) {
    for (const shot of this.shots) {
      let travel = Math.min(shot.pitch, shot.range - shot.flown);
      shot.flown += travel;
      while (travel > 0) {
        const part = Math.min(SHOT_PITCH, travel);
        travel -= part;
        shot.x += Math.cos(shot.angle) * part;
        shot.y += Math.sin(shot.angle) * part;
        if (this.#world.blocked(shot.x, shot.y)) { this.#explode(shot, false, tuning); shot.range = 0; break; }
        const struck = cars.some(car => {
          if (car.id === shot.owner || car.hp <= 0 || car.removed) return false;
          return this.#world.hit(car, shot, shot.shotRadius);
        });
        if (struck) { this.#explode(shot, true, tuning); shot.range = 0; break; }
      }
      // 飛到射程盡頭就是落地，高爆彈照樣爆炸。
      if (shot.range && shot.flown >= shot.range) this.#explode(shot, false, tuning);
    }
    this.shots = this.shots.filter(shot => shot.flown < shot.range);
  }

  // 引爆時讀取當下的爆風數值。直擊的持續步數優先沿用彈體在發射時記下的數值。
  #explode(shot, direct, tuning) {
    const blast = tuning.blasts[shot.blast];
    if (!blast) return;
    const { x, y } = shot;
    this.#blasts.push({ ...blast, x, y, left: direct ? shot.blastSteps ?? blast.steps : blast.groundSteps });
    this.#world.addEffect({ kind: 'blast', level: shot.blast, air: direct, x, y, size: blast.radius, life: .35, color: '#ffb347' });
  }

  // 爆風在有效期間每一步打所有碰到的活車，包含隊友和射手。
  #advanceBlasts(cars) {
    for (const blast of this.#blasts) {
      for (const car of cars) {
        if (car.hp <= 0 || car.removed) continue;
        this.#world.hit(car, blast, blast.radius);
      }
      blast.left--;
    }
    this.#blasts = this.#blasts.filter(blast => blast.left > 0);
  }
}
