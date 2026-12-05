// 공유 링크(/s/태그) 미리보기: 카카오톡·디스코드 등에 이름·트로피·성장도·최근 승률이 담긴 카드가 뜨게 한다.
// 사람이 열면 바로 그 플레이어의 전적 화면(/#p/태그)으로 넘어간다.
const BASE = (process.env.BS_API_BASE || 'https://bsproxy.royaleapi.dev/v1').replace(/\/$/, '');
const DATA = require('../data/brawlers.json');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n || 0).toLocaleString('ko-KR');
const cleanTag = (s) => String(s || '').toUpperCase().replace(/[#\s]/g, '').replace(/O/g, '0');
const brName = (id, fallback) => (DATA.brawlers.find((b) => b.id === id) || {}).name || fallback;

async function api(path) {
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${process.env.BS_API_KEY}` } });
  if (!r.ok) throw new Error('bs ' + r.status);
  return r.json();
}

// 사이트(index.html)의 계정 성장도와 같은 계산: 수집 · 스펙 · 푸시 · 프레스티지 평균
const GROWTH = [[85, '완성형 계정'], [70, '고성장 계정'], [50, '성장된 계정'], [30, '성장 중인 계정'], [12, '초반 성장 계정'], [0, '입문 계정']];
function growth(p) {
  const br = p.brawlers || [];
  const total = Math.max(DATA.brawlers.filter((b) => b.released).length || 110, br.length);
  const sum = (f) => br.reduce((s, b) => s + f(b), 0);
  const cap = (v) => Math.max(0, Math.min(1, v));
  const len = (a) => (a || []).length;
  const avgPower = br.length ? sum((b) => b.power) / br.length : 0;
  const prestige = p.totalPrestigeLevel != null ? p.totalPrestigeLevel : sum((b) => b.prestigeLevel || 0);
  const cats = [
    60 * cap(br.length / total) + 15 * cap(sum((b) => len(b.gadgets)) / (total * 2)) + 15 * cap(sum((b) => len(b.starPowers)) / (total * 2)) + 10 * cap(sum((b) => len(b.hyperCharges)) / (total * 0.8)),
    30 * cap(avgPower / 11) + 40 * cap(br.filter((b) => b.power >= 11).length / total) + 15 * cap(sum((b) => len(b.gears)) / (total * 2)) + 15 * cap(sum((b) => Object.values(b.buffies || {}).filter(Boolean).length) / (total * 3)),
    100 * cap(Math.sqrt((p.trophies || 0) / 300000)),
    100 * cap(Math.sqrt(prestige / (total * 3))),
  ].map(Math.round);
  const score = Math.round(cats.reduce((s, v) => s + v, 0) / 4);
  return { score, prestige, label: GROWTH.find((g) => score >= g[0])[1] };
}

function recent(items, tag) {
  let w = 0, l = 0, d = 0; const used = {};
  for (const it of items || []) {
    const bt = it.battle || {};
    const teams = bt.teams || (bt.players ? [bt.players] : []);
    let me = null; teams.forEach((t) => t.forEach((p) => { if (p.tag === tag) me = p; }));
    const br = me && (me.brawler || (me.brawlers && me.brawlers[0]));
    if (br) used[br.id] = (used[br.id] || 0) + 1;
    if (bt.result === 'victory') w++; else if (bt.result === 'defeat') l++;
    else if (bt.rank != null) { const cut = (bt.mode || (it.event || {}).mode) === 'soloShowdown' ? 4 : 2; bt.rank <= cut ? w++ : l++; }
    else d++;
  }
  const top = Object.entries(used).sort((a, b) => b[1] - a[1])[0];
  return { w, l, d, n: w + l + d, main: top ? Number(top[0]) : null };
}

module.exports = async (req, res) => {
  const tag = cleanTag(req.query && req.query.tag);
  const site = `https://${req.headers['x-forwarded-host'] || req.headers.host || 'bwlgg.xyz'}`;
  const target = tag ? `${site}/#p/${tag}` : `${site}/`;
  let title = 'BWL.GG | 브롤스타즈 전적 검색';
  let desc = '태그 하나로, 내 계정의 모든 것. 브롤스타즈 전적 검색 · 계정 성장도 · 랭킹 · 브롤러 도감';

  if (/^[0289PYLQGRJCUV]{3,14}$/.test(tag) && process.env.BS_API_KEY) {
    try {
      const enc = encodeURIComponent('#' + tag);
      const [p, log] = await Promise.race([
        Promise.all([api(`/players/${enc}`), api(`/players/${enc}/battlelog`).catch(() => ({ items: [] }))]),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
      ]);
      const g = growth(p);
      const r = recent(log.items, p.tag);
      title = `${p.name}님의 브롤스타즈 전적 | BWL.GG`;
      const parts = [`트로피 ${num(p.trophies)} (최고 ${num(p.highestTrophies)})`, `${g.label} ${g.score}점`];
      if (r.n) parts.push(`최근 ${r.n}경기 ${r.w}승 ${r.l}패 (승률 ${Math.round((r.w / r.n) * 100)}%)`);
      if (r.main) parts.push(`주력 ${brName(r.main, '')}`);
      if (g.prestige) parts.push(`프레스티지 ${num(g.prestige)}`);
      parts.push(`Lv.${p.expLevel}`);
      desc = parts.join(' · ');
    } catch (e) { /* API 실패 시 기본 문구 */ }
  }

  const selfUrl = tag ? `${site}/s/${tag}` : site;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
  res.status(200).send(`<!doctype html><html lang="ko"><head><meta charset="utf-8">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="BWL.GG">
<meta property="og:url" content="${esc(selfUrl)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${site}/brand/og-banner.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${site}/brand/og-banner.png">
</head><body style="background:#F5F5F7;color:#1D1D1F;font-family:sans-serif;text-align:center;padding-top:40vh">
<a href="${esc(target)}" style="color:#1D1D1F;font-weight:700">${esc(title)} 보러 가기</a>
<script>location.replace(${JSON.stringify(target)});</script>
</body></html>`);
};
