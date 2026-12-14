// 매일 자동 수집 (/api/cron, vercel.json 의 crons 로 하루 한 번 실행)
//   무작위 플레이어들의 최근 경기 기록을 받아, 함께 경기한 플레이어를 데이터베이스에 추가한다.
//   절반은 기존 목록(data/names)에서, 절반은 데이터베이스에 최근 추가된 사람에서 골라 점점 넓게 퍼진다.
const zlib = require('zlib');
const { db, addPlayers, usedToday, count, DAILY_MAX } = require('./_db');

const BASE = (process.env.BS_API_BASE || 'https://bsproxy.royaleapi.dev/v1').replace(/\/$/, '');
const TIME_LIMIT = Number(process.env.CRON_SECONDS || 240) * 1000;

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
  return res.status(200).send(JSON.stringify({ battlelogs: done, added, usedToday: used, dailyMax: DAILY_MAX, total: await count(), seconds: Math.round((Date.now() - started) / 1000) }));
};
