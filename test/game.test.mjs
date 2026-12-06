import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../game/battle.mjs';
import { CARS, makeRoute } from '../game/catalog.mjs';
import { Session } from '../game/session.mjs';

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
  session.dispatch(host, { type: 'cursor', x: .25, y: .65 });
  assert.deepEqual(session.view(one).cursor[host], { x: .25, y: .65 });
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

