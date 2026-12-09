import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import Icon from '../components/Icon';
import Logo from '../components/Logo';
import ConfirmDialog from '../components/ConfirmDialog';
import AdminButton from '../components/AdminButton';
import { onStoreError } from '../lib/serverStore';
import { saveItemStatus } from '../lib/itemStatus';
import { saveItemEdits } from '../lib/itemEdits';
import { MemoThumb } from '../components/AnnotationPanel';
import { useAnnotations, saveAnnotation, setAnnotationVisibility, deleteAnnotation, annotationType, ANNO_TYPES, useAdmin, DESC_MAX, annoDate } from '../lib/annotations';
import { CATS, CAT_MAP, ITEMS, PERIODS, PROJECTS, COLLECTIONS, MEMBERSHIP, PROJECT_LOC, itemCollections, DERIVATIONS, originIdsOf, derivedIdsOf, footprintRing } from '../data/explorerData';
import { buildMiniStyle } from '../lib/mapStyles';
import { thumbHtml, startTurntablesIn, wireGallery } from '../lib/popupHelpers';

// 데이터 관리: Project(생성·수정·삭제)과 데이터 아이템(등록·Project 연결·삭제)
// 관리. Explorer가 읽는 동일한 라이브 모듈 데이터(ITEMS / PROJECTS /
// COLLECTIONS / MEMBERSHIP)를 편집하므로 탐색 화면에 즉시 반영된다.

const collNames = () => PROJECTS.filter((p) => p !== '전체 프로젝트');

// 업로드 1단계에서 보여줄 유형별 안내 (확장자 · 업로드 단위).
const TYPE_HINTS = {
  pointcloud: { exts: 'LAS · LAZ · E57', unit: '스캔 1회분이 아이템 1개가 됩니다.' },
  model3d: { exts: 'OBJ · GLB · 3D Tiles(ZIP)', unit: '모델 1개가 아이템 1개가 됩니다. 3D Tiles는 ZIP으로 올립니다.' },
  ortho: { exts: 'GeoTIFF', unit: '정사영상 1장이 아이템 1개가 됩니다.' },
  image: { exts: 'JPG · PNG', unit: '함께 올린 사진은 촬영 1회분으로 묶여 아이템 1개가 됩니다.' },
  pano: { exts: 'JPG (등장방형)', unit: '한 지점의 컷 묶음이 아이템 1개가 됩니다.' },
  video: { exts: 'MP4 · MOV', unit: '영상 1편이 아이템 1개가 됩니다. 자막(SRT)은 함께 묶입니다.' },
  document: { exts: 'PDF · DOCX', unit: '문서 1부가 아이템 1개가 됩니다.' },
};

// 업로드 3단계 분석 파이프라인 — 사람이 읽는 말이 앞, 모듈 이름은 뒤.
const PIPE = [
  { id: 'bundle', label: '파일을 아이템으로 묶는 중' },
  { id: 'detect', label: '선택한 유형 확인 중' },
  { id: 'extract', label: '파일에서 메타데이터 읽는 중' },
  { id: 'inherit', label: '프로젝트 기본값 채우는 중' },
  { id: 'suggest', label: '연관 아이템 찾는 중' },
  { id: 'thumbnail', label: '미리보기 만드는 중' },
];

// 대량 데이터에서 아이템을 찾기 위한 간단한 검색 매처 (제목·공간·유형).
function itemMatches(it, q) {
  if (!q) return true;
  const k = q.trim().toLowerCase();
  if (!k) return true;
  return (
    it.title.toLowerCase().includes(k)
    || (it.space || '').toLowerCase().includes(k)
    || (CAT_MAP[it.cat]?.label || '').toLowerCase().includes(k)
  );
}

function makeCollDraft(name) {
  if (!name) return { orig: null, name: '', desc: '', members: Object.fromEntries(ITEMS.map((i) => [i.id, false])) };
  return {
    orig: name,
    name,
    desc: COLLECTIONS[name]?.desc || '',
    members: Object.fromEntries(ITEMS.map((i) => [i.id, itemCollections(i).includes(name)])),
  };
}

function makeItemDraft(id) {
  if (!id) {
    return { orig: null, title: '', desc: '', cat: 'image', fileName: null, fileSize: null, lng: null, lat: null, colls: Object.fromEntries(collNames().map((n) => [n, false])) };
  }
  const it = ITEMS.find((i) => i.id === id);
  return {
    orig: id,
    title: it.title,
    desc: it.desc || '',
    cat: it.cat,
    fileName: null,
    fileSize: null,
    lng: it.lng,
    lat: it.lat,
    colls: Object.fromEntries(collNames().map((n) => [n, itemCollections(it).includes(n)])),
  };
}

function fmtSize(bytes) {
  if (bytes == null) return null;
  if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + 'GB';
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + 'MB';
  return Math.max(1, Math.round(bytes / 1024)) + 'KB';
}

