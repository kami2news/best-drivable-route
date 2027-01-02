// 画面の右（狭い画面では下）のパネル：目的地を探す → ルートの条件と候補 → 案内中 → 到着
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../engine/core.dart';
import '../engine/router.dart';
import '../engine/scoring.dart';
import '../guide/controller.dart';
import '../guide/share.dart';
import '../guide/plan.dart';
import '../km1/km1_icons_b.dart';
import '../km1/km1_theme.dart';
import '../km1/km1_widgets.dart';
import '../region/regions.dart';
import '../region/search.dart';
import '../region/source.dart';
import '../roadinfo.dart';
import '../state.dart';
import 'plan_view.dart';
import 'road_info_view.dart';

String fmtKm(double m) => (m / 1000).toStringAsFixed(1);
String fmtDist(double m) => m >= 1000 ? '${fmtKm(m)} km' : '${(m / 10).round() * 10} m';
String clock(DateTime t) => '${t.hour}:${t.minute.toString().padLeft(2, '0')}';
String dayClock(DateTime t) => '${DateUtils.isSameDay(t, DateTime.now()) ? '' : '${t.month}/${t.day} '}${clock(t)}';
String yen(double y) => y.round().toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');

/// パネルの形：上に題名、中身はスクロール、下に操作の帯
class PanelFrame extends StatelessWidget {
  const PanelFrame({super.key, required this.title, this.lead, required this.body, required this.foot});
  final String title;
  final String? lead;
  final List<Widget> body;
  final List<Widget> foot;
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.fromLTRB(Km1Space.lg, Km1Space.lg, Km1Space.lg, Km1Space.xxl),
            children: [
              Semantics(
                header: true,
                child: Text(title, style: Km1Text.title.copyWith(color: c.ink)),
              ),
              if (lead != null)
                Padding(
                  padding: const EdgeInsets.only(top: Km1Space.xs),
                  child: Text(lead!, style: Km1Text.body1Para.copyWith(color: c.inkSecondary)),
                ),
              const SizedBox(height: Km1Space.xl),
              ...body,
            ],
          ),
        ),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: Km1Space.lg, vertical: Km1Space.sm),
          decoration: BoxDecoration(
            color: c.surface,
            border: Border(top: BorderSide(color: c.stroke)),
          ),
          child: SafeArea(
            top: false,
            child: Wrap(spacing: Km1Space.sm, runSpacing: Km1Space.sm, alignment: WrapAlignment.end, crossAxisAlignment: WrapCrossAlignment.center, children: foot),
          ),
        ),
      ],
    );
  }
}

class Section extends StatelessWidget {
  const Section(this.title, this.children, {super.key, this.actions = const []});
  final String title;
  final List<Widget> children;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Padding(
      padding: const EdgeInsets.only(bottom: Km1Space.xxl),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.only(bottom: Km1Space.smNudge),
            decoration: BoxDecoration(
              border: Border(
                bottom: BorderSide(color: c.ink, width: Km1Size.strokeThick),
              ),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(title, style: Km1Text.subtitle2.copyWith(color: c.ink)),
                  ),
                ),
                ...actions,
              ],
            ),
          ),
          const SizedBox(height: Km1Space.sm),
          ...children,
        ],
      ),
    );
  }
}

class Hint extends StatelessWidget {
  const Hint(this.text, {super.key, this.color});
  final String text;
  final Color? color;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: Km1Space.xs),
    child: Text(text, style: Km1Text.caption1.copyWith(color: color ?? context.km1.inkSecondary)),
  );
}

