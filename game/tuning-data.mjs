// 金手指（調整數值）用的純資料函式：不碰 DOM，遊戲與調整網頁共用，也方便測試。
// 儲存的是「和預設值不同的部分」（差異）：之後預設值改了，沒被調過的欄位會跟著新預設。
import { CARS, WEAPONS, defaultTuning, mergeTuning } from './catalog.mjs';
import { fieldLabel, groupLabel } from './tuning-labels.mjs';

export { fieldLabel, groupLabel };

export const TUNING_STORE_KEY = 'scrap.tuning';
export const TUNING_CHANNEL = 'scrap-tuning';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const isPlain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumbers = value => Array.isArray(value) && value.every(Number.isFinite);

const typeOf = value => typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' :
  typeof value === 'string' ? 'text' : isNumbers(value) ? 'numbers' : null;

// 把數值表攤平成欄位清單：每個葉節點（數字、數字陣列、字串、布林）一筆，依數值表裡的順序。
export function tuningFields(table, path = []) {
  return Object.entries(table).flatMap(([key, value]) => {
    const here = [...path, key];
    if (isPlain(value)) return tuningFields(value, here);
    const type = typeOf(value);
    return type ? [{ id: here.join('.'), path: here, type, value }] : [];
  });
}

export function getPath(table, path) {
  return path.reduce((node, key) => isPlain(node) ? node[key] : undefined, table);
}

// 依路徑設值（會直接改動 table，沿途缺少的層自動建立）。
export function setPath(table, path, value) {
  if (path.some(key => UNSAFE_KEYS.has(key))) return table;
  let node = table;
  for (const key of path.slice(0, -1)) node = isPlain(node[key]) ? node[key] : (node[key] = {});
  node[path.at(-1)] = value;
  return table;
}

function deletePath(table, path) {
  const parents = [table];
  for (const key of path.slice(0, -1)) {
    const next = parents.at(-1)?.[key];
    if (!isPlain(next)) return;
    parents.push(next);
  }
  delete parents.at(-1)[path.at(-1)];
  // 空的上層一併拿掉。
  for (let depth = path.length - 1; depth > 0; depth--) {
    if (Object.keys(parents[depth]).length) break;
    delete parents[depth - 1][path[depth - 1]];
  }
}

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 預設值套上差異，得到生效的數值表。
export const effectiveTuning = (diff, defaults = defaultTuning()) => mergeTuning(defaults, diff);

// 只留下和預設值不同的欄位。只看預設值裡有的欄位：已經不存在的舊欄位、型別不對的值都不會留下。
export function diffTuning(defaults, effective) {
  const diff = {};
  for (const field of tuningFields(defaults)) {
    const value = getPath(effective, field.path);
    if (typeOf(value) === field.type && !sameValue(value, field.value)) setPath(diff, field.path, structuredClone(value));
  }
  return diff;
}

// 回傳「改了一個欄位之後」的新差異；改回預設值的欄位會從差異中移除。不改動傳入的差異。
export function withFieldValue(diff, defaults, path, value) {
  const next = structuredClone(diff);
  if (sameValue(value, getPath(defaults, path))) deletePath(next, path);
  else setPath(next, path, structuredClone(value));
  return next;
}

// 匯出檔的內容：預設值套上差異之後的完整數值表。
export const exportTuning = (diff, defaults = defaultTuning()) => JSON.stringify(effectiveTuning(diff, defaults), null, 2);

// 把不可信的差異（讀進來的檔案或收到的廣播）整理成只含有效欄位的差異。
export function cleanDiff(raw, defaults = defaultTuning()) {
  return diffTuning(defaults, mergeTuning(defaults, isPlain(raw) ? raw : {}));
}

export function loadTuningDiff(storage) {
  try {
    return cleanDiff(JSON.parse(storage.getItem(TUNING_STORE_KEY)));
  } catch {
    return {};
  }
}

export function saveTuningDiff(storage, diff) {
  try {
    if (Object.keys(diff).length) storage.setItem(TUNING_STORE_KEY, JSON.stringify(diff));
    else storage.removeItem(TUNING_STORE_KEY);
  } catch { /* 儲存空間可能被停用；這次的調整只在目前的分頁有效。 */ }
}

// 輸入框的文字轉成欄位值；無效輸入回傳 { ok: false }，呼叫端不送出並標示錯誤。
export function parseFieldText(type, text) {
  const raw = String(text ?? '');
  if (type === 'number') {
    const value = Number(raw.trim());
    return raw.trim() !== '' && Number.isFinite(value) ? { ok: true, value } : { ok: false };
  }
  if (type === 'numbers') {
    const values = raw.split(/[,，\s]+/).filter(Boolean).map(Number);
    return values.every(Number.isFinite) ? { ok: true, value: values } : { ok: false };
  }
  if (type === 'text') return raw.trim() === '' ? { ok: false } : { ok: true, value: raw };
  return { ok: false };
}

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
export const fieldText = value => Array.isArray(value) ? value.join(', ') : String(value);

