import { arenaBlocked, arenaById, chooseArena } from './arena.mjs';
import { BOSSES, CARS, LEGACY_GROWTH, WEAPONS, canAutoFire, clamp, defaultLoadout, defaultTuning, mergeTuning, pick, usableWeapon, weaponModifiers, weaponStats } from './catalog.mjs';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const STEP = 1 / 60; // 原作的一次更新 ＝ 本作的一步（1/60 秒）；速度值 ÷ 256 ＝ 每步移動的像素
const ENEMY_SPAWN_DISTANCE = 400;
const EASE_HOME = 2; // 固定靶每步回原位的距離
const SHOT_PITCH = 2; // 子彈每次最多前進這麼遠就檢查一次碰撞，避免高速子彈穿過碰撞區
// rotate 只有鍵盤模式會給（全方向車的轉車頭鍵）；null 表示滑鼠或電腦，全方向車照車頭前進後退。
const STOP = { throttle: 0, turn: 0, aim: null, rotate: null, fire: 0, press: 0 };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angleTo = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
const angleDelta = (target, current) => Math.atan2(Math.sin(target - current), Math.cos(target - current));

// 一台車的兩個圓形碰撞區（像素）：原始值 × (size × scale ÷ 256) ÷ 65536；位置的原始值為負表示在車頭方向，
// 有 pivot 的車先扣掉它（原作的轉動中心）。半徑 0 的圓不存在。
function carGeometry(hit) {
  const factor = hit.size * hit.scale / 256 / 65536;
  const part = (radius, offset) => ({ radius: radius * factor, offset: ((hit.pivot ?? 0) - offset) * factor });
  return { front: part(hit.frontRadius, hit.frontOffset), rear: part(hit.rearRadius, hit.rearOffset) };
}

export class Battle {
  // tuning 是數值表（可只給要改的部分）；戰鬥邏輯所有數值只從這裡讀。
  constructor(players, floor, type, boss, random = Math.random, tuning = undefined, arena = chooseArena(type, random)) {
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
    this.blasts = [];
    this.effects = [];
    this.cars = [];
    this.contacts = new Set();
    this.result = null;
    this.started = type === 'test' ? 0 : this.tuning.battle.startDelay;
    for (const player of players) this.addPlayer(player);
    if (type === 'test') {
      // 兩個靶放在出生點東側；那裡有牆的場地，改用最近一個從出生點直線打得到的空位。
      const { spawn } = this.arena;
      const inSight = (x, y) => this.clearSegment(spawn, { x, y }, SHOT_PITCH);
      for (const [dx, dy, role] of [[240, -60, 'dummy'], [320, 80, 'turret']]) {
        this.cars.push(this.enemy('buggy', spawn.x + dx, spawn.y + dy, 'fixed', role, inSight));
      }
    } else if (type === 'boss') {
      this.cars.push(this.enemy(BOSSES[boss].id, undefined, undefined, 'boss'));
    } else {
      const rules = this.tuning.battle;
      const count = 1 + rules.enemyCountFloors.filter(from => floor >= from).length + (type === 'elite' ? rules.enemyCountElite : 0) +
        (players.length - 1) * rules.enemyCountPerExtraPlayer;
      // 每台敵車各自從現有的車裡挑一種。
      for (let index = 0; index < count; index++) this.cars.push(this.enemy(pick(Object.keys(CARS), this.random), undefined, undefined, 'floor'));
    }
  }

  // 換上新的數值表，場上的車立即套用；目前血量與彈藥不超過新上限。
  setTuning(tuning) {
    this.tuning = mergeTuning(defaultTuning(), tuning);
    for (const car of this.cars) {
      if (car.rule === 'boss') car.hpScale = this.bossScale();
      this.applyCarStats(car);
      for (const gun of car.guns) {
        const ammo = gun ? this.tuning.weapons[gun.key].ammo : undefined;
        if (ammo !== undefined && gun.ammo !== null) gun.ammo = Math.min(gun.ammo, ammo);
      }
      car.hp = Math.min(car.hp, car.maxHp);
    }
    for (const car of this.cars) this.unstick(car);
  }

  // 車身變大後原地可能卡在牆裡（卡住就開不動），挪到最近的空位；沒碰到牆的車不動。
  unstick(car) {
    if (!this.blocked(car.x, car.y, car.radius)) return;
    const others = this.cars.filter(entry => entry !== car);
    [car.x, car.y] = this.openSpot(car.x, car.y, car.radius, car, () => true, others);
  }

  bossScale() {
    const { bossHpMultiplier, bossHpPerExtraPlayer } = this.tuning.battle;
    return bossHpMultiplier + bossHpPerExtraPlayer * (this.playerCount - 1);
  }

  // 車的數值 ＝ 數值表中的車種值 ＋ 身上所有裝備的重量（裝甲與電池等級都在預設，不加重量）× 這位玩家的設備與詛咒倍率。
  applyCarStats(car) {
    const profile = this.tuning.cars[car.kind];
    const { mods } = car;
    car.weight = profile.weight + car.guns.reduce((total, gun) => total + (gun ? this.tuning.weapons[gun.key].weight : 0), 0);
    car.maxHp = profile.hp * car.hpScale + mods.bonusHp;
    car.geometry = carGeometry(profile.hit);
    car.radius = Math.max(car.geometry.front.radius, car.geometry.rear.radius);
    car.armor = { ...profile.armor };
    car.maxSpeed = profile.maxSpeed * mods.drive * mods.drag;
    car.refSpeed = profile.refSpeed;
  }

