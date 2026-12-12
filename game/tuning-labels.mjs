// 金手指網頁用的中文名稱：數值表的鍵名 → 畫面上顯示的文字。沒登記到的鍵照樣顯示英文代號。
// 在數值表加新欄位時，在這裡補一行（測試會檢查目前的欄位都有中文名稱）。
import { CARS, WEAPONS, defaultTuning } from './catalog.mjs';

// cars.<車>.<這裡的鍵>：每台車共用。
const CAR_FIELDS = {
  hp: '血量上限', front: '朝前容量（格）', rear: '朝後容量（格）', main: '主砲尺寸上限（1＝S、2＝M、3＝L、4＝T）', weight: '車體重量',
  'armor.front': '前裝甲', 'armor.rear': '後裝甲',
  'hit.size': '碰撞區大小係數', 'hit.scale': '碰撞區縮放係數',
  'hit.frontRadius': '前碰撞圓半徑', 'hit.rearRadius': '後碰撞圓半徑',
  'hit.frontOffset': '前碰撞圓位置（負值偏車頭）', 'hit.rearOffset': '後碰撞圓位置（負值偏車頭）',
  // 履帶、氣墊、全方向車才有。
  'hit.pivot': '轉動中心（碰撞圓位置先扣掉它）', thrust: '推力（任何方向）', 'grip.pull': '行進方向追車頭的力（÷重量）',
  maxSpeed: '前進極速', reverseSpeed: '倒車極速', accel: '前進加速力', reverseAccel: '倒車加速力',
  brake: '煞車力', coast: '放開油門的減速力', topTaperRange: '接近極速的緩加速範圍', topTaperFactor: '緩加速倍率',
  'steer.amount': '轉向量', 'steer.low': '打滑速度以下的轉向速度', 'steer.high': '超過打滑速度的轉向速度',
  'steer.throttle': '前進時的轉向與抓地倍率', 'steer.reverse': '倒車時的轉向與抓地倍率', 'steer.minSpeed': '最低可轉向速度',
  'grip.base': '抓地力（每步追車頭幾度）', 'grip.lossSpeed': '開始打滑的速度', 'grip.lossStep': '每超過多少速度抓地少 1 度',
  'grip.wall': '撞牆時行進方向轉回幾度',
  'terrain.drive': '各地形的驅動與抓地倍率（256＝100%）',
  'terrain.decel': '各地形的滑行減速與煞車倍率（256＝100%）',
  'terrain.speed': '各地形的前進與倒車極速倍率（256＝100%）',
  refSpeed: '撞擊與擊退的基準速度', ramPower: '衝撞力', charge: '電池每步充電量（靜止時）',
  // 車身本身是武器的車（壓路機）才有。
  'body.lowSpeed': '車身傷人的最低速度', 'body.lowDamage': '車身攻擊力（第一段）',
  'body.highSpeed': '車身第二段的速度', 'body.highDamage': '車身攻擊力（第二段）',
  'body.hitStop': '車身命中停頓（步）', 'body.invuln': '車身命中後無敵（步）',
  'body.knockSteps': '車身擊退持續（步）', 'body.knockForce': '車身擊退力',
};

