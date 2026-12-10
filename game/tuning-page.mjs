// 金手指網頁：列出數值表的所有欄位，改了立即存進 localStorage（只存差異），並用 BroadcastChannel 通知同一個瀏覽器裡的遊戲分頁。
import { defaultTuning } from './catalog.mjs';
import { TUNING_CHANNEL, exportTuning, getPath, loadTuningDiff, parseFieldText, saveTuningDiff, tuningCategories, tuningFields, tuningFormHtml, tuningTabsHtml, withFieldValue } from './tuning-data.mjs';

const defaults = defaultTuning();
const fields = new Map(tuningFields(defaults).map(field => [field.id, field]));
const version = window.gameVersion || '';
let diff = loadTuningDiff(localStorage);
// 目前看的分類（一台車、一把武器或一組規則）。
let selected = tuningCategories(defaults)[0].id;

const root = document.getElementById('tuning-app');
root.innerHTML = `<div class="tuning-bar">
    <h1>金手指　調整數值${version ? ` <small class="muted">${version}</small>` : ''}</h1>
    <p class="hint">改了就立即套用到遊戲，戰鬥中也可以。只有單人或房主的遊戲分頁會套用；隊員會收到房主生效的數值。調整存在這個瀏覽器裡，下次開遊戲會沿用；和預設值不同的欄位會標示出來。</p>
    <div class="button-row">
      <input id="tuning-search" type="search" placeholder="搜尋欄位（例如 越野車、攻擊力、damage）" aria-label="搜尋欄位" autocomplete="off">
      <button type="button" data-act="export">匯出 JSON</button>
      <button type="button" data-act="reset-all" class="ghost">還原全部預設值</button>
    </div>
    <p id="tuning-count" class="tuning-status"></p>
    <p id="tuning-status" class="tuning-status" role="status" aria-live="polite"></p>
  </div>
  <div id="tuning-tabs" class="tuning-tabs" role="group" aria-label="分類"></div>
  <div id="tuning-form"></div>`;
const form = document.getElementById('tuning-form');
const tabs = document.getElementById('tuning-tabs');
const search = document.getElementById('tuning-search');
const statusLine = document.getElementById('tuning-status');

// 打了搜尋字就跨所有分類找（按鈕都不選中）；沒打字只顯示選中的分類。
function applyFilter() {
  const query = search.value.trim().toLowerCase();
  tabs.innerHTML = tuningTabsHtml(diff, query ? null : selected, defaults);
  for (const group of form.querySelectorAll('.tuning-group')) {
    let shown = 0;
    for (const row of group.querySelectorAll('.tuning-field')) {
      row.hidden = Boolean(query) && !row.dataset.search.includes(query);
      if (!row.hidden) shown++;
    }
    group.hidden = shown === 0 || (!query && group.dataset.category !== selected);
  }
}

function renderForm() {
  form.innerHTML = tuningFormHtml(diff, defaults);
  applyFilter();
  const count = tuningFields(diff).length;
  document.getElementById('tuning-count').textContent = count ? `已修改 ${count} 個欄位（和預設值不同）` : '目前全部都是預設值。';
}

function markRow(row, field) {
  const changed = getPath(diff, field.path) !== undefined;
  row.classList.toggle('changed', changed);
  row.querySelector('[data-act="reset-field"]').hidden = !changed;
  tabs.innerHTML = tuningTabsHtml(diff, search.value.trim() ? null : selected, defaults);
  const count = tuningFields(diff).length;
  document.getElementById('tuning-count').textContent = count ? `已修改 ${count} 個欄位（和預設值不同）` : '目前全部都是預設值。';
}

// ---- 和遊戲分頁通訊 ----
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(TUNING_CHANNEL);
let replies = [];
let wait = 0;

function showStatus(sent) {
  const applied = replies.filter(reply => reply.applied).length;
  const guests = replies.filter(reply => !reply.applied).length;
  const prefix = sent ? '已送出。' : '';
  const set = (text, kind) => { statusLine.textContent = prefix + text; statusLine.className = 'tuning-status ' + kind; };
  if (!channel) set('這個瀏覽器不支援即時通訊，調整已存起來，重新開啟遊戲後生效。', 'warn');
  else if (applied) set(`已套用到遊戲（${applied} 個遊戲分頁）。`, 'ok');
  else if (guests) set('遊戲分頁是隊員，不會套用；只有房主能改數值。', 'warn');
  else set('目前沒有遊戲分頁在聽。調整已存起來，開啟遊戲時會沿用。', 'warn');
}

function ask(message, sent) {
  if (!channel) return showStatus(sent);
  replies = [];
  channel.postMessage(message);
  clearTimeout(wait);
  wait = setTimeout(() => showStatus(sent), 450);
}

channel?.addEventListener('message', event => {
  if (event.data?.type === 'status') replies.push(event.data);
});

const publish = () => {
  saveTuningDiff(localStorage, diff);
  ask({ type: 'tuning', diff }, true);
};

// ---- 操作 ----
form.addEventListener('input', event => {
  const input = event.target;
  const field = input instanceof HTMLInputElement ? fields.get(input.dataset.path) : null;
  if (!field) return;
  const row = input.closest('.tuning-field');
  const parsed = field.type === 'boolean' ? { ok: true, value: input.checked } : parseFieldText(field.type, input.value);
  row.classList.toggle('invalid', !parsed.ok);
  if (!parsed.ok) return;
  diff = withFieldValue(diff, defaults, field.path, parsed.value);
  markRow(row, field);
  publish();
});

search.addEventListener('input', applyFilter);

document.addEventListener('click', event => {
  const button = event.target.closest('[data-act]');
  if (!button) return;
  if (button.dataset.act === 'category') {
    selected = button.dataset.category;
    search.value = '';
    applyFilter();
    // 按鈕列整個重畫過，把鍵盤焦點放回剛按的那一顆。
    tabs.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  } else if (button.dataset.act === 'reset-field') {
    const field = fields.get(button.dataset.path);
    const row = button.closest('.tuning-field');
    const input = row.querySelector('input');
    if (field.type === 'boolean') input.checked = field.value;
    else input.value = Array.isArray(field.value) ? field.value.join(', ') : String(field.value);
    row.classList.remove('invalid');
    diff = withFieldValue(diff, defaults, field.path, field.value);
    markRow(row, field);
    publish();
  } else if (button.dataset.act === 'reset-all') {
    if (Object.keys(diff).length && !confirm('確定要把所有數值還原成預設值嗎？')) return;
    diff = {};
    renderForm();
    publish();
  } else if (button.dataset.act === 'export') {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([exportTuning(diff, defaults)], { type: 'application/json' }));
    link.download = `scrap-tuning${version ? '-' + version : ''}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
});

renderForm();
ask({ type: 'ping' }, false);
setInterval(() => ask({ type: 'ping' }, false), 4000);