  buildCar({ id, name, team, kind, color, x, y, angle, guns, rule, hpScale = 1, mods = {} }) {
    const car = {
      id, name, team, kind, color, rule, hpScale, x, y, angle, moveAngle: angle, speed: 0, hp: 0, maxHp: 0,
      input: { ...STOP }, guns, turret: 0, shield: 0, revive: 0, removed: false, power: 1, cooldown: 1,
      hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null,
      mods: { bonusHp: 0, drive: 1, drag: 1, springs: 1, ...mods },
    };
    this.applyCarStats(car);
    car.hp = car.maxHp;
    return car;
  }

  addPlayer(player) {
    if (this.cars.some(car => car.id === player.id)) return;
    const profile = this.tuning.cars[player.car];
    const position = this.cars.filter(car => car.team === 0).length;
    // 舊成長系統停用時，設備、詛咒、祝福與額外生命都不生效。
    const { gear, curses, blessing, bonusHp } = LEGACY_GROWTH ? player : { gear: [], curses: [], blessing: null, bonusHp: 0 };
    const count = kind => gear.filter(item => item === kind).length;
    // 彈藥每場補滿。
    const guns = player.slots.map(item => item ? { ...item, ammo: this.tuning.weapons[item.key].ammo ?? null, cd: 0 } : null);
    const geometry = carGeometry(profile.hit);
    const car = this.buildCar({
      id: player.id, name: player.name, team: 0, kind: player.car, color: player.color,
      ...this.playerSpot(position, geometry),
      angle: 0, guns, rule: 'player',
      mods: { bonusHp, drive: 1 + count('drive') * .20, drag: curses.includes('drag') ? .88 : 1, springs: 1 + count('springs') * .15 },
    });
    Object.assign(car, weaponModifiers(player, this.type === 'boss'), {
      incoming: curses.includes('leak') ? 1.15 : 1, build: gear.join(),
    });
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
    for (const player of players) {
      const car = this.cars.find(entry => entry.id === player.id);
      const changed = car && (car.kind !== player.car || car.build !== (LEGACY_GROWTH ? player.gear : []).join() ||
        player.slots.some((item, i) => item?.id !== car.guns[i]?.id));
      if (changed) this.cars.splice(this.cars.indexOf(car), 1);
      this.addPlayer(player);
      const current = this.cars.find(entry => entry.id === player.id);
      if (changed) {
        // 行駛方式一樣才把速度帶過去；不同方式的速度與行進方向意義不同，換過去是停著的。
        const alike = CARS[car.kind].move === CARS[current.kind].move;
        Object.assign(current, { x: car.x, y: car.y, angle: car.angle, moveAngle: alike ? car.moveAngle : car.angle, speed: alike ? car.speed : 0 });
        // 換成比較大的車時，原地可能卡在牆裡。
        this.unstick(current);
      }
      current.color = player.color;
      current.name = player.name;
      current.guns.forEach((gun, index) => { if (gun) Object.assign(gun, { auto: player.slots[index].auto, mount: player.slots[index].mount }); });
    }
  }

  // 電腦車：跟玩家一樣是一台車，帶那台車的預設裝備（練習場的靶只帶一把 30mm 火神砲）；沒指定位置時放在隨機空地，離玩家出生點至少 ENEMY_SPAWN_DISTANCE。
  // rule：floor 一般敵車、boss 血量加倍的 BOSS、fixed 練習用的固定靶（role 是 dummy 不動不打、turret 原地轉向開火）。
  enemy(kind, x, y, rule, role = null, accept = undefined) {
    const geometry = carGeometry(this.tuning.cars[kind].hit);
    const shape = { geometry, angle: Math.PI };
    // 隨機出生的敵車用最大的車身半徑找空地：不管玩家開哪台車，都開得到敵車旁邊，不會有敵車生在大車進不去的角落。
    [x, y] = x === undefined ? this.farSpot(this.largestRadius(), shape)
      : this.openSpot(x, y, Math.max(geometry.front.radius, geometry.rear.radius), shape, accept);
    const loadout = rule === 'fixed' ? [null, { key: 'vulcan', mount: 'front' }, null, null, null, null] : defaultLoadout(kind);
    const car = this.buildCar({
      id: 'e' + ++this.sequence, name: role === 'dummy' ? '測試靶' : role === 'turret' ? '發射靶' : '',
      team: 1, kind, color: this.tuning.enemy.color, x, y, angle: Math.PI, rule,
      // 電腦車的彈藥暫時不會用完（ammo: null ＝ 不計）；撿補給與電腦補彈等 23、25 再做。
      guns: loadout.map(entry => entry && { ...entry, id: ++this.sequence, level: 1, ammo: null, cd: 0, auto: false }),
      hpScale: rule === 'boss' ? this.bossScale() : 1,
    });
    Object.assign(car, { role, home: { x, y }, attack: this.tuning.enemy.firstShot + this.random() });
    return car;
  }

  largestRadius() {
    return Math.max(...Object.values(this.tuning.cars).map(({ hit }) => {
      const { front, rear } = carGeometry(hit);
      return Math.max(front.radius, rear.radius);
    }));
  }

