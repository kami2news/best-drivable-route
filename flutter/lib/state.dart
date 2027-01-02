// 画面の状態（app/app.js の state と同じ流れ）
// 目的地を探す → ルートの条件と候補（必ず通る）→ 案内中 → 到着・道路の報告
import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:flutter/services.dart' show rootBundle;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'engine/core.dart';
import 'engine/router.dart';
import 'engine/scoring.dart';
import 'guide/plan.dart';
import 'guide/share.dart';
import 'region/job.dart';
import 'region/regions.dart';
import 'region/search.dart';
import 'region/service.dart';
import 'region/source.dart';
import 'region/util.dart';

/// 起動時に読むデータ（assets/data/。正本は data/ と engine/params.js）
class Bundle {
  Bundle({required this.params, required this.specs, required this.checked, required this.areas, required this.regions});
  final J params;
  final List<VehicleSpec> specs;
  final String checked;
  final Map<String, J> areas;
  final Regions regions; // 使える都市圏（道路網は通信で読む）
}

typedef AssetReader = Future<String> Function(String path);

Future<Bundle> loadBundle([AssetReader? read]) async {
  final r = read ?? rootBundle.loadString;
  final params = loadParams(await r('assets/data/params.json'));
  final v = jsonDecode(await r('assets/data/vehicles.json')) as J;
  final areas = <String, J>{'sample': jsonDecode(await r('assets/data/sample-area.json')) as J, 'tsurugamine': jsonDecode(await r('assets/data/tsurugamine-area.json')) as J};
  return Bundle(params: params, specs: [for (final s in jList(v['specs'])) VehicleSpec(s)], checked: v['checked'] as String, areas: areas, regions: Regions(jList(jsonDecode(await r('assets/data/regions.json')))));
}

final bundleProvider = FutureProvider<Bundle>((ref) => loadBundle());
final regionServiceProvider = Provider<RegionService>((ref) {
  final x = RegionService(ref.watch(bundleProvider).requireValue.regions, ref.watch(regionSourceProvider));
  ref.onDispose(x.dispose);
  return x;
});

class AreaDef {
  const AreaDef(this.id, this.label, this.origin, this.pickOnMap, this.attribution, {this.metro = false});
  final String id, label, attribution;
  final String? origin;
  final bool pickOnMap;
  final bool metro; // 都市圏の道路網を通信で読む
}

const areaDefs = {
  'sample': AreaDef('sample', 'サンプル市（架空データ）', 'S', false, 'サンプル市（架空データ）・地図表示は試作の模式図'),
  'tsurugamine': AreaDef('tsurugamine', '鶴ヶ峰駅周辺（国土地理院の実データ）', null, true, '出典：国土地理院（道路中心線・道路縁・建物・空中写真）、PLATEAU（国土交通省）、JARTIC 交通規制情報、地物 © OpenStreetMap contributors。規制は一部だけで、実際の案内には使えません'),
  'metro': AreaDef(
    'metro',
    '都市圏と全国の高速道路（通信で読む）',
    null,
    false,
    '地図：経路のまわりの道路だけを描いた模式図／道路：国土地理院／規制：JARTIC 交通規制情報／高速道路・信号・施設：© OpenStreetMap contributors／混雑：国土交通省「令和3年度 全国道路・街路交通情勢調査」を加工',
    metro: true,
  ),
};

enum Screen { search, compare, guide, arrive }

/// 施設名で探せる場所（サンプル市は施設のノード、実データは地物のいちばん近い交差点）
class Place {
  const Place(this.id, this.name, this.sub, [this.kind = '']);
  final String id, name, sub, kind;
}

/// 回る順番の比べ: 途中（text）・結果（reply）・比べられなかった（どちらも null）
class OrderView {
  const OrderView({this.text, this.reply});
  final String? text;
  final OrderReply? reply;
}

class Guide {
  Guide(this.route, this.steps, this.label);
  final Candidate route;
  final List<Step> steps;
  final String label;
  int idx = 0;
}

