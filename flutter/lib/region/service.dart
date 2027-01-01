// 画面から使う入口: 場所を探す・経路を出す
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../engine/core.dart';
import '../engine/scoring.dart';
import '../guide/plan.dart';
import 'job.dart';
import 'loader.dart';
import 'regions.dart';
import 'search.dart';
import 'source.dart';
import 'traffic.dart';
import 'trip.dart';
import 'util.dart';
import 'worker_io.dart' if (dart.library.js_interop) 'worker_web.dart';

final regionSourceProvider = Provider<RegionSource>((ref) => RegionSource());

class RegionService {
  RegionService(this.regions, this.source) : _loader = RegionLoader(regions, source);
  final Regions regions;
  final RegionSource source;
  final RegionLoader _loader;
  final _worker = TripWorker();
  final _index = <String, Future<List<SearchItem>>>{};
  String? _netKey; // いま計算側が持っている道路網の印
  bool _wide = false;
  TripReply? _last; // 計算側が覚えている経路
  Future<void> _queue = Future.value();

  void dispose() => _worker.dispose();

  Future<List<SearchItem>> _load(String id) => _index[id] ??= () async {
    try {
      return await compute(readIndex, await source.need('$id-search.json.gz', '検索の索引'));
    } catch (_) {
      _index.remove(id)?.ignore();
      rethrow;
    }
  }();

  List<SearchItem>? _areaList;

  /// 全国のサービスエリア。読めなくても、ほかの検索はできる
  Future<List<SearchItem>> _areas() async {
    try {
      return _areaList ??= readAreas(await source.need('japan-sapa.json', 'サービスエリアの表'));
    } catch (_) {
      return const [];
    }
  }

  static LonLat _spot(GeoPlace p) => p.sides == null ? LonLat(p.lon, p.lat) : AreaSpot(p.lon, p.lat, p.sides!);

  /// 都市圏の施設・駅と、住所を探す
  Future<List<GeoPlace>> search(Region r, String q) async {
    final near = LonLat(r.center[0], r.center[1]);
    // 住所の検索は外の仕組みなので、だめでも施設の結果は出す
    final address = searchAddress(q, source.get).then((a) => a.where((p) => regions.at(p).contains(r)).take(6).toList()).catchError((_) => <GeoPlace>[]);
    final hits = searchIndex([...await _load(r.id), ...await _areas()], q, near);
    return [...hits, ...await address];
  }

  /// 経路を出す。前の計算が終わるまで待ってから始める（計算側の道路網は 1 つだけなので）
  Future<TripReply> plan({required GeoPlace from, required GeoPlace to, List<GeoPlace> vias = const [], required Vehicle vehicle, required RouteOptions options, required J params, required DateTime start, bool onExpressway = false, required void Function(String) say, required bool Function() stale}) {
    final job = _queue.then((_) => _plan([for (final p in [from, ...vias, to]) _spot(p)], [for (final v in vias) v.name], {for (final (i, v) in vias.indexed) if (v.stayMin == 0) i}, onExpressway, vehicle, options, params, start, say, stale));
    _queue = job.then((_) {}, onError: (_) {});
    return job;
  }

  /// 出した経路の寄る所を、どの順番で回るのがよいか。比べられなければ null。途中で条件が変わったら StaleRequest
  Future<OrderReply?> order(TripReply trip, {required void Function(int done, int total) onStep, required bool Function() stale}) {
    final job = _queue.then((_) async {
      if (stale() || !identical(_last, trip)) throw const StaleRequest();
      final r = await _worker.order((done, total) {
        if (stale()) return false;
        onStep(done, total);
        return true;
      });
      if (stale()) throw const StaleRequest();
      return r;
    });
    _queue = job.then((_) {}, onError: (_) {});
    return job;
  }

  Future<TripReply> _plan(List<LonLat> points, List<String> viaNames, Set<int> passing, bool onExpressway, Vehicle vehicle, RouteOptions options, J params, DateTime start, void Function(String) say, bool Function() stale) async {
    Future<TripReply> go(bool wide) async {
      if (stale()) throw const StaleRequest();
      final key = '${points.map((p) => '${p.lon},${p.lat}').join(',')},${start.year}-${start.month}-${start.day}-${start.hour}';
      NetInput? input;
      if (_netKey != key || (wide && !_wide)) {
        say('道路データを読み込み中');
        input = await _loader.fetchNet(points, date: start, wide: wide, onProgress: (a, b) => say('道路データを読み込み中（$a/$b）'));
        if (stale()) throw const StaleRequest();
        _netKey = null;
      }
      say('経路を計算中');
      _last = null;
      final r = await _worker.run(TripRequest(input: input, from: points.first, to: points.last, vias: points.sublist(1, points.length - 1), viaNames: viaNames, passing: passing, onExpressway: onExpressway, vehicle: vehicle, options: options, params: params, traffic: periodAt(start)));
      if (input != null) {
        _netKey = key;
        _wide = wide;
      }
      return _last = r;
    }

    final r = await go(false);
    return r.needsWider ? go(true) : r; // 冬期閉鎖で大きく回り込むとき（DEC-034）
  }
}

class StaleRequest implements Exception {
  const StaleRequest();
}
