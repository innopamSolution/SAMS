import { useEffect, useState } from 'react';
import { EXPAND_SVG } from '../lib/popupHelpers';

const circle = { position: 'absolute', top: '50%', transform: 'translateY(-50%)', width: 28, height: 28, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.45)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, lineHeight: 1, padding: 0 };
const pill = { position: 'absolute', bottom: 9, fontSize: 10, color: '#fff', background: 'rgba(0,0,0,0.5)', padding: '3px 8px', borderRadius: 20 };

// 오른쪽 패널의 파노라마(사진 그룹) 미리보기. 좌우 화살표로 사진을 돌려 보고,
// 오른쪽 아래 아이콘을 누르면 전체 화면 뷰어(좌우로 끌어서 이동)를 연다.
export default function PanoPreview({ images, thumbs, onOpen, height = 180 }) {
  const n = images.length;
  const shown = thumbs && thumbs.length === n ? thumbs : images; // 미리보기는 작은 사본, 전체 화면만 큰 사진
  const [i, setI] = useState(0);
  const [ready, setReady] = useState(false);
  const step = (d) => { setReady(false); setI((v) => (v + d + n) % n); };

  // 큰 사진이라 다음 장을 미리 받아 둔다(넘길 때 기다리지 않도록).
  useEffect(() => {
    if (n < 2) return;
    const im = new Image();
    im.src = shown[(i + 1) % n];
  }, [i, shown, n]);

  return (
    <div style={{ position: 'relative', height, marginTop: 12, borderRadius: 12, overflow: 'hidden', background: '#0b1118' }}>
      <img key={shown[i]} src={shown[i]} alt={`파노라마 ${i + 1}`} draggable={false} onLoad={() => setReady(true)}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: ready ? 1 : 0, transition: 'opacity .2s' }} />
      {!ready && <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'rgba(255,255,255,0.7)' }}>사진을 불러오는 중…</div>}
      {n > 1 && (
        <>
          <button onClick={() => step(-1)} aria-label="이전 사진" title="이전 사진" style={{ ...circle, left: 8 }}>‹</button>
          <button onClick={() => step(1)} aria-label="다음 사진" title="다음 사진" style={{ ...circle, right: 8 }}>›</button>
        </>
      )}
      <span style={{ ...pill, left: 10 }}>{i + 1} / {n}</span>
      <button onClick={() => onOpen(i)} aria-label="전체 화면으로 보기" title="전체 화면으로 보기"
        style={{ position: 'absolute', right: 8, bottom: 6, width: 28, height: 28, borderRadius: 8, border: 'none', background: 'rgba(0,0,0,0.5)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
        <span style={{ display: 'flex' }} dangerouslySetInnerHTML={{ __html: EXPAND_SVG }} />
      </button>
    </div>
  );
}
