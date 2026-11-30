// 개발 서버의 파일 저장소(vite.config.js 의 spatialLogStore) 읽기·쓰기. 서버가 없으면 { ok: false } 로 알려 브라우저 저장소만 쓰게 한다.
// 저장소 API 주소. 나중에 DB 를 붙이면 빌드할 때 VITE_STORE_API_URL(예: https://api.example.com/store/)만 지정하면 된다.
// 지정하지 않으면 개발 서버의 파일 저장소(/SAMS/api/store/)를 쓴다. 규약은 docs/STORE_API.md 참고.
import { getToken, logout } from './auth';

const EXTERNAL = (import.meta.env.VITE_STORE_API_URL || '').trim();
const base = EXTERNAL ? EXTERNAL.replace(/\/?$/, '/') : import.meta.env.BASE_URL + 'api/store/';
const snapBase = import.meta.env.BASE_URL + 'store/'; // 정적 배포에 빌드 때 담긴 읽기 전용 사본

// 개발 서버가 없는 곳(GitHub Pages 등)에서 읽는다. 없으면 undefined.
async function readSnapshot(name) {
  try {
    const r = await fetch(snapBase + name + '.json', { cache: 'no-cache' });
    if (!r.ok) return undefined;
    return JSON.parse(await r.text());
  } catch {
    return undefined;
  }
}

// 서버에 아직 쓰지 못한 최신 문서(이름 → 내용). 서버가 잠깐 꺼졌거나 네트워크가 끊겨도 저장한 내용이 사라지지 않도록,
// 쓰기에 실패하면 여기에 두고 5초마다·창을 다시 볼 때 다시 쓴다. 다시 쓰기 전에는 서버 내용으로 덮어쓰지 않는다.
const pending = new Map();
const errSubs = new Set();
// 서버에 저장하지 못했을 때 알려 준다(화면에서 안내 문구를 띄우는 데 쓴다).
export function onStoreError(fn) { errSubs.add(fn); return () => errSubs.delete(fn); }
const notifyError = (name, reason) => errSubs.forEach((f) => f(name, reason));

// 로그인한 관리자에게는 표(토큰)를 붙인다: 서버가 비공개 메모를 보내 주고, 쓰기도 허용한다.
const authHeader = () => (getToken() ? { Authorization: `Bearer ${getToken()}` } : {});

// 대기 중인 문서를 서버에 쓴다. 성공하면 true. 다시 시도해도 소용없는 거절(권한·형식 오류)이면 버리고 알린다.
async function flush(name) {
  if (!pending.has(name)) return true;
  const data = pending.get(name);
  try {
    const r = await fetch(base + name, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeader() }, body: JSON.stringify(data) });
    if (r.ok) { if (pending.get(name) === data) pending.delete(name); return true; }
    if (r.status === 401) { if (getToken()) logout(); pending.delete(name); return false; } // 로그인이 풀렸거나 권한이 없다: 다시 쓰려 하지 않는다
    if (r.status < 500) { pending.delete(name); notifyError(name, r.status); return false; } // 413(너무 큼)·400 등
    return false; // 서버 오류: 나중에 다시
  } catch {
    return false; // 연결 안 됨: 나중에 다시
  }
}

let retryTimer = null;
function scheduleRetry() {
  if (retryTimer || !pending.size) return;
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    for (const name of [...pending.keys()]) await flush(name);
    scheduleRetry();
  }, 5000);
}
if (typeof window !== 'undefined') {
  const retryNow = () => { pending.forEach((_, name) => flush(name)); };
  window.addEventListener('online', retryNow);
  window.addEventListener('focus', retryNow);
}

export async function readStore(name) {
  if (pending.has(name)) { // 아직 서버에 못 쓴 내용이 있으면 먼저 다시 쓴다. 그래도 안 되면 서버 내용으로 덮어쓰지 않는다.
    if (!(await flush(name)) && pending.has(name)) return { ok: true, data: pending.get(name) };
  }
  try {
    const r = await fetch(base + name, { cache: 'no-store', headers: authHeader() });
    if (r.status === 404 && (EXTERNAL || r.headers.get('X-Sams-Store'))) return { ok: true, data: undefined }; // 개발 서버는 있는데 아직 저장된 것이 없다 (표식이 없는 404 는 정적 호스트)
    if (r.status === 401 && EXTERNAL) { if (getToken()) logout(); return { ok: false }; } // 로그인이 풀렸다(표 만료): 로그인 화면으로 돌아간다
    if (!r.ok) return { ok: false, snapshot: await readSnapshot(name) };
    return { ok: true, data: JSON.parse(await r.text()) }; // 정적 호스트가 index.html 을 돌려주면 여기서 실패한다
  } catch {
    return { ok: false, snapshot: await readSnapshot(name) };
  }
}

export async function writeStore(name, data) {
  pending.set(name, data);
  const ok = await flush(name);
  if (!ok && pending.has(name)) { notifyError(name, 'offline'); scheduleRetry(); }
  return ok;
}
