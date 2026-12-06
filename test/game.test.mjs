import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../game/battle.mjs';
import { CARS, DEFAULT_KEYS, DEFAULT_MESSAGES, makeRoute } from '../game/catalog.mjs';
import { Session } from '../game/session.mjs';
import { itemTooltip, quickDirection, quickWheel, settings } from '../game/ui.mjs';

const profile = { name: '車手', car: 'dart', starter: 'rivet', slot: 1 };
function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function start(size = 1) {
  const session = new Session(profile, size, seeded(51));
  const ids = ['host'];
  for (let i = 1; i < size; i++) {
    ids.push('guest-' + i);
    assert.equal(session.join(ids[i], { ...profile, name: '車手-' + i }), true);
  }
  ids.forEach(id => session.dispatch(id, { type: 'ready' }));
  if (size > 1) session.step(3.1);
  assert.equal(session.phase, 'traveler');
  for (const player of session.players) {
    assert.equal(player.options.length, 3);
    session.dispatch(player.id, { type: 'gift', id: player.options[0] });
    if (player.pendingGift) session.dispatch(player.id, { type: 'giftItem', group: 0, index: 0 });
  }
  assert.equal(session.phase, 'map');
  return session;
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


test('通用彈藥包：補到上限、補不滿時留包，戰鬥中不能使用', () => {
  const session = start();
  const player = session.players[0];
  session.supply(player);
  assert.equal(player.ammoPacks.length, 2);
  assert.ok(player.ammoPacks.every(pack => pack.rounds === 6));
  const [first, second] = player.ammoPacks;

  const flare = session.item('flare');
  flare.ammo = 7;
  player.bag.push(flare);
  session.dispatch('host', { type: 'useAmmo', pack: first.id, weapon: flare.id });
  assert.equal(flare.ammo, 10);
  assert.equal(first.rounds, 3);
  assert.deepEqual(player.ammoPacks.map(pack => pack.id), [first.id, second.id]);

  session.dispatch('host', { type: 'useAmmo', pack: first.id, weapon: flare.id });
  assert.equal(flare.ammo, 10);
  assert.equal(first.rounds, 3);

  const rotor = session.item('rotor');
  rotor.ammo = 0;
  player.bag.push(rotor);
  session.dispatch('host', { type: 'useAmmo', pack: first.id, weapon: rotor.id });
  assert.equal(rotor.ammo, 3);
  assert.deepEqual(player.ammoPacks.map(pack => pack.id), [second.id]);

  const starter = player.slots.find(Boolean);
  session.dispatch('host', { type: 'useAmmo', pack: second.id, weapon: starter.id });
  assert.equal(player.ammoPacks.length, 1);
  assert.equal(second.rounds, 6);

  session.enter(session.route[3][0]);
  assert.equal(session.phase, 'battle');
  rotor.ammo = 0;
  session.dispatch('host', { type: 'useAmmo', pack: second.id, weapon: rotor.id });
  assert.equal(rotor.ammo, 0);
  assert.equal(second.rounds, 6);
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
  session.dispatch('host', { type: 'useAmmo', pack: host.ammoPacks[0].id, weapon: weapon.id });
  assert.equal(weapon.ammo, 6);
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

test('提示：武器數值、升級前後比較、設備說明與滿級', () => {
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
  assert.doesNotMatch(plain, /upgrade-compare/);

  const compare = tip({ tooltip: 'upgrade', item: String(rotor.id) });
  assert.match(compare, /upgrade-compare/);
  assert.match(compare, /<td>38<\/td><td class="improved">48\.64<\/td>/);
  assert.match(compare, /<td>0\.57 秒<\/td><td>0\.57 秒<\/td>/);

  rotor.level = 5;
  assert.doesNotMatch(tip({ tooltip: 'upgrade', item: String(rotor.id) }), /upgrade-compare/);

  assert.match(tip({ tooltip: 'gear', key: 'coil' }), /回收線圈/);
  assert.equal(tip({ tooltip: 'gear', key: 'missing' }), '');
  assert.match(tip({ tooltip: 'weapon-offer', weapon: 'flare' }), /10 \/ 10 發/);
  assert.equal(tip({ tooltip: 'weapon', item: '99999' }), '');
});

test('提示：護罩顯示持續時間，戰鬥中讀取即時彈藥', () => {
  const session = start();
  const player = session.players[0];
  const shield = session.item('shield');
  player.bag.push(shield);
  const compare = itemTooltip(session.view('host'), { dataset: { tooltip: 'upgrade', item: String(shield.id) } });
  assert.match(compare, /護罩持續時間/);
  assert.match(compare, /1\.85 秒<\/td><td class="improved">2\.25 秒/);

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
    const config = { mode, volume: .3, quick: [...DEFAULT_MESSAGES], keys: structuredClone(DEFAULT_KEYS) };
    const html = settings(config, null, false);
    assert.match(html, /方向鍵/);
    assert.match(html, /中鍵/);
    assert.match(html, /F/);
    assert.doesNotMatch(html, /再按左鍵傳送/);
  }
});