class NaviState {
  NaviState({
    required this.b,
    required this.area,
    required this.graph,
    required this.places,
    this.screen = Screen.search,
    this.origin,
    this.dest,
    this.vias = const [],
    this.pick = 'dest',
    this.showNarrow = false,
    required this.vehicle,
    this.specId,
    this.options = const RouteOptions(),
    this.calcKey,
    this.result,
    this.selected = 'recommended',
    this.guide,
    this.reports = const [],
    this.rev = 0,
    this.geoFrom,
    this.geoTo,
    this.geoVias = const [],
    this.loading,
    this.error,
    this.trip,
    this.when = const PlanWhen.now(),
    this.order,
  });
  final Bundle b;
  final String area;
  final RoadGraph graph;
  final List<Place> places;
  final Screen screen;
  final String? origin, dest, specId;
  final List<String?> vias;
  final String pick; // 選ぶのは出発地（origin）・目的地（dest）・足す寄る所（via）のどれか
  final bool showNarrow;
  final Vehicle vehicle;
  final RouteOptions options;
  final String? calcKey;
  final Plan? result;
  final String selected;
  final Guide? guide;
  final List<J> reports;
  final int rev;
  final GeoPlace? geoFrom, geoTo; // 都市圏の出発地・目的地
  final List<GeoPlace> geoVias; // 都市圏の寄る所（順番どおり）
  final String? loading, error; // 都市圏の読み込み・計算の途中と、止まった理由
  final TripReply? trip;
  final PlanWhen when; // 都市圏: いつ走るか
  final OrderView? order; // 都市圏: 回る順番の比べ

  AreaDef get def => areaDefs[area]!;
  List<String> get stops => [?origin, ...vias.whereType<String>(), ?dest];
  String get key => jsonEncode([
    vehicle.lengthM,
    vehicle.widthM,
    vehicle.heightM,
    vehicle.minTurnRadiusM,
    options.useExpressway,
    options.hasEtc,
    options.tollPolicy,
    options.narrowPolicy,
    if (def.metro) ...[when.kind, when.at?.millisecondsSinceEpoch, geoFrom?.lon, geoFrom?.lat, geoTo?.lon, geoTo?.lat, for (final v in geoVias) ...[v.lon, v.lat, v.stayMin == 0]] else ...[options.departAt, ...stops],
    reports.length,
  ]);
  bool get stale => calcKey == null || calcKey != key;
  List<Candidate> get candidates => result?.ok == true ? result!.candidates : const [];
  Candidate? get selectedRoute => candidates.where((c) => c.id == selected).firstOrNull;

  /// 候補の行程（地点ごとの、着く時刻と出る時刻）。都市圏だけ
  Timetable? timetableOf(Candidate? c, DateTime now) {
    final legs = trip?.legs[c?.id];
    return legs == null ? null : timetable(legs, [for (final v in geoVias) v.stayMin], when, now);
  }

  String nodeName(String? id) {
    if (id == null) return '';
    if (def.metro && id == origin && geoFrom != null) return geoFrom!.name;
    if (def.metro && id == dest && geoTo != null) return geoTo!.name;
    final n = graph.node(id);
    if (n['name'] != null) return n['name'] as String;
    final p = places.where((x) => x.id == id).firstOrNull;
    if (p != null) return '${p.name} 付近';
    if (area == 'sample') return '名前のない交差点';
    return '地図で選んだ地点（北緯 ${(n['lat'] as num?)?.toStringAsFixed(4)}、東経 ${(n['lon'] as num?)?.toStringAsFixed(4)}）';
  }

  NaviState copyWith({
    String? area,
    RoadGraph? graph,
    List<Place>? places,
    Screen? screen,
    Object? origin = _keep,
    Object? dest = _keep,
    List<String?>? vias,
    String? pick,
    bool? showNarrow,
    Vehicle? vehicle,
    Object? specId = _keep,
    RouteOptions? options,
    Object? calcKey = _keep,
    Object? result = _keep,
    String? selected,
    Object? guide = _keep,
    List<J>? reports,
    Object? geoFrom = _keep,
    Object? geoTo = _keep,
    List<GeoPlace>? geoVias,
    Object? loading = _keep,
    Object? error = _keep,
    Object? trip = _keep,
    PlanWhen? when,
    Object? order = _keep,
  }) => NaviState(
    b: b,
    area: area ?? this.area,
    graph: graph ?? this.graph,
    places: places ?? this.places,
    screen: screen ?? this.screen,
    origin: origin == _keep ? this.origin : origin as String?,
    dest: dest == _keep ? this.dest : dest as String?,
    vias: vias ?? this.vias,
    pick: pick ?? this.pick,
    showNarrow: showNarrow ?? this.showNarrow,
    vehicle: vehicle ?? this.vehicle,
    specId: specId == _keep ? this.specId : specId as String?,
    options: options ?? this.options,
    calcKey: calcKey == _keep ? this.calcKey : calcKey as String?,
    result: result == _keep ? this.result : result as Plan?,
    selected: selected ?? this.selected,
    guide: guide == _keep ? this.guide : guide as Guide?,
    reports: reports ?? this.reports,
    rev: rev + 1,
    geoFrom: geoFrom == _keep ? this.geoFrom : geoFrom as GeoPlace?,
    geoTo: geoTo == _keep ? this.geoTo : geoTo as GeoPlace?,
    geoVias: geoVias ?? this.geoVias,
    loading: loading == _keep ? this.loading : loading as String?,
    error: error == _keep ? this.error : error as String?,
    trip: trip == _keep ? this.trip : trip as TripReply?,
    when: when ?? this.when,
    order: order == _keep ? this.order : order as OrderView?,
  );
}