function fieldRow(field, defaultValue, changed) {
  const label = fieldLabel(field.path);
  const parents = field.path.slice(0, -1);
  const path = escapeHtml(field.id);
  // 搜尋同時比對中文名稱、中文分組與英文代號。
  const search = escapeHtml([groupLabel(parents), label, parents.join(' › '), field.id].join(' ').toLowerCase());
  const common = `id="t-${path}" data-path="${path}" data-type="${field.type}"`;
  const control = field.type === 'boolean'
    ? `<input type="checkbox" ${common}${field.value ? ' checked' : ''}>`
    : `<input type="${field.type === 'number' ? 'number" step="any' : 'text'}" ${common} value="${escapeHtml(fieldText(field.value))}">`;
  return `<div class="tuning-field${changed ? ' changed' : ''}" data-path="${path}" data-search="${search}">` +
    `<label for="t-${path}">${escapeHtml(label)}<small>${escapeHtml(field.path.at(-1))}</small></label>${control}` +
    `<span class="tuning-default">預設 ${escapeHtml(fieldText(defaultValue))}</span>` +
    `<button type="button" data-act="reset-field" data-path="${path}" title="還原這個欄位的預設值"${changed ? '' : ' hidden'}>還原</button></div>`;
}

// 分類按鈕：車與能用的武器一項一類，還沒做出行為的裝備合成一類，其他照數值表的第一層分。
const PENDING = 'weapons.pending';
export const categoryOf = path => path[0] === 'weapons' && WEAPONS[path[1]] && !WEAPONS[path[1]].ready ? PENDING :
  path.slice(0, path[0] === 'cars' || path[0] === 'weapons' ? 2 : 1).join('.');
const SECTION_SUBTITLES = { blasts: '四個等級', obstacles: '耐久與毀壞效果', drops: '電池與彈藥', enemy: '對手行為', battle: '救援與 BOSS', economy: '收入、賣回與修車' };

export function tuningCategories(defaults = defaultTuning()) {
  const ids = [...new Set(tuningFields(defaults).map(field => categoryOf(field.path)))];
  if (ids.includes(PENDING)) {
    ids.splice(ids.indexOf(PENDING), 1);
    ids.splice(ids.findLastIndex(id => id.startsWith('weapons.')) + 1, 0, PENDING);
  }
  return ids.map(id => {
    const [section, key] = id.split('.');
    if (id === PENDING) return { id, title: '尚未可用的裝備', subtitle: '容量、重量、彈數' };
    if (section === 'cars') return { id, title: CARS[key]?.name ?? key, subtitle: CARS[key]?.role ?? '車' };
    if (section === 'weapons') return { id, title: WEAPONS[key]?.name ?? key, subtitle: WEAPONS[key]?.type === 'special' ? '特殊裝備' : '武器' };
    return { id, title: groupLabel([section]), subtitle: SECTION_SUBTITLES[section] ?? '其他' };
  });
}

// 按鈕列：選中的那一類 aria-pressed；裡面有改過的欄位時加上 changed，切到別類也看得出來。
export function tuningTabsHtml(diff, selected, defaults = defaultTuning()) {
  const changed = new Set(tuningFields(diff).map(field => categoryOf(field.path)));
  return tuningCategories(defaults).map(({ id, title, subtitle }) =>
    `<button type="button" data-act="category" data-category="${escapeHtml(id)}" aria-pressed="${id === selected}"${changed.has(id) ? ' class="changed"' : ''}>` +
    `<strong>${escapeHtml(title)}</strong><small>${escapeHtml(subtitle)}</small></button>`).join('');
}

// 金手指表單：數值表裡的每個欄位一列，依巢狀路徑分組、以中文名稱顯示；和預設值不同的欄位加上 changed。
export function tuningFormHtml(diff, defaults = defaultTuning()) {
  const effective = effectiveTuning(diff, defaults);
  const groups = new Map();
  for (const field of tuningFields(defaults)) {
    const group = field.path.slice(0, -1).join(' › ');
    const current = { ...field, value: getPath(effective, field.path) };
    if (!groups.has(group)) groups.set(group, { title: groupLabel(field.path.slice(0, -1)), category: categoryOf(field.path), rows: [] });
    groups.get(group).rows.push(fieldRow(current, field.value, !sameValue(current.value, field.value)));
  }
  return [...groups].map(([group, { title, category, rows }]) => `<section class="tuning-group" data-category="${escapeHtml(category)}"><h2>${escapeHtml(title)} <small>${escapeHtml(group)}</small></h2>${rows.join('')}</section>`).join('');
}
