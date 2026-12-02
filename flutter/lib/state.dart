// 画面の状態（app/app.js の state と同じ流れ）
// 目的地を探す → ルートの条件と候補（必ず通る）→ 案内中 → 到着・道路の報告
import 'dart:convert';

import 'package:flutter/services.dart' show rootBundle;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'engine/core.dart';
import 'engine/router.dart';
import 'engine/scoring.dart';

/// 起動時に読むデータ（assets/data/。正本は data/ と engine/params.js）
class Bundle {
  Bundle({required this.params, required this.specs, required this.checked, required this.areas});
  final J params;
  final List<VehicleSpec> specs;
  final String checked;
  final Map<String, J> areas;
}

typedef AssetReader = Future<String> Function(String path);

Future<Bundle> loadBundle([AssetReader? read]) async {
  final r = read ?? rootBundle.loadString;
  final params = loadParams(await r('assets/data/params.json'));
  final v = jsonDecode(await r('assets/data/vehicles.json')) as J;
  final areas = <String, J>{'sample': jsonDecode(await r('assets/data/sample-area.json')) as J, 'tsurugamine': jsonDecode(await r('assets/data/tsurugamine-area.json')) as J};
  return Bundle(params: params, specs: [for (final s in jList(v['specs'])) VehicleSpec(s)], checked: v['checked'] as String, areas: areas);
}

final bundleProvider = FutureProvider<Bundle>((ref) => loadBundle());

class AreaDef {
  const AreaDef(this.id, this.label, this.origin, this.pickOnMap, this.attribution);
  final String id, label, attribution;
  final String? origin;
  final bool pickOnMap;
}

const areaDefs = {
  'sample': AreaDef('sample', 'サンプル市（架空データ）', 'S', false, 'サンプル市（架空データ）・地図表示は試作の模式図'),
  'tsurugamine': AreaDef('tsurugamine', '鶴ヶ峰駅周辺（国土地理院の実データ）', null, true, '出典：国土地理院（道路中心線・道路縁・建物・空中写真）、PLATEAU（国土交通省）、JARTIC 交通規制情報、地物 © OpenStreetMap contributors。規制は一部だけで、実際の案内には使えません'),
};

enum Screen { search, compare, guide, arrive }

/// 施設名で探せる場所（サンプル市は施設のノード、実データは地物のいちばん近い交差点）
class Place {
  const Place(this.id, this.name, this.sub, [this.kind = '']);
  final String id, name, sub, kind;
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
  });
  final Bundle b;
  final String area;
  final RoadGraph graph;
  final List<Place> places;
  final Screen screen;
  final String? origin, dest, specId;
  final List<String?> vias;
  final String pick; // 地図で選ぶのは出発地か目的地か
  final bool showNarrow;
  final Vehicle vehicle;
  final RouteOptions options;
  final String? calcKey;
  final Plan? result;
  final String selected;
  final Guide? guide;
  final List<J> reports;
  final int rev;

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
    options.departAt,
    stops,
    reports.length,
  ]);
  bool get stale => calcKey == null || calcKey != key;
  List<Candidate> get candidates => result?.ok == true ? result!.candidates : const [];
  Candidate? get selectedRoute => candidates.where((c) => c.id == selected).firstOrNull;

  String nodeName(String? id) {
    if (id == null) return '';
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
  );
}

const _keep = Object();

const kVehicleKey = 'navi-proto.vehicle.v1';
const kReportKey = 'navi-proto.reports.v1';

String todayIso() {
  final d = DateTime.now();
  return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
}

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
    final g = RoadGraph.fromJson(st.b.areas[id]!);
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
      showNarrow: def.origin == null,
      screen: Screen.search,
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

  void recalc() {
    final t = todayIso();
    final opts = RouteOptions(
      useExpressway: s.options.useExpressway,
      hasEtc: s.options.hasEtc,
      tollPolicy: s.options.tollPolicy,
      narrowPolicy: s.options.narrowPolicy,
      departAt: s.options.departAt,
      today: t,
      ownReports: ownReportEffects(s.reports, t),
    );
    final r = planRoutes(s.graph, s.stops, s.vehicle, opts, s.b.params);
    final sel = r.ok && !r.candidates.any((c) => c.id == s.selected) ? r.candidates.first.id : s.selected;
    state = s.copyWith(result: r, calcKey: s.key, selected: sel);
  }

  void decide() {
    state = s.copyWith(screen: Screen.compare);
    recalc();
  }

  void select(String id) => state = s.copyWith(selected: id);
  void back() => state = s.copyWith(screen: Screen.search);

  void start() {
    final r = s.selectedRoute;
    if (r == null) return;
    state = s.copyWith(screen: Screen.guide, guide: Guide(r, buildGuidance(s.graph, r.r), r.label));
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

  void endGuide() => state = s.copyWith(screen: Screen.compare, guide: null);
  void newSearch() => state = s.copyWith(screen: Screen.search, dest: null, vias: const [], result: null, calcKey: null, guide: null);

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
