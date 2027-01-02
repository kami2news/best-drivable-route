// 都市圏の経路・印・現在地を、専用マップ（関東、DEC-073）に載せる。使えない所では map_view.dart の模式図を使う（DEC-074）
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:pointer_interceptor/pointer_interceptor.dart';

import '../engine/core.dart';
import '../engine/scoring.dart';
import '../guide/controller.dart';
import '../km1/km1_icons_b.dart';
import '../km1/km1_theme.dart';
import '../km1/km1_widgets.dart';
import '../region/search.dart';
import '../region/util.dart';
import '../senyo/host_io.dart' if (dart.library.js_interop) '../senyo/host_web.dart';
import '../senyo/senyo_map.dart';
import '../state.dart';
import 'road_info_view.dart';

/// 専用マップを出せる端末か（テストでは差し替える）
final senyoOnProvider = Provider<bool>((_) => SenyoMap.supported);
final senyoHostProvider = Provider<Future<SenyoHost> Function({void Function(Object? error)? onResult})>((_) => openSenyoHost);

/// 地図を押して選んだ場所の説明の書き出し。この場所を選んだだけのときは、地図を動かさない
const pickedOnMap = '地図で選んだ場所';

/// 経路の計算に使ったデータの出典。地図そのものの出典は、部品が右下に出す
const senyoAttribution = '規制：JARTIC 交通規制情報／混雑：国土交通省「令和3年度 全国道路・街路交通情勢調査」を加工';

const _data = [138.39, 34.60, 141.13, 37.16]; // 専用マップの背景がある範囲（app/senyo.js の DATA_BBOX）
/// 走行中の縮尺（1 px が何 m か）。一般道は、専用マップに細い道が出る縮尺（16 より大きい）まで寄る
const _localMpp = 0.9, _expressMpp = 3.0;

List<GeoPlace> _points(NaviState st) => [?st.geoFrom, ...st.geoVias, ?st.geoTo];

/// 専用マップで出せる内容か。選んだ地点がすべて関東で、経路が背景のある範囲に収まるとき
bool senyoCovers(NaviState st) {
  if (!st.def.metro) return false;
  final kanto = st.b.regions.all.where((r) => r.id == 'shutoken').firstOrNull;
  if (kanto == null || !_points(st).every((p) => kanto.blocks.contains('${tileX(12, p.lon)}-${tileY(12, p.lat)}'))) return false;
  final b = _bounds(st);
  return b == null || (b[0] >= _data[0] && b[1] >= _data[1] && b[2] <= _data[2] && b[3] <= _data[3]);
}

/// 候補の経路がすべて入る範囲 [西, 南, 東, 北]
List<double>? _bounds(NaviState st) {
  final o = st.trip?.origin;
  if (o == null || st.stale || st.candidates.isEmpty) return null;
  var x0 = double.infinity, y0 = double.infinity, x1 = -double.infinity, y1 = -double.infinity;
  for (final c in st.candidates) {
    for (final id in c.r.nodeIds) {
      final (x, y) = xyOf(st.graph.node(id));
      x0 = math.min(x0, x);
      x1 = math.max(x1, x);
      y0 = math.min(y0, y);
      y1 = math.max(y1, y);
    }
  }
  return [..._ll(o, x0, y0), ..._ll(o, x1, y1)];
}

/// 専用マップのスタイル（assets/map/）の線の色。凡例に使う。食い違いは test/senyo_test.dart で止める
class SenyoColors {
  const SenyoColors._(this.route, this.alternative, this.narrow);
  final Color route, alternative, narrow;
  static const day = SenyoColors._(Color(0xFF10218B), Color(0xFF8A8886), Color(0xFFE3008C));
  static const night = SenyoColors._(Color(0xFFB3DBD7), Color(0xFF8A8886), Color(0xFFFF5CC8));
  static SenyoColors of(BuildContext context) => Theme.of(context).brightness == Brightness.dark ? night : day;
}

double _r6(double v) => (v * 1e6).roundToDouble() / 1e6;
LonLatPoint _ll(List<double> o, double x, double y) => [_r6(o[0] + x / mLonAt(o[1])), _r6(o[1] + y / mLat)];

