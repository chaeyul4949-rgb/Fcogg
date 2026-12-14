// 브롤스타즈 공식 API 중계 (/api/bs?p=/players/%23TAG)
// - API 키는 코드에 넣지 않고 Vercel 환경변수 BS_API_KEY 로만 읽는다.
// - 공식 API 키는 고정 IP에 묶이는데 Vercel은 IP가 매번 바뀌므로,
//   기본으로 RoyaleAPI 프록시(bsproxy.royaleapi.dev)를 거친다.
//   키를 만들 때 허용 IP에 45.79.218.79 를 넣으면 된다.
const BASE = (process.env.BS_API_BASE || 'https://bsproxy.royaleapi.dev/v1').replace(/\/$/, '');

// 허용 경로와 캐시 시간(초)
const ROUTES = [
  [/^\/players\/%23[0-9A-Z]{3,15}$/, 60],
  [/^\/players\/%23[0-9A-Z]{3,15}\/battlelog$/, 60],
  [/^\/clubs\/%23[0-9A-Z]{3,15}$/, 120],
  [/^\/rankings\/[a-z]{2,6}\/(players|clubs)$/, 600],
  [/^\/rankings\/[a-z]{2,6}\/brawlers\/\d{8}$/, 600],
  [/^\/brawlers$/, 86400],
  [/^\/events\/rotation$/, 300],
];

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const p = String((req.query && req.query.p) || '');
  const route = ROUTES.find(([re]) => re.test(p));
  if (!route) return res.status(400).send(JSON.stringify({ reason: 'badPath' }));
  if (!process.env.BS_API_KEY) return res.status(500).send(JSON.stringify({ reason: 'noKey' }));

  const url = BASE + p + (p.startsWith('/rankings/') ? '?limit=200' : '');
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${process.env.BS_API_KEY}`, Accept: 'application/json' } });
    let body = await r.text();
    // 사이트에서 경기 기록을 볼 때마다, 그 경기에 나온 플레이어를 닉네임 데이터베이스에 추가한다 (응답은 기다리지 않음)
    if (r.ok && !req.query.names && p.endsWith('/battlelog') && process.env.TURSO_DATABASE_URL) {
      try {
        const rows = [];
        (JSON.parse(body).items || []).forEach((it) => {
          const bt = it.battle || {};
          (bt.teams || (bt.players ? [bt.players] : [])).forEach((t) => t.forEach((x) => { if (x.tag && x.name) rows.push([x.tag, x.name, 0, 0]); }));
        });
        require('@vercel/functions').waitUntil(require('./_db').addPlayers(rows).catch(() => {}));
      } catch (e) { /* 닉네임 저장 실패는 무시 */ }
    }
    // 플레이어 정보를 볼 때는 그 사람도 트로피·아이콘과 함께 추가
    if (r.ok && !req.query.builds && /^\/players\/%23[0-9A-Z]+$/.test(p) && process.env.TURSO_DATABASE_URL) {
      try {
        const pl = JSON.parse(body);
        const D = require('./_db');
        require('@vercel/functions').waitUntil(D.addPlayers([[pl.tag, pl.name, pl.trophies, pl.icon && pl.icon.id]])
          // 그 사람의 클럽도 이름 검색용으로 저장 (태그·이름만 있음)
          .then(() => (pl.club && pl.club.tag ? D.addClubs([[pl.club.tag, pl.club.name, 0, 0, 0]]) : 0)).catch(() => {}));
      } catch (e) { /* 무시 */ }
    }
    // 클럽 정보를 볼 때는 그 클럽을 클럽 검색 데이터베이스에 저장
    if (r.ok && /^\/clubs\/%23[0-9A-Z]+$/.test(p) && process.env.TURSO_DATABASE_URL) {
      try {
        const c = JSON.parse(body);
        require('@vercel/functions').waitUntil(require('./_db').addClubs([[c.tag, c.name, c.trophies, (c.members || []).length, c.badgeId]]).catch(() => {}));
      } catch (e) { /* 무시 */ }
    }
    // 닉네임 목록 수집용(tools/crawl-names.js): 경기 기록에서 플레이어 태그·이름만 돌려줘 전송량을 줄인다
    if (r.ok && req.query.names === '1' && p.endsWith('/battlelog')) {
      const seen = {};
      (JSON.parse(body).items || []).forEach((it) => {
        const bt = it.battle || {};
        (bt.teams || (bt.players ? [bt.players] : [])).forEach((t) => t.forEach((x) => { if (x.tag && x.name) seen[x.tag] = x.name; }));
      });
      body = JSON.stringify({ players: Object.entries(seen) });
    }
    // 가젯·스타파워 추천 통계 수집용(tools/crawl-builds.js): 플레이어의 브롤러별 보유 아이템만 돌려준다
    if (r.ok && req.query.builds === '1' && /^\/players\/%23[0-9A-Z]+$/.test(p)) {
      const pl = JSON.parse(body);
      const ids = (a) => (a || []).map((x) => x.id);
      body = JSON.stringify({ t: pl.trophies, b: (pl.brawlers || []).map((b) => [b.id, b.power, b.trophies, ids(b.gadgets), ids(b.starPowers), ids(b.gears)]) });
    }
    res.setHeader('Cache-Control', r.ok ? `public, s-maxage=${route[1]}, stale-while-revalidate=${route[1] * 5}` : 'public, s-maxage=30');
    return res.status(r.status).send(body);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).send(JSON.stringify({ reason: 'upstream' }));
  }
};
