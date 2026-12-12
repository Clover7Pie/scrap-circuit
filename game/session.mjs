import { Battle } from './battle.mjs';
import {
  BLESSINGS, BOSSES, CARS, COLORS, CURSES, GEAR, GIFT_POOL, LEGACY_GROWTH,
  MAX_WEAPON_LEVEL, PISTOL, SHOP_SIZE, WEAPONS, canAutoFire, canSell, clamp, defaultLoadout, defaultTuning, disarms, makeRoute, mergeTuning, mountFor,
  mountProblem, mountsFor, pick, profileFrom, repairOptions, healCost, sample, sellPrice, usableWeapon, defaultUpgrades, upgradeCost, upgradeSlots,
  canCarry,
} from './catalog.mjs';

const CHOICE_PHASES = ['traveler', 'shop', 'reward', 'treasure'];
const BATTLE_NODES = ['normal', 'elite', 'boss'];
const neutral = () => ({ throttle: 0, turn: 0, aim: null, rotate: null, fire: 0, press: 0, repair: false });
const validColor = color => COLORS.some(([, value]) => value === color);
const shortText = (value, limit) => typeof value === 'string' ? Array.from(value.trim()).slice(0, limit).join('') : '';
const isSlot = value => Number.isInteger(value) && value >= 0 && value < 6;
const safeNumber = (value, lo, hi) => Number.isFinite(value) ? clamp(value, lo, hi) : 0;
// 商店、寶箱、神秘人只出現已做出行為的裝備。
const readyKeys = () => Object.keys(WEAPONS).filter(key => WEAPONS[key].ready);
// 只給 cars（車種清單）裡至少一台裝得上的；金手指把容量調到什麼都裝不下時照樣給。
const rewardKeys = (cars, tuning) => {
  const fitting = readyKeys().filter(key => cars.some(car => canCarry(car, key, tuning)));
  return fitting.length ? fitting : readyKeys();
};
const treasureKeys = (cars, tuning) => [...(LEGACY_GROWTH ? ['plate', 'springs', 'coil', 'pulse', 'shell', 'drive'] : []), ...rewardKeys(cars, tuning)];
const rewardLabel = key => key === PISTOL.key ? PISTOL.name : (GEAR[key] || WEAPONS[key]).name;

export class Session {
  // tuning 是數值表（可只給要改的部分）；整局與每場戰鬥的數值都從這裡讀，執行中可用 setTuning 替換。
  constructor(profile, capacity = 1, random = Math.random, tuning = undefined) {
    this.random = random;
    this.tuning = mergeTuning(defaultTuning(), tuning);
    this.tuningVersion = 0; // 每次 setTuning 遞增；連線層據此判斷要不要再把數值表送給隊員
    this.capacity = capacity;
    this.phase = 'lobby';
    this.players = [];
    this.messages = [];
    this.marks = [];
    this.cursor = {};
    this.votes = {};
    this.exitVotes = {};
    this.notice = null; // 路線圖上方的一行「剛剛拿到多少錢」
    this.layer = 0;
    this.revision = 0;
    this.serial = 0;
    this.countdown = 0;
    this.refillCarry = 0;
    this.lobbyBattle = new Battle([], 1, 'test', 0, random, this.tuning);
    this.mapBattle = null;
    this.join('host', profile);
  }

  // 部分或整份替換數值表：場上的車立即套用，目前血量與彈藥不超過新上限，帶進下一場的血量也一併夾住。
  setTuning(patch) {
    this.tuning = mergeTuning(this.tuning, patch);
    this.tuningVersion++;
    for (const battle of [this.lobbyBattle, this.mapBattle, this.battle]) battle?.setTuning(this.tuning);
    for (const player of this.players) {
      player.hp = Math.min(player.hp, this.maxHp(player));
      player.driverHp = Math.min(player.driverHp, this.tuning.battle.driverHp);
      for (const item of [...player.slots, ...player.bag]) {
        const cap = item ? this.tuning.weapons[item.key].ammo : undefined;
        if (cap !== undefined && item.ammo !== null) item.ammo = Math.min(item.ammo, cap);
      }
    }
    this.touch();
  }

  maxHp(player) {
    return this.tuning.cars[player.car].hp + (LEGACY_GROWTH ? player.bonusHp : 0);
  }

  get active() { return this.players.filter(player => player.connected); }
  get paused() { return this.phase !== 'lobby' && this.phase !== 'end' && this.players.some(player => !player.connected); }
  touch() {
    this.revision++;
    this.syncMap();
  }

