import { DEFAULT_KEYS, DEFAULT_MESSAGES, LOAD_PROBLEMS, MAX_WEAPON_LEVEL, SLOTS, WEAPONS, clamp, configFrom, defaultTuning, disarms, mountFor, mountProblem, profileFrom, validKey } from './catalog.mjs';
import { arenaById } from './arena.mjs';
import { CAMERA_MODES, battleCamera, canvasFit, canvasToWorld, clientToCanvas, controlled } from './camera.mjs';
import { paintArena, drawGarage } from './paint.mjs';
import { Session } from './session.mjs';
import { GuestRoom, HostRoom, roomCode } from './network.mjs';
import { createMusic } from './music.mjs';
import { TUNING_CHANNEL, cleanDiff, loadTuningDiff } from './tuning-data.mjs';
import { $, battleHUD, campaign, cheatPanel, cursorBoard, escape, healthPanel, inviteCode, itemTooltip, lobby, nodePoint, quickDirection, quickWheel, renderCursors, renderRoute, settings, tapCounter } from './ui.mjs';

const STORE = 'scrap.tower.profile.v1';
const root = $('#app');
const dialog = $('#settings');
const quickMenu = $('#quick-menu');
const tip = $('#item-tooltip');
let tipQuery = '';
let tipByFocus = false;
let pointerAt = { x: -1, y: -1 };

function showTip(target, byFocus = false) {
  const html = itemTooltip(state, target, ui.tuning);
  if (!html) return hideTip();
  tipQuery = ['tooltip', 'item', 'key', 'weapon']
    .filter(name => target.dataset[name] !== undefined)
    .map(name => `[data-${name}="${CSS.escape(target.dataset[name])}"]`).join('');
  tipByFocus = byFocus;
  tip.innerHTML = html;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const left = clamp(box.left + box.width / 2 - tip.offsetWidth / 2, 8, Math.max(8, innerWidth - tip.offsetWidth - 8));
  const below = box.bottom + 8 + tip.offsetHeight <= innerHeight;
  tip.style.left = left + 'px';
  tip.style.top = Math.max(8, below ? box.bottom + 8 : box.top - tip.offsetHeight - 8) + 'px';
}

function hideTip() {
  tipQuery = '';
  tipByFocus = false;
  tip.hidden = true;
}

const underPointer = target => {
  const box = target.getBoundingClientRect();
  return pointerAt.x >= box.left && pointerAt.x <= box.right && pointerAt.y >= box.top && pointerAt.y <= box.bottom;
};

function refreshTip() {
  if (!tipQuery) return;
  const targets = dialog.open ? [] : [...root.querySelectorAll(tipQuery)];
  const target = targets.find(tipByFocus ? entry => entry === document.activeElement : underPointer);
  if (target) showTip(target, tipByFocus);
  else hideTip();
}
const names = ['焊光', '棘輪', '灰隼', '鐵杉', '砂狸', '冷橋'];
const randomName = () => names[Math.floor(Math.random() * names.length)] + '-' + (10 + Math.floor(Math.random() * 90));

function readSettings() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(STORE)) || {}; } catch { /* Start with defaults. */ }
  const config = configFrom(stored);
  // 舊版個人設定的車與起始武器已移除，profileFrom 會換成越野車與 30mm 火神砲。
  return { config, profile: profileFrom(stored.profile, randomName()) };
}

const { config, profile } = readSettings();
const music = createMusic($('#bgm'), config.bgmVolume);
window.addEventListener('click', music.resume, true);
window.addEventListener('keydown', music.resume, true);
// 目前生效的數值表：單人與房主取自己的 session，隊員取房主送來的（還沒收到前用預設值）。畫面上的數字與送出前的檢查都讀這份。
let guestTuning = defaultTuning();
const ui = { config, roomSize: 2, inviteEntry: '', connecting: false, selected: null, eraser: false, chatDraft: '',
  cheatShown: false, cheatOpen: false, cheatLevels: {}, cheatPick: null,
  get tuning() { return session ? session.tuning : guestTuning; } };
// 金手指網頁存在 localStorage 的調整（只含和預設值不同的部分）；每次開新的一局都重新讀，所以重開遊戲後沿用調過的值。
const savedTuning = () => loadTuningDiff(localStorage);
const newSession = (capacity = 1) => new Session(profile, capacity, Math.random, savedTuning());
let cheatHtml = '';
let session = newSession();
let state = session.view('host');
let host = null;
let guest = null;
let room = '';
let flow = 0;
let hud = 0;
let displayedRevision = null;
let displayedPhase = null;
let selectedRoom = '';
let lastPhaseNotice = '';
let phaseClock = 0;
let waitingLink = false;
let binding = null;
let toastTimeout;
let audioContext;
let lastCountdown = 0;
let lastShotTime = 0;
// 播過的最後一聲喇叭（效果的編號）。
let lastHorn = 0;
let lastMessage = 0;
let confirmAbandon = false;

const down = new Set();
const buttons = new Set();
let pointer = null;
let pointerPress = 0;
// 下車／上車鍵按了一下，還沒送出去。
let boardPress = false;
let routePointer = null;
let routeDraft = null;
let suppressedClick = 0;
let sharedCursor = '';
let mapOffset = null;
let mapFloor = 0;
let endWaitDisplay = '';
let hostClock;
let lastErase = 0;
let composing = false;
let deferredRender = null;
let pressing = false;
let pressTarget = null;
let wheel = null;
let middleHeld = false;

function remember() {
  try { localStorage.setItem(STORE, JSON.stringify({ ...config, profile })); } catch { /* Storage can be disabled. */ }
}

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { toast.hidden = true; }, 3100);
}

// 放不下的原因在送出前先提示；房主端會再檢查一次。
function equip(id, slot) {
  const item = [...state.self.slots, ...state.self.bag].find(entry => entry?.id === id);
  if (!item) return;
  if (disarms(state.self.slots, item, slot)) return notify(LOAD_PROBLEMS.unarmed);
  const { problem } = mountFor(state.self.car, state.self.slots, item, slot, ui.tuning);
  if (problem) return notify(LOAD_PROBLEMS[problem]);
  send({ type: 'equip', id, slot });
}

