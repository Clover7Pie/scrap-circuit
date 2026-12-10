import { defaultTuning } from './catalog.mjs';
import { cleanDiff, diffTuning, effectiveTuning } from './tuning-data.mjs';

const PREFIX = 'scrap-tower-v1-';
const SCRIPT = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
const PULSE = 700;
const TIMEOUT = 5200;
// 還沒送出去的資料超過這麼多就先跳過這次畫面。PeerJS 自己要堆到 8 MB 才回報忙碌，連線慢時隊員畫面會越來越落後。
const BACKLOG = 128 * 1024;
let library;

// 房主與隊友的版本必須相同，否則戰局由房主的舊程式運算，會出現已修正過的問題。
export function versionMismatch(hostVersion, guestVersion) {
  if (hostVersion === guestVersion) return null;
  return `版本不同：房主是 ${hostVersion}，你是 ${guestVersion || '舊版'}。請雙方按 Ctrl + F5 重新整理，確認頂部列版本相同後再加入。`;
}

// 席位憑證存在分頁的 sessionStorage，所以掉線玩家只能在原分頁重連；新分頁會被當成新玩家。
export function joinRefusal(knownSeat) {
  return knownSeat
    ? '這個席位仍在線，請數秒後再試。'
    : '房間已滿或戰局已開始。掉線的玩家須在原本的分頁，用原邀請碼重連；分頁若已關閉，可按 Ctrl + Shift + T 還原。';
}

const gameVersion = () => document.getElementById('game-version')?.textContent.trim() || '';

// 連線用 PeerJS 的 'binary' 序列化：'json' 的單則訊息超過 16300 位元組就拒收（路線圖多畫幾筆線就超過），'binary' 會自動分段。
// 內容仍自己轉成 JSON 字串，收到的資料和原本一樣。加入時的 hello 與 reject 直接傳物件，新舊版本才看得懂彼此、能顯示版本不同。
const post = (connection, message) => connection.send(JSON.stringify(message));
const unpack = data => {
  if (typeof data !== 'string') return data;
  try { return JSON.parse(data); } catch { return null; }
};

// 送給隊員的只有和預設值不同的部分。房主與隊員版本相同（加入時檢查），預設值一定一致。
const tuningMessage = session => ({ type: 'tuning', diff: diffTuning(defaultTuning(), session.tuning) });

export function roomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte % alphabet.length]).join('');
}

function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!library) library = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      reject(new Error('目前無法載入 PeerJS，請確認連線後重試。'));
    };
    const timeout = setTimeout(fail, 12000);
    script.src = SCRIPT;
    script.onload = () => { clearTimeout(timeout); resolve(window.Peer); };
    script.onerror = () => { clearTimeout(timeout); fail(); };
    document.head.append(script);
  }).catch(error => { library = null; throw error; });
  return library;
}

const readableError = error => ({
  'unavailable-id': '邀請碼剛被另一間房間使用，請重新建立。',
  'peer-unavailable': '找不到這間房間，請確認邀請碼及房主的連線。',
  'network': '無法連到房間服務，請檢查網路。',
  'server-error': '連線服務暫時無法使用。',
  'browser-incompatible': '此瀏覽器無法使用 WebRTC 多人連線。',
})[error?.type] || '無法建立多人連線，請稍後重試。';

function waitOpen(peer) {
  return new Promise((resolve, reject) => {
    const clear = () => { clearTimeout(timeout); peer.off('open', open); peer.off('error', error); };
    const open = () => { clear(); resolve(); };
    const error = problem => { clear(); reject(new Error(readableError(problem))); };
    const timeout = setTimeout(() => error({ type: 'network' }), 10500);
    peer.on('open', open);
    peer.on('error', error);
  });
}

function sessionToken(code) {
  const key = 'scrap.tower.seat.' + code;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && /^[a-f0-9]{32}$/.test(existing)) return existing;
    const token = makeToken();
    sessionStorage.setItem(key, token);
    return token;
  } catch {
    return makeToken();
  }
}

function makeToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export class HostRoom {
  static async open(code, session) {
    const Peer = await loadPeer();
    const peer = new Peer(PREFIX + code);
    try {
      await waitOpen(peer);
      return new HostRoom(peer, session);
    } catch (error) {
      peer.destroy();
      throw error;
    }
  }

  constructor(peer, session) {
    this.peer = peer;
    this.session = session;
    this.connections = new Map();
    this.seats = new Map();
    this.nextSeat = 0;
    this.closed = false;
    peer.on('connection', connection => this.receive(connection));
    peer.on('disconnected', () => { if (!this.closed && !peer.destroyed) peer.reconnect(); });
    this.watch = setInterval(() => {
      for (const [id, link] of this.connections) {
        if (Date.now() - link.last > TIMEOUT) {
          this.connections.delete(id);
          this.session.disconnect(id);
          link.connection.close();
        }
      }
    }, PULSE);
  }

  receive(connection) {
    let id;
    const helloDeadline = setTimeout(() => { if (!id) connection.close(); }, 6000);
    connection.on('data', raw => {
      const data = unpack(raw);
      if (!data || typeof data !== 'object') return;
      if (!id) {
        if (data.type !== 'hello' || !/^[a-f0-9]{32}$/.test(data.token) || typeof data.profile !== 'object') return;
        const mismatch = versionMismatch(gameVersion(), data.version);
        if (mismatch) {
          connection.send({ type: 'reject', text: mismatch });
          setTimeout(() => connection.close(), 650);
          return;
        }
        const token = data.token;
        let known = this.seats.get(token);
        // 席位已開放：原憑證作廢，原玩家與任何人一樣要重新接手。
        if (known && this.session.isOpenSeat(known)) known = undefined;
        const claimed = known ? null : this.session.claim(data.profile || {});
        const seat = known || claimed || 'p-' + ++this.nextSeat;
        if (!claimed && !this.session.join(seat, data.profile || {})) {
          connection.send({ type: 'reject', text: joinRefusal(Boolean(known)) });
          setTimeout(() => connection.close(), 650);
          return;
        }
        id = seat;
        for (const [oldToken, oldSeat] of this.seats) if (oldSeat === seat) this.seats.delete(oldToken);
        this.seats.set(token, seat);
        clearTimeout(helloDeadline);
        this.connections.set(id, { connection, last: Date.now(), tuningVersion: this.session.tuningVersion });
        post(connection, { type: 'welcome', id, view: this.session.view(id) });
        post(connection, tuningMessage(this.session));
        return;
      }
      const link = this.connections.get(id);
      if (link?.connection !== connection) return;
      link.last = Date.now();
      if (data.type !== 'heartbeat') this.session.dispatch(id, data);
    });
    const close = () => {
      clearTimeout(helloDeadline);
      if (!id || this.connections.get(id)?.connection !== connection) return;
      this.connections.delete(id);
      if (!this.closed) this.session.disconnect(id);
    };
    connection.on('close', close);
    connection.on('error', close);
  }

  sendViews() {
    for (const [token, id] of this.seats) {
      if (!this.session.players.some(player => player.id === id)) this.seats.delete(token);
    }
    for (const [id, link] of this.connections) {
      if (!link.connection.open || link.connection.bufferSize !== 0 || link.connection.dataChannel?.bufferedAmount > BACKLOG) continue;
      // 數值表不放進每次的畫面資料，只在版本變動時另外送一次。
      if (link.tuningVersion !== this.session.tuningVersion) {
        link.tuningVersion = this.session.tuningVersion;
        post(link.connection, tuningMessage(this.session));
      }
      post(link.connection, { type: 'state', view: this.session.view(id) });
    }
  }

  close() {
    this.closed = true;
    clearInterval(this.watch);
    for (const { connection } of this.connections.values()) {
      if (connection.open) post(connection, { type: 'hostLeft' });
    }
    setTimeout(() => this.peer.destroy(), 250);
  }
}

