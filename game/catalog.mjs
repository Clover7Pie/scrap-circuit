import { TERRAIN_FACTORS } from './terrain-factors.mjs';

export const COLORS = [
  ['紅', '#ff716b'], ['藍', '#68b9ff'], ['綠', '#91de8a'],
  ['黃', '#f5cc68'], ['紫', '#c9a2ff'], ['棕', '#ca9674'],
];

// 同一類砲彈共用的欄位：停頓、擊退照原作攻擊資料表（0x0606DF18 起）；穿甲彈分三級，高爆彈的直擊都一樣。
const SHELL = { shotRadius: 5, color: '#ffe2a8', invuln: 0 };
const AP_SMALL = { ...SHELL, hitStop: 2, knockSteps: 6, knockForce: 160 };
const AP_MEDIUM = { ...SHELL, hitStop: 2, knockSteps: 7, knockForce: 208 };
const AP_LARGE = { ...SHELL, hitStop: 4, knockSteps: 10, knockForce: 256 };
const HE = { ...SHELL, damage: 1024, hitStop: 1, knockSteps: 6, knockForce: 160 };

// 用電的光束：form 'beam' 直線飛，flight 是攻略的射程（原作的飛行計數），之後淡出的一小段仍打得到，到 range 才消失；
// cost 是每發耗電；pierce 貫穿（每台車進去打一次、出來打另一面一次）。打擊半徑照原作的碰撞資料。
const BEAM = { form: 'beam', invuln: 0, flight: 320, speed: 540, range: 396, shotRadius: 4, color: '#8fe9ff' };
const LASER = { ...BEAM, damage: 1024, hitStop: 1, knockSteps: 4, knockForce: 128 };
const WAVE = { ...BEAM, pierce: true, hitStop: 4 };
const WAVE_LARGE = { ...WAVE, damage: 10752, cooldown: 120, cost: 32768, speed: 533, flight: 630, range: 701, shotRadius: 37, knockSteps: 19, knockForce: 1168 };
// 近戰：form 'melee' 按住才伸出，伸出時每步耗電 drain；reach 是尖端離車身中心的距離，shotRadius 是半寬，
// gap 有給時左右各一片；cooldown 是收起來之後多久才能再伸出。
const MELEE = { form: 'melee', color: '#ff8c8c' };

// 追蹤飛彈與多彈頭。原作的速度值 ÷ 256 ＝ 每步移動的像素，換成每秒距離是 × 60 ÷ 256；accel 是每步增加的彈速。
// 彈體打中車扣 768（實彈），再照爆炸等級爆炸；blastSteps 讓直接打中時爆風扣兩次（原作量到的追蹤飛彈是三段傷害）。
const WARHEAD = { damage: 768, hitStop: 2, invuln: 0, knockSteps: 6, knockForce: 32, shotRadius: 5, color: '#ffd9a0' };
const HOMING = { ...WARHEAD, accel: 20.625, topSpeed: 303.75, turnEvery: 4, blastSteps: 16 };
// form 'missile' 每 turnEvery 步找一次車頭左右 cone 度內最近的敵車，最多轉 turn 度；飛 life 步後爆炸。
const FIREBIRD = { ...HOMING, form: 'missile', speed: 127.5, life: 60, turn: 11, cone: 100, cooldown: 60, blast: 'small' };
const ALBATROSS = { ...HOMING, form: 'missile', speed: 120, accel: 15, life: 60, turn: 10, cone: 80, cooldown: 60, blast: 'medium' };
// form 'cluster' 母彈直飛 split 步後，朝 spreadAngles 的方向分成追蹤的子彈頭。
const CLUSTER = { ...HOMING, form: 'cluster', split: 38, childSpeed: 248, turn: 10, cooldown: 30, spreadAngles: [-60, 0, 60] };
// form 'rocket' 升 climb 步到 apex 高，放出 carries 指定的 4 顆子彈（chute 降落傘炸彈、bird 神鳥的子彈頭）。
const ROCKET = { ...WARHEAD, form: 'rocket', climb: 31, apex: 98 };

// 放置型：form 'throw' 從車身中心前（後）launch 點的地方拋出，起始高度 height、往上初速 rise、重力 gravity（每步），
// 水平速度每步乘 drag；落地後停住。place 是落地後的行為。blast 是爆炸等級、blastScale 是半徑倍率、
// blastSteps 蓋掉爆炸的有效步數。limit 是同一槽在場上最多幾個。
const THROWN = { form: 'throw', damage: 0, speed: 142.5, drag: 248 / 256, gravity: .75, height: 24, launch: 46, shotRadius: 8.9, color: '#d8dde0' };
// 地雷類：碰到車或被打到就爆。
const LANDMINE = { ...THROWN, rise: 5.5, shotRadius: 5.7, cooldown: 70, blast: 'medium', blastScale: 1.5, blastSteps: 24, limit: 3 };
// 火焰：burn 是燃燒步數（每步扣 battle.burnDamage、不看裝甲，重複被燒只重設時間）。
const FIRE = { damage: 0, color: '#ff9a3c' };
// 特殊裝備（原作 0x0605E040～0x0605E7EC）。form 'hold' 按住才開，開著時每步耗電 drain（充電照常）；放開後要等 cooldown 步、
// 電池用完要等 emptyCooldown 步才能再開。'dash' 按一下耗電 cost，速度設成 boost（原作速度值），duration 步後降回基準速度。
// 'horn' 按一下出聲。flash 是護盾擋下後的閃光步數（期間再擋不另外扣電）；bounceDelay 是被反射的彈體幾步內打不到車；
// rotate 是開著時每步車頭轉幾度（原作的旋轉裝置沒有再啟動延遲）。
const DEVICE = { size: 0, form: 'hold', cooldown: 25, emptyCooldown: 60 };
const SPIN = { ...DEVICE, weight: 17, drain: 48, cooldown: 0, emptyCooldown: 0 };

// 各車各改造項目 1～5 級的原作數值（vehicle_params.csv），欄位名稱和車種數值相同；車種數值本身就是等級 3。
// 裝甲與電池改的重量照原作的重量表（分析報告 9.7），表裡不遞增的兩處（等級 5、主力戰車後裝甲等級 4）沿用前一級的級距補成遞增。
// 全方向車的推進力是引擎 × 輪胎，這裡放兩邊各自的係數（相乘除以 256 就是原作的值）。
const BATTERY_WEIGHT = [-13, -5, 0, 8, 20];
const battery = charge => ({ charge, weight: BATTERY_WEIGHT });
const CHARGE = [16, 20, 24, 28, 32];
const CHARGE_HIGH = [21, 25, 29, 33, 37];
const plate = (side, armor, weight) => ({ armor: { [side]: armor }, weight });
const WIDE_GRIP = { grip: { base: [6, 7, 8, 9, 10], lossSpeed: [416, 464, 512, 560, 608] } };
const LIGHT_SUSPENSION = {
  steer: {
    amount: [31, 33, 36, 38, 39], low: [57, 61, 64, 69, 73],
    throttle: [183, 187, 192, 198, 203].map(value => value / 256), reverse: [151, 156, 160, 164, 169].map(value => value / 256),
  },
};
const LIGHT_ENGINE = {
  maxSpeed: [1128, 1164, 1184, 1220, 1256], accel: [37, 31, 23, 21, 19], reverseSpeed: [852, 878, 896, 914, 931],
  reverseAccel: [90, 81, 72, 64, 59], coast: [13, 10, 6, 4, 3],
};
const UPGRADES = {
  buggy: {
    front: plate('front', [92, 120, 144, 168, 190], [-8, -4, 0, 8, 16]), rear: plate('rear', [72, 87, 101, 114, 127], [-5, -3, 0, 5, 10]),
    engine: LIGHT_ENGINE, tires: WIDE_GRIP, suspension: LIGHT_SUSPENSION, battery: battery(CHARGE),
  },
  rally: {
    front: plate('front', [169, 214, 259, 295, 330], [-10, -5, 0, 13, 26]), rear: plate('rear', [144, 151, 156, 160, 168], [-3, -1, 0, 3, 6]),
    engine: {
      maxSpeed: [1422, 1435, 1456, 1473, 1492], accel: [29, 25, 21, 19, 17], reverseSpeed: [1108, 1134, 1152, 1170, 1187],
      reverseAccel: [98, 88, 81, 75, 67], coast: [18, 14, 11, 9, 7],
    },
    tires: { grip: { base: [6, 7, 8, 9, 10], lossSpeed: [832, 872, 912, 952, 992] } },
    suspension: {
      steer: {
        amount: [19, 21, 22, 23, 25], high: [49, 52, 54, 57, 60], low: [60, 64, 68, 72, 76],
        throttle: [190, 197, 204, 211, 218].map(value => value / 256), reverse: [176, 182, 188, 194, 200].map(value => value / 256),
      },
    },
    battery: battery(CHARGE),
  },
  roller: {
    front: plate('front', [249, 330, 404, 488, 550], [-10, -5, 0, 14, 28]), rear: plate('rear', [168, 209, 256, 298, 340], [-8, -4, 0, 8, 16]),
    engine: {
      maxSpeed: [1468, 1496, 1536, 1568, 1612], accel: [11, 9, 7, 6, 5], reverseSpeed: [524, 534, 544, 554, 564],
      reverseAccel: [66, 58, 52, 46, 41], coast: [5, 4, 3, 3, 2],
    },
    tires: { grip: { base: [5, 6, 7, 8, 9], lossSpeed: [560, 576, 592, 608, 624] } },
    suspension: {
      steer: {
        amount: [10, 11, 11, 12, 12], high: [66, 71, 76, 81, 86], low: [73, 79, 85, 91, 97],
        throttle: [236, 241, 247, 253, 259].map(value => value / 256), reverse: [206, 212, 218, 224, 230].map(value => value / 256),
      },
    },
    battery: battery(CHARGE),
  },
  trike: {
    front: plate('front', [192, 216, 240, 264, 288], [-7, -4, 0, 7, 14]), rear: plate('rear', [384, 408, 432, 456, 480], [-7, -4, 0, 7, 14]),
    engine: LIGHT_ENGINE, tires: WIDE_GRIP, suspension: LIGHT_SUSPENSION, battery: battery(CHARGE_HIGH),
  },
  bus: {
    front: plate('front', [368, 416, 464, 512, 560], [-10, -5, 0, 10, 20]), rear: plate('rear', [320, 368, 416, 464, 512], [-10, -5, 0, 10, 20]),
    engine: {
      maxSpeed: [1040, 1088, 1120, 1152, 1200], accel: [76, 69, 62, 55, 48], reverseSpeed: [796, 816, 832, 848, 864],
      reverseAccel: [92, 86, 80, 74, 68], coast: [21, 20, 18, 17, 16],
    },
    tires: { grip: { base: [7, 8, 9, 10, 11], lossSpeed: [952, 972, 992, 1012, 1032] } },
    suspension: {
      steer: {
        amount: [27, 28, 29, 30, 31], high: [78, 81, 85, 89, 92], low: [77, 82, 87, 93, 99],
        throttle: [229, 235, 241, 247, 253].map(value => value / 256), reverse: [210, 216, 222, 228, 234].map(value => value / 256),
      },
    },
    battery: battery([32, 35, 38, 41, 44]),
  },
  // 履帶車沒有輪胎項目，氣墊車沒有懸吊與輪胎。M CANNON 與 T KREIS 只有前面的碰撞區，後裝甲用不到，沒有後裝甲項目。
  mbt: {
    front: plate('front', [243, 302, 366, 416, 461], [-10, -5, 0, 11, 22]), rear: plate('rear', [225, 272, 310, 352, 386], [-10, -5, 0, 5, 10]),
    engine: {
      maxSpeed: [752, 770, 788, 806, 824], accel: [72, 64, 56, 48, 40], reverseSpeed: [544, 576, 608, 624, 640],
      reverseAccel: [137, 122, 107, 92, 77], coast: [44, 40, 36, 32, 28],
    },
    suspension: { steer: { amount: [18, 19, 20, 21, 22] } },
    battery: battery(CHARGE),
  },
  hover: {
    front: plate('front', [18, 33, 48, 63, 78], [-5, -3, 0, 5, 10]), rear: plate('rear', [8, 14, 18, 24, 31], [-2, -1, 0, 2, 4]),
    engine: {
      steer: { amount: [2, 3, 4, 5, 6] }, grip: { pull: [6, 4, 3, 3, 2] }, maxSpeed: [1080, 1092, 1104, 1116, 1128],
      reverseSpeed: [1080, 1092, 1104, 1116, 1128], accel: [58, 54, 50, 46, 42], reverseAccel: [58, 54, 50, 46, 42], coast: [26, 23, 20, 17, 14],
    },
    battery: battery(CHARGE),
  },
  mcannon: {
    front: plate('front', [38, 52, 66, 80, 94], [-5, -3, 0, 6, 12]),
    engine: { thrust: [82, 80, 78, 76, 74], maxSpeed: [976, 984, 992, 1000, 1008], coast: [20, 19, 18, 17, 16] },
    tires: { thrust: [672, 720, 768, 816, 864] },
    suspension: { steer: { amount: [2, 3, 4, 5, 6] } },
    battery: battery(CHARGE),
  },
  tkreis: {
    front: plate('front', [323, 338, 352, 366, 381], [-5, -3, 0, 6, 12]),
    engine: { thrust: [107, 102, 97, 92, 87], maxSpeed: [1000, 1012, 1024, 1036, 1048], coast: [12, 11, 9, 7, 5] },
    tires: { thrust: [331, 345, 359, 373, 387] },
    suspension: { steer: { amount: [1, 2, 3, 4, 5] } },
    battery: battery(CHARGE_HIGH),
  },
};