  // 路線圖試車場只放目前畫面是路線圖的玩家；沒有人在路線圖時丟掉，下次有人回來就是全新的場地。
  syncMap() {
    const members = this.active.filter(player => this.phaseFor(player) === 'map');
    if (!members.length) this.mapBattle = null;
    else if (this.mapBattle) this.mapBattle.syncTest(members);
    else this.mapBattle = new Battle(members, 1, 'test', 0, this.random, this.tuning);
  }

  phaseFor(player) {
    return player?.done && CHOICE_PHASES.includes(this.phase) ? 'map' : this.phase;
  }

  battleFor(id) {
    const phase = this.phaseFor(this.players.find(player => player.id === id));
    return phase === 'lobby' ? this.lobbyBattle : phase === 'map' ? this.mapBattle : phase === 'battle' ? this.battle : null;
  }

  join(id, profile = {}) {
    const previous = this.players.find(player => player.id === id);
    if (previous) {
      if (previous.connected) return false;
      previous.connected = true;
      this.votes = {};
      this.exitVotes = {};
      this.touch();
      return true;
    }
    if (this.phase !== 'lobby' || this.players.length >= this.capacity) return false;
    // 舊版個人設定裡已移除的車一律換成越野車；起始武器改成各車的預設裝備。
    const { car } = profileFrom(profile);
    const player = {
      id, car, name: shortText(profile.name, 16) || '無名車手',
      color: COLORS.find(([, color]) => !this.players.some(entry => entry.color === color))[1],
      connected: true, ready: false, hp: this.tuning.cars[car].hp, driverHp: this.tuning.battle.driverHp, money: 0, bonusHp: 0, gear: [], curses: [],
      slots: [], pistol: null, bag: [], options: [], shop: [], done: false, upgrades: defaultUpgrades(),
      intel: false, blessing: null, auto: profile.auto !== false,
    };
    if (validColor(profile.color) && !this.players.some(entry => entry.color === profile.color)) player.color = profile.color;
    this.equipDefaults(player);
    this.players.push(player);
    this.lobbyBattle.syncTest(this.players);
    this.touch();
    return true;
  }

  isOpenSeat(id) {
    return this.players.some(player => player.id === id && !player.connected && player.open === true);
  }

  // 接手一個「已開放」的離線席位：繼承車子與配裝，名字改用新玩家自己的。沒有開放席位時回傳 null。
  claim(profile = {}) {
    const player = this.players.find(entry => !entry.connected && entry.open === true);
    if (!player) return null;
    player.connected = true;
    player.open = false;
    player.name = shortText(profile.name, 16) || '無名車手';
    const car = this.battle?.cars.find(entry => entry.id === player.id);
    if (car) car.name = player.name;
    const driver = this.battle?.driverOf(player.id);
    if (driver) driver.name = player.name;
    this.votes = {};
    this.exitVotes = {};
    this.touch();
    return player.id;
  }

  openSeats() {
    for (const player of this.players) if (!player.connected) player.open = true;
    this.exitVotes = {};
    this.touch();
  }

  disconnect(id) {
    const player = this.players.find(entry => entry.id === id);
    if (!player?.connected || id === 'host') return;
    this.votes = {};
    this.exitVotes = {};
    delete this.cursor[id];
    if (this.phase === 'lobby' || this.phase === 'end') {
      this.players = this.players.filter(entry => entry.id !== id);
      this.countdown = 0;
      this.lobbyBattle.syncTest(this.players);
    } else {
      player.connected = false;
      for (const entry of this.players) this.battleFor(entry.id)?.setInput(entry.id, neutral());
    }
    this.touch();
  }

  item(key, auto = true) {
    const item = { id: ++this.serial, key, mount: mountsFor(key)[0], level: 1, ammo: this.tuning.weapons[key].ammo ?? null };
    if (canAutoFire(item, this.tuning)) item.auto = auto;
    return item;
  }

  // 開局或換車：6 格換成那台車的預設裝備。starter 是開局裝備的記號，不能賣。
  equipDefaults(player) {
    player.slots = defaultLoadout(player.car).map(({ key, mount, standsFor }) =>
      Object.assign(this.item(key, player.auto), standsFor ? { mount, standsFor } : { mount }, { starter: true }));
  }

  // 整組開關自動開火；之後新拿到的武器也照這個設定。
  setAllAuto(player, on) {
    player.auto = on;
    for (const item of [...player.slots, ...player.bag]) if (canAutoFire(item, this.tuning)) item.auto = on;
  }

