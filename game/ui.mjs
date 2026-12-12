import {
  BLESSINGS, CARS, COLORS, DEFAULT_MESSAGES, GEAR, GIFTS, LEGACY_GROWTH,
  MAIN_SIZES, MAX_WEAPON_LEVEL, MOUNT_LABELS, NODES, PISTOL, SLOTS, WEAPONS, canAutoFire, canCarry, canSell, defaultTuning, healCost, loadTotals, repairOptions, sellPrice,
  usableWeapon, weaponModifiers, weaponStats, carSpec, upgradeCost, upgradeSlots,
} from './catalog.mjs';
import { arenaById } from './arena.mjs';
import { CAMERA_LABELS, CAMERA_MODES, canvasFit, canvasToClient, pilotOf, worldToCanvas } from './camera.mjs';
import { icon } from './icons.mjs';

// 畫面上的數字讀「目前生效的數值表」（金手指可能調過；隊員用房主送來的）。沒傳的話用預設值。
const DEFAULTS = defaultTuning();

export const $ = (selector, root = document) => root.querySelector(selector);
export const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const btn = (action, label, classes = '', attributes = '') =>
  `<button type="button" class="${classes}" data-act="${action}" ${attributes}>${label}</button>`;

const disabled = value => value ? ' disabled' : '';
// 邀請碼一律用這顆按鈕呈現，點一下就複製（data-act="copy"）。
export const inviteCode = code => `<button type="button" class="invite-code" data-act="copy" title="點擊複製">${escape(code)}</button>`;
const dot = color => `<span class="dot" style="--dot:${color}"></span>`;
export const keyLabel = code => code?.replace(/^Key/, '').replace(/^Numpad/, 'Num ').replace(/^Digit/, '').replace('Arrow', '') || '—';

function arena() {
  return '<div class="arena-wrap"><canvas id="arena" class="arena" width="920" height="540" tabindex="0" aria-label="戰車戰場"></canvas><div id="countdown" class="countdown" hidden><strong></strong></div></div>';
}
function panel(title, body, css = '', aside = '') {
  return `<section class="panel ${css}"><div class="panel-title"><h2>${title}</h2>${aside}</div>${body}</section>`;
}

function chat(state) {
  return `<section class="chat"><h3>聊天室</h3><div class="chat-log" aria-live="polite">${state.messages.map(message =>
    `<p><strong style="color:${message.color}">${escape(message.from)}</strong> ${escape(message.text)}</p>`).join('')}</div>
    <form class="chat-form" id="chat-form"><input id="chat-input" maxlength="120" autocomplete="off" placeholder="輸入訊息" aria-label="聊天室訊息"><button type="submit">送出</button></form></section>`;
}

function crewList(state) {
  return `<div class="player-list">${state.players.map((player, index) => `<div class="player-row">${dot(player.color)}
    <strong style="color:${player.color}">${escape(player.name)}${index === 0 ? ' ♜' : ''}</strong>
    <small>${!player.connected ? '離線' : player.ready ? '準備' : '未準備'}</small></div>`).join('')}</div>`;
}

function carSection(p, locks, tuning) {
  const car = { ...CARS[p.car], ...tuning.cars[p.car] };
  const weight = car.weight + p.slots.reduce((total, item) => total + (item ? tuning.weapons[item.key].weight : 0), 0);
  const stat = (label, value, max) => `<div class="stat"><label>${label}</label><div class="track" aria-hidden="true"><span style="width:${Math.min(100, value / max * 100)}%"></span></div><output>${value}</output></div>`;
  return panel('戰車選擇', `<div class="panel-body">
    <div class="vehicle-art"><div class="vehicle-name"><strong>${car.name}</strong><small>${car.spec}</small></div>
    <canvas id="vehicle-drawing" width="216" height="150" aria-hidden="true"></canvas></div>
    <div class="car-list">${Object.entries(CARS).map(([key, car]) => btn('car', `${car.name}<small>${car.role}</small>`, key === p.car ? 'active' : '', `data-key="${key}"${disabled(locks)}`)).join('')}</div>
    <div class="stats">${stat('生命', car.hp, 32768)}${stat('極速', car.maxSpeed, 1536)}${stat('前裝甲', car.armor.front, 600)}${stat('後裝甲', car.armor.rear, 600)}${stat('重量', weight, 620)}</div>
    </div>`, 'vehicle-panel', '<span>車身性能</span>');
}

function autoToggle(item, locked = false) {
  if (!canAutoFire(item)) return '';
  const on = item.auto === true;
  return btn('auto-fire', '自動', 'auto-toggle', `data-id="${item.id}" aria-pressed="${on}" aria-label="自動開火" title="自動開火：${on ? '開' : '關'}"${disabled(locked)}`);
}

// 前後各用了多少容量，以及主砲能裝到多大。
function loadCounts(p, tuning) {
  const totals = loadTotals(p.slots, tuning);
  const car = tuning.cars[p.car];
  return `<div class="load-counts"><span>朝前 ${totals.front}/${car.front}</span><span>朝後 ${totals.rear}/${car.rear}</span><span>主砲上限 ${MAIN_SIZES[car.main] ?? car.main}</span></div>`;
}

const weaponName = item => WEAPONS[item.key].name + (item.level > 1 ? ' ＋' + (item.level - 1) : '') + (item.broken ? '（已脫落）' : '');

// 小型武器可以切換朝前朝後，其他裝備的掛載方式固定，只顯示標籤。
function mountTag(item, locked) {
  const label = MOUNT_LABELS[item.mount];
  if (WEAPONS[item.key].type !== 'small') return `<span class="mount-tag mount-fixed">${label}</span>`;
  const next = item.mount === 'rear' ? 'front' : 'rear';
  return btn('mount', label, 'mount-tag mount-toggle', `data-id="${item.id}" data-mount="${next}" aria-label="${weaponName(item)}目前${label}，改成${MOUNT_LABELS[next]}" title="點一下改成${MOUNT_LABELS[next]}"${disabled(locked)}`);
}

// 大廳的裝備格只能看（掛載方式與自動開火在下面各自的鈕切換）；路線圖與戰鬥中是按鈕，用來換位。
function slotButtons(p, keys, phase, selected, tuning = DEFAULTS) {
  const locked = phase === 'lobby' ? p.ready : phase !== 'map';
  return loadCounts(p, tuning) + `<div class="slots">${p.slots.map((item, index) => {
    const title = `<small>${SLOTS[index]} <kbd>${keyLabel(keys[index])}</kbd></small>`;
    if (!item) {
      return '<div class="slot-cell">' + btn('run-slot', title + '<strong>空位</strong>', 'slot slot-empty', `data-index="${index}"${disabled(phase !== 'map')}`) + '</div>';
    }
    const ready = WEAPONS[item.key].ready;
    const body = title + `<strong>${weaponName(item)}</strong>` + (ready ? '' : '<small class="slot-note">不可用</small>') +
      (item.standsFor ? `<small class="slot-note">暫代 ${WEAPONS[item.standsFor].name}</small>` : '');
    const classes = 'slot' + (ready ? '' : ' slot-unready') + (item.id === selected ? ' active' : '');
    const tip = weaponTip('weapon', item.id);
    const cell = phase === 'lobby' ? `<div class="${classes}" tabindex="0" data-index="${index}" ${tip}>${body}</div>` :
      btn('run-slot', body, classes, `data-index="${index}" ${tip} ${phase === 'map' ? 'draggable="true"' : ''}${disabled(phase !== 'map')}`);
    // 路線圖以外（大廳已準備、戰鬥中）不能改配裝；自動開火在戰鬥中仍可切換（由 HUD 提供）。
    return `<div class="slot-cell">${cell}<div class="slot-tools">${mountTag(item, locked)}${autoToggle(item, locked)}</div></div>`;
  }).join('')}${personalSlot(p, phase)}</div>`;
}