// 數值表：車、武器、敵人、BOSS 與各種金額、秒數的預設值。純資料，可序列化；
// 開局時傳入遊戲（Session／Battle），戰鬥與整局邏輯只從傳入的這份表讀取。
// 車與武器的數字直接用原作的單位：一次更新（本作一個固定步長，1/60 秒）、速度值 ÷ 256 ＝ 每步移動的像素、1 單位 ＝ 1 像素。
// 來源見 vatlva_analysis/分析報告.md 9.3～9.12、9.21 與 vehicle_params／vehicle_physics／weapons／attack_table 各檔（預設改造等級 3）。
const TUNING = {
  cars: {
    buggy: {
      hp: 32768, front: 2, rear: 2, main: 2, weight: 220,
      armor: { front: 144, rear: 101 },
      // 兩個圓形碰撞區：半徑與位置的原始值乘上 size × scale ÷ 256 再除以 65536 得到像素；位置的原始值為負表示在車頭方向（9.10）。
      hit: { size: 230, scale: 208, frontRadius: 5376, rearRadius: 5376, frontOffset: -1536, rearOffset: 1024 },
      // 行駛：極速、加速度、倒車、煞車力、滑行減速都是原作欄位；加速、煞車、滑行、轉向會再除以重量，極速不會。
      // topTaperRange／topTaperFactor：原作行駛程式沒有「接近極速時加速變弱」，所以是 0 與 1；欄位留給金手指試手感。
      maxSpeed: 1184, reverseSpeed: 896, accel: 23, reverseAccel: 72, brake: 23, coast: 6, topTaperRange: 0, topTaperFactor: 1,
      // 轉向：每步轉的度數 ＝ 轉向量 × 轉向速度 × 油門倍率 ÷ 重量。amount 是原作的最大轉向量（懸吊等級 3）；
      // minSpeed 以下不轉（攻略沒寫，沿用實測：原地不會轉）。low／high 是抓地損失速度以下／以上的轉向速度。
      steer: { amount: 36, low: 64, high: 38, throttle: .75, reverse: .625, minSpeed: 16 },
      // 甩尾：行進方向每步朝車頭追 base 度（踩油門與倒車各乘一個倍率，上面 steer）；速度超過 lossSpeed 後，每多 lossStep 速度少 1 度。
      // wall 是撞牆那一步行進方向追車頭的度數（攻略沒寫，沿用實測約 11）。
      grip: { base: 8, lossSpeed: 512, lossStep: 128, wall: 11 },
      refSpeed: 1184, ramPower: 768, charge: 24,
    },
    // 另外 4 台輪胎車，換算方式同越野車。steer.minSpeed 16、grip.wall 11 攻略與程式資料沒寫，沿用越野車的實測值。
    rally: {
      hp: 32768, front: 3, rear: 3, main: 1, weight: 230,
      armor: { front: 259, rear: 156 },
      hit: { size: 332, scale: 208, frontRadius: 3840, rearRadius: 3840, frontOffset: -1024, rearOffset: 3840 },
      maxSpeed: 1456, reverseSpeed: 1152, accel: 21, reverseAccel: 81, brake: 72, coast: 11, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 22, low: 68, high: 54, throttle: 204 / 256, reverse: 188 / 256, minSpeed: 16 },
      grip: { base: 8, lossSpeed: 912, lossStep: 128, wall: 11 },
      refSpeed: 1456, ramPower: 800, charge: 24,
    },
    roller: {
      hp: 32768, front: 3, rear: 4, main: 3, weight: 380,
      armor: { front: 404, rear: 256 },
      hit: { size: 440, scale: 208, frontRadius: 3840, rearRadius: 3840, frontOffset: -2560, rearOffset: 2816 },
      maxSpeed: 1536, reverseSpeed: 544, accel: 7, reverseAccel: 52, brake: 11, coast: 3, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 11, low: 85, high: 76, throttle: 247 / 256, reverse: 218 / 256, minSpeed: 16 },
      grip: { base: 7, lossSpeed: 592, lossStep: 128, wall: 11 },
      refSpeed: 1344, ramPower: 1088, charge: 24,
      // 高速時車身本身就是武器（分析報告 9.24、攻擊資料 0x0606E050／0x0606E05C）：速度 lowSpeed 以上用 lowDamage、
      // highSpeed 以上用 highDamage 打碰到的車，這段時間不算一般的車撞車。hitStop 停頓、invuln 無敵（步）、不擊退。
      body: { lowSpeed: 864, lowDamage: 4224, highSpeed: 1536, highDamage: 4864, hitStop: 12, invuln: 2, knockSteps: 0, knockForce: 0 },
    },
    trike: {
      hp: 32768, front: 1, rear: 3, main: 2, weight: 256,
      armor: { front: 240, rear: 432 },
      hit: { size: 256, scale: 208, frontRadius: 4096, rearRadius: 4608, frontOffset: -3584, rearOffset: 3328 },
      maxSpeed: 1184, reverseSpeed: 896, accel: 23, reverseAccel: 72, brake: 23, coast: 6, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 36, low: 64, high: 38, throttle: .75, reverse: .625, minSpeed: 16 },
      grip: { base: 8, lossSpeed: 512, lossStep: 128, wall: 11 },
      refSpeed: 1184, ramPower: 768, charge: 29,
    },
    bus: {
      hp: 32768, front: 4, rear: 3, main: 3, weight: 488,
      armor: { front: 464, rear: 416 },
      hit: { size: 420, scale: 208, frontRadius: 4608, rearRadius: 4608, frontOffset: -2304, rearOffset: 6656 },
      maxSpeed: 1120, reverseSpeed: 832, accel: 62, reverseAccel: 80, brake: 148, coast: 18, topTaperRange: 0, topTaperFactor: 1,
      steer: { amount: 29, low: 87, high: 85, throttle: 241 / 256, reverse: 222 / 256, minSpeed: 16 },
      grip: { base: 9, lossSpeed: 992, lossStep: 128, wall: 11 },
      refSpeed: 1056, ramPower: 768, charge: 38,
    },
    // 履帶、氣墊、全方向車：原作用另外三支行駛程式（0x06039908、0x060396C8、0x06039B54），欄位和輪胎車不同。
    // 原作 0x060453FA 讓碰撞圓繞物件類型表 +8 資料指定的位置轉；pivot 是那份資料兩組 y 的和（本作換算），
    // 圓的位置原始值先扣掉它，才是相對車的轉動中心。前 5 台輪胎車沒有扣（沿用原本的算法）。
    mbt: {
      hp: 32768, front: 4, rear: 0, main: 4, weight: 512,
      armor: { front: 366, rear: 310 },
      hit: { size: 450, scale: 208, frontRadius: 4864, rearRadius: 4864, frontOffset: -1280, rearOffset: 3840, pivot: 2560 },
      // 加速與煞車都用目前行進方向的驅動力（前進中 accel、後退中 reverseAccel），沒有另外的煞車力。
      // steer.amount 是原作最大轉向量；每步轉的度數 ＝ 轉向量 × floor(8192 ÷ 重量) ÷ 256 取整數，不是 0 就至少 1 度。
      maxSpeed: 788, reverseSpeed: 608, accel: 56, reverseAccel: 107, coast: 36,
      steer: { amount: 20 },
      refSpeed: 864, ramPower: 1152, charge: 24,
    },
    hover: {
      hp: 32768, front: 2, rear: 2, main: 1, weight: 192,
      armor: { front: 48, rear: 18 },
      hit: { size: 256, scale: 208, frontRadius: 3328, rearRadius: 3328, frontOffset: -256, rearOffset: 2048, pivot: 2048 },
      // 原作只有一個驅動力，加速、倒車、煞車都用它（所以 accel 與 reverseAccel 相同），前後極速相同。
      // steer.amount 是每步轉幾度，和速度、重量無關（預設引擎等級 3；引擎等級 1～5 是 2～6 度）。
      // grip.pull：踩著油門時行進方向每步追車頭 floor(pull × 256 ÷ 重量) 度；wall 的 11 度是氣墊車撞牆時的實測值。
      maxSpeed: 1104, reverseSpeed: 1104, accel: 50, reverseAccel: 50, coast: 20,
      steer: { amount: 4 },
      grip: { pull: 3, wall: 11 },
      refSpeed: 1104, ramPower: 240, charge: 24,
    },
    // 全方向車：thrust 是推力，往指定方向加到速度上（× 256 ÷ 重量）；steer.amount 是轉車頭每步幾度。
    // 只有前面一個碰撞區（後面半徑 0），圓心就在轉動中心。
    mcannon: {
      hp: 32768, front: 1, rear: 2, main: 3, weight: 256,
      armor: { front: 66, rear: 66 },
      hit: { size: 300, scale: 208, frontRadius: 5632, rearRadius: 0, frontOffset: 3584, rearOffset: 0, pivot: 3584 },
      maxSpeed: 992, thrust: 234, coast: 18,
      steer: { amount: 4 },
      refSpeed: 968, ramPower: 256, charge: 24,
    },
    tkreis: {
      hp: 32768, front: 2, rear: 2, main: 3, weight: 256,
      armor: { front: 352, rear: 352 },
      hit: { size: 288, scale: 208, frontRadius: 3840, rearRadius: 0, frontOffset: 5888, rearOffset: 0, pivot: 5888 },
      maxSpeed: 1024, thrust: 136, coast: 9,
      steer: { amount: 3 },
      refSpeed: 992, ramPower: 256, charge: 29,
    },
  },
  // 裝備依原作零件編號 1～60 排列。size：小型武器佔用的容量（1～3）、主砲尺寸（1＝S、2＝M、3＝L、4＝T）、特殊裝備 0。
  // price 是原作改裝畫面的售價。
  // 用電池的裝備沒有 ammo。還沒做出行為的裝備只有容量、重量與彈數；攻擊力等數值在做行為時補。
  // mode 'auto' 按住連發，沒寫的要重新按下才有下一發。muzzle 是主砲砲口在車前方的距離（原作單位，隨車身大小換算）；
  // blast 是高爆彈的爆炸等級（見下面的 blasts）。攻擊力、冷卻、彈數、彈速、射程照攻略的武器資料表。
  weapons: {
    // 打樁槍：按住每 cooldown 步刺一下，耗彈。
    pilebunker: {
      size: 1, weight: 10, price: 1000, ammo: 100, form: 'stab', damage: 976, cooldown: 14, mode: 'auto', reach: 88, shotRadius: 13, color: '#ffd9a0',
      hitStop: 8, invuln: 6, knockSteps: 16, knockForce: 1952,
    },
    // 30mm 火神砲：攻擊力 896（實彈）、冷卻 14 步、彈藥 100、重量 5、彈速 750 點／秒、直飛 180 點後落下、約 240 點消失。
    // hitStop／invuln／knockSteps／knockForce 是攻擊資料表的停頓、無敵、擊退次數（都以步為單位）與擊退力（1/256 點）。
    vulcan: {
      size: 1, weight: 5, price: 1000, damage: 896, cooldown: 14, ammo: 100, speed: 750, flight: 180, range: 240, shotRadius: 2, color: '#ffd9a0', mode: 'auto',
      hitStop: 1, invuln: 0, knockSteps: 3, knockForce: 160,
    },
    // 鏈砲：按住時三發一組（burst），組內隔 burstInterval 步、組與組隔 cooldown 步，每發耗 1 彈。
    chaingun: {
      size: 1, weight: 8, price: 2000, damage: 896, cooldown: 20, burst: 3, burstInterval: 4, ammo: 150, speed: 720, flight: 180, range: 240, shotRadius: 2,
      color: '#ffd9a0', mode: 'auto', hitStop: 1, invuln: 0, knockSteps: 3, knockForce: 160,
    },
    // 1 磅炸彈：落地會彈跳，飛行中碰到車扣直擊傷害（每台一次）後繼續飛，fuse 步後爆炸。
    bomb1lb: {
      size: 1, weight: 5, price: 2500, ammo: 30, ...THROWN, place: 'bomb1lb', damage: 256, hitStop: 1, invuln: 0, knockSteps: 4, knockForce: 160,
      speed: 135, rise: 4.5, shotRadius: 8.5, cooldown: 30, fuse: 35, blast: 'medium', blastScale: 1.75,
    },
    // 火焰炸彈：落點燒起一團半徑 radius 的火，持續 burnTime 步。
    flameBomb: {
      size: 1, weight: 8, price: 1000, ammo: 20, ...THROWN, ...FIRE, place: 'firebomb', speed: 108.75, drag: 1, rise: 3.5625, gravity: .25, height: 10,
      cooldown: 30, burnTime: 72, radius: 20, burn: 240, hitStop: 6, invuln: 20, knockSteps: 8, knockForce: 848,
    },
    // 定時炸彈：落地 fuse 步後爆炸，被打中或被火燒到提早爆；車撞到沒事。
    timeBomb: { size: 1, weight: 4, price: 500, ammo: 15, ...THROWN, place: 'timed', rise: 5.375, cooldown: 60, fuse: 300, blast: 'medium', blastScale: 2 },
    mine: { size: 1, weight: 5, price: 1000, ammo: 20, ...LANDMINE, place: 'mine' },
    // 移動地雷：落地 wait 步後，每 turnSteps 步換個隨機方向以 creep 的速度走；丟出後 life 步自爆。
    moveMine: { size: 1, weight: 5, price: 2000, ammo: 15, ...LANDMINE, place: 'moveMine', creep: 150, wait: 60, turnSteps: 144, life: 720 },
    // 反應彈：落地後一直吸收打到它的傷害，累積到 capacity 時像戈爾貢那樣連續爆炸。
    reactionBomb: {
      size: 1, weight: 12, price: 2000, ammo: 1, ...THROWN, place: 'reaction', speed: 120, rise: 4.125, cooldown: 90, capacity: 37376,
      delay: 20, bigRadius: 92.6, ringRadius: 57.9, rings: [100, 150, 200], ringGap: 4,
    },
    // 機油：落地 settle 步後成為油漬；壓到的車打滑 spin 步，打方向時每步多轉 rate 度（每步減 rateStep 到 rateMin），
    // 沒打方向時左右亂晃 free 度。爆炸與火焰會把油漬燒掉。
    oil: {
      size: 1, weight: 4, price: 1500, ammo: 40, ...THROWN, place: 'oil', speed: 67.5, drag: 1, rise: 4.5625, gravity: .25, height: 10, shotRadius: 15.4,
      cooldown: 30, limit: 3, settle: 12, spin: 190, rate: 21, rateStep: 2, rateMin: 9, free: 6, color: '#c9a36a',
    },
    // 煙幕：停在放出的地方，grow 步長到半徑 cloud，飛彈與高爆彈進到裡面就爆炸；life 步後花 fade 步散掉。
    smoke: { size: 1, weight: 3, price: 3000, ammo: 30, form: 'smoke', damage: 0, cooldown: 120, launch: 46, shotRadius: 17.5, cloud: 34, grow: 14, life: 240, fade: 21, color: '#c8c8c8' },
    laserSpear: { size: 1, weight: 1, price: 2000, ...MELEE, damage: 640, drain: 35, cooldown: 8, reach: 84, shotRadius: 9, hitStop: 5, invuln: 4, knockSteps: 10, knockForce: 992 },
    buzzsaw: { size: 1, weight: 8, price: 4000, ...MELEE, damage: 976, drain: 40, cooldown: 6, reach: 72, shotRadius: 7, gap: 45, color: '#d8dde0', hitStop: 6, invuln: 4, knockSteps: 10, knockForce: 1040 },
    // 雷射機槍：按住四發一組（組內隔 burstInterval、組間隔 cooldown）；新按下時可以提早 tapAhead 步，所以連點比按住快。
    laserVulcan: { size: 1, weight: 1, price: 2000, ...LASER, cooldown: 40, burst: 4, burstInterval: 16, tapAhead: 10, mode: 'auto', cost: 256 },
    // 三向雷射：正前與左右各偏 spread 度。
    triLaser: { size: 1, weight: 3, price: 3000, ...LASER, cooldown: 30, cost: 512, pellets: 3, spread: 20 },
    particleGun: { size: 1, weight: 3, price: 4500, ...BEAM, pierce: true, damage: 1792, cooldown: 18, cost: 512, speed: 705, range: 450, shotRadius: 5, color: '#ffb347', hitStop: 3, knockSteps: 4, knockForce: 160 },
    // 火焰槍：每發耗 1 彈，在車身前 reach 到 reach＋tip 點噴 life 步的火舌，跟著車轉；按住噴完接著噴下一發。
    fireGun: {
      size: 1, weight: 6, price: 3000, ammo: 20, form: 'flame', ...FIRE, cooldown: 0, mode: 'auto', limit: 1, life: 66, reach: 72, tip: 37, shotRadius: 16,
      burn: 150, hitStop: 4, invuln: 14, knockSteps: 12, knockForce: 1008,
    },
    // 汽油彈砲：火頭往前飛，每 interval 步在地上留一團火（持續 patchLife 步），共 patches 團。
    napalm: {
      size: 2, weight: 9, price: 5000, ammo: 30, form: 'napalm', ...FIRE, cooldown: 80, launch: 70, speed: 187.5, interval: 8, patches: 6, patchLife: 24,
      radius: 12.5, shotRadius: 12.5, burn: 180, hitStop: 5, invuln: 18, knockSteps: 7, knockForce: 256,
    },
    // 霰彈：一次射 pellets 顆（正前與左右各 spread 度），每顆耗 1 彈。
    shotgun: {
      size: 2, weight: 8, price: 2500, damage: 896, cooldown: 25, pellets: 3, spread: 12, ammo: 150, speed: 675, flight: 130, range: 186, shotRadius: 2,
      color: '#ffd9a0', hitStop: 1, invuln: 0, knockSteps: 3, knockForce: 160,
    },
    firebird: { size: 2, weight: 10, price: 3500, ammo: 16, ...FIREBIRD },
    // 手動導引：form 'guided' 不找目標，跟著發射者的車頭轉，每步最多轉 turn 度。
    seagull: { size: 2, weight: 9, price: 3000, ammo: 12, ...WARHEAD, form: 'guided', speed: 150, accel: 5.625, topSpeed: 303.75, life: 100, turn: 4, cooldown: 100, blast: 'small' },
    // 遙控炸彈：一次只能有一顆在場上，再按一次引爆。電腦車的或主人倒下的，有敵車進到爆炸範圍就爆。
    remoteBomb: { size: 2, weight: 4, price: 4000, ammo: 15, ...THROWN, place: 'remote', rise: 5.375, cooldown: 60, blast: 'large', blastScale: 400 / 256, limit: 1 },
    // 追蹤地雷：落地後敵車進到 sight 點內就以 creep 的速度爬過去。
    homingMine: { size: 2, weight: 5, price: 3000, ammo: 10, ...LANDMINE, place: 'homingMine', creep: 75, sight: 130, life: 720 },
    waveSmall: { size: 2, weight: 8, price: 7500, ...WAVE, damage: 6912, cooldown: 60, cost: 16384, speed: 503, range: 387, shotRadius: 12, knockSteps: 13, knockForce: 992 },
    // 電漿火球：每步速度乘 decay 直到 minSpeed，存在 life 步；打中的車減速 slowSteps ＋ 0～slowRandom 步、極速乘 slowFactor。
    // single：自己上一發還在場上就打不出下一發。
    plasma: {
      size: 2, weight: 6, price: 6000, form: 'plasma', damage: 2560, cooldown: 1, cost: 2048, speed: 622, decay: .875, minSpeed: 60, life: 360, range: 2000,
      shotRadius: 12, single: true, slowSteps: 120, slowRandom: 31, slowFactor: .25, color: '#bff4ff', hitStop: 4, invuln: 0, knockSteps: 9, knockForce: 480,
    },
    // 牽引光束：按住時每步耗電 drain；伸 extendSteps 步後，車頭前方 anchor 點處成為吸引點，pullRadius 內的車每步被拉
    // pullForce × max(64, 512 − 重量) ÷ 256 點。沒電收起後要等 emptyCooldown 步。
    tractor: { size: 2, weight: 8, price: 3500, form: 'tractor', drain: 90, extendSteps: 16, anchor: 205, pullRadius: 110, pullForce: 5, cooldown: 4, emptyCooldown: 20, color: '#ffc4dd' },
    // 換位雷射：每步最多轉 turn 度追最近的敵車，打中後兩車停 stopSteps 步再互換位置。
    changeLaser: { size: 2, weight: 6, price: 4500, form: 'swap', damage: 0, cooldown: 1, cost: 4096, speed: 435, flight: 320, range: 320, shotRadius: 16, turn: 2, stopSteps: 30, single: true, color: '#9ff6ff' },
    laserBlade: { size: 2, weight: 3, price: 5500, ...MELEE, damage: 960, drain: 60, cooldown: 8, reach: 102, shotRadius: 9, hitStop: 5, invuln: 6, knockSteps: 14, knockForce: 1024 },
    albatross: { size: 3, weight: 13, price: 5500, ammo: 24, ...ALBATROSS },
    ap88: { size: 1, weight: 8, price: 5000, ...AP_SMALL, damage: 2304, cooldown: 30, ammo: 20, speed: 1200, flight: 284, range: 284, muzzle: 11776 },
    he88: { size: 1, weight: 9, price: 6000, ...HE, cooldown: 50, ammo: 15, speed: 1020, flight: 238, range: 238, muzzle: 11776, blast: 'small' },
    albatrossEx: { size: 1, weight: 13, price: 5500, ammo: 16, ...ALBATROSS, muzzle: 11776 },
    clusterA: { size: 1, weight: 14, price: 7000, ammo: 4, ...CLUSTER, speed: 285, childLife: 40, cone: 100, blast: 'small', muzzle: 11776 },
    neutron: { size: 1, weight: 6, price: 7200, ...BEAM, pierce: true, damage: 4608, cooldown: 30, cost: 4096, speed: 120, range: 386, muzzle: 11776, color: '#b8ff9a', hitStop: 7, knockSteps: 11, knockForce: 896 },
    ap105: { size: 2, weight: 10, price: 6500, ...AP_MEDIUM, damage: 2816, cooldown: 40, ammo: 20, speed: 1200, flight: 293, range: 293, muzzle: 11520 },
    he105: { size: 2, weight: 13, price: 7800, ...HE, cooldown: 60, ammo: 15, speed: 1020, flight: 242, range: 242, muzzle: 11520, blast: 'medium' },
    clusterB: { size: 2, weight: 26, price: 9000, ammo: 8, ...CLUSTER, speed: 282.65625, childLife: 50, cone: 95, blast: 'medium', muzzle: 11520 },
    // 黑洞彈：拋出的彈著地或打中車後展開黑洞：grow 步長到最大、維持 hold 步、shrink 步縮掉。
    // 吸引半徑 pullRadius、攻擊半徑 hitRadius（都隨大小縮放）；車每步被吸 pullForce × 距離係數 ÷ 重量（上限 pullCap，
    // 單位 1/256 點），子彈、炸彈與地雷每步被吸 suction 點。
    blackhole: {
      size: 2, weight: 14, price: 8000, ammo: 2, ...WARHEAD, form: 'lob', hole: true, speed: 135, accel: 32.34375, topSpeed: 255, life: 90, height: 10,
      rise: 4.5, gravity: .195, cooldown: 90, muzzle: 11520, grow: 64, hold: 480, shrink: 40, pullRadius: 420, pullForce: 1008, pullCap: 2496,
      suction: 9.75, hitRadius: 39, holeDamage: 304, holeStop: 4, holeKnockSteps: 7, holeKnockForce: 832, color: '#c79bff',
    },
    waveMid: { size: 2, weight: 10, price: 8800, ...WAVE, damage: 8448, cooldown: 90, cost: 24576, speed: 503, flight: 580, range: 647, shotRadius: 21, muzzle: 11520, knockSteps: 16, knockForce: 1088 },
    ap125: { size: 3, weight: 17, price: 8500, ...AP_LARGE, damage: 3584, cooldown: 50, ammo: 30, speed: 1200, flight: 295, range: 295, muzzle: 13056 },
    he125: { size: 3, weight: 20, price: 9500, ...HE, cooldown: 70, ammo: 20, speed: 1020, flight: 243, range: 243, muzzle: 12032, blast: 'large' },
    // 降落傘炸彈：4 顆往外飄（每步減速 decel 到 minSpeed），每步下降 fall 加最多 fallRandom；再按一次引爆一顆。
    parachute: {
      size: 3, weight: 23, price: 7500, ammo: 10, ...ROCKET, carries: 'chute', damage: 0, speed: 210, cooldown: 10, dropSpeed: 203, decel: 3.984375, minSpeed: 13,
      fall: .94, fallRandom: .24, blast: 'large', blastSteps: 12, muzzle: 13056,
    },
    // 戈爾貢：form 'lob' 拋物線（射出高度 height、往上初速 rise、重力 gravity），落地 delay 步後一次大爆炸，
    // 再每 ringGap 步一次小爆炸，排在 rings 這三圈、每圈 4 個。兩種爆炸都用 3 級爆炸的傷害，半徑另給。
    gorgon: {
      size: 3, weight: 22, price: 10000, ammo: 1, ...WARHEAD, form: 'lob', speed: 135, accel: 32.34375, topSpeed: 255, life: 90, height: 26, rise: 4.5,
      gravity: .195, cooldown: 90, delay: 30, bigRadius: 92.6, ringRadius: 57.9, rings: [100, 150, 200], ringGap: 4, muzzle: 13056,
    },
    waveLarge: { size: 3, weight: 20, price: 9800, ...WAVE_LARGE, muzzle: 13056 },
    apt120: { size: 4, weight: 15, price: 5000, ...AP_MEDIUM, damage: 2816, cooldown: 40, ammo: 40, speed: 960, flight: 361, range: 361, muzzle: 15360 },
    // blastSteps 蓋掉爆炸等級的有效步數：同樣是 1 級爆炸，實測 105mm 扣兩次、戰車的 120mm 只扣一次。
    het120: { size: 4, weight: 19, price: 8000, ...HE, cooldown: 60, ammo: 30, speed: 960, flight: 361, range: 361, muzzle: 13824, blast: 'medium', blastSteps: 8 },
    apt140: { size: 4, weight: 22, price: 7000, ...AP_LARGE, damage: 3584, cooldown: 50, ammo: 40, speed: 900, flight: 360, range: 360, muzzle: 16384 },
    het155: { size: 4, weight: 26, price: 11000, ...HE, cooldown: 70, ammo: 30, speed: 900, flight: 360, range: 360, muzzle: 13824, blast: 'large' },
    clusterT: { size: 4, weight: 31, price: 10000, ammo: 8, ...CLUSTER, speed: 279.375, childLife: 55, cone: 90, blast: 'medium', spreadAngles: [-75, -25, 25, 75], muzzle: 13824 },
    // 神鳥：子彈頭散開 scatter 步後繞著頂點轉（每步 orbit 度），再按一次每隔 diveGap 步依序俯衝，追 diveReach 內的敵車。
    godbird: {
      size: 4, weight: 33, price: 12000, ammo: 10, ...ROCKET, carries: 'bird', damage: 3584, hitStop: 4, knockSteps: 10, knockForce: 256, speed: 187.5,
      cooldown: 90, dropSpeed: 199, scatter: 24, orbit: 1, diveGap: 12, diveReach: 260, fall: 3.2, muzzle: 13824,
    },
    waveT: { size: 4, weight: 20, price: 11500, ...WAVE_LARGE, muzzle: 13824 },
    horn: { size: 0, weight: 0, price: 100, form: 'horn', gestureSteps: 30 },
    shield: { ...DEVICE, weight: 5, price: 4500, drain: 32, flash: 7 },
    energyShield: { ...DEVICE, weight: 10, price: 5000, drain: 24 },
    reflectShield: { ...DEVICE, weight: 15, price: 5500, drain: 48, bounceDelay: 4 },
    dash: { size: 0, weight: 13, price: 2000, form: 'dash', cost: 6144, boost: 5632, duration: 8 },
    stealth: { ...DEVICE, weight: 31, price: 8000, drain: 16 },
    heat: { ...DEVICE, weight: 38, price: 3000, drain: 80, cooldown: 35 },
    spinLeft: { price: 3000, ...SPIN, rotate: -15 },
    spinRight: { price: 3000, ...SPIN, rotate: 15 },
  },
  // 爆炸四個等級（攻擊力、停頓、擊退照原作攻擊資料表 0x0606DF48 起，半徑照爆風碰撞資料 0x060722F0 起），敵我與自己都打得到。
  // 爆風持續 steps 步（砲彈直接打中車）或 groundSteps 步（落地、撞牆），期間車只要停頓和無敵過了就會再扣一次。
  // 原作的有效更新次數是 6／9／7（落地 6／7／12），但原作停頓一結束就能再被打，本作多隔一、兩步，所以步數照「一發扣幾次」換算。
  blasts: {
    small: { damage: 1152, radius: 14.6, steps: 8, groundSteps: 8, hitStop: 8, invuln: 1, knockSteps: 6, knockForce: 1152 },
    medium: { damage: 1600, radius: 21.1, steps: 14, groundSteps: 8, hitStop: 9, invuln: 1, knockSteps: 11, knockForce: 1312 },
    large: { damage: 2080, radius: 42.7, steps: 10, groundSteps: 12, hitStop: 9, invuln: 1, knockSteps: 14, knockForce: 1440 },
    huge: { damage: 5376, radius: 46.3, steps: 10, groundSteps: 12, hitStop: 12, invuln: 1, knockSteps: 20, knockForce: 1712 },
  },
  // 障礙物圓半徑取原作場地物件的大小 512，部分場地的大小 384 在擺放時換算。
  obstacles: {
    silverBarrel: { name: '銀色油桶', radius: 17.875, hp: 2048, damagedHp: 768 },
    orangeBarrel: { name: '橘色油桶', radius: 17.875, hp: 2048, damagedHp: 768, blast: 'medium' },
    tank: { name: '球形儲槽', radius: 32.5, hp: 6144, damagedHp: 1024, blast: 'large' },
    torch: { name: '火炬塔', radius: 21.125, hp: 7168, damagedHp: 1024, blast: 'medium',
      fireRadius: 22.34375, burn: 240, hitStop: 6, invuln: 20, knockSteps: 8, knockForce: 848 },
    missile: { name: '飛彈', radius: 16.25, hp: 12288, damagedHp: 1024, blast: 'huge',
      delay: 6, ringGap: 4, rings: [90, 120, 150], centerScale: 320 / 256 },
    tree: { name: '樹', radius: 14.625 },
    palm: { name: '棕櫚樹', radius: 13 },
    deadTree: { name: '枯樹', radius: 13 },
    trees: { name: '樹木受擊', hits: 2, shakeSteps: 40, blinkSteps: 60, fireSteps: 120 },
    wreck: { name: '敵車殘骸', minSize: 128, hitDivisor: 4, burnLoss: 2, blast: 'small' },
  },
  drops: {
    // 正式戰鬥不限時，沿用原作無限時間的發放機率。
    intervalSteps: 240, playerSlots: 6, deliverySteps: 45, chance: 29 / 128,
    lifeSteps: 480, blinkSteps: 120, maxPerKind: 3,
    height: 140, fallSteps: 40, obstacleHeight: 18, obstacleFallSteps: 16,
    batteryAmount: 8192, batteryRadius: 10, ammoRadii: [8, 10, 12], ammoFractions: [.25, .5, 1],
    ammoThresholds: [.5, .875], obstacleChances: [0, .5, 1],
    scoreUnit: 256, scoreJitter: 32,
    vehicleBias: { buggy: -8, rally: 0, roller: -1, trike: -1, bus: -3, mbt: -12, hover: 7, mcannon: 9, tkreis: 4 },
  },
  // 電腦對手。輪胎車照原作各車的打法（數字在 cpu.mjs），這裡只有共用的 firstShot（開場多久才出手）與 turnSlow（急轉時收油門）。
  // 其他車與發射靶用簡化版：正前方 fireAngle 度內才開火、距離 chargeDistance 以上衝過去、keepDistance 以內往反方向開；
  // fireRange 是本作補的開火距離上限（比子彈射程多一點）。戰車砲塔不看車頭，砲塔和目標差 turretFireAngle 度內就開火。
  enemy: {
    color: '#e5604a', fireAngle: 40, turretFireAngle: 10, chargeDistance: 60, keepDistance: 180, fireRange: 300, firstShot: .8,
    turnSlowAngle: 75, turnSlowThrottle: .25,
  },
  battle: {
    startDelay: 1.35, shieldDamageFactor: .25,
    // 電池（全車共用）：開場 batteryStart、上限 batteryMax，每場重置。
    // 每步充 charge ×（基準速度 − 目前速度）÷ 基準速度（各車的 charge 與 refSpeed），到基準速度時不充。
    batteryStart: 8192, batteryMax: 32768,
    // T 級砲塔：有敵人時每步最多轉 turretTurn 度對準最近的一台，沒有時每步 turretReturn 度轉回車頭。
    turretTurn: 2, turretReturn: 1,
    reviveRadius: 40, reviveSeconds: 2.5, reviveHpFraction: .25, reviveShield: 2,
    // 步行駕駛：血量（約挨 5 發 30mm 火神砲，沒有裝甲）、走路速度（原作 512 ＝ 每秒 120 點）、碰撞圓半徑、
    // 離車身多近按得到上車、車爆跳出來後在空中幾步。
    driverHp: 4480, driverSpeed: 512, driverRadius: 8, boardReach: 12, ejectSteps: 54,
    pistol: { damage: 500, cooldown: 20, speed: 540, range: 144, shotRadius: 2 },
    // 載具篇第七節。每車兩次抽選各有幾份會中（分析報告 9.20），第二次另加血量差加成。
    cannon: {
      threshold: 1152, delay: 120, hpStep: 64, bonusUnit: 1024, maxBonus: 5, rolls: 32,
      chances: {
        buggy: [6, 5], mbt: [10, 1], rally: [3, 3], mcannon: [4, 7], hover: [1, 10],
        roller: [8, 2], tkreis: [4, 6], trike: [5, 8], bus: [10, 2],
      },
    },
    // 比走路快的車撞到步行的駕駛扣這麼多（本作補的：撞 4 次倒下）。
    runOverDamage: 1120,
    // 戰鬥中按住維修鍵，把一台車從 0 修到滿要幾秒。
    fieldRepairSeconds: 10,
    wallSlowdown: .83, ramStopDivisor: 32,
    // 被火燒的車每步扣的血量（不看裝甲）。
    burnDamage: 32,
    // 自動發射的放置型：敵人在掛載方向左右 dropAngle 度內、dropRange 點內才放（本作補的）。
    dropRange: 180, dropAngle: 45,
    // 單人一場的敵車數：從 1 台起，樓層每到 enemyCountFloors 的一個門檻多 1 台；菁英戰再加 enemyCountElite；每多一位玩家加 enemyCountPerExtraPlayer。
    enemyCountFloors: [5, 10], enemyCountElite: 1, enemyCountPerExtraPlayer: 1,
    // 電腦等級：每上這麼多層升 1 級（最高 8 級），等級越高出手與反應的機率越高。
    cpuLevelFloors: 2,
    // BOSS 血量 ＝ 車種血量 ×（bossHpMultiplier ＋ 每多一位玩家 bossHpPerExtraPlayer）。
    bossHpMultiplier: 3, bossHpPerExtraPlayer: 1,
    practiceRefillSeconds: 2,
  },
  economy: {
    // 打贏、開寶箱時每位玩家拿的錢。
    normalReward: 3000, eliteReward: 6000, treasureMoney: 3000,
    // 裝備賣回拿原價的幾成。
    sellFraction: .5,
    // 改造各級相對等級 3 的價位（原作的價差表，攻略標為推論）：換級付兩級的差額，降級就退錢。
    upgradePrices: {
      front: [-2500, -1000, 0, 1000, 5000], rear: [-2500, -1000, 0, 1000, 5000], engine: [-2000, -1000, 0, 1500, 3000],
      tires: [-1000, -500, 0, 500, 1000], suspension: [-2000, -1000, 0, 1000, 2000], battery: [-3000, -1500, 0, 2000, 4000],
    },
    // 修車一次選 10%、20%…100% 血量的價錢，依序 10 個；一次修越多越便宜。
    repairPrices: [600, 1160, 1680, 2160, 2600, 3000, 3360, 3680, 3960, 4200],
    // 在大地圖把駕駛治滿的價錢；只缺一部分就按比例收。
    healPrice: 2000,
    cannonRepairPrice: 3000,
    pistolPrice: 2000,
    // 戰鬥中修車：每 10% 血量的價錢，修多少扣多少。
    fieldRepairPrice: 700,
  },
};

