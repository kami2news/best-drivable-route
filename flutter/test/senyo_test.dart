// 専用マップの部品（DEC-073）: 分けたタイルの読み方、端末の中のサーバー、しまい方、書き出したスタイル
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:navi/senyo/host_io.dart';
import 'package:navi/senyo/senyo_map.dart';
import 'package:navi/senyo/tiles.dart';
import 'package:navi/ui/senyo_view.dart';

List<int> varint(int v) => [for (; v >= 128; v ~/= 128) v % 128 + 128, v];
List<int> dir(List<List<int>> e) {
  var last = 0;
  return [
    ...varint(e.length),
    for (final x in e) ...varint(x[0] - (last, last = x[0]).$1),
    for (final x in e) ...varint(x[1]),
    for (final x in e) ...varint(x[3]),
    for (final x in e) ...varint(x[2] + 1),
  ];
}

/// 目次が 2 段の小さな PMTiles。z1 の 0/0 と 0/1 は同じ中身（1 つの項目で 2 枚）、z2 の 0/0 は別、ほかはない
Uint8List archive() {
  final a = gzip.encode(utf8.encode('タイル A')), b = gzip.encode(utf8.encode('タイル B' * 40));
  final leaf = gzip.encode(dir([[1, 2, 0, a.length], [5, 1, a.length, b.length]]));
  final root = gzip.encode(dir([[1, 0, 0, leaf.length]]));
  final h = ByteData(127);
  void u64(int at, int v) => h.setUint32(at, v, Endian.little);
  latin1.encode('PMTiles').indexed.forEach((e) => h.setUint8(e.$1, e.$2));
  h.setUint8(7, 3);
  u64(8, 127);
  u64(16, root.length);
  u64(40, 127 + root.length);
  u64(48, leaf.length);
  u64(56, 127 + root.length + leaf.length);
  h.setUint8(97, 2);
  h.setUint8(98, 2);
  h.setUint8(100, 1);
  h.setUint8(101, 2);
  return Uint8List.fromList([...h.buffer.asUint8List(), ...root, ...leaf, ...a, ...b]);
}

class Web {
  Web({this.part = 50});
  final int part;
  final data = archive();
  String version = 'v1';
  bool down = false, whole = false;
  final asked = <String>[];

  http.Client get client => MockClient((q) async {
    asked.add(q.url.path);
    if (down) throw http.ClientException('圏外');
    if (q.url.path.endsWith('parts.json')) return http.Response(jsonEncode({for (final n in senyoNames) n: {'dir': '$n-$version', 'size': data.length, 'part': part}}), 200);
    final m = RegExp(r'parts/\w+-(\w+)/(\d+)\.bin$').firstMatch(q.url.path);
    if (m == null) return http.Response('font', 200);
    if (m[1] != version) return http.Response('', 404);
    final i = int.parse(m[2]!), piece = data.sublist(i * part, (i + 1) * part > data.length ? data.length : (i + 1) * part);
    if (whole) return http.Response.bytes(piece, 200);
    final r = RegExp(r'bytes=(\d+)-(\d+)').firstMatch(q.headers['range']!)!;
    return http.Response.bytes(piece.sublist(int.parse(r[1]!), int.parse(r[2]!) + 1), 206);
  });
}

