// 専用マップの部品（M5、DEC-073）。関東の地図の上に、渡された経路・印・現在地を描く。
// 経路の計算・追従の判断・押した道路を探すのは、使う側の仕事。座標はすべて [経度, 緯度]（度）、向きは北が 0 で時計回り。
// 使い方は flutter/README.md の「専用マップの部品」。
import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:maplibre_gl/maplibre_gl.dart';

import 'host_io.dart' if (dart.library.js_interop) 'host_web.dart';

typedef LonLatPoint = List<double>; // [経度, 緯度]
typedef SenyoLine = List<LonLatPoint>;

enum SenyoMarkKind { from, via, to }

@immutable
class SenyoMark {
  const SenyoMark(this.kind, this.at, {this.number});
  final SenyoMarkKind kind;
  final LonLatPoint at;
  final int? number; // 経由地の番号
  String get label => switch (kind) { SenyoMarkKind.from => '出', SenyoMarkKind.to => '着', SenyoMarkKind.via => '${number ?? ''}' };
}

/// 地図に重ねるもの。線は数万点になるので、変わったものだけを送り直す（同じオブジェクトなら送らない）
@immutable
class SenyoOverlay {
  const SenyoOverlay({this.route = const [], this.alternatives = const [], this.excluded = const [], this.narrow = const [], this.highlight = const [], this.marks = const []});
  final SenyoLine route;
  final List<({String id, SenyoLine line})> alternatives; // 選んだ経路は含めない
  final List<SenyoLine> excluded, highlight;
  final List<({SenyoLine line, int level})> narrow; // level は 2〜5
  final List<SenyoMark> marks;
}

@immutable
class SenyoPosition {
  const SenyoPosition(this.at, this.bearing);
  final LonLatPoint at;
  final double bearing;
}

@immutable
class SenyoCamera {
  const SenyoCamera({required this.center, required this.zoom, this.bearing = 0, this.pitch = 0});
  final LonLatPoint center;
  final double zoom, bearing, pitch;
}

@immutable
class SenyoTap {
  const SenyoTap(this.at, this.screen, this.reach);
  final LonLatPoint at;
  final Offset screen;
  final double reach; // その縮尺で 24 px にあたる距離（m）
}

enum SenyoStatus { loading, ready, failed }

/// 画面の 1 px が何 m か（MapLibre の縮尺は 512 px のタイルが基準）
double senyoMetersPerPixel(double zoom, double lat) => 40075016.686 * math.cos(lat * math.pi / 180) / (512 * math.pow(2, zoom));

/// 1 px が [meters] m になる縮尺。追従中の今の画面は 3 m
double senyoZoomFor(double meters, double lat) => math.log(40075016.686 * math.cos(lat * math.pi / 180) / (512 * meters)) / math.ln2;

/// 地図への命令。部品につなぐ前や、地図の用意ができる前の命令は、用意ができたときに最後の 1 つだけ行う
class SenyoMapController {
  _SenyoMapState? _state;
  void Function()? _later;

  void fit(LonLatPoint southWest, LonLatPoint northEast, {EdgeInsets padding = EdgeInsets.zero, Duration duration = const Duration(milliseconds: 400)}) {
    final b = LatLngBounds(southwest: LatLng(southWest[1], southWest[0]), northeast: LatLng(northEast[1], northEast[0]));
    _run(CameraUpdate.newLatLngBounds(b, left: padding.left, top: padding.top, right: padding.right, bottom: padding.bottom), duration);
  }

  void moveTo(SenyoCamera c, {Duration duration = const Duration(milliseconds: 400)}) =>
      _run(CameraUpdate.newCameraPosition(CameraPosition(target: LatLng(c.center[1], c.center[0]), zoom: c.zoom, bearing: c.bearing, tilt: c.pitch)), duration);

