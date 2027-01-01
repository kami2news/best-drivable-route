// 都市圏の道路データを公開ページから読む（app/net.js、DEC-061）。区画は合わせて 600 MB を超えるので、アプリには入れない。
// 通信が一瞬切れても続けられるように、少し待って読み直す。読んだものは、縮んだまま覚えておく
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart' show GZipDecoder;
import 'package:http/http.dart' as http;

import '../engine/core.dart';

/// 画面にそのまま出せる文を持つ誤り
class RegionException implements Exception {
  const RegionException(this.message);
  final String message;
  @override
  String toString() => message;
}

const networkMessage = '通信が途切れて、データを読めませんでした。通信の状態を確かめて、もう一度お試しください。';
const regionDataUrl = 'https://kami2news.github.io/best-drivable-route/data/regions/';

typedef HttpGet = Future<({int status, Uint8List body})> Function(Uri url);
Future<({int status, Uint8List body})> _get(Uri url) async {
  final r = await http.get(url).timeout(const Duration(seconds: 30));
  return (status: r.statusCode, body: r.bodyBytes);
}

class RegionSource {
  RegionSource({this.base = regionDataUrl, this.get = _get, this.waits = const [400, 1200, 3000], this.maxBytes = 120 * 1024 * 1024});
  final String base;
  final HttpGet get;
  final List<int> waits; // 読み直すまでの待ち（ミリ秒）
  final int maxBytes;
  final _cache = <String, Uint8List>{}; // 使った順（古いものが先）
  final _running = <String, Future<Uint8List?>>{};
  int _size = 0;

  /// data/regions/ の下のファイルを読む。ない（404）ときは null。つながらない・一時的な不調は読み直し、だめなら RegionException
  Future<Uint8List?> bytes(String path) {
    final had = _cache.remove(path);
    if (had != null) {
      _cache[path] = had;
      return Future.value(had);
    }
    return _running[path] ??= _fetch(path).whenComplete(() {
      _running.remove(path); // 取り除いた Future を返すと、自分の終わりを待って止まる
    });
  }

  Future<Uint8List?> _fetch(String path) async {
    for (var i = 0; ; i++) {
      try {
        final r = await get(Uri.parse('$base$path'));
        if (r.status == 200) {
          _cache[path] = r.body;
          _size += r.body.length;
          while (_size > maxBytes && _cache.length > 1) {
            _size -= _cache.remove(_cache.keys.first)!.length;
          }
          return r.body;
        }
        if (r.status != 429 && r.status < 500) return null;
      } catch (_) {
        // つながらない・途中で切れた: 下で読み直す
      }
      if (i >= waits.length) throw const RegionException(networkMessage);
      await Future<void>.delayed(Duration(milliseconds: waits[i]));
    }
  }

  Future<Uint8List> need(String path, String what) async => await bytes(path) ?? (throw RegionException('$whatを読めませんでした。時間をおいて、もう一度お試しください。'));
}

final _json = utf8.decoder.fuse(json.decoder);

/// JSON を読む。縮めてあれば（gzip）戻す。通信の途中でもう戻っていることもあるので、中身の印で見分ける
J decodeJson(Uint8List b) => _json.convert(b.length > 2 && b[0] == 0x1f && b[1] == 0x8b ? const GZipDecoder().decodeBytes(b) : b) as J;

/// 並びの JSON を読む（縮めてあっても読める）
List jsonList(Uint8List b) => jsonDecode(utf8.decode(b.length > 2 && b[0] == 0x1f && b[1] == 0x8b ? const GZipDecoder().decodeBytes(b) : b)) as List;