  // 玩家在出生點附近並排（車頭朝東，所以排在南北兩側）：第一位在出生點，其他人依序找最近的空位。
  playerSpot(position, geometry) {
    const { x, y } = this.arena.spawn;
    const [dx, dy] = [[0, 0], [0, -64], [0, 64], [-64, 0]][position % 4];
    const radius = Math.max(geometry.front.radius, geometry.rear.radius);
    const [px, py] = this.openSpot(x + dx, y + dy, radius, { geometry, angle: 0 });
    return { x: px, y: py };
  }

  // 用戰鬥自己的亂數挑隨機空地：不碰牆、不壓到其他車、離玩家出生點夠遠；多次抽不到才從出生點對面往外找。
  farSpot(radius, shape) {
    const { spawn, size } = this.arena;
    for (let attempt = 0; attempt < 400; attempt++) {
      const x = this.random() * size;
      const y = this.random() * size;
      if (Math.hypot(x - spawn.x, y - spawn.y) >= ENEMY_SPAWN_DISTANCE && this.isFree(x, y, radius, shape)) return [x, y];
    }
    return this.openSpot(size - spawn.x, size - spawn.y, radius, shape);
  }

  // 不碰牆、也不和其他車重疊。radius 是車的移動半徑；shape（{ geometry, angle }）是出生時實際佔的兩個碰撞圓，
  // 長車的車尾會超出移動半徑，所以兩個圓也不能插進牆或碰到別台車的圓。
  isFree(x, y, radius, shape, cars = this.cars) {
    if (this.blocked(x, y, radius + 4)) return false;
    const circles = this.circlesOf({ ...shape, x, y });
    if (circles.some(circle => this.blocked(circle.x, circle.y, circle.r))) return false;
    return !cars.some(car => car.hp > 0 && !car.removed && (Math.hypot(car.x - x, car.y - y) < car.radius + radius + 4 ||
      this.circlesOf(car).some(other => circles.some(circle => Math.hypot(circle.x - other.x, circle.y - other.y) < circle.r + other.r))));
  }

  // 從指定位置往外一圈圈找，回傳最近一個空位；accept 可以再加限制。
  openSpot(x, y, radius, shape, accept = () => true, cars = this.cars) {
    const free = (px, py) => this.isFree(px, py, radius, shape, cars) && accept(px, py);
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

  // 一次呼叫 ＝ 一次更新（1/60 秒）；參數只為相容舊呼叫，不影響步長。
  step() {
    if (this.result) return;
    this.time += STEP;
    if (this.started > 0) {
      this.started -= STEP;
      return;
    }
    const alive = this.cars.filter(car => car.hp > 0 && !car.removed);
    const players = alive.filter(car => car.team === 0);
    for (const car of this.cars) {
      car.shield = Math.max(0, car.shield - STEP);
      if (car.hp <= 0) {
        if (this.type === 'test' && !car.removed) this.resetDummy(car);
        if (this.type !== 'test' && car.team === 0 && !car.removed) this.tryRevive(car, players);
        continue;
      }
      this.tick(car, players);
    }
    this.collideCars(alive);
    this.updateShots();
    this.updateBlasts();
    for (const car of this.cars) if (car.invuln > 0) car.invuln--;
    for (const effect of this.effects) effect.life -= STEP;
    this.effects = this.effects.filter(effect => effect.life > 0);
    if (this.type !== 'test') {
      if (!this.cars.some(car => car.team === 0 && car.hp > 0 && !car.removed)) this.result = 'loss';
      else if (!this.cars.some(car => car.team === 1 && car.hp > 0)) this.result = 'win';
    }
  }

  // 一台活著的車這一步要做的事：被打中後依序停頓（整台凍住，速度與方向不變）、無敵與擊退，然後才能操作。
  tick(car, players) {
    car.frozen = car.hitStop > 0;
    if (car.frozen) {
      car.hitStop--;
      car.input.press = 0;
      if (car.hitStop === 0) car.recover = true;
      return;
    }
    if (car.recover) {
      car.recover = false;
      if (car.pending) {
        car.invuln = car.pending.invuln;
        car.knock = car.pending.knockSteps > 0 ? { ...car.pending, left: car.pending.knockSteps } : null;
        car.pending = null;
      }
    }
    if (car.knock) this.knockback(car);
    else if (car.rule === 'fixed') this.easeHome(car);
    if (car.team === 1) this.think(car, players);
    this.control(car);
  }

  // 擊退是另外加上去的推力，不改變車自己的速度：每步推 力 ÷ 256 × 重量倍率 × 速度倍率 點，方向是攻擊點 → 自己。
  knockback(car) {
    const { knock } = car;
    const weightFactor = clamp((512 - car.weight) / 256, .5, 1.5);
    const speedFactor = clamp((car.refSpeed - Math.abs(car.speed) + 256) / 256, .125, 1);
    const push = knock.force / 256 * weightFactor * speedFactor;
    const x = car.x + knock.dx * push;
    const y = car.y + knock.dy * push;
    if (!this.blocked(x, car.y, car.radius)) car.x = x;
    if (!this.blocked(car.x, y, car.radius)) car.y = y;
    if (--knock.left <= 0) car.knock = null;
  }

  // 練習場的固定靶：被打退後每步往原位挪 2 點（停頓與擊退期間不動）。
  easeHome(car) {
    const dx = car.home.x - car.x;
    const dy = car.home.y - car.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-9) return;
    const move = Math.min(EASE_HOME, length) / length;
    const x = car.x + dx * move;
    const y = car.y + dy * move;
    if (!this.blocked(x, car.y, car.radius)) car.x = x;
    if (!this.blocked(car.x, y, car.radius)) car.y = y;
  }

