// Cesium 3D Tiles(b3dm/glTF)를 MapLibre 지도 위에 직접 그린다.
//
// 타일셋은 지구중심 직교좌표(ECEF)로 저장돼 있다. 기준점(lng/lat, 지면 높이) 둘레의 로컬 프레임
// (x 동, y 위, z 남 — three3d.js 의 모델 프레임과 같음)으로 옮겨 그리므로 지도 위 좌표·어노테이션·
// 표면 찍기(pick3d.js)를 기존 메시와 똑같이 쓸 수 있다. y=0 이 지면이고 지형 고도 위에 얹힌다.
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { LRUCache } from '3d-tiles-renderer/core';
import { GLTFExtensionsPlugin, TilesFadePlugin } from '3d-tiles-renderer/plugins';

// 원본 타일은 Draco 로 압축돼 있다. 디코더는 외부 CDN 이 아니라 우리 서버(public/draco)에서 받는다 — 첫 화면에서 외부 주소를 기다리지 않고, 외부 접속이 막힌 곳에서도 동작한다.
let draco = null;
const dracoLoader = () => {
  if (!draco) { draco = new DRACOLoader(); draco.setDecoderPath(import.meta.env.BASE_URL + 'draco/'); }
  return draco;
};

const A = 6378137.0;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);

function geodeticToEcef(lngDeg, latDeg, h) {
  const lng = (lngDeg * Math.PI) / 180; const lat = (latDeg * Math.PI) / 180;
  const sl = Math.sin(lat); const cl = Math.cos(lat);
  const n = A / Math.sqrt(1 - E2 * sl * sl);
  return new THREE.Vector3((n + h) * cl * Math.cos(lng), (n + h) * cl * Math.sin(lng), (n * (1 - E2) + h) * sl);
}

// ECEF → 위경도(타원체)
function ecefToLngLat(x, y, z) {
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - E2));
  for (let i = 0; i < 6; i++) { const n = A / Math.sqrt(1 - E2 * Math.sin(lat) ** 2); lat = Math.atan2(z + E2 * n * Math.sin(lat), p); }
  return { lng: (Math.atan2(y, x) * 180) / Math.PI, lat: (lat * 180) / Math.PI };
}

// ECEF → 로컬(x 동, y 위, z 남) 행렬. 기준점 O 의 동·북·상 축으로 회전하고 O 만큼 평행이동한다.
function ecefToLocalMatrix(lngDeg, latDeg, h) {
  const lng = (lngDeg * Math.PI) / 180; const lat = (latDeg * Math.PI) / 180;
  const o = geodeticToEcef(lngDeg, latDeg, h);
  const e = new THREE.Vector3(-Math.sin(lng), Math.cos(lng), 0);
  const n = new THREE.Vector3(-Math.sin(lat) * Math.cos(lng), -Math.sin(lat) * Math.sin(lng), Math.cos(lat));
  const u = new THREE.Vector3(Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat));
  return new THREE.Matrix4().set(
    e.x, e.y, e.z, -e.dot(o),
    u.x, u.y, u.z, -u.dot(o),
    -n.x, -n.y, -n.z, n.dot(o),
    0, 0, 0, 1,
  );
}

// 타일의 PBR 재질은 조명이 없으면 까맣게 나오므로, 지도 위에서 보이는 그대로(조명 없이) 그린다.
function flatten(scene) {
  scene.traverse((o) => {
    if (!o.isMesh || !o.material || o.material.__sams) return;
    const m = o.material;
    const nm = new THREE.MeshBasicMaterial({
      map: m.map || null,
      color: m.color ? m.color.clone() : 0xffffff,
      vertexColors: !!(o.geometry && o.geometry.attributes && o.geometry.attributes.color),
      side: THREE.DoubleSide,
      transparent: !!m.transparent,
      opacity: m.opacity != null ? m.opacity : 1,
      alphaTest: m.alphaTest || 0,
    });
    nm.__sams = true;
    o.material = nm;
  });
}

