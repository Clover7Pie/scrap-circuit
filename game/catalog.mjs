export const COLORS = [
  ['紅', '#ff716b'], ['藍', '#68b9ff'], ['綠', '#91de8a'],
  ['黃', '#f5cc68'], ['紫', '#c9a2ff'], ['棕', '#ca9674'],
];

// 數值表：車、武器、敵人、BOSS 與各種金額、秒數的預設值。純資料，可序列化；
// 開局時傳入遊戲（Session／Battle），戰鬥與整局邏輯只從傳入的這份表讀取。
const TUNING = {
  cars: {
    dart: { front: 2, rear: 2, hp: 82, speed: 260, accel: 720, steer: 4.2, radius: 18, ramDamage: 12 },
    axle: { front: 3, rear: 2, hp: 116, speed: 232, accel: 420, steer: 2.7, radius: 18, ramDamage: 12 },
    ram: { front: 3, rear: 3, hp: 157, speed: 202, accel: 240, steer: 1.4, radius: 18, ramDamage: 30 },
  },
  weapons: {
    rivet: { size: 1, damage: 14, delay: .19, speed: 700, color: '#f9ce78', mode: 'auto', life: 1.28 },
    scatter: { size: 1, damage: 9, delay: .56, speed: 570, color: '#ffd995', mode: 'spread', life: .32, spread: [-.23, -.11, 0, .11, .23] },
    arc: { size: 1, damage: 30, delay: .44, speed: 0, color: '#b7f5ff', mode: 'arc', range: 108, cone: 1 },
    flare: { size: 2, damage: 56, delay: .85, speed: 375, color: '#ff8b6c', mode: 'blast', ammo: 10, life: 1.28, radius: 66 },
    rotor: { size: 2, damage: 38, delay: .57, speed: 485, color: '#d4adff', mode: 'pierce', ammo: 13, life: 1.28 },
    shield: { size: 1, damage: 0, delay: 2.5, speed: 0, color: '#8fffe1', mode: 'shield', ammo: 8, duration: 1.85 },
    hound: { size: 2, damage: 34, delay: .6, speed: 650, color: '#ffb35c', mode: 'homing', ammo: 12, life: .7, turn: 14 },
    mine: { size: 1, damage: 45, delay: .5, speed: 0, color: '#d8e46c', mode: 'mine', ammo: 10, radius: 44, trigger: 8, maxActive: 3 },
  },
  enemies: {
    dummy: { hp: 105, radius: 19, color: '#ca9c58' },
    turret: { hp: 100, radius: 19, color: '#d69176', shot: { damage: 12, speed: 370, wait: .72, spread: [0] } },
    chaser: { hp: 67, hpPerFloor: 2.6, radius: 17, color: '#e57f68', speed: 136, comfort: 32 },
    gunner: { hp: 67, hpPerFloor: 2.6, radius: 17, color: '#e57f68', speed: 95, comfort: 176, shot: { damage: 10, speed: 295, wait: 1.42, range: 520, spread: [0] } },
    dart: { hp: 49, hpPerFloor: 2.6, radius: 17, color: '#e7ad72', speed: 168, comfort: 176, shot: { damage: 10, speed: 295, wait: 1.8, range: 520, spread: [0] } },
    brute: { hp: 147, hpPerFloor: 2.6, radius: 24, color: '#e57f68', speed: 95, comfort: 176, shot: { damage: 11, speed: 295, wait: 1.42, range: 520, spread: [-.17, 0, .17] } },
  },
  bosses: {
    press: { hp: 460, radius: 30, color: '#f4ad74', speed: 114, comfort: 32, wait: 3.45, telegraph: .94, dash: .7, dashSpeed: 520, dashAccel: 2400 },
    eye: { hp: 410, radius: 30, color: '#fc8e7e', speed: 114, comfort: 176, shot: { damage: 18, speed: 179, wait: 2.25, ring: 16 } },
    spider: {
      hp: 435, radius: 30, color: '#c7aaf2', speed: 114, comfort: 176,
      shot: { damage: 14, speed: 240, wait: 2.8, spread: [-.22, 0, .22] },
      summon: { hp: 55, radius: 19, color: '#ceadf3', maxEnemies: 4 },
    },
  },
  battle: {
    startDelay: 1.35, stun: .11, shieldDamageFactor: .25,
    reviveRadius: 74, reviveSeconds: 2.5, reviveHpFraction: .25, reviveShield: 2,
    contactDamage: 22, dashContactDamage: 81, ramMinSpeed: 94,
    reverseSpeedFactor: .52, coastDecel: 550, wallSlowdown: .83,
    bossHpPerExtraPlayer: .62,
    enemyCountBase: 2, enemyCountFloorStep: 5, enemyCountElite: 1, enemyCountPerExtraPlayer: 1,
    enemyFirstShot: .8, enemyTurnRate: 3.6, enemyAccel: 310, enemyShotLife: 2.6,
    practiceRefillSeconds: 2,
  },
  economy: {
    ammoPackRounds: 6, ammoRewardPacks: 2,
    postBattleHeal: 3, postBattleMinHpFraction: .18, campRepairFraction: .4,
  },
};

