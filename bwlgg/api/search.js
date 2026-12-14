// 닉네임 검색 (/api/search?q=모카): 데이터베이스에 새로 쌓인 플레이어 중 핵심 이름이 q 로 시작하는 사람
const { search } = require('./_db');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const q = String((req.query && req.query.q) || '').slice(0, 40);
  if (!q.trim()) return res.status(200).send(JSON.stringify({ players: [] }));
  try {
    const players = await search(q);
    res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
    return res.status(200).send(JSON.stringify({ players }));
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(JSON.stringify({ players: [], reason: 'db' }));
  }
};
