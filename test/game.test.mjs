import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARENAS, CELL, GRID, arenaBlocked, arenaById, terrainAt } from '../game/arena.mjs';
import { Battle } from '../game/battle.mjs';
import { CAMERA_MODES, battleCamera, cameraFocus, cameraView, canvasFit, canvasToClient, canvasToWorld, clientToCanvas, worldToCanvas } from '../game/camera.mjs';
import { CARS, DEFAULT_KEYS, DEFAULT_MESSAGES, GEAR, GIFT_POOL, GIFTS, LEGACY_GROWTH, WEAPONS, configFrom, defaultTuning, makeRoute, mergeTuning } from '../game/catalog.mjs';
import { Session } from '../game/session.mjs';
import { versionMismatch } from '../game/network.mjs';
import { ammoDialog, battleCursorPoint, battleHUD, campaign, cheatPanel, inviteCode, itemTooltip, lobby, projectRouteCursor, quickDirection, quickWheel, settings, tapCounter } from '../game/ui.mjs';

const profile = { name: '車手', car: 'dart', starter: 'rivet', slot: 1 };
const neutralInput = { type: 'input', throttle: 0, turn: 0, fire: 0, press: 0 };
const ownShots = view => view.battle.shots.filter(shot => shot.mode !== 'enemy');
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
    session.dispatch(player.id, { type: 'gift', id: player.options[0] });
    if (player.pendingGift) session.dispatch(player.id, { type: 'giftItem', group: 0, index: 0 });
  }
  assert.equal(session.phase, 'map');
  return session;
}

function fight(session) {
  session.enter(session.route.flat().find(node => node.type === 'normal'));
  assert.equal(session.phase, 'battle');
  session.battle.started = 0;
  for (const car of session.battle.cars.filter(car => car.team === 1)) car.attack = 99;
  return session.battle;
}

function frames(session, count) {
  for (let frame = 0; frame < count; frame++) session.step(1 / 60);
}

test('15 層地圖可從每條岔路抵達固定寶箱、據點和 BOSS', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const route = makeRoute(seeded(seed));
    assert.equal(route.length, 15);
    for (const [index, type] of [[0, 'traveler'], [7, 'treasure'], [13, 'camp'], [14, 'boss']]) {
      assert.equal(route[index].length, 1);
      assert.equal(route[index][0].type, type);
    }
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
      assert.equal(session.phase, 'reward');
      const player = session.players[0];
      session.dispatch('host', { type: 'reward', key: player.options[0] });
      if (player.bag.length) {
        const id = player.bag[0].id;
        session.dispatch('host', { type: 'equip', id, slot: 0 });
        assert.equal(player.slots[0].id, id);
      }
    } else if (session.phase === 'camp') {
      session.dispatch('host', { type: 'camp', action: 'repair' });
    } else if (session.phase === 'treasure') {
      assert.equal(session.treasures.length, 3);
      session.dispatch('host', { type: 'treasure', id: session.treasures[0].id });
    }
    assert.equal(session.phase, 'map');
  }
  assert.equal(session.phase, 'end');
  assert.equal(session.outcome, 'win');
  session.dispatch('host', { type: 'exit' });
  assert.equal(session.phase, 'lobby');
  assert.equal(session.players[0].slots.filter(Boolean).length, 1);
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

test('武器按鍵對應獨立前後欄，轉向與起步倍率均為 3', () => {
  assert.equal(CARS.dart.accel / CARS.ram.accel, 3);
  assert.ok(Math.abs(CARS.dart.steer / CARS.ram.steer - 3) < 1e-9);
  const session = new Session(profile);
  const player = session.players[0];
  player.slots[5] = session.item('scatter');
  const battle = new Battle([player], 1, 'test', 0, seeded(12));
  battle.setInput('host', { throttle: 0, turn: 0, aim: null, fire: 0, press: (1 << 1) | (1 << 5) });
  battle.step(1 / 60);
  assert.equal(battle.shots.length, 6);
  assert.equal(battle.shots.filter(shot => Math.cos(shot.angle) > 0).length, 1);
  assert.equal(battle.shots.filter(shot => Math.cos(shot.angle) < 0).length, 5);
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
    for (let boss = 0; boss < 3; boss++) check(new Battle(players.slice(0, size), 15, 'boss', boss, seeded(boss)), `${size} 人 BOSS ${boss}`);
  }
  const spider = new Battle(players.slice(0, 1), 15, 'boss', 2, seeded(3));
  spider.started = 0;
  for (let frame = 0; frame < 60 * 20; frame++) {
    spider.cars.find(car => car.team === 0).hp = 999;
    spider.step(1 / 60);
    for (const car of spider.cars.filter(entry => entry.team === 1 && entry.hp > 0)) assert.ok(!spider.blocked(car.x, car.y, car.radius), `蛛后召喚的 ${car.kind} 卡牆`);
  }
});

test('戰鬥中可以救援，單人倒下則結束', () => {
  const session = start(2);
  session.enter(session.route[3][0]);
  const battle = session.battle;
  const [one, two] = battle.cars.filter(car => car.team === 0);
  battle.started = 0;
  one.hp = 0;
  two.x = one.x + 35;
  two.y = one.y;
  for (const opponent of battle.cars.filter(car => car.team === 1)) opponent.attack = 99;
  for (let frame = 0; frame < 157; frame++) battle.step(1 / 60);
  assert.ok(one.hp > 0);
  assert.ok(one.hp <= one.maxHp * .26);
  const solo = start();
  solo.enter(solo.route[2][0]);
  solo.battle.cars[0].hp = 0;
  solo.battle.started = 0;
  solo.step(1 / 60);
  assert.equal(solo.outcome, 'loss');
});


test('通用彈藥：多包自動併成一個總量，補到上限、用完歸零，戰鬥中不能使用', () => {
  const session = start();
  const player = session.players[0];
  session.supply(player);
  assert.equal(player.ammo, 12);
  session.supply(player);
  assert.equal(player.ammo, 24);
  player.ammo = 12;

  const flare = session.item('flare');
  flare.ammo = 7;
  player.bag.push(flare);
  session.dispatch('host', { type: 'useAmmo', weapon: flare.id });
  assert.equal(flare.ammo, 10);
  assert.equal(player.ammo, 9);

  session.dispatch('host', { type: 'useAmmo', weapon: flare.id });
  assert.equal(flare.ammo, 10);
  assert.equal(player.ammo, 9);

  const rotor = session.item('rotor');
  rotor.ammo = 0;
  player.bag.push(rotor);
  session.dispatch('host', { type: 'useAmmo', weapon: rotor.id });
  assert.equal(rotor.ammo, 9);
  assert.equal(player.ammo, 0);

  session.supply(player);
  const starter = player.slots.find(Boolean);
  session.dispatch('host', { type: 'useAmmo', weapon: starter.id });
  assert.equal(player.ammo, 12);

  session.enter(session.route[3][0]);
  assert.equal(session.phase, 'battle');
  rotor.ammo = 0;
  session.dispatch('host', { type: 'useAmmo', weapon: rotor.id });
  assert.equal(rotor.ammo, 0);
  assert.equal(player.ammo, 12);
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
  for (const key of ['flare', 'rotor', 'shield']) player.bag.push(session.item(key));
  assert.equal(cells().length, 3);
  assert.ok(cells().every(cell => !cell.includes('bag-empty')));
  player.bag.push(session.item('hound'));
  assert.equal(cells().length, 6);
  assert.equal(cells().filter(cell => cell.includes('bag-empty')).length, 2);
});

test('背包：武器格只有圖示，名稱在 aria-label，等級大於 1 才有「＋N」，每種武器都有圖示', () => {
  const session = start();
  const { player, cells } = bagOf(session);
  for (const key of Object.keys(WEAPONS)) player.bag.push(session.item(key));
  const hound = player.bag.find(item => item.key === 'hound');
  hound.level = 3;
  const all = cells();
  assert.equal(all.filter(cell => cell.includes('<svg')).length, Object.keys(WEAPONS).length);
  const cell = all.find(entry => entry.includes('獵犬錐'));
  assert.match(cell, /aria-label="獵犬錐 ＋2"/);
  assert.match(cell, new RegExp(`data-tooltip="weapon" data-item="${hound.id}"`));
  assert.match(cell, /draggable="true"/);
  assert.doesNotMatch(cell, />\s*獵犬錐\s*</);
  assert.match(cell, /＋2<\/small>/);
  assert.equal(all.filter(entry => entry.includes('＋')).length, 1);
});

test('背包：通用彈藥永遠只佔最後一格，圖示加「×總發數」', () => {
  const session = start();
  const { player, cells } = bagOf(session);
  player.bag.push(session.item('flare'));
  session.supply(player);
  session.supply(player);
  const all = cells();
  assert.equal(all.filter(cell => cell.includes('data-act="ammo-open"')).length, 1);
  const ammo = all.find(cell => cell.includes('data-act="ammo-open"'));
  assert.equal(all.indexOf(ammo), 1);
  assert.match(ammo, /<svg/);
  assert.match(ammo, /×24<\/small>/);
  assert.match(ammo, /aria-label="通用彈藥 ×24"/);
  assert.match(ammo, /data-tooltip="ammo"/);
});

test('提示：通用彈藥顯示總發數與用法', () => {
  const session = start();
  const player = session.players[0];
  player.ammo = 12;
  const html = itemTooltip(session.view('host'), { dataset: { tooltip: 'ammo' } });
  assert.match(html, /通用彈藥/);
  assert.match(html, /共 12 發/);
  assert.match(html, /點擊選擇要補給的武器/);
});

test('補給對話框：列出缺彈的武器，彈藥用完或沒有可補的武器就是空的', () => {
  const session = start();
  const { player } = bagOf(session);
  const view = () => session.view('host');
  assert.equal(ammoDialog(view()), '');
  player.ammo = 12;
  assert.equal(ammoDialog(view()), '');
  const flare = session.item('flare');
  flare.ammo = 7;
  player.bag.push(flare);
  const html = ammoDialog(view());
  assert.match(html, /選擇要補給的武器/);
  assert.match(html, new RegExp(`data-act="ammo-target"[^>]*data-item="${flare.id}"`));
  assert.match(html, /7\/10 ＋3/);
  assert.match(html, /data-act="ammo-close"/);
  assert.match(html, /共 12 發/);
  player.ammo = 0;
  assert.equal(ammoDialog(view()), '');
});