// 回傳 false 代表被容量限制擋下（沒有送出）。
function cheatEquip(key, slot) {
  const { problem } = mountFor(state.self.car, state.self.slots, { key }, slot, ui.tuning);
  if (problem) {
    notify(LOAD_PROBLEMS[problem]);
    return false;
  }
  send({ type: 'cheatEquip', key, level: ui.cheatLevels[key] ?? 1, slot });
  return true;
}

// 作弊背包只在大廳與地圖階段出現，且要先連點版本號 5 下解鎖。
// 金手指：另開一個網頁調整數值（網址帶版本號，和遊戲的程式檔一樣不混用快取）。同一個名稱的視窗會重複使用。
function openTuningPage() {
  const version = $('#game-version').textContent.trim();
  if (!window.open('./tuning.html?v=' + encodeURIComponent(version), 'scrap-tuning')) notify('瀏覽器擋住了新視窗，請允許這個網站開啟彈出視窗。');
}

// 金手指網頁用 BroadcastChannel 傳來「和預設值的差異」；只有單人與房主（有本機 session）才套用，隊員不理會。
const tuningChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(TUNING_CHANNEL);
tuningChannel?.addEventListener('message', event => {
  const message = event.data;
  if (message?.type === 'tuning') {
    if (session) send({ type: 'tuning', tuning: cleanDiff(message.diff) });
  } else if (message?.type !== 'ping') return;
  tuningChannel.postMessage({ type: 'status', applied: Boolean(session), role: !session ? 'guest' : room ? 'host' : 'solo' });
});

function renderCheat() {
  const available = ui.cheatShown && (state.phase === 'lobby' || state.phase === 'map');
  const box = $('#cheat-panel');
  $('#top-cheat').hidden = !available;
  $('#top-cheat').classList.toggle('active', available && ui.cheatOpen);
  box.hidden = !(available && ui.cheatOpen);
  if (box.hidden) return;
  const html = cheatPanel(state, ui);
  if (html === cheatHtml) return;
  const scroll = box.scrollTop;
  box.innerHTML = cheatHtml = html;
  box.scrollTop = scroll;
}

function sound(frequency, duration, volume = .17, form = 'triangle') {
  if (!config.volume || typeof AudioContext === 'undefined') return;
  try {
    audioContext ||= new AudioContext();
    if (audioContext.state === 'suspended') return;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = form;
    oscillator.frequency.value = frequency;
    gain.gain.value = config.volume * volume;
    gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + duration);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + duration);
  } catch { /* The game also works without audio. */ }
}

function unlockAudio() {
  if (!config.volume || typeof AudioContext === 'undefined') return;
  try {
    audioContext ||= new AudioContext();
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  } catch { /* Browser policy can disable audio. */ }
}

const arenaCanvas = () => state?.battle && state.self ? $('#arena') : null;

function updateView() {
  if (session) state = session.view('host');
}

function send(message, redraw = true) {
  if (session) {
    session.dispatch('host', message);
    if (redraw) { updateView(); render(); }
  } else if (guest) guest.send(message);
}

function updateProfile(patch) {
  Object.assign(profile, patch);
  remember();
  send({ type: 'profile', profile });
}

function leave(message = '') {
  flow++;
  closeWheel();
  host?.close();
  guest?.close();
  hostClock?.terminate();
  hostClock = null;
  host = null;
  guest = null;
  room = '';
  sharedCursor = '';
  waitingLink = false;
  ui.connecting = false;
  ui.selected = null;
  ui.chatDraft = '';
  if ($('#chat-input')) $('#chat-input').value = '';
  mapOffset = null;
  mapFloor = 0;
  session = newSession();
  guestTuning = defaultTuning();
  lastMessage = 0;
  displayFrame(true);
  if (message) notify(message);
}

function setScenePosition(oldPhase, cachedScroll) {
  if (state.phase !== 'map') return;
  const viewport = $('#route-viewport');
  if (oldPhase === 'map' && cachedScroll !== undefined) viewport.scrollLeft = cachedScroll;
  else if (mapOffset !== null && state.layer === mapFloor) viewport.scrollLeft = mapOffset;
  else {
    const point = nodePoint(state.current);
    viewport.scrollLeft = point.x * $('#route-board').clientWidth - viewport.clientWidth * .35;
  }
}

