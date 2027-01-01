// 端末の機能: 現在地（GPS）・読み上げ・画面を消さない。試験では Provider を差し替える
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:geolocator/geolocator.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../region/source.dart';
import '../region/util.dart';
import 'session.dart';

/// 現在地の流れ。使えないときは、画面に出せる文（RegionException）を流す
typedef WatchPosition = Stream<DriveFix> Function();
final positionProvider = Provider<WatchPosition>((ref) => _watch);

Stream<DriveFix> _watch() async* {
  const denied = RegionException('位置情報が許可されていません。端末の設定で、このアプリの位置情報を許可してください。');
  try {
    if (!await Geolocator.isLocationServiceEnabled()) throw const RegionException('端末の位置情報がオフです。設定でオンにしてください。');
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) throw denied;
    yield* Geolocator.getPositionStream(locationSettings: const LocationSettings(accuracy: LocationAccuracy.bestForNavigation)).map(
      // 止まっている間や分からないときの向き・速さ（負の値）は使わない
      (g) => DriveFix(LonLat(g.longitude, g.latitude), accuracy: g.accuracy, heading: g.speed > 1 && g.heading >= 0 ? g.heading : null, speed: g.speed >= 0 ? g.speed : null),
    );
  } on RegionException {
    rethrow;
  } on PermissionDeniedException {
    throw denied;
  } catch (e) {
    debugPrint('$e');
    throw const RegionException('現在地を取得できませんでした。空の見える場所で、もう一度お試しください。');
  }
}

/// 読み上げ
class Speaker {
  final _tts = FlutterTts();
  Future<void>? _ready;
  DateTime _until = DateTime(0);
  bool _speaking = false;

  /// 話している最中か（端末が話し終えたことを知らせないときに備え、長さから見た時間でも切る）
  bool get talking => _speaking && DateTime.now().isBefore(_until);

  Future<void> say(String text) async {
    _speaking = true;
    _until = DateTime.now().add(Duration(milliseconds: text.length * 180 + 2000));
    try {
      await (_ready ??= _setUp());
      await _tts.stop();
      _speaking = true;
      await _tts.speak(text);
    } catch (e) {
      _speaking = false;
      debugPrint('読み上げを使えません: $e');
    }
  }

  Future<void> _setUp() async {
    void done() => _speaking = false;
    _tts
      ..setCompletionHandler(done)
      ..setErrorHandler((_) => done());
    await _tts.setLanguage('ja-JP');
    await _tts.setSpeechRate(kIsWeb ? 1.05 : 0.53); // 端末では 0.5 がふつうの速さ
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS) {
      // 音楽を止めずに、話す間だけ小さくする
      await _tts.setIosAudioCategory(IosTextToSpeechAudioCategory.playback, [IosTextToSpeechAudioCategoryOptions.duckOthers, IosTextToSpeechAudioCategoryOptions.interruptSpokenAudioAndMixWithOthers], IosTextToSpeechAudioMode.voicePrompt);
    }
  }

  Future<void> stop() async {
    _speaking = false;
    if (_ready == null) return;
    try {
      await _tts.stop();
    } catch (_) {}
  }
}

final speakerProvider = Provider<Speaker>((ref) => Speaker());

/// 案内中は画面を消さない
typedef KeepAwake = Future<void> Function(bool on);
final keepAwakeProvider = Provider<KeepAwake>(
  (ref) => (on) async {
    try {
      await WakelockPlus.toggle(enable: on);
    } catch (_) {}
  },
);
