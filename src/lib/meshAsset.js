// Loads the compact binary mesh format written by the OBJ-extraction script:
//   uint32 vertexCount
//   uint32 faceCount
//   vertexCount * float32[3]  local xyz (meters, centered on the mesh's own
//                              bounding-box center; y is height above the
//                              lowest vertex)
//   vertexCount * uint8[3]    per-vertex RGB baked from the source OBJ
//   faceCount * uint32[3]     triangle indices into the vertex arrays
const cache = new Map();

// 원본 메시와 실제 지도 방향이 어긋난 자료를 위한 보정(로컬 프레임 x=동, y=위, z=남 기준).
//   mirrorZ: 남북을 뒤집는다(내보낼 때 z 축 부호가 반대로 저장된 경우)
//   rotate : 위에서 봤을 때 반시계 방향 회전(도). 뒤집기 다음에 적용한다.
//   groundY: 메시 안에서 지면(길)의 높이(m). 이만큼 내려 지면이 y=0(주석 고도의 0 m)이 되게 한다.
//   shade  : 색만 있는 설계 모델은 면이 한 덩어리로 보여, 면 방향에 따라 색에 옅은 음영을 넣는다.
// 캐시된 원본 배열은 건드리지 않고 보정한 복사본을 돌려준다(삼각형 면은 양면 렌더라 그대로 둔다).
function alignMesh(mesh, align) {
  const { positions, bounds } = mesh;
  const out = new Float32Array(positions.length);
  const rad = ((align.rotate || 0) * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  for (let i = 0; i < positions.length; i += 3) {
    let x = positions[i], z = positions[i + 2];
    if (align.mirrorZ) z = -z;
    if (rad) { const n = -z; const e2 = x * c - n * s; const n2 = x * s + n * c; x = e2; z = -n2; }
    out[i] = x; out[i + 1] = positions[i + 1] - (align.groundY || 0); out[i + 2] = z;
  }
  // 보정 뒤 경계(주석 배치 등에서 쓸 수 있도록)
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < out.length; i += 3) {
    if (out[i] < minX) minX = out[i]; if (out[i] > maxX) maxX = out[i];
    if (out[i + 2] < minZ) minZ = out[i + 2]; if (out[i + 2] > maxZ) maxZ = out[i + 2];
  }
  const colors = align.shade ? shadeColors(out, mesh.colors, mesh.indices) : mesh.colors;
  return { ...mesh, positions: out, colors, bounds: { ...bounds, minX, maxX, minZ, maxZ } };
}

function shadeColors(p, colors, indices) {
  const out = new Uint8Array(colors);
  const [lx, ly, lz] = [-0.41, 0.82, 0.4]; // 남서쪽 위에서 비추는 빛
  for (let f = 0; f < indices.length; f += 3) {
    const a = indices[f] * 3, b = indices[f + 1] * 3, c = indices[f + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const k = 0.55 + 0.4 * Math.abs((nx * lx + ny * ly + nz * lz) / len); // 면 앞뒤를 가리지 않는다(양면 렌더)
    for (const v of [a, b, c]) for (let j = 0; j < 3; j += 1) out[v + j] = colors[v + j] * k;
  }
  return out;
}

export function loadMeshAsset(url, align) {
  if (!align) return loadMeshAssetRaw(url);
  const key = url + '|' + JSON.stringify(align);
  if (!cache.has(key)) cache.set(key, loadMeshAssetRaw(url).then((m) => alignMesh(m, align)));
  return cache.get(key);
}

function loadMeshAssetRaw(url) {
  if (cache.has(url)) return cache.get(url);
  const promise = fetch(url)
    .then((res) => res.arrayBuffer())
    .then((buf) => {
      const dv = new DataView(buf);
      const vertexCount = dv.getUint32(0, true);
      const faceCount = dv.getUint32(4, true);
      let offset = 8;
      const positions = new Float32Array(buf, offset, vertexCount * 3);
      offset += vertexCount * 3 * 4;
      const colors = new Uint8Array(buf, offset, vertexCount * 3);
      offset += vertexCount * 3;
      const indices = new Uint32Array(buf, offset, faceCount * 3);

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < vertexCount; i++) {
        const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      return { vertexCount, faceCount, positions, colors, indices, bounds: { minX, maxX, minY, maxY, minZ, maxZ } };
    });
  cache.set(url, promise);
  return promise;
}
