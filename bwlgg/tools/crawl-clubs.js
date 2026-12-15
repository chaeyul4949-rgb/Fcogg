// 클럽·플레이어 대량 수집 (사이트를 거치지 않고 브롤스타즈 API를 바로 부른다)
//   공식 API에는 클럽 목록·이름 검색이 없어서, 플레이어 정보(/players/태그 → club)로 클럽을 찾고
//   찾은 클럽(/clubs/태그)의 멤버로 플레이어를 넓힌다. 경기 기록으로 새 플레이어도 찾는다.
// 사용 (bwlgg 폴더에서):
//   BS_API_KEY=키 WORK=/tmp/bwl-crawl HOURS=2 node --max-old-space-size=8192 tools/crawl-clubs.js
//   - 중간에 멈춰도 WORK 에 받은 것이 쌓여 있어 이어서 받는다.
//   - 끝날 때마다 data/clubs.json.gz 를 새로 만든다. EXPORT_NAMES=1 이면 data/names 도 새로 만든다.
//   - Turso 에는 넣지 않는다 (무료 쓰기 한도).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');

const BASE = (process.env.BS_API_BASE || 'https://bsproxy.royaleapi.dev/v1').replace(/\/$/, '');
const KEY = process.env.BS_API_KEY || 'proxy-injected';
// SITE=https://bwlgg.xyz 를 주면 키 없이 사이트의 /api/bs 를 거친다 (Vercel 무료 한도 때문에 RPS 를 낮게)
const SITE = (process.env.SITE || '').replace(/\/$/, '');
const ROOT = path.resolve(__dirname, '..');
const WORK = process.env.WORK || path.join(require('os').tmpdir(), 'bwl-crawl');
const CONC = Number(process.env.CONC || 12);
const RPS = Number(process.env.RPS || 25); // 초당 최대 요청 수 (API 속도 한도를 지키려고)
const HOURS = Number(process.env.HOURS || 2);
const SHARDS = 4096;

const normName = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
function coreName(s) {
  let n = normName(s);
  if (n.includes('|')) n = n.slice(n.lastIndexOf('|') + 1);
  const c = n.replace(/[^\p{L}\p{N}]/gu, '');
  return c || normName(s);
}
const plain = (x) => String(x || '').replace(/<\/?c[0-9a-fA-F]*>/g, '').trim();
const T = (t) => String(t || '').replace('#', '').toUpperCase();
function shardOf(norm) {
  const cs = Array.from(norm).slice(0, 2).map((c) => c.codePointAt(0));
  return ((cs[0] || 0) * 131 + (cs[1] || 0)) % SHARDS;
}