  setAutoFire(player, id, on) {
    if (typeof on !== 'boolean') return;
    const owned = [...player.slots, ...player.bag].find(item => item?.id === id);
    // 戰鬥中正開著的車可能不是自己的：車上那件的開關只管這一場。
    const gun = this.phaseFor(player) === 'battle' ? this.battle.cars.find(car => car.pilot === player.id)?.guns.find(entry => entry?.id === id) : null;
    const mine = canAutoFire(owned, this.tuning);
    if (!mine && !canAutoFire(gun, this.tuning)) return;
    if (mine) owned.auto = on;
    if (gun) gun.auto = on;
    this.touch();
  }

  setMount(player, id, mount) {
    const slot = player.slots.findIndex(item => item?.id === id);
    if (slot < 0 || mountProblem(player.car, player.slots, slot, mount, this.tuning)) return;
    player.slots[slot].mount = mount;
    if (this.phase === 'lobby') this.lobbyBattle.syncTest(this.players);
    this.touch();
  }

  resetLobby() {
    this.phase = 'lobby';
    this.players = this.active;
    this.countdown = 0;
    this.votes = {};
    this.exitVotes = {};
    this.cursor = {};
    this.marks = [];
    this.notice = null;
    for (const player of this.players) {
      Object.assign(player, {
        ready: false, hp: this.tuning.cars[player.car].hp, driverHp: this.tuning.battle.driverHp, money: 0, bonusHp: 0, gear: [], curses: [],
        pistol: null, bag: [], options: [], shop: [], done: false, intel: false, blessing: null, upgrades: defaultUpgrades(),
        giftGroups: null, pendingGift: null,
      });
      this.equipDefaults(player);
    }
    this.lobbyBattle = new Battle(this.players, 1, 'test', 0, this.random, this.tuning);
    this.touch();
  }

  start() {
    this.route = makeRoute(this.random);
    this.nodes = new Map(this.route.flat().map(node => [node.id, node]));
    this.boss = Math.floor(this.random() * BOSSES.length); // BOSS 的車種：從現有的車隨機挑一種
    this.bossRevealed = false;
    this.current = this.route[0][0];
    this.enter(this.current);
  }

  enter(node) {
    this.current = node;
    this.layer = node.floor;
    this.votes = {};
    this.cursor = {};
    this.marks = [];
    this.notice = null;
    this.phase = node.type;
    for (const player of this.active) {
      player.done = false;
      player.options = [];
      player.shop = [];
      player.pendingGift = null;
      player.giftGroups = null;
    }
    if (node.type === 'traveler') {
      for (const player of this.active) player.options = LEGACY_GROWTH ? sample(GIFT_POOL, 3, this.random) : sample(rewardKeys([player.car], this.tuning), 3, this.random);
    } else if (node.type === 'shop') {
      // 每人看到的商品各自抽，只有自己裝得上的。
      for (const player of this.active) {
        player.shop = sample(rewardKeys([player.car], this.tuning), SHOP_SIZE, this.random).map((key, id) => ({ id, key, sold: false }));
      }
    } else if (node.type === 'treasure') {
      for (const player of this.active) player.money += this.tuning.economy.treasureMoney;
      this.notice = `開了寶箱，每人拿到 ${this.tuning.economy.treasureMoney.toLocaleString('zh-TW')} 元。`;
      // 寶箱件數 ＝ 人數 ＋ 2；可選的東西不夠多樣時重複出現。
      const pool = treasureKeys(this.active.map(player => player.car), this.tuning);
      const choices = this.active.some(player => !player.pistol) ? [...pool, PISTOL.key] : pool;
      const keys = sample(choices, this.active.length + 2, this.random);
      while (keys.length < this.active.length + 2) keys.push(...sample(pool, this.active.length + 2 - keys.length, this.random));
      this.treasures = keys.map((key, index) => ({ id: index, key, claimant: null }));
    } else {
      // 打到最後一場前就看得到 BOSS 是誰，修車時好做打算。
      if (node.floor === 14) this.bossRevealed = true;
      this.phase = 'battle';
      this.battle = new Battle(this.active, node.floor, node.type, this.boss, this.random, this.tuning);
    }
    this.touch();
  }