// weapons.<武器>.<這裡的鍵>：每把武器共用。
const WEAPON_FIELDS = {
  gestureSteps: '聽到喇叭後駕駛停下做動作的步數',
  size: '佔用格數／主砲尺寸', weight: '重量', price: '商店價格', damage: '攻擊力', cooldown: '冷卻時間（步，60 步＝1 秒）', ammo: '彈藥量',
  speed: '彈速（每秒距離）', flight: '直飛距離（之後畫成落下）', range: '射程', shotRadius: '子彈半徑', color: '子彈顏色',
  mode: '射擊方式（auto＝按住連發）', hitStop: '命中停頓（步）', invuln: '命中後無敵（步）', knockSteps: '擊退持續（步）', knockForce: '擊退力',
  burst: '連發數', burstInterval: '連發之間隔幾步', pellets: '一次射幾顆', spread: '左右散開幾度', muzzle: '砲口在車前的距離（原作單位）',
  blast: '爆炸等級（small／medium／large／huge）', blastSteps: '爆風有效步數（蓋掉爆炸等級的值）',
  form: '武器形式', cost: '每次發射耗電', drain: '伸出或開著時每步耗電', tapAhead: '連點可提早幾步', pierce: '貫穿（true＝穿過車輛）', single: '場上只能有一發',
  reach: '伸出長度', gap: '左右兩片離車身中心的距離', extendSteps: '伸到底要幾步', anchor: '吸引點在車前的距離', pullRadius: '吸引範圍半徑', pullForce: '吸引力',
  emptyCooldown: '沒電收起後要等幾步', decay: '每步速度倍率', minSpeed: '最低彈速', life: '存在步數',
  slowSteps: '減速持續步數', slowRandom: '減速步數的亂數上限', slowFactor: '減速時的極速倍率', turn: '追蹤時每次最多轉幾度', stopSteps: '換位前停住幾步',
  accel: '每步增加的彈速', topSpeed: '最高彈速', turnEvery: '每幾步轉一次', cone: '鎖定範圍（左右各幾度）',
  split: '母彈飛幾步後分裂', spreadAngles: '子彈頭展開角度', childSpeed: '子彈頭初速', childLife: '子彈頭飛行步數',
  height: '射出高度', rise: '往上的初速', gravity: '重力', delay: '落地後幾步爆炸', bigRadius: '第一次爆炸半徑', ringRadius: '後續爆炸半徑',
  rings: '後續爆炸三圈的距離', ringGap: '後續爆炸間隔（步）', carries: '空中放出的子彈（chute／bird）', climb: '升到頂要幾步', apex: '最高高度',
  dropSpeed: '放出子彈的初速', decel: '每步減少的彈速', fall: '每步下降高度', fallRandom: '下降高度的亂數上限', scatter: '散開步數',
  orbit: '繞圈每步幾度', diveGap: '俯衝間隔（步）', diveReach: '俯衝鎖定距離',
  place: '放到場上後的行為', launch: '出手位置離車身中心的距離', drag: '飛行中每步速度倍率', blastScale: '爆炸半徑倍率', limit: '每格場上最多幾個',
  fuse: '幾步後爆炸', burn: '燃燒步數', burnTime: '地上的火持續步數', radius: '火團半徑', tip: '火舌第二段再往前多遠',
  interval: '每幾步留一團火', patches: '一共幾團火', patchLife: '每團火持續步數',
  creep: '地雷移動速度（每秒距離）', wait: '落地後幾步開始走', turnSteps: '每幾步換方向', sight: '追敵距離', capacity: '吸收多少傷害後引爆',
  settle: '落地幾步後成為油漬', spin: '打滑持續步數', rate: '打方向時每步多轉幾度', rateStep: '打滑角度每步減少', rateMin: '打滑角度下限',
  free: '沒打方向時每步亂晃幾度', cloud: '煙幕最大半徑', grow: '長到最大要幾步', fade: '消散步數',
  boost: '衝刺速度', duration: '衝刺持續步數', flash: '擋下後幾步內不再扣電', bounceDelay: '彈回後幾步內打不到車', rotate: '開著時每步車頭轉幾度（負的向左）',
  hole: '落地後展開黑洞（true）', hold: '黑洞維持步數', shrink: '黑洞縮掉要幾步', pullCap: '吸車力量上限', suction: '子彈與地雷每步被吸多遠',
  hitRadius: '黑洞攻擊半徑', holeDamage: '黑洞攻擊力', holeStop: '黑洞命中停頓（步）', holeKnockSteps: '黑洞擊退持續（步）', holeKnockForce: '黑洞擊退力',
};

// blasts.<等級>.<這裡的鍵>
const BLAST_FIELDS = {
  damage: '攻擊力', radius: '爆風半徑', steps: '直接打中時爆風有效步數', groundSteps: '落地或撞牆時爆風有效步數',
  hitStop: '命中停頓（步）', invuln: '命中後無敵（步）', knockSteps: '擊退持續（步）', knockForce: '擊退力',
};
const BLAST_NAMES = { small: { name: '0 級爆炸' }, medium: { name: '1 級爆炸' }, large: { name: '2 級爆炸' }, huge: { name: '3 級爆炸' } };

