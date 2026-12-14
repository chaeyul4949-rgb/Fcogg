// 닉네임 검색용 대형 목록 만들기
//   나라별(약 250개국) 트로피 랭킹 상위 플레이어 + 나라별 상위 클럽의 모든 멤버를 모아
//   data/names/ 에 나눠 저장한다. (닉네임 앞 두 글자로 4096개 파일에 나눔)
// 사용법 (bwlgg 폴더에서):  node tools/crawl-names.js
//   - 사이트의 /api/bs 중계를 거치므로 API 키가 필요 없다. (SITE=https://bwlgg.xyz)
//   - 중간에 멈춰도 WORK 폴더에 받은 것이 남아 이어서 받는다.
//   - BATTLELOGS=숫자 를 주면, 모은 플레이어 중 무작위로 그만큼의 최근 경기 기록을 받아
//     함께 경기한 플레이어(클럽이 없거나 트로피가 낮은 사람 포함)까지 넓게 모은다.
//     절반은 처음 모은 플레이어에서, 나머지 절반은 경기 기록에서 새로 찾은 플레이어에서 고른다.
const fs = require('fs');
const path = require('path');

const SITE = (process.env.SITE || 'https://bwlgg.xyz').replace(/\/$/, '');
const ROOT = path.resolve(__dirname, '..');
const WORK = process.env.WORK || path.join(require('os').tmpdir(), 'bwl-crawl');
const OUT = path.join(ROOT, 'data', 'names');
const CONC = Number(process.env.CONC || 12);
const SHARDS = 4096;

// 사이트(index.html)와 같은 규칙
const normName = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
// 핵심 이름: 'KR|모카', '🌸모카★' 처럼 앞에 붙은 클럽 표시·이모지·기호를 뺀 이름 (사이트 index.html 과 같은 규칙)
function coreName(s) {
  let n = normName(s);
  if (n.includes('|')) n = n.slice(n.lastIndexOf('|') + 1);
  const c = n.replace(/[^\p{L}\p{N}]/gu, '');
  return c || normName(s);
}
const plain = (x) => String(x || '').replace(/<\/?c[0-9a-fA-F]*>/g, '').trim();
function shardOf(norm) {
  const cs = Array.from(norm).slice(0, 2).map((c) => c.codePointAt(0));
  return ((cs[0] || 0) * 131 + (cs[1] || 0)) % SHARDS;
}

async function bs(p, q = '', tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(`${SITE}/api/bs?p=${encodeURIComponent(p)}${q}`);
      if (r.status === 404) return null;
      if (r.ok) return await r.json();
    } catch (e) { /* 다시 시도 */ }
    await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
  }
  return null;
}
async function pool(list, n, fn) {
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < list.length) {
      const x = list[i++];
      await fn(x);
      if (++done % 500 === 0) console.log(`  ${done}/${list.length}`);
    }
  }));
}