class Alert extends StatelessWidget {
  const Alert({super.key, required this.kind, required this.title, this.text});
  final String kind; // warning / danger / info
  final String title;
  final String? text;
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final (ink, tint, icon, word) = switch (kind) {
      'danger' => (c.dangerInk, c.dangerTint, Km1BIconName.statusError, 'エラー：'),
      'warning' => (c.warningInk, c.warningTint, Km1BIconName.statusWarning, '注意：'),
      _ => (c.infoInk, c.infoTint, Km1BIconName.statusInfo, '情報：'),
    };
    return Semantics(
      liveRegion: kind != 'info',
      child: Container(
        margin: const EdgeInsets.only(bottom: Km1Space.lg),
        padding: const EdgeInsets.all(Km1Space.md),
        decoration: BoxDecoration(
          color: tint,
          borderRadius: BorderRadius.circular(Km1Radius.lg),
          border: Border(
            left: BorderSide(color: ink, width: Km1Size.strokeAccent),
          ),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Km1BIcon(icon, color: ink),
            const SizedBox(width: Km1Space.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text.rich(
                    TextSpan(
                      children: [
                        TextSpan(
                          text: word,
                          style: TextStyle(color: ink),
                        ),
                        TextSpan(text: title),
                      ],
                    ),
                    style: Km1Text.body1Strong.copyWith(color: c.ink),
                  ),
                  if (text != null)
                    Padding(
                      padding: const EdgeInsets.only(top: Km1Space.xs),
                      child: Text(text!, style: Km1Text.body1Para.copyWith(color: c.ink)),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// ラベルは欄の上（KM1）。InputDecoration の labelText は使わない
class Labeled extends StatelessWidget {
  const Labeled(this.label, this.child, {super.key});
  final String label;
  final Widget child;
  @override
  Widget build(BuildContext context) => Semantics(
    label: label,
    container: true,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: Km1Text.body1Strong.copyWith(color: context.km1.ink)),
        const SizedBox(height: Km1Space.xs),
        child,
      ],
    ),
  );
}

void say(BuildContext context, String text) {
  final m = ScaffoldMessenger.of(context);
  m.hideCurrentSnackBar();
  m.showSnackBar(SnackBar(content: Text(text)));
}

// ---------------------------------------------------------------------------
// 目的地を探す
// ---------------------------------------------------------------------------

class SearchPanel extends ConsumerStatefulWidget {
  const SearchPanel({super.key, required this.st});
  final NaviState st;
  @override
  ConsumerState<SearchPanel> createState() => _SearchPanelState();
}

class _SearchPanelState extends ConsumerState<SearchPanel> {
  String q = '';

  // 都市圏で場所を探すときの状態
  String region = 'shutoken';
  String? metroError;
  bool searching = false;
  List<GeoPlace>? found;
  String? chosen;
  int _seq = 0;

  Future<void> _find() async {
    if (q.isEmpty) return;
    final seq = ++_seq, r = widget.st.b.regions.all.firstWhere((x) => x.id == region);
    setState(() {
      searching = true;
      chosen = null;
      metroError = null;
    });
    List<GeoPlace>? hits;
    String? error;
    final plan = planTextIn(q), pasted = plan == null ? parsePlace(q) : null, at = pasted?.place;
    try {
      if (plan != null) {
        error = await ref.read(naviProvider.notifier).openPlan(plan);
        if (error == null && mounted) chosen = '計画を開きました。出発地を選んでください。';
      } else if (at != null) {
        // ほかの地図で見つけた場所（共有のリンク・座標）
        if (widget.st.b.regions.at(at).isEmpty) {
          error = 'この場所は、使える範囲の外です。';
        } else {
          hits = [at];
        }
      } else if (pasted != null && pasted.query.isEmpty) {
        error = 'この短いリンクからは場所を読めません。店の名前か住所、または座標（35.46,139.62 の形）を貼ってください。';
      } else {
        hits = await ref.read(regionServiceProvider).search(r, pasted?.query ?? q);
      }
    } catch (e) {
      error = e is RegionException ? e.message : '検索できませんでした。もう一度お試しください。';
    }
    if (!mounted || seq != _seq) return;
    setState(() {
      searching = false;
      found = hits;
      metroError = error;
    });
  }

  List<Widget> _metroSearch(NaviStore n, String pick) => [
    Labeled(
      '探す都市圏',
      DropdownButtonFormField<String>(
        icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
        initialValue: region,
        isExpanded: true,
        items: [
          for (final Region r in widget.st.b.regions.all)
            if (r.ready) DropdownMenuItem(value: r.id, child: Text('${r.name}（${r.area}）', overflow: TextOverflow.ellipsis)),
        ],
        onChanged: (v) => setState(() {
          region = v ?? region;
          found = null;
        }),
      ),
    ),
    const SizedBox(height: Km1Space.md),
    Labeled(
      '駅・施設・住所',
      TextField(
        textInputAction: TextInputAction.search,
        decoration: const InputDecoration(helperText: '例：札幌駅、大阪城、海老名SA、船橋市湊町。都市圏ごとに探せます。ほかの地図のリンクや座標、計画のリンクも貼れます。', helperMaxLines: 3),
        onChanged: (s) => q = s.trim(),
        onSubmitted: (_) => _find(),
      ),
    ),
    const SizedBox(height: Km1Space.sm),
    Align(
      alignment: AlignmentDirectional.centerStart,
      child: OutlinedButton.icon(
        onPressed: searching ? null : _find,
        icon: const Km1BIcon(Km1BIconName.search, size: Km1Size.iconSm),
        label: Text(searching ? '探しています' : '探す'),
      ),
    ),
    const SizedBox(height: Km1Space.sm),
    if (metroError != null) Alert(kind: 'danger', title: metroError!),
    if (chosen != null) Semantics(liveRegion: true, child: Hint(chosen!)),
    if (found != null && found!.isEmpty) const Hint('該当する場所がありません。別の言葉で探すか、都市圏を変えてください。'),
    for (final p in found ?? const <GeoPlace>[])
      Km1ListItem(
        leading: const Km1BIcon(Km1BIconName.location),
        title: p.name,
        description: p.sub,
        selectable: false,
        onTap: () {
          n.setGeo(p);
          // 下のお知らせは「目的地に決定」に重なるので、ここに出す
          setState(() {
            found = null;
            chosen = pick == 'via' ? '${p.name}に寄ります。' : '${p.name}を${pick == 'origin' ? '出発地' : '目的地'}にしました。';
          });
        },
      ),
  ];

  @override
  Widget build(BuildContext context) {
    final st = widget.st;
    final n = ref.read(naviProvider.notifier);
    final c = context.km1;
    final metro = st.def.metro;
    final canGo = metro ? st.geoFrom != null && st.geoTo != null : st.origin != null && st.dest != null;
    final list = st.places.where((p) => p.id != st.origin && (q.isEmpty || p.name.contains(q) || p.kind.contains(q))).toList();
    Widget place(String kind, String? id, {bool active = false, VoidCallback? onTap, String? name, List<Widget> actions = const []}) => InkWell(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(Km1Space.md),
        margin: const EdgeInsets.only(bottom: Km1Space.sm),
        decoration: BoxDecoration(
          border: Border.all(color: active ? c.brandStroke : c.stroke, width: active ? 2 : 1),
          borderRadius: BorderRadius.circular(Km1Radius.md),
          color: active ? c.brandTint : null,
        ),
        child: Row(
          children: [
            const Km1BIcon(Km1BIconName.location),
            const SizedBox(width: Km1Space.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(kind, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                  Text(name ?? (id == null ? 'まだ選んでいません' : st.nodeName(id)), style: Km1Text.body1Strong.copyWith(color: name == null && id == null ? c.inkSecondary : c.ink)),
                ],
              ),
            ),
            ...actions,
            if (active) Km1Badge(metro ? '選んでいる側' : '地図で選ぶ', appearance: Km1BadgeAppearance.subtle),
          ],
        ),
      ),
    );
    final results = q.isEmpty && st.def.pickOnMap
        ? const <Widget>[]
        : list.isEmpty
        ? [Hint(st.def.pickOnMap ? '該当する施設がありません。別の言葉で探すか、地図で選んでください。' : '該当する施設がありません。別の言葉で探してください。')]
        : [
            for (final p in list.take(8))
              Km1ListItem(
                leading: Km1BIcon(st.dest == p.id ? Km1BIconName.check : Km1BIconName.location),
                title: p.name,
                description: p.sub,
                selectable: false,
                onTap: () => n.setDest(p.id),
                metaWidget: st.dest == p.id ? const Km1Badge('目的地', appearance: Km1BadgeAppearance.brand) : null,
              ),
          ];
    return PanelFrame(
      title: st.def.pickOnMap || metro ? '出発地と目的地を選ぶ' : '目的地を探す',
      lead: '目的地を決めると、案内を始める前にルートの条件と候補を確認する画面に進みます。',
      body: [
        Section('エリア', [
          Labeled(
            '道路データ',
            DropdownButtonFormField<String>(
              icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
              initialValue: st.area,

              items: [
                for (final a in areaDefs.values)
                  DropdownMenuItem(
                    value: a.id,
                    child: Text(a.label, overflow: TextOverflow.ellipsis),
                  ),
              ],
              onChanged: (v) {
                if (v != null) n.setArea(v);
              },
              isExpanded: true,
            ),
          ),
        ]),
        if (metro) ...[
          Section('出発地と目的地', [
            place('出発地', null, name: st.geoFrom?.name, active: st.pick == 'origin', onTap: () => n.setPick('origin')),
            for (final (i, v) in st.geoVias.indexed)
              place(
                '寄る所 ${i + 1}',
                null,
                name: v.name,
                actions: [
                  if (i > 0) IconButton(tooltip: '寄る所 ${i + 1} を前へ', onPressed: () => n.geoViaUp(i), icon: const Km1BIcon(Km1BIconName.arrowUp)),
                  IconButton(tooltip: '寄る所 ${i + 1} を外す', onPressed: () => n.removeGeoVia(i), icon: const Km1BIcon(Km1BIconName.dismiss)),
                ],
              ),
            if (st.pick == 'via') place('足す寄る所', null, active: true),
            place('目的地', null, name: st.geoTo?.name, active: st.pick == 'dest', onTap: () => n.setPick('dest')),
            if (st.pick != 'via' && st.geoVias.length < maxVias)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: OutlinedButton.icon(
                  onPressed: () => n.setPick('via'),
                  icon: const Km1BIcon(Km1BIconName.add, size: Km1Size.iconSm),
                  label: const Text('寄る所を足す'),
                ),
              ),
            const SizedBox(height: Km1Space.sm),
            const Hint('「選んでいる側」の付いたほうを、下の検索で決めます。違う都市圏どうしも選べます（間は高速道路を通ります）。地図を押して選ぶこともできます（関東の外では、経路を出したあと）。'),
          ]),
          Section('場所を探す', _metroSearch(n, st.pick)),
        ] else if (st.def.pickOnMap)
          Section('地図で選ぶ', [
            place('出発地', st.origin, active: st.pick == 'origin', onTap: () => n.setPick('origin')),
            place('目的地', st.dest, active: st.pick == 'dest', onTap: () => n.setPick('dest')),
            const Hint('「地図で選ぶ」の付いた側を、地図を押して決めます。押した場所にいちばん近い交差点を選びます。'),
          ])
        else
          Section('出発地', [place('現在地', st.origin)]),
        if (!metro) Section(st.def.pickOnMap ? '施設名で目的地を探す' : '目的地', [
          Labeled(
            '施設名',
            TextField(
              decoration: InputDecoration(
                helperText: st.def.pickOnMap ? 'コンビニ・駅・役所・スーパーなど（OpenStreetMap の登録分）。いちばん近い交差点を目的地にします。' : 'サンプル市の施設だけを検索できます。例：モール',
                helperMaxLines: 3,
                prefixIcon: const Padding(
                  padding: EdgeInsets.all(Km1Space.mdNudge),
                  child: Km1BIcon(Km1BIconName.search, size: Km1Size.iconSm),
                ),
              ),
              onChanged: (s) => setState(() => q = s.trim()),
            ),
          ),
          const SizedBox(height: Km1Space.sm),
          ...results,
        ]),
        if (!st.def.pickOnMap && !metro)
          Section('経由地（任意、$maxVias か所まで）', [
            for (var i = 0; i < st.vias.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: Km1Space.sm),
                child: Row(
                  children: [
                    Expanded(
                      child: Labeled(
                        '経由地 ${i + 1}',
                        DropdownButtonFormField<String?>(
                          icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
                          initialValue: st.vias[i],
                          isExpanded: true,

                          items: [
                            const DropdownMenuItem(value: null, child: Text('選んでください')),
                            for (final p in st.places.where((p) => p.id != st.origin && p.id != st.dest && (p.id == st.vias[i] || !st.vias.contains(p.id))))
                              DropdownMenuItem(value: p.id, child: Text(p.name)),
                          ],
                          onChanged: (v) => n.setVia(i, v),
                        ),
                      ),
                    ),
                    if (i > 0) IconButton(tooltip: '経由地 ${i + 1} を前へ', onPressed: () => n.viaUp(i), icon: const Km1BIcon(Km1BIconName.arrowUp)),
                    IconButton(tooltip: '経由地 ${i + 1} を外す', onPressed: () => n.removeVia(i), icon: const Km1BIcon(Km1BIconName.dismiss)),
                  ],
                ),
              ),
            if (st.vias.length < maxVias)
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: OutlinedButton.icon(
                  onPressed: n.addVia,
                  icon: const Km1BIcon(Km1BIconName.add, size: Km1Size.iconSm),
                  label: const Text('経由地を追加'),
                ),
              )
            else
              const Hint('経由地は $maxVias か所までです。'),
          ]),
        if (st.def.pickOnMap) SwitchListTile(contentPadding: EdgeInsets.zero, value: st.showNarrow, onChanged: n.setShowNarrow, title: const Text('地図に狭い道（狭路レベル）を色で出す')),
      ],
      foot: [
        if (!canGo) Text(metro ? '出発地と目的地を選ぶと決定できます。' : st.def.pickOnMap ? '地図で出発地と目的地を選ぶと決定できます。' : '目的地を選ぶと決定できます。', style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
        FilledButton.icon(
          onPressed: () => canGo ? n.decide() : say(context, metro ? '出発地と目的地を選んでください。' : st.def.pickOnMap ? '地図で出発地と目的地を選んでください。' : '目的地を選んでください。'),
          icon: Km1BIcon(Km1BIconName.flag, size: Km1Size.iconSm, color: c.onBrand),
          label: const Text('目的地に決定'),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// ルートの条件と候補
// ---------------------------------------------------------------------------

class ComparePanel extends ConsumerStatefulWidget {
  const ComparePanel({super.key, required this.st});
  final NaviState st;
  @override
  ConsumerState<ComparePanel> createState() => _ComparePanelState();
}

class _ComparePanelState extends ConsumerState<ComparePanel> {
  bool editing = false;

  @override
  Widget build(BuildContext context) {
    final st = widget.st;
    final n = ref.read(naviProvider.notifier);
    final c = context.km1;
    final r = st.result;
    final stale = st.stale;
    final busy = st.loading != null;
    final canStart = !busy && !stale && r?.ok == true && !editing;
    final why = editing
        ? '車両の編集を保存するかキャンセルしてから案内を始められます。'
        : busy
        ? '経路を計算しています。終わると案内を始められます。'
        : stale
        ? '条件を変えたため、再計算してから案内を始められます。'
        : r?.ok != true
        ? '経路がないため、案内を始められません。'
        : '';
    final params = st.b.params;
    final maxLoad = st.candidates.isEmpty ? 1.0 : st.candidates.map((x) => x.r.load).reduce((a, b) => a > b ? a : b);
    return PanelFrame(
      title: 'ルートの条件と候補',
      lead: st.def.metro ? [st.geoFrom, ...st.geoVias, st.geoTo].map((p) => p?.name ?? '').join(' → ') : st.stops.map(st.nodeName).join(' → '),
      body: [
        if (busy)
          Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.only(bottom: Km1Space.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(st.loading!, style: Km1Text.body1Strong.copyWith(color: c.ink)),
                  const SizedBox(height: Km1Space.sm),
                  const LinearProgressIndicator(),
                ],
              ),
            ),
          ),
        if (st.error != null) Alert(kind: 'danger', title: st.error!),
        VehicleSection(st: st, editing: editing, onEditing: (v) => setState(() => editing = v)),
        Section('道路の条件', [
          _select(context, '有料道路', st.options.tollPolicy, {
            for (final e in (params['toll'] as J).entries) e.key: (e.value as J)['label'] as String,
          }, (v) => n.setOptions(st.options.copyWith(tollPolicy: v))),
          const SizedBox(height: Km1Space.md),
          _select(context, '狭い道路', st.options.narrowPolicy, {
            for (final e in ((params['narrow'] as J)['policy'] as J).entries) e.key: (e.value as J)['label'] as String,
          }, (v) => n.setOptions(st.options.copyWith(narrowPolicy: v))),
          const SizedBox(height: Km1Space.md),
          if (!st.def.metro) _DepartField(st: st),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: st.options.useExpressway,
            onChanged: (v) => n.setOptions(st.options.copyWith(useExpressway: v)),
            title: const Text('高速道路を使う'),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: st.options.hasEtc,
            onChanged: (v) => n.setOptions(st.options.copyWith(hasEtc: v)),
            title: const Text('ETC 車載器あり'),
          ),
          SwitchListTile(contentPadding: EdgeInsets.zero, value: st.showNarrow, onChanged: n.setShowNarrow, title: const Text('地図に狭い道（狭路レベル）を色で出す')),
        ]),
        if (!stale && st.trip != null) ...[
          if (st.trip!.closed case final x?)
            Alert(kind: 'warning', title: '${x.name}は${x.label.contains('通行止め') ? '通行止め' : '冬期閉鎖中'}です', text: '${x.label.replaceAll(' 冬期閉鎖', '')}の予定です（${!x.estimated ? '県の発表' : x.label.contains('通行止め') ? '発表の期限を過ぎています' : '前の冬の日付から推定'}）。閉鎖区間の手前までの経路を出しています。')
          else if (st.trip!.between.isNotEmpty)
            Alert(kind: 'info', title: '${st.trip!.between.any((x) => x.label.contains('通行止め')) ? '閉まっている' : '冬期閉鎖の'}道を避けています', text: st.trip!.between.take(3).map((x) => '${x.name} ${x.label.replaceAll(' 冬期閉鎖', '')}').join('、')),
          for (final (side, m) in [('出発地', st.trip!.snapFromM), for (final (i, m) in st.trip!.snapViasM.indexed) (st.geoVias[i].name, m), ('目的地', st.trip!.snapToM)])
            if (m > 300) Alert(kind: 'info', title: '$sideは、車で行き来できる道から約 ${fmtDist(m)} 離れています', text: 'いちばん近い道の上の交差点で計算しています。'),
        ],
        if (stale && !busy && r != null) const Alert(kind: 'warning', title: '条件が変わりました。', text: '再計算すると、候補と所要時間に反映されます。案内は再計算のあとに始められます。'),
        if (r != null && !r.ok) Alert(kind: 'danger', title: r.message),
        if (st.def.metro) PlanSection(st: st),
        if (r != null && r.ok)
          Section('候補の比較', [
            for (final cand in r.candidates)
              Padding(
                padding: const EdgeInsets.only(bottom: Km1Space.md),
                child: CandCard(cand: cand, st: st, selected: st.selected == cand.id, stale: stale, maxLoad: maxLoad, onTap: () => n.select(cand.id)),
              ),
          ]),
        if (r != null && r.ok && !stale && st.selectedRoute != null)
          () {
            final secs = routeSections(st.selectedRoute!.r.arcs, st.vehicle, params);
            final warn = secs.where((x) => x.cautions.any((k) => k.tone != 'info')).length;
            return ExpansionTile(
              tilePadding: EdgeInsets.zero,
              trailing: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
              title: Text('通る道路（${secs.length} 区間${warn > 0 ? '・注意 $warn' : ''}）', style: Km1Text.body1Strong.copyWith(color: c.ink)),
              onExpansionChanged: (open) {
                if (!open) pickedRoad.value = const {};
              },
              children: [
                const Hint('区間を押すと地図で示します。道幅・車線・最高速度・坂は、分かっているものだけ出しています。'),
                for (final x in secs) RoadSectionTile(sec: x, onTap: () => pickedRoad.value = {...x.linkIds}),
              ],
            );
          }(),
        if (r != null && r.blocked.isNotEmpty)
          ExpansionTile(
            tilePadding: EdgeInsets.zero,
            trailing: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
            title: Text('条件で除外した区間（${r.blocked.length}）', style: Km1Text.body1Strong.copyWith(color: c.ink)),
            children: [
              for (final b in r.blocked.take(60))
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: Km1Space.xxs),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Text(b.text, style: Km1Text.caption1.copyWith(color: c.ink)),
                      ),
                      const SizedBox(width: Km1Space.sm),
                      Km1Badge(const {'legal': '規制', 'physical': '物理的な制限・狭路', 'preference': '設定による回避', 'closure': '通行止め'}[b.kind] ?? b.kind, appearance: Km1BadgeAppearance.neutral),
                    ],
                  ),
                ),
              if (r.blocked.length > 60) Hint('ほか ${r.blocked.length - 60} 件'),
            ],
          ),
        Hint('判定に使った車両: ${describeVehicle(st.vehicle)}。運転負荷の係数は${params['version'] == 'v3' ? '提案値 v3（未承認）' : '提案値（未承認）'}です。'),
      ],
      foot: [
        OutlinedButton.icon(
          onPressed: n.back,
          icon: const Km1BIcon(Km1BIconName.arrowLeft, size: Km1Size.iconSm),
          label: const Text('戻る'),
        ),
        OutlinedButton.icon(
          onPressed: () => editing ? say(context, '車両の編集を保存するかキャンセルしてから再計算できます。') : n.recalc(),
          icon: const Km1BIcon(Km1BIconName.refresh, size: Km1Size.iconSm),
          label: const Text('再計算'),
        ),
        FilledButton.icon(
          onPressed: () => canStart ? _begin() : say(context, why),
          icon: Km1BIcon(Km1BIconName.play, size: Km1Size.iconSm, color: c.onBrand),
          label: const Text('案内開始'),
        ),
      ],
    );
  }

  void _begin() {
    ref.read(naviProvider.notifier).start();
    if (ref.read(naviProvider)!.def.metro) ref.read(driveProvider.notifier).begin(); // 都市圏は GPS と音声で案内する
  }

  Widget _select(BuildContext context, String label, String value, Map<String, String> choices, ValueChanged<String> onChanged) => Labeled(
    label,
    DropdownButtonFormField<String>(
      icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
      initialValue: value,
      isExpanded: true,
      items: [for (final e in choices.entries) DropdownMenuItem(value: e.key, child: Text(e.value))],
      onChanged: (v) {
        if (v != null) onChanged(v);
      },
    ),
  );
}

