// SAMS 자동 채움 결과(public/data/ksungsu_items.json)를 아이템 상세 화면의 줄로 바꾼다.
// 값은 파일에서 읽은 것이고, 날짜만 일부 엑셀에서 왔다(time.source === 'manual').
// 보여 줄 항목은 전달 문서 2절: 공통(취득일·형식·크기·장비·프로그램·관계) + 유형별, 나머지는 '더 보기'와 관리자 화면.
// 자료가 더 오면 JSON 파일만 바꿔 끼우면 된다(엑셀의 사이트·아이템명·세부 내용으로 잇는다).

import { legacySpace } from '../lib/siteNames';

const nfc = (s) => String(s ?? '').normalize('NFC'); // 맥에서 만든 글자(자모 분리형)도 같은 이름으로 본다
const squash = (s) => nfc(s).replace(/\s+/g, '');
export const detailKey = (site, title, detail) => `${squash(site)}|${squash(title)}|${squash(detail)}`;

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const num = (n) => Number(n).toLocaleString('ko-KR');
const short = (n) => {
  const x = Number(n);
  if (x >= 1e8) return `${+(x / 1e8).toFixed(1)}억`;
  if (x >= 1e5) return `${+(x / 1e4).toFixed(x >= 1e7 ? 0 : 1)}만`;
  return num(x);
};
export const fmtBytes = (b) => (b == null ? '' : b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`);
const day = (s) => String(s || '').slice(0, 10);

const rangeOf = (v, unit) => {
  const a = list(v).map(Number);
  if (!a.length) return '';
  const lo = Math.min(...a); const hi = Math.max(...a);
  return a.length === 1 ? `${Math.round(lo)}${unit}` : `${Math.floor(lo)} ~ ${Math.round(hi)}${unit}`;
};

// −90 = 수직 아래. 나머지는 경사 각도의 범위로 줄인다.
const pitchText = (v) => {
  const a = list(v).map((x) => Math.abs(Number(x)));
  if (!a.length) return '';
  const tilted = a.filter((x) => x < 89.5);
  return [a.length > tilted.length ? '수직' : '', tilted.length ? `경사 ${rangeOf(tilted, '°')}` : ''].filter(Boolean).join(' + ');
};

const extentText = (v) => {
  const [x, y, z] = list(v).map(Number);
  if (!x) return '';
  const flat = Math.max(x, y) >= 1000 ? `${(x / 1000).toFixed(1)} × ${(y / 1000).toFixed(1)} km` : `${Math.round(x)} × ${Math.round(y)} m`;
  return `${flat} · 높이 ${Math.round(z)} m`;
};

const durationText = (sec) => {
  const m = Math.round(Number(sec) / 60);
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`;
};