function personalSlot(player, phase) {
  const equipped = player.pistol === 'equipped';
  const label = equipped ? icon(PISTOL.key) + PISTOL.name : '空位';
  const action = phase === 'map' && player.pistol ? btn('equip-pistol', equipped ? '卸下手槍' : '裝上手槍', 'ghost', `data-equipped="${!equipped}"`) : '';
  return `<div class="slot-cell"><div class="slot${equipped ? '' : ' slot-empty'}"><small>人物裝備</small><strong>${label}</strong></div>${action}</div>`;
}

function loadSection(p, keys, tuning) {
  const allOn = p.auto !== false;
  return panel('預設裝備', `<div class="panel-body">
    <div class="slot-heading"><h3>裝備槽</h3>${btn('auto-all', '全部自動開火：' + (allOn ? '開' : '關'), 'auto-all', `aria-pressed="${allOn}"${disabled(p.ready)}`)}</div>
    ${slotButtons(p, keys, 'lobby', null, tuning)}
    <p class="hint">開局帶這台車的原作裝備。特殊裝備不佔容量、沒有自動開火：護盾、隱形等按住才開，衝刺與喇叭按一下。</p>
    </div>`, 'load-panel', '<span>隨車種更換</span>');
}

function roomSection(state, room, ui) {
  const p = state.self;
  if (!room) return panel('進入攻塔', `<div class="panel-body">
      ${btn('solo', '單人開始遊戲　→', 'primary', disabled(ui.connecting))}
      <hr class="rule">
      <div class="subgrid"><label for="room-size">房間人數</label><select id="room-size"><option value="2"${ui.roomSize === 2 ? ' selected' : ''}>2 人</option><option value="3"${ui.roomSize === 3 ? ' selected' : ''}>3 人</option><option value="4"${ui.roomSize === 4 ? ' selected' : ''}>4 人</option></select></div>
      ${btn('host', ui.connecting ? '正在連線…' : '建立房間', '', disabled(ui.connecting))}
      <form id="join-form" class="join-row"><input id="invite-code" type="text" minlength="6" maxlength="6" pattern="[A-Za-z0-9]{6}" autocomplete="off" placeholder="6 碼邀請碼" aria-label="邀請碼" value="${escape(ui.inviteEntry)}" required>
      <button type="submit"${disabled(ui.connecting)}>加入房間</button></form>
    </div>`, 'room-panel', '<span>1–4 人合作</span>');
  const remaining = state.capacity - state.players.length;
  return panel('合作房間', `<div class="panel-body">
    <div class="invite">${inviteCode(room)}${btn('copy', '複製', 'ghost')}</div>
    <div class="color-row" aria-label="玩家顏色">${COLORS.map(([label, color]) => {
      const taken = state.players.some(player => player.id !== p.id && player.color === color);
      return btn('color', taken ? '⊘' : color === p.color ? '✓' : '', 'color-button' + (color === p.color ? ' active' : ''), `data-color="${color}" style="--dot:${color}" aria-label="${label}" title="${label}"${disabled(taken || p.ready)}`);
    }).join('')}</div>
    <div class="hint">${remaining > 0 ? '等待 ' + remaining + ' 位玩家加入。' : '全員準備後，3 秒後開始。'}</div>
    ${btn('ready', p.ready ? '已準備' : '準備開始', 'primary', disabled(p.ready))}
    ${btn('leave', '退出房間', 'ghost')}
    </div>`, 'room-panel', `<span>${state.players.length} / ${state.capacity}</span>`);
}

export function lobby(state, room, ui) {
  const p = state.self;
  const keys = ui.config.keys[ui.config.mode].slots;
  const tuning = ui.tuning ?? DEFAULTS;
  return `<section class="heading lobby-heading">
      <div><h1>廢鐵戰鬥車</h1>
      <div class="ident"><label for="pilot-name">遊戲 ID</label><input id="pilot-name" maxlength="16" autocomplete="off" value="${escape(p.name)}"${disabled(p.ready)}></div>
      ${room ? crewList(state) : ''}</div>
    </section>
    <div class="lobby-grid">${carSection(p, p.ready, tuning)}${loadSection(p, keys, tuning)}${roomSection(state, room, ui)}
    ${panel('即時試車場', `<div class="practice-layout${room ? ' has-chat' : ''}">${arena()}${room ? chat(state) : ''}</div>
      <div class="practice-meta"><span>◎ 兩座標靶可重生</span><span>${controlHint(ui.config, p.car)}</span></div>`,
      'practice-panel', '<span>操作測試</span>')}
    </div>`;
}

// 鍵盤模式的全方向車：移動鍵是畫面上的上下左右，另外有轉車頭的鍵。滑鼠模式每種車都一樣。
function controlHint(config, car) {
  const mode = config.mode;
  const keys = config.keys[mode];
  const board = `　下車／上車 <kbd>${keyLabel(keys.board)}</kbd>　步行時按住 <kbd>${keyLabel(keys.repair)}</kbd> 修車`;
  if (mode !== 'keys') return `游標轉向　左鍵前進　右鍵倒車　鍵盤發射武器${board}`;
  const move = `移動 <kbd>${keyLabel(keys.forward)} ${keyLabel(keys.left)} ${keyLabel(keys.reverse)} ${keyLabel(keys.right)}</kbd>`;
  const turn = CARS[car]?.move === 'omni' ? `（畫面方向）　車頭 <kbd>${keyLabel(keys.rotateLeft)} ${keyLabel(keys.rotateRight)}</kbd>` : '';
  return `${move}${turn}　武器 <kbd>${keyLabel(keys.slots[0])}–${keyLabel(keys.slots[5])}</kbd>${board}`;
}

function runSide(state, room, { config, selected }, tuning) {
  const p = state.self;
  const allowed = state.phase === 'map';
  const car = state.phase === 'battle' ? state.battle?.cars.find(entity => entity.id === p.id) : null;
  const slot = p.slots.findIndex(item => item?.id === selected);
  const last = usableWeapon(p.slots[slot]) && p.slots.filter(usableWeapon).length <= 1;
  const picked = slot >= 0 ? p.slots[slot] : p.bag.find(item => item.id === selected);
  const equipped = panel('裝備區', `<div class="panel-body">
    ${slotButtons(p, config.keys[config.mode].slots, state.phase, selected, tuning)}
    ${upgradeSummary(p, tuning)}
    ${allowed ? '<p class="hint">先選裝備再選裝備槽，也可以拖放。選起來的裝備可以賣掉。</p>' : ''}
    ${allowed && slot >= 0 ? btn('unequip', '收進背包', 'ghost', `data-index="${slot}"${disabled(last)}`) : ''}
    </div>`);
  const bag = panel('背包', `<div class="panel-body">${bagGrid(p, allowed, selected)}${allowed && picked ? sellRow(state, picked, tuning) : ''}</div>`);
  const status = panel('戰車狀態', `<div id="crew-hp" class="panel-body">${healthPanel(state, car, tuning)}</div>`);
  const talk = room && state.phase !== 'map' ? `<section class="panel side-chat">${chat(state)}</section>` : '';
  return '<aside class="run-side">' + (state.phase === 'battle' ? status : garage(state, tuning) + equipped + bag + talk) + '</aside>';
}

const money = value => `${value.toLocaleString('zh-TW')} 元`;