test('邀請碼：大廳與斷線提示的邀請碼是點擊即複製的按鈕', () => {
  assert.match(inviteCode('ROOM01'), /<button type="button" class="invite-code" data-act="copy" title="點擊複製">ROOM01<\/button>/);
  const session = new Session(profile, 2, seeded(51));
  const html = lobby(session.view('host'), 'ROOM01', uiFor());
  assert.match(html, /class="invite-code" data-act="copy"[^>]*>ROOM01</);
});

test('選完的玩家在地圖等待，可先使用彈藥包與選路', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  assert.equal(session.phase, 'traveler');
  const host = session.players[0];
  session.dispatch('host', { type: 'gift', id: host.options[0] });
  if (host.pendingGift) session.dispatch('host', { type: 'giftItem', group: 0, index: 0 });
  assert.equal(host.done, true);
  assert.equal(session.phase, 'traveler');
  const view = session.view('host');
  assert.equal(view.phase, 'map');
  assert.equal(view.waitingForChoices, true);
  assert.equal(session.view('guest-1').phase, 'traveler');
  assert.equal(session.view('guest-1').waitingForChoices, false);

  session.supply(host);
  const weapon = session.item('rotor');
  weapon.ammo = 0;
  host.bag.push(weapon);
  session.dispatch('host', { type: 'useAmmo', weapon: weapon.id });
  assert.equal(weapon.ammo, 12);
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

  session.enter(session.route[3][0]);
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
  const rotor = session.item('rotor');
  rotor.ammo = 5;
  player.bag.push(rotor);
  const view = () => session.view('host');
  const tip = dataset => itemTooltip(view(), { dataset });

  const plain = tip({ tooltip: 'weapon', item: String(rotor.id) });
  assert.match(plain, /飛輪刃/);
  assert.match(plain, /<dd>5 \/ 13 發<\/dd>/);
  assert.doesNotMatch(plain, /upgrade-compare|<dt>等級<\/dt>/);

  const stale = tip({ tooltip: 'upgrade', item: String(rotor.id) });
  assert.doesNotMatch(stale, /upgrade-compare/);
  assert.match(stale, /<dd>38<\/dd>/);

  assert.equal(tip({ tooltip: 'gear', key: 'coil' }), '');
  assert.equal(tip({ tooltip: 'gear', key: 'missing' }), '');
  assert.match(tip({ tooltip: 'weapon-offer', weapon: 'flare' }), /10 \/ 10 發/);
  assert.equal(tip({ tooltip: 'weapon', item: '99999' }), '');
});