// 초당 요청 수 제한 + 429 이면 잠깐 쉬기
let tokens = RPS, pauseUntil = 0;
setInterval(() => { tokens = RPS; }, 1000).unref();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const stat = { req: 0, ok: 0, e404: 0, e429: 0, err: 0 };
async function api(p) {
  for (let i = 0; i < 5; i++) {
    while (tokens <= 0 || Date.now() < pauseUntil) await wait(50);
    tokens--; stat.req++;
    try {
      const r = SITE
        ? await fetch(`${SITE}/api/bs?p=${encodeURIComponent(p.replace(/\/battlelog$/, '/battlelog'))}${p.endsWith('/battlelog') ? '&names=1' : ''}`)
        : await fetch(BASE + p, { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
      if (r.ok) { stat.ok++; return await r.json(); }
      if (r.status === 404) { stat.e404++; return null; }
      if (r.status === 429) { stat.e429++; pauseUntil = Date.now() + 5000; continue; }
      if (r.status === 403) throw new Error('403 키 문제: ' + (await r.text()));
      stat.err++;
    } catch (e) { if (String(e.message).startsWith('403')) throw e; stat.err++; }
    await wait(1000 * (i + 1));
  }
  return null;
}

// ---- 상태 ----
const players = new Map(); // 태그 -> [이름, 트로피, 아이콘]
const clubs = new Map();   // 태그 -> [이름, 트로피, 멤버 수]  (트로피·멤버 0 = 아직 클럽 정보를 안 받음)
const clubDone = new Set(); // 클럽 정보를 받은 클럽
const profiled = new Set(); // 플레이어 정보를 받은 플레이어
const inClub = new Set();   // 클럽 멤버로 확인된 플레이어 (따로 정보를 안 받아도 됨)
const blDone = new Set();   // 경기 기록을 받은 플레이어

const addPlayer = (tag, name, tr, icon) => {
  const t = T(tag); name = plain(name); if (!t || !name) return;
  const o = players.get(t);
  players.set(t, [name, tr || (o && o[1]) || 0, icon || (o && o[2]) || 0]);
};
const addClub = (tag, name, tr, mc) => {
  const t = T(tag); name = plain(name); if (!t || !name) return;
  const o = clubs.get(t);
  if (!o || tr || mc) clubs.set(t, [name, tr || (o && o[1]) || 0, mc || (o && o[2]) || 0]);
};

async function readLines(file, fn) {
  if (!fs.existsSync(file)) return;
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const l of rl) if (l) { try { fn(JSON.parse(l)); } catch (e) { /* 끊긴 줄 */ } }
}

async function load() {
  fs.mkdirSync(WORK, { recursive: true });
  // 기존 닉네임 목록 (data/names): [태그, 이름, 트로피÷100, 아이콘-28000000]
  for (let i = 0; i < SHARDS; i++) {
    const f = path.join(ROOT, 'data', 'names', `${i}.gz`);
    if (!fs.existsSync(f)) continue;
    for (const r of JSON.parse(zlib.gunzipSync(fs.readFileSync(f)))) if (!players.has(r[0])) players.set(r[0], [r[1], (r[2] || 0) * 100, r[3] ? r[3] + 28000000 : 0]);
  }
  // 기존 클럽 목록 (data/clubs.json.gz): [태그, 이름, 트로피, 멤버 수]
  const cf = path.join(ROOT, 'data', 'clubs.json.gz');
  const seedClubs = [];
  if (fs.existsSync(cf)) for (const c of JSON.parse(zlib.gunzipSync(fs.readFileSync(cf))).clubs) { addClub(c[0], c[1], c[2], c[3]); seedClubs.push(T(c[0])); }
  // 지난번에 받은 것
  await readLines(path.join(WORK, 'c.jsonl'), (c) => {
    clubDone.add(c.t); addClub(c.t, c.n, c.tr, c.m.length);
    c.m.forEach(([t, n, tr, ic]) => { addPlayer(t, n, tr, ic); inClub.add(t); });
  });
  await readLines(path.join(WORK, 'p.jsonl'), ([t, n, tr, ic, ct, cn]) => { profiled.add(t); addPlayer(t, n, tr, ic); if (ct) addClub(ct, cn, 0, 0); });
  await readLines(path.join(WORK, 'b.jsonl'), (b) => { blDone.add(b.t); b.p.forEach(([t, n]) => addPlayer(t, n, 0, 0)); });
  console.log(`불러옴: 플레이어 ${players.size}, 클럽 ${clubs.size} (받은 클럽 ${clubDone.size}, 받은 플레이어 ${profiled.size}, 경기 기록 ${blDone.size})`);
  return seedClubs;
}

// ---- 내보내기 ----
function exportClubs() {
  const list = [...clubs.entries()].map(([t, [n, tr, mc]]) => [t, n, tr, mc]).sort((a, b) => b[2] - a[2] || b[3] - a[3]);
  const out = path.join(ROOT, 'data', 'clubs.json.gz');
  fs.writeFileSync(out + '.tmp', zlib.gzipSync(JSON.stringify({ updated: new Date().toISOString().slice(0, 10), clubs: list }), { level: 9 }));
  fs.renameSync(out + '.tmp', out);
  console.log(`clubs.json.gz: 클럽 ${list.length}개, ${(fs.statSync(out).size / 1048576).toFixed(1)}MB`);
}
// crawl-names.js 와 같은 형식
function exportNames() {
  const shards = Array.from({ length: SHARDS }, () => []);
  for (const [t, [name, tr, icon]] of players) {
    const n = normName(name); if (!n) continue;
    const row = [t, name, Math.round((tr || 0) / 100), icon ? icon - 28000000 : 0];
    while (row.length > 2 && !row[row.length - 1]) row.pop();
    const a = shardOf(n), b = shardOf(coreName(name));
    shards[a].push(row);
    if (b !== a) shards[b].push(row);
  }
  const OUT = path.join(ROOT, 'data', 'names');
  shards.forEach((s, i) => { s.sort((a, b) => (b[2] || 0) - (a[2] || 0)); fs.writeFileSync(path.join(OUT, `${i}.gz`), zlib.gzipSync(JSON.stringify(s), { level: 9 })); });
  fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify({ updated: new Date().toISOString(), players: players.size, clubs: clubs.size, shards: SHARDS }));
  console.log(`data/names: 플레이어 ${players.size}명`);
}