// 改過的項目列在裝備區下面（都是等級 3 時不顯示）。
function upgradeSummary(p, tuning) {
  const changed = upgradeSlots(p.car, tuning).filter(({ id }) => p.upgrades[id] !== 3);
  return changed.length ? `<p class="hint upgrade-summary">改造　${changed.map(({ id, name }) => `${name} ${p.upgrades[id]} 級`).join('・')}</p>` : '';
}

// 一件裝備的賣出鈕；不能賣的寫明原因。
function sellRow(state, item, tuning) {
  const p = state.self;
  const name = WEAPONS[item.key].name;
  if (item.starter) return `<p class="hint">${name}是開局裝備，不能賣。</p>`;
  const blocked = !canSell(p.slots, item);
  return btn('sell', `賣掉${name}　${money(sellPrice(item.key, tuning))}`, 'ghost sell-button', `data-id="${item.id}"${disabled(blocked || state.paused)}`) +
    (blocked ? '<p class="hint">這是身上最後一把能開火的武器。</p>' : '');
}

// 改造表裡的欄位在畫面上的名字。
const STAT_NAMES = {
  'armor.front': '前裝甲', 'armor.rear': '後裝甲', weight: '重量', charge: '充電', maxSpeed: '極速', reverseSpeed: '倒車極速',
  accel: '加速', reverseAccel: '倒車加速', coast: '滑行減速', thrust: '推進力', 'steer.amount': '轉向量', 'steer.high': '高速轉向',
  'steer.low': '低速轉向', 'steer.throttle': '踩油門時抓地', 'steer.reverse': '倒車時抓地', 'grip.base': '抓地力',
  'grip.lossSpeed': '打滑速度', 'grip.pull': '追車頭的力',
};
// 每一列平常顯示哪幾個數字（那台車沒有的略過）。
const ROW_STATS = {
  front: ['armor.front'], rear: ['armor.rear'], engine: ['maxSpeed', 'accel', 'thrust'], tires: ['grip.base', 'grip.lossSpeed', 'thrust'],
  suspension: ['steer.amount'], battery: ['charge'],
};
const statAt = (spec, path) => path.split('.').reduce((value, key) => value?.[key], spec);
const leafPaths = (table, prefix = '') => Object.entries(table).flatMap(([key, value]) =>
  Array.isArray(value) ? [prefix + key] : leafPaths(value, prefix + key + '.'));
const trim = value => Math.round(value * 100) / 100;

// 商店的改造：六個項目各 1～5 級，按鈕上寫換過去要付（或退回）多少，游標停上去看數值怎麼變。
function upgradeRows(state, tuning) {
  const p = state.self;
  const now = carSpec(tuning, p.car, p.upgrades);
  const weight = now.weight + p.slots.reduce((total, item) => total + (item && !item.broken ? tuning.weapons[item.key].weight : 0), 0);
  const rows = upgradeSlots(p.car, tuning).map(({ id, name, range }) => {
    const level = p.upgrades[id];
    const paths = leafPaths(tuning.cars[p.car].upgrades[id]);
    // 全方向車的引擎和輪胎列各只列自己會改到的欄位。
    const shown = ROW_STATS[id].filter(path => paths.includes(path))
      .map(path => `${path.startsWith('armor.') ? '裝甲' : STAT_NAMES[path]} ${trim(statAt(now, path))}`).join('・');
    const buttons = [1, 2, 3, 4, 5].map(target => {
      const cost = upgradeCost(id, level, target, tuning);
      const after = carSpec(tuning, p.car, { ...p.upgrades, [id]: target });
      const changes = paths.filter(path => statAt(after, path) !== statAt(now, path))
        .map(path => `${STAT_NAMES[path] ?? path} ${trim(statAt(now, path))}→${trim(statAt(after, path))}`).join('、');
      const price = target === level ? '目前' : cost > 0 ? cost.toLocaleString('zh-TW') : cost < 0 ? '退 ' + (-cost).toLocaleString('zh-TW') : '免費';
      return btn('upgrade', `<b>${target}</b><small>${price}</small>`, 'upgrade-option' + (target === level ? ' active' : ''),
        `data-slot="${id}" data-level="${target}" aria-label="${name}改成 ${target} 級，${price}" title="${changes}"${disabled(target === level || cost > p.money || state.paused)}`);
    }).join('');
    return `<div class="upgrade-row"><div><strong>${name}</strong><small>${range}</small><small class="upgrade-now">${shown}</small></div>
      <div class="upgrade-options">${buttons}</div></div>`;
  }).join('');
  return `<h3 class="shop-title">改造<small>車重 ${trim(weight)}　裝甲和電池越高越重</small></h3>${rows}`;
}

// 商店：自己的 8 件商品、改造，加上可以賣掉的裝備。
function shopContent(state, tuning) {
  const p = state.self;
  const goods = p.shop.map(({ id, key, sold }) => {
    const { price } = tuning.weapons[key];
    const item = WEAPONS[key];
    return choice('buy', item.name, item.desc, `data-index="${id}" data-tooltip="weapon-offer" data-weapon="${key}" aria-describedby="item-tooltip"`,
      sold ? '已買走' : `${money(price)} · ${item.grade}`, sold || price > p.money || state.paused);
  }).join('');
  const pistolPrice = Math.max(0, tuning.economy.pistolPrice);
  const pistol = choice('buy-pistol', icon(PISTOL.key) + PISTOL.name, PISTOL.desc, '',
    p.pistol ? '已取得' : money(pistolPrice), Boolean(p.pistol || p.money < pistolPrice || state.paused));
  const sellable = [...p.slots.filter(Boolean).map(item => [item, '裝備中']), ...p.bag.map(item => [item, '背包'])]
    .filter(([item]) => !item.starter)
    .map(([item, where]) => `<div class="sell-row"><span>${WEAPONS[item.key].name}<small>${where}</small></span>
      ${btn('sell', '賣 ' + money(sellPrice(item.key, tuning)), 'ghost', `data-id="${item.id}"${disabled(state.paused || !canSell(p.slots, item))}`)}</div>`).join('');
  return `<p>你有 ${money(p.money)}。買到的車用裝備放進背包，手槍直接裝到人物裝備槽。</p><div class="choice-grid">${goods}${pistol}</div>
    ${upgradeRows(state, tuning)}
    <h3 class="shop-title">賣掉裝備</h3>${sellable || '<p class="hint">沒有可以賣的裝備（開局裝備不能賣）。</p>'}
    ${btn('leave-shop', '離開商店　→', 'primary shop-leave', disabled(state.paused))}`;
}

// 錢包與修車：每個人的血量；在大地圖可以花自己的錢修自己或隊友的車，一次選要修幾成。
function garage(state, tuning) {
  const self = state.self;
  const locked = state.phase !== 'map' || state.paused;
  const cannonCost = Math.max(0, tuning.economy.cannonRepairPrice);
  const rows = state.players.filter(player => player.connected).map(player => {
    const cannons = (player.brokenCannons ?? []).map(({ id, key }) =>
      btn('repair-cannon', `修復主砲 · ${WEAPONS[key].name}　<small>${money(cannonCost)}</small>`, 'repair-option',
        `data-id="${player.id}" data-cannon="${id}"${disabled(locked || cannonCost > self.money)}`)).join('');
    const options = repairOptions(player.hp, player.maxHp, tuning.economy.repairPrices).map(({ steps, full, cost }) =>
      btn('repair', `<b>${full ? '修滿' : '+' + steps * 10 + '%'}</b><small>${cost.toLocaleString('zh-TW')}</small>`, 'repair-option',
        `data-id="${player.id}" data-steps="${steps}" aria-label="幫 ${escape(player.name)} ${full ? '修滿' : '修 ' + steps * 10 + '%'}，${money(cost)}"${disabled(locked || cost > self.money)}`)).join('');
    return `<div class="repair-row">${hpCard(player.name, player.color, player.hp, player.maxHp, player.hp <= 0 ? '廢車' : '')}
      ${options ? `<div class="repair-options">${options}</div>` : ''}${cannons}${healRow(state, player, locked, tuning)}</div>`;
  }).join('');
  const wreck = self.hp <= 0 ? '<p class="hint">你的車是廢車，不修的話下一場只能從步行開始。</p>' : '';
  return panel('錢包與修車', `<div class="panel-body">${rows}<p class="hint">一次修越多越便宜。</p>${wreck}</div>`, 'garage-panel', `<span>${money(self.money)}</span>`);
}