test('提示：護罩顯示持續時間（不含升級），戰鬥中讀取即時彈藥', () => {
  const session = start();
  const player = session.players[0];
  const shield = session.item('shield');
  player.bag.push(shield);
  const compare = itemTooltip(session.view('host'), { dataset: { tooltip: 'upgrade', item: String(shield.id) } });
  assert.match(compare, /護罩持續時間/);
  assert.match(compare, /<dd>1\.85 秒<\/dd>/);
  assert.doesNotMatch(compare, /upgrade-compare/);

  session.enter(session.route[3][0]);
  assert.equal(session.phase, 'battle');
  const view = session.view('host');
  const gun = view.battle.cars.find(car => car.id === 'host').guns.find(Boolean);
  const html = itemTooltip(view, { dataset: { tooltip: 'battle-weapon', item: String(gun.id) } });
  assert.match(html, /鉚釘槍/);
  assert.match(html, /<dd>無限<\/dd>/);
  assert.equal(itemTooltip(view, { dataset: { tooltip: 'battle-weapon', item: '99999' } }), '');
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

test('自動開火：無限彈藥武器預設開啟，不按鍵也朝前後排各自的方向射擊', () => {
  const session = start();
  const player = session.players[0];
  const back = session.item('scatter');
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

test('自動開火：重型武器不會自動開火，切換訊息對它無效', () => {
  const session = start();
  const player = session.players[0];
  const flare = session.item('flare');
  player.slots[0] = flare;
  session.dispatch('host', { type: 'autoFire', id: flare.id, on: true });
  assert.notEqual(flare.auto, true);
  session.dispatch('host', { type: 'autoFire', id: player.slots[1].id, on: false });
  const battle = fight(session);
  session.dispatch('host', { type: 'autoFire', id: flare.id, on: true });
  session.dispatch('host', neutralInput);
  frames(session, 60);
  assert.equal(ownShots(session.view('host')).length, 0);
  assert.equal(battle.cars.find(car => car.id === 'host').guns[0].ammo, 10);
});

test('自動開火：開關跟著武器走，換格、收進背包、戰鬥中切換都保留', () => {
  const session = start();
  const player = session.players[0];
  const starter = player.slots[1];
  const spare = session.item('scatter');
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
  assert.equal(session.phase, 'reward');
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

test('自動開火開關：裝備格與戰鬥 HUD 的無限彈藥武器有開關並反映狀態，重型武器沒有', () => {
  const session = start();
  const player = session.players[0];
  const flare = session.item('flare');
  const scatter = session.item('scatter');
  player.slots[0] = flare;
  player.slots[4] = scatter;
  session.dispatch('host', { type: 'autoFire', id: scatter.id, on: false });
  const ui = uiFor();
  const map = campaign(session.view('host'), '', ui);
  assert.equal(autoToggle(map, player.slots[1].id), 'true');
  assert.equal(autoToggle(map, scatter.id), 'false');
  assert.equal(autoToggle(map, flare.id), undefined);
  assert.equal(map.match(/data-act="auto-fire"/g).length, 2);

  fight(session);
  const hud = battleHUD(session.view('host'), ui.config.keys.keys.slots);
  assert.equal(autoToggle(hud, player.slots[1].id), 'true');
  assert.equal(autoToggle(hud, scatter.id), 'false');
  assert.equal(autoToggle(hud, flare.id), undefined);
  assert.equal(hud.match(/data-act="auto-fire"/g).length, 2);
});

test('大廳起始武器的自動開火偏好：預設開啟，個人設定關閉後開局維持關閉', () => {
  const plain = start();
  assert.equal(plain.players[0].slots[1].auto, true);

  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1', auto: false });
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  session.dispatch('host', { type: 'profile', profile: { ...profile, starter: 'scatter' } });
  session.dispatch('host', neutralInput);
  session.step(1 / 60);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[1].auto, false);
  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  assert.equal(session.phase, 'traveler');
  for (const player of session.players) assert.equal(player.slots.find(Boolean).auto, false);
  assert.equal(session.players[0].slots[1].key, 'scatter');
});

test('大廳起始武器的自動開火偏好：已準備的玩家不能再修改', () => {
  const session = new Session(profile, 2, seeded(51));
  session.dispatch('host', { type: 'ready' });
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  session.dispatch('host', { type: 'autoFire', id: session.players[0].starterItem.id, on: false });
  assert.equal(session.players[0].starterItem.auto, true);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[1].auto, true);
});

test('大廳起始武器格有自動開火開關，並反映目前的偏好', () => {
  const session = new Session(profile, 1, seeded(51));
  const ui = uiFor();
  const id = session.players[0].starterItem.id;
  assert.equal(autoToggle(lobby(session.view('host'), '', ui), id), 'true');
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  const html = lobby(session.view('host'), '', ui);
  assert.equal(autoToggle(html, id), 'false');
  assert.equal(html.match(/data-act="auto-fire"/g).length, 1);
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

test('路線圖試車場：試射重型武器不扣真實彈藥', () => {
  const session = start();
  const player = session.players[0];
  const flare = session.item('flare');
  player.bag.push(flare);
  session.dispatch('host', { type: 'equip', id: flare.id, slot: 0 });
  session.dispatch('host', { ...neutralInput, press: 1 });
  frames(session, 1);
  assert.equal(ownCar(session).guns[0].ammo, 9);
  assert.equal(flare.ammo, 10);
});

test('路線圖試車場：多人時只有已回到路線圖的玩家在場上，暫停時停止推進', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  ['host', 'guest-1'].forEach(id => session.dispatch(id, { type: 'ready' }));
  session.step(3.1);
  const finish = id => {
    const player = session.players.find(entry => entry.id === id);
    session.dispatch(id, { type: 'gift', id: player.options[0] });
    if (player.pendingGift) session.dispatch(id, { type: 'giftItem', group: 0, index: 0 });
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
  session.enter(session.route.flat().find(node => node.type === 'camp'));
  assert.equal(session.view('host').battle, undefined);
  session.dispatch('host', { type: 'camp', action: 'repair' });
  assert.equal(session.phase, 'map');
  assert.equal(ownCar(session).x, from.x);
  assert.equal(ownCar(session).y, from.y);
});

test('路線圖試車場：換裝後試車場裡的車武器同步更新', () => {
  const session = start();
  const player = session.players[0];
  const scatter = session.item('scatter');
  player.bag.push(scatter);
  session.dispatch('host', { ...neutralInput, throttle: 1 });
  frames(session, 30);
  const moved = { ...ownCar(session) };
  session.dispatch('host', { type: 'equip', id: scatter.id, slot: 3 });
  assert.equal(ownCar(session).guns[3].id, scatter.id);
  assert.equal(ownCar(session).x, moved.x);
  assert.equal(ownCar(session).y, moved.y);
  session.dispatch('host', { type: 'autoFire', id: scatter.id, on: false });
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
  session.dispatch('host', { type: 'gift', id: host.options[0] });
  if (host.pendingGift) session.dispatch('host', { type: 'giftItem', group: 0, index: 0 });
  take('map');
  session.enter(session.route[7][0]);
  assert.equal(session.phase, 'treasure');
  take('treasure');
  session.enter(session.route.flat().find(node => node.type === 'camp'));
  take('camp');
  const battle = fight(session);
  take('battle');
  for (const car of battle.cars.filter(car => car.team === 1)) car.hp = 0;
  frames(session, 1);
  assert.equal(session.phase, 'reward');
  take('reward');
  fight(session).cars.find(car => car.id === 'host').hp = 0;
  frames(session, 1);
  assert.equal(session.phase, 'end');
  take('end');
  return html;
}

test('聊天室：有房間時，大廳、路線圖、選擇畫面與結算畫面都有聊天室', () => {
  const html = screens();
  for (const name of ['lobby', 'map', 'traveler', 'treasure', 'camp', 'reward', 'end']) {
    assert.equal(html[name].match(/id="chat-form"/g)?.length, 1, name);
  }
  assert.match(html.map, /practice-layout has-chat/);
});

test('聊天室：戰鬥中和單人時不顯示', () => {
  const html = screens();
  assert.doesNotMatch(html.battle, /id="chat-form"/);
  for (const name of ['lobby', 'map', 'traveler', 'treasure', 'camp', 'reward', 'battle', 'end']) {
    assert.doesNotMatch(html[name + '-solo'], /id="chat-form"/, name);
  }
});

test('每個程式檔都帶版本號載入，避免混用快取裡的舊檔', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const html = await readFile(new URL('../game/index.html', import.meta.url), 'utf8');
  const listed = JSON.parse(html.match(/const files = (\[[^\]]*\])/)[1].replaceAll("'", '"'));
  const modules = (await readdir(new URL('../game/', import.meta.url))).filter(name => name.endsWith('.mjs') && name !== 'clock.mjs');
  const arenas = (await readdir(new URL('../game/arenas/', import.meta.url))).filter(name => name.endsWith('.mjs'));
  assert.deepEqual([...listed].sort(), [...modules.map(name => name.replace('.mjs', '')), ...arenas.map(name => 'arenas/' + name.replace('.mjs', ''))].sort());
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
    constructor() { this.open = false; this.bufferSize = 0; this.handlers = {}; this.other = null; }
    on(name, fn) { this.handlers[name] = fn; }
    emit(name, ...args) { this.handlers[name]?.(...args); }
    send(data) { const copy = structuredClone(data); setTimeout(() => this.other?.emit('data', copy), 1); }
    // 與 PeerJS 相同：open 時 close() 會同步觸發自己的 close 事件。
    close() { if (!this.open) return; this.open = false; this.emit('close'); setTimeout(() => { this.other.open = false; this.other.emit('close'); }, 1); }
  }
  class FakePeer {
    constructor(id) { this.id = id || 'guest-' + peers.size; this.handlers = {}; this.destroyed = false; peers.set(this.id, this); setTimeout(() => this.handlers.open?.(), 1); }
    on(name, fn) { this.handlers[name] = fn; }
    off() {}
    connect(id) {
      const mine = new Link();
      const theirs = new Link();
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

// enemyAt 是相對玩家車位置的偏移。
function houndFight(offset, houndSlot = 0) {
  const session = start();
  const player = session.players[0];
  const hound = session.item('hound');
  player.slots[houndSlot] = hound;
  session.dispatch('host', { type: 'autoFire', id: player.slots[1].id, on: false });
  const battle = fight(session);
  const [enemy] = battle.cars.filter(car => car.team === 1);
  battle.cars = battle.cars.filter(car => car.team === 0 || car === enemy);
  const own = battle.cars.find(car => car.id === 'host');
  Object.assign(enemy, { x: own.x + offset.x, y: own.y + offset.y });
  session.dispatch('host', neutralInput);
  const press = { ...neutralInput, press: 1 << houndSlot };
  const enemyHp = () => session.view('host').battle.cars.find(car => car.team === 1).hp;
  const gunAmmo = () => ownCar(session).guns[houndSlot].ammo;
  return { session, hound, enemy, press, enemyHp, gunAmmo };
}

test('獵犬錐：朝前射出後會轉向偏離車頭的敵人並命中', () => {
  const { session, enemy, press, enemyHp } = houndFight({ x: 133, y: 70 });
  const before = enemyHp();
  session.dispatch('host', press);
  frames(session, 40);
  assert.equal(enemyHp(), before - 34);
  assert.ok(enemy.hp > 0);
  assert.equal(ownShots(session.view('host')).length, 0);
});

test('獵犬錐：後排往後射，也會轉向前方的敵人', () => {
  const { session, press, enemyHp } = houndFight({ x: 133, y: -80 }, 4);
  const before = enemyHp();
  session.dispatch('host', press);
  frames(session, 1);
  assert.ok(ownShots(session.view('host')).some(shot => Math.cos(shot.angle) < 0));
  frames(session, 60);
  assert.equal(enemyHp(), before - 34);
});

test('獵犬錐：追不到敵人時約 0.7 秒後從戰場畫面消失', () => {
  const { session, press } = houndFight({ x: 1500, y: 0 });
  session.dispatch('host', press);
  frames(session, 1);
  const [shot] = ownShots(session.view('host'));
  assert.equal(shot.mode, 'homing');
  frames(session, 30);
  assert.equal(ownShots(session.view('host')).length, 1);
  frames(session, 15);
  assert.equal(ownShots(session.view('host')).length, 0);
});

test('獵犬錐：沒有自動開火開關，按住不會連射，每發扣 1 發彈藥', () => {
  const { session, hound, press, gunAmmo } = houndFight({ x: 1500, y: 0 });
  assert.notEqual(hound.auto, true);
  session.dispatch('host', { ...neutralInput, fire: 1 });
  frames(session, 90);
  assert.equal(ownShots(session.view('host')).length, 0);
  assert.equal(gunAmmo(), 12);
  session.dispatch('host', press);
  frames(session, 1);
  session.dispatch('host', press);
  frames(session, 1);
  assert.equal(gunAmmo(), 11);
  frames(session, 40);
  session.dispatch('host', press);
  frames(session, 1);
  assert.equal(gunAmmo(), 10);
});

test('獵犬錐：寶箱、一般獎勵與菁英獎勵都可能出現', () => {
  const found = { treasure: false, normal: false, elite: false };
  for (let seed = 1; seed <= 200; seed++) {
    const session = new Session(profile, 1, seeded(seed));
    session.dispatch('host', { type: 'ready' });
    session.enter(session.route.flat().find(node => node.type === 'treasure'));
    if (session.view('host').treasures.some(item => item.key === 'hound')) found.treasure = true;
    for (const type of ['normal', 'elite']) {
      const node = session.route.flat().find(entry => entry.type === type);
      session.phase = 'map';
      session.current = session.route[0][0];
      session.enter(node);
      session.battle.started = 0;
      for (const car of session.battle.cars.filter(car => car.team === 1)) car.hp = 0;
      session.step(1 / 60);
      assert.equal(session.phase, 'reward');
      if (session.view('host').self.options.includes('hound')) found[type] = true;
    }
  }
  assert.deepEqual(found, { treasure: true, normal: true, elite: true });
});

test('提示：獵犬錐顯示傷害、彈數、間隔與說明', () => {
  const session = start();
  const html = itemTooltip(session.view('host'), { dataset: { tooltip: 'weapon-offer', weapon: 'hound' } });
  assert.match(html, /獵犬錐/);
  assert.match(html, /<dt>傷害<\/dt><dd>34<\/dd>/);
  assert.match(html, /<dd>12 \/ 12 發<\/dd>/);
  assert.match(html, /<dd>0\.6 秒<\/dd>/);
  assert.match(html, /追/);
});

test('獵犬錐：通用彈藥包能補充，試車場試射不扣真實彈藥', () => {
  const session = start();
  const player = session.players[0];
  const hound = session.item('hound');
  hound.ammo = 4;
  player.bag.push(hound);
  session.supply(player);
  session.dispatch('host', { type: 'useAmmo', weapon: hound.id });
  assert.equal(hound.ammo, 12);
  session.dispatch('host', { type: 'equip', id: hound.id, slot: 0 });
  session.dispatch('host', { ...neutralInput, press: 1 });
  frames(session, 1);
  assert.equal(ownCar(session).guns[0].ammo, 11);
  assert.equal(hound.ammo, 12);
});

test('獵犬錐：不能當起始武器', async () => {
  const { STARTERS } = await import('../game/catalog.mjs');
  assert.ok(!STARTERS.includes('hound'));
});

test('獵犬錐：戰鬥 HUD 顯示彈數並隨發射減少，且沒有自動開火開關', () => {
  const { session, hound, press } = houndFight({ x: 1500, y: 0 });
  const hud = () => battleHUD(session.view('host'), uiFor().config.keys.keys.slots);
  assert.match(hud(), /獵犬錐<[\s\S]*?<small>12/);
  assert.equal(autoToggle(hud(), hound.id), undefined);
  session.dispatch('host', press);
  frames(session, 1);
  assert.match(hud(), /獵犬錐<[\s\S]*?<small>11/);
});

function mineLab(slot = 0, size = 1) {
  const session = start(size);
  const host = session.players[0];
  const mine = session.item('mine');
  host.bag.push(mine);
  session.dispatch('host', { type: 'autoFire', id: host.slots[1].id, on: false });
  session.dispatch('host', { type: 'equip', id: mine.id, slot });
  const battle = session.mapBattle;
  const unit = kind => battle.cars.find(car => car.kind === kind);
  const car = id => battle.cars.find(entry => entry.id === id);
  const mines = () => session.view('host').battle.mines;
  const hp = kind => session.view('host').battle.cars.find(entry => entry.kind === kind).hp;
  const place = (x, y, angle = 0) => {
    Object.assign(car('host'), { x, y, angle, speed: 0 });
    session.dispatch('host', { ...neutralInput, press: 1 << slot });
    frames(session, 1);
  };
  return { session, mine, battle, unit, car, mines, hp, place };
}

test('踏板雷：後排放在車尾那一側，前排放在車頭前方', () => {
  const rear = mineLab(4);
  rear.place(300, 270);
  assert.equal(rear.mines().length, 1);
  assert.ok(rear.mines()[0].x < 300 - 15);
  const front = mineLab(1);
  front.place(300, 270);
  assert.equal(front.mines().length, 1);
  assert.ok(front.mines()[0].x > 300 + 15);
});

test('踏板雷：敵人碰到會扣血、地雷隨後消失，範圍內的第二台敵車也受傷', () => {
  const { session, unit, car, mines, hp, place } = mineLab(4);
  place(300, 270);
  const [{ x, y }] = mines();
  Object.assign(car('host'), { x: 400, y: 700 });
  Object.assign(unit('turret'), { x, y: y + 40 });
  frames(session, 30);
  assert.equal(mines().length, 1);
  assert.equal(hp('dummy'), 105);
  Object.assign(unit('dummy'), { x, y });
  frames(session, 1);
  assert.equal(hp('dummy'), 60);
  assert.equal(hp('turret'), 55);
  assert.equal(mines().length, 0);
  assert.ok(session.view('host').battle.effects.some(effect => effect.kind === 'ring' && effect.x === x && effect.y === y));
});

test('踏板雷：爆炸範圍外的敵車不受傷', () => {
  const { session, unit, car, mines, hp, place } = mineLab(4);
  place(300, 270);
  const [{ x, y }] = mines();
  Object.assign(car('host'), { x: 400, y: 700 });
  Object.assign(unit('turret'), { x, y: y + 70 });
  Object.assign(unit('dummy'), { x, y });
  frames(session, 1);
  assert.equal(hp('dummy'), 60);
  assert.equal(hp('turret'), 100);
});

test('踏板雷：自己的車和隊友開過去不會觸發，也不扣血', () => {
  const { session, car, mines, place } = mineLab(4, 2);
  place(300, 270);
  const [{ x, y }] = mines();
  const hpOf = id => session.view('host').battle.cars.find(entry => entry.id === id).hp;
  const before = [hpOf('host'), hpOf('guest-1')];
  Object.assign(car('host'), { x, y });
  Object.assign(car('guest-1'), { x: x + 10, y });
  frames(session, 30);
  assert.equal(mines().length, 1);
  assert.deepEqual([hpOf('host'), hpOf('guest-1')], before);
});

test('踏板雷：敵人引爆時不傷在範圍內的自己和隊友', () => {
  const { session, unit, car, mines, place } = mineLab(4, 2);
  place(300, 270);
  const [{ x, y }] = mines();
  const hpOf = id => session.view('host').battle.cars.find(entry => entry.id === id).hp;
  const before = [hpOf('host'), hpOf('guest-1')];
  Object.assign(car('host'), { x: x - 30, y: y - 25 });
  Object.assign(car('guest-1'), { x: x + 30, y: y - 25 });
  Object.assign(unit('dummy'), { x, y });
  frames(session, 1);
  assert.equal(mines().length, 0);
  assert.deepEqual([hpOf('host'), hpOf('guest-1')], before);
});

test('踏板雷：每人最多 3 顆，放第 4 顆時最舊的消失', () => {
  const { session, mines, place } = mineLab(4);
  const ids = [];
  for (let index = 0; index < 4; index++) {
    place(200 + index * 100, 270);
    ids.push(mines().at(-1).id);
    frames(session, 40);
  }
  assert.equal(mines().length, 3);
  assert.deepEqual(mines().map(mine => mine.id), ids.slice(1));
});

test('踏板雷：沒被觸發時經過很長時間仍然存在，並帶出玩家顏色', () => {
  const { session, mines, place } = mineLab(4);
  place(300, 270);
  frames(session, 60 * 20);
  assert.equal(mines().length, 1);
  assert.equal(mines()[0].color, session.view('host').self.color);
});

test('踏板雷：放置位置在牆內時，地雷出現在車子的位置', () => {
  const { mines, place } = mineLab(1);
  place(420, 124);
  assert.equal(mines().length, 1);
  assert.ok(Math.abs(mines()[0].x - 420) < 1);
  assert.ok(Math.abs(mines()[0].y - 124) < 1);
});

test('踏板雷：在戰鬥中放下的地雷，敵人碰到會扣血，敵人全滅後戰鬥結束地雷消失', () => {
  const session = start();
  const host = session.players[0];
  const mine = session.item('mine');
  host.slots[4] = mine;
  const battle = fight(session);
  const [enemy, ...others] = battle.cars.filter(car => car.team === 1);
  for (const other of others) other.hp = 0;
  session.dispatch('host', { type: 'autoFire', id: host.slots[1].id, on: false });
  session.dispatch('host', { ...neutralInput, press: 1 << 4 });
  frames(session, 1);
  const [placed] = session.view('host').battle.mines;
  assert.ok(placed);
  Object.assign(enemy, { x: placed.x, y: placed.y });
  const before = enemy.hp;
  frames(session, 1);
  assert.equal(session.view('host').battle.mines.length, 0);
  assert.equal(enemy.hp, before - 45);
});

test('踏板雷：升級等級與增壓電池已停用，傷害維持基礎值', () => {
  const { session, mine, unit, car, mines, hp, place } = mineLab(4);
  mine.level = 2;
  session.players[0].gear.push('pulse');
  session.dispatch('host', { type: 'unequip', slot: 4 });
  session.dispatch('host', { type: 'equip', id: mine.id, slot: 4 });
  place(300, 270);
  Object.assign(car('host'), { x: 400, y: 700 });
  Object.assign(unit('dummy'), { x: mines()[0].x, y: mines()[0].y });
  frames(session, 1);
  assert.equal(hp('dummy'), 105 - 45);
});

test('踏板雷：試車場換裝重建車子後，已放下的地雷保留', () => {
  const { session, mines, place } = mineLab(4);
  place(300, 270);
  const before = mines();
  const scatter = session.item('scatter');
  session.players[0].bag.push(scatter);
  session.dispatch('host', { type: 'equip', id: scatter.id, slot: 3 });
  assert.deepEqual(mines(), before);
});

test('踏板雷：玩家離開試車場時，他放的地雷一起移除', () => {
  const { session, battle, mines, place } = mineLab(4, 2);
  const guest = session.players[1];
  const mine = session.item('mine');
  guest.bag.push(mine);
  session.dispatch('guest-1', { type: 'equip', id: mine.id, slot: 4 });
  Object.assign(battle.cars.find(car => car.id === 'guest-1'), { x: 300, y: 400, angle: 0, speed: 0 });
  session.dispatch('guest-1', { ...neutralInput, press: 1 << 4 });
  place(300, 270);
  assert.equal(mines().length, 2);
  session.disconnect('guest-1');
  assert.equal(mines().length, 1);
  assert.ok(mines()[0].y < 300);
});

test('踏板雷：沒有自動開火開關，按住不會連射，每顆扣 1 發彈藥，間隔 0.5 秒', () => {
  const { session, mine, mines, place } = mineLab(4);
  const ammo = () => session.view('host').battle.cars.find(car => car.id === 'host').guns[4].ammo;
  assert.notEqual(mine.auto, true);
  session.dispatch('host', { ...neutralInput, fire: 1 << 4 });
  frames(session, 90);
  assert.equal(mines().length, 0);
  assert.equal(ammo(), 10);
  place(300, 270);
  assert.equal(ammo(), 9);
  session.dispatch('host', { ...neutralInput, press: 1 << 4 });
  frames(session, 20);
  assert.equal(mines().length, 1);
  frames(session, 15);
  session.dispatch('host', { ...neutralInput, press: 1 << 4 });
  frames(session, 1);
  assert.equal(mines().length, 2);
  assert.equal(ammo(), 8);
});

test('踏板雷：寶箱、一般獎勵與菁英獎勵都可能出現', () => {
  const found = { treasure: false, normal: false, elite: false };
  for (let seed = 1; seed <= 200; seed++) {
    const session = new Session(profile, 1, seeded(seed));
    session.dispatch('host', { type: 'ready' });
    session.enter(session.route.flat().find(node => node.type === 'treasure'));
    if (session.view('host').treasures.some(item => item.key === 'mine')) found.treasure = true;
    for (const type of ['normal', 'elite']) {
      const node = session.route.flat().find(entry => entry.type === type);
      session.phase = 'map';
      session.current = session.route[0][0];
      session.enter(node);
      session.battle.started = 0;
      for (const car of session.battle.cars.filter(car => car.team === 1)) car.hp = 0;
      session.step(1 / 60);
      assert.equal(session.phase, 'reward');
      if (session.view('host').self.options.includes('mine')) found[type] = true;
    }
  }
  assert.deepEqual(found, { treasure: true, normal: true, elite: true });
});

test('提示：踏板雷顯示傷害、彈數、間隔與說明', () => {
  const session = start();
  const html = itemTooltip(session.view('host'), { dataset: { tooltip: 'weapon-offer', weapon: 'mine' } });
  assert.match(html, /踏板雷/);
  assert.match(html, /<dt>傷害<\/dt><dd>45<\/dd>/);
  assert.match(html, /<dd>10 \/ 10 發<\/dd>/);
  assert.match(html, /<dd>0\.5 秒<\/dd>/);
  assert.match(html, /敵車/);
});

test('踏板雷：通用彈藥包能補充，不能當起始武器，戰鬥 HUD 顯示彈數', async () => {
  const { STARTERS } = await import('../game/catalog.mjs');
  assert.ok(!STARTERS.includes('mine'));
  const session = start();
  const player = session.players[0];
  const mine = session.item('mine');
  mine.ammo = 3;
  player.bag.push(mine);
  session.supply(player);
  session.dispatch('host', { type: 'useAmmo', weapon: mine.id });
  assert.equal(mine.ammo, 10);
  player.slots[4] = mine;
  session.dispatch('host', { type: 'autoFire', id: player.slots[1].id, on: false });
  fight(session);
  const hud = () => battleHUD(session.view('host'), uiFor().config.keys.keys.slots);
  assert.match(hud(), /踏板雷<[\s\S]*?<small>10/);
  assert.equal(autoToggle(hud(), mine.id), undefined);
  session.dispatch('host', { ...neutralInput, press: 1 << 4 });
  frames(session, 1);
  assert.match(hud(), /踏板雷<[\s\S]*?<small>9/);
  assert.equal(session.view('host').battle.mines.length, 1);
});

const equipped = (session, id = 'host') => session.view(id).self.slots.map(item => item?.key ?? null);
function limitedMap(car, limit = true) {
  const session = new Session({ ...profile, car }, 1, seeded(51));
  if (limit) session.dispatch('host', { type: 'loadLimit', on: true });
  session.dispatch('host', { type: 'ready' });
  const player = session.players[0];
  session.dispatch('host', { type: 'gift', id: player.options[0] });
  if (player.pendingGift) session.dispatch('host', { type: 'giftItem', group: 0, index: 0 });
  assert.equal(session.phase, 'map');
  return session;
}
function bagItem(session, key) {
  const item = session.item(key);
  session.players[0].bag.push(item);
  return item;
}
const put = (session, key, slot) => {
  const before = equipped(session).join();
  session.dispatch('host', { type: 'equip', id: bagItem(session, key).id, slot });
  return equipped(session).join() !== before;
};

test('配裝容量限制：新房間預設關閉，房主可以切換，所有人都看得到', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', profile);
  assert.equal(session.view('host').loadLimit, false);
  assert.equal(session.view('guest-1').loadLimit, false);
  session.dispatch('host', { type: 'loadLimit', on: true });
  assert.equal(session.view('host').loadLimit, true);
  assert.equal(session.view('guest-1').loadLimit, true);
  session.dispatch('host', { type: 'loadLimit', on: false });
  assert.equal(session.view('guest-1').loadLimit, false);
});

test('配裝容量限制：隊員切換無效，非布林值無效', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', profile);
  session.dispatch('guest-1', { type: 'loadLimit', on: true });
  assert.equal(session.view('host').loadLimit, false);
  session.dispatch('host', { type: 'loadLimit', on: 'yes' });
  assert.equal(session.view('host').loadLimit, false);
});

test('配裝容量限制：房主準備後切換無效，開局後固定，回到大廳後保留', () => {
  const session = new Session(profile, 1, seeded(51));
  session.dispatch('host', { type: 'loadLimit', on: true });
  session.dispatch('host', { type: 'ready' });
  session.dispatch('host', { type: 'loadLimit', on: false });
  assert.equal(session.view('host').loadLimit, true);
  assert.notEqual(session.phase, 'lobby');
  session.dispatch('host', { type: 'loadLimit', on: false });
  assert.equal(session.view('host').loadLimit, true);
  session.dispatch('host', { type: 'exit' });
  assert.equal(session.phase, 'lobby');
  assert.equal(session.view('host').loadLimit, true);
  session.dispatch('host', { type: 'loadLimit', on: false });
  assert.equal(session.view('host').loadLimit, false);
});

test('配裝容量限制：超過前排或後排容量的裝備被拒絕，剛好等於容量時接受', () => {
  const session = limitedMap('dart');
  assert.equal(put(session, 'arc', 0), true);
  assert.equal(put(session, 'arc', 2), false);
  assert.deepEqual(equipped(session), ['arc', 'rivet', null, null, null, null]);
  assert.equal(put(session, 'arc', 3), true);
  assert.equal(put(session, 'arc', 4), true);
  assert.equal(put(session, 'arc', 5), false);
  assert.deepEqual(equipped(session), ['arc', 'rivet', null, 'arc', 'arc', null]);
});

test('配裝容量限制：背包交換以交換後的總和判斷', () => {
  const session = limitedMap('dart');
  assert.equal(put(session, 'flare', 1), true);
  assert.deepEqual(equipped(session), [null, 'flare', null, null, null, null]);
  assert.equal(put(session, 'rivet', 0), false);
  assert.equal(put(session, 'rotor', 1), true);
  assert.equal(put(session, 'flare', 3), true);
  assert.equal(put(session, 'rotor', 4), false);
  assert.deepEqual(equipped(session), [null, 'rotor', null, 'flare', null, null]);
});

test('配裝容量限制：格子間移動與換排以移動後兩排的總和判斷', () => {
  const session = limitedMap('dart');
  const move = (slot, to) => {
    const before = equipped(session).join();
    session.dispatch('host', { type: 'equip', id: session.view('host').self.slots[slot].id, slot: to });
    return equipped(session).join() !== before;
  };
  assert.equal(put(session, 'arc', 3), true);
  assert.equal(put(session, 'arc', 4), true);
  assert.equal(move(1, 5), false);
  assert.equal(move(1, 3), true);
  assert.deepEqual(equipped(session), [null, 'arc', null, 'rivet', 'arc', null]);
  assert.equal(put(session, 'flare', 1), true);
  assert.equal(move(1, 5), false);
  assert.equal(move(1, 3), false);
  assert.deepEqual(equipped(session), [null, 'flare', null, 'rivet', 'arc', null]);
});

test('配裝容量限制：關閉時同樣的操作一律接受', () => {
  const session = limitedMap('dart', false);
  assert.equal(put(session, 'flare', 0), true);
  assert.equal(put(session, 'rotor', 2), true);
  assert.equal(put(session, 'flare', 3), true);
  assert.equal(put(session, 'rotor', 4), true);
  assert.deepEqual(equipped(session), ['flare', 'rivet', 'rotor', 'flare', 'rotor', null]);
  session.dispatch('host', { type: 'equip', id: session.view('host').self.slots[1].id, slot: 5 });
  assert.deepEqual(equipped(session), ['flare', null, 'rotor', 'flare', 'rotor', 'rivet']);
});

test('配裝容量限制：背包裡的武器不算容量', () => {
  const session = limitedMap('dart');
  for (let i = 0; i < 6; i++) bagItem(session, 'flare');
  assert.equal(put(session, 'arc', 0), true);
  assert.equal(put(session, 'arc', 3), true);
  assert.equal(put(session, 'arc', 4), true);
});

test('配裝容量限制：卸下武器不受影響，每台車都能把每件起始武器放進任何一格', async () => {
  const { STARTERS } = await import('../game/catalog.mjs');
  for (const car of Object.keys(CARS)) {
    for (const starter of STARTERS) {
      for (let slot = 0; slot < 6; slot++) {
        const session = new Session({ ...profile, car, starter, slot }, 1, seeded(51));
        session.dispatch('host', { type: 'loadLimit', on: true });
        assert.equal(equipped(session)[slot], starter, `${car} ${starter} ${slot}`);
      }
    }
  }
  const session = limitedMap('dart');
  assert.equal(put(session, 'flare', 1), true);
  assert.equal(put(session, 'arc', 3), true);
  session.dispatch('host', { type: 'unequip', slot: 1 });
  assert.deepEqual(equipped(session), [null, null, null, 'arc', null, null]);
});

const loadToggle = html => html.match(/<button[^>]*data-act="load-limit"[^>]*>/)?.[0];

test('大廳畫面：房主（含單人）有配裝容量限制開關並反映狀態，準備後停用', () => {
  for (const room of ['', 'ROOM01']) {
    const session = new Session(profile, 1, seeded(51));
    const ui = uiFor();
    let toggle = loadToggle(lobby(session.view('host'), room, ui));
    assert.match(toggle, /aria-pressed="false"/);
    assert.doesNotMatch(toggle, /disabled/);
    assert.match(lobby(session.view('host'), room, ui), /配裝容量限制/);
    session.dispatch('host', { type: 'loadLimit', on: true });
    toggle = loadToggle(lobby(session.view('host'), room, ui));
    assert.match(toggle, /aria-pressed="true"/);
    session.dispatch('host', { type: 'ready' });
    assert.match(loadToggle(lobby(session.view('host'), room, ui)), /disabled/);
  }
});

test('大廳畫面：隊員只看到配裝容量限制的狀態文字，沒有開關', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', profile);
  const ui = uiFor();
  const html = () => lobby(session.view('guest-1'), 'ROOM01', ui);
  assert.equal(loadToggle(html()), undefined);
  assert.match(html(), /配裝容量限制<\/span><strong>關閉</);
  session.dispatch('host', { type: 'loadLimit', on: true });
  assert.equal(loadToggle(html()), undefined);
  assert.match(html(), /配裝容量限制<\/span><strong>開啟</);
});

test('配裝容量的共用判斷：回報超過容量的是前排還是後排，並依武器佔格計算', async () => {
  const { WEAPONS, equipOverflow, loadTotals } = await import('../game/catalog.mjs');
  const sizes = Object.fromEntries(Object.entries(WEAPONS).map(([key, spec]) => [key, spec.size]));
  assert.deepEqual(sizes, { rivet: 1, scatter: 1, arc: 1, flare: 2, rotor: 2, shield: 1, hound: 2, mine: 1 });
  assert.deepEqual(['dart', 'axle', 'ram'].map(car => [CARS[car].front, CARS[car].rear]), [[2, 2], [3, 2], [3, 3]]);
  const item = (id, key, level = 1) => ({ id, key, level });
  const slots = [item(1, 'flare', 5), null, null, item(2, 'rivet'), null, null];
  assert.deepEqual(loadTotals(slots), { front: 2, rear: 1 });
  assert.equal(equipOverflow('dart', slots, [item(3, 'arc')], 3, 1), 'front');
  assert.equal(equipOverflow('axle', slots, [item(3, 'arc')], 3, 1), null);
  assert.equal(equipOverflow('dart', slots, [item(3, 'hound')], 3, 4), 'rear');
  assert.equal(equipOverflow('dart', slots, [item(3, 'hound')], 3, 3), null);
});

const counts = html => [html.match(/前排 \d+\/\d+/)?.[0], html.match(/後排 \d+\/\d+/)?.[0]];
const setCar = (session, car) => session.dispatch('host', { type: 'profile', profile: { ...profile, car } });

test('容量計數：限制開啟時，大廳配裝區顯示前排與後排的佔格與容量，換車後容量跟著變', () => {
  const session = new Session(profile, 1, seeded(51));
  session.dispatch('host', { type: 'loadLimit', on: true });
  const html = () => lobby(session.view('host'), '', uiFor());
  assert.deepEqual(counts(html()), ['前排 1/2', '後排 0/2']);
  setCar(session, 'axle');
  assert.deepEqual(counts(html()), ['前排 1/3', '後排 0/2']);
  setCar(session, 'ram');
  assert.deepEqual(counts(html()), ['前排 1/3', '後排 0/3']);
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'ram', slot: 4 } });
  assert.deepEqual(counts(html()), ['前排 0/3', '後排 1/3']);
});

test('容量計數：限制開啟時，路線圖裝備區的計數隨裝備即時更新', () => {
  const session = limitedMap('dart');
  const html = () => campaign(session.view('host'), '', uiFor());
  assert.deepEqual(counts(html()), ['前排 1/2', '後排 0/2']);
  assert.equal(put(session, 'flare', 4), true);
  assert.deepEqual(counts(html()), ['前排 1/2', '後排 2/2']);
  session.dispatch('host', { type: 'unequip', slot: 4 });
  assert.deepEqual(counts(html()), ['前排 1/2', '後排 0/2']);
});

test('容量計數：計數不在裝備格按鈕與自動開火開關裡', () => {
  const session = limitedMap('axle');
  const html = campaign(session.view('host'), '', uiFor());
  assert.doesNotMatch(html, /<button[^>]*>(?:(?!<\/button>)[\s\S])*(?:前排|後排) \d/);
  assert.match(html, /data-act="auto-fire"/);
});

test('容量計數：限制關閉時大廳與路線圖都不顯示計數', () => {
  const lobbySession = new Session(profile, 1, seeded(51));
  assert.deepEqual(counts(lobby(lobbySession.view('host'), '', uiFor())), [undefined, undefined]);
  const session = limitedMap('dart', false);
  assert.deepEqual(counts(campaign(session.view('host'), '', uiFor())), [undefined, undefined]);
});

test('提示：所有武器顯示佔格', () => {
  const session = start();
  const player = session.players[0];
  const tip = (tooltip, item) => itemTooltip(session.view('host'), { dataset: { tooltip, item: String(item.id) } });
  const sizes = { rivet: 1, scatter: 1, arc: 1, flare: 2, rotor: 2, shield: 1, hound: 2, mine: 1 };
  for (const [key, size] of Object.entries(sizes)) {
    const item = session.item(key);
    player.bag.push(item);
    assert.match(tip('weapon', item), new RegExp(`佔 ${size} 格`), key);
  }
  assert.match(itemTooltip(session.view('host'), { dataset: { tooltip: 'weapon-offer', weapon: 'flare' } }), /佔 2 格/);
  session.enter(session.route[3][0]);
  const gun = session.view('host').battle.cars.find(car => car.id === 'host').guns.find(Boolean);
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

test('作弊背包：大廳可把任何武器放進六格，數量不限且彈藥全滿，一律是等級 1', () => {
  const session = solo();
  const keys = Object.keys(WEAPONS);
  keys.slice(0, 6).forEach((key, slot) => cheat(session, { type: 'cheatEquip', key, level: 3, slot }));
  const player = session.players[0];
  assert.deepEqual(player.slots.map(item => item.key), keys.slice(0, 6));
  assert.equal(new Set(player.slots.map(item => item.id)).size, 6);
  for (const item of player.slots) {
    assert.equal(item.level, 1);
    assert.equal(item.ammo, WEAPONS[item.key].ammo ?? null);
  }
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 1, slot: 0 });
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 1, slot: 1 });
  assert.deepEqual(player.slots.slice(0, 2).map(item => item.key), ['flare', 'flare']);
  assert.equal(player.bag.length, 0);
  const car = session.lobbyBattle.cars.find(entry => entry.id === 'host');
  assert.equal(car.guns.length, 6);
  assert.equal(car.guns[0].key, 'flare');
});

