import { Hazards, LOW_HEIGHT } from './battle-hazards.mjs';
import { PISTOL, WEAPONS, attackKindOf, canAutoFire, clamp, deviceOn, targetable, usableWeapon, weaponStats } from './catalog.mjs';

export const SHOT_PITCH = 2; // 子彈最多前進這麼遠就檢查一次碰撞，避免穿過碰撞區。
// 不照射程消失、各有自己飛法的武器形式。
const FLIGHTS = ['missile', 'guided', 'cluster', 'lob', 'rocket'];
const AIRBURST = ['rocket', 'chute', 'bird']; // 同一槽還有這些在場上時，按鍵是操控它們，不能再射。
const PLACED = ['throw', 'smoke', 'napalm', 'flame']; // 放在場上的裝備（行為在 battle-hazards.mjs）。
const DEG = Math.PI / 180;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleDelta = (target, current) => Math.atan2(Math.sin(target - current), Math.cos(target - current));
// 點到線段 from–to 的距離。
const segmentDistance = (point, from, to) => {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const along = clamp(((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(point.x - from.x - dx * along, point.y - from.y - dy * along);
};

export class BattleEquipment {
  shots = [];
  // 這一步伸著的近戰光束與牽引光束，只給畫面用。
  #beams = [];
  #blasts = [];
  #barrages = [];
  #step = 0;
  #world;
  #hazards;
  // 這一步的數值表。
  #tuning;

  constructor(world) {
    this.#world = world;
    this.#hazards = new Hazards({ ...world, wallBetween: (from, to) => this.#wallBetween(from, to) }, {
      blast: (point, level, scale, steps) => this.blastAt(point, level, scale, steps),
      radius: (level, scale = 1) => this.#tuning.blasts[level].radius * scale,
      barrage: item => this.shots.push({ ...item, id: this.#world.nextId(), form: 'fuse', age: 0, z: 0, flown: 0, range: Infinity }),
      bounce: (item, car) => this.#bounce(item, car),
    });
  }

  begin(tuning) {
    this.#beams = [];
    this.#tuning = tuning;
    this.#step++;
  }

  firePistol(driver, { damage, speed, range, shotRadius }) {
    if (speed <= 0 || range <= 0) return;
    const { x, y, angle, team } = driver;
    const color = '#ffe2a8';
    this.shots.push({
      id: this.#world.nextId(), key: PISTOL.key, owner: driver.id, team, x, y, angle, color,
      attackKind: 'shell', damage, pitch: speed / 60, range, shotRadius, flight: range, flown: 0,
      hitStop: 1, invuln: 0, knockSteps: 0, knockForce: 0,
    });
    this.#world.addEffect({ kind: 'flash', x: x + 8 * Math.cos(angle), y: y + 8 * Math.sin(angle), angle, color, size: 8, life: .10 });
  }

  aimAndFire(car, cars, tuning) {
    const { input } = car;
    this.#aimTurret(car, cars, tuning);
    car.guns.forEach((gun, index) => {
      if (!gun || !WEAPONS[gun.key].ready) return;
      const spec = tuning.weapons[gun.key];
      const bit = 1 << index;
      // 特殊裝備不是武器：沒有自動發射，只照按鍵。
      if (!usableWeapon(gun)) return this.#device(car, gun, spec, bit);
      gun.cd = Math.max(0, gun.cd - 1);
      const auto = gun.auto === true && canAutoFire(gun, tuning);
      // 自動的近戰武器等敵人搆得到才出手，不對著空氣耗電；放置型等敵人靠近掛載的那一邊才放。
      const autoNow = auto && (!['melee', 'stab', ...PLACED].includes(spec.form) || this.#inReach(car, cars, gun, spec));
      const held = Boolean(input.fire & bit) || autoNow;
      if (spec.form === 'melee') return this.#melee(car, cars, gun, spec, held, tuning);
      if (spec.form === 'tractor') return this.#tractor(car, cars, gun, spec, held, tuning);
      if (spec.form === 'rocket' && this.#command(car, cars, gun, spec, index, tuning, autoNow)) return;
      if (spec.place === 'remote' && this.#remote(car, gun, index)) return;
      // 新按下可以比按住提早 tapAhead 步。
      const triggered = ((input.press & bit) && gun.cd <= (spec.tapAhead ?? 0)) ||
        (gun.cd === 0 && (autoNow || (spec.mode === 'auto' && (input.fire & bit))));
      // 自己上一發還在場上就打不出下一發（電漿火球、換位雷射）；放置型有場上數量上限（地雷、油漬、火舌）。
      const waiting = spec.single && this.shots.some(shot => shot.owner === car.id && shot.slot === index) ||
        spec.limit && this.#hazards.mine(car.id, index).length >= spec.limit;
      // 自動發射只讓彈藥無限，用電的照樣要有電。
      if (triggered && !waiting && (auto || gun.ammo !== 0) && this.#powered(car, spec.cost)) this.#fire(car, cars, gun, spec, index, tuning);
      // 連發打到一半停手超過一組的冷卻時間，下次重新從第一發算起。
      else if (gun.fired && gun.cd === 0 && !(input.fire & bit) && ++gun.idle >= spec.cooldown) gun.fired = 0;
    });
  }

  // 按住類：開著時每步先扣電，放開或電池用完就關；沒開時倒數再啟動延遲（原作 0x0605E040 起各裝置共用的寫法）。
  #device(car, gun, spec, bit) {
    const held = Boolean(car.input.fire & bit);
    const pressed = Boolean(car.input.press & bit);
    if (spec.form === 'horn') {
      if (pressed) {
        this.#world.honk(spec.gestureSteps);
        this.#world.addEffect({ kind: 'horn', id: this.#world.nextId(), x: car.x, y: car.y, size: car.radius, life: .3, color: car.color });
      }
      return;
    }
    if (spec.form === 'dash') return this.#dash(car, gun, spec, pressed);
    if (gun.active) {
      car.battery = Math.max(0, car.battery - spec.drain);
      if (!held || !car.battery) {
        Object.assign(gun, { active: false, cd: car.battery ? spec.cooldown : spec.emptyCooldown });
        return;
      }
    } else {
      gun.cd = Math.max(0, gun.cd - 1);
      if (!held || gun.cd > 0 || !this.#powered(car, spec.drain)) return;
      gun.active = true;
      car.battery -= spec.drain;
    }
    if (spec.rotate) car.angle += spec.rotate * DEG;
  }

  // 衝刺：速度直接設成 boost、行進方向改成車頭；duration 步後降回基準速度，這之前不能再按。
  #dash(car, gun, spec, pressed) {
    if (gun.cd > 0) {
      if (--gun.cd > 0) return;
      car.speed = car.refSpeed;
    }
    if (!pressed || !this.#powered(car, spec.cost)) return;
    car.battery -= spec.cost;
    gun.cd = spec.duration;
    Object.assign(car, { speed: spec.boost, moveAngle: car.angle, boost: 16 });
  }

  // 反射護盾彈回：以車中心到命中點的方向做鏡面反射。之後幾步打不到車，而且打得到原本的射手。
  #bounce(item, car) {
    const normal = Math.atan2(item.y - car.y, item.x - car.x);
    item.angle = angleDelta(2 * normal + Math.PI - item.angle, 0);
    item.reflected = true;
    item.deaf = this.#tuning.weapons.reflectShield.bounceDelay;
  }

  // 降落傘炸彈與神鳥的子彈還在場上時：再按一次引爆一顆／叫它們俯衝。自動發射的神鳥在敵人進入俯衝範圍時才俯衝。
  // gun.followUp 給戰鬥面板顯示現在按下去會做什麼。回傳 true 表示這一槽這一步不能發射。
  #command(car, cars, gun, spec, index, tuning, autoNow) {
    const live = this.shots.filter(shot => shot.owner === car.id && shot.slot === index && AIRBURST.includes(shot.form) && shot.range);
    const chutes = live.filter(shot => shot.form === 'chute');
    const waiting = live.filter(shot => shot.form === 'bird' && shot.wait === null);
    gun.followUp = chutes.length ? 'detonate' : waiting.length ? 'dive' : null;
    if (!live.length) return false;
    const pressed = Boolean(car.input.press & 1 << index);
    if (pressed && chutes.length) {
      const picked = chutes[Math.floor(this.#world.random() * chutes.length)];
      this.#explode(picked, true, tuning);
      picked.range = 0;
    }
    const inReach = () => waiting.some(bird => cars.some(other => other.team !== car.team && targetable(other) && distance(bird, other) <= bird.diveReach));
    if (waiting.length && (pressed || autoNow && inReach())) this.#dive(waiting);
    return true;
  }

  // 遙控炸彈在場上時按鍵是引爆。回傳 true 表示這一槽這一步不能再放。
  #remote(car, gun, index) {
    const live = this.#hazards.mine(car.id, index);
    gun.followUp = live.length ? 'detonate' : null;
    // 簡化版電腦的按鍵不算引爆（它每一步都在按），靠敵車靠近自己爆；照原作打法的電腦自己挑時機按。
    if ((car.team === 0 || car.cpu) && car.input.press & 1 << index) live.forEach(item => this.#hazards.detonate(item));
    return live.length > 0;
  }

  // 這一槽放出去的遙控炸彈：還在不在、落地的有沒有敵車進到爆炸範圍。
  remoteStatus(car, slot, cars) {
    const live = this.#hazards.mine(car.id, slot);
    const near = live.some(item => {
      if (item.flying) return false;
      const radius = this.#tuning.blasts[item.blast].radius * (item.blastScale ?? 1);
      return cars.some(other => other.team !== car.team && targetable(other) && distance(other, item) <= radius);
    });
    return { live: live.length > 0, near };
  }

  // 車身中心 radius 內有沒有攻擊：敵方飛行中的彈體、爆風、火焰、還在空中的投擲物，或開著發熱裝置的敵車。
  threatNear(car, radius, cars) {
    const close = point => distance(car, point) <= radius;
    return this.shots.some(shot => shot.team !== car.team && !shot.hidden && close(shot)) ||
      this.#blasts.some(close) ||
      this.#hazards.items.some(item => item.team !== car.team && (item.flying || item.kind === 'fire' || item.kind === 'flame') && close(item)) ||
      cars.some(other => other.team !== car.team && other.hp > 0 && !other.removed && deviceOn(other, 'heat') && close(other));
  }

  // B 型要辨識攻擊種類，並知道往哪邊閃躲。
  incomingThreat(car, radius, cars, accepts = _kind => true) {
    let closest = null;
    let range = radius;
    const consider = (point, kind, gap = distance(car, point)) => {
      if (gap > range || !accepts(kind)) return;
      closest = { x: point.x, y: point.y, kind };
      range = gap;
    };
    for (const shot of this.shots) {
      if (shot.team !== car.team && !shot.hidden && shot.range > 0) consider(shot, attackKindOf(shot));
    }
    for (const blast of this.#blasts) consider(blast, 'blast');
    for (const item of this.#hazards.items) {
      if (item.team !== car.team && !item.gone && (item.blast || item.burn || item.kind === 'hole')) consider(item, attackKindOf(item));
    }
    for (const beam of this.#beams) {
      if (beam.team === car.team || beam.team === undefined) continue;
      const end = { x: beam.x + Math.cos(beam.angle) * beam.length, y: beam.y + Math.sin(beam.angle) * beam.length };
      consider(beam, attackKindOf({ key: beam.kind }), segmentDistance(car, beam, end));
    }
    for (const other of cars) {
      if (other.team !== car.team && other.hp > 0 && !other.removed && deviceOn(other, 'heat')) consider(other, 'heat');
    }
    return closest;
  }

  // 依序出發，每顆隔 diveGap 步。
  #dive(birds) {
    birds.forEach((bird, order) => { bird.wait = order * bird.diveGap; });
  }

  #powered(car, cost) {
    return !cost || car.battery >= cost;
  }

  // 近戰光束：按住且有電時伸出，每步耗電並打一次（停頓與無敵期間打不到）；收起後要等 cooldown 步。
  #melee(car, cars, gun, spec, held, tuning) {
    if (!held || gun.cd > 0 || !this.#powered(car, spec.drain)) {
      if (gun.active) Object.assign(gun, { active: false, cd: spec.cooldown });
      return;
    }
    gun.active = true;
    car.battery -= spec.drain;
    for (const { x, y, angle } of this.#strikeLines(car, gun, spec)) {
      this.#beams.push({ kind: gun.key, x, y, angle, length: spec.reach, color: spec.color, team: car.team });
    }
    this.#strikeAhead(car, cars, gun, spec, tuning);
  }

  // 近戰的打擊線：從車身中心往掛載方向；有 gap 的（電鋸）左右各一條。
  #strikeLines(car, gun, spec) {
    const angle = car.angle + (gun.mount === 'rear' ? Math.PI : 0);
    return (spec.gap ? [-spec.gap, spec.gap] : [0])
      .map(side => ({ x: car.x - Math.sin(angle) * side, y: car.y + Math.cos(angle) * side, angle }));
  }

  // 打擊線上碰得到的每一台車打一次；牆後面打不到。
  #strikeAhead(car, cars, gun, spec, tuning) {
    // 近戰被反射護盾「彈回」只是擋掉，沒有彈體可以彈。
    const attack = { ...spec, key: gun.key, damage: weaponStats(gun, car, tuning).damage };
    for (const other of cars) {
      if (other === car || other.hp <= 0 || other.removed) continue;
      const side = this.#reachedSide(car, other, gun, spec);
      if (side) this.#world.strike(other, attack, side, car);
    }
    for (const line of this.#strikeLines(car, gun, spec)) {
      for (const point of this.#along(car, line, spec)) this.#disturb(point.x, point.y, spec.shotRadius, attack, gun);
    }
  }

  // 打擊線上要檢查的點，由近到遠；撞到牆就停，偏到車身旁邊的鋸片和車身之間隔著牆就整條打不出去。
  *#along(car, line, spec) {
    if (this.#wallBetween(car, line)) return;
    for (let reach = SHOT_PITCH * 10; ; reach += SHOT_PITCH) {
      const at = Math.min(reach, spec.reach);
      const x = line.x + Math.cos(line.angle) * at;
      const y = line.y + Math.sin(line.angle) * at;
      if (this.#world.blocked(x, y)) return;
      yield { x, y };
      if (at === spec.reach) return;
    }
  }

  // 打擊線碰到 other 的哪一面（'front'／'rear'），碰不到是 null。
  #reachedSide(car, other, gun, spec) {
    let side = null;
    for (const line of this.#strikeLines(car, gun, spec)) {
      for (const { x, y } of this.#along(car, line, spec)) {
        const touched = this.#world.touch(other, x, y, spec.shotRadius);
        if (touched === 'rear') side = 'rear';
        else side ??= touched;
      }
    }
    return side;
  }

  #inReach(car, cars, gun, spec) {
    const near = PLACED.includes(spec.form) ? other => this.#inDropRange(car, other, gun, spec) : other => this.#reachedSide(car, other, gun, spec);
    return cars.some(other => other.team !== car.team && targetable(other) && near(other));
  }

  // 敵人在掛載方向左右 dropAngle 度內、而且夠近（火焰槍看火舌搆得到的距離）。
  #inDropRange(car, other, gun, spec) {
    const { dropRange, dropAngle } = this.#tuning.battle;
    const range = spec.form === 'flame' ? spec.reach + spec.tip + spec.shotRadius + other.radius : dropRange;
    const mounted = car.angle + (gun.mount === 'rear' ? Math.PI : 0);
    return distance(car, other) <= range && Math.abs(angleDelta(Math.atan2(other.y - car.y, other.x - car.x), mounted)) <= dropAngle * DEG;
  }

  // 牽引光束：伸到底後，車頭前方 anchor 點處把附近的車（隊友也算）吸過去。
  #tractor(car, cars, gun, spec, held, tuning) {
    if (!held || gun.cd > 0 || !this.#powered(car, spec.drain)) {
      if (gun.held) Object.assign(gun, { held: 0, cd: this.#powered(car, spec.drain) ? spec.cooldown : spec.emptyCooldown });
      return;
    }
    gun.held = (gun.held ?? 0) + 1;
    car.battery -= spec.drain;
    const angle = car.angle + (gun.mount === 'rear' ? Math.PI : 0);
    const anchor = { x: car.x + Math.cos(angle) * spec.anchor, y: car.y + Math.sin(angle) * spec.anchor };
    this.#beams.push({ kind: gun.key, x: car.x, y: car.y, angle, length: spec.anchor * Math.min(1, gun.held / spec.extendSteps), color: spec.color });
    if (gun.held <= spec.extendSteps) return;
    for (const other of cars) {
      if (other === car || other.hp <= 0 || other.removed) continue;
      this.#world.pull(other, anchor, spec.pullRadius, spec.pullForce);
    }
  }

  viewBeams() {
    return this.#beams.map(({ team, ...beam }) => beam);
  }

  advance(cars, tuning) {
    for (const burst of this.#barrages) {
      if (burst.created < this.#step) this.#barrage(burst, tuning);
    }
    this.#barrages = this.#barrages.filter(burst => burst.range > 0);
    this.#advanceShots(cars, tuning);
    this.#hazards.advance(cars, this.shots);
    this.#advanceBlasts(cars);
  }

  viewHazards() {
    return this.#hazards.view();
  }

  viewShots() {
    return this.shots.filter(shot => !shot.hidden).map(({ id, x, y, angle, color, team, key, form, flown, flight, z }) =>
      ({ id, x, y, angle, color, team, key, form, height: z ?? 0, drop: flown > flight }));
  }

  // T 級主砲的砲塔角度相對於車頭。砲塔對準最近的敵人，沒有敵人時轉回車頭。
  // 按住該槽的發射鍵時停止轉向（原作 0x0605D03C）。
  #aimTurret(car, cars, tuning) {
    const slot = car.guns.findIndex(gun => gun && WEAPONS[gun.key].turret);
    if (slot < 0) { car.turret = 0; return; }
    if (car.input.fire & 1 << slot) return;
    const enemies = cars.filter(other => other.team !== car.team && targetable(other));
    const target = enemies.length ? enemies.reduce((closest, next) => distance(car, next) < distance(car, closest) ? next : closest) : null;
    const { turretTurn, turretReturn } = tuning.battle;
    const rate = (target ? turretTurn : turretReturn) * DEG;
    const wanted = target ? Math.atan2(target.y - car.y, target.x - car.x) - car.angle : 0;
    car.turret = angleDelta(car.turret + clamp(angleDelta(wanted, car.turret), -rate, rate), 0);
  }

  #fire(car, cars, gun, spec, index, tuning) {
    const angle = car.angle + (gun.mount === 'rear' ? Math.PI : 0) + (WEAPONS[gun.key].turret ? car.turret : 0);
    // 主砲的砲口在車前方，距離隨車身大小；其他武器在固定的距離，依槽位左右錯開。
    const { size, scale } = tuning.cars[car.kind].hit;
    const forward = spec.muzzle ? spec.muzzle * size * scale / 256 / 65536 : 26;
    const side = spec.muzzle ? 0 : (index % 3 - 1) * 8;
    let x = car.x + Math.cos(angle) * forward - Math.sin(car.angle) * side;
    let y = car.y + Math.sin(angle) * forward + Math.cos(car.angle) * side;
    // 步行的駕駛可以貼到砲口和車身之間；子彈從他身上開始算，才不會越過他。
    const near = cars.find(unit => unit.foot && unit.hp > 0 && segmentDistance(unit, car, { x, y }) <= unit.radius);
    if (near) ({ x, y } = near);
    const { damage, cooldown } = weaponStats(gun, car, tuning);
    gun.cd = Math.round(cooldown);
    if (spec.burst) {
      gun.fired = (gun.fired ?? 0) + 1;
      gun.idle = 0;
      if (gun.fired < spec.burst) gun.cd = spec.burstInterval;
      else gun.fired = 0;
    }
    if (spec.cost) car.battery -= spec.cost;
    if (PLACED.includes(spec.form)) {
      if (gun.ammo != null && gun.auto !== true) gun.ammo--;
      this.#hazards.deploy(car, { ...spec, damage }, gun.key, index, angle, this.#dropPoint(car, angle, spec.launch ?? 0));
      return;
    }
    // 打樁槍沒有彈體：當場往前刺一下。
    if (spec.form === 'stab') {
      if (gun.ammo != null && gun.auto !== true) gun.ammo--;
      this.#strikeAhead(car, cars, gun, spec, tuning);
      for (const line of this.#strikeLines(car, gun, spec)) {
        this.#world.addEffect({ kind: 'stab', key: gun.key, ...line, length: spec.reach, size: 12, life: .15, color: spec.color });
      }
      return;
    }
    // 砲口和車身之間的牆或低空障礙物先吃掉這一擊。
    const clearsCover = spec.form === 'rocket' || spec.form === 'swap' || (spec.height ?? 0) > LOW_HEIGHT;
    const wall = this.#wallBetween(car, { x, y }, clearsCover ? undefined : spec.shotRadius);
    // 自動發射與電腦車（ammo: null）彈藥無限；霰彈一顆耗 1 彈，剩不到一整組就射剩下的。
    const spends = gun.ammo != null && gun.auto !== true;
    const pellets = Math.min(spec.pellets ?? 1, spends ? gun.ammo : Infinity);
    if (spends) gun.ammo -= pellets;
    for (let pellet = 0; pellet < pellets; pellet++) {
      // 第一顆正前，之後左、右各偏 spread 度。
      const turned = angle + (pellet ? (pellet % 2 ? -1 : 1) * Math.ceil(pellet / 2) * spec.spread * DEG : 0);
      // marks 記下貫穿光束打過誰、打的哪一面。
      const shot = { ...spec, id: this.#world.nextId(), owner: car.id, team: car.team, key: gun.key, slot: index, x, y, angle: turned, damage, pitch: spec.speed / 60, flown: 0, marks: {} };
      if (wall?.obstacle) {
        this.#world.hitObstacles(wall.x, wall.y, shot.shotRadius, shot, shot);
        if (shot.pierce) {
          Object.assign(shot, { x: wall.x, y: wall.y });
          this.shots.push(shot);
          continue;
        }
      }
      if (FLIGHTS.includes(spec.form)) {
        Object.assign(shot, { range: Infinity, flight: Infinity, age: 0, z: spec.height ?? 0, vz: spec.rise ?? 0, lead: angle - car.angle });
        // 母彈和往上射的飛彈貼著牆射：母彈直接撞壞，往上射的改從車身中心升空。
        if (wall && spec.form === 'cluster') continue;
        if (wall && spec.form === 'rocket') Object.assign(shot, { x: car.x, y: car.y });
        else if (wall) {
          Object.assign(shot, wall);
          if (spec.form === 'lob') this.#land(shot);
          else {
            this.#explode(shot, false, tuning);
            continue;
          }
        }
        this.shots.push(shot);
      } else if (wall) this.#explode({ ...shot, ...wall }, false, tuning);
      else this.shots.push(shot);
    }
    this.#world.addEffect({ kind: 'flash', ...(wall ?? { x, y }), angle, size: 17, life: .10, color: spec.color });
  }

  // 放置型的出手位置：車身中心往 angle 方向 length 點；中間有牆就停在牆前。
  #dropPoint(car, angle, length) {
    const point = { x: car.x + Math.cos(angle) * length, y: car.y + Math.sin(angle) * length };
    const wall = this.#wallBetween(car, point);
    return wall ? { x: wall.x - Math.cos(angle) * SHOT_PITCH, y: wall.y - Math.sin(angle) * SHOT_PITCH } : point;
  }

  // from 走到 to（含 to）路上第一個在牆裡的點；沒有牆是 null。
  #wallBetween(from, to, obstacleRadius = undefined) {
    const count = Math.ceil(distance(from, to) / SHOT_PITCH);
    for (let i = 1; i <= count; i++) {
      const x = from.x + (to.x - from.x) * i / count;
      const y = from.y + (to.y - from.y) * i / count;
      if (this.#world.blocked(x, y)) return { x, y };
      if (obstacleRadius !== undefined && this.#world.obstacleAt(x, y, obstacleRadius)) return { x, y, obstacle: true };
    }
    return null;
  }

  #advanceShots(cars, tuning) {
    const born = [];
    for (const shot of this.shots) {
      // 同一步裡被引爆的彈體不再飛。
      if (!shot.range) continue;
      if (shot.deaf) shot.deaf--;
      if (shot.form === 'missile' || shot.form === 'guided') this.#fly(shot, cars, tuning);
      else if (shot.form === 'cluster') this.#carry(shot, cars, born);
      else if (shot.form === 'lob') this.#lob(shot, cars);
      else if (shot.form === 'fuse') this.#barrage(shot, tuning);
      else if (shot.form === 'rocket') this.#climb(shot, born);
      else if (shot.form === 'chute') this.#drift(shot, cars, tuning);
      else if (shot.form === 'bird') this.#bird(shot, cars);
      else this.#bullet(shot, cars, tuning);
    }
    this.shots = this.shots.filter(shot => shot.flown < shot.range).concat(born);
  }

  // 往前走 travel 點，逐段檢查牆和車（射手本人除外；停頓或無敵中的車會讓彈體穿過）。
  // 停下來時回傳 'wall' 或 'car'，走完回傳 null。
  #travel(shot, cars, travel) {
    while (travel > 0) {
      const part = Math.min(SHOT_PITCH, travel);
      travel -= part;
      shot.x += Math.cos(shot.angle) * part;
      shot.y += Math.sin(shot.angle) * part;
      if (this.#world.blocked(shot.x, shot.y)) return 'wall';
      if (this.#contact(shot, cars)) return 'car';
      if (this.#obstructed(shot)) return 'object';
    }
    return null;
  }

  // 低空的彈體打到放置物或降落傘炸彈會引爆它（貫穿光束繼續飛）；飛彈、高爆彈與母彈進到煙幕裡就爆。
  #obstructed(shot) {
    if ((shot.z ?? 0) > LOW_HEIGHT) return false;
    if (shot.form !== 'swap' && this.#disturb(shot.x, shot.y, shot.shotRadius, shot, shot) && !shot.pierce) return true;
    return Boolean(shot.blast || shot.form === 'cluster' || shot.form === 'lob') && this.#hazards.smoked(shot.x, shot.y);
  }

  // 一次攻擊掃到的放置物與降落傘炸彈。爆風和火焰不引爆降落傘炸彈（同一批才不會互相引爆）。
  #disturb(x, y, radius, attack, source) {
    let touched = this.#hazards.disturb(x, y, radius, attack, source);
    touched = this.#world.hitObstacles(x, y, radius, attack, attack) || touched;
    if (attack.blasting || attack.burn) return touched;
    for (const shot of this.shots) {
      if (shot.form !== 'chute' || !shot.range || Math.hypot(shot.x - x, shot.y - y) > radius + shot.shotRadius) continue;
      this.#explode(shot, false, this.#tuning);
      shot.range = 0;
      touched = true;
    }
    return touched;
  }

  // 剛彈回來的彈體暫時打不到車；彈回過的打得到射手自己。
  #contact(shot, cars) {
    if (shot.deaf) return false;
    return cars.some(car => (car.id !== shot.owner || shot.reflected) && car.hp > 0 && !car.removed && this.#strikeWith(shot, car));
  }

  // 子彈、砲彈與光束：直線飛到射程盡頭。
  #bullet(shot, cars, tuning) {
    if (shot.form === 'swap') this.#home(shot, cars);
    const travel = Math.min(shot.pitch, shot.range - shot.flown);
    shot.flown += travel;
    const stop = this.#travel(shot, cars, travel);
    if (stop) {
      this.#explode(shot, stop === 'car', tuning);
      shot.range = 0;
    }
    // 飛到射程盡頭就是落地，高爆彈照樣爆炸。
    if (shot.range && shot.flown >= shot.range) this.#explode(shot, false, tuning);
    // 電漿火球：移動後減速到最低速，時間到就消失。
    if (shot.form === 'plasma') {
      shot.pitch = Math.max(shot.minSpeed / 60, shot.pitch * shot.decay);
      if (--shot.life <= 0) shot.range = 0;
    }
  }

  #accelerate(shot) {
    shot.pitch = Math.min(shot.topSpeed / 60, shot.pitch + shot.accel / 60);
  }

  // 飛彈：自動追蹤的找目標，手動導引的跟著發射者的車頭（發射者倒下後直飛）。撞到東西或時間到就爆炸。
  #fly(shot, cars, tuning) {
    shot.age++;
    this.#accelerate(shot);
    if (shot.form === 'guided') {
      const owner = cars.find(car => car.id === shot.owner && car.hp > 0 && !car.removed);
      if (owner) this.#steer(shot, owner.angle + shot.lead, shot.turn);
    } else if (shot.age % shot.turnEvery === 0) this.#home(shot, cars, shot.cone);
    const stop = this.#travel(shot, cars, shot.pitch);
    if (!stop && shot.age < shot.life) return;
    this.#explode(shot, stop === 'car', tuning);
    shot.range = 0;
  }

  // 多彈頭的母彈：直飛，撞到東西就沒了；飛 split 步後分裂成追蹤飛彈。
  #carry(shot, cars, born) {
    shot.age++;
    if (this.#travel(shot, cars, shot.pitch)) {
      shot.range = 0;
      return;
    }
    if (shot.age < shot.split) return;
    shot.range = 0;
    for (const spread of shot.spreadAngles) {
      born.push({
        ...shot, id: this.#world.nextId(), form: 'missile', angle: shot.angle + spread * DEG, pitch: shot.childSpeed / 60,
        life: shot.childLife, age: 0, range: Infinity,
      });
    }
  }

  // 拋物線：落地或撞到東西就停下來，等著連續爆炸。
  #lob(shot, cars) {
    shot.age++;
    this.#accelerate(shot);
    shot.z += shot.vz;
    shot.vz -= shot.gravity;
    if (this.#travel(shot, cars, shot.pitch) || shot.z <= 0 || shot.age >= shot.life) this.#land(shot);
  }

  #land(shot) {
    if (!shot.hole) return void Object.assign(shot, { form: 'fuse', age: 0, z: 0 });
    this.#hazards.openHole(shot);
    shot.range = 0;
  }

  // 落地 delay 步後一次大爆炸，之後每 ringGap 步在三圈上各炸一個。
  #barrage(shot, tuning) {
    const step = ++shot.age - shot.delay;
    const count = shot.rings.length * 4;
    if (step < 0 || step % shot.ringGap) return;
    const index = step / shot.ringGap - 1;
    const level = shot.blastLevel ?? 'huge';
    const blast = tuning.blasts[level];
    let { x, y } = shot;
    if (index >= 0) {
      const ring = Math.floor(index / 4);
      const angle = shot.angle + ((index % 4) * 90 + ring * 45) * DEG;
      x += Math.cos(angle) * shot.rings[ring];
      y += Math.sin(angle) * shot.rings[ring];
    }
    const radius = index < 0 ? shot.bigRadius : shot.ringRadius;
    this.#blasts.push({ ...blast, radius, x, y, left: blast.groundSteps, blasting: true });
    this.#world.addEffect({ kind: 'blast', level, air: false, x, y, size: radius, zoom: blast.radius ? radius / blast.radius : 1, life: .35, color: '#ffb347' });
    shot.hidden = true;
    if (index >= count - 1) shot.range = 0;
  }

  arenaBarrage({ x, y }, { rings, delay, ringGap, centerScale, blast }) {
    const spec = this.#tuning.blasts[blast];
    if (!spec) return;
    this.#barrages.push({ x, y, rings, delay: Math.max(1, Math.round(delay)), ringGap: Math.max(1, Math.round(ringGap)),
      angle: 0, bigRadius: spec.radius * centerScale, ringRadius: spec.radius, blastLevel: blast,
      created: this.#step, age: 0, range: Infinity });
  }

  fireAt(point, spec) {
    this.#hazards.fireAt(point, spec);
  }

  // 往上射的飛彈：升到頂點後往車頭的 X 字 4 個方向放出子彈。升空中碰不到任何東西；水平方向碰到牆就停住。
  #climb(shot, born) {
    shot.age++;
    const left = Math.max(0, 1 - shot.age / shot.climb);
    shot.z = shot.apex * (1 - left * left);
    const x = shot.x + Math.cos(shot.angle) * shot.pitch;
    const y = shot.y + Math.sin(shot.angle) * shot.pitch;
    if (!this.#world.blocked(x, y)) Object.assign(shot, { x, y });
    if (shot.age < shot.climb) return;
    shot.range = 0;
    for (let order = 0; order < 4; order++) {
      const child = {
        ...shot, id: this.#world.nextId(), form: shot.carries, angle: shot.angle + (45 + order * 90) * DEG, pitch: shot.dropSpeed / 60,
        age: 0, range: Infinity,
      };
      if (child.form === 'chute') child.sink = shot.fall + this.#world.random() * shot.fallRandom;
      else Object.assign(child, { wait: null, apexX: shot.x, apexY: shot.y });
      born.push(child);
    }
  }

  // 降落傘炸彈：往外飄一段再慢慢降落；降到車的高度碰到車、或落地時爆炸。
  #drift(shot, cars, tuning) {
    shot.age++;
    shot.pitch = Math.max(shot.minSpeed / 60, shot.pitch - shot.decel / 60);
    const x = shot.x + Math.cos(shot.angle) * shot.pitch;
    const y = shot.y + Math.sin(shot.angle) * shot.pitch;
    if (!this.#world.blocked(x, y)) Object.assign(shot, { x, y });
    shot.z -= shot.sink;
    const touched = shot.z <= LOW_HEIGHT && (this.#world.hitObstacles(shot.x, shot.y, shot.shotRadius, shot, shot) || cars.some(car =>
      car.id !== shot.owner && car.hp > 0 && !car.removed && this.#world.touch(car, shot.x, shot.y, shot.shotRadius) !== null));
    if (!touched && shot.z > 0) return;
    this.#explode(shot, touched, tuning);
    shot.range = 0;
  }

  // 神鳥的子彈頭：散開、繞著頂點轉，收到俯衝命令（或發射者倒下）後下降並衝向 diveReach 內最近的敵車。
  #bird(shot, cars) {
    shot.age++;
    if (shot.wait === null && !cars.some(car => car.id === shot.owner && car.hp > 0 && !car.removed)) {
      this.#dive(this.shots.filter(other => other.owner === shot.owner && other.slot === shot.slot && other.form === 'bird' && other.wait === null));
    }
    if (shot.age <= shot.scatter) {
      shot.x += Math.cos(shot.angle) * shot.pitch;
      shot.y += Math.sin(shot.angle) * shot.pitch;
      return;
    }
    if (shot.wait === null || shot.wait > 0) {
      if (shot.wait !== null) shot.wait--;
      const [dx, dy] = [shot.x - shot.apexX, shot.y - shot.apexY];
      const around = Math.atan2(dy, dx) + shot.orbit * DEG;
      const radius = Math.hypot(dx, dy);
      shot.x = shot.apexX + Math.cos(around) * radius;
      shot.y = shot.apexY + Math.sin(around) * radius;
      shot.angle = around + Math.PI / 2;
      return;
    }
    shot.z -= shot.fall;
    const target = this.#nearest(shot, cars.filter(car => distance(shot, car) <= shot.diveReach));
    if (target) {
      shot.angle = Math.atan2(target.y - shot.y, target.x - shot.x);
      const move = Math.min(shot.pitch, distance(shot, target));
      shot.x += Math.cos(shot.angle) * move;
      shot.y += Math.sin(shot.angle) * move;
    }
    if (shot.z <= LOW_HEIGHT && this.#contact(shot, cars)) shot.range = 0;
    else if (shot.z <= 0) {
      this.#world.addEffect({ kind: 'hit', x: shot.x, y: shot.y, size: 22, life: .2, color: shot.color });
      shot.range = 0;
    }
  }

  // 彈體碰車：回傳 true 表示這一發到此為止。
  #strikeWith(shot, car) {
    if (shot.pierce) {
      this.#pierce(shot, car);
      return false;
    }
    if (shot.form === 'swap') {
      // 換位雷射只怕反射護盾；彈回來打到射手自己也換不了位。
      if (car.id === shot.owner || this.#world.touch(car, shot.x, shot.y, shot.shotRadius) === null) return false;
      if (!this.#world.reflects(car)) return this.#world.swap(shot.owner, car, shot.stopSteps);
      this.#bounce(shot, car);
      return false;
    }
    const hit = this.#world.hit(car, shot, shot.shotRadius);
    if (hit === 'reflect') {
      this.#bounce(shot, car);
      return false;
    }
    if (hit === 'hurt' && shot.form === 'plasma') this.#world.slow(car, shot);
    return Boolean(hit);
  }

  // 貫穿光束對每台車最多打兩次：進去時打碰到的那一面，飛過車身中心後再打另一面（原作量到的是正背面各一次）。
  #pierce(shot, car) {
    const mark = shot.marks[car.id];
    if (mark === 'done') return;
    const side = this.#world.touch(car, shot.x, shot.y, shot.shotRadius);
    if (!side) return;
    // 被彈回去的貫穿光束重新算：對同一台車又能打兩次。
    const strike = (face, from) => {
      const result = this.#world.strike(car, shot, face, from);
      if (result !== 'reflect') return result;
      this.#bounce(shot, car);
      shot.marks = {};
      return false;
    };
    if (!mark) {
      if (strike(side, shot)) shot.marks[car.id] = side;
      return;
    }
    const [ux, uy] = [Math.cos(shot.angle), Math.sin(shot.angle)];
    if ((shot.x - car.x) * ux + (shot.y - car.y) * uy <= 0) return;
    // 穿出時的擊退照樣往光束飛的方向。
    const from = { x: car.x - ux, y: car.y - uy };
    if (strike(mark === 'front' ? 'rear' : 'front', from)) shot.marks[car.id] = 'done';
  }

  // cars 裡離彈體最近的活著的敵車；沒有是 null。
  #nearest(shot, cars) {
    const enemies = cars.filter(car => car.team !== shot.team && targetable(car));
    return enemies.length ? enemies.reduce((closest, next) => distance(shot, next) < distance(shot, closest) ? next : closest) : null;
  }

  #steer(shot, wanted, degrees) {
    const rate = degrees * DEG;
    shot.angle += clamp(angleDelta(wanted, shot.angle), -rate, rate);
  }

  // 轉向最近的敵車，一次最多 turn 度；給 cone 時只找飛行方向左右 cone 度內的。
  #home(shot, cars, cone = 180) {
    const ahead = cars.filter(car => Math.abs(angleDelta(Math.atan2(car.y - shot.y, car.x - shot.x), shot.angle)) <= cone * DEG);
    const target = this.#nearest(shot, ahead);
    if (target) this.#steer(shot, Math.atan2(target.y - shot.y, target.x - shot.x), shot.turn);
  }

  // 引爆時讀取當下的爆風數值。直擊的持續步數優先沿用彈體在發射時記下的數值。
  #explode(shot, direct, tuning) {
    const blast = tuning.blasts[shot.blast];
    if (!blast) return;
    const { x, y } = shot;
    this.#blasts.push({ ...blast, x, y, left: direct ? shot.blastSteps ?? blast.steps : blast.groundSteps, blasting: true });
    this.#world.addEffect({ kind: 'blast', level: shot.blast, air: direct, x, y, size: blast.radius, life: .35, color: '#ffb347' });
  }

  // 放置物的爆炸：半徑乘上倍率，steps 沒給時用落地的有效步數。
  blastAt({ x, y }, level, scale = 1, steps = undefined) {
    const blast = this.#tuning.blasts[level];
    if (!blast) return;
    const radius = blast.radius * scale;
    this.#blasts.push({ ...blast, radius, x, y, left: steps ?? blast.groundSteps, blasting: true });
    this.blastEffect({ x, y }, level, scale);
  }

  blastEffect({ x, y }, level, scale = 1) {
    const size = this.#tuning.blasts[level].radius * scale;
    this.#world.addEffect({ kind: 'blast', level, air: false, x, y, size, zoom: scale, life: .35, color: '#ffb347' });
  }

  // 爆風在有效期間每一步打所有碰到的活車，包含隊友和射手。
  #advanceBlasts(cars) {
    for (const blast of this.#blasts) {
      this.#disturb(blast.x, blast.y, blast.radius, blast, blast);
      for (const car of cars) {
        if (car.hp <= 0 || car.removed) continue;
        this.#world.hit(car, blast, blast.radius);
      }
      blast.left--;
    }
    this.#blasts = this.#blasts.filter(blast => blast.left > 0);
  }
}
