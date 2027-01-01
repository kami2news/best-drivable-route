// 一時停止の見分け（app/stops.js、DEC-041・043・056）。道路網には「この交差点に一時停止がある」ことしか入っていないので、
//  1. 規制データの点の向きから、自分が入る側の標識か、横道の標識かを見分ける
//  2. 自分側のうち、見落としやすい所（広い道に出る・長く止まらずに走ってきた後）だけを声の対象にする
// 分からないときは「自分側かもしれない」として画面に残す（消すのは、横道のものと言える所だけ）
import 'dart:math' as math;

import '../engine/core.dart';
import '../engine/scoring.dart';
import '../region/source.dart';
import '../region/util.dart';
import 'drive.dart';

const roadRank = {'expressway': 6, 'motorway': 6, 'national': 5, 'major_local': 4, 'prefectural': 4, 'municipal': 3, 'residential': 1, 'alley': 0};

/// 長く止まらずに走ってきた、とみなす距離
const longRunM = 400.0;

/// 経路の通る所の、一時停止の点。区画ごとのファイル（data/stops/）から、近くのものだけを読む
Future<List<LonLat>> loadStops(RegionSource source, List<LonLat> line) async {
  final index = (jsonList(await source.need('../stops/index.json', '一時停止の一覧'))).cast<String>().toSet(), keys = <String>{};
  for (final p in line) {
    for (final a in const [-0.0003, 0.0003]) {
      for (final b in const [-0.0003, 0.0003]) {
        keys.add('${((p.lon + a) * 10).floor()}_${((p.lat + b) * 10).floor()}');
      }
    }
  }
  final parts = await Future.wait([
    for (final k in keys.where(index.contains))
      source.need('../stops/$k.json.gz', '一時停止の場所').then((b) {
        final [gx, gy] = k.split('_').map(int.parse).toList();
        final flat = jsonList(b).cast<num>(), out = <LonLat>[];
        num x = gx * 10000, y = gy * 10000;
        for (var i = 0; i + 1 < flat.length; i += 2) {
          x += flat[i];
          y += flat[i + 1];
          out.add(LonLat(x / 1e5, y / 1e5));
        }
        return out;
      }),
  ]);
  return [for (final p in parts) ...p];
}

/// 点を、近くの交差点から引けるようにまとめる
typedef StopIndex = Map<(int, int), List<LonLat>>;
StopIndex indexPoints(List<LonLat> points) {
  final m = <(int, int), List<LonLat>>{};
  for (final p in points) {
    (m[(jsRound(p.lon * 2000), jsRound(p.lat * 2000))] ??= []).add(p);
  }
  return m;
}

double _angle(double a, double b) {
  final v = (a - b).abs() % (2 * math.pi);
  return v > math.pi ? 2 * math.pi - v : v;
}

/// 交差点から出る道。bear は交差点から見た向き（ラジアン）
typedef Leg = ({String id, int rank, double w, double bear});
Leg legOf(J l, double bear, J params) => (id: l['id'] as String, rank: roadRank[l['roadClass']] ?? 0, w: resolveWidth(l, const Vehicle(id: '', name: '', widthM: 1.7, heightM: 1.6, lengthM: 4.5, minTurnRadiusM: 5), params).widthM ?? 0, bear: bear);
// a が b よりはっきり広い道か（格が上、または同じ格で幅が 1.3 倍以上）
bool _wider(Leg a, Leg b) => a.rank > b.rank || (a.rank == b.rank && a.w > b.w * 1.3 && b.w > 0);

