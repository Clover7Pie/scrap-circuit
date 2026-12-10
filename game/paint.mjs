import { arenaById } from './arena.mjs';
import { battleCamera, DEFAULT_CAMERA, worldToCanvas } from './camera.mjs';
import { CARS, clamp } from './catalog.mjs';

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

// 背景圖在瀏覽器裡第一次用到時才載入；載入完成前先畫純色底。
function arenaImage(arena) {
  if (!backgrounds.has(arena.id)) {
    const image = new Image();
    image.src = arena.image;
    backgrounds.set(arena.id, image);
  }
  return backgrounds.get(arena.id);
}

function drawBackground(context, arena) {
  const image = arenaImage(arena);
  if (image.complete && image.naturalWidth) {
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, arena.size, arena.size);
  } else {
    rectangle(context, 0, 0, arena.size, arena.size, '#2a2d26');
  }
}

// 跟車時，畫面外的隊友在畫面邊緣用箭頭標出方向。
function drawTeammateArrows(context, battle, self, view, canvas) {
  for (const car of battle.cars) {
    if (car.team !== 0 || car.id === self || car.hp <= 0) continue;
    const point = worldToCanvas(view, car);
    if (point.x >= 0 && point.x <= canvas.width && point.y >= 0 && point.y <= canvas.height) continue;
    const dx = point.x - canvas.width / 2;
    const dy = point.y - canvas.height / 2;
    const inset = 16;
    const fit = Math.min((canvas.width / 2 - inset) / Math.abs(dx || 1e-9), (canvas.height / 2 - inset) / Math.abs(dy || 1e-9));
    context.save();
    context.translate(canvas.width / 2 + dx * fit, canvas.height / 2 + dy * fit);
    context.rotate(Math.atan2(dy, dx));
    context.beginPath();
    context.moveTo(11, 0);
    context.lineTo(-8, -8);
    context.lineTo(-8, 8);
    context.closePath();
    context.fillStyle = car.color;
    context.globalAlpha = .85;
    context.fill();
    context.strokeStyle = '#101310';
    context.lineWidth = 1.5;
    context.stroke();
    context.restore();
  }
}

export function paintArena(canvas, battle, self, mode = DEFAULT_CAMERA) {
  if (!canvas || !battle) return;
  const context = canvas.getContext('2d');
  const view = battleCamera(battle, self, mode, canvas);
  context.setTransform(1, 0, 0, 1, 0, 0);
  rectangle(context, 0, 0, canvas.width, canvas.height, '#111411');
  context.save();
  context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
  drawBackground(context, arenaById(battle.arena));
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
  context.restore();
  if (mode === 'follow') drawTeammateArrows(context, battle, self, view, canvas);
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