test('作弊背包：指定的等級一律忽略，無效的武器與格子也被忽略', () => {
  const session = solo();
  const player = session.players[0];
  for (const level of [99, -4, 'x', 2, undefined]) {
    cheat(session, { type: 'cheatEquip', key: 'rotor', level, slot: 0 });
    assert.equal(player.slots[0].level, 1);
  }
  const before = player.slots.map(item => item?.id);
  cheat(session, { type: 'cheatEquip', key: 'nope', level: 1, slot: 3 });
  cheat(session, { type: 'cheatEquip', key: 'rivet', level: 1, slot: 6 });
  cheat(session, { type: 'cheatEquip', key: 'rivet', level: 1, slot: 1.5 });
  assert.deepEqual(player.slots.map(item => item?.id), before);
});

test('作弊背包：地圖階段被換下的武器退回背包，大廳則直接消失', () => {
  const lobbySession = solo();
  cheat(lobbySession, { type: 'cheatEquip', key: 'arc', level: 1, slot: 1 });
  assert.equal(lobbySession.players[0].bag.length, 0);

  const session = start();
  const player = session.players[0];
  const old = player.slots.find(Boolean);
  const slot = player.slots.indexOf(old);
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 2, slot });
  assert.equal(player.slots[slot].key, 'flare');
  assert.ok(player.bag.includes(old));
});

