import { arenaFor, CARS, WEAPONS, BOSSES, canAutoFire, clamp, weaponModifiers, weaponStats } from './catalog.mjs';

const TAU = Math.PI * 2;
const STOP = { throttle: 0, turn: 0, aim: null, fire: 0, press: 0 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const angleDelta = (target, current) => Math.atan2(Math.sin(target - current), Math.cos(target - current));

export class Battle {
  constructor(players, floor, type, boss, random = Math.random) {
    this.random = random;
    this.map = arenaFor(floor, type);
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
    this.started = type === 'test' ? 0 : 1.35;
    for (const player of players) this.addPlayer(player);
    if (type === 'test') {
      this.cars.push(
        this.enemy('dummy', 670, 161, 105, '#ca9c58'),
        this.enemy('turret', 747, 352, 100, '#d69176'),
      );
    } else if (type === 'boss') {
      const profile = BOSSES[boss];
      this.cars.push(this.enemy(profile.id, 700, 270, profile.hp * (1 + .62 * (players.length - 1)), profile.color, 30));
    } else {
      const elite = type === 'elite';
      const count = 2 + Math.floor(floor / 5) + (elite ? 1 : 0) + (players.length - 1);
      for (let index = 0; index < count; index++) {
        const kind = elite && index === 0 ? 'brute' : ['chaser', 'gunner', 'dart'][(floor + index) % 3];
        const hp = (kind === 'brute' ? 147 : kind === 'dart' ? 49 : 67) + floor * 2.6;
        this.cars.push(this.enemy(kind, 728 + (index % 2) * 56, 58 + index / (count - 1) * 419, hp, kind === 'dart' ? '#e7ad72' : '#e57f68', kind === 'brute' ? 24 : 17));
      }
    }
  }

  addPlayer(player) {
    if (this.cars.some(car => car.id === player.id)) return;
    const profile = CARS[player.car];
    const position = this.cars.filter(car => car.team === 0).length;
    const count = kind => player.gear.filter(item => item === kind).length;
    const maxHp = profile.hp + player.bonusHp;
    const car = {
      id: player.id, name: player.name, team: 0, kind: player.car, color: player.color,
      x: 107 + position % 2 * 39, y: [270, 342, 195, 406][position] ?? 270,
      angle: 0, speed: 0, radius: 18, maxHp, hp: this.type === 'test' ? maxHp : Math.max(player.hp, 1),
      input: { ...STOP }, guns: player.slots.map(item => item ? { ...item, ammo: this.type === 'test' ? WEAPONS[item.key].ammo ?? null : item.ammo, cd: 0 } : null),
      maxSpeed: profile.speed * (1 + count('drive') * .20) * (player.curses.includes('drag') ? .88 : 1),
      accel: profile.accel * (1 + count('springs') * .15), steer: profile.steer * (1 + count('drive') * .20),
      ...weaponModifiers(player, this.type === 'boss'),
      incoming: player.curses.includes('leak') ? 1.15 : 1,
      revive: 0, shield: 0, stun: 0, removed: false, build: player.gear.join(),
    };
    if (this.type === 'boss') {
      if (player.blessing === 'repair') car.hp = Math.min(car.hp + 35, maxHp);
      if (player.blessing === 'armor') car.shield = 8;
    }
    this.cars.push(car);
  }

  syncTest(players) {
    const ids = new Set(players.map(player => player.id));
    this.cars = this.cars.filter(car => car.team === 1 || ids.has(car.id));
    this.mines = this.mines.filter(mine => ids.has(mine.owner));
    for (const player of players) {
      const car = this.cars.find(entry => entry.id === player.id);
      const changed = car && (car.kind !== player.car || car.build !== player.gear.join() ||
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

  enemy(kind, x, y, hp, color, radius = 19) {
    [x, y] = this.openSpot(x, y, radius);
    return {
      id: 'e' + ++this.sequence, name: kind === 'dummy' ? '測試靶' : kind === 'turret' ? '發射靶' : '',
      kind, x, y, hp, maxHp: hp, color, radius, team: 1, angle: Math.PI,
      speed: 0, shield: 0, stun: 0, attack: .8 + this.random(), telegraph: 0, dash: 0,
    };
  }

  // 從指定位置往外一圈圈找，回傳最近一個不碰牆、也不和其他車重疊的位置。
  openSpot(x, y, radius) {
    const free = (px, py) => !this.blocked(px, py, radius + 4) &&
      !this.cars.some(car => car.hp > 0 && !car.removed && Math.hypot(car.x - px, car.y - py) < car.radius + radius + 4);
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
    const [x, y] = car.kind === 'dummy' ? [670, 161] : car.kind === 'turret' ? [747, 352] : [125, 268];
    Object.assign(car, { x, y, angle: car.team === 1 ? Math.PI : 0 });
    if (car.team === 0) {
      for (const gun of car.guns.filter(Boolean)) gun.ammo = WEAPONS[gun.key].ammo ?? null;
    }
  }

  tryRevive(car, teammates, dt) {
    if (!teammates.some(other => distance(car, other) < 74)) {
      car.revive = Math.max(0, car.revive - dt);
      return;
    }
    car.revive += dt / 2.5;
    if (car.revive >= 1) {
      car.hp = Math.ceil(car.maxHp * .25);
      car.shield = 2;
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
      const spec = WEAPONS[gun.key];
      const bit = 1 << index;
      const triggered = (input.press & bit) || (spec.mode === 'auto' && (input.fire & bit)) || (gun.auto === true && canAutoFire(gun));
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
    const { damage, cooldown, shieldDuration } = weaponStats(gun, car);
    gun.cd = cooldown;
    if (gun.ammo !== null) gun.ammo--;
    if (spec.mode === 'shield') {
      car.shield = Math.max(car.shield, shieldDuration);
      return;
    }
    if (spec.mode === 'arc') {
      for (const enemy of this.cars) {
        if (enemy.team === 1 && enemy.hp > 0 && distance(car, enemy) <= 108 && Math.abs(angleDelta(angleTo(car, enemy), angle)) < 1) {
          if (this.clearSegment(car, enemy)) this.hurt(enemy, damage);
        }
      }
      this.effects.push({ kind: 'arc', x, y, angle, size: 85, life: .17, color: spec.color });
      return;
    }
    if (spec.mode === 'mine') {
      this.plant(car, x, y, damage);
      return;
    }
    const spread = spec.mode === 'spread' ? [-.23, -.11, 0, .11, .23] : [0];
    for (const delta of spread) this.launch(car, { x, y, angle: angle + delta, color: spec.color, speed: spec.speed, damage, mode: spec.mode, turn: spec.turn, life: spec.life ?? (spec.mode === 'spread' ? .32 : 1.28) });
    this.effects.push({ kind: 'flash', x, y, angle, size: 17, life: .10, color: spec.color });
  }

  think(car, players, dt) {
    if (car.kind === 'dummy' || !players.length) return;
    const target = players.reduce((closest, next) => distance(car, next) < distance(car, closest) ? next : closest);
    const desired = angleTo(car, target);
    const range = distance(car, target);
    const boss = ['press', 'eye', 'spider'].includes(car.kind);
    car.attack -= dt;
    if (car.kind === 'turret') {
      if (car.attack <= 0) this.enemyFire(car, [0], 370, 12, .72);
      return;
    }
    if (car.kind === 'press' && (car.telegraph > 0 || car.dash > 0)) {
      if (car.telegraph > 0) {
        car.telegraph = Math.max(0, car.telegraph - dt);
        if (!car.telegraph) car.dash = .7;
      } else {
        car.dash = Math.max(0, car.dash - dt);
        this.move(car, 1, dt, 520, 2400);
      }
      return;
    }
    const obstacle = this.map.walls.find(wall => this.pointInWall(car.x + Math.cos(desired) * 58, car.y + Math.sin(desired) * 58, car.radius + 8, wall));
    const avoid = obstacle ? (car.y < obstacle.y + obstacle.h / 2 ? -1.47 : 1.47) : 0;
    const pursuit = !obstacle && car.kind === 'dart' ? Math.sin(this.time * 2 + car.y) * .58 : 0;
    car.angle += clamp(angleDelta(desired + avoid + pursuit, car.angle), -3.6 * dt, 3.6 * dt);
    const comfort = car.kind === 'chaser' || car.kind === 'press' ? 32 : 176;
    this.move(car, range > comfort || obstacle ? 1 : range < 95 && comfort > 100 ? -.35 : 0, dt,
      car.kind === 'dart' ? 168 : car.kind === 'chaser' ? 136 : boss ? 114 : 95, 310);
    if (car.attack > 0) return;
    if (car.kind === 'press') {
      car.speed = 0;
      car.angle = desired;
      car.telegraph = .94;
      car.attack = 3.45;
    } else if (car.kind === 'eye') {
      this.enemyFire(car, Array.from({ length: 16 }, (_, index) => index * TAU / 16), 179, 18, 2.25);
    } else if (car.kind === 'spider') {
      this.enemyFire(car, [-.22, 0, .22], 240, 14, 2.8);
      if (this.cars.filter(entry => entry.team === 1 && entry.hp > 0).length < 4) {
        this.cars.push(this.enemy('dart', clamp(car.x - 39, 40, 880), clamp(car.y + (car.y < 270 ? 55 : -55), 44, 496), 55, '#ceadf3'));
      }
    } else if (car.kind !== 'chaser' && range < 520 && Math.abs(angleDelta(desired, car.angle)) < .45 && this.clearSegment(car, target)) {
      this.enemyFire(car, car.kind === 'brute' ? [-.17, 0, .17] : [0], 295, car.kind === 'brute' ? 11 : 10, car.kind === 'dart' ? 1.8 : 1.42);
    }
  }

  enemyFire(car, spread, speed, damage, wait) {
    car.attack = wait;
    for (const delta of spread) {
      const angle = car.angle + delta;
      this.launch(car, { x: car.x + Math.cos(angle) * (car.radius + 5),
        y: car.y + Math.sin(angle) * (car.radius + 5), angle, speed, damage, color: '#ff8069', mode: 'enemy', life: 2.6 });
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
  plant(car, x, y, damage) {
    if (this.blocked(x, y, 4)) ({ x, y } = car);
    const own = this.mines.filter(mine => mine.owner === car.id);
    if (own.length >= 3) this.mines.splice(this.mines.indexOf(own[0]), 1);
    this.mines.push({ id: ++this.sequence, x, y, owner: car.id, team: car.team, color: car.color, damage });
  }

  updateMines() {
    for (const mine of [...this.mines]) {
      const stepped = this.cars.some(car => car.team !== mine.team && car.hp > 0 && !car.removed && distance(car, mine) < car.radius + 8);
      if (!stepped) continue;
      this.mines.splice(this.mines.indexOf(mine), 1);
      for (const car of this.cars) {
        if (car.team !== mine.team && car.hp > 0 && distance(car, mine) < 44 && this.clearSegment(mine, car)) this.hurt(car, mine.damage);
      }
      this.effects.push({ kind: 'ring', x: mine.x, y: mine.y, size: 88, life: .46, color: mine.color });
    }
  }

  blast(shot) {
    for (const car of this.cars) {
      if (car.team !== shot.team && car.hp > 0 && distance(car, shot) < 66 && this.clearSegment(shot, car)) this.hurt(car, shot.damage);
    }
    this.effects.push({ kind: 'ring', x: shot.x, y: shot.y, size: 74, life: .46, color: shot.color });
  }

  hurt(car, damage) {
    if (car.hp <= 0) return;
    car.hp = Math.max(0, car.hp - damage * (car.incoming || 1) * (car.shield > 0 ? .25 : 1));
    car.stun = .11;
    this.effects.push({ kind: car.hp ? 'hit' : 'ring', x: car.x, y: car.y, size: car.hp ? 12 : 46, life: car.hp ? .18 : .49, color: car.color });
    if (car.hp === 0 && this.type === 'test') this.resetDummy(car);
  }

  move(car, throttle, dt, max, accel) {
    const target = throttle >= 0 ? throttle * max : throttle * max * .52;
    const change = dt * (throttle ? accel : 550);
    car.speed += clamp(target - car.speed, -change, change);
    const step = car.speed * dt;
    const x = car.x + Math.cos(car.angle) * step;
    const y = car.y + Math.sin(car.angle) * step;
    const safeX = !this.blocked(x, car.y, car.radius);
    if (safeX) car.x = x;
    const safeY = !this.blocked(car.x, y, car.radius);
    if (safeY) car.y = y;
    if (!safeX || !safeY) car.speed *= .83;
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
          this.hurt(player, (enemy.dash ? 81 : 22) * dt);
          if (Math.abs(player.speed) > 94 && !enemy.dash) this.hurt(enemy, (player.kind === 'ram' ? 30 : 12) * dt);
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

  pointInWall(x, y, pad, wall) {
    return x + pad > wall.x && x - pad < wall.x + wall.w && y + pad > wall.y && y - pad < wall.y + wall.h;
  }

  blocked(x, y, pad) {
    return x - pad < 18 || x + pad > this.map.width - 18 || y - pad < 18 || y + pad > this.map.height - 18 ||
      this.map.walls.some(wall => this.pointInWall(x, y, pad, wall));
  }

  view() {
    return {
      map: this.map, type: this.type, floor: this.floor, time: this.time, started: this.started,
      cars: this.cars.filter(car => !car.removed && (car.team === 0 || car.hp > 0)).map(({ id, name, kind, team, color, x, y, angle, speed, radius, hp, maxHp, revive, shield, stun, telegraph, guns }) =>
        ({ id, name, kind, team, color, x, y, angle, speed, radius, hp, maxHp, revive, shield, stun, telegraph, guns })),
      shots: this.shots.map(({ id, x, y, angle, color, mode }) => ({ id, x, y, angle, color, mode })),
      mines: this.mines.map(({ id, x, y, color }) => ({ id, x, y, color })),
      effects: this.effects,
    };
  }
}