  resetDummy(car) {
    car.hp = car.maxHp;
    car.speed = 0;
    Object.assign(car, { hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null });
    const { x, y } = car.home ?? this.arena.spawn;
    Object.assign(car, { x, y, angle: car.team === 1 ? Math.PI : 0 });
    car.moveAngle = car.angle;
    if (car.team === 0) {
      for (const gun of car.guns.filter(Boolean)) gun.ammo = this.tuning.weapons[gun.key].ammo ?? null;
    }
  }

  tryRevive(car, teammates) {
    const rules = this.tuning.battle;
    if (!teammates.some(other => distance(car, other) < rules.reviveRadius)) {
      car.revive = Math.max(0, car.revive - STEP);
      return;
    }
    car.revive += STEP / rules.reviveSeconds;
    if (car.revive >= 1) {
      car.hp = Math.ceil(car.maxHp * rules.reviveHpFraction);
      car.shield = rules.reviveShield;
      car.revive = 0;
      // 救起來是靜止的：留著倒下前的速度的話，壓路機一復活就會撞傷旁邊救它的人。
      Object.assign(car, { speed: 0, moveAngle: car.angle, hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null });
      this.effects.push({ kind: 'ring', x: car.x, y: car.y, size: 68, life: .65, color: '#baf18c' });
    }
  }

  control(car) {
    const { input } = car;
    this.drive(car, input);
    this.aimTurret(car);
    car.guns.forEach((gun, index) => {
      // 還沒做出行為的裝備只佔重量與容量。
      if (!usableWeapon(gun)) return;
      gun.cd = Math.max(0, gun.cd - 1);
      const spec = this.tuning.weapons[gun.key];
      const bit = 1 << index;
      const auto = gun.auto === true && canAutoFire(gun, this.tuning);
      const triggered = (input.press & bit) || (spec.mode === 'auto' && (input.fire & bit)) || auto;
      if (triggered && gun.cd === 0 && (auto || gun.ammo !== 0)) this.attack(car, gun, spec, index);
      // 連發打到一半停手超過一組的冷卻時間，下次重新從第一發算起。
      else if (gun.fired && gun.cd === 0 && !(input.fire & bit) && ++gun.idle >= spec.cooldown) gun.fired = 0;
    });
    car.input.press = 0;
  }

  // 裝著 T 級主砲的車，砲塔自己轉（car.turret 是相對車頭的角度）：對準最近的敵人，沒有敵人就轉回車頭；
  // 按住那把武器的發射鍵時停住不轉（原作 0x0605D03C）。
  aimTurret(car) {
    const slot = car.guns.findIndex(gun => gun && WEAPONS[gun.key].turret);
    if (slot < 0) { car.turret = 0; return; }
    if (car.input.fire & 1 << slot) return;
    const enemies = this.cars.filter(other => other.team !== car.team && other.hp > 0 && !other.removed);
    const target = enemies.length ? enemies.reduce((closest, next) => distance(car, next) < distance(car, closest) ? next : closest) : null;
    const { turretTurn, turretReturn } = this.tuning.battle;
    const rate = (target ? turretTurn : turretReturn) * DEG;
    const wanted = target ? angleTo(car, target) - car.angle : 0;
    car.turret = angleDelta(car.turret + clamp(angleDelta(wanted, car.turret), -rate, rate), 0);
  }

  // 行駛方式依車種（CARS 的 move）：先各自算出這一步的車頭、速度與行進方向，再一起往前走。
  drive(car, input) {
    const profile = this.tuning.cars[car.kind];
    const { move } = CARS[car.kind];
    if (move === 'omni') this.driveOmni(car, input, profile);
    else if (move) this.driveSkid(car, input, profile, move);
    else this.driveWheels(car, input, profile);
    this.roll(car, profile.grip?.wall);
  }

  // 這一步車頭轉多少：滑鼠與電腦給方向（aim）時最多轉到對準為止，鍵盤照轉向鍵。
  turnStep(car, input, maxTurn) {
    if (!maxTurn) return 0;
    return (input.aim === null ? input.turn : clamp(angleDelta(input.aim, car.angle) / maxTurn, -1, 1)) * maxTurn;
  }

  // 輪胎車：加速、煞車、滑行、轉向都除以重量，極速不受重量影響；行進方向每步朝車頭追抓地力那麼多度（甩尾）。
  driveWheels(car, input, profile) {
    const { steer, grip } = profile;
    const throttle = clamp(input.throttle, -1, 1);
    const amount = Math.abs(throttle);
    const force = value => value * 256 / car.weight;
    const gain = throttle > 0 ? steer.throttle : throttle < 0 ? steer.reverse : 1;

    const maxTurn = steer.amount * (Math.abs(car.speed) > grip.lossSpeed ? steer.high : steer.low) * gain / car.weight * car.mods.drive * DEG;
    if (Math.abs(car.speed) >= steer.minSpeed) car.angle += this.turnStep(car, input, maxTurn);

    let speed = car.speed;
    if (throttle > 0) {
      if (speed < 0) speed += force(profile.brake) * amount;
      else {
        const cap = car.maxSpeed * amount;
        const taper = cap - speed <= profile.topTaperRange ? profile.topTaperFactor : 1;
        speed = speed < cap ? Math.min(cap, speed + force(profile.accel) * car.mods.springs * amount * taper) : Math.max(cap, speed - force(profile.coast));
      }
    } else if (throttle < 0) {
      if (speed > 0) speed -= force(profile.brake) * amount;
      else {
        const cap = profile.reverseSpeed * amount;
        speed = -speed < cap ? Math.max(-cap, speed - force(profile.reverseAccel) * amount) : Math.min(-cap, speed + force(profile.coast));
      }
    } else {
      const slow = force(profile.coast);
      speed = speed > 0 ? Math.max(0, speed - slow) : Math.min(0, speed + slow);
    }
    car.speed = speed;

    const speedAbs = Math.abs(speed);
    if (speedAbs < 1) car.moveAngle = car.angle;
    const pull = Math.max(0, grip.base - Math.max(0, speedAbs - grip.lossSpeed) / grip.lossStep) * gain * DEG;
    car.moveAngle += clamp(angleDelta(car.angle, car.moveAngle), -pull, pull);
  }

