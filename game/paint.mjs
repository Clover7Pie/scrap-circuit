import { CARS, REGIONS, clamp } from './catalog.mjs';

const TAU = Math.PI * 2;
const backgrounds = new Map();

function path(context, points) {
  context.beginPath();
  points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
  context.closePath();
}
function rectangle(context, x, y, w, h, color) {
  context.fillStyle = color;
  context.fillRect(x, y, w, h);
}
function circle(context, x, y, radius, color, outline = false) {
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
  if (outline) {
    context.strokeStyle = color;
    context.stroke();
  } else {
    context.fillStyle = color;
    context.fill();
  }
}

export function drawVehicle(context, car, scale = 1, showWeapon = true) {
  const wide = car.kind === 'ram' || car.radius > 23;
  const slim = car.kind === 'dart';
  const half = wide ? 18 : slim ? 12 : 15;
  const length = wide ? 26 : slim ? 23 : 24;
  const turret = car.kind === 'turret' || car.kind === 'eye';
  const wreck = car.hp <= 0;
  context.save();
  context.translate(car.x, car.y);
  context.rotate(car.angle);
  context.scale(scale, scale);
  context.globalAlpha = wreck ? .47 : 1;
  context.shadowColor = '#0008';
  context.shadowBlur = 8;
  context.shadowOffsetY = 4;
  rectangle(context, -length - 4, -half - 4, length * 2 + 7, half * 2 + 8, '#161813');
  context.shadowColor = 'transparent';
  for (const y of [-half - 3, half - 4]) {
    rectangle(context, -length + 1, y, length * 2 - 4, 7, '#282c26');
    for (let x = -length + 3; x < length - 4; x += 5) rectangle(context, x, y + 1, 2, 5, '#51584b');
  }
  path(context, [[-length + 2, -half + 2], [length - 9, -half + 2], [length + 1, -half + 8], [length + 1, half - 8], [length - 9, half - 2], [-length + 2, half - 2], [-length - 1, half - 5], [-length - 1, -half + 5]]);
  context.fillStyle = car.stun > 0 ? '#f0ddd2' : car.color;
  context.fill();
  context.strokeStyle = '#171b15';
  context.lineWidth = 1.6;
  context.stroke();
  rectangle(context, -length + 4, -half + 5, 12, 2, '#15191390');
  for (let x = -length + 5; x <= -length + 13; x += 4) rectangle(context, x, -half + 5, 1, half * 2 - 10, '#3c4639');
  rectangle(context, -7, -half + 6, 19, half * 2 - 12, '#242b24');
  rectangle(context, -4, -half + 7, 13, half * 2 - 14, turret ? '#a84d46' : '#708379');
  rectangle(context, 7, -half + 8, 4, half * 2 - 16, '#b9d2bc');
  rectangle(context, length - 8, -half + 4, 5, 3, '#f7e2a1');
  rectangle(context, length - 8, half - 7, 5, 3, '#f7e2a1');
  rectangle(context, -length + 2, -half + 4, 3, 4, '#fa8b70');
  rectangle(context, -length + 2, half - 8, 3, 4, '#fa8b70');
  if (showWeapon && !wreck && car.kind !== 'dummy') {
    const guns = car.guns || [null, true, null, null, null, null];
    guns.forEach((gun, index) => {
      if (!gun) return;
      const back = index > 2;
      const y = (index % 3 - 1) * 9;
      rectangle(context, back ? -length - 6 : 5, y - 2, length + 2, 4, '#222721');
      rectangle(context, back ? -length - 6 : length - 2, y - 1, 6, 2, '#a3a99a');
    });
  }
  if (car.kind === 'dummy') {
    context.lineWidth = 2;
    circle(context, 0, 0, 8, '#f4d399', true);
    circle(context, 0, 0, 3, '#f4d399');
  }
  context.restore();
}

