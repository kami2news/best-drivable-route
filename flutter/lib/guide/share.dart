// 計画をほかの端末で開くリンクと、ほかの地図で見つけた場所の読み取り（app/plan.js の encodePlan・decodePlan・parsePlace、DEC-036・093）。
// ページ版と同じ形にそろえてあり、どちらで作ったリンクも両方で開ける。変えるときは両方を直す
import 'dart:convert';

import '../region/search.dart';
import '../engine/router.dart' show maxVias;
import 'plan.dart';

/// リンクの土台（ページ版）。# の後ろは送信されない
const planPage = 'https://kami2news.github.io/best-drivable-route/app/live.html';

typedef SharedPlan = ({GeoPlace? from, List<GeoPlace> vias, GeoPlace to, PlanWhen when});

num _r5(double v) {
  final r = double.parse(v.toStringAsFixed(5));
  return r == r.roundToDouble() ? r.toInt() : r; // JavaScript と同じ書き方（139.0 でなく 139）
}

String encodePlan(SharedPlan p) {
  List<Object> pt(GeoPlace x, {bool via = false}) => [_r5(x.lon), _r5(x.lat), x.name, if (via) x.stayMin];
  final from = p.from;
  // 「現在地」は入れない。開いた端末で選び直す
  final o = {
    'v': [for (final v in p.vias) pt(v, via: true)],
    't': pt(p.to),
    if (from != null && from.name != '現在地') 'f': pt(from),
    if (p.when.at case final at?) 'w': [p.when.kind, at.millisecondsSinceEpoch],
  };
  return base64Url.encode(utf8.encode(jsonEncode(o))).replaceAll('=', '');
}

String planLink(SharedPlan p) => '$planPage#plan=${encodePlan(p)}';

/// 読めないものは null
SharedPlan? decodePlan(String text) {
  try {
    final o = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(text)))) as Map;
    GeoPlace pt(Object? a, {bool via = false}) {
      if (a case [final num lon, final num lat, final String name, ...final rest]) {
        final stay = rest.firstOrNull;
        return GeoPlace(name.length > 80 ? name.substring(0, 80) : name, 'リンクの場所', lon.toDouble(), lat.toDouble(), null, via && stay is int && stayChoices.contains(stay) ? stay : defaultStay);
      }
      throw const FormatException('地点');
    }

    return (
      from: o['f'] == null ? null : pt(o['f']),
      vias: [for (final a in ((o['v'] as List?) ?? const []).take(maxVias)) pt(a, via: true)],
      to: pt(o['t']),
      when: switch (o['w']) {
        ['depart' || 'arrive', final num at] => PlanWhen((o['w'] as List).first as String, DateTime.fromMillisecondsSinceEpoch(at.toInt())),
        _ => const PlanWhen.now(),
      },
    );
  } catch (_) {
    return null;
  }
}

final _planIn = RegExp(r'#plan=([A-Za-z0-9_\-]+)');

/// 貼った文に計画のリンクがあれば、その中身の文字。なければ null
String? planTextIn(String s) => _planIn.firstMatch(s)?.group(1);

/// 貼ったものの読み取り。場所が分かれば place、名前だけなら query（空なら何も読めない短いリンク）
typedef Pasted = ({GeoPlace? place, String query});

final _plain = RegExp(r'^(?:geo:)?\s*\(?(-?\d{1,3}\.\d+)\s*[,、]\s*(-?\d{1,3}\.\d+)\)?'), _url = RegExp(r'https?://\S+');
final _short = RegExp(r'^(maps\.app\.goo\.gl|goo\.gl|g\.co)$'), _known = RegExp(r'(^|\.)google\.[a-z.]+$|(^|\.)apple\.com$|(^|\.)openstreetmap\.org$|(^|\.)yahoo\.co\.jp$');
final _pin = RegExp(r'!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)'), _pair = RegExp(r'^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$'), _at = RegExp(r'@(-?\d+\.\d+),(-?\d+\.\d+)'), _name = RegExp(r'/place/([^/@?]+)'), _num = RegExp(r'^-?\d');

/// Google マップなどのリンク・座標を読む。短縮リンクは中身を読めないので、一緒に貼られた名前で探す。どれでもなければ null
Pasted? parsePlace(String text) {
  final s = text.trim();
  GeoPlace? make(String? a, String? b, String Function(String at) name) {
    final lat = double.tryParse(a ?? ''), lon = double.tryParse(b ?? '');
    if (lat == null || lon == null || lat <= 20 || lat >= 46 || lon <= 122 || lon >= 154) return null; // 日本の外
    return GeoPlace(name('${lat.toStringAsFixed(4)}, ${lon.toStringAsFixed(4)}'), '貼った場所', lon, lat);
  }

  if (_plain.firstMatch(s) case final m?) {
    if (make(m[1], m[2], (at) => '座標の地点（$at）') case final p?) return (place: p, query: '');
  }
  final link = _url.firstMatch(s)?[0], url = link == null ? null : Uri.tryParse(link);
  if (link == null || url == null) return null;
  final rest = s.replaceFirst(link, ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
  if (_short.hasMatch(url.host)) return (place: null, query: rest);
  if (!_known.hasMatch(url.host)) return null;
  var href = link;
  var q = const <String, String>{};
  try {
    href = Uri.decodeComponent(link);
    q = url.queryParameters;
  } catch (_) {
    // 文字の符号が壊れているときは、そのまま読む
  }
  // 場所そのものの座標（!3d…!4d…）を先に見る。@ の座標は地図の中心で、場所とずれることがある
  final pair = ['q', 'query', 'll', 'daddr', 'destination', 'coordinate', 'center'].map((k) => _pair.firstMatch(q[k] ?? '')).nonNulls.firstOrNull;
  final m = _pin.allMatches(href).lastOrNull ?? pair;
  final (lat, lon) = m != null
      ? (m[1], m[2])
      : q['mlat'] != null && q['mlon'] != null
      ? (q['mlat'], q['mlon'])
      : q['lat'] != null && q['lon'] != null
      ? (q['lat'], q['lon'])
      : (_at.firstMatch(href)?[1], _at.firstMatch(href)?[2]);
  final name = _name.firstMatch(href)?[1]?.replaceAll('+', ' ');
  String? word(String? v) => v == null || v.isEmpty || _num.hasMatch(v) ? null : v;
  final label = word(name) ?? word(q['q']) ?? (rest.isEmpty ? null : rest);
  if (make(lat, lon, (at) => label ?? '貼った場所（$at）') case final p?) return (place: p, query: '');
  return label == null ? null : (place: null, query: label);
}
