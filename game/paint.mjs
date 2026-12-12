import { arenaById } from './arena.mjs';
import { battleCamera, controlled, DEFAULT_CAMERA, pilotOf, worldToCanvas } from './camera.mjs';
import { CARS, COLORS, WEAPONS, clamp, deviceOn } from './catalog.mjs';
import { SPRITES } from './sprites/index.mjs';

const TAU = Math.PI * 2;
// 原作畫圖的全域縮放（208 ÷ 256），和大小 256 的車身、碰撞區同一個係數；砲彈與爆炸照這個畫。
const OBJECT_ZOOM = 0xD0 / 256;
// 爆炸等級 → 圖像編號（等級 3 的動畫和等級 2 一樣）。
const BLAST_ART = { small: 0, medium: 1, large: 2, huge: 2 };
const backgrounds = new Map();
const sheets = new Map();

// 玩家的 6 種顏色（COLORS 的順序）對應原作車身的 6 組調色盤（紅黃、綠、藍、紅、黑橘、黃藍）；
// 原作的 6 組裡沒有紫與棕，所以紫用深紅、棕用黑橘。敵車用黑橘，另外在車底畫一圈紅色記號。
const PLAYER_PALETTES = [0, 2, 1, 5, 3, 4];
const ENEMY_PALETTE = 4;
export const paletteOf = color => {
  const index = COLORS.findIndex(([, value]) => value === color);
  return index >= 0 ? PLAYER_PALETTES[index] : ENEMY_PALETTE;
};
// 車頭方向（弧度，0 朝東，順時針）換成原作 32 個方向中最接近的一個（0 朝上，順時針每格 11.25 度）。
export const directionOf = angle => (Math.round((angle + Math.PI / 2) / TAU * 32) % 32 + 32) % 32;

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

// 圖像在瀏覽器裡第一次用到時才載入；載入完成前（以及沒有圖像的環境）畫簡單的方塊車。
function sprite(name) {
  if (typeof Image === 'undefined') return null;
  if (!sheets.has(name)) {
    const image = new Image();
    image.src = SPRITES[name].image;
    sheets.set(name, image);
  }
  const image = sheets.get(name);
  return image.complete && image.naturalWidth ? image : null;
}

// 原作畫車的縮放和碰撞區用同一個係數（車體大小 × 208 ÷ 65536）；ahead 是碰撞圓（半徑 0 的不算）的中心在車位置前方幾點。
// 位置和戰鬥一樣先扣掉轉動中心 pivot。用目前的數值表（沒給就用預設值），金手指改了車身大小，圖跟著變。
function carShape(kind, tuning) {
  const { size, scale, frontRadius, rearRadius, frontOffset, rearOffset, pivot = 0 } = (tuning?.cars[kind] ?? CARS[kind]).hit;
  const zoom = size * scale / 65536;
  const offsets = [[frontRadius, frontOffset], [rearRadius, rearOffset]].filter(([radius]) => radius > 0).map(([, offset]) => offset - pivot);
  const middle = offsets.reduce((sum, offset) => sum + offset, 0) / (offsets.length || 1);
  return { zoom, ahead: -middle * zoom / 256 };
}

function drawPlainCar(context, car) {
  const radius = car.radius || 15;
  context.save();
  context.translate(car.x, car.y);
  context.rotate(car.angle);
  context.fillStyle = car.color;
  context.strokeStyle = '#171b15';
  context.lineWidth = 1.6;
  context.beginPath();
  context.rect(-radius - 4, -radius, radius * 2 + 8, radius * 2);
  context.fill();
  context.stroke();
  context.fillStyle = '#f7e2a1';
  context.fillRect(radius, -3, radius, 6);
  context.restore();
}

