// Loads the compact custom binary format written by the LAS-extraction script:
//   uint32 count
//   count * float32[3]  local xyz (meters, centered on the scan's bounding-box
//                        center; y is height above the lowest point)
//   count * uint8[3]    real RGB sampled from the source point cloud
const cache = new Map();

// 원본 좌표계와 지도 방향이 어긋난 자료를 위한 보정(로컬 프레임 x=동, y=위, z=남 기준).
//   rotate: 위에서 봤을 때 반시계 방향 회전(도). 회전 중심은 점 구름의 중심(= lngLat)이다.
function alignCloud(pc, align) {
  const { positions, bounds } = pc;
  const out = new Float32Array(positions.length);
  const rad = ((align.rotate || 0) * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    let x = positions[i], z = positions[i + 2];
    if (rad) { const n = -z; const e2 = x * c - n * s; const n2 = x * s + n * c; x = e2; z = -n2; }
    out[i] = x; out[i + 1] = positions[i + 1] - (align.groundY || 0); out[i + 2] = z;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { ...pc, positions: out, bounds: { ...bounds, minX, maxX, minZ, maxZ } };
}

export function loadPointCloud(url, align) {
  if (!align) return loadPointCloudRaw(url);
  const key = url + '|' + JSON.stringify(align);
  if (!cache.has(key)) cache.set(key, loadPointCloudRaw(url).then((pc) => alignCloud(pc, align)));
  return cache.get(key);
}

function loadPointCloudRaw(url) {
  if (cache.has(url)) return cache.get(url);
  const promise = fetch(url)
    .then((res) => res.arrayBuffer())
    .then((buf) => {
      const dv = new DataView(buf);
      const count = dv.getUint32(0, true);
      const positions = new Float32Array(buf, 4, count * 3);
      const colors = new Uint8Array(buf, 4 + count * 3 * 4, count * 3);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < count; i++) {
        const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      return { count, positions, colors, bounds: { minX, maxX, minY, maxY, minZ, maxZ } };
    });
  cache.set(url, promise);
  return promise;
}
