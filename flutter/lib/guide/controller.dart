// 案内中の進行: 位置を受け取って画面と声に渡し、経路から外れたら探し直す（都市圏だけ）
import 'dart:async';

import 'package:flutter/foundation.dart' show debugPrint;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../engine/core.dart';
import '../region/search.dart';
import '../region/service.dart';
import '../region/source.dart';
import '../region/util.dart';
import '../state.dart';
import 'device.dart';
import 'exits.dart';
import 'session.dart';
import 'stops.dart';
import 'voice.dart';

const kVoiceKey = 'navi-proto.voice.v1';

/// 案内中の画面に出すもの。session の中身は位置が届くたびに変わるので、そのつど新しい DriveView を作って知らせる
class DriveView {
  const DriveView(this.session, {this.sim = false, this.rerouting = false, this.gpsError, this.rerouteError, this.said = ''});
  final DriveSession session;
  final bool sim, rerouting; // 試走中か、探し直している途中か
  final String? gpsError, rerouteError;
  final String said; // 最後に案内した文（声を切っているときも、読み上げソフトに伝える）
}

final voiceOnProvider = NotifierProvider<VoiceOn, bool>(VoiceOn.new);

class VoiceOn extends Notifier<bool> {
  @override
  bool build() {
    SharedPreferences.getInstance().then((p) => state = p.getBool(kVoiceKey) ?? true).ignore();
    return true;
  }

  void toggle() {
    state = !state;
    if (!state) ref.read(speakerProvider).stop();
    SharedPreferences.getInstance().then((p) => p.setBool(kVoiceKey, state)).ignore();
  }
}

final driveProvider = NotifierProvider<DriveController, DriveView?>(DriveController.new);

class DriveController extends Notifier<DriveView?> {
  StreamSubscription<DriveFix>? _gps;
  Timer? _sim;

  @override
  DriveView? build() {
    ref.onDispose(_halt);
    return null;
  }

  NaviStore get _navi => ref.read(naviProvider.notifier);

  void _halt() {
    _gps?.cancel();
    _sim?.cancel();
    _gps = null;
    _sim = null;
  }

  /// 選んだ経路で案内を始める。GPS で現在地を追う
  void begin() {
    final s = _open();
    if (s == null) return;
    ref.read(keepAwakeProvider)(true);
    final first = s.model.steps.length > 1 ? s.model.steps[1] : s.model.steps.first;
    _say('${ref.read(naviProvider)!.guide!.label}の経路で案内を開始します。次は${spokenDist(first.at)}先、${first.kind == 'arrive' ? '目的地' : first.text}です');
    _listen();
  }

  DriveSession? _open({bool sim = false}) {
    final st = ref.read(naviProvider), trip = st?.trip, model = trip?.models[st!.guide?.route.id];
    if (st == null || trip == null || model == null) return null;
    final groups = trip.groups.where((g) => g.isNotEmpty).toList();
    final session = DriveSession(model, [
      for (final x in model.steps)
        if (x.viaNo != null)
          () {
            final idx = groups[x.viaNo! - 1], places = [for (final i in idx) st.geoVias[i]];
            return DriveStop(at: x.at, name: x.name, idx: idx, places: places, area: places.any((p) => p.sides != null), stays: x.kind == 'stop', stayMin: places.fold(0, (t, p) => t + p.stayMin));
          }(),
    ]);
    state = DriveView(session, sim: sim);
    _enrich(session);
    return session;
  }

  /// 一時停止の向きと、IC・JCT の名前（通信で読む）。読めなくても、案内は続ける
  Future<void> _enrich(DriveSession s) async {
    final source = ref.read(regionSourceProvider);
    Future<void> quiet(Future<void> Function() f) => f().catchError((Object e) => debugPrint('案内の補助のデータを読めませんでした: $e'));
    await Future.wait([quiet(() async => classifyStops(s.model, await loadStops(source, s.model.line))), if (s.model.steps.any((x) => x.lines.isNotEmpty)) quiet(() async => Exits(decodeJson(await source.need('japan-exits.json.gz', 'IC の名前'))).apply(s.model.steps))]);
    if (ref.mounted && identical(state?.session, s)) _show();
  }

  void _show({bool? sim, bool? rerouting, String? Function()? gpsError, String? Function()? rerouteError, String? said}) {
    final v = state;
    if (v == null) return;
    state = DriveView(v.session, sim: sim ?? v.sim, rerouting: rerouting ?? v.rerouting, gpsError: gpsError == null ? v.gpsError : gpsError(), rerouteError: rerouteError == null ? v.rerouteError : rerouteError(), said: said ?? v.said);
  }

  void _say(String? text) {
    if (text == null) return;
    if (ref.read(voiceOnProvider)) ref.read(speakerProvider).say(text).ignore();
    _show(said: text);
  }

  void _listen() {
    _halt();
    _gps = ref.read(positionProvider)().listen(onFix, onError: (Object e) => _show(gpsError: () => e is RegionException ? e.message : '現在地を取得できませんでした。'));
  }

  /// 試走: GPS なしで、道路の速さの 3 倍で経路を進む（家で確かめる用）。もう一度押すと GPS に戻る
  void toggleSim() {
    final v = state;
    if (v == null) return;
    if (v.sim) {
      _show(sim: false);
      _listen();
      return;
    }
    _halt();
    _show(sim: true, gpsError: () => null);
    _sim = Timer.periodic(const Duration(milliseconds: 500), (_) {
      final s = state?.session;
      if (s == null || state!.rerouting) return;
      if (s.halt != null) _say(s.leaveStop()); // 試走では、寄る所に止まらない
      final mps = (numOrNull(s.model.linkAt(s.along).link['speedKmh']) ?? 30) / 3.6, p = s.model.pointAt(s.along + mps * 1.5);
      onFix(DriveFix(p.pos, speed: mps));
    });
  }

  void onFix(DriveFix f) {
    final v = state;
    if (v == null || v.rerouting && v.session.arrived) return;
    final now = DateTime.now(), s = v.session, text = s.update(f, now, talking: ref.read(voiceOnProvider) && ref.read(speakerProvider).talking);
    _show(gpsError: () => null, rerouteError: () => s.off ? v.rerouteError : null);
    if (!v.rerouting) _say(text);
    if (s.arrived) {
      _halt();
      ref.read(keepAwakeProvider)(false);
      state = null;
      _navi.arrive();
    } else if (!v.rerouting && s.wantsReroute(now)) {
      _reroute(f.pos);
    }
  }

  void leaveStop() {
    final s = state?.session;
    if (s?.halt != null) _say(s!.leaveStop());
  }

  Future<void> _reroute(LonLat p) async {
    final v = state!, s = v.session, done = {for (final x in s.stops.where((x) => x.done)) ...x.idx};
    _show(rerouting: true);
    try {
      final ok = await _navi.reroute(GeoPlace('現在地', '', p.lon, p.lat), skip: done, onExpressway: s.onExpressway);
      if (!ok || !identical(state?.session, s)) return; // 案内を終えたあと
      final next = _open(sim: v.sim);
      if (next != null) _say('ルートを探し直しました');
    } catch (e) {
      if (!identical(state?.session, s)) return;
      debugPrint('$e');
      s.offSince = DateTime.now(); // 少し待ってから、もう一度探す
      _show(rerouting: false, rerouteError: () => e is RegionException ? e.message : 'ルートを探し直せませんでした。');
    }
  }

  /// 案内をやめて、候補の比較に戻る
  void end() {
    _halt();
    state = null;
    ref.read(speakerProvider).stop();
    ref.read(keepAwakeProvider)(false);
    _navi.endGuide();
  }
}