  step(dt, locallyPaused = false) {
    if (this.phase === 'lobby') {
      this.lobbyBattle.step(dt);
      if (this.countdown > 0) {
        this.countdown -= dt;
        if (this.countdown <= 0) this.start();
      }
      this.refillPractice(this.lobbyBattle, dt);
    } else if (this.phase === 'battle' && !this.paused && !locallyPaused) {
      this.battle.step(dt);
      this.settleRepairs();
      if (this.battle.result) this.finishBattle();
    }
    if (this.mapBattle && !this.paused) {
      this.mapBattle.step(dt);
      this.refillPractice(this.mapBattle, dt);
    }
  }

  refillPractice(battle, dt) {
    this.refillCarry += dt;
    if (this.refillCarry <= this.tuning.battle.practiceRefillSeconds) return;
    this.refillCarry = 0;
    for (const car of battle.cars.filter(entry => entry.team === 0)) {
      for (const gun of car.guns.filter(item => item?.ammo === 0)) gun.ammo = this.tuning.weapons[gun.key].ammo;
    }
  }

  // 戰鬥中修車花的錢扣回玩家身上。
  settleRepairs() {
    for (const player of this.active) {
      const car = this.battle.cars.find(entry => entry.id === player.id);
      if (car) player.money = Math.floor(car.wallet + 1e-6);
    }
  }

  finishBattle() {
    if (this.battle.result === 'loss' || this.current.type === 'boss') {
      this.phase = 'end';
      this.outcome = this.battle.result;
    } else {
      // 打贏只拿錢，直接回路線圖；停用中的舊成長系統才有戰後三選一。
      this.phase = LEGACY_GROWTH ? 'reward' : 'map';
      const { normalReward, eliteReward } = this.tuning.economy;
      const money = this.current.type === 'elite' ? eliteReward : normalReward;
      this.notice = `打贏了，每人拿到 ${money.toLocaleString('zh-TW')} 元。`;
      for (const player of this.active) {
        const car = this.battle.cars.find(entry => entry.id === player.id);
        // 血量就是自己那台車打完時剩多少，不自動回復（開走別人的車只算當場）。彈藥每場開始時補滿，不用帶回來。
        if (car) {
          const regen = LEGACY_GROWTH && car.hp > 0 && player.gear.includes('coil') ? 8 : 0;
          player.hp = Math.min(car.maxHp, Math.max(0, car.hp) + regen);
          player.driverHp = this.battle.driverHpOf(player.id);
          const lost = player.slots.find(item => item && item.id === car.lostCannon);
          if (lost) lost.broken = true;
        }
        player.money += money;
        player.done = false;
        player.options = LEGACY_GROWTH ? this.rollReward(this.current.type === 'elite', player) : [];
      }
    }
    this.touch();
  }

  // 舊成長系統的戰後獎勵：一件武器、一件設備。
  rollReward(elite, player) {
    const gear = pick(Object.keys(GEAR).filter(key => elite || GEAR[key].rarity === '低等'), this.random);
    return [pick(rewardKeys([player.car], this.tuning), this.random), gear];
  }

  grant(player, key) {
    if (key === PISTOL.key) {
      player.pistol ??= 'equipped';
    } else if (Object.hasOwn(WEAPONS, key)) {
      player.bag.push(this.item(key, player.auto));
    } else if (LEGACY_GROWTH && Object.hasOwn(GEAR, key)) {
      player.gear.push(key);
      if (key === 'plate' || key === 'shell') this.moreHealth(player, key === 'plate' ? 24 : 42);
    }
  }

  moreHealth(player, amount) {
    player.bonusHp += amount;
    player.hp += amount;
  }

  complete(player) {
    player.done = true;
    player.options = [];
    player.shop = [];
    player.pendingGift = null;
    delete this.cursor[player.id];
    this.finishChoices();
    this.touch();
  }

  finishChoices() {
    if (CHOICE_PHASES.includes(this.phase) && !this.paused && this.active.every(player => player.done)) this.phase = 'map';
  }