export default function DataManagement({ onNavigate, focus = null }) {
  const initial = collNames()[0] || null;
  const [tab, setTab] = useState('collections');
  const [selected, setSelected] = useState(initial);
  const [draft, setDraft] = useState(() => makeCollDraft(initial));
  const [itemSel, setItemSel] = useState(ITEMS[0]?.id || null);
  const [itemDraft, setItemDraft] = useState(() => makeItemDraft(ITEMS[0]?.id || null));
  const [toast, setToast] = useState(null);
  const [, setRev] = useState(0);
  const bump = () => setRev((r) => r + 1);

  const showToast = (msg) => {
    setToast(msg);
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => setToast(null), 2200);
  };
  useEffect(() => onStoreError((name, reason) => showToast(reason === 413 ? '저장 용량이 너무 커서 서버에 저장하지 못했습니다 · 사진 수를 줄여 주세요' : reason === 'offline' ? '서버에 연결하지 못했습니다 · 연결되면 자동으로 다시 저장합니다' : '서버에 저장하지 못했습니다')), []); // 서버에 저장하지 못했을 때 알린다

  // ── Project ──────────────────────────────────────────────
  const pick = (name) => { setSelected(name); setDraft(makeCollDraft(name)); setCollAdd(false); setCollItemQuery(''); };
  const startNew = () => { setSelected(null); setDraft(makeCollDraft(null)); setCollAdd(false); setCollItemQuery(''); };
  const memberCount = (name) => ITEMS.filter((i) => itemCollections(i).includes(name)).length;
  const draftCount = Object.values(draft.members).filter(Boolean).length;

  const saveColl = () => {
    const name = draft.name.trim();
    if (!name) { showToast('프로젝트 이름을 입력하세요'); return; }
    if (name !== draft.orig && PROJECTS.includes(name)) { showToast('같은 이름의 프로젝트가 이미 있습니다'); return; }
    if (draft.orig == null) {
      PROJECTS.push(name);
      COLLECTIONS[name] = { desc: draft.desc };
    } else {
      if (name !== draft.orig) {
        const i = PROJECTS.indexOf(draft.orig);
        if (i >= 0) PROJECTS[i] = name;
        COLLECTIONS[name] = COLLECTIONS[draft.orig] || {};
        delete COLLECTIONS[draft.orig];
      }
      COLLECTIONS[name] = { ...(COLLECTIONS[name] || {}), desc: draft.desc };
    }
    ITEMS.forEach((it) => {
      const cur = (MEMBERSHIP[it.id] || []).filter((n) => n !== draft.orig && n !== name);
      MEMBERSHIP[it.id] = draft.members[it.id] ? [...cur, name] : cur;
    });
    setSelected(name);
    setDraft(makeCollDraft(name));
    bump();
    showToast('저장되었습니다');
  };

  const deleteColl = () => {
    if (draft.orig == null) { pick(collNames()[0] || null); return; }
    ask(`"${draft.orig}" 프로젝트를 삭제할까요?`, () => doDeleteColl(), { detail: '담긴 아이템 자체는 삭제되지 않습니다.' });
  };

  const doDeleteColl = () => {
    const i = PROJECTS.indexOf(draft.orig);
    if (i >= 0) PROJECTS.splice(i, 1);
    delete COLLECTIONS[draft.orig];
    ITEMS.forEach((it) => { MEMBERSHIP[it.id] = (MEMBERSHIP[it.id] || []).filter((n) => n !== draft.orig); });
    const next = collNames()[0] || null;
    setSelected(next);
    setDraft(makeCollDraft(next));
    bump();
    showToast('프로젝트가 삭제되었습니다');
  };

  // ── 데이터 아이템 ────────────────────────────────────────
  const [linkAdd, setLinkAdd] = useState(null);
  const [itemEditMode, setItemEditMode] = useState(true);
  const [linkQuery, setLinkQuery] = useState('');
  const [collItemQuery, setCollItemQuery] = useState('');
  const [collAdd, setCollAdd] = useState(false);
  // Project의 담긴 아이템에서 상세로 건너왔을 때 돌아갈 Project 이름
  const [backToColl, setBackToColl] = useState(null);
  const [sideQuery, setSideQuery] = useState('');
  // 앱 안에서 그리는 확인 창 (브라우저 기본 confirm 대신)
  const [confirmState, setConfirmState] = useState(null);
  const ask = (message, onOk, extra = {}) => setConfirmState({ message, onOk, ...extra });
  const annotations = useAnnotations();
  const ANNOTATION_ADMIN = useAdmin();
  const [annoSel, setAnnoSel] = useState(null); // 메모 탭에서 오른쪽에 상세를 보이는 메모
  const [annoEdit, setAnnoEdit] = useState(null); // 수정 중인 메모 초안
  const ANNO_PAGE_SIZE = 10; // 메모 관리 목록은 한 쪽에 10건씩(작은 화면에서도 쪽 이동 버튼이 보이게)
  const [annoPage, setAnnoPage] = useState(1);
  const [annoOrder, setAnnoOrder] = useState('new'); // 'new' 최신순(기본) · 'old' 과거순
  const annoList = annoOrder === 'old' ? [...annotations].reverse() : annotations; // useAnnotations 는 최신순으로 준다
  const annoPages = Math.max(1, Math.ceil(annotations.length / ANNO_PAGE_SIZE));
  const annoPageNow = Math.min(annoPage, annoPages); // 메모를 지워 쪽 수가 줄어도 마지막 쪽으로 맞춘다
  const pickItem = (id) => {
    if (itemDraft.orig == null && upFiles.length > 0) {
      ask('업로드를 취소하시겠습니까?', () => { clearInterval(window.__samsUpTimer); doPickItem(id); }, { confirmLabel: '업로드 취소' });
      return;
    }
    doPickItem(id);
  };

  const doPickItem = (id) => {
    setItemSel(id); setItemDraft(makeItemDraft(id)); setLinkAdd(null); setLinkQuery('');
    setItemEditMode(true);
  };
  // Project의 담긴 아이템 → 그 아이템 편집기. Project draft 는 손대지 않아
  // 되돌아왔을 때 편집 중이던 제목·설명·담긴 목록이 그대로 남는다.
  const openItemFromCollection = (id) => {
    setBackToColl(draft.orig || draft.name.trim() || '프로젝트');
    setTab('items');
    pickItem(id);
  };

  const backToCollection = () => {
    setBackToColl(null);
    setTab('collections');
  };

  const startUpload = () => {
    setItemSel(null); setItemDraft(makeItemDraft(null)); setLinkAdd(null); setLinkQuery('');
    setBackToColl(null);
    setUpStep('type'); setUpFiles([]); setUpPct(0); setUpDone(0);
    clearInterval(window.__samsUpTimer);
  };

  // ── 업로드 플로우 (유형 → 파일 → 분석 → 검수) ─────────
  const [upStep, setUpStep] = useState('type');
  const [upFiles, setUpFiles] = useState([]);
  const [upPct, setUpPct] = useState(0);
  const [upDone, setUpDone] = useState(0);

  const onFiles = (fileList) => {
    const arr = Array.from(fileList || []);
    if (!arr.length) return;
    const files = arr.map((f) => ({ name: f.name, bytes: f.size, size: fmtSize(f.size) }));
    setUpFiles(files);
    if (!itemDraft.title.trim()) {
      setItemDraft((d) => ({ ...d, title: arr[0].name.replace(/\.[^.]+$/, '') }));
    }
  };
  const upTotalSize = () => fmtSize(upFiles.reduce((n, f) => n + (f.bytes || 0), 0));

  const startAnalyze = () => {
    setUpStep('run'); setUpPct(0); setUpDone(0);
    clearInterval(window.__samsUpTimer);
    let pct = 0; let done = 0; let phase = 0;
    const t = setInterval(() => {
      if (phase === 0) {
        pct = Math.min(100, pct + 4);
        setUpPct(pct);
        if (pct >= 100) phase = 1;
      } else if (done < PIPE.length) {
        done += 1;
        setUpDone(done);
      } else {
        clearInterval(t);
        setUpStep('review');
      }
    }, 90);
    window.__samsUpTimer = t;
  };
  const cancelAnalyze = () => { clearInterval(window.__samsUpTimer); setUpStep('input'); setUpPct(0); setUpDone(0); };

  // 업로드에서 나가는 명시적 통로 — 진행 중이면 pickItem의 가드가 확인을 받는다.
  const exitUpload = () => pickItem(ITEMS[0]?.id || null);

  const registerUpload = () => {
    const title = itemDraft.title.trim();
    if (!title) { showToast('아이템 제목을 입력하세요'); return; }
    const linked = collNames().filter((n) => itemDraft.colls[n]);
    const id = 'u' + Math.random().toString(36).slice(2, 8);
    ITEMS.push({
      id, space: '미지정', title, cat: itemDraft.cat,
      date: new Date().toISOString().slice(0, 10),
      size: upTotalSize(), extra: upFiles.length > 1 ? `${upFiles.length} files` : '', status: 'draft', epsg: '—',
      site: PROJECT_LOC.name, project: linked[0] || PROJECT_LOC.project,
      lng: null, lat: null, projectLng: PROJECT_LOC.lng, projectLat: PROJECT_LOC.lat,
      desc: itemDraft.desc || `${upFiles[0]?.name || ''} 업로드`,
    });
    MEMBERSHIP[id] = linked;
    pickItem(id);
    bump();
    showToast('아이템이 등록되었습니다');
  };

  // 아이템 간 파생 관계 연결 — 즉시 적용
  const linkItem = (id, otherId, kind) => {
    if (kind === 'origin') DERIVATIONS[id] = [...(DERIVATIONS[id] || []), otherId];
    else DERIVATIONS[otherId] = [...(DERIVATIONS[otherId] || []), id];
    setLinkAdd(null);
    setLinkQuery('');
    bump();
  };
  const unlinkItem = (id, otherId, kind) => {
    if (kind === 'origin') DERIVATIONS[id] = (DERIVATIONS[id] || []).filter((x) => x !== otherId);
    else DERIVATIONS[otherId] = (DERIVATIONS[otherId] || []).filter((x) => x !== id);
    bump();
  };

  const onFile = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    setItemDraft((d) => ({ ...d, fileName: f.name, fileSize: fmtSize(f.size), title: d.title || f.name.replace(/\.[^.]+$/, '') }));
  };

  const saveItem = () => {
    const title = itemDraft.title.trim();
    if (!title) { showToast('아이템 제목을 입력하세요'); return; }
    const linked = collNames().filter((n) => itemDraft.colls[n]);
    if (itemDraft.orig == null) {
      if (!itemDraft.fileName) { showToast('업로드할 파일을 선택하세요'); return; }
      const id = 'u' + Math.random().toString(36).slice(2, 8);
      ITEMS.push({
        id, space: '미지정', title, cat: itemDraft.cat,
        date: new Date().toISOString().slice(0, 10),
        size: itemDraft.fileSize || '—', extra: '', status: 'draft', epsg: '—',
        site: PROJECT_LOC.name, project: linked[0] || PROJECT_LOC.project,
        lng: null, lat: null, projectLng: PROJECT_LOC.lng, projectLat: PROJECT_LOC.lat,
        desc: itemDraft.desc || `${itemDraft.fileName} 업로드`,
      });
      MEMBERSHIP[id] = linked;
      pickItem(id);
      showToast('아이템이 등록되었습니다');
    } else {
      const it = ITEMS.find((i) => i.id === itemDraft.orig);
      it.title = title;
      it.desc = itemDraft.desc;
      it.lng = itemDraft.lng;
      it.lat = itemDraft.lat;
      saveItemEdits(it);
      setItemDraft(makeItemDraft(it.id));
      setItemEditMode(true);
      showToast('저장되었습니다');
    }
    bump();
  };

  const deleteItem = () => {
    if (itemDraft.orig == null) { pickItem(ITEMS[0]?.id || null); return; }
    const it = ITEMS.find((i) => i.id === itemDraft.orig);
    ask(`"${it.title}" 아이템을 삭제할까요?`, () => doDeleteItem(it));
  };

  const doDeleteItem = (it) => {
    const idx = ITEMS.findIndex((i) => i.id === it.id);
    if (idx >= 0) ITEMS.splice(idx, 1);
    delete MEMBERSHIP[it.id];
    const next = ITEMS[0]?.id || null;
    pickItem(next);
    bump();
    showToast('아이템이 삭제되었습니다');
  };

  // ── 썸네일 & 미니맵 (아이템 편집기) ──────────────────────
  const thumbElRef = useRef(null);
  const miniElRef = useRef(null);
  const miniMapRef = useRef(null);
  const [miniReady, setMiniReady] = useState(false);
  const [locPick, setLocPick] = useState(false);
  const locPickRef = useRef(false);
  locPickRef.current = locPick;

  const editingItem = itemDraft.orig != null ? ITEMS.find((i) => i.id === itemDraft.orig) : null;
  const showItemEditor = tab === 'items' && editingItem;

  // 지도 팝업과 같은 썸네일을 그대로 쓴다 — 유형별 미리보기가 이미 다 들어있다.
  useEffect(() => {
    const el = thumbElRef.current;
    if (!el || !editingItem) return undefined;
    el.innerHTML = thumbHtml(editingItem, CAT_MAP, true, 150);
    wireGallery(el, editingItem);
    const stop = startTurntablesIn(el);
    return () => { stop(); el.innerHTML = ''; };
  }, [showItemEditor, itemDraft.orig]);

  // 미니맵 — 편집기가 떠 있는 동안만 살려 둔다.
  useEffect(() => {
    if (!showItemEditor) {
      if (miniMapRef.current) { miniMapRef.current.remove(); miniMapRef.current = null; setMiniReady(false); }
      return undefined;
    }
    if (miniMapRef.current || !miniElRef.current) return undefined;
    const map = new maplibregl.Map({
      container: miniElRef.current,
      style: buildMiniStyle(),
      center: [PROJECT_LOC.lng, PROJECT_LOC.lat],
      zoom: 15,
      attributionControl: { compact: true },
    });
    miniMapRef.current = map;
    map.on('error', () => {});
    map.on('load', () => {
      map.addSource('mini-fp', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'mini-fp-fill', type: 'fill', source: 'mini-fp', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.12 } });
      map.addLayer({ id: 'mini-fp-line', type: 'line', source: 'mini-fp', paint: { 'line-color': ['get', 'color'], 'line-width': 1.5, 'line-dasharray': [2, 2] } });
      map.addSource('mini-pt', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'mini-pt', type: 'circle', source: 'mini-pt', paint: { 'circle-color': ['get', 'color'], 'circle-radius': 8, 'circle-stroke-width': 2.5, 'circle-stroke-color': '#fff' } });
      setMiniReady(true);
    });
    // 위치 지정 모드에서만 클릭이 좌표를 바꾼다.
    map.on('click', (e) => {
      if (!locPickRef.current) return;
      setItemDraft((d) => ({ ...d, lng: +e.lngLat.lng.toFixed(6), lat: +e.lngLat.lat.toFixed(6) }));
      setLocPick(false);
    });
    return undefined;
  }, [showItemEditor, itemDraft.orig]);

  useEffect(() => () => { if (miniMapRef.current) { miniMapRef.current.remove(); miniMapRef.current = null; } }, []);

  // 좌표/유형이 바뀌면 마커와 커버리지 영역을 다시 그린다.
  useEffect(() => {
    const map = miniMapRef.current;
    if (!map || !miniReady || !editingItem) return;
    const color = CAT_MAP[itemDraft.cat]?.color || '#1677ff';
    const has = itemDraft.lat != null && itemDraft.lng != null;
    const pt = has ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [itemDraft.lng, itemDraft.lat] }, properties: { color } }] : [];
    const ring = has ? footprintRing({ ...editingItem, lng: itemDraft.lng, lat: itemDraft.lat }) : null;
    const fp = ring ? [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { color } }] : [];
    try {
      map.getSource('mini-pt').setData({ type: 'FeatureCollection', features: pt });
      map.getSource('mini-fp').setData({ type: 'FeatureCollection', features: fp });
    } catch { /* noop */ }
    map.easeTo({ center: has ? [itemDraft.lng, itemDraft.lat] : [PROJECT_LOC.lng, PROJECT_LOC.lat], zoom: has ? 17 : 14.5, duration: 500 });
  }, [miniReady, itemDraft.orig, itemDraft.lng, itemDraft.lat, itemDraft.cat]);

  useEffect(() => {
    const map = miniMapRef.current;
    if (map) map.getCanvas().style.cursor = locPick ? 'crosshair' : '';
  }, [locPick, miniReady]);

  useEffect(() => { setLocPick(false); }, [itemDraft.orig]);

  // 탐색 화면 드로어의 "데이터관리"로 건너온 요청 — 아이템 탭으로 옮기고
  // 그 아이템의 편집기를 연다.
  const focusAtRef = useRef(0);
  useEffect(() => {
    if (!focus || !focus.focusItem || focus.at === focusAtRef.current) return;
    focusAtRef.current = focus.at;
    if (!ITEMS.some((i) => i.id === focus.focusItem)) return;
    setBackToColl(null);
    setTab('items');
    pickItem(focus.focusItem);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // ── 공용 스타일 ─────────────────────────────────────────
  const label = { fontSize: 11, fontWeight: 700, color: 'var(--ant-text-secondary)', marginBottom: 8 };
  const field = { width: '100%', borderRadius: 8, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', fontSize: 13, fontFamily: 'inherit', outline: 'none', color: 'var(--ant-text)' };
  const primaryBtn = { height: 36, padding: '0 24px', borderRadius: 8, border: 'none', background: 'var(--ant-primary)', color: '#fff', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' };
  const ghostBtn = { height: 36, padding: '0 24px', borderRadius: 8, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text)', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' };
  const dangerBtn = { height: 36, padding: '0 24px', borderRadius: 8, border: '1px solid var(--ant-error, #ff4d4f)', background: 'var(--ant-bg)', color: 'var(--ant-error, #ff4d4f)', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' };

  // 아이템 목록을 시기(성수 클러스터 1~4차)별로 묶는다. 날짜가 없어 시기를 정할 수 없는 자료는 '시기 미정'에 모아 둔다(관리 대상이라 숨기지 않는다).
  const itemGroups = () => {
    const mine = ITEMS.filter((it) => itemMatches(it, sideQuery));
    const searching = !!sideQuery.trim();
    const groups = [...PERIODS].sort((x, y) => y.start.localeCompare(x.start)).map((per) => ({
      key: per.name, label: per.name, meta: `${per.start.slice(0, 7).replace('-', '.')} ~ ${per.end.slice(0, 7).replace('-', '.')}`,
      items: mine.filter((it) => it.period === per.name).sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    }));
    const none = mine.filter((it) => !it.period);
    if (none.length) groups.push({ key: '__none', label: '시기 미정', meta: '', items: none });
    return searching ? groups.filter((g) => g.items.length) : groups;
  };
  const statusChip = (st) => (
    <span style={{ flex: 'none', fontSize: 9.5, fontWeight: 600, padding: '0 6px', borderRadius: 20, lineHeight: '16px', color: st === 'published' ? 'var(--ant-success)' : 'var(--ant-warning)', background: st === 'published' ? 'var(--ant-success-bg)' : 'var(--ant-warning-bg)', border: `1px solid ${st === 'published' ? 'var(--ant-success-border)' : 'var(--ant-warning-border)'}` }}>
      {st === 'published' ? 'Pub' : 'Draft'}
    </span>
  );

  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', background: 'var(--ant-bg-layout)', color: 'var(--ant-text)', overflow: 'hidden', fontFamily: 'var(--ant-font-sans)' }}>
      {/* Header */}
      <header style={{ height: 56, flex: 'none', display: 'flex', alignItems: 'center', gap: 44, padding: '0 20px', background: 'var(--ant-bg)', borderBottom: '1px solid var(--ant-border-secondary)', zIndex: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', flex: 'none' }}>
          <Logo onClick={() => onNavigate('explorer', { reset: true })} />
        </div>
        <nav style={{ display: 'flex', alignItems: 'center', gap: 4, height: '100%', flex: 'none' }}>
          <div onClick={() => onNavigate('explorer')} style={{ display: 'flex', alignItems: 'center', padding: '8px 16px', borderRadius: 8, fontSize: 14, fontWeight: 600, color: 'var(--ant-text-secondary)', cursor: 'pointer' }}>데이터 탐색</div>
          <div style={{ display: 'flex', alignItems: 'center', padding: '8px 16px', borderRadius: 8, fontSize: 14, fontWeight: 600, color: 'var(--ant-text-heading)', background: '#ECEEFC' }}>데이터 관리</div>
        </nav>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 16 }}>
          <AdminButton />
        </div>
      </header>

      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* 좌측: 탭 + 목록 */}
        <aside style={{ width: 300, flex: 'none', background: 'var(--ant-bg)', borderRight: '1px solid var(--ant-border-secondary)', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: '12px 16px 0' }}>
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <span style={{ position: 'absolute', left: 8, display: 'flex', color: 'var(--ant-text-tertiary)', pointerEvents: 'none' }}>
                <Icon name="IconSearchOutlined" size={14} />
              </span>
              <input value={sideQuery} onChange={(e) => setSideQuery(e.target.value)} placeholder="프로젝트 · 아이템 검색"
                style={{ width: '100%', height: 32, padding: '0 28px', borderRadius: 8, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', fontSize: 12, fontFamily: 'inherit', outline: 'none', color: 'var(--ant-text)' }} />
              {!!sideQuery && (
                <span onClick={() => setSideQuery('')} style={{ position: 'absolute', right: 8, color: 'var(--ant-text-tertiary)', display: 'flex', cursor: 'pointer' }}>
                  <Icon name="IconCloseCircleOutlined" size={14} />
                </span>
              )}
            </div>
          </div>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--ant-border-secondary)', display: 'flex', gap: 8 }}>
            {[['collections', `프로젝트 ${collNames().length}`], ['items', `아이템 ${ITEMS.length}`], ['annotations', `메모 ${annotations.length}`]].map(([key, lbl]) => {
              const on = tab === key;
              return (
                <button key={key} onClick={() => { setTab(key); if (key === 'annotations') { setAnnoSel(null); setAnnoEdit(null); } }} style={{ flex: 1, height: 32, borderRadius: 8, border: 'none', background: on ? '#ECEEFC' : 'transparent', color: on ? 'var(--ant-text-heading)' : 'var(--ant-text-secondary)', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                  {lbl}
                </button>
              );
            })}
          </div>

          {tab === 'annotations' && (() => {
            // 메모가 어느 데이터에 들어 있는지: 데이터(아이템)별로 묶어 보여 준다.
            const byItem = new Map();
            annoList.forEach((a) => { const k = a.scope === 'period' ? `period:${a.period}` : a.scope === 'site' ? `site:${a.space}` : ITEMS.some((x) => x.id === a.itemId) ? a.itemId : '__none'; if (!byItem.has(k)) byItem.set(k, []); byItem.get(k).push(a); });
            const groups = [...byItem.entries()].map(([k, list]) => ({ k, it: ITEMS.find((x) => x.id === k) || null, site: k.startsWith('site:') ? k.slice(5) : null, period: k.startsWith('period:') ? k.slice(7) : null, list }));
            return (
              <div style={{ flex: 1, overflowY: 'auto', padding: '8px 8px 12px' }}>
                {groups.length === 0 && <div style={{ padding: '24px 12px', fontSize: 12.5, color: 'var(--ant-text-tertiary)' }}>등록된 메모가 없습니다.</div>}
                {groups.map(({ k, it, site, period, list }) => {
                  const c = it ? CAT_MAP[it.cat] : null;
                  return (
                    <div key={k} style={{ marginBottom: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px' }}>
                        <div style={{ width: 28, height: 28, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: c ? c.color : site || period ? '#2f6bff' : '#bfbfbf' }}>
                          {c ? <Icon name={c.icon} size={14} /> : site ? <Icon name="IconEnvironmentOutlined" size={14} /> : period ? <Icon name="IconCalendarOutlined" size={14} /> : null}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it ? it.title : site || period || '자료 미지정'}</div>
                          <div style={{ marginTop: 2, fontSize: 11, color: 'var(--ant-text-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it ? [it.space, c.label, it.date].filter(Boolean).join(' · ') : site ? '사이트 메모' : period ? '시기 메모' : '연결된 데이터가 없는 메모'}</div>
                        </div>
                        <span style={{ flex: 'none', fontSize: 11, fontWeight: 600, color: 'var(--ant-primary)' }}>{list.length}건</span>
                      </div>
                      {list.map((a) => {
                        const t = ANNO_TYPES[annotationType(a)];
                        return (
                          <div key={a.id} onClick={() => { setAnnoSel(annoSel === a.id ? null : a.id); setAnnoEdit(null); }} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 12px 0 48px', padding: '6px 8px', borderRadius: 8, cursor: 'pointer', background: annoSel === a.id ? '#ECEEFC' : 'var(--ant-fill-quaternary)', marginBottom: 4 }}>
                            <span style={{ flex: 'none', width: 8, height: 8, borderRadius: '50%', background: t.color }} />
                            <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</span><MemoThumb a={a} />
                            <span style={{ flex: 'none', fontSize: 11, color: 'var(--ant-text-tertiary)' }}>{annoDate(a)}</span>
                            <span style={{ flex: 'none', fontSize: 11, color: 'var(--ant-text-tertiary)' }}>{a.visibility === 'public' ? '공개' : '비공개'}</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            );
          })()}
          {tab === 'collections' && (
            <>
              <div style={{ padding: '12px 16px', display: 'flex', justifyContent: 'flex-end' }}>
                <button onClick={startNew} style={{ height: 28, padding: '0 12px', borderRadius: 14, border: '1px solid var(--ant-primary)', background: 'var(--ant-bg)', color: 'var(--ant-primary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                  + 새 프로젝트
                </button>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', padding: '0 8px 8px' }}>
                {collNames().filter((name) => {
                  const k = sideQuery.trim().toLowerCase();
                  return !k || name.toLowerCase().includes(k) || (COLLECTIONS[name]?.desc || '').toLowerCase().includes(k);
                }).map((name) => {
                  const on = selected === name && draft.orig != null;
                  return (
                    <div key={name} onClick={() => pick(name)} style={{ padding: '12px', borderRadius: 8, cursor: 'pointer', background: on ? '#ECEEFC' : 'transparent', marginBottom: 4 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
                      <div style={{ marginTop: 4, fontSize: 11.5, color: 'var(--ant-text-tertiary)' }}>아이템 {memberCount(name)}건</div>
                    </div>
                  );
                })}
                {draft.orig == null && (
                  <div style={{ padding: '12px', borderRadius: 8, background: '#ECEEFC' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ant-primary)' }}>{draft.name.trim() || '새 프로젝트'}</div>
                    <div style={{ marginTop: 4, fontSize: 11.5, color: 'var(--ant-text-tertiary)' }}>작성 중 · 아이템 {draftCount}건</div>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'items' && (
            <>
              {/* 업로드는 SAMS(관리 제품)에서 한다 — 여기서는 올리는 입구를 두지 않는다. */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '0 8px 8px' }}>
                {itemGroups().map((g) => (
                  <div key={g.key} style={{ marginBottom: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '12px 12px 4px' }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ant-primary)' }}>{g.label}</span>
                      {g.meta && <span style={{ fontSize: 11, color: 'var(--ant-text-quaternary)' }}>{g.meta}</span>}
                      <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--ant-text-tertiary)' }}>{g.items.length}건</span>
                    </div>
                    {g.items.map((it) => {
                  const c = CAT_MAP[it.cat];
                  const on = itemSel === it.id && itemDraft.orig != null;
                  return (
                    <div key={it.id} onClick={() => { setBackToColl(null); pickItem(it.id); }} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 8, cursor: 'pointer', background: on ? '#ECEEFC' : 'transparent', marginBottom: 4 }}>
                      <div style={{ width: 28, height: 28, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: c.color }}>
                        <Icon name={c.icon} size={14} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title}</span>
                          {statusChip(it.status)}
                          {annotations.some((a) => a.itemId === it.id) && (
                            <span title="이 데이터에 들어간 메모" style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 600, color: 'var(--ant-primary)' }}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16v12H9l-5 4z" /><path d="M8 9h8M8 12.5h5" /></svg>{annotations.filter((a) => a.itemId === it.id).length}
                            </span>
                          )}
                        </div>
                        <div style={{ marginTop: 2, fontSize: 11, color: 'var(--ant-text-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {c.label} · {it.date}{it.size ? ` · ${it.size}` : ''}
                        </div>
                      </div>
                    </div>
                  );
                })}
                  </div>
                ))}
                {itemDraft.orig == null && (
                  <div style={{ padding: '12px', borderRadius: 8, background: '#ECEEFC' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ant-primary)' }}>{itemDraft.title.trim() || '새 아이템 등록'}</div>
                    <div style={{ marginTop: 4, fontSize: 11.5, color: 'var(--ant-text-tertiary)' }}>작성 중{itemDraft.fileName ? ` · ${itemDraft.fileName}` : ''}</div>
                  </div>
                )}
              </div>
            </>
          )}
        </aside>

        {/* 우측: 편집기 */}
        <div style={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
          {tab === 'annotations' && annotations.some((x) => x.id === annoSel) && (() => {
            const a = annotations.find((x) => x.id === annoSel);
            const t = ANNO_TYPES[annotationType(a)];
            const it = ITEMS.find((x) => x.id === a.itemId);
            const ed = annoEdit && annoEdit.id === a.id ? annoEdit : null;
            const act = { height: 32, padding: '0 16px', borderRadius: 8, fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' };
            const setE = (patchObj) => setAnnoEdit((d) => ({ ...d, ...patchObj }));
            const saveEdit = () => {
              if (!ed.title.trim()) { showToast('제목을 입력하세요'); return; }
              const rec = { ...a, title: ed.title.trim(), date: /^\d{4}-\d{2}-\d{2}$/.test(ed.date || '') ? ed.date : annoDate(a), desc: ed.desc, tags: ed.tagText.split(/\s+/).filter(Boolean).map((x) => (x.startsWith('#') ? x : '#' + x)).slice(0, 5), urls: ed.urls.map((u) => u.trim()).filter(Boolean), photos: ed.photos, panos: ed.panos };
              if (!saveAnnotation(rec)) { showToast('저장 공간이 부족합니다'); return; }
              setAnnoEdit(null); showToast('메모를 수정했습니다');
            };
            return (
              <div style={{ maxWidth: 720, margin: '0 auto', padding: '24px 24px 40px' }}>
                {/* 목록으로: 보던 메모가 있는 쪽의 전체 목록으로 돌아간다 */}
                <button onClick={() => { setAnnoPage(Math.floor(Math.max(0, annoList.findIndex((x) => x.id === a.id)) / ANNO_PAGE_SIZE) + 1); setAnnoSel(null); setAnnoEdit(null); }}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 32, padding: '0 12px 0 8px', marginBottom: 16, borderRadius: 8, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text)', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                  <span aria-hidden="true" style={{ fontSize: 16, lineHeight: 1 }}>‹</span>목록
                </button>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 16, borderBottom: '1px solid var(--ant-border-secondary)' }}>
                  <span style={{ flex: 'none', fontSize: 12, fontWeight: 700, color: '#fff', background: t.color, borderRadius: 999, padding: '3px 12px' }}>{t.label}</span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.title}</span><MemoThumb a={a} size={28} />
                  {ANNOTATION_ADMIN && !ed && (
                    <>
                      <button onClick={() => setAnnoEdit({ id: a.id, title: a.title, date: annoDate(a), desc: a.desc || '', tagText: (a.tags || []).join(' '), urls: a.urls && a.urls.length ? [...a.urls] : [''], photos: [...(a.photos || [])], panos: [...(a.panos || [])] })}
                        style={{ ...act, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text)' }}>수정</button>
                      <button onClick={() => ask(`"${a.title}" 메모를 삭제할까요?`, () => { deleteAnnotation(a.id); setAnnoSel(null); showToast('메모를 삭제했습니다'); })}
                        style={{ ...act, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-error)' }}>삭제</button>
                    </>
                  )}
                  {ed && (
                    <>
                      <button onClick={() => setAnnoEdit(null)} style={{ ...act, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text)' }}>취소</button>
                      <button onClick={saveEdit} style={{ ...act, border: 'none', background: 'var(--ant-primary)', color: '#fff' }}>저장</button>
                    </>
                  )}
                </div>

                {ANNOTATION_ADMIN && (
                  <div style={{ marginTop: 20 }}>
                    <div style={label}>메모 공개 여부</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ display: 'inline-flex', height: 32, padding: 2, borderRadius: 16, boxSizing: 'border-box', background: 'var(--ant-fill-quaternary)', border: '1px solid var(--ant-border-secondary)' }}>
                        {[['public', '공개'], ['private', '비공개']].map(([val, lbl]) => {
                          const on = (a.visibility === 'public') === (val === 'public');
                          return (
                            <button key={val} onClick={() => { if (!on) { setAnnotationVisibility(a.id, val); showToast(val === 'public' ? '공개로 바꿨습니다' : '비공개로 바꿨습니다'); } }}
                              style={{ height: 26, padding: '0 16px', border: on ? '1px solid var(--ant-border)' : '1px solid transparent', borderRadius: 13, boxSizing: 'border-box', background: on ? 'var(--ant-bg)' : 'transparent', boxShadow: on ? '0 1px 2px rgba(0,0,0,0.06)' : 'none', color: on ? (val === 'public' ? 'var(--ant-primary)' : 'var(--ant-text)') : 'var(--ant-text-tertiary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                              {lbl}
                            </button>
                          );
                        })}
                      </div>
                      <span style={{ fontSize: 11.5, color: 'var(--ant-text-tertiary)' }}>비공개 메모는 관리자에게만 보입니다.</span>
                    </div>
                  </div>
                )}

                <div style={{ ...label, marginTop: 20 }}>들어간 데이터</div>
                <div style={{ fontSize: 13 }}>{it ? `${it.title} · ${[it.space, CAT_MAP[it.cat].label, it.date].filter(Boolean).join(' · ')}` : a.scope === 'period' ? `시기 · ${a.period}` : a.scope === 'site' ? `사이트 · ${a.space}` : '연결된 데이터 없음'}</div>

                <div style={{ ...label, marginTop: 20 }}>제목</div>
                {ed ? <input value={ed.title} maxLength={40} onChange={(e) => setE({ title: e.target.value })} style={{ ...field, height: 36, padding: '0 12px' }} /> : <div style={{ fontSize: 13 }}>{a.title}</div>}

                <div style={{ ...label, marginTop: 20 }}>날짜</div>
                {ed ? <input type="date" value={ed.date || ''} max="9999-12-31" onChange={(e) => setE({ date: e.target.value })} aria-label="메모 날짜" style={{ ...field, height: 36, padding: '0 12px', width: 200 }} />
                  : <div style={{ fontSize: 13 }}>{annoDate(a) || <span style={{ color: 'var(--ant-text-quaternary)' }}>날짜 없음</span>}</div>}

                <div style={{ ...label, marginTop: 20 }}>설명</div>
                {ed ? <textarea value={ed.desc} onChange={(e) => setE({ desc: e.target.value.slice(0, DESC_MAX) })} style={{ ...field, height: 96, padding: 12, resize: 'none', lineHeight: 1.5 }} />
                  : <div style={{ fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', color: a.desc ? 'var(--ant-text)' : 'var(--ant-text-quaternary)' }}>{a.desc || '설명 없음'}</div>}

                <div style={{ ...label, marginTop: 20 }}>태그</div>
                {ed ? <input value={ed.tagText} onChange={(e) => setE({ tagText: e.target.value })} placeholder="#태그 (최대 5개)" style={{ ...field, height: 36, padding: '0 12px' }} />
                  : <div style={{ fontSize: 13, fontWeight: 600 }}>{a.tags && a.tags.length ? a.tags.join(' ') : <span style={{ fontWeight: 400, color: 'var(--ant-text-quaternary)' }}>태그 없음</span>}</div>}

                <div style={{ ...label, marginTop: 20 }}>URL</div>
                {ed ? ed.urls.map((u, i) => (
                  <input key={i} value={u} onChange={(e) => setE({ urls: ed.urls.map((x, j) => (j === i ? e.target.value : x)) })} placeholder="https://" style={{ ...field, height: 36, padding: '0 12px', marginBottom: 8 }} />
                )) : (a.urls && a.urls.length ? a.urls.map((u) => <div key={u}><a href={u} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, color: 'var(--ant-primary)', wordBreak: 'break-all' }}>{u}</a></div>) : <div style={{ fontSize: 13, color: 'var(--ant-text-quaternary)' }}>URL 없음</div>)}

                {(() => {
                  // 수정 중에는 초안의 이미지 목록을 보여 주고, 각 이미지의 ✕로 지울 수 있다(저장해야 반영).
                  const imgs = [...(ed ? ed.photos : a.photos || []).map((src, i) => ({ src, kind: 'photos', i })), ...(ed ? ed.panos : a.panos || []).map((src, i) => ({ src, kind: 'panos', i }))];
                  if (!imgs.length) return null;
                  return (
                    <>
                      <div style={{ ...label, marginTop: 20 }}>첨부 이미지 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· {imgs.length}장</span></div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {imgs.map((m) => (
                          <div key={m.kind + m.i} style={{ position: 'relative', width: 120, height: 120 }}>
                            <img src={m.src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8, border: '1px solid var(--ant-border-secondary)', display: 'block' }} />
                            {ed && (
                              <button onClick={() => setE({ [m.kind]: ed[m.kind].filter((_, j) => j !== m.i) })} aria-label="이미지 삭제" title="이미지 삭제"
                                style={{ position: 'absolute', top: 4, right: 4, width: 24, height: 24, borderRadius: '50%', border: 'none', background: 'rgba(38,38,38,0.8)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
                                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 2l8 8M10 2L2 10" /></svg>
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  );
                })()}

                <div style={{ ...label, marginTop: 20 }}>등록 정보</div>
                <div style={{ fontSize: 12.5, color: 'var(--ant-text-secondary)', lineHeight: 1.7 }}>
                  {a.createdAt ? `등록 ${new Date(a.createdAt).toLocaleDateString('ko-KR')}` : ''}
                  {a.lat != null ? ` · 고도 ${a.alt} m · ${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}` : a.scope === 'site' ? ' · 위치: 사이트 중심' : a.scope === 'period' ? ' · 위치 없음(시기에 붙는 메모)' : ' · 위치 없음(3D 위치 지정 없이 작성)'}
                </div>
              </div>
            );
          })()}
          {tab === 'annotations' && !annotations.some((x) => x.id === annoSel) && (
            <div style={{ maxWidth: 960, margin: '0 auto', padding: '24px 24px 40px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 4 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>메모 관리</div>
                <div role="group" aria-label="정렬" style={{ display: 'inline-flex', height: 32, padding: 2, borderRadius: 16, boxSizing: 'border-box', background: 'var(--ant-fill-quaternary)', border: '1px solid var(--ant-border-secondary)' }}>
                  {[['new', '최신순'], ['old', '과거순']].map(([val, lbl]) => {
                    const on = annoOrder === val;
                    return (
                      <button key={val} onClick={() => { if (!on) { setAnnoOrder(val); setAnnoPage(1); } }} aria-pressed={on}
                        style={{ height: 26, padding: '0 12px', borderRadius: 13, border: 'none', background: on ? 'var(--ant-bg)' : 'transparent', boxShadow: on ? '0 1px 2px rgba(0,0,0,0.12)' : 'none', color: on ? 'var(--ant-text-heading)' : 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: on ? 'default' : 'pointer' }}>
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ant-text-tertiary)', marginBottom: 16 }}>비공개 메모는 관리자에게만 보입니다. · 전체 {annotations.length}건{annotations.length > ANNO_PAGE_SIZE ? ` · ${annoPageNow} / ${annoPages}쪽` : ''}</div>
              {annotations.length === 0 ? (
                <div style={{ padding: '48px 0', textAlign: 'center', fontSize: 13, color: 'var(--ant-text-tertiary)' }}>등록된 메모가 없습니다.</div>
              ) : (
                <div style={{ border: '1px solid var(--ant-border-secondary)', borderRadius: 12, overflow: 'hidden' }}>
                  {annoList.slice((annoPageNow - 1) * ANNO_PAGE_SIZE, annoPageNow * ANNO_PAGE_SIZE).map((a, i) => {
                    const t = ANNO_TYPES[annotationType(a)];
                    return (
                      <div key={a.id} onClick={() => { setAnnoSel(a.id); setAnnoEdit(null); }} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', cursor: 'pointer', borderTop: i ? '1px solid var(--ant-border-secondary)' : 'none' }}>
                        <span style={{ flex: 'none', width: 64, textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#fff', background: t.color, borderRadius: 999, padding: '3px 0' }}>{t.label}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}><span style={{ minWidth: 0, fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.title}</span><MemoThumb a={a} size={24} /></div>
                          <div style={{ marginTop: 2, fontSize: 11.5, color: 'var(--ant-text-tertiary)' }}>
                            {annoDate(a) ? `${annoDate(a)} · ` : ''}{a.space ? `${a.space} · ` : ''}{a.scope === 'site' ? '사이트 메모 · ' : a.scope === 'period' ? '시기 메모 · ' : ''}{(() => { const it = ITEMS.find((x) => x.id === a.itemId); return it ? `${it.title} · ` : ''; })()}{a.lat != null ? `고도 ${a.alt} m · ${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}` : '위치 없음'}{a.photos.length ? ` · 사진 ${a.photos.length}` : ''}{a.panos.length ? ` · 파노라마 ${a.panos.length}` : ''}
                          </div>
                        </div>
                        {ANNOTATION_ADMIN && (
                          <>
                            <button
                              onClick={(e) => { e.stopPropagation(); setAnnotationVisibility(a.id, a.visibility === 'public' ? 'private' : 'public'); }}
                              title="누르면 공개 여부가 바뀝니다"
                              style={{ flex: 'none', height: 30, padding: '0 12px', borderRadius: 15, border: `1px solid ${a.visibility === 'public' ? '#1677ff' : 'var(--ant-border)'}`, background: a.visibility === 'public' ? '#e6f4ff' : 'var(--ant-bg)', color: a.visibility === 'public' ? '#1677ff' : 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}
                            >
                              {a.visibility === 'public' ? '공개' : '비공개'}
                            </button>
                            <button
                              onClick={(e) => { e.stopPropagation(); ask(`"${a.title}" 메모를 삭제할까요?`, () => { deleteAnnotation(a.id); showToast('메모를 삭제했습니다'); }); }}
                              style={{ flex: 'none', height: 30, padding: '0 12px', borderRadius: 8, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-error)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}
                            >
                              삭제
                            </button>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {annotations.length > ANNO_PAGE_SIZE && (() => {
                const nums = [];
                for (let n = 1; n <= annoPages; n += 1) if (n === 1 || n === annoPages || Math.abs(n - annoPageNow) <= 2) nums.push(n);
                const btn = (on, dis) => ({ minWidth: 32, height: 32, padding: '0 8px', borderRadius: 8, border: `1px solid ${on ? 'var(--ant-primary)' : 'var(--ant-border)'}`, background: on ? 'var(--ant-primary-bg)' : 'var(--ant-bg)', color: on ? 'var(--ant-primary)' : 'var(--ant-text)', fontSize: 12, fontWeight: on ? 700 : 500, fontFamily: 'inherit', cursor: dis ? 'default' : 'pointer', opacity: dis ? 0.4 : 1 });
                return (
                  <nav aria-label="메모 쪽 이동" style={{ marginTop: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 4 }}>
                    <button onClick={() => setAnnoPage(annoPageNow - 1)} disabled={annoPageNow === 1} aria-label="이전 쪽" style={btn(false, annoPageNow === 1)}>‹</button>
                    {nums.map((n, k) => (
                      <span key={n} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        {k > 0 && n - nums[k - 1] > 1 && <span style={{ color: 'var(--ant-text-tertiary)', fontSize: 12 }}>…</span>}
                        <button onClick={() => setAnnoPage(n)} aria-current={n === annoPageNow ? 'page' : undefined} style={btn(n === annoPageNow, false)}>{n}</button>
                      </span>
                    ))}
                    <button onClick={() => setAnnoPage(annoPageNow + 1)} disabled={annoPageNow === annoPages} aria-label="다음 쪽" style={btn(false, annoPageNow === annoPages)}>›</button>
                  </nav>
                );
              })()}
            </div>
          )}

          {tab === 'collections' && (
            <div style={{ maxWidth: 720, margin: '0 auto', padding: '24px 24px 40px' }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>{draft.orig == null ? '새 프로젝트 만들기' : draft.orig}</div>

              <div style={label}>제목</div>
              <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="프로젝트 이름"
                style={{ ...field, height: 36, padding: '0 12px' }} />

              <div style={{ ...label, marginTop: 20 }}>설명</div>
              <textarea value={draft.desc} onChange={(e) => setDraft({ ...draft, desc: e.target.value })} placeholder="프로젝트 설명" rows={3}
                style={{ ...field, padding: '8px 12px', resize: 'vertical', lineHeight: 1.6 }} />

              <div style={{ ...label, marginTop: 20 }}>담긴 아이템 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· {draftCount}건</span></div>
              {(() => {
                const members = ITEMS.filter((it) => draft.members[it.id]);
                return (
                  <>
                    {members.length > 0 && (
                      <div style={{ background: 'var(--ant-bg)', borderRadius: 12, border: '1px solid var(--ant-border-secondary)', padding: 4, maxHeight: 320, overflowY: 'auto', marginBottom: 8 }}>
                        {members.map((it) => {
                          const c = CAT_MAP[it.cat];
                          return (
                            <div key={it.id} onClick={() => openItemFromCollection(it.id)} title="아이템 상세보기"
                              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderRadius: 8, cursor: 'pointer' }}
                              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--ant-fill-quaternary)'; }}
                              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
                              <div style={{ width: 28, height: 28, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: c.color }}>
                                <Icon name={c.icon} size={14} />
                              </div>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title}</div>
                                <div style={{ fontSize: 11.5, color: 'var(--ant-text-tertiary)' }}>{c.label} · {it.date} · {it.size}</div>
                              </div>
                              <span onClick={(e) => { e.stopPropagation(); setDraft({ ...draft, members: { ...draft.members, [it.id]: false } }); }} title="프로젝트에서 제외"
                                style={{ flex: 'none', display: 'flex', alignItems: 'center', padding: '4px', color: 'var(--ant-text-tertiary)', cursor: 'pointer' }}>
                                <Icon name="IconCloseOutlined" size={12} />
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {!collAdd && (
                      <button onClick={() => { setCollAdd(true); setCollItemQuery(''); }} style={{ height: 28, padding: '0 12px', borderRadius: 14, border: '1px dashed var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                        + 아이템 추가
                      </button>
                    )}
                    {collAdd && (() => {
                      const candidates = ITEMS.filter((it) => !draft.members[it.id]);
                      const matched = candidates.filter((it) => itemMatches(it, collItemQuery));
                      const shown = matched.slice(0, 50);
                      return (
                        <div style={{ background: 'var(--ant-bg)', border: '1px solid var(--ant-border)', borderRadius: 12, padding: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                            <span style={{ flex: 1, fontSize: 11, fontWeight: 700, color: 'var(--ant-text-secondary)' }}>이 프로젝트에 담을 아이템을 선택하세요</span>
                            <button onClick={() => { setCollAdd(false); setCollItemQuery(''); }} style={{ height: 24, padding: '0 8px', border: 'none', background: 'transparent', color: 'var(--ant-text-tertiary)', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer' }}>닫기</button>
                          </div>
                          <input autoFocus value={collItemQuery} onChange={(e) => setCollItemQuery(e.target.value)} placeholder="제목 · 공간 · 유형 검색"
                            style={{ ...field, height: 32, padding: '0 12px', marginBottom: 8 }} />
                          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                            {shown.map((it) => {
                              const c = CAT_MAP[it.cat];
                              return (
                                <div key={it.id} onClick={() => setDraft({ ...draft, members: { ...draft.members, [it.id]: true } })} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 8px', borderRadius: 8, cursor: 'pointer' }}
                                  onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--ant-fill-quaternary)'; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
                                  <div style={{ width: 24, height: 24, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: c.color }}>
                                    <Icon name={c.icon} size={12} />
                                  </div>
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title}</div>
                                    <div style={{ fontSize: 11, color: 'var(--ant-text-tertiary)' }}>{c.label} · {it.date} · {it.size}</div>
                                  </div>
                                </div>
                              );
                            })}
                            {matched.length === 0 && (
                              <div style={{ padding: '12px 8px', fontSize: 12, color: 'var(--ant-text-tertiary)' }}>
                                {candidates.length === 0 ? '모든 아이템이 이미 이 프로젝트에 담겨 있습니다.' : '검색 결과가 없습니다.'}
                              </div>
                            )}
                          </div>
                          {matched.length > 50 && (
                            <div style={{ padding: '8px 8px 0', fontSize: 11, color: 'var(--ant-text-tertiary)', borderTop: '1px solid var(--ant-border-secondary)' }}>
                              외 {matched.length - 50}건 — 검색어로 더 좁혀보세요.
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                );
              })()}

              <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
                {draft.orig != null && <button onClick={deleteColl} style={dangerBtn}>삭제</button>}
                <button onClick={() => pick(selected || collNames()[0])} style={{ ...ghostBtn, marginLeft: 'auto' }}>취소</button>
                <button onClick={saveColl} style={primaryBtn}>{draft.orig == null ? '생성' : '저장'}</button>
              </div>
            </div>
          )}

          {tab === 'items' && itemDraft.orig != null && (
            <div style={{ maxWidth: 720, margin: '0 auto', padding: '24px 24px 40px' }}>
              {backToColl && (
                <button onClick={backToCollection} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 28, padding: '0 12px', marginBottom: 12, borderRadius: 14, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', maxWidth: '100%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  <span style={{ display: 'flex', transform: 'rotate(90deg)' }}><Icon name="IconDownOutlined" size={10} /></span>
                  {backToColl}
                </button>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {ITEMS.find((i) => i.id === itemDraft.orig)?.title || '아이템'}
                </span>
                {itemEditMode && (
                  <span style={{ flex: 'none', fontSize: 11, fontWeight: 600, color: 'var(--ant-primary)', background: 'rgba(22,119,255,0.08)', padding: '2px 8px', borderRadius: 10 }}>편집모드</span>
                )}
                {!itemEditMode && (
                  <button onClick={() => setItemEditMode(true)} style={{ flex: 'none', height: 28, padding: '0 16px', borderRadius: 14, border: '1px solid var(--ant-primary)', background: 'var(--ant-bg)', color: 'var(--ant-primary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                    편집
                  </button>
                )}
              </div>

              {editingItem && (
                <div style={{ marginBottom: 20 }}>
                  <div style={label}>데이터 공개 여부</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ display: 'inline-flex', height: 32, padding: 2, borderRadius: 16, boxSizing: 'border-box', background: 'var(--ant-fill-quaternary)', border: '1px solid var(--ant-border-secondary)' }}>
                      {[['published', '공개'], ['draft', '비공개']].map(([val, lbl]) => {
                        const on = (editingItem.status === 'published') === (val === 'published');
                        return (
                          <button key={val} onClick={() => { if (!on) { saveItemStatus(editingItem, val); bump(); showToast(val === 'published' ? '공개로 바꿨습니다' : '비공개로 바꿨습니다'); } }}
                            style={{ height: 26, padding: '0 16px', border: on ? '1px solid var(--ant-border)' : '1px solid transparent', borderRadius: 13, boxSizing: 'border-box', background: on ? 'var(--ant-bg)' : 'transparent', boxShadow: on ? '0 1px 2px rgba(0,0,0,0.06)' : 'none', color: on ? (val === 'published' ? 'var(--ant-primary)' : 'var(--ant-text)') : 'var(--ant-text-tertiary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                            {lbl}
                          </button>
                        );
                      })}
                    </div>
                    <span style={{ fontSize: 11.5, color: 'var(--ant-text-tertiary)' }}>비공개 데이터는 데이터 탐색에 보이지 않습니다.</span>
                  </div>
                </div>
              )}

              {itemEditMode ? (
                <>
                  <div style={label}>제목</div>
                  <input value={itemDraft.title} onChange={(e) => setItemDraft({ ...itemDraft, title: e.target.value })} placeholder="아이템 제목"
                    style={{ ...field, height: 36, padding: '0 12px' }} />

                  <div style={{ ...label, marginTop: 20 }}>설명</div>
                  <textarea value={itemDraft.desc} onChange={(e) => setItemDraft({ ...itemDraft, desc: e.target.value })} placeholder="아이템 설명" rows={3}
                    style={{ ...field, padding: '8px 12px', resize: 'vertical', lineHeight: 1.6 }} />
                </>
              ) : (
                <>
                  <div style={label}>설명</div>
                  <div style={{ background: 'var(--ant-bg)', borderRadius: 12, border: '1px solid var(--ant-border-secondary)', padding: '12px 16px', fontSize: 13, lineHeight: 1.6, color: 'var(--ant-text)' }}>
                    {itemDraft.desc || <span style={{ color: 'var(--ant-text-tertiary)' }}>설명이 없습니다.</span>}
                  </div>
                </>
              )}

              {editingItem && (() => {
                const c = CAT_MAP[editingItem.cat];
                const hasThumb = editingItem.cat !== 'document' && editingItem.cat !== 'event';
                const canDeep = !!(editingItem.meshUrl || editingItem.pointCloudUrl);
                return (
                  <>
                    <div style={{ ...label, marginTop: 20 }}>미리보기</div>
                    <div style={{ borderRadius: 12, border: '1px solid var(--ant-border-secondary)', background: 'var(--ant-bg)', overflow: 'hidden' }}>
                      {hasThumb && <div ref={thumbElRef} style={{ lineHeight: 0 }} />}
                      <div style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 12, borderTop: hasThumb ? '1px solid var(--ant-border-secondary)' : 'none' }}>
                        <div style={{ width: 28, height: 28, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: c.color }}>
                          <Icon name={c.icon} size={14} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--ant-text-secondary)' }}>
                          {c.label} · {editingItem.date} · {editingItem.size}{editingItem.extra ? ` · ${editingItem.extra}` : ''} · {editingItem.status === 'published' ? 'Published' : 'Draft'}
                        </div>
                        {canDeep && (
                          <button onClick={() => onNavigate('explorer', { focusItem: editingItem.id, render3D: true })}
                            style={{ flex: 'none', height: 28, padding: '0 12px', borderRadius: 14, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text-secondary)', fontSize: 11.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                            지도에서 자세히 보기
                          </button>
                        )}
                      </div>
                    </div>

                    <div style={{ ...label, marginTop: 20 }}>
                      위치 {itemDraft.lat == null && <span style={{ fontWeight: 500, color: 'var(--ant-warning)' }}>· 없음 — 지도에 표시되지 않습니다</span>}
                    </div>
                    <div style={{ borderRadius: 12, border: '1px solid var(--ant-border-secondary)', background: 'var(--ant-bg)', overflow: 'hidden' }}>
                      <div style={{ position: 'relative' }}>
                        <div ref={miniElRef} style={{ height: 200 }} />
                        {locPick && (
                          <div style={{ position: 'absolute', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 5, pointerEvents: 'none', background: 'rgba(15,20,28,0.85)', color: '#fff', fontSize: 11.5, fontWeight: 600, padding: '5px 12px', borderRadius: 20 }}>
                            지도를 클릭해 위치를 지정하세요
                          </div>
                        )}
                      </div>
                      <div style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--ant-border-secondary)' }}>
                        <span style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--ant-text-secondary)', fontVariantNumeric: 'tabular-nums' }}>
                          {itemDraft.lat != null ? `${itemDraft.lat.toFixed(6)}, ${itemDraft.lng.toFixed(6)}` : '좌표 없음'}
                        </span>
                        {itemDraft.lat != null && (
                          <button onClick={() => setItemDraft({ ...itemDraft, lng: null, lat: null })}
                            style={{ flex: 'none', height: 28, padding: '0 12px', borderRadius: 14, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text-secondary)', fontSize: 11.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                            위치 지우기
                          </button>
                        )}
                        <button onClick={() => setLocPick(!locPick)}
                          style={{ flex: 'none', height: 28, padding: '0 12px', borderRadius: 14, border: `1px solid ${locPick ? 'var(--ant-primary)' : 'var(--ant-border)'}`, background: locPick ? 'var(--ant-primary)' : 'var(--ant-bg)', color: locPick ? '#fff' : 'var(--ant-primary)', fontSize: 11.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                          {locPick ? '지정 취소' : itemDraft.lat != null ? '위치 변경' : '위치 지정'}
                        </button>
                      </div>
                    </div>
                  </>
                );
              })()}

              {editingItem && editingItem.adminInfo && (() => {
                const info = editingItem.adminInfo;
                const rows = [...editingItem.detail, ...editingItem.more, ...(ANNOTATION_ADMIN ? info.rows : [])];
                const tone = { ok: ['정상', 'var(--ant-success)'], warn: ['확인 필요', 'var(--ant-warning)'], none: ['참고', 'var(--ant-text-tertiary)'] };
                const box = { background: 'var(--ant-bg)', borderRadius: 12, border: '1px solid var(--ant-border-secondary)', padding: '8px 16px' };
                return (
                  <>
                    <div style={{ ...label, marginTop: 20 }}>파일 상세 정보 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· 파일에서 읽은 값</span></div>
                    <div style={box}>
                      <table style={{ width: '100%', fontSize: 12.5, borderCollapse: 'collapse' }}>
                        <tbody>
                          {rows.map(([k, v, link]) => (
                            <tr key={k}>
                              <td style={{ padding: '4px 0', width: 112, verticalAlign: 'top', color: 'var(--ant-text-tertiary)' }}>{k}</td>
                              <td style={{ padding: '4px 0', color: 'var(--ant-text)', lineHeight: 1.5, wordBreak: 'break-all', whiteSpace: 'pre-line' }}>
                                {v}
                                {link && link.itemId && (
                                  <button onClick={() => pickItem(link.itemId)} style={{ padding: 0, border: 'none', background: 'transparent', textAlign: 'left', fontSize: 12.5, fontFamily: 'inherit', color: 'var(--ant-primary)', cursor: 'pointer' }}>{link.label}</button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {ANNOTATION_ADMIN && (info.checks.length > 0 || info.notes.length > 0) && (
                      <>
                        <div style={{ ...label, marginTop: 20 }}>확인 사항 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· 관리자만</span></div>
                        <div style={{ ...box, fontSize: 12.5, lineHeight: 1.6 }}>
                          {info.notes.map((n) => <div key={n} style={{ padding: '4px 0', color: 'var(--ant-text)' }}>{n}</div>)}
                          {info.checks.map((c) => (
                            <div key={c.text} style={{ display: 'flex', gap: 8, padding: '4px 0' }}>
                              <span style={{ flex: 'none', width: 64, fontWeight: 600, color: (tone[c.state] || tone.none)[1] }}>{(tone[c.state] || tone.none)[0]}</span>
                              <span style={{ flex: 1, minWidth: 0, color: 'var(--ant-text)' }}>{c.text}{c.sub && <span style={{ color: 'var(--ant-text-tertiary)' }}> · {c.sub}</span>}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                );
              })()}

              {(() => {
                const it = ITEMS.find((i) => i.id === itemDraft.orig);
                const colls = it ? itemCollections(it) : [];
                if (colls.length === 0) return null;
                return (
                  <>
                    <div style={{ ...label, marginTop: 20 }}>연결된 프로젝트 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· {colls.length}개 · 프로젝트 탭에서 편집</span></div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {colls.map((n) => (
                        <span key={n} onClick={() => { setTab('collections'); pick(n); }} title="프로젝트 탭에서 열기"
                          style={{ display: 'inline-flex', alignItems: 'center', height: 28, padding: '0 12px', borderRadius: 14, border: '1px solid var(--ant-border)', background: 'var(--ant-fill-quaternary)', color: 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                          {n}
                        </span>
                      ))}
                    </div>
                  </>
                );
              })()}

              {itemDraft.orig != null && (() => {
                const id = itemDraft.orig;
                const rows = [
                  ...originIdsOf(id).map((x) => ({ it: ITEMS.find((i) => i.id === x), kind: 'origin' })),
                  ...derivedIdsOf(id).map((x) => ({ it: ITEMS.find((i) => i.id === x), kind: 'derived' })),
                ].filter((r) => r.it);
                const candidates = ITEMS.filter((i) => i.id !== id && !originIdsOf(id).includes(i.id) && !derivedIdsOf(id).includes(i.id));
                return (
                  <>
                    <div style={{ ...label, marginTop: 20 }}>연결된 아이템 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· {rows.length}건 · 즉시 적용</span></div>
                    {rows.length > 0 && (
                      <div style={{ background: 'var(--ant-bg)', borderRadius: 12, border: '1px solid var(--ant-border-secondary)', padding: 4, marginBottom: 8 }}>
                        {rows.map(({ it, kind }) => {
                          const rc = CAT_MAP[it.cat];
                          return (
                            <div key={kind + it.id} onClick={() => pickItem(it.id)} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 12px', borderRadius: 8, cursor: 'pointer' }}
                              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--ant-fill-quaternary)'; }}
                              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
                              <div style={{ width: 24, height: 24, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: rc.color }}>
                                <Icon name={rc.icon} size={12} />
                              </div>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title}</div>
                                <div style={{ fontSize: 11, color: 'var(--ant-text-tertiary)' }}>{it.date} · {it.size}</div>
                              </div>
                              <span style={{ flex: 'none', fontSize: 10, fontWeight: 600, padding: '0 8px', lineHeight: '18px', borderRadius: 9, background: kind === 'origin' ? 'var(--ant-fill-quaternary)' : 'rgba(22,119,255,0.08)', color: kind === 'origin' ? 'var(--ant-text-secondary)' : 'var(--ant-primary)' }}>
                                {kind === 'origin' ? '원본' : '파생'}
                              </span>
                              {itemEditMode && (
                                <span onClick={(e) => { e.stopPropagation(); unlinkItem(id, it.id, kind); }} title="연결 해제"
                                  style={{ flex: 'none', display: 'flex', alignItems: 'center', padding: '0 4px', color: 'var(--ant-text-tertiary)', cursor: 'pointer' }}>
                                  <Icon name="IconCloseOutlined" size={10} />
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      {itemEditMode && linkAdd == null && candidates.length > 0 && (
                        <>
                          <button onClick={() => setLinkAdd('origin')} style={{ height: 28, padding: '0 12px', borderRadius: 14, border: '1px dashed var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>+ 원본 연결</button>
                          <button onClick={() => setLinkAdd('derived')} style={{ height: 28, padding: '0 12px', borderRadius: 14, border: '1px dashed var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>+ 파생 연결</button>
                        </>
                      )}
                      {linkAdd != null && (() => {
                        const matched = candidates.filter((cd) => itemMatches(cd, linkQuery));
                        const shown = matched.slice(0, 50);
                        return (
                          <div style={{ width: '100%', background: 'var(--ant-bg)', border: '1px solid var(--ant-border)', borderRadius: 12, padding: 8 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                              <span style={{ flex: 1, fontSize: 11, fontWeight: 700, color: 'var(--ant-text-secondary)' }}>{linkAdd === 'origin' ? '이 아이템의 원본을 선택하세요' : '이 아이템에서 파생된 아이템을 선택하세요'}</span>
                              <button onClick={() => { setLinkAdd(null); setLinkQuery(''); }} style={{ height: 24, padding: '0 8px', border: 'none', background: 'transparent', color: 'var(--ant-text-tertiary)', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer' }}>취소</button>
                            </div>
                            <input autoFocus value={linkQuery} onChange={(e) => setLinkQuery(e.target.value)} placeholder="제목 · 공간 · 유형 검색"
                              style={{ ...field, height: 32, padding: '0 12px', marginBottom: 8 }} />
                            <div style={{ maxHeight: 240, overflowY: 'auto' }}>
                              {shown.map((cd) => {
                                const cc = CAT_MAP[cd.cat];
                                return (
                                  <div key={cd.id} onClick={() => linkItem(id, cd.id, linkAdd)} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 8px', borderRadius: 8, cursor: 'pointer' }}
                                    onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--ant-fill-quaternary)'; }}
                                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
                                    <div style={{ width: 24, height: 24, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: cc.color }}>
                                      <Icon name={cc.icon} size={12} />
                                    </div>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{cd.title}</div>
                                      <div style={{ fontSize: 11, color: 'var(--ant-text-tertiary)' }}>{cc.label} · {cd.date} · {cd.size}</div>
                                    </div>
                                  </div>
                                );
                              })}
                              {matched.length === 0 && <div style={{ padding: '12px 8px', fontSize: 12, color: 'var(--ant-text-tertiary)' }}>검색 결과가 없습니다.</div>}
                            </div>
                            {matched.length > 50 && (
                              <div style={{ padding: '8px 8px 0', fontSize: 11, color: 'var(--ant-text-tertiary)', borderTop: '1px solid var(--ant-border-secondary)' }}>
                                외 {matched.length - 50}건 — 검색어로 더 좁혀보세요.
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </>
                );
              })()}

              {itemEditMode && (
                <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
                  <button onClick={deleteItem} style={dangerBtn}>삭제</button>
                  <button onClick={() => pickItem(itemSel || ITEMS[0]?.id || null)} style={{ ...ghostBtn, marginLeft: 'auto' }}>취소</button>
                  <button onClick={saveItem} style={primaryBtn}>저장</button>
                </div>
              )}
            </div>
          )}

          {tab === 'items' && itemDraft.orig == null && (() => {
            const order = ['type', 'input', 'run', 'review'];
            const cur = order.indexOf(upStep);
            const stepLbl = { type: '유형', input: '파일', run: '분석', review: '검수' };
            const ty = CAT_MAP[itemDraft.cat];
            const hint = TYPE_HINTS[itemDraft.cat] || { exts: '', unit: '' };
            const groupBox = { background: 'var(--ant-bg)', borderRadius: 12, border: '1px solid var(--ant-border-secondary)', overflow: 'hidden' };
            const foot = { fontSize: 12, color: 'var(--ant-text-tertiary)', lineHeight: 1.5, padding: '8px 16px 0' };
            return (
              <div style={{ maxWidth: 720, margin: '0 auto', padding: '24px 24px 40px' }}>
                <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>아이템 업로드</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
                  {order.map((k, i) => {
                    const done = i < cur; const now = i === cur;
                    return (
                      <span key={k} onClick={done && upStep !== 'run' ? () => setUpStep(k) : undefined}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12.5, fontWeight: now ? 700 : 500, color: now ? 'var(--ant-text)' : done ? 'var(--ant-text-secondary)' : 'var(--ant-text-quaternary)', cursor: done && upStep !== 'run' ? 'pointer' : 'default' }}>
                        <span style={{ width: 18, height: 18, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10.5, fontWeight: 700, background: done ? 'var(--ant-success)' : now ? 'var(--ant-primary)' : 'var(--ant-fill-quaternary)', color: done || now ? '#fff' : 'var(--ant-text-secondary)' }}>{done ? '✓' : i + 1}</span>
                        {stepLbl[k]}
                        {i < order.length - 1 && <span style={{ color: 'var(--ant-text-quaternary)', margin: '0 4px' }}>›</span>}
                      </span>
                    );
                  })}
                  <button onClick={exitUpload} style={{ marginLeft: 'auto', height: 28, padding: '0 12px', borderRadius: 8, border: '1px solid var(--ant-border)', background: 'var(--ant-bg)', color: 'var(--ant-text-secondary)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>업로드 취소</button>
                </div>

                {upStep === 'type' && (
                  <>
                    <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', padding: '8px 0 4px' }}>무엇을 업로드하나요?</div>
                    <div style={{ fontSize: 13, color: 'var(--ant-text-secondary)', paddingBottom: 16 }}>한 번에 한 가지 유형만 올립니다.</div>
                    <div style={groupBox}>
                      {CATS.map((c, i) => (
                        <button key={c.key} onClick={() => { setItemDraft({ ...itemDraft, cat: c.key }); setUpFiles([]); setUpStep('input'); }}
                          style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', border: 'none', borderTop: i === 0 ? 'none' : '1px solid var(--ant-border-secondary)', background: 'transparent', fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--ant-fill-quaternary)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}>
                          <span style={{ width: 28, height: 28, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: c.color }}>
                            <Icon name={c.icon} size={14} />
                          </span>
                          <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: 'var(--ant-text)' }}>{c.label}</span>
                            <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ant-text-tertiary)', marginTop: 2 }}>{TYPE_HINTS[c.key]?.exts}</span>
                          </span>
                          <span style={{ flex: 'none', color: 'var(--ant-text-quaternary)', fontSize: 14 }}>›</span>
                        </button>
                      ))}
                    </div>
                    <div style={foot}>유형을 고르면 무엇을 어떤 단위로 올리는지 알려드립니다.</div>
                  </>
                )}

                {upStep === 'input' && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0 12px' }}>
                      <span style={{ width: 28, height: 28, flex: 'none', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', background: ty.color }}>
                        <Icon name={ty.icon} size={14} />
                      </span>
                      <span style={{ fontSize: 16, fontWeight: 700 }}>{ty.label}</span>
                      <button onClick={() => setUpStep('type')} style={{ height: 28, padding: '0 8px', border: 'none', borderRadius: 8, background: 'transparent', color: 'var(--ant-primary)', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>변경</button>
                    </div>
                    {upFiles.length === 0 ? (
                      <>
                        <label onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFiles(e.dataTransfer.files); }}
                          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '40px 16px', borderRadius: 16, border: '2px dashed var(--ant-primary-border, #91caff)', background: 'rgba(22,119,255,0.03)', cursor: 'pointer' }}>
                          <span style={{ fontSize: 28, color: 'var(--ant-primary)', lineHeight: 1 }}>+</span>
                          <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--ant-text)' }}>여기에 놓으세요</span>
                          <span style={{ fontSize: 12, color: 'var(--ant-text-tertiary)' }}>{hint.exts}</span>
                          <span style={{ marginTop: 8, height: 32, padding: '0 16px', display: 'inline-flex', alignItems: 'center', borderRadius: 16, background: 'var(--ant-primary)', color: '#fff', fontSize: 12.5, fontWeight: 600 }}>파일 선택</span>
                          <input type="file" multiple onChange={(e) => onFiles(e.target.files)} style={{ display: 'none' }} />
                        </label>
                        <div style={foot}><b style={{ color: 'var(--ant-text-secondary)' }}>{hint.unit}</b><br />다른 종류의 파일은 등록 전에 목록에서 확인하고 제외됩니다.</div>
                      </>
                    ) : (
                      <>
                        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ant-text-secondary)', margin: '4px 0 8px' }}>놓은 파일 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· {upFiles.length}개 · {upTotalSize()}</span></div>
                        <div style={{ ...groupBox, maxHeight: 280, overflowY: 'auto' }}>
                          {upFiles.slice(0, 8).map((f, i) => (
                            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderTop: i === 0 ? 'none' : '1px solid var(--ant-border-secondary)' }}>
                              <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, fontWeight: 600, color: 'var(--ant-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.name}</span>
                              <span style={{ flex: 'none', fontSize: 11.5, color: 'var(--ant-text-tertiary)', fontVariantNumeric: 'tabular-nums' }}>{f.size}</span>
                            </div>
                          ))}
                          {upFiles.length > 8 && <div style={{ padding: '10px 16px', fontSize: 12, color: 'var(--ant-text-tertiary)', borderTop: '1px solid var(--ant-border-secondary)' }}>외 {upFiles.length - 8}개</div>}
                        </div>
                        <div style={foot}>{upFiles.length}개 파일 → <b style={{ color: 'var(--ant-text-secondary)' }}>아이템 1개</b>로 등록됩니다.</div>
                        <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
                          <button onClick={() => setUpFiles([])} style={ghostBtn}>다시 선택</button>
                          <button onClick={startAnalyze} style={primaryBtn}>분석 시작</button>
                        </div>
                      </>
                    )}
                  </>
                )}

                {upStep === 'run' && (
                  <>
                    <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', padding: '8px 0 4px' }}>업로드 중</div>
                    <div style={{ fontSize: 13, color: 'var(--ant-text-secondary)', paddingBottom: 16 }}>{upFiles.length}개 파일 · {upTotalSize()}</div>
                    <div style={{ ...groupBox, padding: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                        <span style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{upPct}%</span>
                        <span style={{ fontSize: 12, color: 'var(--ant-text-tertiary)' }}>{upPct < 100 ? '스토리지로 전송 중' : '전송 완료'}</span>
                      </div>
                      <div style={{ marginTop: 8, height: 6, borderRadius: 3, background: 'var(--ant-fill-quaternary)', overflow: 'hidden' }}>
                        <div style={{ width: `${upPct}%`, height: '100%', borderRadius: 3, background: 'var(--ant-primary)', transition: 'width .1s linear' }} />
                      </div>
                    </div>
                    <div style={{ height: 12 }} />
                    <div style={groupBox}>
                      {PIPE.map((pp, i) => {
                        const done = i < upDone; const now = i === upDone && upPct >= 100;
                        return (
                          <div key={pp.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderTop: i === 0 ? 'none' : '1px solid var(--ant-border-secondary)', opacity: done || now ? 1 : 0.45 }}>
                            <span style={{ flex: 'none', width: 18, textAlign: 'center', fontSize: 13, color: done ? 'var(--ant-success)' : 'var(--ant-text-quaternary)' }}>{done ? '✓' : now ? '●' : '○'}</span>
                            <span style={{ flex: 1, fontSize: 12.5, fontWeight: 600, color: 'var(--ant-text)' }}>{pp.label} <i style={{ fontStyle: 'normal', fontWeight: 400, fontSize: 11, color: 'var(--ant-text-quaternary)', marginLeft: 4 }}>{pp.id}</i></span>
                          </div>
                        );
                      })}
                    </div>
                    <div style={foot}>실패한 단계가 있어도 등록은 멈추지 않습니다 — 채우지 못한 값은 검수 화면에 표시됩니다.</div>
                    <div style={{ display: 'flex', marginTop: 20 }}>
                      <button onClick={cancelAnalyze} style={ghostBtn}>취소</button>
                    </div>
                  </>
                )}

                {upStep === 'review' && (() => {
                  const linkedCnt = collNames().filter((n) => itemDraft.colls[n]).length;
                  const fromFiles = 9;
                  const fromColl = linkedCnt > 0 ? 3 : 0;
                  const needs = (itemDraft.title.trim() ? 0 : 1) + (itemDraft.desc.trim() ? 0 : 1);
                  const total = fromFiles + fromColl + needs;
                  const pct = Math.round(((fromFiles + fromColl) / total) * 100);
                  return (
                    <>
                      <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-0.02em', padding: '8px 0 4px' }}>검수</div>
                      <div style={{ fontSize: 13, color: 'var(--ant-text-secondary)', paddingBottom: 16 }}>등록 전에 읽어낸 값을 확인하고 비어 있는 것만 채우면 됩니다.</div>
                      <div style={{ ...groupBox, padding: 16 }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                          <span style={{ fontSize: 20, fontWeight: 700 }}>{pct}%</span>
                          <span style={{ fontSize: 12, color: 'var(--ant-text-tertiary)' }}>자동으로 채워졌습니다</span>
                        </div>
                        <div style={{ marginTop: 8, height: 6, borderRadius: 3, background: 'var(--ant-fill-quaternary)', overflow: 'hidden', display: 'flex' }}>
                          <div style={{ width: `${(fromFiles / total) * 100}%`, background: 'var(--ant-success)' }} />
                          <div style={{ width: `${(fromColl / total) * 100}%`, background: 'var(--ant-primary)' }} />
                        </div>
                        <div style={{ display: 'flex', gap: 12, marginTop: 8, fontSize: 11, color: 'var(--ant-text-tertiary)' }}>
                          <span><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--ant-success)', marginRight: 4 }} />파일에서 {fromFiles}</span>
                          {fromColl > 0 && <span><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--ant-primary)', marginRight: 4 }} />프로젝트에서 {fromColl}</span>}
                          {needs > 0 && <span><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: 'var(--ant-warning)', marginRight: 4 }} />직접 입력 {needs}</span>}
                        </div>
                      </div>

                      <div style={{ ...label, marginTop: 20 }}>제목 {!itemDraft.title.trim() && <span style={{ color: 'var(--ant-warning)' }}>· 필요</span>}</div>
                      <input value={itemDraft.title} onChange={(e) => setItemDraft({ ...itemDraft, title: e.target.value })} placeholder="아이템 제목"
                        style={{ ...field, height: 36, padding: '0 12px' }} />

                      <div style={{ ...label, marginTop: 20 }}>설명 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· 선택</span></div>
                      <textarea value={itemDraft.desc} onChange={(e) => setItemDraft({ ...itemDraft, desc: e.target.value })} placeholder="6개월 뒤에 못 알아볼 것 같으면 한 줄 남겨두세요" rows={2}
                        style={{ ...field, padding: '8px 12px', resize: 'vertical', lineHeight: 1.6 }} />

                      <div style={{ ...label, marginTop: 20 }}>프로젝트 연결 <span style={{ fontWeight: 500, color: 'var(--ant-text-quaternary)' }}>· {linkedCnt}개 · 없어도 등록됩니다</span></div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {collNames().map((n) => {
                          const on = !!itemDraft.colls[n];
                          return (
                            <button key={n} onClick={() => setItemDraft({ ...itemDraft, colls: { ...itemDraft.colls, [n]: !on } })}
                              style={{ height: 28, padding: '0 12px', borderRadius: 14, border: `1px solid ${on ? 'var(--ant-primary)' : 'var(--ant-border)'}`, background: on ? 'var(--ant-primary)' : 'var(--ant-bg)', color: on ? '#fff' : 'var(--ant-text)', fontSize: 12, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                              {n}
                            </button>
                          );
                        })}
                      </div>

                      <div style={{ display: 'flex', gap: 8, marginTop: 24 }}>
                        <button onClick={registerUpload} style={primaryBtn}>등록</button>
                        <button onClick={() => setUpStep('input')} style={ghostBtn}>뒤로</button>
                      </div>
                    </>
                  );
                })()}
              </div>
            );
          })()}
        </div>
      </div>

      {toast && (
        <div style={{ position: 'fixed', bottom: 32, left: '50%', transform: 'translateX(-50%)', zIndex: 100, background: 'rgba(15,20,28,0.88)', color: '#fff', fontSize: 12.5, fontWeight: 600, padding: '8px 16px', borderRadius: 20, boxShadow: '0 4px 14px rgba(0,0,0,0.25)' }}>
          {toast}
        </div>
      )}

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </div>
  );
}