function render(force = false) {
  if (!state?.self) return;
  music.update(state);
  const changed = displayedPhase !== state.phase;
  if (!force && !changed && displayedRevision === state.revision && selectedRoom === room) {
    renderPause();
    return;
  }
  if (composing) {
    deferredRender = Boolean(deferredRender) || force;
    renderPause();
    return;
  }
  const oldPhase = displayedPhase;
  const scroll = $('#route-viewport')?.scrollLeft;
  if (scroll !== undefined) { mapOffset = scroll; mapFloor = state.layer; }
  const focus = document.activeElement;
  const focusedId = root.contains(focus) ? focus.id : '';
  const chatScroll = $('.chat-log')?.scrollTop;
  // 戰鬥畫面沒有聊天框，草稿先存在 ui，回到有聊天框的畫面再放回去。
  if ($('#chat-input')) ui.chatDraft = $('#chat-input').value;
  const editingName = focusedId === 'pilot-name' ? focus.value : null;
  const editSelection = focusedId && typeof focus.selectionStart === 'number' ? [focus.selectionStart, focus.selectionEnd] : null;
  if (changed) {
    pointer = null;
    ui.selected = null;
    ui.cheatPick = null;
    routePointer = null;
    routeDraft = null;
    phaseClock = performance.now();
    lastShotTime = -1;
    lastHorn = 0;
    buttons.clear();
    if (state.phase !== 'lobby' && state.phase !== 'battle') down.clear();
  }
  root.innerHTML = state.phase === 'lobby' ? lobby(state, room, ui) : campaign(state, room, ui);
  if (room && state.phase !== 'map' && state.phase !== 'treasure') {
    root.insertAdjacentHTML('beforeend', '<div class="cursor-layer" aria-hidden="true"></div>');
  }
  $('#top-middle').innerHTML = state.phase === 'lobby' ?
    `<button type="button" data-act="mode" data-key="keys" class="${config.mode === 'keys' ? 'active' : ''}">鍵盤操作</button><button type="button" data-act="mode" data-key="mouse" class="${config.mode === 'mouse' ? 'active' : ''}">滑鼠操作</button><button type="button" data-act="settings">修改按鍵</button>` : '';
  $('#top-quick').hidden = state.phase === 'lobby' || state.phase === 'end' || !room;
  document.body.dataset.phase = state.phase;
  renderCheat();
  displayedPhase = state.phase;
  displayedRevision = state.revision;
  selectedRoom = room;
  if ($('#vehicle-drawing')) drawGarage($('#vehicle-drawing'), state.self.car, state.self.color, ui.tuning);
  setScenePosition(oldPhase, scroll);
  if (state.phase === 'map') renderRoute(state, routeDraft && { color: state.self.color, points: routeDraft });
  if ($('#chat-input')) $('#chat-input').value = ui.chatDraft;
  const log = $('.chat-log');
  if (log) log.scrollTop = state.messages.length ? log.scrollHeight : chatScroll || 0;
  const nextFocus = focusedId ? document.getElementById(focusedId) : null;
  if (nextFocus && !nextFocus.disabled && !changed) {
    if (editingName !== null) nextFocus.value = editingName;
    nextFocus.focus({ preventScroll: true });
    if (editSelection) nextFocus.setSelectionRange(...editSelection);
  }
  if (state.phase !== lastPhaseNotice) {
    lastPhaseNotice = state.phase;
    if (state.phase === 'end') sound(state.outcome === 'win' ? 659 : 130, .47, .24);
  }
  const latest = state.messages.at(-1);
  if (latest && latest.id !== lastMessage) {
    if (state.phase !== 'lobby' && !latest.system) notify(latest.from + '　' + latest.text);
    lastMessage = latest.id;
  }
  renderPause();
  updateHUD();
  refreshTip();
}

function renderPause() {
  const layer = $('#pause-layer');
  const paused = state.paused || waitingLink;
  if (paused) closeWheel();
  layer.hidden = !paused;
  if (!paused) { endWaitDisplay = ''; return; }
  if (waitingLink) {
    if (endWaitDisplay === 'reconnecting') return;
    endWaitDisplay = 'reconnecting';
    layer.innerHTML = '<section class="panel"><div class="panel-title"><h2>正嘗試重新連線</h2></div><div class="panel-body"><p>正在使用原邀請碼 ' + inviteCode(room) + ' 恢復連線。</p><button type="button" class="ghost" data-act="leave">返回車庫</button></div></section>';
    return;
  }
  const absent = state.players.filter(player => !player.connected);
  const connected = state.players.filter(player => player.connected);
  const voted = answer => connected.filter(player => state.exitVotes[player.id] === answer).length;
  const yes = voted(true);
  const open = voted('open');
  const no = voted(false);
  const mine = state.exitVotes[state.self.id];
  const closed = absent.filter(player => !player.open);
  const taken = absent.filter(player => player.open);
  const stamp = absent.map(player => player.id + (player.open ? '*' : '')).join(',') + '/' + yes + '/' + open + '/' + no + '/' + mine;
  if (stamp === endWaitDisplay) return;
  endWaitDisplay = stamp;
  const names = list => list.map(player => escape(player.name)).join('、');
  layer.innerHTML = `<section class="panel" aria-label="斷線投票"><div class="panel-title"><h2>是否結束等待？</h2></div><div class="panel-body">
    ${closed.length ? `<p>${names(closed)}已斷線，可用原邀請碼 ${inviteCode(room)} 重連。</p>` : ''}
    ${taken.length ? `<p>${names(taken)}的席位開放中，任何人用邀請碼 ${inviteCode(room)} 加入即可接手。</p>` : ''}
    <p class="hint">仍在線的玩家須全員同意。結束等待 ${yes} / ${connected.length} 人${closed.length ? ' · 開放席位 ' + open + ' / ' + connected.length + ' 人' : ''}${no ? ' · ' + no + ' 人選擇等待' : ''}。</p>
    <div class="button-row"><button type="button" class="primary" data-act="exit-wait" data-answer="yes" ${mine === true ? 'disabled' : ''}>結束等待</button>
    ${closed.length ? `<button type="button" data-act="exit-wait" data-answer="open" ${mine === 'open' ? 'disabled' : ''}>開放席位</button>` : ''}
    <button type="button" data-act="exit-wait" data-answer="no" ${mine === false ? 'disabled' : ''}>繼續等待</button></div>
    </div></section>`;
}

function displayFrame(force = false) {
  updateView();
  render(force);
  renderCursors(state, arenaView());
}

function updateHUD() {
  if (state.phase !== 'battle' || !state.battle) return;
  const bars = $('#crew-hp');
  const arms = $('#battle-hud');
  const focused = [bars, arms].some(area => area?.contains(document.activeElement));
  const keepFocus = focused && tipByFocus ? tipQuery : '';
  if (bars) bars.innerHTML = healthPanel(state, undefined, ui.tuning);
  // 按住 HUD 時不重繪，否則按下與放開落在不同元素上，開關的 click 不會觸發。
  const { slots, board, repair } = config.keys[config.mode];
  if (arms && !(pressing && arms.contains(pressTarget))) arms.innerHTML = battleHUD(state, slots, ui.tuning, board, repair);
  if (keepFocus) root.querySelector(keepFocus)?.focus({ preventScroll: true });
  refreshTip();
}

function receive(view) {
  if (!view?.self) return;
  state = view;
  render();
}

async function copyCode(code = room) {
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    notify('已複製邀請碼');
  } catch {
    const field = document.createElement('textarea');
    field.value = code;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    notify(copied ? '已複製邀請碼' : '邀請碼 ' + code);
  }
}

