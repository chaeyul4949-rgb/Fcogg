// 구글 검색용 페이지 만들기: 브롤러마다 따로 열리는 페이지(/brawler/이름/)와 sitemap.xml
// 사이트는 한 페이지(#주소)라 구글이 브롤러 정보를 따로 못 읽어서, 같은 데이터로 글 페이지를 만들어 둔다.
// 사용 (bwlgg 폴더에서): node tools/build-seo.js        → 페이지 + sitemap.xml
//                       node tools/build-seo.js --og   → 위에 더해 공유 이미지(brand/og/*.jpg)도 새로 그림 (Playwright 필요)
// 새 브롤러가 나와서 data/brawlers.json 을 갱신하면 이것도 다시 실행한다.
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const SITE = 'https://bwlgg.xyz';
const DATA = require('../data/brawlers.json');
const TODAY = new Date().toISOString().slice(0, 10);

const RARITY = { Common: '기본', Rare: '희귀', 'Super Rare': '초희귀', Epic: '영웅', Mythic: '신화', Legendary: '전설', 'Ultra Legendary': '울트라 전설' };
const RARITY_ORDER = ['Common', 'Rare', 'Super Rare', 'Epic', 'Mythic', 'Legendary', 'Ultra Legendary'];
const RARITY_COLOR = { Common: '#b9eaff', Rare: '#68fd58', 'Super Rare': '#5ab3ff', Epic: '#d850ff', Mythic: '#fe5e72', Legendary: '#fff11e', 'Ultra Legendary': '#ff9f1c' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (en) => en.toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const has = (p) => fs.existsSync(path.join(ROOT, p));
const img = (dir, id) => (has(`img/${dir}/${id}.webp`) ? `/img/${dir}/${id}.webp` : '');

const list = DATA.brawlers.filter((b) => b.released !== false)
  .sort((a, b) => RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity) || a.id - b.id);

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Pretendard',-apple-system,sans-serif;letter-spacing:-0.015em;background:#F5F5F7;color:#1D1D1F;line-height:1.6}
a{color:inherit;text-decoration:none}
.wrap{max-width:960px;margin:0 auto;padding:0 20px}
header{display:flex;align-items:center;justify-content:space-between;padding:22px 0}
.logo{display:flex;align-items:center;font-size:24px;font-weight:900;letter-spacing:-0.04em}
.logo img{width:34px;height:34px;margin-right:9px}.logo span{color:#86868B}
.go{background:#1D1D1F;color:#fff;border-radius:99px;padding:10px 20px;font-weight:700;font-size:14px}
.crumb{font-size:13px;color:#86868B;font-weight:600;margin:6px 0 14px}.crumb a:hover{color:#1D1D1F}
.card{background:#fff;border:1px solid #E5E5EA;border-radius:20px;padding:28px;margin-bottom:16px}
.hero{display:flex;gap:28px;align-items:center}
.hero .pic{width:220px;height:220px;flex-shrink:0;border-radius:24px;display:grid;place-items:center;background:radial-gradient(circle at 50% 40%,var(--rc) 0%,#fff 72%)}
.hero .pic img{height:200px;width:auto;max-width:92%;object-fit:contain}
h1{font-size:34px;font-weight:900;letter-spacing:-0.04em}
h1 small{font-size:16px;color:#86868B;font-weight:700;margin-left:8px}
.chips{display:flex;gap:6px;margin:10px 0 14px;flex-wrap:wrap}
.chip{font-size:13px;font-weight:800;padding:4px 12px;border-radius:99px;background:#F2F2F7}
.chip.r{background:var(--rc);color:#1D1D1F}
.desc{font-size:16px}
h2{font-size:20px;font-weight:900;margin-bottom:14px}
.ab{display:flex;gap:14px;align-items:flex-start;padding:12px 0;border-top:1px solid #E5E5EA}
.ab:first-of-type{border-top:none;padding-top:0}
.ab img{width:48px;height:48px;flex-shrink:0;object-fit:contain}
.ab b{font-size:16px}.ab b small{font-weight:600;color:#86868B;margin-left:6px;font-size:13px}
.ab p{font-size:14.5px;margin-top:2px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px}
.b{background:#fff;border:1px solid #E5E5EA;border-radius:18px;padding:14px 10px;text-align:center;transition:.15s}
.b:hover{transform:translateY(-3px);box-shadow:0 10px 24px rgba(0,0,0,.08)}
.b .pic{height:96px;border-radius:14px;display:grid;place-items:center;background:radial-gradient(circle at 50% 45%,var(--rc) 0%,#fff 75%);margin-bottom:8px}
.b .pic img{max-height:88px;max-width:90%;object-fit:contain}
.b b{display:block;font-size:15px}.b small{font-size:12px;color:#86868B;font-weight:600}
.sec{font-size:18px;font-weight:900;margin:26px 0 12px}
.nav{display:flex;justify-content:space-between;gap:12px;margin:4px 0 16px}
.nav a{background:#fff;border:1px solid #E5E5EA;border-radius:99px;padding:9px 18px;font-weight:700;font-size:14px}
.cta{text-align:center;padding:34px 20px}
.cta p{font-size:17px;font-weight:800;margin-bottom:14px}
footer{text-align:center;font-size:12.5px;color:#86868B;padding:30px 0 40px;line-height:1.8}
@media(max-width:640px){.hero{flex-direction:column;text-align:center}.chips{justify-content:center}}
`;

function page({ title, desc, url, image, body, ld }) {
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE}${url}">
<link rel="icon" href="/brand/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="BWL.GG">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE}${image}">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard/dist/web/static/pretendard.css">
<style>${CSS}</style>
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body>
<div class="wrap">
<header><a class="logo" href="/"><img src="/brand/logo-icon.png" alt="BWL.GG 로고">BWL<span>.GG</span></a><a class="go" href="/">전적 검색</a></header>
${body}
<footer>
<div><b style="color:#1D1D1F">BWL.GG</b> · 브롤스타즈 전적 검색</div>
<div>This material is unofficial and is not endorsed by Supercell. For more information see Supercell's Fan Content Policy: <a href="https://www.supercell.com/fan-content-policy" target="_blank" rel="noopener">www.supercell.com/fan-content-policy</a>.</div>
<div>이미지 제공: Brawlify</div>
</footer>
</div>
</body>
</html>
`;
}

const crumbLd = (items) => ({ '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + url })) });
const abilities = (arr, dir, what, name) => (arr || []).map((a) => {
  const src = img(dir, a.id);
  return `<div class="ab">${src ? `<img src="${src}" alt="${esc(name)} ${what} ${esc(a.name)}" loading="lazy" width="48" height="48">` : ''}<div><b>${esc(a.name)}<small>${esc(a.en)}</small></b><p>${esc(a.desc)}</p></div></div>`;
}).join('');

function brawlerPage(b, i) {
  const url = `/brawler/${slug(b.en)}/`;
  const r = RARITY[b.rarity] || b.rarity, cls = b.classKo || b.class;
  const gs = (b.gadgets || []).map((g) => g.name).join(', '), ss = (b.starPowers || []).map((s) => s.name).join(', ');
  const title = `${b.name}(${b.en}) 가젯·스타 파워 정보 - 브롤스타즈 ${r} 브롤러 | BWL.GG`;
  const desc = `브롤스타즈 ${b.name}(${b.en}): ${r} 등급 ${cls}. ${gs ? '가젯 ' + gs + '. ' : ''}${ss ? '스타 파워 ' + ss + '. ' : ''}${b.desc || ''}`.slice(0, 155);
  const prev = list[(i - 1 + list.length) % list.length], next = list[(i + 1) % list.length];
  const pic = img('models', b.id) || img('brawlers', b.id);
  const body = `
<div class="crumb"><a href="/">BWL.GG</a> › <a href="/brawler/">브롤러 도감</a> › ${esc(b.name)}</div>
<div class="card hero" style="--rc:${RARITY_COLOR[b.rarity] || b.color}">
  <div class="pic">${pic ? `<img src="${pic}" alt="브롤스타즈 ${esc(b.name)}(${esc(b.en)})">` : ''}</div>
  <div>
    <h1>${esc(b.name)}<small>${esc(b.en)}</small></h1>
    <div class="chips"><span class="chip r" style="--rc:${RARITY_COLOR[b.rarity] || b.color}">${esc(r)}</span><span class="chip">${esc(cls)}</span></div>
    <p class="desc">${esc(b.desc)}</p>
  </div>
</div>
${(b.gadgets || []).length ? `<div class="card"><h2>${esc(b.name)} 가젯</h2>${abilities(b.gadgets, 'gadgets', '가젯', b.name)}</div>` : ''}
${(b.starPowers || []).length ? `<div class="card"><h2>${esc(b.name)} 스타 파워</h2>${abilities(b.starPowers, 'starpowers', '스타 파워', b.name)}</div>` : ''}
<div class="nav"><a href="/brawler/${slug(prev.en)}/">‹ ${esc(prev.name)}</a><a href="/brawler/${slug(next.en)}/">${esc(next.name)} ›</a></div>
<div class="card cta"><p>내 ${esc(b.name)} 기록이 궁금하다면</p><a class="go" href="/">태그로 전적 검색하기</a></div>`;
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', name: title, description: desc, url: SITE + url, inLanguage: 'ko-KR', primaryImageOfPage: SITE + `/brand/og/${b.id}.jpg`, isPartOf: { '@type': 'WebSite', name: 'BWL.GG', url: SITE + '/' } },
    crumbLd([['BWL.GG', '/'], ['브롤러 도감', '/brawler/'], [b.name, url]]),
  ] };
  return { url, html: page({ title, desc, url, image: `/brand/og/${b.id}.jpg`, body, ld }) };
}

function indexPage() {
  const url = '/brawler/';
  const title = `브롤스타즈 브롤러 도감 - 전체 ${list.length}명 가젯·스타 파워 | BWL.GG`;
  const desc = `브롤스타즈 브롤러 ${list.length}명 전체 목록. 희귀도와 역할별로 모든 브롤러의 가젯, 스타 파워, 설명을 한국어로 확인하세요.`;
  const groups = RARITY_ORDER.map((r) => [r, list.filter((b) => b.rarity === r)]).filter(([, l]) => l.length);
  const body = `
<div class="crumb"><a href="/">BWL.GG</a> › 브롤러 도감</div>
<h1 style="margin-bottom:4px">브롤러 도감<small>${list.length}명</small></h1>
${groups.map(([r, l]) => `<div class="sec">${esc(RARITY[r])} 브롤러</div><div class="grid">${l.map((b) => {
    const pic = img('brawlers', b.id) || img('models', b.id);
    return `<a class="b" href="/brawler/${slug(b.en)}/" style="--rc:${RARITY_COLOR[b.rarity] || b.color}"><div class="pic">${pic ? `<img src="${pic}" alt="브롤스타즈 ${esc(b.name)}" loading="lazy">` : ''}</div><b>${esc(b.name)}</b><small>${esc(b.classKo || b.class)}</small></a>`;
  }).join('')}</div>`).join('')}
<div class="card cta" style="margin-top:26px"><p>내 계정 브롤러 기록은 전적 검색에서</p><a class="go" href="/">태그로 전적 검색하기</a></div>`;
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'CollectionPage', name: title, description: desc, url: SITE + url, inLanguage: 'ko-KR' },
    { '@type': 'ItemList', itemListElement: list.map((b, i) => ({ '@type': 'ListItem', position: i + 1, name: b.name, url: `${SITE}/brawler/${slug(b.en)}/` })) },
    crumbLd([['BWL.GG', '/'], ['브롤러 도감', url]]),
  ] };
  return { url, html: page({ title, desc, url, image: '/brand/og-banner.png', body, ld }) };
}

// 공유 이미지(1200×630): 브롤러 그림 + 이름 + 등급. 카톡·디스코드 미리보기와 구글 이미지 검색에 쓰인다.
async function drawOg() {
  const { chromium } = require('playwright');
  const http = require('http');
  const server = http.createServer((req, res) => fs.readFile(path.join(ROOT, decodeURIComponent(req.url.split('?')[0])), (e, d) => { if (e) { res.statusCode = 404; return res.end(); } res.end(d); }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}`;
  fs.mkdirSync(path.join(ROOT, 'brand/og'), { recursive: true });
  const browser = await chromium.launch();
  const pg = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  for (const b of list) {
    const pic = img('models', b.id) || img('brawlers', b.id);
    const rc = RARITY_COLOR[b.rarity] || b.color;
    await pg.setContent(`<html><head><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard/dist/web/static/pretendard.css"><style>
      *{margin:0;padding:0;box-sizing:border-box}body{width:1200px;height:630px;font-family:'Pretendard',sans-serif;letter-spacing:-0.03em;background:#F5F5F7;position:relative;overflow:hidden}
      .glow{position:absolute;right:-60px;top:-40px;width:720px;height:720px;border-radius:50%;background:radial-gradient(circle,${rc} 0%,${rc}55 38%,transparent 70%)}
      .pic{position:absolute;right:70px;top:65px;width:500px;height:500px;display:grid;place-items:center}.pic img{max-width:100%;max-height:100%;filter:drop-shadow(0 18px 30px rgba(0,0,0,.18))}
      .logo{position:absolute;left:80px;top:70px;display:flex;align-items:center;font-size:40px;font-weight:900;color:#1D1D1F}.logo img{width:54px;height:54px;margin-right:14px}.logo span{color:#86868B}
      .t{position:absolute;left:80px;top:210px;width:600px}
      .chip{display:inline-block;font-size:28px;font-weight:800;padding:8px 22px;border-radius:99px;background:${rc};color:#1D1D1F;margin-right:8px}
      .chip.g{background:#fff;border:2px solid #E5E5EA}
      h1{font-size:104px;font-weight:900;color:#1D1D1F;line-height:1.1;margin-top:26px}
      .en{font-size:38px;font-weight:800;color:#86868B;margin-top:6px}
      .sub{position:absolute;left:80px;bottom:70px;font-size:30px;font-weight:800;color:#1D1D1F}
    </style></head><body><div class="glow"></div><div class="pic">${pic ? `<img src="${base}${pic}">` : ''}</div>
      <div class="logo"><img src="${base}/brand/logo-icon.png">BWL<span>.GG</span></div>
      <div class="t"><span class="chip">${esc(RARITY[b.rarity])}</span><span class="chip g">${esc(b.classKo || b.class)}</span><h1>${esc(b.name)}</h1><div class="en">${esc(b.en)}</div></div>
      <div class="sub">브롤스타즈 가젯 · 스타 파워 · 전적 검색</div></body></html>`, { waitUntil: 'networkidle' });
    await pg.evaluate(() => document.fonts.ready);
    await pg.screenshot({ path: path.join(ROOT, `brand/og/${b.id}.jpg`), type: 'jpeg', quality: 82 });
  }
  await browser.close(); server.close();
  console.log(`공유 이미지 ${list.length}장`);
}

(async () => {
  const pages = [indexPage(), ...list.map(brawlerPage)];
  fs.rmSync(path.join(ROOT, 'brawler'), { recursive: true, force: true });
  for (const p of pages) {
    const dir = path.join(ROOT, p.url);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), p.html);
  }
  const urls = [['/', '1.0', 'daily'], ...pages.map((p) => [p.url, p.url === '/brawler/' ? '0.8' : '0.6', 'weekly'])];
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(([u, pr, f]) => `  <url><loc>${SITE}${u}</loc><lastmod>${TODAY}</lastmod><changefreq>${f}</changefreq><priority>${pr}</priority></url>`).join('\n')}
</urlset>
`);
  console.log(`페이지 ${pages.length}개, sitemap.xml 주소 ${urls.length}개`);
  if (process.argv.includes('--og')) await drawOg();
})();
