// 端末の中だけのサーバーで、専用マップのタイルを渡す（DEC-073）。
// 端末の地図（MapLibre Native）は、分けた PMTiles を自分では読めない。127.0.0.1 だけで待ち、公開しているデータだけを返す。
import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart' show visibleForTesting;

import 'tiles.dart';



class SenyoHost {
  SenyoHost(this.tiles, {this.onResult});
  final SenyoTiles tiles;
  final void Function(Object? error)? onResult; // タイルを 1 枚返すたび。失敗なら理由
  HttpServer? _server;
  int _port = 0;

  String get tilesUrl => 'http://127.0.0.1:$_port';
  String get assetsUrl => 'http://127.0.0.1:$_port/assets';

  Future<void> start() async {
    final s = await HttpServer.bind(InternetAddress.loopbackIPv4, _port);
    _server = s;
    _port = s.port;
    s.listen(_answer, onError: (_) {});
  }

  /// 画面に戻ったとき。iOS は裏に回っている間に待ち受けを止めることがあるので、同じ番号で開き直す
  Future<void> wake() async {
    final c = HttpClient()..connectionTimeout = const Duration(seconds: 1);
    try {
      await (await (await c.get('127.0.0.1', _port, '/alive')).close()).drain<void>();
    } catch (_) {
      await _server?.close(force: true);
      await start();
    } finally {
      c.close(force: true);
    }
  }

  @visibleForTesting
  Future<void> stopForTest() async => _server?.close(force: true);

  Future<void> close() async {
    await _server?.close(force: true);
    tiles.close();
  }

  static final _tile = RegExp(r'^/(base|roads|labels)/(\d{1,2})/(\d{1,7})/(\d{1,7})$');
  static final _asset = RegExp(r'^/assets/((?:fonts/[^/.]+/\d+-\d+\.pbf)|(?:sprite(?:@2x)?\.(?:json|png)))$');

  Future<void> _answer(HttpRequest q) async {
    final r = q.response;
    try {
      final path = Uri.decodeComponent(q.uri.path), t = _tile.firstMatch(path), a = _asset.firstMatch(path);
      if (q.method != 'GET') {
        r.statusCode = HttpStatus.methodNotAllowed;
      } else if (t != null) {
        Uint8List? b;
        try {
          b = await tiles.tile(t[1]!, int.parse(t[2]!), int.parse(t[3]!), int.parse(t[4]!));
          onResult?.call(null);
        } catch (e) {
          onResult?.call(e);
          rethrow;
        }
        r.headers.contentType = ContentType('application', 'x-protobuf');
        r.headers.set('cache-control', 'no-store'); // しまうのは SenyoStore だけ。二重に持たない
        if (b == null) {
          r.statusCode = HttpStatus.noContent;
        } else {
          r.add(b);
        }
      } else if (a != null) {
        final b = await tiles.asset(a[1]!);
        r.headers.contentType = path.endsWith('.png') ? ContentType('image', 'png') : path.endsWith('.json') ? ContentType.json : ContentType('application', 'x-protobuf');
        r.add(b);
      } else {
        r.statusCode = path == '/alive' ? HttpStatus.ok : HttpStatus.notFound;
      }
    } catch (_) {
      r.statusCode = HttpStatus.serviceUnavailable;
    }
    await r.close().catchError((_) {});
  }
}

/// 端末の一時フォルダーにしまう。圏外でも、一度見た所は出せる
class SenyoFiles implements SenyoStore {
  SenyoFiles([Directory? dir, this.maxBytes = 200 * 1024 * 1024]) : dir = dir ?? Directory('${Directory.systemTemp.path}/senyo-map');
  final Directory dir;
  final int maxBytes;
  var _n = 0;

  File _file(String key) => File('${dir.path}/${key.replaceAll(RegExp(r'[^A-Za-z0-9._/@-]'), '_')}');

  @override
  Future<Uint8List?> read(String key) async {
    try {
      return await _file(key).readAsBytes();
    } on FileSystemException {
      return null;
    }
  }

  @override
  Future<void> write(String key, Uint8List bytes) async {
    try {
      final f = _file(key), tmp = File('${f.path}.${_n++}.tmp');
      await f.parent.create(recursive: true);
      await tmp.writeAsBytes(bytes); // 途中で閉じられても、欠けたファイルを残さない
      await tmp.rename(f.path);
    } on FileSystemException {
      // しまえなくても、地図は出せる
    }
  }

  /// 上限を超えた分を、古いものから消す
  Future<void> trim() async {
    try {
      if (!await dir.exists()) return;
      final all = <({File f, int size, DateTime at})>[];
      await for (final e in dir.list(recursive: true)) {
        if (e is! File) continue;
        final s = await e.stat();
        all.add((f: e, size: s.size, at: s.modified));
      }
      var sum = all.fold(0, (a, e) => a + e.size);
      all.sort((a, b) => a.at.compareTo(b.at));
      for (final e in all) {
        if (sum <= maxBytes) break;
        await e.f.delete();
        sum -= e.size;
      }
    } on FileSystemException {
      // 次に開いたときにまた試す
    }
  }
}

Future<SenyoHost> openSenyoHost({void Function(Object? error)? onResult}) async {
  final store = SenyoFiles();
  unawaited(store.trim());
  final h = SenyoHost(SenyoTiles(store: store), onResult: onResult);
  await h.start();
  return h;
}