  // 履帶車與氣墊車：停著也能轉車頭；加速和煞車用同一組驅動力（依目前行進的方向取 accel 或 reverseAccel），煞到停才換方向。
  // 履帶車的行進方向永遠是車頭；氣墊車只有踩著油門時行進方向才慢慢追車頭，放開就照原方向滑。
  driveSkid(car, input, profile, move) {
    const { steer, grip } = profile;
    const throttle = clamp(input.throttle, -1, 1);
    const amount = Math.abs(throttle);
    const force = value => value * 256 / car.weight;
    // 轉向和車速無關。氣墊車的轉向量就是度數；履帶車照原作的整數算法除以重量。
    const degrees = move === 'hover' || !(steer.amount > 0) ? steer.amount
      : Math.max(1, Math.trunc(steer.amount * Math.floor(8192 / car.weight) / 256));
    car.angle += this.turnStep(car, input, degrees * car.mods.drive * DEG);

    let { speed } = car;
    if (!throttle) {
      const slow = force(profile.coast);
      speed = speed > 0 ? Math.max(0, speed - slow) : Math.min(0, speed + slow);
    } else if (speed * throttle < 0) {
      const brake = force(speed > 0 ? profile.accel : profile.reverseAccel) * amount;
      speed = speed > 0 ? Math.max(0, speed - brake) : Math.min(0, speed + brake);
    } else {
      const cap = (throttle > 0 ? car.maxSpeed : profile.reverseSpeed) * amount;
      const push = force(throttle > 0 ? profile.accel * car.mods.springs : profile.reverseAccel) * amount;
      const fast = Math.abs(speed);
      speed = (fast < cap ? Math.min(cap, fast + push) : Math.max(cap, fast - force(profile.coast))) * Math.sign(throttle);
    }
    car.speed = speed;

    if (move === 'tracked' || speed === 0) car.moveAngle = car.angle;
    else if (throttle) {
      const pull = Math.floor(grip.pull * 256 / car.weight) * DEG;
      car.moveAngle += clamp(angleDelta(car.angle, car.moveAngle), -pull, pull);
    }
  }

  // 全方向車：推力往指定方向加到速度上，超過極速就切到極速；沒有推力時沿原方向滑行減速。速度是大小，方向記在 moveAngle。
  // 鍵盤（有 rotate）：移動鍵指畫面的上下左右，轉車頭鍵只轉車頭。滑鼠與電腦：車頭朝 aim 轉，油門沿車頭前進或後退。
  driveOmni(car, input, profile) {
    const screen = Number.isFinite(input.rotate);
    const maxTurn = profile.steer.amount * car.mods.drive * DEG;
    car.angle += screen ? clamp(input.rotate, -1, 1) * maxTurn : this.turnStep(car, input, maxTurn);

    const throttle = clamp(input.throttle, -1, 1);
    const side = screen ? clamp(input.turn, -1, 1) : 0;
    const amount = Math.min(1, Math.hypot(throttle, side));
    const direction = screen ? Math.atan2(-throttle, side) : car.angle + (throttle < 0 ? Math.PI : 0);
    const cap = car.maxSpeed * amount;
    // 比目前能推到的極速還快（沒有推力、油門放小或剛調低極速）時只滑行減速，方向不變。
    if (!amount || car.speed > cap) {
      car.speed = Math.max(0, car.speed - profile.coast * 256 / car.weight);
      return;
    }
    const push = profile.thrust * 256 / car.weight * amount * car.mods.springs;
    const x = car.speed * Math.cos(car.moveAngle) + push * Math.cos(direction);
    const y = car.speed * Math.sin(car.moveAngle) + push * Math.sin(direction);
    car.speed = Math.min(cap, Math.hypot(x, y));
    if (car.speed > 0) car.moveAngle = Math.atan2(y, x);
  }

  // 沿行進方向走一步，兩個軸分開試，才能貼著牆滑；撞牆時速度打折，wallPull 度內把行進方向轉回車頭。
  roll(car, wallPull = 0) {
    const step = car.speed / 256;
    const x = car.x + Math.cos(car.moveAngle) * step;
    const y = car.y + Math.sin(car.moveAngle) * step;
    const safeX = !this.blocked(x, car.y, car.radius);
    if (safeX) car.x = x;
    const safeY = !this.blocked(car.x, y, car.radius);
    if (safeY) car.y = y;
    if (!safeX || !safeY) {
      car.speed *= this.tuning.battle.wallSlowdown;
      car.moveAngle += clamp(angleDelta(car.angle, car.moveAngle), -wallPull * DEG, wallPull * DEG);
    }
  }

