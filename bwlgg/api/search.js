// 닉네임 검색 (/api/search?q=모카): 데이터베이스에 새로 쌓인 플레이어 중 핵심 이름이 q 로 시작하는 사람
// 클럽 검색 (/api/search?type=club&q=모카): { clubs: [[태그(# 없이), 이름, 트로피, 멤버 수, 배지id], ...] }
const { search, searchClubs } = require('./_db');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const club = (req.query && req.query.type) === 'club';
  const key = club ? 'clubs' : 'players';
  const q = String((req.query && req.query.q) || '').slice(0, 40);
  if (!q.trim()) return res.status(200).send(JSON.stringify({ [key]: [] }));
  try {
    const list = club ? await searchClubs(q) : await search(q);
    // 빈 결과는 짧게만 캐시한다 (방금 저장된 클럽·플레이어가 바로 보이게)
    res.setHeader('Cache-Control', list.length ? 'public, s-maxage=600, stale-while-revalidate=3600' : 'public, s-maxage=30');
    return res.status(200).send(JSON.stringify({ [key]: list }));
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(JSON.stringify({ [key]: [], reason: 'db' }));
  }
};