  void _run(CameraUpdate u, Duration duration) {
    final s = _state, m = s?._map;
    if (s == null || m == null || !s._styled) {
      _later = () => _run(u, Duration.zero);
      return;
    }
    unawaited((duration == Duration.zero ? m.moveCamera(u) : m.animateCamera(u, duration: duration)).then<void>((_) {}, onError: (_) {}));
  }
}

class SenyoMap extends StatefulWidget {
  const SenyoMap({
    super.key,
    required this.initial,
    this.controller,
    this.overlay = const SenyoOverlay(),
    this.position,
    this.padding = EdgeInsets.zero,
    this.dark = false,
    this.driving = false,
    this.onTap,
    this.onUserMove,
    this.onCameraIdle,
    this.onStatus,
    this.openHost = openSenyoHost,
  });

  /// この部品を出せる端末か。Windows と macOS では使えない（maplibre_gl の対象外）
  static bool get supported => kIsWeb || defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS;

  final SenyoCamera initial;
  final SenyoMapController? controller;
  final SenyoOverlay overlay;
  final ValueListenable<SenyoPosition?>? position; // 位置が届くたびに変わる。線は送り直さない
  final EdgeInsets padding; // 操作の板で隠れる分
  final bool dark, driving;
  final ValueChanged<SenyoTap>? onTap;
  final VoidCallback? onUserMove; // 人が指で動かしたときだけ
  final ValueChanged<SenyoCamera>? onCameraIdle;
  final void Function(SenyoStatus status, String? reason)? onStatus; // failed になったら、使う側で模式図に替える
  final Future<SenyoHost> Function({void Function(Object? error)? onResult}) openHost;

  @override
  State<SenyoMap> createState() => _SenyoMapState();
}

