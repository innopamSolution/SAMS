// Draco 로 압축된 GLB 설계 모델 여러 개를 앱의 메시 형식(.bin, meshAsset.js 참고) 하나로 합친다.
//
//   node scripts/glb-to-bin.mjs <출력.bin> <a.glb> [b.glb ...]
//
// - 파일들이 같은 좌표계를 쓰는 것으로 보고 상대 위치를 그대로 두며, 전체 경계의 가운데(x·z)로 옮긴다. y 는 그대로(0 = 지면).
// - 재질의 기본 색(baseColorFactor)을 정점 색으로 굽는다. 투명 재질(유리)은 불투명한 옅은 청회색으로 칠한다.
// - 같은 위치·같은 색의 정점은 하나로 합쳐(면마다 따로 저장된 정점 제거) 크기를 줄인다.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, '..', 'public', 'draco', 'draco_decoder.js'), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', 'require', '__dirname', src + '\n;module.exports = (typeof DracoDecoderModule !== "undefined") ? DracoDecoderModule : module.exports;')(mod, mod.exports, require, '/');
const dec = await mod.exports();

const [out, ...files] = process.argv.slice(2);
if (!out || !files.length) { console.error('사용: node scripts/glb-to-bin.mjs <출력.bin> <a.glb> [b.glb ...]'); process.exit(1); }

const srgb = (c) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
const GLASS = [176, 208, 228];

function* primitives(file) {
  const b = fs.readFileSync(file);
  const cl = b.readUInt32LE(12);
  const json = JSON.parse(b.slice(20, 20 + cl).toString());
  const bo = 20 + cl;
  const bin = b.slice(bo + 8, bo + 8 + b.readUInt32LE(bo));
  for (const m of json.meshes) for (const p of m.primitives) {
    const ext = p.extensions.KHR_draco_mesh_compression;
    const bv = json.bufferViews[ext.bufferView];
    const buf = new Int8Array(bin.buffer, bin.byteOffset + (bv.byteOffset || 0), bv.byteLength);
    const d = new dec.Decoder(); const mesh = new dec.Mesh();
    const st = d.DecodeArrayToMesh(buf, buf.length, mesh);
    if (!st.ok()) throw new Error(file + ': ' + st.error_msg());
    const nv = mesh.num_points(); const nf = mesh.num_faces();
    const arr = new dec.DracoFloat32Array();
    d.GetAttributeFloatForAllPoints(mesh, d.GetAttributeByUniqueId(mesh, ext.attributes.POSITION), arr);
    const pos = new Float32Array(nv * 3); for (let i = 0; i < nv * 3; i++) pos[i] = arr.GetValue(i);
    const ia = new dec.DracoUInt32Array(); const idx = new Uint32Array(nf * 3);
    for (let f = 0; f < nf; f++) { d.GetFaceFromMesh(mesh, f, ia); idx[f * 3] = ia.GetValue(0); idx[f * 3 + 1] = ia.GetValue(1); idx[f * 3 + 2] = ia.GetValue(2); }
    const mat = json.materials[p.material ?? 0] || {};
    const f = (mat.pbrMetallicRoughness || {}).baseColorFactor || [1, 1, 1, 1];
    const color = f[3] < 0.5 ? GLASS : [srgb(f[0]), srgb(f[1]), srgb(f[2])];
    dec.destroy(arr); dec.destroy(ia); dec.destroy(mesh); dec.destroy(d);
    yield { pos, idx, color };
  }
}

const prims = files.flatMap((f) => [...primitives(f)]);
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (const p of prims) for (let i = 0; i < p.pos.length; i += 3) {
  minX = Math.min(minX, p.pos[i]); maxX = Math.max(maxX, p.pos[i]); minZ = Math.min(minZ, p.pos[i + 2]); maxZ = Math.max(maxZ, p.pos[i + 2]);
}
const cx = (minX + maxX) / 2; const cz = (minZ + maxZ) / 2;

const verts = []; const cols = []; const tris = []; const seen = new Map();
let inVerts = 0, inTris = 0;
for (const p of prims) {
  inVerts += p.pos.length / 3; inTris += p.idx.length / 3;
  const map = new Int32Array(p.pos.length / 3);
  for (let i = 0; i < map.length; i++) {
    const x = p.pos[i * 3] - cx, y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2] - cz;
    const key = Math.round(x * 1000) + ',' + Math.round(y * 1000) + ',' + Math.round(z * 1000) + ',' + p.color[0] + ',' + p.color[1] + ',' + p.color[2];
    let id = seen.get(key);
    if (id === undefined) { id = verts.length / 3; seen.set(key, id); verts.push(x, y, z); cols.push(...p.color); }
    map[i] = id;
  }
  for (let f = 0; f < p.idx.length; f += 3) {
    const a = map[p.idx[f]], b = map[p.idx[f + 1]], c = map[p.idx[f + 2]];
    if (a !== b && b !== c && a !== c) tris.push(a, b, c);
  }
}

// 불러오는 쪽이 색 배열 뒤의 삼각형 번호를 4바이트 경계에서 읽으므로 정점 수를 4의 배수로 맞춘다(남는 정점은 쓰이지 않음).
while ((verts.length / 3) % 4) { verts.push(0, 0, 0); cols.push(0, 0, 0); }
const nv = verts.length / 3; const nf = tris.length / 3;
const buf = Buffer.alloc(8 + nv * 12 + nv * 3 + nf * 12);
buf.writeUInt32LE(nv, 0); buf.writeUInt32LE(nf, 4);
Buffer.from(new Float32Array(verts).buffer).copy(buf, 8);
Buffer.from(new Uint8Array(cols)).copy(buf, 8 + nv * 12);
Buffer.from(new Uint32Array(tris).buffer).copy(buf, 8 + nv * 12 + nv * 3);
fs.writeFileSync(out, buf);
console.log(`정점 ${inVerts} → ${nv}, 삼각형 ${inTris} → ${nf}, ${(buf.length / 1048576).toFixed(1)}MB`);
console.log(`중심(원본 좌표) x=${cx.toFixed(2)} z=${cz.toFixed(2)}, 크기 ${(maxX - minX).toFixed(1)} × ${(maxZ - minZ).toFixed(1)}m`);
