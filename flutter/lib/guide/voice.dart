// 静かな案内（app/guidance.js、DEC-041）。声は「聞き逃すと困ること」だけにする。画面には全部出す。
//  - 曲がる所: 手前・近く・直前の 3 回まで。直前は短く、近くで言ったばかりなら言わない
//  - 一時停止: 自分側で、見落としやすい所だけ（stops.dart の voice）。すぐ先で曲がるなら、曲がる案内と 1 つにまとめる
//  - 踏切: いつも ／ とても狭い道: いつも ／ 12% 以上の下り坂 ／ 時間帯規制: いま通れない時間に当たるときだけ
//  - 話している途中で次を重ねない（直前の案内だけは割り込む）
import 'dart:math' as math;

import '../engine/scoring.dart';
import '../region/util.dart';
import 'drive.dart';

const _act = {'straight': 'まっすぐです', 'slight-left': '左方向です', 'slight-right': '右方向です', 'left': '左です', 'right': '右です', 'sharp-left': '大きく左です', 'sharp-right': '大きく右です', 'uturn-left': '左へ U ターンです', 'uturn-right': '右へ U ターンです'};

/// 声にするときの読み（IC・JCT などの略を開く）
String _sayName(String t) => t.replaceAll('IC', 'インター').replaceAll('JCT', 'ジャンクション').replaceFirst(RegExp(r'SA(?=$|出口)'), 'サービスエリア').replaceFirst(RegExp(r'PA(?=$|出口)'), 'パーキングエリア');
String _roundM(double m) => m >= 1000 ? '${(m / 1000).toStringAsFixed(1)}キロ' : '${math.max(50, jsRound(m / 50) * 50)}メートル';
String spokenDist(double m) => m >= 995 ? '${(m / 1000).toStringAsFixed(1).replaceFirst(RegExp(r'\.0$'), '')}キロ' : '${math.max(10, jsRound(m / 10) * 10)}メートル';
String _key(Hazard h) => 'h:${h.kind}:${jsRound(h.at0)}';

/// 曲がる所のすぐ手前（または同じ場所）にある、声の対象の一時停止
Ahead? _stopAtTurn(DriveState st) => st.ahead.where((h) => h.h.kind == 'stop' && h.h.voice && st.toNext - h.inM > -5 && st.toNext - h.inM < 40).firstOrNull;

/// 曲がる案内の読み上げ。案内地点ごとに「遠く」「近く」「直前」の 3 回まで。読んだものは spoken に記録して繰り返さない
String? voiceFor(DriveState st, Set<String> spoken, {double speedKmh = 40, bool talking = false}) {
  final k = '${st.idx}', n = st.next;
  // 高速道路では、車線を変える余裕を見て 2 km 手前・500 m 手前で言う
  final fast = n.highway && speedKmh >= 60;
  final far = fast
      ? 2000
      : speedKmh >= 60
      ? 700
      : 300;
  final near = fast
      ? 500
      : speedKmh >= 60
      ? 250
      : 100;
  bool has(String t) => spoken.contains('$k:$t');
  String mark(String t, String text) {
    spoken.add('$k:$t');
    return text.replaceAll('、、', '、');
  }

  final inFar = st.toNext <= far && st.toNext > near + 50 && !has('far') && !has('near') && !talking; // 近くを言った後に、道が遅くなって「遠く」の距離に戻っても言わない
  final inNear = st.toNext <= near && !has('near') && (!talking || st.toNext < near * 0.6);
  if (n.kind == 'stop') {
    // 寄る所: 300 m ほど手前と、着く直前の 2 回
    if (inFar) return mark('far', 'およそ${_roundM(st.toNext)}先、${n.name}です');
    return inNear ? mark('near', 'まもなく、${n.name}です') : null;
  }
  final act = _act[n.maneuver] ?? '', where = n.where.isEmpty ? '' : '${_sayName(n.where)}を';
  // 分岐での直進は、近くで 1 回だけ短く言う
  if (n.kind != 'arrive' && n.maneuver == 'straight') return inNear && st.toNext > 20 ? mark('near', 'この先、$where直進です') : null;
  final then = n.then != null
      ? '。すぐ${_act[n.then!.maneuver] ?? ''}'
      : st.after != null
      ? '。その先、${_act[st.after!.maneuver] ?? ''}'
      : '';
  if (st.toNext <= 30 && !has('now')) {
    if (n.kind == 'arrive') return mark('now', '目的地に到着しました');
    if (!has('near')) {
      spoken.add('$k:near');
      return mark('now', '$where$act$then'); // 近くで言えなかったとき（曲がった先がすぐ次の角）
    }
    final said = spoken.where((x) => x.startsWith('$k:nearAt:')).firstOrNull, at = said == null ? double.infinity : double.parse(said.split(':')[2]);
    if (talking || at - st.toNext < math.max(40, speedKmh / 3.6 * 5)) return null; // 言ったばかり
    return mark('now', act);
  }
  if (inNear && st.toNext > 30) {
    spoken.add('$k:nearAt:${jsRound(st.toNext)}');
    if (n.kind == 'arrive') return mark('near', 'まもなく目的地です');
    final halt = _stopAtTurn(st);
    if (halt != null) spoken.add(_key(halt.h));
    return mark('near', halt != null ? 'まもなく一時停止です。$where$act$then' : 'まもなく、$where$act$then');
  }
  if (inFar) return mark('far', n.kind == 'arrive' ? 'およそ${_roundM(st.toNext)}先、目的地です' : 'およそ${_roundM(st.toNext)}先、$where$act${n.dest != null ? '。${n.dest}方面です' : ''}');
  return null;
}

