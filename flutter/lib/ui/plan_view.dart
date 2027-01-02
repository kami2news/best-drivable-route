// 都市圏の行程（app/live.js の tourCard・tourAlerts・orderHtml、DEC-036）: いつ走るか・寄る所にいる時間・着く時刻・夜の運転・回る順番
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../guide/plan.dart';
import '../km1/km1_icons_b.dart';
import '../km1/km1_theme.dart';
import '../km1/km1_widgets.dart';
import '../region/util.dart';
import '../state.dart';
import 'panels.dart';

class PlanSection extends ConsumerWidget {
  const PlanSection({super.key, required this.st});
  final NaviState st;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.km1, n = ref.read(naviProvider.notifier), now = DateTime.now();
    final tt = st.stale ? null : st.timetableOf(st.selectedRoute, now), vias = st.geoVias;
    final points = [st.geoFrom!, ...vias, st.geoTo!];
    Widget time(DateTime? t, String what) => t == null ? const SizedBox.shrink() : Text('${dayClock(t)} $what', style: Km1Text.body1Strong.copyWith(color: c.ink));
    return Section('行程', [
      _WhenField(st: st),
      const SizedBox(height: Km1Space.md),
      if (tt != null) ..._alerts(tt, now),
      for (final (i, p) in points.indexed) ...[
        if (i > 0) _leg(c, tt?.rows[i].leg),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Km1BIcon(i == points.length - 1 ? Km1BIconName.flag : Km1BIconName.location, size: Km1Size.iconSm, color: c.brand),
            ),
            const SizedBox(width: Km1Space.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${i > 0 && i < points.length - 1 ? '$i. ' : ''}${p.name}', style: Km1Text.body1Strong.copyWith(color: c.ink)),
                  Wrap(
                    spacing: Km1Space.md,
                    children: [
                      if (i > 0) time(tt?.rows[i].arrive, '着'),
                      if (i == 0 || i < points.length - 1 && p.stayMin > 0) time(tt?.rows[i].leave, '発'),
                    ],
                  ),
                  if (i > 0 && i < points.length - 1)
                    Padding(
                      padding: const EdgeInsets.only(top: Km1Space.xs),
                      child: SizedBox(
                        width: 200,
                        child: Semantics(
                          label: '${p.name}にいる時間',
                          child: DropdownButtonFormField<int>(
                            key: ValueKey('stay-$i-${p.name}-${p.stayMin}'),
                            icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
                            initialValue: p.stayMin,
                            isExpanded: true,
                            items: [for (final m in stayChoices) DropdownMenuItem(value: m, child: Text(m == 0 ? '通るだけ' : '${hoursText(m)}いる'))],
                            onChanged: (m) => m == null ? null : n.setStay(i - 1, m),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ],
      if (vias.length > 1 && tt != null) ...[
        const SizedBox(height: Km1Space.md),
        if (st.order?.text == null)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: OutlinedButton.icon(onPressed: n.findOrder, icon: const Km1BIcon(Km1BIconName.sort, size: Km1Size.iconSm), label: const Text('回る順番を比べる')),
          ),
        ..._order(c, n),
      ],
      const SizedBox(height: Km1Space.sm),
      _ShareButton(() => n.shareLink),
    ]);
  }

  Widget _leg(Km1Colors c, PlanLeg? l) => Padding(
    padding: const EdgeInsets.symmetric(vertical: Km1Space.xs),
    child: Container(
      margin: const EdgeInsets.only(left: 7),
      padding: const EdgeInsets.only(left: Km1Space.lg, top: Km1Space.xs, bottom: Km1Space.xs),
      decoration: BoxDecoration(
        border: Border(left: BorderSide(color: c.brand, width: 2)),
      ),
      child: l == null
          ? const SizedBox(height: Km1Space.sm)
          : Text(
              [hoursText((l.timeS / 60).round().clamp(1, 100000)), '${fmtKm(l.distanceM)} km', if (l.narrowM >= 50) '狭い道 ${fmtDist(l.narrowM)}', if (l.rights > 0) '右折 ${l.rights} 回'].join('・'),
              style: Km1Text.caption1.copyWith(color: c.inkSecondary),
            ),
    ),
  );

  List<Widget> _alerts(Timetable tt, DateTime now) {
    final d = darkDrive(tt, LonLat(st.geoTo!.lon, st.geoTo!.lat)), from = d.from;
    final canMove = st.when.kind != 'now' && d.earlierMin != null && tt.start.subtract(Duration(minutes: d.earlierMin!)).isAfter(now);
    return [
      if (tt.late) Alert(kind: 'warning', title: '${dayClock(st.when.at!)} には間に合いません', text: 'いま出ると ${dayClock(now.add(tt.end.difference(tt.start)))} に着きます。'),
      // はじめから夜の運転なら、本人が分かっているので言わない
      if (from != null && d.darkMin >= 10 && from.difference(tt.start) > const Duration(minutes: 1) && d.sunset.isAfter(tt.start))
        Alert(
          kind: 'info',
          title: '日の入り（${clock(d.sunset)}）のあとに ${d.darkMin} 分走ります',
          text: canMove
              ? '${hoursText(d.earlierMin!)}早く出ると、明るいうちに着きます。'
              : st.geoVias.any((v) => v.stayMin > 0)
              ? '寄る所にいる時間を短くすると、夜の運転を減らせます。'
              : null,
        ),
    ];
  }

  List<Widget> _order(Km1Colors c, NaviStore n) {
    final o = st.order, r = o?.reply;
    if (o == null) return const [];
    if (o.text != null) return [Semantics(liveRegion: true, child: Text(o.text!, style: Km1Text.body1.copyWith(color: c.ink))), const SizedBox(height: Km1Space.sm), const LinearProgressIndicator()];
    return [
      const SizedBox(height: Km1Space.md),
      if (r == null)
        const Alert(kind: 'warning', title: '順番を比べられませんでした', text: '寄る所のどれかに、この車で行ける道がない可能性があります。')
      else if (r.keeps)
        Alert(kind: 'info', title: 'いまの順番のままがおすすめです', text: '時間と運転の負担で、${r.count} 通りの回り方を比べました。')
      else ...[
        Alert(kind: 'info', title: '${r.best.order.map((i) => st.geoVias[i - 1].name).join(' → ')} の順がおすすめです', text: 'いまの順番と比べて ${tradeoff(r.best, r.current)}（${r.count} 通りを比較）'),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: FilledButton(onPressed: n.useOrder, child: const Text('この順番にする')),
        ),
      ],
    ];
  }
}

/// いつ走るか（いま・出る時刻・着く時刻）と、その日時
/// 計画のリンクをコピーする。コピーできない端末では、リンクをそのまま出す
class _ShareButton extends StatefulWidget {
  const _ShareButton(this.link);
  final String Function() link;
  @override
  State<_ShareButton> createState() => _ShareButtonState();
}

class _ShareButtonState extends State<_ShareButton> {
  String? shown;
  Future<void> _copy() async {
    final link = widget.link();
    String? left;
    try {
      await Clipboard.setData(ClipboardData(text: link));
    } catch (_) {
      left = link;
    }
    if (!mounted) return;
    setState(() => shown = left);
    if (left == null) say(context, '計画のリンクをコピーしました。');
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      TextButton.icon(onPressed: _copy, icon: const Km1BIcon(Km1BIconName.link, size: Km1Size.iconSm), label: const Text('計画のリンクをコピー')),
      if (shown != null) ...[const Hint('コピーできませんでした。次のリンクを選んで写してください。'), SelectableText(shown!)],
    ],
  );
}