async function createRoom() {
  if (ui.connecting || room) return;
  const attempt = ++flow;
  const code = roomCode();
  ui.connecting = true;
  render(true);
  try {
    const owned = newSession(ui.roomSize);
    const link = await HostRoom.open(code, owned);
    if (attempt !== flow) { link.close(); return; }
    host = link;
    owned.setTuning(session.tuning); // 建房間的期間金手指的調整套在舊的單人局，要帶過來
    session = owned;
    room = code;
    startHostClock();
    ui.connecting = false;
    displayFrame(true);
    await copyCode();
  } catch (error) {
    if (attempt !== flow) return;
    ui.connecting = false;
    displayFrame(true);
    notify(error.message);
  }
}

async function joinRoom(code) {
  if (ui.connecting || room) return;
  if (!/^[A-Z0-9]{6}$/.test(code)) { notify('請輸入 6 碼邀請碼。'); return; }
  const attempt = ++flow;
  ui.connecting = true;
  render(true);
  try {
    const link = await GuestRoom.open(code, profile, {
      state(view) { if (attempt === flow && room) receive(view); else if (attempt === flow) state = view; },
      waiting(value) {
        if (attempt !== flow) return;
        waitingLink = value;
        if (value) sharedCursor = '';
        renderPause();
      },
      tuning(table) {
        if (attempt !== flow) return;
        guestTuning = table;
        if (room) { updateHUD(); render(true); }
      },
      ended(text) { if (attempt === flow) leave(text); },
    });
    if (attempt !== flow) { link.close(); return; }
    guest = link;
    session = null;
    room = code;
    ui.connecting = false;
    ui.inviteEntry = '';
    lastMessage = 0;
    render(true);
  } catch (error) {
    if (attempt !== flow) return;
    ui.connecting = false;
    displayFrame(true);
    notify(error.message);
  }
}

function changeMode(mode) {
  if (mode !== 'keys' && mode !== 'mouse') return;
  config.mode = mode;
  binding = null;
  down.clear();
  buttons.clear();
  remember();
  render(true);
  if (dialog.open) renderSettings();
}

// 鏡頭只影響自己的畫面，立即生效並存入個人設定。
function changeCamera(camera) {
  if (!CAMERA_MODES.includes(camera)) return;
  config.camera = camera;
  remember();
  renderSettings();
}

function renderSettings() {
  $('#settings-body').innerHTML = settings(config, binding, !['lobby', 'end'].includes(state.phase));
}

function openSettings() {
  if (dialog.open) { dialog.close(); return; }
  binding = null;
  confirmAbandon = false;
  closeWheel();
  down.clear();
  buttons.clear();
  pointerPress = 0;
  boardPress = false;
  renderSettings();
  hideTip();
  dialog.showModal();
}

function quick(index) {
  if (index < 0 || index > 3 || !room) return;
  const text = config.quick[index] || DEFAULT_MESSAGES[index];
  send({ type: 'quick', text });
}

function paintWheel() {
  quickMenu.innerHTML = quickWheel(config, wheel, wheel.active);
}

function openWheel(x, y, trigger) {
  if (wheel || !room || dialog.open || state.paused || waitingLink) return false;
  const known = x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight;
  wheel = { x: known ? x : innerWidth / 2, y: known ? y : innerHeight / 2, trigger, active: null };
  hideTip();
  paintWheel();
  quickMenu.hidden = false;
  return true;
}

function aimWheel(x, y) {
  if (!wheel) return;
  const active = quickDirection(x - wheel.x, y - wheel.y);
  if (active === wheel.active) return;
  wheel.active = active;
  paintWheel();
}

function closeWheel(x, y) {
  if (!wheel) return;
  const index = Number.isFinite(x) && Number.isFinite(y) ? quickDirection(x - wheel.x, y - wheel.y) : null;
  wheel = null;
  quickMenu.hidden = true;
  quickMenu.innerHTML = '';
  if (index !== null) quick(index);
}

function trackMiddle(event) {
  if (event.pointerType !== 'mouse') return;
  const held = (event.buttons & 4) !== 0;
  if (held === middleHeld) return;
  middleHeld = held;
  if (held) openWheel(event.clientX, event.clientY, 'middle');
  else if (wheel?.trigger === 'middle') closeWheel(event.clientX, event.clientY);
}

