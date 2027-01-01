// 道路の詳しい情報の表示（DEC-031）。地図で道路を押したときのシート・経路の区間の一覧・案内中の「いまの道路」
import 'package:flutter/material.dart';

import '../engine/core.dart';
import '../km1/km1_icons_b.dart';
import '../km1/km1_theme.dart';
import '../km1/km1_widgets.dart';
import '../roadinfo.dart';

/// 地図で目立たせる区間（押した道路・選んだ区間）。地図はこれを見て描き直す
final pickedRoad = ValueNotifier<Set<String>>(const {});

Km1BadgeAppearance toneBadge(String? tone) => switch (tone) {
  'danger' => Km1BadgeAppearance.danger,
  'warning' => Km1BadgeAppearance.warning,
  'success' => Km1BadgeAppearance.success,
  _ => Km1BadgeAppearance.neutral,
};
Km1BadgeAppearance levelBadge(int level, {bool blocked = false}) => blocked || level >= 3 ? Km1BadgeAppearance.danger : level == 2 ? Km1BadgeAppearance.warning : Km1BadgeAppearance.success;

/// 路線番号の札（一般道は青、高速は緑。案内標識の色）
class RouteRefTag extends StatelessWidget {
  const RouteRefTag(this.text, {super.key, this.expressway = false});
  final String text;
  final bool expressway;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: Km1Space.xs),
    decoration: BoxDecoration(color: expressway ? const Color(0xFF107C10) : const Color(0xFF0F548C), borderRadius: BorderRadius.circular(Km1Radius.sm)),
    child: Text(text, style: Km1Text.caption1.copyWith(fontWeight: FontWeight.w600, color: const Color(0xFFFFFFFF))),
  );
}

/// 1 本の道路の情報
class RoadInfoView extends StatelessWidget {
  const RoadInfoView({super.key, required this.info, this.compact = false});
  final RoadInfo info;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final mine = info.classes.firstWhere((x) => x.mine);
    final rows = info.rows.where((r) => !compact || r.key != 'length').toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Wrap(
          spacing: Km1Space.xs,
          runSpacing: Km1Space.xxs,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(info.title, style: Km1Text.subtitle2.copyWith(color: c.ink)),
            if (info.ref != null) RouteRefTag(info.ref!, expressway: info.roadClass == 'expressway'),
          ],
        ),
        const SizedBox(height: Km1Space.xxs),
        Wrap(
          spacing: Km1Space.xs,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text('${info.title == info.classLabel ? '' : '${info.classLabel}　'}この車（${mine.label.replaceAll(RegExp(r'（.*）'), '')}）：', style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
            Km1Badge(info.levelText, appearance: levelBadge(info.level, blocked: mine.hardBlocked)),
          ],
        ),
        const SizedBox(height: Km1Space.sm),
        for (final r in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: Km1Space.xxs),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(width: 96, child: Text(r.label, style: Km1Text.caption1.copyWith(color: c.inkSecondary))),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        r.value,
                        style: (r.tone == 'warning' || r.tone == 'danger' ? Km1Text.body1Strong : Km1Text.body1).copyWith(
                          color: r.tone == 'danger' ? c.dangerInk : r.tone == 'warning' ? c.warningInk : c.ink,
                        ),
                      ),
                      if (r.note != null && r.note!.isNotEmpty) Text(r.note!, style: Km1Text.caption1.copyWith(fontSize: 11, height: 16 / 11, color: c.inkTertiary)),
                    ],
                  ),
                ),
              ],
            ),
          ),
        if (!compact)
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            trailing: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
            title: Text('車の大きさごとの通りやすさ', style: Km1Text.body1Strong.copyWith(color: c.ink)),
            children: [
              for (final x in info.classes)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: Km1Space.xxs),
                  child: Row(
                    children: [
                      Expanded(child: Text('${x.label}${x.mine ? '（この車）' : ''}', style: (x.mine ? Km1Text.caption1.copyWith(fontWeight: FontWeight.w600) : Km1Text.caption1).copyWith(color: c.ink))),
                      Km1Badge(x.text, appearance: levelBadge(x.level, blocked: x.hardBlocked)),
                    ],
                  ),
                ),
            ],
          ),
        for (final t in info.notes) Padding(padding: const EdgeInsets.only(top: Km1Space.xxs), child: Text(t, style: Km1Text.caption1.copyWith(color: c.inkSecondary))),
      ],
    );
  }
}

/// 道路の情報をシートで出す（地図で道路を押したとき）
/// link が null なら道路のない所で、actions（その場所でできること）だけを出す
Future<void> showRoadSheet(BuildContext context, J? link, Vehicle v, J params, {String? dir, List<Widget> Function(BuildContext)? actions}) {
  pickedRoad.value = {if (link != null) link['id'] as String};
  final info = link == null ? null : roadInfo(link, v, params, dir: dir);
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) => SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(ctx).height * 0.7),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(Km1Space.lg, 0, Km1Space.lg, Km1Space.lg),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              if (actions != null) ...[
                Text('この場所を', style: Km1Text.body1Strong.copyWith(color: ctx.km1.ink)),
                const SizedBox(height: Km1Space.sm),
                Wrap(spacing: Km1Space.sm, runSpacing: Km1Space.sm, children: actions(ctx)),
                const SizedBox(height: Km1Space.lg),
              ],
              if (info != null) Semantics(container: true, label: '道路の情報', child: RoadInfoView(info: info)),
            ],
          ),
        ),
      ),
    ),
  ).whenComplete(() => pickedRoad.value = const {});
}

String _dist(double m) => m >= 1000 ? '${(m / 1000).toStringAsFixed(1)} km' : '${(m / 10).round() * 10} m';

/// 経路の区間の 1 行
class RoadSectionTile extends StatelessWidget {
  const RoadSectionTile({super.key, required this.sec, this.along, this.onTap});
  final RoadSection sec;
  final double? along; // 案内中の位置（なければ出発からの距離を出す）
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final a = along;
    final cur = a != null && a >= sec.at0 && a < sec.at1;
    final done = a != null && a >= sec.at1;
    final where = a == null ? '${_dist(sec.at0)}〜' : done ? '通過' : cur ? '走行中' : '${_dist(sec.at0 - a)} 先';
    return Semantics(
      button: onTap != null,
      selected: cur,
      child: InkWell(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: Km1Space.sm, horizontal: Km1Space.xs),
          decoration: BoxDecoration(
            color: cur ? c.brandTint : null,
            border: Border(bottom: BorderSide(color: c.strokeSubtle), left: BorderSide(color: cur ? c.brand : const Color(0x00000000), width: 3)),
          ),
          child: Opacity(
            opacity: done ? 0.6 : 1,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Wrap(
                        spacing: Km1Space.xs,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(sec.title, style: Km1Text.body1Strong.copyWith(color: c.ink)),
                          if (sec.ref != null) RouteRefTag(sec.ref!, expressway: sec.roadClass == 'expressway'),
                        ],
                      ),
                    ),
                    Text(_dist(sec.lengthM), style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                  ],
                ),
                Row(
                  children: [
                    Expanded(child: Text('${sec.classLabel}・${sec.facts.join('・')}', style: Km1Text.caption1.copyWith(color: c.inkSecondary))),
                    Text(where, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                  ],
                ),
                if (sec.cautions.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: Km1Space.xxs),
                    child: Wrap(spacing: Km1Space.xxs, runSpacing: Km1Space.xxs, children: [for (final x in sec.cautions) Km1Badge(x.text, appearance: toneBadge(x.tone))]),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
