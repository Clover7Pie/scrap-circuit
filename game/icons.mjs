// 背包格用的內嵌 SVG 圖示。線條畫，顏色取 currentColor，由呼叫端用武器自己的 color 上色。
const star = (teeth, outer, inner) => Array.from({ length: teeth * 2 }, (_, index) => {
  const angle = Math.PI * index / teeth;
  const radius = index % 2 ? inner : outer;
  return (16 + Math.cos(angle) * radius).toFixed(1) + ',' + (16 + Math.sin(angle) * radius).toFixed(1);
}).join(' ');

const SHAPES = {
  rivet: '<rect x="4" y="11" width="18" height="10" rx="2"/><path d="M22 14h6M22 18h6M9 11V7M15 11V7"/><circle cx="10" cy="16" r="1.2"/><circle cx="16" cy="16" r="1.2"/>',
  scatter: '<circle cx="6" cy="16" r="2.5"/><path d="M9 15L27 6M9 15.5L28 11M9 16h19M9 16.5L28 21M9 17L27 26"/>',
  arc: '<path d="M19 3L8 18h8l-3 11 11-16h-8z"/>',
  flare: '<path d="M16 3c1 6 9 9 9 17a9 9 0 0 1-18 0c0-5 3-7 5-10 .5 3 1.5 4 2.5 4C15 9 15.5 6 16 3z"/><path d="M16 29c-2.5 0-4-1.8-4-4 0-2.5 2.5-3.5 4-6 1.5 2.5 4 3.5 4 6 0 2.2-1.5 4-4 4z"/>',
  rotor: `<polygon points="${star(8, 13, 9.5)}"/><circle cx="16" cy="16" r="3"/>`,
  shield: '<path d="M16 3l11 4v8c0 7-5 12-11 14C10 27 5 22 5 15V7z"/><path d="M16 9v14M10 14h12"/>',
  hound: '<path d="M4 12h14l9 4-9 4H4z"/><path d="M4 12L2 7M4 20l-2 5M10 12v8"/>',
  mine: '<path d="M5 22a11 9 0 0 1 22 0z"/><path d="M3 22h26M16 13V8"/><circle cx="16" cy="6" r="2"/><path d="M10 22l-2 4M16 22v5M22 22l2 4"/>',
  ammo: '<rect x="5" y="14" width="8" height="14" rx="1"/><path d="M5 14c0-6 4-9 4-9s4 3 4 9M5 24h8"/><rect x="19" y="14" width="8" height="14" rx="1"/><path d="M19 14c0-6 4-9 4-9s4 3 4 9M19 24h8"/>',
};

export const AMMO_COLOR = '#f5cc68';

export function icon(key, color) {
  return `<svg class="bag-icon" viewBox="0 0 32 32" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:${color}" aria-hidden="true" focusable="false">${SHAPES[key]}</svg>`;
}