  attack(car, gun, spec, index) {
    const angle = car.angle + (gun.mount === 'rear' ? Math.PI : 0) + (WEAPONS[gun.key].turret ? car.turret : 0);
    // 主砲的砲口在車前方，距離隨車身大小；其他武器在固定的距離，依槽位左右錯開。
    const { size, scale } = this.tuning.cars[car.kind].hit;
    const forward = spec.muzzle ? spec.muzzle * size * scale / 256 / 65536 : 26;
    const side = spec.muzzle ? 0 : (index % 3 - 1) * 8;
    const x = car.x + Math.cos(angle) * forward - Math.sin(car.angle) * side;
    const y = car.y + Math.sin(angle) * forward + Math.cos(car.angle) * side;
    const { damage, cooldown } = weaponStats(gun, car, this.tuning);
    gun.cd = Math.round(cooldown);
    if (spec.burst) {
      gun.fired = (gun.fired ?? 0) + 1;
      gun.idle = 0;
      if (gun.fired < spec.burst) gun.cd = spec.burstInterval;
      else gun.fired = 0;
    }
    // 砲口伸在車身外面：車身和砲口之間隔著牆時打在牆上，不能從牆的另一側飛出去。車不在這裡檢查，
    // 貼得比砲口近的目標本來就打不到（原作的戰車砲塔也是）。
    const wall = this.wallBetween(car, { x, y });
    // 自動發射與電腦車（ammo: null）彈藥無限；霰彈一顆耗 1 彈，剩不到一整組就射剩下的。
    const spends = gun.ammo !== null && gun.auto !== true;
    const pellets = Math.min(spec.pellets ?? 1, spends ? gun.ammo : Infinity);
    if (spends) gun.ammo -= pellets;
    for (let pellet = 0; pellet < pellets; pellet++) {
      // 第一顆正前，之後左、右各偏 spread 度。
      const turned = angle + (pellet ? (pellet % 2 ? -1 : 1) * Math.ceil(pellet / 2) * spec.spread * DEG : 0);
      const shot = { ...spec, id: ++this.sequence, owner: car.id, team: car.team, key: gun.key, x, y, angle: turned, damage, pitch: spec.speed / 60, flown: 0 };
      if (wall) this.explode({ ...shot, ...wall }, false);
      else this.shots.push(shot);
    }
    this.effects.push({ kind: 'flash', ...(wall ?? { x, y }), angle, size: 17, life: .10, color: spec.color });
  }

  // from 走到 to（含 to）路上第一個在牆裡的點；沒有牆是 null。
  wallBetween(from, to) {
    const count = Math.ceil(distance(from, to) / SHOT_PITCH);
    for (let i = 1; i <= count; i++) {
      const x = from.x + (to.x - from.x) * i / count;
      const y = from.y + (to.y - from.y) * i / count;
      if (this.blocked(x, y, 0)) return { x, y };
    }
    return null;
  }

  // 電腦車（A 型打法的簡化版）：只打最近的玩家車；目標在正前方 fireAngle 度內才開火；
  // 正前方且距離夠遠時衝過去，其他情況距離大於 keepDistance 就靠近，否則往反方向開拉開距離；要轉很大的角度時只踩一小半油門。
  think(car, players) {
    const rules = this.tuning.enemy;
    car.attack -= STEP;
    const input = { ...STOP };
    car.input = input;
    if (car.role === 'dummy' || !players.length) return;
    const target = players.reduce((closest, next) => distance(car, next) < distance(car, closest) ? next : closest);
    const range = distance(car, target);
    const toTarget = angleTo(car, target);
    const aligned = Math.abs(angleDelta(toTarget, car.angle)) <= rules.fireAngle * DEG;
    const ready = car.attack <= 0 && range <= rules.fireRange && this.clearSegment(car, target);
    // 戰車砲塔自己瞄準，只看砲塔有沒有對準；它只給「新按下」不給「按住」，按住會讓砲塔停住。
    const turretAimed = Math.abs(angleDelta(toTarget, car.angle + car.turret)) <= rules.turretFireAngle * DEG;
    const slots = pick => car.guns.reduce((mask, gun, index) => gun && pick(gun) ? mask | 1 << index : mask, 0);
    if (ready && aligned) input.fire = slots(gun => gun.mount !== 'rear' && !WEAPONS[gun.key].turret);
    input.press = input.fire | (ready && turretAimed ? slots(gun => WEAPONS[gun.key].turret) : 0);
    if (car.role === 'turret') {
      car.angle += clamp(angleDelta(toTarget, car.angle), -3 * DEG, 3 * DEG);
      return;
    }
    const approach = aligned && range >= rules.chargeDistance || range > rules.keepDistance;
    const desired = approach ? toTarget : toTarget + Math.PI;
    const obstacle = this.blocked(car.x + Math.cos(desired) * 58, car.y + Math.sin(desired) * 58, car.radius + 8);
    input.aim = desired + (obstacle ? this.detour(car, desired) : 0);
    const sharp = Math.abs(angleDelta(input.aim, car.angle)) >= rules.turnSlowAngle * DEG;
    // 輪胎車要有速度才轉得動：還沒到最低可轉向速度時踩滿，否則貼著牆的重車（壓路機）會永遠轉不出來。
    const rolling = Math.abs(car.speed) >= (this.tuning.cars[car.kind].steer.minSpeed ?? 0);
    input.throttle = sharp && rolling ? rules.turnSlowThrottle : 1;
  }

