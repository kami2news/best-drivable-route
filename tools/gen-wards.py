"""関東の区の名前を地図に出す位置を、検索の索引（OpenStreetMap）の区役所の位置から作る → app/wards.js（DEC-068）。
専用マップの広い縮尺のタイルには区の名前が入っていないため。区役所が索引にない区は、区の中の目印の位置を使う。使い方: python3 tools/gen-wards.py"""
import gzip, json, re
W = {'東京': '千代田 中央 港 新宿 文京 台東 墨田 江東 品川 目黒 大田 世田谷 渋谷 中野 杉並 豊島 北 荒川 板橋 練馬 足立 葛飾 江戸川', '横浜': '鶴見 神奈川 西 中 南 保土ケ谷 磯子 金沢 港北 戸塚 港南 旭 緑 瀬谷 栄 泉 青葉 都筑',
     '川崎': '川崎 幸 中原 高津 多摩 宮前 麻生', '相模原': '緑 中央 南', 'さいたま': '西 北 大宮 見沼 中央 桜 浦和 南 緑 岩槻', '千葉': '中央 花見川 稲毛 若葉 緑 美浜'}
BOX = {'東京': (139.55, 35.52, 139.93, 35.83), '横浜': (139.45, 35.30, 139.72, 35.60), '川崎': (139.44, 35.48, 139.80, 35.65), '相模原': (139.05, 35.48, 139.48, 35.65), 'さいたま': (139.54, 35.81, 139.76, 35.99), '千葉': (140.02, 35.50, 140.30, 35.72)}
MARK = {('東京', '練馬'): '練馬区立 練馬文化センター', ('相模原', '中央'): '相模原市役所', ('相模原', '南'): '相模大野', ('千葉', '美浜'): '稲毛海岸'}
items = []
for f in ('japan-search', 'shutoken-search'):
    j = json.load(gzip.open(f'data/regions/{f}.json.gz')); b = j['meta']['base']
    items += [(b[0] + i[0] / 1e5, b[1] + i[1] / 1e5, i[2], i[3]) for i in j['items']]
out = []
for c, ws in W.items():
    x0, y0, x1, y1 = BOX[c]; here = [i for i in items if x0 < i[0] < x1 and y0 < i[1] < y1]
    for w in ws.split():
        name = w.replace('ケ', '[ケヶ]')
        h = [i for i in here if i[2] == MARK[c, w]] if (c, w) in MARK else [i for i in here if re.fullmatch(rf'(東京都|{c}市)?{name}区(総合)?(役所|庁舎).*', i[2]) and not re.search('出張所|駐|支所|分庁', i[2])]
        h = [i for i in h if re.search('区役所$', i[2])] or h
        assert h, (c, w); out.append([w + '区', round(h[0][0], 4), round(h[0][1], 4)])
open('app/wards.js', 'w').write('// 関東の区の名前を地図に出す位置 [名前, 経度, 緯度]。tools/gen-wards.py で作る。© OpenStreetMap contributors\nexport const WARDS = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';\n')
print(len(out))