/// この先の注意の読み上げ。声にするものを選び、近づいたら 1 回だけ
String? hazardVoice(DriveState st, Set<String> spoken, {double speedKmh = 40, bool talking = false, String? now}) {
  if (talking) return null;
  final reach = math.min(150.0, math.max(70.0, speedKmh / 3.6 * 9)); // 9 秒前。遅い道で早く言いすぎない
  final turnSoon = st.next.kind == 'turn' && st.toNext <= 130 && !spoken.contains('${st.idx}:near'); // 曲がる案内がもうすぐ出る
  for (final a in st.ahead) {
    final h = a.h, k = _key(h);
    if (h.hidden || spoken.contains(k) || a.inM > reach || a.inM < 5) continue;
    // 時間帯規制は、いま（'HH:MM'）この向きに効いているか
    bool closed() => h.rules.any((r) => (r['kind'] == 'closed' || (r['kind'] == 'oneway' && r['allowed'] != h.dir)) && timeRuleActive(r, now));
    final text = switch (h.kind) {
      'crossing' => 'この先、踏切です',
      'stop' when h.voice && !(turnSoon && identical(_stopAtTurn(st), a)) => 'この先、一時停止です',
      'narrow' when h.level >= 4 => 'この先、とても狭い道です。対向車に注意してください',
      'timed' when closed() => 'この先、今の時間は通れない規制があります。標識を確かめてください',
      'steep' when h.pct <= -12 => 'この先、急な下り坂です。速度に注意してください',
      _ => null,
    };
    if (text == null) continue;
    spoken.add(k);
    // 同じ注意は、続けて言わない（狭い道・坂・規制は 1 km、踏切と一時停止はそのつど）
    if (h.kind != 'crossing' && h.kind != 'stop') {
      final last = spoken.where((x) => x.startsWith('last:${h.kind}:')).lastOrNull;
      final soon = last != null && h.at0 - int.parse(last.split(':')[2]) < 1000;
      if (soon) spoken.remove(last);
      spoken.add('last:${h.kind}:${jsRound(h.at1)}');
      if (soon) continue;
    }
    return text;
  }
  return null;
}

/// いま話すこと（なければ null）。曲がる案内を先に、空いていれば注意を
String? nextVoice(DriveState st, Set<String> spoken, {double speedKmh = 40, bool talking = false, String? now}) => voiceFor(st, spoken, speedKmh: speedKmh, talking: talking) ?? hazardVoice(st, spoken, speedKmh: speedKmh, talking: talking, now: now);
