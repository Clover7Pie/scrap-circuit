export const COLORS = [
  ['紅', '#ff716b'], ['藍', '#68b9ff'], ['綠', '#91de8a'],
  ['黃', '#f5cc68'], ['紫', '#c9a2ff'], ['棕', '#ca9674'],
];

export const CARS = {
  dart: { name: '飛針', role: '輕型', spec: '快速起步，善於閃過追擊。', front: 2, rear: 2, hp: 82, speed: 260, accel: 720, steer: 4.2, color: '#a9db79' },
  axle: { name: '鐵軸', role: '中型', spec: '兼顧護甲及機動。', front: 3, rear: 2, hp: 116, speed: 232, accel: 420, steer: 2.7, color: '#e4a469' },
  ram: { name: '鉚牛', role: '重型', spec: '厚實耐撞，適合守住隊友。', front: 3, rear: 3, hp: 157, speed: 202, accel: 240, steer: 1.4, color: '#93bcd3' },
};

export const WEAPONS = {
  rivet: { name: '鉚釘槍', grade: '基礎', size: 1, desc: '可長按連射，射速快。', damage: 14, delay: .19, speed: 700, color: '#f9ce78', mode: 'auto' },
  scatter: { name: '散片砲', grade: '基礎', size: 1, desc: '扇形發射五枚碎片，適合近距離。', damage: 9, delay: .56, speed: 570, color: '#ffd995', mode: 'spread' },
  arc: { name: '電弧頭', grade: '基礎', size: 1, desc: '近距離放電，可掃過數輛敵車。', damage: 30, delay: .44, speed: 0, color: '#b7f5ff', mode: 'arc' },
  flare: { name: '熔炬彈', grade: '重型', size: 2, desc: '撞上敵車時爆開，傷及附近敵人。', damage: 56, delay: .85, speed: 375, color: '#ff8b6c', mode: 'blast', ammo: 10 },
  rotor: { name: '飛輪刃', grade: '重型', size: 2, desc: '發射穿透敵車的飛輪。', damage: 38, delay: .57, speed: 485, color: '#d4adff', mode: 'pierce', ammo: 13 },
  shield: { name: '偏轉護罩', grade: '重型', size: 1, desc: '短暫吸收大部分傷害。', damage: 0, delay: 2.5, speed: 0, color: '#8fffe1', mode: 'shield', ammo: 8 },
  hound: { name: '獵犬錐', grade: '重型', size: 2, desc: '高速追蹤飛彈，自動轉向最近的敵車；射程短，撞牆或飛行約 0.7 秒後消失。', damage: 34, delay: .6, speed: 650, color: '#ffb35c', mode: 'homing', ammo: 12, life: .7, turn: 14 },
  mine: { name: '踏板雷', grade: '重型', size: 1, desc: '埋進車頭前或車尾的廢鐵地雷，敵車一壓就炸，波及附近敵車；每人場上最多 3 顆，不傷自己和隊友。', damage: 45, delay: .5, speed: 0, color: '#d8e46c', mode: 'mine', ammo: 10 },
};

export const STARTERS = ['rivet', 'scatter', 'arc'];
export const AMMO_PACK_ROUNDS = 6;
export const AMMO_REWARD_PACKS = 2;
export const MAX_WEAPON_LEVEL = 5;

export function loadTotals(slots) {
  const sum = cells => cells.reduce((total, item) => total + (item ? WEAPONS[item.key].size : 0), 0);
  return { front: sum(slots.slice(0, 3)), rear: sum(slots.slice(3, 6)) };
}

// 回傳超過容量的那一排（'front' 或 'rear'），裝得下則回傳 null。
export function loadOverflow(car, slots) {
  const totals = loadTotals(slots);
  return totals.front > CARS[car].front ? 'front' : totals.rear > CARS[car].rear ? 'rear' : null;
}

// 模擬把 id 這件武器（在背包或格子裡）放進 slot，回傳放入後超過容量的那一排。
export function equipOverflow(car, slots, bag, id, slot) {
  const item = bag.find(entry => entry.id === id) ?? slots.find(entry => entry?.id === id);
  if (!item) return null;
  const next = slots.map(entry => entry?.id === id ? slots[slot] : entry);
  next[slot] = item;
  return loadOverflow(car, next);
}

// 模擬把一件新的 key 武器放進 slot（原本在那格的會被換掉），回傳放入後超過容量的那一排。
export function placeOverflow(car, slots, key, slot) {
  const next = [...slots];
  next[slot] = { key };
  return loadOverflow(car, next);
}

export function canAutoFire(item) {
  return item != null && WEAPONS[item.key]?.ammo === undefined;
}

export function canRefillWeapon(item) {
  return item != null && WEAPONS[item.key].ammo > item.ammo;
}

export function weaponModifiers(player, bossFight) {
  const batteries = player.gear.filter(key => key === 'pulse').length;
  return {
    power: (1 + batteries * .22) * (bossFight && player.blessing === 'boost' ? 1.24 : 1),
    cooldown: player.curses.includes('heat') ? 1.2 : 1,
  };
}

export function weaponStats(item, modifiers) {
  const spec = WEAPONS[item.key];
  const upgrades = item.level - 1;
  return {
    damage: spec.damage * (1 + upgrades * .28) * modifiers.power,
    cooldown: spec.delay * modifiers.cooldown,
    shieldDuration: spec.mode === 'shield' ? 1.85 + upgrades * .4 : null,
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

export const BOSSES = [
  { id: 'press', name: '斷層壓路機', desc: '蓄力後高速直撞。看到預警線時，往側面閃開。', hp: 460, color: '#f4ad74' },
  { id: 'eye', name: '熔爐之眼', desc: '定期發出環狀彈幕。拉開距離，從彈幕的空隙穿過。', hp: 410, color: '#fc8e7e' },
  { id: 'spider', name: '鉚釘蛛后', desc: '一邊拖住玩家，一邊派出輕型護衛。', hp: 435, color: '#c7aaf2' },
];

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

export const SLOTS = ['左前', '中前', '右前', '左後', '中後', '右後'];
export const DEFAULT_KEYS = {
  keys: { forward: 'KeyW', left: 'KeyA', reverse: 'KeyS', right: 'KeyD', slots: ['Numpad4', 'Numpad5', 'Numpad6', 'Numpad1', 'Numpad2', 'Numpad3'] },
  mouse: { slots: ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD'] },
};
export const DEFAULT_MESSAGES = ['幫我！', 'GO！', '做得好！', '安安'];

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

