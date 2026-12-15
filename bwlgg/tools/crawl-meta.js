// 브롤러 티어(승률·픽률) 통계 만들기 → data/meta.json
//   무작위 플레이어들의 최근 경기 기록을 받아, 모드·맵별로 브롤러가 몇 번 나왔고 몇 번 이겼는지 센다.
//   같은 경기를 여러 사람 기록에서 보면 한 번만 센다.
// 사용 (bwlgg 폴더에서): BS_API_KEY=키 PLAYERS=30000 node tools/crawl-meta.js
//   - 플레이어는 data/names 에서 트로피가 있는 사람을 무작위로 고른다.
//   - 받은 기록은 WORK/meta-battles.jsonl 에 쌓여 이어 받을 수 있다.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');

const BASE = (process.env.BS_API_BASE || 'https://bsproxy.royaleapi.dev/v1').replace(/\/$/, '');
const KEY = process.env.BS_API_KEY || 'proxy-injected';
const ROOT = path.resolve(__dirname, '..');
const WORK = process.env.WORK || path.join(require('os').tmpdir(), 'bwl-crawl');
const N = Number(process.env.PLAYERS || 30000);
const CONC = Number(process.env.CONC || 8);
const DAYS = Number(process.env.DAYS || 14); // 이보다 오래된 경기는 빼서 지금 메타만 본다
const SHARDS = 4096;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(p) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(BASE + p, { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
      if (r.ok) return await r.json();
      if (r.status === 404) return null;
      if (r.status === 403) throw new Error('403 ' + (await r.text()));
      if (r.status === 429) await wait(5000);
    } catch (e) { if (String(e.message).startsWith('403')) throw e; }
    await wait(1000 * (i + 1));
  }
  return null;
}

async function main() {
  fs.mkdirSync(WORK, { recursive: true });
  const outFile = path.join(WORK, 'meta-battles.jsonl');
  const done = new Set();
  if (fs.existsSync(outFile)) {
    const rl = readline.createInterface({ input: fs.createReadStream(outFile), crlfDelay: Infinity });
    for await (const l of rl) if (l) { try { done.add(JSON.parse(l).t); } catch (e) { /* 끊긴 줄 */ } }
  }
  // 후보: 트로피를 아는 플레이어 (조각마다 몇 명씩 골고루)
  const cands = [];
  for (let i = 0; i < SHARDS; i++) {
    const f = path.join(ROOT, 'data', 'names', `${i}.gz`);
    if (!fs.existsSync(f)) continue;
    const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(f))).filter((r) => r[2]);
    for (let j = 0; j < 40 && rows.length; j++) cands.push(rows[Math.floor(Math.random() * rows.length)][0]);
  }
  const todo = [...new Set(cands)].filter((t) => !done.has(t)).sort(() => Math.random() - 0.5).slice(0, Math.max(0, N - done.size));
  console.log(`경기 기록 ${todo.length}명 받는 중 (이미 ${done.size}명)`);
  const out = fs.createWriteStream(outFile, { flags: 'a' });
  let i = 0, n = 0;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (i < todo.length) {
      const tag = todo[i++];
      const r = await api(`/players/${encodeURIComponent('#' + tag)}/battlelog`);
      // 필요한 것만 줄여서 저장: [시간, 모드, 맵, 종류, 결과정보, 팀들[[브롤러id...]...]]
      const items = ((r && r.items) || []).map((it) => {
        const bt = it.battle || {};
        const teams = bt.teams || (bt.players ? bt.players.map((p) => [p]) : []);
        const me = teams.findIndex((t) => t.some((p) => p.tag === '#' + tag));
        return [it.battleTime, (it.event && it.event.mode) || bt.mode, it.event && it.event.map, bt.type, bt.result || null, bt.rank || null, me,
          teams.map((t) => t.map((p) => (p.brawler && p.brawler.id) || 0)), teams.map((t) => t.map((p) => p.tag).join(',')).join('|')];
      });
      out.write(JSON.stringify({ t: tag, b: items }) + '\n');
      if (++n % 1000 === 0) console.log(`  ${n}/${todo.length}`);
    }
  }));
  await new Promise((r) => out.end(r));

  // 집계
  const since = Date.now() - DAYS * 86400000;
  const seen = new Set();
  const stat = { all: { g: 0, b: {} }, modes: {}, maps: {} };
  const add = (s, id, win, newGame) => { const x = s.b[id] || (s.b[id] = [0, 0, 0]); x[0]++; if (win) x[1]++; if (newGame) x[2]++; };
  let games = 0;
  const rl = readline.createInterface({ input: fs.createReadStream(outFile), crlfDelay: Infinity });
  for await (const l of rl) {
    if (!l) continue;
    let rec; try { rec = JSON.parse(l); } catch (e) { continue; }
    for (const [time, mode, map, type, result, rank, me, teams, key] of rec.b) {
      if (!mode || !teams.length || type === 'friendly') continue;
      const t = Date.UTC(+time.slice(0, 4), +time.slice(4, 6) - 1, +time.slice(6, 8));
      if (t < since) continue;
      const k = time + '|' + key;
      if (seen.has(k)) continue;
      seen.add(k);
      // 팀별 승패
      let wins;
      if (result === 'victory' || result === 'defeat') {
        if (teams.length !== 2 || me < 0) continue;
        wins = teams.map((_, i) => (i === me) === (result === 'victory'));
      } else if (rank && me >= 0 && /showdown/i.test(mode)) {
        // 쇼다운: 기록을 준 사람 팀 하나만 알 수 있다
        const cut = teams[0].length === 1 ? 4 : 2;
        wins = teams.map((_, i) => (i === me ? rank <= cut : null));
      } else continue;
      games++;
      const scopes = [stat.all, stat.modes[mode] || (stat.modes[mode] = { g: 0, b: {} })];
      if (map) scopes.push(stat.maps[map] || (stat.maps[map] = { mode, g: 0, b: {} }));
      scopes.forEach((s) => s.g++);
      const inGame = new Set();
      teams.forEach((tm, ti) => {
        if (wins[ti] == null) return;
        tm.forEach((id) => {
          if (!id) return;
          const first = !inGame.has(id); inGame.add(id);
          scopes.forEach((s) => add(s, id, wins[ti], first));
        });
      });
    }
  }
  // 저장: { 브롤러id: [나온 횟수, 이긴 횟수, 나온 경기 수] }, 표본이 적은 맵은 뺀다
  const maps = {};
  for (const [m, s] of Object.entries(stat.maps)) if (s.g >= 200) maps[m] = s;
  const meta = { updated: new Date().toISOString(), days: DAYS, players: done.size + n, games, all: stat.all, modes: stat.modes, maps };
  fs.writeFileSync(path.join(ROOT, 'data', 'meta.json'), JSON.stringify(meta));
  console.log(`완료: 경기 ${games}개, 모드 ${Object.keys(stat.modes).length}, 맵 ${Object.keys(maps).length}, ${(fs.statSync(path.join(ROOT, 'data', 'meta.json')).size / 1024).toFixed(0)}KB`);
}

main().catch((e) => { console.error(e); process.exit(1); });
