// 画面から使う入口: 場所を探す・経路を出す
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../engine/core.dart';
import '../engine/scoring.dart';
import 'job.dart';
import 'loader.dart';
import 'regions.dart';
import 'search.dart';
import 'source.dart';
import 'traffic.dart';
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

  /// 都市圏の施設・駅と、住所を探す
  Future<List<GeoPlace>> search(Region r, String q) async {
    final near = LonLat(r.center[0], r.center[1]);
    // 住所の検索は外の仕組みなので、だめでも施設の結果は出す
    final address = searchAddress(q, source.get).then((a) => a.where((p) => regions.at(p).contains(r)).take(6).toList()).catchError((_) => <GeoPlace>[]);
    final hits = searchIndex(await _load(r.id), q, near);
    return [...hits, ...await address];
  }

  /// 経路を出す。前の計算が終わるまで待ってから始める（計算側の道路網は 1 つだけなので）
  Future<TripReply> plan({required LonLat from, required LonLat to, required Vehicle vehicle, required RouteOptions options, required J params, required DateTime start, required void Function(String) say, required bool Function() stale}) {
    final job = _queue.then((_) => _plan(from, to, vehicle, options, params, start, say, stale));
    _queue = job.then((_) {}, onError: (_) {});
    return job;
  }

  Future<TripReply> _plan(LonLat from, LonLat to, Vehicle vehicle, RouteOptions options, J params, DateTime start, void Function(String) say, bool Function() stale) async {
    Future<TripReply> go(bool wide) async {
      if (stale()) throw const StaleRequest();
      final key = '${from.lon},${from.lat},${to.lon},${to.lat},${start.year}-${start.month}-${start.day}-${start.hour}';
      NetInput? input;
      if (_netKey != key || (wide && !_wide)) {
        say('道路データを読み込み中');
        input = await _loader.fetchNet([from, to], date: start, wide: wide, onProgress: (a, b) => say('道路データを読み込み中（$a/$b）'));
        if (stale()) throw const StaleRequest();
        _netKey = null;
      }
      say('経路を計算中');
      final r = await _worker.run(TripRequest(input: input, from: from, to: to, vehicle: vehicle, options: options, params: params, traffic: periodAt(start)));
      if (input != null) {
        _netKey = key;
        _wide = wide;
      }
      return r;
    }

    final r = await go(false);
    return r.needsWider ? go(true) : r; // 冬期閉鎖で大きく回り込むとき（DEC-034）
  }
}

class StaleRequest implements Exception {
  const StaleRequest();
}