test('作弊背包：配裝容量限制開啟時，超過容量的裝備被擋下', () => {
  const session = solo();
  session.dispatch('host', { type: 'loadLimit', on: true });
  const player = session.players[0];
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 1, slot: 0 });
  assert.equal(player.slots[0], null);
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 1, slot: 1 });
  assert.equal(player.slots[1].key, 'flare');
  session.dispatch('host', { type: 'loadLimit', on: false });
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 1, slot: 0 });
  assert.equal(player.slots[0].key, 'flare');
});

test('作弊背包：垃圾桶可丟裝備格與背包的武器，裝備可以丟到 0 把', () => {
  const session = start();
  const player = session.players[0];
  const spare = session.item('hound');
  player.bag.push(spare);
  const starter = player.slots.find(Boolean);
  cheat(session, { type: 'cheatTrash', id: spare.id });
  assert.deepEqual(player.bag.filter(item => item.id === spare.id), []);
  cheat(session, { type: 'cheatTrash', id: starter.id });
  assert.equal(player.slots.filter(Boolean).length, 0);
  cheat(session, { type: 'cheatTrash', id: 999999 });
  cheat(session, { type: 'cheatTrash', id: 'x' });
  assert.equal(session.view('host').self.slots.filter(Boolean).length, 0);
  cheat(session, { type: 'cheatEquip', key: 'rivet', level: 1, slot: 0 });
  assert.equal(player.slots[0].key, 'rivet');
});