  chooseGift(player, selected) {
    if (player.done || !player.options.includes(selected) || !GIFT_POOL.includes(selected)) return;
    const high = Object.keys(GEAR).filter(key => GEAR[key].rarity === '高等');
    const low = Object.keys(GEAR).filter(key => GEAR[key].rarity === '低等');
    if (selected === 0 || selected === 1 || selected === 6) {
      const groups = selected === 0 ? [this.rollReward(false, player), this.rollReward(true, player)] : [selected === 1 ? high : low];
      if (selected === 1) player.curses.push(pick(Object.keys(CURSES), this.random));
      player.giftGroups = groups;
      player.pendingGift = 'item';
      return this.touch();
    }
    if (selected === 2) this.grant(player, pick(high, this.random));
    if (selected === 3) this.moreHealth(player, 20);
    if (selected === 4) {
      const weapon = player.slots.find(usableWeapon);
      if (weapon) weapon.level++;
    }
    if (selected === 5) {
      player.intel = true;
      player.blessing = pick(Object.keys(BLESSINGS), this.random);
      this.log(player, '得到了 ' + BLESSINGS[player.blessing].name, true);
    }
    this.complete(player);
  }

  reserveTreasure(player, id) {
    if (player.done) return;
    const reward = this.treasures.find(item => item.id === id && !item.claimant);
    if (!reward || reward.key === PISTOL.key && player.pistol) return;
    reward.claimant = player.id;
    this.grant(player, reward.key);
    this.log(player, '取得 ' + rewardLabel(reward.key), true);
    this.complete(player);
  }

  // 商店：買到的放背包，每件商品只有一份。
  buy(player, id) {
    const offer = player.shop.find(entry => entry.id === id);
    if (!offer || offer.sold) return;
    const { price } = this.tuning.weapons[offer.key];
    if (price > player.money) return;
    player.money -= price;
    offer.sold = true;
    player.bag.push(this.item(offer.key, player.auto));
    this.touch();
  }

  buyPistol(player) {
    const price = Math.max(0, this.tuning.economy.pistolPrice);
    if (player.pistol || player.money < price) return;
    player.money -= price;
    this.grant(player, PISTOL.key);
    this.touch();
  }

  // 商店：把一個改造項目換到 level 級，付兩級的差額（降級就退錢）。
  upgrade(player, slot, level) {
    if (!upgradeSlots(player.car, this.tuning).some(entry => entry.id === slot)) return;
    if (!Number.isInteger(level) || level < 1 || level > 5 || level === player.upgrades[slot]) return;
    const cost = upgradeCost(slot, player.upgrades[slot], level, this.tuning);
    if (cost > player.money) return;
    player.money -= cost;
    player.upgrades = { ...player.upgrades, [slot]: level };
    this.touch();
  }

  // 把背包或裝備槽裡的裝備賣掉換錢。
  sell(player, id) {
    const slot = player.slots.findIndex(item => item?.id === id);
    const bag = player.bag.findIndex(item => item.id === id);
    const item = slot >= 0 ? player.slots[slot] : player.bag[bag];
    if (!item || !canSell(player.slots, item)) return;
    if (slot >= 0) player.slots[slot] = null;
    else player.bag.splice(bag, 1);
    player.money += sellPrice(item.key, this.tuning);
    this.touch();
  }

  repairOptions(player) {
    return repairOptions(player.hp, this.maxHp(player), this.tuning.economy.repairPrices);
  }

  // 大地圖修車：修自己或隊友的，錢都是修的人付；steps 是一次修幾成，錢不夠那一項就修不了。
  repair(player, targetId, steps) {
    const target = this.active.find(entry => entry.id === targetId);
    const option = target && Number.isInteger(steps) ? this.repairOptions(target)[steps - 1] : undefined;
    if (!option || option.cost > player.money) return;
    player.money -= option.cost;
    target.hp = option.hp;
    if (target !== player) this.log(player, `花 ${option.cost} 元幫 ${target.name} 修車`, true);
    else this.touch();
  }

  repairCannon(player, targetId, id) {
    const target = this.active.find(entry => entry.id === targetId);
    if (!target) return;
    const cannon = [...target.slots, ...target.bag].find(item => item?.broken && item.id === id);
    const cost = Math.max(0, this.tuning.economy.cannonRepairPrice);
    if (!cannon || cost > player.money) return;
    player.money -= cost;
    cannon.broken = false;
    if (target !== player) this.log(player, `花 ${cost} 元幫 ${target.name} 修復主砲`, true);
    else this.touch();
  }

  healCost(player) {
    return healCost(player.driverHp, this.tuning.battle.driverHp, this.tuning.economy.healPrice);
  }

  // 大地圖治療駕駛：一次治滿，自己或隊友都可以，錢是治的人付。
  heal(player, targetId) {
    const target = this.active.find(entry => entry.id === targetId);
    const cost = target ? this.healCost(target) : 0;
    if (!cost || cost > player.money) return;
    player.money -= cost;
    target.driverHp = this.tuning.battle.driverHp;
    if (target !== player) this.log(player, `花 ${cost} 元幫 ${target.name} 治療`, true);
    else this.touch();
  }

