// 走行中の案内の決まり（app/ の tests/guidance.test.js・exits.test.js と同じ例と、GPS を受ける側）。経路ごとの一致は region_test.dart で確かめる
import 'dart:math' as math;

import 'package:flutter_test/flutter_test.dart';
import 'package:navi/engine/core.dart';
import 'package:navi/guide/drive.dart';
import 'package:navi/guide/exits.dart';
import 'package:navi/guide/session.dart';
import 'package:navi/guide/stops.dart';
import 'package:navi/guide/voice.dart';
import 'package:navi/region/util.dart';

DriveStep turn({String kind = 'turn', String maneuver = 'left', double distanceM = 0, String name = '', bool highway = false, String where = '', List<ForkLine> lines = const []}) =>
    DriveStep(kind: kind, maneuver: maneuver, nodeId: 'n', distanceM: distanceM, name: name, highway: highway, where: where, lines: lines);
DriveState st(List<Ahead> ahead, [double toNext = 2000, DriveStep? next]) => DriveState(idx: 1, next: next ?? turn(), toNext: toNext, ahead: ahead);
Ahead h(String kind, double at0, int inM, {bool voice = false, double pct = 0, List<J> rules = const []}) => (h: Hazard(kind, at0, at0 + 60, pct: pct, rules: rules)..voice = voice, inM: inM);