export const defaultTuning = () => structuredClone(TUNING);

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const isPlain = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function applyTuning(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (UNSAFE_KEYS.has(key)) continue;
    const current = target[key];
    if (isPlain(value)) {
      if (current !== undefined && !isPlain(current)) continue;
      applyTuning(target[key] ??= {}, value);
    } else if (Array.isArray(value)) {
      if ((current === undefined || Array.isArray(current)) && value.every(Number.isFinite)) target[key] = [...value];
    } else if (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' || typeof value === 'boolean') {
      if (current === undefined || typeof current === typeof value) target[key] = value;
    }
  }
}

// 回傳 base 套上 patch 之後的新數值表（深度合併；只換 patch 有給的欄位，型別不符或不是有限數字的值會被忽略）。
export function mergeTuning(base, patch) {
  const merged = structuredClone(base);
  if (isPlain(patch)) applyTuning(merged, patch);
  return merged;
}

const CAR_INFO = {
  dart: { name: '飛針', role: '輕型', spec: '快速起步，善於閃過追擊。', color: '#a9db79' },
  axle: { name: '鐵軸', role: '中型', spec: '兼顧護甲及機動。', color: '#e4a469' },
  ram: { name: '鉚牛', role: '重型', spec: '厚實耐撞，適合守住隊友。', color: '#93bcd3' },
};

const WEAPON_INFO = {
  rivet: { name: '鉚釘槍', grade: '基礎', desc: '可長按連射，射速快。' },
  scatter: { name: '散片砲', grade: '基礎', desc: '扇形發射五枚碎片，適合近距離。' },
  arc: { name: '電弧頭', grade: '基礎', desc: '近距離放電，可掃過數輛敵車。' },
  flare: { name: '熔炬彈', grade: '重型', desc: '撞上敵車時爆開，傷及附近敵人。' },
  rotor: { name: '飛輪刃', grade: '重型', desc: '發射穿透敵車的飛輪。' },
  shield: { name: '偏轉護罩', grade: '重型', desc: '短暫吸收大部分傷害。' },
  hound: { name: '獵犬錐', grade: '重型', desc: '高速追蹤飛彈，自動轉向最近的敵車；射程短，撞牆或飛行約 0.7 秒後消失。' },
  mine: { name: '踏板雷', grade: '重型', desc: '埋進車頭前或車尾的廢鐵地雷，敵車一壓就炸，波及附近敵車；每人場上最多 3 顆，不傷自己和隊友。' },
};

