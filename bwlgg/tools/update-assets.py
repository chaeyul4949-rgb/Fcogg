"""브롤러 데이터·이미지를 최신으로 갱신한다.

사용법 (bwlgg 폴더에서):  python3 tools/update-assets.py
- 데이터: BrawlAPI (api.brawlapi.com/v1/brawlers)
- 이미지: Brawlify CDN 저장소 (github.com/Brawlify/CDN)
필요: git, Pillow
"""
import html, json, os, re, subprocess, tempfile, urllib.request, datetime
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIRS = ['brawlers/borders', 'brawlers/model', 'gadgets/regular', 'star-powers/regular', 'gears/regular']

def save(src, dst, size):
    im = Image.open(src).convert('RGBA'); im.thumbnail((size, size), Image.LANCZOS); im.save(dst, 'WEBP', quality=88, method=6)

def main():
    data = json.load(urllib.request.urlopen('https://api.brawlapi.com/v1/brawlers', timeout=60))['list']
    tmp = tempfile.mkdtemp()
    subprocess.run(['git', 'clone', '-q', '--depth', '1', '--filter=blob:none', '--sparse', 'https://github.com/Brawlify/CDN', tmp], check=True)
    subprocess.run(['git', '-C', tmp, 'sparse-checkout', 'set', '--no-cone', *DIRS], check=True)
    for d in ['img/brawlers', 'img/models', 'img/gadgets', 'img/starpowers', 'img/gears', 'data']:
        os.makedirs(os.path.join(ROOT, d), exist_ok=True)
    plain = lambda s: html.unescape(re.sub(r'<[^>]+>', '', s or '')).strip()
    out = []
    for b in sorted(data, key=lambda b: b['id']):
        i = b['id']; p = lambda d, x: os.path.join(tmp, d, f'{x}.png')
        if os.path.exists(p('brawlers/borders', i)): save(p('brawlers/borders', i), f'{ROOT}/img/brawlers/{i}.webp', 160)
        model = os.path.exists(p('brawlers/model', i))
        if model: save(p('brawlers/model', i), f'{ROOT}/img/models/{i}.webp', 420)
        for g in b['gadgets']:
            if os.path.exists(p('gadgets/regular', g['id'])): save(p('gadgets/regular', g['id']), f'{ROOT}/img/gadgets/{g["id"]}.webp', 96)
        for g in b['starPowers']:
            if os.path.exists(p('star-powers/regular', g['id'])): save(p('star-powers/regular', g['id']), f'{ROOT}/img/starpowers/{g["id"]}.webp', 96)
        out.append({'id': i, 'name': b['name'], 'released': b['released'], 'rarity': b['rarity']['name'], 'color': b['rarity']['color'],
                    'class': b['class']['name'], 'desc': plain(b['description']), 'model': model,
                    'gadgets': [{'id': g['id'], 'name': g['name'], 'desc': plain(g['description'])} for g in b['gadgets']],
                    'starPowers': [{'id': g['id'], 'name': g['name'], 'desc': plain(g['description'])} for g in b['starPowers']]})
    for f in os.listdir(os.path.join(tmp, 'gears/regular')):
        if f.endswith('.png'): save(os.path.join(tmp, 'gears/regular', f), f'{ROOT}/img/gears/{f[:-4]}.webp', 96)
    json.dump({'updated': datetime.date.today().isoformat(), 'source': 'BrawlAPI / Brawlify', 'brawlers': out},
              open(f'{ROOT}/data/brawlers.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f'{len(out)} brawlers updated')

if __name__ == '__main__':
    main()
