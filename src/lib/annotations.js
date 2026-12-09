// Annotations: notes / photos / panoramas pinned onto a 3D model at a lng/lat
// plus an altitude (m). They belong to a *space* (e.g. 'HQ(이마트)'), not to one scan:
// the same pin shows on every acquisition epoch of that space. There is no backend or login yet, so records live in
// localStorage and ANNOTATION_ADMIN stands in for the admin role — flip it per
// user once auth exists. Private annotations are hidden from non-admins.
import { useSyncExternalStore } from 'react';
import { ITEMS } from '../data/explorerData';
import { readStore, writeStore } from './serverStore';
import { AUTH_REQUIRED, isAdmin, isLoggedIn, onAdminChange } from './auth';
import { currentSpace } from './siteNames';
import layerMemo from '../assets/annotation/layer-memo.svg';
import layerPhoto from '../assets/annotation/layer-photo.svg';
import layerPano from '../assets/annotation/layer-panorama.svg';
import poiMemo from '../assets/annotation/poi-memo.svg';
import poiPhoto from '../assets/annotation/poi-photo.svg';
import poiPano from '../assets/annotation/poi-panorama.svg';

export { useAdmin } from './auth'; // 관리자 여부(저장소 서버가 있으면 비밀번호 로그인, 없으면 모두 관리자)
export const ALT_MAX = 300;
export const DESC_MAX = 100;

export const ANNO_TYPES = {
  memo: { label: '메모', layerIcon: layerMemo, poi: poiMemo, color: '#079CF8' },
  photo: { label: '사진', layerIcon: layerPhoto, poi: poiPhoto, color: '#7B61FF' },
  pano: { label: '파노라마', layerIcon: layerPano, poi: poiPano, color: '#F87307' },
};
export const ANNO_TYPE_KEYS = ['memo', 'photo', 'pano'];

// 유형은 첨부에 따라 자동으로 정해진다: 파노라마가 있으면 파노라마, 사진이 있으면 사진, 아니면 텍스트(유형 키는 memo — 화면에서 '메모'는 기능 이름이라 유형은 '텍스트'로 부른다).
// 메모는 첨부(사진·파노라마)가 있어도 유형을 나누지 않고 모두 '메모'로만 표시한다.
export const annotationType = () => 'memo';

const KEY = 'sams.annotations.v6';
// 엑셀·외장하드 데이터로 바꾸면서 예전 메모(옛 3D 자료에 붙어 있던 샘플과 테스트 기록)은 모두 버린다.
const OLD_KEYS = ['sams.annotations.v5', 'sams.annotations.v4', 'sams.annotations.v3', 'sams.annotations.v2', 'sams.annotations.v1'];
const base = import.meta.env.BASE_URL;
const url = (p) => base + p.replace(/^\//, '');

// Records saved before spaces existed get the space of the nearest item (within ~300 m).
function spaceFor(a) {
  if (a.lng == null) return undefined; // 위치 없는 메모
  let best = null; let bd = Infinity;
  for (const it of ITEMS) {
    const lng = it.lng ?? it.projectLng; const lat = it.lat ?? it.projectLat;
    if (lng == null || !it.space) continue;
    const d = Math.hypot((lng - a.lng) * 88000, (lat - a.lat) * 111000);
    if (d < bd) { bd = d; best = it.space; }
  }
  return bd < 300 ? best : undefined;
}
// 예전 이름('성수 클러스터')으로 저장된 메모는 새 이름('크래프톤 캠퍼스')으로 읽는다(다음에 저장할 때 새 이름으로 바뀐다).
const renamed = (arr) => arr.map((a) => (a && a.space && currentSpace(a.space) !== a.space ? { ...a, space: currentSpace(a.space) } : a));
function load() {
  try {
    OLD_KEYS.forEach((k) => localStorage.removeItem(k));
    const raw = localStorage.getItem(KEY);
    if (raw) return renamed(JSON.parse(raw).map((a) => ('space' in a ? a : { ...a, space: spaceFor(a) })));
  } catch { /* 저장소를 못 읽으면 빈 목록으로 시작 */ }
  return [];
}

let list = load();
const subs = new Set();
const emit = () => subs.forEach((f) => f());

// 개발 서버 파일 저장소가 있으면 거기에도 저장해 다른 브라우저와 같은 메모를 본다. 없으면 브라우저 저장소만 쓴다.
let serverOn = false;
let snapshotMerged = false;
function persist() {
  let ok = true;
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { ok = false; }
  if (serverOn || AUTH_REQUIRED) { writeStore('annotations', list); return true; } // 서버가 원본이라 브라우저 저장소 용량이 차도 저장은 된다
  return ok;
}
async function syncFromServer() {
  const r = await readStore('annotations');
  if (!r.ok) { // 개발 서버가 없는 정적 배포: 저장소에 올려 둔 메모를 읽기 전용으로 합친다(처음 한 번)
    if (!snapshotMerged && Array.isArray(r.snapshot)) {
      snapshotMerged = true;
      const mine = new Set(list.map((a) => a.id));
      const add = renamed(r.snapshot).filter((a) => !mine.has(a.id));
      if (add.length) { list = [...list, ...add]; emit(); }
    }
    return;
  }
  serverOn = true;
  if (r.data === undefined) { if (list.length && isAdmin()) writeStore('annotations', list); return; } // 서버가 비어 있으면 이 브라우저의 메모로 채운다
  if (!Array.isArray(r.data)) return;
  const fresh = renamed(r.data);
  if (JSON.stringify(fresh) !== JSON.stringify(list)) {
    list = fresh;
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* 캐시일 뿐 */ }
    emit();
  }
}
syncFromServer();
// 로그인하면 (관리자는 비공개 메모까지) 다시 받고, 로그아웃하면 이 브라우저에 남은 메모를 치운다(서버가 있으면 로그인해야 보이므로 전부, 아니면 비공개만).
onAdminChange(() => {
  if (AUTH_REQUIRED && !isLoggedIn()) {
    if (list.length) { list = []; try { localStorage.removeItem(KEY); } catch { /* 캐시일 뿐 */ } emit(); }
    return;
  }
  if (!isAdmin()) {
    const pub = list.filter((a) => a.visibility === 'public');
    if (pub.length !== list.length) { list = pub; try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* 캐시일 뿐 */ } emit(); }
  }
  syncFromServer();
});
if (typeof document !== 'undefined') {
  // 다른 브라우저에서 바꾼 메모가 이 창으로 돌아올 때 따라오게 한다.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncFromServer(); });
  window.addEventListener('focus', syncFromServer);
}