for (const [car, table] of Object.entries(UPGRADES)) TUNING.cars[car].upgrades = structuredClone(table);
for (const [car, factors] of Object.entries(TERRAIN_FACTORS)) TUNING.cars[car].terrain = factors;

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

// move 是行駛方式：沒寫的是輪胎車，tracked 履帶、hover 氣墊、omni 全方向。loadout 是原作的預設裝備，依槽 1～6
// （原作按鍵 A B C X Y Z）排列；小型武器後面寫朝前或朝後。兩者都是車的身分，不放進可調的數值表。
const CAR_INFO = {
  buggy: { name: '越野車', role: '輪胎車', spec: '數值平均的輪胎車，會甩尾；裝甲薄，前 144、後 101。', color: '#e0524a', loadout: 'shield vulcan:front clusterB smoke:rear buzzsaw:front bomb1lb:rear' },
  rally: { name: '拉力車', role: '輪胎車', spec: '跑得快、煞得住的輪胎車；裝甲偏薄，前 259、後 156。', color: '#d8d8e0', loadout: 'shield vulcan:front neutron oil:rear laserBlade:front remoteBomb:rear' },
  roller: { name: '壓路機', role: '輪胎車', spec: '起步慢，高速時車身會傷人（含隊友）；裝甲前 404、後 256。', color: '#5f8f3a', loadout: 'shield laserVulcan:front firebird:front waveMid dash albatross:rear' },
  trike: { name: '三輪機車', role: '輪胎車', spec: '後裝甲厚的輪胎車，前排容量只有 1；裝甲前 240、後 432。', color: '#3fae6a', loadout: 'shield chaingun:front waveMid moveMine:rear dash napalm:rear' },
  bus: { name: '武裝巴士', role: '輪胎車', spec: '又大又重，起步與煞車都猛；裝甲最厚，前 464、後 416。', color: '#e8503a', loadout: 'shield particleGun:front albatross:front gorgon mine:rear firebird:rear' },
  mbt: { name: '主力戰車', role: '履帶車', move: 'tracked', spec: '停著也能原地轉、不甩尾；沒有後排容量。裝甲前 366、後 310。', color: '#8a8f5a', loadout: 'shield albatross:front het155 heat dash reactionBomb:front' },
  hover: { name: '氣墊車', role: '氣墊車', move: 'hover', spec: '轉得快，行進方向慢慢才跟上車頭，很滑；裝甲極薄，前 48、後 18。', color: '#e86fa8', loadout: 'shield chaingun:front albatrossEx stealth laserSpear:front napalm:rear' },
  mcannon: { name: 'M CANNON', role: '全方向車', move: 'omni', spec: '往任何方向直接移動，車頭另外轉；裝甲薄，前 66、後 66（只有前面的碰撞區）。', color: '#e8e4d0', loadout: 'reflectShield triLaser:front gorgon spinRight fireGun:rear mine:rear' },
  tkreis: { name: 'T KREIS', role: '全方向車', move: 'omni', spec: '裝甲厚的全方向車，轉車頭較慢；前 352、後 352（只有前面的碰撞區）。', color: '#7f9ad0', loadout: 'shield particleGun:front waveLarge energyShield fireGun:front homingMine:rear' },
};