SenyoLine linkLine(RoadGraph g, List<double> o, J l, {bool forward = true}) {
  final pts = [xyOf(g.node(l['from'] as String)), ...shapeOf(l), xyOf(g.node(l['to'] as String))];
  return [for (final (x, y) in forward ? pts : pts.reversed) _ll(o, x, y)];
}

SenyoLine routeLine(RoadGraph g, List<double> o, List<Arc> arcs) => [
  for (final (i, a) in arcs.indexed) ...linkLine(g, o, a.link, forward: a.from == a.link['from']).skip(i == 0 ? 0 : 1),
];

/// 材料が前と同じなら、前に作ったものをそのまま返す（同じ List なら、地図へ送り直されない）
class _Memo<T> {
  List<Object?>? _key;
  late T _value;
  T call(List<Object?> key, T Function() make) {
    final was = _key;
    if (was == null || was.length != key.length || [for (var i = 0; i < key.length; i++) i].any((i) => !identical(was[i], key[i]) && was[i] != key[i])) {
      _value = make();
      _key = key;
    }
    return _value;
  }
}

class SenyoView extends ConsumerStatefulWidget {
  const SenyoView({super.key, required this.st, required this.onTap, required this.onStatus});
  final NaviState st;
  final ValueChanged<SenyoTap> onTap;
  final ValueChanged<SenyoStatus> onStatus;
  @override
  ConsumerState<SenyoView> createState() => _SenyoViewState();
}

class _SenyoViewState extends ConsumerState<SenyoView> {
  final _ctl = SenyoMapController(), _me = ValueNotifier<SenyoPosition?>(null);
  final _route = _Memo<SenyoLine>(), _alts = _Memo<List<({String id, SenyoLine line})>>(), _excluded = _Memo<List<SenyoLine>>(), _highlight = _Memo<List<SenyoLine>>();
  final _narrow = _Memo<List<({SenyoLine line, int level})>>(), _marks = _Memo<List<SenyoMark>>();
  bool _follow = true;
  late final SenyoCamera _initial;

  @override
  void initState() {
    super.initState();
    final p = _points(widget.st).firstOrNull;
    _initial = SenyoCamera(center: p == null ? const [139.767, 35.681] : [p.lon, p.lat], zoom: p == null ? 10 : 14);
    _fit();
    final v = ref.read(driveProvider);
    if (v != null) _track(v);
  }

  @override
  void didUpdateWidget(SenyoView old) {
    super.didUpdateWidget(old);
    if (ref.read(driveProvider) != null) return;
    final now = widget.st, was = old.st;
    if (_bounds(now) != null) {
      if (!identical(now.trip, was.trip) || was.stale) _fit();
    } else {
      final before = _points(was), added = [for (final p in _points(now)) if (!before.contains(p)) p];
      if (added.any((p) => !p.sub.startsWith(pickedOnMap))) _fit();
    }
  }

  @override
  void dispose() {
    _me.dispose();
    super.dispose();
  }

  /// 経路の全体か、選んだ地点を画面に収める
  void _fit() {
    final ps = _points(widget.st);
    var b = _bounds(widget.st);
    if (b == null && ps.length == 1) return _ctl.moveTo(SenyoCamera(center: [ps.single.lon, ps.single.lat], zoom: 14));
    if (ps.isEmpty) return;
    b ??= [ps.map((p) => p.lon).reduce(math.min), ps.map((p) => p.lat).reduce(math.min), ps.map((p) => p.lon).reduce(math.max), ps.map((p) => p.lat).reduce(math.max)];
    _ctl.fit([b[0], b[1]], [b[2], b[3]], padding: const EdgeInsets.all(40));
  }

  void _track(DriveView? v) {
    if (v == null) {
      if (_me.value == null) return;
      _me.value = null;
      _follow = true;
      return _fit();
    }
    final m = v.session.marker, at = [m.pos.lon, m.pos.lat], was = _me.value;
    if (was != null && was.at[0] == at[0] && was.at[1] == at[1] && was.bearing == m.bearing) return;
    _me.value = SenyoPosition(at, m.bearing);
    if (_follow) _center(v.sim ? 450 : 900);
  }

