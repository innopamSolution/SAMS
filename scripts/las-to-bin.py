"""LAS(1.2, 점 형식 2·3) → 웹용 점 구름 .bin (pointCloudAsset.js 형식).
사용: python3 las-to-bin.py 입력.las 출력.bin 복셀크기(m)
 - 복셀마다 점 하나(평균 위치·평균 색)로 솎는다. 한 번에 200만 점씩 읽어 메모리를 아낀다.
 - 출력 좌표: x=동, y=지면 위 높이(아래쪽 0.5% 점 기준), z=남. 점 구름 경계 상자의 가운데가 원점이다.
 - 지도 좌표를 알 수 있도록 <출력>.json 에 원본 좌표계의 중심(cx, cy)과 기준 높이(zmin)를 함께 쓴다.
 - 지면에서 한참 벗어난 점(공중 잡음)은 높이 분포의 양 끝 0.02% 로 잘라낸다.
"""
import json, struct, sys
import numpy as np

F, OUT, V = sys.argv[1], sys.argv[2], float(sys.argv[3])
h = open(F, 'rb').read(375)
off = struct.unpack_from('<I', h, 96)[0]; fmt = h[104]; rl = struct.unpack_from('<H', h, 105)[0]; n = struct.unpack_from('<I', h, 107)[0]
sc = np.array(struct.unpack_from('<3d', h, 131)); of = np.array(struct.unpack_from('<3d', h, 155))
mx, mnx, my, mny, mz, mnz = struct.unpack_from('<6d', h, 179)
assert fmt in (2, 3), '점 형식 %d 은 지원하지 않는다' % fmt
fields = [('xyz', '<i4', 3), ('i', '<u2'), ('f', 'u1'), ('c', 'u1'), ('a', 'u1'), ('u', 'u1'), ('s', '<u2')]
if fmt == 3: fields.append(('t', '<f8'))
fields.append(('rgb', '<u2', 3))
dt = np.dtype(fields + ([('x', 'u1', rl - np.dtype(fields).itemsize)] if rl > np.dtype(fields).itemsize else []))
assert dt.itemsize == rl
mm = np.memmap(F, dtype=dt, mode='r', offset=off, shape=(n,))
dim = np.array([int((mx - mnx) / V) + 2, int((my - mny) / V) + 2, int((mz - mnz) / V) + 2], dtype=np.int64)


def group(k, s):
    u, inv = np.unique(k, return_inverse=True)
    S = np.zeros((len(u), 7))
    for j in range(7):
        S[:, j] = np.bincount(inv, weights=s[:, j], minlength=len(u))
    return u, S


def _merge(parts):
    k = np.concatenate([p[0] for p in parts]); S = np.concatenate([p[1] for p in parts], axis=0)
    u, inv = np.unique(k, return_inverse=True)
    out = np.zeros((len(u), 7))
    for j in range(7):
        out[:, j] = np.bincount(inv, weights=S[:, j], minlength=len(u))
    return u, out


parts = []; CH = 2_000_000
for st in range(0, n, CH):
    a = mm[st:st + CH]; xyz = a['xyz'] * sc + of
    ij = np.floor((xyz - [mnx, mny, mnz]) / V).astype(np.int64)
    k = (ij[:, 0] * dim[1] + ij[:, 1]) * dim[2] + ij[:, 2]
    s = np.c_[xyz, a['rgb'].astype(float), np.ones(len(a))]
    parts.append(group(k, s))
    if len(parts) >= 8: parts = [_merge(parts)]
    if (st // CH) % 10 == 0: print(st // CH + 1, '/', n // CH + 1, sum(len(p[0]) for p in parts), flush=True)
u, S = _merge(parts); c = S[:, 6]
P = S[:, :3] / c[:, None]; C = S[:, 3:6] / c[:, None]
C = np.clip(np.round(C / 256 if C.max() > 255 else C), 0, 255).astype(np.uint8)
lo, hi = np.percentile(P[:, 2], [0.02, 99.98]); keep = (P[:, 2] >= lo) & (P[:, 2] <= hi)
P = P[keep]; C = C[keep]
cx = (P[:, 0].min() + P[:, 0].max()) / 2; cy = (P[:, 1].min() + P[:, 1].max()) / 2; zmin = float(np.percentile(P[:, 2], 0.5))
loc = np.c_[P[:, 0] - cx, np.maximum(P[:, 2] - zmin, -2.0), -(P[:, 1] - cy)].astype('<f4')
with open(OUT, 'wb') as f:
    f.write(struct.pack('<I', len(loc))); f.write(loc.tobytes()); f.write(C.tobytes())
info = {'count': int(len(loc)), 'cx': cx, 'cy': cy, 'zmin': zmin, 'srcCount': int(n), 'voxel': V,
        'x': [float(loc[:, 0].min()), float(loc[:, 0].max())], 'y': [float(loc[:, 1].min()), float(loc[:, 1].max())], 'z': [float(loc[:, 2].min()), float(loc[:, 2].max())]}
json.dump(info, open(OUT + '.json', 'w'))
print('완료', info)
