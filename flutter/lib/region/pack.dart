// 道路網の区画を小さく書いた形式（prep/pack.js、DEC-034）を、節と区間に戻す
import 'dart:typed_data';

import '../engine/core.dart';
import 'row.dart';
import 'util.dart';

const _m32 = 0xffffffff;

/// JavaScript の Math.imul（32 ビットの掛け算）。Web では整数が倍精度なので、16 ビットずつに分けて掛ける
int _imul(int a, int b) => ((a & 0xffff) * b + ((((a >> 16) & 0xffff) * b) & 0xffff) * 0x10000) & _m32;

/// 区間の番号に使う短い印（prep/gsi-rdcl.js の hash36 と同じ）
String hash36(String s) {
  var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (var i = 0; i < s.length; i++) {
    final c = s.codeUnitAt(i);
    h1 = _imul(h1 ^ c, 2654435761);
    h2 = _imul(h2 ^ c, 1597334677);
  }
  h1 = (_imul(h1 ^ (h1 >> 16), 2246822507) ^ _imul(h2 ^ (h2 >> 13), 3266489909)) & _m32;
  h2 = (_imul(h2 ^ (h2 >> 16), 2246822507) ^ _imul(h1 ^ (h1 >> 13), 3266489909)) & _m32;
  final t = (4294967296 * (2097151 & h2) + h1).toRadixString(36);
  return t.length > 7 ? t.substring(0, 7) : t;
}

class Chunk {
  Chunk(this.nodes, this.links, this.pois);
  final List<J> nodes, links, pois;
}

/// 列を行に戻す。入れ物（辞書の値）は書き換えない決まりで共有する（広い範囲でメモリーを使いすぎないため）
void _readColumn(J c, String k, List<J> rows) {
  final at = c['at'] as List?, dic = c['d'] as List?, i = c['i'] as List?, v = c['v'] as List?;
  final n = at?.length ?? rows.length;
  var row = 0;
  for (var j = 0; j < n; j++) {
    row = at != null ? row + (at[j] as int) : j;
    rows[row][k] = dic != null ? dic[i![j] as int] : (v != null ? v[j] : c['c']);
  }
}

double? _id36(String s) {
  final n = int.tryParse(s, radix: 36);
  return n == null ? null : n / 1e5;
}

Chunk unpackChunk(J p) {
  if (p['v'] != 2) return Chunk(_maps(p['nodes']), _maps(p['links']), _maps(p['pois']));
  final pn = p['n'] as J, pl = p['l'] as J;
  final ids = pn['id'] as List, xy = pn['xy'] as List;
  var x = 0, y = 0;
  final nodes = <J>[];
  for (var i = 0; i < ids.length; i++) {
    x += xy[2 * i] as int;
    y += xy[2 * i + 1] as int;
    final id = ids[i] as String, dot = id.indexOf('.');
    nodes.add({'id': id, 'x': x / 10, 'y': y / 10, 'lon': dot < 0 ? null : _id36(id.substring(0, dot)), 'lat': dot < 0 ? null : _id36(id.substring(dot + 1))});
  }
  (pn['col'] as J).forEach((k, c) => _readColumn(c as J, k, nodes));

  final links = <J>[];
  final ft = pl['ft'] as List, rid = pl['rid'] as List, sh = pl['sh'] as List;
  var s = 0;
  for (var i = 0; i < rid.length; i++) {
    final ai = ft[2 * i] as int, a = nodes[ai], b = nodes[ai + (ft[2 * i + 1] as int)];
    final n = sh[s++] as int;
    var u = jsRound(d(a['x']) * 10), v = jsRound(d(a['y']) * 10);
    final q = Int32List(n * 2);
    for (var j = 0; j < n; j++) {
      q[2 * j] = u += sh[s++] as int;
      q[2 * j + 1] = v += sh[s++] as int;
    }
    links.add({'id': '${rid[i]}#${hash36('${a['id']}|${b['id']}')}', 'from': a['id'], 'to': b['id'], 'widths': const <J>[], 'shape': n == 0 ? const <List<double>>[] : Shape(q)});
  }
  final w = pl['w'] as J, wAt = w['at'] as List, wv = w['v'] as List, wd = w['d'] as List, wt = w['t'] as List, wm = w['m'] as List, wc = w['c'] as List;
  for (var j = 0; j < wAt.length; j++) {
    links[wAt[j] as int]['widths'] = <J>[
      Row.of({'valueM': wv[j], ...(wd[wt[j] as int] as J), 'medianM': ?wm[j], 'coverage': ?wc[j]}),
    ];
  }
  final g = [for (var i = 0; i < links.length; i++) <String, dynamic>{}];
  _readColumn(pl['g'] as J, 'g', g);
  (pl['col'] as J).forEach((k, c) => _readColumn(c as J, k, links));
  for (var i = 0; i < links.length; i++) {
    links[i]['residential'] = links[i]['roadClass'] == 'residential';
    if (g[i]['g'] != null) links[i]['gsi'] = g[i]['g'];
  }
  // 作り直して元と違った項目
  final ex = jOf(p['x']);
  for (final (name, rows) in [('n', nodes), ('l', links)]) {
    for (final e in (ex?[name] as List?) ?? const []) {
      final row = rows[(e as List)[0] as int];
      (e[1] as J).forEach((k, v) {
        if (v is Map && v['__none'] != null) {
          row.remove(k);
        } else {
          row[k] = v;
        }
      });
    }
  }
  for (var i = 0; i < nodes.length; i++) {
    nodes[i] = Row.of(nodes[i]);
  }
  for (var i = 0; i < links.length; i++) {
    links[i] = packLink(links[i]);
  }
  return Chunk(nodes, links, _maps(p['pois']));
}

List<J> _maps(dynamic v) => v is List ? [for (final x in v) x as J] : [];