// 裝備的身分（不放進可調的數值表）：type 是種類（small 小型武器、main 主砲、special 特殊裝備）；
// ready 表示行為已經做出來，沒有的顯示為不可用、不會出現在獎勵。turret 是戰車砲塔（T 級）：自己轉向敵人。
// scarce 的電腦車只有彈數表上那幾發，不像其他武器用不完。
// attack 是原作的攻擊種類，決定三種護盾怎麼應對：beam 光學、strike 打擊、沒寫的是 shell 實彈（火焰與爆炸看攻擊本身，見 attackKindOf）。
const GRADES = { small: '小型武器', main: '主砲', special: '特殊裝備' };
const WEAPON_INFO = {
  pilebunker: { name: '打樁槍', type: 'small', ready: true, desc: '近身戰用打擊武器：按住每隔一小段時間刺一下，擊退最強，每下耗 1 發。' },
  vulcan: { name: '30mm 火神砲', type: 'small', ready: true, desc: '標準的機槍，連射快。先直飛約 180 點再落下，約 240 點消失；打到車的哪一面就扣那一面的裝甲。' },
  chaingun: { name: '20mm 鏈砲', type: 'small', ready: true, desc: '三連發機砲：按住時三發一組射出，每發耗 1 彈。先直飛約 180 點再落下，約 240 點消失。' },
  bomb1lb: { name: '1 磅炸彈', type: 'small', ready: true, desc: '拋出會彈跳的小炸彈：飛行中碰到車扣一點血，時間到爆炸，自己也傷得到。' },
  flameBomb: { name: '火焰炸彈', type: 'small', ready: true, desc: '拋出火焰炸彈，落點燒起一團火；被燒到的車會持續扣血。' },
  timeBomb: { name: '定時炸彈', type: 'small', ready: true, desc: '放下約 5 秒後爆炸的炸彈，被打中或被火燒到會提早爆。' },
  mine: { name: '地雷', type: 'small', ready: true, desc: '放下地雷，任何車（含自己）碰到就爆炸；每一格場上最多 3 顆。' },
  moveMine: { name: '移動地雷', type: 'small', ready: true, desc: '會自己到處亂走的地雷，12 秒後自爆。' },
  reactionBomb: { name: '反應彈', type: 'small', ready: true, desc: '放下後吸收打到它的攻擊，吸飽了就引發超大範圍的連續爆炸。', scarce: true },
  oil: { name: '機油', type: 'small', ready: true, desc: '潑出機油，壓到的車會打滑；氣墊車不受影響。' },
  smoke: { name: '煙幕彈發射器', type: 'small', ready: true, desc: '放出一團煙幕，飛彈與高爆彈進到裡面就爆炸。' },
  laserSpear: { name: '雷射矛', type: 'small', ready: true, battery: true, desc: '小型雷射劍：按住才伸出，射程內的車都打得到。' },
  buzzsaw: { name: '電鋸', type: 'small', ready: true, battery: true, desc: '近身戰用電動圓鋸：按住時左右各伸出一片，側邊的車也鋸得到。' },
  laserVulcan: { name: '雷射機槍', type: 'small', ready: true, battery: true, desc: '中距離連射雷射槍：按住四發一組，連點比按住快。' },
  triLaser: { name: '三向雷射', type: 'small', ready: true, battery: true, desc: '按一下向正前與左右各偏 20 度射出三道雷射。' },
  particleGun: { name: '粒子光束槍', type: 'small', ready: true, battery: true, desc: '中口徑光束槍，貫穿車身：進去、出來各打一次。' },
  fireGun: { name: '火焰槍', type: 'small', ready: true, desc: '貼著車身噴出火舌，被燒到的車持續扣血，火不看裝甲。' },
  napalm: { name: '汽油彈砲', type: 'small', ready: true, desc: '往前鋪出一排火焰，被燒到的車持續扣血。' },
  shotgun: { name: '50mm 霰彈槍', type: 'small', ready: true, desc: '按一下射出三顆（正前與左右各偏 12 度）、耗 3 彈。先直飛約 130 點再落下，約 186 點消失。' },
  firebird: { name: '火鳥飛彈', type: 'small', ready: true, desc: '小型自動追蹤飛彈：追著車頭左右 100 度內最近的敵車，命中扣三次傷害。' },
  seagull: { name: '海鷗飛彈', type: 'small', ready: true, desc: '低速手動導引飛彈：發射後跟著自己的車頭轉，轉車就能引導它。' },
  remoteBomb: { name: '1kg 遙控炸彈', type: 'small', ready: true, desc: '放下炸彈，再按一次就引爆。' },
  homingMine: { name: '追蹤地雷', type: 'small', ready: true, desc: '敵車靠近時會爬過去的地雷，12 秒後自爆。' },
  waveSmall: { name: '小型波導砲', type: 'small', ready: true, battery: true, desc: '威力強大的貫穿光球，要半條以上的電。' },
  plasma: { name: '電漿火球', type: 'small', ready: true, battery: true, desc: '慢慢飄的火球，打中的車會減速；前一顆消失才能再打。' },
  tractor: { name: '牽引光束', type: 'small', ready: true, battery: true, desc: '按住時把車頭前方附近的車吸過來，不造成傷害。' },
  changeLaser: { name: '換位雷射', type: 'small', ready: true, battery: true, desc: '追著敵車飛，打中後兩車停一下再互換位置，不造成傷害。' },
  laserBlade: { name: '雷射劍', type: 'small', ready: true, battery: true, desc: '大型雷射劍：按住才伸出，比雷射矛長。' },
  albatross: { name: '信天翁飛彈', type: 'small', ready: true, desc: '中型自動追蹤飛彈：追著車頭左右 80 度內最近的敵車，爆炸比火鳥大。' },
  ap88: { name: '88mm 穿甲彈', type: 'main', ready: true, desc: '超高速穿甲彈，按一下射一發，射程約 284 點。' },
  he88: { name: '88mm 高爆彈', type: 'main', ready: true, desc: '打中、撞牆或飛到約 238 點時爆炸；爆風敵我和自己都傷得到。按一下射一發。' },
  albatrossEx: { name: '信天翁 EX', type: 'main', ready: true, desc: '裝在主砲位置的信天翁飛彈。' },
  clusterA: { name: '多彈頭彈 A', type: 'main', ready: true, desc: '母彈直飛一段後分裂成 3 發追蹤飛彈。' },
  neutron: { name: '中子光束', type: 'main', ready: true, battery: true, desc: '很慢的大威力貫穿光束。' },
  ap105: { name: '105mm 穿甲彈', type: 'main', ready: true, desc: '超高速穿甲彈，威力比 88mm 大。按一下射一發，射程約 293 點。' },
  he105: { name: '105mm 高爆彈', type: 'main', ready: true, desc: '打中、撞牆或飛到約 242 點時爆炸，直接打中時爆風扣兩次；自己也傷得到。' },
  clusterB: { name: '多彈頭彈 B', type: 'main', ready: true, desc: '分裂成 3 發追蹤飛彈，爆炸比多彈頭彈 A 大。' },
  blackhole: { name: '黑洞彈', type: 'main', ready: true, desc: '拋出黑洞彈，展開 8 秒的超重力場，把車和彈體吸進去；越輕吸得越快。' },
  waveMid: { name: '中型波導砲', type: 'main', ready: true, battery: true, desc: '貫穿光球，射程長，要四分之三的電。' },
  ap125: { name: '125mm 穿甲彈', type: 'main', ready: true, desc: '威力最大的穿甲彈。按一下射一發，射程約 295 點。' },
  he125: { name: '125mm 高爆彈', type: 'main', ready: true, desc: '大範圍爆炸，打中、撞牆或飛到約 243 點時引爆；自己也傷得到。' },
  parachute: { name: '降落傘炸彈', type: 'main', ready: true, desc: '往上射出 4 顆降落傘炸彈；再按一次引爆一顆，沒引爆的落地才爆。' },
  gorgon: { name: '戈爾貢飛彈', type: 'main', ready: true, desc: '拋出超大型飛彈，落地後一次大爆炸再接 12 次爆炸，範圍極大。', scarce: true },
  waveLarge: { name: '大型波導砲', type: 'main', ready: true, battery: true, desc: '最大的貫穿光球，要充滿電才能發射。' },
  apt120: { name: '120mm 穿甲彈（T）', type: 'main', ready: true, turret: true, desc: '戰車砲塔自己轉向最近的敵人，按住發射鍵時停住。射程約 361 點。' },
  het120: { name: '120mm 高爆彈（T）', type: 'main', ready: true, turret: true, desc: '自動瞄準的戰車砲塔；砲彈會爆炸，射程約 361 點。按住發射鍵時砲塔停住。' },
  apt140: { name: '140mm 穿甲彈（T）', type: 'main', ready: true, turret: true, desc: '自動瞄準的戰車砲塔，威力大。射程約 360 點。按住發射鍵時砲塔停住。' },
  het155: { name: '155mm 高爆彈（T）', type: 'main', ready: true, turret: true, desc: '自動瞄準的戰車砲塔；大範圍爆炸，射程約 360 點。按住發射鍵時砲塔停住。' },
  clusterT: { name: '多彈頭砲', type: 'main', ready: true, turret: true, desc: '戰車砲塔自動瞄準，母彈分裂成 4 發追蹤飛彈。' },
  godbird: { name: '神鳥飛彈', type: 'main', ready: true, turret: true, desc: '在空中放出 4 顆子彈頭繞圈，再按一次依序俯衝。' },
  waveT: { name: 'T 型波導砲', type: 'main', ready: true, battery: true, turret: true, desc: '自動瞄準的戰車用波導砲，要充滿電才能發射。' },
  horn: { name: '喇叭', type: 'special', ready: true, desc: '按一下鳴笛，讓場上站著的駕駛停下來做動作，隊友也會受到影響。' },
  shield: { name: '護盾', type: 'special', ready: true, desc: '按住時讓所有攻擊無效，被擋下時改扣電池。' },
  energyShield: { name: '能量護盾', type: 'special', ready: true, desc: '按住時吸收光束武器的能量，替電池充電；其他攻擊照樣受傷。' },
  reflectShield: { name: '反射護盾', type: 'special', ready: true, desc: '按住時把子彈和光束彈回去，爆炸會擋下；火焰與打樁槍擋不住。' },
  dash: { name: '衝刺裝置', type: 'special', ready: true, desc: '按一下往車頭方向瞬間超級加速，很耗電。' },
  stealth: { name: '隱形裝置', type: 'special', ready: true, desc: '按住時隱形：追蹤武器、自動砲塔和電腦敵人都找不到你。' },
  heat: { name: '發熱裝置', type: 'special', ready: true, desc: '按住時讓車體變得超高溫。只對電腦敵人有作用：附近的電腦輪胎車會以為遭到攻擊而舉盾。' },
  spinLeft: { name: '左旋轉', type: 'special', ready: true, desc: '按住時車頭超高速向左旋轉。' },
  spinRight: { name: '右旋轉', type: 'special', ready: true, desc: '按住時車頭超高速向右旋轉。' },
};
for (const key of ['laserSpear', 'laserBlade', 'laserVulcan', 'triLaser', 'particleGun', 'waveSmall', 'plasma', 'changeLaser', 'neutron', 'waveMid', 'waveLarge', 'waveT']) {
  WEAPON_INFO[key].attack = 'beam';
}
WEAPON_INFO.pilebunker.attack = 'strike';
for (const entry of Object.values(WEAPON_INFO)) entry.grade = GRADES[entry.type];

