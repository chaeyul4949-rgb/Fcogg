// 매일 자동 수집 (/api/cron, vercel.json 의 crons 로 하루 한 번 실행)
//   무작위 플레이어들의 최근 경기 기록을 받아, 함께 경기한 플레이어를 데이터베이스에 추가한다.
//   절반은 기존 목록(data/names)에서, 절반은 데이터베이스에 최근 추가된 사람에서 골라 점점 넓게 퍼진다.
//   클럽 검색용으로 나라별 클럽 랭킹도 매일 몇 나라씩 돌아가며 받아 저장한다.
const zlib = require('zlib');
const { db, addPlayers, addClubs, usedToday, count, DAILY_MAX } = require('./_db');

const BASE = (process.env.BS_API_BASE || 'https://bsproxy.royaleapi.dev/v1').replace(/\/$/, '');
const TIME_LIMIT = Number(process.env.CRON_SECONDS || 240) * 1000;
// 클럽 랭킹을 받을 나라 (ISO 3166). global·kr 은 매일, 나머지는 하루 CLUB_COUNTRIES 곳씩 돌아가며
const COUNTRIES = 'ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bl bm bn bo bq br bs bt bv bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg eh er es et fi fj fk fm fo fr ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mf mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug um us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw'.split(' ').filter((c) => c !== 'kr');
const CLUB_COUNTRIES = Number(process.env.CLUB_COUNTRIES || 25);
// 랭킹 밖 작은 클럽도 찾으려고, 무작위 플레이어 정보를 받아 그 사람의 클럽을 저장한다
const CLUB_PLAYERS = Number(process.env.CLUB_PLAYERS || 1500);

async function playerClubs(tags, until) {
  const rows = [];
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (i < tags.length && Date.now() < until) {
      const tag = tags[i++];
      try {
        const r = await fetch(`${BASE}/players/${encodeURIComponent('#' + tag.replace('#', ''))}`, { headers: { Authorization: `Bearer ${process.env.BS_API_KEY}` } });
        if (!r.ok) continue;
        const p = await r.json(); done++;
        if (p.club && p.club.tag) rows.push([p.club.tag, p.club.name, 0, 0, 0]);
      } catch (e) { /* 건너뜀 */ }
    }
  }));
  return { players: done, clubs: rows.length, added: await addClubs(rows) };
}

// 사이트의 클럽 목록 파일(data/clubs.json.gz)을 클럽 데이터베이스에 하루 SEED_PER_DAY 개씩 옮긴다
//   어디까지 넣었는지는 meta 표의 'clubseed' 에 적어 두고, 끝까지 가면 처음부터 다시 돈다(트로피·멤버 수 갱신)
const SEED_PER_DAY = Number(process.env.CLUB_SEED_PER_DAY || 60000);
async function seedClubs(site) {
  const r = await fetch(`${site}/data/clubs.json.gz`);
  if (!r.ok) return null;
  const list = JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString()).clubs || [];
  if (!list.length) return null;
  const c = db();
  const m = await c.execute({ sql: 'SELECT v FROM meta WHERE k = ?', args: ['clubseed'] });
  let from = m.rows.length ? Number(m.rows[0].v) : 0;
  if (from >= list.length) from = 0;
  const part = list.slice(from, from + SEED_PER_DAY);
  const added = await addClubs(part.map(([t, n, tr, mc]) => [t, n, tr, mc, 0]));
  await c.execute({ sql: 'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', args: ['clubseed', from + part.length] });
  return { from, to: from + part.length, of: list.length, added };
}