function actions(button) {
  switch (button.dataset.act) {
    case 'settings': return openSettings();
    case 'close-settings': return dialog.close();
    case 'mode': return changeMode(button.dataset.key);
    case 'camera': return changeCamera(button.dataset.key);
    case 'bind': binding = button.dataset.key; return renderSettings();
    case 'reset-keys':
      config.keys[config.mode] = structuredClone(DEFAULT_KEYS[config.mode]);
      binding = null;
      remember();
      renderSettings();
      return render(true);
    case 'abandon':
      if (!confirmAbandon) { confirmAbandon = true; button.textContent = '確認放棄這一趟'; return; }
      dialog.close();
      if (guest) return leave('已離開隊伍。');
      return send({ type: 'exit' });
    case 'return': if (guest) return leave(); return send({ type: 'exit' });
    case 'leave': return leave();
    case 'car': return updateProfile({ car: button.dataset.key });
    case 'auto-all': return updateProfile({ auto: button.getAttribute('aria-pressed') !== 'true' });
    case 'mount': {
      const slot = state.self.slots.findIndex(item => item?.id === Number(button.dataset.id));
      const problem = slot < 0 ? null : mountProblem(state.self.car, state.self.slots, slot, button.dataset.mount, ui.tuning);
      if (problem) return notify(LOAD_PROBLEMS[problem] ?? '這件裝備不能這樣掛載');
      return send({ type: 'mount', id: Number(button.dataset.id), mount: button.dataset.mount });
    }
    case 'color': return updateProfile({ color: button.dataset.color });
    case 'solo': return send({ type: 'ready' });
    case 'host': return createRoom();
    case 'copy': return copyCode();
    case 'ready': sound(385, .09); return send({ type: 'ready' });
    case 'node': if (performance.now() > suppressedClick) return send({ type: 'chooseNode', id: button.dataset.id }); return;
    case 'gift': return send(button.dataset.key ? { type: 'gift', key: button.dataset.key } : { type: 'gift', id: Number(button.dataset.index) });
    case 'buy': return send({ type: 'buy', id: Number(button.dataset.index) });
    case 'buy-pistol': return send({ type: 'buyPistol' });
    case 'equip-pistol': return send({ type: 'equipPistol', equipped: button.dataset.equipped === 'true' });
    case 'leave-shop': return send({ type: 'leaveShop' });
    case 'upgrade': return send({ type: 'upgrade', slot: button.dataset.slot, level: Number(button.dataset.level) });
    case 'sell':
      ui.selected = null;
      return send({ type: 'sell', id: Number(button.dataset.id) });
    case 'gift-item': return send({ type: 'giftItem', group: Number(button.dataset.group), index: Number(button.dataset.index) });
    case 'treasure': return send({ type: 'treasure', id: Number(button.dataset.index) });
    case 'reward': return send({ type: 'reward', key: button.dataset.key });
    case 'repair': return send({ type: 'repair', target: button.dataset.id, steps: Number(button.dataset.steps) });
    case 'repair-cannon': return send({ type: 'repairCannon', target: button.dataset.id, id: Number(button.dataset.cannon) });
    case 'heal': return send({ type: 'heal', target: button.dataset.id });
    case 'bag-item':
      ui.selected = ui.selected === Number(button.dataset.item) ? null : Number(button.dataset.item);
      return render(true);
    case 'run-slot': {
      const slot = Number(button.dataset.index);
      const item = state.self.slots[slot];
      if (ui.selected && item?.id !== ui.selected) {
        equip(ui.selected, slot);
        ui.selected = null;
      } else ui.selected = ui.selected === item?.id ? null : item?.id;
      return render(true);
    }
    case 'unequip':
      ui.selected = null;
      return send({ type: 'unequip', slot: Number(button.dataset.index) });
    case 'cheat-close': ui.cheatOpen = false; return render(true);
    case 'cheat-tuning': return openTuningPage();
    case 'cheat-weapon': {
      const same = ui.cheatPick?.type === 'weapon' && ui.cheatPick.key === button.dataset.key;
      ui.cheatPick = same ? null : { type: 'weapon', key: button.dataset.key };
      return render(true);
    }
    case 'cheat-level': {
      const key = button.dataset.key;
      ui.cheatLevels[key] = clamp((ui.cheatLevels[key] ?? 1) + Number(button.dataset.delta), 1, MAX_WEAPON_LEVEL);
      return render(true);
    }
    case 'cheat-slot': {
      const index = Number(button.dataset.index);
      if (ui.cheatPick?.type === 'weapon') {
        if (cheatEquip(ui.cheatPick.key, index)) ui.cheatPick = null;
        return render(true);
      }
      const same = ui.cheatPick?.type === 'slot' && ui.cheatPick.index === index;
      ui.cheatPick = state.self.slots[index] && !same ? { type: 'slot', index } : null;
      return render(true);
    }
    case 'cheat-bag': {
      const id = Number(button.dataset.id);
      ui.cheatPick = ui.cheatPick?.type === 'bag' && ui.cheatPick.id === id ? null : { type: 'bag', id };
      return render(true);
    }
    case 'cheat-trash': {
      const pick = ui.cheatPick;
      const id = pick?.type === 'slot' ? state.self.slots[pick.index]?.id : pick?.type === 'bag' ? pick.id : null;
      ui.cheatPick = null;
      if (id) send({ type: 'cheatTrash', id });
      return render(true);
    }
    case 'cheat-gear': return send({ type: 'cheatGear', key: button.dataset.key, delta: Number(button.dataset.delta) });
    case 'auto-fire':
      return send({ type: 'autoFire', id: Number(button.dataset.id), on: button.getAttribute('aria-pressed') !== 'true' });
    case 'brush': ui.eraser = false; return render(true);
    case 'eraser': ui.eraser = true; return render(true);
    case 'clear-marks': return send({ type: 'clearMarks' });
    case 'exit-wait': return send(button.dataset.answer === 'open' ? { type: 'exitWait', open: true } : { type: 'exitWait', yes: button.dataset.answer === 'yes' });
  }
}

document.addEventListener('click', event => {
  const button = event.target.closest('[data-act]');
  if (button && !button.disabled && button.getAttribute('aria-disabled') !== 'true') actions(button);
});
$('#top-settings').addEventListener('click', openSettings);
const tapVersion = tapCounter();
$('#game-version').addEventListener('click', () => {
  if (!tapVersion(performance.now()) || ui.cheatShown) return;
  ui.cheatShown = ui.cheatOpen = true;
  notify('作弊背包已解鎖，在右上角。');
  render(true);
});
$('#top-cheat').addEventListener('click', () => {
  ui.cheatOpen = !ui.cheatOpen;
  render(true);
});
$('#top-quick').addEventListener('click', () => {
  if (wheel) closeWheel();
  else openWheel(innerWidth / 2, innerHeight / 2, 'button');
});
dialog.addEventListener('close', () => { binding = null; confirmAbandon = false; });

document.addEventListener('submit', event => {
  if (event.target.id === 'join-form') {
    event.preventDefault();
    joinRoom($('#invite-code').value.trim().toUpperCase());
  } else if (event.target.id === 'chat-form') {
    event.preventDefault();
    const input = $('#chat-input');
    const text = input.value.trim();
    if (text) { input.value = ''; send({ type: 'chat', text }); }
  }
});

function rename(field) {
  const name = field.value.trim().slice(0, 16);
  if (name && name !== profile.name) updateProfile({ name });
}

function flushDeferredRender() {
  setTimeout(() => {
    if (composing || pressing || deferredRender === null) return;
    const force = deferredRender;
    deferredRender = null;
    render(force);
  });
}

function endComposition() {
  if (!composing) return;
  composing = false;
  flushDeferredRender();
}

document.addEventListener('compositionstart', event => {
  if (textEntry(event.target)) composing = true;
}, true);
document.addEventListener('compositionend', event => {
  if (event.target.id === 'pilot-name') rename(event.target);
  endComposition();
}, true);
document.addEventListener('focusout', event => {
  if (textEntry(event.target)) endComposition();
}, true);