// BOSS 是一台強化過的原作車，車種每次從現有的車隨機挑一種。
const BOSS_INFO = Object.keys(CAR_INFO).map(id => ({
  id, name: CAR_INFO[id].name + '（BOSS）', desc: '血量 3 倍的原作車，每多一位玩家再加 1 倍。繞到側面它就不會開火。',
}));

// 顯示用的目錄：名稱與說明加上預設數值。介面（提示、HUD）目前讀這份預設值，戰鬥邏輯不讀。
const withTuning = (info, table) => Object.fromEntries(Object.entries(info).map(([key, entry]) => [key, { ...entry, ...table[key] }]));
export const CARS = withTuning(CAR_INFO, TUNING.cars);
export const WEAPONS = withTuning(WEAPON_INFO, TUNING.weapons);

export const MAX_WEAPON_LEVEL = 5;

// 舊成長系統（設備、詛咒、BOSS 祝福、武器升級）的總開關。原作內容改版期間先停用：
// 關閉時它們不出現在任何選項、提示或作弊背包，也不產生任何效果，但相關程式與資料都保留。
// 之後要恢復，把這裡改成 true；已停用的測試與介面需另外補回。
export const LEGACY_GROWTH = false;

// 掛載方式：小型武器自己選朝前或朝後，主砲和特殊裝備固定。
export const MOUNT_LABELS = { front: '朝前', rear: '朝後', main: '主砲', special: '特殊' };
export const mountsFor = key => ({ small: ['front', 'rear'], main: ['main'], special: ['special'] })[WEAPONS[key].type];
export const LOAD_PROBLEMS = {
  front: '前方容量不足', rear: '後方容量不足', mainSize: '主砲超過這台車能裝的大小', mainCount: '主砲只能裝一門',
  unarmed: '至少要裝著一件能用的武器',
};
export const MAIN_SIZES = ['—', 'S', 'M', 'L', 'T'];

