// 닉네임 데이터베이스(Turso) 공통 코드. 파일 이름이 _ 로 시작해서 주소로 열리지 않는다.
//   players: 매일 자동 수집(api/cron.js)과 사이트에서 본 경기 기록(api/bs.js)으로 새로 찾은 플레이어
//   기존 약 486만 명은 사이트 파일(data/names)에 있다.
// Turso 무료 플랜은 한 달에 1,000만 줄까지만 쓸 수 있어서, 하루에 새로 넣는 수를 DAILY_MAX 로 제한한다.
const { createClient } = require('@libsql/client/web');

const DAILY_MAX = Number(process.env.NAMES_DAILY_MAX || 250000);
let client = null, ready = null;

const normName = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
// 'KR|모카', '🌸모카★' → '모카' (index.html, tools/crawl-names.js 와 같은 규칙)
function coreName(s) {
  let n = normName(s);
  if (n.includes('|')) n = n.slice(n.lastIndexOf('|') + 1);
  const c = n.replace(/[^\p{L}\p{N}]/gu, '');
  return c || normName(s);
}
const plain = (x) => String(x || '').replace(/<\/?c[0-9a-fA-F]*>/g, '').trim();

function db() {
  if (!process.env.TURSO_DATABASE_URL) return null;
  if (!client) {
    client = createClient({ url: process.env.TURSO_DATABASE_URL.replace(/^libsql:/, 'https:'), authToken: process.env.TURSO_AUTH_TOKEN });
    ready = client.batch([
      'CREATE TABLE IF NOT EXISTS players (tag TEXT PRIMARY KEY, name TEXT NOT NULL, core TEXT NOT NULL, trophies INTEGER NOT NULL DEFAULT 0, icon INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0)',
      'CREATE INDEX IF NOT EXISTS players_core ON players(core)',
      'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL DEFAULT 0)',
    ], 'write').catch((e) => { client = null; throw e; });
  }
  return client;
}

const today = () => new Date().toISOString().slice(0, 10);
async function usedToday() {
  const c = db(); await ready;
  const r = await c.execute({ sql: 'SELECT v FROM meta WHERE k = ?', args: ['w:' + today()] });
  return r.rows.length ? Number(r.rows[0].v) : 0;
}

// rows: [[태그(#포함 가능), 닉네임, 트로피, 아이콘id], ...] → 새로 들어간 수
async function addPlayers(rows) {
  const c = db(); if (!c || !rows.length) return 0;
  await ready;
  const left = DAILY_MAX - (await usedToday());
  if (left <= 0) return 0;
  const now = Math.floor(Date.now() / 1000);
  const uniq = new Map();
  for (const [tag, name, tr, icon] of rows) {
    const t = String(tag || '').replace('#', '').toUpperCase(); const n = plain(name);
    if (t && n) uniq.set(t, [t, n, coreName(n), tr || 0, icon || 0, now]);
  }
  const list = [...uniq.values()].slice(0, left);
  let added = 0;
  for (let i = 0; i < list.length; i += 200) {
    const part = list.slice(i, i + 200);
    const r = await c.execute({
      sql: 'INSERT INTO players (tag, name, core, trophies, icon, seen) VALUES ' + part.map(() => '(?,?,?,?,?,?)').join(',')
        // 전적을 직접 조회해서 트로피를 아는 경우에만 갱신 (전투 기록에서 온 행은 트로피가 0이라 건드리지 않음)
        + ' ON CONFLICT(tag) DO UPDATE SET name = excluded.name, core = excluded.core, trophies = excluded.trophies, icon = excluded.icon, seen = excluded.seen WHERE excluded.trophies > 0',
      args: part.flat(),
    });
    added += r.rowsAffected || 0;
  }
  if (added) await c.execute({ sql: 'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = v + excluded.v', args: ['w:' + today(), added] });
  return added;
}

// 핵심 이름이 q 로 시작하는 플레이어 (색인 범위 검색이라 읽는 줄 수가 적다)
async function search(q, limit = 500) {
  const c = db(); if (!c) return [];
  await ready;
  const k = coreName(q);
  if (!k) return [];
  const r = await c.execute({ sql: 'SELECT tag, name, trophies, icon FROM players WHERE core >= ? AND core < ? LIMIT ?', args: [k, k + '￿', limit] });
  return r.rows.map((x) => [x.tag, x.name, Number(x.trophies), Number(x.icon)]);
}

async function count() {
  const c = db(); if (!c) return 0;
  await ready;
  const r = await c.execute('SELECT COUNT(*) AS n FROM players');
  return Number(r.rows[0].n);
}

module.exports = { db, addPlayers, search, count, usedToday, coreName, DAILY_MAX };