const BOSS_INFO = [
  { id: 'press', name: '斷層壓路機', desc: '蓄力後高速直撞。看到預警線時，往側面閃開。' },
  { id: 'eye', name: '熔爐之眼', desc: '定期發出環狀彈幕。拉開距離，從彈幕的空隙穿過。' },
  { id: 'spider', name: '鉚釘蛛后', desc: '一邊拖住玩家，一邊派出輕型護衛。' },
];

// 顯示用的目錄：名稱與說明加上預設數值。介面（提示、HUD）目前讀這份預設值，戰鬥邏輯不讀。
const withTuning = (info, table) => Object.fromEntries(Object.entries(info).map(([key, entry]) => [key, { ...entry, ...table[key] }]));
export const CARS = withTuning(CAR_INFO, TUNING.cars);
export const WEAPONS = withTuning(WEAPON_INFO, TUNING.weapons);

export const STARTERS = ['rivet', 'scatter', 'arc'];
export const AMMO_PACK_ROUNDS = TUNING.economy.ammoPackRounds;
export const AMMO_REWARD_PACKS = TUNING.economy.ammoRewardPacks;
export const MAX_WEAPON_LEVEL = 5;

// 舊成長系統（設備、詛咒、BOSS 祝福、武器升級）的總開關。原作內容改版期間先停用：
// 關閉時它們不出現在任何選項、提示或作弊背包，也不產生任何效果，但相關程式與資料都保留。
// 之後要恢復，把這裡改成 true；已停用的測試與介面需另外補回。
export const LEGACY_GROWTH = false;

export function loadTotals(slots, tuning = TUNING) {
  const sum = cells => cells.reduce((total, item) => total + (item ? tuning.weapons[item.key].size : 0), 0);
  return { front: sum(slots.slice(0, 3)), rear: sum(slots.slice(3, 6)) };
}

// 回傳超過容量的那一排（'front' 或 'rear'），裝得下則回傳 null。
export function loadOverflow(car, slots, tuning = TUNING) {
  const totals = loadTotals(slots, tuning);
  return totals.front > tuning.cars[car].front ? 'front' : totals.rear > tuning.cars[car].rear ? 'rear' : null;
}

// 模擬把 id 這件武器（在背包或格子裡）放進 slot，回傳放入後超過容量的那一排。
export function equipOverflow(car, slots, bag, id, slot, tuning = TUNING) {
  const item = bag.find(entry => entry.id === id) ?? slots.find(entry => entry?.id === id);
  if (!item) return null;
  const next = slots.map(entry => entry?.id === id ? slots[slot] : entry);
  next[slot] = item;
  return loadOverflow(car, next, tuning);
}

// 模擬把一件新的 key 武器放進 slot（原本在那格的會被換掉），回傳放入後超過容量的那一排。
export function placeOverflow(car, slots, key, slot, tuning = TUNING) {
  const next = [...slots];
  next[slot] = { key };
  return loadOverflow(car, next, tuning);
}

export function canAutoFire(item, tuning = TUNING) {
  return item != null && tuning.weapons[item.key]?.ammo === undefined;
}

export function canRefillWeapon(item, tuning = TUNING) {
  return item != null && tuning.weapons[item.key].ammo > item.ammo;
}

export function weaponModifiers(player, bossFight) {
  if (!LEGACY_GROWTH) return { power: 1, cooldown: 1 };
  const batteries = player.gear.filter(key => key === 'pulse').length;
  return {
    power: (1 + batteries * .22) * (bossFight && player.blessing === 'boost' ? 1.24 : 1),
    cooldown: player.curses.includes('heat') ? 1.2 : 1,
  };
}

export function weaponStats(item, modifiers, tuning = TUNING) {
  const spec = tuning.weapons[item.key];
  const upgrades = LEGACY_GROWTH ? item.level - 1 : 0;
  return {
    damage: spec.damage * (1 + upgrades * .28) * modifiers.power,
    cooldown: spec.delay * modifiers.cooldown,
    shieldDuration: spec.mode === 'shield' ? spec.duration + upgrades * .4 : null,
  };
}