async function clubRankings() {
  const day = Math.floor(Date.now() / 86400000);
  const start = (day * CLUB_COUNTRIES) % COUNTRIES.length;
  const list = ['global', 'kr', ...Array.from({ length: CLUB_COUNTRIES }, (_, i) => COUNTRIES[(start + i) % COUNTRIES.length])];
  const rows = [];
  let i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < list.length) {
      const cc = list[i++];
      try {
        const r = await fetch(`${BASE}/rankings/${cc}/clubs?limit=200`, { headers: { Authorization: `Bearer ${process.env.BS_API_KEY}` } });
        if (!r.ok) continue;
        for (const x of (await r.json()).items || []) rows.push([x.tag, x.name, x.trophies, x.memberCount, x.badgeId]);
      } catch (e) { /* 다음 나라 */ }
    }
  }));
  return { countries: list.length, clubs: rows.length, added: await addClubs(rows) };
}

async function battlelog(tag) {
  const r = await fetch(`${BASE}/players/${encodeURIComponent('#' + tag.replace('#', ''))}/battlelog`, { headers: { Authorization: `Bearer ${process.env.BS_API_KEY}` } });
  if (!r.ok) return [];
  const out = [];
  for (const it of (await r.json()).items || []) {
    const bt = it.battle || {};
    (bt.teams || (bt.players ? [bt.players] : [])).forEach((t) => t.forEach((p) => { if (p.tag && p.name) out.push([p.tag, p.name, 0, 0]); }));
  }
  return out;
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  // Vercel 크론 또는 CRON_SECRET 을 아는 요청만
  const ua = String(req.headers['user-agent'] || '');
  const okSecret = process.env.CRON_SECRET && req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
  if (!ua.startsWith('vercel-cron') && !okSecret) return res.status(401).send(JSON.stringify({ reason: 'forbidden' }));
  if (!db() || !process.env.BS_API_KEY) return res.status(500).send(JSON.stringify({ reason: 'noDb' }));

  const started = Date.now();
  // 0) 클럽 랭킹 (먼저 해서 일일 상한을 플레이어가 다 쓰기 전에 넣는다)
  let clubs = null;
  try { clubs = await clubRankings(); } catch (e) { /* 다음 날 다시 */ }
  let clubSeed = null;
  try { clubSeed = await seedClubs(`https://${req.headers.host}`); } catch (e) { /* 다음 날 다시 */ }
  const site = `https://${req.headers.host}`;
  const pick = new Set();
  // 1) 기존 목록에서 무작위
  for (let i = 0; i < 12; i++) {
    try {
      const r = await fetch(`${site}/data/names/${Math.floor(Math.random() * 4096)}.gz`);
      const rows = JSON.parse(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString());
      for (let j = 0; j < 150 && rows.length; j++) pick.add(rows[Math.floor(Math.random() * rows.length)][0]);
    } catch (e) { /* 다음 조각 */ }
  }
  // 2) 데이터베이스에 최근 들어온 사람에서 무작위
  try {
    const r = await db().execute('SELECT tag FROM players ORDER BY seen DESC LIMIT 3000');
    const tags = r.rows.map((x) => x.tag);
    for (let j = 0; j < 1800 && tags.length; j++) pick.add(tags[Math.floor(Math.random() * tags.length)]);
  } catch (e) { /* 처음에는 비어 있다 */ }

  // 3) 플레이어 정보로 클럽 찾기 (시간의 1/4 안에서)
  let clubsFromPlayers = null;
  try { clubsFromPlayers = await playerClubs([...pick].slice(0, CLUB_PLAYERS), started + TIME_LIMIT / 4); } catch (e) { /* 다음 날 다시 */ }

  const queue = [...pick];
  let done = 0, added = 0, buffer = [];
  const flush = async () => { const b = buffer; buffer = []; if (b.length) added += await addPlayers(b); };
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (queue.length && Date.now() - started < TIME_LIMIT) {
      const tag = queue.pop();
      try { buffer.push(...(await battlelog(tag))); done++; } catch (e) { /* 건너뜀 */ }
      if (buffer.length >= 3000) await flush();
    }
  }));
  await flush();
  const used = await usedToday();
  return res.status(200).send(JSON.stringify({ clubs, clubSeed, clubsFromPlayers, battlelogs: done, added, usedToday: used, dailyMax: DAILY_MAX, total: await count(), seconds: Math.round((Date.now() - started) / 1000) }));
};
