// 案内中の 1 回の走行（app/live.js の onPos・checkStop・navEta と同じ決まり）。位置を受け取り、進んだ距離・話す文・探し直しの要否を決める。
// 時計・GPS・読み上げは外から渡す（test/drive_test.dart で確かめる）
import 'dart:math' as math;

import '../region/util.dart';
import 'drive.dart';
import 'voice.dart';

/// GPS の 1 回の位置
class DriveFix {
  const DriveFix(this.pos, {this.accuracy = 5, this.heading, this.speed});
  final LonLat pos;
  final double accuracy; // m
  final double? heading, speed; // 度（北が 0）、m/秒。分からなければ null
}

/// 寄る所。同じ交差点に付いた所は 1 つにまとめてある
class DriveStop {
  DriveStop({required this.at, required this.name, required this.idx, required this.places, required this.area, this.stays = true, this.stayMin = 0});
  final double at; // 経路の始めからの距離
  final String name;
  final List<int> idx; // 何番目の寄る所か
  final List<LonLat> places;
  final bool area; // サービスエリア・パーキングエリア
  final bool stays; // 止まって用事をする。false なら通るだけ
  final int stayMin; // いる時間（分）
  bool done = false;
}

class DriveSession {
  DriveSession(this.model, this.stops) : st = driveState(model, 0);
  final DriveModel model;
  final List<DriveStop> stops;
  final spoken = <String>{};
  DriveState st;
  double along = 0;
  LonLat? pos;
  double? heading, kmh;
  bool off = false, arrived = false;
  DateTime? offSince; // 経路から外れた時刻
  ({DriveStop stop, LonLat pos, DateTime leave})? halt; // 寄る所にいる間
  ({LonLat pos, DateTime t})? _prev;

  /// 外れて 6 秒続いたら、現在地から探し直す
  bool wantsReroute(DateTime now) => off && offSince != null && now.difference(offSince!) > const Duration(seconds: 6);

  /// 地図に出す位置と向き
  ({LonLat pos, double bearing}) get marker {
    final p = model.pointAt(along);
    return off && pos != null ? (pos: pos!, bearing: heading ?? p.bearing) : p;
  }

  bool get onExpressway => isHighway(model.linkAt(along).link);

  /// 位置を 1 つ進める。話す文があれば返す
  String? update(DriveFix f, DateTime now, {bool talking = false}) {
    if (arrived) return null;
    pos = f.pos;
    heading = f.heading;
    final snap = snapToRoute(model, f.pos, along);
    off = snap.offM > math.max(40, f.accuracy * 1.5);
    if (!off) along = math.max(along - 30, snap.along); // GPS の揺れで少し戻るのは許すが、大きくは戻さない
    var say = _checkStop(f.pos, now);
    offSince = off && halt == null ? offSince ?? now : null;
    st = driveState(model, along);
    final link = model.linkAt(along).link;
    if (say == null && !off && halt == null) {
      final t = '${now.hour.toString().padLeft(2, '0')}:${now.minute.toString().padLeft(2, '0')}';
      say = nextVoice(st, spoken, speedKmh: (link['speedKmh'] as num?)?.toDouble() ?? 40, talking: talking, now: t);
    }
    // GPS が速さを出さないときは位置の変化から求める
    var mps = f.speed;
    final had = _prev;
    if (mps == null && had != null) {
      final dt = now.difference(had.t).inMilliseconds / 1000;
      if (dt > 0.3) mps = _dist(had.pos, f.pos) / dt;
    }
    _prev = (pos: f.pos, t: now);
    if (mps != null) kmh = mps * 3.6;
    if (st.next.kind == 'arrive' && st.toNext < 25 && !off) {
      arrived = true;
      say = '目的地に到着しました。案内を終了します';
    }
    return say;
  }

  double _dist(LonLat a, LonLat b) => hyp((a.lon - b.lon) * model.mLon, (a.lat - b.lat) * mLat);

  /// 寄る所に着いたか。駐車場は経路の線から外れるので、外れていても近くなら着いたとみなす。
  /// 着いてから離れるまでは、案内も探し直しもせず静かに待つ（DEC-036）。サービスエリアは構内が広いので、距離を長く取る
  String? _checkStop(LonLat p, DateTime now) {
    if (halt != null) return _dist(p, halt!.pos) > (halt!.stop.area ? 700 : 250) ? leaveStop() : null;
    final s = stops.where((x) => !x.done).firstOrNull;
    if (s == null || !(off ? s.stays && s.places.any((q) => _dist(p, q) < (s.area ? 500 : 120)) : along >= s.at - 25)) return null;
    s.done = true;
    if (!s.stays) return null;
    along = math.max(along, s.at);
    halt = (stop: s, pos: p, leave: now.add(Duration(minutes: s.stayMin)));
    return '${s.name}に着きました';
  }

  /// 寄る所を出る。経路から外れていれば、いつもの探し直しで残りの寄る所を回る経路になる
  String leaveStop() {
    halt = null;
    return '${nextStop?.name ?? '目的地'}へ向かいます';
  }

  DriveStop? get nextStop => stops.where((x) => !x.done).firstOrNull;

  /// 次に着く所（寄る所か目的地）と、最後の目的地までの残り時間（秒）。寄る所にいる時間も入れる
  ({double nextS, double totalS}) eta(DateTime now) {
    final k = stops.indexWhere((x) => !x.done), cur = k < 0 ? model.legs.length - 1 : k, l = model.legs[cur];
    final wait = halt == null ? 0.0 : math.max(0.0, halt!.leave.difference(now).inMilliseconds / 1000);
    final next = wait + l.timeS * ((l.at1 - along) / math.max(1, l.at1 - l.at0)).clamp(0.0, 1.0);
    return (nextS: next, totalS: [for (var i = cur + 1; i < model.legs.length; i++) model.legs[i].timeS + stops[i - 1].stayMin * 60].fold(next, (t, x) => t + x));
  }
}
