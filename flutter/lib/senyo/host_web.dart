// Web 版の Flutter では、maplibre の addProtocol で専用マップのタイルを渡す（DEC-073）。
import 'dart:js_interop';
import 'dart:typed_data';

import 'package:maplibre_gl/maplibre_gl.dart';

import 'tiles.dart';



@JS('maplibregl.addProtocol')
external void _addProtocol(String name, JSFunction load);

extension type _Request(JSObject _) implements JSObject {
  external String get url;
}

extension type _Answer._(JSObject _) implements JSObject {
  external factory _Answer({JSAny? data});
}

class SenyoHost {
  SenyoHost(this.tiles, {this.onResult});
  final SenyoTiles tiles;
  final void Function(Object? error)? onResult;
  static int _count = 0;
  final _scheme = 'senyo${_count++}';

  String get tilesUrl => '$_scheme:/';
  String get assetsUrl => '$senyoUrl/assets';

  Future<void> start() async {
    await MapLibreMap.ensureWebLibraryLoaded();
    _addProtocol(_scheme, ((_Request q, JSAny? _) => _load(q.url).toJS).toJS);
  }

  Future<_Answer> _load(String url) async {
    final p = url.split('/'), n = p.length;
    try {
      final b = await tiles.tile(p[n - 4], int.parse(p[n - 3]), int.parse(p[n - 2]), int.parse(p[n - 1]));
      onResult?.call(null);
      return _Answer(data: (b == null ? Uint8List(0) : Uint8List.fromList(b)).buffer.toJS);
    } catch (e) {
      onResult?.call(e);
      rethrow;
    }
  }

  Future<void> wake() async {}
  Future<void> close() async => tiles.close();
}

Future<SenyoHost> openSenyoHost({void Function(Object? error)? onResult}) async {
  final h = SenyoHost(SenyoTiles(), onResult: onResult);
  await h.start();
  return h;
}