export const GEAR = {
  plate: { name: '複合護板', desc: '最大生命增加 24。', rarity: '低等', icon: '▰' },
  springs: { name: '扭力彈簧', desc: '起步加速度增加 15%。', rarity: '低等', icon: '≋' },
  coil: { name: '回收線圈', desc: '每場戰鬥勝利後維修 8 點。多件效果相同。', rarity: '低等', icon: '⟳' },
  pulse: { name: '增壓電池', desc: '攻擊傷害增加 22%。', rarity: '高等', icon: 'ϟ' },
  shell: { name: '陶鋼外殼', desc: '最大生命增加 42。', rarity: '高等', icon: '⬢' },
  drive: { name: '雙驅馬達', desc: '極速與轉向提升 20%。', rarity: '高等', icon: '✣' },
};

export const CURSES = {
  leak: { name: '漏油', desc: '受到的傷害增加 15%。' },
  drag: { name: '阻滯', desc: '極速降低 12%。' },
  heat: { name: '過熱', desc: '武器冷卻時間增加 20%。' },
};

export const BLESSINGS = {
  repair: { name: '應急修復', desc: 'BOSS 開戰時恢復 35 生命。' },
  boost: { name: '臨戰增壓', desc: 'BOSS 戰傷害提升 24%。' },
  armor: { name: '防禦場', desc: 'BOSS 戰開始時獲得 8 秒護罩。' },
};

export const BOSSES = BOSS_INFO.map(info => ({ ...info, ...TUNING.bosses[info.id] }));

export const REGIONS = [
  { name: '拆車坪', floor: '#252220', grid: '#392f26', wall: '#655043', stripe: '#c78b58' },
  { name: '冷卻渠', floor: '#1b2729', grid: '#2c3c3d', wall: '#3b5357', stripe: '#80b2a6' },
  { name: '輸送線', floor: '#25212a', grid: '#392e40', wall: '#584962', stripe: '#ab91bd' },
];

export const NODES = {
  traveler: { name: '神秘人', symbol: '◇' }, normal: { name: '普通戰', symbol: '×' },
  elite: { name: '菁英戰', symbol: '✦' }, treasure: { name: '寶箱', symbol: '▣' },
  camp: { name: '臨時據點', symbol: '＋' }, boss: { name: 'BOSS', symbol: '▲' },
};

export const GIFTS = [
  { name: '兩組補給', desc: '看兩組三選一獎勵，從中拿一件。' },
  { name: '有代價的交易', desc: '三件高等設備選一件，並獲得隨機詛咒。' },
  { name: '神秘設備', desc: '隨機獲得一件高等設備。' },
  { name: '加固車身', desc: '最大生命增加 20。' },
  { name: '改裝起始武器', desc: '升級目前裝備的一件武器。' },
  { name: '內線消息', desc: '得知 BOSS 情報，並獲得一個 BOSS 戰祝福。' },
  { name: '折抵零件', desc: '三件低等設備選一件。' },
  { name: '軍需補給', desc: '獲得兩包通用彈藥。' },
];

// 神秘人目前可給的援助（GIFTS 的索引）。停用舊成長系統時只剩依賴武器與彈藥的兩項。
export const GIFT_POOL = LEGACY_GROWTH ? GIFTS.map((_, index) => index) : [0, 7];