class _WhenField extends ConsumerStatefulWidget {
  const _WhenField({required this.st});
  final NaviState st;
  @override
  ConsumerState<_WhenField> createState() => _WhenFieldState();
}

class _WhenFieldState extends ConsumerState<_WhenField> {
  late final _time = TextEditingController(text: _text(widget.st.when.at));
  String? err;
  static String _text(DateTime? t) => t == null ? '' : clock(t);
  @override
  void dispose() {
    _time.dispose();
    super.dispose();
  }

  void _set(String kind, DateTime at) => ref.read(naviProvider.notifier).setWhen(PlanWhen(kind, at));

  void _enter(String s) {
    final w = ref.read(naviProvider)!.when, m = RegExp(r'^(\d{1,2})[:：](\d{2})$').firstMatch(s.trim()), t = w.at;
    final ok = m != null && int.parse(m[1]!) < 24 && int.parse(m[2]!) < 60;
    setState(() => err = ok ? null : '「7:30」の形で入力してください。');
    if (!ok || t == null) return;
    final next = DateTime(t.year, t.month, t.day, int.parse(m[1]!), int.parse(m[2]!));
    if (next != t) _set(w.kind, next);
  }

  @override
  Widget build(BuildContext context) {
    final w = widget.st.when, at = w.at, today = DateUtils.dateOnly(DateTime.now());
    final day = at == null ? today : DateUtils.dateOnly(at);
    final days = {for (var i = 0; i < 30; i++) DateUtils.addDaysToDate(today, i), day}.toList()..sort();
    String name(DateTime d) => '${d.month}/${d.day}（${'月火水木金土日'[d.weekday - 1]}）${d == today ? ' きょう' : ''}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Labeled(
          'いつ',
          DropdownButtonFormField<String>(
            key: ValueKey('when-${w.kind}'),
            icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
            initialValue: w.kind,
            isExpanded: true,
            items: const [DropdownMenuItem(value: 'now', child: Text('いま出る')), DropdownMenuItem(value: 'depart', child: Text('出る時刻を決める')), DropdownMenuItem(value: 'arrive', child: Text('着く時刻を決める'))],
            onChanged: (k) {
              if (k == null || k == w.kind) return;
              if (k == 'now') return ref.read(naviProvider.notifier).setWhen(const PlanWhen.now());
              final t = at ?? () {
                final x = DateTime.now().add(const Duration(minutes: 39)); // 30 分あとから、次の 10 分の区切り
                return DateTime(x.year, x.month, x.day, x.hour, x.minute ~/ 10 * 10);
              }();
              _time.text = _text(t);
              _set(k, t);
            },
          ),
        ),
        if (at != null) ...[
          const SizedBox(height: Km1Space.md),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                flex: 3,
                child: Labeled(
                  w.kind == 'depart' ? '出る日' : '着く日',
                  DropdownButtonFormField<DateTime>(
                    key: ValueKey('day-$day'),
                    icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
                    initialValue: day,
                    isExpanded: true,
                    items: [for (final d in days) DropdownMenuItem(value: d, child: Text(name(d), overflow: TextOverflow.ellipsis))],
                    onChanged: (d) => d == null ? null : _set(w.kind, DateTime(d.year, d.month, d.day, at.hour, at.minute)),
                  ),
                ),
              ),
              const SizedBox(width: Km1Space.md),
              Expanded(
                flex: 2,
                child: Labeled(
                  '時刻',
                  Focus(
                    onFocusChange: (on) => on ? null : _enter(_time.text),
                    child: TextField(controller: _time, keyboardType: TextInputType.datetime, decoration: InputDecoration(errorText: err, errorMaxLines: 2), onSubmitted: _enter),
                  ),
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}
