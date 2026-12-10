import { SPRITES } from './sprites/index.mjs';

// 背包格用的圖示。武器用原作的子彈圖（game/sprites）；通用彈藥是內嵌的線條 SVG，顏色取 currentColor。
const SHAPES = {
  ammo: '<rect x="5" y="14" width="8" height="14" rx="1"/><path d="M5 14c0-6 4-9 4-9s4 3 4 9M5 24h8"/><rect x="19" y="14" width="8" height="14" rx="1"/><path d="M19 14c0-6 4-9 4-9s4 3 4 9M19 24h8"/>',
};

export const AMMO_COLOR = '#f5cc68';

export function icon(key, color) {
  if (SPRITES[key]?.width) {
    const { image, width, height } = SPRITES[key];
    return `<img class="bag-icon bag-sprite" src="${image}" width="${width * 2}" height="${height * 2}" alt="" aria-hidden="true">`;
  }
  return `<svg class="bag-icon" viewBox="0 0 32 32" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:${color}" aria-hidden="true" focusable="false">${SHAPES[key]}</svg>`;
}
