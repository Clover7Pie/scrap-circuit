// 放在場上的東西：炸彈、地雷、油漬、煙幕、火焰與黑洞。行為照原作程式（各物件類型的更新函式），參數在數值表。
import { targetable } from './catalog.mjs';

export const LOW_HEIGHT = 16; // 從空中落下的東西降到這個高度以下才碰得到車。
const DEG = Math.PI / 180;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const alive = car => car.hp > 0 && !car.removed;
// 打得到放置物的外力（子彈、爆風、近戰）會讓它們爆炸；1 磅炸彈只看時間。
const FRAGILE = ['timed', 'remote', 'mine', 'moveMine', 'homingMine'];
// 地雷類只吃傷害、不怕火。
const FIREPROOF = ['mine', 'moveMine', 'homingMine'];

export class Hazards {
  items = [];
  #world;
  #hooks;

  // hooks.blast(point, level, scale, steps)：一次爆炸；hooks.radius(level, scale)：爆炸半徑；
  // hooks.barrage(item)：反應彈的連續爆炸；hooks.bounce(item, car)：被反射護盾彈回去。
  constructor(world, hooks) {
    this.#world = world;
    this.#hooks = hooks;
  }

  // 這一格裝備還在場上的東西。
  mine(owner, slot) {
    return this.items.filter(item => item.owner === owner && item.slot === slot && !item.gone);
  }

  // 丟出或放出一件。point 是出手位置。
  deploy(car, spec, key, slot, angle, point) {
    const item = {
      ...spec, id: this.#world.nextId(), kind: spec.place ?? spec.form, owner: car.id, team: car.team, key, slot,
      x: point.x, y: point.y, angle, lead: angle - car.angle, age: 0, z: 0, vz: 0, step: 0, gone: false,
    };
    if (spec.form === 'throw') Object.assign(item, { z: spec.height, vz: spec.rise, step: spec.speed / 60, flying: true, absorbed: 0 });
    else if (spec.form === 'napalm') Object.assign(item, { step: spec.speed / 60, dropped: 0 });
    else if (spec.form === 'flame') this.#attach(item, car);
    else if (spec.form === 'smoke') item.radius = 0;
    this.items.push(item);
  }

