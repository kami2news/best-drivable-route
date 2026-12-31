#!/usr/bin/env python3
"""今はない道の表を作る（DEC-047）: 国土地理院の道路中心線（2015 年ごろ）には、高速道路ができて途切れた道が残っている。
高速道路と、橋もトンネルもなしに交わる区間のうち、OpenStreetMap と国土地理院の今の地図のどちらにも横切る道がない所だけを挙げる。
使い方: python3 tools/gen-gone-roads.py <kanto.osm.pbf> <navi-map の build/part/cross-*.json …> → /tmp/gone-osm.json、続けて node tools/gen-gone-roads.mjs shutoken"""
import collections, json, math, sys
import osmium
KX, KY, G = 90500, 110950, collections.defaultdict(list)
diff = lambda a, b: min(abs(a - b) % 180, 180 - abs(a - b) % 180)
L = [v for v in {v[0]: v for f in sys.argv[2:] for v in json.load(open(f))}.values() if diff(v[4], v[5]) > 30]  # 高速とほぼ平行な線（側道など）は見ない
for i, v in enumerate(L):
    for a in (-1, 0, 1):
        for c in (-1, 0, 1):
            G[(int(v[2] / .001) + a, int(v[3] / .001) + c)].append(i)
cross = [False] * len(L)
for w in osmium.FileProcessor(sys.argv[1]).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)).with_filter(osmium.filter.KeyFilter('highway')):
    h = w.tags['highway']
    if h in ('construction', 'proposed') or h.startswith('motorway'):
        continue
    q = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
    for (a, c), (e, f) in zip(q, q[1:]):
        cand, n = set(), int(max(abs(e - a), abs(f - c)) / .0008) + 1
        for k in range(n + 1):
            cand.update(G.get((int((a + (e - a) * k / n) / .001), int((c + (f - c) * k / n) / .001)), ()))
        for i in cand:
            x, y = L[i][2:4]; ax, ay, dx, dy = (a - x) * KX, (c - y) * KY, (e - a) * KX, (f - c) * KY
            t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
            if math.hypot(ax + t * dx, ay + t * dy) < 20 and diff(math.degrees(math.atan2(dy, dx)), L[i][5]) > 30:
                cross[i] = True
out = [v for v, c in zip(L, cross) if not c]
json.dump(out, open('/tmp/gone-osm.json', 'w')); print(len(L), '区間のうち、OpenStreetMap に横切る道がない', len(out))