/// 1 つの交差点に、ある道から入るときの見分け。
///  - 自分側: 点が入ってくる道の側にある、または、出る先・横切る道のほうが広い
///  - 横道のもの: 横道の側にはっきり点があり、自分側かもしれない点がひとつもなく、こちらの道が細くないとき
///  - 画面から消す（hidden）のは、そのうち、県道以上を走っていて横の道がみな格下のときだけ。
///    横の道が道路網に入っていない所（幹線だけを読んだ区間）は、点が道の向きの横にあるときに消す
({bool? mine, bool wider, bool hidden}) judgeStop(LonLat node, List<Leg> legs, String inn, String? out, StopIndex near, {required double mLon, bool turning = false}) {
  var hit = 0, sure = 0, vague = 0, aside = 0;
  final gx = jsRound(node.lon * 2000), gy = jsRound(node.lat * 2000), me = legs.firstWhere((l) => l.id == inn), mine = me.bear;
  for (var a = -1; a <= 1; a++) {
    for (var b = -1; b <= 1; b++) {
      for (final p in near[(gx + a, gy + b)] ?? const <LonLat>[]) {
        final dx = (p.lon - node.lon) * mLon, dy = (p.lat - node.lat) * mLat, dist = hyp(dx, dy);
        if (dist > 18) continue;
        final t = math.atan2(dy, dx);
        var best = legs.first, e = double.infinity;
        for (final l in legs) {
          final v = _angle(l.bear, t);
          if (v < e) {
            e = v;
            best = l;
          }
        }
        if (dist >= 1.5 && e > 0.6) aside++;
        if (dist >= 1.5 && best.id == inn && e <= 0.6) {
          hit++;
        } else if (dist >= 1.5 && e <= 0.6 && _angle(mine, t) > 0.8) {
          sure++;
        } else if (dist < 1.5 || _angle(mine, t) < 1.2) {
          vague++; // どの道のものか決められず、自分側かもしれない
        }
      }
    }
  }
  final cross = legs.where((l) => l.id != inn && (turning || l.id != out)), lesser = cross.any((c) => _wider(c, me));
  final main = me.rank >= 4 && cross.isNotEmpty && cross.every((c) => me.rank > c.rank), other = hit == 0 && !lesser && sure > 0 && vague == 0;
  // 遠くへの経路の途中では、幹線だけの道路網なので横の細い道が入っていない。県道以上の道の途中で、点がどちらの向きの側にもなければ、その横道のもの
  final bare = legs.length == 2 && legs.every((l) => l.rank >= 4) && hit == 0 && vague == 0 && aside > 0;
  return (
    mine: hit > 0 || lesser
        ? true
        : other || bare
        ? false
        : null,
    wider: lesser,
    hidden: (other && main) || bare,
  );
}

/// 一時停止のある交差点の様子。道路網がなくても、点を読んだあとで見分け直せるように持っておく
class StopSite {
  const StopSite(this.at, this.legs, this.inn, this.out, {required this.turning});
  final LonLat at;
  final List<Leg> legs;
  final String inn;
  final String? out;
  final bool turning;
}

/// 一時停止に印を付ける: mine（true = 自分側・false = 横道のものらしい・null = 分からない）、voice（声で伝える）、hidden（画面にも出さない）。
/// points が null なら道の大小だけで見る（画面からは何も消さない）
void classifyStops(DriveModel m, [List<LonLat>? points]) {
  final near = indexPoints(points ?? const []);
  final halts = [
    for (final n in m.nodesAlong)
      if (n.signal) n.at,
    for (final s in m.steps)
      if (s.kind == 'turn' && s.maneuver != 'straight') s.at,
  ]..sort();
  var hi = 0, lastHalt = 0.0; // 最後に止まるか曲がった所
  for (final h in m.hazards) {
    final site = h.site;
    if (site == null) continue;
    while (hi < halts.length && halts[hi] < h.at0 - 5) {
      lastHalt = math.max(lastHalt, halts[hi++]);
    }
    final j = judgeStop(site.at, site.legs, site.inn, site.out, near, mLon: m.mLon, turning: site.turning);
    h
      ..mine = j.mine
      ..hidden = j.hidden
      ..voice = j.mine == true && (j.wider || h.at0 - lastHalt >= longRunM);
    if (j.mine == true) lastHalt = math.max(lastHalt, h.at0);
  }
}