class _DepartField extends ConsumerStatefulWidget {
  const _DepartField({required this.st});
  final NaviState st;
  @override
  ConsumerState<_DepartField> createState() => _DepartFieldState();
}

class _DepartFieldState extends ConsumerState<_DepartField> {
  late final ctl = TextEditingController(text: widget.st.options.departAt ?? '');
  String? err;
  @override
  void dispose() {
    ctl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Labeled(
    '出発時刻（時間帯の規制に使う）',
    TextField(
      controller: ctl,
      keyboardType: TextInputType.datetime,
      decoration: InputDecoration(helperText: '例：7:30。空欄なら時間帯の規制は注意書きだけにします', errorText: err),
      onChanged: (s) {
        final t = s.trim();
        final m = RegExp(r'^(\d{1,2})[:：](\d{2})$').firstMatch(t);
        final n = ref.read(naviProvider.notifier);
        if (t.isEmpty) {
          setState(() => err = null);
          n.setOptions(widget.st.options.copyWith(clearDepart: true));
        } else if (m != null && int.parse(m[1]!) < 24 && int.parse(m[2]!) < 60) {
          setState(() => err = null);
          n.setOptions(ref.read(naviProvider)!.options.copyWith(departAt: '${m[1]!.padLeft(2, '0')}:${m[2]}'));
        } else {
          setState(() => err = '「7:30」の形で入力してください。');
        }
      },
    ),
  );
}

/// 候補 1 件（主役の数：所要時間）
class CandCard extends StatelessWidget {
  const CandCard({super.key, required this.cand, required this.st, required this.selected, required this.stale, required this.maxLoad, required this.onTap});
  final Candidate cand;
  final NaviState st;
  final bool selected, stale;
  final double maxLoad;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final r = cand.r;
    final now = DateTime.now(), tt = st.timetableOf(cand, now), arrive = tt?.end ?? now.add(Duration(seconds: r.timeS.round()));
    final same = cand.sameAs == null ? null : st.candidates.where((x) => x.id == cand.sameAs).firstOrNull;
    final conf = {'高': Km1BadgeAppearance.success, '中': Km1BadgeAppearance.warning, '低': Km1BadgeAppearance.danger}[r.confidence]!;
    Widget num(String label, String value, String unit, [String? sub]) => Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
        Text.rich(
          TextSpan(
            children: [
              TextSpan(
                text: value,
                style: Km1Text.title.copyWith(color: c.ink, fontFeatures: const [FontFeature.tabularFigures()]),
              ),
              TextSpan(
                text: ' $unit',
                style: Km1Text.body1.copyWith(color: c.ink),
              ),
            ],
          ),
        ),
        if (sub != null) Text(sub, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
      ],
    );
    final spots = [...r.narrowSpots]..sort((a, b) => b.maxLevel != a.maxLevel ? b.maxLevel - a.maxLevel : b.lengthM.compareTo(a.lengthM));
    return Semantics(
      selected: selected,
      button: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(Km1Radius.md),
        child: Opacity(
          opacity: stale ? 0.55 : 1,
          child: Container(
            padding: const EdgeInsets.all(Km1Space.md),
            decoration: BoxDecoration(
              color: selected ? c.brandTint : c.surface,
              border: Border.all(color: selected ? c.brandStroke : c.stroke, width: selected ? 2 : 1),
              borderRadius: BorderRadius.circular(Km1Radius.md),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: Km1Space.sm,
                  runSpacing: Km1Space.xs,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(cand.label, style: Km1Text.subtitle2.copyWith(color: c.ink)),
                    if (r.usesExpressway) const Km1Badge('高速道路', appearance: Km1BadgeAppearance.neutral),
                    Km1Badge('データの確度 ${r.confidence}', appearance: conf),
                    if (selected) const Km1Badge('選択中', appearance: Km1BadgeAppearance.brand),
                  ],
                ),
                if (same != null) Hint('「${same.label}」と同じ経路です。'),
                const SizedBox(height: Km1Space.sm),
                Wrap(
                  spacing: Km1Space.xl,
                  runSpacing: Km1Space.sm,
                  children: [
                    num(st.geoVias.isEmpty ? '所要時間' : '運転の時間', '${cand.timeMin}', '分', st.when.kind == 'arrive' && tt != null ? '${dayClock(tt.start)} に出る' : '${dayClock(arrive)} 着${(tt?.stayMin ?? 0) > 0 ? '（寄る所に ${hoursText(tt!.stayMin)}）' : ''}'),
                    num('距離', fmtKm(r.distanceM), 'km'),
                    num('料金${r.tollYen > 0 ? (st.options.hasEtc ? '（ETC）' : '（現金）') : ''}', yen(r.tollYen), '円'),
                    num('運転負荷', r.load.toStringAsFixed(1), '点'),
                  ],
                ),
                const SizedBox(height: Km1Space.sm),
                Km1Meter(label: '運転負荷', value: r.load, max: maxLoad <= 0 ? 1 : maxLoad, valueText: '${r.load.toStringAsFixed(1)} 点', compact: true),
                const SizedBox(height: Km1Space.sm),
                Wrap(
                  spacing: Km1Space.xl,
                  children: [
                    Semantics(
                      label: '走りやすさ 5 段階中 ${r.stars}',
                      excludeSemantics: true,
                      child: Text.rich(
                        TextSpan(
                          children: [
                            TextSpan(
                              text: '走りやすさ ',
                              style: Km1Text.caption1.copyWith(color: c.inkSecondary),
                            ),
                            TextSpan(
                              text: '★' * r.stars,
                              style: Km1Text.body1Strong.copyWith(color: c.brandInk),
                            ),
                            TextSpan(
                              text: '★' * (5 - r.stars),
                              style: Km1Text.body1Strong.copyWith(color: c.strokeStrong),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Text('狭路量（レベル 3 以上）${fmtKm(r.narrowM)} km', style: Km1Text.caption1.copyWith(color: c.ink)),
                  ],
                ),
                if (spots.isNotEmpty)
                  Hint(
                    '狭い区間 ${spots.length} か所（合計 ${fmtDist(r.narrowM)}）：${spots.take(3).map((sp) => '${sp.names.join('・')} ${fmtDist(sp.lengthM)}、${const {3: 'すれ違い困難', 4: '非常に狭い', 5: '通れないおそれ'}[sp.maxLevel]}（L${sp.maxLevel}）${sp.minWidthM != null ? '、幅 ${sp.minWidthM!.toStringAsFixed(1)} m${sp.unknownWidth ? ' 以上と推定' : ''}' : '、幅は不明'}').join('／')}${spots.length > 3 ? ' ほか' : ''}',
                    color: c.ink,
                  ),
                if (r.reportedM > 0) Hint('報告のある道 ${fmtDist(r.reportedM)}：${r.reportNotes.join('。')}', color: c.warningInk),
                const SizedBox(height: Km1Space.sm),
                for (final t in cand.reasons)
                  Padding(
                    padding: const EdgeInsets.only(bottom: Km1Space.xxs),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(top: 2),
                          child: Km1BIcon(Km1BIconName.check, size: Km1Size.iconSm, color: c.inkSecondary),
                        ),
                        const SizedBox(width: Km1Space.xs),
                        Expanded(
                          child: Text(t, style: Km1Text.body1Para.copyWith(color: c.ink)),
                        ),
                      ],
                    ),
                  ),
                for (final t in cand.caveats)
                  Padding(
                    padding: const EdgeInsets.only(bottom: Km1Space.xxs),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.only(top: 2),
                          child: Km1BIcon(Km1BIconName.statusInfo, size: Km1Size.iconSm, color: c.infoInk),
                        ),
                        const SizedBox(width: Km1Space.xs),
                        Expanded(
                          child: Text(t, style: Km1Text.caption1.copyWith(color: c.ink)),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// 車両（車種を選ぶか、寸法を入れる）
class VehicleSection extends ConsumerStatefulWidget {
  const VehicleSection({super.key, required this.st, required this.editing, required this.onEditing});
  final NaviState st;
  final bool editing;
  final ValueChanged<bool> onEditing;
  @override
  ConsumerState<VehicleSection> createState() => _VehicleSectionState();
}

class _VehicleSectionState extends ConsumerState<VehicleSection> {
  String? spec;
  final ctl = {for (final k in vehicleLimits.keys) k: TextEditingController()};
  Map<String, String> errors = {};

  @override
  void dispose() {
    for (final c in ctl.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _fill(Vehicle v) {
    ctl['lengthM']!.text = '${v.lengthM}';
    ctl['widthM']!.text = '${v.widthM}';
    ctl['heightM']!.text = '${v.heightM}';
    ctl['minTurnRadiusM']!.text = '${v.minTurnRadiusM}';
  }

  @override
  Widget build(BuildContext context) {
    final st = widget.st;
    final c = context.km1;
    final v = st.vehicle;
    final cls = classOfWidth(v.widthM);
    if (!widget.editing) {
      return Section(
        '車両',
        actions: [
          TextButton.icon(
            onPressed: () {
              spec = st.specId;
              _fill(v);
              errors = {};
              widget.onEditing(true);
            },
            icon: const Km1BIcon(Km1BIconName.edit, size: Km1Size.iconSm),
            label: const Text('変更'),
          ),
        ],
        [Text(v.name, style: Km1Text.body1Strong.copyWith(color: c.ink)), Hint(describeVehicle(v)), Hint('狭い道の判定は「${cls.label}」の判定幅 ${cls.judgeWidthM.toStringAsFixed(2)} m で行います。')],
      );
    }
    final specs = st.b.specs;
    return Section('車両を変更', [
      Labeled(
        '車種',
        DropdownButtonFormField<String?>(
          icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
          initialValue: spec,
          isExpanded: true,
          decoration: const InputDecoration(helperText: 'メーカー諸元の最大値（安全側）。車検証の寸法で直せます'),
          items: [
            const DropdownMenuItem(value: null, child: Text('標準（フリード級）')),
            for (final cl in classOrder)
              for (final s in specs.where((s) => s.cls == cl))
                DropdownMenuItem(
                  value: s.id,
                  child: Text('${s.name}（${vehicleClasses[cl]!.label}）', overflow: TextOverflow.ellipsis),
                ),
          ],
          onChanged: (id) {
            setState(() => spec = id);
            _fill(id == null ? defaultVehicle : specs.firstWhere((s) => s.id == id).toVehicle(st.b.checked));
          },
        ),
      ),
      const SizedBox(height: Km1Space.md),
      for (final e in vehicleLimits.entries)
        Padding(
          padding: const EdgeInsets.only(bottom: Km1Space.md),
          child: Labeled(
            '${e.value.$3}（m）',
            TextField(
              controller: ctl[e.key],
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: InputDecoration(helperText: '${e.value.$1}〜${e.value.$2} m', errorText: errors[e.key], errorMaxLines: 3),
            ),
          ),
        ),
      Wrap(
        spacing: Km1Space.sm,
        children: [
          TextButton(onPressed: () => widget.onEditing(false), child: const Text('キャンセル')),
          FilledButton(
            onPressed: () {
              final base = spec == null ? defaultVehicle : specs.firstWhere((s) => s.id == spec).toVehicle(st.b.checked);
              final r = validateVehicle({for (final e in ctl.entries) e.key: e.value.text}, name: base.name);
              if (!r.ok) {
                setState(() => errors = r.errors);
                return;
              }
              final changed = r.value!.lengthM != base.lengthM || r.value!.widthM != base.widthM || r.value!.heightM != base.heightM || r.value!.minTurnRadiusM != base.minTurnRadiusM;
              final out = Vehicle(
                id: changed ? 'custom' : base.id,
                name: changed ? '${base.name}（寸法を直した）' : base.name,
                lengthM: r.value!.lengthM,
                widthM: r.value!.widthM,
                heightM: r.value!.heightM,
                minTurnRadiusM: r.value!.minTurnRadiusM,
              );
              ref.read(naviProvider.notifier).setVehicle(out, specId: spec);
              widget.onEditing(false);
            },
            child: const Text('保存'),
          ),
        ],
      ),
    ]);
  }
}

// ---------------------------------------------------------------------------
// 案内中
// ---------------------------------------------------------------------------

const _arrow = {
  'straight': Km1BIconName.arrowUp,
  'slight-left': Km1BIconName.arrowLeft,
  'left': Km1BIconName.arrowLeft,
  'sharp-left': Km1BIconName.arrowLeft,
  'slight-right': Km1BIconName.arrowRight,
  'right': Km1BIconName.arrowRight,
  'sharp-right': Km1BIconName.arrowRight,
};

class GuidePanel extends ConsumerStatefulWidget {
  const GuidePanel({super.key, required this.st});
  final NaviState st;
  @override
  ConsumerState<GuidePanel> createState() => _GuidePanelState();
}

class _GuidePanelState extends ConsumerState<GuidePanel> {
  Timer? timer;
  @override
  void dispose() {
    timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final st = widget.st;
    final g = st.guide!;
    final n = ref.read(naviProvider.notifier);
    final c = context.km1;
    final i = g.idx;
    final steps = g.steps;
    final next = steps[(i + 1).clamp(0, steps.length - 1)];
    final cur = steps[i];
    final remainM = steps.skip(i + 1).fold(0.0, (s, x) => s + x.distanceM);
    final ratio = 1 - remainM / g.route.r.distanceM;
    final arrive = DateTime.now().add(Duration(seconds: (g.route.r.timeS * (1 - ratio)).round()));
    return PanelFrame(
      title: '案内中',
      body: [
        // 主役の帯：次の案内
        Semantics(
          liveRegion: true,
          child: Km1Card(
            accent: true,
            title: '${fmtDist(next.distanceM)} 先',
            child: Row(
              children: [
                Km1BIcon(next.kind == 'arrive' || next.maneuver == null ? Km1BIconName.flag : (_arrow[next.maneuver] ?? Km1BIconName.arrowUp), size: Km1Size.iconXl, color: c.onBrand),
                const SizedBox(width: Km1Space.md),
                Expanded(
                  child: Text(next.text, style: Km1Text.subtitle1.copyWith(color: c.onBrand)),
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: Km1Space.lg),
        _facts(context, [('現在の道路', cur.roadName ?? ''), if (cur.city != null) ('市区町村', cur.city!), ('残りの距離', '${fmtKm(remainM)} km'), ('到着予定', clock(arrive))]),
        // いま走っている道路の詳しい情報（DEC-031）
        ...() {
          final arcs = g.route.r.arcs;
          final ai = g.route.r.nodeIds.indexOf(cur.nodeId).clamp(0, arcs.length - 1);
          final along = arcs.take(ai).fold(0.0, (t, a) => t + d(a.link['lengthM']));
          final secs = routeSections(arcs, st.vehicle, st.b.params);
          return [
            const SizedBox(height: Km1Space.lg),
            Km1Card(title: 'いま走っている道路', child: RoadInfoView(info: roadInfo(arcs[ai].link, st.vehicle, st.b.params, dir: arcs[ai].dir), compact: true)),
            const SizedBox(height: Km1Space.lg),
            Section('通る道路（${secs.length} 区間）', [
              for (final x in secs) RoadSectionTile(sec: x, along: along, onTap: () => pickedRoad.value = {...x.linkIds}),
            ]),
          ];
        }(),
        const SizedBox(height: Km1Space.lg),
        Km1Meter(label: '目的地までの進み具合', value: (ratio * 100).clamp(0, 100).toDouble(), max: 100, valueText: '${(ratio * 100).round()}%', tone: Km1MeterTone.brand),
        const SizedBox(height: Km1Space.xxl),
        Section('案内の一覧（${g.label}）', [
          for (var k = 0; k < steps.length; k++)
            Container(
              padding: const EdgeInsets.symmetric(vertical: Km1Space.sm),
              decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: c.strokeSubtle)),
                color: k == i + 1 ? c.brandTint : null,
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 24,
                    child: k <= i ? Km1BIcon(Km1BIconName.check, size: Km1Size.iconSm, color: c.inkSecondary) : null,
                  ),
                  Expanded(
                    child: Text(steps[k].text, style: Km1Text.body1Para.copyWith(color: k <= i ? c.inkSecondary : c.ink)),
                  ),
                  if (k > 0) Text(fmtDist(steps[k].distanceM), style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                ],
              ),
            ),
        ]),
        const Hint('試作のため、案内地点ごとに位置を進めて再現しています。GPS で現在地を追う案内と音声は、エリアで「都市圏と全国の高速道路」を選ぶと使えます。'),
      ],
      foot: [
        TextButton(
          onPressed: () {
            timer?.cancel();
            n.endGuide();
          },
          child: const Text('案内を終了'),
        ),
        OutlinedButton.icon(
          onPressed: () => setState(() {
            if (timer != null) {
              timer!.cancel();
              timer = null;
            } else {
              timer = Timer.periodic(const Duration(milliseconds: 1600), (_) {
                if (!mounted) return;
                n.advance();
                if (ref.read(naviProvider)?.screen != Screen.guide) {
                  timer?.cancel();
                  timer = null;
                }
              });
            }
          }),
          icon: Km1BIcon(timer != null ? Km1BIconName.pause : Km1BIconName.play, size: Km1Size.iconSm),
          label: Text(timer != null ? '試走を一時停止' : '自動で試走'),
        ),
        FilledButton.icon(
          onPressed: n.advance,
          icon: Km1BIcon(Km1BIconName.arrowRight, size: Km1Size.iconSm, color: c.onBrand),
          label: const Text('次の案内地点へ'),
        ),
      ],
    );
  }

  Widget _facts(BuildContext context, List<(String, String)> rows) {
    final c = context.km1;
    return Wrap(
      spacing: Km1Space.xl,
      runSpacing: Km1Space.sm,
      children: [
        for (final r in rows)
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(r.$1, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
              Text(r.$2, style: Km1Text.body1Strong.copyWith(color: c.ink)),
            ],
          ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// 到着・道路の報告
// ---------------------------------------------------------------------------

class ArrivePanel extends ConsumerStatefulWidget {
  const ArrivePanel({super.key, required this.st});
  final NaviState st;
  @override
  ConsumerState<ArrivePanel> createState() => _ArrivePanelState();
}

class _ArrivePanelState extends ConsumerState<ArrivePanel> {
  String kind = '';
  String? linkId;
  final comment = TextEditingController();
  List<String> errors = [];

  @override
  void dispose() {
    comment.dispose();
    super.dispose();
  }

  void _send() {
    final st = widget.st;
    final k = reportKinds[kind];
    final e = <String>[
      if (k == null) '報告の種類を選んでください。',
      if (k != null && k.$2 && linkId == null) 'どの道についての報告かを選んでください。',
      if (comment.text.trim().length > 200) 'コメントは 200 文字以内にしてください（今 ${comment.text.trim().length} 文字）。',
    ];
    setState(() => errors = e);
    if (e.isNotEmpty) return;
    final r = st.guide!.route;
    ref.read(naviProvider.notifier).addReport({
      'kind': kind,
      'linkId': k!.$2 ? linkId : null,
      'routeSignature': k.$2 ? null : r.signature,
      'widthClass': classOfWidth(st.vehicle.widthM).id,
      'lengthClass': lengthClassOf(st.vehicle.lengthM),
      'comment': comment.text.trim().isEmpty ? null : comment.text.trim(),
      'reportedOn': todayIso(),
    });
    setState(() {
      kind = '';
      linkId = null;
      comment.clear();
    });
    say(context, '報告をこの端末に保存しました。次の経路計算から反映します。');
  }

  @override
  Widget build(BuildContext context) {
    final st = widget.st;
    final n = ref.read(naviProvider.notifier);
    final c = context.km1;
    final r = st.guide!.route;
    final roads = <J>[];
    for (final a in r.r.arcs) {
      if (!roads.any((x) => x['id'] == a.link['id'])) roads.add(a.link);
    }
    final k = reportKinds[kind];
    return PanelFrame(
      title: '${st.nodeName(st.dest)}に到着しました',
      lead: '${r.label}の経路で ${fmtKm(r.r.distanceM)} km、約 ${r.timeMin} 分、料金 ${yen(r.r.tollYen)} 円、運転負荷 ${r.r.load.toStringAsFixed(1)} 点でした。',
      body: [
        Section('道路を報告する', [
          const Hint('報告は道路の情報の改善に使います。走ったルートや時刻は送りません。試作では送信せず、この端末に保存して、あなたの経路にだけ反映します（「通行できない」「工事中」はその道を 30 日間避けます）。'),
          if (errors.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: Km1Space.sm),
              child: Alert(kind: 'danger', title: '報告に ${errors.length} 件の問題があります', text: errors.join('\n')),
            ),
          const SizedBox(height: Km1Space.sm),
          Text('報告の種類', style: Km1Text.body1Strong.copyWith(color: c.ink)),
          RadioGroup<String>(
            groupValue: kind,
            onChanged: (v) => setState(() => kind = v ?? ''),
            child: Column(
              children: [for (final e in reportKinds.entries) RadioListTile<String>(contentPadding: EdgeInsets.zero, value: e.key, title: Text(e.value.$1))],
            ),
          ),
          if (k != null && k.$2)
            Labeled(
              'どの道ですか',
              DropdownButtonFormField<String?>(
                icon: const Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm),
                initialValue: linkId,
                isExpanded: true,

                items: [
                  const DropdownMenuItem(value: null, child: Text('選んでください')),
                  for (final l in roads)
                    DropdownMenuItem(
                      value: l['id'] as String,
                      child: Text('${linkName(l)}（${fmtDist(d(l['lengthM']))}）', overflow: TextOverflow.ellipsis),
                    ),
                ],
                onChanged: (v) => setState(() => linkId = v),
              ),
            )
          else if (k != null)
            const Hint('この報告は、今回のルート全体についてのものとして保存します。'),
          const SizedBox(height: Km1Space.md),
          Labeled(
            'コメント（任意）',
            TextField(
              controller: comment,
              maxLines: 3,
              decoration: const InputDecoration(helperText: '200 文字まで。名前や連絡先は書かないでください。'),
            ),
          ),
          const SizedBox(height: Km1Space.md),
          Wrap(
            spacing: Km1Space.sm,
            runSpacing: Km1Space.sm,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              OutlinedButton.icon(
                onPressed: _send,
                icon: const Km1BIcon(Km1BIconName.send, size: Km1Size.iconSm),
                label: const Text('報告を保存'),
              ),
              if (st.reports.isNotEmpty) ...[
                Text('この端末に保存した報告 ${st.reports.length} 件', style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                TextButton(onPressed: n.clearReports, child: const Text('報告をすべて消す')),
              ],
            ],
          ),
        ]),
      ],
      foot: [
        FilledButton.icon(
          onPressed: n.newSearch,
          icon: Km1BIcon(Km1BIconName.search, size: Km1Size.iconSm, color: c.onBrand),
          label: const Text('新しい目的地を探す'),
        ),
      ],
    );
  }
}