document.addEventListener('pointerdown', event => {
  pressing = true;
  pressTarget = event.target;
  const field = document.activeElement;
  if (!textEntry(field) || field.contains(event.target) || field.form?.contains(event.target)) return;
  field.blur();
}, true);
for (const type of ['pointerup', 'pointercancel']) {
  document.addEventListener(type, () => {
    pressing = false;
    flushDeferredRender();
  }, true);
}

document.addEventListener('input', event => {
  if (event.target.id === 'pilot-name' && !event.isComposing) rename(event.target);
  if (event.target.id === 'invite-code') ui.inviteEntry = event.target.value.toUpperCase();
  if (event.target.id === 'room-size') ui.roomSize = Number(event.target.value);
  if (event.target.id === 'volume') {
    config.volume = Number(event.target.value) / 100;
    $('#volume-label').value = Math.round(config.volume * 100) + '%';
    remember();
  }
  if (event.target.id === 'bgm-volume') {
    config.bgmVolume = Number(event.target.value) / 100;
    $('#bgm-volume-label').value = event.target.value + '%';
    music.setVolume(config.bgmVolume);
    remember();
  }
  if (event.target.dataset.quick !== undefined) {
    config.quick[Number(event.target.dataset.quick)] = event.target.value.slice(0, 10);
    remember();
  }
});

function attemptsBind(event) {
  if (!dialog.open || !binding || event.code === 'Escape') return false;
  event.preventDefault();
  const set = config.keys[config.mode];
  const token = event.code;
  const assignments = [...Object.entries(set).filter(([key]) => key !== 'slots'), ...set.slots.map((code, index) => ['slot:' + index, code])];
  const reserved = /^(Arrow(Up|Down|Left|Right)|Digit[1-6]|KeyF)$/.test(token);
  if (!validKey(token) || reserved || assignments.some(([name, code]) => name !== binding && code === token)) {
    notify('這個按鍵已使用或保留給快捷訊息。');
    return true;
  }
  if (binding.startsWith('slot:')) set.slots[Number(binding.slice(5))] = token;
  else set[binding] = token;
  binding = null;
  remember();
  renderSettings();
  render(true);
  return true;
}

function typing(target) {
  return target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
}

const nonTextInputs = ['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'];
function textEntry(target) {
  return target instanceof HTMLTextAreaElement || target instanceof HTMLElement && target.isContentEditable ||
    target instanceof HTMLInputElement && !nonTextInputs.includes(target.type);
}

window.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (attemptsBind(event)) return;
  if (event.code === 'Escape' && !dialog.open) { event.preventDefault(); openSettings(); return; }
  if (typing(event.target) || dialog.open || state.paused || waitingLink) return;
  unlockAudio();
  const arrow = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'].indexOf(event.code);
  const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
  if (room && arrow >= 0 && !modified) {
    if (!event.repeat) quick(arrow);
    event.preventDefault();
    return;
  }
  if (room && state.phase !== 'lobby' && state.phase !== 'end') {
    if (/^Digit[1-6]$/.test(event.code)) {
      if (!event.repeat) send({ type: 'quick', text: event.code.slice(-1) });
      event.preventDefault();
      return;
    }
  }
  if (room && event.code === 'KeyF' && !modified) {
    if (!event.repeat) openWheel(pointerAt.x, pointerAt.y, 'key');
    event.preventDefault();
    return;
  }
  const keys = config.keys[config.mode];
  if (event.code === keys.board && !modified) {
    if (arenaCanvas()) event.preventDefault();
    if (!event.repeat) boardPress = true;
    return;
  }
  const slot = keys.slots.indexOf(event.code);
  if (slot !== -1 || [keys.forward, keys.left, keys.reverse, keys.right, keys.rotateLeft, keys.rotateRight, keys.repair].includes(event.code)) {
    if (arenaCanvas()) event.preventDefault();
    if (!down.has(event.code) && slot !== -1) pointerPress |= 1 << slot;
    down.add(event.code);
  }
});

window.addEventListener('keyup', event => {
  down.delete(event.code);
  if (event.code === 'KeyF' && wheel?.trigger === 'key') {
    if (pointerAt.x >= 0 && pointerAt.y >= 0) closeWheel(pointerAt.x, pointerAt.y);
    else closeWheel();
  }
});

window.addEventListener('blur', () => {
  pressing = false;
  middleHeld = false;
  closeWheel();
  down.clear();
  buttons.clear();
  pointerPress = 0;
  boardPress = false;
  routePointer = null;
  routeDraft = null;
  clearSharedPointer();
});
document.documentElement.addEventListener('pointerleave', clearSharedPointer);

function clearSharedPointer() {
  pointerAt = { x: -1, y: -1 };
  shareCursor();
  if (!tipByFocus) hideTip();
}

// 指標在畫布上的位置（畫布像素）。瞄準與共享游標再依目前鏡頭換成世界座標。
function arenaPoint(event, canvas) {
  const { x, y } = clientToCanvas(canvasFit(canvas.getBoundingClientRect(), canvas), { x: event.clientX, y: event.clientY });
  return { x: clamp(x, 0, canvas.width), y: clamp(y, 0, canvas.height) };
}

// 目前這位玩家看到的戰場鏡頭；沒有戰場畫布時是 null。
function arenaView() {
  const canvas = $('#arena');
  return canvas && state.battle && state.self ? battleCamera(state.battle, state.self.id, config.camera, canvas) : null;
}

// 戰鬥中游標以世界座標（除以場地邊長）共享，不受各人鏡頭影響；指標不在戰場畫布上就不共享。
function shareBattleCursor(node, view) {
  const canvas = $('#arena');
  const { x, y } = pointerAt;
  const point = clientToCanvas(canvasFit(canvas.getBoundingClientRect(), canvas), { x, y });
  const inside = !dialog.open && point.x >= 0 && point.x <= canvas.width && point.y >= 0 && point.y <= canvas.height;
  const size = arenaById(state.battle.arena).size;
  const world = inside ? canvasToWorld(view, point) : null;
  const round = value => Math.round(clamp(value / size, 0, 1) * 10000) / 10000;
  const [nx, ny] = world ? [round(world.x), round(world.y)] : [null, null];
  const signature = ['battle', node, nx, ny].join(':');
  if (signature === sharedCursor) return;
  sharedCursor = signature;
  send({ type: 'cursor', surface: 'battle', node, x: nx, y: ny }, false);
}

