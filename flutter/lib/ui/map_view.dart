// 道路網の地図（app/app.js の mapSvg と同じ描き方）。指で拡大・移動でき、地図で選ぶエリアでは押した所のいちばん近い交差点を選ぶ。
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../engine/core.dart';
import '../engine/router.dart';
import '../engine/scoring.dart';
import '../guide/controller.dart';
import '../km1/km1_theme.dart';
import '../km1/km1_widgets.dart';
import '../region/search.dart';
import '../region/util.dart';
import '../senyo/senyo_map.dart';
import '../state.dart';
import 'road_info_view.dart';
import 'senyo_view.dart';

class MapView extends ConsumerStatefulWidget {
  const MapView({super.key, required this.st});
  final NaviState st;
  @override
  ConsumerState<MapView> createState() => _MapViewState();
}

class _MapViewState extends ConsumerState<MapView> {
  final ctl = TransformationController();
  final _zoom = ValueNotifier<double>(1); // 段階に丸めた拡大率（指を動かすたびに全部を描き直さない）
  String? _area;
  final _me = ValueNotifier<({Offset at, double bearing})?>(null); // 現在地（地図の座標）
  _Fit? _fit;
  Size _size = Size.zero;
  bool _follow = true; // 現在地を真ん中に保つ。指で動かしたら止める

  /// 現在地の印を動かし、追っている間は地図の真ん中に置く
  void _track(DriveView? v) {
    final fit = _fit, trip = widget.st.trip;
    if (v == null || fit == null || trip == null || _size.isEmpty) {
      _me.value = null;
      _follow = true;
      return;
    }
    final m = v.session.marker, o = trip.origin, at = fit.xy((m.pos.lon - o[0]) * mLonAt(o[1]), (m.pos.lat - o[1]) * mLat);
    _me.value = (at: at, bearing: m.bearing);
    if (!_follow) return;
    final k = (0.3 / fit.scale).clamp(1.0, 60.0); // 画面の 1 px が約 3 m。速い道でも次の曲がり角が入る
    double to(double p, double side) => (side / 2 - p * k).clamp(side * (1 - k), 0.0);
    ctl.value = Matrix4.identity()
      ..translateByDouble(to(at.dx, _size.width), to(at.dy, _size.height), 0, 1)
      ..scaleByDouble(k, k, 1, 1);
  }

  /// 押した場所を、出発地・寄る所・目的地にするボタン（都市圏）
  List<Widget> Function(BuildContext) _choose(NaviState st, double lon, double lat, J? road) {
    final name = road?['name'] as String?;
    final p = GeoPlace(name == null || name.isEmpty ? '地図で選んだ地点' : '$nameの地点', '$pickedOnMap（北緯 ${lat.toStringAsFixed(4)}、東経 ${lon.toStringAsFixed(4)}）', lon, lat);
    return (ctx) => [
      for (final (role, text) in [if (st.geoVias.length < maxVias) ('via', 'ここに寄る'), ('dest', '目的地にする'), ('origin', '出発地にする')])
        OutlinedButton(
          onPressed: () {
            Navigator.pop(ctx);
            ref.read(naviProvider.notifier).placeOnMap(role, p);
          },
          child: Text(text),
        ),
    ];
  }

  SenyoStatus _senyo = SenyoStatus.loading;
  bool _senyoOnce = false; // 一度は読めたか。読めたあとの失敗は、部品の中でまた読めるようになる
  int _senyoTry = 0;
  Timer? _senyoRetry;

  void _onSenyo(SenyoStatus s) {
    setState(() => _senyo = s);
    _senyoRetry?.cancel();
    if (s == SenyoStatus.ready) _senyoOnce = true;
    if (s != SenyoStatus.failed || _senyoOnce) return;
    // 開けなかったときは、間をあけて作り直す（1 分から倍に、30 分まで）
    _senyoRetry = Timer(Duration(minutes: math.min(1 << math.min(_senyoTry, 5), 30)), () {
      if (!mounted) return;
      setState(() {
        _senyoTry++;
        _senyo = SenyoStatus.loading;
      });
    });
  }

