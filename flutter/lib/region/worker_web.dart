// Web には isolate がないので、画面と同じ所で計算する（計算の間、画面は止まる）
import '../guide/plan.dart';
import 'job.dart';

class TripWorker {
  final _engine = TripEngine();
  Future<TripReply> run(TripRequest q) async {
    await Future<void>.delayed(const Duration(milliseconds: 50)); // 「計算中」を先に描かせる
    return _engine.run(q);
  }

  /// 順番の比べ。onStep が false を返したらやめる
  Future<OrderReply?> order(bool Function(int done, int total) onStep) async {
    await Future<void>.delayed(const Duration(milliseconds: 50));
    return _engine.order((done, total) async {
      await Future<void>.delayed(const Duration(milliseconds: 1)); // 進み具合を描かせる
      return onStep(done, total);
    });
  }

  void dispose() {}
}
