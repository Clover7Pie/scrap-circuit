import { arenaBlocked, arenaById, chooseArena, terrainAt } from './arena.mjs';
import { BattleEquipment, SHOT_PITCH } from './battle-equipment.mjs';
import { BattleDrops } from './battle-drops.mjs';
import { oilSpin } from './battle-hazards.mjs';
import { BattleObstacles } from './battle-obstacles.mjs';
import { CPU_CARS, cpuLevel, driveCpu, recoverCpu } from './cpu.mjs';
import { TYPE_B_CARS, driveTypeB } from './cpu-type-b.mjs';
import { fleeInput, footGeometry, footSpot, makeDriver, walk } from './driver.mjs';
import { BOSSES, CARS, LEGACY_GROWTH, PISTOL_BUTTON, WEAPONS, attackKindOf, canAutoFire, carSpec, clamp, defaultLoadout, defaultTuning, deviceOn, mergeTuning, pick, seededRandom, targetable, usableWeapon, weaponModifiers } from './catalog.mjs';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const STEP = 1 / 60; // 原作的一次更新 ＝ 本作的一步（1/60 秒）；速度值 ÷ 256 ＝ 每步移動的像素
const ENEMY_SPAWN_DISTANCE = 400;
const EASE_HOME = 2; // 固定靶每步回原位的距離
// 步行的駕駛被車撞到：停頓一下、被撞飛，起身前 1 秒不會再被傷到。
const RUN_OVER = { attackKind: 'ram', hitStop: 6, invuln: 60, knockSteps: 12, knockForce: 640 };
const ROLL_STEP = 8; // 一次最多前進這麼遠就檢查一次牆（衝刺時一步超過 20 點，不分段會穿牆）。
// rotate 只有鍵盤模式會給（全方向車的轉車頭鍵）；null 表示滑鼠或電腦，全方向車照車頭前進後退。
// board 是「下車／上車」鍵按下一次，repair 是維修鍵按著。
const STOP = { throttle: 0, turn: 0, aim: null, rotate: null, fire: 0, press: 0, board: false, repair: false };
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
  #equipment;
  #obstacles;
  #obstacleSeed;
  #drops;
  #cannonRandom;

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
    this.effects = [];
    this.cars = [];
    // 下車的駕駛（步行中的，含倒地的）；坐在車上的駕駛只記在車的 driverHp。
    this.drivers = [];
    this.#equipment = new BattleEquipment({
      blocked: (x, y) => this.blocked(x, y, 0, true),
      obstacleAt: (x, y, pad) => this.#obstacles.blocked(x, y, pad) ||
        this.cars.some(car => car.wreck && !car.removed && this.touchSide(car, x, y, pad) !== null),
      hitObstacles: (x, y, radius, attack, source) => this.hitObstacles(x, y, radius, attack, source),
      hit: (car, attack, radius) => {
        const side = this.touchSide(car, attack.x, attack.y, radius);
        return side !== null && this.strike(car, attack, side, attack);
      },
      touch: (car, x, y, radius) => this.touchSide(car, x, y, radius),
      reflects: car => !this.immune(car) && deviceOn(car, 'reflectShield'),
      strike: (car, attack, side, from) => this.strike(car, attack, side, from),
      pull: (car, anchor, radius, force) => this.pull(car, anchor, radius, force),
      // 打倒的車（含重置過的靶車）身上沒有待處理的受擊，不套減速。
      slow: (car, shot) => { if (car.hp > 0 && car.pending) car.slow = shot.slowSteps + Math.floor(this.random() * (shot.slowRandom + 1)); },
      // 換位雷射只換車，對步行的駕駛直接穿過。
      swap: (ownerId, victim, steps) => !victim.foot && this.startSwap(ownerId, victim, steps),
      gravity: (car, hole, radius) => this.gravity(car, hole, radius),
      oil: (car, puddle) => this.oil(car, puddle),
      honk: steps => {
        for (const driver of this.drivers) {
          if (this.canAct(driver)) driver.gesture = Math.max(0, Math.round(steps));
        }
      },
      burnPerStep: () => this.tuning.battle.burnDamage,
      nextId: () => ++this.sequence,
      random: () => this.random(),
      addEffect: effect => this.effects.push(effect),
    });
    this.#obstacles = new BattleObstacles({
      blast: (point, level) => this.#equipment.blastAt(point, level),
      barrage: (point, spec) => this.#equipment.arenaBarrage(point, spec),
      fire: (point, spec) => this.#equipment.fireAt(point, spec),
      tree: point => this.#equipment.blastEffect(point, 'small'),
      destroyed: obstacle => this.#drops?.fromObstacle(obstacle, this.tuning.drops),
    });
    this.contacts = new Set();
    // 換位雷射打中、還在停頓中的對調。
    this.swaps = [];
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
    this.#obstacles.place(this.arena, this.tuning.obstacles, this.largestRadius(), this.cars.flatMap(car => [
      { x: car.x, y: car.y, radius: car.radius },
      ...this.circlesOf(car).map(({ x, y, r }) => ({ x, y, radius: r })),
    ]).concat(this.drivers), this.#obstacleSeed);
    if (type !== 'test') {
      this.#drops = new BattleDrops(players.map(player => player.id), seededRandom(this.#obstacleSeed ^ 0x9E3779B9));
      // 脫落與補給各用獨立序列，重擊次數不影響電腦選招或下一場抽籤。
      this.#cannonRandom = seededRandom(this.#obstacleSeed ^ 0x85EBCA6B);
    }
  }

  // 單場受擊測試可直接擺放彈體。畫面資料由 view 組裝。
  get shots() { return this.#equipment.shots; }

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
      car.battery = Math.min(car.battery, this.tuning.battle.batteryMax);
      car.driverHp = Math.min(car.driverHp, this.tuning.battle.driverHp);
    }
    for (const driver of this.drivers) {
      const { driverHp, driverRadius } = this.tuning.battle;
      Object.assign(driver, { maxHp: driverHp, hp: Math.min(driver.hp, driverHp), radius: driverRadius, geometry: footGeometry(driverRadius) });
    }
    for (const car of this.cars) this.unstick(car);
  }

  // 車身變大後原地可能卡在牆裡（卡住就開不動），挪到最近的空位；沒碰到牆的車不動。
  unstick(car) {
    if (car.wreck || car.removed || !this.blocked(car.x, car.y, car.radius)) return;
    const others = this.cars.filter(entry => entry !== car);
    [car.x, car.y] = this.openSpot(car.x, car.y, car.radius, car, () => true, others);
  }

  bossScale() {
    const { bossHpMultiplier, bossHpPerExtraPlayer } = this.tuning.battle;
    return bossHpMultiplier + bossHpPerExtraPlayer * (this.playerCount - 1);
  }

  // 車的數值 ＝ 數值表中的車種值（套上這位玩家的改造）＋ 身上所有裝備的重量，再乘上設備與詛咒倍率。
  applyCarStats(car) {
    const profile = car.spec = carSpec(this.tuning, car.kind, car.upgrades);
    const { mods } = car;
    car.weight = profile.weight + car.guns.reduce((total, gun) => total + (gun ? this.tuning.weapons[gun.key].weight : 0), 0);
    car.maxHp = profile.hp * car.hpScale + mods.bonusHp;
    car.geometry = carGeometry(profile.hit);
    car.radius = Math.max(car.geometry.front.radius, car.geometry.rear.radius);
    car.armor = { ...profile.armor };
    car.maxSpeed = profile.maxSpeed * mods.drive * mods.drag;
    car.refSpeed = profile.refSpeed;
  }

  buildCar({ id, name, team, kind, color, x, y, angle, guns, rule, hpScale = 1, mods = {}, upgrades }) {
    const car = {
      id, name, team, kind, color, rule, hpScale, upgrades: upgrades && { ...upgrades }, x, y, angle, moveAngle: angle, speed: 0, hp: 0, maxHp: 0,
      input: { ...STOP }, guns, turret: 0, shield: 0, revive: 0, removed: false, power: 1, cooldown: 1,
      hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null,
      // flash、boost：護盾擋下後的閃光、衝刺火焰還剩幾步。
      battery: this.tuning.battle.batteryStart, slow: 0, burn: 0, oil: null, flash: 0, boost: 0,
      // pilot 是現在開這台車的人（玩家編號；電腦車是自己的編號），沒人時是 null、empty 是 true。
      // driverHp 是坐在車上的那位駕駛的血量。wallet 是這台車的主人身上的錢，修車從這裡扣。
      pilot: id, empty: false, driverHp: this.tuning.battle.driverHp, wallet: 0,
      cannonTimer: 0, hpLag: 0, lostCannon: null,
      mods: { bonusHp: 0, drive: 1, drag: 1, springs: 1, ...mods },
    };
    this.applyCarStats(car);
    car.hp = car.maxHp;
    return car;
  }

  addPlayer(player) {
    if (this.cars.some(car => car.id === player.id)) return;
    const profile = this.tuning.cars[player.car];
    const position = this.cars.filter(car => car.rule === 'player').length;
    // 舊成長系統停用時，設備、詛咒、祝福與額外生命都不生效。
    const { gear, curses, blessing, bonusHp } = LEGACY_GROWTH ? player : { gear: [], curses: [], blessing: null, bonusHp: 0 };
    const count = kind => gear.filter(item => item === kind).length;
    // 彈藥每場補滿。
    const guns = player.slots.map(item => item && !item.broken ? { ...item, ammo: this.tuning.weapons[item.key].ammo ?? null, cd: 0 } : null);
    const geometry = carGeometry(profile.hit);
    const car = this.buildCar({
      id: player.id, name: player.name, team: 0, kind: player.car, color: player.color,
      ...this.playerSpot(position, geometry),
      angle: 0, guns, rule: 'player', upgrades: player.upgrades,
      mods: { bonusHp, drive: 1 + count('drive') * .20, drag: curses.includes('drag') ? .88 : 1, springs: 1 + count('springs') * .15 },
    });
    Object.assign(car, weaponModifiers(player, this.type === 'boss'), {
      incoming: curses.includes('leak') ? 1.15 : 1, build: gear.join(),
    });
    car.hp = this.type === 'test' ? car.maxHp : Math.max(0, Math.min(player.hp, car.maxHp));
    car.wallet = player.money ?? 0;
    car.auto = player.auto !== false;
    car.pistol = player.pistol === 'equipped';
    car.pistolCd = 0;
    // 駕駛受的傷跨場延續；試車場一律是滿的。
    if (this.type !== 'test') car.driverHp = Math.min(player.driverHp ?? car.driverHp, car.driverHp);
    if (this.type === 'boss') {
      if (blessing === 'repair') car.hp = Math.min(car.hp + 35, car.maxHp);
      if (blessing === 'armor') car.shield = 8;
    }
    this.cars.push(car);
    // 沒修的廢車照樣放在出生點，人站在旁邊。
    if (car.hp <= 0) this.disembark(car);
  }

  syncTest(players) {
    const ids = new Set(players.map(player => player.id));
    this.cars = this.cars.filter(car => car.rule !== 'player' || ids.has(car.id));
    this.drivers = this.drivers.filter(driver => driver.team === 1 || ids.has(driver.owner));
    for (const car of this.cars) if (car.team === 0 && car.pilot && !ids.has(car.pilot)) this.vacate(car);
    for (const player of players) {
      const car = this.cars.find(entry => entry.id === player.id);
      const changed = car && (car.kind !== player.car || car.build !== (LEGACY_GROWTH ? player.gear : []).join() ||
        player.slots.some((item, i) => (item?.broken ? undefined : item?.id) !== car.guns[i]?.id));
      const rider = changed ? car.pilot : null;
      if (changed) {
        // 換車一律回到車上；他正開著別人的車就讓出來，別人正開著他的舊車就回自己的車。
        for (const other of this.cars) if (other.pilot === car.id) this.vacate(other);
        this.cars.splice(this.cars.indexOf(car), 1);
        this.removeDriver(car.id);
      }
      this.addPlayer(player);
      if (rider && rider !== car.id) this.seat(rider);
      const current = this.cars.find(entry => entry.id === player.id);
      // 改造過的數值直接換上，不用重建車。
      current.upgrades = player.upgrades && { ...player.upgrades };
      this.applyCarStats(current);
      if (changed) {
        // 行駛方式一樣才把速度帶過去；不同方式的速度與行進方向意義不同，換過去是停著的。
        const alike = CARS[car.kind].move === CARS[current.kind].move;
        Object.assign(current, { x: car.x, y: car.y, angle: car.angle, moveAngle: alike ? car.moveAngle : car.angle, speed: alike ? car.speed : 0 });
        // 換成比較大的車時，原地可能卡在牆裡。
        this.unstick(current);
      }
      current.color = player.color;
      current.name = player.name;
      current.pistol = player.pistol === 'equipped';
      const driver = this.driverOf(player.id);
      if (driver) driver.pistol = current.pistol;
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
    const usesAmmo = !role && TYPE_B_CARS.has(kind);
    const car = this.buildCar({
      id: 'e' + ++this.sequence, name: role === 'dummy' ? '測試靶' : role === 'turret' ? '發射靶' : '',
      team: 1, kind, color: this.tuning.enemy.color, x, y, angle: Math.PI, rule,
      // B 型會用完彈藥並能補給。A 型沿用原本的無限彈藥，戈爾貢飛彈例外。
      guns: loadout.map(entry => entry && {
        ...entry, id: ++this.sequence, level: 1, ammo: usesAmmo || WEAPONS[entry.key].scarce ? this.tuning.weapons[entry.key].ammo ?? null : null, cd: 0, auto: false,
      }),
      hpScale: rule === 'boss' ? this.bossScale() : 1,
    });
    const jitter = this.random();
    // 用首台敵車已抽到的亂數開出障礙物序列，擺放次數不會改變戰鬥和路線的抽籤。
    this.#obstacleSeed ??= Math.floor(jitter * 2 ** 32);
    Object.assign(car, { role, home: { x, y }, attack: this.tuning.enemy.firstShot + jitter,
      cpuLevel: cpuLevel(this.floor, this.tuning.battle.cpuLevelFloors) });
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

  // 輸入記在這位玩家現在的身體上：步行中的駕駛，或他正在開的車。
  setInput(id, input) {
    const unit = this.driverOf(id) ?? this.cars.find(car => car.pilot === id && !car.removed);
    if (unit) unit.input = { ...input, press: unit.input.press | input.press, board: unit.input.board || Boolean(input.board), repair: Boolean(input.repair) };
  }

  remove(id) {
    for (const car of this.cars) if (car.pilot === id && car.id !== id) this.vacate(car);
    this.removeDriver(id);
    const home = this.cars.find(entry => entry.id === id);
    // 隊友正開著他的車就留在場上。
    if (home && (home.empty || home.pilot === id)) {
      this.vacate(home);
      Object.assign(home, { removed: true, hp: 0 });
    }
  }

  // id 這位玩家下了車時，回傳步行中的他（含倒地的）。
  driverOf(id) {
    return this.drivers.find(driver => driver.owner === id);
  }

  removeDriver(id) {
    this.drivers = this.drivers.filter(driver => driver.owner !== id);
  }

  // 打完時這位駕駛剩多少血：倒地的下一場以 1 血開始。
  driverHpOf(id) {
    const driver = this.driverOf(id);
    if (driver) return driver.hp > 0 ? Math.ceil(driver.hp) : 1;
    return Math.ceil(this.cars.find(car => car.pilot === id)?.driverHp ?? this.tuning.battle.driverHp);
  }

  // 車上的人不見了（沒有人下車站到旁邊）。
  vacate(car) {
    Object.assign(car, { pilot: null, empty: true, input: { ...STOP } });
    this.switchOff(car);
  }

  // 車上的人出來站到車旁邊。駕駛的樣子、名字照他自己的車。
  disembark(car) {
    const home = this.cars.find(entry => entry.id === car.pilot) ?? car;
    const driver = makeDriver(home, car.driverHp, this.tuning.battle, this.footSpot(car));
    driver.input = { ...car.input, board: false };
    this.vacate(car);
    this.drivers.push(driver);
    return driver;
  }

  // 練習場：讓這位玩家直接坐回自己的車，駕駛血量補滿。
  seat(id) {
    this.removeDriver(id);
    for (const car of this.cars) if (car.pilot === id && car.id !== id) this.vacate(car);
    const home = this.cars.find(car => car.id === id);
    if (!home) return;
    const other = home.pilot;
    Object.assign(home, { pilot: id, empty: false, driverHp: this.tuning.battle.driverHp });
    if (other && other !== id) this.seat(other);
  }

  // 步行的駕駛是不是貼著這台車。
  beside(driver, car) {
    return this.touchSide(car, driver.x, driver.y, driver.radius + this.tuning.battle.boardReach) !== null;
  }

  // 貼著的車裡優先挑自己的，再挑最近的。
  closest(driver, cars) {
    return cars.find(car => car.id === driver.owner) ??
      cars.reduce((best, car) => !best || distance(driver, car) < distance(driver, best) ? car : best, null);
  }

  // 這一隊還站著的單位：有人開的車和步行中的駕駛。
  standing(team) {
    return [...this.cars.filter(car => !car.empty), ...this.drivers].filter(unit => unit.team === team && unit.hp > 0 && !unit.removed);
  }

  // 彈體、爆風、火焰打得到的東西：所有的車和還沒倒下的步行駕駛。
  units() {
    return [...this.cars, ...this.drivers.filter(driver => driver.hp > 0 && !driver.removed)];
  }

  // 一次呼叫 ＝ 一次更新（1/60 秒）；參數只為相容舊呼叫，不影響步長。
  step() {
    if (this.result) return;
    this.time += STEP;
    if (this.started > 0) {
      this.started -= STEP;
      return;
    }
    this.#equipment.begin(this.tuning);
    for (const car of this.cars) this.tickCannon(car);
    this.#drops?.begin();
    this.#obstacles.advance();
    this.tickWrecks();
    this.finishSwaps();
    for (const driver of this.drivers) if (driver.gesture > 0) driver.gesture--;
    this.rideKeys();
    const alive = this.cars.filter(car => car.hp > 0 && !car.removed);
    const players = this.standing(0);
    const targets = this.units();
    for (const car of this.cars) {
      this.fade(car);
      if (car.pistolCd > 0) car.pistolCd--;
      if (car.hp <= 0) {
        this.switchOff(car);
        if (this.type === 'test' && !car.removed) this.resetDummy(car);
        continue;
      }
      this.tick(car, players, targets);
    }
    for (const driver of this.drivers) {
      this.fade(driver);
      this.tickDriver(driver, players);
    }
    this.repairCars();
    this.collideCars(alive);
    this.trample(alive);
    const units = this.units();
    this.#equipment.advance(units, this.tuning);
    for (const unit of units) if (unit.invuln > 0) unit.invuln--;
    this.eject();
    for (const car of this.cars) {
      if (car.team === 1 && car.hp <= 0 && !car.removed && !car.wreck) {
        car.wreck = { size: car.spec.hit.size, burn: car.burn, seen: new WeakSet() };
      }
    }
    this.rescue();
    // 練習場倒下的駕駛回到車上，敵人倒下的駕駛不用留在場上。
    this.drivers = this.drivers.filter(driver => !driver.removed && (driver.team === 0 || driver.hp > 0));
    this.#drops?.advance(this.cars, this.drivers, this.tuning, (unit, x, y, radius) => this.touchSide(unit, x, y, radius) !== null);
    for (const effect of this.effects) effect.life -= STEP;
    this.effects = this.effects.filter(effect => effect.life > 0);
    if (this.type !== 'test') {
      if (!this.standing(0).length) this.result = 'loss';
      else if (!this.cars.some(car => car.team === 1 && car.hp > 0)) this.result = 'win';
    }
  }

  fade(unit) {
    unit.shield = Math.max(0, unit.shield - STEP);
    unit.flash = Math.max(0, unit.flash - 1);
    unit.boost = Math.max(0, unit.boost - 1);
  }

  // 按了下車／上車鍵：在車上就下車；步行時坐進身邊沒人又能開的車。
  rideKeys() {
    const walkers = this.drivers.filter(driver => driver.team === 0 && driver.input.board);
    const riders = this.cars.filter(car => car.team === 0 && !car.empty && car.input.board);
    for (const driver of walkers) {
      driver.input.board = false;
      this.climbIn(driver);
    }
    for (const car of riders) {
      car.input.board = false;
      if (car.hp > 0 && !car.removed && car.hitStop <= 0) this.disembark(car);
    }
  }

  climbIn(driver) {
    if (!this.canAct(driver)) return;
    const car = this.closest(driver, this.cars.filter(entry => entry.empty && !entry.removed && entry.hp > 0 && this.beside(driver, entry)));
    if (!car) return;
    // 從敵人手上修起來的車：自動發射照這位玩家的習慣。
    if (car.captured) {
      const { auto } = this.cars.find(entry => entry.id === driver.owner) ?? car;
      for (const gun of car.guns) if (gun && canAutoFire(gun, this.tuning)) gun.auto = auto;
    }
    Object.assign(car, { pilot: driver.owner, empty: false, driverHp: driver.hp, input: { ...driver.input, press: 0 } });
    this.removeDriver(driver.owner);
  }

  canAct(driver) {
    return driver.hp > 0 && !driver.removed && !driver.air && !driver.gesture && !driver.knock && !driver.frozen && driver.hitStop <= 0;
  }

  // 步行時按住維修鍵：修身邊的車（自己的、隊友的、沒人的敵方廢車），錢隨量扣，錢用完就停。試車場不收錢。
  repairCars() {
    const { fieldRepairSeconds } = this.tuning.battle;
    for (const driver of this.drivers) {
      driver.repairing = null;
      if (driver.team !== 0 || !driver.input.repair || !this.canAct(driver)) continue;
      const home = this.cars.find(car => car.id === driver.owner);
      const car = this.closest(driver, this.cars.filter(entry => !entry.removed && entry.hp < entry.maxHp &&
        (entry.team === 0 || entry.empty) && this.beside(driver, entry)));
      if (!home || !car) continue;
      // 價錢是每 10% 血量。
      const perHp = this.type === 'test' ? 0 : this.tuning.economy.fieldRepairPrice * 10 / car.maxHp;
      const hp = Math.min(car.maxHp / (fieldRepairSeconds * 60), car.maxHp - car.hp, perHp ? home.wallet / perHp : Infinity);
      if (hp <= 1e-6) continue;
      if (car.hp <= 0) this.restore(car);
      car.hp += hp;
      if (car.maxHp - car.hp < 1e-6) car.hp = car.maxHp;
      home.wallet -= hp * perHp;
      driver.repairing = car.id;
    }
  }

  // 廢車開始修：清掉爆掉前的狀態；敵人的廢車從此是我方的，彈藥裝滿。
  restore(car) {
    Object.assign(car, { speed: 0, moveAngle: car.angle, hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null, slow: 0, burn: 0, oil: null, shield: 0, flash: 0, boost: 0 });
    if (car.team === 0) return;
    delete car.wreck;
    Object.assign(car, { team: 0, role: null, captured: true });
    delete car.cpu;
    delete car.cpuB;
    delete car.cpuRecovery;
    // 裝備換成負的編號，才不會和玩家身上裝備的編號撞在一起。
    for (const gun of car.guns.filter(Boolean)) Object.assign(gun, { id: -(++this.sequence), ammo: this.tuning.weapons[gun.key].ammo ?? null, cd: 0 });
  }

  footSpot(car) {
    return footSpot(car, this.tuning.battle.driverRadius, (x, y, pad) => this.blocked(x, y, pad));
  }

  // 車被打爆：車上的駕駛跳出來，在空中的這段時間打不到。
  eject() {
    if (this.type === 'test') return;
    for (const car of this.cars) {
      if (car.hp > 0 || car.removed || car.empty) continue;
      const driver = this.disembark(car);
      driver.air = driver.invuln = this.tuning.battle.ejectSteps;
    }
  }

  // 步行的駕駛這一步要做的事：和車一樣先停頓、擊退、燒傷，然後才能走。玩家的照自己車上收到的輸入，敵人的只會逃。
  tickDriver(driver, players) {
    const shooting = (driver.input?.fire | driver.input?.press) & PISTOL_BUTTON;
    if (driver.input) driver.input.press = 0;
    if (driver.hp <= 0 || driver.removed || !this.endure(driver)) return;
    if (driver.knock) return this.knockback(driver);
    if (driver.air > 0) return void driver.air--;
    if (driver.gesture) return;
    const blocked = (x, y, pad) => this.blocked(x, y, pad);
    const input = driver.team === 0 ? driver.input : fleeInput(driver, players, blocked);
    walk(driver, input, this.tuning.battle.driverSpeed, blocked);
    if (!driver.pistol || !shooting) return;
    // 冷卻記在原車紀錄，殘骸消失或暫換別台車時，手槍仍可使用。
    const home = this.cars.find(car => car.id === driver.owner);
    if (!home || home.pistolCd > 0) return;
    const spec = this.tuning.battle.pistol;
    home.pistolCd = Math.max(1, Math.round(spec.cooldown));
    this.#equipment.firePistol(driver, spec);
  }

  // 車壓到步行的駕駛：車身當武器的（高速的壓路機）照車身攻擊打他；一般的車比走路快、又是朝著他開過去時撞傷他並撞飛。
  // 慢的車只是把人推開。
  trample(alive) {
    for (const driver of this.drivers) {
      if (driver.hp <= 0 || driver.removed || driver.air > 0) continue;
      for (const car of alive) {
        if (car.hp <= 0) continue;
        for (const circle of this.circlesOf(car)) {
          const gap = circle.r + driver.radius - Math.hypot(driver.x - circle.x, driver.y - circle.y);
          if (gap <= 0) continue;
          const body = this.bodyAttack(car);
          if (body) { this.strike(driver, body, 'front', car); break; }
          if (this.runningOver(car, driver)) this.strike(driver, { ...RUN_OVER, damage: this.tuning.battle.runOverDamage }, 'front', car);
          const angle = angleTo(circle, driver);
          const x = driver.x + Math.cos(angle) * gap;
          const y = driver.y + Math.sin(angle) * gap;
          if (!this.blocked(x, y, driver.radius)) Object.assign(driver, { x, y });
        }
      }
    }
  }

  runningOver(car, driver) {
    const toward = Math.cos(car.moveAngle) * (driver.x - car.x) + Math.sin(car.moveAngle) * (driver.y - car.y);
    return Math.abs(car.speed) > this.tuning.battle.driverSpeed && toward * car.speed > 0;
  }

  // 一台活著的車（或步行的駕駛）能不能行動：被打中後先停頓（整個凍住，速度與方向不變），停頓完才有無敵與擊退；
  // 燒傷在停頓中暫停，火不看裝甲，燒到倒下的這一步不再行動。
  endure(unit) {
    unit.frozen = unit.hitStop > 0;
    if (unit.frozen) {
      unit.hitStop--;
      if (unit.input) unit.input.press = 0;
      if (unit.hitStop === 0) unit.recover = true;
      return false;
    }
    if (unit.recover) {
      unit.recover = false;
      if (unit.pending) {
        unit.invuln = unit.pending.invuln;
        unit.knock = unit.pending.knockSteps > 0 ? { ...unit.pending, left: unit.pending.knockSteps } : null;
        unit.pending = null;
      }
    }
    if (unit.burn > 0) {
      unit.burn--;
      if (this.damage(unit, this.tuning.battle.burnDamage, true)) return false;
    }
    return true;
  }

  // 一台活著的車這一步要做的事。沒人的車只剩滑行（和被打、被燒）。
  tick(car, players, targets) {
    if (!this.endure(car)) return;
    this.recharge(car);
    if (car.knock) this.knockback(car);
    else if (car.rule === 'fixed') this.easeHome(car);
    if (car.team === 1) this.think(car, players);
    if (car.oil) this.spinOnOil(car);
    this.drive(car, car.empty ? STOP : car.input);
    if (car.empty) return;
    this.#equipment.aimAndFire(car, targets, this.tuning);
    car.input.press = 0;
  }

  // 電池每步充 charge ×（基準速度 − 目前速度）÷ 基準速度，整數運算；到基準速度時不充。
  recharge(car) {
    const share = Math.floor(clamp((car.refSpeed - Math.abs(car.speed)) * 256 / car.refSpeed, 0, 256));
    car.battery = Math.min(this.tuning.battle.batteryMax, car.battery + Math.floor(car.spec.charge * share / 256));
  }

  // 牽引光束：碰撞圓在吸引點 radius 內的車，往吸引點拉一步（越重拉得越少，不會拉過頭；停頓中拉不動）。
  pull(car, anchor, radius, force) {
    if (car.hitStop > 0 || car.frozen || !this.circlesOf(car).some(circle => distance(circle, anchor) <= radius)) return;
    const length = distance(car, anchor);
    if (length < 1e-6) return;
    const move = Math.min(length, force * Math.max(64, 512 - car.weight) / 256, 14) / length;
    const x = car.x + (anchor.x - car.x) * move;
    const y = car.y + (anchor.y - car.y) * move;
    if (!this.blocked(x, car.y, car.radius)) car.x = x;
    if (!this.blocked(car.x, y, car.radius)) car.y = y;
  }

  // 黑洞的引力：碰撞圓在 radius 內的車往中心拉一步，越近越用力（有上下限）、越重拉得越少；停頓中拉不動。
  gravity(car, hole, radius) {
    if (car.hitStop > 0 || car.frozen || !this.circlesOf(car).some(circle => distance(circle, hole) <= radius)) return;
    const length = distance(car, hole);
    if (length < 1e-6) return;
    const force = Math.min(hole.pullCap, hole.pullForce * clamp(radius - length, 128, 256) / 256 * 256 / car.weight);
    const move = Math.min(length, force / 256) / length;
    const x = car.x + (hole.x - car.x) * move;
    const y = car.y + (hole.y - car.y) * move;
    if (!this.blocked(x, car.y, car.radius)) car.x = x;
    if (!this.blocked(car.x, y, car.radius)) car.y = y;
  }

  // 壓到油漬：回傳 true 表示油漬被壓掉。氣墊車浮在上面沒事；履帶車與全方向車壓掉但不打滑。
  oil(car, puddle) {
    const { move } = CARS[car.kind];
    if (car.foot || move === 'hover') return false;
    if (!move) car.oil = { left: puddle.spin, rate: puddle.rate, rateStep: puddle.rateStep, rateMin: puddle.rateMin, free: puddle.free };
    return true;
  }

  // 打滑中的車只要在動，車頭每步多轉一下：有打方向（或電腦、滑鼠要轉向）就往那邊猛轉。
  spinOnOil(car) {
    const { oil, input } = car;
    if (--oil.left <= 0) car.oil = null;
    if (!car.speed) return;
    const wanted = input.aim === null ? input.turn : angleDelta(input.aim, car.angle);
    car.angle += oilSpin(oil, Math.abs(wanted) > .01 ? Math.sign(wanted) : 0, this.random);
    oil.rate = Math.max(oil.rateMin, oil.rate - oil.rateStep);
  }

  // 換位雷射打中：兩車停頓 steps 步後互換位置。停頓或無敵中的車打不到。
  startSwap(ownerId, victim, steps) {
    if (this.immune(victim)) return false;
    const owner = this.cars.find(car => car.id === ownerId && car.hp > 0 && !car.removed);
    if (!owner) return true;
    for (const car of [owner, victim]) {
      car.hitStop = Math.max(car.hitStop, steps);
      car.pending ??= { invuln: 0, knockSteps: 0, force: 0, dx: 0, dy: 0 };
    }
    this.swaps.push({ ids: [owner.id, victim.id], left: steps });
    return true;
  }

  finishSwaps() {
    for (const swap of this.swaps) {
      if (--swap.left > 0) continue;
      const [a, b] = swap.ids.map(id => this.cars.find(car => car.id === id && car.hp > 0 && !car.removed));
      if (!a || !b) continue;
      [a.x, b.x, a.y, b.y] = [b.x, a.x, b.y, a.y];
      // 換到的位置對比較大的車來說可能卡牆。
      this.unstick(a);
      this.unstick(b);
    }
    this.swaps = this.swaps.filter(swap => swap.left > 0);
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
    if (car.rule === 'player') this.seat(car.id);
    else {
      this.removeDriver(car.id);
      Object.assign(car, { pilot: car.id, empty: false, driverHp: this.tuning.battle.driverHp });
    }
    car.hp = car.maxHp;
    car.speed = 0;
    this.switchOff(car);
    Object.assign(car, { hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null, slow: 0, burn: 0, oil: null, flash: 0, boost: 0, battery: this.tuning.battle.batteryStart });
    const { x, y } = car.home ?? this.arena.spawn;
    Object.assign(car, { x, y, angle: car.team === 1 ? Math.PI : 0 });
    car.moveAngle = car.angle;
    if (car.team === 0) {
      for (const gun of car.guns.filter(Boolean)) gun.ammo = this.tuning.weapons[gun.key].ammo ?? null;
    }
  }

  // 倒下的車：開著的裝置全部關掉，再啟動延遲也歸零。
  switchOff(car) {
    for (const gun of car.guns) if (gun) Object.assign(gun, { active: false, cd: 0 });
  }

  // 倒地的玩家駕駛：隊友要下車走到旁邊才救得起來。
  rescue() {
    if (this.type === 'test') return;
    const players = this.drivers.filter(driver => driver.team === 0);
    const rescuers = players.filter(driver => driver.hp > 0 && !driver.removed && !driver.air && !driver.gesture);
    for (const driver of players) if (driver.hp <= 0) this.tryRevive(driver, rescuers);
  }

  tryRevive(driver, rescuers) {
    const rules = this.tuning.battle;
    if (!rescuers.some(other => distance(driver, other) < rules.reviveRadius)) {
      driver.revive = Math.max(0, driver.revive - STEP);
      return;
    }
    driver.revive += STEP / rules.reviveSeconds;
    if (driver.revive >= 1) {
      driver.hp = Math.ceil(driver.maxHp * rules.reviveHpFraction);
      driver.shield = rules.reviveShield;
      driver.revive = 0;
      Object.assign(driver, { hitStop: 0, frozen: false, recover: false, pending: null, invuln: 0, knock: null, burn: 0 });
      this.effects.push({ kind: 'ring', x: driver.x, y: driver.y, size: 34, life: .65, color: '#baf18c' });
    }
  }

  // 行駛方式依車種（CARS 的 move）：先各自算出這一步的車頭、速度與行進方向，再一起往前走。
  drive(car, input) {
    const { move } = CARS[car.kind];
    const { terrain, coast, reverseSpeed } = car.spec;
    const surface = terrainAt(this.arena, car.x, car.y);
    const drive = (terrain.drive[surface] ?? 256) / 256;
    const decel = (terrain.decel[surface] ?? 256) / 256;
    const slowed = car.slow > 0;
    const speed = (terrain.speed[surface] ?? 256) / 256 * (slowed ? this.tuning.weapons.plasma.slowFactor : 1);
    const road = { drive, decel, forward: car.maxSpeed * speed, reverse: (reverseSpeed ?? car.maxSpeed) * speed };
    if (move === 'omni') this.driveOmni(car, input, road);
    else if (move) this.driveSkid(car, input, road, move);
    else this.driveWheels(car, input, road);
    // 被電漿火球打中時，加快消去超過當前極速的部分。
    if (slowed) {
      car.slow--;
      const cap = car.speed < 0 ? road.reverse : road.forward;
      const excess = Math.abs(car.speed) - cap;
      if (excess > 0) car.speed = Math.sign(car.speed) * (cap + Math.max(0, excess - Math.max(excess / 8, coast * decel * 256 / car.weight)));
    }
    this.roll(car, (car.spec.grip?.wall ?? 0) * drive);
  }

  // 這一步車頭轉多少：滑鼠與電腦給方向（aim）時最多轉到對準為止，鍵盤照轉向鍵。
  turnStep(car, input, maxTurn) {
    if (!maxTurn) return 0;
    return (input.aim === null ? input.turn : clamp(angleDelta(input.aim, car.angle) / maxTurn, -1, 1)) * maxTurn;
  }

  // 輪胎車：加速、煞車、滑行、轉向都除以重量，極速不受重量影響；行進方向每步朝車頭追抓地力那麼多度（甩尾）。
  driveWheels(car, input, { drive, decel, forward, reverse }) {
    const profile = car.spec;
    const { steer, grip } = profile;
    const throttle = clamp(input.throttle, -1, 1);
    const amount = Math.abs(throttle);
    const force = value => value * 256 / car.weight;
    const gain = throttle > 0 ? steer.throttle : throttle < 0 ? steer.reverse : 1;

    const lossSpeed = grip.lossSpeed * drive;
    const coast = force(profile.coast) * decel;
    const brake = force(profile.brake) * decel * amount;
    const maxTurn = steer.amount * (Math.abs(car.speed) > lossSpeed ? steer.high : steer.low) * gain / car.weight * car.mods.drive * drive * DEG;
    if (Math.abs(car.speed) >= steer.minSpeed) car.angle += this.turnStep(car, input, maxTurn);

    let speed = car.speed;
    if (throttle > 0) {
      if (speed < 0) speed += brake;
      else {
        const cap = forward * amount;
        const taper = cap - speed <= profile.topTaperRange ? profile.topTaperFactor : 1;
        speed = speed < cap ? Math.min(cap, speed + force(profile.accel) * car.mods.springs * amount * taper * drive) : Math.max(cap, speed - coast);
      }
    } else if (throttle < 0) {
      if (speed > 0) speed -= brake;
      else {
        const cap = reverse * amount;
        speed = -speed < cap ? Math.max(-cap, speed - force(profile.reverseAccel) * amount * drive) : Math.min(-cap, speed + coast);
      }
    } else speed = speed > 0 ? Math.max(0, speed - coast) : Math.min(0, speed + coast);
    car.speed = speed;

    const speedAbs = Math.abs(speed);
    if (speedAbs < 1) car.moveAngle = car.angle;
    const pull = Math.max(0, grip.base * drive - Math.max(0, speedAbs - lossSpeed) / grip.lossStep) * gain * DEG;
    car.moveAngle += clamp(angleDelta(car.angle, car.moveAngle), -pull, pull);
  }

  // 履帶車與氣墊車：停著也能轉車頭；加速和煞車用同一組驅動力（依目前行進的方向取 accel 或 reverseAccel），煞到停才換方向。
  // 履帶車的行進方向永遠是車頭；氣墊車只有踩著油門時行進方向才慢慢追車頭，放開就照原方向滑。
  driveSkid(car, input, { drive, decel, forward, reverse }, move) {
    const profile = car.spec;
    const { steer, grip } = profile;
    const throttle = clamp(input.throttle, -1, 1);
    const amount = Math.abs(throttle);
    const force = value => value * 256 / car.weight;
    // 轉向和車速無關。氣墊車的轉向量就是度數；履帶車照原作的整數算法除以重量。
    const degrees = move === 'hover' || !(steer.amount > 0) ? steer.amount
      : Math.max(1, Math.trunc(steer.amount * Math.floor(8192 / car.weight) / 256));
    car.angle += this.turnStep(car, input, degrees * car.mods.drive * drive * DEG);

    let { speed } = car;
    const coast = force(profile.coast) * decel;
    if (!throttle) {
      speed = speed > 0 ? Math.max(0, speed - coast) : Math.min(0, speed + coast);
    } else if (speed * throttle < 0) {
      const brake = force(speed > 0 ? profile.accel : profile.reverseAccel) * decel * amount;
      speed = speed > 0 ? Math.max(0, speed - brake) : Math.min(0, speed + brake);
    } else {
      const cap = (throttle > 0 ? forward : reverse) * amount;
      const push = force(throttle > 0 ? profile.accel * car.mods.springs : profile.reverseAccel) * amount * drive;
      const fast = Math.abs(speed);
      speed = (fast < cap ? Math.min(cap, fast + push) : Math.max(cap, fast - coast)) * Math.sign(throttle);
    }
    car.speed = speed;

    if (move === 'tracked' || speed === 0) car.moveAngle = car.angle;
    else if (throttle) {
      const pull = Math.floor(grip.pull * 256 / car.weight) * drive * DEG;
      car.moveAngle += clamp(angleDelta(car.angle, car.moveAngle), -pull, pull);
    }
  }

  // 全方向車：推力往指定方向加到速度上，超過極速就切到極速；沒有推力時沿原方向滑行減速。速度是大小，方向記在 moveAngle。
  // 鍵盤（有 rotate）：移動鍵指畫面的上下左右，轉車頭鍵只轉車頭。滑鼠與電腦：車頭朝 aim 轉，油門沿車頭前進或後退。
  driveOmni(car, input, { drive, decel, forward }) {
    const profile = car.spec;
    const screen = Number.isFinite(input.rotate);
    const maxTurn = profile.steer.amount * car.mods.drive * drive * DEG;
    car.angle += screen ? clamp(input.rotate, -1, 1) * maxTurn : this.turnStep(car, input, maxTurn);

    const throttle = clamp(input.throttle, -1, 1);
    const side = screen ? clamp(input.turn, -1, 1) : 0;
    const amount = Math.min(1, Math.hypot(throttle, side));
    const direction = screen ? Math.atan2(-throttle, side) : input.moveAim ?? car.angle + (throttle < 0 ? Math.PI : 0);
    const cap = forward * amount;
    // 比目前能推到的極速還快（沒有推力、油門放小或剛調低極速）時只滑行減速，方向不變。
    if (!amount || car.speed > cap) {
      car.speed = Math.max(0, car.speed - profile.coast * decel * 256 / car.weight);
      return;
    }
    const push = profile.thrust * 256 / car.weight * amount * car.mods.springs * drive;
    const x = car.speed * Math.cos(car.moveAngle) + push * Math.cos(direction);
    const y = car.speed * Math.sin(car.moveAngle) + push * Math.sin(direction);
    car.speed = Math.min(cap, Math.hypot(x, y));
    if (car.speed > 0) car.moveAngle = Math.atan2(y, x);
  }

  // 沿行進方向走一步，兩個軸分開試，才能貼著牆滑；撞牆時速度打折，wallPull 度內把行進方向轉回車頭。
  roll(car, wallPull = 0) {
    const count = Math.max(1, Math.ceil(Math.abs(car.speed) / 256 / ROLL_STEP));
    const step = car.speed / 256 / count;
    let bumped = false;
    for (let part = 0; part < count; part++) {
      const x = car.x + Math.cos(car.moveAngle) * step;
      const y = car.y + Math.sin(car.moveAngle) * step;
      const safeX = !this.blocked(x, car.y, car.radius);
      if (safeX) car.x = x;
      else this.#obstacles.bump(x, car.y, car.radius, this.tuning.obstacles.trees);
      const safeY = !this.blocked(car.x, y, car.radius);
      if (safeY) car.y = y;
      else this.#obstacles.bump(car.x, y, car.radius, this.tuning.obstacles.trees);
      bumped ||= !safeX || !safeY;
    }
    car.bumped = bumped;
    if (bumped) {
      car.speed *= this.tuning.battle.wallSlowdown;
      car.moveAngle += clamp(angleDelta(car.angle, car.moveAngle), -wallPull * DEG, wallPull * DEG);
    }
  }

  // 正式敵車依車種用 A 型或 B 型打法。練習場的發射靶仍原地轉向並對準玩家開火。
  think(car, players) {
    const rules = this.tuning.enemy;
    car.attack -= STEP;
    const input = { ...STOP };
    car.input = input;
    const visible = players.filter(targetable);
    if (car.role === 'dummy') return;
    if (!car.role && TYPE_B_CARS.has(car.kind)) return driveTypeB(car, visible.filter(unit => !unit.air), input, this.cpuWorld());
    const target = visible.length ? visible.reduce((closest, next) => distance(car, next) < distance(car, closest) ? next : closest) : null;
    if (!car.role && CPU_CARS[car.kind]) return driveCpu(car, target, input, this.cpuWorld());
    if (!target) return;
    const range = distance(car, target);
    const toTarget = angleTo(car, target);
    const aligned = Math.abs(angleDelta(toTarget, car.angle)) <= rules.fireAngle * DEG;
    const ready = car.attack <= 0 && range <= rules.fireRange && this.clearSegment(car, target);
    // 戰車砲塔自己瞄準，只看砲塔有沒有對準；它只給「新按下」不給「按住」，按住會讓砲塔停住。
    const turretAimed = Math.abs(angleDelta(toTarget, car.angle + car.turret)) <= rules.turretFireAngle * DEG;
    // 近戰與牽引光束只在搆得到時才用，不在遠處白白耗電、耗彈。
    const reaches = ({ key }) => {
      const spec = this.tuning.weapons[key];
      if (spec.form === 'melee' || spec.form === 'stab') return range <= spec.reach + spec.shotRadius + target.radius;
      if (spec.form === 'flame') return range <= spec.reach + spec.tip + spec.shotRadius + target.radius;
      return spec.form !== 'tractor' || range <= spec.anchor + spec.pullRadius;
    };
    const slots = pick => car.guns.reduce((mask, gun, index) => gun && usableWeapon(gun) && pick(gun) && reaches(gun) ? mask | 1 << index : mask, 0);
    if (ready && aligned) input.fire = slots(gun => gun.mount !== 'rear' && !WEAPONS[gun.key].turret);
    // 有 tapAhead 的武器（雷射機槍）按新按下算會變成連點，比按住快；電腦只按住。
    input.press = input.fire & ~slots(gun => this.tuning.weapons[gun.key].tapAhead) |
      (ready && turretAimed ? slots(gun => WEAPONS[gun.key].turret) : 0);
    if (car.role === 'turret') {
      car.angle += clamp(angleDelta(toTarget, car.angle), -3 * DEG, 3 * DEG);
      return;
    }
    const approach = aligned && range >= rules.chargeDistance || range > rules.keepDistance;
    const desired = approach ? toTarget : toTarget + Math.PI;
    const ux = Math.cos(desired);
    const uy = Math.sin(desired);
    const obstacle = this.blocked(car.x + ux * 58, car.y + uy * 58, car.radius + 8) ||
      [8, 24, 40].some(at => this.obstacleAt(car.x + ux * at, car.y + uy * at, car.radius + 4));
    input.aim = desired + (obstacle ? this.detour(car, desired) : 0);
    const sharp = Math.abs(angleDelta(input.aim, car.angle)) >= rules.turnSlowAngle * DEG;
    // 輪胎車要有速度才轉得動：還沒到最低可轉向速度時踩滿，否則貼著牆的重車（壓路機）會永遠轉不出來。
    const rolling = Math.abs(car.speed) >= (this.tuning.cars[car.kind].steer.minSpeed ?? 0);
    input.throttle = sharp && rolling ? rules.turnSlowThrottle : 1;
    recoverCpu(car, input, (x, y, pad) => this.blocked(x, y, pad));
  }

  // 電腦打法看得到的場面。
  cpuWorld() {
    return {
      tuning: this.tuning,
      size: this.arena.size,
      random: () => this.random(),
      blocked: (x, y, pad) => this.blocked(x, y, pad),
      clearSegment: (from, to) => this.clearSegment(from, to),
      detour: (car, desired) => this.detour(car, desired),
      threat: (car, radius) => this.#equipment.threatNear(car, radius, this.cars),
      incomingThreat: (car, radius, accepts) => this.#equipment.incomingThreat(car, radius, this.cars, accepts),
      supplies: () => this.#drops?.view(this.tuning.drops) ?? [],
      bomb: (car, slot) => this.#equipment.remoteStatus(car, slot, this.cars),
    };
  }

  circlesOf(car) {
    const { front, rear } = car.geometry;
    const ux = Math.cos(car.angle);
    const uy = Math.sin(car.angle);
    const scale = this.wreckScale(car) ?? 1;
    const circles = [];
    if (front.radius > 0) circles.push({ side: 'front', x: car.x + ux * front.offset * scale, y: car.y + uy * front.offset * scale, r: front.radius * scale });
    if (rear.radius > 0) circles.push({ side: 'rear', x: car.x + ux * rear.offset * scale, y: car.y + uy * rear.offset * scale, r: rear.radius * scale });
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

  // 血條比實際血量慢追上；連續挨重擊會提高第二次抽選的機率。
  checkCannon(car, loss) {
    if (!this.#cannonRandom || car.foot || !car.guns.some(gun => gun?.mount === 'main')) return;
    const rules = this.tuning.battle.cannon;
    car.hpLag += loss;
    if (loss < rules.threshold) return;
    const [first, second] = rules.chances[car.kind];
    const bonus = clamp(Math.floor(car.hpLag / Math.max(1, rules.bonusUnit)) - 1, 0, rules.maxBonus);
    const roll = () => Math.floor(this.#cannonRandom() * Math.max(1, rules.rolls));
    if (roll() < first && roll() < second + bonus) car.cannonTimer = Math.max(1, Math.round(rules.delay));
  }

  tickCannon(car) {
    car.hpLag = Math.max(0, car.hpLag - this.tuning.battle.cannon.hpStep);
    if (!car.cannonTimer || car.removed) return;
    const left = --car.cannonTimer;
    if (left > 0) {
      if (left % 8) return;
      const smoke = [96, 64, 32, 16].includes(left);
      this.effects.push({ kind: smoke ? 'cannonSmoke' : 'debris', x: car.x, y: car.y,
        size: smoke ? 18 : 7, life: smoke ? .45 : .15, color: smoke ? '#bbbeb9' : '#ffad56' });
      return;
    }
    const slot = car.guns.findIndex(gun => gun?.mount === 'main');
    if (slot < 0) return;
    car.lostCannon = car.guns[slot].id;
    car.guns[slot] = null;
    this.applyCarStats(car);
    this.#equipment.blastEffect(car, 'small');
  }

  // 扣血（含舊成長系統的受傷加成與護罩減傷）；歸零時留下爆炸特效，練習場的靶則直接重置。
  // 回傳 true 表示這次扣血讓車倒下（練習場的靶倒下後已重置，呼叫的人不要再對它套用停頓與擊退）。
  // quiet 是持續扣血：沒倒下就不留命中特效。
  damage(car, amount, quiet = false) {
    const before = car.hp;
    car.hp = Math.max(0, car.hp - amount * (car.incoming || 1) * (car.shield > 0 ? this.tuning.battle.shieldDamageFactor : 1));
    if (car.hp > 0) this.checkCannon(car, before - car.hp);
    if (!quiet || !car.hp) this.effects.push({ kind: car.hp ? 'hit' : 'ring', x: car.x, y: car.y, size: car.hp ? 12 : 46, life: car.hp ? .18 : .49, color: car.color });
    if (car.hp > 0) return false;
    if (this.type === 'test') {
      // 練習場倒下的駕駛直接回到自己的車上。
      if (car.foot) {
        car.removed = true;
        this.seat(car.owner);
      } else this.resetDummy(car);
    }
    return true;
  }

  // 開著的護盾怎麼應對這一擊（原作 0x060456F4 的判斷順序）：'reflect' 彈回去、'absorb' 吸收成電力、'block' 擋下並扣電；
  // 擋不住是 null。扣的電是攻擊力原值（火焰是燃燒步數）。
  guard(car, attack, side) {
    const kind = attackKindOf(attack);
    const reflect = deviceOn(car, 'reflectShield');
    const drain = () => { car.battery = Math.max(0, car.battery - (attack.burn || attack.damage)); };
    if (reflect && (kind === 'shell' || kind === 'beam')) return 'reflect';
    if (kind === 'beam' && deviceOn(car, 'energyShield')) {
      const gain = Math.max(0, attack.damage - car.armor[side]);
      car.battery = Math.min(this.tuning.battle.batteryMax, car.battery + gain);
      return 'absorb';
    }
    const shield = deviceOn(car, 'shield');
    // 護盾閃光期間再被擋下不另外扣電。
    if (shield && !car.flash) {
      drain();
      car.flash = this.tuning.weapons.shield.flash;
      return 'block';
    }
    if (reflect && (shield || kind === 'blast')) {
      drain();
      return 'block';
    }
    return shield ? 'block' : null;
  }

  // 一次攻擊命中：傷害 ＝ 攻擊力 － 被打那一面的裝甲，≤ 0 就不受傷、也沒有後續；有傷害則依序停頓、無敵、擊退。
  // 火焰（有 burn）不直接扣血，改成燃燒，重複被燒只重設時間。護盾擋下的照樣停頓與無敵；彈回與吸收的不擊退。
  // 回傳 false 表示車在停頓或無敵、打不到（子彈會穿過）；'reflect' 表示彈體要彈回去；'hurt' 表示真的傷到了；
  // true 表示這發攻擊用掉了但沒傷到。
  strike(car, attack, side, from) {
    if (this.immune(car)) return false;
    const guard = this.guard(car, attack, side);
    if (guard) this.effects.push({ kind: 'ring', x: car.x, y: car.y, size: car.radius + 16, life: .2, color: '#9cf2c4' });
    else if (attack.burn) car.burn = attack.burn;
    else {
      const amount = attack.damage - car.armor[side];
      if (amount <= 0) return true;
      if (this.damage(car, amount)) return 'hurt';
    }
    const knocked = guard !== 'reflect' && guard !== 'absorb';
    const dx = car.x - from.x;
    const dy = car.y - from.y;
    const length = Math.hypot(dx, dy);
    const [ux, uy] = length > 1e-6 ? [dx / length, dy / length] : [Math.cos(car.angle), Math.sin(car.angle)];
    car.hitStop = attack.hitStop;
    car.recover = car.hitStop <= 0; // 沒有停頓時，下一步直接開始無敵與擊退
    car.pending = { invuln: attack.invuln, knockSteps: knocked ? attack.knockSteps : 0, force: attack.knockForce, dx: ux, dy: uy };
    if (guard) return guard === 'reflect' ? 'reflect' : true;
    return 'hurt';
  }

  // 車身此刻是不是武器（壓路機高速時）：回傳要打出去的攻擊，不是就回傳 null。
  bodyAttack(car) {
    const { body } = this.tuning.cars[car.kind];
    if (!body || car.speed < body.lowSpeed) return null;
    const { hitStop, invuln, knockSteps, knockForce } = body;
    return { attackKind: 'blast', damage: car.speed >= body.highSpeed ? body.highDamage : body.lowDamage, hitStop, invuln, knockSteps, knockForce };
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
      if (this.blocked(from.x + (to.x - from.x) * i / count, from.y + (to.y - from.y) * i / count, 0, true)) return false;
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

  wreckScale(car) {
    return car.wreck ? car.wreck.size / car.spec.hit.size : undefined;
  }

  hitObstacles(x, y, radius, attack, source) {
    let touched = this.#obstacles.hit(x, y, radius, attack, source, this.tuning.obstacles);
    for (const car of this.cars) {
      if (!car.wreck || car.removed || this.touchSide(car, x, y, radius) === null) continue;
      touched = true;
      if (attack.burn) {
        car.wreck.burn = Math.max(car.wreck.burn, attack.burn);
      } else if (!car.wreck.seen.has(source)) {
        car.wreck.seen.add(source);
        this.shrinkWreck(car, attack.damage / this.tuning.obstacles.wreck.hitDivisor);
      }
    }
    return touched;
  }

  tickWrecks() {
    for (const car of this.cars) {
      if (!car.wreck || car.removed || car.wreck.burn <= 0) continue;
      car.wreck.burn--;
      this.shrinkWreck(car, this.tuning.obstacles.wreck.burnLoss);
    }
  }

  shrinkWreck(car, amount) {
    const { minSize, blast } = this.tuning.obstacles.wreck;
    car.wreck.size -= amount;
    if (car.wreck.size > minSize) return;
    car.removed = true;
    this.#equipment.blastAt(car, blast);
  }

  blocked(x, y, pad = 0, terrainOnly = false) {
    return arenaBlocked(this.arena, x, y, pad) || !terrainOnly && this.obstacleAt(x, y, pad);
  }

  obstacleAt(x, y, pad) {
    return this.#obstacles.blocked(x, y, pad) ||
      this.cars.some(car => car.wreck && !car.removed && Math.hypot(x - car.x, y - car.y) < pad + car.radius * this.wreckScale(car));
  }

  view() {
    return {
      arena: this.arena.id, type: this.type, floor: this.floor, time: this.time, started: this.started,
      obstacles: this.#obstacles.view(this.tuning.obstacles),
      drops: this.#drops?.view(this.tuning.drops) ?? [],
      incomingDrops: this.#drops?.incoming(this.cars) ?? [],
      // 敵人的廢車可修復或破壞。車上寫的名字是現在開它的人。
      cars: this.cars.filter(car => !car.removed).map(({ id, name, kind, team, color, x, y, angle, turret, speed, radius, hp, maxHp, pilot, empty, driverHp, shield, hitStop, frozen, battery, slow, burn, oil, flash, boost, guns, wreck, spec }) =>
        ({ id, name: pilot && pilot !== id ? this.cars.find(entry => entry.id === pilot)?.name ?? name : name, kind, team, color, x, y, angle, turret, speed, radius, hp, maxHp, pilot, empty, driverHp, shield, stun: hitStop > 0 || frozen ? 1 : 0, battery, slow: slow > 0, burn: (wreck?.burn ?? burn) > 0, oil: Boolean(oil), flash: flash > 0, boost, guns,
          wreckScale: wreck && wreck.size / spec.hit.size })),
      drivers: this.drivers.filter(driver => !driver.removed).map(({ owner, name, kind, team, color, x, y, angle, radius, hp, maxHp, revive, shield, air, stride, knock, burn, repairing, pistol, gesture }) =>
        ({ owner, name, kind, team, color, x, y, angle, radius, hp, maxHp, revive, shield, air, airSteps: this.tuning.battle.ejectSteps, stride, thrown: Boolean(knock), burn: burn > 0, repairing, pistol, gesturing: gesture > 0 })),
      shots: this.#equipment.viewShots(),
      hazards: this.#equipment.viewHazards(),
      beams: this.#equipment.viewBeams(),
      effects: this.effects,
    };
  }
}