class _SenyoMapState extends State<SenyoMap> with WidgetsBindingObserver {
  SenyoHost? _host;
  Map<String, ({int min, int max})>? _zooms;
  MapLibreMapController? _map;
  String? _style;
  bool _styled = false;
  SenyoStatus _status = SenyoStatus.loading;
  SenyoOverlay? _sent;
  int _misses = 0, _styleTurn = 0;
  Timer? _giveUp;
  bool _sendingMe = false, _meAgain = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.controller?._state = this;
    widget.position?.addListener(_sendMe);
    unawaited(_open());
  }

  @override
  void didUpdateWidget(SenyoMap old) {
    super.didUpdateWidget(old);
    if (old.controller != widget.controller) {
      if (old.controller?._state == this) old.controller?._state = null;
      widget.controller?._state = this;
    }
    if (old.position != widget.position) {
      old.position?.removeListener(_sendMe);
      widget.position?.addListener(_sendMe);
      _sendMe();
    }
    if (old.dark != widget.dark || old.driving != widget.driving) unawaited(_loadStyle());
    if (old.padding != widget.padding) _sendPadding();
    if (!identical(old.overlay, widget.overlay)) unawaited(_sendOverlay());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    if (widget.controller?._state == this) widget.controller?._state = null;
    widget.position?.removeListener(_sendMe);
    _giveUp?.cancel();
    unawaited(_host?.close());
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_host?.wake());
  }

  Future<void> _open() async {
    await Future<void>.value(); // onStatus を、組み立ての途中で呼ばない
    if (!SenyoMap.supported) return _fail('この端末では専用マップを使えません');
    try {
      final h = await widget.openHost(onResult: _onTile);
      if (!mounted) return unawaited(h.close());
      _host = h;
      _zooms = await h.tiles.open();
      if (mounted) await _loadStyle();
      // 地図そのものが立ち上がらないとき（WebGL が使えないなど）も、待たせたままにしない
      _giveUp = Timer(const Duration(seconds: 20), () => _styled ? null : _fail('地図を表示できません'));
    } catch (e) {
      _fail('$e');
    }
  }

  void _say(SenyoStatus s, [String? reason]) {
    if (!mounted || s == _status) return;
    _status = s;
    widget.onStatus?.call(s, reason);
  }

  void _fail(String reason) => _say(SenyoStatus.failed, reason);

  /// 1 枚だけの失敗では替えない。8 枚続けて読めなければ、読めないと知らせ、また読めたら戻す
  void _onTile(Object? error) {
    if (error == null) {
      _misses = 0;
      if (_status == SenyoStatus.failed && _styled) _say(SenyoStatus.ready);
    } else if (++_misses >= 8 && _styled) {
      _fail('$error');
    }
  }

  Future<void> _loadStyle() async {
    final h = _host, z = _zooms, turn = ++_styleTurn;
    if (h == null || z == null) return;
    final text = await rootBundle.loadString('assets/map/${widget.driving ? 'drive' : 'plan'}-${widget.dark ? 'night' : 'day'}.json');
    if (!mounted || turn != _styleTurn) return;
    final j = jsonDecode(text.replaceAll('{{tiles}}', h.tilesUrl).replaceAll('{{assets}}', h.assetsUrl)) as Map<String, dynamic>;
    for (final e in z.entries) {
      (j['sources'] as Map<String, dynamic>)[e.key] = {...(j['sources'] as Map)[e.key] as Map<String, dynamic>, 'minzoom': e.value.min, 'maxzoom': e.value.max};
    }
    setState(() {
      _styled = false;
      _sent = null;
      _style = jsonEncode(j);
    });
  }

  Future<void> _onStyle() async {
    final m = _map;
    if (m == null || !mounted) return;
    final img = await _meImage(widget.dark);
    if (!mounted) return;
    await m.addImage('nav-me', img, false, 3);
    if (!mounted) return;
    _styled = true;
    _giveUp?.cancel();
    _sendPadding();
    unawaited(_sendOverlay());
    _sendMe();
    final later = widget.controller?._later;
    widget.controller?._later = null;
    later?.call();
    _say(SenyoStatus.ready);
  }

  static Map<String, dynamic> _fc(Iterable<Map<String, dynamic>> f) => {'type': 'FeatureCollection', 'features': f.toList()};
  static Map<String, dynamic> _line(SenyoLine l, [Map<String, dynamic> p = const {}]) => {'type': 'Feature', 'properties': p, 'geometry': {'type': 'LineString', 'coordinates': l}};
  static Map<String, dynamic> _point(LonLatPoint at, Map<String, dynamic> p) => {'type': 'Feature', 'properties': p, 'geometry': {'type': 'Point', 'coordinates': at}};

  Future<void> _sendOverlay() async {
    final m = _map, o = widget.overlay, was = _sent;
    if (m == null || !_styled) return;
    _sent = o;
    bool ok(SenyoLine l) => l.length > 1;
    await Future.wait([
      if (!identical(was?.route, o.route)) m.setGeoJsonSource('nav-route', _fc([if (ok(o.route)) _line(o.route)])),
      if (!identical(was?.alternatives, o.alternatives)) m.setGeoJsonSource('nav-alts', _fc([for (final a in o.alternatives) if (ok(a.line)) _line(a.line, {'id': a.id})])),
      if (!identical(was?.excluded, o.excluded)) m.setGeoJsonSource('nav-excluded', _fc([for (final l in o.excluded) if (ok(l)) _line(l)])),
      if (!identical(was?.narrow, o.narrow)) m.setGeoJsonSource('nav-narrow', _fc([for (final n in o.narrow) if (ok(n.line)) _line(n.line, {'lv': n.level})])),
      if (!identical(was?.highlight, o.highlight)) m.setGeoJsonSource('nav-highlight', _fc([for (final l in o.highlight) if (ok(l)) _line(l)])),
      if (!identical(was?.marks, o.marks)) m.setGeoJsonSource('nav-marks', _fc([for (final k in o.marks) _point(k.at, {'kind': k.kind.name, 'label': k.label})])),
    ]).then<void>((_) {}, onError: (_) => _sent = null); // スタイルの入れ替えと重なったときは、入れ替えのあとで全部送る
  }

  /// 送っている間に次の位置が届いたら、終わってから最後の 1 つだけ送る
  Future<void> _sendMe() async {
    final m = _map;
    if (m == null || !_styled) return;
    if (_sendingMe) {
      _meAgain = true;
      return;
    }
    _sendingMe = true;
    try {
      do {
        _meAgain = false;
        final p = widget.position?.value;
        await m.setGeoJsonSource('nav-me', _fc([if (p != null) _point(p.at, {'bearing': p.bearing})]));
      } while (_meAgain && mounted && _styled);
    } catch (_) {
      // スタイルの入れ替えのあとで、また送る
    } finally {
      _sendingMe = false;
    }
  }

  void _sendPadding() {
    if (_styled) unawaited(_map?.updateContentInsets(widget.padding).then<void>((_) {}, onError: (_) {}));
  }

  Future<void> _idle() async {
    final m = _map;
    if (m == null || widget.onCameraIdle == null) return;
    final c = await m.queryCameraPosition();
    if (c != null && mounted) widget.onCameraIdle?.call(SenyoCamera(center: [c.target.longitude, c.target.latitude], zoom: c.zoom, bearing: c.bearing, pitch: c.tilt));
  }

  Future<void> _tap(math.Point<double> p, LatLng at) async {
    if (widget.onTap == null) return;
    final zoom = (await _map?.queryCameraPosition())?.zoom ?? widget.initial.zoom;
    if (mounted) widget.onTap?.call(SenyoTap([at.longitude, at.latitude], Offset(p.x, p.y), 24 * senyoMetersPerPixel(zoom, at.latitude)));
  }

  /// 現在地の矢印。北を向いた形で描き、向きは地図の側で回す
  static Future<Uint8List> _meImage(bool dark) async {
    const size = 132.0; // 44 px の 3 倍
    final rec = ui.PictureRecorder(), c = Canvas(rec);
    final arrow = Path()..moveTo(66, 16)..lineTo(104, 108)..lineTo(66, 88)..lineTo(28, 108)..close();
    c.drawPath(arrow, Paint()..style = PaintingStyle.stroke..strokeWidth = 16..strokeJoin = StrokeJoin.round..color = dark ? const Color(0xff0f1115) : const Color(0xffffffff));
    c.drawPath(arrow, Paint()..color = dark ? const Color(0xffffe45c) : const Color(0xffc50f1f));
    final img = await rec.endRecording().toImage(size.toInt(), size.toInt());
    final png = await img.toByteData(format: ui.ImageByteFormat.png);
    img.dispose();
    return png!.buffer.asUint8List();
  }

  @override
  Widget build(BuildContext context) {
    final style = _style, ground = widget.dark ? const Color(0xff15171a) : const Color(0xffefede6);
    if (style == null) return ColoredBox(color: ground);
    final i = widget.initial;
    return Semantics(
      label: '地図',
      child: MapLibreMap(
        styleString: style,
        initialCameraPosition: CameraPosition(target: LatLng(i.center[1], i.center[0]), zoom: i.zoom, bearing: i.bearing, tilt: i.pitch),
        minMaxZoomPreference: const MinMaxZoomPreference(6, 19),
        foregroundLoadColor: ground,
        compassEnabled: false,
        annotationOrder: const [], // 線や印はスタイルの層で描くので、部品の注記は使わない
        onMapCreated: (m) => _map = m,
        onStyleLoadedCallback: () => unawaited(_onStyle()),
        onMapClick: (p, at) => unawaited(_tap(p, at)),
        onCameraMoveStarted: (r) {
          if (r == CameraMoveReason.gesture) widget.onUserMove?.call();
        },
        onCameraIdle: () => unawaited(_idle()),
      ),
    );
  }
}
