// 닉네임 검색용 목록 (/api/names)
// 브롤스타즈 공식 API는 닉네임 검색이 없어서, 찾을 수 있는 플레이어를 모아 둔다:
//   - 글로벌·한국 트로피 랭킹 상위 플레이어
//   - 글로벌·한국 클럽 랭킹 상위 클럽의 모든 멤버
// 결과는 Vercel CDN에 6시간 캐시되고, 그 뒤에는 옛 목록을 주면서 뒤에서 새로 만든다.
const BASE = (process.env.BS_API_BASE || 'https://bsproxy.royaleapi.dev/v1').replace(/\/$/, '');
const REGIONS = ['kr', 'global'];

async function api(path) {
  const r = await fetch(BASE + path, { headers: { Authorization: `Bearer ${process.env.BS_API_KEY}` } });
  if (!r.ok) throw new Error('bs ' + r.status);
  return r.json();
}

// 동시에 너무 많이 부르지 않도록 n개씩 나눠서 처리
async function pool(list, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < list.length) { const x = list[i++]; try { out.push(await fn(x)); } catch (e) { /* 하나 실패해도 계속 */ } }
  }));
  return out;
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!process.env.BS_API_KEY) return res.status(500).send(JSON.stringify({ reason: 'noKey' }));
  const started = Date.now();
  const players = new Map(); // tag -> [tag, name, trophies, clubName, iconId]
  const plain = (x) => String(x || '').replace(/<\/?c[0-9a-fA-F]*>/g, '').trim(); // 게임 색상 코드(<c5>…</c>) 제거
  const add = (tag, name, trophies, club, icon) => {
    name = plain(name); club = plain(club);
    const t = String(tag || '').replace('#', '');
    if (!t || !name) return;
    const old = players.get(t);
    if (!old || (!old[3] && club)) players.set(t, [t, name, trophies || 0, club || (old && old[3]) || '', icon || (old && old[4]) || 0]);
  };

  try {
    const lists = await Promise.all(REGIONS.flatMap((r) => [
      api(`/rankings/${r}/players?limit=200`).catch(() => ({ items: [] })),
      api(`/rankings/${r}/clubs?limit=200`).catch(() => ({ items: [] })),
    ]));
    const clubTags = new Set();
    lists.forEach((l, i) => (l.items || []).forEach((x) => {
      if (i % 2 === 0) add(x.tag, x.name, x.trophies, x.club && x.club.name, x.icon && x.icon.id);
      else clubTags.add(x.tag);
    }));
    await pool([...clubTags], 16, async (tag) => {
      if (Date.now() - started > 45000) return; // 시간 제한 안에서 모을 수 있는 만큼만
      const c = await api(`/clubs/${encodeURIComponent(tag)}`);
      (c.members || []).forEach((m) => add(m.tag, m.name, m.trophies, c.name, m.icon && m.icon.id));
    });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).send(JSON.stringify({ reason: 'upstream' }));
  }

  const list = [...players.values()].sort((a, b) => b[2] - a[2]);
  res.setHeader('Cache-Control', list.length > 1000
    ? 'public, s-maxage=21600, stale-while-revalidate=172800'
    : 'public, s-maxage=300');
  return res.status(200).send(JSON.stringify({ updated: new Date().toISOString(), players: list }));
};
