import { SPRITES } from './sprites/index.mjs';

// 槍砲用打出去的那一發當圖示：機槍與霰彈是子彈，光束與近戰武器是自己的那張（<代號>Shot），
// 其他主砲（game/sprites 裡有主砲圖的）是砲彈。
const SHOT_OF = { vulcan: 'vulcan', chaingun: 'vulcan', shotgun: 'vulcan' };

// 背包格用的圖示。有原作圖的用圖；還沒帶入圖像的裝備放名稱開頭兩個字。
export function icon(key, name = key) {
  if (key === 'pistol') return '<span class="pistol-icon" aria-hidden="true"></span>';
  const shot = SPRITES[`${key}Shot`] ? `${key}Shot` : SPRITES[key]?.cell ? 'shell' : SHOT_OF[key];
  if (shot) {
    const { image, width, height } = SPRITES[shot];
    // 圖示格放得下的高度：子彈放大 2 倍，細長的砲彈照原寸，更大的圖（光束）縮到 32。
    const zoom = height > 32 ? 32 / height : height > 20 ? 1 : 2;
    return `<img class="bag-icon bag-sprite" src="${image}" width="${Math.round(width * zoom)}" height="${Math.round(height * zoom)}" alt="" aria-hidden="true">`;
  }
  return `<span class="bag-icon bag-text" aria-hidden="true">${name.slice(0, 2).trim()}</span>`;
}
