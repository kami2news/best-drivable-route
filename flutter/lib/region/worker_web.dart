// Web には isolate がないので、画面と同じ所で計算する（計算の間、画面は止まる）
import 'job.dart';

class TripWorker {
  final _engine = TripEngine();
  Future<TripReply> run(TripRequest q) async {
    await Future<void>.delayed(const Duration(milliseconds: 50)); // 「計算中」を先に描かせる
    return _engine.run(q);
  }

  void dispose() {}
}