// 受過傷的駕駛：血量與治療鈕。
function healRow(state, player, locked, tuning) {
  const maxHp = tuning.battle.driverHp;
  const cost = healCost(player.driverHp ?? maxHp, maxHp, tuning.economy.healPrice);
  if (!cost) return '';
  return hpCard(`${player.name}（駕駛）`, player.color, player.driverHp, maxHp, '') +
    btn('heal', `治療駕駛　<small>${money(cost)}</small>`, 'repair-option', `data-id="${player.id}"${disabled(locked || cost > state.self.money)}`);
}

// 背包是 3 欄的格子：依取得順序排，總格數補到 3 的倍數，至少一排。
// 格子裡只放圖示（沒有原作圖的放名稱開頭兩個字），名稱、掛載、發數都在 tooltip。
function bagGrid(p, allowed, selected) {
  const lock = allowed ? '' : ' aria-disabled="true"';
  const cells = p.bag.map(item => {
    const name = weaponName(item);
    const badge = item.broken ? '損壞' : item.level > 1 ? '＋' + (item.level - 1) : '';
    return btn('bag-item', icon(item.key, WEAPONS[item.key].name) + (badge ? `<small class="bag-badge">${badge}</small>` : ''),
      'bag-cell' + (item.id === selected ? ' active' : ''), `aria-label="${name}" ${weaponTip('weapon', item.id)}${allowed ? ' draggable="true"' : lock}`);
  });
  while (cells.length < Math.max(3, Math.ceil(cells.length / 3) * 3)) cells.push('<span class="bag-cell bag-empty" aria-hidden="true"></span>');
  return `<div class="bag-grid" aria-label="背包格">${cells.join('')}</div>`;
}

function gearStrip(gear) {
  if (!LEGACY_GROWTH || !gear.length) return '';
  const counts = new Map();
  for (const key of gear) counts.set(key, (counts.get(key) ?? 0) + 1);
  return `<div class="equipment-strip" aria-label="設備"><span>設備</span>
    ${[...counts].map(([key, count]) => {
      const item = GEAR[key];
      return `<span class="gear-chip${item.rarity === '高等' ? ' gear-high' : ''}" tabindex="0" aria-label="${item.name} ×${count}"
        aria-describedby="item-tooltip" data-tooltip="gear" data-key="${key}"><b aria-hidden="true">${item.icon}</b>
        ${count > 1 ? '<small>×' + count + '</small>' : ''}</span>`;
    }).join('')}</div>`;
}

function weaponTip(type, id) {
  return `data-tooltip="${type}" data-item="${id}" aria-describedby="item-tooltip"`;
}

export function healthPanel(state, own, tuning = DEFAULTS) {
  if (state.phase !== 'battle') return hpCard(state.self.name, state.self.color, own?.hp ?? state.self.hp, own?.maxHp ?? tuning.cars[state.self.car].hp + state.self.bonusHp, '');
  const cars = state.battle?.cars ?? [];
  // 每位玩家：自己那台車、正開著的別人的車，和駕駛。
  return state.players.filter(player => player.connected).map(player => {
    const home = cars.find(car => car.id === player.id);
    if (!home) return hpCard(player.name, player.color, player.hp, player.maxHp, player.hp <= 0 ? '廢車' : '');
    const driving = cars.find(car => car !== home && pilotOf(car) === player.id);
    return hpCard(player.name, player.color, home.hp, home.maxHp, home.hp <= 0 ? '廢車' : '') +
      (driving ? hpCard(`${player.name}（開著${CARS[driving.kind].name}）`, player.color, driving.hp, driving.maxHp, '') : '') +
      driverCard(state, player, driving ?? home, tuning);
  }).join('');
}
// 駕駛的血量：下車了、或受過傷才列出來。car 是他沒下車時坐著的那台。
function driverCard(state, player, car, tuning) {
  const driver = state.battle.drivers?.find(entry => entry.owner === player.id);
  const maxHp = tuning.battle.driverHp;
  const hp = driver ? driver.hp : car.driverHp ?? maxHp;
  if (!driver && hp >= maxHp) return '';
  const numbers = `${Math.ceil(hp)} / ${maxHp}`;
  const status = !driver ? numbers : hp > 0 ? `步行　${numbers}` : `倒地　救援 ${Math.floor(driver.revive * 100)}%`;
  return hpCard(`${player.name}（駕駛）`, player.color, hp, maxHp, status);
}
function hpCard(name, color, hp, maxHp, status) {
  return `<div class="crew-hp"><div class="subgrid"><strong style="color:${color}">${escape(name)}</strong><small>${status || Math.ceil(hp) + ' / ' + maxHp}</small></div>
  <div class="track"><span style="width:${Math.max(0, Math.min(100, hp / maxHp * 100))}%;background:${color}"></span></div></div>`;
}

export function nodePoint(node) {
  return { x: (48 + (node.floor - 1) * 92) / 1380, y: [.29, .53, .77][node.lane] };
}

function mapScreen(state, ui) {
  const nodes = state.route.flat().map(node => {
    const point = nodePoint(node);
    const info = NODES[node.type];
    const enabled = state.current.links.includes(node.id);
    const current = state.current.id === node.id;
    const selected = state.players.filter(player => state.votes[player.id] === node.id);
    return btn('node', `<b>${info.symbol}</b><small>${info.name}</small>${selected.length ? '<span class="checks">' + selected.map(player => `<span title="${escape(player.name)}" style="color:${player.color}">✓</span>`).join('') + '</span>' : ''}`,
      'route-node ' + node.type + (enabled ? ' available' : current ? ' current' : node.floor < state.layer ? ' occupied' : ''),
      `data-id="${node.id}" style="left:${point.x * 100}%;top:${point.y * 100}%" aria-label="第 ${node.floor} 層 ${info.name}"${enabled ? ' aria-pressed="' + (state.votes[state.self.id] === node.id) + '"' : ''}${disabled(!enabled || state.paused)}`);
  }).join('');
  return panel('攻塔路線', `<div class="route-toolbar">
      <span class="hint">${state.capacity > 1 ? '全員選擇同一節點才會前進。再點一次可撤票。' : '選擇相連的下一個節點。'}　拖曳查看路線</span>
      <div class="button-row">${btn('brush', '畫筆', ui.eraser ? '' : 'active')}${btn('eraser', '橡皮擦', ui.eraser ? 'active' : '')}${btn('clear-marks', '清除我的標記', 'ghost')}</div>
    </div>
    ${state.notice ? `<p class="route-wait hint">${escape(state.notice)}</p>` : ''}
    ${state.waitingForChoices ? '<p class="route-wait hint">等待 ' + state.players.filter(player => player.connected && !player.done).map(player => escape(player.name)).join('、') + ' 完成選擇。你可以先配裝或選路。</p>' : ''}
    <div class="route-surface"><div id="route-viewport" class="route-viewport"><div id="route-board" class="route-board">
    <canvas id="route-lines" class="route-lines" width="1380" height="372"></canvas>
    ${state.route.map(layer => `<span class="floor-mark" style="left:${nodePoint(layer[0]).x * 100}%">${String(layer[0].floor).padStart(2, '0')}</span>`).join('')}
    ${nodes}<canvas id="marks" class="marks" width="1380" height="372"></canvas></div></div><div class="cursor-layer" aria-hidden="true"></div></div>
    <div class="node-legend">${Object.values(NODES).map(info => `<span>${info.symbol} ${info.name}</span>`).join('')}</div>
    ${state.boss ? '<div class="route-intel">' + bossIntel(state) + '</div>' : ''}`,
    '', '<span>第一大關 · 15 層</span>') +
    (state.players.filter(player => player.connected).every(player => player.hp <= 0) ? '<p class="hint">隊上沒有能上場的車，先修一台才能開戰。</p>' : '');
}