const _keep = Object();

const kVehicleKey = 'navi-proto.vehicle.v1';
const kReportKey = 'navi-proto.reports.v1';

String todayIso() {
  final d = DateTime.now();
  return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
}

String _hhmm(DateTime t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

class NaviStore extends Notifier<NaviState?> {
  @override
  NaviState? build() {
    final b = ref.watch(bundleProvider).value;
    if (b == null) return null;
    Future.microtask(_restore);
    return _withArea(NaviState(b: b, area: 'sample', graph: RoadGraph.fromJson(b.areas['sample']!), places: const [], vehicle: defaultVehicle), 'sample');
  }

  NaviState get s => state!;

  Future<void> _restore() async {
    try {
      final p = await SharedPreferences.getInstance();
      final vj = p.getString(kVehicleKey);
      final rj = p.getString(kReportKey);
      var next = s;
      if (vj != null) {
        final m = jsonDecode(vj) as J;
        next = next.copyWith(
          vehicle: Vehicle(id: m['id'] ?? 'custom', name: m['name'] ?? '保存した車両', lengthM: d(m['lengthM']), widthM: d(m['widthM']), heightM: d(m['heightM']), minTurnRadiusM: d(m['minTurnRadiusM'])),
          specId: m['specId'] as String?,
        );
      }
      if (rj != null) next = next.copyWith(reports: jList(jsonDecode(rj)));
      state = next;
    } catch (_) {}
  }

  Future<void> _save(String k, Object v) async {
    try {
      (await SharedPreferences.getInstance()).setString(k, jsonEncode(v));
    } catch (_) {}
  }

  NaviState _withArea(NaviState st, String id) {
    final def = areaDefs[id]!;
    final g = def.metro ? RoadGraph(nodes: const [], links: const []) : RoadGraph.fromJson(st.b.areas[id]!);
    _seq++; // 途中の計算は使わない
    final places = def.pickOnMap
        ? [
            for (final p in g.pois)
              if (p['nodeId'] != null) Place(p['nodeId'] as String, (p['name'] ?? '') as String, '${p['kind']}・交差点まで約 ${p['distM']} m', (p['kind'] ?? '') as String),
          ]
        : [
            for (final n in g.nodes.values)
              if (n['poi'] == true) Place(n['id'] as String, (n['name'] ?? '') as String, (n['city'] ?? '') as String),
          ];
    return st.copyWith(
      area: id,
      graph: g,
      places: places,
      origin: def.origin,
      dest: null,
      vias: const [],
      result: null,
      calcKey: null,
      guide: null,
      pick: def.origin != null ? 'dest' : 'origin',
      showNarrow: def.pickOnMap,
      screen: Screen.search,
      geoFrom: null,
      geoTo: null,
      geoVias: const [],
      loading: null,
      error: null,
      trip: null,
      when: const PlanWhen.now(),
      order: null,
    );
  }

  void setArea(String id) => state = _withArea(s, id);
  void setDest(String? id) => state = s.copyWith(dest: id);
  void setOrigin(String? id) => state = s.copyWith(origin: id);
  void setPick(String p) => state = s.copyWith(pick: p);
  void setShowNarrow(bool v) => state = s.copyWith(showNarrow: v);

  /// 地図で押した地点（いちばん近い交差点）を、選んでいる側（出発地・目的地）にする
  void pickNode(String id) {
    if (s.pick == 'origin') {
      state = s.copyWith(origin: id, pick: s.dest == null ? 'dest' : 'origin');
    } else {
      state = s.copyWith(dest: id);
    }
  }

  void addVia() => state = s.copyWith(vias: [...s.vias, null]);
  void setVia(int i, String? id) => state = s.copyWith(vias: [...s.vias]..[i] = id);
  void removeVia(int i) => state = s.copyWith(vias: [...s.vias]..removeAt(i));
  void viaUp(int i) {
    final v = [...s.vias];
    final x = v.removeAt(i);
    v.insert(i - 1, x);
    state = s.copyWith(vias: v);
  }

  void setOptions(RouteOptions o) => state = s.copyWith(options: o);

  void setVehicle(Vehicle v, {String? specId}) {
    state = s.copyWith(vehicle: v, specId: specId);
    _save(kVehicleKey, {'id': v.id, 'name': v.name, 'lengthM': v.lengthM, 'widthM': v.widthM, 'heightM': v.heightM, 'minTurnRadiusM': v.minTurnRadiusM, 'specId': specId});
  }

  int _seq = 0;

  void setGeo(GeoPlace p) => switch (s.pick) {
    'origin' => _geo(from: p, pick: s.geoTo == null ? 'dest' : 'origin'),
    'via' => _geo(vias: [...s.geoVias, p], pick: s.geoTo == null || s.geoVias.length + 1 >= maxVias ? 'dest' : 'via'),
    _ => _geo(to: p),
  };
  void removeGeoVia(int i) => _geo(vias: [...s.geoVias]..removeAt(i));
  void geoViaUp(int i) => _geo(vias: [...s.geoVias]..insert(i - 1, s.geoVias[i])..removeAt(i + 1));

  void _geo({GeoPlace? from, GeoPlace? to, List<GeoPlace>? vias, String? pick}) {
    _seq++;
    state = s.copyWith(
      geoFrom: from ?? s.geoFrom,
      geoTo: to ?? s.geoTo,
      geoVias: vias,
      pick: pick,
      graph: RoadGraph(nodes: const [], links: const []), // 前の経路の地図は消す
      origin: null,
      dest: null,
      vias: const [],
      result: null,
      calcKey: null,
      trip: null,
      error: null,
      order: null,
    );
  }

  /// 地図で押した場所を、出発地（origin）・寄る所（via）・目的地（dest）にする。両方そろっていれば、そのまま経路を出す
  void placeOnMap(String role, GeoPlace p) {
    if (role == 'via' && s.geoVias.length >= maxVias) return;
    switch (role) {
      case 'origin':
        _geo(from: p);
      case 'via':
        _geo(vias: [...s.geoVias, p]);
      default:
        _geo(to: p);
    }
    if (s.geoFrom != null && s.geoTo != null) decide();
  }

  /// いまの計画を、ほかの端末で開くリンク（DEC-093）
  String get shareLink => planLink((from: s.geoFrom, vias: s.geoVias, to: s.geoTo!, when: s.when));

  /// 計画のリンクを開く。読めないか、使える範囲の外の地点があれば、何も変えずにその理由を返す
  Future<String?> openPlan(String text) async {
    final p = decodePlan(text);
    if (p == null) return '計画のリンクを読めませんでした。';
    final sv = ref.read(regionServiceProvider), seq = ++_seq;
    final points = [for (final x in [?p.from, ...p.vias, p.to]) await sv.withSides(x)];
    if (seq != _seq) return null; // 読んでいる間に、ほかの操作をした
    if (points.any((x) => x.sides == null && s.b.regions.at(x).isEmpty)) return 'この計画には、使える範囲の外の場所があります。';
    final has = p.from != null;
    state = s.copyWith(geoFrom: has ? points.first : null, when: p.when);
    _geo(to: points.last, vias: points.sublist(has ? 1 : 0, points.length - 1), pick: has ? 'dest' : 'origin');
    if (has) decide();
    return null;
  }

  /// 寄る所にいる時間。「通るだけ」との切り替えは出られる向きが変わり、時間の違いでもそのあとの道の規制の時間が変わるので、経路も出し直す（DEC-080）
  void setStay(int i, int min) {
    final was = s.geoVias[i].stayMin;
    state = s.copyWith(geoVias: [...s.geoVias]..[i] = s.geoVias[i].withStay(min));
    if (was != min && (s.result != null || s.loading != null)) recalc();
  }

  /// いつ走るか。時間帯の規制と混雑が変わるので、経路も出し直す
  void setWhen(PlanWhen w) {
    state = s.copyWith(when: w);
    if (s.result != null || s.loading != null) recalc();
  }

  /// 計画の出発時刻（着く時刻から決めるときは、経路が出る前なので道のりからのおおよそ）
  DateTime _planStart(DateTime now) {
    final w = s.when;
    if (w.kind != 'arrive') return w.at ?? now;
    final pts = [s.geoFrom!, ...s.geoVias, s.geoTo!];
    var m = 0.0;
    for (var i = 1; i < pts.length; i++) {
      m += hyp((pts[i].lon - pts[i - 1].lon) * 91000, (pts[i].lat - pts[i - 1].lat) * 111000);
    }
    final t = w.at!.subtract(Duration(seconds: (m * 1.4 / 8.3).round(), minutes: s.geoVias.fold(0, (t, v) => t + v.stayMin)));
    return t.isBefore(now) ? now : t;
  }

  /// 回る順番を全部比べて、いちばん楽な順番を出す（DEC-036）
  Future<void> findOrder() async {
    final trip = s.trip, seq = _seq;
    if (trip == null || s.order?.text != null) return;
    bool stale() => seq != _seq || !identical(s.trip, trip);
    state = s.copyWith(order: const OrderView(text: '順番を比べています'));
    try {
      final r = await ref
          .read(regionServiceProvider)
          .order(
            trip,
            stale: stale,
            onStep: (done, total) => state = s.copyWith(order: OrderView(text: '順番を比べています（道のり $done / $total）')),
          );
      if (!stale()) state = s.copyWith(order: OrderView(reply: r));
    } on StaleRequest {
      return;
    } catch (e) {
      debugPrint('$e');
      if (!stale()) state = s.copyWith(order: const OrderView());
    }
  }

  void useOrder() {
    final o = s.order!.reply!.best.order;
    _geo(vias: [for (final i in o) s.geoVias[i - 1]]);
    recalc();
  }

  RouteOptions _opts({String? departAt}) {
    final t = todayIso();
    return RouteOptions(
      useExpressway: s.options.useExpressway,
      hasEtc: s.options.hasEtc,
      tollPolicy: s.options.tollPolicy,
      narrowPolicy: s.options.narrowPolicy,
      departAt: departAt ?? s.options.departAt,
      today: t,
      ownReports: ownReportEffects(s.reports, t),
    );
  }

  void recalc() {
    final opts = _opts();
    if (s.def.metro) {
      unawaited(_recalcMetro(opts));
      return;
    }
    final r = planRoutes(s.graph, s.stops, s.vehicle, opts, s.b.params);
    final sel = r.ok && !r.candidates.any((c) => c.id == s.selected) ? r.candidates.first.id : s.selected;
    state = s.copyWith(result: r, calcKey: s.key, selected: sel);
  }

  /// 都市圏: 道路データを読み、別の所で計算する。途中で条件やエリアを変えたら、古い結果は捨てる
  Future<void> _recalcMetro(RouteOptions opts) async {
    final from = s.geoFrom, to = s.geoTo, seq = ++_seq, key = s.key;
    if (from == null || to == null) return;
    bool stale() => seq != _seq;
    state = s.copyWith(loading: '準備中', error: null, order: null);
    final now = DateTime.now(), start = _planStart(now);
    Future<TripReply> plan(DateTime start) => ref
          .read(regionServiceProvider)
          .plan(
            from: from,
            to: to,
            vias: s.geoVias,
            vehicle: s.vehicle,
            options: opts.copyWith(departAt: _hhmm(start)),
            params: s.b.params,
            start: start,
            stale: stale,
            say: (m) {
              if (!stale()) state = s.copyWith(loading: m);
            },
          );
    try {
      var r = await plan(start);
      // 着く時刻から決めるとき: 出る時刻は経路が決まるまで見込みなので、3 分より違えば、求めた時刻で規制を見直す（DEC-080）
      if (!stale() && s.when.kind == 'arrive' && r.plan.ok) {
        final t = s.when.at!.subtract(Duration(milliseconds: (r.plan.candidates.first.r.timeS * 1000).round(), minutes: s.geoVias.fold(0, (t, v) => t + v.stayMin)));
        final real = t.isBefore(now) ? now : t;
        if (real.difference(start).abs() > const Duration(minutes: 3)) r = await plan(real);
      }
      if (stale()) return;
      _apply(r, s.selected, key: key);
    } on StaleRequest {
      return;
    } catch (e) {
      if (stale()) return;
      debugPrint('$e');
      state = s.copyWith(loading: null, result: null, calcKey: null, trip: null, error: e is RegionException ? e.message : '経路を計算できませんでした。もう一度お試しください。');
    }
  }

  /// 出た経路を画面に反映する。label は、できれば選んでおきたい候補の名前（探し直しのとき）
  void _apply(TripReply r, String id, {String? label, String? key}) {
    final p = r.plan, cs = p.ok ? p.candidates : const <Candidate>[];
    final sel = (label == null ? cs.where((c) => c.id == id) : cs.where((c) => c.label == label)).firstOrNull ?? cs.firstOrNull;
    final next = s.copyWith(graph: r.graph, origin: stopOut(r.stops.first), dest: stopIn(r.stops.last), vias: [for (final x in r.stops.sublist(1, r.stops.length - 1)) stopIn(x)], trip: r, result: p, selected: sel?.id, loading: null);
    state = next.copyWith(calcKey: key ?? next.key);
  }

  /// 案内中に、現在地から残りの寄る所を回る経路を探し直す。skip は済んだ寄る所の番号。案内が終わっていたら false
  Future<bool> reroute(GeoPlace from, {required Set<int> skip, required bool onExpressway}) async {
    final seq = ++_seq, now = DateTime.now(), label = s.guide?.label, vias = [for (final (i, v) in s.geoVias.indexed) if (!skip.contains(i)) v];
    bool stale() => seq != _seq || s.screen != Screen.guide;
    try {
      final r = await ref.read(regionServiceProvider).plan(from: from, to: s.geoTo!, vias: vias, vehicle: s.vehicle, options: _opts(departAt: _hhmm(now)), params: s.b.params, start: now, onExpressway: onExpressway, stale: stale, say: (_) {});
      if (stale()) return false;
      if (!r.plan.ok) throw RegionException(r.plan.message);
      state = s.copyWith(geoFrom: from, geoVias: vias, when: const PlanWhen.now(), order: null);
      _apply(r, '', label: label);
      start();
      return true;
    } on StaleRequest {
      return false;
    }
  }

  void arrive() {
    final g = s.guide!;
    g.idx = g.steps.length - 1;
    state = s.copyWith(screen: Screen.arrive);
  }

  void decide() {
    state = s.copyWith(screen: Screen.compare);
    recalc();
  }

  void select(String id) => state = s.copyWith(selected: id);
  void back() {
    _seq++;
    state = s.copyWith(screen: Screen.search, loading: null);
  }

  void start() {
    final r = s.selectedRoute;
    if (r == null) return;
    final names = [
      for (final g in s.trip?.groups ?? const <List<int>>[])
        if (g.isNotEmpty) g.map((i) => s.geoVias[i].name).join('・'),
    ];
    state = s.copyWith(screen: Screen.guide, guide: Guide(r, buildGuidance(s.graph, r.r, viaNames: names), r.label));
  }

  /// 次の案内地点へ（試作：案内地点ごとに位置を進める）
  void advance() {
    final g = s.guide!;
    if (g.idx < g.steps.length - 2) {
      g.idx++;
      state = s.copyWith();
    } else {
      g.idx = g.steps.length - 1;
      state = s.copyWith(screen: Screen.arrive);
    }
  }

  void endGuide() {
    _seq++; // 探し直しの途中なら、その結果は使わない
    state = s.copyWith(screen: Screen.compare, guide: null);
  }

  void newSearch() => state = s.copyWith(screen: Screen.search, dest: null, vias: const [], result: null, calcKey: null, guide: null, geoTo: null, geoVias: const [], trip: null, pick: 'dest', when: const PlanWhen.now(), order: null);

  void addReport(J r) {
    final list = [...s.reports, r];
    state = s.copyWith(reports: list);
    _save(kReportKey, list);
  }

  void clearReports() {
    state = s.copyWith(reports: const []);
    _save(kReportKey, const <J>[]);
  }
}

final naviProvider = NotifierProvider<NaviStore, NaviState?>(NaviStore.new);
