// Spatial Log 엑셀(+ 외장하드 폴더)에서 만든 public/data/spatiallog.json 을 앱 구조로 옮긴다.
// JSON 은 scripts/import-spatiallog.py 가 만든다(사이트·폴리곤·시기·이벤트·공간 데이터 아이템·자산).
//
// 대응 관계
//   사이트(성수 클러스터, HQ, C1 …)  → 공간(space) · 사이트 폴리곤
//   공간 데이터 아이템               → 아이템(데이터) 한 건. 자산(드론 사진·포인트클라우드·타일드 메시 …)을 품는다
//   시기 1~4차                        → 아이템 날짜가 속한 기간(없으면 가장 가까운 시기)
//   이벤트                            → 이벤트 아이템
import { legacySpace } from '../lib/siteNames';
import { applyStoredStatus, loadItemStatus } from '../lib/itemStatus';
import { applyStoredEdits, loadItemEdits } from '../lib/itemEdits';
import { applyItemDetails } from './itemDetails';
import { ITEMS, PROJECTS, COLLECTIONS, MEMBERSHIP, DERIVATIONS, SITES, PERIODS } from './explorerData';

const asset = (path) => import.meta.env.BASE_URL + path.replace(/^\//, '');
const norm = (s) => String(s || '').replace(/\s+/g, '');

const fmtGB = (gb) => (gb == null ? '' : gb >= 1 ? `${+gb.toFixed(2)}GB` : `${Math.round(gb * 1024)}MB`);

function periodOf(date) {
  if (!date || !PERIODS.length) return null;
  const hit = PERIODS.find((p) => date >= p.start && date <= p.end);
  if (hit) return hit;
  // '시기' 탭의 헤더는 1~4차뿐이라, 기간 밖의 자료는 가장 가까운 시기에 붙인다.
  return date < PERIODS[0].start ? PERIODS[0] : PERIODS[PERIODS.length - 1];
}

const dateRange = (it) => {
  const s = it.start || it.date; const e = it.end;
  return e && e !== s ? `${s} ~ ${e}` : s || '';
};

// 페이지 안에 그대로 띄울 수 있는 웹 보기 링크(현재는 Matterport 3D 투어). 있으면 상세 패널에 임베드로 보여 준다.
const isEmbeddable = (u) => /^https:\/\/my\.matterport\.com\/show\/?\?/.test(u || '');

function assetRow(a) {
  const embed = isEmbeddable(a.path);
  const meta = [a.format, embed ? '' : a.fileType, fmtGB(a.gb), a.count != null ? `${a.count}개` : ''].filter(Boolean).join(' · '); // 웹 링크는 '<link>' 대신 주소를 따로 보여 준다
  // 세 번째 값이 있으면 상세 패널이 그 행 아래에 원본 링크를 단다.
  // 상태 문구('파일 있음', '3D 보기 가능' …)는 붙이지 않는다. 웹 링크(Matterport)는 주소만 보여 준다.
  return embed ? [a.detail || a.format, '', { url: a.path }] : [a.detail || a.format, (meta || '—')];
}

export async function loadSpatialLogData() {
  const res = await fetch(asset('data/spatiallog.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`spatiallog.json ${res.status}`);
  const j = await res.json();

  const projectName = j.project.name;
  SITES.splice(0, SITES.length, ...j.sites);
  PERIODS.splice(0, PERIODS.length, ...j.periods);
  const siteByKey = Object.fromEntries(j.sites.map((s) => [s.key, s]));

  const items = j.items.map((x) => {
    const site = siteByKey[x.site];
    const [lng, lat] = (site && site.center) || [null, null];
    const tileAsset = x.assets.find((a) => a.tileset);
    const embedAsset = x.assets.find((a) => isEmbeddable(a.path));
    const meshAsset = x.assets.find((a) => a.mesh); // 직접 연결한 설계 모델
    const cloudAsset = x.assets.find((a) => a.pointcloud); // 직접 연결한 포인트클라우드
    const date = x.date || (meshAsset && meshAsset.date) || '';
    const per = periodOf(date);
    const totalGB = x.assets.reduce((t, a) => t + (a.gb || 0), 0);
    const methods = [...new Set(x.assets.map((a) => a.method).filter(Boolean))].join(', ');
    return {
      id: x.id,
      part: x.part || undefined, // 이름이 같은 자료를 유형별로 나눈 것 중 대표가 아닌 쪽
      title: x.title,
      cat: x.cat,
      date,
      keyDate: x.date || '', // 저장 키는 엑셀에서 가져온 원래 날짜로 만든다(상세 정보가 날짜를 바로잡아도 키는 그대로)
      space: x.siteName,
      project: projectName,
      size: totalGB ? fmtGB(totalGB) : '',
      extra: x.assets.map((a) => a.detail.replace(/(드론|지상)\s*/, '').replace(/\s*모델$/, '')).join(' · '),
      status: 'published',
      epsg: '—',
      site: '성수동, 서울',
      lng, lat,
      desc: x.assets.map((a) => a.detail).join(' · '),
      period: per ? per.name : null,
      tilesetUrl: tileAsset ? new URL(asset(tileAsset.tileset), window.location.href).href : null, // 타일 렌더러는 절대 주소가 필요하다
      groundH: tileAsset && tileAsset.groundH != null ? tileAsset.groundH : null,
      previewVideo: (tileAsset || meshAsset || cloudAsset)?.preview ? asset((tileAsset || meshAsset || cloudAsset).preview) : undefined, // 미리 찍어 둔 360° 영상(첫 장면 그림은 같은 이름의 .jpg)
      meshUrl: meshAsset ? asset(meshAsset.mesh) : undefined,
      pointCloudUrl: cloudAsset ? asset(cloudAsset.pointcloud) : undefined,
      meshLngLat: (meshAsset || cloudAsset) ? (meshAsset || cloudAsset).lngLat : undefined, // 모델 중심(마커 위치와 따로 둔다)
      align: (meshAsset || cloudAsset) ? (meshAsset || cloudAsset).align : undefined,
      probe: site && site.polygon ? site.polygon : null,
      // 파노라마·사진 그룹: 서버의 media/ 에 올린 웹용 사본(상대 경로). 오른쪽 패널 미리보기와 전체 화면 보기가 이것을 쓴다.
      // 미리보기(오른쪽 패널·지도 팝업)용 작은 사본. 전체 화면 보기만 큰 사진(panoImages)을 받는다.
      panoThumbs: Array.isArray(x.panoThumbs) && x.panoThumbs.length ? x.panoThumbs.map((u) => new URL(asset(u), window.location.href).href) : undefined,
      panoImages: Array.isArray(x.panoImages) && x.panoImages.length ? x.panoImages.map((u) => new URL(asset(u), window.location.href).href) : undefined,
      // 사진별 촬영 위치({lng, lat, yaw}, panoImages 와 같은 순서). 있으면 지도에 사진마다 핀을 꽂고 미리보기와 연동한다.
      panoPoints: Array.isArray(x.panoPoints) && x.panoPoints.length ? x.panoPoints : undefined,
      // 사진 아이템: 화면용(images)과 미리보기용 작은 사본(imageThumbs), 사진별 묶음 이름(imageGroups)
      images: Array.isArray(x.images) && x.images.length ? x.images.map((u) => new URL(asset(u), window.location.href).href) : undefined,
      imageThumbs: Array.isArray(x.imageThumbs) && x.imageThumbs.length ? x.imageThumbs.map((u) => new URL(asset(u), window.location.href).href) : undefined,
      imageGroups: Array.isArray(x.imageGroups) && x.imageGroups.length ? x.imageGroups : undefined,
      embedUrl: embedAsset ? embedAsset.path : undefined, // Matterport 등 웹 VR: 상세 패널 미리보기 + 전체 화면 보기
      assets: x.assets,
      download: x.download, // 내려받기를 연결한 아이템만: { file, size }
      detail: [
        ['공간', x.siteName],
        meshAsset ? ['작성 시기', date] : ['취득 시기', dateRange(x)],
        methods ? ['취득 방식', methods] : null,
        ...x.assets.map(assetRow),
        ...((meshAsset && meshAsset.info) || []),
      ].filter((r) => r && (r[1] || (r[2] && r[2].url))),
    };
  });

  // 파일에서 읽은 상세 정보(있는 아이템만). 파일이 없거나 읽지 못하면 엑셀 내용만 보여 준다.
  try {
    const r = await fetch(asset('data/ksungsu_items.json'), { cache: 'no-cache' });
    if (r.ok) applyItemDetails(items, (await r.json()).items || []);
  } catch (e) { console.warn('[details] 상세 정보를 읽지 못했습니다', e); }
  items.forEach((i) => { if (i.period === null) i.period = (periodOf(i.date) || {}).name || null; });

  // 이벤트: 해당 사이트의 날짜 지점. 전/후 비교 대상은 같은 사이트의 3D 자료 중 날짜가 가장 가까운 앞·뒤.
  const threeD = items.filter((i) => i.tilesetUrl);
  const events = j.events.map((e, n) => {
    const site = siteByKey[e.site];
    const [lng, lat] = (site && site.center) || [null, null];
    const mine = threeD.filter((i) => norm(i.space) === e.site).sort((a, b) => a.date.localeCompare(b.date));
    const before = [...mine].reverse().find((i) => i.date <= e.date);
    const after = mine.find((i) => i.date > e.date);
    return {
      id: `ev-${n + 1}`,
      title: e.title,
      cat: 'event',
      date: e.date,
      space: site ? site.name : e.site,
      project: projectName,
      size: '',
      extra: before && after ? '전후 비교' : '',
      status: 'published',
      epsg: '—',
      site: '성수동, 서울',
      lng, lat,
      period: (periodOf(e.date) || {}).name || null,
      desc: e.desc || `${site ? site.name : e.site} · ${e.title}`,
      compare: before && after ? { beforeId: before.id, afterId: after.id, beforeLabel: '이전', afterLabel: '이후' } : null,
      // 기간 이벤트(시작~종료)는 날짜 칸에 기간으로 보여 준다. 키워드(설계·시공·인테리어 …)가 있으면 한 줄 더.
      detail: [['공간', site ? site.name : e.site], [e.end && e.end !== e.date ? '기간' : '날짜', e.end && e.end !== e.date ? `${e.date} ~ ${e.end}` : e.date], e.keyword ? ['키워드', e.keyword] : null].filter(Boolean),
    };
  });

  const all = [...items, ...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // 원래 값으로 만든 저장 키. 유형별로 나눈 아이템은 이름·날짜가 같아 유형을 덧붙인다(대표 아이템은 예전 키를 그대로 쓴다).
  all.forEach((i) => { i._key = `${legacySpace(i.space)}|${i.title}|${i.keyDate ?? i.date}${i.part ? `|${i.cat}` : ''}`; });
  await Promise.all([loadItemStatus(), loadItemEdits()]);
  applyStoredStatus(all); // 관리 화면에서 바꾼 공개 여부
  applyStoredEdits(all); // 관리 화면에서 고친 제목·설명·위치
  ITEMS.splice(0, ITEMS.length, ...all);

  PROJECTS.splice(0, PROJECTS.length, '전체 프로젝트', projectName);
  Object.keys(COLLECTIONS).forEach((k) => delete COLLECTIONS[k]);
  COLLECTIONS[projectName] = { desc: `${projectName} · 사이트별 공간 데이터(드론·LiDAR·타일드 메시 등)를 시기별로 모은 아카이브입니다.` };
  Object.keys(MEMBERSHIP).forEach((k) => delete MEMBERSHIP[k]);
  all.forEach((i) => { MEMBERSHIP[i.id] = [projectName]; });
  Object.keys(DERIVATIONS).forEach((k) => delete DERIVATIONS[k]);

  return { count: all.length, sites: j.sites.length, annotations: j.annotations };
}
