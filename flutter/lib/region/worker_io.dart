// 経路の計算を別の isolate で動かす（Android・iOS・パソコン）
import 'dart:async';
import 'dart:isolate';

import 'job.dart';
import 'source.dart';

class TripWorker {
  SendPort? _to;
  Isolate? _iso;
  Future<TripReply> run(TripRequest q) async {
    if (_to == null) {
      final ready = ReceivePort();
      _iso = await Isolate.spawn(_main, ready.sendPort);
      _to = await ready.first as SendPort;
    }
    final back = ReceivePort();
    _iso!.addOnExitListener(back.sendPort); // メモリー不足などで落ちたとき、待ち続けない
    _to!.send((q, back.sendPort));
    final r = await back.first;
    _iso?.removeOnExitListener(back.sendPort);
    if (r is TripReply) return r;
    if (r == null) {
      _to = null;
      _iso = null;
      throw const RegionException('経路の計算が途中で止まりました。もっと近い場所で試してください。');
    }
    final (known, text) = r as (bool, String);
    throw known ? RegionException(text) : StateError(text);
  }

  void dispose() => _iso?.kill();
}

void _main(SendPort ready) {
  final inbox = ReceivePort(), engine = TripEngine();
  ready.send(inbox.sendPort);
  inbox.listen((m) {
    final (q, back) = m as (TripRequest, SendPort);
    try {
      back.send(engine.run(q));
    } catch (e, st) {
      back.send((e is RegionException, e is RegionException ? e.message : '$e\n$st'));
    }
  });
}