function mapPractice(state, room, ui) {
  return panel('試車場', `<div class="practice-layout${room ? ' has-chat' : ''}">${arena()}${room ? chat(state) : ''}</div>
    <div class="practice-meta"><span>◆ 使用目前配裝　試射不消耗彈藥</span><span>${controlHint(ui.config, state.self.car)}</span></div>`,
  'practice-panel', `<span>${state.capacity > 1 ? '同在路線圖的隊友共用' : '操作測試'}</span>`);
}

function choice(action, name, text, attribute, label = '', unavailable = false) {
  return btn(action, `${label ? '<span class="choice-tag">' + label + '</span>' : ''}<strong>${name}</strong><small>${text}</small>`, 'choice', attribute + disabled(unavailable));
}
function rewardChoice(key, action, attribute, label, lock) {
  if (key === PISTOL.key) return choice(action, icon(key) + PISTOL.name, PISTOL.desc, attribute, label || '人物裝備', lock);
  const item = WEAPONS[key] || GEAR[key];
  const tooltip = Object.hasOwn(WEAPONS, key) ? ` data-tooltip="weapon-offer" data-weapon="${key}" aria-describedby="item-tooltip"` :
    Object.hasOwn(GEAR, key) ? ` data-tooltip="gear" data-key="${key}" aria-describedby="item-tooltip"` : '';
  return choice(action, item.name, item.desc, attribute + tooltip, label || item.rarity || item.grade, lock);
}

function bossIntel(state) {
  return state.boss ? `<div class="intel"><strong>▲ ${state.boss.name}</strong><p>${state.boss.desc}</p>
  ${LEGACY_GROWTH && state.self.blessing ? '<p>你的祝福　' + BLESSINGS[state.self.blessing].name + ' · ' + BLESSINGS[state.self.blessing].desc + '</p>' : ''}</div>` : '';
}
function selection(state, tuning) {
  const p = state.self;
  let title = '';
  let content = '';
  if (state.phase === 'shop') {
    title = '商店';
    content = shopContent(state, tuning);
  }
  if (state.phase === 'traveler') {
    title = '神秘人的援助';
    content = '<p>「我需要你們幫助我打倒這裡可惡的統治者，我可以給你們一些援助。」</p>';
    if (!LEGACY_GROWTH) {
      content += '<p>三件裝備選一件，放進背包。</p><div class="choice-grid">' + p.options.map(key =>
        rewardChoice(key, 'gift', `data-key="${key}"`, '', false)).join('') + '</div>';
    } else if (!p.pendingGift) content += '<div class="choice-grid">' + p.options.map(index => {
      const weapon = p.slots.find(Boolean);
      const upgrade = index === 4 && weapon ? weaponTip('upgrade', weapon.id) : '';
      return choice('gift', GIFTS[index].name, GIFTS[index].desc, `data-index="${index}" ${upgrade}`, '旅人援助');
    }).join('') + '</div>';
    if (p.pendingGift === 'item') content += p.giftGroups.map((group, gi) => `<div class="gift-group"><h3>${p.giftGroups.length > 1 ? '第 ' + (gi + 1) + ' 組' : '選一件設備'}</h3>
      <div class="choice-grid">${group.map((key, idx) => rewardChoice(key, 'gift-item', `data-group="${gi}" data-index="${idx}"`, '', false)).join('')}</div></div>`).join('');
  }
  if (state.phase === 'treasure') {
    title = '共用寶箱';
    content = `<p>每人拿到 ${money(tuning.economy.treasureMoney)}，再各選一件，先選先得。</p><div class="choice-grid">${state.treasures.map(treasure => {
      const taken = state.players.find(player => player.id === treasure.claimant);
      const hasPistol = treasure.key === PISTOL.key && Boolean(p.pistol);
      // 寶箱是大家共用的，可能開出別人的車才裝得上的東西。
      const label = treasure.claimant ? (taken ? '已由 ' + escape(taken.name) + ' 取得' : '已領取') :
        hasPistol ? '已有手槍' : Object.hasOwn(WEAPONS, treasure.key) && !canCarry(p.car, treasure.key, tuning) ? '你的車裝不上' : '';
      return rewardChoice(treasure.key, 'treasure', `data-index="${treasure.id}"`, label, Boolean(treasure.claimant || hasPistol || state.paused));
    }).join('')}</div>`;
  }
  if (state.phase === 'reward') {
    const elite = state.current.type === 'elite';
    title = elite ? '菁英戰獎勵' : '戰鬥獎勵';
    content = `<p>每人拿到 ${money(elite ? tuning.economy.eliteReward : tuning.economy.normalReward)}，再選一項戰利品。</p><div class="choice-grid">` + p.options.map(key =>
      rewardChoice(key, 'reward', `data-key="${key}"`, '', false)).join('') + '</div>';
  }
  return panel(title, `<div id="selection-board" class="selection-content">${content}</div>
    ${state.phase === 'treasure' ? '<div class="cursor-layer" aria-hidden="true"></div>' : ''}`, 'selection-panel');
}

function battleScreen(state, config) {
  const arenaName = arenaById(state.battle?.arena).name;
  const title = state.current.type === 'boss' ? state.boss?.name || 'BOSS' : arenaName + ' · ' + NODES[state.current.type].name;
  return panel(title, `${arena()}<div id="battle-hud" class="battle-hud"></div>
  <div class="practice-meta"><span>${controlHint(config, state.self.car)}</span><span>${state.capacity > 1 ? '下車走到倒地的隊友身邊救援' : '擊敗場上的敵車'}</span></div>`, 'battle-panel');
}

// 用電池的裝備每次發射或每一步耗多少電；不用電的是 undefined。
const powerCost = (key, tuning) => tuning.weapons[key].cost ?? tuning.weapons[key].drain;

