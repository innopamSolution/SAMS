import { useState } from 'react';
import { EXPAND_SVG } from '../lib/popupHelpers';

const circle = { position: 'absolute', top: '50%', transform: 'translateY(-50%)', width: 28, height: 28, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.45)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, lineHeight: 1, padding: 0 };
const pill = { position: 'absolute', bottom: 9, fontSize: 10, color: '#fff', background: 'rgba(0,0,0,0.5)', padding: '3px 8px', borderRadius: 20 };

// 오른쪽 패널의 파노라마(사진 그룹) 미리보기. 좌우 화살표로 사진을 돌려 보고,
// 오른쪽 아래 아이콘을 누르면 전체 화면 뷰어(좌우로 끌어서 이동)를 연다.
// index·onIndexChange 를 주면 바깥(지도 핀)과 보고 있는 사진을 함께 쓴다.
export default function PanoPreview({ images, thumbs, onOpen, height = 180, index, onIndexChange }) {
  const n = images.length;
  const shown = thumbs && thumbs.length === n ? thumbs : images; // 미리보기는 작은 사본, 전체 화면만 큰 사진
  const [own, setOwn] = useState(0);
  const i = index != null ? Math.min(Math.max(index, 0), n - 1) : own;
  const step = (d) => { const next = (i + d + n) % n; if (onIndexChange) onIndexChange(next); else setOwn(next); };

  return (
    <div style={{ position: 'relative', height, marginTop: 12, borderRadius: 12, overflow: 'hidden', background: '#0b1118' }}>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, color: 'rgba(255,255,255,0.7)' }}>사진을 불러오는 중…</div>
      {/* 모든 사진을 겹쳐 두고 투명도만 바꿔, 넘길 때 앞뒤 사진이 살짝 겹치며 바뀐다(처음에 전부 받아 두는 효과도 겸한다). */}
      {shown.map((u, k) => (
        <img key={u} src={u} alt={`파노라마 ${k + 1}`} draggable={false} aria-hidden={k !== i}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block', opacity: k === i ? 1 : 0, transition: 'opacity 450ms ease', pointerEvents: 'none' }} />
      ))}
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