export function loadTotals(slots, tuning = TUNING) {
  const sum = mount => slots.reduce((total, item) => total + (item?.mount === mount ? tuning.weapons[item.key].size : 0), 0);
  return { front: sum('front'), rear: sum('rear') };
}

// 每一條限制超出多少（0 ＝ 沒超過）。朝前、朝後各自比容量；主砲限一門、另比尺寸上限；特殊裝備不佔容量。
function overBy(car, slots, tuning) {
  const spec = tuning.cars[car];
  const totals = loadTotals(slots, tuning);
  const mains = slots.filter(item => item?.mount === 'main');
  const over = value => Math.max(0, value);
  return {
    front: over(totals.front - spec.front), rear: over(totals.rear - spec.rear), mainCount: over(mains.length - 1),
    mainSize: mains.reduce((sum, item) => sum + over(tuning.weapons[item.key].size - spec.main), 0),
  };
}

// 這份配置違反了哪一條（LOAD_PROBLEMS 的鍵），合法回傳 null。給 before 時只回報比 before 超出更多的那一條：
// 金手指調低上限後，原本就超過的配裝照樣能換裝，只擋會超得更多的。
export function loadProblem(car, slots, tuning = TUNING, before = []) {
  const base = overBy(car, before, tuning);
  return Object.entries(overBy(car, slots, tuning)).find(([rule, value]) => value > base[rule])?.[0] ?? null;
}