void main() {
  group('声（DEC-041）', () {
    test('踏切はいつも、一時停止は見落としやすい所だけ。1 回ずつで、話している間は待つ', () {
      final spoken = <String>{}, a = st([h('crossing', 1000, 80), h('stop', 1300, 380, voice: true)]);
      expect(hazardVoice(a, spoken), 'この先、踏切です');
      expect(hazardVoice(a, spoken), isNull);
      expect(hazardVoice(st([h('stop', 1300, 80, voice: true)]), spoken), 'この先、一時停止です');
      expect(hazardVoice(st([h('stop', 1600, 80)]), spoken), isNull);
      expect(hazardVoice(st([h('crossing', 2000, 80)]), spoken, talking: true), isNull);
      expect(hazardVoice(st([h('crossing', 2000, 60)]), spoken), 'この先、踏切です');
    });
    test('曲がる所の一時停止は、曲がる案内と 1 つにまとめる', () {
      final spoken = <String>{};
      expect(nextVoice(st([h('stop', 1000, 120, voice: true)], 122), spoken), isNull);
      expect(nextVoice(st([h('stop', 1000, 88, voice: true)], 90), spoken), 'まもなく一時停止です。左です');
      expect(nextVoice(st([h('stop', 1000, 70, voice: true)], 72), spoken), isNull);
    });
    test('直前の案内は短く、言ったばかりなら言わない', () {
      final far = <String>{}, near = <String>{}, slow = <String>{};
      expect(voiceFor(st([], 95), far), 'まもなく、左です');
      expect(voiceFor(st([], 28), far), '左です');
      expect(voiceFor(st([], 60), near), 'まもなく、左です');
      expect(voiceFor(st([], 28), near), isNull);
      expect(voiceFor(st([], 240), slow, speedKmh: 80), 'まもなく、左です');
      expect(voiceFor(st([], 200), slow), isNull);
      expect(voiceFor(st([], 25), {}), '左です');
    });
    test('時間帯規制は、いま通れない時間だけ。続く同じ注意は言わない', () {
      final rule = st([h('timed', 500, 60, rules: [{'kind': 'closed', 'windows': [{'from': '0700', 'to': '0900'}]}])]);
      expect(hazardVoice(rule, {}, now: '12:00'), isNull);
      expect(hazardVoice(rule, {}, now: '08:00'), contains('今の時間は通れない'));
      final spoken = <String>{};
      DriveState hill(double at, double pct) => st([h('steep', at, 60, pct: pct)]);
      expect(hazardVoice(hill(100, 14), spoken), isNull);
      expect(hazardVoice(hill(300, -14), spoken), contains('下り坂'));
      expect(hazardVoice(hill(800, -14), spoken), isNull);
      expect(hazardVoice(hill(3000, -14), spoken), contains('下り坂'));
    });
  });

  test('一時停止の見分け: 点の向きと道の大小から、自分側か横道かを決める', () {
    const node = LonLat(139, 35);
    final mLon = mLonAt(35);
    Leg leg(String id, int rank, double bear) => (id: id, rank: rank, w: 0, bear: bear);
    (bool?, bool) judge({int me = 1, int cross = 4, List<(double, double)> points = const []}) {
      final j = judgeStop(node, [leg('a', me, math.pi), leg('b', me, 0), leg('c', cross, -math.pi / 2), leg('d', cross, math.pi / 2)], 'a', 'b', indexPoints([for (final (x, y) in points) LonLat(139 + x / mLon, 35 + y / mLat)]), mLon: mLon);
      return (j.mine, j.hidden);
    }

    expect(judge(), (true, false)); // 狭い道から県道へ
    expect(judge(me: 4, cross: 1), (null, false)); // 点がなければ消さない
    expect(judge(me: 4, cross: 1, points: [(0, 6)]), (false, true)); // 県道を直進し、点が横道にある
    expect(judge(me: 4, cross: 1, points: [(0, 6), (-4, 3)]).$2, isFalse); // 自分側かもしれない点が 1 つでもあれば残す
    expect(judge(me: 1, cross: 1, points: [(-6, 0)]), (true, false));
    expect(judge(me: 1, cross: 1, points: [(0, 6), (0, -6)]), (false, false)); // 同じ大きさの道では残す
    expect(judge(points: [(0, 6)]), (true, false)); // こちらが細い道なら消さない
  });

  test('U ターン（DEC-050）: 折り返す所だけ。ふつうの右折・街区を回る・鋭い分かれ道は言わない', () {
    List<LinePt> path(List<(double, double)> p) {
      final out = <LinePt>[];
      for (final (x, y) in p) {
        out.add((x: x, y: y, s: out.isEmpty ? 0 : out.last.s + hyp(x - out.last.x, y - out.last.y)));
      }
      return out;
    }

    final back = path([(0, 100), (0, 0), (-12, -10), (-24, 0), (-24, 100)]);
    expect(uturnAt(back, back[2].s, -1), 'uturn-right');
    expect(uturnAt(path([(0, 100), (0, 0), (-100, 0)]), 100, -1), isNull);
    expect(uturnAt(path([(0, 100), (0, 0), (-60, 0), (-60, 100)]), 100, -1), isNull);
    expect(uturnAt(path([(0, 100), (0, 0), (-55, 90)]), 100, -1), isNull);
  });

  test('IC・JCT の名前と方面（DEC-055）', () {
    final ex = Exits({
      'base': [138, 34],
      'scale': 1e5,
      'names': ['四日市東IC', '竹橋JCT', '四日市・菰野', '北池袋', '霞が関', '5号池袋線', '都心環状線'],
      'junctions': [[0, 0, 0], [5000, 0, 1]],
      'dest': [[0, 0, -20, 40, 2], [5000, 0, 1, 40, 3, 5], [5000, 0, 0, 40, 4, 6]],
    });
    LonLat p(double x, double y) => LonLat(138 + x / 1e5, 34 + y / 1e5);
    final out = turn(maneuver: 'slight-left', where: '出口', highway: true, lines: [ForkLine(pts: [p(0, 0), p(-20, 40), p(-60, 90)], rivals: [[p(0, 0), p(0, 100)]])]);
    expect(ex.apply([out]), 1);
    expect((out.text, out.sub), ('四日市東IC出口を左方向', '四日市・菰野方面'));
    expect(voiceFor(st([], 1900, out), {}, speedKmh: 80), 'およそ1.9キロ先、四日市東インター出口を左方向です。四日市・菰野方面です');
    DriveStep fork(String name) => turn(maneuver: 'slight-left', where: '分岐', highway: true, lines: [ForkLine(pts: [p(5000, 0), p(5001, 40), p(5010, 100)], name: name, rivals: [[p(5000, 0), p(5000, 40), p(4990, 100)]])]);
    final a = fork('5号池袋線'), b = fork('都心環状線');
    ex.apply([a, b]);
    expect((a.text, a.dest, b.dest), ('竹橋JCTを左方向', '北池袋', '霞が関'));
  });

  group('GPS を受けて進む', () {
    final mLon = mLonAt(35);
    LonLat at(double x, double y) => LonLat(139 + x / mLon, 35 + y / mLat);
    // 東へ 2 km。1 km の所に寄る
    DriveSession open({bool stays = true}) {
      final steps = [turn(kind: 'start', maneuver: 'straight'), turn(kind: 'stop', maneuver: 'arrive', name: '道の駅', distanceM: 1000)..at = 1000, turn(kind: 'arrive', maneuver: 'straight', distanceM: 1000)..at = 2000];
      final link = <String, dynamic>{'id': 'a', 'roadClass': 'national', 'name': '国道1号', 'speedKmh': 40.0, 'speedLimitKmh': 50};
      final m = DriveModel(line: [at(0, 0), at(1000, 0), at(2000, 0)], cum: [0, 1000, 2000], mLon: mLon, totalM: 2000, linksAlong: [(link: link, at0: 0, at1: 2000, dir: 'f', level: 0)], nodesAlong: const [], steps: steps, hazards: const [], timeS: 180, legs: const [(timeS: 90, at0: 0, at1: 1000), (timeS: 90, at0: 1000, at1: 2000)]);
      return DriveSession(m, [DriveStop(at: 1000, name: '道の駅', idx: const [0], places: [at(1000, 90)], area: false, stays: stays, stayMin: stays ? 30 : 0)]);
    }

    final t0 = DateTime(2027, 1, 1, 10);
    DateTime t(int s) => t0.add(Duration(seconds: s));
    test('揺れで大きく戻らず、速さと残り時間が分かる', () {
      final s = open();
      s.update(DriveFix(at(500, 5)), t(0));
      expect(s.along, closeTo(500, 1));
      s.update(DriveFix(at(450, 5)), t(1));
      expect(s.along, closeTo(470, 1));
      s.update(DriveFix(at(500, 0)), t(11));
      expect(s.kmh, closeTo(18, 1));
      expect((s.eta(DateTime(2027)).nextS.round(), s.eta(DateTime(2027)).totalS.round(), s.st.speedLimit), (45, 1935, 50)); // 目的地までは、寄る所にいる 30 分も入れる
    });
    test('6 秒外れたら探し直す。すぐ戻れば探し直さない', () {
      final s = open();
      s.update(DriveFix(at(300, 200)), t(0));
      expect((s.off, s.wantsReroute(t(5)), s.wantsReroute(t(7))), (true, false, true));
      s.update(DriveFix(at(320, 0)), t(5));
      expect((s.off, s.wantsReroute(t(20))), (false, false));
      s.update(DriveFix(at(300, 100), accuracy: 80), t(21)); // 精度が悪いときは、外れたと決めない
      expect(s.off, isFalse);
    });
    test('寄る所にいる間の到着予定は、残りのいる時間を入れる。長くいすぎたら、いま出るとみなす', () {
      final s = open();
      s.update(DriveFix(at(990, 0)), t(0));
      expect((s.eta(t(600)).totalS.round(), s.eta(t(3600)).totalS.round()), (1290, 90));
    });
    test('通るだけの所では止まらず、案内を続ける', () {
      final s = open(stays: false);
      s.update(DriveFix(at(900, 0)), t(0));
      expect(s.update(DriveFix(at(1000, 0)), t(5)), isNot('道の駅に着きました'));
      expect((s.halt, s.nextStop, s.eta(t(5)).totalS.round()), (null, null, 90));
    });
    test('寄る所の駐車場に入っても探し直さず、離れたら続きを案内する', () {
      final s = open();
      s.update(DriveFix(at(900, 0)), t(0));
      expect(s.update(DriveFix(at(990, 80)), t(5)), '道の駅に着きました');
      expect((s.halt != null, s.wantsReroute(t(600))), (true, false));
      expect(s.update(DriveFix(at(995, 85)), t(600)), isNull);
      expect(s.update(DriveFix(at(1400, 0)), t(700)), '目的地へ向かいます');
      expect((s.along.round(), s.nextStop), (1400, null));
      expect(s.update(DriveFix(at(1990, 0)), t(760)), '目的地に到着しました。案内を終了します');
      expect(s.arrived, isTrue);
    });
  });
}
