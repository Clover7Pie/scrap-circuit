export const COLORS = [
  ['紅', '#ff716b'], ['藍', '#68b9ff'], ['綠', '#91de8a'],
  ['黃', '#f5cc68'], ['紫', '#c9a2ff'], ['棕', '#ca9674'],
];

// 數值表：車、武器、敵人、BOSS 與各種金額、秒數的預設值。純資料，可序列化；
// 開局時傳入遊戲（Session／Battle），戰鬥與整局邏輯只從傳入的這份表讀取。
// 車與武器的數字直接用原作的單位：一次更新（本作一個固定步長，1/60 秒）、速度值 ÷ 256 ＝ 每步移動的像素、1 單位 ＝ 1 像素。
// 來源見 vatlva_analysis/分析報告.md 9.3～9.12、9.21 與 vehicle_params／vehicle_physics／weapons／attack_table 各檔（預設改造等級 3）。
const TUNING = {
  cars: {
    buggy: {
      hp: 32768, front: 2, rear: 2, weight: 220,
      armor: { front: 144, rear: 101 },
      // 兩個圓形碰撞區：半徑與位置的原始值乘上 size × scale ÷ 256 再除以 65536 得到像素；位置的原始值為負表示在車頭方向（9.10）。
      hit: { size: 230, scale: 208, frontRadius: 5376, rearRadius: 5376, frontOffset: -1536, rearOffset: 1024 },
      // 行駛：極速、加速度、倒車、煞車力、滑行減速都是原作欄位；加速、煞車、滑行、轉向會再除以重量，極速不會。
      // topTaperRange／topTaperFactor 取自實測的加速軌跡（離極速不到 128 時加速度減半，54 步到 99% 極速），不在程式資料裡。
      maxSpeed: 1184, reverseSpeed: 896, accel: 23, reverseAccel: 72, brake: 23, coast: 6, topTaperRange: 128, topTaperFactor: .5,
      // 轉向：每步轉的度數 ＝ 轉向量 × 轉向速度 × 油門倍率 ÷ 重量。amount 是行進中實測反推的有效轉向量（原作最大 36）；
      // minSpeed 以下不轉（實測原地不會轉）。low／high 是抓地損失速度以下／以上的轉向速度。
      steer: { amount: 16, low: 64, high: 38, throttle: .75, reverse: .625, minSpeed: 16 },
      // 甩尾：行進方向每步朝車頭追 base 度（踩油門與倒車各乘一個倍率，上面 steer）；速度超過 lossSpeed 後，每多 lossStep 速度少 1 度。
      // wall 是撞牆那一步行進方向追車頭的度數（實測約 11）。
      grip: { base: 8, lossSpeed: 512, lossStep: 128, wall: 11 },
      refSpeed: 1184, ramPower: 768,
    },
    // 另外 4 台輪胎車，換算方式同越野車。下面幾項原作資料裡沒有，是推測值：
    //   steer.amount：越野車用的是實測反推值 16（原作最大 36）；其他車沒有可用的實測，一律用原作最大轉向量 × 16 ÷ 36
    //     （拉力車 22→9.8、壓路機 11→4.9、三輪機車 36→16、武裝巴士 29→12.9），讓 5 台車的轉向快慢比例照原作。
    //   steer.minSpeed 16、grip.wall 11：只實測過越野車，4 台車沿用。
    //   topTaperRange 0、topTaperFactor 1（不減弱）：原作行駛程式沒有「接近極速時加速變弱」，照程式資料；越野車的那一段是實測軌跡來的。
    rally: {
      hp: 32768, front: 3, rear: 3, weight: 230,
      armor: { front: 259, rear: 156 },
      hit: { size: 332, scale: 208, frontRadius: 3840, rearRadius: 3840, frontOffset: -1024, rearOffset: 3840 },
      maxSpeed: 1456, reverseSpeed: 1152, accel: 21, reverseAccel: 81, brake: 72, coast: 11, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 9.8, low: 68, high: 54, throttle: 204 / 256, reverse: 188 / 256, minSpeed: 16 },
      grip: { base: 8, lossSpeed: 912, lossStep: 128, wall: 11 },
      refSpeed: 1456, ramPower: 800,
    },
    roller: {
      hp: 32768, front: 3, rear: 4, weight: 380,
      armor: { front: 404, rear: 256 },
      hit: { size: 440, scale: 208, frontRadius: 3840, rearRadius: 3840, frontOffset: -2560, rearOffset: 2816 },
      maxSpeed: 1536, reverseSpeed: 544, accel: 7, reverseAccel: 52, brake: 11, coast: 3, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 4.9, low: 85, high: 76, throttle: 247 / 256, reverse: 218 / 256, minSpeed: 16 },
      grip: { base: 7, lossSpeed: 592, lossStep: 128, wall: 11 },
      refSpeed: 1344, ramPower: 1088,
      // 高速時車身本身就是武器（分析報告 9.24、攻擊資料 0x0606E050／0x0606E05C）：速度 lowSpeed 以上用 lowDamage、
      // highSpeed 以上用 highDamage 打碰到的車，這段時間不算一般的車撞車。hitStop 停頓、invuln 無敵（步）、不擊退。
      body: { lowSpeed: 864, lowDamage: 4224, highSpeed: 1536, highDamage: 4864, hitStop: 12, invuln: 2, knockSteps: 0, knockForce: 0 },
    },
    trike: {
      hp: 32768, front: 1, rear: 3, weight: 256,
      armor: { front: 240, rear: 432 },
      hit: { size: 256, scale: 208, frontRadius: 4096, rearRadius: 4608, frontOffset: -3584, rearOffset: 3328 },
      maxSpeed: 1184, reverseSpeed: 896, accel: 23, reverseAccel: 72, brake: 23, coast: 6, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 16, low: 64, high: 38, throttle: .75, reverse: .625, minSpeed: 16 },
      grip: { base: 8, lossSpeed: 512, lossStep: 128, wall: 11 },
      refSpeed: 1184, ramPower: 768,
    },
    bus: {
      hp: 32768, front: 4, rear: 3, weight: 488,
      armor: { front: 464, rear: 416 },
      hit: { size: 420, scale: 208, frontRadius: 4608, rearRadius: 4608, frontOffset: -2304, rearOffset: 6656 },
      maxSpeed: 1120, reverseSpeed: 832, accel: 62, reverseAccel: 80, brake: 148, coast: 18, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 12.9, low: 87, high: 85, throttle: 241 / 256, reverse: 222 / 256, minSpeed: 16 },
      grip: { base: 9, lossSpeed: 992, lossStep: 128, wall: 11 },
      refSpeed: 1056, ramPower: 768,
    },
    // 履帶、氣墊、全方向車：原作用另外三支行駛程式（0x06039908、0x060396C8、0x06039B54），欄位和輪胎車不同。
    // 原作 0x060453FA 讓碰撞圓繞物件類型表 +8 資料指定的位置轉；pivot 是那份資料兩組 y 的和（本作換算），
    // 圓的位置原始值先扣掉它，才是相對車的轉動中心。前 5 台輪胎車沒有扣（沿用原本的算法）。
    // 速度倍率沒有算地形（和輪胎車一樣當作 100%）。
    mbt: {
      hp: 32768, front: 4, rear: 0, weight: 512,
      armor: { front: 366, rear: 310 },
      hit: { size: 450, scale: 208, frontRadius: 4864, rearRadius: 4864, frontOffset: -1280, rearOffset: 3840, pivot: 2560 },
      // 加速與煞車都用目前行進方向的驅動力（前進中 accel、後退中 reverseAccel），沒有另外的煞車力。
      // steer.amount 是原作最大轉向量；每步轉的度數 ＝ 轉向量 × floor(8192 ÷ 重量) ÷ 256 取整數，不是 0 就至少 1 度。
      maxSpeed: 788, reverseSpeed: 608, accel: 56, reverseAccel: 107, coast: 36,
      steer: { amount: 20 },
      refSpeed: 864, ramPower: 1152,
    },
    hover: {
      hp: 32768, front: 2, rear: 2, weight: 192,
      armor: { front: 48, rear: 18 },
      hit: { size: 256, scale: 208, frontRadius: 3328, rearRadius: 3328, frontOffset: -256, rearOffset: 2048, pivot: 2048 },
      // 原作只有一個驅動力，加速、倒車、煞車都用它（所以 accel 與 reverseAccel 相同），前後極速相同。
      // steer.amount 是每步轉幾度，和速度、重量無關（預設引擎等級 3；引擎等級 1～5 是 2～6 度）。
      // grip.pull：踩著油門時行進方向每步追車頭 floor(pull × 256 ÷ 重量) 度；wall 的 11 度是氣墊車撞牆時的實測值。
      maxSpeed: 1104, reverseSpeed: 1104, accel: 50, reverseAccel: 50, coast: 20,
      steer: { amount: 4 },
      grip: { pull: 3, wall: 11 },
      refSpeed: 1104, ramPower: 240,
    },
    // 全方向車：thrust 是推力，往指定方向加到速度上（× 256 ÷ 重量）；steer.amount 是轉車頭每步幾度。
    // 只有前面一個碰撞區（後面半徑 0），圓心就在轉動中心。
    mcannon: {
      hp: 32768, front: 1, rear: 2, weight: 256,
      armor: { front: 66, rear: 66 },
      hit: { size: 300, scale: 208, frontRadius: 5632, rearRadius: 0, frontOffset: 3584, rearOffset: 0, pivot: 3584 },
      maxSpeed: 992, thrust: 234, coast: 18,
      steer: { amount: 4 },
      refSpeed: 968, ramPower: 256,
    },
    tkreis: {
      hp: 32768, front: 2, rear: 2, weight: 256,
      armor: { front: 352, rear: 352 },
      hit: { size: 288, scale: 208, frontRadius: 3840, rearRadius: 0, frontOffset: 5888, rearOffset: 0, pivot: 5888 },
      maxSpeed: 1024, thrust: 136, coast: 9,
      steer: { amount: 3 },
      refSpeed: 992, ramPower: 256,
    },
  },
  weapons: {
    // 30mm 火神砲：攻擊力 896（實彈）、冷卻 14 步、彈藥 100、重量 5、彈速 750 點／秒、直飛 180 點後落下、約 240 點消失。
    // hitStop／invuln／knockSteps／knockForce 是攻擊資料表的停頓、無敵、擊退次數（都以步為單位）與擊退力（1/256 點）。
    vulcan: {
      size: 1, weight: 5, damage: 896, cooldown: 14, ammo: 100, speed: 750, flight: 180, range: 240, shotRadius: 2, color: '#ffd9a0', mode: 'auto',
      hitStop: 1, invuln: 0, knockSteps: 3, knockForce: 160,
    },
  },
  // 電腦對手（A 型打法的簡化版）：正前方 fireAngle 度內才開火、距離 chargeDistance 以上衝過去、keepDistance 以內往反方向開；
  // fireRange 是本作補的開火距離上限（比子彈射程多一點）。
  enemy: {
    color: '#e5604a', fireAngle: 40, chargeDistance: 60, keepDistance: 180, fireRange: 300, firstShot: .8,
    turnSlowAngle: 75, turnSlowThrottle: .25,
  },
  battle: {
    startDelay: 1.35, shieldDamageFactor: .25,
    reviveRadius: 74, reviveSeconds: 2.5, reviveHpFraction: .25, reviveShield: 2,
    wallSlowdown: .83, ramStopDivisor: 32,
    // 單人一場的敵車數：從 1 台起，樓層每到 enemyCountFloors 的一個門檻多 1 台；菁英戰再加 enemyCountElite；每多一位玩家加 enemyCountPerExtraPlayer。
    enemyCountFloors: [5, 10], enemyCountElite: 1, enemyCountPerExtraPlayer: 1,
    // BOSS 血量 ＝ 車種血量 ×（bossHpMultiplier ＋ 每多一位玩家 bossHpPerExtraPlayer）。
    bossHpMultiplier: 3, bossHpPerExtraPlayer: 1,
    practiceRefillSeconds: 2,
  },
  economy: {
    ammoPackRounds: 6, ammoRewardPacks: 2,
    postBattleHealFraction: .03, postBattleMinHpFraction: .18, campRepairFraction: .4,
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

// move 是行駛方式：沒寫的是輪胎車，tracked 履帶、hover 氣墊、omni 全方向。它是車的身分，不放進可調的數值表。
const CAR_INFO = {
  buggy: { name: '越野車', role: '輪胎車', spec: '數值平均的輪胎車，會甩尾；裝甲薄，前 144、後 101。', color: '#e0524a' },
  rally: { name: '拉力車', role: '輪胎車', spec: '跑得快、煞得住的輪胎車；裝甲偏薄，前 259、後 156。', color: '#d8d8e0' },
  roller: { name: '壓路機', role: '輪胎車', spec: '起步慢，高速時車身會傷人（含隊友）；裝甲前 404、後 256。', color: '#5f8f3a' },
  trike: { name: '三輪機車', role: '輪胎車', spec: '後裝甲厚的輪胎車，前排容量只有 1；裝甲前 240、後 432。', color: '#3fae6a' },
  bus: { name: '武裝巴士', role: '輪胎車', spec: '又大又重，起步與煞車都猛；裝甲最厚，前 464、後 416。', color: '#e8503a' },
  mbt: { name: '主力戰車', role: '履帶車', move: 'tracked', spec: '停著也能原地轉、不甩尾；沒有後排容量。裝甲前 366、後 310。', color: '#8a8f5a' },
  hover: { name: '氣墊車', role: '氣墊車', move: 'hover', spec: '轉得快，行進方向慢慢才跟上車頭，很滑；裝甲極薄，前 48、後 18。', color: '#e86fa8' },
  mcannon: { name: 'M CANNON', role: '全方向車', move: 'omni', spec: '往任何方向直接移動，車頭另外轉；裝甲薄，前 66、後 66（只有前面的碰撞區）。', color: '#e8e4d0' },
  tkreis: { name: 'T KREIS', role: '全方向車', move: 'omni', spec: '裝甲厚的全方向車，轉車頭較慢；前 352、後 352（只有前面的碰撞區）。', color: '#7f9ad0' },
};

const WEAPON_INFO = {
  vulcan: { name: '30mm 火神砲', grade: '機槍', desc: '標準的機槍，連射快。先直飛約 180 點再落下，約 240 點消失；打到車的哪一面就扣那一面的裝甲。' },
};

// BOSS 是一台強化過的原作車，車種每次從現有的車隨機挑一種。
const BOSS_INFO = Object.keys(CAR_INFO).map(id => ({
  id, name: CAR_INFO[id].name + '（BOSS）', desc: '血量 3 倍的原作車，每多一位玩家再加 1 倍。繞到側面它就不會開火。',
}));

// 顯示用的目錄：名稱與說明加上預設數值。介面（提示、HUD）目前讀這份預設值，戰鬥邏輯不讀。
const withTuning = (info, table) => Object.fromEntries(Object.entries(info).map(([key, entry]) => [key, { ...entry, ...table[key] }]));
export const CARS = withTuning(CAR_INFO, TUNING.cars);
export const WEAPONS = withTuning(WEAPON_INFO, TUNING.weapons);

export const STARTERS = ['vulcan'];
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

// 所有武器都有自動發射開關；開啟時彈藥無限。
export function canAutoFire(item, tuning = TUNING) {
  return item != null && tuning.weapons[item.key] !== undefined;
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

// damage 是攻擊力（還沒扣裝甲），cooldown 是兩發之間的更新次數（60 次 ＝ 1 秒）。
export function weaponStats(item, modifiers, tuning = TUNING) {
  const spec = tuning.weapons[item.key];
  const upgrades = LEGACY_GROWTH ? item.level - 1 : 0;
  return {
    damage: spec.damage * (1 + upgrades * .28) * modifiers.power,
    cooldown: spec.cooldown * modifiers.cooldown,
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

export const BOSSES = BOSS_INFO.map(info => ({ ...info, ...TUNING.cars[info.id] }));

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
// rotateLeft／rotateRight 只有全方向車在鍵盤模式用（轉車頭）。
export const DEFAULT_KEYS = {
  keys: {
    forward: 'KeyW', left: 'KeyA', reverse: 'KeyS', right: 'KeyD', rotateLeft: 'KeyQ', rotateRight: 'KeyE',
    slots: ['Numpad4', 'Numpad5', 'Numpad6', 'Numpad1', 'Numpad2', 'Numpad3'],
  },
  mouse: { slots: ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD'] },
};
const ROTATE_ACTIONS = ['rotateLeft', 'rotateRight'];
// 舊設定已經用掉 Q／E 時，轉車頭依序改用這些還沒用到的鍵。
const SPARE_KEYS = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyR', 'KeyT', 'KeyG', 'KeyB', 'KeyY', 'KeyH', 'KeyN'];
export const DEFAULT_MESSAGES = ['幫我！', 'GO！', '做得好！', '安安'];
export const DEFAULT_BGM_VOLUME = 0;

export const validKey = key => typeof key === 'string' && /^[A-Za-z][A-Za-z0-9]{0,20}$/.test(key);
const keyStrings = (stored, defaults) => Array.from(defaults, (key, index) => validKey(stored?.[index]) ? stored[index] : key);

// 從存下來的設定（可能是空的或殘缺的）還原玩家設定；沒存過的欄位用預設值，已存的值照舊。
export function configFrom(stored = {}) {
  const config = {
    mode: stored.mode === 'mouse' ? 'mouse' : 'keys',
    camera: stored.camera === 'whole' ? 'whole' : 'follow',
    volume: Number.isFinite(stored.volume) ? clamp(stored.volume, 0, 1) : .32,
    bgmVolume: Number.isFinite(stored.bgmVolume) ? clamp(stored.bgmVolume, 0, 1) : DEFAULT_BGM_VOLUME,
    quick: DEFAULT_MESSAGES.map((message, i) => typeof stored.quick?.[i] === 'string' ? stored.quick[i].slice(0, 10) : message),
    keys: structuredClone(DEFAULT_KEYS),
  };
  config.keys.mouse.slots = keyStrings(stored.keys?.mouse?.slots, DEFAULT_KEYS.mouse.slots);
  config.keys.keys.slots = keyStrings(stored.keys?.keys?.slots, DEFAULT_KEYS.keys.slots);
  for (const action of ['forward', 'left', 'reverse', 'right', ...ROTATE_ACTIONS]) {
    if (validKey(stored.keys?.keys?.[action])) config.keys.keys[action] = stored.keys.keys[action];
  }
  // 舊設定沒有轉車頭的鍵：用預設的 Q／E，被別的動作佔用時換一個沒用到的，原本設定的按鍵不動。
  const bound = config.keys.keys;
  const missing = ROTATE_ACTIONS.filter(action => !validKey(stored.keys?.keys?.[action]));
  const used = new Set([...bound.slots, ...Object.entries(bound).filter(([action]) => action !== 'slots' && !missing.includes(action)).map(([, code]) => code)]);
  for (const action of missing) {
    bound[action] = [DEFAULT_KEYS.keys[action], ...SPARE_KEYS].find(code => !used.has(code));
    used.add(bound[action]);
  }
  return config;
}

// 舊版個人設定的車（dart／axle／ram）與起始武器（rivet／scatter／arc）都已移除：
// 讀進來時車一律換成越野車、起始武器換成 30mm 火神砲；名字、起始格、顏色、自動發射偏好照舊。
export function profileFrom(stored, fallbackName = '無名車手') {
  const source = stored !== null && typeof stored === 'object' ? stored : {};
  const profile = {
    name: typeof source.name === 'string' && source.name.trim() ? Array.from(source.name.trim()).slice(0, 16).join('') : fallbackName,
    car: Object.hasOwn(CARS, source.car) ? source.car : Object.keys(CARS)[0],
    starter: STARTERS.includes(source.starter) ? source.starter : STARTERS[0],
    slot: Number.isInteger(source.slot) && source.slot >= 0 && source.slot < 6 ? source.slot : 1,
  };
  if (typeof source.auto === 'boolean') profile.auto = source.auto;
  if (typeof source.color === 'string') profile.color = source.color;
  return profile;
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