  // 黑洞彈落地後展開成黑洞。
  openHole(shot) {
    this.items.push({ ...shot, id: this.#world.nextId(), kind: 'hole', form: 'hole', age: 0, z: 0, radius: 0, gone: false });
  }

  fireAt({ x, y }, { fireRadius, burn, hitStop, invuln, knockSteps, knockForce }) {
    // 先讓火炬塔爆炸，下一步火堆才開始燒。
    this.items.push({ id: this.#world.nextId(), kind: 'fire', x, y, z: 0, age: -1, left: Infinity,
      radius: fireRadius, shotRadius: fireRadius, color: '#ff823b', burn, hitStop, invuln, knockSteps, knockForce });
  }

  // 遙控炸彈：按下就引爆。
  detonate(item) {
    item.struck = true;
  }

  // 圓心 (x, y)、半徑 radius 的攻擊碰到放置物。attack 是這次攻擊（damage 或 burn），source 用來分辨是不是同一發。
  // 回傳 true 表示碰到了（子彈到此為止）。
  disturb(x, y, radius, attack, source) {
    let touched = false;
    const fire = Boolean(attack.burn);
    for (const item of this.items) {
      if (item.gone || item.z > LOW_HEIGHT) continue;
      const fragile = FRAGILE.includes(item.kind) || item.kind === 'reaction' || item.kind === 'oil';
      if (!fragile || Math.hypot(item.x - x, item.y - y) > radius + item.shotRadius) continue;
      // 油漬只有爆炸與火焰點得著。
      if (item.kind === 'oil') {
        if (fire || attack.blasting) item.gone = true;
        continue;
      }
      if (fire && FIREPROOF.includes(item.kind)) continue;
      touched = true;
      if (item.kind !== 'reaction') { item.struck = true; continue; }
      // 反應彈不會被打爆，而是把傷害吸進去；同一發要隔一段時間才再算一次。
      item.seen ??= new Map();
      const again = fire ? 1 : attack.hitStop + attack.invuln + 1;
      if (item.age - (item.seen.get(source) ?? -Infinity) < again) continue;
      item.seen.set(source, item.age);
      item.absorbed += fire ? this.#world.burnPerStep() : attack.damage;
    }
    return touched;
  }

  // (x, y) 在不在煙幕裡。
  smoked(x, y) {
    return this.items.some(item => item.kind === 'smoke' && Math.hypot(item.x - x, item.y - y) <= item.radius);
  }

  // shots 是飛行中的彈體，黑洞會一起吸。
  advance(cars, shots) {
    for (const item of [...this.items]) {
      if (item.gone) continue;
      item.age++;
      if (item.kind === 'hole') this.#hole(item, cars, shots);
      else if (item.kind === 'smoke') this.#smoke(item);
      else if (item.kind === 'flame') this.#flame(item, cars);
      else if (item.kind === 'fire') this.#burn(item, cars);
      else if (item.kind === 'napalm') this.#napalm(item);
      else this.#thrown(item, cars);
    }
    this.items = this.items.filter(item => !item.gone);
  }

  view() {
    return this.items.map(({ id, x, y, angle, color, team, key, kind, z, radius, reach, tip, shotRadius, flying }) =>
      ({ id, x, y, angle, color, team, key, form: kind, height: z, radius, reach, tip, size: shotRadius, flying }));
  }

  #explode(item) {
    item.gone = true;
    this.#hooks.blast(item, item.blast, item.blastScale ?? 1, item.blastSteps);
  }

  #touching(item, cars) {
    return item.z <= LOW_HEIGHT && cars.find(car => alive(car) && this.#world.touch(car, item.x, item.y, item.shotRadius) !== null);
  }

  // 往前走一步；撞到牆時分兩軸試，擋住的那一軸反向（只有移動地雷在乎方向）。
  #move(item) {
    if (!item.step) return;
    const x = item.x + Math.cos(item.angle) * item.step;
    const y = item.y + Math.sin(item.angle) * item.step;
    if (!this.#world.blocked(x, y)) { item.x = x; item.y = y; return; }
    if (this.#world.blocked(x, item.y)) item.angle = Math.PI - item.angle;
    if (this.#world.blocked(item.x, y)) item.angle = -item.angle;
  }

  // 拋出去的東西：飛行（摩擦、重力），落地後照各自的規則。
  #thrown(item, cars) {
    const { kind } = item;
    if (item.struck && kind !== 'bomb1lb') return this.#explode(item);
    if (item.flying) {
      this.#move(item);
      item.step *= item.drag;
      item.vz -= item.gravity;
      item.z += item.vz;
      if (item.z <= 0) {
        item.z = 0;
        // 1 磅炸彈落地會彈起來，其他停在落點。
        if (kind === 'bomb1lb') item.vz = -(item.vz + item.gravity);
        else {
          item.vz = 0;
          item.step = 0;
          item.flying = false;
          item.landed = item.age;
          if (kind === 'firebomb') return this.#ignite(item, item, item.burnTime, item.radius);
        }
      }
    }
    if (kind === 'bomb1lb') return this.#contactBomb(item, cars);
    if (kind === 'timed') {
      if (!item.flying && item.age - item.landed >= item.fuse) this.#explode(item);
    } else if (kind === 'remote') this.#remote(item, cars);
    else if (kind === 'oil') this.#oil(item, cars);
    else if (kind === 'reaction') this.#reaction(item);
    else if (kind !== 'firebomb') this.#landmine(item, cars);
  }

  // 1 磅炸彈：飛行途中撞到車扣直擊（每台一次），時間到才爆炸。
  #contactBomb(item, cars) {
    if (item.age >= item.fuse) return this.#explode(item);
    if (item.z > LOW_HEIGHT) return;
    if (item.deaf) return void item.deaf--;
    this.#world.hitObstacles(item.x, item.y, item.shotRadius, item, item);
    item.hits ??= new Set();
    for (const car of cars) {
      if (!alive(car) || car.id === item.owner && !item.reflected || item.hits.has(car.id)) continue;
      const hit = this.#world.hit(car, item, item.shotRadius);
      if (hit === 'reflect') return this.#hooks.bounce(item, car);
      if (hit) item.hits.add(car.id);
    }
  }

  // 遙控炸彈平常等主人再按一次；簡化版電腦車的、或主人倒下的，有敵車進到爆炸範圍就自己爆。
  #remote(item, cars) {
    const owner = cars.find(car => car.id === item.owner && alive(car));
    const radius = this.#hooks.radius(item.blast, item.blastScale);
    const near = cars.some(car => targetable(car) && car.team !== item.team && distance(car, item) <= radius);
    if (near && !item.flying && (!owner || owner.team !== 0 && !owner.cpu)) this.#explode(item);
  }

