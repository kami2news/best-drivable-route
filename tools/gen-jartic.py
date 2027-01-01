#!/usr/bin/env python3
"""JARTIC 交通規制情報（拡張版標準フォーマット k_2.1）の都県の CSV を、道路網づくりで読む圧縮形式にする（DEC-029）。

使い方:
  python3 tools/gen-jartic.py <typeD_xxx.zip> <都県の名前（kanagawa など）> <月（2026-10 など）>
  → data/regions/shutoken-jartic-<名前>.json.gz（環境変数 REGION で都市圏を選ぶ。DEC-039）

ZIP は https://www.jartic.or.jp/service/opendata/ の「交通規制情報」（各都道府県情報）。
形式は prep/fusion.js の decodeCompactJartic と同じ:
  {meta:{base:[lon0,lat0], scale}, recs:[[code, coords, dirCode, allVehicles, windows, speedKmh, atIntersection, approach]]}
使う規制: 歩行者用道路(1)・自転車及び歩行者用道路(3)・車両通行止め(5)・一方通行(11)・指定方向外進行禁止(12)・
一時停止(63)・横断歩道(85)・最高速度(112)。列の番号は 1 始まり（c12 = 共通規制種別コード）。
"""
import csv, gzip, io, json, os, sys, zipfile

KEEP = {1, 3, 5, 11, 12, 63, 85, 112}
# 一方通行の「指定・禁止方向コード」が、点の並びと逆の県（DEC-070。tools/check-jartic-dir.mjs で確かめる）
DIR_FIX = {'fukuoka', 'gumma'}
BASE = (138.9, 34.6)
K = 100000


def enc(s):
    """'経度 緯度;経度 緯度/…' を差分の整数に（区間ごとに基準から始める）"""
    if not s:
        return ''
    out = []
    for seg in s.split('/'):
        px = py = 0
        pts = []
        for p in seg.split(';'):
            a = p.split()
            if len(a) != 2:
                continue
            try:
                x, y = round((float(a[0]) - BASE[0]) * K), round((float(a[1]) - BASE[1]) * K)
            except ValueError:
                continue
            pts.append(f'{x - px},{y - py}')
            px, py = x, y
        if pts:
            out.append(';'.join(pts))
    return '/'.join(out)


def main():
    zpath, name, month = sys.argv[1], sys.argv[2], sys.argv[3]
    z = zipfile.ZipFile(zpath)
    member = next(n for n in z.namelist() if n.lower().endswith('.csv'))
    recs, counts = [], {}
    with z.open(member) as raw:
        rd = csv.reader(io.TextIOWrapper(raw, encoding='cp932', errors='replace', newline=''))
        next(rd)  # 見出し
        for row in rd:
            c = lambda i: row[i - 1].strip() if len(row) >= i else ''
            try:
                code = int(c(12))
            except ValueError:
                continue
            if code not in KEEP:
                continue
            coords = enc(c(24))
            if not coords:
                continue
            wins = []
            for a, b, wd in ((43, 44, 45), (52, 53, 54)):
                if c(a) and c(b):
                    wins.append(f'{c(a)}-{c(b)}' + (f'w{c(wd)}' if c(wd) else ''))
            all_veh = 1 if (c(46) == '1' or c(55) == '1') else 0
            try:
                speed = int(c(138) or 0)
            except ValueError:
                speed = 0
            at_isec = 0 if c(154) == '単路' else 1  # 空欄は交差点扱い（parseJartic と同じ）
            recs.append([code, coords, '2' if code == 11 and name in DIR_FIX else c(40), all_veh, ','.join(wins), speed, at_isec, enc(c(35))])
            counts[code] = counts.get(code, 0) + 1
    out = {'meta': {'source': f'JARTIC 交通規制情報（{name} {month} 分、拡張版標準フォーマット k_2.1）', 'month': month,
                    'base': list(BASE), 'scale': K}, 'recs': recs}
    path = f"data/regions/{os.environ.get('REGION', 'shutoken')}-jartic-{name}.json.gz"
    with gzip.open(path, 'wt', encoding='utf-8', compresslevel=9) as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(name, len(recs), '件', dict(sorted(counts.items())), '→', path)


if __name__ == '__main__':
    main()