// 主砲疊在車身圖上：位置是原作這個車身方向的掛載點；戰車砲塔另外跟著 car.turret 轉，顏色跟著車身。
function drawCannon(context, car, scale, origin, zoom) {
  const key = car.guns?.find(gun => gun && SPRITES[gun.key]?.cell)?.key;
  const sheet = key && sprite(key);
  if (!sheet) return;
  const { cell, offsets } = SPRITES[key];
  const turret = WEAPONS[key].turret;
  const direction = directionOf(car.angle + (turret ? car.turret ?? 0 : 0));
  const [mountX, mountY] = SPRITES[car.kind ?? 'buggy'].mount[directionOf(car.angle)];
  const [left, top] = offsets[direction];
  context.drawImage(sheet, direction * cell.width, (turret ? paletteOf(car.color) : 0) * cell.height, cell.width, cell.height,
    origin.x + (mountX + left) * zoom * scale, origin.y + (mountY + top) * zoom * scale,
    cell.width * zoom * scale, cell.height * zoom * scale);
}

export function drawVehicle(context, car, scale = 1, tuning) {
  const wreck = car.hp <= 0;
  scale *= car.wreckScale ?? 1;
  const kind = Object.hasOwn(CARS, car.kind) ? car.kind : 'buggy';
  context.save();
  // 隱形的車半透明。
  context.globalAlpha = wreck ? .47 : car.guns && deviceOn(car, 'stealth') ? .35 : 1;
  const sheet = sprite(kind);
  if (!sheet) drawPlainCar(context, { ...car, radius: car.radius * (car.wreckScale ?? 1) });
  else {
    const { cell, offsets } = SPRITES[kind];
    // 圖置中在兩個碰撞圓的中心，看到的車身就是打得到、撞得到的範圍。
    const { zoom, ahead } = carShape(kind, tuning);
    const direction = directionOf(car.angle);
    const row = paletteOf(car.color);
    const [left, top] = offsets[direction];
    // 置中後的車身圖中心在畫布上的位置，主砲的掛載點相對於它。
    const origin = { x: car.x + Math.cos(car.angle) * ahead * scale, y: car.y + Math.sin(car.angle) * ahead * scale };
    context.drawImage(sheet, direction * cell.width, row * cell.height, cell.width, cell.height,
      origin.x + left * zoom * scale, origin.y + top * zoom * scale, cell.width * zoom * scale, cell.height * zoom * scale);
    drawCannon(context, car, scale, origin, zoom);
  }
  context.restore();
}

// 特殊裝備開著時罩在車上的樣子：三種護盾是不同顏色的球（護盾擋下時變亮）、發熱是橘色火罩、旋轉是兩道弧、衝刺在車尾噴火。
const BUBBLES = { shield: '#7fe0a0', energyShield: '#ff8fd0', reflectShield: '#8cc8ff', heat: '#ff7a2f' };
function drawDevices(context, car, time) {
  if (car.hp <= 0 || !car.guns) return;
  context.save();
  context.lineWidth = 2;
  if (car.boost) {
    for (let puff = 0; puff < 3; puff++) {
      const back = car.radius + 6 + puff * 11;
      circle(context, car.x - Math.cos(car.angle) * back, car.y - Math.sin(car.angle) * back, 9 - puff * 2, ['#ffe27a', '#ff9a3c', '#ff5a2a88'][puff]);
    }
  }
  let ring = car.radius + 9;
  for (const [key, color] of Object.entries(BUBBLES)) {
    if (!deviceOn(car, key)) continue;
    circle(context, car.x, car.y, ring, color + (key === 'shield' && car.flash ? '88' : '33'));
    circle(context, car.x, car.y, ring, color + 'dd', true);
    ring += 4;
  }
  for (const [key, way] of [['spinLeft', -1], ['spinRight', 1]]) {
    if (!deviceOn(car, key)) continue;
    context.strokeStyle = '#a6f27acc';
    context.lineWidth = 4;
    for (const half of [0, Math.PI]) {
      const from = time * 18 * way + half;
      context.beginPath();
      context.arc(car.x, car.y, car.radius + 7, from, from + 1.9);
      context.stroke();
    }
  }
  context.restore();
}

// 步行駕駛的圖一排 20 張：走路 4 格 × 4 方向（上、右、下、左），再接被打中的 4 方向；走路每 8 步換一格。
const STRIDE_STEPS = 8;
// 跳車時在螢幕上最高飛多高。
const EJECT_HEIGHT = 48;