  // 這一步子彈要走的路切成小段逐段檢查：撞牆就消失；碰到車的碰撞區就依碰到的面扣裝甲。
  // 子彈打得到所有車，只有發射它的那台不會被自己打到；車在停頓或無敵時打不到，子彈直接穿過。
  updateShots() {
    for (const shot of this.shots) {
      let travel = Math.min(shot.pitch, shot.range - shot.flown);
      shot.flown += travel;
      while (travel > 0) {
        const part = Math.min(SHOT_PITCH, travel);
        travel -= part;
        shot.x += Math.cos(shot.angle) * part;
        shot.y += Math.sin(shot.angle) * part;
        if (this.blocked(shot.x, shot.y, 0)) { this.explode(shot, false); shot.range = 0; break; }
        const struck = this.cars.some(car => {
          if (car.id === shot.owner || car.hp <= 0 || car.removed) return false;
          const side = this.touchSide(car, shot.x, shot.y, shot.shotRadius);
          return side !== null && this.strike(car, shot, side, shot);
        });
        if (struck) { this.explode(shot, true); shot.range = 0; break; }
      }
      // 飛到射程盡頭就是落地，高爆彈照樣爆炸。
      if (shot.range && shot.flown >= shot.range) this.explode(shot, false);
    }
    this.shots = this.shots.filter(shot => shot.flown < shot.range);
  }

  // 高爆彈引爆：留下一個爆風。direct 表示砲彈直接打中車（不是落地或撞牆）。
  explode(shot, direct) {
    const blast = this.tuning.blasts[shot.blast];
    if (!blast) return;
    const { x, y } = shot;
    this.blasts.push({ ...blast, x, y, left: direct ? shot.blastSteps ?? blast.steps : blast.groundSteps });
    this.effects.push({ kind: 'blast', level: shot.blast, air: direct, x, y, size: blast.radius, life: .35, color: '#ffb347' });
  }

  // 爆風在有效期間每一步打所有碰到的車（敵我與射手自己），停頓或無敵中的打不到。
  updateBlasts() {
    for (const blast of this.blasts) {
      for (const car of this.cars) {
        if (car.hp <= 0 || car.removed) continue;
        const side = this.touchSide(car, blast.x, blast.y, blast.radius);
        if (side !== null) this.strike(car, blast, side, blast);
      }
      blast.left--;
    }
    this.blasts = this.blasts.filter(blast => blast.left > 0);
  }

  circlesOf(car) {
    const { front, rear } = car.geometry;
    const ux = Math.cos(car.angle);
    const uy = Math.sin(car.angle);
    const circles = [];
    if (front.radius > 0) circles.push({ side: 'front', x: car.x + ux * front.offset, y: car.y + uy * front.offset, r: front.radius });
    if (rear.radius > 0) circles.push({ side: 'rear', x: car.x + ux * rear.offset, y: car.y + uy * rear.offset, r: rear.radius });
    return circles;
  }

  // 一個半徑 radius 的圓碰到這台車的哪一面：只碰前面是 'front'，碰到後面（含兩個都碰到）是 'rear'，沒碰到是 null。
  touchSide(car, x, y, radius = 0) {
    let side = null;
    for (const circle of this.circlesOf(car)) {
      if (Math.hypot(x - circle.x, y - circle.y) > circle.r + radius) continue;
      if (circle.side === 'rear') return 'rear';
      side = 'front';
    }
    return side;
  }

  // 另一台車的碰撞區碰到 car 的哪一面（同 touchSide 的規則）。
  contactSide(car, other) {
    let side = null;
    const others = this.circlesOf(other);
    for (const circle of this.circlesOf(car)) {
      if (!others.some(target => Math.hypot(circle.x - target.x, circle.y - target.y) < circle.r + target.r)) continue;
      if (circle.side === 'rear') return 'rear';
      side = 'front';
    }
    return side;
  }

  immune(car) {
    return car.hitStop > 0 || car.frozen || car.invuln > 0;
  }

  // 扣血（含舊成長系統的受傷加成與護罩減傷）；歸零時留下爆炸特效，練習場的靶則直接重置。
  // 回傳 true 表示這次扣血讓車倒下（練習場的靶倒下後已重置，呼叫的人不要再對它套用停頓與擊退）。
  damage(car, amount) {
    car.hp = Math.max(0, car.hp - amount * (car.incoming || 1) * (car.shield > 0 ? this.tuning.battle.shieldDamageFactor : 1));
    this.effects.push({ kind: car.hp ? 'hit' : 'ring', x: car.x, y: car.y, size: car.hp ? 12 : 46, life: car.hp ? .18 : .49, color: car.color });
    if (car.hp > 0) return false;
    if (this.type === 'test') this.resetDummy(car);
    return true;
  }