  /// 専用マップを押した: 近くの道路の情報と、その場所を地点にするボタンを出す
  void _tapSenyo(SenyoTap t) {
    final st = widget.st, o = st.trip?.origin, driving = ref.read(driveProvider) != null;
    final [lon, lat] = t.at;
    final link = o == null ? null : _Fit.metres.nearestLink(st.graph, Offset((lon - o[0]) * mLonAt(o[1]), -(lat - o[1]) * mLat), t.reach);
    final free = !driving && (st.screen == Screen.compare || st.screen == Screen.search);
    if (link == null && !free) return;
    final route = st.screen == Screen.guide || st.screen == Screen.arrive ? st.guide?.route : (st.stale ? null : st.selectedRoute);
    final dir = link == null ? null : route?.r.arcs.where((a) => a.linkId == link['id']).firstOrNull?.dir;
    showRoadSheet(context, link, st.vehicle, st.b.params, dir: dir, actions: free ? _choose(st, lon, lat, link) : null);
  }

  @override
  void initState() {
    super.initState();
    ctl.addListener(() => _zoom.value = math.pow(1.5, (math.log(ctl.value.getMaxScaleOnAxis()) / math.log(1.5)).round()).toDouble());
  }

  @override
  void dispose() {
    _senyoRetry?.cancel();
    ctl.dispose();
    _zoom.dispose();
    _me.dispose();
    super.dispose();
  }

  @override
  void didUpdateWidget(MapView old) {
    super.didUpdateWidget(old);
    if (_area != widget.st.area || !identical(old.st.graph, widget.st.graph)) ctl.value = Matrix4.identity();
  }

  @override
  Widget build(BuildContext context) {
    final st = widget.st;
    if (!ref.watch(senyoOnProvider) || !senyoCovers(st)) {
      _senyo = SenyoStatus.loading;
      _senyoOnce = false;
      _senyoRetry?.cancel();
      return _schematic(context);
    }
    // 専用マップの用意ができるまでと、読めないときは、模式図を上に重ねる
    final ready = _senyo == SenyoStatus.ready, behind = !(ModalRoute.isCurrentOf(context) ?? true);
    return Stack(
      children: [
        Positioned.fill(child: SenyoView(key: ValueKey(_senyoTry), st: st, onTap: _tapSenyo, onStatus: _onSenyo)),
        if (ready && st.graph.nodes.isNotEmpty) Positioned(top: Km1Space.sm, right: Km1Space.sm, child: OverMap(child: _Legend(st: st, colors: SenyoColors.of(context)))),
        if (ready) Positioned(
            left: 0,
            bottom: 28, // 右下に、地図そのものの出典が出る
            right: Km1Space.xxl,
            child: IgnorePointer(
              child: Align(
                alignment: Alignment.centerLeft,
                child: ColoredBox(
                  color: context.km1.surface.withValues(alpha: 0.8),
                  child: const Padding(padding: EdgeInsets.symmetric(horizontal: Km1Space.xs), child: _Attribution(senyoAttribution)),
                ),
              ),
            ),
          ),
        if (!ready && (st.graph.nodes.isNotEmpty || _senyo == SenyoStatus.failed)) Positioned.fill(child: OverMap(child: _schematic(context))),
        if (behind) const Positioned.fill(child: OverMap(child: SizedBox.expand())), // 上に出ている板を押したとき、Web で地図が反応しないように
      ],
    );
  }

