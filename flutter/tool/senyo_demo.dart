// 専用マップの部品だけを見る画面。flutter run -t tool/senyo_demo.dart
// Web では ?dark=1&drive=1&lon=139.767&lat=35.681&z=15 で変えられる
import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:navi/senyo/senyo_map.dart';

void main() => runApp(const Directionality(textDirection: TextDirection.ltr, child: MediaQuery(data: MediaQueryData(), child: _Demo())));

class _Demo extends StatefulWidget {
  const _Demo();
  @override
  State<_Demo> createState() => _DemoState();
}

class _DemoState extends State<_Demo> {
  final q = Uri.base.queryParameters, ctl = SenyoMapController(), me = ValueNotifier<SenyoPosition?>(null);
  late final lon = double.parse(q['lon'] ?? '139.767'), lat = double.parse(q['lat'] ?? '35.681');
  late final overlay = SenyoOverlay(
    route: [for (var i = 0; i <= 40; i++) [lon - 0.008 + i * 0.0004, lat - 0.004 + (i > 20 ? 20 : i) * 0.0003]],
    alternatives: [(id: 'b', line: [[lon - 0.008, lat - 0.004], [lon + 0.004, lat - 0.004], [lon + 0.008, lat + 0.002]])],
    excluded: [[[lon - 0.003, lat + 0.004], [lon + 0.003, lat + 0.004]]],
    narrow: [(line: [[lon + 0.002, lat - 0.002], [lon + 0.005, lat - 0.002]], level: 5)],
    marks: [SenyoMark(SenyoMarkKind.from, [lon - 0.008, lat - 0.004]), SenyoMark(SenyoMarkKind.via, [lon, lat + 0.002], number: 1), SenyoMark(SenyoMarkKind.to, [lon + 0.008, lat + 0.002])],
  );
  Timer? timer;

  @override
  void initState() {
    super.initState();
    if (q['drive'] != null) {
      var i = 0;
      timer = Timer.periodic(const Duration(seconds: 1), (_) {
        final a = overlay.route[i % 40], b = overlay.route[i % 40 + 1];
        i++;
        me.value = SenyoPosition(b, a[1] == b[1] ? 90 : 47);
        ctl.moveTo(SenyoCamera(center: b, zoom: senyoZoomFor(3, lat)), duration: const Duration(milliseconds: 900));
      });
    }
  }

  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SenyoMap(
    initial: SenyoCamera(center: [lon, lat], zoom: double.parse(q['z'] ?? '15')),
    controller: ctl,
    overlay: overlay,
    position: me,
    dark: q['dark'] != null,
    driving: q['drive'] != null,
    onTap: (t) => debugPrint('tap ${t.at} ${t.screen} ${t.reach.toStringAsFixed(1)} m'),
    onUserMove: () => debugPrint('user move'),
    onCameraIdle: (c) => debugPrint('idle ${c.center} ${c.zoom.toStringAsFixed(2)}'),
    onStatus: (s, r) => debugPrint('status ${s.name} ${r ?? ''}'),
  );
}