// 把 item 放進 slot 時要用哪個掛載方式。已經在別格就是兩格對調，掛載方式跟著裝備走；
// 新放進來的小型武器依序試被換下那件的方向、自己原本的方向、朝前、朝後。放不下時 problem 是原因。
export function mountFor(car, slots, item, slot, tuning = TUNING) {
  if (item.id !== undefined && slots.some(entry => entry?.id === item.id)) return { mount: item.mount, problem: null };
  const allowed = mountsFor(item.key);
  let first = null;
  for (const mount of new Set([slots[slot]?.mount, item.mount, ...allowed])) {
    if (!allowed.includes(mount)) continue;
    const next = [...slots];
    next[slot] = { ...item, mount };
    const problem = loadProblem(car, next, tuning, slots);
    if (!problem) return { mount, problem: null };
    first ??= problem;
  }
  return { mount: null, problem: first };
}

// 這台車裝得下這件嗎（身上什麼都沒裝時）。獎勵和寶箱只給裝得上的，不會抽到永遠用不到的主砲。
export const canCarry = (car, key, tuning = TUNING) => mountsFor(key).some(mount => !loadProblem(car, [{ key, mount }], tuning));

// 把 slot 那件改成 mount 掛載會違反什麼；不是這件能用的掛載方式回傳 'mount'。
export function mountProblem(car, slots, slot, mount, tuning = TUNING) {
  const item = slots[slot];
  if (!item || !mountsFor(item.key).includes(mount)) return 'mount';
  const next = [...slots];
  next[slot] = { ...item, mount };
  return loadProblem(car, next, tuning, slots);
}

// 一次攻擊屬於哪一類：fire 火焰、blast 爆炸（含車身衝撞與黑洞）、beam 光學、strike 打擊、shell 實彈。
export function attackKindOf(attack) {
  if (attack.burn) return 'fire';
  if (attack.blasting) return 'blast';
  return attack.attackKind ?? WEAPONS[attack.key]?.attack ?? 'shell';
}

// 這台車的 key 這種特殊裝備此刻開著嗎。
export const deviceOn = (car, key) => car.guns.some(gun => gun?.key === key && gun.active === true);
// 追蹤武器、自動砲塔與電腦找得到的車：活著、沒開隱形。
// 電腦瞄準、自動發射與追蹤彈會挑的目標：沒人的車不挑；敵人跳車的駕駛不算敵車，也不挑（原作追蹤彈只找車）。
export const targetable = car => car.hp > 0 && !car.removed && !car.empty && !(car.foot && car.team === 1) && !deviceOn(car, 'stealth');

// 做出行為、能開火的武器。
export const usableWeapon = item => item != null && !item.broken && WEAPONS[item.key]?.ready === true && WEAPONS[item.key].type !== 'special';

// 把背包裡的 item 換進 slot，身上會不會一件能用的武器都不剩（兩格對調不會）。作弊背包不受這條限制。
export function disarms(slots, item, slot) {
  if (usableWeapon(item) || slots.some(entry => entry?.id === item.id)) return false;
  return usableWeapon(slots[slot]) && slots.filter(usableWeapon).length === 1;
}

// 這台車開局的 6 件裝備（槽 1～6）。原作配置裡沒有任何能用的武器時，第一件朝前小型武器暫時換成 30mm 火神砲
// （standsFor 記下原本是什麼）；那台車的任何一件武器做出行為後，就自動回到原作配置。
export function defaultLoadout(car) {
  const loadout = CARS[car].loadout.split(' ').map(entry => {
    const [key, mount] = entry.split(':');
    return { key, mount: mount ?? mountsFor(key)[0] };
  });
  if (!loadout.some(usableWeapon)) {
    const stand = loadout.find(item => item.mount === 'front');
    Object.assign(stand, { standsFor: stand.key, key: 'vulcan' });
  }
  return loadout;
}