/**
 * @param {object} maplibregl
 * @param {object} map
 * @param {{ url: string, lngLat: [number, number], groundH?: number, onError?: (e: any) => void, onReady?: () => void, layerId?: string, beforeId?: string }} opts
 *   groundH: 타일셋 좌표계(타원체 높이)에서 지면(길)의 높이(m). 이 높이가 로컬 y=0 — 곧 지형 위 지면이 된다.
 *   probe:   [lng, lat] 목록(보통 사이트 폴리곤). 타일이 다 들어오면 이 둘레의 표면 높이(하위 25%)를 지면으로 삼아 groundH 를 맞춘다.
 */
export function addTilesLayer(maplibregl, map, { url, lngLat, groundH = 37, probe = null, cacheMB = 512, errorTarget = 12, fade = true, onError, onReady, layerId = 'sams-3d', beforeId }) {
  // layerId 가 기본값(sams-3d)이면 "3D 렌더링" 본 화면용이다(map.__sams3d 를 잡고 피킹·메모가 이것을 쓴다).
  // 다른 id(예: 배경 드론 레이어)는 지도에 얹기만 하고 map.__sams3d 는 건드리지 않는다.
  const primary = layerId === 'sams-3d';
  if (map.getLayer(layerId)) map.removeLayer(layerId);

  const merc = maplibregl.MercatorCoordinate.fromLngLat(lngLat, 0);
  const transform = { x: merc.x, y: merc.y, z: 0, scale: merc.meterInMercatorCoordinateUnits() };
  const tiles = new TilesRenderer(url);
  // 재질 단순화(flatten)는 페이드 플러그인이 재질을 감싸기 '전에' 해야 해서, 플러그인을 등록하기 전에 이벤트를 먼저 건다.
  tiles.addEventListener('load-model', ({ scene }) => { flatten(scene); map.triggerRepaint(); });
  tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: dracoLoader() }));
  // 타일이 더 세밀한 단계로 바뀔 때 갑자기 바뀌지 않고 서서히 겹쳐 바뀌게 한다(화면을 움직일 때의 깜빡임 완화).
  if (fade) tiles.registerPlugin(new TilesFadePlugin({ fadeDuration: 250, maximumFadeOutTiles: 50 }));
  const group = tiles.group;
  group.matrixAutoUpdate = false;
  group.matrix.copy(ecefToLocalMatrix(lngLat[0], lngLat[1], groundH));
  group.matrixWorldNeedsUpdate = true;

  tiles.errorTarget = errorTarget; // 작을수록 세밀하지만 받을 타일이 제곱으로 늘어난다(8 → 12 로 올려 로딩·메모리를 줄임)
  // 타일 캐시는 렌더러마다 따로 둔다. 기본 캐시는 모든 렌더러가 공유해서, 앞서 열었던 타일셋(미리보기·비교·다른 항목)이
  // 한도를 채워 두면 새 타일셋의 타일이 전부 거절돼 아무것도 그려지지 않는다.
  const shared = tiles.lruCache;
  tiles.lruCache = new LRUCache();
  tiles.lruCache.unloadPriorityCallback = shared.unloadPriorityCallback; // 기본 캐시의 우선순위 함수(없으면 update 가 매 프레임 실패한다)
  tiles.lruCache.minBytesSize = Math.round(cacheMB * 0.75) * 1024 * 1024;
  tiles.lruCache.maxBytesSize = cacheMB * 1024 * 1024;
  tiles.addEventListener('needs-update', () => map.triggerRepaint());
  tiles.addEventListener('needs-render', () => map.triggerRepaint()); // 페이드 중에는 계속 다시 그린다
  tiles.addEventListener('load-error', (ev) => { if (!ev.tile && onError) onError(ev.error); else console.warn('[tiles3d]', ev.error); });
  // 타일셋이 실제로 놓인 곳(경계 구의 중심)과 크기. 항목 좌표는 카메라 시점에서 뽑은 값이라 건물에서 어긋날 수 있어
  // 호출하는 쪽이 작은 타일셋이면 이 중심으로 시점을 맞춘다.
  tiles.addEventListener('load-root-tileset', () => {
    // 전체를 덮는 거친 모델 없이 블록으로만 나뉜 타일셋(2024 성수)은, 그대로 두면 모든 블록이 도착할 때까지 아무것도 안 보인다.
    // 맨 위 마디는 그릴 내용이 없으므로 'ADD' 로 바꿔 블록이 도착하는 대로 하나씩 보이게 한다.
    const { root } = tiles;
    if (root && !root.content && root.refine === 'REPLACE') root.refine = 'ADD';
    if (!onReady) return;
    const sp = new THREE.Sphere();
    if (!tiles.getBoundingSphere(sp)) { onReady(null); return; }
    onReady({ ...ecefToLngLat(sp.center.x, sp.center.y, sp.center.z), radius: sp.radius });
  });

  // 지면 보정: 데이터마다 지면의 타원체 높이가 달라(성수 37m, 한일 24m …) 사이트 폴리곤 둘레를 위에서 아래로 쏴
  // 낮은 쪽(하위 25%) 표면을 지면으로 본다. 타일이 한 번 다 들어온 뒤 한 번만 한다.
  let calibrated = !probe || probe.length < 3;
  let curGround = groundH;
  const calibrate = () => {
    if (calibrated || !probe) return;
    const ys = [];
    probe.forEach(([lng, lat]) => {
      const mc = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
      const o = [(mc.x - transform.x) / transform.scale, 3000, (mc.y - transform.y) / transform.scale];
      const t = model.cast(o, [0, -1, 0], Infinity);
      if (isFinite(t)) ys.push(3000 - t);
    });
    if (ys.length < 3) return; // 아직 이 둘레의 타일이 안 들어왔다 — 다음 로드 완료 때 다시
    ys.sort((a, b) => a - b);
    const low = ys[Math.floor(ys.length * 0.25)];
    curGround = curGround + low;
    group.matrix.copy(ecefToLocalMatrix(lngLat[0], lngLat[1], curGround));
    group.matrixWorldNeedsUpdate = true;
    calibrated = true;
    map.triggerRepaint();
  };
  tiles.addEventListener('tiles-load-end', () => { try { calibrate(); } catch (e) { console.warn('[tiles3d] 지면 보정 실패', e); } });

  const scene = new THREE.Scene();
  scene.add(group);
  const camera = new THREE.Camera(); // 실제로 그리는 카메라(지도 행렬)
  const lod = new THREE.PerspectiveCamera(); // 타일 선택(LOD)용 카메라 — 지도 행렬에서 복원한 실제 시점
  lod.matrixAutoUpdate = false;
  tiles.setCamera(lod);

  const raycaster = new THREE.Raycaster();
  const model = {
    transform, kind: 'tiles', matrix: null, positions: null, indices: null, tiles,
    // 로컬 프레임 광선(o, d)이 처음 닿는 표면까지의 거리(없으면 Infinity)
    cast(o, d, maxT = Infinity) {
      raycaster.set(new THREE.Vector3(o[0], o[1], o[2]), new THREE.Vector3(d[0], d[1], d[2]));
      raycaster.near = 0; raycaster.far = maxT;
      let best = Infinity;
      tiles.forEachLoadedModel((sc, tile) => {
        if (!tiles.visibleTiles.has(tile)) return;
        const hit = raycaster.intersectObject(sc, true)[0];
        if (hit && hit.distance < best) best = hit.distance;
      });
      return best;
    },
  };
  if (primary) map.__sams3d = model;

  const MAX_ERROR = 64; let refusedAt = 0; let raisedAt = 0;
  const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const layer = {
    id: layerId,
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, gl) {
      this.renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      this.renderer.autoClear = false;
    },
    onRemove() {
      tiles.dispose();
      if (this.renderer) { this.renderer.dispose(); this.renderer = null; }
      if (map.__sams3d === model) map.__sams3d = null;
    },
    render(gl, args) {
      if (!this.renderer) return;
      const mat = (args && args.defaultProjectionData && args.defaultProjectionData.mainMatrix) || args;
      model.matrix = Array.from(mat);

      // 모델의 지면(y=0)을 지도 지형 위에 둔다. 지형 타일이 늦게 들어오므로 값이 생길 때마다 갱신한다.
      if (map.getTerrain && map.getTerrain() && map.queryTerrainElevation) {
        const el = map.queryTerrainElevation(lngLat);
        if (typeof el === 'number' && isFinite(el)) transform.z = el * transform.scale;
      } else transform.z = 0; // 지형을 끄면(3D 렌더링) 평평한 지도 위에 놓는다

      // 로컬(x 동, y 위, z 남) → 클립
      const l = new THREE.Matrix4().makeTranslation(transform.x, transform.y, transform.z)
        .scale(new THREE.Vector3(transform.scale, -transform.scale, transform.scale)).multiply(rotX);
      const pv = new THREE.Matrix4().fromArray(mat).multiply(l);
      camera.projectionMatrix.copy(pv);
      camera.projectionMatrixInverse.copy(pv).invert();

      // 지도 행렬에서 시점을 복원한다: 위치(w=0 의 점)·오른쪽·위 방향.
      const inv = pv.clone().invert();
      const un = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(inv);
      const c4 = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(inv);
      const pos = new THREE.Vector3(c4.x / c4.w, c4.y / c4.w, c4.z / c4.w);
      const right = un(1, 0, -1).sub(un(-1, 0, -1)).normalize();
      const up = un(0, 1, -1).sub(un(0, -1, -1)).normalize();
      const back = new THREE.Vector3().crossVectors(right, up).normalize();
      lod.matrixWorld.makeBasis(right, up, back).setPosition(pos);
      lod.matrixWorldInverse.copy(lod.matrixWorld).invert();
      lod.projectionMatrix.copy(pv).multiply(lod.matrixWorld);
      // 지도 행렬에는 확대 배율(m → 화면 픽셀)이 통째로 곱해져 있다. 그대로 두면 상세도 계산이 확대할수록(18단계에서 약 4배)
      // 지나치게 세밀한 타일을 요청해 받을 양이 폭증하므로, 배율을 나눠 보통의 원근 행렬(w = -z)로 되돌린다.
      const k = -lod.projectionMatrix.elements[11];
      if (k > 0) lod.projectionMatrix.multiplyScalar(1 / k);
      lod.projectionMatrixInverse.copy(lod.projectionMatrix).invert();
      // 화면(CSS) 픽셀 기준으로 상세도를 고른다(고해상도 화면에서 drawingBuffer 는 CSS 픽셀의 pr 배)
      const pr = map.getPixelRatio ? map.getPixelRatio() : 1;
      tiles.setResolution(lod, gl.drawingBufferWidth / pr, gl.drawingBufferHeight / pr);

      tiles.update();
      // 화면이 요구하는 타일이 보관 한도보다 많으면(확대·원경) 받고 버리기를 되풀이하며 깜박인다.
      // 한도에 막혀 못 받은 타일이 계속 나오는 동안 상세도(errorTarget)를 올려 필요량을 한도에 맞추고,
      // 한동안 막힘이 없으면 조금씩 원래 값으로 되돌린다.
      const now = performance.now();
      if (tiles.stats.refused >= 6) {
        refusedAt = now;
        if (now - raisedAt > 200) { tiles.errorTarget = Math.min(MAX_ERROR, tiles.errorTarget * 1.12); raisedAt = now; }
        map.triggerRepaint();
      } else if (tiles.errorTarget > errorTarget && now - refusedAt > 3000 && now - raisedAt > 1000 && tiles.loadProgress >= 1) {
        tiles.errorTarget = Math.max(errorTarget, tiles.errorTarget * 0.94); raisedAt = now;
        map.triggerRepaint();
      }
      this.renderer.resetState();
      this.renderer.render(scene, camera);
      if (tiles.loadProgress < 1) map.triggerRepaint();
    },
  };
  map.addLayer(layer, beforeId && map.getLayer(beforeId) ? beforeId : undefined);
  if (import.meta.env.DEV) { (window.__samsTiles = window.__samsTiles || []).push({ id: layerId, url, t0: performance.now(), tiles }); window.__samsMap = map; } // 개발 중 성능 측정용
  return { tiles };
}