  void _center(int ms) {
    final p = _me.value;
    if (p != null) _ctl.moveTo(SenyoCamera(center: p.at, zoom: senyoZoomFor(ref.read(driveProvider)?.session.onExpressway ?? false ? _expressMpp : _localMpp, p.at[1])), duration: Duration(milliseconds: ms));
  }

  SenyoOverlay _overlay(NaviState st, Set<String> picked) {
    final g = st.graph, o = st.trip?.origin, sel = st.screen == Screen.guide || st.screen == Screen.arrive ? st.guide?.route : (st.stale ? null : st.selectedRoute);
    final compare = o != null && st.screen == Screen.compare && st.result?.ok == true && !st.stale;
    SenyoLine link(String id) => g.links[id] == null ? const [] : linkLine(g, o!, g.links[id]!);
    return SenyoOverlay(
      route: _route([g, o, sel], () => o == null || sel == null ? const [] : routeLine(g, o, sel.r.arcs)),
      alternatives: _alts([g, o, compare ? st.result : null, sel?.id], () {
        final seen = {?sel?.signature};
        return [
          if (compare)
            for (final c in st.candidates)
              if (c.sameAs == null && seen.add(c.signature)) (id: c.id, line: routeLine(g, o, c.r.arcs)),
        ];
      }),
      excluded: _excluded([g, o, compare ? st.result : null], () => [if (compare) for (final id in {for (final b in st.result!.blocked) ?b.linkId}) link(id)]),
      narrow: _narrow([g, o, st.showNarrow, st.vehicle], () => [
        if (o != null && st.showNarrow)
          for (final l in g.links.values)
            if (resolveWidth(l, st.vehicle, st.b.params).level case final lv when lv >= 2) (line: linkLine(g, o, l), level: lv),
      ]),
      highlight: _highlight([g, o, picked], () => [if (o != null) for (final id in picked) link(id)]),
      marks: _marks([st.geoFrom, st.geoTo, ...st.geoVias], () => [
        if (st.geoFrom case final p?) SenyoMark(SenyoMarkKind.from, [p.lon, p.lat]),
        for (final (i, p) in st.geoVias.indexed) SenyoMark(SenyoMarkKind.via, [p.lon, p.lat], number: i + 1),
        if (st.geoTo case final p?) SenyoMark(SenyoMarkKind.to, [p.lon, p.lat]),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final driving = ref.watch(driveProvider.select((v) => v != null));
    ref.listen(driveProvider, (_, v) => _track(v));
    return Stack(
      children: [
        Positioned.fill(
          child: ValueListenableBuilder(
            valueListenable: pickedRoad,
            builder: (context, picked, _) => SenyoMap(
              initial: _initial,
              controller: _ctl,
              overlay: _overlay(widget.st, picked),
              position: _me,
              dark: Theme.of(context).brightness == Brightness.dark,
              driving: driving,
              openHost: ref.read(senyoHostProvider),
              onTap: widget.onTap,
              onStatus: (s, reason) {
                if (reason != null) debugPrint('専用マップ: $reason');
                widget.onStatus(s);
              },
              onUserMove: () {
                if (driving && _follow) setState(() => _follow = false);
              },
            ),
          ),
        ),
        if (driving && !_follow)
          FollowButton(() {
            setState(() => _follow = true);
            _center(400);
          }),
      ],
    );
  }
}

/// 地図の上に置く部品。Web では、地図が押した操作を先に取るので、それを止める（ほかの端末では何もしない）
class OverMap extends StatelessWidget {
  const OverMap({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) => PointerInterceptor(child: child);
}

/// 地図を指で動かしたあと、現在地に戻すボタン
class FollowButton extends StatelessWidget {
  const FollowButton(this.onPressed, {super.key});
  final VoidCallback onPressed;
  @override
  Widget build(BuildContext context) => Positioned(
    left: Km1Space.sm,
    top: Km1Space.sm,
    child: OverMap(
      child: FilledButton.icon(
        onPressed: onPressed,
        icon: Km1BIcon(Km1BIconName.location, size: Km1Size.iconSm, color: context.km1.onBrand),
        label: const Text('現在地に合わせる'),
      ),
    ),
  );
}
