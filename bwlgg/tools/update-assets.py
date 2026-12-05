"""브롤러 데이터·이미지를 최신으로 갱신한다.

사용법 (bwlgg 폴더에서):  python3 tools/update-assets.py
  - 이미 받아둔 Brawlify CDN 저장소가 있으면 CDN_DIR=경로 로 지정하면 다시 받지 않는다.
  - 받아둔 API 응답이 있으면 CACHE_DIR=경로 (brawlers.json, cards.json, kr.json, texts.json, maps.json, characters.json)

데이터: BrawlAPI (브롤러 목록, 게임 카드 데이터, 게임 공식 한국어·영어 텍스트, 맵 목록)
이미지: Brawlify CDN 저장소 (github.com/Brawlify/CDN)
BrawlAPI에 아직 없는 최신 브롤러는 data/extra-brawlers.json 에 직접 적는다.
필요: git, Pillow
"""
import datetime, html, json, os, re, subprocess, tempfile, urllib.request
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API = 'https://api.brawlapi.com'
SOURCES = {'brawlers.json': '/v1/brawlers', 'cards.json': '/game/csv_logic/cards', 'kr.json': '/game/localization/kr',
           'texts.json': '/game/localization/texts', 'maps.json': '/v1/maps',
           'characters.json': '/game/csv_logic/characters'}
DIRS = ['brawlers/borders', 'brawlers/model', 'brawlers/portraits', 'gadgets/regular', 'star-powers/regular', 'gears/regular',
        'prestiges/tiered', 'prestiges/brawlers']
CLASS_TID = {'Damage Dealer': 'DAMAGE_DEALER', 'Tank': 'TANK', 'Marksman': 'MARKSMAN', 'Artillery': 'ARTILLERY',
             'Assassin': 'ASSASSIN', 'Support': 'SUPPORT', 'Controller': 'CONTROLLER'}
RARITY_COLOR = {'Common': '#b9eaff', 'Rare': '#68fd58', 'Super Rare': '#5ab3ff', 'Epic': '#d850ff',
                'Mythic': '#fe5e72', 'Legendary': '#fff11e', 'Ultra Legendary': '#e1fb2a'}


def load(name):
    cache = os.environ.get('CACHE_DIR')
    if cache and os.path.exists(os.path.join(cache, name)):
        return json.load(open(os.path.join(cache, name)))
    return json.load(urllib.request.urlopen(API + SOURCES[name], timeout=120))


def save(src, dst, size):
    im = Image.open(src).convert('RGBA'); im.thumbnail((size, size), Image.LANCZOS); im.save(dst, 'WEBP', quality=88, method=6)


def clean(s):
    s = (s or '').replace('\\n', ' ')
    s = re.sub(r'</?c[0-9a-fA-F]*>', '', s)
    return html.unescape(re.sub(r'<(?!!|VALUE\d>)[^>]+>', '', s)).strip()


def card_value(card, ph):
    """<!card.valueN>, <!card.valueN.ticksAsSeconds> 처럼 카드 자체 값으로 계산되는 자리만 채운다."""
    m = re.fullmatch(r'<!card\.value(\d?)(\.ticksasseconds)?>', ph.lower())
    if not m or not card:
        return None
    v = card.get('Value' + (m.group(1) if m.group(1) not in ('', '1') else ''))
    if not isinstance(v, (int, float)) or v < 0:
        return None
    if m.group(2):
        v = v / 20
    return f'{v:g}'


def tidy(s):
    """끝내 숫자를 알 수 없는 자리(x)는 숫자 없이 읽히도록 다듬는다."""
    s = re.sub(r'의\s*x\s*만큼', '의 일부만큼', s)
    s = re.sub(r'x\s*만큼', '일정량', s)
    s = re.sub(r'x%\s*', '', s)
    s = re.sub(r'x의\s*', '', s)
    s = re.sub(r'x\s*HP', 'HP', s)
    s = re.sub(r'x\s*초', '일정 시간', s)
    s = re.sub(r'x\s*번', '여러 번', s)
    s = re.sub(r'x\s*(개|마리|명|발|칸|타일)', r'여러 \1', s)
    s = re.sub(r'(?<![A-Za-z])x(?![A-Za-z])\s*', '', s)
    s = re.sub(r'(?<=\s)%\s*', '', s)
    s = re.sub(r'의\s+만큼', '의 일부만큼', s)
    s = re.sub(r'([를을])\s+만큼', r'\1 일정량', s)
    return re.sub(r'\s+', ' ', s).strip()


