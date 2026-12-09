#!/usr/bin/env python3
"""사진 폴더를 이미지 아이템에 연결한다(묶음 폴더가 있으면 묶음 이름을 함께 보인다).

  python3 scripts/make-photos.py "<원본 폴더>" <아이템 id> <저장 이름> <파일 접두어>
  예) python3 scripts/make-photos.py ".../240911_KP_펍지성수 준공기록 사진" sl-1 240911_PUBG_Seongsu pubg

- .data-cache/media/photo/<저장 이름>/web(긴 변 2560px, 전체 화면) · thumb(720px, 미리보기) 를 만든다.
  서비스에서는 서버의 processed/media/photo/<저장 이름>/ 에 같은 구성으로 올린다.
- 순서는 폴더·파일 이름 순. '0. 펍지성수_A컷' 처럼 된 폴더 이름의 마지막 부분(A컷)이 묶음 이름이다.
- 색 프로파일(Display P3 등)이 유지되도록 macOS 의 sips 로 줄인다.
"""
import json, os, re, shutil, subprocess, sys, unicodedata

src, item_id, name, prefix = sys.argv[1:5]
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, '..', '.data-cache', 'media', 'photo', name)
data = os.path.join(here, '..', 'public', 'data', 'spatiallog.json')
EXT = ('.jpg', '.jpeg', '.png')

files = []
for root, dirs, names in os.walk(src):
    dirs.sort()
    files += [os.path.join(root, f) for f in sorted(names) if f.lower().endswith(EXT) and not f.startswith('.')]

images, thumbs, groups, total = [], [], [], 0
for n, p in enumerate(files, 1):
    total += os.path.getsize(p)
    folder = '' if os.path.dirname(p) == src.rstrip('/') else unicodedata.normalize('NFC', os.path.basename(os.path.dirname(p)))
    floor = re.search(r'_(B?\d+층)_', unicodedata.normalize('NFC', os.path.basename(p)))  # 묶음 폴더가 없으면 파일 이름의 층
    groups.append(re.sub(r'^\d+[.\s]*', '', folder).split('_')[-1].strip() if folder else (floor.group(1) if floor else ''))
    fname = '%s-%02d.jpg' % (prefix, n)
    for kind, size, q in (('web', 2560, '85'), ('thumb', 720, '80')):
        os.makedirs(os.path.join(out, kind), exist_ok=True)
        if kind == 'web' and p.lower().endswith(('.jpg', '.jpeg')):
            info = subprocess.run(['sips', '-g', 'pixelWidth', '-g', 'pixelHeight', p], check=True, capture_output=True, text=True).stdout
            if max(map(int, re.findall(r'pixel(?:Width|Height): (\d+)', info))) <= size:  # 이미 화면 크기면 다시 압축하지 않는다(더 커지고 화질만 떨어진다)
                shutil.copyfile(p, os.path.join(out, kind, fname))
                continue
        subprocess.run(['sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', q, '-Z', str(size), p, '--out', os.path.join(out, kind, fname)], check=True, stdout=subprocess.DEVNULL)
    images.append('media/photo/%s/web/%s' % (name, fname))
    thumbs.append('media/photo/%s/thumb/%s' % (name, fname))

raw = open(data, encoding='utf-8').read()
d = json.loads(raw)
it = next(i for i in d['items'] if i['id'] == item_id)
it.update(images=images, imageThumbs=thumbs, imageGroups=groups)
it['assets'][0].update(available=True, count=len(files), gb=round(total / 2**30, 2))
open(data, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=1) + ('\n' if raw.endswith('\n') else ''))
print('완료', item_id, len(files), '장', {g: groups.count(g) for g in dict.fromkeys(groups)})