export class GuestRoom {
  static async open(code, profile, callbacks) {
    const Peer = await loadPeer();
    const peer = new Peer();
    try {
      await waitOpen(peer);
      const guest = new GuestRoom(peer, code, profile, callbacks);
      await guest.connect(false);
      return guest;
    } catch (error) {
      peer.destroy();
      throw error;
    }
  }

  constructor(peer, code, profile, callbacks) {
    this.peer = peer;
    this.code = code;
    this.profile = profile;
    this.callbacks = callbacks;
    this.token = sessionToken(code);
    this.closed = false;
    this.last = 0;
    this.retrying = false;
    this.peer.on('disconnected', () => { if (!peer.destroyed && !this.closed) peer.reconnect(); });
  }

  connect(reconnecting) {
    return new Promise((resolve, reject) => {
      const connection = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'binary' });
      if (!connection) { reject(new Error('連線服務暫時無法使用。')); return; }
      let ready = false;
      const clear = () => { clearTimeout(timer); this.peer.off('error', onError); };
      const fail = text => {
        clear();
        if (!ready) {
          // 先 reject 再 close：close() 會同步觸發 close 事件，後者若先 reject，房主給的拒絕原因就被蓋掉。
          reject(new Error(text));
          connection.close();
        } else if (this.connection === connection) {
          this.connection = null;
          this.reconnect();
        }
      };
      const onError = error => fail(readableError(error));
      const timer = setTimeout(() => fail('房主沒有回應，請確認邀請碼及網路。'), reconnecting ? 3500 : 10500);
      this.peer.on('error', onError);
      connection.on('open', () => connection.send({ type: 'hello', token: this.token, profile: this.profile, version: gameVersion() }));
      connection.on('data', raw => {
        this.last = Date.now();
        const data = unpack(raw);
        if (!data) return;
        if (data.type === 'reject') { fail(data.text); return; }
        if (data.type === 'welcome' && !ready) {
          clear();
          ready = true;
          this.connection = connection;
          this.id = data.id;
          this.callbacks.state(data.view);
          if (!this.watch) this.watch = setInterval(() => {
            if (!this.connection) return;
            if (Date.now() - this.last > TIMEOUT) {
              const expired = this.connection;
              this.connection = null;
              expired.close();
              this.reconnect();
            } else this.send({ type: 'heartbeat' });
          }, PULSE);
          resolve();
        } else if (ready && this.connection === connection && data.type === 'state') {
          this.callbacks.state(data.view);
        } else if (ready && this.connection === connection && data.type === 'tuning') {
          this.callbacks.tuning?.(effectiveTuning(cleanDiff(data.diff)));
        } else if (data.type === 'hostLeft') {
          this.close();
          this.callbacks.ended('房主已退出房間。');
        }
      });
      connection.on('close', () => fail('已與房主斷線。'));
      connection.on('error', () => fail('無法與房主交換連線資料。'));
    });
  }

  send(action) {
    if (this.connection?.open) post(this.connection, action);
  }

  async reconnect() {
    if (this.retrying || this.closed) return;
    this.retrying = true;
    this.callbacks.waiting(true);
    for (let tryIndex = 0; tryIndex < 3 && !this.closed; tryIndex++) {
      await new Promise(resolve => setTimeout(resolve, 1150 + tryIndex * 350));
      if (this.closed) return;
      try {
        await this.connect(true);
        this.retrying = false;
        this.callbacks.waiting(false);
        return;
      } catch {
        // The host may still be waiting for the previous connection to expire.
      }
    }
    this.close();
    this.callbacks.ended('房主的連線已中斷，無法恢復。');
  }

  close() {
    this.closed = true;
    clearInterval(this.watch);
    this.peer.destroy();
  }
}

