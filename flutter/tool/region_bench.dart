// 都市圏の道路網の、時間とメモリーの計測（スマホの前の目安）。
//   dart compile exe tool/region_bench.dart -o /tmp/bench/b && /tmp/bench/b 名古屋大阪
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:navi/engine/core.dart';
import 'package:navi/engine/scoring.dart';
import 'package:navi/region/job.dart';
import 'package:navi/region/loader.dart';
import 'package:navi/region/regions.dart';
import 'package:navi/region/source.dart';
import 'package:navi/region/util.dart';

const trips = {
  '札幌小樽': [LonLat(141.3507, 43.0687), LonLat(140.9936, 43.1977)],
  '東京千葉': [LonLat(139.7671, 35.6812), LonLat(140.1134, 35.6131)],
  '名古屋大阪': [LonLat(136.8816, 35.1709), LonLat(135.4959, 34.7025)],
};

Future<void> main(List<String> a) async {
  final name = a.isEmpty ? '名古屋大阪' : a[0], p = trips[name]!;
  final params = loadParams(File('assets/data/params.json').readAsStringSync());
  final regions = Regions((jsonDecode(File('assets/data/regions.json').readAsStringSync()) as List).cast<J>());
  final src = RegionSource(
    get: (u) async {
      final f = File('../data/regions/${u.path.split('/data/regions/').last}');
      return f.existsSync() ? (status: 200, body: f.readAsBytesSync()) : (status: 404, body: Uint8List(0));
    },
  );
  String mb(int b) => '${(b / 1048576).round()} MB';
  final input = await RegionLoader(regions, src).fetchNet(p, date: DateTime(2027, 1, 12)), w = Stopwatch()..start();
  final net = buildNet(input), t1 = w.elapsedMilliseconds;
  stdout.writeln('$name ${net.links.length} 区間 つなぐ $t1 ms ${mb(ProcessInfo.currentRss)}（最大 ${mb(ProcessInfo.maxRss)}）');
  for (final v in [defaultVehicle, defaultVehicle.copyWith(widthM: 1.85)]) {
    w.reset();
    final r = TripEngine.of(net).run(TripRequest(input: null, from: p[0], to: p[1], vehicle: v, options: const RouteOptions(), params: params, traffic: 'day'));
    stdout.writeln('  経路 ${w.elapsedMilliseconds} ms ${r.plan.ok ? r.plan.candidates.map((c) => c.r.timeS.toStringAsFixed(3)).join(' ') : r.plan.message} ${mb(ProcessInfo.currentRss)}（最大 ${mb(ProcessInfo.maxRss)}）');
  }
}