/** 레코드 한 건 → { date, end, size, rows, more, admin, footprint } */
export function describeRecord(r) {
  const f = (k) => r.factual?.[k]?.value;
  const has = (k) => f(k) != null;
  const yn = (v) => (v ? '있음' : '없음');
  const type = r.collectionId;

  const date = day(r.acquiredAt);
  const end = r.acquiredEnd && day(r.acquiredEnd) !== date ? day(r.acquiredEnd) : '';
  const when = end ? `${date} ~ ${end.slice(0, 4) === date.slice(0, 4) ? end.slice(5) : end}` : date;

  const encoding = String(f('pc:encoding') || '').replace(/\s*·\s*/g, ' + ');
  const format = type === 'pointcloud' ? ['포인트클라우드', encoding]
    : type === 'mesh' ? ['메쉬', has('sams:tiles_version') ? `3D Tiles ${f('sams:tiles_version')}` : '']
      : ['이미지', has('sams:file_count') ? `사진 ${num(f('sams:file_count'))}장` : '', f('sams:session_count') > 1 ? `촬영 세션 ${f('sams:session_count')}개` : ''];

  const rows = [
    ['취득일', when],
    ['형식', format.filter(Boolean).join(' · ')],
    ['크기', [fmtBytes(f('file:size')), type !== 'image' && f('sams:file_count') > 1 ? `파일 ${num(f('sams:file_count'))}개` : ''].filter(Boolean).join(' · ')],
    ['장비', [...list(f('platform')), ...list(f('instruments'))].join(' · ')],
    ['만든 프로그램', type === 'image' ? '' : list(f('processing:software')).join(', ')],
  ];
  if (type === 'pointcloud') {
    const both = has('sams:e57_point_count');
    rows.push(
      ['점 수', has('pc:count') ? (both ? `LAS ${short(f('pc:count'))} · E57 ${short(f('sams:e57_point_count'))}` : `${short(f('pc:count'))} 점`) : ''],
      ['스캔 수', f('sams:scan_count') > 1 ? `${num(f('sams:scan_count'))}곳` : has('sams:scan_count') ? '1곳' : ''],
      ['색', has('sams:has_rgb') ? yn(f('sams:has_rgb')) : ''],
    );
  } else if (type === 'mesh') {
    rows.push(
      ['범위 크기', extentText(f('sams:extent_m'))],
      ['타일 수', has('sams:tile_count') ? `${short(f('sams:tile_count'))}${f('sams:tile_count') >= 1e5 ? ' 개' : '개'}` : ''],
    );
  } else {
    const w = list(f('sams:image_width'));
    rows.push(
      ['해상도', has('sams:image_height') ? `${w[0]} × ${f('sams:image_height')}${has('sams:megapixels') ? ` (${f('sams:megapixels')} MP)` : ''}` : w.join(' · ')],
      ['촬영 각도', pitchText(f('sams:gimbal_pitch'))],
      ['비행 높이', rangeOf(f('sams:relative_altitude'), ' m')],
    );
  }

  const pair = (v, unit) => (list(v).length === 2 ? `${list(v)[0]} ~ ${list(v)[1]}${unit}` : '');
  const more = [
    ['LAS 버전', f('sams:las_version')],
    ['점 형식', f('sams:point_format')],
    ['반사 강도', has('sams:has_intensity') ? yn(f('sams:has_intensity')) : ''],
    ['높이 범위', pair(f('sams:height_range'), ' m')],
    ['밀도', has('pc:density') ? `${num(Math.round(f('pc:density')))} 점/㎡ (어림값)` : ''],
    ['좌표계', has('proj:epsg') ? `EPSG:${f('proj:epsg')}` : ''],
    ['원래 좌표 범위', list(f('proj:bbox')).join(', ')],
    ['스캐너 번호', f('sams:scanner_serial')],
    ['스캐너 SW', f('sams:scanner_software')],
    ['펌웨어', f('sams:scanner_firmware')],
    ['스캔 정렬', f('sams:e57_registration') === 'registered' ? '정렬됨' : f('sams:e57_registration') === 'single' ? '단일 스캔' : ''],
    ['tileset 수', has('sams:tileset_count') ? num(f('sams:tileset_count')) : ''],
    ['zip 파일 수', has('sams:zip_entries') ? num(f('sams:zip_entries')) : ''],
    ['타일 깊이', f('sams:tile_depth')],
    ['GPS 고도', pair(f('sams:gps_altitude_range'), ' m')],
    ['촬영 시간', has('sams:duration_sec') ? durationText(f('sams:duration_sec')) : ''],
    ['카메라 SW', f('sams:camera_software')],
    ['렌즈', f('sams:lens')],
    ['파일 묶음', (r.assets || []).map((a) => [nfc(a.fileName || a.key), fmtBytes(a.byteSize), a.fileCount > 1 ? `${num(a.fileCount)}개` : ''].filter(Boolean).join(' · ')).join('\n')],
  ].filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]);

  // 관리자 화면에만: 시스템 판정·비고·E57 GUID·파일 생성 시각
  const admin = {
    checks: (r.checks || []).map((c) => ({ state: c.state, text: nfc(c.text), sub: nfc(c.sub || '') })),
    notes: [...(r.notes || []), r.time?.suggestion ? `날짜 제안: ${r.time.suggestion}` : ''].filter(Boolean).map(nfc),
    rows: [['E57 GUID', f('sams:e57_guid')], ['파일 생성', f('sams:file_created')]].filter(([, v]) => v),
  };

  return {
    date, end,
    size: has('file:size') ? fmtBytes(f('file:size')).replace(' ', '') : '',
    rows: rows.filter(([, v]) => v),
    more, admin,
    footprint: r.geometry || null,
    height: Number(list(f('sams:extent_m'))[2]) || null, // 자료의 높이(m)
  };
}

const REL_LABEL = { derived_from: '원본(제안)', 'predecessor-version': '이전 판(제안)' };

/** 아이템 목록에 상세를 붙인다. 관계는 시스템이 낸 후보라 확정 연결(원본/파생)에는 넣지 않고 '제안'으로만 보인다. */
export function applyItemDetails(items, records) {
  const byKey = new Map();
  items.forEach((it) => (it.assets || []).forEach((a) => byKey.set(detailKey(legacySpace(it.space), it.title, a.detail), it)));
  const matched = new Map(); // 레코드 id → [아이템, 레코드]
  records.forEach((r) => {
    const it = byKey.get(detailKey(r.excel?.site, r.excel?.itemName, r.excel?.detail));
    if (it) matched.set(r.id, [it, r]);
  });
  matched.forEach(([it, r]) => {
    const d = describeRecord(r);
    const space = it.detail.find(([k]) => k === '공간');
    const relations = (r.relations || []).filter((x) => matched.has(x.target)).map((x) => {
      const [target, tr] = matched.get(x.target);
      return [REL_LABEL[x.rel] || x.rel, '', { itemId: target.id, label: `${target.title} · ${nfc(tr.excel.detail)}` }];
    });
    it.date = d.date || it.date;
    it.period = null; // 날짜가 바뀔 수 있어 호출한 쪽에서 다시 정한다
    it.size = d.size || it.size;
    it.detail = [space, ...d.rows, ...relations].filter(Boolean);
    it.more = d.more;
    it.adminInfo = d.admin;
    it.footprint = d.footprint;
    it.modelHeight = d.height;
  });
  return matched.size;
}