  // 地雷、移動地雷、追蹤地雷：碰到車（含放的人）就爆。後兩種時間到也會爆。
  #landmine(item, cars) {
    if (this.#touching(item, cars)) return this.#explode(item);
    if (item.life && item.age >= item.life) return this.#explode(item);
    if (item.flying) return;
    if (item.kind === 'moveMine') {
      // 落地等 wait 步，之後每 turnSteps 步換一個隨機方向走。
      const walking = item.age - item.landed - item.wait;
      if (walking >= 0 && walking % item.turnSteps === 0) Object.assign(item, { angle: this.#world.random() * Math.PI * 2, step: item.creep / 60 });
      this.#move(item);
    } else if (item.kind === 'homingMine') {
      const enemies = cars.filter(car => targetable(car) && car.team !== item.team && distance(car, item) <= item.sight);
      item.step = 0;
      if (!enemies.length) return;
      const target = enemies.reduce((closest, next) => distance(item, next) < distance(item, closest) ? next : closest);
      item.angle = Math.atan2(target.y - item.y, target.x - item.x);
      item.step = Math.min(item.creep / 60, distance(item, target));
      this.#move(item);
    }
  }

  // 油漬：落地後第一台壓到的車打滑。氣墊車壓過去沒事；履帶車與全方向車壓掉油漬但不打滑。
  #oil(item, cars) {
    if (item.flying || item.age - item.landed < item.settle) return;
    const victim = cars.find(car => alive(car) && this.#world.touch(car, item.x, item.y, item.shotRadius) !== null && this.#world.oil(car, item));
    if (victim) item.gone = true;
  }

  // 反應彈：吸收的傷害到 capacity 就引發連續大爆炸。
  #reaction(item) {
    // 越吸越大，只影響畫面。
    item.radius = item.shotRadius * (1 + 2 * Math.min(1, item.absorbed / item.capacity));
    if (item.absorbed < item.capacity) return;
    item.gone = true;
    this.#hooks.barrage(item);
  }

  #smoke(item) {
    item.radius = item.cloud * Math.min(1, item.age / item.grow);
    if (item.age >= item.life + item.fade) item.gone = true;
  }

