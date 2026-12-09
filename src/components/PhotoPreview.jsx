import { EXPAND_SVG } from '../lib/popupHelpers';

const circle = { position: 'absolute', top: '50%', transform: 'translateY(-50%)', width: 28, height: 28, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.45)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, lineHeight: 1, padding: 0 };
const pill = { position: 'absolute', bottom: 8, fontSize: 10, color: '#fff', background: 'rgba(0,0,0,0.5)', padding: '4px 8px', borderRadius: 20, pointerEvents: 'none' };

// 오른쪽 패널의 사진 미리보기. 세로 사진도 잘리지 않게 안에 맞춰 보이고, 화살표로 넘긴다.
// 묶음(A컷·전경 …)이 있으면 위쪽 버튼으로 그 묶음의 첫 사진으로 건너뛴다.
export default function PhotoPreview({ images, thumbs, groups, index = 0, onIndexChange, onOpen, height = 180 }) {
  const n = images.length;
  const shown = thumbs && thumbs.length === n ? thumbs : images;
  const i = Math.min(Math.max(index, 0), n - 1);
  const step = (d) => onIndexChange((i + d + n) % n);
  const names = [...new Set((groups || []).filter(Boolean))];
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ position: 'relative', height, borderRadius: 12, overflow: 'hidden', background: '#0b1118' }}>
        <img key={shown[i]} src={shown[i]} alt={`사진 ${i + 1}`} draggable={false} onClick={() => onOpen(i)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', display: 'block', cursor: 'zoom-in' }} />
        {n > 1 && (
          <>
            <button onClick={() => step(-1)} aria-label="이전 사진" title="이전 사진" style={{ ...circle, left: 8 }}>‹</button>
            <button onClick={() => step(1)} aria-label="다음 사진" title="다음 사진" style={{ ...circle, right: 8 }}>›</button>
          </>
        )}
        <span style={{ ...pill, left: 8 }}>{i + 1} / {n}</span>
        <button onClick={() => onOpen(i)} aria-label="전체 화면으로 보기" title="전체 화면으로 보기"
          style={{ position: 'absolute', right: 8, bottom: 4, width: 28, height: 28, borderRadius: 8, border: 'none', background: 'rgba(0,0,0,0.5)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
          <span style={{ display: 'flex' }} dangerouslySetInnerHTML={{ __html: EXPAND_SVG }} />
        </button>
      </div>
      {names.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8 }}>
          {names.map((g) => {
            const on = groups[i] === g;
            return (
              <button key={g} onClick={() => onIndexChange(groups.indexOf(g))} aria-pressed={on}
                style={{ height: 24, padding: '0 8px', borderRadius: 12, border: `1px solid ${on ? 'var(--ant-primary)' : 'var(--ant-border)'}`, background: on ? 'var(--ant-primary-bg)' : 'var(--ant-bg)', color: on ? 'var(--ant-primary)' : 'var(--ant-text-secondary)', fontSize: 11.5, fontWeight: on ? 600 : 400, fontFamily: 'inherit', cursor: 'pointer' }}>
                {g} {groups.filter((x) => x === g).length}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