def localize(tid, en_desc, kr, en, card=None):
    """공식 한국어 설명의 수치 자리(<!card...>)를, 영어 설명에서 같은 자리의 숫자로 채운다."""
    if not tid or tid + '_DESC' not in kr:
        return None
    ko = clean(kr[tid + '_DESC']['KR'])
    tpl = clean(en.get(tid + '_DESC', {}).get('EN', ''))
    phs = re.findall(r'<![^>]+>', tpl)
    values = {}
    if phs:
        parts = re.split(r'(<![^>]+>)', tpl)
        rx = ''.join('(.+?)' if p.startswith('<!') else re.escape(p) for p in parts)
        m = re.fullmatch(rx, clean(en_desc), re.S)
        if m:
            for ph, v in zip(phs, m.groups()):
                values.setdefault(ph.lower(), v.strip())
    for ph in re.findall(r'<![^>]+>', ko):
        if values.get(ph.lower(), 'x') in ('x', 'X'):
            cv = card_value(card, ph)
            if cv: values[ph.lower()] = cv
    out = re.sub(r'<![^>]+>', lambda mm: values.get(mm.group(0).lower(), 'x'), ko)
    # <VALUEn>: 카드 값. 단위가 확실한 퍼센트(%)와 밀리초(초) 값만 채운다
    def raw(mm):
        n = mm.group(1); unit = mm.group(2)
        v = (card or {}).get('Value' + ('' if n == '1' else n))
        if not isinstance(v, (int, float)) or v <= 0:
            return 'x' + unit
        if unit == '%' and 10 <= v <= 100:
            return f'{v:g}%'
        if unit.startswith('초') and v >= 1000:
            return f'{v / 1000:g}' + unit
        return 'x' + unit
    out = re.sub(r'<VALUE(\d)>(%|\s*초|)', raw, out)
    return tidy(out)