// 其他欄位用完整路徑。
const OTHER_FIELDS = {
  'battle.cannon.threshold': '主砲受損的最低扣血量', 'battle.cannon.delay': '主砲脫落倒數（步）',
  'battle.cannon.hpStep': '血量差每步減少量', 'battle.cannon.bonusUnit': '主砲受損加成的血量級距',
  'battle.cannon.maxBonus': '第二次抽選的最高加成', 'battle.cannon.rolls': '每次抽選的總份數',
  ...Object.fromEntries(Object.entries(CARS).map(([id, car]) => ['battle.cannon.chances.' + id, car.name + '兩次抽選的中選份數'])),
  'economy.cannonRepairPrice': '修復一門主砲的費用',
  'enemy.color': '敵車顏色', 'enemy.fireAngle': '開火角度（度）', 'enemy.turretFireAngle': '戰車砲塔開火角度（度）', 'enemy.chargeDistance': '對準時超過這距離就衝過去',
  'battle.burnDamage': '燃燒每步扣血', 'battle.dropRange': '自動放置的距離', 'battle.dropAngle': '自動放置的角度（左右各幾度）',
  'battle.turretTurn': '戰車砲塔每步轉幾度', 'battle.turretReturn': '沒有敵人時砲塔每步轉回幾度',
  'enemy.keepDistance': '超過這距離就靠近', 'enemy.fireRange': '最遠開火距離', 'enemy.firstShot': '開場首次開火延遲（秒）',
  'enemy.turnSlowAngle': '要轉超過幾度時放慢', 'enemy.turnSlowThrottle': '大角度轉向時的油門',
  'battle.batteryStart': '開場電量', 'battle.batteryMax': '電池上限',
  'battle.startDelay': '開戰前等待（秒）', 'battle.shieldDamageFactor': '護罩中受傷倍率', 'battle.reviveRadius': '救援距離',
  'battle.reviveSeconds': '救援所需時間（秒）', 'battle.reviveHpFraction': '救起後血量比例', 'battle.reviveShield': '救起後護罩時間（秒）',
  'battle.driverHp': '駕駛血量', 'battle.driverSpeed': '步行速度（÷256 ＝ 每步幾點）', 'battle.driverRadius': '駕駛碰撞圓半徑',
  'battle.pistol.damage': '手槍攻擊力', 'battle.pistol.cooldown': '手槍冷卻（步）', 'battle.pistol.speed': '手槍彈速（每秒距離）',
  'battle.pistol.range': '手槍射程', 'battle.pistol.shotRadius': '手槍子彈半徑', 'economy.pistolPrice': '手槍售價',
  'battle.boardReach': '離車身多近可以上車', 'battle.ejectSteps': '跳車後在空中幾步', 'battle.runOverDamage': '車撞到步行駕駛扣的血', 'battle.fieldRepairSeconds': '戰鬥中把車從 0 修滿要幾秒',
  'battle.wallSlowdown': '撞牆後保留的速度比例', 'battle.ramStopDivisor': '撞車停頓除數（越大停越短）',
  'battle.enemyCountFloors': '敵車多一台的樓層', 'battle.enemyCountElite': '菁英戰多幾台敵車',
  'battle.enemyCountPerExtraPlayer': '每多一位玩家多幾台敵車', 'battle.cpuLevelFloors': '電腦每幾層升一級（最高 8 級）', 'battle.bossHpMultiplier': 'BOSS 血量倍數',
  'battle.bossHpPerExtraPlayer': '每多一位玩家 BOSS 血量再加幾倍', 'battle.practiceRefillSeconds': '練習場補彈時間（秒）',
  'drops.intervalSteps': '輪替間隔（步）', 'drops.playerSlots': '輪替席位數', 'drops.deliverySteps': '預告後投放延遲（步）', 'drops.chance': '不限時發放機率',
  'drops.lifeSteps': '投放到消失的步數', 'drops.blinkSteps': '消失前閃爍步數', 'drops.maxPerKind': '電池及彈藥各自的場上上限',
  'drops.height': '空投初始高度', 'drops.fallSteps': '空投落地步數', 'drops.obstacleHeight': '障礙物掉落高度', 'drops.obstacleFallSteps': '障礙物掉落到地面的步數',
  'drops.batteryAmount': '電池補充量', 'drops.batteryRadius': '電池拾取半徑', 'drops.ammoRadii': '小、中、大彈藥的拾取半徑',
  'drops.ammoFractions': '小、中、大彈藥的補充比例', 'drops.ammoThresholds': '小、中彈藥的累計機率', 'drops.obstacleChances': '障礙物三種掉落代號的機率',
  'drops.scoreUnit': '補給判定的血量與電量單位', 'drops.scoreJitter': '補給判定的亂數幅度',
  ...Object.fromEntries(Object.entries(CARS).map(([id, car]) => ['drops.vehicleBias.' + id, car.name + '的補給修正'])),
  'economy.normalReward': '普通戰每人拿的錢', 'economy.eliteReward': '菁英戰每人拿的錢', 'economy.treasureMoney': '寶箱每人拿的錢',
  'economy.sellFraction': '裝備賣回拿原價幾成（0.5＝半價）',
  'economy.upgradePrices.front': '前裝甲 1～5 級價位（換級收差額）', 'economy.upgradePrices.rear': '後裝甲 1～5 級價位',
  'economy.upgradePrices.engine': '引擎 1～5 級價位', 'economy.upgradePrices.tires': '輪胎 1～5 級價位',
  'economy.upgradePrices.suspension': '懸吊 1～5 級價位', 'economy.upgradePrices.battery': '電池 1～5 級價位',
  'economy.repairPrices': '一次修 10%～100% 血量的價錢（依序 10 個）', 'economy.healPrice': '駕駛治滿的價錢（按缺血比例收）', 'economy.fieldRepairPrice': '戰鬥中修車每 10% 血量的價錢',
};