test('作弊背包：只有大廳（未準備）與地圖階段能用，戰鬥中與已準備都無效', () => {
  const session = solo();
  const player = session.players[0];
  session.dispatch('host', { type: 'ready' });
  assert.equal(session.phase, 'traveler');
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 1, slot: 0 });
  assert.equal(player.slots[0], null);

  const waiting = new Session(profile, 2, seeded(51));
  waiting.dispatch('host', { type: 'ready' });
  cheat(waiting, { type: 'cheatEquip', key: 'flare', level: 1, slot: 0 });
  assert.equal(waiting.players[0].slots[0], null);
  cheat(waiting, { type: 'cheatTrash', id: waiting.players[0].starterItem.id });
  assert.equal(waiting.players[0].slots[1].key, 'rivet');

  const run = start();
  fight(run);
  cheat(run, { type: 'cheatEquip', key: 'flare', level: 1, slot: 0 });
  assert.equal(run.players[0].slots[0], null);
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

test('作弊背包：大廳改名、改顏色、切換自動開火不清掉裝備，換車、換起始武器才重設', () => {
  const session = solo();
  const player = session.players[0];
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 2, slot: 0 });
  cheat(session, { type: 'cheatEquip', key: 'hound', level: 2, slot: 4 });
  const ids = player.slots.map(item => item?.id);
  session.dispatch('host', { type: 'profile', profile: { ...profile, name: '新名字' } });
  session.dispatch('host', { type: 'profile', profile: { ...profile, color: '#68b9ff' } });
  session.dispatch('host', { type: 'profile', profile: { ...profile, auto: false } });
  assert.deepEqual(player.slots.map(item => item?.id), ids);
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'ram' } });
  assert.deepEqual(player.slots.map(item => item?.key ?? null), [null, 'rivet', null, null, null, null]);
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 2, slot: 0 });
  session.dispatch('host', { type: 'profile', profile: { ...profile, car: 'ram', starter: 'arc' } });
  assert.deepEqual(player.slots.map(item => item?.key ?? null), [null, 'arc', null, null, null, null]);
});

test('作弊背包：大廳新裝備的自動開火開關能獨立切換', () => {
  const session = solo();
  cheat(session, { type: 'cheatEquip', key: 'scatter', level: 1, slot: 3 });
  const item = session.players[0].slots[3];
  assert.equal(item.auto, true);
  session.dispatch('host', { type: 'autoFire', id: item.id, on: false });
  assert.equal(item.auto, false);
  assert.equal(session.players[0].starterItem.auto, true);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[3].auto, false);
});

test('作弊背包：大廳配好的武器開局後直接帶進遊戲，沒有設備與升級', () => {
  const session = solo();
  cheat(session, { type: 'cheatEquip', key: 'hound', level: 4, slot: 0 });
  cheat(session, { type: 'cheatGear', key: 'shell', delta: 1 });
  session.dispatch('host', { type: 'ready' });
  const player = session.players[0];
  assert.equal(player.slots[0].key, 'hound');
  assert.equal(player.slots[0].level, 1);
  assert.deepEqual(player.gear, []);
  assert.equal(player.hp, CARS[player.car].hp);
});

test('作弊背包：多人房間裡只改自己的裝備', () => {
  const session = new Session(profile, 2, seeded(51));
  session.join('guest-1', { ...profile, name: '車手-1' });
  cheat(session, { type: 'cheatEquip', key: 'flare', level: 5, slot: 0 }, 'guest-1');
  const [host, guest] = session.players;
  assert.equal(guest.slots[0].key, 'flare');
  assert.equal(host.slots[0], null);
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
  const spare = session.item('mine');
  session.players[0].bag.push(spare);
  const html = cheatPanel(session.view('host'), { ...uiFor(), cheatLevels: {}, cheatPick: null });
  assert.match(html, new RegExp(`data-act="cheat-bag"[^>]*data-id="${spare.id}"`));

  const waiting = new Session(profile, 2, seeded(51));
  waiting.dispatch('host', { type: 'ready' });
  const locked = cheatPanel(waiting.view('host'), { ...uiFor(), cheatLevels: {}, cheatPick: null });
  assert.match(locked.match(/<button[^>]*data-act="cheat-weapon"[^>]*>/)[0], /disabled/);
  assert.match(locked.match(/<button[^>]*data-act="cheat-trash"[^>]*>/)[0], /disabled/);
});

test('作弊背包：裝備全部丟光後，旅人與據點畫面不會崩潰，一樣有可選的內容', () => {
  const session = solo();
  cheat(session, { type: 'cheatTrash', id: session.players[0].starterItem.id });
  assert.equal(session.players[0].slots.filter(Boolean).length, 0);
  session.dispatch('host', { type: 'ready' });
  const player = session.players[0];
  assert.ok(player.options.length >= 1);
  assert.doesNotThrow(() => campaign(session.view('host'), '', uiFor()));
  session.dispatch('host', { type: 'gift', id: player.options[0] });
  if (player.pendingGift) session.dispatch('host', { type: 'giftItem', group: 0, index: 0 });
  assert.equal(session.phase, 'map');
});

test('作弊背包：開啟配裝容量限制時，大廳超載的配置會重設為只剩起始武器', () => {
  const session = solo();
  const player = session.players[0];
  ['flare', 'rotor', 'hound', 'flare', 'rotor', 'hound'].forEach((key, slot) => cheat(session, { type: 'cheatEquip', key, level: 1, slot }));
  session.dispatch('host', { type: 'loadLimit', on: true });
  assert.deepEqual(player.slots.map(item => item?.key ?? null), [null, 'rivet', null, null, null, null]);
  assert.equal(session.lobbyBattle.cars.find(car => car.id === 'host').guns[0], null);

  const fitting = solo();
  cheat(fitting, { type: 'cheatEquip', key: 'flare', level: 1, slot: 1 });
  const id = fitting.players[0].slots[1].id;
  fitting.dispatch('host', { type: 'loadLimit', on: true });
  assert.equal(fitting.players[0].slots[1].id, id);
});