  // 火焰槍的火舌跟著車：兩個圓，一個在車身中心前 reach 點，另一個再往前 tip 點。
  #attach(item, car) {
    item.angle = car.angle + item.lead;
    item.x = car.x;
    item.y = car.y;
  }

  #flame(item, cars) {
    const owner = cars.find(car => car.id === item.owner && alive(car));
    if (!owner || item.age > item.life) { item.gone = true; return; }
    this.#attach(item, owner);
    this.#scorch(item, this.flamePoints(item), cars, owner);
  }

  // 火舌打得到的圓心；牆後面打不到。
  flamePoints(item) {
    return [item.reach, item.reach + item.tip]
      .map(at => ({ x: item.x + Math.cos(item.angle) * at, y: item.y + Math.sin(item.angle) * at }))
      .filter(point => !this.#world.wallBetween(item, point));
  }

  #ignite(item, point, left, radius) {
    this.items.push({ ...item, id: this.#world.nextId(), kind: 'fire', x: point.x, y: point.y, z: 0, age: 0, left, radius, shotRadius: radius, step: 0, gone: false });
    if (item.kind !== 'napalm') item.gone = true;
  }

  #burn(item, cars) {
    if (item.age <= 0) return;
    this.#scorch(item, [item], cars);
    if (item.age >= item.left) item.gone = true;
  }

  // 火焰：燒到點上的每一台車（from 是火舌的主人，自己的火舌燒不到自己）。
  #scorch(item, points, cars, owner = null) {
    for (const point of points) {
      this.disturb(point.x, point.y, item.shotRadius, item, item);
      this.#world.hitObstacles(point.x, point.y, item.shotRadius, item, item);
      for (const car of cars) {
        if (!alive(car) || car === owner) continue;
        const side = this.#world.touch(car, point.x, point.y, item.shotRadius);
        if (side) this.#world.strike(car, item, side, owner ?? point);
      }
    }
  }

  // 汽油彈：往前飛，每 interval 步在地上留一團火，共 patches 團。
  #napalm(item) {
    const x = item.x + Math.cos(item.angle) * item.step;
    const y = item.y + Math.sin(item.angle) * item.step;
    if (this.#world.blocked(x, y)) { item.gone = true; return; }
    item.x = x;
    item.y = y;
    if (item.age % item.interval) return;
    this.#ignite(item, item, item.patchLife, item.radius);
    if (++item.dropped >= item.patches) item.gone = true;
  }

  // 黑洞：grow 步長到最大、維持 hold 步、shrink 步縮掉。吸力與傷害範圍照目前大小。
  #hole(item, cars, shots) {
    const shrinking = item.age - item.grow - item.hold;
    const share = shrinking > 0 ? 1 - shrinking / item.shrink : .25 + .75 * Math.min(1, item.age / item.grow);
    if (share <= 0) { item.gone = true; return; }
    // 場上同時只能有一個：新的長到最大時如果還有另一個，兩個一起消失。
    if (item.age === item.grow) {
      const others = this.items.filter(other => other !== item && other.kind === 'hole' && !other.gone);
      if (others.length) {
        for (const hole of [item, ...others]) hole.gone = true;
        return;
      }
    }
    item.radius = item.pullRadius * share;
    const attack = { attackKind: 'blast', x: item.x, y: item.y, damage: item.holeDamage, hitStop: item.holeStop,
      invuln: 0, knockSteps: item.holeKnockSteps, knockForce: item.holeKnockForce };
    this.#world.hitObstacles(item.x, item.y, item.hitRadius * share, attack, item);
    for (const car of cars) {
      if (!alive(car)) continue;
      this.#world.gravity(car, item, item.radius);
      this.#world.hit(car, attack, item.hitRadius * share);
    }
    // 子彈、飛彈、炸彈與地雷很輕，用最大的吸力。
    for (const thing of [...shots, ...this.items]) {
      if (thing === item || thing.hidden || thing.gone || ['hole', 'fire', 'smoke', 'flame'].includes(thing.kind)) continue;
      const length = distance(thing, item);
      if (length > item.radius || length < 1e-6) continue;
      const move = Math.min(item.suction, length) / length;
      thing.x += (item.x - thing.x) * move;
      thing.y += (item.y - thing.y) * move;
    }
  }
}

// 打滑中的車這一步車頭被轉幾度：有打方向就照那個方向猛轉，沒打方向就左右亂晃。steering 是 -1／0／1。
export function oilSpin(oil, steering, random) {
  const degrees = steering ? steering * (oil.rate + Math.floor(random() * 4)) : (random() < .5 ? -1 : 1) * oil.free;
  return degrees * DEG;
}
