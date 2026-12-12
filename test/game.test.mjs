import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARENAS, CELL, GRID, arenaBlocked, arenaById, chooseArena, terrainAt } from '../game/arena.mjs';
import { Battle } from '../game/battle.mjs';
import { CAMERA_MODES, battleCamera, cameraFocus, cameraView, canvasFit, canvasToClient, canvasToWorld, clientToCanvas, controlled, worldToCanvas } from '../game/camera.mjs';
import { BOSSES, CARS, COLORS, DEFAULT_KEYS, DEFAULT_MESSAGES, GEAR, GIFT_POOL, GIFTS, LEGACY_GROWTH, WEAPONS, carSpec, upgradeSlots, attackKindOf, canAutoFire, canCarry, configFrom, defaultTuning, disarms, loadProblem, makeRoute, mergeTuning, mountFor, profileFrom, repairOptions, targetable } from '../game/catalog.mjs';
import { Session } from '../game/session.mjs';
import { versionMismatch } from '../game/network.mjs';
import { battleCursorPoint, battleHUD, campaign, cheatPanel, healthPanel, inviteCode, itemTooltip, lobby, projectRouteCursor, quickDirection, quickWheel, settings, tapCounter } from '../game/ui.mjs';

const profile = { name: '車手', car: 'buggy', starter: 'vulcan', slot: 1 };
const neutralInput = { type: 'input', throttle: 0, turn: 0, fire: 0, press: 0 };
const ownShots = view => view.battle.shots.filter(shot => shot.team === 0);
const uiFor = () => ({
  config: { mode: 'keys', camera: 'follow', volume: .3, bgmVolume: .2, quick: [...DEFAULT_MESSAGES], keys: structuredClone(DEFAULT_KEYS) },
  selected: null, ammoOpen: false, eraser: false,
});
const autoToggle = (html, id) => html.match(new RegExp(`data-act="auto-fire" data-id="${id}"[^>]*aria-pressed="(true|false)"`))?.[1];
function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function start(size = 1, tuning) {
  const session = new Session(profile, size, seeded(51), tuning);
  const ids = ['host'];
  for (let i = 1; i < size; i++) {
    ids.push('guest-' + i);
    assert.equal(session.join(ids[i], { ...profile, name: '車手-' + i }), true);
  }
  ids.forEach(id => session.dispatch(id, { type: 'ready' }));
  if (size > 1) session.step(3.1);
  assert.equal(session.phase, 'traveler');
  for (const player of session.players) {
    assert.ok(player.options.length >= 1);
    session.dispatch(player.id, { type: 'gift', key: player.options[0] });
  }
  assert.equal(session.phase, 'map');
  return session;
}

// 路線上的普通戰是隨機抽場；這裡固定抽到清單第一張（荒野），需要已知地形的測試才放得準。
// 抽場是戰鬥的第一個亂數，只換掉那一個，之後的亂數序列照舊。
function fight(session) {
  const random = session.random;
  let drawn = false;
  session.random = () => drawn ? random() : (drawn = true, 0);
  session.enter(session.route.flat().find(node => node.type === 'normal'));
  session.random = random;
  assert.equal(session.phase, 'battle');
  assert.equal(session.battle.arena.id, 'wasteland');
  session.battle.started = 0;
  for (const car of session.battle.cars.filter(car => car.team === 1)) car.attack = 99;
  return session.battle;
}

// 敵車的車種是隨機的；要用已知裝甲算傷害的測試，把那一台固定成越野車。
function asBuggy(battle, car) {
  car.kind = 'buggy';
  battle.applyCarStats(car);
  return car;
}

function frames(session, count) {
  for (let frame = 0; frame < count; frame++) session.step(1 / 60);
}

test('15 層地圖可從每條岔路抵達固定寶箱、第 14 層菁英戰和 BOSS，沒有臨時據點', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const route = makeRoute(seeded(seed));
    assert.equal(route.length, 15);
    for (const [index, type] of [[0, 'traveler'], [3, 'shop'], [6, 'shop'], [7, 'treasure'], [9, 'shop'], [12, 'shop'], [13, 'elite'], [14, 'boss']]) {
      assert.equal(route[index].length, 1);
      assert.equal(route[index][0].type, type);
    }
    assert.ok(route.flat().every(node => ['traveler', 'normal', 'elite', 'shop', 'treasure', 'boss'].includes(node.type)));
    const branching = route.some(layer => layer.some(node => node.links.length > 1));
    assert.equal(branching, true);
    route.slice(0, -1).forEach((layer, index) => {
      const next = route[index + 1];
      for (const node of layer) {
        assert.ok(node.links.length);
        assert.ok(node.links.every(id => next.some(candidate => candidate.id === id)));
      }
      assert.ok(next.every(node => layer.some(parent => parent.links.includes(node.id))));
    });
  }
});

test('單人從旅人出發，經 15 層通關並可返回車庫', () => {
  const session = start();
  for (let floor = 2; floor <= 15; floor++) {
    session.dispatch('host', { type: 'chooseNode', id: session.current.links[0] });
    assert.equal(session.layer, floor);
    if (floor === 14) assert.ok(session.view('host').boss);
    if (session.phase === 'battle') {
      for (const car of session.battle.cars.filter(car => car.team === 1)) car.hp = 0;
      session.battle.started = 0;
      session.step(1 / 60);
      if (floor === 15) break;
      assert.equal(session.phase, 'map');
      const player = session.players[0];
      if (player.bag.length) {
        const [item] = player.bag;
        const slot = WEAPONS[item.key].type === 'main' ? player.slots.findIndex(entry => entry?.mount === 'main') : 1;
        const refused = Boolean(mountFor(player.car, player.slots, item, slot, session.tuning).problem) || disarms(player.slots, item, slot);
        session.dispatch('host', { type: 'equip', id: item.id, slot });
        assert.equal(player.slots[slot].id === item.id, !refused, item.key);
      }
    } else if (session.phase === 'treasure') {
      assert.equal(session.treasures.length, 3);
      session.dispatch('host', { type: 'treasure', id: session.treasures[0].id });
    } else if (session.phase === 'shop') {
      session.dispatch('host', { type: 'leaveShop' });
    }
    assert.equal(session.phase, 'map');
  }
  assert.equal(session.phase, 'end');
  assert.equal(session.outcome, 'win');
  session.dispatch('host', { type: 'exit' });
  assert.equal(session.phase, 'lobby');
  assert.equal(session.players[0].slots.filter(Boolean).length, 6);
});

test('共用寶箱先到先得，每人限一件，保留兩件', () => {
  const session = start(4);
  session.enter(session.route[7][0]);
  const [host, one, two, three] = session.players.map(player => player.id);
  assert.equal(session.treasures.length, 6);
  const node = session.current.id;
  session.dispatch(host, { type: 'cursor', surface: 'map', node, x: .25, y: .65 });
  assert.equal(session.view(one).cursor[host], undefined);
  session.dispatch(host, { type: 'cursor', surface: 'treasure', node: 'stale', x: .25, y: .65 });
  assert.equal(session.view(one).cursor[host], undefined);
  session.dispatch(host, { type: 'cursor', surface: 'treasure', node, x: .25, y: .65 });
  assert.deepEqual(session.view(one).cursor[host], { surface: 'treasure', x: .25, y: .65 });
  session.dispatch(host, { type: 'treasure', id: 0 });
  session.dispatch(host, { type: 'treasure', id: 4 });
  session.dispatch(one, { type: 'treasure', id: 0 });
  assert.equal(session.players[1].done, false);
  session.dispatch(one, { type: 'treasure', id: 1 });
  session.dispatch(two, { type: 'treasure', id: 2 });
  session.dispatch(three, { type: 'treasure', id: 3 });
  assert.equal(session.treasures.filter(treasure => !treasure.claimant).length, 2);
  assert.equal(session.phase, 'map');
});

test('房主同步車庫與戰鬥游標，並忽略前一個畫面的資料', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', profile);
  const sendCursor = (surface, node, x, y) => session.dispatch('host', { type: 'cursor', surface, node, x, y });
  sendCursor('lobby', null, .25, .65);
  assert.deepEqual(session.view('guest-1').cursor.host, { surface: 'lobby', x: .25, y: .65 });

  session.start();
  const traveler = session.current.id;
  sendCursor('traveler', traveler, .4, .5);
  sendCursor('lobby', null, 0, 0);
  assert.deepEqual(session.view('guest-1').cursor.host, { surface: 'traveler', x: .4, y: .5 });

  session.enter(session.route[1][0]);
  const battle = session.current.id;
  sendCursor('battle', traveler, .7, .4);
  assert.equal(session.view('guest-1').cursor.host, undefined);
  sendCursor('battle', battle, .7, .4);
  assert.deepEqual(session.view('guest-1').cursor.host, { surface: 'battle', x: .7, y: .4 });
  sendCursor('battle', battle, null, null);
  assert.equal(session.view('guest-1').cursor.host, undefined);
});

test('地圖游標回到視野後使用左上指標，視野外的箭頭朝向隊友', () => {
  assert.deepEqual(projectRouteCursor(80, 75, 280, 150), { x: 80, y: 75, angle: -135, edge: false });
  assert.deepEqual(projectRouteCursor(390, 75, 280, 150), { x: 267, y: 75, angle: 0, edge: true });
  assert.deepEqual(projectRouteCursor(-60, 75, 280, 150), { x: 13, y: 75, angle: 180, edge: true });

  const upperRight = projectRouteCursor(330, -40, 280, 150);
  assert.ok(upperRight.edge && upperRight.x > 140 && upperRight.y < 75 && upperRight.angle < 0);
});

test('掉線清除選路，重連恢復戰鬥，結束等待要剩餘玩家全部同意', () => {
  const session = start(3);
  const ids = session.players.map(player => player.id);
  session.dispatch(ids[0], { type: 'chooseNode', id: session.current.links[0] });
  assert.equal(Object.keys(session.votes).length, 1);
  session.disconnect(ids[2]);
  assert.deepEqual(session.votes, {});
  assert.equal(session.paused, true);
  session.dispatch(ids[0], { type: 'exitWait', yes: true });
  assert.equal(session.paused, true);
  assert.equal(session.join(ids[2]), true);
  assert.equal(session.paused, false);
  assert.deepEqual(session.exitVotes, {});
  for (const id of ids) session.dispatch(id, { type: 'chooseNode', id: session.current.links[0] });
  assert.equal(session.phase, 'battle');
  session.step(1 / 60);
  session.disconnect(ids[2]);
  const pausedAt = session.battle.time;
  session.step(1 / 60);
  assert.equal(session.battle.time, pausedAt);
  assert.equal(session.join(ids[2]), true);
  session.step(1 / 60);
  assert.ok(session.battle.time > pausedAt);
  session.disconnect(ids[2]);
  session.dispatch(ids[0], { type: 'exitWait', yes: true });
  session.dispatch(ids[1], { type: 'exitWait', yes: false });
  assert.equal(session.paused, true);
  session.dispatch(ids[1], { type: 'exitWait', yes: true });
  assert.equal(session.paused, false);
  assert.equal(session.players.length, 2);
  assert.ok(session.battle.cars.find(car => car.id === ids[2]).removed);
  assert.equal(session.join(ids[2]), false);
});

test('開放席位：仍在線的玩家全員同意後，新玩家可接手離線席位並繼承配裝', () => {
  const session = start(3);
  const ids = session.players.map(player => player.id);
  for (const id of ids) session.dispatch(id, { type: 'chooseNode', id: session.current.links[0] });
  assert.equal(session.phase, 'battle');
  const absent = session.players[2];
  const gear = absent.slots.map(item => item?.id);
  session.disconnect(ids[2]);
  assert.equal(session.claim({ name: '路人' }), null);
  session.dispatch(ids[0], { type: 'exitWait', open: true });
  assert.equal(session.players[2].open, undefined);
  session.dispatch(ids[1], { type: 'exitWait', open: true });
  assert.equal(session.players[2].open, true);
  assert.equal(session.paused, true);
  assert.equal(session.view(ids[0]).players[2].open, true);
  // 開放後原席位不再接受「已開放」以外的重複投票。
  session.dispatch(ids[0], { type: 'exitWait', open: true });
  assert.deepEqual(session.exitVotes, {});
  assert.equal(session.claim({ name: '路人' }), ids[2]);
  assert.equal(session.paused, false);
  assert.equal(session.players[2].name, '路人');
  assert.equal(session.players[2].open, false);
  assert.deepEqual(session.players[2].slots.map(item => item?.id), gear);
  assert.equal(session.battle.cars.find(car => car.id === ids[2]).name, '路人');
  assert.equal(session.claim({ name: '另一人' }), null);
});

test('開放席位：步行時換人接手，戰場與快捷訊息都顯示接手者的名字', () => {
  const session = start(2);
  const guest = 'guest-1';
  const view = () => session.view('host');
  session.dispatch(guest, { type: 'chat', text: '準備出發' });
  const next = view().current.links[0];
  for (const id of ['host', guest]) session.dispatch(id, { type: 'chooseNode', id: next });
  frames(session, 90);
  session.dispatch(guest, { ...neutralInput, board: true });
  frames(session, 1);
  const walker = () => view().battle.drivers.find(driver => driver.owner === guest);
  assert.equal(walker().name, '車手-1');
  session.disconnect(guest);
  session.dispatch('host', { type: 'exitWait', open: true });
  assert.equal(session.claim({ name: '接班人' }), guest);
  session.dispatch(guest, { type: 'quick', text: DEFAULT_MESSAGES[0] });
  assert.deepEqual(view().messages.filter(message => !message.system).map(({ from, text }) => [from, text]),
    [['車手-1', '準備出發'], ['接班人', DEFAULT_MESSAGES[0]]]);
  assert.equal(walker().name, '接班人');
});

test('開放席位：有人選擇結束等待或繼續等待時不會開放', () => {
  const session = start(3);
  const ids = session.players.map(player => player.id);
  session.disconnect(ids[2]);
  session.dispatch(ids[0], { type: 'exitWait', open: true });
  session.dispatch(ids[1], { type: 'exitWait', yes: false });
  assert.equal(session.players[2].open, undefined);
  session.dispatch(ids[1], { type: 'exitWait', open: true });
  assert.equal(session.players[2].open, true);
});

test('武器按鍵對應所在的槽，射擊方向照掛載方式：朝前往車頭射，朝後往車尾射', () => {
  const session = new Session(profile);
  const player = session.players[0];
  player.slots[5] = { ...session.item('vulcan'), mount: 'rear' };
  for (const item of player.slots) if (item) item.auto = false;
  const battle = new Battle([player], 1, 'test', 0, seeded(12));
  battle.setInput('host', { throttle: 0, turn: 0, aim: null, fire: 0, press: (1 << 1) | (1 << 5) });
  battle.step();
  assert.equal(battle.shots.length, 2);
  assert.equal(battle.shots.filter(shot => Math.cos(shot.angle) > 0).length, 1);
  assert.equal(battle.shots.filter(shot => Math.cos(shot.angle) < 0).length, 1);
});

test('敵人不會生成在牆壁裡，也不會彼此重疊', () => {
  const session = new Session(profile);
  const players = [0, 1, 2, 3].map(i => ({ ...session.players[0], id: 'p' + i }));
  const check = (battle, label) => {
    const enemies = battle.cars.filter(car => car.team === 1);
    for (const car of enemies) assert.ok(!battle.blocked(car.x, car.y, car.radius), `${label} ${car.kind} 在 (${car.x}, ${car.y}) 卡牆`);
    enemies.forEach((a, i) => enemies.slice(i + 1).forEach(b =>
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius, `${label} ${a.kind} 與 ${b.kind} 重疊`)));
  };
  for (let size = 1; size <= 4; size++) {
    for (let floor = 1; floor <= 15; floor++) {
      for (const type of ['battle', 'elite']) check(new Battle(players.slice(0, size), floor, type, 0, seeded(floor)), `${size} 人 ${floor} 層 ${type}`);
    }
    for (let boss = 0; boss < BOSSES.length; boss++) check(new Battle(players.slice(0, size), 15, 'boss', boss, seeded(boss)), `${size} 人 BOSS ${boss}`);
  }
});

test('車被打爆：單人時戰鬥繼續，駕駛也倒下才算輸', () => {
  const solo = start();
  solo.enter(solo.route[2][0]);
  const battle = solo.battle;
  battle.started = 0;
  for (const car of battle.cars.filter(car => car.team === 1)) car.role = 'dummy';
  const own = battle.cars.find(car => car.team === 0);
  own.hp = 0;
  battle.step();
  const [driver] = battle.drivers;
  assert.deepEqual([battle.result, driver.owner, driver.hp, own.empty], [null, 'host', defaultTuning().battle.driverHp, true]);
  assert.ok(driver.air > 0, '駕駛跳出來在空中');
  driver.hp = 0;
  solo.step(1 / 60);
  assert.equal(solo.outcome, 'loss');
});



function bagOf(session) {
  const player = session.players[0];
  player.bag.length = 0;
  player.ammo = 0;
  const html = () => campaign(session.view('host'), '', uiFor());
  const grid = () => html().match(/<div class="bag-grid"[^>]*>([\s\S]*?)<\/div>/)[1];
  const cells = () => grid().match(/<(?:button|span)[^>]*class="[^"]*\bbag-cell\b[\s\S]*?<\/(?:button|span)>/g) ?? [];
  return { player, html, cells };
}

test('背包：格狀排列，空背包也有一排三格，滿了就多一排', () => {
  const session = start();
  const { player, cells } = bagOf(session);
  assert.equal(cells().length, 3);
  assert.ok(cells().every(cell => cell.includes('bag-empty')));
  for (let i = 0; i < 3; i++) player.bag.push(session.item('vulcan'));
  assert.equal(cells().length, 3);
  assert.ok(cells().every(cell => !cell.includes('bag-empty')));
  player.bag.push(session.item('vulcan'));
  assert.equal(cells().length, 6);
  assert.equal(cells().filter(cell => cell.includes('bag-empty')).length, 2);
});

test('背包：武器格只有圖示（原作子彈圖），名稱在 aria-label，等級大於 1 才有「＋N」', () => {
  const session = start();
  const { player, cells } = bagOf(session);
  for (let i = 0; i < 3; i++) player.bag.push(session.item('vulcan'));
  const upgraded = player.bag[0];
  upgraded.level = 3;
  const all = cells();
  assert.equal(all.filter(cell => cell.includes('<img')).length, 3);
  assert.ok(all.every(cell => !cell.includes('<svg')));
  const cell = all.find(entry => entry.includes('data-item="' + upgraded.id + '"'));
  assert.match(cell, /aria-label="30mm 火神砲 ＋2"/);
  assert.match(cell, new RegExp(`data-tooltip="weapon" data-item="${upgraded.id}"`));
  assert.match(cell, /draggable="true"/);
  assert.match(cell, /src="[^"]*vulcan\.png"/);
  assert.doesNotMatch(cell, />\s*30mm 火神砲\s*</);
  assert.match(cell, /＋2<\/small>/);
  assert.equal(all.filter(entry => entry.includes('＋')).length, 1);
});




test('邀請碼：大廳與斷線提示的邀請碼是點擊即複製的按鈕', () => {
  assert.match(inviteCode('ROOM01'), /<button type="button" class="invite-code" data-act="copy" title="點擊複製">ROOM01<\/button>/);
  const session = new Session(profile, 2, seeded(51));
  const html = lobby(session.view('host'), 'ROOM01', uiFor());
  assert.match(html, /class="invite-code" data-act="copy"[^>]*>ROOM01</);
});

test('選完的玩家在地圖等待，可先配裝與選路', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  assert.equal(session.phase, 'traveler');
  const host = session.players[0];
  session.dispatch('host', { type: 'gift', key: host.options[0] });
  assert.equal(host.done, true);
  assert.equal(session.phase, 'traveler');
  const view = session.view('host');
  assert.equal(view.phase, 'map');
  assert.equal(view.waitingForChoices, true);
  assert.equal(session.view('guest-1').phase, 'traveler');
  assert.equal(session.view('guest-1').waitingForChoices, false);

  const weapon = session.item('vulcan');
  host.bag.push(weapon);
  session.dispatch('host', { type: 'equip', id: weapon.id, slot: 1 });
  assert.equal(host.slots[1], weapon);
  const next = session.current.links[0];
  session.dispatch('host', { type: 'chooseNode', id: next });
  assert.equal(session.votes.host, next);
  assert.equal(session.phase, 'traveler');
});

test('每位玩家依目前畫面取得戰場：大廳是試車場、選擇畫面沒有、戰鬥中是戰鬥', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  const carOf = (id, viewer = id) => session.view(viewer).battle.cars.find(car => car.id === id);
  assert.equal(session.battleFor('host').type, 'test');
  assert.equal(session.view('host').battle.type, 'test');
  const lobbyStart = { ...carOf('host') };
  const guestStart = { ...carOf('guest-1') };
  session.dispatch('host', { type: 'input', throttle: 1, turn: 0, fire: 0, press: 0 });
  for (let frame = 0; frame < 30; frame++) session.step(1 / 60);
  assert.notEqual(carOf('host').x, lobbyStart.x);
  assert.equal(carOf('guest-1').x, guestStart.x);

  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  assert.equal(session.phase, 'traveler');
  assert.equal(session.battleFor('host'), null);
  assert.equal(session.view('guest-1').battle, undefined);

  session.enter(session.route[2][0]);
  assert.equal(session.phase, 'battle');
  assert.equal(session.battleFor('guest-1'), session.battle);
  assert.notEqual(session.view('guest-1').battle.type, 'test');
  session.battle.started = 0;
  const battleStart = { ...carOf('guest-1') };
  session.dispatch('guest-1', { type: 'input', throttle: 1, turn: 0, fire: 0, press: 0 });
  for (let frame = 0; frame < 30; frame++) session.step(1 / 60);
  assert.notEqual(carOf('guest-1').x, battleStart.x);
});

test('提示：武器數值照實顯示，沒有等級列，也沒有升級比較與設備說明', () => {
  const session = start();
  const player = session.players[0];
  const spare = session.item('vulcan');
  spare.ammo = 70;
  spare.auto = false;
  player.bag.push(spare);
  const view = () => session.view('host');
  const tip = dataset => itemTooltip(view(), { dataset });

  const plain = tip({ tooltip: 'weapon', item: String(spare.id) });
  assert.match(plain, /30mm 火神砲/);
  assert.match(plain, /<dt>空間<\/dt><dd>佔 1 格<\/dd>/);
  assert.match(plain, /<dt>重量<\/dt><dd>5<\/dd>/);
  assert.match(plain, /<dt>攻擊力<\/dt><dd>896<\/dd>/);
  assert.match(plain, /<dt>冷卻時間<\/dt><dd>0\.23 秒<\/dd>/);
  assert.match(plain, /<dd>70 \/ 100 發<\/dd>/);
  assert.doesNotMatch(plain, /upgrade-compare|<dt>等級<\/dt>/);

  spare.auto = true;
  assert.match(tip({ tooltip: 'weapon', item: String(spare.id) }), /<dd>無限（自動發射中）<\/dd>/);

  const stale = tip({ tooltip: 'upgrade', item: String(spare.id) });
  assert.doesNotMatch(stale, /upgrade-compare/);
  assert.match(stale, /<dd>896<\/dd>/);

  assert.equal(tip({ tooltip: 'gear', key: 'coil' }), '');
  assert.equal(tip({ tooltip: 'gear', key: 'missing' }), '');
  assert.match(tip({ tooltip: 'weapon-offer', weapon: 'vulcan' }), /100 \/ 100 發/);
  assert.equal(tip({ tooltip: 'weapon-offer', weapon: 'rivet' }), '');
  assert.equal(tip({ tooltip: 'weapon', item: '99999' }), '');
});

test('提示：戰鬥中讀取即時彈藥，自動發射中顯示無限', () => {
  const session = start();
  session.dispatch('host', { type: 'autoFire', id: session.players[0].slots[1].id, on: false });
  session.enter(session.route[2][0]);
  assert.equal(session.phase, 'battle');
  session.battle.started = 0;
  for (const car of session.battle.cars.filter(entry => entry.team === 1)) car.attack = 99;
  const tip = id => itemTooltip(session.view('host'), { dataset: { tooltip: 'battle-weapon', item: String(id) } });
  const gun = session.view('host').battle.cars.find(car => car.id === 'host').guns[1];
  assert.match(tip(gun.id), /30mm 火神砲/);
  assert.match(tip(gun.id), /<dd>100 \/ 100 發<\/dd>/);
  session.dispatch('host', { ...neutralInput, press: 1 << 1 });
  frames(session, 1);
  assert.match(tip(gun.id), /<dd>99 \/ 100 發<\/dd>/);
  session.dispatch('host', { type: 'autoFire', id: gun.id, on: true });
  assert.match(tip(gun.id), /<dd>無限（自動發射中）<\/dd>/);
  assert.equal(tip(99999), '');
});

test('快捷訊息輪盤判定：中心取消，其餘依上右下左扇區回傳索引', () => {
  for (const [dx, dy] of [[0, 0], [0, -39], [39, 0], [27, 27], [-20, 30]]) assert.equal(quickDirection(dx, dy), null);
  assert.equal(quickDirection(0, -40), 0);
  assert.equal(quickDirection(0, -100), 0);
  assert.equal(quickDirection(100, 0), 1);
  assert.equal(quickDirection(0, 100), 2);
  assert.equal(quickDirection(-100, 0), 3);
  const nearEdges = [
    [[99, -100], 0], [[100, -99], 1], [[100, 99], 1], [[99, 100], 2],
    [[-99, 100], 2], [[-100, 99], 3], [[-100, -99], 3], [[-99, -100], 0],
  ];
  for (const [[dx, dy], index] of nearEdges) assert.equal(quickDirection(dx, dy), index, `${dx}, ${dy}`);
  assert.equal(quickDirection(1e300, -1), 1);
  assert.equal(quickDirection(-1, -1e300), 0);
  assert.equal(quickDirection(-1e300, 1e299), 3);
  assert.equal(quickDirection(NaN, 100), null);
  assert.equal(quickDirection(Infinity, 0), null);
});

test('快捷訊息輪盤：以按下位置為中心顯示四則訊息，加亮游標所在扇區', () => {
  const config = { quick: ['集合', '', '撤退', '<小心>'] };
  const html = quickWheel(config, { x: 320, y: 180 }, 2);
  assert.match(html, /left:320px;top:180px/);
  assert.match(html, /集合/);
  assert.match(html, new RegExp(DEFAULT_MESSAGES[1]));
  assert.match(html, /&lt;小心&gt;/);
  assert.equal(html.match(/quick-option[^"]*active/g)?.length, 1);
  assert.match(html, /quick-option quick-2 active/);
  assert.doesNotMatch(quickWheel(config, { x: 0, y: 0 }, null), /quick-option[^"]*active/);
});

test('設定頁說明快捷訊息的新操作：方向鍵、中鍵或 F 鍵輪盤', () => {
  for (const mode of ['keys', 'mouse']) {
    const config = { ...uiFor().config, mode };
    const html = settings(config, null, false);
    assert.match(html, /方向鍵/);
    assert.match(html, /中鍵/);
    assert.match(html, /F/);
    assert.doesNotMatch(html, /再按左鍵傳送/);
  }
});

test('設定頁可分別調整音效與配樂，配樂可設成 0', () => {
  const config = { ...uiFor().config, bgmVolume: 0 };
  const html = settings(config, null, false);
  assert.match(html, /<label for="volume">音效音量[^<]*<output[^>]*>30%<\/output>/);
  assert.match(html, /<label for="bgm-volume">配樂音量[^<]*<output[^>]*>0%<\/output>/);
  assert.match(html, /<input id="bgm-volume" type="range" min="0" max="100" value="0">/);
});

test('自動開火：武器預設開啟，不按鍵也朝各自掛載的方向射擊', () => {
  const session = start();
  const player = session.players[0];
  const back = session.item('vulcan');
  back.mount = 'rear';
  player.slots[4] = back;
  assert.equal(player.slots[1].auto, true);
  assert.equal(back.auto, true);
  fight(session);
  session.dispatch('host', neutralInput);
  frames(session, 3);
  const shots = ownShots(session.view('host'));
  assert.ok(shots.some(shot => Math.cos(shot.angle) > 0));
  assert.ok(shots.some(shot => Math.cos(shot.angle) < 0));
});

test('自動開火：關閉後不按鍵不開火，按鍵仍可開火', () => {
  const session = start();
  bare(session); // 只留火神砲，數得出是哪一把開的火。
  const starter = session.players[0].slots[1];
  fight(session);
  session.dispatch('host', { type: 'autoFire', id: starter.id, on: false });
  session.dispatch('host', neutralInput);
  frames(session, 20);
  assert.equal(ownShots(session.view('host')).length, 0);
  session.dispatch('host', { ...neutralInput, press: 1 << 1 });
  frames(session, 1);
  assert.equal(ownShots(session.view('host')).length, 1);
});

test('自動開火：開啟時彈藥無限，關閉後每按一次扣 1 發，所有武器都有開關', () => {
  const session = start();
  const player = session.players[0];
  const starter = player.slots[1];
  assert.equal(canAutoFire(starter), true);
  const battle = fight(session);
  const gun = () => battle.cars.find(car => car.id === 'host').guns[1];
  session.dispatch('host', neutralInput);
  frames(session, 60);
  assert.ok(ownShots(session.view('host')).length > 0);
  assert.equal(gun().ammo, 100, '自動發射時不扣彈藥');
  session.dispatch('host', { type: 'autoFire', id: starter.id, on: false });
  frames(session, 20);
  session.dispatch('host', { ...neutralInput, press: 1 << 1 });
  frames(session, 1);
  assert.equal(gun().ammo, 99);
});

test('自動開火：開關跟著武器走，換格、收進背包、戰鬥中切換都保留', () => {
  const session = start();
  bare(session);
  const player = session.players[0];
  const starter = player.slots[1];
  const spare = session.item('vulcan');
  player.bag.push(spare);
  session.dispatch('host', { type: 'autoFire', id: starter.id, on: false });
  assert.equal(starter.auto, false);
  session.dispatch('host', { type: 'equip', id: starter.id, slot: 4 });
  assert.equal(player.slots[4].auto, false);
  session.dispatch('host', { type: 'equip', id: spare.id, slot: 0 });
  session.dispatch('host', { type: 'unequip', slot: 4 });
  assert.equal(player.bag.find(item => item.id === starter.id).auto, false);
  session.dispatch('host', { type: 'autoFire', id: spare.id, on: false });
  session.dispatch('host', { type: 'equip', id: starter.id, slot: 2 });
  assert.equal(player.slots[2].auto, false);
  assert.equal(player.slots[0].auto, false);

  const battle = fight(session);
  session.dispatch('host', { type: 'autoFire', id: starter.id, on: true });
  assert.equal(battle.cars.find(car => car.id === 'host').guns[2].auto, true);
  session.dispatch('host', neutralInput);
  frames(session, 2);
  assert.equal(ownShots(session.view('host')).length, 1);
  for (const car of battle.cars.filter(car => car.team === 1)) car.hp = 0;
  frames(session, 1);
  assert.equal(session.phase, 'map');
  assert.equal(player.slots[2].auto, true);
  assert.equal(player.slots[0].auto, false);
});

test('自動開火：斷線暫停時不推進，切換訊息被忽略', () => {
  const session = start(2);
  const starter = session.players[0].slots[1];
  const battle = fight(session);
  session.disconnect('guest-1');
  assert.equal(session.paused, true);
  session.dispatch('host', { type: 'autoFire', id: starter.id, on: false });
  assert.equal(starter.auto, true);
  assert.equal(battle.cars.find(car => car.id === 'host').guns[1].auto, true);
  const pausedAt = battle.time;
  frames(session, 20);
  assert.equal(battle.time, pausedAt);
  assert.equal(ownShots(session.view('host')).length, 0);
});

test('自動開火開關：裝備格與戰鬥 HUD 的每把武器都有開關並反映狀態', () => {
  const session = start();
  const player = session.players[0];
  const front = session.item('vulcan');
  const back = session.item('vulcan');
  player.slots[0] = front;
  player.slots[4] = back;
  session.dispatch('host', { type: 'autoFire', id: back.id, on: false });
  const ui = uiFor();
  const map = campaign(session.view('host'), '', ui);
  assert.equal(autoToggle(map, player.slots[1].id), 'true');
  assert.equal(autoToggle(map, front.id), 'true');
  assert.equal(autoToggle(map, back.id), 'false');
  assert.equal(map.match(/data-act="auto-fire"/g).length, 6);

  fight(session);
  const hud = battleHUD(session.view('host'), ui.config.keys.keys.slots);
  assert.equal(autoToggle(hud, player.slots[1].id), 'true');
  assert.equal(autoToggle(hud, front.id), 'true');
  assert.equal(autoToggle(hud, back.id), 'false');
  assert.equal(hud.match(/data-act="auto-fire"/g).length, 6);
  assert.match(hud, /30mm 火神砲<[\s\S]*?<small>∞/);
  assert.match(hud, /30mm 火神砲<[\s\S]*?<small>100/);
});

test('大廳的自動開火偏好：預設開啟，個人設定關閉後開局維持關閉', () => {
  const plain = start();
  assert.equal(plain.players[0].slots[1].auto, true);

  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1', auto: false });
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  session.dispatch('host', neutralInput);
  session.step(1 / 60);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[1].auto, false);
  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  assert.equal(session.phase, 'traveler');
  for (const player of session.players) assert.equal(player.slots[1].auto, false);
  assert.equal(session.players[0].slots[1].key, 'vulcan');
});

test('大廳的自動開火偏好：已準備的玩家不能再修改', () => {
  const session = new Session(profile, 2, seeded(51));
  session.dispatch('host', { type: 'ready' });
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  session.dispatch('host', { type: 'autoFire', id: session.players[0].slots[1].id, on: false });
  assert.equal(session.players[0].slots[1].auto, true);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[1].auto, true);
});

test('大廳的裝備格有自動開火開關，並反映目前的偏好', () => {
  const session = new Session(profile, 1, seeded(51));
  const ui = uiFor();
  const id = session.players[0].slots[1].id;
  assert.equal(autoToggle(lobby(session.view('host'), '', ui), id), 'true');
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  const html = lobby(session.view('host'), '', ui);
  assert.equal(autoToggle(html, id), 'false');
  // 越野車除了護盾以外都能用。
  assert.equal(html.match(/data-act="auto-fire"/g).length, 5);
  assert.doesNotMatch(html.match(/<button[^>]*data-act="auto-fire"[^>]*>/)[0], /disabled/);
});

const ownCar = (session, id = 'host', viewer = id) => session.view(viewer).battle?.cars.find(car => car.id === id);

test('路線圖試車場：路線圖畫面有測試戰場，輸入能讓自己的車移動', () => {
  const session = start();
  const view = session.view('host');
  assert.equal(view.phase, 'map');
  assert.equal(view.battle.type, 'test');
  const from = { ...ownCar(session) };
  session.dispatch('host', { ...neutralInput, throttle: 1 });
  frames(session, 30);
  assert.notEqual(ownCar(session).x, from.x);
});

test('路線圖試車場：試射扣的是試車場裡的彈藥，不動真實的武器', () => {
  const session = start();
  const player = session.players[0];
  const starter = player.slots[1];
  session.dispatch('host', { type: 'autoFire', id: starter.id, on: false });
  session.dispatch('host', { ...neutralInput, press: 1 << 1 });
  frames(session, 1);
  assert.equal(ownCar(session).guns[1].ammo, 99);
  assert.equal(starter.ammo, 100);
});

test('路線圖試車場：多人時只有已回到路線圖的玩家在場上，暫停時停止推進', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  const finish = id => {
    const player = session.players.find(entry => entry.id === id);
    session.dispatch(id, { type: 'gift', key: player.options[0] });
  };
  finish('host');
  assert.equal(session.phase, 'traveler');
  assert.ok(ownCar(session, 'host'));
  assert.equal(ownCar(session, 'guest-1', 'host'), undefined);
  assert.equal(session.view('guest-1').battle, undefined);

  session.dispatch('host', { ...neutralInput, throttle: 1 });
  frames(session, 20);
  const moved = { ...ownCar(session, 'host') };
  session.disconnect('guest-1');
  frames(session, 20);
  assert.equal(ownCar(session, 'host').x, moved.x);
  assert.equal(session.join('guest-1'), true);

  finish('guest-1');
  assert.equal(session.phase, 'map');
  assert.equal(ownCar(session, 'host').x, moved.x);
  assert.ok(ownCar(session, 'guest-1', 'host'));
  assert.ok(ownCar(session, 'guest-1'));
});

test('路線圖試車場：進入下一層再回到路線圖時重置車的位置', () => {
  const session = start();
  const from = { ...ownCar(session) };
  session.dispatch('host', { ...neutralInput, throttle: 1 });
  frames(session, 30);
  assert.notEqual(ownCar(session).x, from.x);
  session.enter(session.route.flat().find(node => node.type === 'treasure'));
  assert.equal(session.view('host').battle, undefined);
  session.dispatch('host', { type: 'treasure', id: session.treasures[0].id });
  assert.equal(session.phase, 'map');
  assert.equal(ownCar(session).x, from.x);
  assert.equal(ownCar(session).y, from.y);
});

test('路線圖試車場：換裝後試車場裡的車武器同步更新', () => {
  const session = start();
  const player = session.players[0];
  const spare = session.item('vulcan');
  player.bag.push(spare);
  session.dispatch('host', { ...neutralInput, throttle: 1 });
  frames(session, 30);
  const moved = { ...ownCar(session) };
  session.dispatch('host', { type: 'equip', id: spare.id, slot: 3 });
  assert.equal(ownCar(session).guns[3].id, spare.id);
  assert.equal(ownCar(session).x, moved.x);
  assert.equal(ownCar(session).y, moved.y);
  session.dispatch('host', { type: 'autoFire', id: spare.id, on: false });
  assert.equal(ownCar(session).guns[3].auto, false);
  session.dispatch('host', { type: 'unequip', slot: 3 });
  assert.equal(ownCar(session).guns[3], null);
});

test('路線圖畫面包含試車場畫布', () => {
  const session = start();
  const html = campaign(session.view('host'), '', uiFor());
  assert.match(html, /id="route-board"/);
  assert.match(html, /<canvas id="arena"/);
});

function screens() {
  const session = new Session(profile, 1, seeded(51));
  const html = {};
  const ui = uiFor();
  const take = name => {
    const view = session.view('host');
    html[name] = view.phase === 'lobby' ? lobby(view, 'ROOM01', ui) : campaign(view, 'ROOM01', ui);
    html[name + '-solo'] = view.phase === 'lobby' ? lobby(view, '', ui) : campaign(view, '', ui);
  };
  take('lobby');
  session.dispatch('host', { type: 'ready' });
  assert.equal(session.phase, 'traveler');
  take('traveler');
  const host = session.players[0];
  session.dispatch('host', { type: 'gift', key: host.options[0] });
  take('map');
  session.enter(session.route[7][0]);
  assert.equal(session.phase, 'treasure');
  take('treasure');
  const battle = fight(session);
  take('battle');
  for (const car of battle.cars.filter(car => car.team === 1)) car.hp = 0;
  frames(session, 1);
  assert.equal(session.phase, 'map');
  session.enter(session.route[3][0]);
  assert.equal(session.phase, 'shop');
  take('shop');
  Object.assign(fight(session).cars.find(car => car.id === 'host'), { hp: 0, driverHp: 0 });
  frames(session, 1);
  assert.equal(session.phase, 'end');
  take('end');
  return html;
}

test('聊天室：有房間時，大廳、路線圖、選擇畫面與結算畫面都有聊天室', () => {
  const html = screens();
  for (const name of ['lobby', 'map', 'traveler', 'treasure', 'shop', 'end']) {
    assert.equal(html[name].match(/id="chat-form"/g)?.length, 1, name);
  }
  assert.match(html.map, /practice-layout has-chat/);
});

test('聊天室：戰鬥中和單人時不顯示', () => {
  const html = screens();
  assert.doesNotMatch(html.battle, /id="chat-form"/);
  for (const name of ['lobby', 'map', 'traveler', 'treasure', 'shop', 'battle', 'end']) {
    assert.doesNotMatch(html[name + '-solo'], /id="chat-form"/, name);
  }
});

test('每個程式檔都帶版本號載入，避免混用快取裡的舊檔', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const html = await readFile(new URL('../game/index.html', import.meta.url), 'utf8');
  const listed = JSON.parse(html.match(/const files = (\[[^\]]*\])/)[1].replaceAll("'", '"'));
  const modules = (await readdir(new URL('../game/', import.meta.url))).filter(name => name.endsWith('.mjs') && !['clock.mjs', 'tuning-page.mjs'].includes(name));
  const arenas = (await readdir(new URL('../game/arenas/', import.meta.url))).filter(name => name.endsWith('.mjs'));
  const sprites = (await readdir(new URL('../game/sprites/', import.meta.url))).filter(name => name.endsWith('.mjs'));
  assert.deepEqual([...listed].sort(), [
    ...modules.map(name => name.replace('.mjs', '')),
    ...arenas.map(name => 'arenas/' + name.replace('.mjs', '')),
    ...sprites.map(name => 'sprites/' + name.replace('.mjs', '')),
  ].sort());
  assert.ok(!html.includes('src="./app.mjs"'), 'app.mjs 不能用沒有版本號的網址載入');
});

test('加入房間時版本不同會被擋下並說明原因', () => {
  assert.equal(versionMismatch('v0.1.2', 'v0.1.2'), null);
  assert.match(versionMismatch('v0.1.2', 'v0.1.1'), /房主是 v0\.1\.2，你是 v0\.1\.1/);
  assert.match(versionMismatch('v0.1.2', undefined), /你是 舊版/);
});

// 以記憶體內的假 PeerJS 跑房主與隊友的連線，不需要真的 WebRTC。
async function withFakeNetwork(run) {
  const network = await import('../game/network.mjs');
  const saved = ['window', 'document', 'sessionStorage'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  const peers = new Map();
  class Link {
    constructor(serialization = 'binary') { this.serialization = serialization; this.open = false; this.bufferSize = 0; this.handlers = {}; this.other = null; }
    on(name, fn) { this.handlers[name] = fn; }
    emit(name, ...args) { this.handlers[name]?.(...args); }
    send(data) {
      // 與 PeerJS 相同：'json' 序列化不分段，單則超過上限就拒收並回報錯誤；'binary' 會自動分段。
      if (this.serialization === 'json' && new TextEncoder().encode(JSON.stringify(data)).length >= 16300) return this.emit('error', { type: 'message-too-big' });
      const copy = structuredClone(data);
      setTimeout(() => this.other?.emit('data', copy), 1);
    }
    // 與 PeerJS 相同：open 時 close() 會同步觸發自己的 close 事件。
    close() { if (!this.open) return; this.open = false; this.emit('close'); setTimeout(() => { this.other.open = false; this.other.emit('close'); }, 1); }
  }
  class FakePeer {
    constructor(id) { this.id = id || 'guest-' + peers.size; this.handlers = {}; this.destroyed = false; peers.set(this.id, this); setTimeout(() => this.handlers.open?.(), 1); }
    on(name, fn) { this.handlers[name] = fn; }
    off() {}
    connect(id, options = {}) {
      const mine = new Link(options.serialization);
      const theirs = new Link(options.serialization);
      mine.other = theirs; theirs.other = mine;
      setTimeout(() => { mine.open = theirs.open = true; peers.get(id).handlers.connection(theirs); mine.emit('open'); }, 1);
      return mine;
    }
    destroy() { this.destroyed = true; }
  }
  const storage = new Map();
  Object.assign(globalThis, {
    window: { Peer: FakePeer },
    document: { getElementById: () => ({ textContent: 'v9.9.9' }) },
    sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  });
  const rooms = [];
  try {
    await run({ ...network, storage, track: room => { rooms.push(room); return room; } });
  } finally {
    for (const room of rooms) room.close();
    for (const [key, descriptor] of saved) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key];
  }
}

const quiet = { state() {}, waiting() {}, ended() {} };
const settle = () => new Promise(resolve => setTimeout(resolve, 150));

test('連線：路線圖畫很多線、畫面資料很大時，隊員照樣收得到、操作也送得回房主', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(7));
  const host = track(await HostRoom.open('BIG001', session));
  const views = [];
  const guest = track(await GuestRoom.open('BIG001', profile, { ...quiet, state: view => views.push(view) }));
  const long = Array.from({ length: 135 }, (_, i) => [i / 1000, .1234]);
  session.marks = Array.from({ length: 12 }, () => ({ author: 'host', color: '#ff716b', points: long }));
  host.sendViews();
  await settle();
  assert.ok(JSON.stringify(views.at(-1)).length > 16300);
  assert.equal(views.at(-1).marks.length, 12);
  guest.send({ type: 'chat', text: '中文與表情符號 🚗' });
  await settle();
  assert.equal(session.messages.at(-1).text, '中文與表情符號 🚗');
  assert.equal(session.players.find(player => player.id === 'p-1').connected, true);
}));

test('可破壞障礙物：隊員收到與房主相同的位置、血量和毀壞後火堆', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(51));
  const host = track(await HostRoom.open('OBJ001', session));
  const views = [];
  track(await GuestRoom.open('OBJ001', profile, { ...quiet, state: view => views.push(view) }));
  for (const player of session.players) session.dispatch(player.id, { type: 'ready' });
  session.step(3.1);
  for (const player of session.players) session.dispatch(player.id, { type: 'gift', key: player.options[0] });
  const battle = fight(session);
  const shooter = battle.cars.find(car => car.id === 'host');
  const receive = async () => {
    host.sendViews();
    await settle();
    const { obstacles, hazards } = views.at(-1).battle;
    const hostView = JSON.parse(JSON.stringify(session.view('host').battle));
    assert.deepEqual(obstacles, hostView.obstacles);
    assert.deepEqual(hazards, hostView.hazards);
    return { obstacles, hazards };
  };
  const [torch] = (await receive()).obstacles;
  assert.equal(torch.hp, 7168);
  probe(battle, shooter, torch, 6144);
  frames(session, 1);
  assert.equal((await receive()).obstacles[0].damaged, true);
  probe(battle, shooter, torch, 1024);
  frames(session, 1);
  const destroyed = await receive();
  assert.deepEqual(destroyed.obstacles, []);
  assert.ok(destroyed.hazards.some(item => item.form === 'fire' && item.x === torch.x && item.y === torch.y));
}));

test('掉落道具：隊員收到房主的空投預告、落點與拾取結果', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(51), { drops: { chance: 1, intervalSteps: 1, deliverySteps: 2, fallSteps: 3 } });
  const host = track(await HostRoom.open('SUP001', session));
  const views = [];
  track(await GuestRoom.open('SUP001', profile, { ...quiet, state: view => views.push(view) }));
  for (const player of session.players) session.dispatch(player.id, { type: 'ready' });
  session.step(3.1);
  for (const player of session.players) session.dispatch(player.id, { type: 'gift', key: player.options[0] });
  fight(session);
  const receive = async () => {
    host.sendViews();
    await settle();
    const battle = views.at(-1).battle;
    const own = session.view('host').battle;
    assert.deepEqual([battle.incomingDrops, battle.drops], [own.incomingDrops, own.drops]);
    return battle;
  };
  frames(session, 1);
  assert.deepEqual((await receive()).incomingDrops.map(drop => drop.player), ['host']);
  frames(session, 2);
  const [supply] = (await receive()).drops;
  assert.ok(supply.height > 0);
  frames(session, 3);
  assert.ok(!(await receive()).drops.some(drop => drop.id === supply.id));
}));

test('連線：還有很多資料沒送出去時先跳過這次畫面，送完再繼續', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(7));
  const host = track(await HostRoom.open('SLOW01', session));
  const views = [];
  track(await GuestRoom.open('SLOW01', profile, { ...quiet, state: view => views.push(view) }));
  const link = [...host.connections.values()][0].connection;
  const before = views.length;
  link.dataChannel = { bufferedAmount: 200 * 1024 };
  host.sendViews();
  await settle();
  assert.equal(views.length, before);
  link.dataChannel.bufferedAmount = 0;
  host.sendViews();
  await settle();
  assert.equal(views.length, before + 1);
}));

test('連線：舊版隊員仍看得到版本不同的原因', () => withFakeNetwork(async ({ HostRoom, track }) => {
  const host = track(await HostRoom.open('OLD001', new Session(profile, 2, seeded(7))));
  const peer = new window.Peer();
  await settle();
  const link = peer.connect('scrap-tower-v1-OLD001', { reliable: true, serialization: 'json' });
  const received = [];
  link.on('data', data => received.push(data));
  link.on('open', () => link.send({ type: 'hello', token: 'a'.repeat(32), profile, version: 'v0.1.0' }));
  await settle();
  // 舊版只看得懂物件，不能改成字串。
  assert.equal(received[0]?.type, 'reject');
  assert.match(received[0].text, /版本不同/);
  link.open = false;
  assert.ok(host);
}));

test('加入被房主拒絕時，畫面要顯示房主給的原因，不能被「已與房主斷線」蓋掉', () => withFakeNetwork(async ({ GuestRoom, HostRoom, joinRefusal, storage, track }) => {
  const session = new Session(profile, 2);
  track(await HostRoom.open('ABCDEF', session));
  track(await GuestRoom.open('ABCDEF', profile, quiet));
  session.dispatch('host', { type: 'ready' });
  session.dispatch('p-1', { type: 'ready' });
  session.step(3.1);
  assert.notEqual(session.phase, 'lobby');
  // 新分頁 = 新的席位憑證，戰局已開始，只能被拒絕。
  storage.clear();
  await assert.rejects(GuestRoom.open('ABCDEF', profile, quiet), { message: joinRefusal(false) });
  assert.match(joinRefusal(false), /原本的分頁/);
}));

test('席位開放後，新分頁的玩家可以接手，原憑證作廢', () => withFakeNetwork(async ({ GuestRoom, HostRoom, storage, track }) => {
  const session = new Session(profile, 2);
  const host = track(await HostRoom.open('ABCDEF', session));
  track(await GuestRoom.open('ABCDEF', { ...profile, name: 'PP' }, quiet));
  const oldToken = [...host.seats.keys()][0];
  session.dispatch('host', { type: 'ready' });
  session.dispatch('p-1', { type: 'ready' });
  session.step(3.1);
  session.disconnect('p-1');
  // 還沒開放：新分頁仍被拒絕。
  storage.clear();
  await assert.rejects(GuestRoom.open('ABCDEF', profile, quiet));
  session.dispatch('host', { type: 'exitWait', open: true });
  track(await GuestRoom.open('ABCDEF', { ...profile, name: '路人' }, quiet));
  assert.deepEqual(session.players.map(player => [player.id, player.name, player.connected]), [['host', '車手', true], ['p-1', '路人', true]]);
  assert.equal(host.seats.size, 1);
  assert.equal(host.seats.has(oldToken), false);
}));

test('頂部列的版本號與 CHANGELOG 最新一筆一致', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../game/index.html', import.meta.url), 'utf8');
  const log = await readFile(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const shown = html.match(/id="game-version">(v\d+\.\d+\.\d+)</)?.[1];
  const latest = log.match(/^- (v\d+\.\d+\.\d+)：/m)?.[1];
  assert.ok(shown, '頂部列找不到版本號');
  assert.equal(shown, latest);
});

// ---- 原作對戰規則 ----
// 一次 Battle.step() ＝ 原作的一次更新（1/60 秒）；速度值 ÷ 256 ＝ 每步移動的像素，1 單位 ＝ 1 像素。

const vulcan = defaultTuning().weapons.vulcan;
const buggy = defaultTuning().cars.buggy;
const press = { throttle: 0, turn: 0, aim: null, fire: 0, press: 1 << 1 };
// 固定靶（練習場）會慢慢回到原位，所以搬動它時原位一起更新。
const place = (car, x, y, angle, speed = 0) => {
  Object.assign(car, { x, y, angle, moveAngle: angle, speed });
  if (car.home) car.home = { x, y };
  return car;
};
const angleGap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// 只留火神砲（槽 2），量行駛與傷害時車重不受各車預設裝備影響。
function bare(session) {
  for (const player of session.players) {
    player.slots = player.slots.map(item => item?.key === 'vulcan' ? item : null);
    if (!player.slots.some(Boolean)) player.slots[1] = session.item('vulcan', player.auto);
  }
}
// 練習場：一台玩家車（自動發射關閉，按鍵才開火）和一台不動不打的靶車，其他車都移走；兩台都放在出生點附近的空地。
function lab(patch, seed = 9, kind = 'buggy', full = false) {
  const session = new Session({ ...profile, car: kind }, 1, seeded(seed), patch);
  if (!full) bare(session);
  for (const item of session.players[0].slots) if (item) item.auto = false;
  const battle = new Battle(session.players, 1, 'test', 0, seeded(seed), patch);
  const own = battle.cars.find(car => car.team === 0);
  const dummy = battle.cars.find(car => car.role === 'dummy');
  battle.cars = [own, dummy];
  return { battle, own, dummy, spawn: battle.arena.spawn };
}
const run = (battle, steps) => { for (let i = 0; i < steps; i++) battle.step(); };
// 在靶車旁邊放一發朝它飛的子彈（用來測停頓與無敵期間子彈穿不穿得過）。
const probe = (battle, from, target, damage = vulcan.damage) => battle.shots.push({
  ...battle.tuning.weapons.vulcan, id: ++battle.sequence, owner: from.id, team: from.team, key: 'vulcan',
  x: target.x + 8, y: target.y, angle: Math.PI, damage, pitch: 12.5, flown: 0,
});

// 從 bearing 方向 120 點外朝靶車開一槍（靶車車頭朝 facing），回傳靶車少掉的血。
function damageFrom(facing, bearing, patch, seed) {
  const { battle, own, dummy, spawn } = lab(patch, seed);
  place(dummy, spawn.x, spawn.y, facing);
  place(own, spawn.x + Math.cos(bearing) * 120, spawn.y + Math.sin(bearing) * 120, bearing + Math.PI);
  battle.setInput('host', press);
  run(battle, 20);
  assert.equal(own.hp, own.maxHp, '開槍的車不會被自己的子彈打到');
  return dummy.maxHp - dummy.hp;
}

test('裝甲：打正面扣前裝甲、打背面扣後裝甲、打側面兩個碰撞區都碰到就算後裝甲，沒有亂數', () => {
  const front = vulcan.damage - buggy.armor.front;
  const rear = vulcan.damage - buggy.armor.rear;
  assert.deepEqual([front, rear], [752, 795]);
  // 靶車在原地，射手在它東邊 120 點（bearing 0）；靶車車頭朝東就是迎面挨打，朝西就是被打背面。
  assert.equal(damageFrom(0, 0), front, '從車頭前方打');
  assert.equal(damageFrom(Math.PI, 0), rear, '從車尾後方打');
  assert.equal(damageFrom(-Math.PI / 2, 0), rear, '從右側打');
  assert.equal(damageFrom(Math.PI / 2, 0), rear, '從左側打');
  assert.equal(damageFrom(Math.PI, Math.PI / 2), rear, '東西向的車被南邊打');
  for (const [facing, expected] of [[0, front], [Math.PI, rear]]) {
    for (const seed of [1, 2, 3, 77, 12345]) assert.equal(damageFrom(facing, 0, undefined, seed), expected, `亂數種子 ${seed} 也扣一樣多`);
  }
  // 數值表改了裝甲，扣的血跟著變。
  assert.equal(damageFrom(0, 0, { cars: { buggy: { armor: { front: 500 } } } }), vulcan.damage - 500);
  assert.equal(damageFrom(Math.PI, 0, { cars: { buggy: { armor: { rear: 50 } } } }), vulcan.damage - 50);
});

test('裝甲：裝甲大於等於攻擊力時完全沒有傷害，也沒有停頓、無敵與擊退', () => {
  const { battle, own, dummy, spawn } = lab({ cars: { buggy: { armor: { front: 896 } } } });
  place(dummy, spawn.x, spawn.y, 0);
  place(own, spawn.x + 120, spawn.y, Math.PI);
  battle.setInput('host', press);
  run(battle, 20);
  assert.equal(dummy.hp, dummy.maxHp);
  assert.equal(dummy.hitStop, 0);
  assert.equal(dummy.pending, null);
  assert.equal(dummy.x, spawn.x);
  assert.equal(battle.shots.length, 0, '子彈打到就用掉了');
});

test('傷害：滿血 32768，扣血歸零就倒下，血量不會變成負的', () => {
  assert.equal(CARS.buggy.hp, 32768);
  const { battle, own, dummy, spawn } = lab();
  assert.equal(own.maxHp, 32768);
  place(dummy, spawn.x, spawn.y, Math.PI);
  place(own, spawn.x + 120, spawn.y, Math.PI);
  dummy.hp = 100;
  battle.setInput('host', press);
  run(battle, 20);
  assert.equal(dummy.hp, dummy.maxHp, '練習場的靶倒下後馬上重置');
  const duel = new Battle(players4().slice(0, 1), 1, 'battle', 0, seeded(3), undefined, battle.arena.id);
  const [mine] = duel.cars.filter(car => car.team === 0);
  const [enemy] = duel.cars.filter(car => car.team === 1);
  duel.cars = [mine, enemy];
  duel.started = 0;
  enemy.role = 'dummy';
  enemy.hp = 100;
  place(mine, spawn.x, spawn.y, 0);
  place(enemy, spawn.x + 120, spawn.y, Math.PI);
  mine.guns[1].auto = false;
  duel.setInput('p0', press);
  run(duel, 20);
  assert.equal(enemy.hp, 0);
  assert.equal(duel.result, 'win');
});

test('被打中：先停頓（整台車凍住）、再無敵（子彈穿過）、最後才擊退，三段依序進行', () => {
  const stun = { weapons: { vulcan: { hitStop: 5, invuln: 4, knockSteps: 3, knockForce: 512 } } };
  const { battle, own, dummy, spawn } = lab(stun);
  place(dummy, spawn.x, spawn.y, Math.PI, 600);
  place(own, spawn.x + 120, spawn.y, Math.PI);
  battle.setInput('host', press);
  const log = [];
  let hit = 0;
  for (let step = 1; step <= 40; step++) {
    if (hit) probe(battle, own, dummy);
    const hp = dummy.hp;
    battle.step();
    const stunned = battle.view().cars.find(car => car.id === dummy.id).stun;
    log.push({ step, hp: dummy.hp, x: dummy.x, speed: dummy.speed, hitStop: dummy.hitStop, stunned, knock: dummy.knock?.left ?? 0 });
    if (dummy.hp < hp && !hit) hit = step;
  }
  assert.ok(hit > 0, '子彈沒有打中');
  const at = offset => log[hit - 1 + offset];
  assert.equal(at(0).hitStop, 5);
  // 停頓：之後 5 步整台車凍住，位置與速度都不變。
  for (let offset = 1; offset <= 5; offset++) {
    assert.equal(at(offset).x, at(0).x, `停頓第 ${offset} 步位置不該動`);
    assert.equal(at(offset).speed, at(0).speed);
    assert.equal(at(offset).stunned, 1);
  }
  assert.equal(at(5).hitStop, 0);
  assert.equal(at(6).stunned, 0);
  assert.notEqual(at(6).x, at(5).x, '停頓結束後車子才又動起來');
  // 停頓與無敵期間（5 ＋ 4 步），後面補上的子彈穿過去沒有任何傷害；無敵一結束才再扣血。
  for (let offset = 1; offset <= 9; offset++) assert.equal(at(offset).hp, at(0).hp, `第 ${offset} 步還在停頓或無敵`);
  assert.ok(at(10).hp < at(9).hp, '無敵結束後又能被打中');
  // 擊退從停頓結束後開始，連續 3 步。
  assert.deepEqual([6, 7, 8, 9].map(offset => at(offset).knock), [2, 1, 0, 0]);
});

test('被打中：擊退是額外往遠離攻擊的方向推，推的距離隨重量變小，之後不再位移', () => {
  const knocked = patch => {
    const { battle, own, dummy, spawn } = lab({ weapons: { vulcan: { hitStop: 1, invuln: 0, knockSteps: 3, knockForce: 512 } }, ...patch });
    place(dummy, spawn.x, spawn.y, Math.PI);
    place(own, spawn.x + 120, spawn.y, Math.PI);
    battle.setInput('host', press);
    let hit = 0;
    let moved = null;
    for (let step = 1; step <= 30; step++) {
      const hp = dummy.hp;
      battle.step();
      if (dummy.hp < hp && !hit) hit = step;
      // 擊退剛結束的那一步量位移（之後固定靶會慢慢回原位）。
      if (hit && !moved && !dummy.knock && !dummy.pending && dummy.hitStop === 0 && step > hit + 1) moved = { dx: dummy.x - spawn.x, dy: dummy.y - spawn.y };
    }
    assert.ok(hit && moved);
    return { ...moved, weight: dummy.weight };
  };
  const light = knocked();
  assert.equal(light.weight, 225);
  // 每步推 力 ÷ 256 × 重量倍率（512 － 重量）÷ 256 點，攻擊從東邊來所以往西推。
  assert.ok(Math.abs(light.dx + 3 * 512 / 256 * (512 - 225) / 256) < 1e-6, `往西推了 ${light.dx}`);
  assert.ok(Math.abs(light.dy) < 1e-6);
  const heavy = knocked({ cars: { buggy: { weight: 420 } } });
  assert.equal(heavy.weight, 425);
  assert.ok(heavy.dx < 0 && heavy.dx > light.dx, '比較重的車被推得比較近');
  assert.ok(Math.abs(heavy.dx + 3 * 512 / 256 * .5) < 1e-6, '重量倍率有下限 0.5');
});

test('被打中：只有真的受傷才會停頓，30mm 火神砲打中固定停頓 1 步、沒有無敵', () => {
  const { battle, own, dummy, spawn } = lab();
  place(dummy, spawn.x, spawn.y, Math.PI);
  place(own, spawn.x + 120, spawn.y, Math.PI);
  battle.setInput('host', press);
  let stops = 0;
  let maxInvuln = 0;
  const hits = [];
  for (let step = 1; step <= 20; step++) {
    if (hits.length) probe(battle, own, dummy);
    const hp = dummy.hp;
    battle.step();
    if (dummy.hitStop > 0 && (!hits.length || (hits.length === 1 && dummy.hp === hp))) stops++;
    maxInvuln = Math.max(maxInvuln, dummy.invuln);
    if (dummy.hp < hp) hits.push(step);
  }
  assert.equal(vulcan.hitStop, 1);
  assert.equal(vulcan.invuln, 0);
  assert.equal(stops, 1);
  assert.equal(maxInvuln, 0, '被 30mm 打中沒有無敵時間');
  // 停頓只有 1 步，沒有無敵，所以緊接著的下一發在停頓結束那一步就又打得中。
  assert.deepEqual(hits.slice(0, 2).map((step, index, all) => index ? step - all[0] : 0), [0, 2]);
});

test('敵人的武器暫時不耗彈藥：連射超過 100 發之後仍然會開火', () => {
  const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(4));
  const own = battle.cars.find(car => car.team === 0);
  const turret = battle.cars.find(car => car.role === 'turret');
  battle.cars = [own, turret];
  own.hp = own.maxHp = 1e12;
  own.guns[1].auto = false;
  const { x, y } = battle.arena.spawn;
  place(own, x, y, 0);
  place(turret, x + 200, y, Math.PI);
  turret.attack = 0;
  let late = 0;
  let fired = 0;
  for (let step = 0; step < 14 * 140; step++) {
    battle.step();
    own.x = x; // 被打退的車搬回原位，讓靶車一直打得到
    own.y = y;
    fired += battle.shots.filter(shot => shot.team === 1 && shot.flown < shot.pitch + 1e-9).length;
    if (step >= 14 * 120) late += battle.shots.filter(shot => shot.team === 1).length;
  }
  assert.ok(fired > 100, `一共只打出 ${fired} 發`);
  assert.ok(late > 0, '第 120 發以後敵人沒有再開火');
  assert.notEqual(turret.guns[1].ammo, 0);
});

test('練習場的靶被打倒就地重置：致命一擊不再套用停頓、無敵與擊退', () => {
  const stun = { weapons: { vulcan: { hitStop: 5, invuln: 4, knockSteps: 3, knockForce: 512 } } };
  const { battle, own, dummy, spawn } = lab(stun);
  place(dummy, spawn.x, spawn.y, 0);
  place(own, spawn.x + 120, spawn.y, Math.PI);
  dummy.hp = 100;
  battle.setInput('host', press);
  run(battle, 20);
  assert.equal(dummy.hp, dummy.maxHp, '靶倒下後重置');
  assert.deepEqual([dummy.hitStop, dummy.invuln, dummy.pending, dummy.knock], [0, 0, null, null]);
  assert.deepEqual([dummy.x, dummy.y], [spawn.x, spawn.y]);
  // 撞死也一樣：靶重置後沒有停頓，撞的那一台照常停頓。
  const crash = ram(1184, { dummyHp: 1 });
  assert.equal(crash.dummy.hp, crash.dummy.maxHp);
  assert.deepEqual([crash.dummy.hitStop, crash.dummy.pending], [0, null]);
  assert.ok(crash.own.hitStop > 0);
});

test('固定靶被打退後會慢慢回到原位：擊退看得到，連續被打也不會越飄越遠', () => {
  const knock = { weapons: { vulcan: { hitStop: 1, invuln: 0, knockSteps: 3, knockForce: 512 } } };
  const { battle, own, dummy, spawn } = lab(knock);
  place(dummy, spawn.x, spawn.y, 0);
  place(own, spawn.x + 120, spawn.y, Math.PI);
  battle.setInput('host', press);
  let hit = 0;
  let pushed = 0;
  for (let step = 1; step <= 40; step++) {
    const hp = dummy.hp;
    battle.step();
    if (dummy.hp < hp && !hit) hit = step;
    if (hit && !dummy.knock && !pushed && dummy.hitStop === 0 && step > hit + 1) pushed = dummy.x - spawn.x;
  }
  assert.ok(pushed < -1, `擊退要看得到，實際 ${pushed}`);
  assert.ok(Math.abs(dummy.x - spawn.x) < 1e-9 && Math.abs(dummy.y - spawn.y) < 1e-9, '之後回到原位');
  // 持續開火：每 14 步打一次，位移始終在一次擊退的範圍內。
  const sustained = lab(knock);
  place(sustained.dummy, sustained.spawn.x, sustained.spawn.y, 0);
  place(sustained.own, sustained.spawn.x + 120, sustained.spawn.y, Math.PI);
  sustained.own.guns[1].auto = true;
  let farthest = 0;
  for (let step = 0; step < 600; step++) {
    sustained.battle.step();
    farthest = Math.max(farthest, Math.hypot(sustained.dummy.x - sustained.spawn.x, sustained.dummy.y - sustained.spawn.y));
  }
  assert.ok(farthest > 1 && farthest < 12, `最遠離開原位 ${farthest}`);
});

// 撞擊：own 以 speed 從西邊撞向靶車（靶車車頭朝 facing）。
function ram(speed, { gap = 100, throttle = 1, weights, facing = 0, dummyHp } = {}) {
  const { battle, own, dummy, spawn } = lab();
  place(dummy, spawn.x + gap / 2, spawn.y, facing);
  if (dummyHp) dummy.hp = dummyHp;
  const startHp = dummy.hp;
  place(own, spawn.x - gap / 2, spawn.y, 0, speed);
  if (weights) [own.weight, dummy.weight] = weights;
  let contact = null;
  for (let step = 1; step <= 60 && !contact; step++) {
    battle.setInput('host', { throttle, turn: 0, aim: null, fire: 0, press: 0 });
    battle.step();
    if (own.hp < own.maxHp || dummy.hp !== startHp || own.hitStop > 0 || dummy.hitStop > 0) contact = step;
  }
  assert.ok(contact, '沒有撞上');
  return { battle, own, dummy, contact };
}

test('車撞車：傷害 ＝ 衝撞力 × 速度係數 × 重量係數 ÷ 2 － 被撞那一面的裝甲，兩台車都停頓', () => {
  const { battle, own, dummy } = ram(1184);
  // 同重量、剛好在基準極速時兩個係數都是 1，傷害 ＝ 衝撞力 768 ÷ 2 － 對方後裝甲 101。
  assert.equal(dummy.maxHp - dummy.hp, 768 / 2 - buggy.armor.rear);
  // 靜止的靶撞回來的力道很小（速度係數 0.25），打不穿越野車的前裝甲 144，不扣血。
  assert.equal(own.hp, own.maxHp);
  // 兩台車都停頓：速度越快停得越久。
  assert.equal(dummy.hitStop, Math.floor(256 / 32) + 1);
  assert.equal(own.hitStop, Math.floor(64 / 32) + 1);
  for (const car of battle.view().cars) assert.equal(car.stun, 1);
  // 黏在一起推擠時同一次接觸只算一次。
  const hp = dummy.hp;
  for (let step = 0; step < 40; step++) {
    battle.setInput('host', { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 });
    battle.step();
  }
  assert.equal(dummy.hp, hp);
});

test('車撞車：撞到對方車頭（前裝甲）時扣前裝甲，傷害仍大於 0', () => {
  const { dummy, own } = ram(1184, { facing: Math.PI });
  assert.equal(dummy.maxHp - dummy.hp, 768 / 2 - buggy.armor.front);
  assert.ok(dummy.maxHp - dummy.hp > 0);
  assert.equal(own.hp, own.maxHp);
  assert.equal(dummy.hitStop, Math.floor(256 / 32) + 1);
});

test('車撞車：撞得慢就傷不到對方（但仍會停頓），重的車撞輕的車比較痛', () => {
  const slow = ram(300, { gap: 50, throttle: 0 });
  assert.equal(slow.dummy.hp, slow.dummy.maxHp);
  assert.ok(slow.dummy.hitStop > 0 && slow.own.hitStop > 0);
  // 重量係數 ＝（自己的重量 － 對方的重量）÷ 2 ＋ 256：重的撞輕的 ×356÷256，輕的撞重的 ×206÷256。
  const lost = ({ dummy }) => dummy.maxHp - dummy.hp;
  assert.equal(lost(ram(1184, { weights: [425, 225] })), 768 * 356 / 256 / 2 - buggy.armor.rear);
  assert.equal(lost(ram(1184, { weights: [125, 225] })), 768 * 206 / 256 / 2 - buggy.armor.rear);
});

test('車撞車：對方在無敵或停頓中撞上不受傷，車撞牆則大幅減速且不扣血', () => {
  const throttle = { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 };
  for (const state of [{ invuln: 99 }, { hitStop: 99 }]) {
    const { battle, own, dummy, spawn } = lab();
    place(dummy, spawn.x + 60, spawn.y, 0);
    place(own, spawn.x - 40, spawn.y, 0, 1184);
    Object.assign(dummy, state);
    for (let step = 0; step < 40; step++) {
      battle.setInput('host', throttle);
      battle.step();
    }
    assert.equal(dummy.hp, dummy.maxHp, `${Object.keys(state)[0]} 時不受傷`);
    assert.ok(own.x > spawn.x - 40 + 20, '撞上之前確實開過去了');
  }
  const { battle, own } = lab();
  const wall = eastWall(battle.arena, 600, 444);
  place(own, wall - 60, 444, 0, 1184);
  for (let step = 0; step < 60; step++) {
    battle.setInput('host', throttle);
    battle.step();
  }
  assert.equal(own.hp, own.maxHp, '撞牆不扣血');
  assert.ok(own.x + own.radius <= wall);
  assert.ok(own.speed < 1184 / 2, `撞牆後速度 ${own.speed} 應該大幅下降`);
});

// 直線起步：重量 weight 的越野車全油門，回傳每一步結束時的速度。
function launch(weight, steps = 120) {
  const { battle, own, spawn } = lab({ cars: { buggy: { weight: weight - 5 } } });
  battle.cars = [own];
  place(own, spawn.x, spawn.y, 0);
  assert.equal(own.weight, weight);
  const speeds = [];
  const xs = [];
  for (let step = 0; step < steps; step++) {
    battle.setInput('host', { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 });
    battle.step();
    speeds.push(own.speed);
    xs.push(own.x - spawn.x);
    own.x = spawn.x; // 場地不夠長，每步搬回原點，當作一條沒有盡頭的直路
  }
  return { speeds, xs, own };
}

test('越野車最高速 1184（每步 4.625 點）：全油門直線加速到頂後每步移動 1184 ÷ 256', () => {
  const { speeds, xs } = launch(225, 200);
  assert.equal(buggy.maxSpeed, 1184);
  assert.equal(speeds.at(-1), 1184);
  assert.ok(Math.abs(xs.at(-1) - 4.625) < 1e-9);
  assert.equal(1184 / 256, 4.625);
  assert.ok(speeds.every(speed => speed <= 1184));
});

test('越野車起步加速照攻略：含原作預設裝備重 272 時每步約 +21、全程不減弱、不到 1 秒到極速', () => {
  // 攻略「載具篇」：每步加速 ＝ 加速度 23 × 256 ÷ 重量 272（原作取整數得 21），0 到極速約 0.95 秒。
  const { speeds } = launch(272, 80);
  const steps = speeds.map((speed, index) => speed - (speeds[index - 1] ?? 0));
  assert.ok(steps.slice(0, 54).every(step => Math.abs(step - 23 * 256 / 272) < .01), '加速度中途變了');
  assert.equal(speeds.indexOf(1184) + 1, 55);
});

test('越野車起步加速：開局帶預設裝備就是 272，和攻略一致', () => {
  const { battle, own, spawn } = lab(undefined, 9, 'buggy', true);
  battle.cars = [own];
  place(own, spawn.x, spawn.y, 0);
  assert.equal(own.weight, 272);
  battle.setInput('host', { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 });
  battle.step();
  assert.ok(Math.abs(own.speed - 23 * 256 / 272) < 1e-9);
});

test('重量：越重的車加速、煞車、滑行與轉向都按比例變慢，但極速不變', () => {
  const light = launch(225, 300);
  const heavy = launch(450, 300);
  assert.ok(Math.abs(light.speeds[0] / heavy.speeds[0] - 2) < 1e-9, '加速度與重量成反比');
  assert.equal(light.speeds.at(-1), heavy.speeds.at(-1), '極速不受重量影響');
  assert.equal(heavy.speeds.at(-1), 1184);

  const brake = weight => {
    const { battle, own, spawn } = lab({ cars: { buggy: { weight: weight - 5 } } });
    battle.cars = [own];
    place(own, spawn.x, spawn.y, 0, 1000);
    battle.setInput('host', { throttle: -1, turn: 0, aim: null, fire: 0, press: 0 });
    battle.step();
    return 1000 - own.speed;
  };
  assert.ok(Math.abs(brake(225) / brake(450) - 2) < 1e-9, '煞車與重量成反比');
  const coast = weight => {
    const { battle, own, spawn } = lab({ cars: { buggy: { weight: weight - 5 } } });
    battle.cars = [own];
    place(own, spawn.x, spawn.y, 0, 1000);
    battle.step();
    return 1000 - own.speed;
  };
  assert.ok(Math.abs(coast(225) / coast(450) - 2) < 1e-9, '放開油門的滑行減速與重量成反比');
  const turn = weight => {
    const { battle, own, spawn } = lab({ cars: { buggy: { weight: weight - 5 } } });
    battle.cars = [own];
    place(own, spawn.x, spawn.y, 0, 600);
    battle.setInput('host', { throttle: 1, turn: 1, aim: null, fire: 0, press: 0 });
    battle.step();
    return own.angle;
  };
  assert.ok(turn(225) > 0 && Math.abs(turn(225) / turn(450) - 2) < 1e-9, '轉向與重量成反比');
});

test('輪胎車會甩尾：行進方向和車頭可以不同，車沿著行進方向走，車頭轉向後行進方向以抓地力追上，越快追得越慢', () => {
  const gapAfter = (speed, weight = 225) => {
    const { battle, own, spawn } = lab({ cars: { buggy: { weight: weight - 5 } } });
    battle.cars = [own];
    place(own, spawn.x, spawn.y, 0, speed);
    own.moveAngle = 40 * Math.PI / 180; // 例如撞到東西被打偏後，車頭與行進方向差 40 度
    const gaps = [];
    for (let step = 0; step < 40; step++) {
      battle.setInput('host', { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 });
      const from = { x: own.x, y: own.y };
      battle.step();
      gaps.push(own.moveAngle * 180 / Math.PI);
      // 車實際往行進方向移動，不是車頭方向。
      const travel = Math.atan2(own.y - from.y, own.x - from.x);
      assert.ok(angleGap(travel, own.moveAngle) < 1e-9);
      own.x = spawn.x;
      own.y = spawn.y;
    }
    return gaps;
  };
  const slow = gapAfter(400);
  const fast = gapAfter(1184);
  // 每步追 抓地力 8 度 ×（油門倍率 0.75）；超過 512 的速度每多 128 少 1 度。
  assert.ok(Math.abs(slow[0] - (40 - 6)) < 1e-9, `低速每步追 6 度，實際 ${40 - slow[0]}`);
  assert.ok(Math.abs(fast[0] - (40 - 2.0625)) < 1e-6, `極速每步追 2.0625 度，實際 ${40 - fast[0]}`);
  assert.ok(slow.findIndex(gap => gap < .01) < fast.findIndex(gap => gap < .01), '越快越慢追上');
  assert.ok(fast.at(-1) < .01 && slow.at(-1) < .01, '最後行進方向追上車頭');
  // 重量輕的車轉向比抓地力快，轉彎時行進方向會落後車頭。
  const { battle, own, spawn } = lab({ cars: { buggy: { weight: 135 } } });
  battle.cars = [own];
  place(own, spawn.x, spawn.y, 0, 1184);
  for (let step = 0; step < 12; step++) {
    battle.setInput('host', { throttle: 1, turn: 1, aim: null, fire: 0, press: 0 });
    battle.step();
    own.x = spawn.x;
    own.y = spawn.y;
  }
  assert.ok(angleGap(own.angle, own.moveAngle) > 5 * Math.PI / 180, '輕的車轉彎甩尾');
});

test('子彈：打得到敵人、隊友與別台車，只有發射它的那台不會被打到', () => {
  const players = players4().slice(0, 2);
  for (const player of players) for (const item of player.slots) if (item) item.auto = false;
  const battle = new Battle(players, 1, 'test', 0, seeded(4));
  const [one, two] = battle.cars.filter(car => car.team === 0);
  battle.cars = [one, two];
  const { x, y } = battle.arena.spawn;
  place(one, x, y, 0);
  place(two, x + 90, y, Math.PI);
  battle.setInput(one.id, press);
  run(battle, 20);
  assert.equal(one.hp, one.maxHp);
  assert.equal(two.maxHp - two.hp, vulcan.damage - buggy.armor.front, '隊友被打中');
  // 子彈放在自己身上也不會打到自己。
  battle.shots.push({ ...battle.tuning.weapons.vulcan, id: 999, owner: one.id, team: 0, key: 'vulcan', x: one.x, y: one.y, angle: 0, damage: vulcan.damage, pitch: 12.5, flown: 0 });
  run(battle, 3);
  assert.equal(one.hp, one.maxHp);
});

test('子彈：敵人打出去的子彈也會打到擋在中間的其他敵人', () => {
  const players = players4().slice(0, 1);
  const battle = new Battle(players, 1, 'test', 0, seeded(4));
  const [own] = battle.cars.filter(car => car.team === 0);
  const [dummy, turret] = battle.cars.filter(car => car.team === 1);
  battle.cars = [own, dummy, turret];
  for (const gun of own.guns) if (gun) gun.auto = false;
  const { x, y } = battle.arena.spawn;
  place(own, x, y, 0);
  place(dummy, x + 90, y, Math.PI);
  place(turret, x + 190, y, Math.PI);
  turret.attack = 0;
  run(battle, 30);
  const lost = dummy.maxHp - dummy.hp;
  assert.ok(lost > 0 && lost % (vulcan.damage - buggy.armor.rear) === 0, `靶車被敵人的子彈打到（從背後）：${lost}`);
  assert.equal(own.hp, own.maxHp, '子彈被中間的敵人擋下');
});

test('電腦敵人：朝玩家開過來並開火，玩家不還手就會被打倒', () => {
  const battle = new Battle(players4().slice(0, 1), 1, 'battle', 0, seeded(3), undefined, 'wasteland');
  battle.started = 0;
  const own = battle.cars.find(car => car.team === 0);
  const [enemy] = battle.cars.filter(car => car.team === 1);
  asBuggy(battle, enemy); // 車種是隨機的，固定成越野車
  // 全部關掉自動開火：玩家完全不還手（自動的電鋸會把靠近的敵人鋸掉）。
  for (const gun of own.guns) if (gun) gun.auto = false;
  const start = Math.hypot(enemy.x - own.x, enemy.y - own.y);
  let nearest = start;
  let fired = 0;
  // 要先打爆車、再打倒跳出來的駕駛；電腦車沒有尋路，駕駛站在牆邊時要繞很久（票券 26 處理）。
  for (let step = 0; step < 60 * 360 && !battle.result; step++) {
    battle.step();
    nearest = Math.min(nearest, Math.hypot(enemy.x - own.x, enemy.y - own.y));
    fired = Math.max(fired, battle.shots.filter(shot => shot.team === 1).length);
  }
  assert.ok(start >= 400);
  assert.ok(nearest < start / 2, '敵人沒有靠近');
  assert.ok(fired > 0, '敵人沒有開火');
  assert.equal(battle.result, 'loss');
});

test('試車場發射靶：目標不在正前方 40 度內就不開火，內外側各測一次', () => {
  const shotsWhenOff = offset => {
    const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(3), undefined, 'wasteland');
    const own = battle.cars.find(car => car.team === 0);
    const enemy = battle.cars.find(car => car.role === 'turret');
    battle.cars = [own, enemy];
    own.guns[1].auto = false;
    const { x, y } = battle.arena.spawn;
    place(own, x, y, 0);
    // 敵車在玩家東邊，車頭正對玩家是朝西（π）；再偏 offset 度。
    place(enemy, x + 200, y, Math.PI + offset * Math.PI / 180);
    enemy.attack = 0;
    battle.step();
    return battle.shots.filter(shot => shot.team === 1 && shot.key === 'vulcan').length;
  };
  assert.equal(defaultTuning().enemy.fireAngle, 40);
  for (const offset of [0, 39, -39]) assert.equal(shotsWhenOff(offset), 1, `偏 ${offset} 度要開火`);
  for (const offset of [41, -41, 90, 180]) assert.equal(shotsWhenOff(offset), 0, `偏 ${offset} 度不開火`);
});

test('敵人數量：單人 1～3 台隨樓層增加，菁英戰多 1 台，每多一位玩家多 1 台，數字都在數值表', () => {
  const count = (size, floor, type = 'battle', patch) =>
    new Battle(players4().slice(0, size), floor, type, 0, seeded(floor), patch).cars.filter(car => car.team === 1).length;
  assert.deepEqual(defaultTuning().battle.enemyCountFloors, [5, 10]);
  assert.deepEqual([1, 4, 5, 9, 10, 15].map(floor => count(1, floor)), [1, 1, 2, 2, 3, 3]);
  assert.deepEqual([1, 5, 10].map(floor => count(1, floor, 'elite')), [2, 3, 4]);
  assert.deepEqual([1, 2, 3, 4].map(size => count(size, 1)), [1, 2, 3, 4]);
  assert.deepEqual([1, 2].map(size => count(size, 10, 'elite')), [4, 5]);
  assert.equal(count(1, 1, 'battle', { battle: { enemyCountElite: 3, enemyCountFloors: [1] } }), 2);
  assert.equal(count(1, 1, 'elite', { battle: { enemyCountElite: 3, enemyCountFloors: [1] } }), 5);
});

test('BOSS：一台原作車，血量是一般車的 3 倍，每多一位玩家再加 1 倍，車種從現有的車挑', () => {
  const bossOf = size => new Battle(players4().slice(0, size), 15, 'boss', 0, seeded(5)).cars.filter(car => car.team === 1);
  assert.deepEqual([1, 2, 3, 4].map(size => bossOf(size).length), [1, 1, 1, 1]);
  assert.deepEqual([1, 2, 3, 4].map(size => bossOf(size)[0].maxHp), [3, 4, 5, 6].map(times => 32768 * times));
  assert.ok(bossOf(1).every(car => car.kind === BOSSES[0].id && car.hp === car.maxHp));
  assert.deepEqual(BOSSES.map(boss => boss.id), ['buggy', 'rally', 'roller', 'trike', 'bus', 'mbt', 'hover', 'mcannon', 'tkreis']);
  for (const [index, { id }] of BOSSES.entries()) {
    const [car] = new Battle(players4().slice(0, 1), 15, 'boss', index, seeded(5)).cars.filter(entry => entry.team === 1);
    assert.deepEqual([car.kind, car.maxHp, car.hp], [id, 32768 * 3, 32768 * 3]);
  }
  const picked = new Set();
  for (let seed = 1; seed <= 100; seed++) {
    const session = new Session(profile, 1, seeded(seed));
    session.dispatch('host', { type: 'ready' });
    assert.ok(Number.isInteger(session.boss) && session.boss >= 0 && session.boss < BOSSES.length);
    picked.add(session.boss);
  }
  assert.deepEqual([...picked].sort(), BOSSES.map((_, index) => index));
});

// 兩位玩家：第一位車被打爆、駕駛已經倒地；敵車只剩一台不動不打的。
function downedPair() {
  const battle = new Battle(players4().slice(0, 2), 1, 'battle', 0, seeded(3), undefined, 'wasteland');
  battle.started = 0;
  const [first, mate] = battle.cars.filter(car => car.team === 0);
  const foe = battle.cars.find(car => car.team === 1);
  foe.role = 'dummy';
  battle.cars = [first, mate, foe];
  for (const car of [first, mate]) for (const gun of car.guns.filter(Boolean)) gun.auto = false;
  first.hp = 0;
  battle.step();
  const down = battle.driverOf(first.id);
  Object.assign(down, { hp: 0, air: 0, invuln: 0 });
  return { battle, first, mate, foe, down };
}
const hopKey = (battle, car, extra = {}) => battle.setInput(car.id, { ...pad(0, 0), board: true, ...extra });
// 在場上放一台不動不打的敵車。
function dummyFoe(battle) {
  const { spawn } = battle.arena;
  const foe = battle.enemy('buggy', spawn.x + 300, spawn.y, 'floor', 'dummy');
  battle.cars.push(foe);
  return foe;
}

test('救援：開車靠近沒有用，隊友要下車走到旁邊；2.5 秒後以 25% 血量救起', () => {
  const { battle, mate, down } = downedPair();
  place(mate, down.x + 40, down.y, 0);
  run(battle, 200);
  assert.deepEqual([down.hp, down.revive], [0, 0], '坐在車上救不了');
  hopKey(battle, mate);
  battle.step();
  const rescuer = battle.driverOf(mate.id);
  assert.ok(rescuer && mate.empty);
  Object.assign(rescuer, { x: down.x + 25, y: down.y });
  let steps = 0;
  while (down.hp === 0 && steps < 300) { battle.step(); steps++; }
  assert.ok(steps >= 149 && steps <= 152, `救起花了 ${steps} 步`);
  assert.equal(down.hp, Math.ceil(defaultTuning().battle.driverHp * defaultTuning().battle.reviveHpFraction));
});

test('下車再回車：按一次下車、貼著車再按一次上車，車與駕駛的血量照舊', () => {
  const { battle, own } = alone('buggy');
  battle.type = 'battle';
  dummyFoe(battle);
  Object.assign(own, { hp: 20000, driverHp: 3000 });
  hopKey(battle, own);
  battle.step();
  const driver = battle.driverOf(own.id);
  assert.deepEqual([own.empty, driver.hp, own.hp], [true, 3000, 20000]);
  // 走遠了按也上不了車。
  const from = { x: driver.x, y: driver.y };
  const away = Math.sign(driver.y - own.y) || 1;
  battle.setInput(own.id, { ...pad(-away, 0, { rotate: 0 }), board: false });
  run(battle, 60);
  near(Math.hypot(driver.x - from.x, driver.y - from.y), 120, '每秒走 120 點');
  hopKey(battle, own);
  battle.step();
  assert.ok(own.empty && battle.driverOf(own.id), '太遠上不了車');
  Object.assign(driver, from);
  hopKey(battle, own);
  battle.step();
  assert.deepEqual([own.empty, battle.driverOf(own.id), own.driverHp, own.hp], [false, undefined, 3000, 20000]);
});

test('下車後的車：沒人開就停下來、不開火，電腦也不瞄準它', () => {
  const { battle, own } = alone('buggy');
  battle.type = 'battle';
  dummyFoe(battle);
  own.speed = 600;
  hopKey(battle, own, { fire: 63, press: 63 });
  run(battle, 120);
  assert.deepEqual([own.speed, targetable(own)], [0, false]);
  assert.ok(!battle.shots.some(shot => shot.owner === own.id));
});

test('步行駕駛：沒有裝甲，30mm 火神砲打 6 發倒地；車撞到只在比走路快、朝著人開時才受傷', () => {
  const { battle, own } = alone('buggy');
  battle.type = 'battle';
  const foe = dummyFoe(battle);
  hopKey(battle, own);
  battle.step();
  const driver = battle.driverOf(own.id);
  const { damage } = defaultTuning().weapons.vulcan;
  assert.equal(Math.ceil(driver.maxHp / damage), 5);
  const shot = { attackKind: 'shell', damage, hitStop: 0, invuln: 0, knockSteps: 0, knockForce: 0 };
  for (let hit = 0; hit < 5; hit++) {
    assert.ok(driver.hp > 0, `第 ${hit + 1} 發之前還站著`);
    battle.strike(driver, shot, 'front', own);
    Object.assign(driver, { hitStop: 0, recover: false, pending: null });
  }
  assert.equal(driver.hp, 0);

  Object.assign(driver, { hp: driver.maxHp });
  const rush = speed => {
    Object.assign(driver, { hp: driver.maxHp, x: foe.x + foe.radius, y: foe.y, hitStop: 0, invuln: 0, recover: false, pending: null, knock: null });
    Object.assign(foe, { speed, moveAngle: 0 });
    battle.trample([foe]);
    return driver.maxHp - driver.hp;
  };
  assert.equal(rush(400), 0, '比走路慢只是推開');
  assert.equal(rush(1000), defaultTuning().battle.runOverDamage);
  assert.equal(rush(-1000), 0, '往另一邊開不算撞');
});

test('敵人車爆後駕駛跳出來只會逃跑；敵車全毀就贏，不用打倒敵人駕駛', () => {
  const battle = new Battle(players4().slice(0, 1), 5, 'battle', 0, seeded(3), undefined, 'wasteland');
  battle.started = 0;
  const own = battle.cars.find(car => car.team === 0);
  for (const gun of own.guns.filter(Boolean)) gun.auto = false;
  const [first, second] = battle.cars.filter(car => car.team === 1);
  second.role = 'dummy';
  first.hp = 0;
  battle.step();
  const runner = battle.driverOf(first.id);
  assert.deepEqual([runner.team, targetable(runner), battle.result], [1, false, null]);
  run(battle, 60);
  Object.assign(runner, { x: own.x + 80, y: own.y });
  const before = Math.hypot(runner.x - own.x, runner.y - own.y);
  run(battle, 90);
  assert.ok(Math.hypot(runner.x - own.x, runner.y - own.y) > before + 60, '往遠離玩家的方向跑');
  assert.ok(!battle.shots.some(shot => shot.owner === runner.id));
  second.hp = 0;
  battle.step();
  assert.equal(battle.result, 'win');
});

test('駕駛的傷帶到下一場：打贏時倒地的只剩 1 血；大地圖花錢治滿，缺多少收多少', () => {
  const session = start(2);
  const { driverHp } = defaultTuning().battle;
  session.enter(session.route[2][0]);
  const battle = session.battle;
  battle.started = 0;
  const [one, two] = battle.cars.filter(car => car.team === 0);
  one.hp = 0;
  battle.step();
  Object.assign(battle.driverOf(one.id), { hp: 0 });
  two.driverHp = driverHp / 2;
  for (const car of battle.cars.filter(car => car.team === 1)) car.hp = 0;
  session.step(1 / 60);
  assert.equal(session.phase, 'map');
  const [host, guest] = session.players;
  assert.deepEqual([host.driverHp, guest.driverHp], [1, driverHp / 2]);
  assert.equal(session.healCost(guest), 1000);
  assert.equal(session.healCost(host), 2000);
  assert.match(campaign(session.view('host'), '', uiFor()), /治療駕駛/);
  host.money = 1500;
  session.dispatch('host', { type: 'heal', target: host.id });
  assert.deepEqual([host.driverHp, host.money], [1, 1500], '錢不夠不治');
  session.dispatch('host', { type: 'heal', target: guest.id });
  assert.deepEqual([guest.driverHp, host.money, session.healCost(guest)], [driverHp, 500, 0]);
  host.hp = session.maxHp(host);
  session.enter(session.route[2][0]);
  assert.equal(session.battle.cars.find(car => car.id === host.id).driverHp, 1);
});

test('試車場：下車的駕駛倒下就回到車上', () => {
  const { battle, own } = alone('buggy');
  hopKey(battle, own);
  battle.step();
  const driver = battle.driverOf(own.id);
  battle.damage(driver, driver.hp);
  battle.step();
  assert.deepEqual([own.empty, battle.drivers.length, own.driverHp], [false, 0, defaultTuning().battle.driverHp]);
});


test('數值表：戰鬥中把車身調大，貼著牆的車會挪到空位，不會卡在牆裡', () => {
  const { battle, own } = lab();
  const wall = eastWall(battle.arena, 400, 444);
  place(own, wall - own.radius - 1, 444, 0);
  assert.ok(!battle.blocked(own.x, own.y, own.radius));
  const before = own.radius;
  battle.setTuning({ cars: { buggy: { hit: { size: defaultTuning().cars.buggy.hit.size * 2 } } } });
  assert.ok(own.radius > before);
  assert.ok(!battle.blocked(own.x, own.y, own.radius), '車身還卡在牆裡');
  // 沒被牆卡到的車留在原地。
  const spot = [own.x, own.y];
  battle.setTuning({ cars: { buggy: { hit: { size: defaultTuning().cars.buggy.hit.size * 2 }, hp: 100 } } });
  assert.deepEqual([own.x, own.y], spot);
});

// 簡單的自動駕駛：全油門朝最近的敵車開過去並瞄準它（用的是玩家一般的輸入訊息）。
function pilot(session) {
  for (const player of session.players) {
    const view = session.battleFor(player.id).view();
    const own = view.cars.find(car => car.id === player.id);
    const foes = view.cars.filter(car => car.team === 1 && car.hp > 0);
    if (!own || own.hp <= 0 || !foes.length) { session.dispatch(player.id, neutralInput); continue; }
    const foe = foes.reduce((best, next) => Math.hypot(next.x - own.x, next.y - own.y) < Math.hypot(best.x - own.x, best.y - own.y) ? next : best);
    // 隊員按住越野車的護盾，減少兩車追同一個目標時互相炸傷。
    const fire = player.id === 'host' ? 0 : 1;
    session.dispatch(player.id, { ...neutralInput, throttle: 1, fire, aim: Math.atan2(foe.y - own.y, foe.x - own.x) });
  }
}

test('單人與 2 人各能打到 BOSS 並結束一局：中間用快速通關，BOSS 用真的子彈打', () => {
  // BOSS 的車種固定：自動駕駛只會直直追著開，打不打得完跟車種有關，這裡只要確認一局走得到底。
  for (const [size, runs] of [[1, [[1, 'buggy'], [2, 'buggy'], [3, 'bus'], [4, 'trike']]], [2, [[1, 'buggy'], [3, 'buggy'], [4, 'trike']]]]) {
    for (const [seed, kind] of runs) {
      const seen = playRun(seed, size, seed, true, kind);
      assert.equal(seen.boss.kind, kind);
      assert.equal(seen.boss.hp, 32768 * (size + 2), `${size} 人 BOSS 血量`);
      assert.ok(seen.phases.has('battle'));
    }
  }
});

// 只用玩家看到的畫面和正常操作。氣墊車按住隱形裝置，與最近的敵車保持距離。
function driveHoverTeam(session, ids) {
  const { cars } = session.view('host').battle;
  const foes = cars.filter(car => car.team === 1 && car.hp > 0);
  if (!foes.length) return;
  for (const id of ids) {
    const own = cars.find(car => car.id === id);
    if (!own?.hp) continue;
    const gap = car => Math.hypot(car.x - own.x, car.y - own.y);
    const target = foes.reduce((best, car) => gap(car) < gap(best) ? car : best);
    const aim = Math.atan2(target.y - own.y, target.x - own.x);
    const throttle = gap(target) > 250 ? 1 : gap(target) < 170 ? -1 : 0;
    session.dispatch(id, { ...neutralInput, throttle, aim, fire: 1 << 3 });
  }
}

for (const [size, seed] of [[1, 19], [2, 8]]) {
  test(`整局實戰：${size} 人用預設數值從第 1 層通關，每場都用一般操作打贏`, () => {
    const driver = { name: '車手', car: 'hover' };
    const session = new Session(driver, size, seeded(seed));
    const ids = size === 1 ? ['host'] : ['host', 'guest'];
    if (size === 2) assert.ok(session.join('guest', driver));
    for (const id of ids) session.dispatch(id, { type: 'ready' });
    session.step(3.1);
    const won = [];
    for (let floor = 1; floor <= 15; floor++) {
      const { phase, layer, current, route } = session.view('host');
      assert.equal(layer, floor);
      if (phase === 'battle') {
        for (let step = 0; step < 7200 && session.phase === 'battle'; step++) {
          if (step % 6 === 0) driveHoverTeam(session, ids);
          session.step(1 / 60);
        }
        assert.equal(session.phase, floor === 15 ? 'end' : 'map', `第 ${floor} 層`);
        won.push(floor);
      } else {
        for (const id of ids) {
          const view = session.view(id);
          if (phase === 'traveler') session.dispatch(id, { type: 'gift', key: view.self.options[0] });
          if (phase === 'shop') session.dispatch(id, { type: 'leaveShop' });
          if (phase === 'treasure') session.dispatch(id, { type: 'treasure', id: view.treasures.find(item => !item.claimant).id });
        }
      }
      if (floor === 15) break;
      const next = current.links.find(id => route[floor].some(node => node.id === id && node.type === 'normal')) ?? current.links[0];
      for (const id of ids) {
        const { self, players } = session.view(id);
        const { maxHp, brokenCannons } = players.find(player => player.id === id);
        const repairs = repairOptions(self.hp, maxHp, session.tuning.economy.repairPrices);
        const repair = repairs.filter(option => option.cost <= self.money).at(-1);
        if (repair) session.dispatch(id, { type: 'repair', target: id, steps: repair.steps });
        for (const cannon of brokenCannons) session.dispatch(id, { type: 'repairCannon', target: id, id: cannon.id });
        session.dispatch(id, { type: 'chooseNode', id: next });
      }
    }
    assert.deepEqual(won, [2, 3, 5, 6, 9, 11, 12, 14, 15]);
    for (const id of ids) assert.equal(session.view(id).outcome, 'win');
  });
}

test('單人一場普通戰：用真的子彈打倒 1 台敵車贏下來，拿錢回到路線圖', () => {
  const session = start();
  const battle = fight(session);
  for (const car of battle.cars.filter(entry => entry.team === 1)) car.attack = 0.8;
  for (let step = 0; step < 60 * 120 && session.phase === 'battle'; step++) {
    pilot(session);
    session.step(1 / 60);
  }
  assert.equal(session.phase, 'map');
  assert.equal(battle.result, 'win');
  assert.ok(session.players[0].hp > 0);
  assert.equal(session.players[0].money, 3000);
});

test('單人被 BOSS 打倒：一局以失敗結束，可返回車庫', () => {
  const session = start();
  // BOSS 的車種固定：電腦車沒有尋路，有些車種和場地的組合會卡在障礙物後面（票券 26 處理）。
  session.boss = BOSSES.findIndex(entry => entry.id === 'trike');
  const boss = session.route.flat().find(node => node.type === 'boss');
  session.enter(boss);
  session.battle.started = 0;
  for (const item of session.battle.cars.find(car => car.team === 0).guns) if (item) item.auto = false;
  for (let step = 0; step < 60 * 300 && session.phase === 'battle'; step++) session.step(1 / 60);
  assert.equal(session.phase, 'end');
  assert.equal(session.outcome, 'loss');
  session.dispatch('host', { type: 'exit' });
  assert.equal(session.phase, 'lobby');
});

test('舊的個人設定載入不出錯：舊的車換成越野車，起始武器與起始格忽略，名字、顏色、自動發射照舊', () => {
  const old = { name: '老玩家', car: 'axle', starter: 'arc', slot: 4, color: '#68b9ff', auto: false };
  assert.deepEqual(profileFrom(old), { name: '老玩家', car: 'buggy', auto: false, color: '#68b9ff' });
  for (const car of ['dart', 'ram', 'axle', 'hound', undefined, 7]) assert.equal(profileFrom({ name: '舊', car }).car, 'buggy');
  for (const junk of [undefined, null, 'x', 12, [], {}, { name: '  ' }, { name: 5, auto: 'no', color: 3 }]) {
    assert.deepEqual(profileFrom(junk, '新車手'), { name: '新車手', car: 'buggy' });
  }
  assert.equal(profileFrom({ name: 'あ'.repeat(30) }).name.length, 16);

  // 舊設定直接帶進房間：開局可以玩，不會出錯，換成新的車與預設裝備。
  const session = new Session(old, 2, seeded(51));
  session.join('guest-1', { name: '舊隊友', car: 'ram', starter: 'scatter', slot: 0 });
  const [host, guest] = session.players;
  assert.deepEqual([host.car, host.name, host.auto, guest.car], ['buggy', '老玩家', false, 'buggy']);
  for (const player of [host, guest]) assert.deepEqual(player.slots.map(item => item.key), ['shield', 'vulcan', 'clusterB', 'smoke', 'buzzsaw', 'bomb1lb']);
  assert.equal(session.view('host').players[1].car, 'buggy');
  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  assert.equal(session.phase, 'traveler');
  assert.doesNotThrow(() => campaign(session.view('guest-1'), 'ROOM01', uiFor()));
  // 其他設定（按鍵、音量、鏡頭）本來就容錯，舊檔也能讀。
  assert.equal(configFrom({ mode: 'mouse', volume: .5, camera: 'whole', keys: { mouse: { slots: ['KeyZ'] } } }).keys.mouse.slots[0], 'KeyZ');
});

test('名稱與圖像：越野車、30mm 火神砲、原作圖像，沒有圖時畫簡單方塊車', async () => {
  const { SPRITES } = await import('../game/sprites/index.mjs');
  const { paletteOf, directionOf, drawVehicle } = await import('../game/paint.mjs');
  const { icon } = await import('../game/icons.mjs');
  const { readFile } = await import('node:fs/promises');
  assert.equal(CARS.buggy.name, '越野車');
  assert.equal(WEAPONS.vulcan.name, '30mm 火神砲');
  assert.equal(BOSSES[0].name, '越野車（BOSS）');
  const png = async file => {
    const bytes = await readFile(new URL('../game/sprites/' + file, import.meta.url));
    assert.deepEqual([...bytes.subarray(1, 4)], [80, 78, 71]);
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  };
  const { cell, directions, colors, offsets } = SPRITES.buggy;
  assert.deepEqual([directions, colors, offsets.length], [32, 6, 32]);
  assert.deepEqual(await png('buggy.png'), [cell.width * directions, cell.height * colors]);
  assert.deepEqual(await png('vulcan.png'), [SPRITES.vulcan.width, SPRITES.vulcan.height]);
  assert.ok(SPRITES.buggy.image.endsWith('/buggy.png') && SPRITES.vulcan.image.endsWith('/vulcan.png'));
  // 車頭方向換成 32 個方向（0 朝上、順時針）。
  assert.deepEqual([-Math.PI / 2, 0, Math.PI / 2, Math.PI, -Math.PI, 3 * Math.PI / 2].map(directionOf), [0, 8, 16, 24, 24, 0]);
  assert.equal(directionOf(-Math.PI / 2 + 6 * Math.PI / 180), 1);
  // 玩家的 6 種顏色各對應一組調色盤，敵車用另一組。
  const palettes = COLORS.map(([, color]) => paletteOf(color));
  assert.equal(new Set(palettes).size, 6);
  assert.ok(palettes.every(index => index >= 0 && index < colors));
  assert.equal(paletteOf(defaultTuning().enemy.color), 4);
  // 圖示與繪製：沒有圖像載入（Node 測試環境）時退回簡單方塊，不丟錯。
  assert.match(icon('vulcan'), /<img class="bag-icon bag-sprite" src="[^"]*vulcan\.png"/);
  assert.match(icon('shield', WEAPONS.shield.name), /<span class="bag-icon bag-text"/);
  const calls = [];
  const context = new Proxy({}, { get: (_, name) => (...args) => { calls.push(name); }, set: () => true });
  assert.doesNotThrow(() => drawVehicle(context, { x: 10, y: 10, angle: 1, color: '#ff716b', radius: 15, hp: 5, maxHp: 10 }));
  assert.ok(calls.includes('fill') || calls.includes('fillRect'));
});

test('車庫的車：圖還沒載完先畫方塊車，載完自動重畫成原作圖像', async () => {
  // 加查詢字串拿一份全新的模組，才不會把假的圖像留在快取裡給別的測試用。
  const { drawGarage } = await import('../game/paint.mjs?garage');
  const saved = globalThis.Image;
  const images = [];
  globalThis.Image = class {
    constructor() { Object.assign(this, { complete: false, naturalWidth: 0, listeners: [] }); images.push(this); }
    addEventListener(type, listener) { if (type === 'load') this.listeners.push(listener); }
    load() { Object.assign(this, { complete: true, naturalWidth: 1 }); for (const listener of this.listeners.splice(0)) listener(); }
  };
  try {
    const calls = [];
    const context = new Proxy({}, { get: (_, name) => () => { calls.push(name); }, set: () => true });
    const canvas = { width: 216, height: 150, getContext: () => context };
    drawGarage(canvas, 'buggy', '#ff716b');
    assert.ok(!calls.includes('drawImage'));
    calls.length = 0;
    images[0].load();
    assert.ok(calls.includes('drawImage'), '圖載完要自己重畫');
    calls.length = 0;
    drawGarage(canvas, 'buggy', '#ff716b');
    assert.ok(calls.includes('drawImage'));
    assert.equal(images[0].listeners.length, 0, '圖已經載好就不再等');
  } finally {
    if (saved === undefined) delete globalThis.Image; else globalThis.Image = saved;
  }
});

// 5 台輪胎車的原作數值（vehicle_params／vehicle_physics 的預設改造等級、分析報告 9.10 的碰撞區與 9.13 的容量）。
// 轉向的 amount 是原作的最大轉向量（懸吊等級 3）。
const ORIGINAL_CARS = {
  buggy: {
    hp: 32768, front: 2, rear: 2, weight: 220, armor: { front: 144, rear: 101 },
    hit: { size: 230, scale: 208, frontRadius: 5376, rearRadius: 5376, frontOffset: -1536, rearOffset: 1024 },
    maxSpeed: 1184, reverseSpeed: 896, accel: 23, reverseAccel: 72, brake: 23, coast: 6,
    steer: { amount: 36, low: 64, high: 38, throttle: 192 / 256, reverse: 160 / 256, minSpeed: 16 },
    grip: { base: 8, lossSpeed: 512, lossStep: 128, wall: 11 }, refSpeed: 1184, ramPower: 768,
  },
  rally: {
    hp: 32768, front: 3, rear: 3, weight: 230, armor: { front: 259, rear: 156 },
    hit: { size: 332, scale: 208, frontRadius: 3840, rearRadius: 3840, frontOffset: -1024, rearOffset: 3840 },
    maxSpeed: 1456, reverseSpeed: 1152, accel: 21, reverseAccel: 81, brake: 72, coast: 11,
    steer: { amount: 22, low: 68, high: 54, throttle: 204 / 256, reverse: 188 / 256, minSpeed: 16 },
    grip: { base: 8, lossSpeed: 912, lossStep: 128, wall: 11 }, refSpeed: 1456, ramPower: 800,
  },
  roller: {
    hp: 32768, front: 3, rear: 4, weight: 380, armor: { front: 404, rear: 256 },
    hit: { size: 440, scale: 208, frontRadius: 3840, rearRadius: 3840, frontOffset: -2560, rearOffset: 2816 },
    maxSpeed: 1536, reverseSpeed: 544, accel: 7, reverseAccel: 52, brake: 11, coast: 3,
    steer: { amount: 11, low: 85, high: 76, throttle: 247 / 256, reverse: 218 / 256, minSpeed: 16 },
    grip: { base: 7, lossSpeed: 592, lossStep: 128, wall: 11 }, refSpeed: 1344, ramPower: 1088,
  },
  trike: {
    hp: 32768, front: 1, rear: 3, weight: 256, armor: { front: 240, rear: 432 },
    hit: { size: 256, scale: 208, frontRadius: 4096, rearRadius: 4608, frontOffset: -3584, rearOffset: 3328 },
    maxSpeed: 1184, reverseSpeed: 896, accel: 23, reverseAccel: 72, brake: 23, coast: 6,
    steer: { amount: 36, low: 64, high: 38, throttle: 192 / 256, reverse: 160 / 256, minSpeed: 16 },
    grip: { base: 8, lossSpeed: 512, lossStep: 128, wall: 11 }, refSpeed: 1184, ramPower: 768,
  },
  bus: {
    hp: 32768, front: 4, rear: 3, weight: 488, armor: { front: 464, rear: 416 },
    hit: { size: 420, scale: 208, frontRadius: 4608, rearRadius: 4608, frontOffset: -2304, rearOffset: 6656 },
    maxSpeed: 1120, reverseSpeed: 832, accel: 62, reverseAccel: 80, brake: 148, coast: 18,
    steer: { amount: 29, low: 87, high: 85, throttle: 241 / 256, reverse: 222 / 256, minSpeed: 16 },
    grip: { base: 9, lossSpeed: 992, lossStep: 128, wall: 11 }, refSpeed: 1056, ramPower: 768,
  },
  // 履帶、氣墊、全方向車：vehicle_params 的預設改造等級、vehicle_physics 的重量與碰撞區、分析報告 9.13 的容量。
  // pivot 是原作的轉動中心（物件類型表 +8 資料，碰撞圓位置要扣掉它），這 4 台才有。
  mbt: {
    hp: 32768, front: 4, rear: 0, weight: 512, armor: { front: 366, rear: 310 },
    hit: { size: 450, scale: 208, frontRadius: 4864, rearRadius: 4864, frontOffset: -1280, rearOffset: 3840, pivot: 2560 },
    maxSpeed: 788, reverseSpeed: 608, accel: 56, reverseAccel: 107, coast: 36,
    steer: { amount: 20 }, refSpeed: 864, ramPower: 1152,
  },
  hover: {
    hp: 32768, front: 2, rear: 2, weight: 192, armor: { front: 48, rear: 18 },
    hit: { size: 256, scale: 208, frontRadius: 3328, rearRadius: 3328, frontOffset: -256, rearOffset: 2048, pivot: 2048 },
    maxSpeed: 1104, reverseSpeed: 1104, accel: 50, reverseAccel: 50, coast: 20,
    steer: { amount: 4 }, grip: { pull: 3, wall: 11 }, refSpeed: 1104, ramPower: 240,
  },
  mcannon: {
    hp: 32768, front: 1, rear: 2, weight: 256, armor: { front: 66, rear: 66 },
    hit: { size: 300, scale: 208, frontRadius: 5632, rearRadius: 0, frontOffset: 3584, rearOffset: 0, pivot: 3584 },
    maxSpeed: 992, thrust: 234, coast: 18, steer: { amount: 4 }, refSpeed: 968, ramPower: 256,
  },
  tkreis: {
    hp: 32768, front: 2, rear: 2, weight: 256, armor: { front: 352, rear: 352 },
    hit: { size: 288, scale: 208, frontRadius: 3840, rearRadius: 0, frontOffset: 5888, rearOffset: 0, pivot: 5888 },
    maxSpeed: 1024, thrust: 136, coast: 9, steer: { amount: 3 }, refSpeed: 992, ramPower: 256,
  },
};

test('車輛數值：9 台車的生命、容量、重量、裝甲、碰撞區、行駛、轉向、抓地與衝撞力都照原作資料', () => {
  const { cars } = defaultTuning();
  assert.deepEqual(Object.keys(cars), Object.keys(ORIGINAL_CARS));
  for (const [id, expected] of Object.entries(ORIGINAL_CARS)) {
    assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, cars[id][key]])), expected, id);
  }
  // 原作的行駛程式沒有「接近極速時加速變弱」，輪胎車照程式資料，不另外加這一段。
  for (const id of ['buggy', 'rally', 'roller', 'trike', 'bus']) assert.deepEqual([cars[id].topTaperRange, cars[id].topTaperFactor], [0, 1], id);
  assert.deepEqual(Object.values(CARS).map(car => car.name),
    ['越野車', '拉力車', '壓路機', '三輪機車', '武裝巴士', '主力戰車', '氣墊車', 'M CANNON', 'T KREIS']);
  // 每種車的行駛方式固定寫在車的說明資料，不放進可調的數值表。
  assert.deepEqual(Object.values(CARS).map(car => car.move ?? 'wheeled'),
    ['wheeled', 'wheeled', 'wheeled', 'wheeled', 'wheeled', 'tracked', 'hover', 'omni', 'omni']);
});

// 壓路機以 speed 從靶車（越野車）後方（facing 0）或正面（facing π）開過去，回傳第一次碰到那一步靶車少掉的血。
// 滑行減速設 0，速度才會剛好停在要測的門檻上。
function rollOver(speed, { facing = 0, body } = {}) {
  const { battle, own, dummy, spawn } = lab({ cars: { roller: { coast: 0, ...(body && { body }) } } }, 9, 'roller');
  place(dummy, spawn.x + 60, spawn.y, facing);
  place(own, spawn.x - 20, spawn.y, 0, speed);
  for (let step = 0; step < 30 && dummy.hp === dummy.maxHp; step++) battle.step();
  return { lost: dummy.maxHp - dummy.hp, dummy, own, battle };
}

test('壓路機車身：速度 864 以上用 4224、1536 以上用 4864 打人（扣裝甲），不到 864 只是一般的車撞車', () => {
  // 不到 864：一般車撞車，衝撞力 1088 × 速度係數 64 × 重量係數 336 ÷ 2 － 越野車後裝甲 101。
  assert.equal(rollOver(863).lost, 77.5);
  // 第一段與第二段的邊界；打到後面扣後裝甲 101，不再另外算一般的車撞車。
  assert.deepEqual([864, 1535, 1536].map(speed => rollOver(speed).lost), [4224 - 101, 4224 - 101, 4864 - 101]);
  assert.equal(rollOver(864, { facing: Math.PI }).lost, 4224 - 144);
  // 停頓 12 步、不擊退；挨打的是靶車，開壓路機的自己不受傷。
  const { dummy, own } = rollOver(1536);
  assert.equal(dummy.hitStop, 12);
  assert.deepEqual([dummy.pending.invuln, dummy.pending.knockSteps], [2, 0]);
  assert.equal(own.hp, own.maxHp);
  // 兩段的速度與攻擊力都在數值表。
  assert.equal(rollOver(900, { body: { lowDamage: 2000 } }).lost, 2000 - 101);
  assert.equal(rollOver(900, { body: { lowSpeed: 1000 } }).lost, 77.5);
  assert.equal(rollOver(900, { body: { highSpeed: 900 } }).lost, 4864 - 101);
});

// 壓路機以 speed 從西邊朝靶車開 40 步。滑行減速設 0，速度才不會掉到門檻下。
function driveAt(speed) {
  const { battle, own, dummy, spawn } = lab({ cars: { roller: { coast: 0 } } }, 9, 'roller');
  place(dummy, spawn.x + 60, spawn.y, 0);
  place(own, spawn.x - 20, spawn.y, 0, speed);
  const spot = [dummy.x, dummy.y];
  let pushed = 0;
  for (let step = 0; step < 40; step++) {
    battle.step();
    pushed = Math.max(pushed, Math.hypot(dummy.x - spot[0], dummy.y - spot[1]));
  }
  return { own, dummy, pushed };
}

test('壓路機高速時不會被車擋下：直接穿過去，被穿的車不會被推走', () => {
  // 原作程式：速度 864 以上時移動不受其他物件阻擋（0x06043D6E、0x06043E60），照樣用車身攻擊打人。
  for (const speed of [900, 1536]) {
    const { own, dummy, pushed } = driveAt(speed);
    assert.equal(pushed, 0, `速度 ${speed} 把靶車推走了`);
    assert.ok(own.x > dummy.x + own.radius + dummy.radius, `速度 ${speed} 沒有穿過去（${own.x} 對 ${dummy.x}）`);
    assert.ok(dummy.hp < dummy.maxHp);
  }
});

test('壓路機慢速時和一般車一樣會撞開對方，不能穿過去', () => {
  const { own, dummy, pushed } = driveAt(800);
  assert.ok(pushed > 0, '靶車沒有被推動');
  assert.ok(own.x < dummy.x, '穿過去了');
});

test('電腦壓路機車頭朝著牆也轉得出來，不會永遠卡住', () => {
  const session = new Session(profile, 1, seeded(9));
  const battle = new Battle(session.players, 1, 'battle', 0, seeded(9), undefined, 'wasteland');
  battle.started = 0;
  const own = battle.cars.find(car => car.team === 0);
  for (const gun of own.guns.filter(Boolean)) gun.auto = false;
  const foe = battle.enemy('roller', 400, 444, 'floor');
  battle.cars = [own, foe];
  let wall = 400;
  while (!battle.blocked(wall + 1, 444, foe.radius)) wall++;
  place(foe, wall, 444, 0);
  // 玩家固定在牆的反方向，電腦車得掉頭才追得到。
  for (let step = 0; step < 240; step++) {
    Object.assign(own, { x: wall - 250, y: 444, speed: 0, hp: own.maxHp });
    battle.step();
  }
  assert.ok(Math.hypot(foe.x - wall, foe.y - 444) > 50, '4 秒後還卡在牆邊');
});

test('壓路機車身：一直貼著的話，每次停頓 12 步、無敵 2 步過後再打一次；隊友照樣打得到', () => {
  const { battle, own, dummy, spawn } = lab(undefined, 9, 'roller');
  const hits = [];
  for (let step = 1; step <= 40; step++) {
    place(dummy, spawn.x + 40, spawn.y, 0);
    place(own, spawn.x, spawn.y, 0, 1536);
    const before = dummy.hp;
    battle.setInput('host', { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 });
    battle.step();
    if (dummy.hp < before) hits.push(step);
  }
  assert.deepEqual(hits, [1, 16, 31]);

  const [first] = players4();
  const team = new Battle([{ ...first, id: 'p0', car: 'roller' }, { ...first, id: 'p1' }], 1, 'battle', 0, seeded(3), undefined, 'wasteland');
  team.started = 0;
  const [roller, mate] = team.cars.filter(car => car.team === 0);
  team.cars = [roller, mate, ...team.cars.filter(car => car.team === 1).slice(0, 1)];
  team.cars[2].attack = 99;
  place(roller, 388, 444, 0, 1536);
  place(mate, 428, 444, 0);
  team.setInput('p0', { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 });
  team.step();
  assert.equal(mate.maxHp - mate.hp, 4864 - 101);
});

const ALL_CARS = ['buggy', 'rally', 'roller', 'trike', 'bus', 'mbt', 'hover', 'mcannon', 'tkreis'];
// 一台車有用到的碰撞圓位置（原始值），已扣掉轉動中心。
const circleOffsets = hit => [[hit.frontRadius, hit.frontOffset], [hit.rearRadius, hit.rearOffset]]
  .filter(([radius]) => radius > 0).map(([, offset]) => offset - (hit.pivot ?? 0));

test('選車：車庫列出 9 台車、不用解鎖，舊設定存的車代號照舊，說明文字裡的裝甲和數值一致', () => {
  for (const id of ALL_CARS) {
    assert.equal(profileFrom({ name: '舊', car: id }).car, id);
    const session = new Session(profile, 1, seeded(51));
    session.dispatch('host', { type: 'profile', profile: { ...profile, car: id } });
    const view = session.view('host');
    assert.equal(view.self.car, id);
    assert.equal(view.battle.cars.find(car => car.team === 0).kind, id, '大廳試車場');
    const html = lobby(view, '', uiFor());
    const list = html.match(/<div class="car-list">[\s\S]*?<\/div>/)[0];
    assert.equal(list.match(/data-act="car"/g).length, 9);
    assert.doesNotMatch(list, /disabled/);
    assert.ok(html.includes(`<strong>${CARS[id].name}</strong><small>${CARS[id].spec}</small>`), id);
    const { front, rear } = defaultTuning().cars[id].armor;
    assert.ok(CARS[id].spec.includes(`前 ${front}、後 ${rear}`), id + ' 說明的裝甲數字');
    assert.match(html, new RegExp(`<label>後裝甲</label>.*?<output>${rear}</output>`));
  }
});

test('開局：4 位玩家各開不同的車，戰場上的車、血量面板與結算畫面都照選的車', () => {
  const session = new Session({ ...profile, car: 'rally' }, 4, seeded(51));
  const ids = ['host', 'guest-1', 'guest-2', 'guest-3'];
  ['roller', 'trike', 'bus'].forEach((car, index) => assert.ok(session.join(ids[index + 1], { ...profile, car, name: '車手-' + index })));
  ids.forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  for (const player of session.players) {
    session.dispatch(player.id, { type: 'gift', key: player.options[0] });
  }
  assert.equal(session.phase, 'map');
  const battle = fight(session);
  const crew = battle.cars.filter(car => car.team === 0);
  // 重量 ＝ 車體基本重量 ＋ 預設裝備（還沒做出行為的武器有一件暫代成火神砲）；半徑是兩個碰撞圓裡大的那個。
  assert.deepEqual(crew.map(car => [car.kind, car.hp, car.maxHp, car.weight, car.radius.toFixed(2)]), [
    ['rally', 32768, 32768, 257, '15.81'], ['roller', 32768, 32768, 432, '20.95'],
    ['trike', 32768, 32768, 306, '14.63'], ['bus', 32768, 32768, 546, '23.99'],
  ]);
  for (const id of ids) {
    const view = session.view(id);
    assert.match(healthPanel(view, session.battleFor(id).view().cars.find(car => car.id === id)), /32768 \/ 32768/);
    const first = { host: 'vulcan', 'guest-1': 'laserVulcan', 'guest-2': 'chaingun', 'guest-3': 'particleGun' }[id];
    assert.ok(battleHUD(view, DEFAULT_KEYS.keys.slots).includes(WEAPONS[first].name), id);
    assert.doesNotThrow(() => campaign(view, 'ROOM01', uiFor()));
  }
  for (const [index, id] of ALL_CARS.entries()) {
    const run = start();
    run.boss = index;
    run.enter(run.route[13][0]); // 第 14 層揭露 BOSS 情報
    run.enter(run.route[14][0]);
    for (const car of run.battle.cars.filter(car => car.team === 1)) car.hp = 0;
    run.battle.started = 0;
    frames(run, 1);
    assert.equal(run.outcome, 'win');
    assert.ok(campaign(run.view('host'), '', uiFor()).includes(`已擊敗${CARS[id].name}（BOSS）。`), id);
  }
});

test('敵人車種：每台敵車用戰鬥的亂數從 9 台車裡挑並帶那台車的預設裝備，同一組種子可重現，靶車固定是越野車', () => {
  const enemiesOf = (seed, type = 'elite') => new Battle(players4(), 10, type, 0, seeded(seed * 104729), undefined, 'wasteland')
    .cars.filter(car => car.team === 1);
  const kinds = seed => enemiesOf(seed).map(car => car.kind);
  const drawn = Array.from({ length: 20 }, (_, i) => kinds(i + 1));
  assert.deepEqual(Array.from({ length: 20 }, (_, i) => kinds(i + 1)), drawn, '同種子應重現');
  assert.deepEqual([...new Set(drawn.flat())].sort(), [...ALL_CARS].sort());
  assert.ok(drawn.some(list => new Set(list).size > 1), '同一場的敵車各自挑');
  // 數值跟著車種走；裝備和玩家開局時一樣。
  const { cars } = defaultTuning();
  for (const car of drawn.flatMap((_, i) => enemiesOf(i + 1))) {
    const [mine] = new Session({ ...profile, car: car.kind }, 1, seeded(51)).players;
    const parts = guns => guns.map(item => item && `${item.key}:${item.mount}`);
    assert.deepEqual(parts(car.guns), parts(mine.slots), car.kind);
    assert.deepEqual([car.maxHp, car.hp, car.armor], [32768, 32768, cars[car.kind].armor]);
    assert.equal(car.weight, { buggy: 272, rally: 257, mbt: 619, mcannon: 324, hover: 259, roller: 432, tkreis: 305, trike: 306, bus: 546 }[car.kind], car.kind);
  }
  // 試車場的靶只帶火神砲。
  assert.deepEqual(enemiesOf(7, 'test').map(car => [car.kind, car.weight]), [['buggy', 225], ['buggy', 225]]);
});

test('車身圖：9 台車各有 32 方向 × 6 色的原作圖，戰場與車庫都依車種畫', async () => {
  const { SPRITES } = await import('../game/sprites/index.mjs');
  const { readFile } = await import('node:fs/promises');
  for (const kind of ALL_CARS) {
    const { image, cell, directions, colors, offsets } = SPRITES[kind];
    assert.ok(image.endsWith(`/${kind}.png`), kind);
    assert.deepEqual([directions, colors, offsets.length], [32, 6, 32], kind);
    const bytes = await readFile(new URL(`../game/sprites/${kind}.png`, import.meta.url));
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [cell.width * 32, cell.height * 6], kind);
  }
  // 加查詢字串拿一份全新的模組，才不會把假的圖像留在快取裡給別的測試用。
  const { drawVehicle, drawGarage } = await import('../game/paint.mjs?bykind');
  const saved = globalThis.Image;
  const images = [];
  globalThis.Image = class {
    constructor() { Object.assign(this, { complete: false, naturalWidth: 0, listeners: [] }); images.push(this); }
    addEventListener(type, listener) { if (type === 'load') this.listeners.push(listener); }
    load() { Object.assign(this, { complete: true, naturalWidth: 1 }); for (const listener of this.listeners.splice(0)) listener(); }
  };
  try {
    const drawn = [];
    const context = new Proxy({}, { get: (_, name) => (...args) => { if (name === 'drawImage') drawn.push(args[0].src.split('/').at(-1)); }, set: () => true });
    const canvas = { width: 216, height: 150, getContext: () => context };
    for (const kind of ALL_CARS) {
      // 車庫：圖還沒載完時等的是自己這台車的圖，載完自動重畫。
      drawGarage(canvas, kind, '#ff716b');
      assert.deepEqual(drawn.splice(0), [], kind + ' 載入前');
      assert.ok(images.at(-1).src.endsWith(`/${kind}.png`), kind);
      images.at(-1).load();
      assert.deepEqual(drawn.splice(0), [kind + '.png']);
      drawVehicle(context, { x: 10, y: 10, angle: 1, kind, color: '#ff716b', radius: 15, hp: 1 });
      assert.deepEqual(drawn.splice(0), [kind + '.png']);
    }
  } finally {
    if (saved === undefined) delete globalThis.Image; else globalThis.Image = saved;
  }
});

// 解開 8 位元 RGBA 的 PNG，只用來量圖的範圍。
async function readPng(url) {
  const { readFile } = await import('node:fs/promises');
  const { inflateSync } = await import('node:zlib');
  const bytes = await readFile(url);
  const width = bytes.readUInt32BE(16);
  assert.deepEqual([bytes[24], bytes[25], bytes[28]], [8, 6, 0]); // 8 位元 RGBA、不交錯
  const chunks = [];
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') chunks.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * bytes.readUInt32BE(20));
  for (let i = 0; i < pixels.length; i++) {
    const row = Math.floor(i / stride);
    const x = i % stride;
    const left = x >= 4 ? pixels[i - 4] : 0;
    const up = row ? pixels[i - stride] : 0;
    const corner = row && x >= 4 ? pixels[i - stride - 4] : 0;
    const [a, b, c] = [left, up, corner].map(value => Math.abs(left + up - corner - value));
    const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
    pixels[i] = (raw[row * (stride + 1) + 1 + x] + [0, left, up, (left + up) >> 1, paeth][raw[row * (stride + 1)]]) & 255;
  }
  return (x, y) => pixels[y * stride + x * 4 + 3];
}

test('車身圖照原作大小畫（和碰撞區同一個係數），每個方向的車身都蓋在碰撞圓上', async () => {
  const { drawVehicle, drawGarage } = await import('../game/paint.mjs?size');
  const saved = globalThis.Image;
  globalThis.Image = class { constructor() { Object.assign(this, { complete: true, naturalWidth: 1 }); } addEventListener() {} };
  try {
    for (const kind of ALL_CARS) {
      const { hit } = defaultTuning().cars[kind];
      const zoom = hit.size * hit.scale / 65536; // 原作畫車的縮放：車體大小 × 208 ÷ 65536
      const alpha = await readPng(new URL(`../game/sprites/${kind}.png`, import.meta.url));
      for (const direction of [0, 4, 8, 16, 24]) {
        const angle = direction * Math.PI / 16 - Math.PI / 2;
        let args;
        const context = new Proxy({}, { get: (_, name) => (...values) => { if (name === 'drawImage') args = values; }, set: () => true });
        drawVehicle(context, { x: 300, y: 200, angle, kind, color: '#ff716b', radius: 15, hp: 1 });
        const [, sx, sy, sw, sh, dx, dy, dw, dh] = args;
        assert.ok(Math.abs(dw - sw * zoom) < 1e-9 && Math.abs(dh - sh * zoom) < 1e-9, `${kind} 的圖大小`);
        const xs = [];
        const ys = [];
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (alpha(sx + x, sy + y) === 255) { xs.push(x); ys.push(y); }
        const middle = [dx + (Math.min(...xs) + Math.max(...xs) + 1) / 2 * zoom, dy + (Math.min(...ys) + Math.max(...ys) + 1) / 2 * zoom];
        // 碰撞圓的中心（半徑 0 的不算）：（位置原始值 − 轉動中心）× 車體大小 × 208 ÷ 256 ÷ 65536，負值在車頭方向。
        const ahead = -circleOffsets(hit).reduce((sum, offset) => sum + offset, 0) / circleOffsets(hit).length * zoom / 256;
        const target = [300 + Math.cos(angle) * ahead, 200 + Math.sin(angle) * ahead];
        assert.ok(Math.hypot(middle[0] - target[0], middle[1] - target[1]) < 1.5, `${kind} 方向 ${direction} 圖偏了 (${middle} 對 ${target})`);
      }
      // 車庫裡的車身置中在 216×150 畫布的中心，整台都在畫布內。
      let args;
      const context = new Proxy({}, { get: (_, name) => (...values) => { if (name === 'drawImage') args = values; }, set: () => true });
      drawGarage({ width: 216, height: 150, getContext: () => context }, kind, '#ff716b');
      const [, sx, sy, sw, sh, dx, dy, dw] = args;
      const xs = [];
      const ys = [];
      for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (alpha(sx + x, sy + y) === 255) { xs.push(dx + x * dw / sw); ys.push(dy + y * dw / sw); }
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      assert.ok(left >= 0 && right <= 216 && top >= 0 && bottom <= 150, `${kind} 超出車庫畫布`);
      assert.ok(Math.hypot((left + right) / 2 - 108, (top + bottom) / 2 - 75) < 4, `${kind} 在車庫沒有置中`);
    }
  } finally {
    if (saved === undefined) delete globalThis.Image; else globalThis.Image = saved;
  }
});

test('車身圖跟著金手指調的車身大小變，戰場和車庫都是', async () => {
  const { drawVehicle, drawGarage } = await import('../game/paint.mjs?tuned');
  const saved = globalThis.Image;
  globalThis.Image = class { constructor() { Object.assign(this, { complete: true, naturalWidth: 1 }); } addEventListener() {} };
  try {
    let args;
    const context = new Proxy({}, { get: (_, name) => (...values) => { if (name === 'drawImage') args = values; }, set: () => true });
    const car = { x: 300, y: 200, angle: 0, kind: 'buggy', color: '#ff716b', radius: 15, hp: 1 };
    const canvas = { width: 216, height: 150, getContext: () => context };
    const tuning = mergeTuning(defaultTuning(), { cars: { buggy: { hit: { size: defaultTuning().cars.buggy.hit.size * 2 } } } });
    for (const draw of [tuned => drawVehicle(context, car, 1, tuned), tuned => drawGarage(canvas, 'buggy', '#ff716b', tuned)]) {
      draw(undefined);
      const before = args[7];
      draw(tuning);
      assert.ok(Math.abs(args[7] - before * 2) < 1e-9, `寬 ${before} → ${args[7]}`);
    }
  } finally {
    if (saved === undefined) delete globalThis.Image; else globalThis.Image = saved;
  }
});

test('提示：武器顯示佔格', () => {
  const session = start();
  const player = session.players[0];
  const tip = (tooltip, item) => itemTooltip(session.view('host'), { dataset: { tooltip, item: String(item.id) } });
  const item = session.item('vulcan');
  player.bag.push(item);
  assert.match(tip('weapon', item), /佔 1 格/);
  assert.match(itemTooltip(session.view('host'), { dataset: { tooltip: 'weapon-offer', weapon: 'vulcan' } }), /佔 1 格/);
  session.enter(session.route[2][0]);
  const gun = session.view('host').battle.cars.find(car => car.id === 'host').guns[1];
  assert.match(itemTooltip(session.view('host'), { dataset: { tooltip: 'battle-weapon', item: String(gun.id) } }), /佔 1 格/);
});

// ── 作弊背包 ──

const cheat = (session, message, id = 'host') => session.dispatch(id, { ...message });
const solo = () => new Session(profile, 1, seeded(51));

test('作弊背包：連點 5 下才顯示，間隔超過 1.5 秒就重新計算', () => {
  const tap = tapCounter();
  assert.deepEqual([0, 300, 600, 900].map(tap), [false, false, false, false]);
  assert.equal(tap(1200), true);
  const slow = tapCounter();
  [0, 300, 600, 900].forEach(slow);
  assert.equal(slow(2600), false);
  assert.deepEqual([2900, 3200, 3500, 3800].map(slow), [false, false, false, true]);
});

test('作弊背包：大廳可把武器放進六格，數量不限且彈藥全滿，一律是等級 1', () => {
  // 滾筒車容量是朝前 3、朝後 4，清空後放得下 6 把；朝前放滿後自動改朝後。
  const session = new Session({ ...profile, car: 'roller' }, 1, seeded(51));
  session.players[0].slots.fill(null);
  for (let slot = 0; slot < 6; slot++) cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 3, slot });
  const player = session.players[0];
  assert.deepEqual(player.slots.map(item => item.key), Array(6).fill('vulcan'));
  assert.deepEqual(player.slots.map(item => item.mount), ['front', 'front', 'front', 'rear', 'rear', 'rear']);
  assert.equal(new Set(player.slots.map(item => item.id)).size, 6);
  for (const item of player.slots) {
    assert.equal(item.level, 1);
    assert.equal(item.ammo, WEAPONS[item.key].ammo ?? null);
  }
  assert.equal(player.bag.length, 0);
  const car = session.lobbyBattle.cars.find(entry => entry.id === 'host');
  assert.equal(car.guns.length, 6);
  assert.equal(car.guns[0].key, 'vulcan');
});

test('作弊背包：指定的等級一律忽略，無效的武器與格子也被忽略', () => {
  const session = solo();
  const player = session.players[0];
  for (const level of [99, -4, 'x', 2, undefined]) {
    cheat(session, { type: 'cheatEquip', key: 'vulcan', level, slot: 0 });
    assert.equal(player.slots[0].level, 1);
  }
  const before = player.slots.map(item => item?.id);
  cheat(session, { type: 'cheatEquip', key: 'nope', level: 1, slot: 3 });
  cheat(session, { type: 'cheatEquip', key: 'rivet', level: 1, slot: 3 });
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 1, slot: 6 });
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 1, slot: 1.5 });
  assert.deepEqual(player.slots.map(item => item?.id), before);
});

test('作弊背包：地圖階段被換下的武器退回背包，大廳則直接消失', () => {
  const lobbySession = solo();
  cheat(lobbySession, { type: 'cheatEquip', key: 'vulcan', level: 1, slot: 1 });
  assert.equal(lobbySession.players[0].bag.length, 0);

  const session = start();
  const player = session.players[0];
  const slot = 1;
  const old = player.slots[slot];
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 2, slot });
  assert.notEqual(player.slots[slot], old);
  assert.equal(player.slots[slot].key, 'vulcan');
  assert.ok(player.bag.includes(old));
});

test('作弊背包：超過容量或主砲上限的裝備一樣被擋下', () => {
  const session = solo();
  const player = session.players[0];
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 1, slot: 0 });
  assert.equal(player.slots[0].key, 'shield');
  cheat(session, { type: 'cheatEquip', key: 'ap125', level: 1, slot: 2 });
  assert.equal(player.slots[2].key, 'clusterB');
  cheat(session, { type: 'cheatEquip', key: 'ap105', level: 1, slot: 2 });
  assert.equal(player.slots[2].key, 'ap105');
});

test('作弊背包：垃圾桶可丟裝備格與背包的武器，裝備可以丟到 0 把', () => {
  const session = start();
  const player = session.players[0];
  const spare = session.item('vulcan');
  player.bag.push(spare);
    cheat(session, { type: 'cheatTrash', id: spare.id });
  assert.deepEqual(player.bag.filter(item => item.id === spare.id), []);
  for (const item of player.slots.filter(Boolean)) cheat(session, { type: 'cheatTrash', id: item.id });
  assert.equal(player.slots.filter(Boolean).length, 0);
  cheat(session, { type: 'cheatTrash', id: 999999 });
  cheat(session, { type: 'cheatTrash', id: 'x' });
  assert.equal(session.view('host').self.slots.filter(Boolean).length, 0);
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 1, slot: 0 });
  assert.equal(player.slots[0].key, 'vulcan');
});

test('作弊背包：只有大廳（未準備）與地圖階段能用，戰鬥中與已準備都無效', () => {
  const session = solo();
  const player = session.players[0];
  session.dispatch('host', { type: 'ready' });
  assert.equal(session.phase, 'traveler');
  cheat(session, { type: 'cheatEquip', key: 'stealth', level: 1, slot: 0 });
  assert.equal(player.slots[0].key, 'shield');

  const waiting = new Session(profile, 2, seeded(51));
  waiting.dispatch('host', { type: 'ready' });
  cheat(waiting, { type: 'cheatEquip', key: 'stealth', level: 1, slot: 0 });
  assert.equal(waiting.players[0].slots[0].key, 'shield');
  cheat(waiting, { type: 'cheatTrash', id: waiting.players[0].slots[1].id });
  assert.equal(waiting.players[0].slots[1].key, 'vulcan');

  const run = start();
  fight(run);
  cheat(run, { type: 'cheatEquip', key: 'stealth', level: 1, slot: 0 });
  assert.equal(run.players[0].slots[0].key, 'shield');
});

test('作弊背包：設備指令已停用，不會改設備、生命，也不會重建試車場的車', () => {
  const session = solo();
  const player = session.players[0];
  const find = () => session.lobbyBattle.cars.find(car => car.id === 'host');
  const { power, maxHp } = find();
  for (const key of Object.keys(GEAR)) cheat(session, { type: 'cheatGear', key, delta: 1 });
  cheat(session, { type: 'cheatGear', key: 'pulse', delta: -1 });
  assert.deepEqual(player.gear, []);
  assert.equal(player.bonusHp, 0);
  assert.equal(player.hp, CARS[player.car].hp);
  assert.equal(find().power, power);
  assert.equal(find().maxHp, maxHp);
});

test('作弊背包：大廳改名、改顏色、切換自動開火不清掉裝備，換車才換成那台車的預設裝備', () => {
  const session = solo();
  const player = session.players[0];
  cheat(session, { type: 'cheatEquip', key: 'stealth', level: 2, slot: 0 });
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 2, slot: 5 });
  const ids = player.slots.map(item => item?.id);
  session.dispatch('host', { type: 'profile', profile: { ...profile, name: '新名字' } });
  session.dispatch('host', { type: 'profile', profile: { ...profile, color: '#68b9ff' } });
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  assert.deepEqual(player.slots.map(item => item?.id), ids);
  // 舊版的車、起始武器與起始格在大廳的設定訊息裡被忽略，不會重設也不會出錯。
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'ram', starter: 'arc', slot: 2 } });
  assert.deepEqual(player.slots.map(item => item?.id), ids);
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'rally' } });
  assert.deepEqual(player.slots.map(item => item.key), ['shield', 'vulcan', 'neutron', 'oil', 'laserBlade', 'remoteBomb']);
});

test('作弊背包：大廳新裝備的自動開火開關能獨立切換', () => {
  const session = solo();
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 1, slot: 3 });
  const item = session.players[0].slots[3];
  assert.equal(item.auto, true);
  session.dispatch('host', { type: 'autoFire', id: item.id, on: false });
  assert.equal(item.auto, false);
  assert.equal(session.players[0].slots[1].auto, true);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[3].auto, false);
});

test('作弊背包：大廳配好的武器開局後直接帶進遊戲，沒有設備與升級', () => {
  const session = solo();
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 4, slot: 3 });
  cheat(session, { type: 'cheatGear', key: 'shell', delta: 1 });
  session.dispatch('host', { type: 'ready' });
  const player = session.players[0];
  assert.equal(player.slots[3].key, 'vulcan');
  assert.equal(player.slots[3].level, 1);
  assert.deepEqual(player.gear, []);
  assert.equal(player.hp, CARS[player.car].hp);
});

test('作弊背包：多人房間裡只改自己的裝備', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  cheat(session, { type: 'cheatEquip', key: 'vulcan', level: 5, slot: 3 }, 'guest-1');
  const [host, guest] = session.players;
  assert.equal(guest.slots[3].key, 'vulcan');
  assert.equal(host.slots[3].key, 'smoke');
});

test('作弊背包面板：列出全部武器、六格、垃圾桶，沒有設備區與等級選擇', () => {
  const session = start();
  const ui = { ...uiFor(), cheatLevels: { rotor: 4 }, cheatPick: null };
  const html = cheatPanel(session.view('host'), ui);
  for (const key of Object.keys(WEAPONS)) assert.match(html, new RegExp(`data-act="cheat-weapon" data-key="${key}"`));
  assert.equal(html.match(/data-act="cheat-slot"/g).length, 6);
  assert.match(html, /data-act="cheat-trash"/);
  assert.doesNotMatch(html, /cheat-gear|cheat-level|設備|LV \d/);
  for (const item of Object.values(GEAR)) assert.equal(html.includes(item.name), false);
});

test('作弊背包面板：背包武器可選取；大廳已準備時整個面板停用', () => {
  const session = start();
  const spare = session.item('vulcan');
  session.players[0].bag.push(spare);
  const html = cheatPanel(session.view('host'), { ...uiFor(), cheatLevels: {}, cheatPick: null });
  assert.match(html, new RegExp(`data-act="cheat-bag"[^>]*data-id="${spare.id}"`));

  const waiting = new Session(profile, 2, seeded(51));
  waiting.dispatch('host', { type: 'ready' });
  const locked = cheatPanel(waiting.view('host'), { ...uiFor(), cheatLevels: {}, cheatPick: null });
  assert.match(locked.match(/<button[^>]*data-act="cheat-weapon"[^>]*>/)[0], /disabled/);
  assert.match(locked.match(/<button[^>]*data-act="cheat-trash"[^>]*>/)[0], /disabled/);
});

test('作弊背包：裝備全部丟光後，旅人畫面不會崩潰，一樣有可選的內容', () => {
  const session = solo();
  for (const item of session.players[0].slots.filter(Boolean)) cheat(session, { type: 'cheatTrash', id: item.id });
  assert.equal(session.players[0].slots.filter(Boolean).length, 0);
  session.dispatch('host', { type: 'ready' });
  const player = session.players[0];
  assert.ok(player.options.length >= 1);
  assert.doesNotThrow(() => campaign(session.view('host'), '', uiFor()));
  session.dispatch('host', { type: 'gift', key: player.options[0] });
  assert.equal(session.phase, 'map');
});


test('數值表：預設值是可序列化的純資料，每次回傳獨立的拷貝', () => {
  const first = defaultTuning();
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
  first.cars.buggy.hp = 1;
  first.weapons.vulcan.damage = 1;
  const second = defaultTuning();
  assert.equal(second.cars.buggy.hp, 32768);
  assert.equal(second.weapons.vulcan.damage, 896);
  const merged = mergeTuning(second, { cars: { buggy: { hp: 9 } } });
  assert.equal(merged.cars.buggy.hp, 9);
  assert.equal(merged.cars.buggy.maxSpeed, 1184);
  assert.equal(second.cars.buggy.hp, 32768);
});

test('數值表：開局傳入自訂數值，武器傷害與車輛血量跟著變', () => {
  const practice = tuning => {
    const session = new Session({ ...profile, auto: false }, 1, seeded(51), tuning);
    const { cars, arena } = session.lobbyBattle;
    Object.assign(cars.find(car => car.id === 'host'), { x: arena.spawn.x, y: arena.spawn.y, angle: 0, speed: 0 });
    const target = cars.find(car => car.kind === 'buggy' && car.team === 1 && car.role === 'dummy');
    Object.assign(target, { x: arena.spawn.x + 200, y: arena.spawn.y, home: { x: arena.spawn.x + 200, y: arena.spawn.y } });
    session.dispatch('host', { ...neutralInput, press: 1 << 1 });
    frames(session, 40);
    const view = session.view('host');
    return {
      dummy: view.battle.cars.find(car => car.name === '測試靶'),
      host: view.battle.cars.find(car => car.id === 'host'),
      carried: view.self.hp,
    };
  };
  const base = practice();
  assert.equal(base.dummy.hp, 32768 - (896 - 144));
  assert.equal(base.host.maxHp, 32768);
  const custom = practice({ weapons: { vulcan: { damage: 2000 } }, cars: { buggy: { hp: 40000 } } });
  assert.equal(custom.dummy.hp, 40000 - (2000 - 144));
  assert.equal(custom.host.maxHp, 40000);
  assert.equal(custom.host.hp, 40000);
  assert.equal(custom.carried, 40000);

  const session = start(1, { cars: { buggy: { hp: 200 } } });
  const battle = fight(session);
  const car = battle.cars.find(entry => entry.team === 0);
  assert.equal(car.maxHp, 200);
  assert.equal(car.hp, 200);
});

test('數值表：自訂的敵車血量、BOSS 倍率與敵人數量套用到新戰鬥', () => {
  const players = [{ ...new Session(profile).players[0] }];
  // 敵車的車種是隨機的，血量要 9 種車都改。
  const everyCar = Object.fromEntries(ALL_CARS.map(id => [id, { hp: 500 }]));
  const normal = new Battle(players, 1, 'battle', 0, seeded(1), { cars: everyCar });
  assert.ok(normal.cars.filter(car => car.team === 1).every(car => car.maxHp === 500 && car.hp === 500));
  const boss = new Battle(players, 15, 'boss', 0, seeded(1), { cars: { buggy: { hp: 1000 } } });
  assert.equal(boss.cars.find(car => car.team === 1).maxHp, 3000);
  const plain = new Battle(players, 15, 'boss', 0, seeded(1));
  assert.equal(plain.cars.find(car => car.team === 1).maxHp, 32768 * 3);
  const heavy = new Battle(players, 15, 'boss', 0, seeded(1), { battle: { bossHpMultiplier: 5 } });
  assert.equal(heavy.cars.find(car => car.team === 1).maxHp, 32768 * 5);
  const crowd = new Battle(players, 10, 'battle', 0, seeded(1), { battle: { enemyCountFloors: [2, 4, 6] } });
  assert.equal(crowd.cars.filter(car => car.team === 1).length, 4);
});

test('數值表：執行中替換立即套用，目前血量不超過新上限', () => {
  const session = start();
  bare(session);
  const battle = fight(session);
  session.dispatch('host', { type: 'autoFire', id: session.players[0].slots[1].id, on: false });
  const car = battle.cars.find(entry => entry.team === 0);
  const target = asBuggy(battle, battle.cars.find(entry => entry.team === 1));
  for (const other of battle.cars.filter(entry => entry.team === 1 && entry !== target)) Object.assign(other, { x: 800, y: 700 });
  const { x, y } = battle.arena.spawn;
  Object.assign(target, { x: x + 143, y, angle: Math.PI, hp: 90000, maxHp: 90000, role: 'dummy', speed: 0 });
  Object.assign(car, { x, y, angle: 0, speed: 0 });
  const shoot = () => {
    const before = session.view('host').battle.cars.find(entry => entry.id === target.id).hp;
    session.dispatch('host', { ...neutralInput, press: 1 << 1 });
    frames(session, 20);
    return before - session.view('host').battle.cars.find(entry => entry.id === target.id).hp;
  };
  assert.equal(shoot(), 896 - 144);
  session.setTuning({ weapons: { vulcan: { damage: 2000 } } });
  assert.equal(shoot(), 2000 - 144);

  car.hp = 32768;
  session.players[0].hp = 32768;
  session.setTuning({ cars: { buggy: { hp: 20000 } } });
  const own = session.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(own.maxHp, 20000);
  assert.equal(own.hp, 20000);
  assert.equal(session.players[0].hp, 20000);
  session.setTuning({ cars: { buggy: { hp: 40000 } } });
  const raised = session.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(raised.maxHp, 40000);
  assert.equal(raised.hp, 20000);
});

test('數值表：執行中替換也套用到大廳與路線圖試車場，並夾住帶進下一場的血量', () => {
  const lobby = new Session(profile, 1, seeded(51));
  lobby.setTuning({ cars: { buggy: { hp: 40, maxSpeed: 100 } } });
  const lobbyCar = lobby.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(lobbyCar.maxHp, 40);
  assert.equal(lobbyCar.hp, 40);

  const session = start();
  session.players[0].hp = 32768;
  assert.equal(session.view('host').battle.cars.find(entry => entry.id === 'host').maxHp, 32768);
  session.setTuning({ cars: { buggy: { hp: 60 } } });
  assert.equal(session.players[0].hp, 60);
  const practiceCar = session.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(practiceCar.maxHp, 60);
  assert.equal(practiceCar.hp, 60);
  const next = fight(session);
  assert.equal(next.cars.find(entry => entry.team === 0).maxHp, 60);
});

// ── 停用舊成長系統（設備、詛咒、祝福、武器升級）──

const retiredGifts = [1, 2, 3, 4, 5, 6];

// 把整個人從第 1 層玩到 BOSS，沿途記下每個節點給的選項；選不到選項或卡住就讓測試失敗。
function playRun(seed, size, branch, realBoss = false, bossKind = null) {
  // 機場飛彈另測。這裡的直線駕駛只用來驗證配裝、路線、BOSS 和戰鬥結算。
  const tuning = realBoss ? { obstacles: { missile: { radius: 0 } } } : undefined;
  const session = new Session(profile, size, seeded(seed), tuning);
  for (let i = 1; i < size; i++) session.join('guest-' + i, { ...profile, name: '車手-' + i });
  session.players.forEach(player => session.dispatch(player.id, { type: 'ready' }));
  if (size > 1) session.step(3.1);
  if (bossKind) session.boss = BOSSES.findIndex(boss => boss.id === bossKind);
  const seen = { traveler: [], shop: [], treasure: [], phases: new Set() };
  const check = () => {
    for (const player of session.players) {
      assert.deepEqual(player.gear, []);
      assert.deepEqual(player.curses, []);
      assert.equal(player.blessing, null);
      assert.equal(player.bonusHp, 0);
      assert.equal(player.intel, false);
      for (const item of [...player.slots, ...player.bag]) if (item) assert.equal(item.level, 1);
    }
  };
  for (let guard = 0; guard < 60 && session.phase !== 'end'; guard++) {
    seen.phases.add(session.phase);
    if (session.phase === 'traveler') {
      for (const player of session.players) {
        assert.ok(player.options.length >= 1, '神秘人沒有可選的援助');
        seen.traveler.push(...player.options);
        const gift = player.options[(branch + seen.traveler.length) % player.options.length];
        session.dispatch(player.id, { type: 'gift', key: gift });
        assert.equal(player.done, true);
      }
    } else if (session.phase === 'treasure') {
      assert.equal(session.treasures.length, size + 2);
      seen.treasure.push(...session.treasures.map(item => item.key));
      for (const player of session.players) {
        const free = session.treasures.filter(item => !item.claimant && (item.key !== 'pistol' || !player.pistol));
        session.dispatch(player.id, { type: 'treasure', id: free[branch % free.length].id });
        assert.equal(player.done, true);
      }
    } else if (session.phase === 'shop') {
      for (const player of session.players) {
        assert.equal(player.shop.length, 8);
        seen.shop.push(...player.shop.map(offer => offer.key));
        session.dispatch(player.id, { type: 'buy', id: branch % 8 });
        session.dispatch(player.id, { type: 'leaveShop' });
        assert.equal(player.done, true);
      }
    } else if (session.phase === 'battle') {
      session.battle.started = 0;
      if (realBoss && session.current.type === 'boss') {
        const boss = session.battle.cars.find(entry => entry.team === 1);
        // 自動駕駛只會直直追著開、不會閃躲，BOSS 在這裡只開車不出手。
        boss.attack = Infinity;
        seen.boss = { hp: boss.maxHp, kind: boss.kind };
        for (let step = 0; step < 60 * 400 && session.phase === 'battle'; step++) {
          pilot(session);
          session.step(1 / 60);
        }
        continue;
      }
      for (const car of session.battle.cars.filter(entry => entry.team === 1)) car.hp = 0;
      session.step(1 / 60);
      continue;
    } else if (session.phase === 'map') {
      const node = session.current.links[(branch + guard) % session.current.links.length];
      for (const player of session.players) session.dispatch(player.id, { type: 'chooseNode', id: node });
      assert.equal(session.current.id, node, '路線沒有前進');
    }
    check();
  }
  assert.equal(session.phase, 'end');
  assert.equal(session.outcome, 'win');
  return seen;
}

test('停用舊成長系統：開關預設關閉，舊的神秘人援助一項都不給', () => {
  assert.equal(LEGACY_GROWTH, false);
  assert.deepEqual(GIFT_POOL, []);
});

test('停用舊成長系統：單人整局從第 1 層到 BOSS，不出現設備、詛咒、祝福或升級，每個節點都有選項', () => {
  const weapons = new Set(Object.keys(WEAPONS));
  const every = { shop: new Set(), phases: new Set() };
  for (let seed = 1; seed <= 24; seed++) {
    const seen = playRun(seed, 1, seed % 4);
    assert.ok(seen.traveler.every(key => weapons.has(key)), '神秘人出現武器以外的東西');
    assert.ok(seen.shop.every(key => weapons.has(key)), '商店出現武器以外的東西');
    assert.ok(seen.treasure.every(key => key === 'pistol' || weapons.has(key)), '寶箱出現武器以外的東西');
    seen.shop.forEach(key => every.shop.add(key));
    seen.phases.forEach(phase => every.phases.add(phase));
  }
  assert.ok(['traveler', 'shop', 'treasure', 'battle', 'map'].every(phase => every.phases.has(phase)));
  assert.equal(every.phases.has('reward'), false, '打贏只拿錢，沒有戰後三選一');
  assert.ok(every.shop.size > 1);
  assert.ok([...every.shop].every(key => WEAPONS[key].ready && canCarry('buggy', key)));
});

test('停用舊成長系統：多人整局也一樣，寶箱每人一件仍有 人數＋2 件', () => {
  for (const size of [2, 3, 4]) {
    for (const seed of [3, 8]) {
      const seen = playRun(seed, size, seed);
      assert.ok(seen.treasure.length >= size + 2);
      assert.ok(seen.treasure.every(key => key === 'pistol' || Object.hasOwn(WEAPONS, key)));
      assert.ok(seen.shop.every(key => Object.hasOwn(WEAPONS, key)));
    }
  }
});

test('商店與神秘人：只給做出行為而且這台車裝得上的裝備，同一次不重複', () => {
  for (const car of ['buggy', 'trike', 'mbt']) {
    const session = new Session({ ...profile, car }, 1, seeded(7));
    session.start();
    const seen = new Set();
    for (let round = 0; round < 200; round++) {
      session.enter(session.route[3][0]);
      const goods = session.players[0].shop.map(offer => offer.key);
      assert.equal(new Set(goods).size, 8);
      session.enter(session.route[0][0]);
      assert.equal(new Set(session.players[0].options).size, 3);
      [...goods, ...session.players[0].options].forEach(key => seen.add(key));
    }
    const expected = Object.keys(WEAPONS).filter(key => WEAPONS[key].ready && canCarry(car, key));
    assert.deepEqual([...seen].sort(), expected.sort(), car);
  }
  // 越野車主砲上限 M，戰車砲塔只有主力戰車裝得上。
  assert.deepEqual([canCarry('buggy', 'ap105'), canCarry('buggy', 'ap125'), canCarry('buggy', 'apt120'), canCarry('mbt', 'apt120')], [true, false, false, true]);
});

test('寶箱只開出至少一位在場玩家裝得上的東西', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const session = new Session(profile, 1, seeded(seed));
    session.start();
    session.enter(session.route.flat().find(node => node.type === 'treasure'));
    for (const { key } of session.treasures) assert.ok(key === 'pistol' || canCarry('buggy', key), key);
  }
});

test('金手指把容量全調成 0 時，商店與寶箱照樣給得出東西', () => {
  const session = new Session(profile, 1, seeded(7), { cars: { buggy: { front: 0, rear: 0, main: 0 } } });
  session.start();
  session.enter(session.route[3][0]);
  assert.equal(session.players[0].shop.length, 8);
  session.enter(session.route.flat().find(node => node.type === 'treasure'));
  assert.equal(session.treasures.length, 3);
});

test('停用舊成長系統：寶箱最多 4 人也湊得出 人數＋2 件，且全是武器', () => {
  for (let size = 1; size <= 4; size++) {
    for (let seed = 1; seed <= 10; seed++) {
      const session = new Session(profile, size, seeded(seed));
      for (let i = 1; i < size; i++) session.join('guest-' + i, { ...profile, name: '車手-' + i });
      session.start();
      session.enter(session.route.flat().find(node => node.type === 'treasure'));
      const keys = session.view('host').treasures.map(item => item.key);
      assert.equal(keys.length, size + 2);
      assert.ok(keys.every(key => key === 'pistol' || Object.hasOwn(WEAPONS, key)));
    }
  }
});

test('停用舊成長系統：已停用的神秘人援助就算硬送訊息也沒有效果', () => {
  const session = start();
  const player = session.players[0];
  const before = JSON.stringify([player.slots, player.bag, player.hp, player.bonusHp, player.gear, player.curses, player.blessing]);
  session.enter(session.route[0][0]);
  player.options = retiredGifts;
  for (const id of retiredGifts) session.dispatch('host', { type: 'gift', id });
  assert.equal(player.done, false);
  assert.equal(JSON.stringify([player.slots, player.bag, player.hp, player.bonusHp, player.gear, player.curses, player.blessing]), before);
});

test('停用舊成長系統：玩家身上殘留的設備、詛咒、祝福在戰鬥中沒有任何效果', () => {
  const session = start();
  const player = session.players[0];
  Object.assign(player, { gear: ['plate', 'shell', 'drive', 'springs', 'pulse', 'coil'], curses: ['leak', 'drag', 'heat'], blessing: 'armor', bonusHp: 66 });
  player.slots.find(Boolean).level = 5;
  const boss = session.route.flat().find(node => node.type === 'boss');
  session.enter(boss);
  const car = session.battle.cars.find(entry => entry.id === 'host');
  const base = defaultTuning().cars[player.car];
  assert.equal(car.maxHp, base.hp);
  assert.equal(car.maxSpeed, base.maxSpeed);
  assert.equal(car.mods.springs, 1);
  assert.equal(car.mods.drive, 1);
  assert.equal(car.power, 1);
  assert.equal(car.cooldown, 1);
  assert.equal(car.incoming, 1);
  assert.equal(car.shield, 0);
  assert.equal(session.maxHp(player), base.hp);
});

test('停用舊成長系統：神秘人畫面是三件裝備選一，打贏直接回路線圖', () => {
  const session = start();
  session.enter(session.route[0][0]);
  const traveler = campaign(session.view('host'), '', uiFor());
  const shown = [...traveler.matchAll(/data-act="gift" data-key="(\w+)"/g)].map(match => match[1]);
  assert.equal(shown.length, 3);
  assert.ok(shown.every(key => Object.hasOwn(WEAPONS, key)));
  for (const gift of GIFTS) assert.equal(traveler.includes(gift.name), false);
  for (const item of Object.values(GEAR)) assert.equal(traveler.includes(item.name), false);

  fight(session);
  for (const car of session.battle.cars.filter(entry => entry.team === 1)) car.hp = 0;
  session.step(1 / 60);
  assert.equal(session.phase, 'map');
  assert.doesNotMatch(campaign(session.view('host'), '', uiFor()), /data-act="reward"/);
});

test('新玩家的配樂音量預設為 0，已存的設定與其他預設值不變', () => {
  assert.equal(configFrom({}).bgmVolume, 0);
  assert.equal(configFrom().bgmVolume, 0);
  assert.equal(configFrom({ bgmVolume: 'loud' }).bgmVolume, 0);
  assert.equal(configFrom({ bgmVolume: .2 }).bgmVolume, .2);
  assert.equal(configFrom({ bgmVolume: .65 }).bgmVolume, .65);
  assert.equal(configFrom({ bgmVolume: 7 }).bgmVolume, 1);
  assert.equal(configFrom({ bgmVolume: 0 }).bgmVolume, 0);
  const fresh = configFrom({});
  assert.equal(fresh.volume, .32);
  assert.equal(fresh.mode, 'keys');
  assert.deepEqual(fresh.keys, DEFAULT_KEYS);
  assert.match(settings(fresh, null, false), /id="bgm-volume"[^>]*value="0"/);
  assert.match(settings(configFrom({ bgmVolume: .4 }), null, false), /id="bgm-volume"[^>]*value="40"/);
});

// ---- 原作場地與鏡頭 ----

const canvasBox = { width: 920, height: 540 };
const players4 = () => {
  const [first] = new Session(profile).players;
  return [0, 1, 2, 3].map(i => ({ ...first, id: 'p' + i, name: '車手' + i }));
};
// 往東（+x）從 (x, y) 找到第一格擋車格的左邊界。
function eastWall(arena, x, y) {
  for (let cx = Math.floor(x / CELL); cx < GRID; cx++) if (terrainAt(arena, cx * CELL + 1, y) < 2) return cx * CELL;
  return GRID * CELL;
}

// 9 張原作場地：代號、名稱、原作的 1P 出生點 (x, z)。
const ORIGINAL_ARENAS = [
  ['wasteland', '荒野', 376, 440],
  ['city', '市區', 192, 296],
  ['atoll', '環礁', 376, 440],
  ['spaceport', '太空港', 120, 208],
  ['construction', '建設用地', 232, 312],
  ['snowfield', '雪原', 272, 552],
  ['fortress', '堡壘', 128, 120],
  ['stadium', '競技場', 304, 472],
  ['airport', '機場', 96, 224],
];

test('場地資料：9 張原作場地都登記，名稱正確，出生點是原作 1P 出生點換算（x+12、z+4）', () => {
  assert.deepEqual(Object.keys(ARENAS), ORIGINAL_ARENAS.map(([id]) => id));
  for (const [id, name, x, z] of ORIGINAL_ARENAS) {
    assert.equal(ARENAS[id].name, name);
    assert.deepEqual(ARENAS[id].spawn, { x: x + 12, y: z + 4 }, name + ' 出生點');
  }
});

test('場地資料：每張場地的背景圖是 1024×1024 的 PNG', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const arena of Object.values(ARENAS)) {
    const png = await readFile(new URL(arena.image));
    assert.equal(png.toString('latin1', 1, 4), 'PNG', arena.name);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1024, 1024], arena.name);
  }
});

test('場地資料：格表 128×128、保留全部地形種類字元，外框封死', () => {
  for (const [id, arena] of Object.entries(ARENAS)) {
    assert.equal(arena.id, id);
    assert.equal(arena.size, GRID * CELL);
    assert.match(arena.terrain, /^[0-9a-v]{16384}$/);
    assert.equal(arenaById(id), arena);
    assert.ok(!arenaBlocked(arena, arena.spawn.x, arena.spawn.y, 30), id + ' 出生點在牆裡');
    for (let i = 0; i < GRID; i++) {
      for (const [col, row] of [[i, 0], [i, GRID - 1], [0, i], [GRID - 1, i]]) assert.ok(terrainAt(arena, col * CELL, row * CELL) < 2, id + ' 外框沒封死');
    }
  }
  assert.equal(arenaById('不存在').id, 'wasteland');
});

function terrainTrial(kind, arena, surface) {
  const [player] = players4();
  const battle = new Battle([{ ...player, car: kind }], 1, 'test', 0, seeded(19));
  const [car] = battle.cars;
  battle.cars = [car];
  battle.arena = arena;
  const cell = [...arena.terrain].findIndex((value, index) => {
    const x = (index % GRID + .5) * CELL;
    const y = (Math.floor(index / GRID) + .5) * CELL;
    return parseInt(value, 32) === surface && !arenaBlocked(arena, x, y, car.radius + CELL);
  });
  assert.ok(cell >= 0, arena.id);
  const x = (cell % GRID + .5) * CELL;
  const y = (Math.floor(cell / GRID) + .5) * CELL;
  return { battle, car, x, y };
}

test('地形：拉力車進深雪只有 100/256 極速，壓路機在深水保留完整極速', () => {
  for (const [kind, arena, surface, multiplier] of [
    ['rally', ARENAS.snowfield, 29, 100], ['roller', ARENAS.atoll, 23, 256],
  ]) {
    const { battle, car, x, y } = terrainTrial(kind, arena, surface);
    place(car, x, y, 0);
    battle.setInput(car.id, { ...neutralInput, aim: null, throttle: 1 });
    for (let frame = 0; frame < 600; frame++) {
      // 留在同一種真實地形上，量到極速時不會因為駛入別格而換倍率。
      Object.assign(car, { x, y });
      battle.step();
    }
    assert.equal(car.speed, car.maxSpeed * multiplier / 256, kind);
  }
});

test('地形：冰面使越野車的轉向和滑行減速都變為柏油路的四分之一', () => {
  const step = (arena, terrain) => {
    const { battle, car, x, y } = terrainTrial('buggy', arena, terrain);
    place(car, x, y, 0, 64);
    battle.setInput(car.id, { ...neutralInput, aim: null, turn: 1 });
    battle.step();
    return [car.angle, 64 - car.speed];
  };
  const normal = step(ARENAS.city, 2);
  const ice = step(ARENAS.snowfield, 31);
  ice.forEach((amount, index) => assert.ok(Math.abs(amount / normal[index] - .25) < 1e-8));
});

test('地形：九車各 32 格的三個原始倍率與光碟抽取結果一致', async () => {
  const { createHash } = await import('node:crypto');
  const bytes = Buffer.alloc(9 * 32 * 3 * 2);
  let offset = 0;
  const tuning = defaultTuning();
  for (const kind of ['buggy', 'rally', 'roller', 'trike', 'bus', 'mbt', 'hover', 'mcannon', 'tkreis']) {
    const { drive, decel, speed } = tuning.cars[kind].terrain;
    assert.deepEqual([drive.length, decel.length, speed.length], [32, 32, 32], kind);
    for (let index = 0; index < 32; index++) {
      for (const factor of [drive[index], decel[index], speed[index]]) {
        offset = bytes.writeInt16BE(factor, offset);
      }
    }
  }
  // 0VTL.BIN 的車種表 +16 指標。依上面的車種順序串起每台 192 個原始位元組。
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'a8673c64cdeac7b2543a27d77196c6964da2c70d8c9d384cc21f80302084c2a6');
});

const arenaIds = ORIGINAL_ARENAS.map(([id]) => id).sort();

test('抽場：BOSS 固定機場、試車場固定競技場，不消耗亂數', () => {
  const never = () => assert.fail('固定場地不該抽亂數');
  assert.equal(chooseArena('boss', never), 'airport');
  assert.equal(chooseArena('test', never), 'stadium');
});

test('抽場：一般與菁英戰把亂數範圍平均分給 9 張場地', () => {
  for (const type of ['normal', 'elite']) {
    const drawn = Array.from({ length: 9 }, (_, i) => chooseArena(type, () => (i + .5) / 9));
    assert.deepEqual(drawn.sort(), arenaIds, type);
  }
});

test('抽場：戰鬥用自己的亂數抽場，同一組種子可重現，不同種子抽得到全部場地', () => {
  const arenaOf = (type, seed) => new Battle(players4().slice(0, 1), 5, type, 0, seeded(seed)).view().arena;
  // 種子拉開距離：測試用的亂數第一個值在相近的種子之間幾乎一樣。
  const seeds = Array.from({ length: 200 }, (_, i) => (i + 1) * 104729);
  for (const type of ['normal', 'elite']) {
    const drawn = seeds.map(seed => arenaOf(type, seed));
    assert.deepEqual(seeds.map(seed => arenaOf(type, seed)), drawn, type + ' 同種子應重現');
    assert.deepEqual([...new Set(drawn)].sort(), arenaIds, type + ' 沒有抽到全部場地');
  }
  for (const seed of seeds.slice(0, 20)) {
    assert.equal(arenaOf('boss', seed), 'airport');
    assert.equal(arenaOf('test', seed), 'stadium');
  }
});

test('抽場：大廳與路線圖的試車場用競技場，BOSS 節點用機場', () => {
  const lobby = new Session(profile, 1, seeded(51));
  assert.equal(lobby.view('host').battle.arena, 'stadium');
  const session = start();
  assert.equal(session.view('host').battle.arena, 'stadium', '路線圖試車場');
  session.enter(session.route.flat().find(node => node.type === 'boss'));
  assert.equal(session.view('host').battle.arena, 'airport');
});

test('場地碰撞：圓形碰到擋車格或離開世界就被擋，貼著地板則不擋', () => {
  const arena = ARENAS.wasteland;
  const wall = eastWall(arena, 400, 444);
  assert.ok(wall > 700 && wall < 1024);
  assert.equal(arenaBlocked(arena, wall - 21, 444, 20), false);
  assert.equal(arenaBlocked(arena, wall - 19, 444, 20), true);
  assert.equal(arenaBlocked(arena, wall - 1, 444, 0), false);
  assert.equal(arenaBlocked(arena, wall + 1, 444, 0), true);
  assert.equal(arenaBlocked(arena, 5, 5, 0), true);
  assert.equal(arenaBlocked(arena, 512, 1030, 0), true);
  assert.equal(arenaBlocked(arena, 512, 512, 3000), true);
  assert.equal(arenaBlocked(arena, arena.spawn.x, arena.spawn.y, 20), false);
});

// 開車能到哪裡（測試自己算，不借用遊戲的判斷）：從場地出生點起每次上下左右移半格，
// 車身（半徑 radius 的圓）全程不能碰到擋車格。
function drivableFrom(arena, radius, blocked = (x, y, pad) => arenaBlocked(arena, x, y, pad)) {
  const node = CELL / 2;
  const side = GRID * CELL / node + 1;
  const free = new Uint8Array(side * side);
  for (let row = 0; row < side; row++) {
    for (let col = 0; col < side; col++) free[row * side + col] = blocked(col * node, row * node, radius) ? 0 : 1;
  }
  const seen = new Uint8Array(side * side);
  const queue = [Math.round(arena.spawn.y / node) * side + Math.round(arena.spawn.x / node)];
  seen[queue[0]] = free[queue[0]];
  // 世界邊緣的點一定被擋，所以左右相鄰不會繞到另一列。
  for (let head = 0; head < queue.length; head++) {
    for (const next of [queue[head] - 1, queue[head] + 1, queue[head] - side, queue[head] + side]) {
      if (free[next] && !seen[next]) { seen[next] = 1; queue.push(next); }
    }
  }
  const around = value => [Math.floor(value / node), Math.ceil(value / node)];
  return {
    free: free.reduce((total, open) => total + open, 0),
    reached: seen.reduce((total, open) => total + open, 0),
    canReach: (x, y) => around(y).some(row => around(x).some(col => seen[row * side + col] === 1)),
  };
}
// 兩點之間的直線沒有任何擋車格（子彈直直打得過去）。
function openLine(arena, from, to) {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y));
  return Array.from({ length: steps + 1 }, (_, i) => i / (steps || 1))
    .every(part => !arenaBlocked(arena, from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part, 0));
}
function assertParked(battle, label) {
  for (const car of battle.cars) assert.ok(!battle.blocked(car.x, car.y, car.radius), `${label} ${car.id} 在牆裡`);
  battle.cars.forEach((a, i) => battle.cars.slice(i + 1).forEach(b =>
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius, `${label} ${a.id} 與 ${b.id} 重疊`)));
}

// 最大的車身半徑是主力戰車的碰撞圓：原始半徑 4864 × (size 450 × scale 208 ÷ 256) ÷ 65536。
const LARGEST = 4864 * (450 * 208 / 256) / 65536;

test('可破壞障礙物：九張場地數量正確，同種子可重現，各出生點與通道保持連通', () => {
  const counts = {
    wasteland: { torch: 1 }, city: { tree: 3, silverBarrel: 2, orangeBarrel: 1 }, atoll: { palm: 6 },
    spaceport: { tank: 1, orangeBarrel: 2, silverBarrel: 2 }, construction: { tank: 2, torch: 1, silverBarrel: 2 },
    snowfield: { orangeBarrel: 3, deadTree: 3 }, fortress: { silverBarrel: 4 }, stadium: {}, airport: { missile: 2 },
  };
  for (const [id, expected] of Object.entries(counts)) {
    const locations = new Set();
    const make = seed => new Battle(players4(), 5, 'normal', 0, seeded(seed), undefined, id);
    for (const seed of [51, 777, 104729]) {
      const battle = make(seed);
      const { obstacles } = battle.view();
      const groups = Object.groupBy(obstacles, item => item.kind);
      assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([kind, items]) => [kind, items.length])), expected, id);
      assert.deepEqual(obstacles, make(seed).view().obstacles, id);
      locations.add(JSON.stringify(obstacles.map(({ x, y }) => [x, y])));
      assertParked(battle, id);
      assertBodiesClear(battle, id);
      const drive = drivableFrom(battle.arena, LARGEST, (...args) => battle.blocked(...args));
      assert.equal(drive.reached, drive.free, `${id} 種子 ${seed}`);
      for (const car of battle.cars) {
        if (drive.canReach(car.x, car.y)) continue;
        const own = drivableFrom(battle.arena, car.radius, (...args) => battle.blocked(...args));
        assert.ok(own.canReach(car.x, car.y), `${id} 種子 ${seed} ${car.id}`);
      }
    }
    if (Object.keys(expected).length) assert.ok(locations.size > 1, id);
  }
});

function obstacleBattle(id) {
  const battle = new Battle(players4().slice(0, 2), 5, 'normal', 0, seeded(104729), { battle: { startDelay: 0 } }, id);
  for (const enemy of battle.cars.filter(car => car.team === 1)) enemy.attack = Infinity;
  for (const player of battle.cars.filter(car => car.team === 0)) {
    for (const gun of player.guns) if (gun) gun.auto = false;
  }
  return battle;
}

function supplyBattle(drops = {}, count = 1, arena = 'stadium') {
  const battle = new Battle(players4().slice(0, count), 1, 'normal', 0, seeded(19), {
    battle: { startDelay: 0 }, cars: { buggy: { charge: 0 } }, drops: { chance: 1, ...drops },
  }, arena);
  for (const car of battle.cars) {
    if (car.team === 1) car.role = 'dummy';
    for (const gun of car.guns) if (gun) gun.auto = false;
  }
  return battle;
}

test('掉落道具：每 240 步輪到一個玩家，45 步後掉在車當下的位置，空位仍占一輪', () => {
  const battle = supplyBattle({}, 2);
  const [first, second] = battle.cars;
  run(battle, 239);
  assert.deepEqual(battle.view().incomingDrops, []);
  battle.step();
  assert.deepEqual(battle.view().incomingDrops.map(drop => drop.player), [first.id]);
  place(first, first.x + 60, first.y, 0);
  run(battle, 44);
  assert.deepEqual(battle.view().drops, []);
  battle.step();
  const [drop] = battle.view().drops;
  assert.deepEqual([drop.x, drop.y, drop.height], [first.x, first.y, 140]);
  run(battle, 240 - 45);
  assert.deepEqual(battle.view().incomingDrops.map(drop => drop.player), [second.id]);
  run(battle, 4 * 240);
  assert.deepEqual(battle.view().incomingDrops, []);
  run(battle, 240);
  assert.deepEqual(battle.view().incomingDrops.map(drop => drop.player), [first.id]);
});

test('掉落道具：障礙物受擊倒下時，依光碟的必掉與不掉設定產生電池', () => {
  const battle = supplyBattle({ intervalSteps: 0 }, 1, 'fortress');
  const [own] = battle.cars;
  const guaranteed = battle.view().obstacles.find(item => item.id === 'silverBarrel-2');
  const noDrop = battle.view().obstacles.find(item => item.id === 'silverBarrel-3');
  probe(battle, own, noDrop, 2048);
  battle.step();
  assert.deepEqual(battle.view().drops, []);
  probe(battle, own, guaranteed, 2048);
  battle.step();
  const [drop] = battle.view().drops;
  assert.deepEqual([drop.kind, drop.x, drop.y], ['battery', guaranteed.x, guaranteed.y]);
  assert.equal(battle.view().drops.length, 1);
});

test('掉落道具：落地才拾取，電池補 8192 且不超過上限', () => {
  const battle = supplyBattle({ intervalSteps: 1, deliverySteps: 0, fallSteps: 4, scoreJitter: 0 });
  const [own] = battle.cars;
  own.battery = 26000;
  battle.step();
  assert.equal(battle.view().drops[0].kind, 'battery');
  run(battle, 3);
  assert.equal(own.battery, 26000);
  assert.ok(battle.view().drops[0].height > 0);
  battle.step();
  assert.equal(own.battery, 32768);
  assert.deepEqual(battle.view().drops, []);

  const empty = supplyBattle({ intervalSteps: 1, deliverySteps: 0, fallSteps: 1 });
  empty.cars[0].battery = 1000;
  run(empty, 2);
  assert.equal(empty.cars[0].battery, 9192);
});

test('掉落道具：三種彈藥按各槽容量補四分之一、一半或補滿', () => {
  const tiers = [
    { thresholds: [1, 1], expected: [100, 2, 7] },
    { thresholds: [0, 1], expected: [100, 4, 15] },
    { thresholds: [0, 0], expected: [100, 8, 30] },
  ];
  for (const [tier, { thresholds, expected }] of tiers.entries()) {
    const battle = supplyBattle({ intervalSteps: 1, deliverySteps: 0, fallSteps: 1, ammoThresholds: thresholds });
    const [own] = battle.cars;
    Object.assign(own, { hp: 1000, battery: 30000 });
    const guns = ['vulcan', 'clusterB', 'smoke'].map(key => own.guns.find(gun => gun?.key === key));
    guns.forEach((gun, index) => { gun.ammo = index === 0 ? 97 : 0; });
    battle.step();
    const [item] = battle.view().drops;
    assert.deepEqual([item.kind, item.tier], ['ammo', tier]);
    battle.step();
    assert.deepEqual(guns.map(gun => gun.ammo), expected);
    assert.equal(own.guns.find(gun => gun?.key === 'shield').ammo, null);
    assert.deepEqual(battle.view().drops, []);
  }
});

test('掉落道具：下了隊友的車後步行拾取，仍補給自己的車', () => {
  const battle = supplyBattle({ intervalSteps: 1, deliverySteps: 0, fallSteps: 8 }, 2);
  const [home, borrowed] = battle.cars;
  home.battery = borrowed.battery = 0;
  battle.step();
  const [item] = battle.view().drops;
  const board = { ...neutralInput, aim: null, board: true };
  battle.setInput(home.id, board);
  battle.setInput(borrowed.id, board);
  battle.step();
  place(battle.driverOf(home.id), borrowed.x, borrowed.y, 0);
  battle.setInput(home.id, board);
  battle.step();
  assert.equal(borrowed.pilot, home.id);
  battle.setInput(home.id, board);
  battle.step();
  place(home, item.x - 76, item.y, 0);
  place(battle.driverOf(home.id), item.x, item.y, 0);
  run(battle, 5);
  assert.equal(home.battery, 8192);
  assert.equal(borrowed.battery, 0);
  assert.ok(!battle.view().drops.some(drop => drop.id === item.id));
});

test('掉落道具：電池及全部彈藥合計各上限 3 個，8 秒消失且最後 2 秒閃爍', () => {
  const battle = supplyBattle({ intervalSteps: 1, playerSlots: 1, deliverySteps: 0, fallSteps: 1, scoreJitter: 0 });
  const [own] = battle.cars;
  const { x, y } = own;
  for (let i = 0; i < 4; i++) {
    place(own, x + 56 * i, y, 0);
    battle.step();
  }
  assert.deepEqual(battle.view().drops.map(drop => drop.kind), ['battery', 'battery', 'battery']);
  const [oldest] = battle.view().drops;
  const current = () => battle.view().drops.find(drop => drop.id === oldest.id);
  Object.assign(own, { hp: 1000, battery: 30000 });
  for (let tier = 0; tier < 4; tier++) {
    battle.tuning.drops.ammoThresholds = [[1, 1], [0, 1], [0, 0], [1, 1]][tier];
    place(own, x + 56 * tier, y + 72, 0);
    battle.step();
  }
  assert.deepEqual(battle.view().drops.filter(drop => drop.kind === 'ammo').map(drop => drop.tier), [0, 1, 2]);
  run(battle, 352);
  assert.equal(current().blink, false);
  battle.step();
  assert.equal(current().blink, true);
  run(battle, 119);
  assert.ok(current());
  battle.step();
  assert.equal(current(), undefined);
});

test('掉落道具：落空的空投機率及離開座位都不產生補給', () => {
  const unlucky = supplyBattle({ chance: 0, intervalSteps: 1 });
  run(unlucky, 300);
  assert.deepEqual([unlucky.view().incomingDrops, unlucky.view().drops], [[], []]);
  const walking = supplyBattle({ intervalSteps: 1 });
  walking.step();
  assert.equal(walking.view().incomingDrops.length, 1);
  walking.setInput(walking.cars[0].id, { ...neutralInput, board: true });
  run(walking, 46);
  assert.deepEqual([walking.view().incomingDrops, walking.view().drops], [[], []]);
});

test('可破壞障礙物：實彈照原始血量扣，破損時換外觀，各種樹承受兩發', () => {
  const cases = [
    ['city', 'silverBarrel', 2048, 768], ['city', 'orangeBarrel', 2048, 768], ['construction', 'tank', 6144, 1024],
    ['wasteland', 'torch', 7168, 1024], ['airport', 'missile', 12288, 1024],
    ['city', 'tree'], ['atoll', 'palm'], ['snowfield', 'deadTree'],
  ];
  for (const [id, kind, hp, threshold] of cases) {
    const battle = obstacleBattle(id);
    const obstacle = battle.view().obstacles.find(item => item.kind === kind);
    const current = () => battle.view().obstacles.find(item => item.id === obstacle.id);
    assert.equal(obstacle.hp, hp, kind);
    probe(battle, battle.cars[0], obstacle, hp === undefined ? 896 : hp - threshold);
    battle.step();
    assert.equal(current().hp, threshold, kind);
    assert.equal(current().damaged, true, kind);
    assert.ok(battle.blocked(obstacle.x, obstacle.y), kind);
    probe(battle, battle.cars[0], obstacle, threshold ?? 896);
    battle.step();
    assert.equal(current(), undefined, kind);
    assert.equal(battle.blocked(obstacle.x, obstacle.y), false, kind);
    const blasts = battle.view().effects.filter(effect => effect.x === obstacle.x && effect.y === obstacle.y && effect.kind === 'blast');
    if (hp === undefined) assert.deepEqual(blasts.map(blast => blast.level), ['small'], kind);
    if (kind === 'silverBarrel') assert.equal(blasts.length, 0);
    if (kind === 'orangeBarrel' || kind === 'torch') assert.equal(blasts[0]?.level, 'medium');
    if (kind === 'tank') assert.equal(blasts[0]?.level, 'large');
    if (kind === 'torch') assert.ok(battle.view().hazards.some(item => item.form === 'fire'));
  }
});

test('可破壞障礙物：機場飛彈依序引爆中心和三圈各四處', () => {
  const battle = obstacleBattle('airport');
  const missile = battle.view().obstacles[0];
  probe(battle, battle.cars[0], missile, 12288);
  battle.step();
  const radii = [];
  const seen = new Set();
  for (let step = 1; step <= 54; step++) {
    battle.step();
    for (const effect of battle.view().effects.filter(effect => effect.kind === 'blast' && effect.level === 'huge')) {
      const key = [effect.x, effect.y].join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      radii.push([step, Math.round(Math.hypot(effect.x - missile.x, effect.y - missile.y))]);
    }
  }
  assert.deepEqual(radii, Array.from({ length: 13 }, (_, i) => [6 + i * 4, i ? 90 + 30 * Math.floor((i - 1) / 4) : 0]));
});

test('可破壞障礙物：近距離開火也會打到砲口前的桶，低傷害爆風能直接引爆滿血油桶', () => {
  const battle = obstacleBattle('city');
  const shooter = battle.cars[0];
  const barrel = battle.view().obstacles.find(item => item.kind === 'silverBarrel');
  const slot = shooter.guns.findIndex(gun => gun?.key === 'vulcan' && gun.mount === 'front');
  assert.ok(slot >= 0);
  place(shooter, barrel.x - 30, barrel.y, 0);
  battle.setInput(shooter.id, { ...neutralInput, fire: 1 << slot, press: 1 << slot });
  battle.step();
  assert.equal(battle.view().obstacles.find(item => item.id === barrel.id).hp, 2048 - 896);
  battle.setInput(shooter.id, neutralInput);
  const orange = battle.view().obstacles.find(item => item.kind === 'orangeBarrel');
  battle.shots.push({ ...battle.tuning.weapons.he88, id: ++battle.sequence, owner: shooter.id, team: shooter.team, key: 'he88',
    x: orange.x + 8, y: orange.y, angle: Math.PI, damage: 1, pitch: 12.5, flown: 0 });
  battle.step();
  assert.ok(!battle.view().obstacles.some(item => item.id === orange.id));
  assert.ok(battle.view().effects.some(effect => effect.level === 'medium' && effect.x === orange.x && effect.y === orange.y));
});

test('可破壞障礙物：橘色油桶的爆風會傷到引爆它的車', () => {
  const battle = obstacleBattle('city');
  const own = battle.cars[0];
  const barrel = battle.view().obstacles.find(item => item.kind === 'orangeBarrel');
  place(own, barrel.x + barrel.radius + own.radius + 2, barrel.y, 0);
  const hp = own.hp;
  probe(battle, own, barrel, 2048);
  battle.step();
  assert.equal(hp - own.hp, 1600 - 101);
});

test('可破壞障礙物：火炬塔的火堆持續存在，車輛碰到時開始燃燒四秒', () => {
  const battle = obstacleBattle('wasteland');
  const own = battle.cars[0];
  const [torch] = battle.view().obstacles;
  probe(battle, own, torch, 7168);
  run(battle, 300);
  assert.ok(battle.view().hazards.some(item => item.form === 'fire' && item.x === torch.x && item.y === torch.y));
  place(own, torch.x, torch.y, 0);
  battle.step();
  assert.equal(own.burn, 240);
});

test('可破壞障礙物：主力戰車殘骸挨一發火神砲縮小，再挨一發以小爆炸清除', () => {
  const battle = obstacleBattle('stadium');
  const shooter = battle.cars[0];
  const enemy = battle.cars.find(car => car.team === 1);
  enemy.kind = 'mbt';
  battle.applyCarStats(enemy);
  const { x, y } = battle.arena.spawn;
  place(enemy, x + 175, y, 0);
  const current = () => battle.view().cars.find(car => car.id === enemy.id);
  probe(battle, shooter, enemy, 200000);
  battle.step();
  assert.deepEqual([current().hp, current().wreckScale], [0, 1]);
  assert.ok(battle.view().drivers.some(driver => driver.owner === enemy.id));
  probe(battle, shooter, enemy);
  battle.step();
  assert.equal(current().wreckScale, (450 - 896 / 4) / 450);
  probe(battle, shooter, enemy);
  battle.step();
  assert.equal(current(), undefined);
  assert.equal(battle.blocked(enemy.x, enemy.y), false);
  assert.ok(battle.view().effects.some(effect => effect.kind === 'blast' && effect.level === 'small' && effect.x === enemy.x && effect.y === enemy.y));
});
// 一台車實際佔的圓（半徑與位置照原作資料換算；位置的原始值扣掉轉動中心，負值表示在車頭方向；半徑 0 的沒有）。
function bodyOf(car) {
  const { hit } = defaultTuning().cars[car.kind];
  const factor = hit.size * hit.scale / 256 / 65536;
  return [[hit.frontRadius, hit.frontOffset], [hit.rearRadius, hit.rearOffset]].filter(([radius]) => radius > 0).map(([radius, offset]) => {
    const along = (offset - (hit.pivot ?? 0)) * factor;
    return { x: car.x - Math.cos(car.angle) * along, y: car.y - Math.sin(car.angle) * along, r: radius * factor };
  });
}
// 車身的兩個圓都不插進擋車格、也不和別台車的碰在一起，否則長車一開場就嵌在牆裡或撞成一團。
function assertBodiesClear(battle, label) {
  for (const car of battle.cars) {
    for (const circle of bodyOf(car)) assert.ok(!battle.blocked(circle.x, circle.y, circle.r), `${label} ${car.id}（${car.kind}）車身插進牆裡`);
  }
  battle.cars.forEach((a, i) => battle.cars.slice(i + 1).forEach(b =>
    assert.ok(!bodyOf(a).some(one => bodyOf(b).some(two => Math.hypot(one.x - two.x, one.y - two.y) < one.r + two.r)), `${label} ${a.id} 與 ${b.id} 車身碰在一起`)));
}

for (const [id, name] of ORIGINAL_ARENAS) {
  test(`出生點（${name}）：9 種車各開 1～4 台，不卡牆、車身不插牆也不互碰，隊友在出生點旁邊`, () => {
    for (const kind of ALL_CARS) {
      for (let size = 1; size <= 4; size++) {
        const players = players4().slice(0, size).map(player => ({ ...player, car: kind }));
        const battle = new Battle(players, 1, 'battle', 0, seeded(size), undefined, id);
        const label = size + ' 台 ' + kind;
        assertParked(battle, label);
        assertBodiesClear(battle, label);
        const { spawn } = battle.arena;
        const [first, ...rest] = battle.cars.filter(car => car.team === 0);
        assert.deepEqual([first.x, first.y], [spawn.x, spawn.y], label + ' 第一位不在出生點');
        for (const other of rest) {
          assert.ok(Math.hypot(other.x - spawn.x, other.y - spawn.y) < 160, label + ' 隊友離出生點太遠');
          assert.ok(openLine(battle.arena, spawn, other), `${label} 隊友 ${other.id} 隔在牆後`);
        }
      }
    }
  });

  test(`出生點（${name}）：1～4 位玩家都不卡牆、不重疊，第一位在出生點、隊友在旁邊且中間沒有牆`, () => {
    for (let size = 1; size <= 4; size++) {
      const battle = new Battle(players4().slice(0, size), 1, 'battle', 0, seeded(size), undefined, id);
      const { spawn } = battle.arena;
      assert.equal(battle.view().arena, id);
      assertParked(battle, size + ' 人');
      const [first, ...rest] = battle.cars.filter(car => car.team === 0);
      assert.equal(rest.length, size - 1);
      assert.deepEqual([first.x, first.y], [spawn.x, spawn.y], '第一位不在出生點');
      for (const other of rest) {
        assert.ok(Math.hypot(other.x - spawn.x, other.y - spawn.y) < 120, '隊友離出生點太遠');
        assert.ok(openLine(battle.arena, spawn, other), `隊友 ${other.id} 隔在牆後`);
      }
    }
  });

  test(`出生點（${name}）：練習場的兩個靶不卡牆，開車到得了，從出生點直線打得到`, () => {
    for (let size = 1; size <= 4; size++) {
      const battle = new Battle(players4().slice(0, size), 1, 'test', 0, seeded(1), undefined, id);
      assertParked(battle, size + ' 人');
      const targets = battle.cars.filter(car => car.team === 1);
      assert.deepEqual(targets.map(car => car.role), ['dummy', 'turret']);
      const map = drivableFrom(battle.arena, targets[0].radius);
      for (const target of targets) {
        assert.ok(map.canReach(target.x, target.y), `${target.name} 開車到不了`);
        assert.ok(openLine(battle.arena, battle.arena.spawn, target), `${target.name} 從出生點看過去隔著牆`);
      }
    }
    // 實際對著靶開一槍，扣得到血。
    for (const role of ['dummy', 'turret']) {
      const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(1), undefined, id);
      const own = battle.cars.find(car => car.team === 0);
      const target = battle.cars.find(car => car.role === role);
      battle.cars = [own, target];
      target.attack = 99;
      own.guns[1].auto = false;
      const { spawn } = battle.arena;
      const angle = Math.atan2(target.y - spawn.y, target.x - spawn.x);
      const back = Math.min(200, Math.hypot(target.x - spawn.x, target.y - spawn.y));
      place(own, target.x - Math.cos(angle) * back, target.y - Math.sin(angle) * back, angle);
      battle.setInput(own.id, press);
      run(battle, 30);
      assert.ok(target.hp < target.maxHp, `${target.name} 打不到`);
    }
  });

  test(`出生點（${name}）：多組種子的敵車與 BOSS 不卡牆、離出生點至少 400，而且從玩家出生點開車到得了`, () => {
    let map;
    for (let size = 1; size <= 4; size++) {
      for (let seed = 1; seed <= 20; seed++) {
        for (const [type, floor] of [['battle', seed % 15 + 1], ['elite', seed % 15 + 1], ['boss', 15]]) {
          const label = size + ' 人 ' + type + ' 種子 ' + seed;
          const battle = new Battle(players4().slice(0, size), floor, type, seed % BOSSES.length, seeded(seed * 104729), undefined, id);
          const { spawn } = battle.arena;
          assertParked(battle, label);
          assertBodiesClear(battle, label);
          map ??= drivableFrom(battle.arena, LARGEST); // 最大的車也要開得到每一台敵車
          const enemies = battle.cars.filter(car => car.team === 1);
          assert.ok(enemies.length >= 1);
          for (const enemy of enemies) {
            assert.ok(Math.hypot(enemy.x - spawn.x, enemy.y - spawn.y) >= 400, label + ' 敵人太近');
            assert.ok(map.canReach(enemy.x, enemy.y), `${label} 敵人在 (${enemy.x}, ${enemy.y})，開車到不了`);
          }
        }
      }
    }
    // 放得下車的地方全部互通，所以不只上面抽到的位置，任何種子都不會生在被牆圍住的空地。
    assert.equal(map.reached, map.free, '有開車到不了的空地');
  });
}

test('試車場裡停在牆邊換成大車：換好的車挪到旁邊的空位，不會卡在牆裡', () => {
  const session = new Session(profile, 1, seeded(51));
  const battle = session.battleFor('host');
  const own = () => battle.cars.find(car => car.id === 'host');
  const { x, y } = battle.arena.spawn;
  const wall = eastWall(battle.arena, x, y);
  place(own(), wall - 16, y, 0);
  assert.ok(!battle.blocked(own().x, own().y, own().radius), '越野車貼著牆停得下');
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'bus' } });
  assert.equal(own().kind, 'bus');
  assert.ok(!battle.blocked(own().x, own().y, own().radius), '巴士卡在牆裡');
  assert.ok(Math.hypot(own().x - (wall - 16), own().y - y) < 80, '只挪到附近');
});

test('出生點：同一組種子位置相同，不同種子位置不同', () => {
  const where = seed => new Battle(players4().slice(0, 1), 5, 'battle', 0, seeded(seed), undefined, 'wasteland').cars.filter(car => car.team === 1).map(car => [car.x, car.y].join());
  assert.deepEqual(where(7), where(7));
  assert.notDeepEqual(where(7), where(8));
});

test('場地碰撞：車開向牆會被擋在牆前', () => {
  const arena = ARENAS.wasteland;
  const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(5), undefined, 'wasteland');
  const car = battle.cars.find(entry => entry.team === 0);
  const wall = eastWall(arena, 600, 444);
  Object.assign(car, { x: 600, y: 444, angle: 0, speed: 0 });
  battle.setInput('p0', { throttle: 1, turn: 0, aim: null, fire: 0, press: 0 });
  for (let frame = 0; frame < 60 * 4; frame++) battle.step(1 / 60);
  assert.ok(car.x > 700, '車應該有往牆開');
  assert.ok(car.x + car.radius <= wall, `車 ${car.x} + 半徑 ${car.radius} 超過牆 ${wall}`);
});

test('場地碰撞：子彈撞牆消失，不會穿牆', () => {
  const arena = ARENAS.wasteland;
  const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(5), undefined, 'wasteland');
  const car = battle.cars.find(entry => entry.team === 0);
  const wall = eastWall(arena, 600, 444);
  Object.assign(car, { x: wall - 150, y: 444, angle: 0, speed: 0 });
  car.guns[1].auto = false;
  battle.cars = battle.cars.filter(entry => entry.team === 0);
  battle.setInput('p0', { throttle: 0, turn: 0, aim: null, fire: 0, press: 1 << 1 });
  let flew = 0;
  let farthest = 0;
  for (let frame = 0; frame < 120; frame++) {
    battle.step();
    for (const shot of battle.shots) { flew++; farthest = Math.max(farthest, shot.x); }
  }
  assert.ok(flew > 0, '應該有射出子彈');
  assert.ok(farthest < wall, '子彈飛進牆裡');
  assert.equal(battle.shots.length, 0);
});

test('場地碰撞：牆隔著的目標不會被電弧或爆炸傷到（沿線有牆就不算）', () => {
  const arena = ARENAS.wasteland;
  const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(5), undefined, 'wasteland');
  // 貼著外框兩側（一個在場內，一個在場外）：中間隔著擋車格。
  assert.equal(battle.clearSegment({ x: 500, y: 444 }, { x: 500, y: 500 }), true);
  assert.equal(battle.clearSegment({ x: 500, y: 444 }, { x: 500, y: 20 }), false);
  assert.equal(battle.clearSegment({ x: eastWall(arena, 600, 444) - 10, y: 444 }, { x: 1010, y: 444 }), false);
});

test('敵人遇到前方的牆會繞開，不會一直頂著牆', () => {
  const arena = ARENAS.wasteland;
  const battle = new Battle(players4().slice(0, 1), 1, 'battle', 0, seeded(2), { obstacles: { torch: { radius: 0 } } }, 'wasteland');
  battle.started = 0;
  const [enemy] = battle.cars.filter(car => car.team === 1);
  const car = battle.cars.find(entry => entry.team === 0);
  battle.cars = [car, enemy];
  car.hp = car.maxHp = 1e9;
  const wall = eastWall(arena, 600, 444);
  // 玩家在東牆的另一側（牆外），敵人在牆內側朝牆走；不管怎樣敵人都不能進到牆裡。
  Object.assign(enemy, { x: wall - 120, y: 444, angle: 0, speed: 0 });
  Object.assign(car, { x: 400, y: 444 });
  enemy.attack = 99;
  for (let frame = 0; frame < 60 * 6; frame++) {
    battle.step(1 / 60);
    assert.ok(!arenaBlocked(arena, enemy.x, enemy.y, enemy.radius), '敵人進到牆裡');
  }
});

test('鏡頭：跟車以自己的車為中心並夾在世界範圍內', () => {
  const size = 1024;
  const centered = cameraView('follow', size, canvasBox, { x: 500, y: 520 });
  assert.equal(centered.scale, 1);
  assert.deepEqual(worldToCanvas(centered, { x: 500, y: 520 }), { x: 460, y: 270 });
  const corner = cameraView('follow', size, canvasBox, { x: 10, y: 10 });
  assert.deepEqual(worldToCanvas(corner, { x: 0, y: 0 }), { x: 0, y: 0 });
  const far = cameraView('follow', size, canvasBox, { x: 1020, y: 1020 });
  assert.deepEqual(worldToCanvas(far, { x: size, y: size }), { x: canvasBox.width, y: canvasBox.height });
  for (const focus of [{ x: 0, y: 0 }, { x: 300, y: 900 }, { x: 1024, y: 512 }, null]) {
    const view = cameraView('follow', size, canvasBox, focus);
    const topLeft = canvasToWorld(view, { x: 0, y: 0 });
    const bottomRight = canvasToWorld(view, { x: canvasBox.width, y: canvasBox.height });
    assert.ok(topLeft.x >= 0 && topLeft.y >= 0 && bottomRight.x <= size && bottomRight.y <= size, '畫面露出世界之外');
  }
});

test('鏡頭：整張場地縮放到塞進畫布並置中，完整看得到整個世界', () => {
  const view = cameraView('whole', 1024, canvasBox, { x: 100, y: 100 });
  assert.ok(Math.abs(view.scale - 540 / 1024) < 1e-12);
  const origin = worldToCanvas(view, { x: 0, y: 0 });
  const end = worldToCanvas(view, { x: 1024, y: 1024 });
  assert.ok(origin.x >= 0 && origin.y >= -1e-9 && end.x <= canvasBox.width && end.y <= canvasBox.height + 1e-9);
  assert.ok(Math.abs(origin.x - (canvasBox.width - end.x)) < 1e-9, '左右沒有置中');
  assert.ok(Math.abs(origin.y) < 1e-9 && Math.abs(end.y - canvasBox.height) < 1e-9);
  const same = cameraView('whole', 1024, canvasBox, null);
  assert.deepEqual(same, view, '整張場地不隨車移動');
});

test('鏡頭：畫布與世界座標在兩種鏡頭下都能來回換算', () => {
  for (const mode of CAMERA_MODES) {
    for (const focus of [{ x: 200, y: 300 }, { x: 888, y: 700 }, null]) {
      const view = cameraView(mode, 1024, canvasBox, focus);
      for (const point of [{ x: 0, y: 0 }, { x: 460, y: 270 }, { x: 920, y: 540 }, { x: 123.5, y: 456.25 }]) {
        const back = worldToCanvas(view, canvasToWorld(view, point));
        assert.ok(Math.abs(back.x - point.x) < 1e-9 && Math.abs(back.y - point.y) < 1e-9, mode);
      }
    }
  }
  // 畫布縮放顯示在頁面上（letterbox）的來回換算。
  const fit = canvasFit({ left: 40, top: 20, width: 700, height: 500 }, canvasBox);
  assert.ok(Math.abs(fit.scale - 700 / 920) < 1e-12);
  const client = canvasToClient(fit, { x: 460, y: 270 });
  assert.ok(Math.abs(client.x - 390) < 1e-9 && Math.abs(client.y - 270) < 1e-9);
  const back = clientToCanvas(fit, client);
  assert.ok(Math.abs(back.x - 460) < 1e-9 && Math.abs(back.y - 270) < 1e-9);
});

test('鏡頭：沒有自己的車時改看活著的隊友，再沒有就看出生點；滑鼠瞄準用世界座標', () => {
  const battle = new Battle(players4().slice(0, 2), 1, 'test', 0, seeded(3), undefined, 'wasteland');
  const [own, mate] = battle.cars.filter(car => car.team === 0);
  assert.equal(cameraFocus(battle.view(), 'p0').id, 'p0');
  assert.equal(cameraFocus(battle.view(), 'nobody').id, own.id);
  own.hp = 0;
  assert.equal(cameraFocus(battle.view(), 'nobody').id, mate.id);
  mate.hp = 0;
  assert.deepEqual(cameraFocus(battle.view(), 'nobody'), ARENAS.wasteland.spawn);
  mate.hp = 10;
  const view = battleCamera(battle.view(), 'p0', 'follow', canvasBox);
  const world = canvasToWorld(view, { x: 700, y: 270 });
  const aim = Math.atan2(world.y - own.y, world.x - own.x);
  assert.ok(Math.abs(aim) < 1e-9, '指標在畫面右側時，瞄準應朝正東');
  const whole = battleCamera(battle.view(), 'p0', 'whole', canvasBox);
  const target = canvasToWorld(whole, worldToCanvas(whole, { x: 300, y: 300 }));
  assert.ok(Math.abs(target.x - 300) < 1e-9 && Math.abs(target.y - 300) < 1e-9);
});

test('鏡頭：別人的戰鬥游標以世界座標傳送，經自己的鏡頭放回畫面，畫面外不畫', () => {
  const view = cameraView('follow', 1024, canvasBox, { x: 500, y: 520 });
  const box = { left: 100, top: 50, width: 920, height: 540 };
  const layer = { left: 100, top: 50 };
  const shown = battleCursorPoint({ x: 500 / 1024, y: 520 / 1024 }, 1024, view, box, canvasBox, layer);
  assert.ok(Math.abs(shown.x - 460) < 1e-9 && Math.abs(shown.y - 270) < 1e-9);
  assert.equal(battleCursorPoint({ x: 50 / 1024, y: 50 / 1024 }, 1024, view, box, canvasBox, layer), null);
  const whole = cameraView('whole', 1024, canvasBox, null);
  assert.notEqual(battleCursorPoint({ x: 50 / 1024, y: 50 / 1024 }, 1024, whole, box, canvasBox, layer), null);
});

test('場地名稱：9 張場地的戰鬥畫面標題都顯示場地名稱與戰鬥種類', () => {
  const session = start();
  fight(session);
  const view = session.view('host');
  for (const [id, name] of ORIGINAL_ARENAS) {
    view.battle.arena = id;
    assert.ok(campaign(view, '', uiFor()).includes(`<h2>${name} · 普通戰</h2>`), name);
  }
});

test('戰場畫面資料只帶場地代號，不含格表；單人、多人、大廳與戰鬥都一樣', () => {
  const secrets = Object.values(ARENAS).map(arena => arena.terrain.slice(8000, 8060));
  const solo = start(1);
  const lobby = new Session(profile, 2, seeded(51));
  lobby.join('guest-1', { ...profile, name: '車手-1' });
  const views = [[lobby.view('host'), 'stadium'], [lobby.view('guest-1'), 'stadium']];
  fight(solo);
  views.push([solo.view('host'), 'wasteland']);
  const team = start(2);
  team.enter(team.route[2][0]);
  const drawn = team.battle.arena.id;
  views.push([team.view('host'), drawn], [team.view('guest-1'), drawn]);
  for (const [view, arena] of views) {
    assert.equal(view.battle.arena, arena);
    assert.ok(!('map' in view.battle) && !('terrain' in view.battle));
    const text = JSON.stringify(view.battle);
    assert.ok(secrets.every(secret => !text.includes(secret)), '戰場畫面資料不該帶格表');
    assert.ok(text.length < 12000, '戰場畫面資料太大：' + text.length);
  }
});

test('鏡頭設定：預設跟車，存下來的整張場地照舊，壞值回到預設；設定畫面有兩個選項', () => {
  assert.equal(configFrom().camera, 'follow');
  assert.equal(configFrom({ camera: 'whole' }).camera, 'whole');
  assert.equal(configFrom({ camera: 'sideways' }).camera, 'follow');
  assert.equal(configFrom({ camera: 7 }).camera, 'follow');
  for (const camera of ['follow', 'whole']) {
    const html = settings({ ...uiFor().config, camera }, null, false);
    assert.match(html, new RegExp(`class="active" data-act="camera" data-key="${camera}"`));
    assert.match(html, new RegExp(`data-act="camera" data-key="${camera === 'follow' ? 'whole' : 'follow'}"`));
    assert.doesNotMatch(html, new RegExp(`class="active" data-act="camera" data-key="${camera === 'follow' ? 'whole' : 'follow'}"`));
  }
});

test('鏡頭設定：只影響自己的畫面，不進入遊戲狀態，兩位玩家各自換算', () => {
  const session = start(2);
  session.enter(session.route[2][0]);
  const host = session.view('host');
  const guest = session.view('guest-1');
  const hostView = battleCamera(host.battle, 'host', 'follow', canvasBox);
  const guestView = battleCamera(guest.battle, 'guest-1', 'whole', canvasBox);
  assert.equal(hostView.scale, 1);
  assert.ok(guestView.scale < 1);
  assert.ok(!JSON.stringify(host).includes('whole'));
});

// ---- 金手指：調整數值的網頁與套用 ----

// 戰鬥中把一台固定靶擺在正前方，回傳「打一發會扣多少血」的函式。
function aimedShot(session) {
  bare(session); // 量的是火神砲一發的傷害，其他裝備拿掉。
  const battle = fight(session);
  session.dispatch('host', { type: 'autoFire', id: session.players[0].slots[1].id, on: false });
  const car = battle.cars.find(entry => entry.team === 0);
  const target = asBuggy(battle, battle.cars.find(entry => entry.team === 1));
  for (const other of battle.cars.filter(entry => entry.team === 1 && entry !== target)) Object.assign(other, { x: 800, y: 700 });
  const { x, y } = battle.arena.spawn;
  Object.assign(target, { x: x + 143, y, angle: Math.PI, hp: 90000, maxHp: 90000, role: 'dummy', speed: 0 });
  Object.assign(car, { x, y, angle: 0, speed: 0 });
  return () => {
    const before = session.view('host').battle.cars.find(entry => entry.id === target.id).hp;
    session.dispatch('host', { ...neutralInput, press: 1 << 1 });
    frames(session, 20);
    return before - session.view('host').battle.cars.find(entry => entry.id === target.id).hp;
  };
}

test('金手指：房主送出調整後，進行中的戰鬥立即套用', () => {
  const session = start();
  const shoot = aimedShot(session);
  assert.equal(shoot(), 896 - 144);
  session.dispatch('host', { type: 'tuning', tuning: { weapons: { vulcan: { damage: 2000 } } } });
  assert.equal(shoot(), 2000 - 144);
  assert.equal(session.tuning.weapons.vulcan.damage, 2000);

  session.dispatch('host', { type: 'tuning', tuning: { weapons: { vulcan: { damage: 2000 } }, cars: { buggy: { hp: 20000 } } } });
  assert.equal(ownCar(session).maxHp, 20000);
  assert.equal(ownCar(session).hp, 20000);
});

test('金手指：隊員送來的調整被忽略，數值不變', () => {
  const session = start(2);
  const before = JSON.stringify(session.tuning);
  session.dispatch('guest-1', { type: 'tuning', tuning: { weapons: { vulcan: { damage: 1 } }, cars: { buggy: { hp: 1 } } } });
  assert.equal(JSON.stringify(session.tuning), before);
  fight(session);
  assert.equal(ownCar(session).maxHp, 32768);
  // 房主自己送的仍然有效。
  session.dispatch('host', { type: 'tuning', tuning: { cars: { buggy: { hp: 1000 } } } });
  assert.equal(session.tuning.cars.buggy.hp, 1000);
  assert.equal(ownCar(session).maxHp, 1000);
});

test('金手指：每次送的差異整份替換，這次沒有的欄位回到預設值', () => {
  const session = start();
  const shoot = aimedShot(session);
  session.dispatch('host', { type: 'tuning', tuning: { weapons: { vulcan: { damage: 2000, cooldown: 30 } }, battle: { startDelay: 5 } } });
  assert.equal(shoot(), 2000 - 144);
  assert.equal(session.tuning.weapons.vulcan.cooldown, 30);
  session.dispatch('host', { type: 'tuning', tuning: { battle: { startDelay: 5 } } });
  assert.equal(session.tuning.weapons.vulcan.damage, 896);
  assert.equal(session.tuning.weapons.vulcan.cooldown, 14);
  assert.equal(session.tuning.battle.startDelay, 5);
  frames(session, 40); // 等上一發的冷卻跑完
  assert.equal(shoot(), 896 - 144);
  session.dispatch('host', { type: 'tuning', tuning: {} });
  assert.deepEqual(session.tuning, defaultTuning());
});

test('金手指：格式不對的調整被忽略，不會弄壞數值表', () => {
  const session = start();
  for (const tuning of [undefined, null, 'x', 5, [1, 2]]) session.dispatch('host', { type: 'tuning', tuning });
  assert.deepEqual(session.tuning, defaultTuning());
  session.dispatch('host', { type: 'tuning', tuning: { cars: { buggy: { hp: 'many', weight: Infinity } }, nonsense: { a: 1 } } });
  assert.equal(session.tuning.cars.buggy.hp, 32768);
  assert.equal(session.tuning.cars.buggy.weight, 220);
});

test('金手指：整份調整表不會放進每次送出的畫面資料', () => {
  const session = start();
  session.dispatch('host', { type: 'tuning', tuning: { economy: { eliteReward: 3737 } } });
  assert.equal(session.tuning.economy.eliteReward, 3737);
  assert.ok(!JSON.stringify(session.view('host')).includes('3737'));
  assert.ok(!('tuning' in session.view('host')));
});

test('金手指：開局傳入的差異也是整份生效，戰鬥一開始就用調過的值', () => {
  const session = start(1, { weapons: { vulcan: { damage: 1500 } } });
  const shoot = aimedShot(session);
  assert.equal(shoot(), 1500 - 144);
});

test('金手指：隊員收到房主生效的數值表，數值變動時才再送一次', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(7), { weapons: { vulcan: { damage: 1500 } } });
  const host = track(await HostRoom.open('TUNE01', session));
  const received = [];
  const guest = track(await GuestRoom.open('TUNE01', profile, { ...quiet, tuning: table => received.push(table) }));
  const wait = () => new Promise(resolve => setTimeout(resolve, 20));
  await wait();
  assert.equal(received.length, 1);
  assert.equal(received[0].weapons.vulcan.damage, 1500);
  assert.deepEqual(received[0], session.tuning);

  host.sendViews();
  host.sendViews();
  await wait();
  assert.equal(received.length, 1, '數值沒變就不重送');

  session.dispatch('host', { type: 'tuning', tuning: { weapons: { vulcan: { damage: 2200 } } } });
  host.sendViews();
  host.sendViews();
  await wait();
  assert.equal(received.length, 2);
  assert.equal(received[1].weapons.vulcan.damage, 2200);
  assert.equal(received[1].cars.buggy.hp, 32768, '送的是整份生效數值表');
  assert.ok(guest);
}));

test('金手指：隊員重連後也會再收到一次數值表', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(7));
  const host = track(await HostRoom.open('TUNE02', session));
  session.dispatch('host', { type: 'tuning', tuning: { cars: { buggy: { hp: 4321 } } } });
  const received = [];
  track(await GuestRoom.open('TUNE02', profile, { ...quiet, tuning: table => received.push(table) }));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(received.at(-1).cars.buggy.hp, 4321);
  assert.ok(host);
}));

test('金手指：房主只送和預設值不同的部分', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(7));
  const host = track(await HostRoom.open('TUNE04', session));
  track(await GuestRoom.open('TUNE04', profile, quiet));
  const link = [...host.connections.values()][0].connection;
  const sent = [];
  const send = link.send.bind(link);
  link.send = data => { sent.push(typeof data === 'string' ? JSON.parse(data) : data); send(data); };
  session.dispatch('host', { type: 'tuning', tuning: { weapons: { vulcan: { damage: 2200 } } } });
  host.sendViews();
  assert.deepEqual(sent.filter(data => data.type === 'tuning'), [{ type: 'tuning', diff: { weapons: { vulcan: { damage: 2200 } } } }]);
}));

test('金手指：隊員只收下數值表裡本來就有、型別相符的欄位', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(7));
  const host = track(await HostRoom.open('TUNE05', session));
  const received = [];
  track(await GuestRoom.open('TUNE05', profile, { ...quiet, tuning: table => received.push(table) }));
  const wait = () => new Promise(resolve => setTimeout(resolve, 20));
  await wait();
  [...host.connections.values()][0].connection.send({ type: 'tuning', diff: { cars: { buggy: { name: '<img src=x>', hp: 'many', weight: 300 } } } });
  await wait();
  assert.equal(received.at(-1).cars.buggy.name, undefined);
  assert.equal(received.at(-1).cars.buggy.hp, 32768);
  assert.equal(received.at(-1).cars.buggy.weight, 300);
}));

test('金手指：沒有提供 tuning 回呼的舊呼叫方式也不會出錯', () => withFakeNetwork(async ({ GuestRoom, HostRoom, track }) => {
  const session = new Session(profile, 2, seeded(7));
  const host = track(await HostRoom.open('TUNE03', session));
  track(await GuestRoom.open('TUNE03', profile, quiet));
  host.sendViews();
  await new Promise(resolve => setTimeout(resolve, 20));
}));

// ---- 金手指網頁用的純資料函式 ----

const tuningData = () => import('../game/tuning-data.mjs');
const leavesOf = (value, path = []) => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? Object.entries(value).flatMap(([key, child]) => leavesOf(child, [...path, key])) : [[path.join('.'), value]];

test('金手指資料：攤平後涵蓋數值表的每一個葉節點，包含巢狀與陣列', async () => {
  const { tuningFields } = await tuningData();
  const defaults = defaultTuning();
  const fields = tuningFields(defaults);
  const expected = leavesOf(defaults);
  assert.deepEqual(fields.map(field => field.id), expected.map(([id]) => id));
  assert.ok(fields.some(field => field.id === 'cars.buggy.armor.front'));
  for (const [id, value] of expected) assert.deepEqual(fields.find(field => field.id === id).value, value, id);
  const kind = id => fields.find(field => field.id === id).type;
  assert.equal(kind('cars.buggy.armor.front'), 'number');
  assert.equal(kind('battle.enemyCountFloors'), 'numbers');
  assert.equal(kind('weapons.vulcan.color'), 'text');
  assert.equal(kind('weapons.vulcan.mode'), 'text');
  assert.deepEqual(fields.find(field => field.id === 'cars.buggy.armor.front').path, ['cars', 'buggy', 'armor', 'front']);
});

test('金手指資料：數值表多一個欄位就自動出現在清單，布林也支援', async () => {
  const { tuningFields } = await tuningData();
  const table = defaultTuning();
  table.cars.buggy.armor.side = 80;
  table.extras = { flag: true, list: [1, 2, 3], nested: { deep: { name: 'x' } } };
  const fields = tuningFields(table);
  assert.equal(fields.find(field => field.id === 'cars.buggy.armor.side').value, 80);
  assert.equal(fields.find(field => field.id === 'extras.flag').type, 'boolean');
  assert.equal(fields.find(field => field.id === 'extras.list').type, 'numbers');
  assert.deepEqual(fields.find(field => field.id === 'extras.nested.deep.name').path, ['extras', 'nested', 'deep', 'name']);
  assert.equal(fields.length, leavesOf(table).length);
});

test('金手指資料：差異只含改過的值，改回預設值就消失，套回去得到相同的生效表', async () => {
  const { diffTuning, effectiveTuning, withFieldValue } = await tuningData();
  const defaults = defaultTuning();
  assert.deepEqual(diffTuning(defaults, defaults), {});

  let diff = withFieldValue({}, defaults, ['cars', 'buggy', 'armor', 'front'], 200);
  diff = withFieldValue(diff, defaults, ['battle', 'enemyCountFloors'], [3, 6, 9]);
  diff = withFieldValue(diff, defaults, ['weapons', 'vulcan', 'color'], '#fff');
  assert.deepEqual(diff, { cars: { buggy: { armor: { front: 200 } } }, battle: { enemyCountFloors: [3, 6, 9] }, weapons: { vulcan: { color: '#fff' } } });

  const effective = effectiveTuning(diff);
  assert.equal(effective.cars.buggy.armor.front, 200);
  assert.equal(effective.cars.buggy.armor.rear, 101);
  assert.deepEqual(effective.battle.enemyCountFloors, [3, 6, 9]);
  assert.deepEqual(diffTuning(defaults, effective), diff);
  assert.deepEqual(effectiveTuning(diffTuning(defaults, effective)), effective);

  // 改回預設值：欄位從差異中消失，空的上層也一併拿掉；原本的差異物件不被改動。
  const before = structuredClone(diff);
  const reverted = withFieldValue(diff, defaults, ['cars', 'buggy', 'armor', 'front'], 144);
  assert.deepEqual(diff, before);
  assert.deepEqual(reverted, { battle: { enemyCountFloors: [3, 6, 9] }, weapons: { vulcan: { color: '#fff' } } });
  assert.deepEqual(withFieldValue(reverted, defaults, ['battle', 'enemyCountFloors'], [5, 10]).battle, undefined);
});

test('金手指資料：預設值之後改了，沒被調過的欄位跟著新預設，被調過的維持', async () => {
  const { diffTuning, effectiveTuning } = await tuningData();
  const oldDefaults = defaultTuning();
  const adjusted = mergeTuning(oldDefaults, { weapons: { vulcan: { damage: 1000 } } });
  const diff = diffTuning(oldDefaults, adjusted);
  assert.deepEqual(diff, { weapons: { vulcan: { damage: 1000 } } });
  const newDefaults = defaultTuning();
  newDefaults.weapons.vulcan.cooldown = 20;
  const effective = effectiveTuning(diff, newDefaults);
  assert.equal(effective.weapons.vulcan.cooldown, 20);
  assert.equal(effective.weapons.vulcan.damage, 1000);
});

test('金手指資料：匯出內容是完整的生效數值表', async () => {
  const { exportTuning } = await tuningData();
  const diff = { cars: { buggy: { hp: 777 } } };
  const exported = JSON.parse(exportTuning(diff));
  assert.deepEqual(exported, mergeTuning(defaultTuning(), diff));
  assert.deepEqual(leavesOf(exported).map(([id]) => id), leavesOf(defaultTuning()).map(([id]) => id));
  assert.equal(exported.cars.buggy.hp, 777);
  assert.equal(exported.cars.buggy.maxSpeed, 1184);
  assert.deepEqual(JSON.parse(exportTuning({})), defaultTuning());
});

test('金手指資料：存取 localStorage 只存差異，壞資料與讀寫失敗都回到預設', async () => {
  const { TUNING_STORE_KEY, loadTuningDiff, saveTuningDiff } = await tuningData();
  const memory = new Map();
  const storage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) };
  assert.deepEqual(loadTuningDiff(storage), {});
  saveTuningDiff(storage, { cars: { buggy: { hp: 500 } } });
  assert.deepEqual(JSON.parse(memory.get(TUNING_STORE_KEY)), { cars: { buggy: { hp: 500 } } });
  assert.deepEqual(loadTuningDiff(storage), { cars: { buggy: { hp: 500 } } });
  saveTuningDiff(storage, {});
  assert.equal(memory.has(TUNING_STORE_KEY), false);

  memory.set(TUNING_STORE_KEY, '{壞掉');
  assert.deepEqual(loadTuningDiff(storage), {});
  // 讀回來時，已經等於預設值、型別不對或已不存在的欄位都被濾掉。
  memory.set(TUNING_STORE_KEY, JSON.stringify({ cars: { buggy: { hp: 32768, weight: 'x', gone: 1 } }, weapons: { vulcan: { damage: 5 } }, junk: 1 }));
  assert.deepEqual(loadTuningDiff(storage), { weapons: { vulcan: { damage: 5 } } });
  assert.deepEqual(loadTuningDiff({ getItem() { throw new Error('停用'); } }), {});
  assert.doesNotThrow(() => saveTuningDiff({ setItem() { throw new Error('停用'); }, removeItem() { throw new Error('停用'); } }, { a: 1 }));
  assert.deepEqual(loadTuningDiff(null), {});
});

test('金手指資料：欄位文字轉成值，無效輸入標示為無效', async () => {
  const { parseFieldText } = await tuningData();
  assert.deepEqual(parseFieldText('number', ' 12.5 '), { ok: true, value: 12.5 });
  assert.deepEqual(parseFieldText('number', '-3'), { ok: true, value: -3 });
  for (const text of ['', '  ', 'abc', '1,2', 'Infinity', 'NaN']) assert.equal(parseFieldText('number', text).ok, false, text);
  assert.deepEqual(parseFieldText('numbers', '5, 10'), { ok: true, value: [5, 10] });
  assert.deepEqual(parseFieldText('numbers', '5，10 15'), { ok: true, value: [5, 10, 15] });
  assert.deepEqual(parseFieldText('numbers', ''), { ok: true, value: [] });
  assert.equal(parseFieldText('numbers', '5, x').ok, false);
  assert.deepEqual(parseFieldText('text', '#fff'), { ok: true, value: '#fff' });
  assert.equal(parseFieldText('text', '').ok, false);
});

test('金手指畫面：表單包含每個欄位，改過的欄位有標示並顯示預設值', async () => {
  const { tuningFields, tuningFormHtml } = await tuningData();
  const defaults = defaultTuning();
  const plain = tuningFormHtml({}, defaults);
  for (const field of tuningFields(defaults)) assert.ok(plain.includes(`data-path="${field.id}"`), field.id);
  assert.doesNotMatch(plain, /tuning-field changed/);
  assert.match(plain, /cars › buggy › armor/);
  assert.match(plain, /<input[^>]*data-path="cars\.buggy\.armor\.front"[^>]*type="number"[^>]*value="144"|<input[^>]*type="number"[^>]*data-path="cars\.buggy\.armor\.front"[^>]*value="144"/);
  assert.match(plain, /data-path="battle\.enemyCountFloors"[^>]*value="5, 10"/);

  const changed = tuningFormHtml({ cars: { buggy: { armor: { front: 200 } } }, battle: { enemyCountFloors: [3, 6] } }, defaults);
  assert.equal(changed.match(/tuning-field changed/g).length, 2);
  const row = changed.match(/<div class="tuning-field changed"[^>]*data-path="cars\.buggy\.armor\.front"[\s\S]*?<\/div>/)[0];
  assert.match(row, /value="200"/);
  assert.match(row, /預設 144/);
  assert.match(row, /data-act="reset-field"/);

  const table = defaultTuning();
  table.extras = { flag: true };
  assert.match(tuningFormHtml({}, table), /<input[^>]*type="checkbox"[^>]*checked|<input[^>]*checked[^>]*type="checkbox"/);
  assert.match(tuningFormHtml({}, table), /data-path="extras\.flag"/);
});

test('金手指分類：每台車、每把能用的武器各一顆按鈕，其他裝備合成一類，加上電腦敵車、戰鬥規則、回復，每個欄位組都歸得到類', async () => {
  const { tuningCategories, tuningFormHtml, tuningTabsHtml } = await tuningData();
  const defaults = defaultTuning();
  // 裝備全部做出行為後沒有「尚未可用」這一類。
  const ids = [...Object.keys(CARS).map(key => 'cars.' + key), ...Object.keys(WEAPONS).map(key => 'weapons.' + key), 'blasts', 'obstacles', 'drops', 'enemy', 'battle', 'economy'];
  assert.deepEqual(tuningCategories(defaults).map(category => category.id), ids);
  assert.deepEqual(tuningCategories(defaults)[0], { id: 'cars.buggy', title: '越野車', subtitle: '輪胎車' });
  for (const { title, subtitle } of tuningCategories(defaults)) assert.match(title + subtitle, /[一-鿿]/);
  const sections = [...tuningFormHtml({}, defaults).matchAll(/<section class="tuning-group" data-category="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual([...new Set(sections)].sort(), [...ids].sort());

  const tabs = tuningTabsHtml({ cars: { rally: { armor: { front: 1 } } } }, 'cars.buggy', defaults);
  const button = id => tabs.match(new RegExp(`<button[^>]*data-category="${id.replace('.', '\\.')}"[^>]*>`))[0];
  assert.match(button('cars.buggy'), /aria-pressed="true"/);
  assert.doesNotMatch(button('cars.buggy'), /changed/);
  assert.match(button('cars.rally'), /aria-pressed="false" class="changed"/);
  assert.equal(tabs.match(/aria-pressed="true"/g).length, 1);
  assert.doesNotMatch(tuningTabsHtml({}, null, defaults), /aria-pressed="true"|changed/);
});

test('金手指畫面：目前的每個欄位與分組都有中文名稱，英文代號以小字保留', async () => {
  const { fieldLabel, groupLabel, tuningFields, tuningFormHtml } = await tuningData();
  const defaults = defaultTuning();
  const chinese = /[一-鿿]/;
  for (const field of tuningFields(defaults)) {
    assert.match(fieldLabel(field.path), chinese, field.id);
    assert.match(groupLabel(field.path.slice(0, -1)), chinese, field.id);
  }
  assert.equal(groupLabel(['cars', 'buggy', 'armor']), '車 › 越野車 › 裝甲');
  assert.equal(groupLabel(['weapons', 'vulcan']), '武器 › 30mm 火神砲');
  // 同一個英文代號在不同位置意思不同。
  assert.notEqual(fieldLabel(['cars', 'buggy', 'front']), fieldLabel(['cars', 'buggy', 'armor', 'front']));
  const html = tuningFormHtml({}, defaults);
  assert.match(html, /<h2>車 › 越野車 › 裝甲 <small>cars › buggy › armor<\/small><\/h2>/);
  assert.match(html, /<label for="t-cars\.buggy\.maxSpeed">[^<]*極速[^<]*<small>maxSpeed<\/small><\/label>/);
  // 搜尋用的文字同時包含中文名稱、中文分組與英文路徑。
  const search = html.match(/data-path="cars\.buggy\.armor\.front" data-search="([^"]*)"/)[1];
  for (const word of ['前', '裝甲', '越野車', 'cars.buggy.armor.front']) assert.ok(search.includes(word), word);
});

test('金手指畫面：還沒登記中文名稱的新欄位照樣顯示英文代號', async () => {
  const { fieldLabel, groupLabel, tuningFormHtml } = await tuningData();
  const table = defaultTuning();
  table.cars.buggy.armor.side = 80;
  table.extras = { nested: { flag: true } };
  assert.equal(fieldLabel(['cars', 'buggy', 'armor', 'side']), 'side');
  assert.equal(fieldLabel(['extras', 'nested', 'flag']), 'flag');
  assert.equal(groupLabel(['extras', 'nested']), 'extras › nested');
  assert.equal(fieldLabel(['extras', 'constructor']), 'constructor');
  assert.match(tuningFormHtml({}, table), /data-path="extras\.nested\.flag"/);
});

test('金手指畫面：欄位名稱與預設值裡的特殊字元會被跳脫', async () => {
  const { tuningFormHtml } = await tuningData();
  const table = defaultTuning();
  table.weapons.vulcan.color = '"><script>';
  const html = tuningFormHtml({}, table);
  assert.ok(!html.includes('"><script>'));
  assert.match(html, /&quot;&gt;&lt;script&gt;/);
});

test('金手指：隊員的畫面顯示房主生效的數值（武器提示、配裝容量）', () => {
  const session = start();
  const player = session.players[0];
  const spare = session.item('vulcan');
  spare.ammo = 50;
  spare.auto = false;
  player.bag.push(spare);
  const adjusted = mergeTuning(defaultTuning(), { weapons: { vulcan: { damage: 1500, cooldown: 30, ammo: 250 } }, cars: { buggy: { front: 3, rear: 4, hp: 60000 } } });
  const view = session.view('host');
  const tip = (tuning, dataset = { tooltip: 'weapon', item: String(spare.id) }) => itemTooltip(view, { dataset }, tuning);

  assert.match(tip(undefined), /<dd>896<\/dd>/);
  const html = tip(adjusted);
  assert.match(html, /<dt>攻擊力<\/dt><dd>1,500<\/dd>/);
  assert.match(html, /<dt>冷卻時間<\/dt><dd>0\.5 秒<\/dd>/);
  assert.match(html, /<dd>50 \/ 250 發<\/dd>/);
  assert.match(tip(adjusted, { tooltip: 'weapon-offer', weapon: 'vulcan' }), /250 \/ 250 發/);

  const ui = { ...uiFor(), tuning: adjusted };
  const lobbyHtml = lobby(session.view('host'), '', ui);
  assert.match(lobbyHtml, /<output>60000<\/output>/);
  assert.match(campaign(view, '', ui), /朝前 2\/3/);
  assert.match(campaign(view, '', ui), /朝後 2\/4/);
});

test('金手指：修車按鈕的金額用生效數值', () => {
  const session = start();
  session.players[0].money = 9000;
  session.players[0].hp = 16384;
  const cost = tuning => campaign(session.view('host'), '', { ...uiFor(), tuning }).match(/data-steps="5"[^>]*><b>修滿<\/b><small>([\d,]+)</)[1];
  assert.equal(cost(undefined), '2,600');
  assert.equal(cost(mergeTuning(defaultTuning(), { economy: { repairPrices: [100, 200, 300, 400, 500] } })), '500');
});

test('金手指：作弊背包有「金手指」按鈕，武器佔格用生效數值', () => {
  const session = start();
  const view = session.view('host');
  assert.match(cheatPanel(view, { ...uiFor(), cheatLevels: {}, cheatPick: null }), /data-act="cheat-tuning"/);
  const adjusted = mergeTuning(defaultTuning(), { weapons: { vulcan: { size: 2 } } });
  assert.match(cheatPanel(view, { ...uiFor(), cheatLevels: {}, cheatPick: null, tuning: adjusted }), /佔 2 格/);
});

test('金手指：網頁與遊戲的程式檔清單都完整，網頁會依網址的版本號載入', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = name => readFile(new URL('../game/' + name, import.meta.url), 'utf8');
  const index = await read('index.html');
  const page = await read('tuning.html');
  const listOf = html => JSON.parse(html.match(/const files = (\[[^\]]*\])/)[1].replaceAll("'", '"'));
  assert.ok(listOf(index).includes('tuning-data'));
  const needed = new Set();
  const visit = async name => {
    const source = await read(name + '.mjs');
    for (const [, dep] of source.matchAll(/from '\.\/([\w/-]+)\.mjs'/g)) if (!needed.has(dep)) { needed.add(dep); await visit(dep); }
  };
  await visit('tuning-page');
  needed.add('tuning-page');
  assert.deepEqual([...listOf(page)].sort(), [...needed].sort());
  assert.match(page, /URLSearchParams/);
  assert.match(page, /\?v=/);
  assert.ok(!page.includes('src="./tuning-page.mjs"'));
});

// ── 履帶、氣墊、全方向車 ─────────────────────────────────────────────
const DEG = Math.PI / 180;
const near = (actual, expected, message = '') => assert.ok(Math.abs(actual - expected) < 1e-9, `${message} ${actual} 應為 ${expected}`);
const sameAngle = (actual, expected, message = '') => assert.ok(angleGap(actual, expected) < 1e-9, `${message} ${actual / DEG} 度應為 ${expected / DEG} 度`);
// 鍵盤模式送出的輸入（rotate 是轉車頭的鍵）與滑鼠模式送出的輸入（沒有 rotate，有游標方向）。
const pad = (throttle, turn, extra = {}) => ({ throttle, turn, aim: null, rotate: 0, fire: 0, press: 0, ...extra });
const point = (throttle, aim) => ({ throttle, turn: 0, aim, rotate: null, fire: 0, press: 0 });

// 保留荒野的牆面，將地形倍率固定為 100%，單獨量基準行駛公式。
function alone(kind, patch) {
  const unit = Array(32).fill(256);
  const tuning = { ...patch, cars: {
    ...patch?.cars, [kind]: { ...patch?.cars?.[kind], terrain: { drive: unit, decel: unit, speed: unit } },
  } };
  const session = new Session({ ...profile, car: kind }, 1, seeded(9), tuning);
  bare(session);
  for (const item of session.players[0].slots) if (item) item.auto = false;
  const battle = new Battle(session.players, 1, 'test', 0, seeded(9), tuning, 'wasteland');
  const own = battle.cars.find(car => car.team === 0);
  battle.cars = [own];
  place(own, battle.arena.spawn.x, battle.arena.spawn.y, 0);
  return { battle, own };
}
// 開一步，回傳這一步的位移，再把車放回原位（只看力與方向，不讓它開到牆邊）。
function nudge(battle, own, input) {
  battle.setInput(own.id, input);
  const { x, y } = own;
  battle.step();
  const moved = { x: own.x - x, y: own.y - y };
  Object.assign(own, { x, y });
  return moved;
}
const nudges = (battle, own, input, count) => { for (let i = 0; i < count; i++) nudge(battle, own, input); };

test('主力戰車：停著也能原地轉，每步 1 度、不移動；轉向量照原作的整數算法除以重量', () => {
  const { battle, own } = alone('mbt');
  for (let step = 1; step <= 5; step++) {
    const moved = nudge(battle, own, pad(0, 1));
    sameAngle(own.angle, step * DEG);
    sameAngle(own.moveAngle, own.angle);
    assert.deepEqual([moved.x, moved.y, own.speed], [0, 0, 0]);
  }
  nudge(battle, own, pad(0, -1));
  sameAngle(own.angle, 4 * DEG);
  // 重量 517：20 × floor(8192 ÷ 517) ÷ 256 ＝ 1.17，取整數 1 度；轉向量調到 40 是 2 度。
  const quick = alone('mbt', { cars: { mbt: { steer: { amount: 40 } } } });
  nudge(quick.battle, quick.own, pad(0, 1));
  sameAngle(quick.own.angle, 2 * DEG);
  // 轉向量不是 0 就至少 1 度；調成 0 就不能轉。
  const slow = alone('mbt', { cars: { mbt: { steer: { amount: 1 } } } });
  nudge(slow.battle, slow.own, pad(0, 1));
  sameAngle(slow.own.angle, DEG);
  const fixed = alone('mbt', { cars: { mbt: { steer: { amount: 0 } } } });
  nudge(fixed.battle, fixed.own, point(0, 1));
  assert.equal(fixed.own.angle, 0);
});

test('主力戰車：行進方向永遠等於車頭（不甩尾），煞車用目前方向的驅動力，前進 788、倒車 608', () => {
  const { battle, own } = alone('mbt');
  const force = value => value * 256 / 517;
  nudge(battle, own, pad(1, 0));
  near(own.speed, force(56), '起步');
  own.speed = 700;
  const moved = nudge(battle, own, pad(1, 1));
  sameAngle(own.moveAngle, own.angle);
  sameAngle(Math.atan2(moved.y, moved.x), own.angle);
  nudges(battle, own, pad(1, 0), 40);
  assert.equal(own.speed, 788);
  nudge(battle, own, pad(0, 0));
  near(own.speed, 788 - force(36), '滑行');
  own.speed = 500;
  nudge(battle, own, pad(-1, 0));
  near(own.speed, 500 - force(56), '前進中煞車');
  own.speed = 10;
  nudge(battle, own, pad(-1, 0));
  assert.equal(own.speed, 0, '煞到停就停住，下一步才倒車');
  nudge(battle, own, pad(-1, 0));
  near(own.speed, -force(107), '倒車起步');
  nudges(battle, own, pad(-1, 0), 40);
  assert.equal(own.speed, -608);
  own.speed = -500;
  nudge(battle, own, pad(1, 0));
  near(own.speed, -500 + force(107), '倒車中煞車');
});

test('氣墊車：朝向每步轉 4 度，停著也能轉，不受速度與重量影響', () => {
  for (const weight of [192, 400]) {
    const { battle, own } = alone('hover', { cars: { hover: { weight } } });
    nudge(battle, own, pad(0, 1));
    sameAngle(own.angle, 4 * DEG);
    assert.equal(own.speed, 0);
    Object.assign(own, { speed: 1104, moveAngle: own.angle });
    nudge(battle, own, pad(1, 1));
    sameAngle(own.angle, 8 * DEG);
  }
});

test('氣墊車：踩著油門時行進方向每步朝車頭追（3 × 256 ÷ 重量，取整數），放開就照原方向滑', () => {
  const { battle, own } = alone('hover');
  own.speed = 800;
  for (let step = 1; step <= 10; step++) {
    const moved = nudge(battle, own, pad(1, 1));
    sameAngle(own.angle, 4 * step * DEG);
    sameAngle(own.moveAngle, 3 * step * DEG); // 重量 197
    sameAngle(Math.atan2(moved.y, moved.x), own.moveAngle);
  }
  const speed = own.speed;
  nudge(battle, own, pad(0, 1));
  sameAngle(own.moveAngle, 30 * DEG, '沒踩油門方向不變');
  near(own.speed, speed - 20 * 256 / 197, '滑行');
  // 原作預設裝備的總重 259（攻略 1_載具）：3 × 256 ÷ 259 取整數是每步 2 度。
  const heavy = alone('hover', { cars: { hover: { weight: 254 } } });
  heavy.own.speed = 800;
  nudge(heavy.battle, heavy.own, pad(1, 1));
  sameAngle(heavy.own.moveAngle, 2 * DEG);
});

test('氣墊車：加速、煞車、倒車用同一個驅動力，前後極速都是 1104；停住時行進方向就是車頭', () => {
  const { battle, own } = alone('hover');
  const force = value => value * 256 / 197;
  nudge(battle, own, pad(1, 0));
  near(own.speed, force(50), '起步');
  own.speed = 500;
  nudge(battle, own, pad(-1, 0));
  near(own.speed, 500 - force(50), '煞車');
  own.speed = 0;
  nudge(battle, own, pad(-1, 0));
  near(own.speed, -force(50), '倒車起步');
  nudges(battle, own, pad(-1, 0), 40);
  assert.equal(own.speed, -1104);
  nudges(battle, own, pad(1, 0), 40);
  assert.equal(own.speed, 1104);
  Object.assign(own, { speed: 20, moveAngle: 1 });
  nudge(battle, own, pad(0, 0));
  assert.equal(own.speed, 0);
  sameAngle(own.moveAngle, own.angle);
});

test('氣墊車：撞牆那一步行進方向多轉回車頭 11 度', () => {
  const { battle, own } = alone('hover');
  const wall = eastWall(battle.arena, 600, 444);
  Object.assign(own, { x: wall - own.radius - 1, y: 444, angle: 0, moveAngle: 20 * DEG, speed: 1000 });
  battle.setInput(own.id, pad(1, 0));
  battle.step();
  sameAngle(own.moveAngle, (20 - 3 - 11) * DEG);
});

test('全方向車：鍵盤的移動鍵依畫面上下左右移動，和車頭方向無關，斜走是 45 度', () => {
  for (const [kind, thrust, top] of [['mcannon', 234, 992], ['tkreis', 136, 1024]]) {
    const { battle, own } = alone(kind);
    const push = thrust * 256 / 261;
    for (const [input, direction] of [[pad(1, 0), -90], [pad(-1, 0), 90], [pad(0, 1), 0], [pad(0, -1), 180], [pad(1, 1), -45], [pad(-1, -1), 135]]) {
      for (const angle of [0, 2]) {
        Object.assign(own, { angle, speed: 0 });
        const moved = nudge(battle, own, input);
        near(own.speed, push, kind + ' 起步');
        sameAngle(Math.atan2(moved.y, moved.x), direction * DEG, kind);
        assert.equal(own.angle, angle, '移動鍵不轉車頭');
      }
    }
    own.speed = 0;
    nudges(battle, own, pad(1, 0), 20);
    assert.equal(own.speed, top, kind + ' 極速');
    // 換方向是把推力加到速度上，不是瞬間換向；放開就沿原方向滑行減速。
    nudge(battle, own, pad(0, 1));
    sameAngle(own.moveAngle, Math.atan2(-top, push), kind + ' 向量相加');
    const { speed, moveAngle } = own;
    nudge(battle, own, pad(0, 0));
    near(own.speed, speed - (kind === 'mcannon' ? 18 : 9) * 256 / 261, kind + ' 滑行');
    assert.equal(own.moveAngle, moveAngle);
  }
});

test('全方向車：轉車頭的鍵只轉車頭（M CANNON 每步 4 度、T KREIS 3 度），不改移動方向', () => {
  for (const [kind, rate] of [['mcannon', 4], ['tkreis', 3]]) {
    const { battle, own } = alone(kind);
    nudge(battle, own, pad(0, 0, { rotate: 1 }));
    sameAngle(own.angle, rate * DEG, kind);
    assert.equal(own.speed, 0);
    Object.assign(own, { speed: 500, moveAngle: 90 * DEG });
    nudge(battle, own, pad(0, 0, { rotate: -1 }));
    nudge(battle, own, pad(0, 0, { rotate: -1 }));
    sameAngle(own.angle, -rate * DEG, kind);
    sameAngle(own.moveAngle, 90 * DEG, kind);
  }
});

test('全方向車能一邊後退一邊朝前開火，鍵盤與滑鼠都可以', () => {
  for (const kind of ['mcannon', 'tkreis']) {
    for (const [mode, input] of [['鍵盤', pad(0, -1)], ['滑鼠', point(-1, 0)]]) {
      const { battle, own } = alone(kind);
      const { x, y } = own;
      for (let step = 0; step < 20; step++) {
        battle.setInput(own.id, { ...input, press: 1 << 1 });
        battle.step();
      }
      assert.ok(own.x < x - 20 && Math.abs(own.y - y) < 1e-6, `${kind} ${mode} 往後退`);
      assert.equal(own.angle, 0, `${kind} ${mode} 車頭不動`);
      assert.ok(battle.shots.length > 0 && battle.shots.every(shot => shot.angle === 0 && shot.x > own.x), `${kind} ${mode} 子彈往車頭方向飛`);
    }
  }
});

test('全方向車滑鼠模式：和其他車一樣，車頭朝游標轉、左鍵沿車頭前進、右鍵後退，不能橫移', () => {
  for (const [kind, rate] of [['mcannon', 4], ['tkreis', 3]]) {
    const { battle, own } = alone(kind);
    nudge(battle, own, point(1, 90 * DEG));
    sameAngle(own.angle, rate * DEG, kind + ' 朝游標轉');
    sameAngle(own.moveAngle, own.angle, kind + ' 沿車頭前進');
    Object.assign(own, { angle: 0, speed: 0 });
    const back = nudge(battle, own, point(-1, 0));
    assert.ok(back.x < 0 && Math.abs(back.y) < 1e-9, kind + ' 後退');
    own.speed = 0;
    const strafe = nudge(battle, own, { ...point(1, 0), turn: 1 });
    assert.ok(strafe.x > 0 && Math.abs(strafe.y) < 1e-9, kind + ' 有游標方向時左右鍵無效');
  }
});

test('碰撞區：M CANNON、T KREIS 只有前面一個圓、就在轉動中心；戰車與氣墊的圓扣掉轉動中心', () => {
  for (const [kind, radius] of [['mcannon', 5632 * (300 * 208 / 256) / 65536], ['tkreis', 3840 * (288 * 208 / 256) / 65536]]) {
    const { battle, own } = alone(kind);
    for (const angle of [0, 1, 3]) {
      own.angle = angle;
      const circles = battle.circlesOf(own);
      assert.deepEqual(circles.map(circle => circle.side), ['front'], kind);
      near(circles[0].x, own.x, kind);
      near(circles[0].y, own.y, kind);
      near(circles[0].r, radius, kind);
      near(own.radius, radius, kind);
    }
    // 車尾方向打到也是前裝甲。
    assert.equal(battle.touchSide(own, own.x - Math.cos(own.angle) * radius * .9, own.y - Math.sin(own.angle) * radius * .9), 'front');
  }
  const forward = (kind, factor) => {
    const { battle, own } = alone(kind);
    return battle.circlesOf(own).map(circle => (circle.x - own.x) / factor);
  };
  // 面朝東：正值在車頭那邊（原始值 ＝ 轉動中心 − 位置）。
  forward('mbt', 450 * 208 / 256 / 65536).forEach((value, i) => near(value, [3840, -1280][i], '戰車'));
  forward('hover', 256 * 208 / 256 / 65536).forEach((value, i) => near(value, [2304, 0][i], '氣墊'));
});

test('隊員的輸入：轉車頭欄位由房主夾限成 -1／0／1，沒給或亂填就當滑鼠模式', () => {
  const session = new Session({ ...profile, car: 'mcannon' }, 1, seeded(51));
  const own = () => session.battleFor('host').cars.find(car => car.id === 'host');
  const sent = rotate => {
    session.dispatch('host', { ...neutralInput, rotate });
    return own().input.rotate;
  };
  assert.deepEqual([1, -7, 0, .2].map(sent), [1, -1, 0, 1]);
  for (const bad of ['1', NaN, Infinity, null, undefined, {}, true]) assert.equal(sent(bad), null, String(bad));
});

test('兩種操作方式（經房主驗證的輸入）都能開全部 9 台車', () => {
  for (const kind of ALL_CARS) {
    for (const [mode, input] of [['鍵盤', pad(1, 0)], ['滑鼠', point(1, 90 * DEG)]]) {
      const session = new Session({ ...profile, car: kind }, 1, seeded(51));
      const own = () => session.battleFor('host').cars.find(car => car.id === 'host');
      const { x, y, angle } = own();
      for (let step = 0; step < 60; step++) {
        session.dispatch('host', { type: 'input', ...input });
        session.step(1 / 60);
      }
      assert.ok(Math.hypot(own().x - x, own().y - y) > 10, `${kind} ${mode} 沒動`);
      if (mode === '滑鼠') assert.ok(own().angle > angle, `${kind} 車頭沒有朝游標轉`);
      else if (CARS[kind].move === 'omni') assert.ok(own().y < y - 10, `${kind} 往畫面上方`);
      else assert.ok(own().x > x + 10, `${kind} 往車頭方向`);
    }
  }
});

test('按鍵設定：轉車頭預設 Q／E、不和其他按鍵衝突；舊的個人設定照常讀入', () => {
  const codes = set => [...Object.entries(set).filter(([key]) => key !== 'slots').map(([, code]) => code), ...set.slots];
  const unique = set => assert.equal(new Set(codes(set)).size, codes(set).length, codes(set).join());
  assert.deepEqual([DEFAULT_KEYS.keys.rotateLeft, DEFAULT_KEYS.keys.rotateRight], ['KeyQ', 'KeyE']);
  unique(DEFAULT_KEYS.keys);
  const old = { forward: 'KeyI', left: 'KeyJ', reverse: 'KeyK', right: 'KeyL', slots: DEFAULT_KEYS.keys.slots };
  const loaded = configFrom({ keys: { keys: old } }).keys.keys;
  assert.deepEqual(loaded, { ...old, rotateLeft: 'KeyQ', rotateRight: 'KeyE', board: 'KeyR', repair: 'KeyT' });
  assert.equal(configFrom({ keys: { mouse: { slots: ['KeyR'] } } }).keys.mouse.board, 'KeyZ', 'R 已經拿去發射武器');
  // 舊設定已經把 Q、E 拿去做別的事：轉車頭改用沒被用到的鍵，原本的按鍵不動。
  const taken = { forward: 'KeyE', left: 'KeyA', reverse: 'KeyS', right: 'KeyD', slots: ['KeyQ', 'KeyZ', 'KeyX', 'Numpad1', 'Numpad2', 'Numpad3'] };
  const moved = configFrom({ keys: { keys: taken } }).keys.keys;
  assert.equal(moved.forward, 'KeyE');
  assert.deepEqual(moved.slots, taken.slots);
  unique(moved);
  const kept = configFrom({ keys: { keys: { rotateLeft: 'KeyZ', rotateRight: 'KeyX' } } }).keys.keys;
  assert.deepEqual([kept.rotateLeft, kept.rotateRight], ['KeyZ', 'KeyX']);
  assert.equal(configFrom({ keys: { keys: { rotateLeft: 7 } } }).keys.keys.rotateLeft, 'KeyQ');
});

test('按鍵設定畫面與操作提示：全方向車說明畫面方向移動與轉車頭的鍵', () => {
  const keys = settings(configFrom({}), null, false);
  assert.match(keys, /data-key="rotateLeft"[^>]*>車頭左轉 <kbd>Q<\/kbd>/);
  assert.match(keys, /data-key="rotateRight"[^>]*>車頭右轉 <kbd>E<\/kbd>/);
  assert.match(keys, /M CANNON、T KREIS/);
  assert.doesNotMatch(settings(configFrom({ mode: 'mouse' }), null, false), /data-key="rotate/);
  const hint = (car, ui = uiFor()) => {
    const session = new Session({ ...profile, car }, 1, seeded(51));
    return lobby(session.view('host'), '', ui).match(/<div class="practice-meta">[\s\S]*?<\/div>/)[0];
  };
  for (const car of ALL_CARS) {
    const omni = CARS[car].move === 'omni';
    assert.equal(/畫面方向/.test(hint(car)), omni, car);
    assert.equal(/車頭 <kbd>Q E<\/kbd>/.test(hint(car)), omni, car);
    const ui = uiFor();
    ui.config.mode = 'mouse';
    assert.match(hint(car, ui), /游標轉向　左鍵前進　右鍵倒車/);
  }
  const run = new Session({ ...profile, car: 'tkreis' }, 1, seeded(51));
  run.dispatch('host', { type: 'ready' });
  const player = run.players[0];
  run.dispatch('host', { type: 'gift', key: player.options[0] });
  fight(run);
  assert.match(campaign(run.view('host'), '', uiFor()), /車頭 <kbd>Q E<\/kbd>/);
});

test('電腦敵人：9 種車當敵人都開得到站著不動的玩家旁邊並打到他，不會原地打轉或卡住', () => {
  // 用固定地形比較各種車的接敵方式，隨機障礙物的通行另有測試。
  const obstacles = Object.fromEntries(Object.entries(defaultTuning().obstacles)
    .filter(([, spec]) => Object.hasOwn(spec, 'radius')).map(([kind]) => [kind, { radius: 0 }]));
  const arenas = kind => CARS[kind].move ? ['wasteland', 'city', 'atoll', 'construction', 'stadium', 'airport'] : ['wasteland'];
  for (const kind of ALL_CARS) {
    for (const [arena, seed] of arenas(kind).flatMap(arena => [1, 2, 3].map(seed => [arena, seed]))) {
      const battle = new Battle(players4().slice(0, 1), 1, 'battle', 0, seeded(seed), { obstacles }, arena);
      battle.started = 0;
      const own = battle.cars.find(car => car.team === 0);
      for (const gun of own.guns) if (gun) gun.auto = false;
      battle.cars = [own];
      const enemy = battle.enemy(kind, undefined, undefined, 'floor');
      battle.cars.push(enemy);
      let nearest = Infinity;
      // 帶飛彈的車在遠處就可能把站著不動的玩家打倒，打倒了也算打得到。
      const engagementRange = kind === 'mcannon' ? 368 : 200;
      const arrived = () => own.hp <= 0 || own.hp < own.maxHp && nearest < engagementRange;
      for (let step = 0; step < 60 * 30 && !arrived(); step++) {
        battle.step();
        nearest = Math.min(nearest, Math.hypot(enemy.x - own.x, enemy.y - own.y));
      }
      assert.ok(arrived(), `${kind} ${arena} 種子 ${seed}：30 秒內沒開到玩家旁邊打到他（最近 ${nearest.toFixed(0)}）`);
    }
  }
});

test('試車場換車：行駛方式不同的車換過去是靜止的；同樣是輪胎車照舊帶著速度', () => {
  const session = new Session({ ...profile, car: 'mcannon' }, 1, seeded(51));
  const battle = session.battleFor('host');
  const own = () => battle.cars.find(car => car.id === 'host');
  const swap = car => session.dispatch('host', { type: 'profile', profile: { ...profile, car } });
  Object.assign(own(), { angle: 0, moveAngle: 90 * DEG, speed: 800 });
  swap('buggy');
  assert.deepEqual([own().kind, own().speed, own().moveAngle], ['buggy', 0, own().angle]);
  Object.assign(own(), { speed: 300, moveAngle: .5 });
  swap('rally');
  assert.deepEqual([own().kind, own().speed, own().moveAngle], ['rally', 300, .5]);
  for (const car of ['hover', 'mbt', 'tkreis', 'trike']) {
    Object.assign(own(), { speed: -200, moveAngle: 1 });
    swap(car);
    assert.deepEqual([own().kind, own().speed, own().moveAngle], [car, 0, own().angle]);
  }
});


test('戰鬥中改數值：超過新極速的全方向車先滑行降下來，轉車頭速度立即套用', () => {
  const { battle, own } = alone('mcannon');
  Object.assign(own, { speed: 992, moveAngle: 0 });
  battle.setTuning({ cars: { mcannon: { maxSpeed: 500, steer: { amount: 10 } } } });
  nudge(battle, own, pad(0, 1, { rotate: 1 }));
  near(own.speed, 992 - 18 * 256 / 261, '滑行，不是直接砍');
  sameAngle(own.angle, 10 * DEG);
  nudges(battle, own, pad(0, 1), 40);
  assert.equal(own.speed, 500);
});


// ---- 6 個裝備槽與預設裝備 ----

// 攻略「載具篇」第五節的預設裝備（按鍵 A B C X Y Z ＝ 槽 1～6），掛載方式取自原作配置表 0x06071AA2。
const DEFAULT_PARTS = {
  buggy: ['shield:special', 'vulcan:front', 'clusterB:main', 'smoke:rear', 'buzzsaw:front', 'bomb1lb:rear'],
  mbt: ['shield:special', 'albatross:front', 'het155:main', 'heat:special', 'dash:special', 'reactionBomb:front'],
  rally: ['shield:special', 'vulcan:front', 'neutron:main', 'oil:rear', 'laserBlade:front', 'remoteBomb:rear'],
  mcannon: ['reflectShield:special', 'triLaser:front', 'gorgon:main', 'spinRight:special', 'fireGun:rear', 'mine:rear'],
  hover: ['shield:special', 'chaingun:front', 'albatrossEx:main', 'stealth:special', 'laserSpear:front', 'napalm:rear'],
  roller: ['shield:special', 'laserVulcan:front', 'firebird:front', 'waveMid:main', 'dash:special', 'albatross:rear'],
  tkreis: ['shield:special', 'particleGun:front', 'waveLarge:main', 'energyShield:special', 'fireGun:front', 'homingMine:rear'],
  trike: ['shield:special', 'chaingun:front', 'waveMid:main', 'moveMine:rear', 'dash:special', 'napalm:rear'],
  bus: ['shield:special', 'particleGun:front', 'albatross:front', 'gorgon:main', 'mine:rear', 'firebird:rear'],
};
// 攻略「武器與特殊裝備篇」第七節：各車預設裝備時的重量。
const DEFAULT_WEIGHT = { buggy: 272, mbt: 619, rally: 257, mcannon: 324, hover: 259, roller: 432, tkreis: 305, trike: 306, bus: 546 };
const partsOf = text => text.map(part => { const [key, mount] = part.split(':'); return { key, mount }; });
const loadoutOf = (session, id = 'host') => session.view(id).self.slots.map(item => item && item.key + ':' + item.mount);
function mapSession(car = 'buggy', extra = {}) {
  const session = new Session({ ...profile, car, ...extra }, 1, seeded(51));
  session.dispatch('host', { type: 'ready' });
  const player = session.players[0];
  session.dispatch('host', { type: 'gift', key: player.options[0] });
  assert.equal(session.phase, 'map');
  return session;
}

test('預設裝備：9 台車開局帶原作配置，全部合法，含裝備重量和攻略一致', () => {
  for (const [car, parts] of Object.entries(DEFAULT_PARTS)) {
    const session = new Session({ ...profile, car }, 1, seeded(51));
    const slots = session.view('host').self.slots;
    assert.deepEqual(slots.map(item => (item.standsFor ?? item.key) + ':' + item.mount), parts, car);
    assert.equal(loadProblem(car, slots, session.tuning), null, car);
    assert.equal(loadProblem(car, partsOf(parts), session.tuning), null, car + ' 原作配置');
    const original = partsOf(parts).reduce((total, item) => total + session.tuning.weapons[item.key].weight, 0);
    assert.equal(session.tuning.cars[car].weight + original, DEFAULT_WEIGHT[car], car);
    assert.equal(new Set(slots.map(item => item.id)).size, 6);
  }
});

test('預設裝備：9 台車的原作配置開局就有能用的武器，不用暫代，每台車都打得出東西', () => {
  const standIns = {};
  const fired = {};
  for (const car of Object.keys(DEFAULT_PARTS)) {
    const { battle, own, spawn } = lab(undefined, 9, car, true);
    battle.cars = [own];
    place(own, spawn.x, spawn.y, 0);
    standIns[car] = own.guns.flatMap((gun, index) => gun.standsFor ? [index + ':' + gun.standsFor + '→' + gun.key] : []);
    battle.setInput('host', { ...press, fire: 63, press: 63 });
    battle.step();
    fired[car] = [...new Set(battle.shots.map(shot => shot.key))];
  }
  assert.deepEqual(standIns, {
    buggy: [], mbt: [], rally: [], mcannon: [], hover: [], roller: [], tkreis: [], trike: [], bus: [],
  });
  assert.deepEqual(fired, {
    buggy: ['vulcan', 'clusterB'], mbt: ['albatross', 'het155'], rally: ['vulcan', 'neutron'], mcannon: ['triLaser', 'gorgon'],
    hover: ['chaingun', 'albatrossEx'], roller: ['laserVulcan', 'firebird', 'albatross'], tkreis: ['particleGun'], trike: ['chaingun'],
    bus: ['particleGun', 'albatross', 'gorgon', 'firebird'],
  });
});

test('特殊裝備不是武器：按鍵不會發射彈體，也沒有自動開火開關', () => {
  const { battle, own, spawn } = lab(undefined, 9, 'buggy', true);
  battle.cars = [own];
  place(own, spawn.x, spawn.y, 0);
  for (const gun of own.guns) gun.auto = true;
  battle.setInput('host', { throttle: 0, turn: 0, aim: null, fire: 63, press: 63 });
  battle.step();
  assert.deepEqual(battle.shots.map(shot => shot.key), ['vulcan', 'clusterB']);
  const session = mapSession();
  const slots = session.players[0].slots;
  assert.equal(canAutoFire(slots[1]), true);
  assert.deepEqual(slots.map(item => canAutoFire(item)), [false, true, true, true, true, true]);
  const html = campaign(session.view('host'), '', uiFor());
  assert.equal(autoToggle(html, slots[0].id), undefined);
  assert.equal(autoToggle(html, slots[1].id), 'true');
});

test('裝備容量：超過前後容量、主砲超過尺寸上限、第二門主砲都被拒絕，剛好等於容量時接受', () => {
  const session = mapSession();
  const put = (key, slot) => {
    const item = session.item(key);
    session.players[0].bag.push(item);
    session.dispatch('host', { type: 'equip', id: item.id, slot });
    const placed = session.players[0].slots[slot] === item;
    if (!placed) session.players[0].bag.splice(session.players[0].bag.indexOf(item), 1);
    return placed;
  };
  const before = loadoutOf(session);
  assert.equal(put('vulcan', 0), false, '前後都已塞滿');
  assert.equal(put('ap125', 2), false, '越野車主砲最大 M');
  assert.equal(put('ap88', 0), false, '主砲只能一門');
  assert.deepEqual(loadoutOf(session), before);
  assert.equal(put('ap105', 2), true);
  assert.equal(loadoutOf(session)[2], 'ap105:main');
  // 換掉朝後的炸彈：新武器接手朝後。
  assert.equal(put('vulcan', 5), true);
  assert.equal(loadoutOf(session)[5], 'vulcan:rear');
  // 尺寸 2 的武器放不進只剩 1 的容量。
  assert.equal(put('shotgun', 5), false);
  // 特殊裝備不佔容量。
  assert.equal(put('stealth', 4), true);
  assert.equal(put('shotgun', 5), false, '朝前剩 1、朝後剩 1，尺寸 2 還是放不下');
  assert.equal(put('vulcan', 0), true);
  assert.equal(loadoutOf(session)[0], 'vulcan:front');
});

test('掛載方式：小型武器可切換朝前朝後，超過容量或不是小型武器時忽略', () => {
  const session = mapSession();
  const slots = () => session.players[0].slots;
  const mount = (index, to) => {
    session.dispatch('host', { type: 'mount', id: slots()[index].id, mount: to });
    return slots()[index].mount;
  };
  assert.equal(mount(1, 'rear'), 'front', '朝後已經塞滿');
  assert.equal(mount(1, 'main'), 'front');
  assert.equal(mount(2, 'front'), 'main', '主砲不能改');
  assert.equal(mount(0, 'rear'), 'special');
  session.dispatch('host', { type: 'unequip', slot: 5 });
  assert.equal(mount(1, 'rear'), 'rear');
  assert.equal(session.mapBattle.cars.find(car => car.id === 'host').guns[1].mount, 'rear', '試車場跟著改');
  const tank = mapSession('mbt');
  tank.dispatch('host', { type: 'mount', id: tank.players[0].slots[1].id, mount: 'rear' });
  assert.equal(tank.players[0].slots[1].mount, 'front', '主力戰車沒有後方容量');
});

test('掛載方式：朝後的小型武器往車尾射，和它在哪一格無關', () => {
  const { battle, own, spawn } = lab();
  battle.cars = [own];
  place(own, spawn.x, spawn.y, 0);
  own.guns[1].mount = 'rear';
  battle.setInput('host', press);
  battle.step();
  assert.ok(Math.abs(angleGap(battle.shots[0].angle, Math.PI)) < 1e-9);
  assert.ok(battle.shots[0].x < own.x);
});

test('彈藥每場重置：下一場戰鬥是滿的，沒有通用彈藥包', () => {
  const session = mapSession();
  let battle = fight(session);
  const gun = () => battle.cars.find(car => car.id === 'host').guns[1];
  gun().auto = false;
  session.dispatch('host', { type: 'input', throttle: 0, turn: 0, fire: 0, press: 1 << 1 });
  frames(session, 2);
  assert.equal(gun().ammo, 99);
  for (const car of battle.cars.filter(car => car.team === 1)) car.hp = 0;
  frames(session, 1);
  assert.equal(session.phase, 'map');
  battle = fight(session);
  assert.equal(gun().ammo, 100);
  assert.equal(session.players[0].ammo, undefined);
});

test('裝備畫面：大廳與路線圖看得出每件的掛載方式，特殊裝備沒有自動開火', () => {
  const lobbyHtml = lobby(new Session(profile, 1, seeded(51)).view('host'), '', uiFor());
  const mapHtml = campaign(mapSession().view('host'), '', uiFor());
  for (const html of [lobbyHtml, mapHtml]) {
    const cells = html.split('class="slot-cell').slice(1, 7);
    assert.equal(cells.length, 6);
    assert.deepEqual(cells.map(cell => cell.match(/class="mount-tag[^"]*"[^>]*>([^<]+)</)?.[1]), ['特殊', '朝前', '主砲', '朝後', '朝前', '朝後']);
    assert.deepEqual(cells.map(cell => cell.includes('slot-note">不可用')), [false, false, false, false, false, false]);
    assert.deepEqual(cells.map(cell => /data-act="auto-fire"/.test(cell)), [false, true, true, true, true, true]);
    assert.deepEqual(cells.map(cell => /data-act="mount"/.test(cell)), [false, true, false, true, true, true]);
    assert.match(html, /朝前 2\/2/);
    assert.match(html, /朝後 2\/2/);
    assert.match(html, /主砲上限 M/);
  }
});

test('商店、寶箱和神秘人只出現已做出行為的裝備，沒有彈藥', () => {
  const session = mapSession();
  session.enter(session.route[3][0]);
  assert.ok(session.players[0].shop.every(offer => WEAPONS[offer.key].ready));
  session.enter(session.route.flat().find(node => node.type === 'treasure'));
  assert.ok(session.treasures.every(item => item.key === 'pistol' || WEAPONS[item.key].ready));
  session.enter(session.route[0][0]);
  assert.ok(session.players[0].options.every(key => WEAPONS[key].ready));
});

test('大廳：換車換成那台車的預設裝備；自動開火可整組開關並記住，也能逐件切換', () => {
  const session = new Session({ ...profile, auto: false }, 1, seeded(51));
  const slots = () => session.players[0].slots;
  assert.equal(slots()[1].auto, false, '沿用個人設定');
  session.dispatch('host', { type: 'autoFire', id: slots()[1].id, on: true });
  assert.equal(slots()[1].auto, true);
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false, name: '改名' } });
  assert.equal(slots()[1].auto, true, '改名不蓋掉逐件的設定');
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'mbt', auto: false } });
  assert.deepEqual(loadoutOf(session)[2], 'het155:main');
  assert.equal(slots()[2].auto, false);
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'mbt', auto: true } });
  assert.equal(slots()[2].auto, true);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[2].auto, true);
});

test('換裝不能讓身上一件能用的武器都不剩：特殊裝備蓋不掉唯一的火神砲', () => {
  const session = mapSession();
  const [player] = session.players;
  const [shield, vulcan] = player.slots;
  session.dispatch('host', { type: 'unequip', slot: 0 });
  for (const slot of [2, 3, 4, 5]) session.dispatch('host', { type: 'unequip', slot }); // 只剩火神砲能用
  session.dispatch('host', { type: 'equip', id: shield.id, slot: 1 });
  assert.equal(player.slots[1], vulcan);
  assert.ok(player.bag.includes(shield));
  // 身上另有能用的武器時照常可以換。
  const spare = session.item('vulcan');
  player.bag.push(spare);
  session.dispatch('host', { type: 'equip', id: spare.id, slot: 4 });
  session.dispatch('host', { type: 'equip', id: shield.id, slot: 1 });
  assert.equal(player.slots[1], shield);
});

test('金手指調低上限後：原本超過的裝備留著，只擋會超得更多的換裝', () => {
  const session = mapSession();
  const put = (key, slot) => {
    const item = session.item(key);
    session.players[0].bag.push(item);
    session.dispatch('host', { type: 'equip', id: item.id, slot });
    return session.players[0].slots[slot] === item;
  };
  // 預設的多彈頭彈 B 尺寸 2、朝前兩件，調低後主砲與朝前都超過。
  session.setTuning({ cars: { buggy: { main: 1, front: 1 } } });
  assert.equal(put('vulcan', 5), true, '朝後的換裝和超過的部分無關');
  assert.equal(put('vulcan', 4), true, '朝前換一件一樣大的');
  assert.equal(put('ap105', 2), true, '主砲換一門一樣大的');
  assert.equal(put('ap125', 2), false, '主砲換更大的');
  assert.equal(put('shotgun', 4), false, '朝前超得更多');
  const id = session.players[0].slots[5].id;
  session.dispatch('host', { type: 'mount', id, mount: 'front' });
  assert.equal(session.players[0].slots[5].mount, 'rear', '切到朝前會超得更多');
});


// ---- 實彈與砲彈武器、爆炸、自動砲塔（票券 10） ----

// 攻略武器表（vatlva_analysis/weapons.csv、attack_table.csv）：攻擊力、冷卻（步）、彈數、彈速（點／秒）、射程（點）、停頓、擊退步數、擊退力。
const SHELL_DATA = {
  chaingun: [896, 20, 150, 720, 240, 1, 3, 160],
  shotgun: [896, 25, 150, 675, 186, 1, 3, 160],
  ap88: [2304, 30, 20, 1200, 284, 2, 6, 160],
  he88: [1024, 50, 15, 1020, 238, 1, 6, 160],
  ap105: [2816, 40, 20, 1200, 293, 2, 7, 208],
  he105: [1024, 60, 15, 1020, 242, 1, 6, 160],
  ap125: [3584, 50, 30, 1200, 295, 4, 10, 256],
  he125: [1024, 70, 20, 1020, 243, 1, 6, 160],
  apt120: [2816, 40, 40, 960, 361, 2, 7, 208],
  het120: [1024, 60, 30, 960, 361, 1, 6, 160],
  apt140: [3584, 50, 40, 900, 360, 4, 10, 256],
  het155: [1024, 70, 30, 900, 360, 1, 6, 160],
};

// 練習場，玩家車只裝一件 key（槽 2，自動發射關）；弧度 0 朝東。open 會拿掉牆和場地邊界，量遠距離用。
function armed(key, { kind = 'buggy', patch, open = false } = {}) {
  const room = lab(patch, 9, kind, true);
  const { battle, own } = room;
  const spec = battle.tuning.weapons[key];
  own.guns = [null, { id: 900, key, level: 1, mount: WEAPONS[key].type === 'main' ? 'main' : 'front', ammo: spec.ammo, cd: 0, auto: false }, null, null, null, null];
  battle.applyCarStats(own);
  if (open) battle.blocked = () => false;
  return room;
}
const hold = (battle, steps, press = true, onStep = () => {}) => {
  for (let step = 0; step < steps; step++) {
    battle.setInput('host', { throttle: 0, turn: 0, aim: null, fire: 1 << 1, press: press && step === 0 ? 1 << 1 : 0 });
    const before = battle.sequence;
    battle.step();
    onStep(step, battle.shots.filter(shot => shot.id > before && shot.team === 0));
  }
};
// 發射時刻（第幾步）清單。
const shotSteps = (battle, steps, press) => {
  const fired = [];
  hold(battle, steps, press, (step, shots) => { for (const shot of shots) fired.push(step); });
  return fired;
};
const DEG1 = Math.PI / 180;
const idle = { throttle: 0, turn: 0, aim: null, fire: 0, press: 0 };

test('受擊停頓時按主砲不扣彈，恢復後不會補射', () => {
  const players = players4().slice(0, 2);
  players[0].slots = [null, { id: 1, key: 'ap88', level: 1, mount: 'main', auto: false }, null, null, null, null];
  players[1].slots = [null, { id: 2, key: 'vulcan', level: 1, mount: 'front', auto: false }, null, null, null, null];
  const tuning = { weapons: { vulcan: { hitStop: 3, knockSteps: 0 } } };
  const battle = new Battle(players, 1, 'test', 0, seeded(9), tuning, 'stadium');
  const { spawn } = battle.arena;
  const [own, teammate] = battle.cars;
  place(own, spawn.x, spawn.y, 0);
  place(teammate, spawn.x + 120, spawn.y, Math.PI);
  for (const car of battle.view().cars) if (car.team === 1) battle.remove(car.id);
  const player = () => battle.view().cars.find(car => car.id === own.id);
  const shells = () => battle.view().shots.filter(shot => shot.key === 'ap88');

  battle.setInput(teammate.id, press);
  for (let step = 0; step < 20 && !player().stun; step++) battle.step();
  assert.equal(player().stun, 1, '隊友的火神砲須先讓玩家停頓');
  const ammo = player().guns[1].ammo;

  battle.setInput(own.id, press);
  for (let step = 0; step < 4; step++) {
    battle.step();
    assert.equal(player().guns[1].ammo, ammo);
    assert.equal(shells().length, 0);
  }
  assert.equal(player().stun, 0, '玩家已恢復操作');

  battle.setInput(own.id, press);
  battle.step();
  assert.equal(player().guns[1].ammo, ammo - 1);
  assert.equal(shells().length, 1);
});

test('實彈與砲彈：攻擊力、冷卻、彈數、彈速、射程、停頓與擊退照攻略資料', () => {
  const { weapons } = defaultTuning();
  for (const [key, [damage, cooldown, ammo, speed, range, hitStop, knockSteps, knockForce]] of Object.entries(SHELL_DATA)) {
    const spec = weapons[key];
    assert.deepEqual([spec.damage, spec.cooldown, spec.ammo, spec.speed, spec.range, spec.hitStop, spec.knockSteps, spec.knockForce, spec.invuln],
      [damage, cooldown, ammo, speed, range, hitStop, knockSteps, knockForce, 0], key);
    assert.equal(WEAPONS[key].ready, true, `${key} 要可以使用`);
  }
  assert.deepEqual([weapons.chaingun.burst, weapons.chaingun.burstInterval], [3, 4]);
  assert.deepEqual([weapons.shotgun.pellets, weapons.shotgun.spread], [3, 12]);
  assert.deepEqual(['he88', 'he105', 'he125', 'het120', 'het155'].map(key => weapons[key].blast), ['small', 'medium', 'large', 'medium', 'large']);
  assert.deepEqual(['ap88', 'ap105', 'ap125', 'apt120', 'apt140', 'chaingun', 'shotgun'].map(key => weapons[key].blast), Array(7).fill(undefined));
});

test('爆炸四個等級：攻擊力、停頓、擊退、無敵照攻擊資料表，半徑照原作的爆風碰撞資料', () => {
  const { blasts } = defaultTuning();
  assert.deepEqual(['small', 'medium', 'large', 'huge'].map(level => {
    const { damage, hitStop, knockSteps, invuln, knockForce, radius } = blasts[level];
    return [damage, hitStop, knockSteps, invuln, knockForce, radius];
  }), [[1152, 8, 6, 1, 1152, 14.6], [1600, 9, 11, 1, 1312, 21.1], [2080, 9, 14, 1, 1440, 42.7], [5376, 12, 20, 1, 1712, 46.3]]);
});

test('鏈砲：按住三發一組，組內隔 4 步、組間隔 20 步，每發耗 1 彈', () => {
  const { battle, own } = armed('chaingun', { open: true });
  assert.deepEqual(shotSteps(battle, 60), [0, 4, 8, 28, 32, 36, 56]);
  assert.equal(own.guns[1].ammo, 143);
});

test('鏈砲：連點不會比按住快；停手超過冷卻後重新從第一發算起', () => {
  const tapped = every => {
    const { battle, own } = armed('chaingun', { open: true });
    for (let step = 0; step < 120; step++) {
      const bit = step % every === 0 ? 1 << 1 : 0;
      battle.setInput('host', { throttle: 0, turn: 0, aim: null, fire: bit, press: bit });
      battle.step();
    }
    return 150 - own.guns[1].ammo;
  };
  const { battle, own } = armed('chaingun', { open: true });
  hold(battle, 120);
  const held = 150 - own.guns[1].ammo;
  for (const every of [2, 3, 5, 9]) assert.ok(tapped(every) <= held, `每 ${every} 步點一次：${tapped(every)} 發，按住 ${held} 發`);

  // 打兩發後停手很久，再按住時仍是完整的三連發。
  const again = armed('chaingun', { open: true });
  hold(again.battle, 5);
  again.battle.setInput('host', idle);
  run(again.battle, 60);
  assert.deepEqual(shotSteps(again.battle, 30), [0, 4, 8, 28]);
});

test('霰彈：一次三顆（正前與左右各 12 度）耗 3 彈，只在新按下時發射；彈數不足就射剩下的', () => {
  const { battle, own } = armed('shotgun', { open: true });
  const angles = [];
  hold(battle, 60, true, (step, shots) => { for (const shot of shots) angles.push([step, Math.round(shot.angle / DEG1)]); });
  assert.deepEqual(angles, [[0, 0], [0, -12], [0, 12]]);
  assert.equal(own.guns[1].ammo, 147);
  assert.equal(own.guns[1].cd, 0, '按住不放不會再射');

  const last = armed('shotgun', { open: true });
  last.own.guns[1].ammo = 2;
  hold(last.battle, 3);
  assert.equal(last.battle.shots.length, 2);
  assert.equal(last.own.guns[1].ammo, 0);
});

test('主砲：按住只射一發，要重按才有下一發；自動發射開著時照冷卻連發', () => {
  for (const key of ['ap88', 'he125', 'apt120']) {
    const kind = key === 'apt120' ? 'mbt' : 'buggy';
    const { battle } = armed(key, { kind, open: true });
    assert.deepEqual(shotSteps(battle, 200), [0], key);
    const auto = armed(key, { kind, open: true });
    auto.own.guns[1].auto = true;
    const cooldown = defaultTuning().weapons[key].cooldown;
    assert.deepEqual(shotSteps(auto.battle, cooldown * 2 + 1, false), [0, cooldown, cooldown * 2], key);
  }
});

test('射程抽樣：打得到靶車的最遠車距和實測相差 25 點以內', () => {
  // [武器, 射手, 實測最遠車距]（docs/research/original-values-measured.md）
  for (const [key, kind, measured] of [['ap88', 'buggy', 337], ['he88', 'buggy', 327], ['ap105', 'buggy', 355], ['he105', 'buggy', 335],
    ['ap125', 'tkreis', 379], ['he125', 'tkreis', 367], ['apt120', 'mbt', 478], ['het120', 'mbt', 488], ['apt140', 'mbt', 467], ['het155', 'mbt', 498]]) {
    const hits = gap => {
      const { battle, own, dummy, spawn } = armed(key, { kind, open: true });
      place(own, spawn.x, spawn.y, 0);
      place(dummy, spawn.x + gap, spawn.y, Math.PI);
      hold(battle, 40);
      return dummy.hp < dummy.maxHp;
    };
    let reach = 560;
    while (reach > 100 && !hits(reach)) reach -= 2;
    assert.ok(Math.abs(reach - measured) <= 25, `${key}：本作 ${reach}、實測 ${measured}`);
  }
});

// 兩面裝甲都設 100，總傷害才看得出直擊一次、爆風幾次。
const EVEN = { cars: { buggy: { armor: { front: 100, rear: 100 } } } };
function shellHit(key, kind, gap, patch = EVEN) {
  const { battle, own, dummy, spawn } = armed(key, { kind, patch, open: true });
  place(own, spawn.x, spawn.y, 0);
  place(dummy, spawn.x + gap, spawn.y, Math.PI);
  hold(battle, 90);
  return { lost: dummy.maxHp - dummy.hp, self: own.maxHp - own.hp };
}

test('高爆彈：直擊加爆風；爆風扣幾次由停頓與無敵時間決定，和實測相符', () => {
  // 實測：88mm 1024＋1152、105mm 1024＋1600×2、125mm 1024＋2080、120mm(T) 1024＋1600、155mm(T) 1024＋2080。
  for (const [key, kind, blast, times] of [['he88', 'buggy', 1152, 1], ['he105', 'buggy', 1600, 2], ['he125', 'buggy', 2080, 1],
    ['het120', 'mbt', 1600, 1], ['het155', 'mbt', 2080, 1]]) {
    const { lost, self } = shellHit(key, kind, 200);
    assert.equal(lost, 924 + (blast - 100) * times, key);
    assert.equal(self, 0, `${key}：射手離爆炸點夠遠`);
  }
  // 穿甲彈沒有爆炸。
  assert.equal(shellHit('ap125', 'buggy', 200).lost, 3484);
});

test('爆炸：飛到射程盡頭落地也會爆，爆風打得到比直擊遠一點的車；大爆炸在地上燒得久，沒被直擊的車扣兩次', () => {
  const only = (key, gap) => shellHit(key, 'buggy', gap).lost;
  // 砲彈打不到（射程 243 加砲口 34），爆風搆得到。
  assert.equal(only('he125', 310), 1980 * 2);
  assert.equal(only('he105', 310), 1500);
  assert.equal(only('he88', 300), 1052);
  assert.equal(only('ap125', 370), 0);
});

test('爆炸：撞牆會爆，爆風對射手自己和隊友都有效', () => {
  const session = new Session(profile, 2, seeded(9));
  session.join('guest', { ...profile, name: '隊友' });
  bare(session);
  const battle = new Battle(session.players, 1, 'test', 0, seeded(9));
  const [own, friend] = battle.cars.filter(car => car.team === 0);
  battle.cars = [own, friend];
  const { spawn } = battle.arena;
  place(own, spawn.x, spawn.y, 0);
  place(friend, spawn.x + 10, spawn.y + 45, 0);
  battle.blocked = x => x >= spawn.x + 45;
  own.guns = [null, { id: 900, key: 'he125', level: 1, mount: 'main', ammo: 5, cd: 0, auto: false }, null, null, null, null];
  hold(battle, 40);
  assert.ok(own.hp < own.maxHp, '射手被自己的爆風打到');
  assert.ok(friend.hp < friend.maxHp, '隊友也一樣');
});

test('砲口：主砲從車前方照原作距離出彈（隨車身大小），機槍類不變', () => {
  const muzzle = (key, kind) => {
    const { battle, own, spawn } = armed(key, { kind, open: true });
    place(own, spawn.x, spawn.y, 0);
    let first;
    hold(battle, 1, true, (step, shots) => { first = shots[0]; });
    // 發射那一步子彈已經往前走了一步。
    return first.x - own.x - first.speed / 60;
  };
  assert.ok(Math.abs(muzzle('ap88', 'buggy') - 11776 * 230 * 208 / 256 / 65536) < .01);
  assert.ok(Math.abs(muzzle('het155', 'mbt') - 13824 * 450 * 208 / 256 / 65536) < .01);
  assert.ok(Math.abs(muzzle('chaingun', 'buggy') - 26) < .01);
});

// 主力戰車裝 155mm，靶車放在正南方 150 點。
function turretRoom(patch) {
  const room = armed('het155', { kind: 'mbt', patch, open: true });
  const { own, dummy, spawn } = room;
  place(own, spawn.x, spawn.y, 0);
  place(dummy, spawn.x, spawn.y + 150, 0);
  return room;
}
const degrees = value => Math.round(value / DEG1 * 10) / 10;

test('T 級砲塔：自己轉向最近的敵人，每步最多 2 度；沒有敵人時每步 1 度轉回車頭', () => {
  const { battle, own, dummy } = turretRoom();
  assert.equal(own.turret, 0);
  run(battle, 1);
  assert.equal(degrees(own.turret), 2);
  run(battle, 59);
  assert.equal(degrees(own.turret), 90);
  assert.equal(degrees(own.angle), 0, '車頭不跟著轉');
  assert.equal(battle.view().cars.find(car => car.id === 'host').turret, own.turret);
  dummy.removed = true;
  run(battle, 30);
  assert.equal(degrees(own.turret), 60);
});

test('T 級砲塔：砲彈照砲塔方向飛；按住那把的發射鍵時停住不轉', () => {
  const { battle, own, dummy, spawn } = turretRoom();
  run(battle, 60);
  let shot;
  hold(battle, 1, true, (step, shots) => { shot = shots[0]; });
  assert.equal(degrees(shot.angle), 90);
  place(dummy, spawn.x + 150, spawn.y, 0);
  hold(battle, 20, false);
  assert.equal(degrees(own.turret), 90);
  battle.setInput('host', idle);
  run(battle, 10);
  assert.equal(degrees(own.turret), 70);
});

test('T 級砲塔：只有裝 T 級主砲的車有；一般主砲固定朝車頭', () => {
  const { battle, own, dummy, spawn } = armed('ap88', { open: true });
  place(own, spawn.x, spawn.y, 0);
  place(dummy, spawn.x, spawn.y + 150, 0);
  run(battle, 30);
  assert.equal(own.turret, 0);
  let shot;
  hold(battle, 1, true, (step, shots) => { shot = shots[0]; });
  assert.equal(shot.angle, own.angle);
});

test('電腦對手：只在新按下才發射的主砲也會開火；戰車砲塔不必車頭對準就打得到', () => {
  const room = (kind, guns, angle) => {
    const { battle, own, dummy, spawn } = lab();
    const enemy = battle.enemy(kind, spawn.x + 200, spawn.y, 'floor');
    battle.cars = [own, enemy];
    battle.blocked = () => false;
    place(own, spawn.x, spawn.y, 0);
    place(enemy, spawn.x + 200, spawn.y, angle);
    enemy.guns = guns.map((key, index) => key && { id: 800 + index, key, level: 1, mount: 'main', ammo: null, cd: 0, auto: false });
    enemy.attack = 0;
    battle.random = () => 0;
    return { battle, own, enemy };
  };
  const cannon = room('hover', [null, null, 'ap88'], Math.PI - 25 * DEG);
  let fired = 0;
  for (let step = 0; step < 90; step++) {
    const before = cannon.battle.sequence;
    cannon.battle.step();
    fired += cannon.battle.shots.filter(shot => shot.id > before && shot.team === 1).length;
  }
  assert.ok(fired >= 2, `88mm 開了 ${fired} 發`);

  // 車頭背對玩家：靠砲塔轉過去打。
  const tank = room('mbt', [null, null, 'apt120'], 20 * DEG);
  tank.enemy.turret = 160 * DEG;
  tank.enemy.speed = 0;
  let hit = false;
  for (let step = 0; step < 30 && !hit; step++) {
    tank.battle.step();
    hit = tank.own.hp < tank.own.maxHp;
  }
  assert.ok(hit);
});

// 假的圖像（立刻載好）與記錄 drawImage 的畫布：記下畫了哪張圖、在哪裡，以及當時轉了幾度。
async function drawing(run) {
  const saved = globalThis.Image;
  globalThis.Image = class { constructor() { Object.assign(this, { complete: true, naturalWidth: 1, naturalHeight: 1 }); } addEventListener() {} };
  const drawn = [];
  let turned = 0;
  const stack = [];
  const context = new Proxy({}, {
    get: (_, name) => (...args) => {
      if (name === 'save') stack.push(turned);
      if (name === 'restore') turned = stack.pop();
      if (name === 'rotate') turned += args[0];
      if (name === 'drawImage') drawn.push({ file: args[0].src.split('/').at(-1), args: args.slice(1), turned });
    },
    set: () => true,
  });
  try {
    await run({ context, canvas: { width: 960, height: 600, getContext: () => context }, drawn });
  } finally {
    if (saved === undefined) delete globalThis.Image; else globalThis.Image = saved;
  }
}
const CANNON_KEYS = ['ap88', 'he88', 'ap105', 'he105', 'ap125', 'he125', 'apt120', 'het120', 'apt140', 'het155'];
const close = (actual, expected, label) => actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-9, `${label}：${actual} 對 ${expected}`));

test('主砲圖：10 種主砲各有 32 方向的原作圖，戰車砲塔另有 6 種車身顏色；每台車的掛載點都落在車身上', async () => {
  const { SPRITES } = await import('../game/sprites/index.mjs');
  const { readFile } = await import('node:fs/promises');
  const size = async file => {
    const bytes = await readFile(new URL('../game/sprites/' + file, import.meta.url));
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  };
  for (const key of CANNON_KEYS) {
    const { image, cell, directions, colors, offsets } = SPRITES[key];
    assert.ok(image.endsWith(`/${key}.png`), key);
    assert.deepEqual([directions, colors, offsets.length], [32, WEAPONS[key].turret ? 6 : 1, 32], key);
    assert.deepEqual(await size(`${key}.png`), [cell.width * 32, cell.height * colors], key);
  }
  // 掛載點（含原作往上抬的高度）落在車身圖的範圍內，而且車頭朝左和朝右的位置左右對稱。
  for (const kind of ALL_CARS) {
    const { mount, cell } = SPRITES[kind];
    assert.equal(mount.length, 32, kind);
    for (const [x, y] of mount) assert.ok(Math.abs(x) < cell.width / 2 && Math.abs(y) < cell.height / 2, `${kind} 的掛載點 ${x},${y} 在車身圖外`);
    for (let d = 1; d < 16; d++) {
      assert.ok(Math.abs(mount[d][0] + mount[32 - d][0]) <= 3 && Math.abs(mount[d][1] - mount[32 - d][1]) <= 3, `${kind} 方向 ${d} 不對稱`);
    }
  }
  for (const name of ['shell', 'blast0air', 'blast0ground', 'blast1air', 'blast1ground', 'blast2air', 'blast2ground']) {
    assert.deepEqual(await size(`${name}.png`), [SPRITES[name].width, SPRITES[name].height], name);
  }
});

test('裝著主砲的車疊上主砲圖，掛在車身的掛載點；戰車砲塔朝砲塔的方向、跟車身同色', async () => {
  const { SPRITES } = await import('../game/sprites/index.mjs');
  const { drawVehicle, directionOf, paletteOf } = await import('../game/paint.mjs?cannon');
  await drawing(async ({ context, drawn }) => {
    const color = COLORS[2][1];
    const car = { x: 300, y: 200, angle: 0, kind: 'mbt', color, radius: 15, hp: 1, turret: Math.PI / 2, guns: [null, null, { key: 'het155', mount: 'main' }] };
    const hull = SPRITES.mbt;
    for (const [key, turret] of [['het155', Math.PI / 2], ['ap105', 0]]) {
      drawVehicle(context, { ...car, guns: [{ key: 'vulcan', mount: 'front' }, null, { key, mount: 'main' }] });
      const [body, gun] = drawn.splice(0);
      assert.deepEqual([body.file, gun.file], ['mbt.png', `${key}.png`]);
      // 砲塔（T）跟著 car.turret 轉並用車身的顏色；固定主砲永遠朝車頭、只有一種顏色。
      const art = SPRITES[key];
      const direction = directionOf(car.angle + turret);
      const [sx, sy, , , dx, dy] = gun.args;
      assert.deepEqual([sx, sy], [direction * art.cell.width, (WEAPONS[key].turret ? paletteOf(color) : 0) * art.cell.height], key);
      // 位置：車身圖的原點（圖左上角扣掉置中偏移）＋這個車身方向的掛載點＋主砲圖的偏移，都乘車身的縮放。
      const zoom = body.args[6] / body.args[2];
      const [hx, hy] = hull.offsets[directionOf(car.angle)];
      const [mx, my] = hull.mount[directionOf(car.angle)];
      const [gx, gy] = art.offsets[direction];
      close([dx, dy], [body.args[4] + (mx + gx - hx) * zoom, body.args[5] + (my + gy - hy) * zoom], key);
    }
    // 沒有圖像的主砲（還沒做出行為的）不畫；沒帶 guns 的車（車庫）只畫車身。
    drawVehicle(context, { ...car, guns: [{ key: 'railGun', mount: 'main' }] });
    drawVehicle(context, { ...car, guns: undefined });
    assert.deepEqual(drawn.map(entry => entry.file), ['mbt.png', 'mbt.png']);
  });
});

test('戰場上主砲打出的是朝飛行方向的砲彈圖，機槍與霰彈是子彈圖；爆炸照等級和有沒有打中車換圖', async () => {
  const { paintArena } = await import('../game/paint.mjs?shells');
  await drawing(async ({ canvas, drawn }) => {
    const shot = (key, x) => ({ id: x, key, x, y: 100, angle: 1, color: '#fff', team: 0, drop: false });
    const blast = (level, air) => ({ kind: 'blast', level, air, x: 200, y: 200, size: 30, life: .3, color: '#fff' });
    paintArena(canvas, {
      arena: 'wasteland', type: 'floor', cars: [],
      shots: [shot('ap105', 100), shot('chaingun', 200), shot('shotgun', 300), shot('vulcan', 400)],
      effects: [blast('small', true), blast('medium', false), blast('large', true), blast('huge', false)],
    }, 'host', 'whole');
    const [background, shell, ...rest] = drawn;
    assert.equal(background.file, 'wasteland.png');
    assert.deepEqual([shell.file, shell.turned], ['shell.png', 1 + Math.PI / 2]);
    assert.deepEqual(rest.map(entry => entry.file), ['vulcan.png', 'vulcan.png', 'vulcan.png', 'blast0air.png', 'blast1ground.png', 'blast2air.png', 'blast2ground.png']);
  });
});

test('圖示：機槍與霰彈用子彈圖，主砲用砲彈圖', async () => {
  const { icon } = await import('../game/icons.mjs');
  for (const key of ['vulcan', 'chaingun', 'shotgun']) assert.match(icon(key), /src="[^"]*\/vulcan\.png"/, key);
  for (const key of CANNON_KEYS) assert.match(icon(key), /src="[^"]*\/shell\.png"/, key);
  assert.match(icon('shield', WEAPONS.shield.name), /bag-text/);
});

test('砲口伸在車身外面：車身和砲口之間隔著牆就打在牆上，不能跳過牆', () => {
  for (const key of ['apt140', 'het155']) {
    const { battle, own, dummy, spawn } = armed(key, { kind: 'mbt' });
    // 車前 40～48 點一道薄牆：車身（半徑 27）碰不到，砲口（約 77、91 點）在牆的另一側。
    battle.blocked = x => x >= spawn.x + 40 && x <= spawn.x + 48;
    place(own, spawn.x, spawn.y, 0);
    place(dummy, spawn.x + 200, spawn.y, Math.PI);
    const ammo = own.guns[1].ammo;
    hold(battle, 1);
    assert.equal(battle.shots.length, 0, key);
    assert.equal(own.guns[1].ammo, ammo - 1, key + '：照樣耗彈');
    const blasts = battle.effects.filter(effect => effect.kind === 'blast');
    // 高爆彈在牆上爆炸（站太近自己也會受傷），穿甲彈直接消失。
    assert.equal(blasts.length, key === 'het155' ? 1 : 0, key);
    // 爆炸點是路上第一個在牆裡的點（每 2 點內檢查一次）。
    for (const blast of blasts) assert.ok(blast.x - spawn.x >= 40 && blast.x - spawn.x <= 42, `${blast.x - spawn.x}`);
    hold(battle, 90, false);
    assert.equal(dummy.hp, dummy.maxHp, key);
  }
});

// ---- 電池、光束與近戰武器（票券 11） ----

// [攻擊力, 冷卻, 耗電, 彈速, 直飛距離, 消失距離, 打擊半徑, 停頓, 擊退步數, 擊退力]
const BEAM_DATA = {
  laserVulcan: [1024, 40, 256, 540, 320, 396, 4, 1, 4, 128],
  triLaser: [1024, 30, 512, 540, 320, 396, 4, 1, 4, 128],
  particleGun: [1792, 18, 512, 705, 320, 450, 5, 3, 4, 160],
  neutron: [4608, 30, 4096, 120, 320, 386, 4, 7, 11, 896],
  waveSmall: [6912, 60, 16384, 503, 320, 387, 12, 4, 13, 992],
  waveMid: [8448, 90, 24576, 503, 580, 647, 21, 4, 16, 1088],
  waveLarge: [10752, 120, 32768, 533, 630, 701, 37, 4, 19, 1168],
  waveT: [10752, 120, 32768, 533, 630, 701, 37, 4, 19, 1168],
};
// 靶車不再自己回原位，量得到被打、被拉、被換位置之後停在哪裡。
const loose = dummy => { dummy.rule = 'floor'; return dummy; };
// 玩家只裝一件 key、靶車在東邊 gap 點面向射手；full 把電池充滿。
function duel(key, gap, { kind = 'buggy', side = 0, full = true, patch, mount } = {}) {
  const room = armed(key, { kind, patch, open: true });
  const { own, dummy, spawn } = room;
  if (mount) own.guns[1].mount = mount;
  place(own, spawn.x, spawn.y, 0);
  place(dummy, spawn.x + gap, spawn.y + side, Math.PI);
  if (full) own.battery = 32768;
  return room;
}
const lostOf = car => car.maxHp - car.hp;

test('電池：開場 8192、上限 32768；車越快充越慢，到基準速度時不充', () => {
  const { cars, battle: rules } = defaultTuning();
  assert.deepEqual([rules.batteryStart, rules.batteryMax], [8192, 32768]);
  assert.deepEqual(Object.fromEntries(Object.entries(cars).map(([kind, car]) => [kind, car.charge])),
    { buggy: 24, rally: 24, roller: 24, mbt: 24, hover: 24, mcannon: 24, tkreis: 29, trike: 29, bus: 38 });
  const room = (kind = 'buggy') => {
    const { battle, own, spawn } = lab(undefined, 9, kind, true);
    battle.cars = [own];
    battle.blocked = () => false;
    own.guns = own.guns.map(() => null);
    place(own, spawn.x, spawn.y, 0);
    return { battle, own };
  };
  const gain = (speed, kind) => {
    const { battle, own } = room(kind);
    assert.equal(own.battery, 8192, '開場電量');
    own.speed = speed;
    battle.step();
    return own.battery - 8192;
  };
  // 越野車基準速度 1184：停著 24、一半 12、到基準以上不充。
  assert.deepEqual([0, 592, 888, 1184, 1500, -592].map(speed => gain(speed)), [24, 12, 6, 0, 0, 12]);
  assert.deepEqual([gain(0, 'bus'), gain(0, 'tkreis')], [38, 29]);
  const { battle, own } = room();
  own.battery = 32760;
  battle.step();
  assert.equal(own.battery, 32768);
  assert.equal(battle.view().cars[0].battery, 32768, '畫面資料帶電量');
  // 下一場是新的一台車，回到開場電量。
  assert.equal(room().own.battery, 8192);
});

test('光束武器：攻擊力、冷卻、耗電、彈速、射程、停頓與擊退照攻略與程式資料', () => {
  const { weapons } = defaultTuning();
  for (const [key, expected] of Object.entries(BEAM_DATA)) {
    const spec = weapons[key];
    assert.deepEqual([spec.damage, spec.cooldown, spec.cost, spec.speed, spec.flight, spec.range, spec.shotRadius, spec.hitStop, spec.knockSteps, spec.knockForce], expected, key);
  }
  for (const key of ['pilebunker', 'laserSpear', 'buzzsaw', 'plasma', 'tractor', 'changeLaser', 'laserBlade', ...Object.keys(BEAM_DATA)]) {
    assert.equal(WEAPONS[key].ready, true, `${key} 要可以使用`);
  }
  assert.deepEqual(['pilebunker', 'laserSpear', 'laserBlade', 'buzzsaw'].map(key => weapons[key].damage), [976, 640, 960, 976]);
  assert.deepEqual(['laserSpear', 'laserBlade', 'buzzsaw', 'tractor'].map(key => weapons[key].drain), [35, 60, 40, 90]);
  assert.deepEqual([weapons.plasma.damage, weapons.plasma.cost, weapons.changeLaser.cost, weapons.changeLaser.damage], [2560, 2048, 4096, 0]);
});

test('光束要有足夠的電才打得出來，每發扣電；自動發射也一樣', () => {
  for (const [key, [, , cost]] of Object.entries(BEAM_DATA)) {
    const kind = key === 'waveT' ? 'mbt' : 'tkreis';
    const poor = duel(key, 600, { kind, full: false });
    poor.own.battery = cost - 100;
    hold(poor.battle, 1);
    assert.equal(poor.battle.shots.length, 0, key + '：電量不足');
    const rich = duel(key, 600, { kind });
    hold(rich.battle, 1);
    assert.equal(rich.battle.shots.length, key === 'triLaser' ? 3 : 1, key);
    assert.equal(rich.own.battery, 32768 - cost, key + '：耗電');
  }
  // 自動發射開著：電不夠就先不射，充夠了才射，射出照樣扣電。
  const auto = duel('waveLarge', 600, { kind: 'tkreis' });
  auto.own.battery = 32768 - 100;
  auto.own.guns[1].auto = true;
  const idleStep = () => { auto.battle.setInput('host', idle); auto.battle.step(); };
  for (let step = 0; step < 3; step++) idleStep();
  assert.equal(auto.battle.shots.length, 0, '電量不足');
  idleStep();
  assert.equal(auto.battle.shots.length, 1, '充夠了自動射出');
  assert.equal(auto.own.battery, 0);
});

test('自動發射：近戰與牽引光束照樣耗電，沒電就收起來', () => {
  for (const [key, drain] of [['laserSpear', 35], ['laserBlade', 60], ['buzzsaw', 40], ['tractor', 90]]) {
    // 近戰要敵人搆得到才伸出，牽引光束一直開著。
    // 電鋸的兩片在左右兩側 45 的地方。
    const { battle, own } = duel(key, key === 'tractor' ? 600 : 50, { full: false, side: key === 'buzzsaw' ? 45 : 0 });
    own.guns[1].auto = true;
    battle.setInput('host', idle);
    battle.step();
    assert.equal(own.battery, 8192 - drain + 24, key);
    assert.equal(battle.view().beams.length > 0, true, key + '：伸出');
    own.battery = 0;
    for (let step = 0; step < 30; step++) {
      own.battery = 0;
      battle.step();
    }
    assert.equal(battle.view().beams.length, 0, key + '：沒電收起');
  }
});

test('雷射機槍：按住每 16 步一發、四發後停 40 步；連點間隔 6 步、四發後 30 步', () => {
  const held = duel('laserVulcan', 600);
  assert.deepEqual(shotSteps(held.battle, 150, true), [0, 16, 32, 48, 88, 104, 120, 136]);
  const { battle } = duel('laserVulcan', 600);
  const fired = [];
  for (let step = 0; step < 80; step++) {
    battle.setInput('host', { ...idle, press: step % 2 ? 0 : 1 << 1 });
    const before = battle.sequence;
    battle.step();
    if (battle.shots.some(shot => shot.id > before)) fired.push(step);
  }
  assert.deepEqual(fired, [0, 6, 12, 18, 48, 54, 60, 66]);
});

test('三向雷射一次三道（正前與左右各 20 度）；光束類只在新按下時發射', () => {
  const { battle } = duel('triLaser', 600);
  hold(battle, 1);
  assert.deepEqual(battle.shots.map(shot => Math.round(shot.angle / DEG1)), [0, -20, 20]);
  for (const key of ['triLaser', 'particleGun', 'neutron', 'waveSmall']) {
    assert.equal(shotSteps(duel(key, 600, { kind: 'tkreis' }).battle, 90, true).length, key === 'triLaser' ? 3 : 1, key);
  }
});

test('雷射打到車就消失；粒子、中子、波導砲貫穿，每台車進去打一面、出來打另一面', () => {
  const behind = key => {
    const { battle, own, dummy } = duel(key, 150, { kind: key === 'neutron' ? 'rally' : 'tkreis' });
    const second = loose(battle.enemy('buggy', own.x + 280, own.y, 'fixed', 'dummy'));
    battle.cars.push(second);
    loose(dummy);
    // 只打一發（雷射連射按住會一直打）。
    hold(battle, 1);
    battle.setInput('host', idle);
    run(battle, 200);
    return [lostOf(dummy), lostOf(second)];
  };
  assert.deepEqual(behind('laserVulcan'), [1024 - 144, 0]);
  for (const [key, damage] of [['particleGun', 1792], ['neutron', 4608], ['waveSmall', 6912]]) {
    const [first, second] = behind(key);
    assert.equal(first, damage - 144 + damage - 101, key);
    assert.ok(second >= damage - 144, `${key}：打得到後面的車`);
  }
});

test('大型波導砲打預設越野車總傷害 21259', () => {
  for (const [key, kind, gap] of [['waveLarge', 'tkreis', 100], ['waveLarge', 'tkreis', 200], ['waveLarge', 'tkreis', 450], ['waveT', 'mbt', 300]]) {
    const { battle, dummy } = duel(key, gap, { kind });
    hold(battle, 200);
    assert.equal(lostOf(dummy), 21259, `${key} 車距 ${gap}`);
  }
});

test('電漿火球：每格同時只能有一顆，越飛越慢、6 秒消失；打中的車極速降到四分之一', () => {
  const { battle, own, dummy } = duel('plasma', 600);
  hold(battle, 1);
  const [ball] = battle.shots;
  const startX = ball.x;
  hold(battle, 1);
  hold(battle, 1);
  assert.equal(battle.shots.length, 1, '前一顆還在就打不出下一顆');
  assert.equal(own.battery, 32768 - 2048 + 48);
  let last = ball.x;
  let steps = 3;
  while (battle.shots.length) { last = battle.shots[0].x; battle.step(); steps++; }
  assert.ok(steps >= 358 && steps <= 362, `存在 ${steps} 步`);
  assert.ok(Math.abs(last - startX - 417) <= 15, `飄了 ${last - startX} 點`);
  assert.equal(dummy.hp, dummy.maxHp);

  const hit = duel('plasma', 120);
  hold(hit.battle, 1);
  for (let step = 0; step < 30 && !hit.dummy.slow; step++) hit.battle.step();
  assert.equal(lostOf(hit.dummy), 2560 - 144);
  assert.ok(hit.dummy.slow >= 120 && hit.dummy.slow <= 151, `減速 ${hit.dummy.slow} 步`);
  assert.equal(hit.battle.shots.length, 0, '撞到車就停');
  assert.equal(hit.battle.view().cars.find(car => car.id === hit.dummy.id).slow, true);

  // 減速中全油門也只能開到極速的四分之一，時間到才恢復。
  const car = duel('plasma', 600);
  car.own.slow = 60;
  car.own.speed = 1184;
  const speeds = [];
  for (let step = 0; step < 90; step++) {
    car.battle.setInput('host', { ...idle, throttle: 1 });
    car.battle.step();
    speeds.push(car.own.speed);
  }
  assert.ok(speeds[40] <= 1184 / 4 + 1e-6, `減速中速度 ${speeds[40]}`);
  assert.ok(speeds[89] > 1184 / 4 + 100, '減速結束後再加速');
});

test('換位雷射：追著敵車飛、不傷人，打中後兩車停 30 步再互換位置；同時只能有一道', () => {
  const { battle, own, dummy } = duel('changeLaser', 220, { side: 50 });
  loose(dummy);
  hold(battle, 1);
  hold(battle, 1);
  assert.equal(battle.shots.length, 1);
  let steps = 0;
  while (battle.shots.length && steps++ < 120) battle.step();
  assert.deepEqual([dummy.hp, own.hp], [dummy.maxHp, own.maxHp]);
  const before = [[own.x, own.y], [dummy.x, dummy.y]];
  assert.ok(Math.hypot(before[1][0] - before[0][0], before[1][1] - before[0][1]) > 150);
  for (let step = 0; step < 29; step++) battle.step();
  assert.deepEqual([[own.x, own.y], [dummy.x, dummy.y]], before, '停頓期間不動');
  battle.step();
  battle.step();
  assert.deepEqual([[own.x, own.y], [dummy.x, dummy.y]], [before[1], before[0]]);
  assert.ok(battle.view().cars.every(car => car.stun === 0));
});

test('牽引光束：按住時把車頭前方的敵車拉過來停住，太遠太近都拉不到，越重拉得越慢', () => {
  const pulled = (gap, steps = 80, options) => {
    const { battle, own, dummy } = duel('tractor', gap, options);
    loose(dummy);
    hold(battle, steps);
    return { own, dummy, battle, distance: dummy.x - own.x };
  };
  const mid = pulled(290);
  assert.ok(Math.abs(mid.distance - 205) <= 8, `停在 ${mid.distance}`);
  assert.equal(mid.dummy.hp, mid.dummy.maxHp);
  assert.equal(mid.own.battery, 32768 - 90 - 79 * (90 - 24), '每步耗電 90，同時照樣充電');
  assert.ok(Math.abs(pulled(120).distance - 205) <= 8, '近的往外推到吸引點');
  assert.equal(pulled(360).distance, 360, '太遠');
  assert.equal(pulled(60).distance, 60, '太近');
  assert.equal(pulled(290, 12).distance, 290, '光束還沒伸到底');
  // 光束伸到底（16 步）之後拉 8 步：越野車比主力戰車拉得快。
  const light = 290 - pulled(290, 24).distance;
  const room = duel('tractor', 290);
  room.dummy.kind = 'mbt';
  room.battle.applyCarStats(loose(room.dummy));
  hold(room.battle, 24);
  assert.ok(light > 30 && 290 - room.dummy.x + room.own.x < 15, `${light}`);
  // 放開就不拉了。
  const freed = duel('tractor', 290);
  loose(freed.dummy);
  hold(freed.battle, 24);
  const x = freed.dummy.x;
  freed.battle.setInput('host', idle);
  run(freed.battle, 30);
  assert.ok(Math.abs(freed.dummy.x - x) < 20, '放開後只剩最後一步');
  assert.equal(freed.battle.view().beams.length, 0);
});

test('近戰：雷射矛按住才伸出、伸出時每步耗電，打得到車頭前方射程內的車', () => {
  const near = duel('laserSpear', 100, { full: false });
  hold(near.battle, 10);
  assert.equal(near.own.battery, 8192 - 10 * (35 - 24));
  assert.ok(lostOf(near.dummy) >= 640 - 101);
  assert.equal(near.battle.view().beams.length, 1);
  assert.equal(duel('laserSpear', 100).battle.view().beams.length, 0);
  const first = duel('laserSpear', 100);
  hold(first.battle, 1);
  assert.equal(lostOf(first.dummy), 640 - 101, '尖端穿過車身中心，扣後裝甲');
  const far = duel('laserSpear', 140);
  hold(far.battle, 10);
  assert.equal(far.dummy.hp, far.dummy.maxHp);
  const empty = duel('laserSpear', 100, { full: false });
  empty.own.battery = 0;
  hold(empty.battle, 1);
  assert.equal(empty.dummy.hp, empty.dummy.maxHp);
  // 雷射劍比雷射矛長。
  const blade = duel('laserBlade', 125);
  hold(blade.battle, 1);
  assert.ok(lostOf(blade.dummy) > 0);
});

test('近戰：電鋸左右各一片，側邊的車也打得到；打樁槍每 14 步刺一下、耗彈，朝後裝就往後刺', () => {
  const side = key => {
    const room = duel(key, 70, { side: 50 });
    hold(room.battle, 1);
    return lostOf(room.dummy);
  };
  assert.ok(side('buzzsaw') > 0);
  assert.equal(side('laserSpear'), 0);
  const pile = duel('pilebunker', 100);
  hold(pile.battle, 29);
  assert.equal(pile.own.guns[1].ammo, 97);
  assert.ok(lostOf(pile.dummy) >= 976 - 144);
  assert.equal(pile.own.battery, 32768, '打樁槍不用電');
  const back = duel('pilebunker', -100, { mount: 'rear' });
  hold(back.battle, 1);
  assert.ok(lostOf(back.dummy) > 0);
});

test('電腦對手：近戰武器只在搆得到時才伸出來，不會在遠處白白耗電', () => {
  const used = gap => {
    const duel = cpuDuel('hover', { gap, off: 30 });
    duel.battle.random = () => 0;
    duel.enemy.guns = duel.enemy.guns.map(gun => gun?.key === 'laserSpear' ? gun : null);
    duel.run(8); // 從側面鎖定，之後即使目標移進近處的車頭窄角也保持鎖定。
    duel.state.off = 0;
    duel.run(8);
    return duel.used.has('laserSpear');
  };
  assert.deepEqual([used(250), used(90)], [false, true]);
});

test('多人：換位與牽引之後，房主和隊友看到的車位置一致', () => {
  const session = start(2);
  const battle = fight(session);
  const host = battle.cars.find(car => car.id === 'host');
  const enemy = asBuggy(battle, battle.cars.find(car => car.team === 1));
  battle.cars = [host, battle.cars.find(car => car.id === 'guest-1'), enemy];
  battle.blocked = () => false;
  enemy.role = 'dummy'; // 敵車停著不動，才看得出換到的是哪個位置。
  host.guns = [null, { id: 902, key: 'changeLaser', level: 1, mount: 'front', ammo: null, cd: 0, auto: false }, null, null, null, null];
  const { spawn } = battle.arena;
  place(host, spawn.x, spawn.y, 0);
  place(enemy, spawn.x + 200, spawn.y, Math.PI);
  place(battle.cars[1], spawn.x, spawn.y + 300, 0);
  session.dispatch('host', { type: 'input', throttle: 0, turn: 0, fire: 2, press: 2 });
  frames(session, 90);
  const positions = id => session.view(id).battle.cars.map(({ id: car, x, y }) => [car, Math.round(x), Math.round(y)]);
  assert.deepEqual(positions('host'), positions('guest-1'));
  assert.ok(host.x > spawn.x + 100, '房主換到敵車原本的位置');
});

test('畫面：戰鬥面板顯示電量，電量不夠的武器標示出來；提示寫耗電而不是彈藥', () => {
  // 自動發射的裝備電不夠時一樣標示。
  const session = mapSession('tkreis');
  const battle = fight(session);
  const html = battleHUD(session.view('host'), DEFAULT_KEYS.keys.slots);
  assert.match(html, /電池/);
  assert.match(html, /8192/);
  assert.match(html, /電量不足/);
  const id = battle.cars.find(car => car.id === 'host').guns[2].id;
  const tip = itemTooltip(session.view('host'), { dataset: { tooltip: 'battle-weapon', item: String(id) } });
  assert.match(tip, /耗電/);
  assert.match(tip, /32,768|32768/);
  assert.doesNotMatch(tip, /不耗電|無限/);
});

test('光束與近戰武器用原作圖；波導砲與中子光束的砲身疊在車上', async () => {
  const { SPRITES } = await import('../game/sprites/index.mjs');
  for (const key of ['pilebunker', 'laserSpear', 'buzzsaw', 'laserVulcan', 'triLaser', 'particleGun', 'waveSmall', 'plasma', 'tractor', 'changeLaser', 'laserBlade', 'neutron', 'waveMid', 'waveLarge', 'waveT']) {
    assert.ok(SPRITES[key + 'Shot'], key);
  }
  for (const [key, colors] of [['neutron', 1], ['waveMid', 1], ['waveLarge', 1], ['waveT', 6]]) assert.equal(SPRITES[key]?.colors, colors, key);
});

test('電漿減速：練習場靶車重置後不帶著減速', () => {
  const room = duel('plasma', 100);
  room.dummy.hp = 100;
  hold(room.battle, 1);
  room.battle.setInput('host', idle);
  // 打倒的那一步就要檢查：晚了減速自己倒數完，看不出差別。
  for (let step = 0; step < 300 && room.dummy.hp === 100; step++) room.battle.step();
  assert.equal(room.dummy.hp, room.dummy.maxHp, '靶車應該被打倒後重置');
  assert.equal(room.dummy.slow, 0);
});

test('電腦對手：雷射機槍照按住的節奏射擊，不當成連點', () => {
  const battle = new Battle(players4().slice(0, 1), 1, 'battle', 0, seeded(3), undefined, 'wasteland');
  battle.started = 0;
  const own = battle.cars.find(car => car.team === 0);
  const [enemy] = battle.cars.filter(car => car.team === 1);
  asBuggy(battle, enemy);
  battle.cars = [own, enemy];
  for (const gun of own.guns) if (gun) gun.auto = false;
  enemy.guns = [{ id: 999, key: 'laserVulcan', level: 1, mount: 'front', cd: 0, ammo: null }];
  Object.assign(enemy, { role: 'turret', attack: 0, battery: 32768 });
  const { x, y } = battle.arena.spawn;
  place(own, x, y, 0);
  place(enemy, x + 200, y, Math.PI);
  const fired = [];
  for (let step = 0; step < 100; step++) {
    const before = battle.sequence;
    battle.step();
    if (battle.shots.some(shot => shot.id > before && shot.team === 1)) fired.push(step);
  }
  assert.deepEqual(fired.slice(0, 5), [0, 16, 32, 48, 88]);
});

test('電鋸：側邊的鋸片和車身之間隔著牆時，打不到牆另一邊的車', () => {
  const { battle, own, dummy } = duel('buzzsaw', 50, { side: 45 });
  const wall = own.y + 20;
  battle.blocked = (x, y) => y > wall && y < wall + 6;
  hold(battle, 5);
  assert.equal(lostOf(dummy), 0);
});

test('自動發射的近戰武器：敵人搆得到才伸出，搆不到不耗電也不耗彈；自己按住則照樣伸出', () => {
  for (const key of ['laserSpear', 'laserBlade', 'buzzsaw', 'pilebunker']) {
    const reach = defaultTuning().weapons[key].reach;
    const room = (gap, patch) => {
      const made = duel(key, gap, { full: false, side: key === 'buzzsaw' ? 45 : 0 });
      made.own.guns[1].auto = true;
      patch?.(made);
      made.battle.setInput('host', idle);
      made.battle.step();
      return made;
    };
    const struck = ({ battle, own, dummy }) => key === 'pilebunker' ? battle.view().effects.some(effect => effect.kind === 'stab') :
      battle.view().beams.length > 0 && own.battery < 8192 + 24;
    const near = room(50);
    assert.ok(struck(near), key + '：搆得到');
    assert.ok(lostOf(near.dummy) > 0, key + '：打到');
    for (const [label, made] of [
      ['太遠', room(reach + 100)],
      ['在背後', room(-70)],
      ['隔著牆', room(70, ({ battle, own }) => { battle.blocked = x => x > own.x + 28 && x < own.x + 32; })],
    ]) {
      assert.ok(!struck(made), `${key}：${label}`);
      assert.equal(lostOf(made.dummy), 0, `${key}：${label}`);
    }
    const far = room(600);
    hold(far.battle, 1);
    assert.ok(struck(far), key + '：自己按住');
  }
});

// 開一次火（只按一下）之後放開。
const once = battle => {
  hold(battle, 1);
  battle.setInput('host', idle);
};
// 跑 steps 步，回傳靶車每次扣血的量；pinned 時靶車每步搬回原位（原作實測的量法），否則照常被擊退。
const damageLog = (battle, dummy, steps, pinned = true, onStep = () => {}) => {
  const { x, y, angle } = dummy;
  const log = [];
  let hp = dummy.hp;
  for (let step = 1; step <= steps; step++) {
    battle.step();
    if (pinned) place(dummy, x, y, angle);
    if (dummy.hp !== hp) log.push(hp - dummy.hp);
    hp = dummy.hp;
    onStep(step);
  }
  return log;
};
const battleHUDFor = car => battleHUD({ self: { id: car.id }, battle: { cars: [car] } }, DEFAULT_KEYS.keys.slots);
const volley = (key, gap, options) => {
  const room = duel(key, gap, options);
  once(room.battle);
  return damageLog(room.battle, room.dummy, 400);
};
// 沒有靶車時開一次火，回傳每一步的彈體。
const flight = (key, steps = 300, onStep = () => {}) => {
  const { battle, own, spawn } = duel(key, 900);
  battle.cars = [own];
  once(battle);
  const frames = [];
  for (let step = 0; step < steps; step++) {
    onStep(step, { battle, own });
    battle.step();
    frames.push(battle.shots.map(shot => ({ ...shot })));
  }
  return { battle, own, spawn, frames };
};
const travelled = (own, shot) => Math.hypot(shot.x - own.x, shot.y - own.y);

test('追蹤飛彈打預設越野車：直擊 768 之後爆風再扣兩次，總傷害和實測相符', () => {
  // 越野車前裝甲 144、後裝甲 101；直擊打在正面，爆風依爆心位置扣前或後裝甲（實測 1456 與 1499 都出現）。
  assert.deepEqual(volley('firebird', 200), [768 - 144, 1152 - 101, 1152 - 144]);
  assert.deepEqual(volley('albatross', 200), [768 - 144, 1600 - 101, 1600 - 101]);
  assert.deepEqual(volley('albatrossEx', 200), [768 - 144, 1600 - 101, 1600 - 101]);
  assert.deepEqual(volley('seagull', 200), [768 - 144, 1152 - 101], '手動導引飛彈的爆風只扣一次');
});

test('追蹤飛彈：只追車頭左右鎖定範圍內的敵車；沒有目標就直飛到時間到爆炸', () => {
  // 火鳥左右各 100 度、信天翁 80 度；敵車放在發射方向偏 90 度的地方。
  const turned = (key, bearing) => {
    const { battle, own, dummy } = duel(key, 200);
    place(dummy, own.x + Math.cos(bearing * DEG1) * 200, own.y + Math.sin(bearing * DEG1) * 200, Math.PI);
    once(battle);
    for (let step = 0; step < 8; step++) battle.step();
    return battle.shots[0].angle / DEG1;
  };
  assert.ok(turned('firebird', 90) > 15);
  assert.equal(turned('albatross', 90), 0);
  assert.ok(turned('albatross', 65) > 15);
  assert.equal(turned('firebird', 110), 0);
  // 每 4 步最多轉 11 度（火鳥）、10 度（信天翁）。
  assert.ok(turned('firebird', 90) <= 33 + 1e-9);
  // 側偏 70 點的靶車：追得到。
  assert.ok(volley('firebird', 200, { side: 70 }).length > 0);

  // 直飛距離照原作：火鳥約 290、信天翁約 283、海鷗約 470（從車前 26 點出發）。
  for (const [key, reach, life] of [['firebird', 290, 60], ['albatross', 283, 60], ['seagull', 470, 100]]) {
    const { own, frames } = flight(key);
    assert.equal(frames.findIndex(shots => !shots.length), life - 2, `${key} 飛行時間`);
    assert.ok(Math.abs(travelled(own, frames[life - 3][0]) - 26 - reach) <= 8, `${key} 飛 ${travelled(own, frames[life - 3][0])}`);
  }
});

test('手動導引飛彈：不追敵車，跟著自己的車頭轉；發射者倒下後直飛', () => {
  const room = duel('seagull', 250, { side: 80 });
  once(room.battle);
  run(room.battle, 20);
  assert.equal(room.battle.shots[0].angle, 0, '旁邊有敵車也不轉');
  const steered = flight('seagull', 40, (step, { own }) => { own.angle = Math.PI / 2; });
  const angles = steered.frames.map(shots => shots[0].angle / DEG1);
  assert.ok(Math.abs(angles[0] - 4) < 1e-9 && Math.abs(angles[9] - 40) < 1e-9, '每步最多轉 4 度');
  assert.ok(Math.abs(angles[39] - 90) < 1e-9);
  const orphan = flight('seagull', 20, (step, { own }) => {
    own.angle = Math.PI / 2;
    if (step >= 5) Object.assign(own, { hp: 0, removed: true });
  });
  assert.equal(orphan.frames[19][0].angle, orphan.frames[5][0].angle);
  // 朝後裝的往後飛，跟著車頭轉時保持朝後。
  const back = duel('seagull', 250, { mount: 'rear' });
  back.battle.cars = [back.own];
  once(back.battle);
  back.own.angle = Math.PI / 2;
  run(back.battle, 40);
  assert.ok(angleGap(back.battle.shots[0].angle, -Math.PI / 2) < 1e-9);
});

test('多彈頭：母彈直飛約 180 點後分裂成追蹤飛彈，A、B 三發、戰車砲四發', () => {
  for (const [key, angles, reach] of [['clusterA', [-60, 0, 60], 200], ['clusterB', [-60, 0, 60], 251], ['clusterT', [-75, -25, 25, 75], 276]]) {
    const { own, frames } = flight(key);
    const split = frames.findIndex(shots => shots.length > 1);
    assert.equal(split, 36, key);
    const mother = frames[split - 1][0];
    const children = frames[split];
    assert.deepEqual(children.map(shot => Math.round((shot.angle - mother.angle) / DEG1)), angles, key);
    assert.ok(Math.abs(travelled(own, children[0]) - travelled(own, mother)) < 6, key);
    // 分裂後各自飛行，直到時間到爆炸。
    const last = frames[frames.findLastIndex(shots => shots.length)];
    assert.ok(Math.abs(Math.hypot(last[0].x - children[0].x, last[0].y - children[0].y) - reach) <= 12, `${key} 子彈頭飛 ${Math.hypot(last[0].x - children[0].x, last[0].y - children[0].y)}`);
  }
  assert.deepEqual(volley('clusterA', 250), [768 - 144, 1152 - 101, 1152 - 144]);
  assert.deepEqual(volley('clusterB', 250), [768 - 144, 1600 - 101, 1600 - 101]);
  assert.ok(volley('clusterT', 250).length >= 3);
  // 母彈直接撞到車：只有直擊 768，不分裂。
  const near = duel('clusterA', 80);
  once(near.battle);
  assert.deepEqual(damageLog(near.battle, near.dummy, 200), [768 - 144]);
  assert.equal(near.battle.shots.length, 0);
});

test('戈爾貢飛彈：拋物線落地後停 30 步，一次大爆炸再接 12 次排成三圈的爆炸', () => {
  const blasts = [];
  const seen = new Set();
  const { spawn, battle, frames } = flight('gorgon', 150, (step, { battle }) => {
    for (const effect of battle.effects) if (effect.kind === 'blast' && !seen.has(effect)) {
      seen.add(effect);
      blasts.push({ step, x: effect.x, y: effect.y, size: effect.size });
    }
  });
  const landed = frames.findIndex(shots => shots[0]?.form === 'fuse');
  assert.ok(landed >= 48 && landed <= 54, `第 ${landed} 步落地`);
  const spot = frames[landed][0];
  // 從砲口出發飛約 216 點。
  const muzzle = 13056 * battle.tuning.cars.buggy.hit.size * battle.tuning.cars.buggy.hit.scale / 256 / 65536;
  assert.ok(Math.abs(travelled(spawn, spot) - muzzle - 216) <= 10, `落在 ${travelled(spawn, spot) - muzzle}`);
  assert.equal(blasts.length, 13);
  assert.equal(blasts[0].step - blasts[1].step, -4);
  assert.deepEqual(blasts.map(blast => Math.round(Math.hypot(blast.x - spot.x, blast.y - spot.y))), [0, 100, 100, 100, 100, 150, 150, 150, 150, 200, 200, 200, 200]);
  assert.ok(blasts[0].size > blasts[1].size);
  // 特效在下一步的回呼裡才看得到，所以扣掉 1。
  assert.deepEqual([blasts[0].step - 1 - landed, blasts[12].step - blasts[0].step], [30, 12 * 4]);
  assert.equal(battle.shots.length, 0);
  assert.equal(frames.at(-1).length, 0);

  // 打中車：直擊 768 之後在原地照樣大爆炸（3 級，5376）。
  const log = volley('gorgon', 200);
  assert.equal(log[0], 768 - 144);
  assert.equal(log[1], 5376 - 101);
});

test('降落傘炸彈：升空放出 4 顆往外飄再落下；再按一次引爆一顆，引爆完之前不能再射', () => {
  const room = duel('parachute', 900);
  room.battle.cars = [room.own];
  const { battle, own } = room;
  once(battle);
  run(battle, 35);
  const bombs = () => battle.shots.filter(shot => shot.form === 'chute');
  assert.equal(bombs().length, 4);
  assert.equal(own.guns[1].ammo, 9);
  assert.equal(own.guns[1].followUp, 'detonate');
  assert.match(battleHUDFor(own), /再按引爆/);
  once(battle);
  assert.equal(bombs().length, 3, '一次炸一顆');
  assert.equal(own.guns[1].ammo, 9, '沒有再射一發');
  let steps = 0;
  const apex = bombs().map(shot => ({ shot, x: shot.x, y: shot.y }));
  while (bombs().length && steps++ < 200) battle.step();
  assert.ok(steps > 40 && steps < 110, `${steps} 步落地`);
  // 往外飄約 95 點（放出後已經飄了幾步）。
  for (const { shot, x, y } of apex) assert.ok(Math.hypot(shot.x - x, shot.y - y) > 60);
  once(battle);
  assert.equal(own.guns[1].ammo, 8, '都落地後才能再射');

  // 落在靶車上扣兩次（2080 − 裝甲）。
  assert.deepEqual(volley('parachute', 210, { side: 67 }), [2080 - 101, 2080 - 101]);
});

test('神鳥飛彈：4 顆子彈頭繞著頂點轉，再按一次依序俯衝，每顆 3584', () => {
  const room = duel('godbird', 136);
  const { battle, own, dummy } = room;
  once(battle);
  assert.deepEqual(damageLog(battle, dummy, 300), [], '沒再按就一直繞');
  const birds = () => battle.shots.filter(shot => shot.form === 'bird');
  assert.equal(birds().length, 4);
  assert.equal(own.guns[1].followUp, 'dive');
  assert.match(battleHUDFor(own), /再按俯衝/);
  const centre = { x: birds()[0].apexX, y: birds()[0].apexY };
  const radius = () => birds().map(shot => Math.round(Math.hypot(shot.x - centre.x, shot.y - centre.y)));
  assert.deepEqual(radius(), [80, 80, 80, 80]);
  const before = Math.atan2(birds()[0].y - centre.y, birds()[0].x - centre.x);
  run(battle, 60);
  assert.ok(Math.abs(angleGap(Math.atan2(birds()[0].y - centre.y, birds()[0].x - centre.x), before) - 60 * DEG1) < 1e-6);
  once(battle);
  assert.deepEqual(birds().map(shot => shot.wait), [0, 12, 24, 36].map((wait, order) => order ? wait - 1 : 0));
  assert.equal(own.guns[1].ammo, 9);
  assert.deepEqual(damageLog(battle, dummy, 150), Array(4).fill(3584 - 101));
  assert.equal(battle.shots.length, 0);

  // 發射者被打爆：自己俯衝。
  const orphan = duel('godbird', 136);
  once(orphan.battle);
  run(orphan.battle, 80);
  Object.assign(orphan.own, { hp: 0, removed: true });
  assert.ok(damageLog(orphan.battle, orphan.dummy, 100).length > 0);

  // 自動發射：敵人進到俯衝範圍才俯衝，太遠就繼續繞。
  for (const [gap, dives] of [[136, true], [700, false]]) {
    const auto = duel('godbird', gap);
    auto.own.guns[1].auto = true;
    auto.battle.setInput('host', idle);
    run(auto.battle, 80);
    assert.equal(auto.battle.shots.some(shot => shot.form === 'bird' && shot.wait !== null) || auto.dummy.hp < auto.dummy.maxHp, dives, `距離 ${gap}`);
  }
});

test('電腦對手：戈爾貢飛彈只有原本那一發，其他武器照舊不限彈藥', () => {
  const { battle } = duel('vulcan', 200);
  const guns = battle.enemy('bus', undefined, undefined, 'floor').guns.filter(Boolean);
  assert.deepEqual(Object.fromEntries(guns.filter(gun => ['gorgon', 'albatross', 'firebird'].includes(gun.key)).map(gun => [gun.key, gun.ammo])),
    { albatross: null, gorgon: 1, firebird: null });
});

test('追蹤飛彈與多彈頭用原作圖；空中放出的子彈有自己的圖，主砲的砲身疊在車上', async () => {
  const { SPRITES } = await import('../game/sprites/index.mjs');
  for (const key of ['firebird', 'seagull', 'albatross', 'albatrossEx', 'clusterA', 'clusterB', 'clusterT', 'gorgon', 'parachute', 'godbird']) {
    assert.ok(SPRITES[key + 'Shot'], key);
  }
  assert.ok(SPRITES.parachuteDrop && SPRITES.godbirdDrop);
  for (const [key, colors] of [['albatrossEx', 1], ['clusterA', 1], ['clusterB', 1], ['gorgon', 1], ['parachute', 1], ['clusterT', 6], ['godbird', 6]]) {
    assert.equal(SPRITES[key]?.colors, colors, key);
  }
  const { paintArena } = await import('../game/paint.mjs');
  const { battle } = duel('godbird', 300);
  once(battle);
  run(battle, 40);
  await drawing(async ({ canvas, drawn }) => {
    paintArena(canvas, battle.view(), 'host', 'whole', battle.tuning);
    assert.equal(drawn.filter(item => item.file === 'godbirdDrop.png').length, 4);
  });
});


// ── 放置型、黑洞與火焰 ──

const onField = (battle, key) => battle.view().hazards.filter(item => !key || item.key === key);
const press2 = { ...idle, press: 1 << 1 };
// 從第 1 槽放出一件，靶車在很遠的地方；等 settle 步讓它落地。
function dropped(key, { settle = 60, ...options } = {}) {
  const room = duel(key, 900, options);
  once(room.battle);
  run(room.battle, settle);
  return room;
}

const blasts = battle => battle.effects.filter(effect => effect.kind === 'blast');
const withGun = (own, slot, key, mount = 'front') => { own.guns[slot] = { id: 900 + slot, key, level: 1, mount, ammo: 40, cd: 0, auto: false }; };
const tap = (battle, slot) => { battle.setInput('host', { ...idle, press: 1 << slot }); battle.step(); };
const sum = log => log.reduce((total, amount) => total + amount, 0);
// 把靶車停在放置物上，回傳每一次扣血。
function standOn(battle, car, item, steps = 80) {
  place(car, item.x, item.y, Math.PI);
  return damageLog(battle, car, steps);
}

test('地雷：停在車前約 80 點一直等著，任何車（含自己）碰到就爆、扣三次', () => {
  const { battle, dummy, spawn } = dropped('mine', { settle: 1800 });
  const [mine] = onField(battle, 'mine');
  assert.ok(mine.x - spawn.x > 65 && mine.x - spawn.x < 95, `停在 ${mine.x - spawn.x}`);
  const log = standOn(battle, dummy, mine);
  assert.deepEqual(log, Array(3).fill(1600 - dummy.armor.rear));
  assert.equal(onField(battle).length, 0);
  const mineAgain = dropped('mine');
  const [second] = onField(mineAgain.battle);
  place(mineAgain.own, second.x, second.y, 0);
  run(mineAgain.battle, 40);
  assert.ok(lostOf(mineAgain.own) > 0, '自己也會被炸');
});

test('地雷：每一格場上最多 3 顆；子彈打得掉，火燒不爆（定時炸彈會）', () => {
  const room = duel('mine', 900);
  for (let i = 0; i < 5; i++) { tap(room.battle, 1); run(room.battle, 80); }
  assert.equal(onField(room.battle, 'mine').length, 3);
  assert.equal(room.own.guns[1].ammo, WEAPONS.mine.ammo - 3);
  const [first] = onField(room.battle);
  probe(room.battle, room.dummy, first);
  run(room.battle, 3);
  assert.ok(onField(room.battle).length < 3);

  for (const [key, left] of [['mine', 1], ['timeBomb', 0]]) {
    const { battle, own } = dropped(key);
    withGun(own, 2, 'fireGun');
    tap(battle, 2);
    run(battle, 20);
    assert.equal(onField(battle, key).length, left, key);
  }
});

test('定時炸彈：落地約 5 秒後爆炸扣一次；車壓著沒事，被打中提早爆', () => {
  const timed = dropped('timeBomb');
  const [bomb] = onField(timed.battle);
  assert.deepEqual(standOn(timed.battle, timed.dummy, bomb, 200), []);
  assert.equal(onField(timed.battle).length, 1);
  run(timed.battle, 40);
  assert.equal(onField(timed.battle).length, 1);
  assert.deepEqual(damageLog(timed.battle, timed.dummy, 40), [1600 - timed.dummy.armor.rear]);
  assert.equal(onField(timed.battle).length, 0);

  const hit = dropped('timeBomb');
  probe(hit.battle, hit.dummy, onField(hit.battle)[0]);
  run(hit.battle, 3);
  assert.equal(onField(hit.battle).length, 0);
  assert.equal(blasts(hit.battle).length, 1);
});

test('遙控炸彈：一直留著、場上只有一顆，再按一次引爆扣兩次', () => {
  const { battle, own, dummy } = dropped('remoteBomb', { settle: 1800 });
  assert.equal(battle.view().cars.find(car => car.id === 'host').guns[1].followUp, 'detonate');
  const [bomb] = onField(battle);
  assert.deepEqual(standOn(battle, dummy, bomb, 30), [], '車壓著不會爆');
  assert.equal(own.guns[1].ammo, WEAPONS.remoteBomb.ammo - 1);
  battle.setInput('host', press2);
  assert.deepEqual(damageLog(battle, dummy, 60), Array(2).fill(2080 - dummy.armor.rear));
  assert.equal(onField(battle).length, 0);
  assert.equal(own.guns[1].ammo, WEAPONS.remoteBomb.ammo - 1, '引爆那一下不會順便再放一顆');
});

test('遙控炸彈：主人離場或是電腦車時，敵車進到爆炸範圍就自己爆', () => {
  for (const leave of [(battle) => battle.remove('host'), (battle, own) => { Object.assign(own, { team: 1, role: 'dummy' }); }]) {
    const { battle, own, dummy } = dropped('remoteBomb');
    const [bomb] = onField(battle);
    leave(battle, own, dummy);
    run(battle, 60);
    assert.equal(onField(battle).length, 1, '沒有敵車在旁邊');
    place(dummy, bomb.x + 40, bomb.y, Math.PI);
    run(battle, 3);
    assert.equal(onField(battle).length, 0);
  }
});

test('移動地雷：落地 1 秒後隨機亂走，約 12 秒自爆', () => {
  const { battle } = dropped('moveMine', { settle: 40 });
  const [start] = onField(battle);
  run(battle, 30);
  assert.deepEqual([onField(battle)[0].x, onField(battle)[0].y], [start.x, start.y]);
  run(battle, 60);
  const [moved] = onField(battle);
  assert.ok(Math.hypot(moved.x - start.x, moved.y - start.y) > 30);
  run(battle, 570);
  assert.equal(onField(battle).length, 1);
  run(battle, 40);
  assert.equal(onField(battle).length, 0);
});

test('追蹤地雷：敵車進到 130 點內才爬過去，爬到就爆；沒人理它約 12 秒自爆', () => {
  const { battle, dummy } = dropped('homingMine');
  const [start] = onField(battle);
  place(dummy, start.x + 220, start.y, Math.PI);
  run(battle, 60);
  assert.equal(onField(battle)[0].x, start.x, '太遠不動');
  place(dummy, start.x + 120, start.y, Math.PI);
  run(battle, 30);
  assert.ok(onField(battle)[0].x > start.x + 20);
  const log = damageLog(battle, dummy, 200);
  assert.equal(log.length, 3);
  assert.equal(onField(battle).length, 0);

  const idleRoom = dropped('homingMine', { settle: 700 });
  assert.equal(onField(idleRoom.battle).length, 1);
  run(idleRoom.battle, 30);
  assert.equal(onField(idleRoom.battle).length, 0);
});

test('1 磅炸彈：飛行中碰到車扣一次直擊，之後照樣到時間爆炸', () => {
  const { battle, dummy } = duel('bomb1lb', 80);
  once(battle);
  const log = damageLog(battle, dummy, 28);
  assert.deepEqual(log, [256 - dummy.armor.rear]);
  assert.equal(onField(battle).length, 1);
  assert.deepEqual(damageLog(battle, dummy, 60), [1600 - dummy.armor.rear]);
  assert.equal(onField(battle).length, 0);
});

test('火焰炸彈：飛半秒落地燒起一團火，持續約 1.2 秒，火上的車持續扣血', () => {
  const { battle, own } = duel('flameBomb', 900);
  once(battle);
  run(battle, 20);
  assert.equal(onField(battle)[0].form, 'firebomb');
  run(battle, 15);
  const [fire] = onField(battle);
  assert.equal(fire.form, 'fire');
  assert.ok(fire.x - own.x > 80 && fire.x - own.x < 120);
  run(battle, 60);
  assert.equal(onField(battle).length, 1);
  run(battle, 15);
  assert.equal(onField(battle).length, 0);

  const burning = duel('flameBomb', 100);
  once(burning.battle);
  const log = damageLog(burning.battle, burning.dummy, 700);
  assert.deepEqual([...new Set(log)], [32]);
  assert.ok(sum(log) >= 240 * 32);
});

test('燃燒：每秒 1920、不看裝甲、燒一次的總量是攻擊值 × 32，重複被燒只重設時間', () => {
  for (const [key, total] of [['fireGun', 4800], ['napalm', 5760], ['flameBomb', 7680]]) {
    const { battle, own, dummy } = duel(key, 300);
    dummy.armor = { front: 9999, rear: 9999 };
    battle.strike(dummy, battle.tuning.weapons[key], 'front', own);
    assert.equal(sum(damageLog(battle, dummy, 400)), total, key);
  }
  const { battle, own, dummy } = duel('fireGun', 300);
  const spec = battle.tuning.weapons.fireGun;
  battle.strike(dummy, spec, 'front', own);
  run(battle, spec.hitStop);
  assert.equal(lostOf(dummy), 0, '停頓中不扣');
  run(battle, 60);
  assert.equal(lostOf(dummy), 1920);
  battle.strike(dummy, spec, 'front', own);
  run(battle, 400);
  assert.equal(lostOf(dummy), 1920 + 4800, '重新燒滿 150 步，不是疊加');
});

test('火焰槍：一發噴約 66 步、跟著車頭轉，按住接著噴下一發', () => {
  const { battle, own } = duel('fireGun', 900);
  once(battle);
  own.angle = Math.PI / 2;
  battle.step();
  assert.ok(Math.abs(angleGap(onField(battle)[0].angle, Math.PI / 2)) < 1e-9);
  run(battle, 60);
  assert.equal(onField(battle).length, 1, '點一下也噴完整的一發');
  run(battle, 10);
  assert.equal(onField(battle).length, 0);
  assert.equal(own.guns[1].ammo, WEAPONS.fireGun.ammo - 1);
  hold(battle, 150);
  assert.equal(own.guns[1].ammo, WEAPONS.fireGun.ammo - 4);

  const near = duel('fireGun', 100);
  once(near.battle);
  const log = damageLog(near.battle, near.dummy, 500);
  assert.ok(sum(log) >= 4800);
  assert.equal(lostOf(near.own), 0, '燒不到自己');
  const far = duel('fireGun', 180);
  once(far.battle);
  assert.deepEqual(damageLog(far.battle, far.dummy, 100), []);
});

test('汽油彈砲：往前鋪 6 團火，每團持續 24 步', () => {
  const { battle, own } = duel('napalm', 900);
  once(battle);
  const seen = new Map();
  for (let step = 0; step < 100; step++) {
    battle.step();
    for (const item of onField(battle).filter(item => item.form === 'fire')) {
      const entry = seen.get(item.id) ?? { x: item.x - own.x, steps: 0 };
      entry.steps++;
      seen.set(item.id, entry);
    }
  }
  assert.equal(seen.size, 6);
  const patches = [...seen.values()];
  assert.ok(patches.every(patch => patch.steps === 24), patches.map(patch => patch.steps).join());
  assert.deepEqual(patches.map(patch => Math.round(patch.x - patches[0].x)), [0, 25, 50, 75, 100, 125]);
  assert.equal(onField(battle).length, 0);
});

test('機油：油漬一直留著，開車壓到會打滑；氣墊車沒事，履帶車壓掉不打滑', () => {
  const drive = (kind, turn) => {
    const { battle, own, dummy } = dropped('oil', { settle: 1800, kind });
    const [oil] = onField(battle, 'oil');
    assert.ok(oil, kind);
    place(dummy, oil.x + 400, oil.y + 300, 0);
    place(own, oil.x - 50, oil.y, 0, 600);
    battle.setInput('host', { ...idle, throttle: 1, turn });
    run(battle, 30);
    return { battle, own };
  };
  const slid = drive('buggy', 0);
  assert.equal(onField(slid.battle).length, 0);
  assert.ok(slid.own.oil);
  assert.ok(Math.abs(slid.own.angle) > .05, '沒打方向也會晃');
  run(slid.battle, 200);
  assert.equal(slid.own.oil, null);

  const floating = drive('hover', 0);
  assert.equal(onField(floating.battle).length, 1);
  assert.equal(floating.own.oil, null);
  const tank = drive('mbt', 0);
  assert.equal(onField(tank.battle).length, 0);
  assert.equal(tank.own.oil, null);
});

test('機油：打方向時轉得比平常快很多；火燒得掉，子彈不行', () => {
  const turned = oil => {
    const { battle, own, spawn } = duel('oil', 900);
    place(own, spawn.x, spawn.y, 0, 600);
    if (oil) battle.oil(own, battle.tuning.weapons.oil);
    battle.setInput('host', { ...idle, throttle: 1, turn: 1 });
    run(battle, 12);
    return own.angle;
  };
  assert.ok(turned(true) > turned(false) + 1);

  const { battle, own, dummy } = dropped('oil');
  probe(battle, dummy, onField(battle)[0]);
  run(battle, 3);
  assert.equal(onField(battle).length, 1);
  withGun(own, 2, 'fireGun');
  tap(battle, 2);
  run(battle, 5);
  assert.equal(onField(battle, 'oil').length, 0);
});

test('煙幕：留約 4 秒後散掉；高爆彈和飛彈進到裡面就爆，機砲子彈穿得過', () => {
  const { battle } = dropped('smoke', { settle: 240 });
  assert.equal(Math.round(onField(battle)[0].radius), 34);
  run(battle, 15);
  assert.equal(onField(battle).length, 1);
  run(battle, 10);
  assert.equal(onField(battle).length, 0);

  for (const [key, stopped] of [['he105', true], ['firebird', true], ['vulcan', false]]) {
    const room = dropped('smoke', { settle: 20 });
    const [smoke] = onField(room.battle);
    withGun(room.own, 2, key);
    tap(room.battle, 2);
    run(room.battle, 12);
    assert.equal(room.battle.shots.length === 0, stopped, key);
    if (stopped) assert.ok(blasts(room.battle).some(effect => effect.x < smoke.x + 40), key);
  }
});

test('反應彈：吸收打到它的攻擊，吸滿了像戈爾貢那樣連炸 13 次', () => {
  const { battle, dummy } = dropped('reactionBomb', { settle: 1800 });
  const [bomb] = onField(battle);
  probe(battle, dummy, bomb, 36000);
  run(battle, 30);
  assert.equal(onField(battle).length, 1);
  probe(battle, dummy, bomb, 2000);
  const seen = new Set();
  for (let step = 0; step < 120; step++) {
    battle.step();
    for (const effect of blasts(battle)) seen.add(effect);
  }
  assert.equal(onField(battle).length, 0);
  assert.equal([...seen].filter(effect => effect.level === 'huge').length, 13);
});

test('黑洞：落地展開、持續 8 秒、縮掉；吸引半徑 420，傷害打得到自己人與敵人', () => {
  const { battle, own, dummy } = duel('blackhole', 900);
  once(battle);
  const sizes = [];
  for (let step = 1; step <= 700; step++) {
    battle.step();
    const [hole] = onField(battle).filter(item => item.form === 'hole');
    if (hole) sizes.push(hole.radius);
  }
  assert.equal(Math.max(...sizes), 420);
  assert.equal(sizes.filter(radius => radius === 420).length, 481);
  assert.ok(sizes.length > 560 && sizes.length < 600, String(sizes.length));
  assert.ok(Math.hypot(own.x - dummy.x, own.y - dummy.y) < 900);

  const caught = duel('blackhole', 205);
  once(caught.battle);
  const log = damageLog(caught.battle, caught.dummy, 300);
  assert.ok(log.filter(amount => amount === 304 - caught.dummy.armor.rear || amount === 304 - caught.dummy.armor.front).length > 30);
});

test('黑洞：越輕的車吸得越快', () => {
  const pulled = weight => {
    const { battle, dummy } = duel('blackhole', 900);
    once(battle);
    run(battle, 160);
    const [hole] = onField(battle);
    place(dummy, hole.x + 300, hole.y, Math.PI);
    dummy.rule = 'floor';
    dummy.weight = weight;
    battle.step();
    return hole.x + 300 - dummy.x;
  };
  assert.ok(pulled(220) > 2);
  assert.ok(Math.abs(pulled(220) / pulled(440) - 2) < .01);
});

test('黑洞：同時展開第二個時兩個一起消失', () => {
  const { battle, own } = duel('blackhole', 900);
  withGun(own, 2, 'blackhole', 'main');
  once(battle);
  run(battle, 100);
  tap(battle, 2);
  run(battle, 90);
  assert.equal(onField(battle).filter(item => item.form === 'hole').length, 2);
  run(battle, 40);
  assert.equal(onField(battle).length, 0);
});

test('降落傘炸彈：在空中被打中就爆，其他幾顆照樣飄', () => {
  const { battle, dummy } = duel('parachute', 900);
  once(battle);
  run(battle, 60);
  const chutes = () => battle.shots.filter(shot => shot.form === 'chute');
  assert.equal(chutes().length, 4);
  probe(battle, dummy, chutes()[0]);
  battle.step();
  assert.equal(chutes().length, 3);
  assert.equal(blasts(battle).length, 1);
});

test('自動發射的放置型：敵車靠近掛載的那一邊才放', () => {
  for (const [mount, side] of [['front', 1], ['rear', -1]]) {
    const { battle, own, dummy, spawn } = duel('mine', 900, { mount });
    own.guns[1].auto = true;
    run(battle, 150);
    assert.equal(onField(battle).length, 0, '沒有敵車靠近');
    place(dummy, spawn.x - side * 150, spawn.y, 0);
    run(battle, 5);
    assert.equal(onField(battle).length, 0, '敵車在另一邊');
    place(dummy, spawn.x + side * 150, spawn.y, 0);
    run(battle, 5);
    assert.equal(onField(battle).length, 1, mount);
  }
});

test('放置型、黑洞與火焰：原作圖都有，畫得出來', async () => {
  const { paintArena } = await import('../game/paint.mjs');
  for (const key of ['bomb1lb', 'flameBomb', 'timeBomb', 'mine', 'moveMine', 'reactionBomb', 'oil', 'smoke', 'fireGun', 'napalm', 'remoteBomb', 'homingMine', 'blackhole']) {
    const { battle } = duel(key, 900);
    once(battle);
    run(battle, key === 'blackhole' ? 150 : 40);
    await drawing(async ({ canvas }) => assert.doesNotThrow(() => paintArena(canvas, battle.view(), 'host', 'whole', battle.tuning), key));
  }
});

// ── 護盾與特殊裝置 ──
const device = (key, id = 950) => ({ id, key, level: 1, mount: 'special', cd: 0, auto: false });
// 槽 1 放特殊裝備的練習場；之後用 held(battle, n) 按住它 n 步。
const gadget = (key, options) => {
  const room = armed(key, { open: true, ...options });
  room.own.guns[1] = device(key, 900);
  return room;
};
const held = (battle, steps = 1, press = false) => {
  for (let step = 0; step < steps; step++) {
    battle.setInput('host', { ...idle, fire: 1 << 1, press: press && !step ? 1 << 1 : 0 });
    battle.step();
  }
};
const released = (battle, steps = 1) => {
  battle.setInput('host', idle);
  run(battle, steps);
};
// 靶車的按鍵每一步被電腦蓋掉；讓它一直按著槽 1 的裝置。
const holding = (battle, car, key) => {
  car.guns[1] = device(key);
  const think = battle.think.bind(battle);
  battle.think = (subject, players) => {
    think(subject, players);
    if (subject === car) car.input.fire = 1 << 1;
  };
  run(battle, 1);
  assert.equal(car.guns[1].active, true, key);
};

test('攻擊種類照原作：實彈、光學、打擊分開，火焰與爆炸看攻擊本身', () => {
  const { weapons } = defaultTuning();
  const kinds = Object.keys(weapons).filter(key => WEAPONS[key].type !== 'special')
    .reduce((groups, key) => ({ ...groups, [WEAPONS[key].attack ?? 'shell']: [...groups[WEAPONS[key].attack ?? 'shell'] ?? [], key] }), {});
  assert.deepEqual(kinds.beam.sort(), ['changeLaser', 'laserBlade', 'laserSpear', 'laserVulcan', 'neutron', 'particleGun', 'plasma', 'triLaser', 'waveLarge', 'waveMid', 'waveSmall', 'waveT']);
  assert.deepEqual(kinds.strike, ['pilebunker']);
  for (const key of ['vulcan', 'buzzsaw', 'bomb1lb', 'ap88', 'he125', 'firebird', 'godbird']) assert.ok(kinds.shell.includes(key), key);
  assert.equal(attackKindOf({ ...weapons.fireGun, key: 'fireGun' }), 'fire');
  assert.equal(attackKindOf({ ...defaultTuning().blasts.small, blasting: true }), 'blast');
});

test('三種護盾對五類攻擊的結果照原作', () => {
  const { weapons, blasts: levels } = defaultTuning();
  const attacks = {
    shell: { ...weapons.vulcan, key: 'vulcan' },
    beam: { ...weapons.laserVulcan, key: 'laserVulcan' },
    blast: { ...levels.small, blasting: true },
    fire: { ...weapons.fireGun, key: 'fireGun' },
    strike: { ...weapons.pilebunker, key: 'pilebunker' },
  };
  const expected = {
    shield: { shell: 'block', beam: 'block', blast: 'block', fire: 'block', strike: 'block' },
    energyShield: { shell: 'hurt', beam: 'absorb', blast: 'hurt', fire: 'hurt', strike: 'hurt' },
    reflectShield: { shell: 'reflect', beam: 'reflect', blast: 'block', fire: 'hurt', strike: 'hurt' },
  };
  for (const [key, row] of Object.entries(expected)) {
    for (const [kind, outcome] of Object.entries(row)) {
      const { battle, own, spawn } = gadget(key);
      own.guns[1].active = true;
      own.battery = 20000;
      const attack = { ...attacks[kind], x: spawn.x + 30, y: spawn.y };
      const power = attack.burn || attack.damage;
      const result = battle.strike(own, attack, 'front', attack);
      const label = key + ' × ' + kind;
      assert.equal(result, outcome === 'reflect' ? 'reflect' : outcome === 'hurt' ? 'hurt' : true, label);
      assert.equal(lostOf(own), outcome === 'hurt' && !attack.burn ? attack.damage - own.armor.front : 0, label);
      assert.equal(own.burn, outcome === 'hurt' ? attack.burn ?? 0 : 0, label);
      const charge = { block: -power, absorb: attack.damage - own.armor.front, hurt: 0, reflect: 0 }[outcome];
      assert.equal(own.battery, 20000 + charge, label);
      // 擋下、彈回、吸收的照樣停頓與無敵；彈回與吸收的不擊退。
      assert.equal(own.hitStop, attack.hitStop, label);
      assert.equal(own.pending.invuln, attack.invuln, label);
      assert.equal(own.pending.knockSteps, ['reflect', 'absorb'].includes(outcome) ? 0 : attack.knockSteps, label);
    }
  }
});

test('護盾閃光期間再擋不另外扣電；反射護盾擋爆炸每次都扣；兩種都開時照原作順序', () => {
  const { battle, own, spawn } = gadget('shield');
  own.guns[2] = device('reflectShield', 951);
  const strike = attack => {
    own.hitStop = 0;
    const before = own.battery;
    const result = battle.strike(own, { x: spawn.x + 30, y: spawn.y, ...attack }, 'front', { x: spawn.x + 30, y: spawn.y });
    return [result, before - own.battery];
  };
  const { weapons, blasts: levels } = battle.tuning;
  const shell = { ...weapons.vulcan, key: 'vulcan' };
  const blast = { ...levels.small, blasting: true };
  own.battery = 30000;
  own.guns[1].active = true;
  assert.deepEqual(strike(blast), [true, 1152]);
  assert.equal(own.flash, 7);
  assert.deepEqual(strike(shell), [true, 0], '閃光中');
  own.flash = 0;
  assert.deepEqual(strike(shell), [true, 896]);
  own.guns[2].active = true;
  assert.deepEqual(strike(shell), ['reflect', 0], '反射排在護盾前面');
  assert.deepEqual(strike(blast), [true, 1152], '護盾閃光中換反射護盾扣');
  own.guns[1].active = false;
  assert.deepEqual(strike(blast), [true, 1152]);
  assert.deepEqual(strike(blast), [true, 1152]);
  // 電不夠付攻擊力時扣到 0。
  own.battery = 100;
  assert.deepEqual(strike(blast), [true, 100]);
});

test('反射護盾：子彈彈回去打到射手自己，靶車沒事', () => {
  const { battle, own, dummy } = duel('vulcan', 100);
  holding(battle, dummy, 'reflectShield');
  once(battle);
  run(battle, 30);
  assert.equal(lostOf(dummy), 0);
  assert.equal(lostOf(own), 896 - own.armor.front);
});

test('反射護盾：貫穿光束彈回去，換位雷射彈回來不會跟自己換位', () => {
  const wave = duel('waveSmall', 150);
  holding(wave.battle, wave.dummy, 'reflectShield');
  once(wave.battle);
  run(wave.battle, 60);
  assert.equal(lostOf(wave.dummy), 0);
  assert.ok(lostOf(wave.own) > 0);

  const swap = duel('changeLaser', 120);
  holding(swap.battle, swap.dummy, 'reflectShield');
  const before = [swap.own.x, swap.dummy.x];
  once(swap.battle);
  run(swap.battle, 90);
  assert.deepEqual([swap.own.x, swap.dummy.x], before);
});

test('護盾擋下電漿火球不會減速；能量護盾吸成電力也不會', () => {
  for (const key of ['shield', 'energyShield']) {
    const { battle, dummy } = duel('plasma', 100);
    holding(battle, dummy, key);
    dummy.battery = 20000;
    once(battle);
    run(battle, 30);
    assert.equal(dummy.slow, 0, key);
    assert.equal(lostOf(dummy), 0, key);
    assert.ok(key === 'shield' ? dummy.battery < 20000 : dummy.battery > 20000 + 2000, key);
  }
});

test('按住類裝置：每步扣電（充電照常），放開要等 25 步（發熱 35 步）才能再開', () => {
  for (const [key, drain, wait] of [['shield', 32, 25], ['energyShield', 24, 25], ['reflectShield', 48, 25], ['heat', 80, 35]]) {
    const { battle, own } = gadget(key);
    held(battle, 10);
    assert.equal(own.guns[1].active, true, key);
    assert.equal(own.battery, 8192 + 10 * (24 - drain), key);
    released(battle);
    assert.equal(own.guns[1].active, false, key);
    assert.equal(own.guns[1].cd, wait, key);
    held(battle, wait - 1);
    assert.equal(own.guns[1].active, false, key);
    held(battle);
    assert.equal(own.guns[1].active, true, key);
  }
  // 隱形耗得比充得少，停著開不會掉電。
  const { battle, own } = gadget('stealth');
  held(battle, 10);
  assert.equal(own.battery, 8192 + 10 * (24 - 16));
});

test('電池用完裝置自動關閉，60 步後還按著就再開', () => {
  const { battle, own } = gadget('shield');
  own.battery = 100;
  held(battle);
  assert.equal(own.guns[1].active, true);
  let steps = 0;
  while (own.guns[1].active && steps++ < 50) held(battle);
  assert.equal(own.battery, 0);
  assert.equal(own.guns[1].cd, 60);
  held(battle, 59);
  assert.equal(own.guns[1].active, false);
  held(battle);
  assert.equal(own.guns[1].active, true);
});

test('停頓中裝置維持開著、不扣電；倒下就全部關掉', () => {
  const { battle, own } = gadget('reflectShield');
  held(battle, 3);
  own.hitStop = 5;
  const before = own.battery;
  held(battle, 5);
  assert.equal(own.battery, before);
  assert.equal(own.guns[1].active, true);
  battle.type = 'normal';
  own.hp = 0;
  held(battle);
  assert.equal(own.guns[1].active, false);
});

test('旋轉裝置：按住時車頭每步轉 15 度，放開馬上能再開', () => {
  for (const [key, way] of [['spinLeft', -1], ['spinRight', 1]]) {
    const { battle, own } = gadget(key);
    held(battle, 4);
    assert.ok(angleGap(own.angle, way * 60 * Math.PI / 180) < 1e-9, key);
    released(battle);
    assert.equal(own.guns[1].cd, 0);
    held(battle);
    assert.equal(own.guns[1].active, true);
  }
});

test('衝刺：按一下速度跳到 5632、8 步後降回基準速度；按住不會連發，電不夠沒反應', () => {
  const { battle, own, spawn } = gadget('dash');
  held(battle, 1, true);
  assert.equal(own.speed, 5632);
  assert.equal(own.battery, 8192 + 24 - 6144);
  const from = own.x;
  held(battle, 7);
  assert.ok(own.x - from > 7 * 20);
  assert.ok(own.speed > own.refSpeed);
  held(battle);
  assert.equal(own.speed, own.refSpeed);
  held(battle, 20);
  assert.ok(own.speed < own.refSpeed, '按住不會再衝');
  const poor = gadget('dash');
  poor.own.battery = 6000;
  held(poor.battle, 1, true);
  assert.equal(poor.own.speed, 0);
  assert.ok(spawn);
});

test('衝刺撞不穿薄牆', () => {
  const { battle, own, spawn } = gadget('dash');
  battle.blocked = x => x > spawn.x + 100 && x < spawn.x + 110;
  held(battle, 1, true);
  run(battle, 20);
  assert.ok(own.x <= spawn.x + 100, String(own.x - spawn.x));
});

test('喇叭：新按下出一聲，不耗電', () => {
  const { battle, own } = gadget('horn');
  const horns = () => battle.effects.filter(effect => effect.kind === 'horn');
  held(battle, 1, true);
  held(battle, 3);
  assert.equal(horns().length, 1);
  assert.equal(own.battery, 8192 + 4 * 24);
  held(battle, 1, true);
  assert.equal(new Set(horns().map(effect => effect.id)).size, 2);
});

test('喇叭：站著的雙方駕駛停下做動作，按住不延長，動作結束才能走路與開火', () => {
  const session = start(2, { weapons: { horn: { gestureSteps: 6 } } });
  const battle = fight(session);
  const [car, mate, enemy] = battle.cars;
  for (const unit of battle.cars) unit.guns.fill(null);
  car.guns[0] = device('horn');
  mate.pistol = true;
  const walker = battle.disembark(mate);
  const foe = battle.disembark(enemy);
  const position = driver => [driver.x, driver.y];
  const startPositions = [walker, foe].map(position);
  session.dispatch('guest-1', { ...neutralInput, throttle: 1, aim: 0, fire: 1 });
  session.dispatch('host', { ...neutralInput, fire: 1, press: 1 });
  frames(session, 6);
  const view = () => session.view('guest-1');
  assert.deepEqual([walker, foe].map(position), startPositions);
  assert.ok(view().battle.drivers.every(driver => driver.gesturing));
  assert.match(battleHUD(view(), DEFAULT_KEYS.keys.slots), /喇叭/);
  assert.equal(ownShots(view()).length, 0);
  frames(session, 1);
  assert.ok(walker.x > startPositions[0][0]);
  assert.ok(view().battle.drivers.every(driver => !driver.gesturing));
  assert.ok(ownShots(view()).some(shot => shot.key === 'pistol'));
});

test('隱形車不被追蹤飛彈與砲塔找到', () => {
  for (const cloaked of [false, true]) {
    const missile = duel('firebird', 220, { side: 80 });
    if (cloaked) holding(missile.battle, missile.dummy, 'stealth');
    once(missile.battle);
    run(missile.battle, 12);
    assert.equal(angleGap(missile.battle.shots[0].angle, 0) < 1e-9, cloaked, '火鳥飛彈');

    const turret = duel('apt120', 220, { side: 120, kind: 'mbt' });
    if (cloaked) holding(turret.battle, turret.dummy, 'stealth');
    turret.own.turret = 0;
    run(turret.battle, 10);
    assert.equal(Math.abs(turret.own.turret) < 1e-9, cloaked, '砲塔');
  }
});

test('隱形車不被追蹤地雷與電腦敵人找到', () => {
  for (const cloaked of [false, true]) {
    const room = duel('homingMine', 900);
    const { battle, dummy, spawn } = room;
    if (cloaked) holding(battle, dummy, 'stealth');
    once(battle);
    run(battle, 60);
    const [mine] = onField(battle);
    place(dummy, mine.x + 100, mine.y, Math.PI);
    run(battle, 20);
    assert.equal(Math.abs(onField(battle)[0].x - mine.x) < 1e-9, cloaked, '追蹤地雷');
    assert.ok(spawn);
  }
  const { battle, own, dummy } = gadget('stealth');
  const enemy = Object.assign(dummy, { role: null, rule: 'floor', attack: 0 });
  // 敵車背對玩家：找得到人就掉頭朝他開，找不到就照車頭方向開。
  enemy.angle = Math.atan2(enemy.y - own.y, enemy.x - own.x);
  const chase = () => {
    battle.think(enemy, [own]);
    return Math.abs(Math.cos(enemy.input.aim - Math.atan2(own.y - enemy.y, own.x - enemy.x)) - 1) < 1e-6;
  };
  assert.equal(chase(), true);
  own.guns[1].active = true;
  assert.equal(chase(), false);
});

test('特殊裝備可以使用：戰鬥面板、說明、獎勵與畫面', async () => {
  assert.ok(Object.values(WEAPONS).every(weapon => weapon.ready));
  const { battle, own } = gadget('shield');
  assert.match(battleHUDFor(own), /按住開啟/);
  assert.match(battleHUDFor(own), /電池/);
  held(battle);
  assert.match(battleHUDFor(own), /開啟中/);
  assert.match(battleHUDFor(own), /slot-on/);
  released(battle);
  assert.match(battleHUDFor(own), /等候/);

  const session = mapSession();
  const tip = itemTooltip(session.view('host'), { dataset: { tooltip: 'weapon', item: String(session.players[0].slots[0].id) } });
  assert.match(tip, /每秒 1,920|每秒 1920/);
  assert.match(tip, /再啟動/);
  assert.doesNotMatch(tip, /不可用/);

  const { paintArena } = await import('../game/paint.mjs');
  for (const [index, key] of ['shield', 'energyShield', 'reflectShield', 'heat', 'spinLeft', 'stealth'].entries()) {
    own.guns[index] = { ...device(key, 960 + index), active: true };
  }
  Object.assign(own, { boost: 5, flash: 3 });
  battle.effects.push({ kind: 'horn', id: 1, x: own.x, y: own.y, size: 15, life: .3, color: own.color });
  await drawing(async ({ canvas }) => assert.doesNotThrow(() => paintArena(canvas, battle.view(), 'host', 'whole', battle.tuning)));
});

// 一台電腦輪胎車和站著不動的玩家：每一步把兩台車擺回原位，off 是玩家偏離敵車車頭幾度。
function cpuDuel(kind, { gap = 150, off = 0, level = 8, floor = 1 } = {}) {
  const battle = new Battle(players4().slice(0, 1), floor, 'battle', 0, seeded(3), undefined, 'wasteland');
  battle.started = 0;
  const own = battle.cars.find(car => car.team === 0);
  for (const gun of own.guns) if (gun) gun.auto = false;
  const { x, y } = battle.arena.spawn;
  const enemy = battle.enemy(kind, x + 200, y, 'floor');
  battle.cars = [own, enemy];
  battle.blocked = () => false;
  enemy.attack = 0;
  if (level !== null) enemy.cpuLevel = level;
  const state = { gap, off, hp: enemy.maxHp };
  const reset = () => {
    place(own, x, y, 0);
    place(enemy, x + state.gap, y, Math.PI - state.off * Math.PI / 180);
    own.hp = own.maxHp;
    enemy.hp = state.hp;
    enemy.battery = 32768;
  };
  // 用過的裝備：冷卻重新起算（出手了），或正開著（近戰與護盾）。
  const used = new Set();
  const step = () => {
    reset();
    const before = enemy.guns.map(gun => gun?.cd);
    battle.step();
    enemy.guns.forEach((gun, slot) => { if (gun && (gun.cd > before[slot] || gun.active)) used.add(gun.key); });
  };
  const run = steps => { for (let i = 0; i < steps; i++) step(); return [...used].sort(); };
  // 想一步，回傳車子打算往玩家開（true）還是往反方向開。
  const closing = distanceNow => {
    Object.assign(state, { gap: distanceNow });
    reset();
    battle.think(enemy, [own]);
    return Math.cos(enemy.input.aim - Math.PI) > .99;
  };
  return { battle, own, enemy, state, step, run, closing, used };
}

test('電腦 B 型：主力戰車背向中距離的目標開走，同時用砲塔往後打', () => {
  const duel = cpuDuel('mbt', { gap: 180, off: 160 });
  duel.battle.random = () => 0;
  duel.enemy.turret = 160 * DEG;
  duel.run(16);
  assert.ok(duel.enemy.x > duel.own.x + 180, '車身往遠離玩家的方向走');
  assert.ok(duel.used.has('het155'), '砲塔朝後開砲');
});

test('電腦 B 型：T KREIS 近距離背向移動，車頭仍朝著目標', () => {
  const duel = cpuDuel('tkreis', { gap: 85 });
  duel.battle.random = () => .99;
  duel.run(8);
  sameAngle(duel.enemy.angle, Math.PI);
  assert.ok(duel.enemy.x > duel.own.x + 85);
});

test('電腦 B 型：氣墊車先排除車頭窄角，新目標在側面才鎖住，從不開隱形', () => {
  const duel = cpuDuel('hover', { gap: 110 });
  duel.battle.random = () => 0;
  duel.run(16);
  assert.deepEqual([...duel.used], []);
  duel.state.off = 35;
  duel.run(16);
  assert.ok(duel.used.has('chaingun'));
  assert.ok(!duel.used.has('stealth'));
});

test('電腦 B 型：M CANNON 半血才用戈爾貢，貼近時先噴火再旋轉', () => {
  const duel = cpuDuel('mcannon', { gap: 160 });
  duel.battle.random = () => 0;
  duel.run(16);
  assert.ok(!duel.used.has('gorgon'));
  duel.state.hp = duel.enemy.maxHp / 2;
  duel.run(16);
  assert.ok(duel.used.has('gorgon'));
  duel.state.gap = 80;
  duel.run(16);
  assert.ok(duel.battle.view().hazards.some(item => item.form === 'flame'));
  assert.ok(duel.used.has('spinRight'));
});

test('電腦 B 型：T KREIS 對雷射開能量護盾，對實彈開護盾，低等級機率較低', () => {
  const reacts = (key, level) => {
    const duel = cpuDuel('tkreis', { level });
    duel.battle.random = () => .4;
    const { battle, own, enemy } = duel;
    battle.shots.push({ ...battle.tuning.weapons[key], id: ++battle.sequence, key, owner: own.id, team: 0,
      x: own.x + 90, y: own.y, angle: 0, pitch: 0, flown: 0 });
    duel.step();
    return enemy.guns.filter(gun => gun?.active).map(gun => gun.key);
  };
  assert.deepEqual(reacts('triLaser', 8), ['energyShield']);
  assert.deepEqual(reacts('vulcan', 8), ['shield']);
  assert.deepEqual(reacts('triLaser', 1), []);
  assert.deepEqual(reacts('vulcan', 1), []);
});

test('電腦 B 型：發熱裝置會讓氣墊車張盾，步行駕駛也在搜尋範圍內', () => {
  const duel = cpuDuel('hover', { gap: 86, off: 35 });
  const { battle, own, enemy } = duel;
  battle.random = () => 0;
  Object.assign(own.guns[0], { key: 'heat', ammo: null });
  battle.setInput(own.id, { ...neutralInput, aim: null, fire: 1, press: 1 });
  duel.step();
  assert.equal(enemy.guns[0].active, true);
  battle.setInput(own.id, { ...neutralInput, aim: null, board: true });
  duel.step();
  const driver = battle.driverOf(own.id);
  assert.ok(driver);
  place(driver, own.x, own.y - 24, 0);
  duel.run(8);
  assert.ok(angleGap(enemy.input.aim, Math.atan2(driver.y - enemy.y, driver.x - enemy.x)) < 1e-8);
});

test('電腦 B 型：主力戰車的反應彈要等開場約 46 秒，即使沒有目標也會放', () => {
  const duel = cpuDuel('mbt', { gap: 520 });
  const { battle, own } = duel;
  battle.random = () => 0;
  Object.assign(own.guns[0], { key: 'stealth', ammo: null });
  battle.setInput(own.id, { ...neutralInput, aim: null, fire: 1, press: 1 });
  duel.run(2700);
  assert.ok(!duel.used.has('reactionBomb'));
  duel.run(60);
  assert.ok(duel.used.has('reactionBomb'));
});

test('電腦 B 型：T KREIS 在雪原會繞過隔開出生點的峽谷並打到玩家', () => {
  const obstacles = { orangeBarrel: { radius: 0 }, deadTree: { radius: 0 } };
  const battle = new Battle(players4().slice(0, 1), 1, 'battle', 0, seeded(3), { obstacles }, 'snowfield');
  battle.started = 0;
  const [own] = battle.cars;
  for (const gun of own.guns) if (gun) gun.auto = false;
  battle.cars = [own];
  const enemy = battle.enemy('tkreis', undefined, undefined, 'floor');
  battle.cars.push(enemy);
  assert.equal(battle.clearSegment(enemy, own), false);
  for (let frame = 0; frame < 1800 && own.hp === own.maxHp; frame++) battle.step();
  assert.ok(own.hp < own.maxHp);
  assert.ok(!arenaBlocked(battle.arena, enemy.x, enemy.y, enemy.radius));
});

// 原作各車打法：正面與背面的扇形（度）、衝刺距離與保持距離、等級 8 在各側用得到的裝備（gap 要在射程內）。
const CPU_CASES = [
  { kind: 'buggy', front: 40, rear: 135, charge: 60, keep: 180,
    ahead: [60, ['buzzsaw', 'clusterB', 'vulcan']], behind: [60, ['bomb1lb', 'smoke']] },
  { kind: 'rally', front: 50, rear: 130, charge: 60, keep: 160,
    ahead: [40, ['laserBlade', 'neutron', 'vulcan']], behind: [50, ['oil', 'remoteBomb']] },
  { kind: 'roller', front: 30, rear: 145, charge: 90, keep: 160,
    ahead: [150, ['dash', 'firebird', 'laserVulcan', 'waveMid']], behind: [150, ['albatross']] },
  { kind: 'trike', front: 35, rear: 145, charge: 60, keep: 150,
    ahead: [100, ['chaingun', 'waveMid']], behind: [100, ['moveMine', 'napalm']] },
  { kind: 'bus', front: 35, rear: 145, charge: 160, keep: 200,
    ahead: [150, ['albatross', 'particleGun']], behind: [150, ['firebird', 'mine']] },
];

for (const { kind, front, rear, charge, keep, ahead, behind } of CPU_CASES) {
  test(`電腦${CARS[kind].name}：照原作的扇形與距離開火和進退，側面不開火`, () => {
    // 只看武器：護盾（槽 1）另外測。
    const weapons = options => {
      const duel = cpuDuel(kind, options);
      duel.enemy.guns[0] = null;
      return duel.run(900);
    };
    assert.deepEqual(weapons({ gap: ahead[0] }), ahead[1], '正面');
    assert.deepEqual(weapons({ gap: behind[0], off: 180 }), behind[1], '背面');
    for (const off of [90, -90]) assert.deepEqual(weapons({ gap: ahead[0], off }), [], '側面');
    for (const sign of [1, -1]) {
      assert.ok(weapons({ gap: ahead[0], off: sign * (front - 1) }).length > 0, '正面扇形內側');
      assert.deepEqual(weapons({ gap: ahead[0], off: sign * (front + 1) }), [], '正面扇形外側');
      assert.ok(weapons({ gap: behind[0], off: sign * (rear + 1) }).length > 0, '背面扇形內側');
      assert.deepEqual(weapons({ gap: behind[0], off: sign * (rear - 1) }), [], '背面扇形外側');
    }
    // 正面：距離 charge 以上衝過去，更近就開遠。其他方向：超過 keep 才靠近。
    const forward = cpuDuel(kind);
    assert.deepEqual([forward.closing(charge + 1), forward.closing(charge - 1)], [true, false], '正面進退');
    const beside = cpuDuel(kind, { off: 90 });
    assert.deepEqual([beside.closing(keep + 1), beside.closing(keep - 1)], [true, false], '側面進退');
  });
}

test('電腦等級隨樓層從 1 升到 8；高樓層開火機率比低樓層高', () => {
  const levelAt = floor => new Battle(players4().slice(0, 1), floor, 'battle', 0, seeded(3)).cars.find(car => car.team === 1).cpuLevel;
  assert.deepEqual(Array.from({ length: 15 }, (_, index) => levelAt(index + 1)), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8]);
  // 越野車的多彈頭彈：1 級每次輪到只有 25%，8 級 80%，節拍也轉得比較快。
  const launches = floor => {
    const duel = cpuDuel('buggy', { floor, level: null });
    duel.enemy.guns = [null, null, duel.enemy.guns[2], null, null, null];
    let count = 0;
    for (let step = 0; step < 3600; step++) {
      const before = duel.battle.sequence;
      duel.step();
      count += duel.battle.view().shots.some(shot => shot.id > before && shot.key === 'clusterB') ? 1 : 0;
    }
    return count;
  };
  const [low, high] = [launches(1), launches(15)];
  assert.ok(low > 0 && high > low * 4, `1 層 ${low} 發、15 層 ${high} 發`);
});

test('電腦輪胎車：開場出手延遲內不開火也不舉盾', () => {
  const duel = cpuDuel('buggy', { gap: 60 });
  duel.enemy.attack = 99;
  assert.deepEqual(duel.run(300), []);
  assert.equal(duel.enemy.input.fire | duel.enemy.input.press, 0);
});

test('電腦輪胎車的護盾：附近有攻擊才舉；發熱裝置讓電腦以為在挨打', () => {
  for (const [kind, radius] of [['buggy', 91], ['rally', 91], ['roller', 91], ['trike', 91], ['bus', 121]]) {
    const raised = (gap, heat) => {
      // 玩家在側面：電腦不開火，場上不會有自己的爆炸干擾。
      const duel = cpuDuel(kind, { gap, off: 90 });
      duel.own.guns[3] = { id: 950, key: 'heat', mount: 'special', level: 1, ammo: null, cd: 0, auto: false };
      duel.battle.setInput('p0', { throttle: 0, turn: 0, aim: null, fire: heat ? 1 << 3 : 0, press: 0 });
      let up = false;
      for (let step = 0; step < 120; step++) { duel.step(); up ||= duel.enemy.guns[0].active === true; }
      return up;
    };
    assert.deepEqual([raised(radius - 3, true), raised(radius + 3, true), raised(radius - 3, false)], [true, false, false], kind);
  }
});

test('電腦拉力車的遙控炸彈：敵人進到爆炸範圍後過一下才引爆，等級越高越快；沒人靠近 20 秒後自己引爆', () => {
  const dropped = level => {
    const duel = cpuDuel('rally', { gap: 150, off: 180, level });
    duel.enemy.guns = [null, null, null, null, null, duel.enemy.guns[5]];
    const bomb = () => duel.battle.view().hazards.find(item => item.key === 'remoteBomb');
    for (let step = 0; step < 300 && !bomb(); step++) duel.step();
    // 等炸彈落地，之後不再放新的。
    duel.enemy.guns[5].ammo = 0;
    for (let step = 0; step < 120; step++) duel.step();
    assert.ok(bomb() && !bomb().flying, '炸彈放在地上沒爆');
    return { duel, bomb };
  };
  const delay = level => {
    const { duel, bomb } = dropped(level);
    const { x, y } = bomb();
    let steps = 0;
    for (; steps < 100 && bomb(); steps++) {
      place(duel.own, x, y, 0);
      place(duel.enemy, x + 300, y, 0);
      duel.battle.step();
    }
    return steps;
  };
  const [slow, fast] = [delay(1), delay(8)];
  assert.ok(slow >= 30 && slow <= 36 && fast >= 2 && fast <= 8, `1 級 ${slow} 步、8 級 ${fast} 步`);
  const { duel, bomb } = dropped(1);
  const far = bomb();
  const wait = () => {
    let steps = 0;
    for (; steps < 1400 && bomb(); steps++) {
      place(duel.own, far.x + 500, far.y, 0);
      place(duel.enemy, far.x + 300, far.y, 0);
      duel.battle.step();
    }
    return steps;
  };
  const left = wait();
  assert.ok(!bomb() && left > 900 && left < 1300, `等了 ${left} 步`);
});

test('電腦三輪機車的連發槍：按住一小段就放開，等級越高按得越久', () => {
  const longest = level => {
    const duel = cpuDuel('trike', { gap: 100, level });
    duel.enemy.guns = [null, duel.enemy.guns[1], null, null, null, null];
    let best = 0;
    for (let step = 0, held = 0; step < 600; step++) {
      duel.step();
      held = duel.enemy.input.fire & 2 ? held + 1 : 0;
      best = Math.max(best, held);
    }
    return best;
  };
  assert.deepEqual([longest(1), longest(2), longest(8)], [0, 26, 38]);
});

test('電腦武裝巴士：血量剩不到一半才用戈爾貢飛彈，出手後倒車拉開', () => {
  const play = hurt => {
    const duel = cpuDuel('bus', { gap: 250 });
    duel.state.hp = duel.enemy.maxHp * (hurt ? .4 : .6);
    let reversing = 0;
    for (let step = 0; step < 300; step++) {
      duel.step();
      if (duel.enemy.input.throttle < 0) reversing++;
    }
    return { fired: duel.used.has('gorgon'), reversing };
  };
  assert.deepEqual(play(false), { fired: false, reversing: 0 });
  const nuke = play(true);
  assert.equal(nuke.fired, true);
  assert.ok(nuke.reversing >= 80, `倒車 ${nuke.reversing} 步`);
});

test('電腦輪胎車找不到人時照車頭開，碰到牆就轉開', () => {
  const duel = cpuDuel('buggy');
  const { enemy, battle } = duel;
  battle.think(enemy, []);
  assert.deepEqual([enemy.input.throttle, enemy.input.aim, enemy.input.fire], [1, enemy.angle, 0]);
  battle.blocked = (x, y) => x < enemy.x - 40;
  enemy.angle = Math.PI;
  battle.think(enemy, []);
  assert.ok(Math.abs(Math.cos(enemy.input.aim - enemy.angle)) < .5, '沒有轉向');
});

function cannonFight(session, seed) {
  session.random = seeded(seed);
  const battle = fight(session);
  const [car] = battle.cars;
  const foe = battle.cars.find(unit => unit.team === 1);
  for (const unit of battle.cars) {
    if (unit.team === 1) unit.role = 'dummy';
    for (const gun of unit.guns) if (gun) gun.auto = false;
  }
  const hit = damage => battle.strike(car, { attackKind: 'shell', damage, hitStop: 0, invuln: 0, knockSteps: 0, knockForce: 0 }, 'front', foe);
  const view = () => session.view('host').battle.cars.find(unit => unit.id === 'host');
  return { hit, view };
}

test('主砲脫落：扣甲達 1152 才抽選，再抽中重算兩秒，脫落後車身減重', () => {
  const session = start();
  // 越野車前甲 144，種子 20654 前兩組抽選為 (4, 4)、(0, 2)。
  const { hit, view } = cannonFight(session, 20654);
  hit(1295);
  frames(session, 120);
  assert.equal(view().guns[2].key, 'clusterB');
  hit(1296);
  frames(session, 24);
  assert.ok(session.view('host').battle.effects.some(effect => effect.kind === 'cannonSmoke'));
  hit(1296);
  frames(session, 119);
  assert.equal(view().guns[2].key, 'clusterB');
  frames(session, 1);
  assert.equal(view().guns[2], null);
  assert.ok(session.view('host').battle.effects.some(effect => effect.kind === 'blast'));
  session.dispatch('host', { ...neutralInput, throttle: 1, press: 4 });
  frames(session, 1);
  assert.ok(view().speed > 22, '減重後起步比原本的 21 點快');
  assert.equal(ownShots(session.view('host')).length, 0);
});

test('主砲脫落：同一組抽選只有大量失血才中，血條追上後加成消退', () => {
  for (const [gap, lost] of [[1, true], [100, false]]) {
    const session = start();
    const { hit, view } = cannonFight(session, 414);
    // 先連續受六次小傷，最後一擊抽到 (4, 9)，需要滿額加成才能中。
    for (let i = 0; i < 6; i++) {
      hit(1144);
      frames(session, 1);
    }
    frames(session, gap);
    hit(1296);
    frames(session, 120);
    assert.equal(view().guns[2] === null, lost);
  }
});

test('主砲脫落：跨場仍無法發射，背包換槽保留損壞，隊友可代付一次修復', () => {
  const session = start(2);
  const { hit } = cannonFight(session, 20654);
  const host = () => session.view('host');
  const weapon = host().self.slots[2];
  hit(1296);
  frames(session, 120);
  winBattle(session);
  assert.match(campaign(host(), '', uiFor()), /修復主砲[\s\S]*3,000 元/);
  session.dispatch('host', { type: 'unequip', slot: 2 });
  session.dispatch('host', { type: 'equip', id: weapon.id, slot: 1 });
  const repair = { type: 'repairCannon', target: 'host', id: weapon.id };
  const guestMain = session.view('guest-1').self.slots[2];
  session.dispatch('guest-1', { type: 'autoFire', id: guestMain.id, on: false });
  fight(session);
  session.dispatch('guest-1', repair);
  session.dispatch('host', { ...neutralInput, press: 2, fire: 2 });
  frames(session, 1);
  assert.equal(host().battle.cars[0].guns[1], null);
  assert.ok(!ownShots(host()).some(shot => shot.key === 'clusterB'));
  winBattle(session);
  const guest = () => session.view('guest-1').self;
  const cash = guest().money;
  const ownCash = host().self.money;
  session.dispatch('guest-1', repair);
  session.dispatch('guest-1', repair);
  assert.deepEqual([guest().money, host().self.money], [cash - 3000, ownCash]);
  assert.doesNotMatch(campaign(host(), '', uiFor()), /data-act="repair-cannon"/);
  fight(session);
  assert.equal(host().battle.cars[0].guns[1].key, 'clusterB');
});

test('主砲脫落：修理費依數值表，錢不夠無法修理，修好立即回到試車場配裝', () => {
  const session = start(1, { economy: { cannonRepairPrice: 3001 } });
  const { hit } = cannonFight(session, 20654);
  hit(1296);
  frames(session, 120);
  winBattle(session);
  const view = () => session.view('host');
  const repair = { type: 'repairCannon', target: 'host', id: view().self.slots[2].id };
  const practice = () => view().battle.cars.find(car => car.id === 'host');
  assert.match(campaign(view(), '', { ...uiFor(), tuning: session.tuning }), /data-act="repair-cannon"[^>]*disabled[^>]*>修復主砲[^<]*<small>3,001 元/);
  session.dispatch('host', repair);
  assert.equal(view().self.money, 3000);
  assert.equal(practice().guns[2], null);
  session.setTuning({ economy: { cannonRepairPrice: 3000 } });
  session.dispatch('host', repair);
  assert.equal(view().self.money, 0);
  assert.equal(practice().guns[2].key, 'clusterB');
});

// ---- 錢包與修車 ----

// 打贏目前這一場（敵車全部歸零），拿錢回到路線圖。
function winBattle(session) {
  session.battle.started = 0;
  for (const car of session.battle.cars.filter(car => car.team === 1)) car.hp = 0;
  session.step(1 / 60);
}


test('錢包：開局 0；普通戰每人 3000、菁英戰 6000，金額在數值表', () => {
  const session = start(2);
  assert.deepEqual(session.players.map(player => player.money), [0, 0]);
  fight(session);
  winBattle(session);
  assert.deepEqual(session.players.map(player => player.money), [3000, 3000]);
  assert.match(campaign(session.view('host'), '', uiFor()), /每人拿到 3,000 元/);
  session.enter(session.route.flat().find(node => node.type === 'elite'));
  winBattle(session);
  assert.deepEqual(session.players.map(player => player.money), [9000, 9000]);
  assert.equal(session.view('host').players[1].money, 9000);

  const rich = start(1, { economy: { normalReward: 123 } });
  fight(rich);
  winBattle(rich);
  assert.equal(rich.players[0].money, 123);
});

test('戰後血量等於戰鬥結束時的血量，不自動回復', () => {
  const session = start(2);
  const battle = fight(session);
  const [one, two] = battle.cars.filter(car => car.team === 0);
  one.hp = 12345;
  two.hp = 0;
  winBattle(session);
  assert.deepEqual(session.players.map(player => player.hp), [12345, 0]);
  fight(session);
  assert.equal(session.battle.cars.find(car => car.id === 'host').hp, 12345);
});

const PRICES = [600, 1160, 1680, 2160, 2600, 3000, 3360, 3680, 3960, 4200];

// 大地圖上某人那一列的修理按鈕：[文字, 價錢, 能不能按]。
function repairButtons(session, viewer, target = viewer) {
  return [...campaign(session.view(viewer), '', uiFor()).matchAll(/<button[^>]*data-act="repair" data-id="([^"]+)" data-steps="(\d+)"[^>]*?( disabled)?><b>([^<]+)<\/b><small>([\d,]+)</g)]
    .filter(match => match[1] === target).map(match => [match[4], Number(match[5].replace(',', '')), !match[3]]);
}

test('修車：一次選 10%～100%，修越多每 10% 越便宜', () => {
  const session = start();
  const [player] = session.players;
  assert.deepEqual(defaultTuning().economy.repairPrices, PRICES);
  const each = PRICES.map((price, index) => price / (index + 1));
  assert.ok(each.every((value, index) => !index || value < each[index - 1]), '每 10% 的價錢要遞減');
  assert.deepEqual(repairButtons(session, 'host'), [], '滿血沒有按鈕');
  Object.assign(player, { hp: 0, money: 2600 });
  assert.deepEqual(repairButtons(session, 'host'), PRICES.map((price, index) => [index === 9 ? '修滿' : `+${index + 1}0%`, price, price <= 2600]));
  for (const [steps, price] of PRICES.entries()) {
    Object.assign(player, { hp: 0, money: 5000 });
    session.dispatch('host', { type: 'repair', target: 'host', steps: steps + 1 });
    assert.deepEqual([player.hp, player.money], [Math.ceil(32768 * (steps + 1) / 10), 5000 - price]);
  }
});

test('修車：分次修比一次修貴；修到滿只收缺的部分，修得多的不會比較便宜', () => {
  const session = start();
  const [player] = session.players;
  const repair = steps => session.dispatch('host', { type: 'repair', target: 'host', steps });
  Object.assign(player, { hp: 0, money: 10000 });
  for (let i = 0; i < 10; i++) repair(1);
  assert.equal(player.hp, 32768);
  assert.equal(player.money, 10000 - 6000, '十次各修 10% 要 6000，一次修滿只要 4200');
  // 缺 15%：選 20% 就修滿，價錢在 10% 和 20% 中間。
  player.hp = 32768 * .85;
  assert.deepEqual(repairButtons(session, 'host').map(([label, cost]) => [label, cost]), [['+10%', 600], ['修滿', 880]]);
  // 缺 91%：修滿要比修 90% 貴。
  player.hp = 32768 * .09;
  const costs = repairButtons(session, 'host').map(([, cost]) => cost);
  assert.equal(costs.length, 10);
  assert.ok(costs.every((cost, index) => !index || cost > costs[index - 1]));
});

test('修車：錢不夠的選項按不下去、硬送也沒用；成數不對的訊息忽略', () => {
  const session = start();
  const [player] = session.players;
  const repair = steps => session.dispatch('host', { type: 'repair', target: 'host', steps });
  Object.assign(player, { hp: 0, money: 599 });
  assert.ok(repairButtons(session, 'host').every(([, , usable]) => !usable));
  repair(1);
  assert.deepEqual([player.hp, player.money], [0, 599]);
  player.money = 3000;
  for (const steps of [7, 0, -1, 11, 1.5, '2', undefined]) repair(steps);
  assert.deepEqual([player.hp, player.money], [0, 3000]);
  repair(6);
  assert.deepEqual([player.hp, player.money], [Math.ceil(32768 * .6), 0]);
});

test('修車：可以修隊友的車，修的人付錢；只有看著大地圖的人能修', () => {
  const session = start(2);
  const [host, guest] = session.players;
  fight(session);
  session.battle.cars.find(car => car.id === 'guest-1').hp = 0;
  session.dispatch('host', { type: 'repair', target: 'guest-1', steps: 6 });
  winBattle(session);
  assert.deepEqual([guest.hp, host.money], [0, 3000], '戰鬥中不能在這裡修');
  session.enter(session.route[3][0]);
  session.dispatch('host', { type: 'repair', target: 'guest-1', steps: 6 });
  assert.equal(guest.hp, 0, '還在商店裡也不行');
  session.dispatch('host', { type: 'leaveShop' });
  // 房主離開商店回到大地圖，隊友還在逛，也已經可以修他的車。
  session.dispatch('host', { type: 'repair', target: 'guest-1', steps: 6 });
  assert.deepEqual([guest.hp, guest.money, host.money], [Math.ceil(32768 * .6), 3000, 0]);
  assert.ok(session.messages.some(message => message.system && message.text.includes('幫 車手-1 修車')));
  assert.equal(session.view('guest-1').self.hp, Math.ceil(32768 * .6));
});

test('沒修的廢車放在出生點，人站在旁邊；殘骸不消失，打贏照樣拿錢', () => {
  const session = start(2);
  const [host, guest] = session.players;
  guest.hp = 0;
  fight(session);
  const { battle } = session;
  const wreck = battle.cars.find(car => car.id === 'guest-1');
  const driver = battle.driverOf('guest-1');
  assert.deepEqual([wreck.hp, wreck.empty, driver.team, driver.air], [0, true, 0, 0]);
  assert.ok(battle.beside(driver, wreck), '站在自己的車旁邊');
  session.step(1 / 60);
  assert.equal(session.phase, 'battle', '還有人在打就不算輸');
  const view = session.view('guest-1');
  assert.ok(view.battle.cars.some(car => car.id === 'guest-1'), '殘骸留在場上');
  assert.match(battleHUD(view, DEFAULT_KEYS.keys.slots), /按住 <kbd>T<\/kbd> 修車（每 10% 700 元）/);
  assert.match(healthPanel(view), /廢車/);
  assert.doesNotThrow(() => campaign(view, 'ROOM01', uiFor()));
  winBattle(session);
  assert.deepEqual([guest.hp, guest.money, host.money], [0, 3000, 3000]);
});

// 單人下車站在自己的車旁邊；場上有一台不動不打的敵車。
function onFoot(patch) {
  const { battle, own } = alone('buggy', patch);
  battle.type = 'battle';
  const foe = dummyFoe(battle);
  hopKey(battle, own);
  battle.step();
  return { battle, own, foe, driver: battle.driverOf(own.id) };
}
const holdRepair = (battle, id, on = true) => battle.setInput(id, { ...pad(0, 0), repair: on });

test('戰鬥中修車：按住才修、每 10% 血量 700 元、滿車 10 秒，錢用完就停', () => {
  const { battle, own, driver } = onFoot();
  Object.assign(own, { hp: 10000, wallet: 1000 });
  run(battle, 60);
  assert.equal(own.hp, 10000, '沒按住不修');
  holdRepair(battle, own.id);
  run(battle, 60);
  near(own.hp, 10000 + own.maxHp / 10, '1 秒修一成');
  near(own.wallet, 300, '扣 700');
  assert.equal(driver.repairing, own.id);
  run(battle, 120);
  near(own.hp, 10000 + own.maxHp / 7, '剩下的 300 元只夠再修 1/7 成');
  near(own.wallet, 0, '錢扣光');
  assert.equal(driver.repairing, null);

  Object.assign(own, { hp: 1, wallet: 100000 });
  run(battle, 599);
  assert.ok(own.hp < own.maxHp);
  run(battle, 2);
  assert.equal(own.hp, own.maxHp);
  assert.ok(Math.abs(100000 - own.wallet - 7000 * (own.maxHp - 1) / own.maxHp) < 1e-6, '滿車約 7000');

  const spent = own.wallet;
  own.hp = 10000;
  Object.assign(driver, { x: driver.x + 200 });
  run(battle, 60);
  assert.deepEqual([own.hp, own.wallet], [10000, spent], '離車太遠修不到');
});

test('廢車修到有血量就能上車開走；修理的價錢和時間照數值表', () => {
  const { battle, own } = alone('buggy', { battle: { fieldRepairSeconds: 5 }, economy: { fieldRepairPrice: 100 } });
  battle.type = 'battle';
  dummyFoe(battle);
  own.wallet = 5000;
  own.hp = 0;
  battle.step();
  const driver = battle.driverOf(own.id);
  holdRepair(battle, own.id);
  run(battle, 10);
  assert.equal(own.hp, 0, '還在空中修不了');
  run(battle, defaultTuning().battle.ejectSteps);
  assert.ok(own.hp > 0 && driver.repairing === own.id);
  hopKey(battle, own);
  battle.step();
  assert.deepEqual([own.empty, own.pilot, battle.driverOf(own.id)], [false, own.id, undefined]);
  near((5000 - own.wallet) / own.hp, 100 * 10 / own.maxHp, '照數值表的價錢');
});

test('敵人的廢車修起來歸我方：彈藥裝滿，可以坐進去開火', () => {
  const { battle, own, foe, driver } = onFoot();
  const other = dummyFoe(battle);
  place(other, foe.x, foe.y + 300, Math.PI);
  own.wallet = 5000;
  const gun = foe.guns.find(Boolean);
  gun.ammo = 0;
  foe.hp = 0;
  battle.step();
  Object.assign(driver, battle.footSpot(foe));
  holdRepair(battle, own.id);
  run(battle, 60);
  assert.deepEqual([foe.team, foe.role, driver.repairing], [0, null, foe.id]);
  assert.equal(gun.ammo, defaultTuning().weapons[gun.key].ammo ?? null);
  assert.ok(foe.guns.filter(Boolean).every(item => item.id < 0), '編號不和玩家的裝備相撞');
  near(own.wallet, 5000 - 700, '修敵車也是自己付錢');
  assert.ok(targetable(own) === false && battle.view().cars.some(car => car.id === foe.id));
  hopKey(battle, own, { fire: 63, press: 63 });
  battle.step();
  assert.deepEqual([foe.pilot, foe.empty, battle.driverOf(own.id)], [own.id, false, undefined]);
  battle.setInput(own.id, pad(0, 0, { fire: 63, press: 63 }));
  run(battle, 5);
  assert.ok(battle.shots.some(shot => shot.owner === foe.id));
  assert.equal(controlled(battle, own.id), foe, '鏡頭跟著開的那台');
  assert.equal(battle.result, null);
  other.hp = 0;
  battle.step();
  assert.equal(battle.result, 'win');
});

test('開走隊友的車：用那台車的裝備，血量算車主的；下一場各回各車', () => {
  const session = start(2);
  const [host, guest] = session.players;
  fight(session);
  const { battle } = session;
  battle.started = 0;
  for (const car of battle.cars.filter(car => car.team === 1)) car.role = 'dummy';
  const [mine, theirs] = battle.cars.filter(car => car.team === 0);
  const input = (id, extra) => session.dispatch(id, { type: 'input', ...pad(0, 0), ...extra });
  input('host', { board: true });
  input('guest-1', { board: true });
  session.step(1 / 60);
  Object.assign(battle.driverOf('host'), battle.footSpot(theirs));
  input('host', { board: true });
  session.step(1 / 60);
  assert.deepEqual([theirs.pilot, mine.empty], ['host', true]);
  const view = session.view('host');
  assert.match(healthPanel(view), /車手（開著|（開著/);
  assert.equal(view.battle.cars.find(car => car.id === 'guest-1').name, host.name);
  input('host', { throttle: 1 });
  for (let i = 0; i < 30; i++) session.step(1 / 60);
  assert.ok(theirs.speed > 0 && mine.speed === 0);
  Object.assign(mine, { hp: 20000 });
  Object.assign(theirs, { hp: 12345, driverHp: 2000 });
  winBattle(session);
  assert.deepEqual([host.hp, guest.hp, host.driverHp], [20000, 12345, 2000]);
  fight(session);
  assert.deepEqual(session.battle.cars.filter(car => car.team === 0).map(car => [car.id, car.pilot]), [['host', 'host'], ['guest-1', 'guest-1']]);
});

test('隊友離線：他的車還有人開就留在場上，沒人開就移走', () => {
  const battle = new Battle(players4().slice(0, 2), 1, 'battle', 0, seeded(3), undefined, 'wasteland');
  battle.started = 0;
  const [mine, theirs] = battle.cars.filter(car => car.team === 0);
  hopKey(battle, mine);
  hopKey(battle, theirs);
  battle.step();
  Object.assign(battle.driverOf(mine.id), battle.footSpot(theirs));
  hopKey(battle, mine);
  battle.step();
  assert.equal(theirs.pilot, mine.id);
  battle.remove(theirs.id);
  assert.deepEqual([Boolean(theirs.removed), theirs.pilot], [false, mine.id]);
  battle.remove(mine.id);
  assert.deepEqual([mine.removed, theirs.empty, battle.drivers.length], [true, true, 0]);
});

test('戰鬥中修車扣的是自己的錢包；按鍵設定與提示有維修鍵', () => {
  const session = start(2);
  const [, guest] = session.players;
  Object.assign(guest, { hp: 0, money: 1000 });
  fight(session);
  session.battle.started = 0;
  for (const car of session.battle.cars.filter(car => car.team === 1)) car.role = 'dummy';
  session.dispatch('guest-1', { type: 'input', ...pad(0, 0), repair: true });
  for (let i = 0; i < 60; i++) session.step(1 / 60);
  assert.equal(guest.money, 300);
  assert.match(battleHUD(session.view('guest-1'), DEFAULT_KEYS.keys.slots), /維修中：車身 \d+%/);
  assert.match(settings(configFrom({}), null, false), /data-key="repair"[^>]*>修車（步行時按住） <kbd>T<\/kbd>/);
  assert.match(settings(configFrom({ mode: 'mouse' }), null, false), /data-key="repair"/);
});

test('全隊都是廢車、有人付得起時要先修才能進戰鬥；連 10% 都付不起就不擋', () => {
  const session = start();
  const [player] = session.players;
  Object.assign(player, { hp: 0, money: 3000 });
  // 挑一個下一步一定是戰鬥的節點。
  const next = session.nodes.get(session.current.links[0]);
  assert.ok(['normal', 'elite'].includes(next.type));
  session.dispatch('host', { type: 'chooseNode', id: next.id });
  assert.equal(session.phase, 'map');
  assert.match(campaign(session.view('host'), '', uiFor()), /先修一台才能開戰/);
  session.dispatch('host', { type: 'repair', target: 'host', steps: 1 });
  session.dispatch('host', { type: 'chooseNode', id: next.id });
  assert.equal(session.phase, 'battle');

  const broke = start();
  Object.assign(broke.players[0], { hp: 0, money: 599 });
  broke.dispatch('host', { type: 'chooseNode', id: broke.current.links[0] });
  assert.equal(broke.phase, 'battle');
});

// ---- 商店、寶箱、神秘人 ----

// 原作零件 1～60，依 parts_table、weapons 與 attack_table 抽取，測試時可離線使用。
// 尺寸、重量、售價、彈數、耗電、冷卻（null 表原表未列，連發記每組發數、組內間隔、組間間隔）。
// 有直接命中的再列攻擊力（火焰為燃燒步數）、停頓、擊退步數、無敵步數、擊退力。
const ORIGINAL_PARTS = {
  pilebunker: [1, 10, 1000, 100, 0, null, 976, 8, 16, 6, 1952],
  vulcan: [1, 5, 1000, 100, 0, 14, 896, 1, 3, 0, 160],
  chaingun: [1, 8, 2000, 150, 0, [3, 4, 20], 896, 1, 3, 0, 160], // 原始倒數器 34，實際間隔見票券 10。
  bomb1lb: [1, 5, 2500, 30, 0, 30, 256, 1, 4, 0, 160],
  flameBomb: [1, 8, 1000, 20, 0, 30, 240, 6, 8, 20, 848],
  timeBomb: [1, 4, 500, 15, 0, 60],
  mine: [1, 5, 1000, 20, 0, null],
  moveMine: [1, 5, 2000, 15, 0, null],
  reactionBomb: [1, 12, 2000, 1, 0, 90],
  oil: [1, 4, 1500, 40, 0, 30],
  smoke: [1, 3, 3000, 30, 0, 120],
  laserSpear: [1, 1, 2000, 0, 35, null, 640, 5, 10, 4, 992],
  buzzsaw: [1, 8, 4000, 0, 40, 6, 976, 6, 10, 4, 1040],
  laserVulcan: [1, 1, 2000, 0, 256, [4, 16, 40], 1024, 1, 4, 0, 128], // 原始倒數器 36，按住時分組連發。
  triLaser: [1, 3, 3000, 0, 512, 30, 1024, 1, 4, 0, 128],
  particleGun: [1, 3, 4500, 0, 512, 18, 1792, 3, 4, 0, 160],
  fireGun: [1, 6, 3000, 20, 0, 0, 150, 4, 12, 14, 1008],
  napalm: [2, 9, 5000, 30, 0, 80, 180, 5, 7, 18, 256],
  shotgun: [2, 8, 2500, 150, 0, 25, 896, 1, 3, 0, 160],
  firebird: [2, 10, 3500, 16, 0, 60, 768, 2, 6, 0, 32],
  seagull: [2, 9, 3000, 12, 0, 100, 768, 2, 6, 0, 32],
  remoteBomb: [2, 4, 4000, 15, 0, 60],
  homingMine: [2, 5, 3000, 10, 0, null],
  waveSmall: [2, 8, 7500, 0, 16384, 60, 6912, 4, 13, 0, 992],
  plasma: [2, 6, 6000, 0, 2048, null, 2560, 4, 9, 0, 480],
  tractor: [2, 8, 3500, 0, 90, 4],
  changeLaser: [2, 6, 4500, 0, 4096, null],
  laserBlade: [2, 3, 5500, 0, 60, null, 960, 5, 14, 6, 1024],
  albatross: [3, 13, 5500, 24, 0, 60, 768, 2, 6, 0, 32],
  ap88: [1, 8, 5000, 20, 0, 30, 2304, 2, 6, 0, 160],
  he88: [1, 9, 6000, 15, 0, 50, 1024, 1, 6, 0, 160],
  albatrossEx: [1, 13, 5500, 16, 0, 60, 768, 2, 6, 0, 32],
  clusterA: [1, 14, 7000, 4, 0, 30, 768, 2, 6, 0, 32],
  neutron: [1, 6, 7200, 0, 4096, 30, 4608, 7, 11, 0, 896],
  ap105: [2, 10, 6500, 20, 0, 40, 2816, 2, 7, 0, 208],
  he105: [2, 13, 7800, 15, 0, 60, 1024, 1, 6, 0, 160],
  clusterB: [2, 26, 9000, 8, 0, 30, 768, 2, 6, 0, 32],
  blackhole: [2, 14, 8000, 2, 0, 90, 768, 2, 6, 0, 32],
  waveMid: [2, 10, 8800, 0, 24576, 90, 8448, 4, 16, 0, 1088],
  ap125: [3, 17, 8500, 30, 0, 50, 3584, 4, 10, 0, 256],
  he125: [3, 20, 9500, 20, 0, 70, 1024, 1, 6, 0, 160],
  parachute: [3, 23, 7500, 10, 0, 10],
  gorgon: [3, 22, 10000, 1, 0, 90, 768, 2, 6, 0, 32],
  waveLarge: [3, 20, 9800, 0, 32768, 120, 10752, 4, 19, 0, 1168],
  apt120: [4, 15, 5000, 40, 0, 40, 2816, 2, 7, 0, 208],
  het120: [4, 19, 8000, 30, 0, 60, 1024, 1, 6, 0, 160],
  apt140: [4, 22, 7000, 40, 0, 50, 3584, 4, 10, 0, 256],
  het155: [4, 26, 11000, 30, 0, 70, 1024, 1, 6, 0, 160],
  clusterT: [4, 31, 10000, 8, 0, 30, 768, 2, 6, 0, 32],
  godbird: [4, 33, 12000, 10, 0, 90, 3584, 4, 10, 0, 256],
  waveT: [4, 20, 11500, 0, 32768, 120, 10752, 4, 19, 0, 1168],
  horn: [0, 0, 100, 0, 0, null],
  shield: [0, 5, 4500, 0, 32, null],
  energyShield: [0, 10, 5000, 0, 24, null],
  reflectShield: [0, 15, 5500, 0, 48, null],
  dash: [0, 13, 2000, 0, 6144, null],
  stealth: [0, 31, 8000, 0, 16, null],
  heat: [0, 38, 3000, 0, 80, null],
  spinLeft: [0, 17, 3000, 0, 48, null],
  spinRight: [0, 17, 3000, 0, 48, null],
};

// 走進一層商店；背包先清掉（開局神秘人給的那件）。
function shopping(size = 1, tuning) {
  const session = start(size, tuning);
  for (const player of session.players) player.bag = [];
  session.enter(session.route[3][0]);
  assert.equal(session.phase, 'shop');
  return session;
}

const sumWeight = player => player.slots.reduce((total, item) => total + (item ? defaultTuning().weapons[item.key].weight : 0), 0);

// 商店畫面上的商品鈕：[商品編號, 能不能按]。
const goodsButtons = (session, id = 'host') => [...campaign(session.view(id), '', uiFor())
  .matchAll(/<button[^>]*data-act="buy" data-index="(\d+)"[^>]*?( disabled)?>/g)].map(match => [Number(match[1]), !match[2]]);

test('數值對照：60 件裝備的尺寸、重量、價格、消耗、冷卻與命中數值逐項比對抽取資料', () => {
  const { weapons } = defaultTuning();
  assert.deepEqual(Object.keys(weapons), Object.keys(ORIGINAL_PARTS));
  for (const [index, [key, row]] of Object.entries(ORIGINAL_PARTS).entries()) {
    const w = weapons[key];
    assert.equal(WEAPONS[key].type, index < 29 ? 'small' : index < 51 ? 'main' : 'special', key);
    assert.deepEqual([w.size, w.weight, w.price, w.ammo ?? 0, w.cost ?? w.drain ?? 0], row.slice(0, 5), key);
    if (Array.isArray(row[5])) {
      assert.deepEqual([w.burst, w.burstInterval, w.cooldown], row[5], key);
    } else if (row[5] !== null) assert.equal(w.cooldown, row[5], key);
    if (row.length > 6) {
      assert.deepEqual([w.burn ?? w.damage, w.hitStop, w.knockSteps, w.invuln, w.knockForce], row.slice(6), key);
    }
  }
});

test('數值對照：各車主砲脫落機率、障礙物與空投補給符合攻略', () => {
  const { battle, drops, obstacles, blasts } = defaultTuning();
  const { cannon } = battle;
  assert.deepEqual([cannon.threshold, cannon.delay, cannon.hpStep, cannon.bonusUnit, cannon.maxBonus, cannon.rolls], [1152, 120, 64, 1024, 5, 32]);
  assert.deepEqual(cannon.chances, {
    buggy: [6, 5], mbt: [10, 1], rally: [3, 3], mcannon: [4, 7], hover: [1, 10],
    roller: [8, 2], tkreis: [4, 6], trike: [5, 8], bus: [10, 2],
  });
  const destructible = ['silverBarrel', 'orangeBarrel', 'tank', 'torch', 'missile'];
  assert.deepEqual(destructible.map(key => {
    const { hp, damagedHp, blast } = obstacles[key];
    return [hp, damagedHp, blasts[blast]?.damage ?? 0];
  }), [[2048, 768, 0], [2048, 768, 1600], [6144, 1024, 2080], [7168, 1024, 1600], [12288, 1024, 5376]]);
  assert.deepEqual(obstacles.missile.rings, [90, 120, 150]);
  assert.deepEqual([obstacles.trees.hits, obstacles.wreck.minSize, obstacles.wreck.hitDivisor, obstacles.torch.burn], [2, 128, 4, 240]);
  assert.deepEqual([drops.intervalSteps, drops.playerSlots, drops.chance, drops.deliverySteps, drops.lifeSteps, drops.blinkSteps, drops.maxPerKind],
    [240, 6, 29 / 128, 45, 480, 120, 3]);
  assert.deepEqual([drops.batteryAmount, drops.ammoFractions, drops.ammoThresholds, drops.obstacleChances],
    [8192, [.25, .5, 1], [.5, .875], [0, .5, 1]]);
  assert.deepEqual(drops.vehicleBias, { buggy: -8, mbt: -12, rally: 0, mcannon: 9, hover: 7, roller: -1, tkreis: 4, trike: -1, bus: -3 });
});

test('商店：賣回半價，寶箱每人拿 3000 元', () => {
  assert.equal(defaultTuning().economy.sellFraction, .5);
  assert.equal(defaultTuning().economy.treasureMoney, 3000);
});

test('商店：每人 8 件，買到的放背包、扣原價，同一件只能買一次', () => {
  const session = shopping();
  const [player] = session.players;
  assert.equal(player.shop.length, 8);
  const [offer] = player.shop;
  const { price } = session.tuning.weapons[offer.key];
  player.money = price * 3;
  session.dispatch('host', { type: 'buy', id: offer.id });
  assert.deepEqual([player.money, player.bag.map(item => item.key), offer.sold], [price * 2, [offer.key], true]);
  session.dispatch('host', { type: 'buy', id: offer.id });
  for (const id of [8, -1, '1', undefined]) session.dispatch('host', { type: 'buy', id });
  assert.deepEqual([player.money, player.bag.length], [price * 2, 1]);
  assert.equal(goodsButtons(session).find(([id]) => id === offer.id)[1], false, '買走的不能再按');
});

test('手槍：商店花 2000 元，人物裝備槽獨立於六個車用槽，可在路線圖卸下再裝上', () => {
  const session = shopping();
  const [player] = session.players;
  const original = structuredClone(player.slots);
  const buy = () => session.dispatch('host', { type: 'buyPistol' });
  player.money = 1999;
  assert.match(campaign(session.view('host'), '', uiFor()), /data-act="buy-pistol"[^>]*disabled[^>]*>[\s\S]*?2,000 元/);
  buy();
  assert.equal(session.view('host').self.pistol, null);
  player.money = 4000;
  buy();
  buy();
  assert.deepEqual([player.money, player.pistol, player.slots, player.bag], [2000, 'equipped', original, []]);
  session.dispatch('host', { type: 'leaveShop' });
  const equip = equipped => session.dispatch('host', { type: 'equipPistol', equipped });
  assert.match(campaign(session.view('host'), '', uiFor()), /人物裝備[\s\S]*卸下手槍/);
  equip(false);
  assert.equal(session.view('host').self.pistol, 'stored');
  equip(true);
  assert.equal(session.view('host').self.pistol, 'equipped');
  session.resetLobby();
  assert.equal(session.view('host').self.pistol, null);
});

test('手槍：寶箱有機會開出人物裝備，已有手槍的玩家不能搶走另一把', () => {
  const session = start(2);
  session.players[0].money = 2000;
  session.enter(session.route[3][0]);
  session.dispatch('host', { type: 'buyPistol' });
  session.random = () => .99999;
  session.enter(session.route.flat().find(node => node.type === 'treasure'));
  const [offer] = session.view('guest-1').treasures;
  assert.equal(offer.key, 'pistol');
  assert.match(campaign(session.view('host'), '', uiFor()), /已有手槍/);
  session.dispatch('host', { type: 'treasure', id: offer.id });
  assert.equal(offer.claimant, null);
  session.dispatch('guest-1', { type: 'treasure', id: offer.id });
  assert.equal(offer.claimant, 'guest-1');
  assert.equal(session.view('guest-1').self.pistol, 'equipped');
});

function pistolBattle(equipment = 'equipped') {
  const session = start(1, { battle: { driverSpeed: 0 } });
  const [player] = session.players;
  player.pistol = equipment;
  const battle = fight(session);
  const [car] = battle.cars;
  const enemy = asBuggy(battle, battle.cars.find(unit => unit.team === 1));
  enemy.role = 'dummy';
  for (const gun of car.guns) if (gun) gun.auto = false;
  const input = fields => session.dispatch('host', { ...neutralInput, ...fields });
  const down = () => { input({ board: true }); frames(session, 1); return battle.driverOf('host'); };
  const shots = () => session.view('host').battle.shots.filter(shot => shot.key === 'pistol');
  return { session, battle, car, enemy, input, down, shots };
}

test('手槍：持有且裝上才能步行開火，按住每 20 步射一發', () => {
  for (const equipment of [null, 'stored', 'equipped']) {
    const trial = pistolBattle(equipment);
    const { session, car, enemy, input, down, shots } = trial;
    input({ fire: 1, press: 1 });
    frames(session, 1);
    assert.equal(shots().length, 0, '車上用車用按鍵');
    input({});
    const driver = down();
    place(driver, car.x + 80, car.y, 0);
    if (equipment === 'equipped') {
      car.hp = 0;
      car.removed = true;
      assert.match(battleHUD(session.view('host'), ['KeyZ']), /按住 <kbd>Z<\/kbd> 射擊/);
    }
    place(enemy, driver.x + 180, driver.y, 0);
    input({ fire: 1, press: 1, aim: 0 });
    const seen = new Set();
    const steps = [];
    for (let frame = 0; frame <= 40; frame++) {
      frames(session, 1);
      for (const shot of shots()) {
        if (seen.has(shot.id)) continue;
        seen.add(shot.id);
        steps.push(frame);
      }
    }
    assert.deepEqual(steps, equipment === 'equipped' ? [0, 20, 40] : []);
  }
});

test('手槍：打車依受擊面扣裝甲，打步行駕駛扣全額 500', () => {
  for (const [target, amount] of [['front', 356], ['rear', 399], ['driver', 500]]) {
    const { session, battle, car, enemy, input, down } = pistolBattle();
    const driver = down();
    place(driver, car.x + 70, car.y, 0);
    let victim = enemy;
    if (target === 'driver') {
      place(enemy, driver.x + 65, driver.y + 70, 0);
      victim = battle.disembark(enemy);
    }
    place(victim, driver.x + 68, driver.y, target === 'front' ? Math.PI : 0);
    const hp = victim.hp;
    input({ press: 1, aim: 0 });
    frames(session, 12);
    assert.equal(hp - victim.hp, amount, target);
  }
});

test('商店：錢不夠的按不下去、硬送也沒用', () => {
  const session = shopping();
  const [player] = session.players;
  const [offer] = player.shop;
  player.money = session.tuning.weapons[offer.key].price - 1;
  assert.equal(goodsButtons(session).find(([id]) => id === offer.id)[1], false);
  session.dispatch('host', { type: 'buy', id: offer.id });
  assert.deepEqual([player.money, player.bag.length, offer.sold], [session.tuning.weapons[offer.key].price - 1, 0, false]);
});

test('商店：不賣這台車裝不上的；格子滿了照樣能買，放背包', () => {
  for (const car of ['buggy', 'trike', 'mbt', 'hover']) {
    const session = new Session({ ...profile, car }, 1, seeded(9));
    session.start();
    for (let round = 0; round < 40; round++) {
      session.enter(session.route[3][0]);
      for (const offer of session.players[0].shop) assert.ok(canCarry(car, offer.key), car + ' ' + offer.key);
    }
  }
  const session = shopping();
  const [player] = session.players;
  assert.equal(player.slots.filter(Boolean).length, 6);
  player.money = 99999;
  session.dispatch('host', { type: 'buy', id: 0 });
  assert.equal(player.bag.length, 1);
  assert.equal(player.slots.filter(Boolean).length, 6);
});

test('商店：多人各看各的商品、各花各的錢，離開的人回到路線圖等其他人', () => {
  const session = shopping(2);
  const [host, guest] = session.players;
  assert.notDeepEqual(host.shop.map(offer => offer.key), guest.shop.map(offer => offer.key));
  host.money = 99999;
  guest.money = 99999;
  session.dispatch('host', { type: 'buy', id: 0 });
  assert.deepEqual([guest.money, guest.bag.length, guest.shop[0].sold], [99999, 0, false]);
  assert.equal(session.view('guest-1').self.shop.length, 8);
  assert.equal(session.view('guest-1').players[0].shop, undefined, '看不到別人的商品');

  session.dispatch('host', { type: 'leaveShop' });
  assert.deepEqual([session.phase, session.view('host').phase, session.view('guest-1').phase], ['shop', 'map', 'shop']);
  const money = host.money;
  session.dispatch('host', { type: 'buy', id: 1 });
  assert.equal(host.money, money, '離開後不能再買');
  session.dispatch('guest-1', { type: 'leaveShop' });
  assert.equal(session.phase, 'map');
});

test('賣回：大地圖隨時能賣背包或裝備格的東西，拿原價一半', () => {
  const session = start();
  const [player] = session.players;
  const spare = session.item('clusterB');
  player.bag.push(spare);
  const money = () => player.money;
  session.dispatch('host', { type: 'sell', id: spare.id });
  assert.deepEqual([money(), player.bag.includes(spare)], [4500, false]);
  session.dispatch('host', { type: 'sell', id: spare.id });
  assert.equal(money(), 4500, '賣掉的不能再賣');

  const worn = session.item('he105');
  player.slots[2] = Object.assign(worn, { mount: 'main' });
  session.dispatch('host', { type: 'sell', id: worn.id });
  assert.deepEqual([money(), player.slots[2]], [4500 + 3900, null]);
});

test('賣回：開局裝備不能賣，畫面寫明原因；最後一把能開火的武器也不能', () => {
  const session = start();
  const [player] = session.players;
  const items = player.slots.filter(Boolean);
  assert.equal(items.length, 6);
  for (const item of items) session.dispatch('host', { type: 'sell', id: item.id });
  assert.deepEqual([player.money, player.slots.filter(Boolean).length], [0, 6]);
  const ui = uiFor();
  ui.selected = items[1].id;
  const html = campaign(session.view('host'), '', ui);
  assert.match(html, /是開局裝備，不能賣/);
  assert.doesNotMatch(html, /data-act="sell"/);

  const only = session.item('vulcan');
  player.slots = [Object.assign(only, { mount: 'front' }), null, null, null, null, null];
  session.dispatch('host', { type: 'sell', id: only.id });
  assert.deepEqual([player.money, player.slots[0]], [0, only]);
  ui.selected = only.id;
  assert.match(campaign(session.view('host'), '', ui), /data-act="sell" data-id="\d+" disabled/);
});

test('賣回：商店裡也能賣；戰鬥中和選寶箱時不行', () => {
  const session = shopping();
  const [player] = session.players;
  const spare = session.item('vulcan');
  player.bag.push(spare);
  assert.match(campaign(session.view('host'), '', uiFor()), new RegExp(`data-act="sell" data-id="${spare.id}"`));
  session.dispatch('host', { type: 'sell', id: spare.id });
  assert.deepEqual([player.money, player.bag.length], [500, 0]);

  const other = session.item('vulcan');
  player.bag.push(other);
  session.enter(session.route.flat().find(node => node.type === 'treasure'));
  session.dispatch('host', { type: 'sell', id: other.id });
  assert.ok(player.bag.includes(other));
  fight(session);
  session.dispatch('host', { type: 'sell', id: other.id });
  assert.ok(player.bag.includes(other));
});

test('賣回與商店金額照生效的數值表', () => {
  const session = shopping(1, { weapons: { vulcan: { price: 700 } }, economy: { sellFraction: .1 } });
  const [player] = session.players;
  player.shop[0].key = 'vulcan';
  player.money = 700;
  session.dispatch('host', { type: 'buy', id: 0 });
  assert.equal(player.money, 0);
  session.dispatch('host', { type: 'sell', id: player.bag[0].id });
  assert.equal(player.money, 70);
});

test('寶箱：每人拿 3000 元，裝不上的標示出來', () => {
  const session = start(2);
  session.enter(session.route[7][0]);
  assert.deepEqual(session.players.map(player => player.money), [3000, 3000]);
  assert.equal(session.treasures.length, 4);
  session.treasures[0].key = 'apt120';
  const html = campaign(session.view('host'), '', uiFor());
  assert.match(html, /每人拿到 3,000 元/);
  assert.match(html, /你的車裝不上/);
});

test('神秘人：每人三件裝備選一件放進背包', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  session.players.forEach(player => session.dispatch(player.id, { type: 'ready' }));
  session.step(3.1);
  const [host, guest] = session.players;
  assert.equal(host.options.length, 3);
  assert.notDeepEqual(host.options, guest.options);
  const outsider = Object.keys(WEAPONS).find(key => !host.options.includes(key));
  session.dispatch('host', { type: 'gift', key: outsider });
  session.dispatch('host', { type: 'gift', id: 0 });
  assert.deepEqual([host.done, host.bag.length], [false, 0]);
  const key = host.options[1];
  session.dispatch('host', { type: 'gift', key });
  assert.deepEqual([host.done, host.bag.map(item => item.key), guest.bag.length], [true, [key], 0]);
});

// ---- 改造 ----

// 原作各車 1～5 級的數值：[欄位, 由哪些改造項目決定, 五級的值]。由 vehicle_params.csv 轉出來。
const ORIGINAL_LEVELS = {
  buggy: [
    ['armor.front', ['front'], [92, 120, 144, 168, 190]],
    ['armor.rear', ['rear'], [72, 87, 101, 114, 127]],
    ['charge', ['battery'], [16, 20, 24, 28, 32]],
    ['steer.amount', ['suspension'], [31, 33, 36, 38, 39]],
    ['grip.base', ['tires'], [6, 7, 8, 9, 10]],
    ['steer.high', [], [38, 38, 38, 38, 38]],
    ['steer.low', ['suspension'], [57, 61, 64, 69, 73]],
    ['steer.throttle', ['suspension'], [0.71484375, 0.73046875, 0.75, 0.7734375, 0.79296875]],
    ['steer.reverse', ['suspension'], [0.58984375, 0.609375, 0.625, 0.640625, 0.66015625]],
    ['grip.lossSpeed', ['tires'], [416, 464, 512, 560, 608]],
    ['maxSpeed', ['engine'], [1128, 1164, 1184, 1220, 1256]],
    ['accel', ['engine'], [37, 31, 23, 21, 19]],
    ['reverseSpeed', ['engine'], [852, 878, 896, 914, 931]],
    ['reverseAccel', ['engine'], [90, 81, 72, 64, 59]],
    ['brake', [], [23, 23, 23, 23, 23]],
    ['coast', ['engine'], [13, 10, 6, 4, 3]],
  ],
  mbt: [
    ['armor.front', ['front'], [243, 302, 366, 416, 461]],
    ['armor.rear', ['rear'], [225, 272, 310, 352, 386]],
    ['charge', ['battery'], [16, 20, 24, 28, 32]],
    ['steer.amount', ['suspension'], [18, 19, 20, 21, 22]],
    ['maxSpeed', ['engine'], [752, 770, 788, 806, 824]],
    ['accel', ['engine'], [72, 64, 56, 48, 40]],
    ['reverseSpeed', ['engine'], [544, 576, 608, 624, 640]],
    ['reverseAccel', ['engine'], [137, 122, 107, 92, 77]],
    ['coast', ['engine'], [44, 40, 36, 32, 28]],
  ],
  rally: [
    ['armor.front', ['front'], [169, 214, 259, 295, 330]],
    ['armor.rear', ['rear'], [144, 151, 156, 160, 168]],
    ['charge', ['battery'], [16, 20, 24, 28, 32]],
    ['steer.amount', ['suspension'], [19, 21, 22, 23, 25]],
    ['grip.base', ['tires'], [6, 7, 8, 9, 10]],
    ['steer.high', ['suspension'], [49, 52, 54, 57, 60]],
    ['steer.low', ['suspension'], [60, 64, 68, 72, 76]],
    ['steer.throttle', ['suspension'], [0.7421875, 0.76953125, 0.796875, 0.82421875, 0.8515625]],
    ['steer.reverse', ['suspension'], [0.6875, 0.7109375, 0.734375, 0.7578125, 0.78125]],
    ['grip.lossSpeed', ['tires'], [832, 872, 912, 952, 992]],
    ['maxSpeed', ['engine'], [1422, 1435, 1456, 1473, 1492]],
    ['accel', ['engine'], [29, 25, 21, 19, 17]],
    ['reverseSpeed', ['engine'], [1108, 1134, 1152, 1170, 1187]],
    ['reverseAccel', ['engine'], [98, 88, 81, 75, 67]],
    ['brake', [], [72, 72, 72, 72, 72]],
    ['coast', ['engine'], [18, 14, 11, 9, 7]],
  ],
  mcannon: [
    ['armor.front', ['front'], [38, 52, 66, 80, 94]],
    ['armor.rear', ['rear'], [38, 52, 66, 80, 94]],
    ['charge', ['battery'], [16, 20, 24, 28, 32]],
    ['steer.amount', ['suspension'], [2, 3, 4, 5, 6]],
    ['thrust', ['engine', 'tires'], [215, 225, 234, 242, 249]],
    ['maxSpeed', ['engine'], [976, 984, 992, 1000, 1008]],
    ['coast', ['engine'], [20, 19, 18, 17, 16]],
  ],
  hover: [
    ['armor.front', ['front'], [18, 33, 48, 63, 78]],
    ['armor.rear', ['rear'], [8, 14, 18, 24, 31]],
    ['charge', ['battery'], [16, 20, 24, 28, 32]],
    ['steer.amount', ['engine'], [2, 3, 4, 5, 6]],
    ['grip.pull', ['engine'], [6, 4, 3, 3, 2]],
    ['maxSpeed', ['engine'], [1080, 1092, 1104, 1116, 1128]],
    ['reverseSpeed', ['engine'], [1080, 1092, 1104, 1116, 1128]],
    ['accel', ['engine'], [58, 54, 50, 46, 42]],
    ['reverseAccel', ['engine'], [58, 54, 50, 46, 42]],
    ['coast', ['engine'], [26, 23, 20, 17, 14]],
  ],
  roller: [
    ['armor.front', ['front'], [249, 330, 404, 488, 550]],
    ['armor.rear', ['rear'], [168, 209, 256, 298, 340]],
    ['charge', ['battery'], [16, 20, 24, 28, 32]],
    ['steer.amount', ['suspension'], [10, 11, 11, 12, 12]],
    ['grip.base', ['tires'], [5, 6, 7, 8, 9]],
    ['steer.high', ['suspension'], [66, 71, 76, 81, 86]],
    ['steer.low', ['suspension'], [73, 79, 85, 91, 97]],
    ['steer.throttle', ['suspension'], [0.921875, 0.94140625, 0.96484375, 0.98828125, 1.01171875]],
    ['steer.reverse', ['suspension'], [0.8046875, 0.828125, 0.8515625, 0.875, 0.8984375]],
    ['grip.lossSpeed', ['tires'], [560, 576, 592, 608, 624]],
    ['maxSpeed', ['engine'], [1468, 1496, 1536, 1568, 1612]],
    ['accel', ['engine'], [11, 9, 7, 6, 5]],
    ['reverseSpeed', ['engine'], [524, 534, 544, 554, 564]],
    ['reverseAccel', ['engine'], [66, 58, 52, 46, 41]],
    ['brake', [], [11, 11, 11, 11, 11]],
    ['coast', ['engine'], [5, 4, 3, 3, 2]],
  ],
  tkreis: [
    ['armor.front', ['front'], [323, 338, 352, 366, 381]],
    ['armor.rear', ['rear'], [323, 338, 352, 366, 381]],
    ['charge', ['battery'], [21, 25, 29, 33, 37]],
    ['steer.amount', ['suspension'], [1, 2, 3, 4, 5]],
    ['thrust', ['engine', 'tires'], [138, 137, 136, 134, 131]],
    ['maxSpeed', ['engine'], [1000, 1012, 1024, 1036, 1048]],
    ['coast', ['engine'], [12, 11, 9, 7, 5]],
  ],
  trike: [
    ['armor.front', ['front'], [192, 216, 240, 264, 288]],
    ['armor.rear', ['rear'], [384, 408, 432, 456, 480]],
    ['charge', ['battery'], [21, 25, 29, 33, 37]],
    ['steer.amount', ['suspension'], [31, 33, 36, 38, 39]],
    ['grip.base', ['tires'], [6, 7, 8, 9, 10]],
    ['steer.high', [], [38, 38, 38, 38, 38]],
    ['steer.low', ['suspension'], [57, 61, 64, 69, 73]],
    ['steer.throttle', ['suspension'], [0.71484375, 0.73046875, 0.75, 0.7734375, 0.79296875]],
    ['steer.reverse', ['suspension'], [0.58984375, 0.609375, 0.625, 0.640625, 0.66015625]],
    ['grip.lossSpeed', ['tires'], [416, 464, 512, 560, 608]],
    ['maxSpeed', ['engine'], [1128, 1164, 1184, 1220, 1256]],
    ['accel', ['engine'], [37, 31, 23, 21, 19]],
    ['reverseSpeed', ['engine'], [852, 878, 896, 914, 931]],
    ['reverseAccel', ['engine'], [90, 81, 72, 64, 59]],
    ['brake', [], [23, 23, 23, 23, 23]],
    ['coast', ['engine'], [13, 10, 6, 4, 3]],
  ],
  bus: [
    ['armor.front', ['front'], [368, 416, 464, 512, 560]],
    ['armor.rear', ['rear'], [320, 368, 416, 464, 512]],
    ['charge', ['battery'], [32, 35, 38, 41, 44]],
    ['steer.amount', ['suspension'], [27, 28, 29, 30, 31]],
    ['grip.base', ['tires'], [7, 8, 9, 10, 11]],
    ['steer.high', ['suspension'], [78, 81, 85, 89, 92]],
    ['steer.low', ['suspension'], [77, 82, 87, 93, 99]],
    ['steer.throttle', ['suspension'], [0.89453125, 0.91796875, 0.94140625, 0.96484375, 0.98828125]],
    ['steer.reverse', ['suspension'], [0.8203125, 0.84375, 0.8671875, 0.890625, 0.9140625]],
    ['grip.lossSpeed', ['tires'], [952, 972, 992, 1012, 1032]],
    ['maxSpeed', ['engine'], [1040, 1088, 1120, 1152, 1200]],
    ['accel', ['engine'], [76, 69, 62, 55, 48]],
    ['reverseSpeed', ['engine'], [796, 816, 832, 848, 864]],
    ['reverseAccel', ['engine'], [92, 86, 80, 74, 68]],
    ['brake', [], [148, 148, 148, 148, 148]],
    ['coast', ['engine'], [21, 20, 18, 17, 16]],
  ],
};

const SLOT_IDS = ['front', 'rear', 'engine', 'tires', 'suspension', 'battery'];
const statOf = (spec, path) => path.split('.').reduce((value, key) => value[key], spec);
const levelsOf = (drivers, level) => Object.fromEntries(SLOT_IDS.map(id => [id, drivers.includes(id) ? level : 3]));

test('改造：各車各級數值和原作資料一致', () => {
  const tuning = defaultTuning();
  for (const [car, rows] of Object.entries(ORIGINAL_LEVELS)) {
    for (const [path, drivers, values] of rows) {
      // 原作有、但這台車拿掉的項目（M CANNON、T KREIS 的後裝甲）不比對。
      if (!drivers.every(id => upgradeSlots(car).some(slot => slot.id === id))) continue;
      for (let level = 1; level <= 5; level++) {
        // 沒有任何項目影響的欄位，全部改到 level 也不變。
        const levels = levelsOf(drivers.length ? drivers : SLOT_IDS, level);
        assert.equal(statOf(carSpec(tuning, car, levels), path), values[level - 1], `${car} ${path} ${level} 級`);
      }
    }
  }
});

test('改造：全方向車的推進力是引擎 × 輪胎，25 種組合都和原作一樣', () => {
  const grids = {
    mcannon: [[215, 230, 246, 261, 276], [210, 225, 240, 255, 270], [204, 219, 234, 248, 263], [199, 213, 228, 242, 256], [194, 208, 222, 235, 249]],
    tkreis: [[138, 144, 150, 155, 161], [131, 137, 143, 148, 154], [125, 130, 136, 141, 146], [118, 123, 129, 134, 139], [112, 117, 122, 126, 131]],
  };
  for (const [car, grid] of Object.entries(grids)) {
    grid.forEach((row, engine) => row.forEach((thrust, tires) => {
      assert.equal(carSpec(defaultTuning(), car, { engine: engine + 1, tires: tires + 1 }).thrust, thrust, `${car} 引擎 ${engine + 1} 輪胎 ${tires + 1}`);
    }));
  }
});

test('改造：裝甲與電池改重量，裝甲越高越重', () => {
  const tuning = defaultTuning();
  const weight = (car, levels) => carSpec(tuning, car, levels).weight - tuning.cars[car].weight;
  const each = (car, slot) => [1, 2, 3, 4, 5].map(level => weight(car, { [slot]: level }));
  assert.deepEqual(each('buggy', 'front'), [-8, -4, 0, 8, 16]);
  assert.deepEqual(each('buggy', 'rear'), [-5, -3, 0, 5, 10]);
  assert.deepEqual(each('mbt', 'rear'), [-10, -5, 0, 5, 10]);
  for (const car of ALL_CARS) {
    assert.deepEqual(each(car, 'battery'), [-13, -5, 0, 8, 20], car);
    for (const { id: slot } of upgradeSlots(car).filter(({ id }) => id === 'front' || id === 'rear')) assert.ok(each(car, slot).every((value, i, all) => !i || value > all[i - 1]), car + ' ' + slot);
  }
  assert.equal(weight('buggy', { front: 5, rear: 5, battery: 5 }), 16 + 10 + 20);
});

test('改造：坦克沒有輪胎，氣墊車沒有懸吊與輪胎，只有前碰撞區的車沒有後裝甲', () => {
  const slotsOf = car => upgradeSlots(car).map(slot => slot.id);
  assert.deepEqual(slotsOf('buggy'), SLOT_IDS);
  assert.deepEqual(slotsOf('mbt'), ['front', 'rear', 'engine', 'suspension', 'battery']);
  assert.deepEqual(slotsOf('hover'), ['front', 'rear', 'engine', 'battery']);
  for (const car of ['mcannon', 'tkreis']) assert.deepEqual(slotsOf(car), SLOT_IDS.filter(id => id !== 'rear'), car);
  const session = new Session({ ...profile, car: 'hover' }, 1, seeded(51));
  session.start();
  session.enter(session.route[3][0]);
  const [player] = session.players;
  player.money = 99999;
  for (const slot of ['tires', 'suspension', 'wings', '__proto__', undefined]) session.dispatch('host', { type: 'upgrade', slot, level: 5 });
  assert.equal(player.money, 99999);
  const html = campaign(session.view('host'), '', uiFor());
  assert.deepEqual([...new Set([...html.matchAll(/data-act="upgrade" data-slot="(\w+)"/g)].map(match => match[1]))], slotsOf('hover'));
});

// 商店畫面上某一項的五顆按鈕：[等級, 文字, 能不能按]。
const upgradeButtons = (session, slot, id = 'host') => [...campaign(session.view(id), '', uiFor())
  .matchAll(/<button[^>]*data-act="upgrade" data-slot="(\w+)" data-level="(\d)"[^>]*?( disabled)?><b>\d<\/b><small>([^<]+)</g)]
  .filter(match => match[1] === slot).map(match => [Number(match[2]), match[4], !match[3]]);

test('改造：照原作價差付錢，降級退錢；錢不夠或等級不對不能改', () => {
  const session = shopping();
  const [player] = session.players;
  const upgrade = (slot, level) => session.dispatch('host', { type: 'upgrade', slot, level });
  assert.deepEqual(player.upgrades, { front: 3, rear: 3, engine: 3, tires: 3, suspension: 3, battery: 3 });
  player.money = 1000;
  assert.deepEqual(upgradeButtons(session, 'front'), [[1, '退 2,500', true], [2, '退 1,000', true], [3, '目前', false], [4, '1,000', true], [5, '5,000', false]]);
  upgrade('front', 5);
  for (const level of [0, 6, 3, 4.5, '4', undefined]) upgrade('front', level);
  assert.deepEqual([player.money, player.upgrades.front], [1000, 3]);
  upgrade('front', 4);
  assert.deepEqual([player.money, player.upgrades.front], [0, 4]);
  upgrade('front', 1);
  assert.deepEqual([player.money, player.upgrades.front], [3500, 1], '4 級退回 1000，再往下退 2500');
  for (const slot of ['rear', 'engine', 'tires', 'suspension', 'battery']) upgrade(slot, 1);
  assert.equal(player.money, 3500 + 2500 + 2000 + 1000 + 2000 + 3000);
});

test('改造：只能在商店改；跨戰鬥保留，多人各改各的', () => {
  const session = shopping(2);
  const [host, guest] = session.players;
  host.money = 99999;
  session.dispatch('host', { type: 'upgrade', slot: 'front', level: 5 });
  session.dispatch('host', { type: 'upgrade', slot: 'engine', level: 5 });
  assert.deepEqual([guest.upgrades.front, guest.money], [3, 0]);
  assert.equal(session.view('host').self.upgrades.front, 5);
  session.dispatch('host', { type: 'leaveShop' });
  const money = host.money;
  session.dispatch('host', { type: 'upgrade', slot: 'rear', level: 5 });
  assert.deepEqual([host.money, host.upgrades.rear], [money, 3], '離開商店就不能改');
  // 試車場的車立即用改造後的數值。
  assert.equal(session.mapBattle.cars.find(car => car.id === 'host').armor.front, 190);
  session.dispatch('guest-1', { type: 'leaveShop' });
  assert.match(campaign(session.view('host'), '', uiFor()), /改造　前裝甲 5 級・引擎 5 級/);

  for (let round = 0; round < 2; round++) {
    const battle = fight(session);
    const [one, two] = battle.cars.filter(car => car.team === 0);
    const base = defaultTuning().cars.buggy;
    assert.deepEqual([one.armor.front, one.maxSpeed, two.armor.front, two.maxSpeed], [190, 1256, base.armor.front, base.maxSpeed]);
    assert.equal(one.weight - two.weight, 16 + sumWeight(host) - sumWeight(guest));
    for (const car of battle.cars.filter(car => car.team === 1)) assert.equal(car.armor.front, defaultTuning().cars[car.kind].armor.front, '敵車不受影響');
    winBattle(session);
  }
  assert.equal(session.view('host').battle?.cars[0].spec, undefined, '車的整份數值不放進畫面資料');
  session.dispatch('host', { type: 'exit' });
  assert.equal(session.players[0].upgrades.front, 3, '回車庫重新開始');
});

test('改造：電池充電快慢與金手指的調整都算進去', () => {
  const session = shopping(1, { cars: { buggy: { armor: { front: 200 } } } });
  const [player] = session.players;
  player.money = 99999;
  session.dispatch('host', { type: 'upgrade', slot: 'front', level: 5 });
  session.dispatch('host', { type: 'upgrade', slot: 'battery', level: 5 });
  const battle = fight(session);
  const own = battle.cars.find(car => car.team === 0);
  assert.equal(own.armor.front, 200 + (190 - 144), '金手指改了車種數值，各級跟著平移');
  assert.equal(own.spec.charge, 32);
  const before = own.battery;
  battle.recharge(own);
  assert.equal(own.battery - before, 32);
  session.setTuning({ economy: { upgradePrices: { front: [0, 0, 0, 7, 9] } } });
  session.enter(session.route[3][0]);
  const money = player.money;
  session.dispatch('host', { type: 'upgrade', slot: 'front', level: 4 });
  assert.equal(player.money, money + 2, '9 換到 7 退 2');
});
