// 원본 파일 내려받기. 로그인한 사람만 받을 수 있어, 먼저 저장소 서버에서 잠깐 쓰는 주소를 받은 뒤 그 주소로 받는다.
import { AUTH_REQUIRED, getToken } from './auth';

export async function downloadFile(file) {
  if (!AUTH_REQUIRED) return { ok: false, message: '로그인 서버가 없는 환경에서는 내려받을 수 없습니다' };
  try {
    const api = new URL(import.meta.env.VITE_STORE_API_URL.trim().replace(/\/?$/, '/'), window.location.href);
    const r = await fetch(new URL(`download/${file}`, api), { method: 'POST', headers: { Authorization: `Bearer ${getToken()}` } });
    if (r.status === 401) return { ok: false, message: '로그인이 끝났습니다. 다시 로그인해 주세요' };
    if (!r.ok) throw new Error(`download ${r.status}`);
    const a = document.createElement('a');
    a.href = new URL((await r.json()).url, api).href;
    a.download = file;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { ok: true };
  } catch (e) {
    console.warn('[download]', e);
    return { ok: false, message: '내려받지 못했습니다' };
  }
}
