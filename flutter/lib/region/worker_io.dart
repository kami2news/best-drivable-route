// 経路の計算を別の isolate で動かす（Android・iOS・パソコン）
import 'dart:async';
import 'dart:isolate';

import '../guide/plan.dart';
import 'job.dart';
import 'source.dart';

class TripWorker {
  SendPort? _to;
  Isolate? _iso;
  Future<TripReply> run(TripRequest q) async => await _ask(q) as TripReply;

  /// 順番の比べ。onStep が false を返したらやめる
  Future<OrderReply?> order(bool Function(int done, int total) onStep) async => (await _ask(null, onStep) as _Order).reply;

  Future<Object> _ask(TripRequest? q, [bool Function(int, int)? onStep]) async {
    if (_to == null) {
      final ready = ReceivePort();
      _iso = await Isolate.spawn(_main, ready.sendPort);
      _to = await ready.first as SendPort;
    }
    final back = ReceivePort();
    _iso!.addOnExitListener(back.sendPort); // メモリー不足などで落ちたとき、待ち続けない
    _to!.send((q, back.sendPort));
    final r = await back.firstWhere((m) {
      if (m is! (int, int)) return true;
      if (!onStep!(m.$1, m.$2)) _to?.send(_stop);
      return false;
    });
    _iso?.removeOnExitListener(back.sendPort);
    if (r is TripReply || r is _Order) return r as Object;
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

class _Order {
  const _Order(this.reply);
  final OrderReply? reply;
}

const _stop = 'やめる';

void _main(SendPort ready) {
  final inbox = ReceivePort(), engine = TripEngine();
  ready.send(inbox.sendPort);
  var stop = false;
  inbox.listen((m) async {
    if (m == _stop) {
      stop = true;
      return;
    }
    final (q, back) = m as (TripRequest?, SendPort);
    stop = false;
    try {
      back.send(
        q != null
            ? engine.run(q)
            : _Order(
                await engine.order((done, total) async {
                  back.send((done, total));
                  await Future<void>.delayed(const Duration(milliseconds: 1)); // 「やめる」を受け取るすきま
                  return !stop;
                }),
              ),
      );
    } catch (e, st) {
      back.send((e is RegionException, e is RegionException ? e.message : '$e\n$st'));
    }
  });
}