  // 一次攻擊命中：傷害 ＝ 攻擊力 － 被打那一面的裝甲，≤ 0 就不受傷、也沒有後續；有傷害則依序停頓、無敵、擊退。
  // 回傳 false 表示車在停頓或無敵、打不到（子彈會穿過）；true 表示這發攻擊已經用掉。
  strike(car, attack, side, from) {
    if (this.immune(car)) return false;
    const amount = attack.damage - car.armor[side];
    if (amount <= 0) return true;
    if (this.damage(car, amount)) return true;
    const dx = car.x - from.x;
    const dy = car.y - from.y;
    const length = Math.hypot(dx, dy);
    const [ux, uy] = length > 1e-6 ? [dx / length, dy / length] : [Math.cos(car.angle), Math.sin(car.angle)];
    car.hitStop = attack.hitStop;
    car.recover = car.hitStop <= 0; // 沒有停頓時，下一步直接開始無敵與擊退
    car.pending = { invuln: attack.invuln, knockSteps: attack.knockSteps, force: attack.knockForce, dx: ux, dy: uy };
    return true;
  }

  // 車身此刻是不是武器（壓路機高速時）：回傳要打出去的攻擊，不是就回傳 null。
  bodyAttack(car) {
    const { body } = this.tuning.cars[car.kind];
    if (!body || car.speed < body.lowSpeed) return null;
    const { hitStop, invuln, knockSteps, knockForce } = body;
    return { damage: car.speed >= body.highSpeed ? body.highDamage : body.lowDamage, hitStop, invuln, knockSteps, knockForce };
  }

  // 車撞車：每一對車在剛接觸的那一步算一次（黏在一起推擠不重複算）。
  // 傷害 ＝ 衝撞力 × 速度係數 ÷ 256 × 重量係數 ÷ 256 ÷ 2 － 對方被撞那一面的裝甲，兩台車都會停頓。
  // 車身是武器的車（見 bodyAttack）不做一般的衝撞，改在接觸期間每一步打對方一次；對方停頓或無敵時打不到。
  collideCars(alive) {
    const touching = new Set();
    for (let left = 0; left < alive.length; left++) {
      for (let right = left + 1; right < alive.length; right++) {
        const a = alive[left];
        const b = alive[right];
        if (a.hp <= 0 || b.hp <= 0) continue;
        const aSide = this.contactSide(a, b);
        if (aSide) {
          const key = a.id + '|' + b.id;
          const bSide = this.contactSide(b, a) ?? 'front';
          const [aBody, bBody] = [this.bodyAttack(a), this.bodyAttack(b)];
          touching.add(key);
          if (!this.contacts.has(key)) this.ram(a, b, aSide, bSide);
          if (aBody) this.strike(b, aBody, bSide, a);
          if (bBody) this.strike(a, bBody, aSide, b);
        }
        const gap = a.radius + b.radius - distance(a, b);
        // 車身當武器的車（高速的壓路機）不會被車擋下，直接穿過去（原作 0x06043D6E、0x06043E60：obj+8 有 0x08 時移動不受其他物件阻擋）。
        if (gap <= 0 || this.bodyAttack(a) || this.bodyAttack(b)) continue;
        const angle = angleTo(a, b);
        const dx = Math.cos(angle) * (gap / 2 + .05);
        const dy = Math.sin(angle) * (gap / 2 + .05);
        if (!this.blocked(a.x - dx, a.y - dy, a.radius)) { a.x -= dx; a.y -= dy; }
        if (!this.blocked(b.x + dx, b.y + dy, b.radius)) { b.x += dx; b.y += dy; }
      }
    }
    this.contacts = touching;
  }

  ram(a, b, aSide, bSide) {
    const { ramStopDivisor } = this.tuning.battle;
    const blow = (rammer, victim, side) => {
      const speedFactor = clamp((Math.abs(rammer.speed) - rammer.refSpeed) / 2 + 256, 64, 512);
      const weightFactor = clamp((rammer.weight - victim.weight) / 2 + 256, 64, 640);
      const power = this.tuning.cars[rammer.kind].ramPower * speedFactor / 256 * weightFactor / 256;
      return { damage: power / 2 - victim.armor[side], stop: Math.floor(speedFactor / ramStopDivisor) + 1 };
    };
    const hits = [[a, b, bSide], [b, a, aSide]].filter(([rammer]) => !this.bodyAttack(rammer))
      .map(([rammer, victim, side]) => [victim, blow(rammer, victim, side)]);
    // 先判斷兩邊能不能受傷再一起扣，才不會因為誰先算而互相影響。
    const hurt = hits.map(([victim, { damage }]) => !this.immune(victim) && damage > 0);
    const down = hits.map(([victim, { damage }], index) => hurt[index] && this.damage(victim, damage));
    for (const [index, [victim, { stop }]] of hits.entries()) {
      if (down[index] || victim.hp <= 0) continue;
      victim.hitStop = Math.max(victim.hitStop, stop);
      victim.pending ??= { invuln: 0, knockSteps: 0, force: 0, dx: 0, dy: 0 };
    }
  }

  clearSegment(from, to, spacing = 12) {
    const count = Math.ceil(distance(from, to) / spacing);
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
      cars: this.cars.filter(car => !car.removed && (car.team === 0 || car.hp > 0)).map(({ id, name, kind, team, color, x, y, angle, turret, speed, radius, hp, maxHp, revive, shield, hitStop, frozen, guns }) =>
        ({ id, name, kind, team, color, x, y, angle, turret, speed, radius, hp, maxHp, revive, shield, stun: hitStop > 0 || frozen ? 1 : 0, guns })),
      shots: this.shots.map(({ id, x, y, angle, color, team, key, flown, flight }) => ({ id, x, y, angle, color, team, key, drop: flown > flight })),
      effects: this.effects,
    };
  }
}
