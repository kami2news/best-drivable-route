// 専用マップ（kami2news/navi-map）の、4 MB ずつに分けた PMTiles を読む（DEC-073）。
// 分け方と一覧は navi-map の web/parts.mjs と同じ。端末では dart:io のサーバー、Web では maplibre の addProtocol から呼ぶ。
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:http/http.dart' as http;

const senyoUrl = 'https://kami2news.github.io/navi-map';
const senyoNames = ['base', 'roads', 'labels'];

/// 読んだものをしまう所。端末ではファイル、Web ではなし（ブラウザのキャッシュに任せる）
abstract class SenyoStore {
  Future<Uint8List?> read(String key);
  Future<void> write(String key, Uint8List bytes);
}

class SenyoException implements Exception {
  const SenyoException(this.message);
  final String message;
  @override
  String toString() => message;
}

class _Part {
  _Part(Map<String, dynamic> j) : dir = j['dir'] as String, size = (j['size'] as num).toInt(), part = (j['part'] as num).toInt();
  final String dir;
  final int size, part;
}

class _Entry {
  _Entry(this.id, this.run, this.offset, this.length);
  final int id, run, offset, length;
}

class _Archive {
  _Archive(this.part, ByteData h)
    : rootOffset = _u64(h, 8), rootLength = _u64(h, 16), leafOffset = _u64(h, 40), dataOffset = _u64(h, 56),
      dirGzip = h.getUint8(97) == 2, tileGzip = h.getUint8(98) == 2, minZoom = h.getUint8(100), maxZoom = h.getUint8(101);
  final _Part part;
  final int rootOffset, rootLength, leafOffset, dataOffset, minZoom, maxZoom;
  final bool dirGzip, tileGzip;
  final dirs = <int, Future<List<_Entry>>>{};

  static int _u64(ByteData h, int at) => h.getUint32(at, Endian.little) + h.getUint32(at + 4, Endian.little) * 0x100000000;
}

class SenyoTiles {
  SenyoTiles({http.Client? client, this.store, this.url = senyoUrl, this.timeout = const Duration(seconds: 10)}) : _client = client ?? http.Client();
  final http.Client _client;
  final SenyoStore? store;
  final String url;
  final Duration timeout;
  Future<Map<String, _Part>>? _list;
  final _archives = <String, Future<_Archive>>{};
  var _closed = false;

  /// 3 つのデータの目次まで読めるか確かめ、縮尺の範囲を返す。読めなければ [SenyoException]
  Future<Map<String, ({int min, int max})>> open() async {
    try {
      final all = await Future.wait([for (final n in senyoNames) _archive(n)]);
      return {for (var i = 0; i < senyoNames.length; i++) senyoNames[i]: (min: all[i].minZoom, max: all[i].maxZoom)};
    } on SenyoException {
      rethrow;
    } catch (e) {
      throw SenyoException('専用マップを読めません（$e）');
    }
  }

  /// タイルの中身（圧縮を解いたもの）。データのない所は null
  Future<Uint8List?> tile(String name, int z, int x, int y) async {
    try {
      return await _tile(name, z, x, y);
    } on _Stale {
      // 開いている間に新しい版が公開され、前の版のファイルがなくなった。一覧から読み直す
      _list = null;
      _archives.clear();
      return _tile(name, z, x, y);
    }
  }

  /// 文字と記号。path は assets/ の下
  Future<Uint8List> asset(String path) async {
    final key = 'assets/$path';
    final kept = await store?.read(key);
    if (kept != null) return kept;
    final r = await _get(Uri.parse('$url/assets/').resolve(path));
    if (r.statusCode != 200) throw SenyoException('文字や記号を読めません（${r.statusCode}）');
    await store?.write(key, r.bodyBytes);
    return r.bodyBytes;
  }

  Future<Uint8List?> _tile(String name, int z, int x, int y) async {
    final a = await _archive(name);
    final n = 1 << z;
    if (z < a.minZoom || z > a.maxZoom || x < 0 || y < 0 || x >= n || y >= n) return null;
    final key = '${a.part.dir}/$z-$x-$y';
    final kept = await store?.read(key);
    if (kept != null) return kept.isEmpty ? null : kept;
    final id = tileId(z, x, y);
    var offset = a.rootOffset, length = a.rootLength;
    for (var depth = 0; depth < 4; depth++) {
      final e = _find(await _dir(a, offset, length), id);
      if (e == null) break;
      if (e.run > 0) {
        final raw = await _bytes(a.part, a.dataOffset + e.offset, e.length);
        final out = a.tileGzip ? _gunzip(raw) : raw;
        await store?.write(key, out);
        return out;
      }
      offset = a.leafOffset + e.offset;
      length = e.length;
    }
    await store?.write(key, Uint8List(0));
    return null;
  }

  Future<Map<String, _Part>> _manifest() => _keep(() => _list, (v) => _list = v, () async {
    const key = 'parts.json';
    Uint8List body;
    try {
      final r = await _get(Uri.parse('$url/data/parts.json'));
      if (r.statusCode != 200) throw SenyoException('専用マップの一覧を読めません（${r.statusCode}）');
      body = r.bodyBytes;
      await store?.write(key, body);
    } catch (_) {
      final kept = await store?.read(key); // 圏外では、前に読んだ一覧で、しまってある所だけを出す
      if (kept == null) rethrow;
      body = kept;
    }
    final j = jsonDecode(utf8.decode(body)) as Map<String, dynamic>;
    return {for (final n in senyoNames) n: _Part(j[n] as Map<String, dynamic>)};
  });