void main() {
  test('タイルの番号が PMTiles の仕様どおり', () {
    expect([for (final t in [(0, 0, 0), (1, 0, 0), (1, 0, 1), (1, 1, 1), (1, 1, 0), (2, 0, 0), (12, 3423, 1763)]) SenyoTiles.tileId(t.$1, t.$2, t.$3)], [0, 1, 2, 3, 4, 5, 19078479]);
  });

  for (final whole in [false, true]) {
    test('いくつものファイルに分かれていても、つないで読める（${whole ? '全体が返る' : '一部だけ返る'}サーバー）', () async {
      final t = SenyoTiles(client: (Web()..whole = whole).client);
      expect((await t.open())['roads'], (min: 1, max: 2));
      expect(utf8.decode((await t.tile('roads', 1, 0, 0))!), 'タイル A');
      expect(utf8.decode((await t.tile('roads', 1, 0, 1))!), 'タイル A');
      expect(utf8.decode((await t.tile('roads', 2, 0, 0))!), 'タイル B' * 40);
      expect(await t.tile('roads', 1, 1, 1), isNull);
      expect(await t.tile('roads', 3, 0, 0), isNull);
    });
  }

  test('開いている間に新しい版が公開されたら、読み直す', () async {
    final w = Web(), t = SenyoTiles(client: w.client);
    await t.open();
    w.version = 'v2';
    expect(utf8.decode((await t.tile('base', 2, 0, 0))!), 'タイル B' * 40);
  });

  test('読めなければ理由を返し、通信が戻れば読める', () async {
    final w = Web()..down = true, t = SenyoTiles(client: w.client);
    await expectLater(t.open(), throwsA(isA<SenyoException>()));
    w.down = false;
    expect((await t.open()).length, 3);
  });

  test('返事が来なければ、時間で区切る', () async {
    final t = SenyoTiles(client: MockClient((_) => Future.delayed(const Duration(seconds: 2), () => http.Response('', 200))), timeout: const Duration(milliseconds: 50));
    await expectLater(t.open(), throwsA(isA<SenyoException>().having((e) => e.message, 'message', contains('返事が来ません'))));
  });

  group('端末の中のサーバー', () {
    late Directory tmp;
    setUp(() => tmp = Directory.systemTemp.createTempSync('senyo-test'));
    tearDown(() => tmp.deleteSync(recursive: true));
    Future<(int, String)> get(SenyoHost h, String path) async {
      final c = HttpClient(), r = await (await c.getUrl(Uri.parse('${h.tilesUrl}$path'))).close();
      final b = await r.fold(<int>[], (a, e) => a..addAll(e));
      c.close();
      return (r.statusCode, utf8.decode(b));
    }

    test('一度見た所は、圏外で開き直しても出る。見ていない所は失敗として知らせる', () async {
      final w = Web();
      var h = SenyoHost(SenyoTiles(client: w.client, store: SenyoFiles(tmp)));
      await h.start();
      expect(await get(h, '/roads/2/0/0'), (200, 'タイル B' * 40));
      expect((await get(h, '/roads/1/1/1')).$1, 204);
      expect((await get(h, '/assets/fonts/BIZ%20UDPGothic%20Bold/0-255.pbf')).$1, 200);
      await h.close();
      w.down = true;
      final seen = <Object?>[];
      h = SenyoHost(SenyoTiles(client: w.client, store: SenyoFiles(tmp)), onResult: seen.add);
      await h.start();
      expect(await get(h, '/roads/2/0/0'), (200, 'タイル B' * 40));
      expect((await get(h, '/assets/fonts/BIZ%20UDPGothic%20Bold/0-255.pbf')).$1, 200);
      expect((await get(h, '/base/2/0/0')).$1, 503);
      expect([for (final e in seen) e == null], [true, false]);
      await h.close();
    });

    test('地図のデータのほかは返さない', () async {
      final w = Web(), h = SenyoHost(SenyoTiles(client: w.client));
      await h.start();
      for (final p in ['/', '/other/1/0/0', '/assets/../data/parts.json', '/assets/fonts/..%2F..%2Fx/0-255.pbf', '/assets/fonts/a/b/0-255.pbf']) {
        expect((await get(h, p)).$1, 404, reason: p);
      }
      expect(w.asked, isEmpty);
      await h.close();
    });

    test('待ち受けが止まっていたら、同じ番号で開き直す', () async {
      final h = SenyoHost(SenyoTiles(client: Web().client));
      await h.start();
      final url = h.tilesUrl;
      await h.stopForTest();
      await h.wake();
      expect(h.tilesUrl, url);
      expect((await get(h, '/roads/1/0/0')).$1, 200);
      await h.close();
    });

    test('上限を超えたら、古いものから消す', () async {
      final s = SenyoFiles(tmp, 250);
      for (final k in ['a', 'b', 'c']) {
        await s.write('v/$k', Uint8List(100));
        File('${tmp.path}/v/$k').setLastModifiedSync(DateTime(2027, 1, k.codeUnitAt(0) - 96));
      }
      await s.trim();
      expect([for (final k in ['a', 'b', 'c']) await s.read('v/$k') != null], [false, true, true]);
    });
  });

  test('縮尺と距離の換算', () {
    expect(senyoMetersPerPixel(senyoZoomFor(3, 35.68), 35.68), closeTo(3, 1e-9));
    expect(senyoZoomFor(3, 35.68), closeTo(14.4, 0.1));
  });

  for (final f in ['plan-day', 'plan-night', 'drive-day', 'drive-night']) {
    test('スタイル $f: 経路は道路より上、標識と地名より下', () {
      final j = jsonDecode(File('assets/map/$f.json').readAsStringSync()) as Map<String, dynamic>;
      final ids = [for (final l in j['layers'] as List) (l as Map)['id'] as String];
      final at = ids.indexOf('nav-route');
      expect(ids.indexOf('road-up4') < at && at < ids.indexOf('shield') && at < ids.indexOf('ward'), isTrue);
      expect(ids.last, 'nav-me');
      for (final l in j['layers'] as List) {
        if ((l as Map)['source'] != null) expect((j['sources'] as Map).containsKey(l['source']), isTrue, reason: '${l['id']}');
      }
      expect(jsonEncode(j), isNot(contains('pmtiles://')));
      // 出典は、地図の部品が自分で出す
      expect('${(j['sources'] as Map)['roads']['attribution']}', contains('国土地理院'));
      expect('${(j['sources'] as Map)['base']['attribution']}', contains('OpenStreetMap'));
    });
  }

  test('凡例の色は、スタイルの線の色と同じ（DEC-074）', () {
    for (final (name, c) in [('plan-day', SenyoColors.day), ('drive-day', SenyoColors.day), ('plan-night', SenyoColors.night), ('drive-night', SenyoColors.night)]) {
      final layers = (jsonDecode(File('assets/map/$name.json').readAsStringSync()) as Map)['layers'] as List;
      String color(String id) => ((layers.firstWhere((l) => (l as Map)['id'] == id) as Map)['paint'] as Map)['line-color'] as String;
      String hex(dynamic v) => '#${(v.toARGB32() as int).toRadixString(16).substring(2)}';
      expect([hex(c.route), hex(c.alternative), hex(c.narrow)], [color('nav-route'), color('nav-alts'), color('nav-narrow')]);
    }
  });
}
