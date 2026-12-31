#!/usr/bin/env python3
"""今はない道の表を作る（DEC-047）: 国土地理院の道路中心線（2015 年ごろ）には、高速道路ができて途切れた道が残っている。
高速道路と、橋もトンネルもなしに交わる区間のうち、OpenStreetMap と国土地理院の今の地図のどちらにも横切る道がない所だけを挙げる。
使い方: python3 tools/gen-gone-roads.py <都市圏の id> <kanto.osm.pbf …> <navi-map の build/part/cross-*.json …> → /tmp/gone-osm-<id>.json、続けて node tools/gen-gone-roads.mjs <id>
関東の外（DEC-052）: navi-map の tools/osm-levels.py → REGION=<id> node tools/build-roads.mjs で cross-*.json を作る。一括データの境目にかかる都市圏は、となりの地方のファイルも並べる
（札幌 hokkaido、仙台 tohoku、名古屋 chubu・kansai、関西 kansai・chubu・chugoku、福岡 kyushu・chugoku）"""
import collections, json, math, sys
import osmium
KY, G, ID = 110950, collections.defaultdict(list), sys.argv[1]
PBF, CROSS = [f for f in sys.argv[2:] if f.endswith('.pbf')], [f for f in sys.argv[2:] if f.endswith('.json')]
kx = lambda lat: 111320 * math.cos(math.radians(lat))  # 経度 1 度の長さ。札幌と福岡で 1 割以上違う
diff = lambda a, b: min(abs(a - b) % 180, 180 - abs(a - b) % 180)
L = [v for v in {v[0]: v for f in CROSS for v in json.load(open(f))}.values() if diff(v[4], v[5]) > 30]  # 高速とほぼ平行な線（側道など）は見ない
for i, v in enumerate(L):
    for a in (-1, 0, 1):
        for c in (-1, 0, 1):
            G[(int(v[2] / .001) + a, int(v[3] / .001) + c)].append(i)
cross, near = [False] * len(L), [False] * len(L)
for w in (w for f in PBF for w in osmium.FileProcessor(f).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)).with_filter(osmium.filter.KeyFilter('highway'))):
    h = w.tags['highway']
    if h in ('construction', 'proposed'):
        continue
    mw = h.startswith('motorway')
    q = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
    for (a, c), (e, f) in zip(q, q[1:]):
        cand, n = set(), int(max(abs(e - a), abs(f - c)) / .0008) + 1
        for k in range(n + 1):
            cand.update(G.get((int((a + (e - a) * k / n) / .001), int((c + (f - c) * k / n) / .001)), ()))
        for i in cand:
            x, y = L[i][2:4]; KX = kx(y); ax, ay, dx, dy = (a - x) * KX, (c - y) * KY, (e - a) * KX, (f - c) * KY
            t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
            if math.hypot(ax + t * dx, ay + t * dy) < 20:
                near[i] = True
                if not mw and diff(math.degrees(math.atan2(dy, dx)), L[i][5]) > 30:
                    cross[i] = True
out = [v for v, c, m in zip(L, cross, near) if m and not c]
json.dump(out, open(f'/tmp/gone-osm-{ID}.json', 'w')); print(ID, len(L), '区間のうち、OpenStreetMap に横切る道がない', len(out), '・まわりに道が 1 本もなく確かめられない', near.count(False))