  Future<_Archive> _archive(String name) => _keep(() => _archives[name], (v) => v == null ? _archives.remove(name) : _archives[name] = v, () async {
    final part = (await _manifest())[name]!;
    final h = await _keptBytes(part, 0, 127);
    if (latin1.decode(h.sublist(0, 7)) != 'PMTiles' || h[7] != 3) throw const SenyoException('専用マップのデータの形が違います');
    return _Archive(part, ByteData.sublistView(h));
  });

  Future<List<_Entry>> _dir(_Archive a, int offset, int length) => _keep(() => a.dirs[offset], (v) => v == null ? a.dirs.remove(offset) : a.dirs[offset] = v, () async {
    final raw = await _keptBytes(a.part, offset, length);
    return _readDir(a.dirGzip ? _gunzip(raw) : raw);
  });

  /// 同じものを同時に何度も読まない。失敗は覚えず、次に頼まれたら読み直す
  static Future<T> _keep<T>(Future<T>? Function() get, void Function(Future<T>?) set, Future<T> Function() make) {
    final now = get();
    if (now != null) return now;
    final f = make();
    set(f);
    f.then<void>((_) {}, onError: (_) {
      if (identical(get(), f)) set(null);
    });
    return f;
  }

  Future<Uint8List> _keptBytes(_Part m, int offset, int length) async {
    final key = '${m.dir}/b$offset-$length';
    final kept = await store?.read(key);
    if (kept != null && kept.length == length) return kept;
    final got = await _bytes(m, offset, length);
    await store?.write(key, got);
    return got;
  }

  Future<Uint8List> _bytes(_Part m, int offset, int length) async {
    final end = offset + length;
    if (end > m.size) throw const SenyoException('専用マップのデータが途中で切れています');
    final jobs = <Future<Uint8List>>[];
    for (var i = offset ~/ m.part; i * m.part < end; i++) {
      final base = i * m.part;
      jobs.add(_piece(m, i, (offset > base ? offset : base) - base, (end < base + m.part ? end : base + m.part) - base));
    }
    final got = await Future.wait(jobs);
    if (got.length == 1) return got.first;
    final out = BytesBuilder(copy: false);
    got.forEach(out.add);
    return out.takeBytes();
  }

  Future<Uint8List> _piece(_Part m, int i, int a, int b) async {
    final r = await _get(Uri.parse('$url/data/parts/${m.dir}/$i.bin'), {'range': 'bytes=$a-${b - 1}'});
    if (r.statusCode == 404) throw const _Stale();
    if (r.statusCode != 200 && r.statusCode != 206) throw SenyoException('専用マップのデータを読めません（${r.statusCode}）');
    // 範囲の指定が効かず、全体が返ることもある
    final d = r.statusCode == 200 && r.bodyBytes.length >= b ? Uint8List.sublistView(r.bodyBytes, a, b) : r.bodyBytes;
    if (d.length != b - a) throw const SenyoException('専用マップのデータが途中で切れました');
    return d;
  }

  Future<http.Response> _get(Uri u, [Map<String, String>? headers]) async {
    if (_closed) throw const SenyoException('地図を閉じました');
    try {
      return await _client.get(u, headers: headers).timeout(timeout);
    } on TimeoutException {
      throw const SenyoException('専用マップの返事が来ません');
    } on http.ClientException catch (e) {
      throw SenyoException('専用マップにつながりません（${e.message}）');
    }
  }

  void close() {
    _closed = true;
    _client.close();
  }

  static Uint8List _gunzip(Uint8List b) => Uint8List.fromList(const GZipDecoder().decodeBytes(b));

  static _Entry? _find(List<_Entry> dir, int id) {
    var lo = 0, hi = dir.length - 1;
    while (lo <= hi) {
      final mid = (lo + hi) >> 1;
      if (dir[mid].id > id) {
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    if (hi < 0) return null;
    final e = dir[hi];
    return e.run == 0 || id - e.id < e.run ? e : null;
  }

  static List<_Entry> _readDir(Uint8List b) {
    var at = 0;
    int varint() {
      var v = 0, mul = 1; // Web の整数でも桁があふれないよう、シフトを使わない
      while (true) {
        final c = b[at++];
        v += (c & 0x7f) * mul;
        if (c < 0x80) return v;
        mul *= 128;
      }
    }

    final n = varint();
    final ids = List.filled(n, 0), runs = List.filled(n, 0), lens = List.filled(n, 0);
    var id = 0;
    for (var i = 0; i < n; i++) {
      ids[i] = id += varint();
    }
    for (var i = 0; i < n; i++) {
      runs[i] = varint();
    }
    for (var i = 0; i < n; i++) {
      lens[i] = varint();
    }
    final out = <_Entry>[];
    for (var i = 0; i < n; i++) {
      final v = varint();
      out.add(_Entry(ids[i], runs[i], v == 0 && i > 0 ? out[i - 1].offset + out[i - 1].length : v - 1, lens[i]));
    }
    return out;
  }

  /// PMTiles の番号（ヒルベルト曲線の順）
  static int tileId(int z, int x, int y) {
    var id = 0, n = 1;
    for (var i = 0; i < z; i++) {
      id += n * n;
      n *= 2;
    }
    var tx = x, ty = y;
    for (var s = n ~/ 2; s > 0; s ~/= 2) {
      final rx = (tx & s) > 0 ? 1 : 0, ry = (ty & s) > 0 ? 1 : 0;
      id += s * s * ((3 * rx) ^ ry);
      if (ry == 0) {
        if (rx == 1) {
          tx = n - 1 - tx;
          ty = n - 1 - ty;
        }
        final t = tx;
        tx = ty;
        ty = t;
      }
    }
    return id;
  }
}

class _Stale extends SenyoException {
  const _Stale() : super('専用マップが新しくなりました');
}