  // 隊上沒有一台能開的車、但還有人付得起最少的一次修理：先修再開戰，免得所有人只能從步行開始。
  mustRepairFirst(node) {
    return BATTLE_NODES.includes(node.type) && this.active.every(player => player.hp <= 0) &&
      this.active.some(target => this.active.some(player => this.repairOptions(target)[0]?.cost <= player.money));
  }

  equip(player, id, slot) {
    if (!isSlot(slot)) return;
    const bagIndex = player.bag.findIndex(item => item.id === id);
    const equippedIndex = player.slots.findIndex(item => item?.id === id);
    const item = bagIndex >= 0 ? player.bag[bagIndex] : player.slots[equippedIndex];
    if (!item || disarms(player.slots, item, slot)) return;
    const { mount, problem } = mountFor(player.car, player.slots, item, slot, this.tuning);
    if (problem) return;
    item.mount = mount;
    if (bagIndex >= 0) {
      player.bag.splice(bagIndex, 1);
      if (player.slots[slot]) player.bag.push(player.slots[slot]);
    } else {
      player.slots[equippedIndex] = player.slots[slot];
    }
    player.slots[slot] = item;
    this.touch();
  }

  // 作弊背包：大廳（未準備）與地圖階段，只改自己的武器與設備。
  cheat(player, phase, message) {
    if (phase === 'lobby' ? player.ready : phase !== 'map') return;
    if (message.type === 'cheatEquip') {
      const { key, slot } = message;
      if (!Object.hasOwn(WEAPONS, key) || !isSlot(slot)) return;
      const item = this.item(key, player.auto);
      const { mount, problem } = mountFor(player.car, player.slots, item, slot, this.tuning);
      if (problem) return;
      item.mount = mount;
      item.level = LEGACY_GROWTH && Number.isInteger(message.level) ? clamp(message.level, 1, MAX_WEAPON_LEVEL) : 1;
      if (player.slots[slot] && phase === 'map') player.bag.push(player.slots[slot]);
      player.slots[slot] = item;
    } else if (message.type === 'cheatTrash') {
      const slot = player.slots.findIndex(item => item && item.id === message.id);
      const bag = player.bag.findIndex(item => item.id === message.id);
      if (slot >= 0) player.slots[slot] = null;
      else if (bag >= 0) player.bag.splice(bag, 1);
      else return;
    } else if (message.type === 'cheatGear') {
      const { key, delta } = message;
      if (!LEGACY_GROWTH || !Object.hasOwn(GEAR, key) || delta !== 1 && delta !== -1) return;
      const health = key === 'plate' ? 24 : key === 'shell' ? 42 : 0;
      if (delta === 1) {
        player.gear.push(key);
        this.moreHealth(player, health);
      } else {
        const index = player.gear.lastIndexOf(key);
        if (index < 0) return;
        player.gear.splice(index, 1);
        player.bonusHp -= health;
        player.hp = Math.max(1, Math.min(player.hp - health, this.maxHp(player)));
      }
    } else return;
    if (phase === 'lobby') this.lobbyBattle.syncTest(this.players);
    this.touch();
  }

  dropDisconnected() {
    const missing = this.players.filter(player => !player.connected);
    for (const player of missing) {
      this.battle?.remove(player.id);
      if (this.phase === 'treasure' && !player.done) {
        const spare = this.treasures.findLastIndex(item => !item.claimant);
        if (spare >= 0) this.treasures.splice(spare, 1);
      }
    }
    this.players = this.active;
    this.exitVotes = {};
    this.finishChoices();
    this.touch();
  }

  log(player, text, system = false) {
    if (!text) return;
    this.messages.push({ id: ++this.serial, from: player.name, color: player.color, text, system });
    this.messages = this.messages.slice(-28);
    this.touch();
  }

