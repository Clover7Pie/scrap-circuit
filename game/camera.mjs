import { arenaById } from './arena.mjs';

// 鏡頭：view = { scale, x, y }，畫布座標 = 世界座標 × scale + (x, y)。
// 跟車：1 世界像素 = 1 畫布像素，以車為中心並夾在世界範圍內；整張場地：整個世界縮放到塞進畫布並置中。
export const CAMERA_MODES = ['follow', 'whole'];
export const CAMERA_LABELS = { follow: '跟車', whole: '整張場地' };
export const DEFAULT_CAMERA = 'follow';

const axis = (focus, view, world) => {
  if (world <= view) return (view - world) / 2;
  return Math.min(0, Math.max(view - world, Math.round(view / 2 - focus)));
};

export function cameraView(mode, worldSize, canvas, focus = null) {
  if (mode === 'whole') {
    const scale = Math.min(canvas.width, canvas.height) / worldSize;
    return { scale, x: (canvas.width - worldSize * scale) / 2, y: (canvas.height - worldSize * scale) / 2 };
  }
  const at = focus ?? { x: worldSize / 2, y: worldSize / 2 };
  return { scale: 1, x: axis(at.x, canvas.width, worldSize), y: axis(at.y, canvas.height, worldSize) };
}

export const worldToCanvas = (view, point) => ({ x: point.x * view.scale + view.x, y: point.y * view.scale + view.y });
export const canvasToWorld = (view, point) => ({ x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale });

// 這位玩家現在操作的東西：下車了是步行的駕駛，否則是他正在開的車（可能是別人的）；沒上場是 undefined。
export const controlled = (battle, id) => battle.drivers?.find(driver => driver.owner === id) ??
  battle.cars.find(car => car.team === 0 && pilotOf(car) === id);

// 這台車現在是誰在開；沒人是 null。
export const pilotOf = car => car.empty ? null : car.pilot ?? car.id;

// 跟車的焦點：自己的車或步行中的自己；沒上場（旁觀）時改看第一台還活著的隊友，再沒有就看場地出生點。
export function cameraFocus(battle, selfId) {
  const players = battle.cars.filter(car => car.team === 0);
  return controlled(battle, selfId) ?? players.find(car => car.hp > 0) ?? arenaById(battle.arena).spawn;
}

export function battleCamera(battle, selfId, mode, canvas) {
  return cameraView(mode, arenaById(battle.arena).size, canvas, cameraFocus(battle, selfId));
}

// 畫布在頁面上以 object-fit: contain 縮放並置中；box 是畫布元素的邊框（left、top、width、height）。
export function canvasFit(box, canvas) {
  const scale = Math.min(box.width / canvas.width, box.height / canvas.height);
  return { scale, left: box.left + (box.width - canvas.width * scale) / 2, top: box.top + (box.height - canvas.height * scale) / 2 };
}
export const clientToCanvas = (fit, point) => ({ x: (point.x - fit.left) / fit.scale, y: (point.y - fit.top) / fit.scale });
export const canvasToClient = (fit, point) => ({ x: point.x * fit.scale + fit.left, y: point.y * fit.scale + fit.top });