function arenaBackground(map) {
  const key = map.variant + ':' + map.type;
  if (backgrounds.has(key)) return backgrounds.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = map.width;
  canvas.height = map.height;
  const context = canvas.getContext('2d');
  const region = REGIONS[map.variant];
  rectangle(context, 0, 0, map.width, map.height, region.floor);
  context.lineWidth = 1;
  context.strokeStyle = region.grid;
  context.beginPath();
  for (let x = 20; x < map.width; x += 22) { context.moveTo(x + .5, 0); context.lineTo(x + .5, map.height); }
  for (let y = 20; y < map.height; y += 22) { context.moveTo(0, y + .5); context.lineTo(map.width, y + .5); }
  context.stroke();
  for (let index = 0; index < 960; index++) {
    const x = index * 43.79 % map.width;
    const y = index * 71.57 % map.height;
    rectangle(context, x, y, index % 4 + 1, 1, index % 3 === 0 ? '#a89b7330' : '#120f0b38');
  }
  const inner = context.createRadialGradient(460, 270, 20, 460, 270, 510);
  inner.addColorStop(0, '#bc9a5020');
  inner.addColorStop(.65, '#1714110d');
  inner.addColorStop(1, '#0c100db0');
  rectangle(context, 0, 0, map.width, map.height, inner);
  context.strokeStyle = region.stripe;
  context.globalAlpha = .35;
  context.lineWidth = 2;
  context.setLineDash([8, 9]);
  context.strokeRect(18, 18, map.width - 36, map.height - 36);
  context.beginPath();
  context.moveTo(map.width / 2, 36);
  context.lineTo(map.width / 2, map.height - 36);
  context.stroke();
  context.setLineDash([]);
  context.globalAlpha = 1;
  for (const wall of map.walls) {
    const { x, y, w, h } = wall;
    rectangle(context, x + 6, y + 8, w, h, '#101210b0');
    rectangle(context, x, y, w, h, region.wall);
    rectangle(context, x + 4, y + 4, w - 8, h - 8, '#14171250');
    context.strokeStyle = '#b9b09e32';
    context.strokeRect(x + 2, y + 2, w - 4, h - 4);
    for (let offset = 10; offset < w - 8; offset += 12) {
      path(context, [[x + offset, y + 3], [x + offset + 6, y + 3], [x + offset + 1, y + 9], [x + offset - 5, y + 9]]);
      context.fillStyle = region.stripe;
      context.fill();
    }
    for (const point of [[x + 7, y + h - 7], [x + w - 7, y + h - 7]]) circle(context, ...point, 2, '#d9cdb776');
  }
  context.font = 'bold 24px Consolas, monospace';
  context.fillStyle = '#d4c59b44';
  context.fillText(map.type === 'test' ? 'TEST RANGE' : 'SCRAP / 0' + (map.variant + 1), 38, 52);
  for (const [x, label] of [[41, 'A'], [map.width - 79, 'B']]) {
    context.font = '900 57px Consolas, monospace';
    context.fillStyle = '#c3b4921d';
    context.fillText(label, x, map.height - 33);
  }
  backgrounds.set(key, canvas);
  return canvas;
}