// (x, y) 是駕駛站的位置。跳車時邊飛邊轉，被擊退時離地，倒地時躺平。
function drawDriver(context, driver, time) {
  const down = driver.hp <= 0;
  const flying = driver.air > 0;
  const lift = flying ? Math.sin(Math.PI * driver.air / driver.airSteps) * EJECT_HEIGHT : driver.thrown ? 10 : 0;
  context.save();
  if (lift) circle(context, driver.x, driver.y, driver.radius, '#0005');
  context.translate(driver.x, driver.y - lift);
  if (flying) context.rotate(time * 14);
  else if (down) context.rotate(Math.PI / 2);
  else if (driver.gesturing && !driver.thrown) {
    // 聽見喇叭時原地左右搖擺。
    context.fillStyle = '#ffe27a';
    context.font = 'bold 16px system-ui';
    context.textAlign = 'center';
    context.fillText('!', 0, -15);
    context.rotate(Math.sin(time * 26) * .45);
  }
  if (down) context.globalAlpha = .75;
  const name = `driver_${driver.kind}`;
  const image = sprite(name);
  if (!image) {
    circle(context, 0, 0, driver.radius, driver.color);
    circle(context, 0, 0, driver.radius, '#171b15', true);
  } else {
    const { cell, origin, scale } = SPRITES[name];
    const direction = (Math.round((driver.angle + Math.PI / 2) / TAU * 4) % 4 + 4) % 4;
    const hurt = down || flying || driver.thrown || driver.gesturing;
    const column = (hurt ? 4 : Math.floor(driver.stride / STRIDE_STEPS) % 4) * 4 + direction;
    const zoom = OBJECT_ZOOM * scale;
    context.drawImage(image, column * cell.width, paletteOf(driver.color) * cell.height, cell.width, cell.height,
      -origin[0] * zoom, -origin[1] * zoom, cell.width * zoom, cell.height * zoom);
  }
  if (driver.pistol && !down && !flying && !driver.thrown && !driver.gesturing) {
    context.rotate(driver.angle);
    rectangle(context, 4, -2, 11, 4, '#232b23');
    rectangle(context, 6, -2, 9, 2, '#c1d09b');
    rectangle(context, 5, 1, 3, 4, '#837253');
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
  // 隊友在步行就指向他本人，在車上就指向他開的那台。
  const mates = [...(battle.drivers ?? []).filter(driver => driver.team === 0).map(driver => driver.owner),
    ...battle.cars.filter(car => car.team === 0).map(pilotOf).filter(id => id !== null)];
  for (const id of new Set(mates)) {
    const car = controlled(battle, id);
    if (id === self || !car || car.hp <= 0 && !car.foot) continue;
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

// 三種波導砲共用同一張圖，大的照原作的大小係數放大。
const SHOT_SCALE = { waveMid: 1.75, waveLarge: 3, waveT: 3 };

// 光束用自己的圖，主砲打出砲彈（圖都朝上，轉到飛行方向），機槍與霰彈打出子彈。
function drawShot(context, shot) {
  if (shot.key === 'pistol') {
    context.save();
    context.translate(shot.x, shot.y);
    context.rotate(shot.angle);
    rectangle(context, -3, -1, 5, 2, '#ffe2a8');
    context.restore();
    return;
  }
  // 空中放出的降落傘炸彈與子彈頭有自己的圖。
  const own = `${shot.key}${shot.form === 'chute' || shot.form === 'bird' ? 'Drop' : 'Shot'}`;
  const name = SPRITES[own] ? own : SPRITES[shot.key]?.cell ? 'shell' : 'vulcan';
  // 在空中的畫高一點，地面上的影子才是它實際的位置。
  const lift = (shot.height ?? 0) / 2;
  if (lift > 0) circle(context, shot.x, shot.y, 4, '#0006');
  const image = sprite(name);
  if (!image) return circle(context, shot.x, shot.y - lift, 3, shot.color);
  const bullet = name === 'vulcan';
  const zoom = bullet ? 1 : OBJECT_ZOOM * (SHOT_SCALE[shot.key] ?? 1);
  const width = SPRITES[name].width * zoom;
  const height = SPRITES[name].height * zoom;
  context.save();
  context.globalAlpha = shot.drop ? .55 : 1;
  context.translate(shot.x, shot.y - lift);
  if (!bullet && shot.form !== 'chute') context.rotate(shot.angle + Math.PI / 2);
  context.drawImage(image, -width / 2, -height / 2, width, height);
  context.restore();
}

// 伸在車外的近戰光束與牽引光束：圖從車身拉長到 length；電鋸是左右各一片鋸盤接在臂端。
// 打樁槍的圖尖端朝下（upright 是 false），其他朝上。
function drawReach(context, key, { x, y, angle, length, color }, upright = true) {
  const name = `${key}Shot`;
  const image = sprite(name);
  const disc = key === 'buzzsaw';
  context.save();
  context.translate(x, y);
  context.rotate(angle + (upright ? Math.PI / 2 : -Math.PI / 2));
  const toward = upright ? -1 : 1;
  if (!image || disc) {
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(0, toward * length);
    context.strokeStyle = color;
    context.lineWidth = 3;
    context.stroke();
  }
  if (image) {
    const width = SPRITES[name].width * OBJECT_ZOOM;
    const height = disc ? SPRITES[name].height * OBJECT_ZOOM : length;
    context.drawImage(image, -width / 2, disc ? -length - height / 2 : upright ? -length : 0, width, height);
  }
  context.restore();
}

// 原作圖以 (x, y) 為中心畫成 width 寬（沒給就用原本的大小）；圖還沒載到時回傳 false。
function drawPicture(context, name, x, y, width, angle = 0) {
  const image = sprite(name);
  if (!image) return false;
  const zoom = width ? width / SPRITES[name].width : OBJECT_ZOOM;
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.drawImage(image, -SPRITES[name].width * zoom / 2, -SPRITES[name].height * zoom / 2, SPRITES[name].width * zoom, SPRITES[name].height * zoom);
  context.restore();
  return true;
}

// 煙幕與火舌蓋在車上面，其他放置物在車下面。
const ABOVE_CARS = ['smoke', 'flame'];

function drawHazard(context, item, time) {
  const { x, y, form, radius, key, color } = item;
  context.save();
  if (form === 'hole') {
    // 黑洞沒有原作圖：中心一團黑，外面幾圈往內收的環表示吸力範圍。
    context.lineWidth = 2;
    for (let ring = 0; ring < 4; ring++) {
      const share = 1 - (time * .8 + ring / 4) % 1;
      circle(context, x, y, radius * share, color + '55', true);
    }
    circle(context, x, y, radius * .1, '#1b0b2dcc');
    circle(context, x, y, radius * .05, '#000');
  } else if (form === 'smoke') {
    context.globalAlpha = .7;
    if (!drawPicture(context, 'smokeShot', x, y, radius * 2.2)) circle(context, x, y, radius, color);
  } else if (form === 'flame') {
    // 火舌從車頭外伸到打得到的最遠處。
    const start = 28;
    drawReach(context, key, {
      x: x + Math.cos(item.angle) * start, y: y + Math.sin(item.angle) * start, angle: item.angle,
      length: item.reach + item.tip + item.size - start, color,
    });
  } else if (form === 'fire') {
    if (!drawPicture(context, 'napalmShot', x, y, radius * (2.4 + .3 * Math.sin(time * 30 + item.id)))) circle(context, x, y, radius, color);
  } else if (form === 'oil' && !item.flying) {
    circle(context, x, y, item.size, '#14100acc');
    circle(context, x - item.size * .25, y - item.size * .25, item.size * .3, '#8d7a5a66');
  } else {
    // 在空中的畫高一點，地面上的影子才是它實際的位置。
    const lift = item.height / 2;
    if (lift > 0) circle(context, x, y, 4, '#0006');
    // 反應彈越吸越大。
    const width = form === 'reaction' && radius ? SPRITES.reactionBombShot.width * OBJECT_ZOOM * radius / item.size : 0;
    if (!drawPicture(context, `${key}Shot`, x, y - lift, width)) circle(context, x, y - lift, item.size, color);
  }
  context.restore();
}

// 打中車的爆炸和在地面、牆上的爆炸用不同的圖；圖還沒載到時畫爆炸範圍的圓。
function drawBlast(context, effect) {
  const name = `blast${BLAST_ART[effect.level]}${effect.air ? 'air' : 'ground'}`;
  const image = sprite(name);
  if (!image) return circle(context, effect.x, effect.y, effect.size, effect.color);
  const width = SPRITES[name].width * OBJECT_ZOOM * (effect.zoom ?? 1);
  const height = SPRITES[name].height * OBJECT_ZOOM * (effect.zoom ?? 1);
  context.drawImage(image, effect.x - width / 2, effect.y - height / 2, width, height);
}

function drawObstacle(context, obstacle, time) {
  const { kind, x, y, radius, damaged, shake, blink, burning } = obstacle;
  circle(context, x + 3, y + 4, radius, '#16171480');
  context.save();
  context.translate(x + (shake ? Math.sin(shake) * 2 : 0), y);
  context.scale(radius, radius);
  if (blink && Math.floor(time * 20) % 2) context.globalAlpha = .5;
  if (kind.endsWith('Barrel')) {
    const orange = kind === 'orangeBarrel';
    rectangle(context, -.72, -.85, 1.44, 1.7, orange ? '#8a4927' : '#54606a');
    rectangle(context, -.62, -.68, 1.24, 1.36, orange ? '#db722f' : '#a1aab2');
    rectangle(context, -.72, -.38, 1.44, .15, '#293035');
    rectangle(context, -.72, .31, 1.44, .15, '#293035');
    circle(context, .3, -.56, .12, '#2e3030');
  } else if (kind === 'tank') {
    circle(context, 0, 0, 1, '#4a5659');
    circle(context, -.08, -.08, .86, '#b1c2bd');
    circle(context, -.27, -.24, .57, '#d6ddcf');
    rectangle(context, -.95, .25, 1.87, .1, '#69847b');
    rectangle(context, .18, .42, .15, .6, '#424b50');
  } else if (kind === 'torch') {
    rectangle(context, -.73, -.73, 1.46, 1.46, '#403b31');
    rectangle(context, -.53, -.53, 1.06, 1.06, '#a17847');
    circle(context, 0, 0, .47, '#353333');
    circle(context, 0, 0, .24 + .06 * Math.sin(time * 18), '#e8943c');
  } else if (kind === 'missile') {
    context.rotate(-Math.PI / 4);
    rectangle(context, -.72, -.41, 1.44, .82, '#4e5555');
    rectangle(context, -.29, -.9, .58, 1.6, '#c7cebd');
    circle(context, 0, -.82, .29, '#d66b3a');
    rectangle(context, -.32, .13, .64, .16, '#af6447');
    rectangle(context, -.73, .45, 1.46, .27, '#838f86');
  } else {
    const leaf = damaged && !shake && !blink ? '#503b2f' : kind === 'palm' ? '#437948' : '#527842';
    rectangle(context, -.18, -.65, .36, 1.4, '#79563a');
    if (kind === 'deadTree') {
      context.rotate(.65);
      rectangle(context, -.78, -.16, 1.56, .29, '#765c47');
      context.rotate(-1.3);
      rectangle(context, -.75, -.29, 1.46, .23, '#84644a');
    } else if (kind === 'palm') {
      for (let branch = 0; branch < 5; branch++) {
        context.rotate(TAU / 5);
        rectangle(context, -.16, -1, .32, .92, leaf);
      }
    } else {
      circle(context, 0, -.27, .73, leaf);
      circle(context, -.4, .16, .54, leaf);
      circle(context, .38, .14, .51, leaf);
    }
  }
  if (damaged && !shake && !blink) circle(context, .24, .22, .28, '#31221f9c');
  if (burning) circle(context, 0, -.18, .39 + .13 * Math.sin(time * 22), '#e97639cc');
  context.restore();
}

const dropColor = kind => kind === 'battery' ? '#9df2ae' : '#ffce80';

function drawDrop(context, item, time) {
  if (item.blink && Math.floor(time * 10) % 2) return;
  const { x, y, radius, height, kind, tier } = item;
  circle(context, x + 2, y + 3, radius * .88, '#10171099');
  context.save();
  context.translate(x, y - height / 2);
  context.scale(radius, radius);
  const color = dropColor(kind);
  rectangle(context, -.9, -.69, 1.8, 1.38, color);
  rectangle(context, -.76, -.55, 1.52, 1.1, '#28342c');
  if (kind === 'battery') {
    rectangle(context, -.45, -.26, .82, .52, color);
    rectangle(context, .37, -.13, .14, .26, color);
    rectangle(context, -.16, -.17, .1, .34, '#28342c');
    rectangle(context, -.28, -.05, .34, .1, '#28342c');
  } else {
    for (let round = 0; round <= tier; round++) {
      const left = (round - tier / 2) * .42 - .12;
      rectangle(context, left, -.28, .24, .65, color);
      circle(context, left + .12, -.26, .12, color);
    }
  }
  context.restore();
}

export function paintArena(canvas, battle, self, mode = DEFAULT_CAMERA, tuning) {
  if (!canvas || !battle) return;
  const context = canvas.getContext('2d');
  const view = battleCamera(battle, self, mode, canvas);
  context.setTransform(1, 0, 0, 1, 0, 0);
  rectangle(context, 0, 0, canvas.width, canvas.height, '#111411');
  context.save();
  context.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
  drawBackground(context, arenaById(battle.arena));
  for (const obstacle of battle.obstacles ?? []) drawObstacle(context, obstacle, battle.time);
  const drops = battle.drops ?? [];
  for (const drop of drops) if (drop.height <= 0) drawDrop(context, drop, battle.time);
  for (const incoming of battle.incomingDrops ?? []) {
    context.save();
    context.lineWidth = 2;
    const pulse = 3 * Math.sin(battle.time * 18);
    circle(context, incoming.x, incoming.y, incoming.radius + 10 + pulse, dropColor(incoming.kind), true);
    context.restore();
  }
  // 畫在車的下面，看起來是從車身伸出去的。
  for (const beam of battle.beams ?? []) drawReach(context, beam.kind, beam);
  const hazards = battle.hazards ?? [];
  for (const item of hazards) if (!ABOVE_CARS.includes(item.form)) drawHazard(context, item, battle.time);
  for (const car of battle.cars) {
    if (car.team === 1 && car.hp > 0) {
      context.lineWidth = 2;
      circle(context, car.x, car.y, car.radius + 7, '#ff5a46aa', true);
    }
    if (car.shield > 0) {
      context.lineWidth = 2;
      circle(context, car.x, car.y, car.radius + 13, '#9ce2ccbb', true);
      circle(context, car.x, car.y, car.radius + 10, '#8ce3cc25');
    }
    if (car.id === self && controlled(battle, self) === car) {
      context.save();
      context.lineWidth = 1.5;
      context.setLineDash([5, 4]);
      circle(context, car.x, car.y, car.radius + 10, '#e6f2a8bd', true);
      context.restore();
    }
    drawVehicle(context, car, 1, tuning);
    drawDevices(context, car, battle.time);
    // 燃燒中的車頭尾冒火。
    if (car.burn && car.hp > 0 && !drawPicture(context, 'burn', car.x, car.y, car.radius * 3)) circle(context, car.x, car.y, car.radius * .7, '#ff7a2f99');
    context.textAlign = 'center';
    context.font = '600 12px system-ui,sans-serif';
    context.fillStyle = car.color;
    // 沒人的車不寫名字，名字跟著駕駛走。
    if (car.name && !car.empty) context.fillText(car.name, car.x, car.y - 40);
    if (car.hp > 0 && (car.team === 0 || car.hp < car.maxHp)) {
      const y = car.y + car.radius + 18;
      rectangle(context, car.x - 18, y, 36, 4, '#101713');
      rectangle(context, car.x - 18, y, 36 * car.hp / car.maxHp, 4, car.color);
    }
  }
  for (const driver of battle.drivers ?? []) {
    const down = driver.hp <= 0;
    if (driver.team === 1) {
      context.lineWidth = 1.5;
      circle(context, driver.x, driver.y, driver.radius + 5, '#ff5a46aa', true);
    } else if (driver.owner === self) {
      context.save();
      context.lineWidth = 1.5;
      context.setLineDash([4, 3]);
      circle(context, driver.x, driver.y, driver.radius + 7, '#e6f2a8bd', true);
      context.restore();
    }
    if (driver.shield > 0) {
      context.lineWidth = 2;
      circle(context, driver.x, driver.y, driver.radius + 10, '#9ce2ccbb', true);
    }
    drawDriver(context, driver, battle.time);
    if (driver.burn && !drawPicture(context, 'burn', driver.x, driver.y, driver.radius * 3)) circle(context, driver.x, driver.y, driver.radius * .7, '#ff7a2f99');
    context.textAlign = 'center';
    context.font = '600 12px system-ui,sans-serif';
    context.fillStyle = driver.color;
    if (driver.name) context.fillText(driver.name, driver.x, driver.y - 28);
    if (driver.team === 0 || driver.hp < driver.maxHp) {
      const y = driver.y + driver.radius + 10;
      rectangle(context, driver.x - 12, y, 24, 3, '#101713');
      rectangle(context, driver.x - 12, y, 24 * (down ? driver.revive : driver.hp / driver.maxHp), 3, down ? '#dcf6a3' : driver.color);
    }
    if (down) context.fillText('等待救援', driver.x, driver.y + driver.radius + 28);
    const fixing = driver.repairing && battle.cars.find(car => car.id === driver.repairing);
    if (fixing) {
      // 人和車之間跳火花。
      const spark = Math.floor(battle.time * 12) % 3;
      for (let dot = 0; dot < 3; dot++) {
        const share = (dot + 1 + spark / 3) / 4.5;
        circle(context, driver.x + (fixing.x - driver.x) * share, driver.y + (fixing.y - driver.y) * share + (dot % 2 ? 3 : -3), dot === spark ? 2.5 : 1.5, '#ffe27a');
      }
      context.fillStyle = '#ffe27a';
      context.fillText('維修中', driver.x, driver.y + driver.radius + 28);
    }
  }
  for (const shot of battle.shots) drawShot(context, shot);
  for (const drop of drops) if (drop.height > 0) drawDrop(context, drop, battle.time);
  for (const item of hazards) if (ABOVE_CARS.includes(item.form)) drawHazard(context, item, battle.time);
  for (const effect of battle.effects) {
    context.save();
    context.globalAlpha = clamp(effect.life * 4, 0, 1);
    context.lineWidth = 2;
    if (effect.kind === 'blast') drawBlast(context, effect);
    else if (effect.kind === 'cannonSmoke') {
      const rise = (.45 - effect.life) * 65;
      const size = effect.size + rise;
      if (!drawPicture(context, 'smokeShot', effect.x, effect.y - rise, size)) circle(context, effect.x, effect.y - rise, size / 2, effect.color);
    }
    else if (effect.kind === 'stab') drawReach(context, effect.key, effect, false);
    else if (effect.kind === 'horn') {
      for (const grow of [8, 18]) circle(context, effect.x, effect.y, effect.size + grow + (.3 - effect.life) * 60, effect.color, true);
    }
    else circle(context, effect.x, effect.y, effect.kind === 'ring' ? effect.size * (1 - effect.life) : effect.size * .42, effect.color, effect.kind === 'ring');
    context.restore();
  }
  context.restore();
  if (mode === 'follow') drawTeammateArrows(context, battle, self, view, canvas);
}

export function drawGarage(canvas, kind, color, tuning) {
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
  // 車庫放大 1.6 倍，各車之間的大小比例和戰場一樣；車身（不是車的轉動位置）擺在畫布中央。
  const angle = -.29;
  const shift = carShape(kind, tuning).ahead * 1.6;
  drawVehicle(context, { x: 108 - Math.cos(angle) * shift, y: 75 - Math.sin(angle) * shift, angle, kind, color: color ?? CARS[kind].color, hp: 1, radius: 15 }, 1.6, tuning);
  // 圖還在下載時上面畫的是方塊車。車庫不像戰場每格重畫，載完要自己再畫一次。
  const pending = sheets.get(kind);
  if (pending && !pending.complete) pending.addEventListener('load', () => drawGarage(canvas, kind, color, tuning), { once: true });
}