export const getAnnotations = () => list;
// 화면에 보여 주는 메모는 최근 것이 위로 온다(메모 날짜 → 같으면 등록 시각 순). 저장 순서는 그대로 두고 보여 줄 때만 정렬한다.
let sortedFor = null; let sortedList = [];
const recentFirst = () => {
  if (sortedFor !== list) {
    sortedFor = list;
    sortedList = list.map((a, i) => [a, i]).sort(([x, i], [y, j]) => annoDate(y).localeCompare(annoDate(x)) || (y.createdAt || 0) - (x.createdAt || 0) || j - i).map(([a]) => a);
  }
  return sortedList;
};
export function useAnnotations() {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, recentFirst);
}

// Returns false when the browser storage quota rejects the write (big photos).
export function saveAnnotation(a) {
  if (!isAdmin()) return false; // 로그인한 관리자만(서버도 같은 이유로 거부한다)
  const prev = list;
  const i = list.findIndex((x) => x.id === a.id);
  list = i >= 0 ? list.map((x) => (x.id === a.id ? a : x)) : [...list, a];
  if (!persist()) { list = prev; return false; }
  emit();
  return true;
}
export function deleteAnnotation(id) {
  if (!isAdmin()) return;
  list = list.filter((x) => x.id !== id);
  persist();
  emit();
}
export function setAnnotationVisibility(id, visibility) {
  const a = list.find((x) => x.id === id);
  if (a) saveAnnotation({ ...a, visibility });
}

// 메모 날짜: 등록일(createdAt, 자동 기록·수정 불가)과 따로, 사용자가 정하는 날짜(date, YYYY-MM-DD)를 둔다.
// 화면에는 사용자가 정한 날짜를 보여 주고, 아직 없으면(예전 메모) 등록일로 대신한다.
const ymd = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const todayYmd = () => ymd(Date.now());
export const annoDate = (a) => (a && /^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : a && a.createdAt ? ymd(a.createdAt) : '');

export const newAnnotationId = () => 'an' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
export const blankAnnotation = (lng, lat, alt = 30, space, itemId) => ({
  id: newAnnotationId(), lng, lat, alt, space: space || undefined, itemId: itemId || undefined, title: '', desc: '', tags: [], urls: [], photos: [], panos: [], visibility: 'public', date: todayYmd(), createdAt: Date.now(), isNew: true,
});

// Downscale an image file to a JPEG data URL so a few attachments fit in localStorage.
export function readImageFile(file, maxEdge = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = reject;
    fr.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const k = Math.min(1, maxEdge / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
