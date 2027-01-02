// 走行中の案内（都市圏）。主役は「次の案内」。走りながら読む文字は 16 px 以上にする（DEC-040）
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../guide/controller.dart';
import '../guide/drive.dart';
import '../km1/km1_icons_b.dart';
import '../km1/km1_theme.dart';
import '../km1/km1_widgets.dart';
import '../state.dart';
import 'panels.dart';

const _arrow = {'straight': Km1BIconName.arrowUp, 'slight-left': Km1BIconName.arrowLeft, 'left': Km1BIconName.arrowLeft, 'sharp-left': Km1BIconName.arrowLeft, 'uturn-left': Km1BIconName.undo, 'slight-right': Km1BIconName.arrowRight, 'right': Km1BIconName.arrowRight, 'sharp-right': Km1BIconName.arrowRight, 'uturn-right': Km1BIconName.redo};

class DrivePanel extends ConsumerWidget {
  const DrivePanel({super.key, required this.st, required this.view});
  final NaviState st;
  final DriveView view;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.km1, s = view.session, d = s.st, n = d.next, drive = ref.read(driveProvider.notifier), voice = ref.watch(voiceOnProvider);
    final now = DateTime.now(), eta = s.eta(now), stop = s.nextStop, halt = s.halt;
    String at(double sec) => clock(now.add(Duration(seconds: sec.round())));
    final big = Km1Text.subtitle2.copyWith(color: c.ink);
    return PanelFrame(
      title: '案内中',
      body: [
        // 声を切っているときも、案内の文は読み上げソフトに伝える
        if (!voice) Semantics(liveRegion: true, label: view.said, child: const SizedBox.shrink()),
        if (view.gpsError != null) Alert(kind: 'warning', title: view.gpsError!, text: '「試走」を押すと、GPS なしで案内を確かめられます。'),
        if (view.rerouting) const Alert(kind: 'info', title: '現在地から探し直しています') else if (s.off && halt == null) Alert(kind: 'warning', title: '経路から外れています', text: view.rerouteError ?? '外れたままなら、現在地から探し直します。'),
        if (halt != null)
          Km1Card(
            accent: true,
            title: '${halt.stop.name}に着きました',
            child: Text('${clock(halt.leave)} に出る予定です。離れると、${stop?.name ?? '目的地'}への案内を続けます。', style: Km1Text.subtitle2.copyWith(color: c.onBrand)),
          )
        else
          Km1Card(
            accent: true,
            child: Row(
              children: [
                Km1BIcon(n.kind == 'arrive' || n.kind == 'stop' ? Km1BIconName.flag : _arrow[n.maneuver] ?? Km1BIconName.arrowUp, size: Km1Size.iconXl, color: c.onBrand),
                const SizedBox(width: Km1Space.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${fmtDist(d.toNext)} 先', style: Km1Text.title.copyWith(color: c.onBrand)),
                      Text(n.kind == 'arrive' ? (st.geoTo?.name ?? '目的地') : n.text, style: Km1Text.title.copyWith(color: c.onBrand)),
                      if (n.sub.isNotEmpty) Text(n.sub, style: Km1Text.subtitle2.copyWith(color: c.onBrand)),
                      if (d.after != null) Text('その先 ${d.after!.text}', style: Km1Text.subtitle2.copyWith(color: c.onBrand)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        const SizedBox(height: Km1Space.md),
        for (final h in d.ahead.take(3))
          Padding(
            padding: const EdgeInsets.only(bottom: Km1Space.sm),
            child: Row(
              children: [
                Km1BIcon(Km1BIconName.statusWarning, color: c.warningInk),
                const SizedBox(width: Km1Space.sm),
                Expanded(child: Text(hazardText(h), style: big)),
              ],
            ),
          ),
        const SizedBox(height: Km1Space.sm),
        Wrap(
          spacing: Km1Space.xl,
          runSpacing: Km1Space.md,
          children: [
            for (final (k, v) in [if (stop != null) ('${stop.name}に着く', at(eta.nextS)), ('到着予定', at(eta.totalS)), ('残りの距離', '${fmtKm(d.remainM)} km'), if (d.speedLimit != null) ('制限速度', '${d.speedLimit!.round()} km/h'), if (s.kmh != null) ('いまの速さ', '${s.kmh!.round()} km/h'), if (d.roadName.isNotEmpty) ('現在の道路', d.roadName)])
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(k, style: Km1Text.body1.copyWith(color: c.inkSecondary)),
                  Text(v, style: big),
                ],
              ),
          ],
        ),
        if (s.stops.any((x) => !x.done && x.stayMin > 0)) const Hint('到着予定には、寄る所にいる時間も入れています。'),
        const SizedBox(height: Km1Space.xxl),
        Section('この先の案内', [
          for (final x in s.model.steps.where((x) => !x.merged && x.at > s.along + 5).take(12))
            Container(
              padding: const EdgeInsets.symmetric(vertical: Km1Space.sm),
              decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: c.strokeSubtle)),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text([x.text, if (x.sub.isNotEmpty) x.sub].join('　'), style: Km1Text.body1Para.copyWith(color: c.ink)),
                  ),
                  const SizedBox(width: Km1Space.sm),
                  Text(fmtDist(x.at - s.along), style: Km1Text.body1.copyWith(color: c.inkSecondary)),
                ],
              ),
            ),
        ]),
        const Hint('運転中は画面を操作しないでください。実際の標識と規制を優先してください。'),
      ],
      foot: [
        TextButton(onPressed: drive.end, child: const Text('案内を終了')),
        OutlinedButton.icon(
          onPressed: drive.toggleSim,
          icon: Km1BIcon(view.sim ? Km1BIconName.location : Km1BIconName.play, size: Km1Size.iconSm),
          label: Text(view.sim ? '現在地に戻す' : '試走'),
        ),
        if (halt != null) OutlinedButton(onPressed: drive.leaveStop, child: const Text('出発する')),
        Semantics(
          toggled: voice,
          child: OutlinedButton.icon(
            onPressed: ref.read(voiceOnProvider.notifier).toggle,
            icon: const Km1BIcon(Km1BIconName.volume, size: Km1Size.iconSm),
            label: Text(voice ? '音声 オン' : '音声 オフ'),
          ),
        ),
      ],
    );
  }
}