function boardPoint(event, board) {
  const rect = board.getBoundingClientRect();
  const round = value => Math.round(clamp(value, 0, 1) * 10000) / 10000;
  return [round((event.clientX - rect.left) / rect.width), round((event.clientY - rect.top) / rect.height)];
}

function shareCursor() {
  if (!room || state.paused || waitingLink) return;
  const surface = state.phase;
  const node = state.current?.id ?? null;
  const view = surface === 'battle' ? arenaView() : null;
  if (view) return shareBattleCursor(node, view);
  const board = cursorBoard(surface);
  const visible = surface === 'map' ? $('#route-viewport') : board;
  if (!visible) return;
  const rect = visible.getBoundingClientRect();
  const { x, y } = pointerAt;
  const inside = !dialog.open && x >= rect.left && x < rect.left + visible.clientWidth &&
    y >= rect.top && y < rect.top + visible.clientHeight;
  const [nx, ny] = inside ? boardPoint({ clientX: x, clientY: y }, board) : [null, null];
  const signature = [surface, node, nx, ny].join(':');
  if (signature === sharedCursor) return;
  sharedCursor = signature;
  send({ type: 'cursor', surface, node, x: nx, y: ny }, false);
}

window.addEventListener('pointerdown', trackMiddle, true);
window.addEventListener('mousedown', event => {
  if (event.button === 1 && room) event.preventDefault();
}, true);
window.addEventListener('auxclick', event => {
  if (event.button === 1 && room) event.preventDefault();
}, true);
quickMenu.addEventListener('pointerup', event => {
  if (wheel?.trigger === 'button' && event.button === 0) closeWheel(event.clientX, event.clientY);
});
quickMenu.addEventListener('contextmenu', event => event.preventDefault());

root.addEventListener('pointerdown', event => {
  unlockAudio();
  const canvas = event.target.closest('#arena');
  if (canvas && config.mode === 'mouse' && !dialog.open && event.button !== 1) {
    event.preventDefault();
    buttons.add(event.button);
    pointer = arenaPoint(event, canvas);
    return;
  }
  const board = event.target.closest('#route-board');
  if (!board || state.paused) return;
  const viewport = $('#route-viewport');
  if (event.button === 0) {
    routePointer = { x: event.clientX, scroll: viewport.scrollLeft, id: event.pointerId, pan: false };
  } else if (event.button === 2) {
    event.preventDefault();
    const [x, y] = boardPoint(event, board);
    routePointer = { drawing: true, id: event.pointerId };
    if (ui.eraser) send({ type: 'erase', x, y });
    else routeDraft = [[x, y]];
  }
});

root.addEventListener('contextmenu', event => {
  if (event.target.closest('#arena, #route-board')) event.preventDefault();
});

window.addEventListener('pointermove', event => {
  pointerAt = { x: event.clientX, y: event.clientY };
  trackMiddle(event);
  aimWheel(event.clientX, event.clientY);
  const canvas = event.target.closest?.('#arena');
  if (canvas) pointer = arenaPoint(event, canvas);
  const viewport = $('#route-viewport');
  if (routePointer && viewport) {
    if (routePointer.drawing) {
      const board = $('#route-board');
      const [x, y] = boardPoint(event, board);
      if (ui.eraser && performance.now() - lastErase > 45) {
        lastErase = performance.now();
        send({ type: 'erase', x, y });
      }
      else if (routeDraft && routeDraft.length < 135 && Math.hypot(x - routeDraft.at(-1)[0], y - routeDraft.at(-1)[1]) > .003) {
        routeDraft.push([x, y]);
        renderRoute(state, { color: state.self.color, points: routeDraft });
      }
    } else {
      const shift = event.clientX - routePointer.x;
      if (routePointer.pan || Math.abs(shift) > 6) {
        if (!routePointer.pan) viewport.setPointerCapture(event.pointerId);
        routePointer.pan = true;
        viewport.classList.add('dragging');
        viewport.scrollLeft = routePointer.scroll - shift;
      }
    }
  }
});

window.addEventListener('pointerup', event => {
  trackMiddle(event);
  buttons.delete(event.button);
  if (!routePointer || routePointer.id !== event.pointerId) return;
  if (routePointer.pan) suppressedClick = performance.now() + 140;
  $('#route-viewport')?.classList.remove('dragging');
  const points = routeDraft;
  routeDraft = null;
  routePointer = null;
  if (points?.length > 1) send({ type: 'mark', points });
});

window.addEventListener('pointercancel', () => {
  buttons.clear();
  routePointer = null;
  routeDraft = null;
  $('#route-viewport')?.classList.remove('dragging');
});

root.addEventListener('pointerover', event => {
  pointerAt = { x: event.clientX, y: event.clientY };
  const target = event.pointerType === 'mouse' && event.target.closest('[data-tooltip]');
  if (target && !dialog.open) showTip(target);
});
root.addEventListener('pointerout', event => {
  const target = event.target.closest('[data-tooltip]');
  if (target && !tipByFocus && !target.contains(event.relatedTarget)) hideTip();
});
root.addEventListener('focusin', event => {
  const target = event.target.closest('[data-tooltip]');
  if (target && !dialog.open && target.matches(':focus-visible')) showTip(target, true);
});
root.addEventListener('focusout', event => {
  if (event.target.closest('[data-tooltip]') && tipByFocus) hideTip();
});
window.addEventListener('scroll', refreshTip, true);
window.addEventListener('blur', hideTip);

