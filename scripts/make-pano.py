#!/usr/bin/env python3
"""드론 360° 파노라마 폴더를 아이템에 연결한다(HQ 옥상뷰와 같은 구성).

  python3 scripts/make-pano.py "<원본 폴더>" <아이템 id> <저장 이름> <파일 접두어>
  예) python3 scripts/make-pano.py ".../360 파노라마 사진" sl-4 250321_C4 c4

- .data-cache/media/pano/<저장 이름>/web(8192px, 전체 화면) · thumb(1280px, 미리보기) 를 만든다.
  서비스에서는 서버의 processed/media/pano/<저장 이름>/ 에 같은 구성으로 올린다.
- 사진 순서는 파일 이름 순. 촬영 위치·방향·높이는 DJI 사진 정보에서 읽어 public/data/spatiallog.json 에 넣는다.
"""
import json, os, re, subprocess, sys

src, item_id, name, prefix = sys.argv[1:5]
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, '..', '.data-cache', 'media', 'pano', name)
data = os.path.join(here, '..', 'public', 'data', 'spatiallog.json')
# 파일 이름 속의 숫자 순(예: 25m < 100m). 숫자가 없으면 이름 순.
files = sorted((f for f in os.listdir(src) if f.lower().endswith(('.jpg', '.jpeg'))), key=lambda f: [int(t) if t.isdigit() else t for t in re.split(r'(\d+)', f)])


def meta(path, key):
    with open(path, 'rb') as f:
        head = f.read(400000)
    m = re.search(rb'drone-dji:' + key.encode() + rb'\s*(?:="|>)([^"<]*)', head)
    return float(m.group(1)) if m else None


images, thumbs, points, total = [], [], [], 0
for n, f in enumerate(files, 1):
    p = os.path.join(src, f)
    total += os.path.getsize(p)
    fname = '%s-%02d.jpg' % (prefix, n)
    for kind, width, q in (('web', 8192, '3'), ('thumb', 1280, '3')):
        os.makedirs(os.path.join(out, kind), exist_ok=True)
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', p, '-vf', 'scale=%d:%d:flags=lanczos' % (width, width // 2), '-q:v', q, os.path.join(out, kind, fname)], check=True)
    images.append('media/pano/%s/web/%s' % (name, fname))
    thumbs.append('media/pano/%s/thumb/%s' % (name, fname))
    lat, lng = meta(p, 'GpsLatitude'), meta(p, 'GpsLongitude') or meta(p, 'GpsLongtitude')
    if lat is not None and lng is not None:
        points.append({'lng': round(lng, 7), 'lat': round(lat, 7), 'yaw': meta(p, 'GimbalYawDegree'), 'alt': meta(p, 'RelativeAltitude')})
    print(n, f)

raw = open(data, encoding='utf-8').read()
d = json.loads(raw)
it = next(i for i in d['items'] if i['id'] == item_id)
it.update(panoImages=images, panoThumbs=thumbs)
if len(points) == len(images):
    it['panoPoints'] = points
it['assets'][0].update(available=True, count=len(files), gb=round(total / 2**30, 2))
open(data, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=1) + ('\n' if raw.endswith('\n') else ''))
print('완료', item_id, len(files), '장 ->', out)
