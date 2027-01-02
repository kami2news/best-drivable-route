// 冬期閉鎖の道（prep/closures.js、DEC-034）と、今はない古い道（app/loader.js の removeGone、DEC-047・052）
import '../engine/core.dart';

/// 高速道路ができて途切れた古い道を、道路網から外す。高速の差し替えより先に行う（あとだと区間が分かれて番号が変わる）
int removeGone(Map<String, J> links, J? table) {
  var n = 0;
  for (final e in (table?['ids'] as List?) ?? const []) {
    if (links.remove((e as List)[0]) != null) n++;
  }
  return n;
}

final _ymdh = RegExp(r'^(\d+)-(\d+)-(\d+)T(\d+)$');

/// 'YYYY-MM-DDTHH'（日本時間）を時刻に
int _at(String s, int addYears) {
  final m = _ymdh.firstMatch(s)!;
  return DateTime.utc(int.parse(m[1]!) + addYears, int.parse(m[2]!), int.parse(m[3]!), int.parse(m[4]!) - 9).millisecondsSinceEpoch;
}

String _md(String s) {
  final m = _ymdh.firstMatch(s)!;
  return '${int.parse(m[2]!)}/${int.parse(m[3]!)}';
}

class Closure {
  const Closure({required this.name, required this.label, required this.until, required this.estimated, required this.at, required this.url});
  final String name, label, until;
  final bool estimated; // 表の季節が過ぎ、前の季節の日付から推定したもの
  final List<double> at;
  final String? url;
}

/// その日に閉まっているか
({String label, String until, bool estimated})? closedOn(J item, DateTime date) {
  final t = date.millisecondsSinceEpoch, hours = item['hours'] as List?;
  final from = item['from'] as String, to = item['to'] as String;
  if (hours != null) {
    final h = date.toUtc().add(const Duration(hours: 9)).hour, a = hours[0] as int, b = hours[1] as int;
    if (!(a > b ? h >= a || h < b : h >= a && h < b)) return null;
  }
  // 長く閉まっている道は、発表の期限を過ぎても、開いたと確かめるまで閉めておく（DEC-090）
  if (item['kind'] == 'closed') return t < _at(from, 0) ? null : (label: '${_md(from)}〜${_md(to)} 通行止め', until: _md(to), estimated: t >= _at(to, 0));
  for (var y = 0; y <= 10; y++) {
    if (t >= _at(from, y) && t < _at(to, y)) {
      return (label: '${_md(from)}〜${_md(to)}${hours != null ? 'の夜（${hours[0]} 時〜${hours[1]} 時） 冬期閉鎖' : ' 冬期閉鎖'}', until: _md(to), estimated: y > 0);
    }
  }
  return null;
}

/// 閉まっている区間を通れなくし、閉まっている所の一覧を返す
List<Closure> applyClosures(Map<String, J> links, J? table, DateTime? date) {
  if (table == null || date == null) return [];
  final by = <String, J>{}, hit = <J, Closure>{}, state = <J, ({String label, String until, bool estimated})>{};
  for (final it in table['items'] as List) {
    final item = it as J, c = closedOn(item, date);
    if (c == null) continue;
    state[item] = c;
    for (final id in item['ids'] as List) {
      by[id as String] = item;
    }
  }
  if (by.isEmpty) return [];
  for (final id in links.keys.toList()) {
    final item = by[id.split('~').first]; // 高速の出入口で分けた区間は「ID~番号」
    if (item == null) continue;
    final l = links[id]!, c = state[item]!;
    links[id] = {
      ...l,
      'restrictions': <String, dynamic>{...?(l['restrictions'] as Map?), 'noEntry': true},
      'seasonal': item['name'],
      'regulations': [
        ...?(l['regulations'] as List?),
        {'kind': c.label, 'source': item['source'], 'date': table['checkedOn'], 'windows': null},
      ],
    };
    hit[item] ??= Closure(name: item['name'] as String, label: c.label, until: c.until, estimated: c.estimated, at: [for (final v in item['at'] as List) d(v)], url: item['url'] as String?);
  }
  return hit.values.toList();
}