test('數值表：預設值是可序列化的純資料，每次回傳獨立的拷貝', () => {
  const first = defaultTuning();
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
  first.cars.dart.hp = 1;
  first.weapons.rivet.damage = 1;
  const second = defaultTuning();
  assert.equal(second.cars.dart.hp, 82);
  assert.equal(second.weapons.rivet.damage, 14);
  const merged = mergeTuning(second, { cars: { dart: { hp: 9 } } });
  assert.equal(merged.cars.dart.hp, 9);
  assert.equal(merged.cars.dart.speed, 260);
  assert.equal(second.cars.dart.hp, 82);
});

test('數值表：開局傳入自訂數值，武器傷害與車輛血量跟著變', () => {
  const practice = tuning => {
    const session = new Session({ ...profile, auto: false }, 1, seeded(51), tuning);
    const { cars } = session.lobbyBattle;
    Object.assign(cars.find(car => car.id === 'host'), { x: 300, y: 270, angle: 0, speed: 0 });
    Object.assign(cars.find(car => car.kind === 'dummy'), { x: 520, y: 270 });
    session.dispatch('host', { ...neutralInput, press: 1 << 1 });
    frames(session, 40);
    const view = session.view('host');
    return {
      dummy: view.battle.cars.find(car => car.kind === 'dummy').hp,
      host: view.battle.cars.find(car => car.id === 'host'),
      carried: view.self.hp,
    };
  };
  const base = practice();
  assert.equal(base.dummy, 105 - 14);
  assert.equal(base.host.maxHp, 82);
  const custom = practice({ weapons: { rivet: { damage: 40 } }, cars: { dart: { hp: 200 } } });
  assert.equal(custom.dummy, 105 - 40);
  assert.equal(custom.host.maxHp, 200);
  assert.equal(custom.host.hp, 200);
  assert.equal(custom.carried, 200);

  const session = start(1, { cars: { dart: { hp: 200 } } });
  const battle = fight(session);
  const car = battle.cars.find(entry => entry.team === 0);
  const bonus = session.players[0].bonusHp;
  assert.equal(car.maxHp, 200 + bonus);
  assert.equal(car.hp, 200 + bonus);
});

test('數值表：自訂的敵人與 BOSS 血量套用到新戰鬥', () => {
  const players = [{ ...new Session(profile).players[0] }];
  const normal = new Battle(players, 1, 'battle', 0, seeded(1), { enemies: { chaser: { hp: 500 }, gunner: { hp: 500 }, dart: { hp: 500 } } });
  assert.ok(normal.cars.filter(car => car.team === 1).every(car => car.maxHp === 500 + 2.6 && car.hp === car.maxHp));
  const boss = new Battle(players, 15, 'boss', 0, seeded(1), { bosses: { press: { hp: 1000 } } });
  assert.equal(boss.cars.find(car => car.team === 1).maxHp, 1000);
  const plain = new Battle(players, 15, 'boss', 0, seeded(1));
  assert.equal(plain.cars.find(car => car.team === 1).maxHp, 460);
});

test('數值表：執行中替換立即套用，目前血量不超過新上限', () => {
  const session = start();
  const battle = fight(session);
  session.dispatch('host', { type: 'autoFire', id: session.players[0].slots[1].id, on: false });
  const car = battle.cars.find(entry => entry.team === 0);
  const target = battle.cars.find(entry => entry.team === 1);
  for (const other of battle.cars.filter(entry => entry.team === 1 && entry !== target)) Object.assign(other, { x: 800, y: 700 });
  Object.assign(target, { x: 343, y: 270, hp: 1000, maxHp: 1000 });
  Object.assign(car, { x: 200, y: 270, angle: 0, speed: 0 });
  const shoot = () => {
    const before = session.view('host').battle.cars.find(entry => entry.id === target.id).hp;
    session.dispatch('host', { ...neutralInput, press: 1 << 1 });
    frames(session, 20);
    return before - session.view('host').battle.cars.find(entry => entry.id === target.id).hp;
  };
  assert.equal(shoot(), 14);
  session.setTuning({ weapons: { rivet: { damage: 40 } } });
  assert.equal(shoot(), 40);

  const bonus = session.players[0].bonusHp;
  car.hp = 82 + bonus;
  session.players[0].hp = 82 + bonus;
  session.setTuning({ cars: { dart: { hp: 50 } } });
  const own = session.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(own.maxHp, 50 + bonus);
  assert.equal(own.hp, 50 + bonus);
  assert.equal(session.players[0].hp, 50 + bonus);
  session.setTuning({ cars: { dart: { hp: 300 } } });
  const raised = session.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(raised.maxHp, 300 + bonus);
  assert.equal(raised.hp, 50 + bonus);
});

test('數值表：執行中替換時，蛛后召喚的護衛沿用召喚護衛的半徑', () => {
  const session = new Session(profile);
  const spider = new Battle([session.players[0]], 15, 'boss', 2, seeded(3));
  spider.started = 0;
  const escorts = () => spider.cars.filter(car => car.team === 1 && car.kind === 'dart');
  for (let frame = 0; frame < 60 * 20 && !escorts().length; frame++) {
    spider.cars.find(car => car.team === 0).hp = 999;
    spider.step(1 / 60);
  }
  assert.ok(escorts().length, '蛛后沒有召喚護衛');
  spider.setTuning({});
  assert.ok(escorts().every(car => car.radius === 19));
  spider.setTuning({ bosses: { spider: { summon: { radius: 23 } } } });
  assert.ok(escorts().every(car => car.radius === 23));
});

test('數值表：執行中替換也套用到大廳與路線圖試車場，並夾住帶進下一場的血量', () => {
  const lobby = new Session(profile, 1, seeded(51));
  lobby.setTuning({ cars: { dart: { hp: 40, speed: 100 } } });
  const lobbyCar = lobby.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(lobbyCar.maxHp, 40);
  assert.equal(lobbyCar.hp, 40);

  const session = start();
  const bonus = session.players[0].bonusHp;
  session.players[0].hp = 82 + bonus;
  assert.equal(session.view('host').battle.cars.find(entry => entry.id === 'host').maxHp, 82 + bonus);
  session.setTuning({ cars: { dart: { hp: 60 } } });
  assert.equal(session.players[0].hp, 60 + bonus);
  const practiceCar = session.view('host').battle.cars.find(entry => entry.id === 'host');
  assert.equal(practiceCar.maxHp, 60 + bonus);
  assert.equal(practiceCar.hp, 60 + bonus);
  const next = fight(session);
  assert.equal(next.cars.find(entry => entry.team === 0).maxHp, 60 + bonus);
});

// ── 停用舊成長系統（設備、詛咒、祝福、武器升級）──

const retiredGifts = [1, 2, 3, 4, 5, 6];

// 把整個人從第 1 層玩到 BOSS，沿途記下每個節點給的選項；選不到選項或卡住就讓測試失敗。
function playRun(seed, size, branch) {
  const session = new Session(profile, size, seeded(seed));
  for (let i = 1; i < size; i++) session.join('guest-' + i, { ...profile, name: '車手-' + i });
  session.players.forEach(player => session.dispatch(player.id, { type: 'ready' }));
  if (size > 1) session.step(3.1);
  const seen = { traveler: [], reward: [], treasure: [], camp: [], groups: [], phases: new Set() };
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
        session.dispatch(player.id, { type: 'gift', id: gift });
        if (player.pendingGift) {
          seen.groups.push(...player.giftGroups.flat());
          assert.ok(player.giftGroups.every(group => group.length >= 1));
          session.dispatch(player.id, { type: 'giftItem', group: 0, index: branch % 3 });
        }
        assert.equal(player.done, true);
      }
    } else if (session.phase === 'treasure') {
      assert.equal(session.treasures.length, size + 2);
      seen.treasure.push(...session.treasures.map(item => item.key));
      for (const player of session.players) {
        const free = session.treasures.filter(item => !item.claimant);
        session.dispatch(player.id, { type: 'treasure', id: free[branch % free.length].id });
        assert.equal(player.done, true);
      }
    } else if (session.phase === 'camp') {
      for (const player of session.players) {
        assert.ok(player.options.length >= 1);
        seen.camp.push(...player.options);
        session.dispatch(player.id, { type: 'camp', action: player.options[branch % player.options.length] });
        assert.equal(player.done, true);
      }
    } else if (session.phase === 'reward') {
      for (const player of session.players) {
        assert.ok(player.options.length >= 1);
        seen.reward.push(...player.options);
        session.dispatch(player.id, { type: 'reward', key: player.options[branch % player.options.length] });
        assert.equal(player.done, true);
      }
    } else if (session.phase === 'battle') {
      for (const car of session.battle.cars.filter(entry => entry.team === 1)) car.hp = 0;
      session.battle.started = 0;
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

test('停用舊成長系統：開關預設關閉，神秘人只剩兩項依賴武器與彈藥的援助', () => {
  assert.equal(LEGACY_GROWTH, false);
  assert.deepEqual(GIFT_POOL.map(index => GIFTS[index].name), ['兩組補給', '軍需補給']);
});

test('停用舊成長系統：單人整局從第 1 層到 BOSS，不出現設備、詛咒、祝福或升級，每個節點都有選項', () => {
  const weapons = new Set(Object.keys(WEAPONS));
  const every = { reward: new Set(), camp: new Set(), phases: new Set() };
  for (let seed = 1; seed <= 24; seed++) {
    const seen = playRun(seed, 1, seed % 4);
    assert.ok(seen.traveler.every(index => GIFT_POOL.includes(index)), '神秘人出現已停用的援助');
    assert.ok(seen.traveler.every(index => !retiredGifts.includes(index)));
    assert.ok(seen.reward.every(key => key === 'ammo' || weapons.has(key)), '戰後獎勵出現武器與彈藥以外的東西');
    assert.ok(seen.groups.every(key => key === 'ammo' || weapons.has(key)), '兩組補給出現武器與彈藥以外的東西');
    assert.ok(seen.treasure.every(key => weapons.has(key)), '寶箱出現武器以外的東西');
    assert.ok(seen.camp.every(action => action === 'repair' || action === 'ammo'), '據點出現維修與補彈以外的選項');
    seen.reward.forEach(key => every.reward.add(key));
    seen.camp.forEach(action => every.camp.add(action));
    seen.phases.forEach(phase => every.phases.add(phase));
  }
  assert.ok(['traveler', 'reward', 'treasure', 'camp', 'battle', 'map'].every(phase => every.phases.has(phase)));
  assert.deepEqual([...every.camp].sort(), ['ammo', 'repair']);
  assert.ok(every.reward.has('ammo'));
});

test('停用舊成長系統：多人整局也一樣，寶箱每人一件仍有 人數＋2 件', () => {
  for (const size of [2, 3, 4]) {
    for (const seed of [3, 8]) {
      const seen = playRun(seed, size, seed);
      assert.ok(seen.treasure.length >= size + 2);
      assert.ok(seen.treasure.every(key => Object.hasOwn(WEAPONS, key)));
      assert.ok(seen.reward.every(key => key === 'ammo' || Object.hasOwn(WEAPONS, key)));
    }
  }
});

test('停用舊成長系統：戰後獎勵是兩把不同的武器加彈藥，菁英戰不含起始武器', () => {
  const session = new Session(profile, 1, seeded(7));
  for (let round = 0; round < 80; round++) {
    const normal = session.rollReward();
    assert.equal(normal[2], 'ammo');
    assert.ok(normal.slice(0, 2).every(key => Object.hasOwn(WEAPONS, key)));
    assert.notEqual(normal[0], normal[1]);
    const elite = session.rollReward(true);
    assert.equal(elite[2], 'ammo');
    assert.ok(elite.slice(0, 2).every(key => Object.hasOwn(WEAPONS, key) && !['rivet', 'scatter', 'arc'].includes(key)));
    assert.notEqual(elite[0], elite[1]);
  }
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
      assert.equal(new Set(keys).size, keys.length);
      assert.ok(keys.every(key => Object.hasOwn(WEAPONS, key)));
    }
  }
});