  dispatch(id, message) {
    const player = this.players.find(entry => entry.id === id && entry.connected);
    if (!player || !message || typeof message !== 'object') return;

    if (message.type === 'exit') {
      if (id === 'host' && this.phase !== 'lobby') this.resetLobby();
      return;
    }
    if (message.type === 'exitWait') {
      // 投票選項：yes 結束等待、no 繼續等待、open 開放席位讓別人接手；都要仍在線的玩家全員同意。
      const vote = message.open === true ? 'open' : message.yes;
      const seatsToOpen = this.players.some(entry => !entry.connected && !entry.open);
      if (this.paused && (typeof vote === 'boolean' || vote === 'open' && seatsToOpen)) {
        this.exitVotes[id] = vote;
        if (this.active.every(entry => this.exitVotes[entry.id] === true)) this.dropDisconnected();
        else if (this.active.every(entry => this.exitVotes[entry.id] === 'open')) this.openSeats();
        else this.touch();
      }
      return;
    }
    if (message.type === 'tuning') {
      // 金手指：只有房主能改。送來的是和預設值的差異，整份替換（這次沒有的欄位回到預設值）；格式不對就忽略。
      const patch = message.tuning;
      if (id === 'host' && patch !== null && typeof patch === 'object' && !Array.isArray(patch)) {
        const next = mergeTuning(defaultTuning(), patch);
        if (JSON.stringify(next) !== JSON.stringify(this.tuning)) this.setTuning(next);
      }
      return;
    }
    if (message.type === 'chat' || message.type === 'quick') {
      const text = shortText(message.text, message.type === 'quick' ? 10 : 120);
      if (text && !this.paused) this.log(player, text);
      return;
    }
    if (this.paused) return;
    if (message.type === 'input') {
      this.battleFor(id)?.setInput(id, {
        throttle: Math.sign(safeNumber(message.throttle, -1, 1)), turn: Math.sign(safeNumber(message.turn, -1, 1)),
        aim: Number.isFinite(message.aim) ? safeNumber(message.aim, -Math.PI, Math.PI) : null,
        rotate: Number.isFinite(message.rotate) ? Math.sign(safeNumber(message.rotate, -1, 1)) : null,
        fire: Number.isInteger(message.fire) ? message.fire & 63 : 0, press: Number.isInteger(message.press) ? message.press & 63 : 0,
        board: message.board === true, repair: message.repair === true,
      });
      return;
    }
    const phase = this.phaseFor(player);
    if (message.type === 'autoFire') {
      if (phase === 'map' || phase === 'battle') return this.setAutoFire(player, message.id, message.on);
    }
    if (message.type === 'mount' && (phase === 'map' || phase === 'lobby' && !player.ready)) return this.setMount(player, message.id, message.mount);
    if (message.type === 'cursor') {
      if (message.surface !== phase || message.node !== (this.current?.id ?? null)) return;
      if (Number.isFinite(message.x) && Number.isFinite(message.y)) {
        this.cursor[id] = { surface: phase, x: safeNumber(message.x, 0, 1), y: safeNumber(message.y, 0, 1) };
      } else delete this.cursor[id];
      return;
    }
    if (typeof message.type === 'string' && message.type.startsWith('cheat')) return this.cheat(player, phase, message);
    if (this.phase === 'lobby') {
      if (message.type === 'autoFire' && !player.ready) {
        this.setAutoFire(player, message.id, message.on);
        this.lobbyBattle.syncTest(this.players);
      }
      if (message.type === 'profile' && !player.ready && message.profile && typeof message.profile === 'object') {
        const profile = message.profile;
        // 只有換車才重設裝備；改名、換色不動逐件的掛載方式、自動開火與作弊背包放的裝備。
        // 整組自動開火只在偏好真的改變時套用。
        if (typeof profile.auto === 'boolean' && profile.auto !== player.auto) this.setAllAuto(player, profile.auto);
        if (shortText(profile.name, 16)) player.name = shortText(profile.name, 16);
        if (validColor(profile.color) && !this.players.some(entry => entry.id !== id && entry.color === profile.color)) player.color = profile.color;
        if (Object.hasOwn(CARS, profile.car) && player.car !== profile.car) {
          player.car = profile.car;
          player.upgrades = defaultUpgrades();
          this.equipDefaults(player);
        }
        player.hp = this.maxHp(player);
        this.lobbyBattle.syncTest(this.players);
        this.touch();
      }
      if (message.type === 'ready' && !player.ready) {
        player.ready = true;
        if (this.players.length === this.capacity && this.players.every(entry => entry.ready)) {
          if (this.capacity === 1) this.start();
          else this.countdown = 3;
        }
        this.touch();
      }
      return;
    }
    if (phase === 'map') {
      if (message.type === 'repair') this.repair(player, message.target, message.steps);
      if (message.type === 'repairCannon') this.repairCannon(player, message.target, message.id);
      if (message.type === 'heal') this.heal(player, message.target);
      if (message.type === 'sell') this.sell(player, message.id);
      if (message.type === 'chooseNode' && this.current.links.includes(message.id) && !this.mustRepairFirst(this.nodes.get(message.id))) {
        if (this.votes[id] === message.id) delete this.votes[id];
        else this.votes[id] = message.id;
        if (this.phase === 'map' && this.active.every(entry => this.votes[entry.id] === message.id)) this.enter(this.nodes.get(message.id));
        else this.touch();
      }
      if (message.type === 'equip') this.equip(player, message.id, message.slot);
      if (message.type === 'equipPistol' && player.pistol && typeof message.equipped === 'boolean') {
        player.pistol = message.equipped ? 'equipped' : 'stored';
        this.touch();
      }
      // 收進背包後至少要留一把能開火的武器。
      if (message.type === 'unequip' && isSlot(message.slot) && player.slots[message.slot] &&
        (!usableWeapon(player.slots[message.slot]) || player.slots.filter(usableWeapon).length > 1)) {
        player.bag.push(player.slots[message.slot]);
        player.slots[message.slot] = null;
        this.touch();
      }
      if (message.type === 'mark' && Array.isArray(message.points) && message.points.length > 1 && message.points.length <= 260) {
        const points = message.points.filter(point => Array.isArray(point) && point.length === 2)
          .map(([x, y]) => [safeNumber(x, 0, 1), safeNumber(y, 0, 1)]);
        if (points.length > 1) this.marks = [...this.marks, { author: id, color: player.color, points }].slice(-60);
        this.touch();
      }
      if (message.type === 'erase') {
        const x = safeNumber(message.x, 0, 1);
        const y = safeNumber(message.y, 0, 1);
        const remaining = this.marks.filter(mark => mark.author !== id ||
          !mark.points.some(([px, py]) => Math.hypot((px - x) * 2, py - y) < .037));
        if (remaining.length !== this.marks.length) { this.marks = remaining; this.touch(); }
      }
      if (message.type === 'clearMarks') {
        this.marks = this.marks.filter(mark => mark.author !== id);
        this.touch();
      }
      return;
    }
    if (this.phase === 'treasure' && message.type === 'treasure') this.reserveTreasure(player, message.id);
    if (this.phase === 'shop' && !player.done) {
      if (message.type === 'buy') this.buy(player, message.id);
      if (message.type === 'buyPistol') this.buyPistol(player);
      if (message.type === 'sell') this.sell(player, message.id);
      if (message.type === 'upgrade') this.upgrade(player, message.slot, message.level);
      if (message.type === 'leaveShop') this.complete(player);
    }
    if (this.phase === 'traveler' && message.type === 'gift') {
      if (LEGACY_GROWTH) {
        if (!player.pendingGift) this.chooseGift(player, message.id);
      } else if (!player.done && player.options.includes(message.key)) {
        this.grant(player, message.key);
        this.complete(player);
      }
    }
    if (this.phase === 'traveler' && message.type === 'giftItem' && player.pendingGift === 'item' && !player.done) {
      const key = player.giftGroups[message.group]?.[message.index];
      if (key) { this.grant(player, key); this.complete(player); }
    }
    if (this.phase === 'reward' && message.type === 'reward' && !player.done && player.options.includes(message.key)) {
      this.grant(player, message.key);
      this.complete(player);
    }
  }

  view(id) {
    const self = this.players.find(player => player.id === id);
    const phase = this.phaseFor(self);
    return {
      phase, waitingForChoices: phase === 'map' && this.phase !== 'map', revision: this.revision,
      layer: this.layer, capacity: this.capacity, countdown: this.countdown,
      players: this.players.map(player => {
        const { id, name, color, ready, connected, done, car, open, hp, driverHp, money } = player;
        const brokenCannons = [...player.slots, ...player.bag].filter(item => item?.broken).map(({ id, key }) => ({ id, key }));
        return { id, name, color, ready, connected, done, car, open: open === true, hp, maxHp: this.maxHp(player), driverHp, money, brokenCannons };
      }),
      self, paused: this.paused, exitVotes: this.exitVotes, votes: this.votes, messages: this.messages,
      cursor: this.cursor, marks: this.marks, notice: this.notice,
      route: this.route, current: this.current, treasures: this.phase === 'treasure' ? this.treasures : undefined,
      battle: this.battleFor(id)?.view(), outcome: this.outcome,
      boss: this.bossRevealed || self?.intel ? BOSSES[this.boss] : undefined,
    };
  }
}