// 每件能用的武器都有自動發射開關；開啟時彈藥無限（用電池的裝備照樣耗電）。
export function canAutoFire(item, tuning = TUNING) {
  return usableWeapon(item) && tuning.weapons[item.key] !== undefined;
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
  traveler: { name: '神秘人', symbol: '◇' }, normal: { name: '普通戰', symbol: '×' }, shop: { name: '商店', symbol: '◈' },
  elite: { name: '菁英戰', symbol: '✦' }, treasure: { name: '寶箱', symbol: '▣' },
  boss: { name: 'BOSS', symbol: '▲' },
};

export const GIFTS = [
  { name: '兩組補給', desc: '看兩組三選一獎勵，從中拿一件。' },
  { name: '有代價的交易', desc: '三件高等設備選一件，並獲得隨機詛咒。' },
  { name: '神秘設備', desc: '隨機獲得一件高等設備。' },
  { name: '加固車身', desc: '最大生命增加 20。' },
  { name: '改裝起始武器', desc: '升級目前裝備的一件武器。' },
  { name: '內線消息', desc: '得知 BOSS 情報，並獲得一個 BOSS 戰祝福。' },
  { name: '折抵零件', desc: '三件低等設備選一件。' },
];

// 舊成長系統的神秘人援助（GIFTS 的索引）。停用時神秘人改成直接給三件裝備選一，用不到這份清單。
export const GIFT_POOL = LEGACY_GROWTH ? GIFTS.map((_, index) => index) : [];

// 改造的六個項目，range 是等級 1 到 5 的意思。
export const UPGRADE_SLOTS = [
  { id: 'front', name: '前裝甲', range: '弱 ⟷ 強' }, { id: 'rear', name: '後裝甲', range: '弱 ⟷ 強' },
  { id: 'engine', name: '引擎', range: '扭力型 ⟷ 高馬力型' }, { id: 'tires', name: '輪胎', range: '低抓地 ⟷ 高抓地' },
  { id: 'suspension', name: '懸吊', range: '量產型 ⟷ 手工' }, { id: 'battery', name: '電池', range: '充電慢 ⟷ 充電快' },
];
export const defaultUpgrades = () => Object.fromEntries(UPGRADE_SLOTS.map(({ id }) => [id, 3]));
// 這台車能改的項目。
export const upgradeSlots = (car, tuning = TUNING) => UPGRADE_SLOTS.filter(({ id }) => tuning.cars[car].upgrades?.[id]);
// 從 from 級換到 to 級要付的錢；負數是退錢。
export const upgradeCost = (slot, from, to, tuning = TUNING) => {
  const prices = tuning.economy.upgradePrices[slot];
  return (prices?.[to - 1] ?? 0) - (prices?.[from - 1] ?? 0);
};

// 這台車改造後的車種數值（都是等級 3 時就是數值表裡那一份）。改造表裡是原作各級的值，只取它和等級 3 的差加上去，
// 金手指改了車種數值時各級跟著平移。推進力（thrust）例外：改造表是引擎與輪胎的係數，照原作相乘後除以 256 取整，
// 再依這個值和等級 3 的比例縮放車種數值。
export function carSpec(tuning, car, levels) {
  const base = tuning.cars[car];
  const changed = upgradeSlots(car, tuning).filter(({ id }) => (levels?.[id] ?? 3) !== 3);
  if (!changed.length) return base;
  const spec = structuredClone(base);
  const apply = (target, table, level) => {
    for (const [key, value] of Object.entries(table)) {
      if (!Array.isArray(value)) apply(target?.[key], value, level);
      else if (key !== 'thrust' && Number.isFinite(value[level - 1]) && Number.isFinite(value[2]) && Number.isFinite(target?.[key])) {
        target[key] += value[level - 1] - value[2];
      }
    }
  };
  for (const { id } of changed) apply(spec, base.upgrades[id], levels[id]);
  const factors = upgradeSlots(car, tuning).filter(({ id }) => base.upgrades[id].thrust).map(({ id }) => [base.upgrades[id].thrust, levels?.[id] ?? 3]);
  if (factors.length) {
    const product = at => Math.floor(factors.reduce((total, [table, level]) => total * table[at(level)], 1) / 256 ** (factors.length - 1));
    const now = product(level => level - 1);
    const was = product(() => 2);
    if (Number.isFinite(now) && was > 0) spec.thrust = Math.floor(base.thrust * now / was);
  }
  return spec;
}

export const SHOP_SIZE = 8;
export const SHOP_FLOORS = [4, 7, 10, 13];

export const sellPrice = (key, tuning = TUNING) => Math.floor(tuning.weapons[key].price * tuning.economy.sellFraction);
// 能不能賣掉身上或背包的 item：開局裝備不能賣；裝備槽裡最後一把能開火的武器也不能。
export const canSell = (slots, item) => !item.starter &&
  !(usableWeapon(item) && slots.some(entry => entry?.id === item.id) && slots.filter(usableWeapon).length === 1);

// 6 個槽任意放，朝前朝後由每件裝備自己決定；名稱只用來對應按鍵。
export const SLOTS = ['槽 1', '槽 2', '槽 3', '槽 4', '槽 5', '槽 6'];
export const PISTOL = { key: 'pistol', name: '手槍', desc: '人物裝備。步行時使用，彈藥無限。' };
export const PISTOL_BUTTON = 1; // 步行時沿用武器槽 1 的按鍵。
// rotateLeft／rotateRight 只有全方向車在鍵盤模式用（轉車頭）。
export const DEFAULT_KEYS = {
  keys: {
    forward: 'KeyW', left: 'KeyA', reverse: 'KeyS', right: 'KeyD', rotateLeft: 'KeyQ', rotateRight: 'KeyE', board: 'KeyR', repair: 'KeyT',
    slots: ['Numpad4', 'Numpad5', 'Numpad6', 'Numpad1', 'Numpad2', 'Numpad3'],
  },
  mouse: { slots: ['KeyQ', 'KeyW', 'KeyE', 'KeyA', 'KeyS', 'KeyD'], board: 'KeyR', repair: 'KeyT' },
};
// 後來才加的操作，舊設定裡沒有。
const ADDED_ACTIONS = ['rotateLeft', 'rotateRight', 'board', 'repair'];
// 舊設定已經用掉預設鍵時，依序改用這些還沒用到的鍵。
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
  for (const action of ['forward', 'left', 'reverse', 'right', ...ADDED_ACTIONS]) {
    if (validKey(stored.keys?.keys?.[action])) config.keys.keys[action] = stored.keys.keys[action];
  }
  for (const action of ['board', 'repair']) if (validKey(stored.keys?.mouse?.[action])) config.keys.mouse[action] = stored.keys.mouse[action];
  // 舊設定沒有轉車頭、下車的鍵：用預設鍵，被別的動作佔用時換一個沒用到的，原本設定的按鍵不動。
  for (const mode of ['keys', 'mouse']) {
    const bound = config.keys[mode];
    const missing = ADDED_ACTIONS.filter(action => action in DEFAULT_KEYS[mode] && !validKey(stored.keys?.[mode]?.[action]));
    const used = new Set([...bound.slots, ...Object.entries(bound).filter(([action]) => action !== 'slots' && !missing.includes(action)).map(([, code]) => code)]);
    for (const action of missing) {
      bound[action] = [DEFAULT_KEYS[mode][action], ...SPARE_KEYS].find(code => !used.has(code));
      used.add(bound[action]);
    }
  }
  return config;
}

// 舊版個人設定的車（dart／axle／ram）已移除，一律換成越野車；起始武器與起始格改成各車的預設裝備，讀進來直接丟掉。
// 名字、顏色、自動發射偏好照舊。
export function profileFrom(stored, fallbackName = '無名車手') {
  const source = stored !== null && typeof stored === 'object' ? stored : {};
  const profile = {
    name: typeof source.name === 'string' && source.name.trim() ? Array.from(source.name.trim()).slice(0, 16).join('') : fallbackName,
    car: Object.hasOwn(CARS, source.car) ? source.car : Object.keys(CARS)[0],
  };
  if (typeof source.auto === 'boolean') profile.auto = source.auto;
  if (typeof source.color === 'string') profile.color = source.color;
  return profile;
}

// 一次修 tenths 成要多少；不是整數成時（缺的血量比選的少）在價目表兩點之間按比例算，修得多的永遠不會比較便宜。
function repairPrice(tenths, prices) {
  const at = count => count <= 0 ? 0 : prices[Math.min(count, prices.length) - 1] ?? 0;
  const whole = Math.floor(tenths);
  return at(whole) + (at(whole + 1) - at(whole)) * (tenths - whole);
}

// 這台車可以選的修理：一次修 steps 成血量，缺的不到那麼多就是修滿（full），只收缺的部分。滿血時沒有選項。
// 把駕駛治滿的價錢：滿血的缺口按比例收，沒受傷是 0。
export const healCost = (hp, maxHp, price) => Math.ceil(price * Math.max(0, maxHp - hp) / maxHp - 1e-9) || 0;

export function repairOptions(hp, maxHp, prices) {
  const missing = Math.max(0, maxHp - hp) * 10 / maxHp;
  return Array.from({ length: Math.ceil(missing - 1e-9) }, (_, index) => {
    const steps = index + 1;
    const full = steps >= missing - 1e-9;
    return {
      steps, full, cost: Math.ceil(repairPrice(Math.min(steps, missing), prices) - 1e-9),
      hp: full ? maxHp : Math.min(maxHp, hp + Math.ceil(maxHp * steps / 10)),
    };
  });
}

export const pick = (items, random = Math.random) => items[Math.floor(random() * items.length)];
export const clamp = (number, min, max) => Math.max(min, Math.min(max, number));

export function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
export function sample(items, count, random = Math.random) {
  const available = [...items];
  return Array.from({ length: Math.min(count, available.length) }, () => available.splice(Math.floor(random() * available.length), 1)[0]);
}

export function makeRoute(random = Math.random) {
  const fixed = { 1: 'traveler', 8: 'treasure', 14: 'elite', 15: 'boss', ...Object.fromEntries(SHOP_FLOORS.map(floor => [floor, 'shop'])) };
  const layers = Array.from({ length: 15 }, (_, index) => {
    const floor = index + 1;
    if (fixed[floor]) return [{ id: floor + '-0', floor, lane: 1, type: fixed[floor], links: [] }];
    const types = sample([floor > 2 ? 'elite' : 'normal', 'normal', 'normal'], 3, random);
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
