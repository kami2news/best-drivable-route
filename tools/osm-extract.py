#!/usr/bin/env python3
"""OpenStreetMap の地方ごとの一括データ（.osm.pbf）から、都市圏の道路・信号・施設・検索の元を切り出す（DEC-039）。

Overpass に 0.1 度ずつ聞くと 5 都市圏で何時間もかかるため。出すものは Overpass の応答と同じ形で、
/tmp/metro/{osmroads,osm,search}/<区画>.json に置く。そのあと次の順に流すと、取りに行かずにまとめだけを作る:
  REGION=<id> node tools/gen-metro-osm-roads.mjs ／ gen-metro-osm.mjs ／ gen-metro-search.mjs
使い方: python3 tools/osm-extract.py <都市圏の id> <pbf> [<pbf> …]
        python3 tools/osm-extract.py japan <出力先.json> <pbf> …   … 全国の高速道路（tools/gen-japan-expressway.mjs が読む）
一括データ: https://download.openstreetmap.fr/extracts/asia/japan/ （© OpenStreetMap contributors、ODbL）
"""
import json, math, os, re, sys
import osmium

MAJOR = re.compile(r'^(motorway|trunk|primary|secondary|tertiary)(_link)?$')
MINOR = re.compile(r'^(unclassified|residential|living_street)$')
SHOP_N = re.compile(r'^(convenience|supermarket|mall|department_store|doityourself|hardware|chemist|car)$')
AMEN_N = re.compile(r'^(fuel|police|fire_station|post_office|bank|townhall|hospital|fast_food|pharmacy)$')
SHOP_W = re.compile(r'^(convenience|supermarket|mall|department_store|doityourself)$')
AMEN_W = re.compile(r'^(fuel|townhall|hospital|police)$')
S_AMEN = re.compile(r'^(townhall|police|fire_station|post_office|library|hospital|university|college|school|community_centre)$')
S_LEIS = re.compile(r'^(park|stadium|sports_centre)$')
S_TOUR = re.compile(r'^(attraction|museum|zoo|theme_park|hotel|aquarium|viewpoint)$')
S_PLACE = re.compile(r'^(suburb|quarter|neighbourhood|village|town|hamlet)$')


def is_search(t):
    return 'name' in t and (t.get('railway') in ('station', 'halt') or t.get('shop') in ('mall', 'department_store') or S_AMEN.match(t.get('amenity', '')) or S_LEIS.match(t.get('leisure', '')) or S_TOUR.match(t.get('tourism', '')) or t.get('aeroway') == 'aerodrome')


def tags_of(o):
    return {k: v for k, v in o.tags}


def japan(out, files):
    els, seen = [], set()
    for f in files:
        for w in osmium.FileProcessor(f).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)).with_filter(osmium.filter.KeyFilter('highway')):
            h = w.tags.get('highway')
            if w.id in seen or not (re.match(r'^motorway(_link)?$', h) or (re.match(r'^trunk(_link)?$', h) and (w.tags.get('motorroad') == 'yes' or w.tags.get('toll') == 'yes'))):
                continue
            g = [{'lat': round(n.lat, 7), 'lon': round(n.lon, 7)} for n in w.nodes if n.location.valid()]
            if len(g) > 1:
                seen.add(w.id)
                els.append({'type': 'way', 'id': w.id, 'tags': tags_of(w), 'geometry': g})
        print(f, len(els), flush=True)
    json.dump({'osm3s': {'timestamp_osm_base': osmium.io.Reader(files[0]).header().get('osmosis_replication_timestamp') or ''}, 'elements': els}, open(out, 'w'), ensure_ascii=False)


