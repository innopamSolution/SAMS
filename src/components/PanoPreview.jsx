import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EXPAND_SVG } from '../lib/popupHelpers';

const circle = { position: 'absolute', top: '50%', transform: 'translateY(-50%)', width: 28, height: 28, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.45)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, lineHeight: 1, padding: 0, zIndex: 2 };
const pill = { position: 'absolute', bottom: 8, fontSize: 10, color: '#fff', background: 'rgba(0,0,0,0.5)', padding: '4px 8px', borderRadius: 20, zIndex: 2, pointerEvents: 'none' };

const FOV_MIN = 30;
const FOV_MAX = 100;
const FOV_START = 80;
const FADE_MS = 450;

// 오른쪽 패널의 파노라마(사진 그룹) 미리보기. 사진은 360° 전방위(equirectangular)이므로 구(球) 안쪽에 붙여
// 끌어서 둘러보고(좌우·위아래) 휠로 확대·축소한다. 좌우 화살표로 사진을 넘기면 앞뒤 사진이 겹치며 바뀐다.
// 오른쪽 아래 아이콘을 누르면 전체 화면 뷰어를 연다. index·onIndexChange 를 주면 바깥(지도 핀)과 보고 있는 사진을 함께 쓴다.
// fill 이면 부모를 꽉 채우는 전체 화면용(화살표·번호·확대 버튼은 부모가 그린다). 큰 사진은 한 장씩만 올려 두어 메모리를 아낀다.
// onNotEquirect(k): 사진이 2:1 전방위가 아니면(부분 파노라마 등) 구에 붙이지 않고 부모에게 알려 평면으로 보이게 한다.
export default function PanoPreview({ images, thumbs, onOpen, height = 180, index, onIndexChange, fill = false, onNotEquirect }) {
  const n = images.length;
  const shown = thumbs && thumbs.length === n ? thumbs : images; // 미리보기는 작은 사본, 전체 화면만 큰 사진
  const [own, setOwn] = useState(0);
  const i = index != null ? Math.min(Math.max(index, 0), n - 1) : own;
  const step = (d) => { const next = (i + d + n) % n; if (onIndexChange) onIndexChange(next); else setOwn(next); };

  const hostRef = useRef(null);
  const apiRef = useRef(null); // { show(k) }
  const [ready, setReady] = useState(false); // 첫 사진이 올라가면 true
  const [failed, setFailed] = useState(false); // WebGL 을 못 쓰면 평면 사진으로 대신 보여 준다
  const [touched, setTouched] = useState(false); // 한 번이라도 끌었으면 안내 문구를 숨긴다
  const [busy, setBusy] = useState(false); // 다른 사진을 받는 중
  const notEqRef = useRef(onNotEquirect); notEqRef.current = onNotEquirect;

  // 구 뷰어는 한 번만 만든다(사진이 바뀌어도 시점은 그대로 둔다).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setFailed(true); return undefined; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    const canvas = renderer.domElement;
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab;';
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV_START, 1, 0.1, 1100);
    const geo = new THREE.SphereGeometry(500, 64, 40);
    geo.scale(-1, 1, 1); // 안쪽 면에 사진이 바로(좌우 반전 없이) 보이게
    const cur = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    cur.visible = false;
    const inc = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
    inc.scale.setScalar(0.98); // 넘어오는 사진은 조금 안쪽에 두어 위에 겹쳐 보이게
    inc.visible = false;
    scene.add(cur, inc);

    const view = { lon: 0, lat: 0, fov: FOV_START, dirty: true, auto: true };
    const cache = new Map(); // 사진 번호 → 텍스트처
    const loader = new THREE.TextureLoader();
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    let want = -1; let shownIdx = -1; let fade = null; let disposed = false; let raf = 0;

    const getTex = (k) => {
      if (!cache.has(k)) {
        cache.set(k, new Promise((resolve, reject) => {
          loader.load(shown[k], (t) => {
            t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = Math.min(8, maxAniso);
            t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
            resolve(t);
          }, undefined, reject);
        }));
      }
      return cache.get(k);
    };

    const evict = () => { // 전체 화면: 지금 보는 사진 말고는 GPU 에서 내린다
      if (!fill) return;
      cache.forEach((p, key) => { if (key !== shownIdx && key !== want) { cache.delete(key); p.then((t) => t.dispose()).catch(() => {}); } });
    };

    const resize = () => {
      const w = host.clientWidth || 1; const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
      view.dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host); resize();

    const aim = () => {
      const phi = THREE.MathUtils.degToRad(90 - view.lat);
      const theta = THREE.MathUtils.degToRad(view.lon);
      camera.lookAt(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
      camera.fov = view.fov; camera.updateProjectionMatrix();
    };

    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      if (view.auto && cur.visible) { view.lon += 0.06; view.dirty = true; } // 360° 임을 알리는 느린 자동 회전(만지면 멈춘다)
      if (fade) {
        const t = Math.min(1, (now - fade.t0) / FADE_MS);
        inc.material.opacity = t; view.dirty = true;
        if (t >= 1) { cur.material.map = fade.tex; cur.material.needsUpdate = true; inc.visible = false; inc.material.opacity = 0; fade = null; evict(); }
      }
      if (!view.dirty) return;
      view.dirty = false;
      aim(); renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(tick);

    const api = {
      show: async (k) => {
        want = k;
        let tex;
        setBusy(true);
        try { tex = await getTex(k); } catch { if (want === k) setBusy(false); return; }
        if (disposed || want !== k) return;
        setBusy(false);
        if (shownIdx === k) return;
        const im = tex.image; const ar = im && im.height ? im.width / im.height : 2;
        if (ar < 1.8 || ar > 2.2) { if (notEqRef.current) notEqRef.current(k); return; }
        if (!cur.visible) { // 첫 사진: 바로 올린다
          cur.material.map = tex; cur.material.needsUpdate = true; cur.visible = true; shownIdx = k; view.dirty = true;
          setReady(true);
          // 나머지 사진도 미리 받아 둔다(넘길 때 바로 보이게). 큰 사진(전체 화면)은 한 장씩만 둔다.
          if (!fill) shown.forEach((_, j) => { if (j !== k) getTex(j).catch(() => {}); });
          return;
        }
        if (fade) { cur.material.map = fade.tex; cur.material.needsUpdate = true; } // 넘어가는 중에 또 넘기면 앞 것을 확정
        inc.material.map = tex; inc.material.needsUpdate = true; inc.material.opacity = 0; inc.visible = true;
        fade = { tex, t0: performance.now() }; shownIdx = k;
      },
    };
    apiRef.current = api;

    // 끌어서 둘러보기 · 휠로 확대/축소
    let drag = null;
    const onDown = (e) => {
      view.auto = false; setTouched(true);
      drag = { x: e.clientX, y: e.clientY, lon: view.lon, lat: view.lat };
      canvas.style.cursor = 'grabbing';
      try { canvas.setPointerCapture(e.pointerId); } catch { /* noop */ }
    };
    const onMove = (e) => {
      if (!drag) return;
      // 미리보기: 확대할수록 한 번에 덜 움직인다. 전체 화면: 손가락 아래의 풍경이 따라오도록 화면 너비에 맞춘다.
      const k = fill
        ? THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(view.fov) / 2) * camera.aspect)) / Math.max(host.clientWidth, 1)
        : view.fov / 75 * 0.12;
      view.lon = drag.lon + (drag.x - e.clientX) * k;
      view.lat = Math.max(-85, Math.min(85, drag.lat + (e.clientY - drag.y) * k));
      view.dirty = true;
    };
    const onUp = (e) => { drag = null; canvas.style.cursor = 'grab'; try { canvas.releasePointerCapture(e.pointerId); } catch { /* noop */ } };
    const onWheel = (e) => {
      e.preventDefault(); // 패널 스크롤 대신 확대·축소
      view.auto = false; setTouched(true);
      view.fov = Math.max(FOV_MIN, Math.min(FOV_MAX, view.fov + e.deltaY * 0.05));
      view.dirty = true;
    };
    const onDbl = () => { view.fov = FOV_START; view.lat = 0; view.dirty = true; };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('dblclick', onDbl);

    return () => {
      disposed = true; apiRef.current = null;
      cancelAnimationFrame(raf); ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('dblclick', onDbl);
      cache.forEach((p) => p.then((t) => t.dispose()).catch(() => {}));
      geo.dispose(); cur.material.dispose(); inc.material.dispose();
      renderer.dispose(); renderer.forceContextLoss();
      canvas.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.join('|'), fill]);

  // 보고 있는 사진이 바뀌면 구에 올린다.
  useEffect(() => { if (apiRef.current) apiRef.current.show(i); }, [i, ready, shown.join('|')]);

  return (
    <div style={fill ? { position: 'absolute', inset: 0, overflow: 'hidden', background: '#060a10' } : { position: 'relative', height, marginTop: 12, borderRadius: 12, overflow: 'hidden', background: '#0b1118' }}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'rgba(255,255,255,0.7)' }}>사진을 불러오는 중…</div>
      {failed ? (
        <img src={shown[i]} alt={`파노라마 ${i + 1}`} draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      ) : (
        <div ref={hostRef} role="img" aria-label={`파노라마 ${i + 1} · 끌어서 360도로 둘러보기`} style={{ position: 'absolute', inset: 0 }} />
      )}
      {!fill && n > 1 && (
        <>
          <button onClick={() => step(-1)} aria-label="이전 사진" title="이전 사진" style={{ ...circle, left: 8 }}>‹</button>
          <button onClick={() => step(1)} aria-label="다음 사진" title="다음 사진" style={{ ...circle, right: 8 }}>›</button>
        </>
      )}
      {!fill && <span style={{ ...pill, left: 8 }}>{i + 1} / {n}</span>}
      {!fill && !failed && ready && !touched && <span style={{ ...pill, left: '50%', transform: 'translateX(-50%)' }}>360° · 끌어서 둘러보기</span>}
      {busy && ready && <span style={{ ...pill, top: fill ? 64 : 8, bottom: 'auto', right: fill ? 18 : 8, left: 'auto' }}>사진 불러오는 중…</span>}
      {!fill && onOpen && <button onClick={() => onOpen(i)} aria-label="전체 화면으로 보기" title="전체 화면으로 보기"
        style={{ position: 'absolute', right: 8, bottom: 4, width: 28, height: 28, borderRadius: 8, border: 'none', background: 'rgba(0,0,0,0.5)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, zIndex: 2 }}>
        <span style={{ display: 'flex' }} dangerouslySetInnerHTML={{ __html: EXPAND_SVG }} />
      </button>}
    </div>
  );
}
