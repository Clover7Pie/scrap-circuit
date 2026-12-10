import { arenaBlocked, arenaById, chooseArena } from './arena.mjs';
import { BOSSES, LEGACY_GROWTH, canAutoFire, clamp, defaultTuning, mergeTuning, weaponModifiers, weaponStats } from './catalog.mjs';

const TAU = Math.PI * 2;
const ENEMY_SPAWN_DISTANCE = 400;
const STOP = { throttle: 0, turn: 0, aim: null, fire: 0, press: 0 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const angleDelta = (target, current) => Math.atan2(Math.sin(target - current), Math.cos(target - current));

export class Battle {
  // tuning 是數值表（可只給要改的部分）；戰鬥邏輯所有數值只從這裡讀。
  constructor(players, floor, type, boss, random = Math.random, tuning = undefined, arena = chooseArena(type)) {
    this.random = random;
    this.tuning = mergeTuning(defaultTuning(), tuning);
    this.playerCount = players.length;
    this.arena = arenaById(arena);
    this.type = type;
    this.floor = floor;
    this.boss = boss;
    this.time = 0;
    this.sequence = 0;
    this.shots = [];
    this.mines = [];
    this.effects = [];
    this.cars = [];
    this.result = null;
    this.started = type === 'test' ? 0 : this.tuning.battle.startDelay;
    for (const player of players) this.addPlayer(player);
    if (type === 'test') {
      const { x, y } = this.arena.spawn;
      this.cars.push(this.enemy('dummy', x + 240, y - 60, 'fixed'), this.enemy('turret', x + 320, y + 80, 'fixed'));
    } else if (type === 'boss') {
      this.cars.push(this.enemy(BOSSES[boss].id, undefined, undefined, 'boss'));
    } else {
      const elite = type === 'elite';
      const rules = this.tuning.battle;
      const count = rules.enemyCountBase + Math.floor(floor / rules.enemyCountFloorStep) + (elite ? rules.enemyCountElite : 0) +
        (players.length - 1) * rules.enemyCountPerExtraPlayer;
      for (let index = 0; index < count; index++) {
        const kind = elite && index === 0 ? 'brute' : ['chaser', 'gunner', 'dart'][(floor + index) % 3];
        this.cars.push(this.enemy(kind, undefined, undefined, 'floor'));
      }
    }
  }

  // 換上新的數值表，場上的車立即套用；目前血量與彈藥不超過新上限。
  setTuning(tuning) {
    this.tuning = mergeTuning(defaultTuning(), tuning);
    for (const car of this.cars) {
      if (car.team === 0) {
        this.applyCarStats(car);
        for (const gun of car.guns) {
          const ammo = gun ? this.tuning.weapons[gun.key].ammo : undefined;
          if (ammo !== undefined && gun.ammo !== null) gun.ammo = Math.min(gun.ammo, ammo);
        }
      } else {
        car.maxHp = this.enemyMaxHp(car);
        car.radius = (car.rule === 'summon' ? this.tuning.bosses.spider.summon : this.enemyStats(car.kind)).radius;
      }
      car.hp = Math.min(car.hp, car.maxHp);
    }
  }

  enemyStats(kind) {
    return this.tuning.enemies[kind] ?? this.tuning.bosses[kind];
  }

  enemyMaxHp(car) {
    const { bosses, battle } = this.tuning;
    if (car.rule === 'boss') return bosses[car.kind].hp * (1 + battle.bossHpPerExtraPlayer * (this.playerCount - 1));
    if (car.rule === 'summon') return bosses.spider.summon.hp;
    const stats = this.tuning.enemies[car.kind];
    return stats.hp + (car.rule === 'floor' ? this.floor * (stats.hpPerFloor ?? 0) : 0);
  }

  // 玩家車的數值 = 數值表中的車種基本值 × 這位玩家的設備與詛咒倍率。
  applyCarStats(car) {
    const profile = this.tuning.cars[car.kind];
    const { mods } = car;
    car.maxHp = profile.hp + mods.bonusHp;
    car.radius = profile.radius;
    car.maxSpeed = profile.speed * mods.drive * mods.drag;
    car.accel = profile.accel * mods.springs;
    car.steer = profile.steer * mods.drive;
  }

  addPlayer(player) {
    if (this.cars.some(car => car.id === player.id)) return;
    const profile = this.tuning.cars[player.car];
    const position = this.cars.filter(car => car.team === 0).length;
    // 舊成長系統停用時，設備、詛咒、祝福與額外生命都不生效。
    const { gear, curses, blessing, bonusHp } = LEGACY_GROWTH ? player : { gear: [], curses: [], blessing: null, bonusHp: 0 };
    const count = kind => gear.filter(item => item === kind).length;
    const car = {
      id: player.id, name: player.name, team: 0, kind: player.car, color: player.color,
      ...this.playerSpot(position, profile.radius),
      angle: 0, speed: 0, radius: profile.radius, maxHp: 0, hp: 0,
      input: { ...STOP }, guns: player.slots.map(item => item ? { ...item, ammo: this.type === 'test' ? this.tuning.weapons[item.key].ammo ?? null : item.ammo, cd: 0 } : null),
      mods: { bonusHp, drive: 1 + count('drive') * .20, drag: curses.includes('drag') ? .88 : 1, springs: 1 + count('springs') * .15 },
      ...weaponModifiers(player, this.type === 'boss'),
      incoming: curses.includes('leak') ? 1.15 : 1,
      revive: 0, shield: 0, stun: 0, removed: false, build: gear.join(),
    };
    this.applyCarStats(car);
    car.hp = this.type === 'test' ? car.maxHp : Math.min(Math.max(player.hp, 1), car.maxHp);
    if (this.type === 'boss') {
      if (blessing === 'repair') car.hp = Math.min(car.hp + 35, car.maxHp);
      if (blessing === 'armor') car.shield = 8;
    }
    this.cars.push(car);
  }

  syncTest(players) {
    const ids = new Set(players.map(player => player.id));
    this.cars = this.cars.filter(car => car.team === 1 || ids.has(car.id));
    this.mines = this.mines.filter(mine => ids.has(mine.owner));
    for (const player of players) {
      const car = this.cars.find(entry => entry.id === player.id);
      const changed = car && (car.kind !== player.car || car.build !== (LEGACY_GROWTH ? player.gear : []).join() ||
        player.slots.some((item, i) => item?.id !== car.guns[i]?.id));
      if (changed) this.cars.splice(this.cars.indexOf(car), 1);
      this.addPlayer(player);
      const current = this.cars.find(entry => entry.id === player.id);
      if (changed) Object.assign(current, { x: car.x, y: car.y, angle: car.angle, speed: car.speed });
      current.color = player.color;
      for (const mine of this.mines) if (mine.owner === player.id) mine.color = player.color;
      current.name = player.name;
      current.guns.forEach((gun, index) => { if (gun) gun.auto = player.slots[index].auto; });
    }
  }

  // rule 決定血量怎麼從數值表算：floor 依樓層加成、boss 依人數加成、summon 是蛛后召喚的護衛、fixed 就是表上的值。
  // 沒指定位置時放在隨機空地，離玩家出生點至少 enemyMinDistance。
  enemy(kind, x, y, rule, color) {
    const stats = rule === 'summon' ? this.tuning.bosses.spider.summon : this.enemyStats(kind);
    [x, y] = x === undefined ? this.farSpot(stats.radius) : this.openSpot(x, y, stats.radius);
    const car = {
      id: 'e' + ++this.sequence, name: kind === 'dummy' ? '測試靶' : kind === 'turret' ? '發射靶' : '',
      kind, rule, x, y, hp: 0, maxHp: 0, color: stats.color, radius: stats.radius, team: 1, angle: Math.PI,
      home: { x, y }, speed: 0, shield: 0, stun: 0, attack: this.tuning.battle.enemyFirstShot + this.random(), telegraph: 0, dash: 0,
    };
    car.hp = car.maxHp = this.enemyMaxHp(car);
    return car;
  }

  // 玩家在出生點附近並排（車頭朝東，所以排在南北兩側）：第一位在出生點，其他人依序找最近的空位。
  playerSpot(position, radius) {
    const { x, y } = this.arena.spawn;
    const [dx, dy] = [[0, 0], [0, -64], [0, 64], [-64, 0]][position % 4];
    const [px, py] = this.openSpot(x + dx, y + dy, radius);
    return { x: px, y: py };
  }

  // 用戰鬥自己的亂數挑隨機空地：不碰牆、不壓到其他車、離玩家出生點夠遠；多次抽不到才從出生點對面往外找。
  farSpot(radius) {
    const { spawn, size } = this.arena;
    for (let attempt = 0; attempt < 400; attempt++) {
      const x = this.random() * size;
      const y = this.random() * size;
      if (Math.hypot(x - spawn.x, y - spawn.y) >= ENEMY_SPAWN_DISTANCE && this.isFree(x, y, radius)) return [x, y];
    }
    return this.openSpot(size - spawn.x, size - spawn.y, radius);
  }

  // 從指定位置往外一圈圈找，回傳最近一個不碰牆、也不和其他車重疊的位置。
  isFree(x, y, radius) {
    return !this.blocked(x, y, radius + 4) &&
      !this.cars.some(car => car.hp > 0 && !car.removed && Math.hypot(car.x - x, car.y - y) < car.radius + radius + 4);
  }

  openSpot(x, y, radius) {
    const free = (px, py) => this.isFree(px, py, radius);
    if (free(x, y)) return [x, y];
    for (let ring = 8; ring <= 480; ring += 8) {
      const steps = Math.max(8, Math.round(ring * TAU / 16));
      for (let i = 0; i < steps; i++) {
        const px = x + Math.cos(i * TAU / steps) * ring;
        const py = y + Math.sin(i * TAU / steps) * ring;
        if (free(px, py)) return [px, py];
      }
    }
    return [x, y];
  }

  setInput(id, input) {
    const car = this.cars.find(entry => entry.id === id);
    if (car) car.input = { ...input, press: car.input.press | input.press };
  }

  remove(id) {
    const car = this.cars.find(entry => entry.id === id);
    if (car) { car.removed = true; car.hp = 0; car.input = { ...STOP }; }
  }

  step(dt) {
    if (this.result) return;
    this.time += dt;
    if (this.started > 0) {
      this.started -= dt;
      return;
    }
    const alive = this.cars.filter(car => car.hp > 0 && !car.removed);
    const players = alive.filter(car => car.team === 0);
    for (const car of this.cars) {
      car.shield = Math.max(0, car.shield - dt);
      car.stun = Math.max(0, car.stun - dt);
      if (car.hp <= 0) {
        if (this.type === 'test' && !car.removed) this.resetDummy(car);
        if (this.type !== 'test' && car.team === 0 && !car.removed) this.tryRevive(car, players, dt);
        continue;
      }
      if (car.team === 0) this.control(car, dt);
      else this.think(car, players, dt);
    }
    this.separate(alive, dt);
    this.updateShots(dt);
    this.updateMines();
    for (const effect of this.effects) effect.life -= dt;
    this.effects = this.effects.filter(effect => effect.life > 0);
    if (this.type !== 'test') {
      if (!this.cars.some(car => car.team === 0 && car.hp > 0 && !car.removed)) this.result = 'loss';
      else if (!this.cars.some(car => car.team === 1 && car.hp > 0)) this.result = 'win';
    }
  }

  resetDummy(car) {
    car.hp = car.maxHp;
    car.speed = 0;
    const { x, y } = car.home ?? this.arena.spawn;
    Object.assign(car, { x, y, angle: car.team === 1 ? Math.PI : 0 });
    if (car.team === 0) {
      for (const gun of car.guns.filter(Boolean)) gun.ammo = this.tuning.weapons[gun.key].ammo ?? null;
    }
  }

  tryRevive(car, teammates, dt) {
    const rules = this.tuning.battle;
    if (!teammates.some(other => distance(car, other) < rules.reviveRadius)) {
      car.revive = Math.max(0, car.revive - dt);
      return;
    }
    car.revive += dt / rules.reviveSeconds;
    if (car.revive >= 1) {
      car.hp = Math.ceil(car.maxHp * rules.reviveHpFraction);
      car.shield = rules.reviveShield;
      car.revive = 0;
      this.effects.push({ kind: 'ring', x: car.x, y: car.y, size: 68, life: .65, color: '#baf18c' });
    }
  }

  control(car, dt) {
    const { input } = car;
    const turning = input.aim === null ? input.turn : clamp(angleDelta(input.aim, car.angle) / (dt * car.steer), -1, 1);
    car.angle += turning * car.steer * dt;
    this.move(car, input.throttle, dt, car.maxSpeed, car.accel);
    car.guns.forEach((gun, index) => {
      if (!gun) return;
      gun.cd = Math.max(0, gun.cd - dt);
      const spec = this.tuning.weapons[gun.key];
      const bit = 1 << index;
      const triggered = (input.press & bit) || (spec.mode === 'auto' && (input.fire & bit)) || (gun.auto === true && canAutoFire(gun, this.tuning));
      if (triggered && gun.cd === 0 && gun.ammo !== 0) this.attack(car, gun, spec, index);
    });
    car.input.press = 0;
  }

  attack(car, gun, spec, index) {
    const backwards = index >= 3;
    const angle = car.angle + (backwards ? Math.PI : 0);
    const offset = (index % 3 - 1) * 11;
    const x = car.x + Math.cos(angle) * 23 - Math.sin(car.angle) * offset;
    const y = car.y + Math.sin(angle) * 23 + Math.cos(car.angle) * offset;
    const { damage, cooldown, shieldDuration } = weaponStats(gun, car, this.tuning);
    gun.cd = cooldown;
    if (gun.ammo !== null) gun.ammo--;
    if (spec.mode === 'shield') {
      car.shield = Math.max(car.shield, shieldDuration);
      return;
    }
    if (spec.mode === 'arc') {
      for (const enemy of this.cars) {
        if (enemy.team === 1 && enemy.hp > 0 && distance(car, enemy) <= spec.range && Math.abs(angleDelta(angleTo(car, enemy), angle)) < spec.cone) {
          if (this.clearSegment(car, enemy)) this.hurt(enemy, damage);
        }
      }
      this.effects.push({ kind: 'arc', x, y, angle, size: 85, life: .17, color: spec.color });
      return;
    }
    if (spec.mode === 'mine') {
      this.plant(car, x, y, damage, spec);
      return;
    }
    const spread = spec.mode === 'spread' ? spec.spread : [0];
    for (const delta of spread) this.launch(car, { x, y, angle: angle + delta, color: spec.color, speed: spec.speed, damage, mode: spec.mode, turn: spec.turn, radius: spec.radius, life: spec.life });
    this.effects.push({ kind: 'flash', x, y, angle, size: 17, life: .10, color: spec.color });
  }

  think(car, players, dt) {
    if (car.kind === 'dummy' || !players.length) return;
    const target = players.reduce((closest, next) => distance(car, next) < distance(car, closest) ? next : closest);
    const desired = angleTo(car, target);
    const range = distance(car, target);
    const stats = this.enemyStats(car.kind);
    const rules = this.tuning.battle;
    car.attack -= dt;
    if (car.kind === 'turret') {
      if (car.attack <= 0) this.enemyFire(car, stats.shot);
      return;
    }
    if (car.kind === 'press' && (car.telegraph > 0 || car.dash > 0)) {
      if (car.telegraph > 0) {
        car.telegraph = Math.max(0, car.telegraph - dt);
        if (!car.telegraph) car.dash = stats.dash;
      } else {
        car.dash = Math.max(0, car.dash - dt);
        this.move(car, 1, dt, stats.dashSpeed, stats.dashAccel);
      }
      return;
    }
    const obstacle = this.blocked(car.x + Math.cos(desired) * 58, car.y + Math.sin(desired) * 58, car.radius + 8);
    const avoid = obstacle ? this.detour(car, desired) : 0;
    const pursuit = !obstacle && car.kind === 'dart' ? Math.sin(this.time * 2 + car.y) * .58 : 0;
    car.angle += clamp(angleDelta(desired + avoid + pursuit, car.angle), -rules.enemyTurnRate * dt, rules.enemyTurnRate * dt);
    const comfort = stats.comfort;
    this.move(car, range > comfort || obstacle ? 1 : range < 95 && comfort > 100 ? -.35 : 0, dt, stats.speed, rules.enemyAccel);
    if (car.attack > 0) return;
    if (car.kind === 'press') {
      car.speed = 0;
      car.angle = desired;
      car.telegraph = stats.telegraph;
      car.attack = stats.wait;
    } else if (car.kind === 'eye') {
      this.enemyFire(car, stats.shot);
    } else if (car.kind === 'spider') {
      this.enemyFire(car, stats.shot);
      if (this.cars.filter(entry => entry.team === 1 && entry.hp > 0).length < stats.summon.maxEnemies) {
        this.cars.push(this.enemy('dart', car.x - 39, car.y + (car.y < this.arena.size / 2 ? 55 : -55), 'summon'));
      }
    } else if (stats.shot && range < stats.shot.range && Math.abs(angleDelta(desired, car.angle)) < .45 && this.clearSegment(car, target)) {
      this.enemyFire(car, stats.shot);
    }
  }

  enemyFire(car, shot) {
    car.attack = shot.wait;
    const angles = shot.ring ? Array.from({ length: shot.ring }, (_, index) => index * TAU / shot.ring) : shot.spread;
    for (const delta of angles) {
      const angle = car.angle + delta;
      this.launch(car, { x: car.x + Math.cos(angle) * (car.radius + 5),
        y: car.y + Math.sin(angle) * (car.radius + 5), angle, speed: shot.speed, damage: shot.damage, color: '#ff8069', mode: 'enemy', life: this.tuning.battle.enemyShotLife });
    }
  }

  launch(car, shot) {
    this.shots.push({ ...shot, id: ++this.sequence, team: car.team, hits: [] });
  }

  updateShots(dt) {
    for (const shot of this.shots) {
      shot.life -= dt;
      if (shot.life <= 0) continue;
      if (shot.mode === 'homing') this.steer(shot, dt);
      shot.x += Math.cos(shot.angle) * shot.speed * dt;
      shot.y += Math.sin(shot.angle) * shot.speed * dt;
      if (this.blocked(shot.x, shot.y, 2)) { if (shot.mode === 'blast') this.blast(shot); shot.life = 0; continue; }
      for (const car of this.cars) {
        if (car.team === shot.team || car.hp <= 0 || shot.hits.includes(car.id) || distance(car, shot) > car.radius + 4) continue;
        if (shot.mode === 'blast') this.blast(shot);
        else this.hurt(car, shot.damage);
        shot.hits.push(car.id);
        if (shot.mode !== 'pierce') { shot.life = 0; break; }
      }
    }
    for (const shot of this.shots) {
      if (shot.mode === 'homing' && shot.life <= 0) this.effects.push({ kind: 'ring', x: shot.x, y: shot.y, size: 26, life: .3, color: shot.color });
    }
    this.shots = this.shots.filter(shot => shot.life > 0);
  }

  // 追蹤彈每一步轉向最近且還活著的敵方單位，沒有目標就直飛。
  steer(shot, dt) {
    const targets = this.cars.filter(car => car.team !== shot.team && car.hp > 0);
    if (!targets.length) return;
    const target = targets.reduce((closest, next) => distance(shot, next) < distance(shot, closest) ? next : closest);
    shot.angle += clamp(angleDelta(angleTo(shot, target), shot.angle), -shot.turn * dt, shot.turn * dt);
  }

  // 位置在牆內或場地外就放在車子本身的位置；每人最多 3 顆，超過時移除最舊的。
  plant(car, x, y, damage, spec) {
    if (this.blocked(x, y, 4)) ({ x, y } = car);
    const own = this.mines.filter(mine => mine.owner === car.id);
    if (own.length >= spec.maxActive) this.mines.splice(this.mines.indexOf(own[0]), 1);
    this.mines.push({ id: ++this.sequence, x, y, owner: car.id, team: car.team, color: car.color, damage, radius: spec.radius, trigger: spec.trigger });
  }

  updateMines() {
    for (const mine of [...this.mines]) {
      const stepped = this.cars.some(car => car.team !== mine.team && car.hp > 0 && !car.removed && distance(car, mine) < car.radius + mine.trigger);
      if (!stepped) continue;
      this.mines.splice(this.mines.indexOf(mine), 1);
      for (const car of this.cars) {
        if (car.team !== mine.team && car.hp > 0 && distance(car, mine) < mine.radius && this.clearSegment(mine, car)) this.hurt(car, mine.damage);
      }
      this.effects.push({ kind: 'ring', x: mine.x, y: mine.y, size: 88, life: .46, color: mine.color });
    }
  }

  blast(shot) {
    for (const car of this.cars) {
      if (car.team !== shot.team && car.hp > 0 && distance(car, shot) < shot.radius && this.clearSegment(shot, car)) this.hurt(car, shot.damage);
    }
    this.effects.push({ kind: 'ring', x: shot.x, y: shot.y, size: 74, life: .46, color: shot.color });
  }

  hurt(car, damage) {
    if (car.hp <= 0) return;
    car.hp = Math.max(0, car.hp - damage * (car.incoming || 1) * (car.shield > 0 ? this.tuning.battle.shieldDamageFactor : 1));
    car.stun = this.tuning.battle.stun;
    this.effects.push({ kind: car.hp ? 'hit' : 'ring', x: car.x, y: car.y, size: car.hp ? 12 : 46, life: car.hp ? .18 : .49, color: car.color });
    if (car.hp === 0 && this.type === 'test') this.resetDummy(car);
  }

  move(car, throttle, dt, max, accel) {
    const rules = this.tuning.battle;
    const target = throttle >= 0 ? throttle * max : throttle * max * rules.reverseSpeedFactor;
    const change = dt * (throttle ? accel : rules.coastDecel);
    car.speed += clamp(target - car.speed, -change, change);
    const step = car.speed * dt;
    const x = car.x + Math.cos(car.angle) * step;
    const y = car.y + Math.sin(car.angle) * step;
    const safeX = !this.blocked(x, car.y, car.radius);
    if (safeX) car.x = x;
    const safeY = !this.blocked(car.x, y, car.radius);
    if (safeY) car.y = y;
    if (!safeX || !safeY) car.speed *= rules.wallSlowdown;
  }

  separate(alive, dt) {
    for (let left = 0; left < alive.length; left++) {
      for (let right = left + 1; right < alive.length; right++) {
        const a = alive[left];
        const b = alive[right];
        const gap = a.radius + b.radius - distance(a, b);
        if (gap <= 0 || a.hp <= 0 || b.hp <= 0) continue;
        const angle = angleTo(a, b);
        const dx = Math.cos(angle) * (gap / 2 + .05);
        const dy = Math.sin(angle) * (gap / 2 + .05);
        if (!this.blocked(a.x - dx, a.y - dy, a.radius)) { a.x -= dx; a.y -= dy; }
        if (!this.blocked(b.x + dx, b.y + dy, b.radius)) { b.x += dx; b.y += dy; }
        if (a.team !== b.team && this.type !== 'test') {
          const enemy = a.team === 1 ? a : b;
          const player = a.team === 0 ? a : b;
          const rules = this.tuning.battle;
          this.hurt(player, (enemy.dash ? rules.dashContactDamage : rules.contactDamage) * dt);
          if (Math.abs(player.speed) > rules.ramMinSpeed && !enemy.dash) this.hurt(enemy, this.tuning.cars[player.kind].ramDamage * dt);
        }
      }
    }
  }

  clearSegment(from, to) {
    const count = Math.ceil(distance(from, to) / 12);
    for (let i = 1; i < count; i++) {
      if (this.blocked(from.x + (to.x - from.x) * i / count, from.y + (to.y - from.y) * i / count, 0)) return false;
    }
    return true;
  }

  // 前方被擋時往兩側各探一段，繞向比較空曠的一邊；兩邊一樣就依車號固定選一邊，避免來回抖動。
  detour(car, desired) {
    const reach = side => {
      for (let distance = 12; distance <= 120; distance += 12) {
        const angle = desired + side * .9;
        if (this.blocked(car.x + Math.cos(angle) * distance, car.y + Math.sin(angle) * distance, car.radius + 4)) return distance;
      }
      return 121;
    };
    const [left, right] = [reach(-1), reach(1)];
    return (left === right ? (Number(car.id.slice(1)) % 2 ? 1 : -1) : left > right ? -1 : 1) * 1.47;
  }

  blocked(x, y, pad) {
    return arenaBlocked(this.arena, x, y, pad);
  }

  view() {
    return {
      arena: this.arena.id, type: this.type, floor: this.floor, time: this.time, started: this.started,
      cars: this.cars.filter(car => !car.removed && (car.team === 0 || car.hp > 0)).map(({ id, name, kind, team, color, x, y, angle, speed, radius, hp, maxHp, revive, shield, stun, telegraph, guns }) =>
        ({ id, name, kind, team, color, x, y, angle, speed, radius, hp, maxHp, revive, shield, stun, telegraph, guns })),
      shots: this.shots.map(({ id, x, y, angle, color, mode }) => ({ id, x, y, angle, color, mode })),
      mines: this.mines.map(({ id, x, y, color }) => ({ id, x, y, color })),
      effects: this.effects,
    };
  }
}