def main():
    raw, cards, kr, en, maps, characters = (load(n) for n in SOURCES)
    by_card = {v['id']: v for v in cards.values() if isinstance(v, dict) and 'id' in v}
    ko = lambda tid: kr.get(tid, {}).get('KR')

    tmp = os.environ.get('CDN_DIR')
    if not tmp:
        tmp = tempfile.mkdtemp()
        subprocess.run(['git', 'clone', '-q', '--depth', '1', '--filter=blob:none', '--sparse', 'https://github.com/Brawlify/CDN', tmp], check=True)
        subprocess.run(['git', '-C', tmp, 'sparse-checkout', 'set', '--no-cone', *DIRS], check=True)
    for d in ['img/brawlers', 'img/models', 'img/gadgets', 'img/starpowers', 'img/gears', 'img/prestige/brawlers', 'data']:
        os.makedirs(os.path.join(ROOT, d), exist_ok=True)
    png = lambda d, x: os.path.join(tmp, d, f'{x}.png')

    # 캐릭터 이름 TID: 카드 데이터의 unlock 카드가 가리키는 캐릭터를 통해 찾는다 (예: ShotgunGirl -> TID_SHOTGUN_GIRL)
    chars = {v['id']: v for v in characters.values() if isinstance(v, dict) and 'id' in v}

    out = []
    for b in sorted(raw['list'], key=lambda b: b['id']):
        tid = (chars.get(b['id']) or {}).get('TID')
        item = {'id': b['id'], 'name': ko(tid) or b['name'], 'en': b['name'], 'released': b['released'],
                'rarity': b['rarity']['name'], 'class': b['class']['name'],
                'desc': clean(ko(tid + '_DESC') if tid and ko(tid + '_DESC') else b['description'])}
        for key in ('gadgets', 'starPowers'):
            item[key] = []
            for g in b[key]:
                gt = (by_card.get(g['id']) or {}).get('TID')
                d = localize(gt, g['description'], kr, en, by_card.get(g['id'])) or clean(g['description'])
                item[key].append({'id': g['id'], 'name': ko(gt) or g['name'], 'en': g['name'], 'desc': d})
        out.append(item)

    have = {b['id'] for b in out}
    extra = json.load(open(os.path.join(ROOT, 'data/extra-brawlers.json')))['brawlers']
    out += [b for b in extra if b['id'] not in have]
    out.sort(key=lambda b: b['id'])

    for b in out:
        i = b['id']
        b['color'] = RARITY_COLOR.get(b['rarity'], '#b9eaff')
        b['classKo'] = ko('TID_CLASS_ARCHETYPE_' + CLASS_TID.get(b['class'], '')) or b['class']
        if os.path.exists(png('brawlers/borders', i)):
            save(png('brawlers/borders', i), f'{ROOT}/img/brawlers/{i}.webp', 160)
        if os.path.exists(png('brawlers/model', i)):
            save(png('brawlers/model', i), f'{ROOT}/img/models/{i}.webp', 420); b['model'] = 'model'
        elif os.path.exists(png('brawlers/portraits', i)):
            save(png('brawlers/portraits', i), f'{ROOT}/img/models/{i}.webp', 420); b['model'] = 'portrait'
        else:
            b['model'] = None
        for g in b['gadgets']:
            if os.path.exists(png('gadgets/regular', g['id'])): save(png('gadgets/regular', g['id']), f'{ROOT}/img/gadgets/{g["id"]}.webp', 96)
        for g in b['starPowers']:
            if os.path.exists(png('star-powers/regular', g['id'])): save(png('star-powers/regular', g['id']), f'{ROOT}/img/starpowers/{g["id"]}.webp', 96)
    # 프레스티지 배지: CDN 파일 4·5·6 = 프레스티지 1·2·3
    def badge(src, dst, size):
        im = Image.open(src).convert('RGBA'); im = im.crop(im.getbbox()); im.thumbnail((size, size), Image.LANCZOS); im.save(dst, 'WEBP', quality=88)
    for n, lv in ((4, 1), (5, 2), (6, 3)):
        if os.path.exists(png('prestiges/tiered', n)): badge(png('prestiges/tiered', n), f'{ROOT}/img/prestige/{lv}.webp', 96)
        for b in out:
            src = os.path.join(tmp, 'prestiges/brawlers', str(b['id']), f'{n}.png')
            if os.path.exists(src): badge(src, f'{ROOT}/img/prestige/brawlers/{b["id"]}-{lv}.webp', 160)
    for f in os.listdir(os.path.join(tmp, 'gears/regular')):
        if f.endswith('.png'): save(os.path.join(tmp, 'gears/regular', f), f'{ROOT}/img/gears/{f[:-4]}.webp', 96)

    # 맵 이름 한국어 (영어 게임 텍스트와 정확히 같은 것만)
    en_to_ko = {}
    for t, v in en.items():
        if t in kr and kr[t].get('KR') and len(v.get('EN') or '') <= 40 and v.get('EN'):
            en_to_ko.setdefault(v['EN'].strip().lower(), clean(kr[t]['KR']))
    map_ko = {}
    for m in (maps.get('list') if isinstance(maps, dict) else maps) or []:
        k = en_to_ko.get(m['name'].strip().lower())
        if k: map_ko[m['name']] = k

    json.dump({'updated': datetime.date.today().isoformat(), 'source': 'BrawlAPI / Brawlify, 게임 공식 한국어 텍스트',
               'brawlers': out, 'maps': map_ko},
              open(f'{ROOT}/data/brawlers.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f'{len(out)} brawlers, {len(map_ko)} map names')


if __name__ == '__main__':
    main()
