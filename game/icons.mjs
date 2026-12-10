import { SPRITES } from './sprites/index.mjs';

// 背包格用的圖示。有原作子彈圖（game/sprites）的用圖；還沒帶入圖像的裝備放名稱開頭兩個字。
export function icon(key, name = key) {
  if (SPRITES[key]?.width) {
    const { image, width, height } = SPRITES[key];
    return `<img class="bag-icon bag-sprite" src="${image}" width="${width * 2}" height="${height * 2}" alt="" aria-hidden="true">`;
  }
  return `<span class="bag-icon bag-text" aria-hidden="true">${name.slice(0, 2).trim()}</span>`;
}