test('停用舊成長系統：已停用的神秘人援助、據點升級就算硬送訊息也沒有效果', () => {
  const session = start();
  const player = session.players[0];
  const before = JSON.stringify([player.slots, player.bag, player.hp, player.bonusHp, player.gear, player.curses, player.blessing]);
  session.enter(session.route[0][0]);
  player.options = retiredGifts;
  for (const id of retiredGifts) session.dispatch('host', { type: 'gift', id });
  assert.equal(player.done, false);
  session.enter(session.route.flat().find(node => node.type === 'camp'));
  assert.deepEqual(player.options, ['repair', 'ammo']);
  player.options = ['repair', 'ammo', 'upgrade'];
  session.dispatch('host', { type: 'camp', action: 'upgrade', slot: player.slot });
  assert.equal(player.slots[player.slot].level, 1);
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
  assert.equal(car.maxSpeed, base.speed);
  assert.equal(car.accel, base.accel);
  assert.equal(car.steer, base.steer);
  assert.equal(car.power, 1);
  assert.equal(car.cooldown, 1);
  assert.equal(car.incoming, 1);
  assert.equal(car.shield, 0);
  assert.equal(session.maxHp(player), base.hp);
});

test('停用舊成長系統：戰後獎勵與據點畫面只有武器、彈藥、維修與補彈', () => {
  const session = start();
  session.enter(session.route.flat().find(node => node.type === 'camp'));
  const camp = campaign(session.view('host'), '', uiFor());
  assert.match(camp, /data-key="repair"/);
  assert.match(camp, /data-key="ammo"/);
  assert.doesNotMatch(camp, /data-key="upgrade"|升級/);

  session.enter(session.route[0][0]);
  const traveler = campaign(session.view('host'), '', uiFor());
  const shown = [...traveler.matchAll(/data-act="gift" data-index="(\d+)"/g)].map(match => Number(match[1]));
  assert.ok(shown.length >= 1 && shown.every(index => GIFT_POOL.includes(index)));
  for (const index of retiredGifts) assert.equal(traveler.includes(GIFTS[index].name), false);

  fight(session);
  for (const car of session.battle.cars.filter(entry => entry.team === 1)) car.hp = 0;
  session.step(1 / 60);
  assert.equal(session.phase, 'reward');
  const reward = campaign(session.view('host'), '', uiFor());
  for (const item of Object.values(GEAR)) assert.equal(reward.includes(item.name), false);
  assert.equal(reward.match(/data-act="reward"/g).length, 3);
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

test('場地資料：格表 128×128、保留全部地形種類字元，出生點是荒野的原作 1P 出生點換算', () => {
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
  assert.deepEqual(ARENAS.wasteland.spawn, { x: 376 + 12, y: 440 + 4 });
  assert.equal(ARENAS.wasteland.name, '荒野');
  assert.equal(arenaById('不存在').id, 'wasteland');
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

test('出生點：各種戰鬥、各種人數、多組種子都不在牆裡、不重疊，敵人離出生點至少 400', () => {
  const { spawn } = ARENAS.wasteland;
  for (let size = 1; size <= 4; size++) {
    for (let seed = 1; seed <= 12; seed++) {
      const specs = [['battle', seed % 15 + 1, 0], ['elite', seed % 15 + 1, 0], ['boss', 15, seed % 3], ['test', 1, 0]];
      for (const [type, floor, boss] of specs) {
        const label = size + ' 人 ' + type + ' 種子 ' + seed;
        const battle = new Battle(players4().slice(0, size), floor, type, boss, seeded(seed));
        assert.equal(battle.view().arena, 'wasteland');
        const cars = battle.cars;
        for (const car of cars) assert.ok(!battle.blocked(car.x, car.y, car.radius), label + ' ' + car.kind + ' 在牆裡');
        cars.forEach((a, i) => cars.slice(i + 1).forEach(b => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.radius + b.radius, label + ' 重疊')));
        const [first, ...rest] = cars.filter(car => car.team === 0);
        assert.deepEqual([first.x, first.y], [spawn.x, spawn.y], label + ' 第一位不在出生點');
        for (const other of rest) assert.ok(Math.hypot(other.x - spawn.x, other.y - spawn.y) < 120, label + ' 隊友離出生點太遠');
        if (type !== 'test') {
          const enemies = cars.filter(car => car.team === 1);
          assert.ok(enemies.length >= 1);
          for (const enemy of enemies) assert.ok(Math.hypot(enemy.x - spawn.x, enemy.y - spawn.y) >= 400, label + ' 敵人太近');
        }
      }
    }
  }
});

test('出生點：同一組種子位置相同，不同種子位置不同', () => {
  const where = seed => new Battle(players4().slice(0, 1), 5, 'battle', 0, seeded(seed)).cars.filter(car => car.team === 1).map(car => [car.x, car.y].join());
  assert.deepEqual(where(7), where(7));
  assert.notDeepEqual(where(7), where(8));
});

test('場地碰撞：車開向牆會被擋在牆前', () => {
  const arena = ARENAS.wasteland;
  const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(5));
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
  const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(5));
  const car = battle.cars.find(entry => entry.team === 0);
  const wall = eastWall(arena, 600, 444);
  Object.assign(car, { x: wall - 150, y: 444, angle: 0, speed: 0 });
  for (const other of battle.cars.filter(entry => entry.team === 1)) other.hp = 1e9;
  battle.cars = battle.cars.filter(entry => entry.team === 0);
  battle.setInput('p0', { throttle: 0, turn: 0, aim: null, fire: 0, press: 1 << 1 });
  let flew = 0;
  let farthest = 0;
  for (let frame = 0; frame < 120; frame++) {
    battle.step(1 / 60);
    for (const shot of battle.shots) { flew++; farthest = Math.max(farthest, shot.x); }
  }
  assert.ok(flew > 0, '應該有射出子彈');
  assert.ok(farthest < wall, '子彈飛進牆裡');
  assert.equal(battle.shots.length, 0);
});

test('場地碰撞：地雷放在牆裡時改放在車子位置，不會埋進牆', () => {
  const arena = ARENAS.wasteland;
  const lab = mineLab(1);
  const wall = eastWall(arena, 600, 444);
  lab.place(wall - 20, 444);
  assert.equal(lab.mines().length, 1);
  const [mine] = lab.mines();
  assert.ok(!arenaBlocked(arena, mine.x, mine.y, 4));
  assert.equal(mine.x, wall - 20);
});

test('場地碰撞：牆隔著的目標不會被電弧或爆炸傷到（沿線有牆就不算）', () => {
  const arena = ARENAS.wasteland;
  const battle = new Battle(players4().slice(0, 1), 1, 'test', 0, seeded(5));
  // 貼著外框兩側（一個在場內，一個在場外）：中間隔著擋車格。
  assert.equal(battle.clearSegment({ x: 500, y: 444 }, { x: 500, y: 500 }), true);
  assert.equal(battle.clearSegment({ x: 500, y: 444 }, { x: 500, y: 20 }), false);
  assert.equal(battle.clearSegment({ x: eastWall(arena, 600, 444) - 10, y: 444 }, { x: 1010, y: 444 }), false);
});

test('敵人遇到前方的牆會繞開，不會一直頂著牆', () => {
  const arena = ARENAS.wasteland;
  const battle = new Battle(players4().slice(0, 1), 1, 'battle', 0, seeded(2));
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
    assert.ok(!battle.blocked(enemy.x, enemy.y, enemy.radius), '敵人進到牆裡');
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
  const battle = new Battle(players4().slice(0, 2), 1, 'test', 0, seeded(3));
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

test('戰場畫面資料只帶場地代號，不含格表；單人、多人、大廳與戰鬥都一樣', () => {
  const secret = ARENAS.wasteland.terrain.slice(2000, 2060);
  const solo = start(1);
  const lobby = new Session(profile, 2, seeded(51));
  lobby.join('guest-1', { ...profile, name: '車手-1' });
  const views = [lobby.view('host'), lobby.view('guest-1')];
  fight(solo);
  views.push(solo.view('host'));
  const team = start(2);
  team.enter(team.route[3][0]);
  views.push(team.view('host'), team.view('guest-1'));
  for (const view of views) {
    assert.equal(view.battle.arena, 'wasteland');
    assert.ok(!('map' in view.battle) && !('terrain' in view.battle));
    const text = JSON.stringify(view.battle);
    assert.ok(!text.includes(secret), '戰場畫面資料不該帶格表');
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
  session.enter(session.route[3][0]);
  const host = session.view('host');
  const guest = session.view('guest-1');
  const hostView = battleCamera(host.battle, 'host', 'follow', canvasBox);
  const guestView = battleCamera(guest.battle, 'guest-1', 'whole', canvasBox);
  assert.equal(hostView.scale, 1);
  assert.ok(guestView.scale < 1);
  assert.ok(!JSON.stringify(host).includes('whole'));
});