export function battleHUD(state, keys, tuning = DEFAULTS, boardKey = 'KeyR', repairKey = 'KeyT') {
  const driver = state.battle?.drivers?.find(entry => entry.owner === state.self.id);
  if (driver) {
    if (driver.hp <= 0) return '<p class="hint">駕駛倒地了，等隊友下車走過來救援。</p>';
    if (driver.gesturing) return '<p class="hint">駕駛聽到喇叭聲，暫時停下腳步。</p>';
    const fixing = driver.repairing && state.battle.cars.find(car => car.id === driver.repairing);
    const walking = driver.pistol ? `步行中　按住 <kbd>${keyLabel(keys[0])}</kbd> 射擊（手槍 · 無限彈藥）` : '步行中';
    const doing = fixing ? `維修中：車身 ${Math.floor(fixing.hp / fixing.maxHp * 100)}%　${walking}` : walking;
    return `<p class="hint">${doing}。貼著沒人的車按 <kbd>${keyLabel(boardKey)}</kbd> 上車；貼著車按住 <kbd>${keyLabel(repairKey)}</kbd> 修車（每 10% ${money(tuning.economy.fieldRepairPrice)}）。錢包 ${money(state.self.money)}</p>`;
  }
  const own = state.battle?.cars.find(car => pilotOf(car) === state.self.id);
  if (!own) return '';
  const status = gun => {
    if (!WEAPONS[gun.key].ready) return '不可用';
    if (!usableWeapon(gun)) return deviceStatus(gun, tuning.weapons[gun.key], own.battery);
    if (gun.followUp) return gun.followUp === 'dive' ? '再按俯衝' : '再按引爆';
    const wait = gun.cd > 0 ? '　等候 ' + (gun.cd / 60).toFixed(1) + 's' : '　就緒';
    const cost = powerCost(gun.key, tuning);
    if (cost) return own.battery < cost ? '電量不足' : '用電' + wait;
    // 自動發射中不耗彈。
    return (gun.ammo === null || gun.auto === true ? '∞' : gun.ammo) + wait;
  };
  const { batteryMax } = tuning.battle;
  const powered = own.guns.some(gun => gun && WEAPONS[gun.key].ready && powerCost(gun.key, tuning));
  const battery = powered ? `<div class="battery">電池<meter max="${batteryMax}" value="${own.battery}"></meter><span>${own.battery} / ${batteryMax}</span></div>` : '';
  return battery + own.guns.map((gun, index) => `<div class="slot-cell"><div class="slot${gun ? WEAPONS[gun.key].ready ? gun.active ? ' slot-on' : '' : ' slot-unready' : ' slot-empty'}"${gun ? ' tabindex="0" ' + weaponTip('battle-weapon', gun.id) : ''}>
    <small><kbd>${keyLabel(keys[index])}</kbd> ${gun ? MOUNT_LABELS[gun.mount] : SLOTS[index]}</small>
    <strong>${gun ? WEAPONS[gun.key].name : '—'}</strong>
    ${gun ? `<small>${status(gun)}</small>` : ''}
    </div>${autoToggle(gun, state.paused)}</div>`).join('');
}

export function campaign(state, room, ui) {
  const tuning = ui.tuning ?? DEFAULTS;
  if (state.phase === 'end') {
    const win = state.outcome === 'win';
    return `<div class="end-screen panel"><div class="panel-body"><p class="eyebrow">第一大關 · 第 ${state.layer} 層</p>
      <h2>${win ? '第一大關通關' : '攻塔結束'}</h2><p class="muted">${win ? '已擊敗' + (state.boss?.name || ' BOSS') + '。' : '隊伍在第 ' + state.layer + ' 層倒下。'}</p>
      ${btn('return', '返回車庫', 'primary')}</div></div>${room ? '<section class="panel end-chat">' + chat(state) + '</section>' : ''}`;
  }
  const contents = state.phase === 'map' ? mapScreen(state, ui) + mapPractice(state, room, ui) : state.phase === 'battle' ? battleScreen(state, ui.config) : selection(state, tuning);
  return `<div class="heading run-heading"><div><p class="eyebrow">第一大關</p><h1>廢鐵塔</h1>${gearStrip(state.self.gear)}</div>
    <div class="run-status"><strong>${String(state.layer).padStart(2, '0')} / 15</strong><span>${room ? '合作 ' + room : '單人攻塔'}</span></div></div>
    <div class="run-grid"><div class="run-main">${contents}</div>${runSide(state, room, ui, tuning)}</div>`;
}

const statNumber = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 2 });

// 裝備佔多少：小型武器佔容量、主砲看尺寸、特殊裝備只佔裝備槽。
const sizeText = (key, tuning) => {
  const { size } = tuning.weapons[key];
  return WEAPONS[key].type === 'main' ? `主砲 ${MAIN_SIZES[size] ?? size} 級` : WEAPONS[key].type === 'special' ? '不佔容量' : `佔 ${size} 格`;
};

function weaponRows(item, modifiers, tuning) {
  const spec = tuning.weapons[item.key];
  const rows = [...LEGACY_GROWTH ? [['等級', String(item.level)]] : [], ['空間', sizeText(item.key, tuning)], ['重量', String(spec.weight)]];
  if (!WEAPONS[item.key].ready) {
    rows.push(['彈藥', spec.ammo !== undefined ? spec.ammo + ' 發' : WEAPONS[item.key].battery ? '用電池' : '—']);
    rows.push(['狀態', '不可用（還沒做出行為）']);
    return rows;
  }
  if (WEAPONS[item.key].type === 'special') return rows.concat(deviceRows(spec, tuning));
  const { damage, cooldown } = weaponStats(item, modifiers, tuning);
  // 牽引光束與換位雷射不傷人。
  if (spec.damage) rows.push(['攻擊力', statNumber.format(damage)]);
  if (spec.burn) rows.push(['燃燒', `${statNumber.format(spec.burn / 60)} 秒，每秒扣 ${statNumber.format(tuning.battle.burnDamage * 60)}（不看裝甲）`]);
  rows.push(['冷卻時間', statNumber.format((cooldown || 0) / 60) + ' 秒']);
  const cost = powerCost(item.key, tuning);
  if (cost) {
    rows.push(['耗電', (spec.drain ? '每步 ' : '每次 ') + statNumber.format(cost) + '（電池上限 ' + statNumber.format(tuning.battle.batteryMax) + '）']);
  } else rows.push(['彈藥', item.ammo === null || item.auto === true ? '無限（自動發射中）' : item.ammo + ' / ' + spec.ammo + ' 發']);
  return rows;
}

// 特殊裝備的說明列：耗電與多久能再用。
function deviceRows(spec, tuning) {
  const max = '（電池上限 ' + statNumber.format(tuning.battle.batteryMax) + '）';
  const seconds = steps => statNumber.format(steps / 60) + ' 秒';
  if (spec.form === 'horn') return [['耗電', '不耗電']];
  if (spec.form === 'dash') return [['耗電', '每次 ' + statNumber.format(spec.cost) + max], ['持續', seconds(spec.duration)]];
  const rows = [['耗電', '開著時每秒 ' + statNumber.format(spec.drain * 60) + max]];
  if (spec.cooldown || spec.emptyCooldown) rows.push(['再啟動', `放開後 ${seconds(spec.cooldown)}、電池用完 ${seconds(spec.emptyCooldown)}`]);
  return rows;
}

// 特殊裝備在戰鬥面板的狀態。
function deviceStatus(gun, spec, battery) {
  if (spec.form === 'horn') return '按一下';
  if (spec.form === 'dash') return gun.cd > 0 ? '衝刺中' : battery < spec.cost ? '電量不足' : '按一下衝刺';
  if (gun.active) return '開啟中';
  if (gun.cd > 0) return '等候 ' + (gun.cd / 60).toFixed(1) + 's';
  return battery < spec.drain ? '電量不足' : '按住開啟';
}

