// 클럽 이름 검색용 목록: crawl-names.js 가 모은 클럽(members.jsonl)으로 data/clubs.json.gz 를 만든다
// 사용: WORK=크롤 폴더 node tools/build-clubs.js
// 행: [태그(# 없이), 이름, 클럽 트로피(멤버 합), 멤버 수]
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const WORK = process.env.WORK || path.join(require('os').tmpdir(), 'bwl-crawl');
const rows = new Map();
for (const l of fs.readFileSync(path.join(WORK, 'members.jsonl'), 'utf8').split('\n')) {
  if (!l) continue;
  const c = JSON.parse(l);
  if (!c.n || !c.m || !c.m.length) continue;
  rows.set(c.t.replace('#', ''), [c.t.replace('#', ''), c.n, c.m.reduce((s, m) => s + (m[2] || 0), 0), c.m.length]);
}
const list = [...rows.values()].sort((a, b) => b[2] - a[2]);
const out = path.join(__dirname, '..', 'data', 'clubs.json.gz');
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify({ updated: new Date().toISOString().slice(0, 10), clubs: list }), { level: 9 }));
console.log(`클럽 ${list.length}개, ${(fs.statSync(out).size / 1024).toFixed(0)}KB`);