export function paintArena(canvas, battle, self) {
  if (!canvas || !battle) return;
  const context = canvas.getContext('2d');
  context.drawImage(arenaBackground(battle.map), 0, 0);
  for (const mine of battle.mines) drawMine(context, mine);
  for (const car of battle.cars) {
    if (car.telegraph > 0) {
      context.save();
      context.translate(car.x, car.y);
      context.rotate(car.angle);
      context.globalAlpha = .26 + (Math.sin(battle.time * 28) + 1) * .10;
      rectangle(context, 0, -18, 710, 36, '#ff775c');
      context.restore();
    }
    if (car.shield > 0) {
      context.lineWidth = 2;
      circle(context, car.x, car.y, car.radius + 13, '#9ce2ccbb', true);
      circle(context, car.x, car.y, car.radius + 10, '#8ce3cc25');
    }
    if (car.id === self) {
      context.save();
      context.lineWidth = 1.5;
      context.setLineDash([5, 4]);
      circle(context, car.x, car.y, car.radius + 10, '#e6f2a8bd', true);
      context.restore();
    }
    drawVehicle(context, car);
    context.textAlign = 'center';
    context.font = '600 12px system-ui,sans-serif';
    context.fillStyle = car.color;
    if (car.name) context.fillText(car.name, car.x, car.y - 30);
    if (car.team === 0 || car.hp < car.maxHp) {
      const y = car.y + car.radius + 9;
      rectangle(context, car.x - 18, y, 36, 4, '#101713');
      rectangle(context, car.x - 18, y, 36 * (car.hp > 0 ? car.hp / car.maxHp : car.revive), 4, car.hp > 0 ? car.color : '#dcf6a3');
    }
    if (car.hp === 0 && battle.type !== 'test') context.fillText('等待救援', car.x, car.y + car.radius + 27);
  }
  for (const shot of battle.shots) {
    if (shot.mode === 'homing') { drawMissile(context, shot, battle.time); continue; }
    const length = shot.mode === 'pierce' ? 18 : shot.mode === 'blast' ? 12 : 8;
    context.beginPath();
    context.moveTo(shot.x - Math.cos(shot.angle) * length, shot.y - Math.sin(shot.angle) * length);
    context.lineTo(shot.x, shot.y);
    context.strokeStyle = shot.color;
    context.lineWidth = shot.mode === 'blast' ? 5 : 3;
    context.stroke();
    circle(context, shot.x, shot.y, 1.6, '#fff2d5');
  }
  for (const effect of battle.effects) {
    context.save();
    context.globalAlpha = clamp(effect.life * 4, 0, 1);
    context.lineWidth = 2;
    if (effect.kind === 'arc') {
      for (const skew of [-.32, 0, .32]) {
        context.beginPath();
        context.moveTo(effect.x, effect.y);
        for (let index = 1; index <= 6; index++) {
          const a = effect.angle + skew + Math.sin(index * 9 + battle.time * 100) * .15;
          context.lineTo(effect.x + Math.cos(a) * index * 12, effect.y + Math.sin(a) * index * 12);
        }
        context.strokeStyle = effect.color;
        context.stroke();
      }
    } else {
      circle(context, effect.x, effect.y, effect.kind === 'ring' ? effect.size * (1 - effect.life) : effect.size * .42, effect.color, effect.kind === 'ring');
    }
    context.restore();
  }
}

export function drawGarage(canvas, kind) {
  if (!canvas) return;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.save();
  context.translate(108, 75);
  context.strokeStyle = '#a8b97640';
  context.lineWidth = 1;
  context.setLineDash([4, 5]);
  circle(context, 0, 0, 62, '#bed18955', true);
  circle(context, 0, 0, 69, '#bed18935', true);
  context.beginPath();
  context.moveTo(-92, 0);
  context.lineTo(90, 0);
  context.moveTo(0, -68);
  context.lineTo(0, 68);
  context.stroke();
  context.restore();
  drawVehicle(context, { x: 108, y: 75, angle: -.29, kind, color: CARS[kind].color, hp: 1 }, 2.3);
}

function drawMine(context, mine) {
  context.save();
  circle(context, mine.x, mine.y, 9, '#15110e');
  circle(context, mine.x, mine.y, 7, '#4a4034');
  context.lineWidth = 2;
  circle(context, mine.x, mine.y, 7, mine.color, true);
  circle(context, mine.x, mine.y, 2.5, mine.color);
  context.restore();
}

function drawMissile(context, shot, time) {
  context.save();
  context.translate(shot.x, shot.y);
  context.rotate(shot.angle);
  const flame = 9 + Math.sin(time * 90 + shot.id) * 3;
  context.beginPath();
  context.moveTo(-8, -2.5);
  context.lineTo(-8 - flame, 0);
  context.lineTo(-8, 2.5);
  context.fillStyle = '#ff6a3dcc';
  context.fill();
  context.beginPath();
  context.moveTo(11, 0);
  context.lineTo(-8, -4.5);
  context.lineTo(-8, 4.5);
  context.closePath();
  context.fillStyle = shot.color;
  context.fill();
  context.strokeStyle = '#2b1b10';
  context.lineWidth = 1;
  context.stroke();
  context.restore();
}