  Widget _schematic(BuildContext context) {
    final st = widget.st;
    _area = st.area;
    final driving = ref.watch(driveProvider.select((v) => v != null));
    ref.listen(driveProvider, (_, v) => _track(v));
    if (st.graph.nodes.isEmpty) {
      return ColoredBox(
        color: context.km1.canvas,
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(Km1Space.xxl),
            child: Text(st.loading ?? '出発地と目的地を決めると、経路と、そのまわりの道路を表示します。', textAlign: TextAlign.center, style: Km1Text.body1Para.copyWith(color: context.km1.inkSecondary)),
          ),
        ),
      );
    }
    final c = context.km1;
    final picking = st.screen == Screen.search && st.def.pickOnMap;
    final sel = st.screen == Screen.guide || st.screen == Screen.arrive ? st.guide?.route : (st.stale ? null : st.selectedRoute);
    final label = sel != null ? '地図。選んだ経路は ${sel.r.nodeIds.length} か所の交差点を通ります。' : '地図。${st.def.label}の道路網です。${picking ? '押した場所にいちばん近い交差点を選びます。' : ''}';
    return LayoutBuilder(
      builder: (context, box) {
        final size = Size(box.maxWidth, box.maxHeight);
        final fit = _Fit.of(st.graph, size, st.area == 'sample');
        final moved = _fit?.scale != fit.scale || _size != size;
        _fit = fit;
        _size = size;
        if (moved && driving) WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? _track(ref.read(driveProvider)) : null);
        return Stack(
          children: [
            Positioned.fill(
              child: ColoredBox(
                color: c.canvas,
                child: Semantics(
                  label: label,
                  image: true,
                  child: InteractiveViewer(
                    transformationController: ctl,
                    minScale: 1,
                    onInteractionUpdate: (e) {
                      if (driving && _follow && (e.focalPointDelta.distance > 2 || e.scale != 1)) setState(() => _follow = false);
                    },
                    maxScale: st.def.metro ? 60 : 12,
                    child: GestureDetector(
                      onTapUp: (e) {
                        if (picking) {
                          final id = fit.nearest(st.graph, e.localPosition);
                          if (id != null) ref.read(naviProvider.notifier).pickNode(id);
                          return;
                        }
                        // 道路を押すと詳しい情報を出す（DEC-031）。指の大きさ（約 24 px）を拡大率で割って地図の座標にする
                        final z = ctl.value.getMaxScaleOnAxis();
                        final link = fit.nearestLink(st.graph, e.localPosition, 24 / z);
                        final o = st.trip?.origin, free = o != null && !driving && (st.screen == Screen.compare || st.screen == Screen.search);
                        if (link == null && !free) return;
                        final onRoute = sel?.r.arcs.where((a) => a.linkId == link?['id']).firstOrNull;
                        showRoadSheet(context, link, st.vehicle, st.b.params, dir: onRoute?.dir, actions: free ? _choose(st, o[0] + fit.at(e.localPosition).dx / mLonAt(o[1]), o[1] + fit.at(e.localPosition).dy / mLat, link) : null);
                      },
                      child: ValueListenableBuilder<Set<String>>(
                        valueListenable: pickedRoad,
                        builder: (context, picked, _) => ValueListenableBuilder<double>(
                          valueListenable: _zoom,
                          builder: (context, z, _) => Stack(
                            children: [
                              RepaintBoundary(
                                child: CustomPaint(size: size, painter: _MapPainter(st, fit, c, sel, picked, st.def.metro ? z : 1)),
                              ),
                              if (driving) CustomPaint(size: size, painter: _MePainter(_me, c, z)),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            Positioned(left: Km1Space.sm, bottom: Km1Space.xs, right: Km1Space.sm, child: _Attribution(st.def.attribution)),
            if (driving && !_follow)
              FollowButton(() {
                setState(() => _follow = true);
                _track(ref.read(driveProvider));
              }),
            Positioned(
              top: Km1Space.sm,
              right: Km1Space.sm,
              child: _Legend(st: st),
            ),
          ],
        );
      },
    );
  }
}

/// 現在地の印。進む向きの矢じり
class _MePainter extends CustomPainter {
  _MePainter(this.me, this.c, this.z) : super(repaint: me);
  final ValueNotifier<({Offset at, double bearing})?> me;
  final Km1Colors c;
  final double z;
  @override
  void paint(Canvas canvas, Size size) {
    final m = me.value;
    if (m == null) return;
    canvas
      ..translate(m.at.dx, m.at.dy)
      ..scale(1 / z)
      ..rotate(m.bearing * math.pi / 180)
      ..drawCircle(Offset.zero, 20, Paint()..color = c.surface)
      ..drawCircle(
        Offset.zero,
        20,
        Paint()
          ..color = c.brand
          ..style = PaintingStyle.stroke
          ..strokeWidth = 3,
      )
      ..drawPath(
        Path()
          ..moveTo(0, -13)
          ..lineTo(9, 10)
          ..lineTo(0, 5)
          ..lineTo(-9, 10)
          ..close(),
        Paint()..color = c.brand,
      );
  }

  @override
  bool shouldRepaint(covariant _MePainter old) => old.z != z || old.c != c;
}

class _Attribution extends StatelessWidget {
  const _Attribution(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Text(
    text,
    maxLines: 2,
    overflow: TextOverflow.ellipsis,
    style: Km1Text.caption1.copyWith(color: context.km1.inkSecondary, fontSize: 12),
  );
}

class _Legend extends StatelessWidget {
  const _Legend({required this.st, this.colors});
  final NaviState st;
  final SenyoColors? colors; // 専用マップの線の色。なければ模式図の色
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    Widget row(Color color, String t, {bool dash = false}) => Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        CustomPaint(size: const Size(24, 8), painter: _LinePainter(color, dash)),
        const SizedBox(width: Km1Space.xs),
        Text(t, style: Km1Text.caption1.copyWith(color: c.ink)),
      ],
    );
    return Container(
      padding: const EdgeInsets.all(Km1Space.sm),
      decoration: BoxDecoration(
        color: c.surface,
        border: Border.all(color: c.stroke),
        borderRadius: BorderRadius.circular(Km1Radius.md),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          row(colors?.route ?? c.brand, '選んだ経路'),
          if (st.screen == Screen.compare) row(colors?.alternative ?? c.brandStroke, 'ほかの候補', dash: colors == null),
          if (st.showNarrow && colors != null) row(colors!.narrow, '狭い道（L2〜L5）'),
          if (st.showNarrow && colors == null) ...[row(c.warningInk, '狭路 L2'), row(c.danger, '狭路 L3'), row(c.dangerInk, '狭路 L4'), row(c.ink, '狭路 L5')],
          if (!st.def.metro) row(c.inkSecondary, '幅員不明', dash: true),
        ],
      ),
    );
  }
}

class _LinePainter extends CustomPainter {
  _LinePainter(this.color, this.dash);
  final Color color;
  final bool dash;
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color
      ..strokeWidth = 3;
    if (!dash) {
      canvas.drawLine(Offset(0, size.height / 2), Offset(size.width, size.height / 2), p);
    } else {
      for (var x = 0.0; x < size.width; x += 8) {
        canvas.drawLine(Offset(x, size.height / 2), Offset(math.min(x + 4, size.width), size.height / 2), p);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _LinePainter old) => old.color != color;
}

/// 道路網の座標（m、y は北が正）を画面に合わせる
class _Fit {
  _Fit(this.minX, this.maxY, this.scale, this.ox, this.oy, this.k);
  final double minX, maxY, scale, ox, oy, k;

  static final metres = _Fit(0, 0, 1, 0, 0, 1); // 道路網の座標のまま（y だけ下向き）測る
  static _Fit of(RoadGraph g, Size size, bool roomRight) {
    var x0 = double.infinity, x1 = -double.infinity, y0 = double.infinity, y1 = -double.infinity;
    for (final n in g.nodes.values) {
      final x = d(n['x']), y = d(n['y']);
      x0 = math.min(x0, x);
      x1 = math.max(x1, x);
      y0 = math.min(y0, y);
      y1 = math.max(y1, y);
    }
    final span = math.max(x1 - x0, y1 - y0);
    final k = span / 3600;
    final pad = 300 * k, padR = (roomRight ? 760 : 300) * k;
    final w = x1 - x0 + pad + padR, h = y1 - y0 + pad * 2;
    final s = math.min(size.width / w, size.height / h);
    final ox = (size.width - w * s) / 2 + pad * s, oy = (size.height - h * s) / 2 + pad * s;
    return _Fit(x0, y1, s, ox, oy, k * s);
  }

  Offset p(J n) => Offset(ox + (d(n['x']) - minX) * scale, oy + (maxY - d(n['y'])) * scale);
  /// 画面の位置の、道路網の座標
  Offset at(Offset p) => Offset(minX + (p.dx - ox) / scale, maxY - (p.dy - oy) / scale);
  Offset xy(num x, num y) => Offset(ox + (x - minX) * scale, oy + (maxY - y) * scale);

  /// 押した位置にいちばん近い区間（画面の px で maxPx 以内）。同じくらいなら上位の種別を選ぶ
  J? nearestLink(RoadGraph g, Offset at, double maxPx) {
    const rank = {'expressway': 6, 'motorway': 5, 'national': 4, 'prefectural': 3, 'major_local': 3, 'municipal': 2, 'residential': 1, 'alley': 0};
    J? best;
    var bd = maxPx;
    for (final l in g.links.values) {
      final pts = [p(g.node(l['from'] as String)), for (final s in (l['shape'] as List? ?? const [])) xy((s as List)[0] as num, s[1] as num), p(g.node(l['to'] as String))];
      for (var i = 1; i < pts.length; i++) {
        final a = pts[i - 1], b = pts[i], ab = b - a;
        final len2 = ab.distanceSquared;
        final t = len2 == 0 ? 0.0 : (((at - a).dx * ab.dx + (at - a).dy * ab.dy) / len2).clamp(0.0, 1.0);
        final dd = (a + ab * t - at).distance;
        final better = dd < bd - 0.5 || (best != null && (dd - bd).abs() <= 0.5 && (rank[l['roadClass']] ?? 0) > (rank[best['roadClass']] ?? 0));
        if (better) {
          bd = dd;
          best = l;
        }
      }
    }
    return best;
  }

  String? nearest(RoadGraph g, Offset at) {
    String? best;
    var bd = double.infinity;
    for (final n in g.nodes.values) {
      final dd = (p(n) - at).distanceSquared;
      if (dd < bd) {
        bd = dd;
        best = n['id'] as String;
      }
    }
    return best;
  }
}

class _MapPainter extends CustomPainter {
  _MapPainter(this.st, this.fit, this.c, this.sel, [this.picked = const {}, this.z = 1]);
  final NaviState st;
  final _Fit fit;
  final Km1Colors c;
  final Candidate? sel;
  final Set<String> picked; // 押した道路・選んだ区間（DEC-031）
  final double z; // 都市圏の地図の拡大率。線と文字の太さを、拡大しても同じに見せる

  static const _width = {'expressway': 30, 'motorway': 30, 'national': 34, 'major_local': 34, 'prefectural': 24, 'municipal': 18, 'residential': 14, 'alley': 10};

  List<Offset> _pts(J l, [bool forward = true]) {
    final g = st.graph;
    final pts = [fit.p(g.node(l['from'] as String)), for (final s in (l['shape'] as List? ?? const [])) fit.xy((s as List)[0] as num, s[1] as num), fit.p(g.node(l['to'] as String))];
    return forward ? pts : pts.reversed.toList();
  }

  Path _path(List<Offset> pts) {
    final p = Path()..moveTo(pts.first.dx, pts.first.dy);
    for (final o in pts.skip(1)) {
      p.lineTo(o.dx, o.dy);
    }
    return p;
  }

  Path _routePath(List<Arc> arcs) {
    final pts = <Offset>[];
    for (var i = 0; i < arcs.length; i++) {
      final a = arcs[i];
      final x = _pts(a.link, a.from == a.link['from']);
      pts.addAll(i == 0 ? x : x.skip(1));
    }
    return _path(pts);
  }

  /// 都市圏の道路: 種別ごとに 1 本の線の束にまとめて描く（1 区間ずつ描くと重い）
  void _metroRoads(Canvas canvas, List<J> links, Map<int, Color> narrowColor) {
    final by = <int, Path>{}, narrow = <int, Path>{};
    for (final l in links) {
      final rank = switch (l['roadClass']) {
        'expressway' || 'motorway' => 3,
        'national' => 2,
        'prefectural' || 'major_local' => 1,
        _ => 0,
      };
      final path = _path(_pts(l));
      (by[rank] ??= Path()).addPath(path, Offset.zero);
      if (st.showNarrow) {
        final lv = resolveWidth(l, st.vehicle, st.b.params).level;
        if (narrowColor.containsKey(lv)) (narrow[lv] ??= Path()).addPath(path, Offset.zero);
      }
    }
    const w = [0.8, 1.4, 2.2, 3.0];
    for (var i = 0; i < 4; i++) {
      if (by[i] != null) canvas.drawPath(by[i]!, _stroke(i == 0 ? c.stroke : (i == 3 ? c.inkSecondary : c.strokeStrong), w[i] / z));
    }
    for (final e in narrow.entries) {
      canvas.drawPath(e.value, _stroke(narrowColor[e.key]!, 1.6 / z));
    }
  }

  void _dashed(Canvas canvas, Path path, Paint paint, double on, double off) {
    for (final m in path.computeMetrics()) {
      var dist = 0.0;
      while (dist < m.length) {
        canvas.drawPath(m.extractPath(dist, math.min(dist + on, m.length)), paint);
        dist += on + off;
      }
    }
  }

  Paint _stroke(Color color, double w) => Paint()
    ..color = color
    ..strokeWidth = w
    ..style = PaintingStyle.stroke
    ..strokeCap = StrokeCap.round
    ..strokeJoin = StrokeJoin.round;

  @override
  void paint(Canvas canvas, Size size) {
    // 線は地図の縮尺に合わせ、文字・旗・印は小さくなりすぎないよう下限を置く
    final g = st.graph;
    // 都市圏は数十〜数百 km を描くので、線の太さは縮尺でなく画面の大きさで決める
    final metro = st.def.metro;
    final k = metro ? 0.2 / z : fit.k * 1.5;
    final ks = metro ? 0.3 / z : math.max(fit.k, 0.3);
    final narrowColor = {2: c.warningInk, 3: c.danger, 4: c.dangerInk, 5: c.ink};
    final links = g.links.values.toList();
    // 縁 → 塗り の順に描く（交差点で縁が上に出ないように）
    if (metro) _metroRoads(canvas, links, narrowColor);
    for (final l in metro ? const <J>[] : links) {
      final w = (_width[l['roadClass']] ?? 16) * k;
      canvas.drawPath(_path(_pts(l)), _stroke(c.strokeStrong, w + 10 * k));
    }
    for (final l in metro ? const <J>[] : links) {
      final w = (_width[l['roadClass']] ?? 16) * k;
      final path = _path(_pts(l));
      canvas.drawPath(path, _stroke(l['expressway'] == true ? c.surfaceSunken : c.surface, w));
      if (st.showNarrow) {
        final lv = resolveWidth(l, st.vehicle, st.b.params).level;
        final nc = narrowColor[lv];
        if (nc != null) canvas.drawPath(path, _stroke(nc, w * 0.6));
      }
      if (l['oneway'] == true) _dashed(canvas, path, _stroke(c.inkSecondary, 3 * k), 4 * k, 40 * k);
      if (jOf(l['restrictions'])?['noEntry'] == true) {
        _dashed(canvas, path, _stroke(c.danger, 7 * k), 8 * k, 10 * k);
      } else if (jList(l['timeRules']).isNotEmpty) {
        _dashed(canvas, path, _stroke(c.warningInk, 6 * k), 14 * k, 12 * k);
      }
      final unknown = jList(l['widths']).isEmpty && l['widthRange'] == null && l['effectiveWidthM'] == null;
      if (unknown) _dashed(canvas, path, _stroke(c.inkSecondary, 6 * k), 10 * k, 18 * k);
    }
    // 候補の比較：ほかの候補は点線、除外した区間は赤の点線
    if (st.screen == Screen.compare && st.result?.ok == true && !st.stale) {
      final seen = <String>{};
      for (final cand in st.candidates) {
        if (cand.id == st.selected || cand.sameAs != null || seen.contains(cand.signature)) continue;
        seen.add(cand.signature);
        _dashed(canvas, _routePath(cand.r.arcs), _stroke(c.brandStroke, 16 * k), 36 * k, 26 * k);
        final mid = g.node(cand.r.nodeIds[cand.r.nodeIds.length ~/ 2]);
        _tag(canvas, fit.p(mid).translate(0, -70 * ks), cand.label, ks);
      }
      final blocked = {for (final b in st.result!.blocked) b.linkId};
      for (final l in links) {
        if (metro && blocked.contains(l['id'])) canvas.drawPath(_path(_pts(l)), _stroke(c.danger, 6 * k));
        if (!metro && blocked.contains(l['id'])) _dashed(canvas, _path(_pts(l)), _stroke(c.danger, 10 * k), 12 * k, 14 * k);
      }
    }
    if (sel != null) {
      final path = _routePath(sel!.r.arcs);
      canvas.drawPath(path, _stroke(c.surface, 44 * k));
      canvas.drawPath(path, _stroke(c.brand, 26 * k));
      final gd = st.guide;
      if (gd != null && st.screen == Screen.guide && !metro) {
        final step = gd.steps[gd.idx];
        final upto = sel!.r.nodeIds.indexOf(step.nodeId);
        if (upto > 0) canvas.drawPath(_routePath(sel!.r.arcs.sublist(0, upto)), _stroke(c.inkSecondary, 26 * k));
        final at = fit.p(g.node(step.nodeId));
        canvas.drawCircle(at, 46 * ks, Paint()..color = c.surface);
        canvas.drawCircle(at, 46 * ks, _stroke(c.brand, 10 * ks));
        canvas.drawCircle(at, 22 * ks, Paint()..color = c.brand);
      }
    }
    // 押した道路・選んだ区間を目立たせる（青緑の太い線）
    if (picked.isNotEmpty) {
      for (final id in picked) {
        final l = g.links[id];
        if (l == null) continue;
        final path = _path(_pts(l));
        canvas.drawPath(path, _stroke(c.surface, 40 * k));
        canvas.drawPath(path, _stroke(const Color(0xFF008575), 24 * k));
      }
    }
    // 信号（観測は塗り、推定は縁だけ）・地物
    if (g.pois.isNotEmpty && !metro) {
      for (final n in g.nodes.values) {
        final at = fit.p(n);
        final r = Rect.fromCenter(center: at, width: 20 * ks, height: 20 * ks);
        if (n['signal'] == true) canvas.drawRRect(RRect.fromRectAndRadius(r, Radius.circular(4 * ks)), Paint()..color = c.ink);
        if (n['signalEstimate'] != null) canvas.drawRRect(RRect.fromRectAndRadius(r, Radius.circular(4 * ks)), _stroke(c.ink, 4 * ks));
      }
      const named = {'駅', '役所', 'コンビニ', 'ガソリンスタンド'};
      for (final p in g.pois) {
        final at = fit.xy(p['x'] as num, p['y'] as num);
        final major = named.contains(p['kind']);
        canvas.drawCircle(at, 9 * ks, Paint()..color = major ? c.brandInk : c.inkSecondary);
        if (major) _text(canvas, (p['name'] ?? '') as String, at.translate(14 * ks, -16 * ks), 30 * ks, minor: true);
      }
    }
    // 地名
    final pinned = {...st.stops};
    for (final n in metro ? const <J>[] : g.nodes.values) {
      if (n['name'] == null) continue;
      final major = n['poi'] == true;
      final below = pinned.contains(n['id']);
      _text(canvas, n['name'] as String, fit.p(n).translate(40 * ks, (below ? 50 : -90) * ks), (major ? 56 : 44) * ks, minor: !major);
    }
    // 旗
    void pin(String? id, String t) {
      if (id == null) return;
      final at = fit.p(g.node(id));
      final r = RRect.fromRectAndRadius(Rect.fromLTWH(at.dx - 74 * ks, at.dy - 118 * ks, 148 * ks, 70 * ks), Radius.circular(8 * ks));
      canvas.drawRRect(r, Paint()..color = c.brand);
      canvas.drawPath(
        Path()
          ..moveTo(at.dx - 18 * ks, at.dy - 50 * ks)
          ..lineTo(at.dx, at.dy - 18 * ks)
          ..lineTo(at.dx + 18 * ks, at.dy - 50 * ks)
          ..close(),
        Paint()..color = c.brand,
      );
      _text(canvas, t, Offset(at.dx, at.dy - 104 * ks), 38 * ks, color: c.onBrand, center: true, halo: false);
    }

    pin(st.origin, '出発');
    for (var i = 0; i < st.vias.length; i++) {
      pin(st.vias[i], st.vias.length > 1 ? '経由${i + 1}' : '経由');
    }
    pin(st.dest, '目的地');
  }

  void _tag(Canvas canvas, Offset at, String t, double k) {
    final fs = math.max(34 * k, 12.0 / z);
    final tp = TextPainter(text: TextSpan(text: t, style: TextStyle(fontSize: fs, fontWeight: FontWeight.w600, color: c.ink)), textDirection: TextDirection.ltr)..layout();
    final r = RRect.fromRectAndRadius(Rect.fromCenter(center: at, width: tp.width + fs * 1.2, height: tp.height + fs * 0.6), Radius.circular(Km1Radius.md / z));
    canvas.drawRRect(r, Paint()..color = c.surface);
    canvas.drawRRect(r, _stroke(c.strokeStrong, 1 / z));
    tp.paint(canvas, at.translate(-tp.width / 2, -tp.height / 2));
  }

  void _text(Canvas canvas, String t, Offset at, double size, {bool minor = false, Color? color, bool center = false, bool halo = true}) {
    final fs = math.max(size, 12.0 / z);
    final style = TextStyle(
      fontSize: fs,
      fontWeight: minor ? FontWeight.w400 : FontWeight.w600,
      color: color ?? (minor ? c.inkSecondary : c.ink),
      fontFamilyFallback: Km1Text.body1.fontFamilyFallback,
    );
    if (halo) {
      final hp = TextPainter(
        text: TextSpan(
          text: t,
          style: style.copyWith(
            foreground: Paint()
              ..style = PaintingStyle.stroke
              ..strokeWidth = fs / 4
              ..color = c.surface,
          ),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      hp.paint(canvas, center ? at.translate(-hp.width / 2, 0) : at);
    }
    final tp = TextPainter(
      text: TextSpan(text: t, style: style),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, center ? at.translate(-tp.width / 2, 0) : at);
  }

  @override
  bool shouldRepaint(covariant _MapPainter old) => old.st.rev != st.rev || old.fit.scale != fit.scale || old.c != c || old.picked != picked || old.z != z;
}