root.addEventListener('dragstart', event => {
  hideTip();
  const source = event.target.closest('[data-item][draggable]');
  if (source) event.dataTransfer.setData('text/plain', source.dataset.item);
});
root.addEventListener('dragover', event => {
  if (event.target.closest('[data-act="run-slot"]') && state.phase === 'map') event.preventDefault();
});
root.addEventListener('drop', event => {
  const target = event.target.closest('[data-act="run-slot"]');
  if (!target || state.phase !== 'map') return;
  event.preventDefault();
  equip(Number(event.dataTransfer.getData('text/plain')), Number(target.dataset.index));
});

const cheatBox = $('#cheat-panel');
cheatBox.addEventListener('dragstart', event => {
  hideTip();
  const source = event.target.closest('[data-act="cheat-weapon"], [data-id][draggable]');
  if (!source) return;
  event.dataTransfer.setData('text/plain', source.dataset.act === 'cheat-weapon' ? 'weapon:' + source.dataset.key : 'item:' + source.dataset.id);
});
cheatBox.addEventListener('dragover', event => {
  if (event.target.closest('[data-act="cheat-slot"], [data-act="cheat-trash"]')) event.preventDefault();
});
cheatBox.addEventListener('drop', event => {
  const target = event.target.closest('[data-act="cheat-slot"], [data-act="cheat-trash"]');
  if (!target || target.disabled) return;
  event.preventDefault();
  const [kind, value] = event.dataTransfer.getData('text/plain').split(':');
  if (target.dataset.act === 'cheat-slot' && kind === 'weapon' && value in WEAPONS) cheatEquip(value, Number(target.dataset.index));
  else if (target.dataset.act === 'cheat-trash' && kind === 'item') send({ type: 'cheatTrash', id: Number(value) });
});

function localInput() {
  const keys = config.keys[config.mode];
  const mouse = config.mode === 'mouse';
  const frozen = dialog.open || !quickMenu.hidden || state.paused || waitingLink;
  // 下車了就朝游標走，瞄準點相對於步行中的自己。
  const own = state.battle && controlled(state.battle, state.self.id);
  const view = mouse && pointer && own ? arenaView() : null;
  const target = view ? canvasToWorld(view, pointer) : null;
  const aim = target ? Math.atan2(target.y - own.y, target.x - own.x) : null;
  const fire = keys.slots.reduce((mask, key, index) => down.has(key) ? mask | 1 << index : mask, 0);
  const input = {
    type: 'input', aim: frozen ? null : aim,
    throttle: frozen ? 0 : mouse ? Number(buttons.has(0)) - Number(buttons.has(2)) : Number(down.has(keys.forward)) - Number(down.has(keys.reverse)),
    turn: frozen || mouse ? 0 : Number(down.has(keys.right)) - Number(down.has(keys.left)),
    // 鍵盤模式才送（null 表示滑鼠模式）：全方向車據此把移動鍵當成畫面方向。
    rotate: mouse ? null : frozen ? 0 : Number(down.has(keys.rotateRight)) - Number(down.has(keys.rotateLeft)),
    fire: frozen ? 0 : fire, press: frozen ? 0 : pointerPress, board: !frozen && boardPress,
    repair: !frozen && down.has(keys.repair),
  };
  pointerPress = 0;
  boardPress = false;
  return input;
}

function overlay() {
  const node = $('#countdown');
  if (!node) return;
  const lobbyCount = Math.ceil(Math.max(0, state.countdown));
  const battleCount = state.phase === 'battle' && state.battle?.started > 0 ? Math.max(1, Math.ceil(state.battle.started)) : 0;
  const count = lobbyCount || battleCount;
  const go = !count && state.phase === 'battle' && performance.now() - phaseClock > 1150 && performance.now() - phaseClock < 1840 && state.battle.time < 1.98;
  node.hidden = !count && !go;
  if (!node.hidden) node.firstElementChild.textContent = go ? '出發' : count;
  if (lobbyCount !== lastCountdown) {
    if (lobbyCount) sound(440, .105, .26, 'square');
    else if (lastCountdown) sound(735, .28, .3, 'triangle');
    lastCountdown = lobbyCount;
  }
}

let frameTime = performance.now();
let netTime = frameTime;
let localStep = 0;
const stepOwner = dt => {
  localStep += dt;
  while (localStep >= 1 / 60) {
    session.step(1 / 60, !room && dialog.open);
    localStep -= 1 / 60;
  }
};

function startHostClock() {
  if (typeof Worker === 'undefined') return;
  hostClock = new Worker(new URL('./clock.mjs' + new URL(import.meta.url).search, import.meta.url), { type: 'module' });
  hostClock.onmessage = () => {
    if (!document.hidden || !host || !session) return;
    const now = performance.now();
    const dt = Math.min(.12, Math.max(0, (now - frameTime) / 1000));
    frameTime = now;
    if (arenaCanvas()) send(localInput(), false);
    stepOwner(dt);
    updateView();
    if (now - netTime > 42) {
      netTime = now;
      host.sendViews();
    }
  };
}

function frame(now) {
  const dt = Math.min(.075, Math.max(0, (now - frameTime) / 1000));
  frameTime = now;
  const net = now - netTime > 42;
  const canvas = arenaCanvas();
  if (canvas && (session || net)) send(localInput(), false);
  if (session) {
    stepOwner(dt);
    updateView();
    render();
    if (net) host?.sendViews();
  }
  if (net) {
    netTime = now;
    shareCursor();
    renderCursors(state, arenaView());
  }
  if (hud < now && state.phase === 'battle') { hud = now + 105; updateHUD(); }
  const painted = arenaCanvas();
  if (painted) {
    paintArena(painted, state.battle, state.self.id, config.camera, ui.tuning);
    overlay();
    if (state.battle.time > lastShotTime + .13 && state.battle.effects.some(effect => effect.kind === 'flash')) {
      lastShotTime = state.battle.time;
      sound(112 + Math.random() * 42, .075, .07, 'triangle');
    }
    for (const effect of state.battle.effects) {
      if (effect.kind !== 'horn' || effect.id <= lastHorn) continue;
      lastHorn = effect.id;
      sound(330, .3, .2, 'square');
      sound(415, .3, .2, 'square');
    }
  }
  requestAnimationFrame(frame);
}

render(true);
remember();
requestAnimationFrame(frame);