async function main() {
  const seedClubs = await load();
  const cOut = fs.createWriteStream(path.join(WORK, 'c.jsonl'), { flags: 'a' });
  const pOut = fs.createWriteStream(path.join(WORK, 'p.jsonl'), { flags: 'a' });
  const bOut = fs.createWriteStream(path.join(WORK, 'b.jsonl'), { flags: 'a' });

  // 할 일 줄: 1) 아직 안 받은 클럽  2) 클럽을 모르는 플레이어(트로피 높은 순)  3) 가끔 경기 기록으로 새 플레이어 찾기
  // 이미 목록에 있는 클럽(랭킹 클럽)은 멤버도 data/names 에 있으니 REFRESH=1 일 때만 다시 받는다
  const seedSet = new Set(seedClubs);
  const clubQ = [...clubs.keys()].filter((t) => !clubDone.has(t) && (process.env.REFRESH === '1' || !seedSet.has(t)));
  // 플레이어: 경기 기록에서만 나온 사람(트로피 모름 = 랭킹·클럽 목록 밖일 가능성이 큼)을 먼저, 그다음 트로피 높은 순 (pop() 으로 뒤에서부터)
  const rest = [...players.entries()].filter(([t]) => !profiled.has(t) && !inClub.has(t));
  const playerQ = [...rest.filter((x) => x[1][1]).sort((a, b) => a[1][1] - b[1][1]), ...rest.filter((x) => !x[1][1])].map(([t]) => t);
  const blPool = [...profiled];
  console.log(`할 일: 클럽 ${clubQ.length}, 플레이어 ${playerQ.length}`);

  const end = Date.now() + HOURS * 3600000;
  let n = 0, newClubs = 0, newPlayers = 0;
  const before = players.size;
  const step = async () => {
    if (clubQ.length) {
      const tag = clubQ.pop(); if (clubDone.has(tag)) return;
      const c = await api(`/clubs/${encodeURIComponent('#' + tag)}`);
      clubDone.add(tag);
      const m = ((c && c.members) || []).map((x) => [T(x.tag), plain(x.name), x.trophies || 0, (x.icon && x.icon.id) || 0]);
      cOut.write(JSON.stringify({ t: tag, n: c ? plain(c.name) : '', tr: (c && c.trophies) || 0, m }) + '\n');
      if (c) addClub(tag, c.name, c.trophies, m.length);
      m.forEach(([t, nm, tr, ic]) => { addPlayer(t, nm, tr, ic); inClub.add(t); });
    } else if (n % 5 === 4 && blPool.length) {
      const tag = blPool[Math.floor(Math.random() * blPool.length)]; if (blDone.has(tag)) return;
      const r = await api(`/players/${encodeURIComponent('#' + tag)}/battlelog`);
      blDone.add(tag);
      const seen = {};
      ((r && r.players) || []).forEach(([t, nm]) => { seen[T(t)] = plain(nm); }); // SITE 모드(names=1)
      ((r && r.items) || []).forEach((it) => { const bt = it.battle || {}; (bt.teams || (bt.players ? [bt.players] : [])).forEach((tm) => tm.forEach((x) => { if (x.tag && x.name) seen[T(x.tag)] = plain(x.name); })); });
      const ps = Object.entries(seen);
      bOut.write(JSON.stringify({ t: tag, p: ps }) + '\n');
      ps.forEach(([t, nm]) => { if (!players.has(t)) { addPlayer(t, nm, 0, 0); playerQ.unshift(t); } });
    } else if (playerQ.length) {
      const tag = playerQ.pop(); if (profiled.has(tag) || inClub.has(tag)) return;
      const p = await api(`/players/${encodeURIComponent('#' + tag)}`);
      profiled.add(tag); blPool.push(tag);
      if (!p) { pOut.write(JSON.stringify([tag]) + '\n'); return; }
      const ct = p.club && p.club.tag ? T(p.club.tag) : '';
      pOut.write(JSON.stringify([tag, plain(p.name), p.trophies || 0, (p.icon && p.icon.id) || 0, ct, ct ? plain(p.club.name) : '']) + '\n');
      addPlayer(tag, p.name, p.trophies, p.icon && p.icon.id);
      if (ct && !clubs.has(ct)) { addClub(ct, p.club.name, 0, 0); clubQ.push(ct); newClubs++; }
    } else await wait(1000);
  };

  const timer = setInterval(() => {
    console.log(`${new Date().toISOString().slice(11, 19)} 요청 ${stat.req} (성공 ${stat.ok}, 없음 ${stat.e404}, 429 ${stat.e429}, 오류 ${stat.err}) | 클럽 ${clubs.size} (+${newClubs}, 남은 ${clubQ.length}) | 플레이어 ${players.size} (+${players.size - before}, 남은 ${playerQ.length})`);
  }, 60000);
  let fatal = null;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (Date.now() < end && !fatal && (clubQ.length || playerQ.length)) {
      n++;
      try { await step(); } catch (e) { fatal = e; }
    }
  }));
  clearInterval(timer);
  await Promise.all([cOut, pOut, bOut].map((s) => new Promise((r) => s.end(r))));
  if (fatal) console.error('멈춤:', fatal.message);
  exportClubs();
  if (process.env.EXPORT_NAMES === '1') exportNames();
  console.log(`끝: 요청 ${stat.req}, 클럽 ${clubs.size}, 플레이어 ${players.size}`);
  if (fatal) process.exit(2);
}

main().catch((e) => { console.error(e); process.exit(1); });
