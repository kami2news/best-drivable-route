// 名前で探す（app/search.js、DEC-023）。都市圏の索引（OpenStreetMap の施設・駅・バス停など）と、国土地理院の住所・地名検索を合わせる
import 'dart:convert';
import 'dart:typed_data';

import 'package:unorm_dart/unorm_dart.dart' show nfkc;

import '../engine/core.dart';
import 'source.dart';
import '../guide/plan.dart';
import 'util.dart';

final _kana = RegExp('[ァ-ヶ]'), _ke = RegExp('[ヶケヵカヶがゖゕ]'), _skip = RegExp(r'[\s\-‐‑–—ー－・･.,、。()（）「」『』]');

/// 表記ゆれをそろえる（全角・半角、カタカナ・ひらがな、「ヶ・ケ・が」、記号と空白）
String norm(String s) => nfkc(s).toLowerCase().replaceAllMapped(_kana, (m) => String.fromCharCode(m[0]!.codeUnitAt(0) - 0x60)).replaceAll(_ke, 'け').replaceAll(_skip, '');

class GeoPlace extends LonLat {
  const GeoPlace(this.name, this.sub, super.lon, super.lat, [this.sides, this.stayMin = defaultStay]);
  GeoPlace withStay(int min) => GeoPlace(name, sub, lon, lat, sides, min);
  final int stayMin; // 寄る所にいる時間（分）。0 は通るだけ
  final String name, sub;
  final List<List<double>>? sides; // サービスエリアの、上り・下りごとの入口と出口（AreaSpot.sides）
}

class SearchItem {
  const SearchItem(this.name, this.kind, this.place, this.lon, this.lat, this.key, this.all, [this.sides]);
  final String name, kind, place, key, all;
  final double lon, lat;
  final List<List<double>>? sides;
}

/// サービスエリア・パーキングエリアの表（data/regions/japan-sapa.json）を、索引に混ぜる形にする
List<SearchItem> readAreas(Uint8List bytes) => [
  for (final x in jsonDecode(utf8.decode(bytes)) as List)
    if (x case [final num lon, final num lat, final String name, final String road, final List sides])
      () {
        final kind = name.endsWith('SA') ? 'サービスエリア' : 'パーキングエリア', short = name.replaceFirst(RegExp(r'(SA|PA)$'), '');
        return SearchItem(name, kind, road, lon.toDouble(), lat.toDouble(), norm(name), norm('$name$short$kind$road'), [
          for (final s in sides) [for (final v in s as List) d(v)],
        ]);
      }(),
];

List<SearchItem> readIndex(Uint8List bytes) {
  final j = decodeJson(bytes), meta = j['meta'] as J, base = meta['base'] as List, l0 = d(base[0]), a0 = d(base[1]), k = d(meta['scale']);
  return [
    for (final x in j['items'] as List)
      if (x case [final num lon, final num lat, final String name, final String kind, final String place, ...final rest]) SearchItem(name, kind, place, l0 + lon / k, a0 + lat / k, norm(name), norm('$name${rest.isEmpty ? '' : rest.first}$kind$place')),
  ];
}

const _rank = {'駅': 0, '公共施設': 0, '公園': 0, '商業施設': 0, '学校': 1, '病院・医院': 1, 'バス停': 2, '駐車場': 2};
final _space = RegExp(r'[\s　]+'), _eki = RegExp(r'駅$');

/// 索引から探す。名前がそのまま → 語で始まる → 含む → 種類・町名だけ、の順。同じ段では駅・役所などを先に、near に近い順
List<GeoPlace> searchIndex(List<SearchItem> items, String q, LonLat near, {int limit = 12}) {
  final words = q.split(_space).map(norm).where((w) => w.isNotEmpty).toList();
  if (words.isEmpty) return const [];
  final w0 = words.join(), hits = <(double, SearchItem)>[];
  for (final it in items) {
    final eki = it.kind == '駅';
    if (!words.every((w) => it.all.contains(w) || (eki && w.endsWith('駅') && it.all.contains(w.substring(0, w.length - 1))))) continue;
    final ws = eki ? w0.replaceFirst(_eki, '') : w0, w1 = eki ? words.first.replaceFirst(_eki, '') : words.first;
    final tier = it.key == ws || it.key == w0 ? 0 : (it.key.startsWith(w1) ? 1 : (it.key.contains(w1) ? 2 : 3));
    final dist = hyp((it.lon - near.lon) * 91000, (it.lat - near.lat) * 111000);
    hits.add((tier * 100000 + (_rank[it.kind] ?? 1) * 20000 + (dist < 19999 ? dist : 19999), it));
  }
  hits.sort((a, b) => a.$1.compareTo(b.$1));
  // 同じ名前・同じ種類で 500 m 以内のもの（鉄道会社ごとの同じ駅など）は 1 つにまとめる
  final kept = <SearchItem>[];
  for (final (_, it) in hits) {
    if (kept.length >= limit) break;
    if (kept.any((k) => k.name == it.name && k.kind == it.kind && hyp((k.lon - it.lon) * 91000, (k.lat - it.lat) * 111000) < 500)) continue;
    kept.add(it);
  }
  return [for (final it in kept) GeoPlace(it.kind == '駅' && !it.name.endsWith('駅') ? '${it.name}駅' : it.name, [it.kind, it.place].where((x) => x.isNotEmpty).join('・'), it.lon, it.lat, it.sides)];
}

/// 国土地理院の住所・地名検索
Future<List<GeoPlace>> searchAddress(String q, HttpGet get) async {
  final r = await get(Uri.https('msearch.gsi.go.jp', '/address-search/AddressSearch', {'q': q}));
  if (r.status != 200) return const [];
  return [
    for (final x in jsonDecode(utf8.decode(r.body)) as List)
      if (x case {'properties': {'title': final String t}, 'geometry': {'coordinates': [final num lon, final num lat]}}) GeoPlace(t, '住所・地名', lon.toDouble(), lat.toDouble()),
  ];
}