export const SLOTS = ['左前', '中前', '右前', '左後', '中後', '右後'];
export const DEFAULT_KEYS = {
  keys: { forward: 'KeyW', left: 'KeyA', reverse: 'KeyS', right: 'KeyD', slots: ['Numpad4', 'Numpad5', 'Numpad6', 'Numpad1', 'Numpad2', 'Numpad3'] },
  mouse: { slots: ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD'] },
};
export const DEFAULT_MESSAGES = ['幫我！', 'GO！', '做得好！', '安安'];
export const DEFAULT_BGM_VOLUME = 0;

export const validKey = key => typeof key === 'string' && /^[A-Za-z][A-Za-z0-9]{0,20}$/.test(key);
const keyStrings = (stored, defaults) => Array.from(defaults, (key, index) => validKey(stored?.[index]) ? stored[index] : key);

// 從存下來的設定（可能是空的或殘缺的）還原玩家設定；沒存過的欄位用預設值，已存的值照舊。
export function configFrom(stored = {}) {
  const config = {
    mode: stored.mode === 'mouse' ? 'mouse' : 'keys',
    volume: Number.isFinite(stored.volume) ? clamp(stored.volume, 0, 1) : .32,
    bgmVolume: Number.isFinite(stored.bgmVolume) ? clamp(stored.bgmVolume, 0, 1) : DEFAULT_BGM_VOLUME,
    quick: DEFAULT_MESSAGES.map((message, i) => typeof stored.quick?.[i] === 'string' ? stored.quick[i].slice(0, 10) : message),
    keys: structuredClone(DEFAULT_KEYS),
  };
  config.keys.mouse.slots = keyStrings(stored.keys?.mouse?.slots, DEFAULT_KEYS.mouse.slots);
  config.keys.keys.slots = keyStrings(stored.keys?.keys?.slots, DEFAULT_KEYS.keys.slots);
  for (const action of ['forward', 'left', 'reverse', 'right']) {
    if (validKey(stored.keys?.keys?.[action])) config.keys.keys[action] = stored.keys.keys[action];
  }
  return config;
}

export const pick = (items, random = Math.random) => items[Math.floor(random() * items.length)];
export const clamp = (number, min, max) => Math.max(min, Math.min(max, number));
export function sample(items, count, random = Math.random) {
  const available = [...items];
  return Array.from({ length: Math.min(count, available.length) }, () => available.splice(Math.floor(random() * available.length), 1)[0]);
}

export function makeRoute(random = Math.random) {
  const fixed = { 1: 'traveler', 8: 'treasure', 14: 'camp', 15: 'boss' };
  const layers = Array.from({ length: 15 }, (_, index) => {
    const floor = index + 1;
    if (fixed[floor]) return [{ id: floor + '-0', floor, lane: 1, type: fixed[floor], links: [] }];
    const types = sample([floor > 2 ? 'elite' : 'normal', 'normal', floor > 3 ? 'camp' : 'normal'], 3, random);
    const camp = types.indexOf('camp');
    if (camp >= 0 && floor % 3 !== 0 && random() < .55) types[camp] = 'normal';
    return types.map((type, lane) => ({ id: floor + '-' + lane, floor, lane, type, links: [] }));
  });
  for (let index = 0; index < 14; index++) {
    const current = layers[index];
    const next = layers[index + 1];
    current.forEach((node, lane) => {
      node.links = next.filter((target, laneNext) =>
        current.length === 1 || next.length === 1 || lane === laneNext || (Math.abs(laneNext - lane) === 1 && random() < .55)
      ).map(target => target.id);
    });
  }
  return layers;
}

export function arenaFor(floor, type) {
  const variant = Math.max(0, Math.min(2, Math.floor((floor - 2) / 5)));
  const patterns = [
    [[192, 131, 123, 45], [610, 131, 123, 45], [410, 246, 104, 86], [205, 399, 108, 47], [612, 399, 108, 47]],
    [[147, 219, 105, 78], [677, 219, 105, 78], [355, 125, 214, 30], [355, 398, 214, 30]],
    [[207, 123, 47, 146], [670, 267, 47, 145], [360, 205, 125, 38], [440, 334, 116, 35], [321, 399, 84, 45]],
  ];
  return {
    width: 920, height: 540, variant, type,
    walls: (type === 'boss' ? [[182, 175, 52, 160], [686, 175, 52, 160]] : type === 'test' ? [[439, 97, 45, 54], [439, 380, 45, 54]] : patterns[variant])
      .map(([x, y, w, h]) => ({ x, y, w, h })),
  };
}