async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  const countries = ['global', ...fs.readFileSync('/usr/share/zoneinfo/iso3166.tab', 'utf8').split('\n')
    .filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')[0].toLowerCase())];

  // 1) 나라별 랭킹
  const rankFile = path.join(WORK, 'rankings.json');
  let rank = fs.existsSync(rankFile) ? JSON.parse(fs.readFileSync(rankFile)) : null;
  if (!rank) {
    rank = { players: [], clubs: [] };
    console.log(`랭킹 받는 중 (${countries.length}곳)`);
    await pool(countries, CONC, async (cc) => {
      const [p, c] = await Promise.all([bs(`/rankings/${cc}/players`), bs(`/rankings/${cc}/clubs`)]);
      ((p && p.items) || []).forEach((x) => rank.players.push([x.tag, x.name, x.trophies, x.club && x.club.name, x.icon && x.icon.id]));
      ((c && c.items) || []).forEach((x) => rank.clubs.push(x.tag));
    });
    rank.clubs = [...new Set(rank.clubs)];
    fs.writeFileSync(rankFile, JSON.stringify(rank));
  }
  console.log(`랭킹 플레이어 ${rank.players.length}명, 클럽 ${rank.clubs.length}개`);

  // 2) 클럽 멤버 (받은 클럽은 members.jsonl 에 한 줄씩 쌓는다)
  const memFile = path.join(WORK, 'members.jsonl');
  const have = new Set();
  if (fs.existsSync(memFile)) fs.readFileSync(memFile, 'utf8').split('\n').forEach((l) => { if (l) have.add(JSON.parse(l).t); });
  const todo = rank.clubs.filter((t) => !have.has(t));
  console.log(`클럽 멤버 받는 중: ${todo.length}개 남음`);
  const out = fs.createWriteStream(memFile, { flags: 'a' });
  await pool(todo, CONC, async (tag) => {
    const c = await bs(`/clubs/${encodeURIComponent(tag)}`);
    const m = ((c && c.members) || []).map((x) => [x.tag, x.name, x.trophies, x.icon && x.icon.id]);
    out.write(JSON.stringify({ t: tag, n: c ? c.name : '', m }) + '\n');
  });
  await new Promise((r) => out.end(r));

  // 2-2) 경기 기록으로 넓히기
  const N = Number(process.env.BATTLELOGS || 0);
  const blFile = path.join(WORK, 'battles.jsonl');
  const blDone = new Set(), blFound = new Map();
  if (fs.existsSync(blFile)) fs.readFileSync(blFile, 'utf8').split('\n').forEach((l) => {
    if (!l) return; const b = JSON.parse(l); blDone.add(b.t); b.p.forEach(([t, n]) => blFound.set(t, n));
  });
  if (N > 0) {
    const base = new Set(rank.players.map((x) => x[0]));
    fs.readFileSync(memFile, 'utf8').split('\n').forEach((l) => { if (l) JSON.parse(l).m.forEach((x) => base.add(x[0])); });
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const bout = fs.createWriteStream(blFile, { flags: 'a' });
    const run = async (cands, n, label) => {
      const pick = shuffle(cands.filter((t) => !blDone.has(t))).slice(0, Math.max(0, n));
      console.log(`경기 기록 ${label}: ${pick.length}명`);
      await pool(pick, CONC, async (tag) => {
        const r = await bs(`/players/${encodeURIComponent(tag)}/battlelog`, '&names=1');
        const ps = (r && r.players) || [];
        blDone.add(tag); ps.forEach(([t, nm]) => blFound.set(t, nm));
        bout.write(JSON.stringify({ t: tag, p: ps }) + '\n');
      });
    };
    const half = Math.ceil(N / 2);
    await run([...base], half - [...blDone].filter((t) => base.has(t)).length, '1차(모은 플레이어)');
    await run([...blFound.keys()].filter((t) => !base.has(t)), N - blDone.size, '2차(새로 찾은 플레이어)');
    await new Promise((r) => bout.end(r));
  }

  // 3) 합치기
  const players = new Map();
  const add = (tag, name, trophies, club, icon) => {
    const t = String(tag || '').replace('#', ''); name = plain(name);
    if (!t || !name) return;
    const old = players.get(t);
    players.set(t, [t, name, trophies || (old && old[2]) || 0, plain(club) || (old && old[3]) || '', icon || (old && old[4]) || 0]);
  };
  fs.readFileSync(memFile, 'utf8').split('\n').forEach((l) => {
    if (!l) return;
    const c = JSON.parse(l);
    c.m.forEach((x) => add(x[0], x[1], x[2], c.n, x[3]));
  });
  rank.players.forEach((x) => add(...x));
  for (const [t, n] of blFound) add(t, n, 0, '', 0);

  // 4) 나눠 저장 (용량을 줄이려고 짧게): [태그, 닉네임, 트로피÷100, 아이콘-28000000], 모르는 값은 뒤에서부터 생략
  const shards = Array.from({ length: SHARDS }, () => []);
  for (const x of players.values()) {
    const n = normName(x[1]); if (!n) continue;
    const row = [x[0], x[1], Math.round((x[2] || 0) / 100), x[4] ? x[4] - 28000000 : 0];
    while (row.length > 2 && !row[row.length - 1]) row.pop();
    // 원래 이름 앞 두 글자 조각과, 핵심 이름 앞 두 글자 조각 양쪽에 넣는다
    const a = shardOf(n), b = shardOf(coreName(x[1]));
    shards[a].push(row);
    if (b !== a) shards[b].push(row);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  // gzip으로 저장해 배포 용량을 줄인다 (사이트가 받아서 직접 푼다)
  shards.forEach((s, i) => { s.sort((a, b) => (b[2] || 0) - (a[2] || 0)); fs.writeFileSync(path.join(OUT, `${i}.gz`), require('zlib').gzipSync(JSON.stringify(s), { level: 9 })); });
  fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify({ updated: new Date().toISOString(), players: players.size, clubs: rank.clubs.length, shards: SHARDS }));
  console.log(`완료: 플레이어 ${players.size}명`);
}

main().catch((e) => { console.error(e); process.exit(1); });
