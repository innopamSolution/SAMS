// 3D 타일 아이템의 360° 미리보기 영상용 프레임 만들기(개발할 때만 쓴다).
// 개발 서버에서 이 폴더의 index.html 을 열고, receive.py 를 켠 뒤 콘솔에서 capture('sl-20') — 프레임이 receive.py 로 간다.
import maplibregl from 'maplibre-gl';
import { buildCompareStyle } from '../../src/lib/mapStyles';
import { addTilesLayer } from '../../src/lib/tiles3d';
import { loadSpatialLogData } from '../../src/data/spatiallog';
import { ITEMS } from '../../src/data/explorerData';
import { loadMeshAsset } from '../../src/lib/meshAsset';
import { loadPointCloud } from '../../src/lib/pointCloudAsset';
import { addRealMeshLayer, addRealPointCloudLayer } from '../../src/lib/three3d';
import { ensureThree } from '../../src/lib/popupHelpers';
import { CLUSTER_NAME } from '../../src/lib/siteNames';

const FRAMES = 240; // 24fps 로 10초에 한 바퀴
const RECEIVER = 'http://127.0.0.1:5199';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (window.turntable = { step: 'idle', frame: 0 });

window.capture = async (id) => {
  state.step = 'loading'; state.frame = 0;
  await loadSpatialLogData();
  const it = ITEMS.find((i) => i.id === id);
  const map = new maplibregl.Map({
    container: 'map', style: buildCompareStyle(), center: [it.lng, it.lat], zoom: 16, pitch: 55, bearing: 0,
    interactive: false, attributionControl: false, pixelRatio: 2, preserveDrawingBuffer: true, fadeDuration: 0, maxPitch: 75,
  });
  await new Promise((r) => map.on('load', r));
  map.setTerrain({ source: 'terrain', exaggeration: 1.15 });
  let sphere = null; let tiles = { loadProgress: 1 };
  if (it.meshUrl) { // 설계 모델(메시 파일)
    await ensureThree();
    const { positions, colors, indices, bounds } = await loadMeshAsset(it.meshUrl, it.align);
    const ll = it.meshLngLat || [it.lng, it.lat];
    addRealMeshLayer(maplibregl, map, ll, positions, colors, indices, { followTerrain: true });
    sphere = { lng: ll[0], lat: ll[1], radius: Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) * 0.7 };
  } else if (it.pointCloudUrl) { // 실측 포인트클라우드
    await ensureThree();
    const { positions, colors, bounds } = await loadPointCloud(it.pointCloudUrl, it.align);
    const ll = it.meshLngLat || [it.lng, it.lat];
    addRealPointCloudLayer(maplibregl, map, ll, positions, colors);
    sphere = { lng: ll[0], lat: ll[1], radius: Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) * 0.7 };
  } else ({ tiles } = addTilesLayer(maplibregl, map, { url: it.tilesetUrl, lngLat: [it.lng, it.lat], probe: it.probe, cacheMB: 768, errorTarget: 20, fade: false, onReady: (s) => { sphere = s; } }));
  while (!sphere) await wait(200);
  // 중심과 거리: 파일에서 읽은 자료 범위를 쓴다(타일셋의 경계 구는 실제 모델보다 크고 중심이 어긋날 수 있다).
  // 성수 일대는 해마다 같은 시점으로 비교되게 2024 범위를 함께 쓴다. 범위가 없으면 경계 구를 쓴다.
  const fp = (it.space === CLUSTER_NAME ? ITEMS.find((x) => x.id === 'sl-15') : it)?.footprint;
  const perDeg = 111320; const cos = Math.cos((sphere.lat * Math.PI) / 180);
  let center = [sphere.lng, sphere.lat]; let size = sphere.radius * 1.6;
  if (fp) {
    const lng = fp.coordinates[0].map((q) => q[0]); const lat = fp.coordinates[0].map((q) => q[1]);
    center = [(Math.min(...lng) + Math.max(...lng)) / 2, (Math.min(...lat) + Math.max(...lat)) / 2];
    size = Math.max((Math.max(...lng) - Math.min(...lng)) * perDeg * cos, (Math.max(...lat) - Math.min(...lat)) * perDeg);
  }
  const wide = it.space === CLUSTER_NAME;
  if (wide) size *= 0.65; // 넓은 일대는 가까이 당겨야 건물이 보인다
  if (it.meshUrl) { size *= 1.3; map.setPadding({ top: 72, bottom: 0, left: 0, right: 0 }); } // 높은 건물이 위로 잘리지 않게 멀리, 아래로
  const zoom = Math.log2((78271.52 * cos) / (size / (320 * 0.7))); // 범위가 화면 폭의 70% 를 차지하게
  map.jumpTo({ center, zoom });
  const settle = async (max) => {
    const t0 = performance.now(); let steady = 0;
    while (steady < 3 && performance.now() - t0 < max) {
      map.triggerRepaint();
      await new Promise((r) => map.once('render', r));
      steady = tiles.loadProgress >= 1 && map.areTilesLoaded() ? steady + 1 : 0;
    }
  };
  state.step = 'warming';
  await settle(wide ? 90000 : 40000);
  for (let b = 0; b < 360; b += 30) { map.jumpTo({ bearing: b }); await settle(wide ? 20000 : 5000); state.frame = b; }
  state.step = 'capturing';
  for (let i = 0; i < FRAMES; i += 1) {
    map.jumpTo({ bearing: (i * 360) / FRAMES });
    await settle(wide ? 5000 : 1800);
    await fetch(`${RECEIVER}/frame?name=${id}&i=${i}`, { method: 'POST', body: map.getCanvas().toDataURL('image/jpeg', 0.9) });
    state.frame = i + 1;
  }
  state.step = 'done';
  state.view = { zoom, size, footprint: !!fp };
  map.remove();
};

// 여러 건을 차례로: captureAll(['sl-13', 'sl-14'])
window.captureAll = async (ids) => {
  state.finished = [];
  for (const id of ids) { state.id = id; await window.capture(id); state.finished.push({ id, ...state.view }); }
  state.step = 'all-done';
};