export function itemTooltip(state, target, tuning = DEFAULTS) {
  const { tooltip, item, key, weapon } = target.dataset;
  if (tooltip === 'gear') {
    const gear = LEGACY_GROWTH ? GEAR[key] : null;
    return gear ? `<strong>${gear.name}</strong><p>${gear.desc}</p>` : '';
  }
  const id = Number(item);
  let selected;
  if (tooltip === 'battle-weapon') {
    selected = state.battle?.cars.find(car => pilotOf(car) === state.self.id)?.guns.find(gun => gun?.id === id);
  } else if (tooltip === 'weapon-offer' && Object.hasOwn(WEAPONS, weapon)) {
    selected = { key: weapon, level: 1, ammo: tuning.weapons[weapon].ammo ?? null };
  } else {
    selected = [...state.self.slots, ...state.self.bag].find(gun => gun?.id === id);
  }
  if (!selected) return '';

  const spec = WEAPONS[selected.key];
  const modifiers = weaponModifiers(state.self, state.phase === 'battle' && state.current?.type === 'boss');
  const current = weaponRows(selected, modifiers, tuning);
  const stand = selected.standsFor ? `<p>暫代原作預設的「${WEAPONS[selected.standsFor].name}」，那台車的武器做出來就換回去。</p>` : '';
  const heading = `<strong>${spec.name}</strong><p>${spec.desc}</p>` + stand;
  if (!LEGACY_GROWTH || tooltip !== 'upgrade' || selected.level >= MAX_WEAPON_LEVEL) {
    return heading + '<dl>' + current.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join('') + '</dl>';
  }

  const next = weaponRows({ ...selected, level: selected.level + 1 }, modifiers, tuning);
  return heading + `<table class="upgrade-compare"><thead><tr><th scope="col">項目</th><th scope="col">升級前</th><th scope="col">升級後</th></tr></thead>
    <tbody>${current.map(([name, value], index) => {
      const after = next[index][1];
      return `<tr><th scope="row">${name}</th><td>${value}</td><td${after !== value ? ' class="improved"' : ''}>${after}</td></tr>`;
    }).join('')}</tbody></table>`;
}

export function renderRoute(state, draft = null) {
  const lines = $('#route-lines');
  if (!lines) return;
  const context = lines.getContext('2d');
  const lookup = new Map(state.route.flat().map(node => [node.id, node]));
  const { width, height } = lines;
  context.clearRect(0, 0, width, height);
  for (const node of lookup.values()) for (const id of node.links) {
    const a = nodePoint(node);
    const b = nodePoint(lookup.get(id));
    const start = a.x * width;
    const end = b.x * width;
    context.strokeStyle = node.id === state.current.id ? '#b8cc7d' : '#798477';
    context.globalAlpha = node.id === state.current.id ? .9 : .5;
    context.lineWidth = node.id === state.current.id ? 3 : 1.75;
    context.beginPath();
    context.moveTo(start, a.y * height);
    context.bezierCurveTo(start + 28, a.y * height, end - 28, b.y * height, end, b.y * height);
    context.stroke();
  }
  const marks = $('#marks');
  const overlay = marks.getContext('2d');
  overlay.clearRect(0, 0, width, height);
  for (const mark of draft ? [...state.marks, draft] : state.marks) {
    overlay.strokeStyle = mark.color;
    overlay.lineWidth = 2.7;
    overlay.lineCap = 'round';
    overlay.globalAlpha = .87;
    overlay.beginPath();
    mark.points.forEach(([x, y], index) => {
      if (index) overlay.lineTo(x * width, y * height);
      else overlay.moveTo(x * width, y * height);
    });
    overlay.stroke();
  }
}

export function projectRouteCursor(x, y, width, height) {
  if (x >= 0 && x <= width && y >= 0 && y <= height) return { x, y, angle: -135, edge: false };
  const centerX = width / 2;
  const centerY = height / 2;
  const dx = x - centerX;
  const dy = y - centerY;
  const inset = Math.min(13, centerX, centerY);
  const scale = Math.min(
    dx ? (centerX - inset) / Math.abs(dx) : Infinity,
    dy ? (centerY - inset) / Math.abs(dy) : Infinity,
  );
  return { x: centerX + dx * scale, y: centerY + dy * scale, angle: Math.atan2(dy, dx) * 180 / Math.PI, edge: true };
}

export function cursorBoard(phase) {
  if (phase === 'map') return $('#route-board');
  if (phase === 'treasure') return $('.selection-panel');
  return $('#app');
}

// 戰鬥中別人的游標以場地世界座標（除以場地邊長，0–1）傳來，在這裡經過自己的鏡頭放回畫面；不在畫面內就不畫。
export function battleCursorPoint(cursor, worldSize, view, canvasBox, canvas, layerBox) {
  const onCanvas = worldToCanvas(view, { x: cursor.x * worldSize, y: cursor.y * worldSize });
  if (onCanvas.x < 0 || onCanvas.y < 0 || onCanvas.x > canvas.width || onCanvas.y > canvas.height) return null;
  const client = canvasToClient(canvasFit(canvasBox, canvas), onCanvas);
  return { x: client.x - layerBox.left, y: client.y - layerBox.top, angle: -135, edge: false };
}

export function renderCursors(state, view = null) {
  const layer = $('.cursor-layer');
  if (!layer) return;
  const canvas = state.phase === 'battle' && view ? $('#arena') : null;
  const viewport = $('#route-viewport');
  const board = $('#route-board');
  if (viewport) {
    layer.style.width = viewport.clientWidth + 'px';
    layer.style.height = viewport.clientHeight + 'px';
  }
  layer.innerHTML = state.players.filter(player => player.id !== state.self.id && player.connected && state.cursor[player.id]?.surface === state.phase)
    .map(player => {
      const cursor = state.cursor[player.id];
      if (canvas) {
        const arena = arenaById(state.battle?.arena);
        const spot = battleCursorPoint(cursor, arena.size, view, canvas.getBoundingClientRect(), canvas, layer.getBoundingClientRect());
        return spot ? `<div class="remote-cursor" style="left:${spot.x}px;top:${spot.y}px;--dot:${player.color};--cursor-angle:${spot.angle}deg"><i class="cursor-shape" aria-hidden="true"></i><span>${escape(player.name)}</span></div>` : '';
      }
      const point = viewport ? projectRouteCursor(cursor.x * board.clientWidth - viewport.scrollLeft,
        cursor.y * board.clientHeight - viewport.scrollTop, viewport.clientWidth, viewport.clientHeight) :
        { x: cursor.x * layer.clientWidth, y: cursor.y * layer.clientHeight, angle: -135, edge: false };
      const right = point.edge && point.x > viewport.clientWidth / 2;
      return `<div class="remote-cursor${point.edge ? ' cursor-edge' : ''}${right ? ' cursor-edge-right' : ''}" style="left:${point.x}px;top:${point.y}px;--dot:${player.color};--cursor-angle:${point.angle}deg"><i class="cursor-shape" aria-hidden="true"></i><span>${escape(player.name)}</span></div>`;
    }).join('');
}

