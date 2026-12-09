// 서버에서 드론·DSLR 원본 사진을 웹용(web 2560px · thumb 720px)으로 줄인다. make-photos.py 의 서버(sharp) 판.
//   docker run --rm --cpus 2 -v <원본>:/src:ro -v <출력>:/out -v <이 폴더>:/app node:22-alpine \
//     node /app/photos-server.mjs <원본 하위 경로 규칙: hq|samyang|hanil> <저장 이름> <파일 접두어>
// 결과: /out/<저장 이름>/{web,thumb}/<접두어>-NNNN.jpg 와 /out/<저장 이름>.json(images · imageThumbs · imageGroups · count · gb).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const [mode, name, prefix] = process.argv.slice(2);
const SRC = '/src'; const OUT = `/out/${name}`;
const EXT = /\.(jpe?g)$/i;
sharp.concurrency(2);

function walk(dir) {
  const ents = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  return ents.flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : EXT.test(e.name) && !e.name.startsWith('.') ? [path.join(dir, e.name)] : []));
}
// 묶음 이름: HQ 는 비행 폴더가 '…_경사5' 로 끝나면 경사 촬영, 아니면 정사(수직) 촬영. 한일은 DSLR · 드론 폴더.
const groupOf = (p) => {
  const dir = path.basename(path.dirname(p));
  if (mode === 'hq') return /경사/.test(dir) ? '경사 촬영' : '정사 촬영';
  if (mode === 'hanil') return /DSLR/i.test(dir) ? 'DSLR' : '드론';
  return '';
};

const files = walk(SRC);
// 묶음끼리 모아 보이도록 묶음 순서(첫 등장 순) → 폴더·파일 이름 순
const order = [...new Set(files.map(groupOf))];
files.sort((a, b) => order.indexOf(groupOf(a)) - order.indexOf(groupOf(b)));
fs.mkdirSync(`${OUT}/web`, { recursive: true }); fs.mkdirSync(`${OUT}/thumb`, { recursive: true });
const images = []; const thumbs = []; const groups = []; let total = 0; let done = 0;
const jobs = files.map((p, i) => ({ p, fname: `${prefix}-${String(i + 1).padStart(4, '0')}.jpg` }));
const work = async ({ p, fname }) => {
  total += fs.statSync(p).size;
  const base = () => sharp(p, { failOn: 'none' }).rotate();
  await base().resize({ width: 2560, height: 2560, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).keepIccProfile().toFile(`${OUT}/web/${fname}`);
  await base().resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).keepIccProfile().toFile(`${OUT}/thumb/${fname}`);
  if (++done % 100 === 0) console.log(done, '/', files.length);
};
const queue = [...jobs]; const workers = Array.from({ length: 2 }, async () => { for (let j = queue.shift(); j; j = queue.shift()) await work(j); });
await Promise.all(workers);
jobs.forEach(({ p, fname }) => { images.push(`media/photo/${name}/web/${fname}`); thumbs.push(`media/photo/${name}/thumb/${fname}`); groups.push(groupOf(p)); });
fs.writeFileSync(`/out/${name}.json`, JSON.stringify({ images, imageThumbs: thumbs, imageGroups: groups, count: files.length, gb: Math.round((total / 2 ** 30) * 1000) / 1000 }));
console.log('완료', name, files.length, '장', order.map((g) => `${g}:${groups.filter((x) => x === g).length}`).join(' '));
