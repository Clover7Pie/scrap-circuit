import { Battle } from './battle.mjs';
import {
  BLESSINGS, BOSSES, CARS, COLORS, CURSES, GEAR, GIFT_POOL, LEGACY_GROWTH,
  MAX_WEAPON_LEVEL, STARTERS, WEAPONS, canAutoFire, canRefillWeapon, clamp, defaultTuning, equipOverflow, loadOverflow, makeRoute, mergeTuning, pick, placeOverflow, profileFrom, sample,
} from './catalog.mjs';

const CHOICE_PHASES = ['traveler', 'reward', 'treasure', 'camp'];
const neutral = () => ({ throttle: 0, turn: 0, aim: null, rotate: null, fire: 0, press: 0 });
const validColor = color => COLORS.some(([, value]) => value === color);
const shortText = (value, limit) => typeof value === 'string' ? Array.from(value.trim()).slice(0, limit).join('') : '';
const isSlot = value => Number.isInteger(value) && value >= 0 && value < 6;
const safeNumber = (value, lo, hi) => Number.isFinite(value) ? clamp(value, lo, hi) : 0;
// 寶箱可出現的東西：停用舊成長系統時只有武器（目前只有 30mm 火神砲）。
const treasureKeys = () => LEGACY_GROWTH ? ['plate', 'springs', 'coil', 'pulse', 'shell', 'drive', ...Object.keys(WEAPONS)] : Object.keys(WEAPONS);
const rewardLabel = key => (GEAR[key] || WEAPONS[key])?.name || '補給彈藥';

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
    this.layer = 0;
    this.revision = 0;
    this.serial = 0;
    this.countdown = 0;
    this.refillCarry = 0;
    this.loadLimit = false;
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
    // 舊版個人設定的車與起始武器已移除，一律換成越野車與 30mm 火神砲。
    const { car, starter, slot } = profileFrom(profile);
    const player = {
      id, car, starter, slot, name: shortText(profile.name, 16) || '無名車手',
      color: COLORS.find(([, color]) => !this.players.some(entry => entry.color === color))[1],
      connected: true, ready: false, hp: this.tuning.cars[car].hp, bonusHp: 0, gear: [], curses: [],
      slots: Array(6).fill(null), bag: [], ammo: 0, options: [], done: false,
      intel: false, blessing: null, autoStarter: profile.auto !== false,
    };
    player.starterItem = this.starterItem(player);
    if (validColor(profile.color) && !this.players.some(entry => entry.color === profile.color)) player.color = profile.color;
    this.placeStarter(player);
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

  item(key) {
    const item = { id: ++this.serial, key, level: 1, ammo: this.tuning.weapons[key].ammo ?? null };
    if (canAutoFire(item, this.tuning)) item.auto = true;
    return item;
  }

  starterItem(player) {
    const item = this.item(player.starter);
    item.auto = player.autoStarter;
    return item;
  }

  // 清空武器格，起始武器放到選的起始格；配裝限制開著而那一排裝不下（主力戰車沒有後排容量）時，改放裝得下的格子。
  placeStarter(player) {
    player.slots.fill(null);
    const fits = slot => !this.loadLimit || !placeOverflow(player.car, player.slots, player.starter, slot, this.tuning);
    player.slots[[player.slot, 1, 0, 2, 4, 3, 5].find(fits) ?? player.slot] = player.starterItem;
  }

  setAutoStarter(player, on) {
    if (player.ready || typeof on !== 'boolean') return;
    player.autoStarter = on;
    player.starterItem.auto = on;
    this.lobbyBattle.syncTest(this.players);
    this.touch();
  }

  setAutoFire(player, id, on) {
    if (typeof on !== 'boolean') return;
    const owned = [...player.slots, ...player.bag].find(item => item?.id === id);
    if (!canAutoFire(owned, this.tuning)) return;
    owned.auto = on;
    if (this.phaseFor(player) === 'battle') {
      const gun = this.battle.cars.find(car => car.id === player.id)?.guns.find(entry => entry?.id === id);
      if (gun) gun.auto = on;
    }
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
    for (const player of this.players) {
      Object.assign(player, {
        ready: false, hp: this.tuning.cars[player.car].hp, bonusHp: 0, gear: [], curses: [],
        bag: [], ammo: 0, options: [], done: false, intel: false, blessing: null,
        giftGroups: null, pendingGift: null,
      });
      player.starterItem = this.starterItem(player);
      player.slots = Array(6).fill(null);
      this.placeStarter(player);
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
    this.phase = node.type;
    for (const player of this.active) {
      player.done = false;
      player.options = [];
      player.pendingGift = null;
      player.giftGroups = null;
    }
    if (node.type === 'traveler') {
      for (const player of this.active) player.options = sample(GIFT_POOL, 3, this.random);
    } else if (node.type === 'treasure') {
      // 寶箱件數 ＝ 人數 ＋ 2；可選的東西不夠多樣時重複出現。
      const keys = [];
      while (keys.length < this.active.length + 2) keys.push(...sample(treasureKeys(), this.active.length + 2 - keys.length, this.random));
      this.treasures = keys.map((key, index) => ({ id: index, key, claimant: null }));
    } else if (node.type === 'camp') {
      if (node.floor === 14) this.bossRevealed = true;
      for (const player of this.active) player.options = LEGACY_GROWTH ? ['repair', 'ammo', 'upgrade'] : ['repair', 'ammo'];
    } else {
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

  finishBattle() {
    if (this.battle.result === 'loss' || this.current.type === 'boss') {
      this.phase = 'end';
      this.outcome = this.battle.result;
    } else {
      this.phase = 'reward';
      for (const player of this.active) {
        const car = this.battle.cars.find(entry => entry.id === player.id);
        // 戰後回血是最大血量的比例；彈藥每場開始時補滿，不用帶回來。
        const { postBattleHealFraction, postBattleMinHpFraction } = this.tuning.economy;
        const heal = Math.ceil(car.maxHp * postBattleHealFraction) + (LEGACY_GROWTH && player.gear.includes('coil') ? 8 : 0);
        player.hp = Math.min(car.maxHp, Math.max(car.hp, Math.ceil(car.maxHp * postBattleMinHpFraction)) + heal);
        player.done = false;
        player.options = this.rollReward(this.current.type === 'elite');
      }
    }
    this.touch();
  }

  rollReward(elite = false) {
    // 目前只有一把武器，菁英戰也不排除起始武器；停用舊成長系統時，原本的設備那一格換成另一把不同的武器（沒有就只剩彈藥）。
    const weapons = Object.keys(WEAPONS);
    if (!LEGACY_GROWTH) return [...sample(weapons, 2, this.random), 'ammo'];
    const gear = pick(Object.keys(GEAR).filter(key => elite || GEAR[key].rarity === '低等'), this.random);
    return [pick(weapons, this.random), gear, 'ammo'];
  }

  grant(player, key) {
    if (Object.hasOwn(WEAPONS, key)) {
      player.bag.push(this.item(key));
    } else if (LEGACY_GROWTH && Object.hasOwn(GEAR, key)) {
      player.gear.push(key);
      if (key === 'plate' || key === 'shell') this.moreHealth(player, key === 'plate' ? 24 : 42);
    } else if (key === 'ammo') {
      this.supply(player);
    }
  }

  supply(player) {
    const { ammoPackRounds, ammoRewardPacks } = this.tuning.economy;
    for (let index = 0; index < ammoRewardPacks; index++) {
      player.ammo += ammoPackRounds;
    }
  }

  // 通用彈藥合成單一總量：補給量取總量與武器缺口的較小值，用完歸零。
  useAmmo(player, weaponId) {
    const weapon = [...player.slots, ...player.bag].find(item => item?.id === weaponId);
    if (!player.ammo || !canRefillWeapon(weapon, this.tuning)) return;
    const rounds = Math.min(player.ammo, this.tuning.weapons[weapon.key].ammo - weapon.ammo);
    weapon.ammo += rounds;
    player.ammo -= rounds;
    this.touch();
  }

  moreHealth(player, amount) {
    player.bonusHp += amount;
    player.hp += amount;
  }

  complete(player) {
    player.done = true;
    player.options = [];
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
      const groups = selected === 0 ? [this.rollReward(), this.rollReward(true)] : [selected === 1 ? high : low];
      if (selected === 1) player.curses.push(pick(Object.keys(CURSES), this.random));
      player.giftGroups = groups;
      player.pendingGift = 'item';
      return this.touch();
    }
    if (selected === 2) this.grant(player, pick(high, this.random));
    if (selected === 3) this.moreHealth(player, 20);
    if (selected === 4) {
      const weapon = player.slots.find(Boolean);
      if (weapon) weapon.level++;
    }
    if (selected === 5) {
      player.intel = true;
      player.blessing = pick(Object.keys(BLESSINGS), this.random);
      this.log(player, '得到了 ' + BLESSINGS[player.blessing].name, true);
    }
    if (selected === 7) this.supply(player);
    this.complete(player);
  }

  reserveTreasure(player, id) {
    if (player.done) return;
    const reward = this.treasures.find(item => item.id === id && !item.claimant);
    if (!reward) return;
    reward.claimant = player.id;
    this.grant(player, reward.key);
    this.log(player, '取得 ' + rewardLabel(reward.key), true);
    this.complete(player);
  }

  campAction(player, action, slot) {
    if (player.done || !player.options.includes(action)) return;
    if (action === 'repair') {
      const max = this.maxHp(player);
      player.hp = Math.min(max, player.hp + Math.ceil(max * this.tuning.economy.campRepairFraction));
    }
    if (action === 'ammo') {
      for (const item of [...player.slots.filter(Boolean), ...player.bag]) {
        if (this.tuning.weapons[item.key].ammo) item.ammo = this.tuning.weapons[item.key].ammo;
      }
      this.supply(player);
    }
    if (action === 'upgrade') {
      if (!LEGACY_GROWTH || !isSlot(slot) || !player.slots[slot] || player.slots[slot].level >= MAX_WEAPON_LEVEL) return;
      player.slots[slot].level++;
    }
    this.complete(player);
  }

  equip(player, id, slot) {
    if (!isSlot(slot)) return;
    const bagIndex = player.bag.findIndex(item => item.id === id);
    const equippedIndex = player.slots.findIndex(item => item?.id === id);
    const item = bagIndex >= 0 ? player.bag[bagIndex] : player.slots[equippedIndex];
    if (!item) return;
    if (this.loadLimit && equipOverflow(player.car, player.slots, player.bag, id, slot, this.tuning)) return;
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
      if (this.loadLimit && placeOverflow(player.car, player.slots, key, slot, this.tuning)) return;
      const item = this.item(key);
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
      });
      return;
    }
    const phase = this.phaseFor(player);
    if (message.type === 'autoFire') {
      if (phase === 'map' || phase === 'battle') return this.setAutoFire(player, message.id, message.on);
    }
    if (message.type === 'cursor') {
      if (message.surface !== phase || message.node !== (this.current?.id ?? null)) return;
      if (Number.isFinite(message.x) && Number.isFinite(message.y)) {
        this.cursor[id] = { surface: phase, x: safeNumber(message.x, 0, 1), y: safeNumber(message.y, 0, 1) };
      } else delete this.cursor[id];
      return;
    }
    if (typeof message.type === 'string' && message.type.startsWith('cheat')) return this.cheat(player, phase, message);
    if (this.phase === 'lobby') {
      if (message.type === 'autoFire') {
        if (message.id === player.starterItem.id) this.setAutoStarter(player, message.on);
        else if (!player.ready) {
          this.setAutoFire(player, message.id, message.on);
          this.lobbyBattle.syncTest(this.players);
        }
      }
      if (message.type === 'profile' && !player.ready && message.profile && typeof message.profile === 'object') {
        const profile = message.profile;
        // 只有換車、換起始武器或起始格時才重設武器格；改名、換色、切換自動開火不動作弊背包放的武器。
        let reset = false;
        if (Object.hasOwn(CARS, profile.car) && player.car !== profile.car) { player.car = profile.car; reset = true; }
        if (STARTERS.includes(profile.starter) && player.starter !== profile.starter) {
          player.starter = profile.starter;
          player.starterItem = this.starterItem(player);
          reset = true;
        }
        if (isSlot(profile.slot) && player.slot !== profile.slot) { player.slot = profile.slot; reset = true; }
        if (typeof profile.auto === 'boolean') player.autoStarter = player.starterItem.auto = profile.auto;
        if (shortText(profile.name, 16)) player.name = shortText(profile.name, 16);
        if (validColor(profile.color) && !this.players.some(entry => entry.id !== id && entry.color === profile.color)) player.color = profile.color;
        if (reset) this.placeStarter(player);
        player.hp = this.maxHp(player);
        this.lobbyBattle.syncTest(this.players);
        this.touch();
      }
      if (message.type === 'loadLimit' && id === 'host' && !player.ready && typeof message.on === 'boolean') {
        this.loadLimit = message.on;
        // 作弊背包可能放出超載的配置；開啟限制時，超載的玩家重設為只剩起始武器。
        if (message.on) {
          for (const entry of this.players) {
            if (!loadOverflow(entry.car, entry.slots, this.tuning)) continue;
            this.placeStarter(entry);
          }
          this.lobbyBattle.syncTest(this.players);
        }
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
      if (message.type === 'chooseNode' && this.current.links.includes(message.id)) {
        if (this.votes[id] === message.id) delete this.votes[id];
        else this.votes[id] = message.id;
        if (this.phase === 'map' && this.active.every(entry => this.votes[entry.id] === message.id)) this.enter(this.nodes.get(message.id));
        else this.touch();
      }
      if (message.type === 'equip') this.equip(player, message.id, message.slot);
      if (message.type === 'useAmmo') this.useAmmo(player, message.weapon);
      if (message.type === 'unequip' && isSlot(message.slot) && player.slots[message.slot] && player.slots.filter(Boolean).length > 1) {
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
    if (this.phase === 'camp' && message.type === 'camp') this.campAction(player, message.action, message.slot);
    if (this.phase === 'traveler' && message.type === 'gift' && !player.pendingGift) this.chooseGift(player, message.id);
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
      layer: this.layer, capacity: this.capacity, loadLimit: this.loadLimit, countdown: this.countdown,
      players: this.players.map(({ id, name, color, ready, connected, done, car, open }) => ({ id, name, color, ready, connected, done, car, open: open === true })),
      self, paused: this.paused, exitVotes: this.exitVotes, votes: this.votes, messages: this.messages,
      cursor: this.cursor, marks: this.marks,
      route: this.route, current: this.current, treasures: this.phase === 'treasure' ? this.treasures : undefined,
      battle: this.battleFor(id)?.view(), outcome: this.outcome,
      boss: this.bossRevealed || self?.intel ? BOSSES[this.boss] : undefined,
    };
  }
}