const moveActions = [['forward', '前進'], ['left', '左轉'], ['reverse', '倒車'], ['right', '右轉'], ['rotateLeft', '車頭左轉'], ['rotateRight', '車頭右轉']];
const footActions = [['board', '下車／上車'], ['repair', '修車（步行時按住）']];
export function settings(config, binding, activeRun) {
  const keys = config.keys[config.mode];
  const bind = ([key, label], index = null) => {
    const name = index === null ? key : 'slot:' + index;
    return btn('bind', `${label} <kbd>${binding === name ? '按下按鍵' : keyLabel(index === null ? keys[key] : keys.slots[index])}</kbd>`, '', `data-key="${name}"`);
  };
  return `<div class="settings-body">
    <label for="volume">音效音量　<output id="volume-label">${Math.round(config.volume * 100)}%</output>
      <input id="volume" type="range" min="0" max="100" value="${Math.round(config.volume * 100)}"></label>
    <label for="bgm-volume">配樂音量　<output id="bgm-volume-label">${Math.round(config.bgmVolume * 100)}%</output>
      <input id="bgm-volume" type="range" min="0" max="100" value="${Math.round(config.bgmVolume * 100)}"></label>
    <div class="button-row">${btn('mode', '鍵盤操作', config.mode === 'keys' ? 'active' : '', 'data-key="keys"')}
    ${btn('mode', '滑鼠操作', config.mode === 'mouse' ? 'active' : '', 'data-key="mouse"')}${btn('reset-keys', '還原預設按鍵', 'ghost')}</div>
    <h3>戰場鏡頭</h3>
    <div class="button-row" role="group" aria-label="戰場鏡頭">${CAMERA_MODES.map(mode => btn('camera', CAMERA_LABELS[mode], config.camera === mode ? 'active' : '', `data-key="${mode}" aria-pressed="${config.camera === mode}"`)).join('')}</div>
    <div class="binding-grid">${config.mode === 'keys' ? moveActions.map(action => bind(action)).join('') : ''}${footActions.map(action => bind(action)).join('')}
    ${SLOTS.map((label, index) => bind([null, label + ' 按鍵'], index)).join('')}</div>
    ${config.mode === 'keys' ? '<p class="hint">全方向車（M CANNON、T KREIS）的前進、倒車、左轉、右轉改成往畫面的上、下、左、右移動，車頭用「車頭左轉／右轉」轉。其他車用不到車頭轉向鍵。</p>' : ''}
    <h3>快捷訊息</h3>
    <p class="hint">在房間內按方向鍵直接傳送。按住滑鼠中鍵或 F 鍵，會在游標位置叫出輪盤，移向訊息方向後放開即傳送，在中心放開則取消。上排數字 1–6 可直接傳送。自訂訊息最多 10 字。</p>
    <div class="binding-grid">${config.quick.map((message, index) => `<label>${['↑', '→', '↓', '←'][index]} <input data-quick="${index}" aria-label="快捷訊息 ${index + 1}" type="text" maxlength="10" value="${escape(message)}"></label>`).join('')}</div>
    ${activeRun ? btn('abandon', '放棄並返回主畫面', 'danger') : ''}
  </div>`;
}

export const QUICK_CANCEL_RADIUS = 40;

export function quickDirection(dx, dy, cancelRadius = QUICK_CANCEL_RADIUS) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < cancelRadius) return null;
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? 0 : 2;
  return dx > 0 ? 1 : 3;
}

export function quickWheel(config, center, active = null) {
  const sector = active === null ? '' : ` has-active" style="--sector:${active * 90 - 45}deg`;
  return `<div class="quick-ring" style="left:${center.x}px;top:${center.y}px"><div class="quick-sector${sector}"></div>
    ${config.quick.map((message, index) => `<span class="quick-option quick-${index}${index === active ? ' active' : ''}">${escape(message || DEFAULT_MESSAGES[index])}</span>`).join('')}
    <span class="quick-cancel">取消</span></div>`;
}


// 連點計數：連續 needed 下、每下間隔不超過 gap 毫秒時回傳 true（並歸零重算）。
export function tapCounter(needed = 5, gap = 1500) {
  let count = 0;
  let last = -Infinity;
  return now => {
    count = now - last <= gap ? count + 1 : 1;
    last = now;
    if (count < needed) return false;
    count = 0;
    return true;
  };
}

// 作弊背包：大廳與地圖階段的浮動面板。ui.cheatLevels 是每種武器選定的等級，ui.cheatPick 是目前選取的東西。
export function cheatPanel(state, ui) {
  const p = state.self;
  const tuning = ui.tuning ?? DEFAULTS;
  const locked = state.phase === 'lobby' && p.ready;
  const levels = ui.cheatLevels ?? {};
  const pick = ui.cheatPick ?? null;
  const levelOf = key => levels[key] ?? 1;
  const slots = p.slots.map((item, index) => btn('cheat-slot',
    `<small>${SLOTS[index]}</small><strong>${item ? weaponName(item) : '空位'}</strong>`,
    'slot' + (item ? '' : ' slot-empty') + (pick?.type === 'slot' && pick.index === index ? ' active' : ''),
    `data-index="${index}"${item ? ` data-id="${item.id}" draggable="true"` : ''}${disabled(locked)}`)).join('');
  const bag = state.phase === 'map' && p.bag.length ? `<h3>背包</h3><div class="cheat-bag">${p.bag.map(item => btn('cheat-bag',
    `<strong>${WEAPONS[item.key].name}</strong>${LEGACY_GROWTH ? '<small>LV ' + item.level + '</small>' : ''}`,
    'bag-item' + (pick?.type === 'bag' && pick.id === item.id ? ' active' : ''),
    `data-id="${item.id}" draggable="true"${disabled(locked)}`)).join('')}</div>` : '';
  const weaponRow = ([key, weapon]) => `<div class="cheat-row">` +
    btn('cheat-weapon', `<strong>${weapon.name}</strong><small>${sizeText(key, tuning)}${weapon.ready ? '' : '・不可用'}</small>`,
      'bag-item' + (weapon.ready ? '' : ' slot-unready') + (pick?.type === 'weapon' && pick.key === key ? ' active' : ''),
      `data-key="${key}" draggable="true" title="${escape(weapon.desc)}"${disabled(locked)}`) +
    (LEGACY_GROWTH ? `<span class="cheat-level">` +
    btn('cheat-level', '↓', 'ghost', `data-key="${key}" data-delta="-1" aria-label="降低 ${weapon.name} 等級"${disabled(locked || levelOf(key) <= 1)}`) +
    `<output>LV ${levelOf(key)}</output>` +
    btn('cheat-level', '↑', 'ghost', `data-key="${key}" data-delta="1" aria-label="提高 ${weapon.name} 等級"${disabled(locked || levelOf(key) >= MAX_WEAPON_LEVEL)}`) +
    `</span>` : '') + `</div>`;
  const weapons = [...new Set(Object.values(WEAPONS).map(weapon => weapon.grade))].map(grade =>
    `<h3>${grade}</h3><div class="cheat-list">${Object.entries(WEAPONS).filter(([, weapon]) => weapon.grade === grade).map(weaponRow).join('')}</div>`).join('');
  const gear = !LEGACY_GROWTH ? '' : Object.entries(GEAR).map(([key, item]) => {
    const count = p.gear.filter(entry => entry === key).length;
    return `<div class="cheat-row"><span class="cheat-gear" title="${escape(item.desc)}"><b aria-hidden="true">${item.icon}</b> ${item.name}</span>
      <span class="cheat-level">` +
      btn('cheat-gear', '－', 'ghost', `data-key="${key}" data-delta="-1" aria-label="減少 ${item.name}"${disabled(locked || !count)}`) +
      `<output>×${count}</output>` +
      btn('cheat-gear', '＋', 'ghost', `data-key="${key}" data-delta="1" aria-label="增加 ${item.name}"${disabled(locked)}`) +
      `</span></div>`;
  }).join('');
  const hint = locked ? '已準備，取消準備前無法更改。' :
    pick?.type === 'weapon' ? '再點一個裝備格放入。' :
    pick ? '點垃圾桶丟掉，或再選別的。' : '點武器再點裝備格，或直接拖放；點裝備格再點垃圾桶可丟棄。';
  return `<div class="panel-title"><h2>作弊背包</h2>${btn('cheat-close', '✕', '', 'aria-label="關閉作弊背包"')}</div>
    <div class="panel-body cheat-body">
      <p class="hint">${hint}</p>
      <div class="slots cheat-slots">${slots}</div>
      ${btn('cheat-trash', '🗑 垃圾桶', 'cheat-trash', `title="把選取的裝備丟掉，或把裝備拖進來"${disabled(locked)}`)}
      ${btn('cheat-tuning', '金手指（調整數值）', 'cheat-tuning-link', 'title="開啟調整數值的網頁，改了立即套用到遊戲"')}
      ${bag}
      <p class="hint">全部裝備（取用不會減少）。裝不下的會被拒絕。</p>${weapons}
      ${LEGACY_GROWTH ? '<h3>設備</h3>' + gear : ''}
    </div>`;
}