def region(rid, files):
    B = json.load(open(f'data/regions/{rid}-blocks.json'))
    z = 2 ** B['z']
    lon = lambda x: x / z * 360 - 180
    lat = lambda y: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / z))))
    cells, big = set(), set()
    for x, y in B['blocks']:
        w, e, n, s = lon(x), lon(x + 1), lat(y), lat(y + 1)
        for st, dst in ((0.1, cells), (0.25, big)):
            for i in range(math.floor(w / st), math.floor(e / st) + 1):
                for j in range(math.floor(s / st), math.floor(n / st) + 1):
                    dst.add((i, j))
    C1 = lambda a, b: (math.floor(a * 10 + 1e-9), math.floor(b * 10 + 1e-9))
    C2 = lambda a, b: (math.floor(a * 4 + 1e-9), math.floor(b * 4 + 1e-9))
    roads = {c: {} for c in cells}
    pts = {c: {} for c in cells}
    srch = {c: {} for c in big}
    stamp = ''
    for f in files:
        h = osmium.io.Reader(f).header()
        stamp = h.get('osmosis_replication_timestamp') or stamp
        rel = {}  # 検索に出す関係（大学・公園など）→ 外側の道
        need = {}
        for r in osmium.FileProcessor(f).with_filter(osmium.filter.EntityFilter(osmium.osm.RELATION)).with_filter(osmium.filter.KeyFilter('name')):
            if is_search(r.tags):
                ms = [m.ref for m in r.members if m.type == 'w' and m.role in ('outer', '')]
                if ms:
                    rel[r.id] = (tags_of(r), [])
                    for m in ms:
                        need.setdefault(m, []).append(r.id)
        for o in osmium.FileProcessor(f).with_locations():
            t = o.tags
            if o.is_node():
                if not len(t):
                    continue
                la, lo = o.location.lat, o.location.lon
                if (t.get('highway') == 'traffic_signals' or (t.get('highway') == 'crossing' and t.get('crossing') == 'traffic_signals') or t.get('railway') in ('level_crossing', 'station')
                        or SHOP_N.match(t.get('shop', '')) or AMEN_N.match(t.get('amenity', ''))):
                    c = C1(lo, la)
                    if c in pts:
                        pts[c][('n', o.id)] = {'type': 'node', 'id': o.id, 'lat': la, 'lon': lo, 'tags': tags_of(o)}
                if is_search(t) or ('name' in t and S_PLACE.match(t.get('place', ''))):
                    c = C2(lo, la)
                    if c in srch:
                        srch[c][('n', o.id)] = {'type': 'node', 'id': o.id, 'lat': la, 'lon': lo, 'tags': tags_of(o)}
            elif o.is_way():
                hw = t.get('highway')
                road = hw and (MAJOR.match(hw) or (MINOR.match(hw) and any(k in t for k in ('name', 'oneway', 'lanes', 'maxspeed', 'ref'))))
                poi = SHOP_W.match(t.get('shop', '')) or AMEN_W.match(t.get('amenity', ''))
                sr = is_search(t)
                rs = need.get(o.id)
                if not (road or poi or sr or rs):
                    continue
                g = [(n.lon, n.lat) for n in o.nodes if n.location.valid()]
                if not g:
                    continue
                if road:
                    el = None
                    for c in {C1(*p) for p in g}:
                        if c in roads:
                            el = el or {'type': 'way', 'id': o.id, 'tags': tags_of(o), 'geometry': [{'lat': b, 'lon': a} for a, b in g]}
                            roads[c][o.id] = el
                if poi or sr or rs:
                    xs, ys = [p[0] for p in g], [p[1] for p in g]
                    if rs:
                        for i in rs:
                            rel[i][1].append((min(xs), min(ys), max(xs), max(ys)))
                    a, b = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
                    el = {'type': 'way', 'id': o.id, 'center': {'lat': b, 'lon': a}, 'tags': tags_of(o)}
                    if poi and C1(a, b) in pts:
                        pts[C1(a, b)][('w', o.id)] = el
                    if sr and C2(a, b) in srch:
                        srch[C2(a, b)][('w', o.id)] = el
        for i, (t, bs) in rel.items():
            if bs:
                a, b = (min(q[0] for q in bs) + max(q[2] for q in bs)) / 2, (min(q[1] for q in bs) + max(q[3] for q in bs)) / 2
                if C2(a, b) in srch:
                    srch[C2(a, b)][('r', i)] = {'type': 'relation', 'id': i, 'center': {'lat': b, 'lon': a}, 'tags': t}
        print(rid, f, '道', len({i for d in roads.values() for i in d}), '信号・施設', sum(map(len, pts.values())), '検索', sum(map(len, srch.values())), flush=True)
    for kind, data, st, dg in (('osmroads', roads, 10, 1), ('osm', pts, 10, 1), ('search', srch, 4, None)):
        os.makedirs(f'/tmp/metro/{kind}', exist_ok=True)
        for (i, j), d in data.items():
            a, b = i / st, j / st
            name = f'{a:.1f}_{b:.1f}' if dg else f'{a:g}_{b:g}'
            json.dump({'osm3s': {'timestamp_osm_base': stamp}, 'elements': list(d.values())}, open(f'/tmp/metro/{kind}/{name}.json', 'w'), ensure_ascii=False)


if __name__ == '__main__':
    if sys.argv[1] == 'japan':
        japan(sys.argv[2], sys.argv[3:])
    else:
        region(sys.argv[1], sys.argv[2:])