const GROUPS = {
  cannon: '主砲脫落', chances: '各車抽選機率',
  cars: '車', weapons: '武器', armor: '裝甲', hit: '碰撞區', steer: '轉向', grip: '抓地與甩尾', body: '車身攻擊', terrain: '地形',
  blasts: '爆炸', obstacles: '障礙物', drops: '掉落道具', vehicleBias: '車種的電池傾向',
  enemy: '電腦敵車', battle: '戰鬥規則', economy: '金錢、商店與修車', upgrades: '改造', upgradePrices: '改造價位',
  front: '前裝甲', rear: '後裝甲', engine: '引擎', tires: '輪胎', suspension: '懸吊', battery: '電池', pistol: '手槍',
};
const OBSTACLE_RULES = defaultTuning().obstacles;
const OBSTACLE_FIELDS = {
  name: '名稱', radius: '碰撞半徑', hp: '血量', damagedHp: '切換破損外觀的血量', blast: '爆炸等級',
  fireRadius: '火堆半徑', burn: '燃燒步數', hitStop: '受擊停頓步數', invuln: '無敵步數', knockSteps: '擊退步數', knockForce: '擊退力',
  delay: '首次爆炸前的步數', ringGap: '連鎖爆炸間隔步數', rings: '各圈的爆炸距離', centerScale: '中央爆風半徑倍率',
  hits: '擊倒所需次數', shakeSteps: '搖晃步數', blinkSteps: '閃爍步數', fireSteps: '著火外觀步數',
  minSize: '引爆的殘骸大小', hitDivisor: '傷害換算縮小量的除數', burnLoss: '燃燒時每步縮小量',
};
const NAMED = { cars: CARS, weapons: WEAPONS, blasts: BLAST_NAMES, obstacles: OBSTACLE_RULES };
const own = (table, key) => Object.hasOwn(table, key) ? table[key] : undefined;

export function fieldLabel(path) {
  const [section] = path;
  const shared = { cars: CAR_FIELDS, weapons: WEAPON_FIELDS, blasts: BLAST_FIELDS, obstacles: OBSTACLE_FIELDS }[section] ?? null;
  // cars.<車>.upgrades.<項目>.<欄位>：各級數值，名稱沿用車的欄位。
  if (section === 'cars' && path[2] === 'upgrades') {
    const field = path.slice(4).join('.');
    const name = field === 'thrust' ? '推進力係數（引擎×輪胎）' : field === 'weight' ? '加減的重量' : own(CAR_FIELDS, field);
    return name ? name + '（1～5 級）' : path.at(-1);
  }
  const label = shared ? own(shared, path.slice(2).join('.')) : own(OTHER_FIELDS, path.join('.'));
  return label ?? path.at(-1);
}

// 分組標題；車與武器那一層用遊戲裡的名稱。
export function groupLabel(path) {
  if (!path.length) return '（最上層）';
  return path.map((key, depth) => (depth === 1 && NAMED[path[0]] ? own(NAMED[path[0]], key)?.name : own(GROUPS, key)) ?? key).join(' › ');
}
