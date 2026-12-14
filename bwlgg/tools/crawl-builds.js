// 가젯·스타 파워·기어 추천 통계 만들기 → data/builds.json
//   공식 API는 "장착 중인" 아이템을 알려주지 않고 "보유한" 아이템만 알려준다.
//   그래서 두 개 중 하나만 가진 플레이어가 무엇을 먼저 골랐는지(첫 선택)를 센다.
//   기어는 기어를 1~2개만 가진 플레이어가 무엇을 골랐는지 센다.
// 사용법 (bwlgg 폴더에서):  PLAYERS=25000 node tools/crawl-builds.js
//   - 플레이어 목록은 crawl-names.js 가 모은 클럽 멤버(WORK/members.jsonl)에서 무작위로 고른다.
//   - 사이트의 /api/bs 중계를 거치므로 API 키가 필요 없다.
const fs = require('fs');
const path = require('path');

const SITE = (process.env.SITE || 'https://bwlgg.xyz').replace(/\/$/, '');
const ROOT = path.resolve(__dirname, '..');
const WORK = process.env.WORK || path.join(require('os').tmpdir(), 'bwl-crawl');
const N = Number(process.env.PLAYERS || 25000);
const CONC = Number(process.env.CONC || 16);

async function get(tag) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`${SITE}/api/bs?p=${encodeURIComponent('/players/' + encodeURIComponent(tag))}&builds=1`);
      if (r.status === 404) return null;
      if (r.ok) return await r.json();
    } catch (e) { /* 다시 시도 */ }
    await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
  }
  return null;
}

async function main() {
  const memFile = path.join(WORK, 'members.jsonl');
  const tags = [];
  fs.readFileSync(memFile, 'utf8').split('\n').forEach((l) => { if (l) JSON.parse(l).m.forEach((x) => tags.push(x[0])); });
  for (let i = tags.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [tags[i], tags[j]] = [tags[j], tags[i]]; }

  const outFile = path.join(WORK, 'builds.jsonl');
  const done = new Set();
  if (fs.existsSync(outFile)) fs.readFileSync(outFile, 'utf8').split('\n').forEach((l) => { if (l) done.add(JSON.parse(l).tag); });
  const todo = tags.filter((t) => !done.has(t)).slice(0, Math.max(0, N - done.size));
  console.log(`플레이어 ${todo.length}명 받는 중 (이미 ${done.size}명)`);
  const out = fs.createWriteStream(outFile, { flags: 'a' });
  let i = 0, n = 0;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (i < todo.length) {
      const tag = todo[i++];
      const r = await get(tag);
      if (r) out.write(JSON.stringify({ tag, ...r }) + '\n');
      if (++n % 1000 === 0) console.log(`  ${n}/${todo.length}`);
    }
  }));
  await new Promise((r) => out.end(r));

  // 집계
  const B = {};
  const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
  let players = 0;
  fs.readFileSync(outFile, 'utf8').split('\n').forEach((l) => {
    if (!l) return;
    players++;
    JSON.parse(l).b.forEach(([id, power, trophies, gad, sp, gear]) => {
      const x = B[id] || (B[id] = { g: {}, gn: 0, s: {}, sn: 0, e: {}, en: 0, owners: 0 });
      x.owners++;
      if (gad.length === 1) { x.gn++; inc(x.g, gad[0]); }
      if (sp.length === 1) { x.sn++; inc(x.s, sp[0]); }
      if (gear.length >= 1 && gear.length <= 2) { x.en++; gear.forEach((g) => inc(x.e, g)); }
    });
  });
  // 비율(%)로 바꿔 저장: { 브롤러id: { g: [[가젯id, %], ...], gn: 표본 수, s: ..., e: ... } }
  const pct = (o, n) => Object.entries(o).map(([k, v]) => [Number(k), Math.round((v / n) * 1000) / 10]).sort((a, b) => b[1] - a[1]);
  const brawlers = {};
  for (const [id, x] of Object.entries(B)) {
    brawlers[id] = { owners: x.owners, gn: x.gn, g: pct(x.g, x.gn || 1), sn: x.sn, s: pct(x.s, x.sn || 1), en: x.en, e: pct(x.e, x.en || 1) };
  }
  fs.writeFileSync(path.join(ROOT, 'data', 'builds.json'), JSON.stringify({ updated: new Date().toISOString(), players, brawlers }));
  console.log(`완료: 플레이어 ${players}명, 브롤러 ${Object.keys(brawlers).length}개`);
}

main().catch((e) => { console.error(e); process.exit(1); });
