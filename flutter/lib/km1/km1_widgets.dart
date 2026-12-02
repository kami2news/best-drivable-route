// KM1 km1_widgets.dart — Flutter 標準に近いものが無い KM1 の部品。
// KM1 components that have no close Flutter equivalent.
//
// 前提 / Requires: Flutter 3.27 以降、km1_theme.dart、km1_icons_b.dart、km1_icons.dart と pubspec に KM1Icons.ttf（fonts の family: KM1Icons）。
// Flutter 3.27+, km1_theme.dart, km1_icons_b.dart, km1_icons.dart, and KM1Icons.ttf declared in pubspec (family KM1Icons).
//
// 部品 / Widgets:
//   Km1EmptyState, Km1Progress, Km1Skeleton, Km1FilterChip, Km1Breadcrumb,
//   Km1Pagination, Km1Table, Km1Calendar, Km1Timetable, Km1FileList, Km1Avatar, Km1TimeGrid,
//   Km1TagPicker, Km1SortableList,
//   Km1Form, Km1FormGroup, Km1FormGrid, Km1FullSpan, Km1ConditionalField, Km1ErrorSummary, Km1FormActions,
//   Km1ListItem, Km1ListSectionHeader, Km1ContextualActionBar, Km1ExpansionEditor, Km1ExpansionEditorGroup, Km1StepFlow,
//   showKm1BottomSheet, Km1ImageGrid, Km1CategoryMark, Km1CategoryLegend, Km1Badge, Km1Card,
//   Km1Segmented, Km1PeriodPager, Km1Meter, Km1Timeline, Km1ScrollStrip, Km1Conversation, Km1Message, Km1DayDivider,
//   Km1RollingNumber, Km1Readout, Km1NewHighlight, Km1FilterBar, Km1FilterPanel, Km1CompareTray, Km1CompareTable
//
// Km1TimeGrid は親で高さを決めて使う（SizedBox や Expanded の中）。
// Km1TimeGrid needs a bounded height from its parent (SizedBox, Expanded).
//
// どの部品も、色は Km1Colors、文字は Km1Text、高さは Km1Theme.targetFor() に従う。
// Every widget takes colors from Km1Colors, text from Km1Text and height from Km1Theme.targetFor().

import 'package:flutter/foundation.dart' show defaultTargetPlatform;
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';

import 'km1_icons.dart';
import 'km1_icons_b.dart';

import 'km1_theme.dart';

/// テーマから KM1 の色と高さを取る / KM1 colors and control height from the theme
extension Km1Context on BuildContext {
  Km1Colors get km1 => Theme.of(this).extension<Km1Colors>() ?? Km1Colors.light;

  /// 端末ごとの部品の高さ / Control height for this platform
  double get km1Target => Km1Theme.targetFor(defaultTargetPlatform);

  bool get km1ReduceMotion => MediaQuery.disableAnimationsOf(this);
}

// ---------------------------------------------------------------------------
// EmptyState — まだ何も無い場所の案内 / Guidance for an empty place
// ---------------------------------------------------------------------------

class Km1EmptyState extends StatelessWidget {
  const Km1EmptyState({super.key, required this.title, this.body, this.icon, this.bIcon, this.action});

  /// 何が無いかを事実で書く（「今日の予定はありません」）/ State what is missing
  final String title;

  /// 次に何があるか・どうすれば入るかを本物の内容で（「明日は 9:00 から気象学です」）/ The real next step
  final String? body;

  /// アイコンは既定で付けない。見出しがなく文だけでは何の場所か分かりにくいときだけ 32px を 1 つ
  /// No icon by default; one 32px icon only when the words alone leave the place unclear.
  final IconData? icon;
  final Km1BIconName? bIcon;

  /// 最初の一歩になる操作を 1 つだけ / Exactly one first-step action
  final Widget? action;

  // 理由: 一覧が入るはずの位置で、一覧と同じ左の線から読ませる。真ん中に大きなアイコンを置く型は使わない
  // Why: read from the same left edge as the list it replaces; the centred big-icon template is not used.
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final mark = icon != null ? Icon(icon, size: Km1Size.iconXl, color: c.inkSecondary) : (bIcon != null ? Km1BIcon(bIcon!, size: Km1Size.iconXl) : null);
    return Align(
      alignment: AlignmentDirectional.topStart,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 560),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: Km1Space.lg),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (mark != null) ...[ExcludeSemantics(child: mark), const SizedBox(height: Km1Space.sm)],
              Semantics(
                header: true,
                child: Text(title, style: Km1Text.subtitle1.copyWith(color: c.ink)),
              ),
              if (body != null) ...[const SizedBox(height: Km1Space.xs), Text(body!, style: Km1Text.body1Para.copyWith(color: c.ink))],
              if (action != null) ...[const SizedBox(height: Km1Space.md), action!],
            ],
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Progress — 10 秒以上の処理は工程と時間の見込みを必ず出す
// Work of 10s or more always shows steps and a time estimate
// ---------------------------------------------------------------------------

/// 「残り約 30 秒」などに丸める / Rounds time left the KM1 way
String km1FormatRemaining(Duration d) {
  final sec = d.inSeconds;
  if (sec <= 0) return '残りわずか';
  final s5 = ((sec + 4) ~/ 5) * 5;
  if (s5 < 60) return '残り約 $s5 秒';
  final m = (sec + 59) ~/ 60;
  if (m < 60) return '残り約 $m 分';
  return '残り約 ${(sec / 3600).toStringAsFixed(1)} 時間';
}

/// 「1 分 20 秒経過」/ Elapsed time
String km1FormatElapsed(Duration d) {
  final m = d.inMinutes;
  final s = d.inSeconds % 60;
  if (m == 0) return '$s 秒経過';
  if (s == 0) return '$m 分経過';
  return '$m 分 $s 秒経過';
}

class Km1Progress extends StatelessWidget {
  const Km1Progress({
    super.key,
    required this.label,
    this.value,
    this.steps,
    this.step = 0,
    this.remaining,
    this.estimating = false,
    this.elapsed,
    this.valueText,
    this.overdue = false,
    this.onCancel,
  });

  final String label;

  /// 0.0〜1.0。null で終わりの分からない表示 / 0–1; null for indeterminate
  final double? value;

  /// 工程の名前（3〜7 個、利用者の言葉で）/ Step names, in the user's words
  final List<String>? steps;
  final int step;

  /// 見積もれるときの残り時間 / Time left when it can be estimated
  final Duration? remaining;

  /// 出し始めで、まだ残り時間を計算できない / Still estimating
  final bool estimating;

  /// 見積もれないときの経過時間（理由は valueText に）/ Elapsed time when it cannot be estimated
  final Duration? elapsed;
  final String? valueText;

  /// 見込みを超えた / Past the estimate
  final bool overdue;
  final VoidCallback? onCancel;

  String _summary() {
    final parts = <String>[];
    final s = steps;
    if (s != null && s.isNotEmpty) parts.add('工程 ${step.clamp(0, s.length - 1) + 1} / ${s.length}');
    if (valueText != null) {
      parts.add(valueText!);
    } else if (value != null) {
      parts.add('${(value!.clamp(0.0, 1.0) * 100).round()}%');
    }
    if (overdue) {
      parts.add('予定より時間がかかっています');
    } else if (estimating) {
      parts.add('残り時間を計算中');
    } else if (remaining != null) {
      parts.add(km1FormatRemaining(remaining!));
    } else if (elapsed != null) {
      parts.add(km1FormatElapsed(elapsed!));
    }
    return parts.isEmpty ? '処理中' : parts.join('・');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final summary = _summary();
    final s = steps;
    final current = s == null || s.isEmpty ? -1 : step.clamp(0, s.length - 1);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: Km1Text.body1Strong.copyWith(color: c.ink)),
        Text(
          summary,
          style: Km1Text.body1.copyWith(color: c.inkSecondary, fontFeatures: const [FontFeature.tabularFigures()]),
        ),
        const SizedBox(height: Km1Space.xs),
        Semantics(
          label: label,
          value: summary,
          child: ExcludeSemantics(
            child: Container(
              height: 8,
              // 溝は線でなく塗り（D44）/ filled track, no outline
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(Km1Radius.circular)),
              clipBehavior: Clip.antiAlias,
              child: LinearProgressIndicator(value: value?.clamp(0.0, 1.0), minHeight: 8, backgroundColor: c.surfacePressed, color: c.brandStroke),
            ),
          ),
        ),
        if (s != null && s.isNotEmpty) ...[
          const SizedBox(height: Km1Space.xs),
          for (var i = 0; i < s.length; i++) _Km1Step(label: s[i], state: i < current ? _StepState.done : (i == current ? _StepState.current : _StepState.todo)),
          // 工程が変わったことを読み上げる / Announce step changes
          Semantics(
            liveRegion: true,
            child: ExcludeSemantics(child: SizedBox(height: 0, child: Text(s[current]))),
          ),
        ],
        if (onCancel != null) ...[
          const SizedBox(height: Km1Space.sm),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton(onPressed: onCancel, child: const Text('キャンセル')),
          ),
        ],
      ],
    );
  }
}

enum _StepState { done, current, todo }

class _Km1Step extends StatelessWidget {
  const _Km1Step({required this.label, required this.state});
  final String label;
  final _StepState state;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final suffix = switch (state) {
      _StepState.done => '（完了）',
      _StepState.current => '（実行中）',
      _StepState.todo => '（未着手）',
    };
    return Semantics(
      label: '$label$suffix',
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 2),
          child: Row(
            children: [
              Container(
                width: 16,
                height: 16,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: state == _StepState.done ? c.brand : Colors.transparent,
                  border: Border.all(color: state == _StepState.todo ? c.strokeStrong : c.brandStroke, width: state == _StepState.current ? 2 : 1),
                ),
                child: state == _StepState.done ? Km1BIcon(Km1BIconName.check, size: 12, color: c.onBrand) : null,
              ),
              const SizedBox(width: Km1Space.sm),
              Expanded(
                child: Text(label, style: (state == _StepState.current ? Km1Text.body1Strong : Km1Text.body1).copyWith(color: state == _StepState.todo ? c.inkSecondary : c.ink)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Skeleton — 1〜10 秒の読み込み中の仮表示 / Placeholder for 1–10s loads
// ---------------------------------------------------------------------------

enum Km1SkeletonShape { text, list, card }

class Km1Skeleton extends StatefulWidget {
  const Km1Skeleton({super.key, this.shape = Km1SkeletonShape.text, this.lines = 3, this.label = '読み込み中'});
  final Km1SkeletonShape shape;
  final int lines;
  final String label;

  @override
  State<Km1Skeleton> createState() => _Km1SkeletonState();
}

class _Km1SkeletonState extends State<Km1Skeleton> with SingleTickerProviderStateMixin {
  late final AnimationController _ctl = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (context.km1ReduceMotion) {
      _ctl.stop();
    } else if (!_ctl.isAnimating) {
      _ctl.repeat();
    }
  }

  @override
  void dispose() {
    _ctl.dispose();
    super.dispose();
  }

  Widget _bar(Km1Colors c, {double widthFactor = 1, double height = 12, BoxShape shape = BoxShape.rectangle}) {
    return FractionallySizedBox(
      alignment: Alignment.centerLeft,
      widthFactor: widthFactor,
      child: AnimatedBuilder(
        animation: _ctl,
        builder: (context, _) {
          final t = _ctl.value;
          return Container(
            height: height,
            decoration: BoxDecoration(
              shape: shape,
              borderRadius: shape == BoxShape.circle ? null : BorderRadius.circular(Km1Radius.sm),
              gradient: LinearGradient(begin: Alignment(-1 + t * 3 - 1, 0), end: Alignment(t * 3 - 1, 0), colors: [c.surfacePressed, c.surfaceHover, c.surfacePressed]),
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final List<Widget> children;
    switch (widget.shape) {
      case Km1SkeletonShape.card:
        children = [_bar(c, height: 120), const SizedBox(height: Km1Space.sm), _bar(c, widthFactor: .6), const SizedBox(height: Km1Space.sm), _bar(c, widthFactor: .9)];
      case Km1SkeletonShape.list:
        children = [
          for (var i = 0; i < widget.lines; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: Km1Space.sm),
              child: Row(
                children: [
                  SizedBox(width: 32, height: 32, child: _bar(c, height: 32, shape: BoxShape.circle)),
                  const SizedBox(width: Km1Space.md),
                  Expanded(child: _bar(c, widthFactor: (80 - (i * 12) % 40) / 100)),
                ],
              ),
            ),
        ];
      case Km1SkeletonShape.text:
        children = [
          for (var i = 0; i < widget.lines; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: Km1Space.sm),
              child: _bar(c, widthFactor: i == widget.lines - 1 ? .6 : 1),
            ),
        ];
    }
    return Semantics(
      label: widget.label,
      liveRegion: true,
      child: ExcludeSemantics(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: children),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// FilterChip — 押して切り替える絞り込み / Toggle filter chip
// ---------------------------------------------------------------------------

class Km1FilterChip extends StatelessWidget {
  const Km1FilterChip({super.key, required this.label, required this.selected, required this.onSelected});
  final String label;
  final bool selected;
  final ValueChanged<bool> onSelected;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    // 見た目は 32px、押せる範囲は端末の高さまで広げる / 32px look, platform-height hit area
    final hit = context.km1Target < 32 ? 32.0 : context.km1Target;
    return Semantics(
      button: true,
      toggled: selected,
      label: label,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: () => onSelected(!selected),
          borderRadius: BorderRadius.circular(Km1Radius.md),
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: hit),
            child: Center(
              widthFactor: 1,
              child: AnimatedContainer(
                duration: context.km1ReduceMotion ? Duration.zero : Km1Motion.faster,
                height: 32,
                padding: const EdgeInsets.symmetric(horizontal: Km1Space.md),
                decoration: BoxDecoration(
                  color: selected ? c.brand : c.surface,
                  border: Border.all(color: selected ? c.brand : c.strokeStrong),
                  borderRadius: BorderRadius.circular(Km1Radius.md),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (selected) ...[Km1BIcon(Km1BIconName.check, size: Km1Size.iconSm, color: c.onBrand), const SizedBox(width: Km1Space.xs)],
                    Text(label, style: (selected ? Km1Text.body1Strong : Km1Text.body1).copyWith(color: selected ? c.onBrand : c.ink)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Breadcrumb — 3 階層以上の画面の道しるべ / Path for three or more levels
// ---------------------------------------------------------------------------

class Km1BreadcrumbItem {
  const Km1BreadcrumbItem(this.label, {this.onTap});
  final String label;
  final VoidCallback? onTap;
}

class Km1Breadcrumb extends StatelessWidget {
  const Km1Breadcrumb({super.key, required this.items});
  final List<Km1BreadcrumbItem> items;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final narrow = MediaQuery.sizeOf(context).width < Km1Breakpoint.md;
    final shown = <int>[];
    for (var i = 0; i < items.length; i++) {
      final middle = i > 0 && i < items.length - 2;
      if (!(narrow && middle)) shown.add(i);
    }
    final children = <Widget>[];
    for (var k = 0; k < shown.length; k++) {
      final i = shown[k];
      final it = items[i];
      final last = i == items.length - 1;
      if (k > 0) {
        if (shown[k] - shown[k - 1] > 1) {
          children.add(
            ExcludeSemantics(
              child: Text('…', style: Km1Text.body1.copyWith(color: c.inkSecondary)),
            ),
          );
        }
        children.add(
          ExcludeSemantics(
            child: Km1BIcon(Km1BIconName.chevronRight, size: Km1Size.iconSm, color: c.inkSecondary),
          ),
        );
      }
      children.add(
        last
            ? Semantics(
                label: '${it.label}（現在のページ）',
                child: ExcludeSemantics(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: Km1Space.xs),
                    child: Text(it.label, style: Km1Text.body1Strong.copyWith(color: c.ink)),
                  ),
                ),
              )
            : TextButton(
                onPressed: it.onTap,
                style: TextButton.styleFrom(
                  foregroundColor: c.inkSecondary,
                  padding: const EdgeInsets.symmetric(horizontal: Km1Space.xs),
                ),
                child: Text(it.label, style: const TextStyle(decoration: TextDecoration.underline)),
              ),
      );
    }
    return Semantics(
      container: true,
      label: 'パンくずリスト',
      child: Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: Km1Space.xxs, children: children),
    );
  }
}

// ---------------------------------------------------------------------------
// Pagination — 長い一覧のページ送り / Paging for long lists
// ---------------------------------------------------------------------------

class Km1Pagination extends StatelessWidget {
  const Km1Pagination({super.key, required this.page, required this.count, required this.onChanged});

  /// 1 始まり / 1-based
  final int page;
  final int count;
  final ValueChanged<int> onChanged;

  List<int?> _pages(int cur, int n) {
    if (n <= 7) return [for (var i = 1; i <= n; i++) i];
    final lo = (cur - 1).clamp(2, n - 1);
    final hi = (cur + 1).clamp(2, n - 1);
    return [1, if (lo > 2) null, for (var i = lo; i <= hi; i++) i, if (hi < n - 1) null, n];
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final n = count < 1 ? 1 : count;
    final cur = page.clamp(1, n);
    final narrow = MediaQuery.sizeOf(context).width < Km1Breakpoint.md;
    final t = context.km1Target;
    Widget arrow(IconData icon, String tip, int to, bool enabled) => IconButton(
      tooltip: tip,
      onPressed: enabled ? () => onChanged(to) : null,
      icon: Icon(icon, size: Km1Size.iconSm),
    );
    return Semantics(
      container: true,
      label: 'ページ送り',
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          arrow(Km1Icons.chevronLeft16, '前のページ', cur - 1, cur > 1),
          if (narrow)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: Km1Space.sm),
              child: Text(
                '$cur / $n',
                style: Km1Text.body1.copyWith(color: c.ink, fontFeatures: const [FontFeature.tabularFigures()]),
              ),
            )
          else
            for (final p in _pages(cur, n))
              if (p == null)
                ExcludeSemantics(
                  child: SizedBox(
                    width: Km1Space.lg,
                    child: Text(
                      '…',
                      textAlign: TextAlign.center,
                      style: Km1Text.body1.copyWith(color: c.inkSecondary),
                    ),
                  ),
                )
              else
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 2),
                  child: Semantics(
                    selected: p == cur,
                    button: true,
                    label: p == cur ? '$p ページ（現在）' : '$p ページ',
                    child: ExcludeSemantics(
                      child: SizedBox(
                        height: t,
                        child: TextButton(
                          onPressed: p == cur ? () {} : () => onChanged(p),
                          style: TextButton.styleFrom(
                            minimumSize: Size(t, t),
                            padding: const EdgeInsets.symmetric(horizontal: Km1Space.xs),
                            backgroundColor: p == cur ? c.brandTint : null,
                            foregroundColor: p == cur ? c.brandInk : c.ink,
                            side: p == cur ? BorderSide(color: c.brandStroke) : BorderSide.none,
                            textStyle: p == cur ? Km1Text.body1Strong : Km1Text.body1,
                          ),
                          child: Text('$p'),
                        ),
                      ),
                    ),
                  ),
                ),
          arrow(Km1Icons.chevronRight16, '次のページ', cur + 1, cur < n),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Table — 並べ替えできる表 / Sortable table
// ---------------------------------------------------------------------------

class Km1Column<T> {
  const Km1Column({required this.label, required this.cell, this.numeric = false, this.sortable = false, this.flex = 1});
  final String label;
  final Widget Function(T row) cell;

  /// 数値の列は右寄せ / Numeric columns align right
  final bool numeric;
  final bool sortable;
  final int flex;
}

class Km1Table<T> extends StatelessWidget {
  const Km1Table({
    super.key,
    required this.caption,
    required this.columns,
    required this.rows,
    this.sortColumn,
    this.ascending = true,
    this.onSort,
    this.empty = 'データがありません',
    this.minWidth = 480,
    this.rowId,
    this.rowName,
    this.selected,
    this.onSelectionChanged,
    this.bulkActions = const [],
    this.density = Km1Density.regular,
  });

  /// 表の名前（必須）/ Table name (required)
  final String caption;
  final List<Km1Column<T>> columns;
  final List<T> rows;
  final int? sortColumn;
  final bool ascending;

  /// 並べ替えそのものは利用側で行う / Sorting itself is done by the caller
  final void Function(int column, bool ascending)? onSort;
  final String empty;

  /// これより狭いと横スクロール / Scrolls horizontally below this width
  final double minWidth;

  /// 行選択: 行の ID と読み上げ名、選んだ ID の集合、変更の通知、一括操作
  /// Row selection: row id and name, the selected set, change callback, bulk actions
  final Object Function(T row)? rowId;
  final String Function(T row)? rowName;
  final Set<Object>? selected;
  final ValueChanged<Set<Object>>? onSelectionChanged;
  final List<Km1BulkAction> bulkActions;

  /// 密度（既定 regular）。行の上下の余白と高さだけが変わる。選択のチェックと並べ替えのボタンは端末の操作領域を保つ。
  /// Density (default regular): only row padding and height change; checkboxes and sort buttons keep the platform hit area.
  final Km1Density density;

  bool get _selectable => rowId != null && selected != null && onSelectionChanged != null;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final h = context.km1Target;
    final sel = selected ?? const <Object>{};
    final ids = _selectable ? rows.map(rowId!).toList() : const <Object>[];
    final nSel = ids.where(sel.contains).length;
    final all = rows.isNotEmpty && nSel == rows.length;
    Widget checkCell({required bool? value, required String label, required VoidCallback onTap}) => ConstrainedBox(
      // どの密度でも、選択のチェックは端末の操作領域の高さを保つ / The checkbox keeps the platform hit area at every density
      constraints: BoxConstraints.tightFor(width: h < 44 ? 44 : h).copyWith(minHeight: h),
      child: Semantics(
        label: label,
        checked: value == true,
        mixed: value == null,
        child: ExcludeSemantics(
          child: Checkbox(value: value, tristate: value == null, onChanged: (_) => onTap()),
        ),
      ),
    );
    Widget cellBox(Widget child, Km1Column<T> col, {bool header = false}) => Expanded(
      flex: col.flex,
      child: Container(
        constraints: BoxConstraints(minHeight: header ? h : density.rowMinHeight(h)),
        alignment: col.numeric ? Alignment.centerRight : Alignment.centerLeft,
        padding: EdgeInsets.symmetric(horizontal: Km1Space.md, vertical: density.itemGap / 2),
        child: DefaultTextStyle.merge(
          style: (header ? Km1Text.body1Strong.copyWith(color: c.inkSecondary) : Km1Text.body1.copyWith(color: c.ink)).copyWith(
            fontFeatures: col.numeric ? const [FontFeature.tabularFigures()] : null,
          ),
          child: child,
        ),
      ),
    );
    final header = Row(
      children: [
        if (_selectable) checkCell(value: all ? true : (nSel > 0 ? null : false), label: 'すべて選択', onTap: () => onSelectionChanged!(all ? <Object>{} : ids.toSet())),
        for (var i = 0; i < columns.length; i++)
          cellBox(
            columns[i].sortable && onSort != null
                ? Semantics(
                    label: '${columns[i].label}、${sortColumn == i ? (ascending ? '昇順で並べ替え済み' : '降順で並べ替え済み') : '並べ替えできます'}',
                    button: true,
                    child: ExcludeSemantics(
                      child: TextButton.icon(
                        onPressed: () => onSort!(i, sortColumn == i ? !ascending : true),
                        style: TextButton.styleFrom(
                          foregroundColor: sortColumn == i ? c.ink : c.inkSecondary,
                          padding: const EdgeInsets.symmetric(horizontal: Km1Space.xs),
                        ),
                        iconAlignment: IconAlignment.end,
                        icon: Icon(sortColumn != i ? Km1Icons.sort16 : (ascending ? Km1Icons.sortUp16 : Km1Icons.sortDown16), size: Km1Size.iconSm),
                        label: Text(columns[i].label),
                      ),
                    ),
                  )
                : Semantics(header: true, child: Text(columns[i].label)),
            columns[i],
            header: true,
          ),
      ],
    );
    final body = rows.isEmpty
        ? Container(
            constraints: BoxConstraints(minHeight: h),
            alignment: Alignment.center,
            child: Text(empty, style: Km1Text.body1.copyWith(color: c.inkSecondary)),
          )
        : Column(
            children: [
              for (var r = 0; r < rows.length; r++)
                Container(
                  decoration: BoxDecoration(
                    border: r == rows.length - 1 ? null : Border(bottom: BorderSide(color: c.strokeSubtle)),
                  ),
                  color: _selectable && sel.contains(rowId!(rows[r])) ? c.brandTint : null,
                  child: Row(
                    children: [
                      if (_selectable)
                        checkCell(
                          value: sel.contains(rowId!(rows[r])),
                          label: '${rowName == null ? '${r + 1} 行目' : rowName!(rows[r])} を選択',
                          onTap: () {
                            final id = rowId!(rows[r]);
                            final n = Set<Object>.of(sel);
                            if (!n.remove(id)) n.add(id);
                            onSelectionChanged!(n);
                          },
                        ),
                      for (final col in columns) cellBox(col.cell(rows[r]), col),
                    ],
                  ),
                ),
            ],
          );
    final bulkBar = !_selectable || nSel == 0
        ? null
        : Container(
            margin: const EdgeInsets.only(bottom: Km1Space.xs),
            padding: const EdgeInsets.symmetric(horizontal: Km1Space.sm, vertical: Km1Space.xs),
            decoration: BoxDecoration(color: c.brandTint, borderRadius: BorderRadius.circular(Km1Radius.md)),
            child: Wrap(
              spacing: Km1Space.xs,
              runSpacing: Km1Space.xs,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Semantics(
                  liveRegion: true,
                  child: Text('$nSel 件を選択中', style: Km1Text.body1Strong.copyWith(color: c.ink)),
                ),
                for (final a in bulkActions)
                  OutlinedButton(
                    onPressed: () => a.onPressed(sel.where(ids.contains).toSet()),
                    style: a.danger ? OutlinedButton.styleFrom(foregroundColor: c.dangerInk) : null,
                    child: Text(a.label),
                  ),
                TextButton.icon(onPressed: () => onSelectionChanged!(<Object>{}), icon: const Icon(Km1Icons.dismiss16, size: 16), label: const Text('選択を解除')),
              ],
            ),
          );
    return Semantics(
      container: true,
      label: caption,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (bulkBar != null) bulkBar,
          Container(
            decoration: BoxDecoration(
              border: Border.all(color: c.stroke),
              borderRadius: BorderRadius.circular(Km1Radius.md),
            ),
            clipBehavior: Clip.antiAlias,
            child: LayoutBuilder(
              builder: (context, box) {
                final w = box.maxWidth < minWidth ? minWidth : box.maxWidth;
                final table = SizedBox(
                  width: w,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(Km1Space.md, Km1Space.md, Km1Space.md, Km1Space.xs),
                        child: Semantics(
                          header: true,
                          child: Text(caption, style: Km1Text.body1Strong.copyWith(color: c.ink)),
                        ),
                      ),
                      Container(
                        decoration: BoxDecoration(
                          border: Border(bottom: BorderSide(color: c.strokeStrong)),
                        ),
                        child: header,
                      ),
                      body,
                    ],
                  ),
                );
                return box.maxWidth < minWidth ? SingleChildScrollView(scrollDirection: Axis.horizontal, child: table) : table;
              },
            ),
          ),
        ],
      ),
    );
  }
}

/// 一括操作 / Bulk action for selected rows
class Km1BulkAction {
  const Km1BulkAction({required this.label, required this.onPressed, this.danger = false});
  final String label;

  /// 選んだ行の ID が渡る。取り消せない操作は件数つきで確認する / Confirm irreversible actions with the count
  final void Function(Set<Object> ids) onPressed;
  final bool danger;
}

// ---------------------------------------------------------------------------
// Calendar — 月の表から日付を 1 つ選ぶ / Pick one date from a month grid
// ---------------------------------------------------------------------------

const List<String> _km1Weekdays = ['日', '月', '火', '水', '木', '金', '土'];

DateTime _day(DateTime d) => DateTime(d.year, d.month, d.day);

class Km1Calendar extends StatefulWidget {
  const Km1Calendar({super.key, this.value, required this.onChanged, this.marks = const {}, this.firstDate, this.lastDate, this.weekStart = DateTime.sunday, this.today, this.label});

  final DateTime? value;
  final ValueChanged<DateTime> onChanged;

  /// 日付ごとの予定の件数（時刻は無視）/ Event counts per day (time ignored)
  final Map<DateTime, int> marks;
  final DateTime? firstDate;
  final DateTime? lastDate;

  /// DateTime.sunday か DateTime.monday / Sunday or Monday
  final int weekStart;
  final DateTime? today;
  final String? label;

  @override
  State<Km1Calendar> createState() => _Km1CalendarState();
}

class _Km1CalendarState extends State<Km1Calendar> {
  late DateTime _focus = _day(widget.value ?? widget.today ?? DateTime.now());
  final Map<DateTime, FocusNode> _nodes = {};
  bool _moveFocus = false;

  @override
  void dispose() {
    for (final n in _nodes.values) {
      n.dispose();
    }
    super.dispose();
  }

  FocusNode _node(DateTime d) => _nodes.putIfAbsent(d, () => FocusNode());

  bool _out(DateTime d) => (widget.firstDate != null && d.isBefore(_day(widget.firstDate!))) || (widget.lastDate != null && d.isAfter(_day(widget.lastDate!)));

  void _go(DateTime d, {bool focus = true}) {
    if (_out(d)) return;
    setState(() {
      _focus = d;
      _moveFocus = focus;
    });
  }

  DateTime _shiftMonth(int n) {
    final first = DateTime(_focus.year, _focus.month + n, 1);
    final last = DateTime(first.year, first.month + 1, 0).day;
    return DateTime(first.year, first.month, _focus.day > last ? last : _focus.day);
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent e) {
    if (e is! KeyDownEvent && e is! KeyRepeatEvent) return KeyEventResult.ignored;
    final k = e.logicalKey;
    final dow = (_focus.weekday % 7 - widget.weekStart % 7 + 7) % 7;
    DateTime? to;
    if (k == LogicalKeyboardKey.arrowLeft) to = _focus.subtract(const Duration(days: 1));
    if (k == LogicalKeyboardKey.arrowRight) to = _focus.add(const Duration(days: 1));
    if (k == LogicalKeyboardKey.arrowUp) to = _focus.subtract(const Duration(days: 7));
    if (k == LogicalKeyboardKey.arrowDown) to = _focus.add(const Duration(days: 7));
    if (k == LogicalKeyboardKey.home) to = _focus.subtract(Duration(days: dow));
    if (k == LogicalKeyboardKey.end) to = _focus.add(Duration(days: 6 - dow));
    if (k == LogicalKeyboardKey.pageUp) to = _shiftMonth(-1);
    if (k == LogicalKeyboardKey.pageDown) to = _shiftMonth(1);
    if ((k == LogicalKeyboardKey.enter || k == LogicalKeyboardKey.space) && !_out(_focus)) {
      widget.onChanged(_focus);
      return KeyEventResult.handled;
    }
    if (to == null) return KeyEventResult.ignored;
    _go(_day(to));
    return KeyEventResult.handled;
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final t = context.km1Target;
    final today = _day(widget.today ?? DateTime.now());
    final sel = widget.value == null ? null : _day(widget.value!);
    final marks = {for (final e in widget.marks.entries) _day(e.key): e.value};
    final first = DateTime(_focus.year, _focus.month, 1);
    final lead = (first.weekday % 7 - widget.weekStart % 7 + 7) % 7;
    final days = DateTime(_focus.year, _focus.month + 1, 0).day;
    final cells = <DateTime?>[for (var i = 0; i < lead; i++) null, for (var d = 1; d <= days; d++) DateTime(_focus.year, _focus.month, d)];
    while (cells.length % 7 != 0) {
      cells.add(null);
    }
    if (_moveFocus) {
      _moveFocus = false;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _node(_focus).requestFocus();
      });
    }
    final title = '${_focus.year}年${_focus.month}月';
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            IconButton(
              tooltip: '前の月',
              onPressed: () => _go(_shiftMonth(-1), focus: false),
              icon: const Km1BIcon(Km1BIconName.chevronLeft, size: Km1Size.iconSm, inherit: true),
            ),
            SizedBox(
              width: t * 5,
              child: Semantics(
                liveRegion: true,
                header: true,
                child: Text(
                  title,
                  textAlign: TextAlign.center,
                  style: Km1Text.subtitle2.copyWith(color: c.ink),
                ),
              ),
            ),
            IconButton(
              tooltip: '次の月',
              onPressed: () => _go(_shiftMonth(1), focus: false),
              icon: const Km1BIcon(Km1BIconName.chevronRight, size: Km1Size.iconSm, inherit: true),
            ),
          ],
        ),
        ExcludeSemantics(
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < 7; i++)
                SizedBox(
                  width: t,
                  height: 32,
                  child: Center(
                    child: Text(
                      _km1Weekdays[(i + widget.weekStart) % 7],
                      style: Km1Text.caption1.copyWith(height: 16 / 12, color: c.inkSecondary),
                    ),
                  ),
                ),
            ],
          ),
        ),
        Focus(
          skipTraversal: true,
          onKeyEvent: _onKey,
          child: Semantics(
            label: '${widget.label == null ? '' : '${widget.label} '}$title',
            container: true,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                for (var w = 0; w < cells.length; w += 7)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [for (final d in cells.sublist(w, w + 7)) SizedBox(width: t, height: t, child: d == null ? null : _dayCell(c, d, d == today, d == sel, d == _focus, marks[d] ?? 0))],
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _dayCell(Km1Colors c, DateTime d, bool isToday, bool isSel, bool isFocus, int mark) {
    final dis = _out(d);
    final label = '${d.month}月${d.day}日（${_km1Weekdays[d.weekday % 7]}）${isToday ? ' 今日' : ''}${mark > 0 ? ' 予定 $mark 件' : ''}';
    return Semantics(
      button: true,
      selected: isSel,
      enabled: !dis,
      label: label,
      child: ExcludeSemantics(
        child: Focus(
          focusNode: _node(d),
          canRequestFocus: !dis,
          skipTraversal: !isFocus,
          child: Builder(
            builder: (context) {
              final focused = Focus.of(context).hasPrimaryFocus;
              return GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: dis
                    ? null
                    : () {
                        _go(d, focus: false);
                        widget.onChanged(d);
                      },
                child: Center(
                  child: Container(
                    width: 32,
                    height: 32,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: isSel ? c.brand : Colors.transparent,
                      border: Border.all(color: focused ? c.focusRing : (isSel || isToday ? c.brandStroke : Colors.transparent), width: focused ? 2 : 1),
                    ),
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        Text(
                          '${d.day}',
                          style: (isSel || isToday ? Km1Text.body1Strong : Km1Text.body1).copyWith(
                            color: dis ? c.inkDisabled : (isSel ? c.onBrand : c.ink),
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                        if (mark > 0)
                          Positioned(
                            bottom: 3,
                            child: Container(
                              width: 4,
                              height: 4,
                              decoration: BoxDecoration(shape: BoxShape.circle, color: isSel ? c.onBrand : c.ink),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Timetable — 曜日 × 時限の時間割 / Weekday-by-period timetable
// ---------------------------------------------------------------------------

class Km1Period {
  const Km1Period(this.label, {this.time});
  final String label;
  final String? time;
}

class Km1Slot {
  const Km1Slot({required this.day, required this.period, required this.title, this.sub, this.color = Km1Category.blue, this.pattern});

  /// 0 始まりの列と行 / Zero-based column and row
  final int day;
  final int period;
  final String title;
  final String? sub;

  /// 分類色（Km1Category）。帯と淡い塗りだけに使う / Category color: bar and tint only
  final Color color;

  /// 分類の模様。渡すと題名の前にしるしが出る / Category pattern; shows a mark before the title
  final Km1Pattern? pattern;
}

class Km1Timetable extends StatelessWidget {
  const Km1Timetable({super.key, required this.caption, required this.periods, required this.slots, this.days = const ['月', '火', '水', '木', '金'], this.today, this.onSelect, this.minWidth = 560});

  final String caption;
  final List<Km1Period> periods;
  final List<Km1Slot> slots;
  final List<String> days;

  /// 今日の列（0 始まり）/ Today's column, zero-based
  final int? today;

  /// 渡すとコマが押せる。押したらプレビューを出す / Makes slots pressable; open a preview
  final ValueChanged<Km1Slot>? onSelect;
  final double minWidth;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final b = Theme.of(context).brightness;
    final map = {for (final s in slots) '${s.day}-${s.period}': s};
    final border = BorderSide(color: c.strokeSubtle);
    TableRow headRow() => TableRow(
      decoration: BoxDecoration(
        border: Border(bottom: BorderSide(color: c.strokeStrong)),
      ),
      children: [
        const SizedBox(height: 32),
        for (var i = 0; i < days.length; i++)
          Semantics(
            header: true,
            label: i == today ? '${days[i]}（今日）' : days[i],
            child: ExcludeSemantics(
              child: Container(
                height: 32,
                alignment: Alignment.center,
                decoration: i == today
                    ? BoxDecoration(
                        border: Border(bottom: BorderSide(color: c.brandStroke, width: 2)),
                      )
                    : null,
                child: Text(days[i], style: Km1Text.body1Strong.copyWith(color: i == today ? c.brandInk : c.inkSecondary)),
              ),
            ),
          ),
      ],
    );
    Widget slot(Km1Slot s) {
      final box = Container(
        constraints: const BoxConstraints(minHeight: 48),
        padding: const EdgeInsets.fromLTRB(Km1Space.sm, Km1Space.xs, Km1Space.sm, Km1Space.xs),
        decoration: BoxDecoration(
          color: Km1Category.tint(s.color, b),
          borderRadius: BorderRadius.circular(Km1Radius.md),
          border: Border(
            left: BorderSide(color: s.color, width: Km1Size.strokeAccent),
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (s.pattern != null) ...[Km1CategoryMark(color: s.color, pattern: s.pattern!), const SizedBox(width: Km1Space.xs)],
                Flexible(
                  child: Text(s.title, style: Km1Text.body1Strong.copyWith(color: c.ink)),
                ),
              ],
            ),
            if (s.sub != null) Text(s.sub!, style: Km1Text.caption1.copyWith(color: c.ink)),
          ],
        ),
      );
      final label = '${days[s.day]}曜 ${periods[s.period].label} ${s.title}${s.sub == null ? '' : '、${s.sub}'}';
      if (onSelect == null)
        return Semantics(
          label: label,
          child: ExcludeSemantics(child: box),
        );
      return Semantics(
        button: true,
        label: label,
        child: ExcludeSemantics(
          child: InkWell(onTap: () => onSelect!(s), borderRadius: BorderRadius.circular(Km1Radius.md), child: box),
        ),
      );
    }

    final table = Table(
      columnWidths: {0: const FixedColumnWidth(104), for (var i = 1; i <= days.length; i++) i: const FlexColumnWidth()},
      border: TableBorder(horizontalInside: border, verticalInside: border),
      defaultVerticalAlignment: TableCellVerticalAlignment.top,
      children: [
        headRow(),
        for (var p = 0; p < periods.length; p++)
          TableRow(
            children: [
              Padding(
                padding: const EdgeInsets.all(Km1Space.xs),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(periods[p].label, style: Km1Text.body1Strong.copyWith(color: c.ink)),
                    if (periods[p].time != null) Text(periods[p].time!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                  ],
                ),
              ),
              for (var d = 0; d < days.length; d++)
                Container(
                  constraints: const BoxConstraints(minHeight: 56),
                  padding: const EdgeInsets.all(Km1Space.xs),
                  child: map['$d-$p'] == null ? Semantics(label: '空き', child: const SizedBox.shrink()) : slot(map['$d-$p']!),
                ),
            ],
          ),
      ],
    );
    return Semantics(
      container: true,
      label: caption,
      child: Container(
        decoration: BoxDecoration(
          border: Border.all(color: c.stroke),
          borderRadius: BorderRadius.circular(Km1Radius.md),
        ),
        clipBehavior: Clip.antiAlias,
        child: LayoutBuilder(
          builder: (context, box) {
            // 1 日の列は 128 より狭くしない（5 字の授業名が 1 行に入る。Web と同じ。D37）/ day columns never below 128 (same as Web)
            final need = 104 + days.length * 128.0;
            final minW = minWidth > need ? minWidth : need;
            final w = box.maxWidth < minW ? minW : box.maxWidth;
            final content = SizedBox(
              width: w,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.all(Km1Space.md),
                    child: Semantics(
                      header: true,
                      child: Text(caption, style: Km1Text.body1Strong.copyWith(color: c.ink)),
                    ),
                  ),
                  table,
                ],
              ),
            );
            return box.maxWidth < minW ? SingleChildScrollView(scrollDirection: Axis.horizontal, child: content) : content;
          },
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// FileList — 選んだファイルの一覧と「ファイルを選ぶ」ボタン
// Chosen files plus a pick button. Picking itself is the app's job
// (e.g. the file_picker package), so KM1 has no plugin dependency.
// ---------------------------------------------------------------------------

class Km1File {
  const Km1File(this.name, this.size);
  final String name;

  /// バイト数 / Bytes
  final int size;
}

String km1FormatSize(int b) {
  if (b < 1024) return '$b B';
  if (b < 1024 * 1024) return '${(b / 1024).toStringAsFixed(1)} KB';
  return '${(b / 1024 / 1024).toStringAsFixed(1)} MB';
}

class Km1FileList extends StatelessWidget {
  const Km1FileList({super.key, required this.label, required this.files, required this.onPick, required this.onRemove, this.hint, this.error, this.required = false});

  final String label;
  final List<Km1File> files;

  /// ファイルを選ぶ処理（file_picker など）/ Opens the picker (file_picker etc.)
  final VoidCallback onPick;
  final ValueChanged<int> onRemove;

  /// 受け付ける形式と大きさを書く（「PDF・画像、10 MB まで」）/ Accepted formats and size
  final String? hint;
  final String? error;
  final bool required;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text.rich(
          TextSpan(
            children: [
              TextSpan(text: label),
              if (required)
                TextSpan(
                  text: ' ※必須',
                  style: TextStyle(color: c.dangerInk),
                ),
            ],
          ),
          style: Km1Text.body1Strong.copyWith(color: c.ink),
        ),
        if (hint != null) Text(hint!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
        const SizedBox(height: Km1Space.xs),
        Container(
          padding: const EdgeInsets.all(Km1Space.lg),
          decoration: BoxDecoration(
            border: Border.all(color: error != null ? c.dangerInk : c.strokeStrong),
            borderRadius: BorderRadius.circular(Km1Radius.md),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              ExcludeSemantics(
                child: Km1BIcon(Km1BIconName.upload, size: Km1Size.iconMd, color: c.inkSecondary),
              ),
              const SizedBox(width: Km1Space.sm),
              OutlinedButton(
                onPressed: onPick,
                child: Text('ファイルを選ぶ', semanticsLabel: '$label、ファイルを選ぶ'),
              ),
            ],
          ),
        ),
        for (var i = 0; i < files.length; i++)
          Padding(
            padding: const EdgeInsets.only(top: Km1Space.xs),
            child: Container(
              padding: const EdgeInsets.only(left: Km1Space.sm),
              decoration: BoxDecoration(
                border: Border.all(color: c.stroke),
                borderRadius: BorderRadius.circular(Km1Radius.md),
              ),
              child: Row(
                children: [
                  ExcludeSemantics(
                    child: Km1BIcon(Km1BIconName.document, size: Km1Size.iconMd, color: c.inkSecondary),
                  ),
                  const SizedBox(width: Km1Space.sm),
                  Expanded(
                    child: Text(files[i].name, style: Km1Text.body1.copyWith(color: c.ink)),
                  ),
                  Text(km1FormatSize(files[i].size), style: Km1Text.body1.copyWith(color: c.inkSecondary)),
                  IconButton(
                    tooltip: '${files[i].name} を外す',
                    onPressed: () => onRemove(i),
                    icon: const Km1BIcon(Km1BIconName.dismiss, size: Km1Size.iconSm, inherit: true),
                  ),
                ],
              ),
            ),
          ),
        if (error != null)
          Padding(
            padding: const EdgeInsets.only(top: Km1Space.xxs),
            child: Text(error!, style: Km1Text.caption1.copyWith(color: c.dangerInk)),
          ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Avatar — 人や場所を頭文字で示す / Initials for a person or place
// ---------------------------------------------------------------------------

enum Km1AvatarSize { sm, md, lg }

class Km1Avatar extends StatelessWidget {
  const Km1Avatar({super.key, required this.name, this.size = Km1AvatarSize.md, this.color, this.image, this.decorative = false});
  final String name;
  final Km1AvatarSize size;

  /// 省くと名前から Km1Category の色を決める / Defaults to a category color from the name
  final Color? color;
  final ImageProvider? image;

  /// すぐ横に名前があるときは true（二重に読ませない）/ true when the name is already next to it
  final bool decorative;

  String get _initials {
    final n = name.trim();
    if (n.isEmpty) return '';
    final ascii = n.codeUnitAt(0) < 128;
    if (!ascii) return n.replaceAll(RegExp(r'\s'), '').substring(0, 1);
    return n.split(RegExp(r'\s+')).where((w) => w.isNotEmpty).map((w) => w[0]).take(2).join().toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final b = Theme.of(context).brightness;
    var hash = 0;
    for (final u in name.codeUnits) {
      hash = (hash * 31 + u) % 997;
    }
    final base = color ?? Km1Category.all[hash % Km1Category.all.length];
    final px = switch (size) {
      Km1AvatarSize.sm => 24.0,
      Km1AvatarSize.md => 32.0,
      Km1AvatarSize.lg => 48.0,
    };
    final font = switch (size) {
      Km1AvatarSize.sm => 10.0,
      Km1AvatarSize.md => 12.0,
      Km1AvatarSize.lg => 16.0,
    };
    final avatar = Container(
      width: px,
      height: px,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: Km1Category.tint(base, b),
        border: Border.all(color: base.withValues(alpha: .5)),
        image: image == null ? null : DecorationImage(image: image!, fit: BoxFit.cover),
      ),
      child: image == null
          ? Text(
              _initials,
              style: TextStyle(fontSize: font, fontWeight: FontWeight.w600, color: c.ink),
            )
          : null,
    );
    if (decorative) return ExcludeSemantics(child: avatar);
    return Semantics(
      label: name,
      image: true,
      child: ExcludeSemantics(child: avatar),
    );
  }
}

// ---------------------------------------------------------------------------
// TimeGrid — 1 日・1 週間の予定表 / Day or week schedule on a time axis
// ---------------------------------------------------------------------------

class Km1TimeGridEvent {
  const Km1TimeGridEvent({
    required this.day,
    required this.title,
    this.start,
    this.end,
    this.sub,
    this.color = Km1Category.blue,
    this.pattern,
    this.allDay = false,
    this.deadline = false,
    this.tentative = false,
  });

  /// days の位置（0 始まり）/ Index into days
  final int day;
  final String title;

  /// 0:00 からの分 / Minutes from 0:00
  final int? start;
  final int? end;
  final String? sub;
  final Color color;

  /// 分類の模様 / Category pattern
  final Km1Pattern? pattern;

  /// 0:00 ちょうどの締め切りは前日の終日として渡す / A 0:00 deadline is all-day on the previous day
  final bool allDay;

  /// 時刻つきの締め切り（start だけ）/ Timed deadline (start only)
  final bool deadline;
  final bool tentative;
}

String _km1Hm(int m) => '${m ~/ 60}:${(m % 60).toString().padLeft(2, '0')}';

class Km1TimeGrid extends StatelessWidget {
  const Km1TimeGrid({super.key, required this.label, required this.days, required this.events, this.startHour = 8, this.endHour = 22, this.hourHeight, this.now, this.onSelect});

  final String label;

  /// 見出し（「11/12（木）」）/ Day labels
  final List<String> days;
  final List<Km1TimeGridEvent> events;
  final int startHour;
  final int endHour;

  /// 省くとスマホ 64・PC 56 / Defaults to 64 on touch, 56 on PC
  final double? hourHeight;

  /// 現在時刻の線を出す列と時刻 / Column and time for the current-time line
  final ({int day, int minute})? now;

  /// 短い予定は文字が切れるので、押したらプレビューを出す / Open a preview: short events truncate
  final ValueChanged<Km1TimeGridEvent>? onSelect;

  String _semantic(Km1TimeGridEvent e) {
    // 見えている文字の順（題名・時刻・補足）のあとに日付（WCAG 2.5.3）/ visible text in order, then the day
    final timed = !e.deadline && !e.allDay;
    final vis = '${e.title}${timed ? ' ${_km1Hm(e.start ?? 0)}〜${_km1Hm(e.end ?? 0)}' : ''}${e.sub == null ? '' : ' ${e.sub}'}';
    final tail = e.allDay ? ' 終日' : (e.deadline ? ' ${_km1Hm(e.start ?? 0)} 締め切り' : '');
    return '$vis、${days[e.day]}$tail';
  }

  Widget _event(BuildContext context, Km1TimeGridEvent e, {bool compact = false}) {
    final c = context.km1;
    final b = Theme.of(context).brightness;
    final barColor = e.deadline ? c.warningInk : e.color;
    final fill = e.deadline ? c.warningTint : Km1Category.tint(e.color, b);
    final content = Container(
      padding: EdgeInsets.fromLTRB(Km1Space.sm, compact ? 0 : 2, Km1Space.xs, compact ? 0 : 2),
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(Km1Radius.sm),
        border: Border(
          left: BorderSide(color: barColor, width: Km1Size.strokeAccent),
        ),
      ),
      foregroundDecoration: e.tentative ? _Km1Hatch(e.color.withValues(alpha: .4)) : null,
      clipBehavior: Clip.hardEdge,
      child: compact || e.deadline || e.allDay
          ? Row(
              children: [
                if (e.deadline) ...[Icon(Km1Icons.flag16Filled, size: Km1Size.iconSm, color: c.warningInk), const SizedBox(width: Km1Space.xs)],
                Expanded(
                  child: Text(
                    e.title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Km1Text.caption1.copyWith(height: 16 / 12, color: c.ink, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    if (e.pattern != null) ...[Km1CategoryMark(color: e.color, pattern: e.pattern!), const SizedBox(width: Km1Space.xs)],
                    Expanded(
                      child: Text(
                        e.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Km1Text.caption1.copyWith(height: 16 / 12, color: c.ink, fontWeight: FontWeight.w600),
                      ),
                    ),
                  ],
                ),
                Text(
                  '${_km1Hm(e.start ?? 0)}〜${_km1Hm(e.end ?? 0)}',
                  maxLines: 1,
                  overflow: TextOverflow.clip,
                  style: Km1Text.caption1.copyWith(height: 16 / 12, color: c.ink),
                ),
                if (e.sub != null)
                  Text(
                    e.sub!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Km1Text.caption1.copyWith(height: 16 / 12, color: c.ink),
                  ),
              ],
            ),
    );
    final label = _semantic(e);
    if (onSelect == null)
      return Semantics(
        label: label,
        child: ExcludeSemantics(child: content),
      );
    return Semantics(
      button: true,
      label: label,
      child: ExcludeSemantics(
        child: InkWell(onTap: () => onSelect!(e), borderRadius: BorderRadius.circular(Km1Radius.sm), child: content),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final hh = hourHeight ?? (Km1Theme.isTouch ? 64.0 : 56.0);
    final ppm = hh / 60;
    final s0 = startHour * 60, e0 = endHour * 60;
    const hoursWidth = 56.0;
    final allDay = events.where((e) => e.allDay).toList();
    final total = (endHour - startHour) * hh;

    Widget dayColumn(int d) {
      // 締め切りは見えている高さ（24）を時間の幅として、ほかの予定と同じ列分けに入れる（Web と同じ。D40）
      // Deadlines take their visible 24px as a time span and join the same column split (same as Web)
      final half = 12 / ppm;
      double from(Km1TimeGridEvent e) => e.deadline ? e.start! - half : e.start!.toDouble();
      double to(Km1TimeGridEvent e) => e.deadline ? e.start! + half : e.end!.toDouble();
      final timed = events.where((e) => e.day == d && !e.allDay && e.start != null && (e.deadline ? (e.start! >= s0 && e.start! < e0) : e.end != null)).toList()
        ..sort((a, b) => from(a).compareTo(from(b)) != 0 ? from(a).compareTo(from(b)) : to(b).compareTo(to(a)));
      // 重なる予定を横に並べる / Lay out overlapping events side by side
      final col = <Km1TimeGridEvent, int>{};
      final cols = <Km1TimeGridEvent, int>{};
      var cluster = <Km1TimeGridEvent>[];
      var clusterEnd = -1.0;
      void flush() {
        final ends = <double>[];
        for (final e in cluster) {
          var i = 0;
          while (i < ends.length && ends[i] > from(e)) {
            i++;
          }
          if (i == ends.length) {
            ends.add(to(e));
          } else {
            ends[i] = to(e);
          }
          col[e] = i;
        }
        for (final e in cluster) {
          cols[e] = ends.length;
        }
        cluster = [];
      }

      for (final e in timed) {
        if (cluster.isNotEmpty && from(e) >= clusterEnd) flush();
        cluster.add(e);
        if (to(e) > clusterEnd) clusterEnd = to(e);
      }
      if (cluster.isNotEmpty) flush();
      final isToday = now != null && now!.day == d;
      return Semantics(
        container: true,
        label: isToday ? '${days[d]}（今日）' : days[d],
        child: LayoutBuilder(
          builder: (context, box) {
            final w = box.maxWidth;
            return SizedBox(
              height: total,
              child: Stack(
                clipBehavior: Clip.none,
                children: [
                  for (final e in timed.where((e) => !e.deadline))
                    if (e.end! > s0 && e.start! < e0)
                      Positioned(
                        top: (e.start!.clamp(s0, e0) - s0) * ppm,
                        height: ((e.end!.clamp(s0, e0) - e.start!.clamp(s0, e0)) * ppm).clamp(20.0, total),
                        left: w / cols[e]! * col[e]! + 2,
                        width: w / cols[e]! - 4,
                        child: _event(context, e),
                      ),
                  for (final e in timed.where((e) => e.deadline))
                    Positioned(top: (e.start! - s0) * ppm - 12, height: 24, left: w / cols[e]! * col[e]! + 2, width: w / cols[e]! - 4, child: _event(context, e, compact: true)),
                  if (isToday && now!.minute >= s0 && now!.minute <= e0)
                    Positioned(
                      top: (now!.minute - s0) * ppm - 1,
                      left: 0,
                      right: 0,
                      child: Semantics(
                        label: '現在 ${_km1Hm(now!.minute)}',
                        child: ExcludeSemantics(child: Container(height: 2, color: c.dangerInk)),
                      ),
                    ),
                ],
              ),
            );
          },
        ),
      );
    }

    final grid = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // 見出し / Day headings
        ExcludeSemantics(
          child: Container(
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: c.strokeStrong)),
            ),
            child: Row(
              children: [
                const SizedBox(width: hoursWidth),
                for (var d = 0; d < days.length; d++)
                  Expanded(
                    child: Container(
                      height: 36,
                      alignment: Alignment.center,
                      decoration: now?.day == d
                          ? BoxDecoration(
                              border: Border(bottom: BorderSide(color: c.brandStroke, width: 2)),
                            )
                          : null,
                      child: Text(days[d], style: Km1Text.body1Strong.copyWith(color: now?.day == d ? c.brandInk : c.inkSecondary)),
                    ),
                  ),
              ],
            ),
          ),
        ),
        // 終日 / All-day row
        if (allDay.isNotEmpty)
          Container(
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: c.strokeStrong)),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SizedBox(
                  width: hoursWidth,
                  child: Padding(
                    padding: const EdgeInsets.all(Km1Space.xs),
                    child: ExcludeSemantics(
                      child: Text(
                        '終日',
                        textAlign: TextAlign.right,
                        style: Km1Text.caption1.copyWith(color: c.inkSecondary),
                      ),
                    ),
                  ),
                ),
                for (var d = 0; d < days.length; d++)
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.all(2),
                      child: Column(
                        children: [
                          for (final e in allDay.where((e) => e.day == d))
                            Padding(
                              padding: const EdgeInsets.only(bottom: 2),
                              child: SizedBox(height: 24, child: _event(context, e, compact: true)),
                            ),
                        ],
                      ),
                    ),
                  ),
              ],
            ),
          ),
        // 時刻の軸 / Time axis
        Expanded(
          child: SingleChildScrollView(
            child: SizedBox(
              height: total,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: hoursWidth,
                    child: ExcludeSemantics(
                      child: Stack(
                        children: [
                          for (var hr = startHour; hr < endHour; hr++)
                            Positioned(
                              top: (hr - startHour) * hh + (hr == startHour ? 0 : -8),
                              right: Km1Space.xs,
                              child: Text(
                                '$hr:00',
                                style: Km1Text.caption1.copyWith(height: 16 / 12, color: c.inkSecondary),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  for (var d = 0; d < days.length; d++)
                    Expanded(
                      child: CustomPaint(
                        painter: _Km1HourLines(hh: hh, line: c.strokeSubtle),
                        child: dayColumn(d),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),
      ],
    );

    return Semantics(
      container: true,
      label: label,
      child: Container(
        decoration: BoxDecoration(
          border: Border.all(color: c.stroke),
          borderRadius: BorderRadius.circular(Km1Radius.md),
        ),
        clipBehavior: Clip.antiAlias,
        child: LayoutBuilder(
          builder: (context, box) {
            final minW = hoursWidth + days.length * 128.0; // 1 日の列は 128 以上（Web・時間割と同じ。D37）/ 128 per day, same as Web and Timetable
            if (days.length == 1 || box.maxWidth >= minW) return grid;
            return SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: SizedBox(width: minW, height: box.maxHeight, child: grid),
            );
          },
        ),
      ),
    );
  }
}

/// 30 分ごとの横線と左の縦線 / Half-hour lines and the left border
class _Km1HourLines extends CustomPainter {
  _Km1HourLines({required this.hh, required this.line});
  final double hh;
  final Color line;

  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = line
      ..strokeWidth = 1;
    for (var y = 0.0; y <= size.height; y += hh / 2) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), p);
    }
    canvas.drawLine(Offset.zero, Offset(0, size.height), p);
  }

  @override
  bool shouldRepaint(_Km1HourLines old) => old.hh != hh || old.line != line;
}

/// 仮の予定の斜線 / Hatching for tentative events
class _Km1Hatch extends Decoration {
  const _Km1Hatch(this.color);
  final Color color;

  @override
  BoxPainter createBoxPainter([VoidCallback? onChanged]) => _Km1HatchPainter(color);
}

class _Km1HatchPainter extends BoxPainter {
  _Km1HatchPainter(this.color);
  final Color color;

  @override
  void paint(Canvas canvas, Offset offset, ImageConfiguration configuration) {
    final size = configuration.size;
    if (size == null) return;
    final rect = offset & size;
    final p = Paint()
      ..color = color
      ..strokeWidth = 2;
    canvas.save();
    canvas.clipRect(rect);
    for (var x = -size.height; x < size.width; x += 8) {
      canvas.drawLine(Offset(rect.left + x, rect.bottom), Offset(rect.left + x + size.height, rect.top), p);
    }
    canvas.restore();
  }
}

/// 読み上げで知らせる（新旧の Flutter で動く書き方）/ Announce to screen readers on old and new Flutter
void _km1Announce(BuildContext context, String message) {
  // ignore: deprecated_member_use
  SemanticsService.announce(message, Directionality.of(context));
}

// ---------------------------------------------------------------------------
// TagPicker — 候補から複数を選ぶ / Pick several options as tags
// ---------------------------------------------------------------------------

class Km1Option {
  const Km1Option(this.value, this.label);
  final String value;
  final String label;
}

class Km1TagPicker extends StatefulWidget {
  const Km1TagPicker({super.key, required this.label, required this.options, required this.value, required this.onChanged, this.hint, this.error, this.max, this.placeholder});

  final String label;
  final List<Km1Option> options;

  /// 選んだ value の一覧 / Selected values
  final List<String> value;
  final ValueChanged<List<String>> onChanged;
  final String? hint;
  final String? error;

  /// 上限。超えたら止めずに知らせる / Limit; exceeding it is announced
  final int? max;
  final String? placeholder;

  @override
  State<Km1TagPicker> createState() => _Km1TagPickerState();
}

class _Km1TagPickerState extends State<Km1TagPicker> {
  TextEditingController? _text;
  FocusNode? _focus;
  String? _notice;

  String _label(String v) {
    for (final o in widget.options) {
      if (o.value == v) return o.label;
    }
    return v;
  }

  void _add(Km1Option o) {
    if (widget.max != null && widget.value.length >= widget.max!) {
      setState(() => _notice = '選べるのは ${widget.max} 個までです');
      _km1Announce(context, _notice!);
      return;
    }
    widget.onChanged([...widget.value, o.value]);
    _km1Announce(context, '${o.label} を追加しました');
    _text?.clear();
    setState(() => _notice = null);
    _focus?.requestFocus();
  }

  void _remove(String v) {
    widget.onChanged(widget.value.where((x) => x != v).toList());
    _km1Announce(context, '${_label(v)} を外しました');
    _focus?.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final t = context.km1Target;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(widget.label, style: Km1Text.body1Strong.copyWith(color: c.ink)),
        if (widget.hint != null) Text(widget.hint!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
        const SizedBox(height: Km1Space.xs),
        if (widget.value.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: Km1Space.xs),
            child: Wrap(
              spacing: Km1Space.xs,
              runSpacing: Km1Space.xs,
              children: [
                for (final v in widget.value)
                  Container(
                    padding: const EdgeInsets.only(left: Km1Space.sm),
                    decoration: BoxDecoration(
                      color: c.surfaceSunken,
                      border: Border.all(color: c.strokeStrong),
                      borderRadius: BorderRadius.circular(Km1Radius.md),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_label(v), style: Km1Text.body1.copyWith(color: c.ink)),
                        IconButton(
                          tooltip: '${_label(v)} を外す',
                          constraints: BoxConstraints(minWidth: t, minHeight: t),
                          onPressed: () => _remove(v),
                          icon: const Km1BIcon(Km1BIconName.dismiss, size: Km1Size.iconSm, inherit: true),
                        ),
                      ],
                    ),
                  ),
              ],
            ),
          ),
        Autocomplete<Km1Option>(
          displayStringForOption: (o) => o.label,
          optionsBuilder: (v) {
            final q = v.text.toLowerCase();
            return widget.options.where((o) => !widget.value.contains(o.value) && (q.isEmpty || o.label.toLowerCase().contains(q)));
          },
          onSelected: _add,
          fieldViewBuilder: (context, controller, focusNode, onSubmitted) {
            _text = controller;
            _focus = focusNode;
            return TextField(
              controller: controller,
              focusNode: focusNode,
              onSubmitted: (_) => onSubmitted(),
              style: Theme.of(context).textTheme.bodyLarge,
              decoration: InputDecoration(
                hintText: widget.placeholder,
                errorText: widget.error ?? _notice,
                prefixIcon: const Km1BIcon(Km1BIconName.tag, size: Km1Size.iconMd, inherit: true),
              ),
            );
          },
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// SortableList — 順番を入れ替えられる一覧
// Reorderable list: drag handle, up/down buttons (WCAG 2.5.7), announcements
// ---------------------------------------------------------------------------

class Km1SortItem {
  const Km1SortItem({required this.id, required this.label, this.sub});
  final String id;
  final String label;
  final String? sub;
}

class Km1SortableList extends StatelessWidget {
  const Km1SortableList({super.key, required this.label, required this.items, required this.onChanged, this.density = Km1Density.regular});
  final String label;
  final List<Km1SortItem> items;
  final ValueChanged<List<Km1SortItem>> onChanged;

  /// 密度（既定 regular）。項目の間だけが変わる。つまみと上下のボタンは操作領域を保つ。
  /// Density (default regular): only the gap between items changes; grip and move buttons keep their hit area.
  final Km1Density density;

  void _move(BuildContext context, int from, int to) {
    if (to < 0 || to >= items.length || from == to) return;
    final n = [...items];
    final x = n.removeAt(from);
    n.insert(to, x);
    onChanged(n);
    _km1Announce(context, '${x.label} を ${to + 1} 番目に移動しました（全 ${items.length} 件）');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Semantics(
      container: true,
      label: label,
      child: ReorderableListView.builder(
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        buildDefaultDragHandles: false,
        itemCount: items.length,
        // 新しい Flutter では onReorderItem が後継。3.27 でも動くよう onReorder を使う。
        // onReorderItem replaces this on newer Flutter; onReorder keeps 3.27 working.
        // ignore: deprecated_member_use
        onReorder: (from, to) => _move(context, from, to > from ? to - 1 : to),
        itemBuilder: (context, i) {
          final it = items[i];
          return Padding(
            key: ValueKey(it.id),
            padding: EdgeInsets.only(bottom: density.itemGap / 2),
            child: Container(
              decoration: BoxDecoration(
                color: c.surface,
                border: Border.all(color: c.stroke),
                borderRadius: BorderRadius.circular(Km1Radius.md),
              ),
              child: Row(
                children: [
                  ReorderableDragStartListener(
                    index: i,
                    child: Semantics(
                      label: '${it.label}（${i + 1} / ${items.length}）、ドラッグで並べ替え',
                      child: ExcludeSemantics(
                        child: SizedBox(
                          width: context.km1Target,
                          height: context.km1Target,
                          child: Km1BIcon(Km1BIconName.drag, size: Km1Size.iconMd, color: c.inkSecondary),
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: Km1Space.xs),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(it.label, style: Km1Text.body1.copyWith(color: c.ink)),
                          if (it.sub != null) Text(it.sub!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                        ],
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '${it.label} を上へ',
                    onPressed: i == 0 ? null : () => _move(context, i, i - 1),
                    icon: const Km1BIcon(Km1BIconName.arrowUp, size: Km1Size.iconSm, inherit: true),
                  ),
                  IconButton(
                    tooltip: '${it.label} を下へ',
                    onPressed: i == items.length - 1 ? null : () => _move(context, i, i + 1),
                    icon: const Km1BIcon(Km1BIconName.arrowDown, size: Km1Size.iconSm, inherit: true),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Forms（KM1-PAT-001）— フォームの並べ方 / Form layout
// 欄の確かめ方: Form(autovalidateMode: AutovalidateMode.onUnfocus) で「離れたら確かめる」。
// 送信時は formKey.currentState!.validate()。隠れた欄はツリーから外すので検証されない。
// Validation: Form(autovalidateMode: AutovalidateMode.onUnfocus) validates on blur;
// call formKey.currentState!.validate() on submit. Hidden fields leave the tree, so they are not validated.
// 入力値は TextEditingController を親で持てば、欄を隠しても残る。
// Keep TextEditingControllers in the parent so values survive while a field is hidden.
// ---------------------------------------------------------------------------

/// ページのフォームか、ダイアログ・ドロワーの中か / Page form or contained (dialog, drawer)
enum Km1FormDensity { page, contained }

double _km1FieldGap(Km1FormDensity d) => d == Km1FormDensity.page ? Km1Space.xxl : Km1Space.lg;
double _km1GroupGap(Km1FormDensity d) => d == Km1FormDensity.page ? Km1Space.xxxl + Km1Space.lg : Km1Space.xxxl;

/// フォーム全体の器。最大 720px・左寄せ、グループの間を広く取る。
/// Form shell: max 720px, left-aligned, wide gaps between groups.
class Km1Form extends StatelessWidget {
  const Km1Form({super.key, required this.children, this.density = Km1FormDensity.page, this.formKey});

  final List<Widget> children;
  final Km1FormDensity density;
  final GlobalKey<FormState>? formKey;

  @override
  Widget build(BuildContext context) {
    final gap = _km1GroupGap(density);
    final body = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      if (i > 0) body.add(SizedBox(height: gap));
      body.add(children[i]);
    }
    return Align(
      alignment: AlignmentDirectional.topStart,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: density == Km1FormDensity.page ? 720 : double.infinity),
        child: Form(
          key: formKey,
          autovalidateMode: AutovalidateMode.onUnfocus,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: body),
        ),
      ),
    );
  }
}

/// 見出し付きのまとまり。枠や背景は付けない。
/// A titled cluster with no border or background.
class Km1FormGroup extends StatelessWidget {
  const Km1FormGroup({super.key, required this.title, this.description, required this.children, this.density = Km1FormDensity.page});

  final String title;
  final String? description;
  final List<Widget> children;
  final Km1FormDensity density;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final gap = _km1FieldGap(density);
    final body = <Widget>[];
    for (var i = 0; i < children.length; i++) {
      if (i > 0) body.add(SizedBox(height: gap));
      body.add(children[i]);
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          header: true,
          child: Text(title, style: Km1Text.subtitle2.copyWith(color: c.ink)),
        ),
        if (description != null) ...[const SizedBox(height: Km1Space.xs), Text(description!, style: Km1Text.body1Para.copyWith(color: c.inkSecondary))],
        const SizedBox(height: Km1Space.md),
        ...body,
      ],
    );
  }
}

/// FormGrid の中で行の全幅を使う子 / A child that spans the whole row in Km1FormGrid
class Km1FullSpan extends StatelessWidget {
  const Km1FullSpan({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => child;
}

/// 短い欄の組を、画面 1024px 以上かつ幅 560px 以上のときだけ 2 列にする。子の順に左→右、上→下。
/// Two columns only when the screen is ≥1024px and the form is ≥560px wide; children flow left→right, top→bottom.
class Km1FormGrid extends StatelessWidget {
  const Km1FormGrid({super.key, required this.children, this.columns = 1, this.density = Km1FormDensity.page});

  final List<Widget> children;
  final int columns;
  final Km1FormDensity density;

  @override
  Widget build(BuildContext context) {
    final vGap = _km1FieldGap(density);
    final screen = MediaQuery.sizeOf(context).width;
    return LayoutBuilder(
      builder: (context, box) {
        final two = columns == 2 && screen >= 1024 && box.maxWidth >= 560;
        final rows = <Widget>[];
        var i = 0;
        while (i < children.length) {
          final a = children[i];
          final canPair = two && a is! Km1FullSpan && i + 1 < children.length && children[i + 1] is! Km1FullSpan;
          if (rows.isNotEmpty) rows.add(SizedBox(height: vGap));
          if (canPair) {
            rows.add(
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(child: a),
                  const SizedBox(width: Km1Space.lg),
                  Expanded(child: children[i + 1]),
                ],
              ),
            );
            i += 2;
          } else {
            rows.add(a);
            i += 1;
          }
        }
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: rows);
      },
    );
  }
}

/// 前の答えで必要になる欄。出てもフォーカスは動かさず、読み上げで知らせる。
/// Fields revealed by an earlier answer; focus stays put and the change is announced.
class Km1ConditionalField extends StatefulWidget {
  const Km1ConditionalField({super.key, required this.show, required this.child, this.announce = '入力項目が追加されました', this.announceHide});

  final bool show;
  final Widget child;
  final String announce;
  final String? announceHide;

  @override
  State<Km1ConditionalField> createState() => _Km1ConditionalFieldState();
}

class _Km1ConditionalFieldState extends State<Km1ConditionalField> {
  @override
  void didUpdateWidget(covariant Km1ConditionalField oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.show == widget.show) return;
    final msg = widget.show ? widget.announce : widget.announceHide;
    if (msg != null && msg.isNotEmpty) _km1Announce(context, msg);
  }

  @override
  Widget build(BuildContext context) {
    if (!widget.show) return const SizedBox.shrink();
    final c = context.km1;
    final hc = MediaQuery.highContrastOf(context);
    return Container(
      padding: const EdgeInsetsDirectional.only(start: Km1Space.lg),
      decoration: BoxDecoration(
        border: BorderDirectional(start: BorderSide(color: hc ? c.ink : c.strokeSubtle, width: 2)),
      ),
      child: widget.child,
    );
  }
}

/// エラー一覧の 1 行 / One line of the error summary
class Km1FormError {
  const Km1FormError({required this.label, required this.message, required this.focusNode});

  final String label;
  final String message;

  /// 該当の欄の FocusNode / FocusNode of the field
  final FocusNode focusNode;
}

/// 送信に失敗したとき、フォームの上に件数と一覧を出す。focusKey が変わるたびに一覧へフォーカスする。
/// Shown above the form after a failed submit; takes focus whenever focusKey changes.
class Km1ErrorSummary extends StatefulWidget {
  const Km1ErrorSummary({super.key, required this.errors, this.focusKey = 0, this.title = '入力内容を確認してください'});

  final List<Km1FormError> errors;
  final int focusKey;
  final String title;

  @override
  State<Km1ErrorSummary> createState() => _Km1ErrorSummaryState();
}

class _Km1ErrorSummaryState extends State<Km1ErrorSummary> {
  final FocusNode _node = FocusNode(debugLabel: 'Km1ErrorSummary');

  @override
  void didUpdateWidget(covariant Km1ErrorSummary oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.focusKey != widget.focusKey && widget.errors.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _node.requestFocus();
        Scrollable.ensureVisible(context, alignment: 0.1);
      });
    }
  }

  @override
  void dispose() {
    _node.dispose();
    super.dispose();
  }

  void _go(FocusNode n) {
    final ctx = n.context;
    if (ctx != null) Scrollable.ensureVisible(ctx, alignment: 0.3);
    n.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.errors.isEmpty) return const SizedBox.shrink();
    final c = context.km1;
    final hc = MediaQuery.highContrastOf(context);
    final title = '${widget.title}（${widget.errors.length} 件）';
    return Focus(
      focusNode: _node,
      child: Semantics(
        container: true,
        label: title,
        child: Container(
          padding: const EdgeInsets.all(Km1Space.lg),
          decoration: BoxDecoration(
            color: c.dangerTint,
            borderRadius: BorderRadius.circular(Km1Radius.md),
            border: Border(
              left: BorderSide(color: hc ? c.ink : c.dangerInk, width: 4),
              top: BorderSide(color: hc ? c.ink : c.dangerInk),
              right: BorderSide(color: hc ? c.ink : c.dangerInk),
              bottom: BorderSide(color: hc ? c.ink : c.dangerInk),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Semantics(
                header: true,
                child: Row(
                  children: [
                    Icon(Km1Icons.statusError16, size: Km1Size.iconSm, color: c.dangerInk),
                    const SizedBox(width: Km1Space.xs),
                    Flexible(
                      child: Text(title, style: Km1Text.subtitle2.copyWith(color: c.ink)),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: Km1Space.sm),
              for (final e in widget.errors)
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: TextButton(
                    onPressed: () => _go(e.focusNode),
                    style: TextButton.styleFrom(
                      foregroundColor: c.brandInk,
                      minimumSize: Size(0, context.km1Target),
                      padding: const EdgeInsets.symmetric(horizontal: Km1Space.xs),
                      alignment: AlignmentDirectional.centerStart,
                    ),
                    child: Text(
                      '${e.label}：${e.message}',
                      style: Km1Text.body1Para.copyWith(decoration: TextDecoration.underline, color: c.brandInk),
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 子は PC の並び（左から: キャンセル … 主ボタン）で渡す。幅 479px 以下は縦に積み、順を逆にして主ボタンを上に置く。
/// Pass children in PC order (Cancel … primary). At ≤479px they stack in reverse so the primary is on top.
class Km1FormActions extends StatelessWidget {
  const Km1FormActions({super.key, required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final narrow = MediaQuery.sizeOf(context).width < 480;
    if (narrow) {
      final list = children.reversed.toList();
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < list.length; i++) ...[if (i > 0) const SizedBox(height: Km1Space.sm), list[i]],
        ],
      );
    }
    return Wrap(alignment: WrapAlignment.end, spacing: Km1Space.sm, runSpacing: Km1Space.sm, children: children);
  }
}

// ---------------------------------------------------------------------------
// KM1 × M1（KM1-M1-001）— 一覧・選択・その場の編集・工程・下からのシート・画像の格子
// Lists, selection, inline editing, step flows, bottom sheets, image grids
// ---------------------------------------------------------------------------

/// 一覧の 1 行。主操作は行の大半、補助操作（trailing）は別の押し場所。選択できる一覧では左にチェック。
/// One list row: the primary action fills the row; trailing is a separate target; a checkbox on the left when selectable.
class Km1ListItem extends StatelessWidget {
  const Km1ListItem({
    super.key,
    required this.title,
    this.description,
    this.meta,
    this.leading,
    this.trailing,
    this.onTap,
    this.selectable = false,
    this.selected = false,
    this.onSelectedChanged,
    this.category,
    this.metaWidget,
    this.time,
  });

  /// 時刻・日付。左の列に桁をそろえて出す（D47）/ time or date column with tabular figures
  final String? time;

  final String title;
  final String? description;
  final String? meta;

  /// 分類の色（Km1Category.teal など）。題名の前に短い縦の帯（4×20）を出す。分類名は description などの文字でも出す（D47）
  /// Category color: a short 4×20 mark before the title; always also name the category in text
  final Color? category;

  /// 右側に置く部品（Km1Badge など）。meta より優先 / Trailing-meta widget such as a Km1Badge; wins over meta
  final Widget? metaWidget;
  final Widget? leading;
  final Widget? trailing;
  final VoidCallback? onTap;
  final bool selectable;
  final bool selected;
  final ValueChanged<bool>? onSelectedChanged;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final primary = Semantics(
      button: !selectable && onTap != null,
      checked: selectable ? selected : null,
      child: InkWell(
        // 選ぶモードでは行を押すと選ぶ。開く操作（onTap）は使わない（D31）/ selection mode: tapping selects, never opens
        onTap: selectable ? (onSelectedChanged == null ? null : () => onSelectedChanged!(!selected)) : onTap,
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: context.km1Target),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: Km1Space.lg, vertical: Km1Space.smNudge),
            child: Row(
              crossAxisAlignment: time != null ? CrossAxisAlignment.start : CrossAxisAlignment.center,
              children: [
                if (leading != null) ...[
                  IconTheme(
                    data: IconThemeData(color: c.inkSecondary, size: Km1Size.iconMd),
                    child: leading!,
                  ),
                  const SizedBox(width: Km1Space.md),
                ],
                if (time != null) ...[
                  ConstrainedBox(
                    constraints: const BoxConstraints(minWidth: 52),
                    child: Text(
                      time!,
                      style: Km1Text.subtitle2.copyWith(color: c.ink, fontFeatures: const [FontFeature.tabularFigures()]),
                    ),
                  ),
                  const SizedBox(width: Km1Space.md),
                ],
                if (category != null) ...[
                  Padding(
                    padding: EdgeInsets.only(top: time != null ? 2 : 0),
                    child: Container(width: Km1Size.strokeAccent, height: 20, color: category),
                  ),
                  const SizedBox(width: Km1Space.md),
                ],
                Expanded(
                  // 時刻の列がある行は、1 行目の高さ（24）にそろえる / align to the time column's first line
                  child: Padding(
                    padding: EdgeInsets.only(top: time != null ? 2 : 0),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(title, style: Km1Text.body1.copyWith(color: c.ink)),
                        if (description != null && time == null) const SizedBox(height: Km1Space.xxs),
                        if (description != null) Text(description!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                      ],
                    ),
                  ),
                ),
                if (metaWidget != null) ...[
                  const SizedBox(width: Km1Space.sm),
                  Padding(
                    padding: EdgeInsets.only(top: time != null ? 2 : 0),
                    child: metaWidget!,
                  ),
                ] else if (meta != null) ...[
                  const SizedBox(width: Km1Space.sm),
                  Padding(
                    padding: EdgeInsets.only(top: time != null ? 2 : 0),
                    child: Text(meta!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
    return Container(
      decoration: BoxDecoration(
        color: selected ? c.brandTint : null,
        border: selected ? Border(left: BorderSide(color: c.brand, width: 3)) : null,
      ),
      child: Row(
        children: [
          if (selectable)
            SizedBox(
              width: context.km1Target,
              child: ExcludeSemantics(
                child: Checkbox(value: selected, onChanged: onSelectedChanged == null ? null : (v) => onSelectedChanged!(v ?? false)),
              ),
            ),
          Expanded(child: primary),
          if (trailing != null)
            Padding(
              padding: const EdgeInsets.only(right: Km1Space.xs),
              child: trailing!,
            ),
        ],
      ),
    );
  }
}

/// バッジの見た目（D44）/ Badge appearance
enum Km1BadgeAppearance { brand, subtle, danger, success, warning, neutral }

/// 状態のバッジ。枠なしの淡い塗り＋濃い文字。押せない印なので丸い（D19・D44）。
/// Status badge: tinted fill with strong text, no outline; round because it is not pressable.
class Km1Badge extends StatelessWidget {
  const Km1Badge(this.label, {super.key, this.appearance = Km1BadgeAppearance.brand});

  final String label;
  final Km1BadgeAppearance appearance;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    // 塗るのは brand と danger（今すぐ）だけ。ほかは文字の色（D47）/ only brand and danger are filled
    final (Color? bg, Color fg, FontWeight w) = switch (appearance) {
      Km1BadgeAppearance.brand => (c.brand, c.onBrand, FontWeight.w600),
      Km1BadgeAppearance.danger => (c.danger, c.onBrand, FontWeight.w600),
      Km1BadgeAppearance.subtle => (null, c.brandInk, FontWeight.w600),
      Km1BadgeAppearance.success => (null, c.successInk, FontWeight.w600),
      Km1BadgeAppearance.warning => (null, c.warningInk, FontWeight.w600),
      Km1BadgeAppearance.neutral => (null, c.inkSecondary, FontWeight.w400),
    };
    // 高さ 20（文字 16 + 上下 2）。幅は文字に合わせ、親の幅に広げない。角は 2px / 20 high, hugs its text, 2px corners
    return DecoratedBox(
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(Km1Radius.sm)),
      child: Padding(
        padding: EdgeInsets.symmetric(horizontal: bg == null ? 0 : Km1Space.smNudge, vertical: 2),
        child: Text(
          label,
          style: Km1Text.caption1.copyWith(color: fg, fontWeight: w, height: 16 / 12, fontFeatures: const [FontFeature.tabularFigures()]),
        ),
      ),
    );
  }
}

/// カード。押して開くもの・並べて比べるものに使う。縁 1px・角 4px・影なし（D47）。
/// accent は主役の帯（brandBand の紺に白い文字）で、1 画面に 1 つだけ。
/// Card for openable or comparable items; accent = the lead band, one per screen.
class Km1Card extends StatelessWidget {
  const Km1Card({super.key, required this.child, this.title, this.accent = false, this.padding = const EdgeInsets.all(Km1Space.lg)});

  final Widget child;
  final String? title;
  final bool accent;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: accent ? c.brandBand : c.surface,
        borderRadius: BorderRadius.circular(Km1Radius.md),
        border: accent ? null : Border.all(color: c.stroke),
      ),
      child: DefaultTextStyle.merge(
        style: TextStyle(color: accent ? c.onBrand : c.ink),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (title != null && accent) ...[
              // 主役の帯の小見出し: 12/18・600 と白い細い罫（D47）/ lead band label over a hairline
              Container(
                padding: const EdgeInsets.only(bottom: Km1Space.sm),
                decoration: BoxDecoration(
                  border: Border(bottom: BorderSide(color: c.onBrandSubtle)),
                ),
                child: Semantics(
                  header: true,
                  child: Text(
                    title!,
                    style: Km1Text.caption1.copyWith(color: c.onBrand, fontWeight: FontWeight.w600),
                  ),
                ),
              ),
              const SizedBox(height: Km1Space.md),
            ] else if (title != null) ...[
              Semantics(
                header: true,
                child: Text(title!, style: Km1Text.subtitle2.copyWith(color: c.ink)),
              ),
              const SizedBox(height: Km1Space.xs),
            ],
            child,
          ],
        ),
      ),
    );
  }
}

/// 一覧の小見出し（件数つき）。長い一覧で上に固定するときは SliverPersistentHeader(pinned: true) に入れる。
/// List subheader with a count; to pin it in long lists, place it in SliverPersistentHeader(pinned: true).
class Km1ListSectionHeader extends StatelessWidget {
  const Km1ListSectionHeader({super.key, required this.title, this.count});

  final String title;
  final int? count;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Semantics(
      header: true,
      // 見出しの下に太い罫（D47 案内表示）/ heading over a thick rule
      child: Container(
        decoration: BoxDecoration(
          color: c.surface,
          border: Border(
            bottom: BorderSide(color: c.ink, width: Km1Size.strokeThick),
          ),
        ),
        padding: const EdgeInsets.fromLTRB(Km1Space.lg, Km1Space.lg, Km1Space.lg, Km1Space.smNudge),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            Text(title, style: Km1Text.subtitle2.copyWith(color: c.ink)),
            if (count != null) ...[
              const SizedBox(width: Km1Space.sm),
              Text(
                '$count 件',
                style: Km1Text.body1Strong.copyWith(color: c.inkSecondary, fontFeatures: const [FontFeature.tabularFigures()]),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// 選んだ対象にだけ効く操作。0 件のときは何も出さない。件数は読み上げに伝える。
/// Actions for the current selection; hidden at zero; the count is announced.
class Km1ContextualActionBar extends StatelessWidget {
  const Km1ContextualActionBar({super.key, required this.count, required this.actions, required this.onClear, this.total, this.onSelectAll});

  final int count;
  final int? total;
  final List<Km1BulkAction> actions;
  final VoidCallback onClear;
  final VoidCallback? onSelectAll;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    if (count == 0) return Semantics(liveRegion: true, child: const SizedBox.shrink());
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: Km1Space.sm, vertical: Km1Space.xs),
      decoration: BoxDecoration(color: c.brandTint, borderRadius: BorderRadius.circular(Km1Radius.md)),
      child: Wrap(
        spacing: Km1Space.xs,
        runSpacing: Km1Space.xs,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          Semantics(
            liveRegion: true,
            child: Text(total == null ? '$count 件を選択中' : '$count 件を選択中（全 $total 件）', style: Km1Text.body1Strong.copyWith(color: c.ink)),
          ),
          for (final a in actions)
            OutlinedButton(
              onPressed: () => a.onPressed(const <Object>{}),
              style: a.danger ? OutlinedButton.styleFrom(foregroundColor: c.dangerInk) : null,
              child: Text(a.label),
            ),
          if (onSelectAll != null && total != null && count < total!) TextButton.icon(onPressed: onSelectAll, icon: const Icon(Km1Icons.selectAll16, size: 16), label: Text('すべて選択（$total 件）')),
          TextButton.icon(onPressed: onClear, icon: const Icon(Km1Icons.dismiss16, size: 16), label: const Text('選択を解除')),
        ],
      ),
    );
  }
}

/// その項目だけをその場で編集する。閉じているときは項目名と今の値。保存・キャンセル・保存中・失敗を持つ。
/// Edit one item in place: collapsed shows the name and current value; open shows the form with save/cancel, busy and error states.
class Km1ExpansionEditor extends StatefulWidget {
  const Km1ExpansionEditor({super.key, required this.title, required this.summary, required this.child, required this.onSave, this.onCancel, this.dirty = false, this.readOnlyReason});

  final String title;
  final String summary;
  final Widget child;

  /// 成功で true。失敗は例外のメッセージを表示する / Return true on success; a thrown message is shown.
  final Future<bool> Function() onSave;
  final VoidCallback? onCancel;
  final bool dirty;
  final String? readOnlyReason;

  @override
  State<Km1ExpansionEditor> createState() => _Km1ExpansionEditorState();
}

class _Km1ExpansionEditorState extends State<Km1ExpansionEditor> {
  bool _open = false;
  bool _busy = false;
  String? _error;
  String? _note;
  final FocusNode _head = FocusNode(debugLabel: 'Km1ExpansionEditor');

  @override
  void dispose() {
    _head.dispose();
    super.dispose();
  }

  void _toggle() {
    if (_open && widget.dirty) {
      setState(() => _note = '変更が保存されていません。「保存」か「キャンセル」を押してください。');
      return;
    }
    setState(() {
      _open = !_open;
      _note = null;
      _error = null;
    });
  }

  Future<void> _save() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final ok = await widget.onSave();
      if (!mounted) return;
      setState(() {
        _busy = false;
        if (ok) _open = false;
      });
      if (ok) {
        _km1Announce(context, '${widget.title}を保存しました');
        _head.requestFocus();
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final ro = widget.readOnlyReason != null;
    final head = ConstrainedBox(
      constraints: BoxConstraints(minHeight: context.km1Target),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: Km1Space.lg, vertical: Km1Space.smNudge),
        child: Row(
          children: [
            // 項目名の列は Web と同じ 10em（14px × 10 = 140）にそろえる / title column fixed like the web's 10em
            SizedBox(
              width: 140,
              child: Text(widget.title, style: Km1Text.body1Strong.copyWith(color: c.ink)),
            ),
            const SizedBox(width: Km1Space.md),
            Expanded(
              child: Text(ro ? '${widget.summary}\n${widget.readOnlyReason}' : widget.summary, style: Km1Text.body1.copyWith(color: c.inkSecondary)),
            ),
            if (!ro)
              ExcludeSemantics(
                child: _open
                    ? Km1BIcon(Km1BIconName.chevronUp, size: Km1Size.iconSm, color: c.brandInk)
                    : Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Km1BIcon(Km1BIconName.edit, size: Km1Size.iconSm, color: c.brandInk),
                          const SizedBox(width: Km1Space.xs),
                          Text('編集', style: Km1Text.body1Strong.copyWith(color: c.brandInk)),
                        ],
                      ),
              ),
          ],
        ),
      ),
    );
    // Km1ExpansionEditorGroup の中では、となりと縁を 1 本で共有し、外側の角だけ丸める（Web と同じ）
    // Inside Km1ExpansionEditorGroup neighbours share one border and only the outer corners are rounded (same as Web)
    final slot = context.dependOnInheritedWidgetOfExactType<_Km1XeSlot>();
    final first = slot == null || slot.index == 0, last = slot == null || slot.index == slot.count - 1;
    const r = Radius.circular(Km1Radius.md);
    final radius = BorderRadius.only(topLeft: first ? r : Radius.zero, topRight: first ? r : Radius.zero, bottomLeft: last ? r : Radius.zero, bottomRight: last ? r : Radius.zero);
    final side = BorderSide(color: _open ? c.stroke : c.strokeSubtle);
    return Container(
      margin: EdgeInsets.only(bottom: slot == null ? Km1Space.sm : 0),
      decoration: BoxDecoration(
        color: c.surface,
        border: first ? Border.fromBorderSide(side) : Border(left: side, right: side, bottom: side),
        borderRadius: first && last ? BorderRadius.circular(Km1Radius.md) : radius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (ro)
            head
          else
            Semantics(
              button: true,
              expanded: _open,
              child: InkWell(focusNode: _head, onTap: _toggle, borderRadius: radius, child: head),
            ),
          if (_open)
            Container(
              decoration: BoxDecoration(
                border: Border(top: BorderSide(color: c.strokeSubtle)),
              ),
              padding: const EdgeInsets.fromLTRB(Km1Space.lg, Km1Space.sm, Km1Space.lg, Km1Space.lg),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  widget.child,
                  if (_error != null) ...[
                    const SizedBox(height: Km1Space.lg),
                    Semantics(
                      liveRegion: true,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: Km1Space.md, vertical: Km1Space.sm),
                        decoration: BoxDecoration(color: c.dangerTint, borderRadius: BorderRadius.circular(Km1Radius.md)),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(Km1Icons.statusError16, size: Km1Size.iconSm, color: c.dangerInk),
                            const SizedBox(width: Km1Space.xs),
                            Expanded(
                              child: Text(_error!, style: Km1Text.body1Para.copyWith(color: c.ink)),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                  if (_note != null) ...[
                    const SizedBox(height: Km1Space.sm),
                    Semantics(
                      liveRegion: true,
                      child: Text(_note!, style: Km1Text.body1Para.copyWith(color: c.warningInk)),
                    ),
                  ],
                  const SizedBox(height: Km1Space.lg),
                  Km1FormActions(
                    children: [
                      OutlinedButton(
                        onPressed: () {
                          widget.onCancel?.call();
                          setState(() {
                            _open = false;
                            _note = null;
                          });
                          _head.requestFocus();
                        },
                        child: const Text('キャンセル'),
                      ),
                      FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? '保存中…' : '保存')),
                    ],
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// StepFlow の工程 / A step in Km1StepFlow
class Km1Step {
  const Km1Step({required this.id, required this.title, this.optional = false, this.editable = true});

  final String id;
  final String title;
  final bool optional;
  final bool editable;
}

/// 1 行の編集欄（[Km1ExpansionEditor]）をまとまりとして並べる。となりどうしは縁を 1 本で共有し、外側の角だけ丸める（Web の `.km1-xe + .km1-xe` と同じ）。
/// Stacks [Km1ExpansionEditor]s as one group: neighbours share a border and only the outer corners are rounded (same as Web).
class Km1ExpansionEditorGroup extends StatelessWidget {
  const Km1ExpansionEditorGroup({super.key, required this.children});

  /// 並べる編集欄 / The editors to stack
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: Km1Space.sm),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [for (var i = 0; i < children.length; i++) _Km1XeSlot(index: i, count: children.length, child: children[i])],
    ),
  );
}

class _Km1XeSlot extends InheritedWidget {
  const _Km1XeSlot({required this.index, required this.count, required super.child});
  final int index, count;
  @override
  bool updateShouldNotify(_Km1XeSlot old) => old.index != index || old.count != count;
}

/// 順序のある複数の工程を利用者が進める。工程の一覧（完了・現在・エラー・未完了）と、今の工程の見出し・中身・戻る/次へ。
/// A user-driven multi-step flow: the step list (done, current, error, to do), then the current step's heading, content and back/next.
class Km1StepFlow extends StatefulWidget {
  const Km1StepFlow({
    super.key,
    required this.steps,
    required this.active,
    required this.child,
    this.completed = const {},
    this.errors = const {},
    this.linear = true,
    this.onStepChange,
    this.onBack,
    this.onNext,
    this.onFinish,
    this.finishLabel = '完了',
  });

  final List<Km1Step> steps;
  final String active;
  final Widget child;
  final Set<String> completed;
  final Set<String> errors;
  final bool linear;
  final ValueChanged<String>? onStepChange;
  final VoidCallback? onBack;
  final VoidCallback? onNext;
  final VoidCallback? onFinish;
  final String finishLabel;

  @override
  State<Km1StepFlow> createState() => _Km1StepFlowState();
}

class _Km1StepFlowState extends State<Km1StepFlow> {
  final FocusNode _heading = FocusNode(debugLabel: 'Km1StepFlow heading');

  @override
  void didUpdateWidget(covariant Km1StepFlow oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _heading.requestFocus();
      });
    }
  }

  @override
  void dispose() {
    _heading.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final steps = widget.steps;
    final idx = steps.indexWhere((s) => s.id == widget.active).clamp(0, steps.length - 1);
    final last = idx == steps.length - 1;
    final wide = MediaQuery.sizeOf(context).width >= 640;
    Widget marker(int i, String state) {
      final isCur = state == 'current';
      return Container(
        width: 24,
        height: 24,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: isCur ? c.brand : (state == 'error' ? c.dangerTint : c.surface),
          border: isCur || state == 'error' ? null : Border.all(color: state == 'done' ? c.brandInk : c.strokeStrong),
        ),
        child: state == 'error'
            ? Icon(Km1Icons.statusError16, size: Km1Size.iconSm, color: c.dangerInk)
            : state == 'done'
            ? Km1BIcon(Km1BIconName.check, size: Km1Size.iconSm, color: c.brandInk)
            : Text(
                '${i + 1}',
                style: Km1Text.caption1.copyWith(height: 16 / 12, color: isCur ? c.onBrand : c.inkSecondary, fontWeight: FontWeight.w600),
              ),
      );
    }

    final items = <Widget>[];
    for (var i = 0; i < steps.length; i++) {
      final s = steps[i];
      final isCur = i == idx;
      final state = widget.errors.contains(s.id)
          ? 'error'
          : isCur
          ? 'current'
          : widget.completed.contains(s.id)
          ? 'done'
          : 'todo';
      final srState = {'error': 'エラーあり', 'current': '現在の手順', 'done': '完了', 'todo': '未完了'}[state]!;
      final canJump = !isCur && (widget.linear ? (state == 'done' && s.editable) : true);
      final row = ConstrainedBox(
        constraints: BoxConstraints(minHeight: context.km1Target),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: Km1Space.sm, vertical: Km1Space.xs),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              ExcludeSemantics(child: marker(i, state)),
              const SizedBox(width: Km1Space.sm),
              Text(s.title, style: (isCur ? Km1Text.body1Strong : Km1Text.body1).copyWith(color: state == 'todo' ? c.inkSecondary : c.ink)),
              if (s.optional) ...[const SizedBox(width: Km1Space.xs), Text('任意', style: Km1Text.caption1.copyWith(color: c.inkSecondary))],
            ],
          ),
        ),
      );
      items.add(
        Semantics(
          label: '${s.title}（${i + 1} / ${steps.length}、$srState）',
          button: canJump,
          excludeSemantics: true,
          child: canJump ? InkWell(onTap: () => widget.onStepChange?.call(s.id), borderRadius: BorderRadius.circular(Km1Radius.md), child: row) : row,
        ),
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        wide
            ? Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: Km1Space.xs,
                children: [
                  for (var i = 0; i < items.length; i++) ...[
                    if (i > 0)
                      SizedBox(
                        width: Km1Space.xxl,
                        child: Divider(color: c.stroke, height: 1),
                      ),
                    items[i],
                  ],
                ],
              )
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: items),
        const SizedBox(height: Km1Space.xxl),
        Focus(
          focusNode: _heading,
          child: Semantics(
            header: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('手順 ${idx + 1} / ${steps.length}', style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                Text(steps[idx].title, style: Km1Text.subtitle1.copyWith(color: c.ink)),
              ],
            ),
          ),
        ),
        const SizedBox(height: Km1Space.lg),
        widget.child,
        const SizedBox(height: Km1Space.xxl),
        Km1FormActions(
          children: [
            if (idx > 0) OutlinedButton(onPressed: widget.onBack, child: const Text('戻る')),
            FilledButton(onPressed: last ? widget.onFinish : widget.onNext, child: Text(last ? widget.finishLabel : '次へ')),
          ],
        ),
      ],
    );
  }
}

/// 下から出すシート。スマホは下から、幅 640 以上は中央のダイアログ。引っ張る操作に頼らず「閉じる」を必ず置く。
/// Bottom sheet on phones, a centered dialog at 640+; always has a close button instead of relying on drag.
Future<T?> showKm1BottomSheet<T>({required BuildContext context, required String title, required WidgetBuilder builder, List<Widget>? actions}) {
  final wide = MediaQuery.sizeOf(context).width >= 640;
  Widget sheet(BuildContext ctx) {
    final c = ctx.km1;
    return SafeArea(
      top: false,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(Km1Space.lg, Km1Space.sm, Km1Space.sm, Km1Space.xs),
            child: Row(
              children: [
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(title, style: Km1Text.subtitle2.copyWith(color: c.ink)),
                  ),
                ),
                IconButton(
                  tooltip: '閉じる',
                  onPressed: () => Navigator.of(ctx).pop(),
                  icon: const Km1BIcon(Km1BIconName.dismiss, size: Km1Size.iconSm, inherit: true),
                ),
              ],
            ),
          ),
          Divider(height: 1, color: c.strokeSubtle),
          Flexible(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: Km1Space.lg, vertical: Km1Space.sm),
              child: builder(ctx),
            ),
          ),
          if (actions != null) ...[
            Divider(height: 1, color: c.strokeSubtle),
            Padding(
              padding: const EdgeInsets.all(Km1Space.md),
              child: Km1FormActions(children: actions),
            ),
          ],
        ],
      ),
    );
  }

  if (wide) {
    return showDialog<T>(
      context: context,
      builder: (ctx) => Dialog(
        child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 480, maxHeight: 640), child: sheet(ctx)),
      ),
    );
  }
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: false,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(Km1Radius.xl))),
    constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.6),
    builder: sheet,
  );
}

/// 画像の格子の 1 枚 / One tile in Km1ImageGrid
class Km1ImageItem {
  const Km1ImageItem({required this.id, required this.image, required this.alt, this.caption, this.meta});

  final Object id;
  final ImageProvider image;
  final String alt;
  final String? caption;
  final String? meta;
}

/// 見た目で見分ける画像・ファイルの格子。タイル全体が主操作、選択のチェックは別の押し場所。縦にだけスクロール。
/// A grid of images: the tile is the primary action; the selection checkbox is a separate target; vertical scrolling only.
class Km1ImageGrid extends StatelessWidget {
  const Km1ImageGrid({super.key, required this.items, this.onOpen, this.selectable = false, this.selected = const {}, this.onSelectionChanged, this.minTileWidth = 160, this.aspectRatio = 4 / 3});

  final List<Km1ImageItem> items;
  final ValueChanged<Km1ImageItem>? onOpen;
  final bool selectable;
  final Set<Object> selected;
  final ValueChanged<Set<Object>>? onSelectionChanged;
  final double minTileWidth;
  final double aspectRatio;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(maxCrossAxisExtent: minTileWidth * 1.6, mainAxisSpacing: Km1Space.sm, crossAxisSpacing: Km1Space.sm, childAspectRatio: aspectRatio * 0.78),
      itemCount: items.length,
      itemBuilder: (context, i) {
        final it = items[i];
        final on = selected.contains(it.id);
        final tile = Container(
          decoration: BoxDecoration(
            color: c.surface,
            // 縁は 1 のまま、選んだときは外に 1 の線を足す（中身がずれない）/ keep a 1px border; add a 1px ring outside when selected
            border: Border.all(color: on ? c.brand : c.strokeSubtle),
            borderRadius: BorderRadius.circular(Km1Radius.md),
            boxShadow: on ? [BoxShadow(color: c.brand, spreadRadius: 1)] : null,
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: Image(
                  image: it.image,
                  fit: BoxFit.cover,
                  semanticLabel: it.alt,
                  errorBuilder: (context, error, stack) => Container(
                    color: c.surfaceSubtle,
                    alignment: Alignment.center,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Km1BIcon(Km1BIconName.image, size: Km1Size.iconSm, color: c.inkSecondary),
                        Text('画像を表示できません', style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                      ],
                    ),
                  ),
                ),
              ),
              if (it.caption != null || it.meta != null)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: Km1Space.md, vertical: Km1Space.sm),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (it.caption != null) Text(it.caption!, style: Km1Text.body1.copyWith(color: c.ink)),
                      if (it.meta != null) Text(it.meta!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                    ],
                  ),
                ),
            ],
          ),
        );
        return Stack(
          children: [
            // 選ぶモードではタイル全体を押して選ぶ。開く操作は使わない（Web と同じ。D31）/ selection mode: the whole tile selects
            Positioned.fill(
              child: selectable
                  ? Semantics(
                      checked: on,
                      label: it.caption ?? it.alt,
                      child: InkWell(
                        onTap: () => onSelectionChanged?.call(on ? ({...selected}..remove(it.id)) : ({...selected}..add(it.id))),
                        borderRadius: BorderRadius.circular(Km1Radius.md),
                        child: tile,
                      ),
                    )
                  : (onOpen == null ? tile : InkWell(onTap: () => onOpen!(it), borderRadius: BorderRadius.circular(Km1Radius.md), child: tile)),
            ),
            if (selectable)
              Positioned(
                top: Km1Space.xs,
                left: Km1Space.xs,
                child: Container(
                  width: context.km1Target,
                  height: context.km1Target,
                  decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(Km1Radius.md)),
                  child: ExcludeSemantics(
                    child: Checkbox(
                      value: on,
                      onChanged: (v) {
                        final next = {...selected};
                        if (v ?? false) {
                          next.add(it.id);
                        } else {
                          next.remove(it.id);
                        }
                        onSelectionChanged?.call(next);
                      },
                    ),
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

// ---------------------------------------------------------------------------
// 分類の模様（KM1-COL-001）/ Category patterns
// 分類は「色 × 模様」で区別する。模様は文字の下に描かない: しるし・凡例・グラフの塗りだけ。
// Categories are color × pattern. Never under text: marks, legends and chart fills only.
// ---------------------------------------------------------------------------

enum Km1Pattern { solid, horizontal, vertical, diagonal, grid, crosshatch, dots, checker }

extension Km1PatternLabel on Km1Pattern {
  String get labelJa => const {
    Km1Pattern.solid: '塗り',
    Km1Pattern.horizontal: '横線',
    Km1Pattern.vertical: '縦線',
    Km1Pattern.diagonal: '斜線',
    Km1Pattern.grid: '格子',
    Km1Pattern.crosshatch: '斜め格子',
    Km1Pattern.dots: '点',
    Km1Pattern.checker: '市松',
  }[this]!;
}

/// 既定の割り当て順。隣どうしで明るさと模様が両方変わる（Web の categoryStyle と同じ）
/// Default order; matches the web categoryStyle()
const List<Color> km1CategoryOrder = [
  Km1Category.blue,
  Km1Category.marigold,
  Km1Category.teal,
  Km1Category.pumpkin,
  Km1Category.grape,
  Km1Category.lime,
  Km1Category.cranberry,
  Km1Category.cyan,
  Km1Category.brown,
  Km1Category.pink,
  Km1Category.green,
  Km1Category.berry,
  Km1Category.cornflower,
  Km1Category.darkOrange,
  Km1Category.purple,
  Km1Category.seafoam,
  Km1Category.red,
  Km1Category.gray,
];
({Color color, Km1Pattern pattern}) km1CategoryStyleAt(int i) => (color: km1CategoryOrder[i % km1CategoryOrder.length], pattern: Km1Pattern.values[i % Km1Pattern.values.length]);

/// 模様を描く。pitch はしるしで 4、グラフの塗りで 8 / Paints a pattern; pitch 4 for marks, 8 for chart fills
class Km1PatternPainter extends CustomPainter {
  const Km1PatternPainter({required this.color, required this.pattern, required this.background, this.pitch = 4});
  final Color color;
  final Km1Pattern pattern;
  final Color background;
  final double pitch;

  @override
  void paint(Canvas canvas, Size size) {
    final r = Offset.zero & size;
    canvas.save();
    canvas.clipRect(r);
    canvas.drawRect(r, Paint()..color = background);
    final fill = Paint()..color = color;
    final w = pitch >= 8 ? 3.0 : 2.0;
    final line = Paint()
      ..color = color
      ..strokeWidth = w;
    final thin = Paint()
      ..color = color
      ..strokeWidth = 1;
    switch (pattern) {
      case Km1Pattern.solid:
        canvas.drawRect(r, fill);
      case Km1Pattern.horizontal:
        for (var y = 0.0; y < size.height; y += pitch) {
          canvas.drawRect(Rect.fromLTWH(0, y, size.width, w), fill);
        }
      case Km1Pattern.vertical:
        for (var x = 0.0; x < size.width; x += pitch) {
          canvas.drawRect(Rect.fromLTWH(x, 0, w, size.height), fill);
        }
      case Km1Pattern.diagonal: // 右下がり。仮の予定の右上がりの斜線と向きを変える / falls to the right, unlike the tentative hatch
        for (var x = -size.height; x < size.width; x += pitch * .75) {
          canvas.drawLine(Offset(x, 0), Offset(x + size.height, size.height), line..strokeWidth = w * .8);
        }
      case Km1Pattern.grid:
        for (var y = 0.0; y < size.height; y += pitch) {
          canvas.drawRect(Rect.fromLTWH(0, y, size.width, 1), fill);
        }
        for (var x = 0.0; x < size.width; x += pitch) {
          canvas.drawRect(Rect.fromLTWH(x, 0, 1, size.height), fill);
        }
      case Km1Pattern.crosshatch:
        for (var x = -size.height; x < size.width; x += pitch * .75) {
          canvas.drawLine(Offset(x, 0), Offset(x + size.height, size.height), thin);
          canvas.drawLine(Offset(x, size.height), Offset(x + size.height, 0), thin);
        }
      case Km1Pattern.dots:
        for (var y = pitch / 2; y < size.height; y += pitch) {
          for (var x = pitch / 2; x < size.width; x += pitch) {
            canvas.drawCircle(Offset(x, y), 1.1, fill);
          }
        }
      case Km1Pattern.checker:
        for (var y = 0.0, row = 0; y < size.height; y += pitch, row++) {
          for (var x = (row.isOdd ? pitch : 0.0); x < size.width; x += pitch * 2) {
            canvas.drawRect(Rect.fromLTWH(x, y, pitch, pitch), fill);
          }
        }
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(Km1PatternPainter old) => old.color != color || old.pattern != pattern || old.background != background || old.pitch != pitch;
}

/// 分類のしるし（16px か 20px）。横に分類名があるときは label を付けない
/// Category mark (16 or 20px). Omit label when the name sits next to it.
class Km1CategoryMark extends StatelessWidget {
  const Km1CategoryMark({super.key, required this.color, required this.pattern, this.size = Km1Size.iconSm, this.label});
  final Color color;
  final Km1Pattern pattern;
  final double size;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final hc = MediaQuery.highContrastOf(context);
    final mark = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        border: Border.all(color: hc ? c.ink : c.strokeStrong),
        borderRadius: BorderRadius.circular(Km1Radius.sm),
      ),
      clipBehavior: Clip.antiAlias,
      child: CustomPaint(
        painter: Km1PatternPainter(color: hc ? c.ink : color, pattern: pattern, background: c.surface),
      ),
    );
    if (label == null) return ExcludeSemantics(child: mark);
    return Semantics(
      label: '$label（${pattern.labelJa}）',
      image: true,
      child: ExcludeSemantics(child: mark),
    );
  }
}

class Km1LegendEntry {
  const Km1LegendEntry(this.label, {this.color, this.pattern});
  final String label;
  final Color? color;
  final Km1Pattern? pattern;
}

/// 凡例。色と模様を省くと km1CategoryStyleAt の順で割り当てる / Legend; unset entries use km1CategoryStyleAt order
class Km1CategoryLegend extends StatelessWidget {
  const Km1CategoryLegend({super.key, required this.entries, this.vertical = false, this.label = '凡例'});
  final List<Km1LegendEntry> entries;
  final bool vertical;
  final String label;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final items = [
      for (var i = 0; i < entries.length; i++)
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Km1CategoryMark(color: entries[i].color ?? km1CategoryStyleAt(i).color, pattern: entries[i].pattern ?? km1CategoryStyleAt(i).pattern),
            const SizedBox(width: Km1Space.sm),
            Text(entries[i].label, style: Km1Text.body1.copyWith(color: c.ink)),
          ],
        ),
    ];
    return Semantics(
      container: true,
      label: label,
      child: vertical
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final w in items)
                  Padding(
                    padding: const EdgeInsets.only(bottom: Km1Space.xs),
                    child: w,
                  ),
              ],
            )
          : Wrap(spacing: Km1Space.lg, runSpacing: Km1Space.sm, children: items),
    );
  }
}

// ---------------------------------------------------------------------------
// D50: 実在の画面を置き換えて足りなかった部品 / components found missing when re-making real screens

const List<FontFeature> _km1Tab = [FontFeature.tabularFigures()];

/// 金額。円は数のあとに改行しない空き、負は − (U+2212)。sign: true で + も付ける。
/// Yen amount: no-break space before 円, U+2212 for minus; sign adds + for gains.
String km1FormatYen(num n, {bool sign = false, bool unit = true}) {
  final v = n.round().abs().toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (m) => ',');
  final s = n < 0 ? '−' : (sign && n > 0 ? '+' : '');
  return '$s$v${unit ? ' 円' : ''}';
}

class Km1SegmentOption<T> {
  const Km1SegmentOption(this.value, this.label, {this.icon});
  final T value;
  final String label;
  final IconData? icon;
}

/// 切り替え（2〜4 個から 1 つ）。並べ方・表示の単位など、同じ内容の見え方を変えるときに使う。
/// 選んだものは紺の塗りに白い文字。中身ごと入れ替えるなら Tab を使う。
/// Segmented control (pick 1 of 2–4) for changing how the same content is shown; use tabs to swap content.
class Km1Segmented<T> extends StatelessWidget {
  const Km1Segmented({super.key, required this.options, required this.value, required this.onChanged, required this.label});
  final List<Km1SegmentOption<T>> options;
  final T value;
  final ValueChanged<T> onChanged;
  final String label;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final h = context.km1Target;
    return Semantics(
      container: true,
      label: label,
      child: Container(
        decoration: BoxDecoration(
          border: Border.all(color: c.strokeStrong),
          borderRadius: BorderRadius.circular(Km1Radius.md),
          color: c.surface,
        ),
        clipBehavior: Clip.antiAlias,
        child: IntrinsicHeight(
          child: Row(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (var i = 0; i < options.length; i++) ...[if (i > 0) VerticalDivider(width: 1, thickness: 1, color: c.stroke), _seg(c, h, options[i])],
            ],
          ),
        ),
      ),
    );
  }

  Widget _seg(Km1Colors c, double h, Km1SegmentOption<T> o) {
    final on = o.value == value;
    final fg = on ? c.onBrand : c.ink;
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: on,
      button: true,
      label: o.label,
      excludeSemantics: true,
      child: Material(
        color: on ? c.brand : Colors.transparent,
        child: InkWell(
          onTap: () => onChanged(o.value),
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: h, minWidth: h),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: Km1Space.md),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  if (o.icon != null) ...[Icon(o.icon, size: Km1Size.iconSm, color: fg), const SizedBox(width: Km1Space.xs)],
                  Text(
                    o.label,
                    style: Km1Text.body1.copyWith(color: fg, fontWeight: on ? FontWeight.w600 : FontWeight.w400),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 期間を送る（月・週・日）。左右の矢印と、まん中に期間の名前。名前が変わると読み上げる。
/// Period pager: previous/next arrows around the period name, which is announced when it changes.
class Km1PeriodPager extends StatelessWidget {
  const Km1PeriodPager({super.key, required this.label, this.onPrev, this.onNext, this.unit = '月'});
  final String label;
  final VoidCallback? onPrev;
  final VoidCallback? onNext;
  final String unit;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Row(
      children: [
        IconButton(
          onPressed: onPrev,
          tooltip: '前の$unit',
          icon: Icon(Km1Icons.chevronLeft, size: Km1Size.iconMd, color: onPrev == null ? c.inkDisabled : c.ink),
        ),
        Expanded(
          child: Semantics(
            liveRegion: true,
            child: Text(
              label,
              textAlign: TextAlign.center,
              style: Km1Text.subtitle1.copyWith(color: c.ink, fontFeatures: _km1Tab),
            ),
          ),
        ),
        IconButton(
          onPressed: onNext,
          tooltip: '次の$unit',
          icon: Icon(Km1Icons.chevronRight, size: Km1Size.iconMd, color: onNext == null ? c.inkDisabled : c.ink),
        ),
      ],
    );
  }
}

enum Km1MeterTone { context, brand }

bool _km1Still(BuildContext context) => context.km1ReduceMotion;

/// 範囲の中の量（予算に対する額、気温の幅）。上限を超えたら赤と上限の線。工程の進み具合は Km1Progress。
/// 棒の下に目盛り（10% ごとに短い線、0・50・100% に長い線。D52）。compact では目盛りなしの丸い細い棒。
/// Meter: an amount within a range with scale ticks (D52); danger and a limit line when over max.
class Km1Meter extends StatelessWidget {
  const Km1Meter({
    super.key,
    required this.label,
    this.value = 0,
    this.min = 0,
    this.max = 100,
    this.range,
    this.valueText,
    this.tone = Km1MeterTone.context,
    this.compact = false,
    this.ticks = true,
    this.scaleLabels,
    this.showRow = true,
  });
  final String label;
  final double value;
  final double min;
  final double max;
  final (double, double)? range;
  final String? valueText;
  final Km1MeterTone tone;
  final bool compact;
  final bool ticks;
  final List<String>? scaleLabels;
  final bool showRow;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final span = (max - min).abs() < 1e-9 ? 1.0 : max - min;
    double clamp(double v) => v.clamp(min, max).toDouble();
    final lo = range?.$1 ?? min;
    final hi = range?.$2 ?? value;
    final over = range == null && value > max;
    final left = (clamp(lo) - min) / span;
    final width = (clamp(hi) - clamp(lo)) / span;
    final bar = over ? c.danger : (tone == Km1MeterTone.brand ? c.brandStroke : c.chartContext);
    final vt = valueText ?? (range != null ? '${_n(lo)}〜${_n(hi)}' : _n(value));
    final r = compact ? BorderRadius.circular(Km1Radius.circular) : BorderRadius.zero;
    final dur = _km1Still(context) ? Duration.zero : Km1Motion.slow;
    final track = SizedBox(
      height: compact ? 4 : 6,
      child: LayoutBuilder(
        builder: (context, k) => Stack(
          clipBehavior: Clip.none,
          children: [
            Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(color: c.surfacePressed, borderRadius: r),
              ),
            ),
            TweenAnimationBuilder<double>(
              tween: Tween(end: width),
              duration: dur,
              curve: Km1Motion.settle,
              builder: (context, w, _) => Positioned(
                left: k.maxWidth * left,
                top: 0,
                bottom: 0,
                width: k.maxWidth * w,
                child: DecoratedBox(
                  decoration: BoxDecoration(color: bar, borderRadius: r),
                ),
              ),
            ),
            if (over) Positioned(right: 0, top: -3, bottom: -3, width: 2, child: ColoredBox(color: c.danger)),
          ],
        ),
      ),
    );
    final showTicks = !compact && ticks;
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        track,
        if (showTicks) ...[
          const SizedBox(height: Km1Space.xs),
          SizedBox(
            height: 6,
            child: CustomPaint(
              painter: _Km1TickPainter(major: c.inkSecondary, minor: c.strokeStrong),
            ),
          ),
        ],
        if (showTicks && scaleLabels != null)
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              for (final t in scaleLabels!)
                Text(
                  t,
                  style: Km1Text.caption1.copyWith(color: c.inkSecondary, fontFeatures: _km1Tab),
                ),
            ],
          ),
      ],
    );
    return Semantics(
      label: label,
      value: vt,
      excludeSemantics: compact || !showRow,
      child: compact || !showRow
          ? ExcludeSemantics(child: body)
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.baseline,
                  textBaseline: TextBaseline.alphabetic,
                  children: [
                    Expanded(
                      child: Text(label, style: Km1Text.body1.copyWith(color: c.ink)),
                    ),
                    const SizedBox(width: Km1Space.md),
                    Text(
                      vt,
                      style: Km1Text.body1Strong.copyWith(color: c.ink, fontFeatures: _km1Tab),
                    ),
                  ],
                ),
                const SizedBox(height: Km1Space.xs),
                ExcludeSemantics(child: body),
              ],
            ),
    );
  }

  static String _n(double v) => v == v.roundToDouble() ? v.round().toString() : v.toString();
}

class _Km1TickPainter extends CustomPainter {
  _Km1TickPainter({required this.major, required this.minor});
  final Color major, minor;
  @override
  void paint(Canvas canvas, Size size) {
    for (var i = 0; i <= 10; i++) {
      final x = (size.width - 1) * i / 10;
      final isMajor = i % 5 == 0;
      canvas.drawRect(Rect.fromLTWH(x, 0, 1, isMajor ? size.height : size.height / 2), Paint()..color = isMajor ? major : minor);
    }
  }

  @override
  bool shouldRepaint(_Km1TickPainter o) => o.major != major || o.minor != minor;
}

/// 変わった数だけ、桁ごとに回って止まる（D52）。最初に出たときは回らない。動きを減らす設定でも回らない。
/// 読み上げは変わったあとの値だけ。/ Rolling digits: only a changed number rolls; never on first build or with reduced motion.
class Km1RollingNumber extends StatelessWidget {
  const Km1RollingNumber(this.text, {super.key, this.style});
  final String text;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) {
    final st = (style ?? DefaultTextStyle.of(context).style).copyWith(fontFeatures: _km1Tab);
    final lineH = (st.fontSize ?? 14) * (st.height ?? 1.2);
    final dur = _km1Still(context) ? Duration.zero : Km1Motion.slow;
    final chars = text.split('');
    return Semantics(
      container: true,
      label: text,
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var i = 0; i < chars.length; i++)
            RegExp(r'[0-9]').hasMatch(chars[i])
                ? SizedBox(
                    key: ValueKey('d${chars.length - i}'),
                    height: lineH,
                    child: ClipRect(
                      child: TweenAnimationBuilder<double>(
                        tween: Tween(end: double.parse(chars[i])),
                        duration: dur,
                        curve: Km1Motion.settle,
                        builder: (context, v, child) => Stack(
                          clipBehavior: Clip.none,
                          children: [
                            // 幅は数字 1 字分（tabular-nums なのでどの数字も同じ幅）/ one digit wide
                            Opacity(opacity: 0, child: Text('0', style: st)),
                            Positioned(left: 0, right: 0, top: -v * lineH, child: child!),
                          ],
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            for (var d = 0; d < 10; d++)
                              SizedBox(
                                height: lineH,
                                child: Center(child: Text('$d', style: st)),
                              ),
                          ],
                        ),
                      ),
                    ),
                  )
                : SizedBox(
                    key: ValueKey('c${chars.length - i}'),
                    height: lineH,
                    child: Text(chars[i], style: st),
                  ),
        ],
      ),
    );
  }
}

class Km1ReadoutItem {
  const Km1ReadoutItem(this.label, this.value, {this.danger = false});
  final String label;
  final String value;
  final bool danger;
}

/// 計器の読み。量を、上限・目標に対する目盛りの上の位置で見せる（D52）。主役の帯と同じく 1 画面に 1 つ。
/// 見たら動く数（出発時刻・請求額）は主役の帯、量を上限と比べて読むものはこれ。
/// Readout: an instrument reading — an amount on a scale against its limit; one per screen.
class Km1Readout extends StatelessWidget {
  const Km1Readout({
    super.key,
    required this.label,
    required this.value,
    this.unit,
    this.max,
    this.limitText,
    this.valueText,
    this.items = const [],
    this.scaleLabels = const ['0', '50%', '100%'],
    this.format,
  });
  final String label;
  final double value;
  final String? unit;
  final double? max;
  final String? limitText;
  final String? valueText;
  final List<Km1ReadoutItem> items;
  final List<String> scaleLabels;
  final String Function(double)? format;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final fmt = format ?? ((double v) => km1FormatYen(v, unit: false));
    final over = max != null && value > max!;
    final narrow = MediaQuery.sizeOf(context).width < 480;
    final big = Km1Text.readout.copyWith(color: over ? c.dangerInk : c.brandInk, fontSize: narrow ? 40 : 56, height: narrow ? 52 / 40 : 64 / 56, letterSpacing: -0.5);
    final cap = Km1Text.caption1.copyWith(color: c.inkSecondary, fontWeight: FontWeight.w600, letterSpacing: 1);
    final u = unit == null ? '' : ' $unit';
    return Semantics(
      container: true,
      label: label,
      child: Container(
        decoration: BoxDecoration(
          color: c.surface,
          border: Border.all(color: c.ink),
          borderRadius: BorderRadius.circular(Km1Radius.md),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(Km1Space.lg, Km1Space.sm, Km1Space.lg, 0),
              child: Row(
                children: [
                  Expanded(child: Text(label, style: cap)),
                  if (limitText != null) Text(limitText!, style: cap.copyWith(fontFeatures: _km1Tab)),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(Km1Space.lg, Km1Space.xs, Km1Space.lg, 0),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Flexible(
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      alignment: Alignment.centerLeft,
                      child: Km1RollingNumber(fmt(value), style: big),
                    ),
                  ),
                  if (unit != null)
                    Padding(
                      padding: const EdgeInsets.only(left: Km1Space.xs, bottom: Km1Space.sm),
                      child: Text(
                        unit!,
                        style: Km1Text.subtitle1.copyWith(color: c.ink, fontWeight: FontWeight.w400),
                      ),
                    ),
                ],
              ),
            ),
            if (max != null)
              Padding(
                padding: const EdgeInsets.fromLTRB(Km1Space.lg, Km1Space.sm, Km1Space.lg, Km1Space.md),
                child: Km1Meter(label: label, value: value, max: max!, tone: Km1MeterTone.brand, showRow: false, scaleLabels: scaleLabels, valueText: valueText ?? '${fmt(value)}$u / ${fmt(max!)}$u'),
              ),
            if (items.isNotEmpty)
              DecoratedBox(
                decoration: BoxDecoration(
                  border: Border(top: BorderSide(color: c.ink)),
                ),
                child: IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      for (var i = 0; i < items.length; i++) ...[
                        if (i > 0) VerticalDivider(width: 1, thickness: 1, color: c.ink),
                        Expanded(
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: Km1Space.lg, vertical: Km1Space.sm),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(items[i].label, style: cap.copyWith(letterSpacing: 0.7)),
                                Text(
                                  items[i].value,
                                  style: Km1Text.subtitle1.copyWith(fontWeight: FontWeight.w400, color: items[i].danger ? c.dangerInk : c.ink, fontFeatures: _km1Tab),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// 新しく来た行。淡い紺（brandTint）が少し残ってから消える（D52、1 回だけ、2400ms）。動きを減らす設定では光らない。
/// Newly arrived row: a brief brandTint that fades once; nothing with reduced motion.
class Km1NewHighlight extends StatelessWidget {
  const Km1NewHighlight({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    if (_km1Still(context)) return child;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Km1Motion.highlight,
      builder: (context, t, child) {
        final a = t < 0.3 ? 1.0 : 1 - Curves.easeInOut.transform((t - 0.3) / 0.7);
        return DecoratedBox(
          decoration: BoxDecoration(color: Color.lerp(Colors.transparent, c.brandTint, a)),
          child: child,
        );
      },
      child: child,
    );
  }
}

/// 経路・経過の 1 行。stop は止まる所（点）、leg は進む区間（線）。leg で color を省くと点線（歩く）。
/// One timeline row: stop = a dot, leg = a rail; a leg without color is dotted (walking).
class Km1TimelineItem {
  const Km1TimelineItem.stop(this.title, {this.time, this.description, this.current = false}) : leg = false, color = null, icon = null;
  const Km1TimelineItem.leg(this.title, {this.description, this.color, this.icon}) : leg = true, time = null, current = false;
  final bool leg;
  final String title;
  final String? time;
  final String? description;
  final Color? color;
  final IconData? icon;
  final bool current;
}

/// 縦に並ぶ経路・経過（乗換、配送の状況、履歴）。左に時刻、まん中に点と線。
/// Vertical route or history: times on the left, dots and rails in the middle.
class Km1Timeline extends StatelessWidget {
  const Km1Timeline({super.key, required this.items, this.label});
  final List<Km1TimelineItem> items;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    Color? legColor(int i) => (i >= 0 && i < items.length && items[i].leg) ? items[i].color : null;
    return Semantics(
      container: true,
      label: label,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < items.length; i++)
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SizedBox(
                    width: 52 * MediaQuery.textScalerOf(context).scale(1),
                    child: Text(
                      items[i].time ?? '',
                      maxLines: 1,
                      softWrap: false,
                      overflow: TextOverflow.visible,
                      style: Km1Text.body2.copyWith(color: c.ink, fontWeight: FontWeight.w600, fontFeatures: _km1Tab),
                    ),
                  ),
                  const SizedBox(width: Km1Space.md),
                  SizedBox(
                    width: 12,
                    child: ExcludeSemantics(
                      child: CustomPaint(
                        painter: _Km1RailPainter(
                          stop: !items[i].leg,
                          current: items[i].current,
                          color: items[i].leg ? items[i].color : null,
                          walk: items[i].leg && items[i].color == null,
                          above: legColor(i - 1),
                          below: legColor(i + 1),
                          ink: c.ink,
                          dot: c.surface,
                          brand: c.brand,
                          dash: c.inkSecondary,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: Km1Space.md),
                  Expanded(
                    child: Padding(
                      padding: items[i].leg ? const EdgeInsets.fromLTRB(0, Km1Space.sm, 0, Km1Space.md) : const EdgeInsets.only(bottom: Km1Space.sm),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              if (items[i].icon != null) ...[Icon(items[i].icon, size: Km1Size.iconSm, color: c.inkSecondary), const SizedBox(width: Km1Space.xs)],
                              Flexible(
                                child: Text(
                                  items[i].title,
                                  style: items[i].leg ? Km1Text.body1.copyWith(color: c.ink) : Km1Text.subtitle2.copyWith(color: c.ink, height: 24 / 16),
                                ),
                              ),
                            ],
                          ),
                          if (items[i].description != null) Text(items[i].description!, style: Km1Text.caption1.copyWith(color: c.inkSecondary)),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _Km1RailPainter extends CustomPainter {
  _Km1RailPainter({
    required this.stop,
    required this.current,
    required this.color,
    required this.walk,
    required this.above,
    required this.below,
    required this.ink,
    required this.dot,
    required this.brand,
    required this.dash,
  });
  final bool stop, current, walk;
  final Color? color, above, below;
  final Color ink, dot, brand, dash;

  @override
  void paint(Canvas canvas, Size size) {
    const x = 5.0, w = Km1Size.strokeAccent;
    void rail(double y0, double y1, Color col) => canvas.drawRect(Rect.fromLTRB(x - w / 2 + 1, y0, x + w / 2 + 1, y1), Paint()..color = col);
    if (stop) {
      if (above != null) rail(0, 12, above!);
      if (below != null) rail(12, size.height, below!);
      final center = const Offset(6, 12);
      canvas.drawCircle(center, 5, Paint()..color = current ? brand : dot);
      canvas.drawCircle(
        center,
        5,
        Paint()
          ..color = current ? brand : ink
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );
    } else if (walk) {
      for (var y = 0.0; y < size.height; y += 7) {
        rail(y, (y + 3).clamp(0, size.height).toDouble(), dash);
      }
    } else if (color != null) {
      rail(0, size.height, color!);
    }
  }

  @override
  bool shouldRepaint(_Km1RailPainter o) => o.stop != stop || o.current != current || o.color != color || o.walk != walk || o.above != above || o.below != below || o.ink != ink;
}

class Km1StripCell {
  const Km1StripCell({required this.top, required this.main, this.sub, this.icon, this.current = false, this.semanticLabel});
  final String top;
  final String main;
  final String? sub;
  final IconData? icon;
  final bool current;
  final String? semanticLabel;
}

/// 横に送る小さな列（1 時間ごとの天気など）。いまの列は上に紺の線。
/// Horizontally scrolling strip of small cells (hourly weather); the current cell has a navy top line.
class Km1ScrollStrip extends StatelessWidget {
  const Km1ScrollStrip({super.key, required this.cells, required this.label});
  final List<Km1StripCell> cells;
  final String label;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Semantics(
      container: true,
      label: label,
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: c.strokeSubtle)),
        ),
        child: SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              for (final x in cells)
                Semantics(
                  label: x.semanticLabel ?? [x.top, x.main, if (x.sub != null) x.sub!].join('、'),
                  selected: x.current,
                  excludeSemantics: true,
                  child: Container(
                    width: 56,
                    padding: const EdgeInsets.symmetric(vertical: Km1Space.sm),
                    decoration: BoxDecoration(
                      border: Border(
                        top: BorderSide(color: x.current ? c.brand : Colors.transparent, width: Km1Size.strokeThick),
                      ),
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          x.top,
                          style: Km1Text.caption1.copyWith(color: x.current ? c.ink : c.inkSecondary, fontWeight: x.current ? FontWeight.w600 : FontWeight.w400, fontFeatures: _km1Tab),
                        ),
                        if (x.icon != null) ...[const SizedBox(height: Km1Space.xs), Icon(x.icon, size: Km1Size.iconMd, color: c.inkSecondary)],
                        const SizedBox(height: Km1Space.xs),
                        Text(
                          x.main,
                          style: Km1Text.body2.copyWith(color: c.ink, fontWeight: FontWeight.w600, fontFeatures: _km1Tab),
                        ),
                        if (x.sub != null) ...[
                          const SizedBox(height: Km1Space.xs),
                          Text(
                            x.sub!,
                            style: Km1Text.caption1.copyWith(color: c.infoInk, fontFeatures: _km1Tab),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 会話の 1 発言。自分は右・紺（brandBand）、相手は左・中立の塗り（fillNeutral）。
/// One message: own messages right on brandBand, others left on fillNeutral.
class Km1Message extends StatelessWidget {
  const Km1Message({super.key, required this.text, this.me = false, this.sender, this.time, this.status});
  final String text;
  final bool me;
  final String? sender;
  final String? time;
  final String? status;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final meta = [if (time != null) time!, if (status != null) status!].join(' ');
    return Semantics(
      container: true,
      label: '${me ? '自分' : (sender ?? '相手')}: $text${meta.isEmpty ? '' : '、$meta'}',
      excludeSemantics: true,
      child: Align(
        alignment: me ? Alignment.centerRight : Alignment.centerLeft,
        child: FractionallySizedBox(
          widthFactor: 0.8,
          alignment: me ? Alignment.centerRight : Alignment.centerLeft,
          child: Column(
            crossAxisAlignment: me ? CrossAxisAlignment.end : CrossAxisAlignment.start,
            children: [
              if (!me && sender != null)
                Text(
                  sender!,
                  style: Km1Text.caption1.copyWith(color: c.inkSecondary, fontWeight: FontWeight.w600),
                ),
              if (!me && sender != null) const SizedBox(height: Km1Space.xxs),
              DecoratedBox(
                decoration: BoxDecoration(color: me ? c.brandBand : c.fillNeutral, borderRadius: BorderRadius.circular(Km1Radius.md)),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: Km1Space.md, vertical: Km1Space.sm),
                  child: Text(text, style: Km1Text.body1Para.copyWith(color: me ? c.onBrand : c.ink)),
                ),
              ),
              if (meta.isNotEmpty) ...[
                const SizedBox(height: Km1Space.xxs),
                Text(
                  meta,
                  style: Km1Text.caption1.copyWith(color: c.inkSecondary, fontFeatures: _km1Tab),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// 会話の日付の区切り / Day divider inside a conversation
class Km1DayDivider extends StatelessWidget {
  const Km1DayDivider(this.label, {super.key});
  final String label;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: Km1Space.sm),
    child: Center(
      child: Text(label, style: Km1Text.caption1.copyWith(color: context.km1.inkSecondary)),
    ),
  );
}

/// 会話の並び。発言の間は 12。/ Conversation column, 12 between messages.
class Km1Conversation extends StatelessWidget {
  const Km1Conversation({super.key, required this.children, this.label = '会話'});
  final List<Widget> children;
  final String label;
  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    label: label,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < children.length; i++) ...[if (i > 0) const SizedBox(height: Km1Space.md), children[i]],
      ],
    ),
  );
}

// ---------------------------------------------------------------------------
// D53: 絞り込みと比較 / filtering and comparison
// ---------------------------------------------------------------------------

String _km1Count(num n) => km1FormatYen(n, unit: false);

/// 条件のボタン。効いていると紺の塗りで「label：valueText」/ a condition button
class Km1FilterButtonData {
  const Km1FilterButtonData({required this.label, this.valueText, this.active = false, this.onPressed});
  final String label;
  final String? valueText;
  final bool active;
  final VoidCallback? onPressed;
}

/// かけている条件 / an applied condition
class Km1AppliedFilter {
  const Km1AppliedFilter(this.label, this.onRemove);
  final String label;
  final VoidCallback onRemove;
}

class _Km1FilterButton extends StatelessWidget {
  const _Km1FilterButton({required this.label, this.active = false, this.onPressed, this.leading, this.trailing, this.semanticsLabel});
  final String label;
  final bool active;
  final VoidCallback? onPressed;
  final Widget? leading;
  final Widget? trailing;
  final String? semanticsLabel;
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final hit = context.km1Target < 32 ? 32.0 : context.km1Target;
    final fg = active ? c.onBrand : c.ink;
    return Semantics(
      button: true,
      label: semanticsLabel ?? label,
      excludeSemantics: true,
      child: ConstrainedBox(
        constraints: BoxConstraints(minHeight: hit),
        child: Center(
          widthFactor: 1,
          child: Material(
            color: active ? c.brand : c.surface,
            shape: RoundedRectangleBorder(
              side: BorderSide(color: active ? c.brand : c.strokeStrong),
              borderRadius: BorderRadius.circular(Km1Radius.md),
            ),
            child: InkWell(
              onTap: onPressed,
              borderRadius: BorderRadius.circular(Km1Radius.md),
              child: Container(
                height: 32,
                padding: EdgeInsets.only(left: Km1Space.md, right: trailing == null ? Km1Space.md : Km1Space.sm),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (leading != null) ...[leading!, const SizedBox(width: Km1Space.xs)],
                    Text(label, style: (active ? Km1Text.body1Strong : Km1Text.body1).copyWith(color: fg)),
                    if (trailing != null) ...[const SizedBox(width: Km1Space.xs), trailing!],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 一覧を絞り込む帯。検索・条件のボタン・件数・かけている条件・並べ替えを 1 か所にまとめる（D53）。
/// Filter bar: search, condition buttons, result count, applied conditions and sort in one place.
class Km1FilterBar extends StatelessWidget {
  const Km1FilterBar({super.key, this.search, this.filters = const [], this.onOpenAll, required this.count, this.unit = '件', this.applied = const [], this.onClearAll, this.sort});

  /// 検索の欄（TextField など）。/ a search field widget
  final Widget? search;
  final List<Km1FilterButtonData> filters;
  final VoidCallback? onOpenAll;
  final int count;
  final String unit;
  final List<Km1AppliedFilter> applied;
  final VoidCallback? onClearAll;

  /// 並べ替え（DropdownButton など）。右端に置く。/ sort control, placed at the right end
  final Widget? sort;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final n = filters.where((f) => f.active).length;
    final wide = MediaQuery.sizeOf(context).width >= 640;
    final buttons = <Widget>[
      if (onOpenAll != null)
        _Km1FilterButton(
          label: '条件',
          active: n > 0,
          onPressed: onOpenAll,
          semanticsLabel: n > 0 ? '条件、$n 件かけています' : '条件',
          leading: Km1BIcon(Km1BIconName.filter, size: Km1Size.iconSm, color: n > 0 ? c.onBrand : c.ink),
          trailing: n > 0
              ? Container(
                  constraints: const BoxConstraints(minWidth: 20),
                  height: 20,
                  alignment: Alignment.center,
                  padding: const EdgeInsets.symmetric(horizontal: Km1Space.xs),
                  decoration: BoxDecoration(color: c.onBrand, borderRadius: BorderRadius.circular(Km1Radius.sm)),
                  child: Text(
                    '$n',
                    style: Km1Text.caption1.copyWith(color: c.brand, fontWeight: FontWeight.w600, fontFeatures: _km1Tab),
                  ),
                )
              : null,
        ),
      for (final f in filters)
        _Km1FilterButton(
          label: f.active && f.valueText != null ? '${f.label}：${f.valueText}' : f.label,
          active: f.active,
          onPressed: f.onPressed,
          trailing: Km1BIcon(Km1BIconName.chevronDown, size: Km1Size.iconSm, color: f.active ? c.onBrand : c.ink),
        ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (search != null) ...[search!, const SizedBox(height: Km1Space.md)],
        wide
            ? Wrap(spacing: Km1Space.sm, runSpacing: Km1Space.sm, children: buttons)
            : SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    for (var i = 0; i < buttons.length; i++) ...[if (i > 0) const SizedBox(width: Km1Space.sm), buttons[i]],
                  ],
                ),
              ),
        const SizedBox(height: Km1Space.md),
        DecoratedBox(
          decoration: BoxDecoration(
            border: Border(bottom: BorderSide(color: c.ink, width: 2)),
          ),
          child: Padding(
            padding: const EdgeInsets.only(bottom: Km1Space.sm),
            // 件数と並べ替えを 1 行に、かけている条件はその下に（Web のスマホと同じ）/ count and sort on one row, applied below
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Semantics(
                      liveRegion: true,
                      label: '${_km1Count(count)} $unit',
                      excludeSemantics: true,
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.baseline,
                        textBaseline: TextBaseline.alphabetic,
                        children: [
                          Text(
                            _km1Count(count),
                            style: Km1Text.subtitle1.copyWith(fontSize: 28, height: 36 / 28, fontWeight: FontWeight.w600, color: c.ink, fontFeatures: _km1Tab),
                          ),
                          const SizedBox(width: Km1Space.xs),
                          Text(unit, style: Km1Text.body1Strong.copyWith(color: c.inkSecondary)),
                        ],
                      ),
                    ),
                    const Spacer(),
                    if (sort != null) sort!,
                  ],
                ),
                if (applied.isNotEmpty) ...[
                  const SizedBox(height: Km1Space.sm),
                  Wrap(
                    spacing: Km1Space.sm,
                    runSpacing: Km1Space.sm,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      for (final a in applied)
                        Semantics(
                          button: true,
                          label: '${a.label} を外す',
                          excludeSemantics: true,
                          child: Material(
                            color: c.fillNeutral,
                            borderRadius: BorderRadius.circular(Km1Radius.md),
                            child: InkWell(
                              onTap: a.onRemove,
                              borderRadius: BorderRadius.circular(Km1Radius.md),
                              child: Container(
                                height: 32,
                                padding: const EdgeInsets.only(left: Km1Space.md, right: Km1Space.sm),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(a.label, style: Km1Text.body1.copyWith(color: c.ink)),
                                    const SizedBox(width: Km1Space.xs),
                                    Km1BIcon(Km1BIconName.dismiss, size: Km1Size.iconSm, color: c.ink),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      if (applied.length > 1 && onClearAll != null) TextButton(onPressed: onClearAll, child: const Text('すべて外す')),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// 条件のまとまり / a group of conditions
class Km1FilterGroup {
  const Km1FilterGroup({required this.title, required this.options, this.multiple = true});
  final String title;
  final List<Km1FilterOption> options;
  final bool multiple;
}

class Km1FilterOption {
  const Km1FilterOption({required this.label, required this.selected, required this.onChanged, this.count});
  final String label;
  final bool selected;
  final ValueChanged<bool> onChanged;
  final int? count;
}

/// すべての条件の欄。選択肢ごとに件数、0 件は押せない、下に「n 件を表示」（D53）。
/// Filter panel: counts per option, zero-count options disabled, a footer button with the resulting count.
class Km1FilterPanel extends StatelessWidget {
  const Km1FilterPanel({super.key, required this.groups, required this.resultCount, this.unit = '件', this.onApply, this.onReset, this.extra = const []});
  final List<Km1FilterGroup> groups;
  final int resultCount;

  /// 件数の単位。FilterBar とそろえる / count unit, same as the filter bar
  final String unit;
  final VoidCallback? onApply;
  final VoidCallback? onReset;

  /// 範囲の欄など、選択肢以外の条件 / extra condition widgets such as a range
  final List<Widget> extra;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(
          child: ListView(
            padding: const EdgeInsets.all(Km1Space.lg),
            children: [
              for (final g in groups) ...[
                Semantics(
                  header: true,
                  child: Container(
                    padding: const EdgeInsets.only(bottom: Km1Space.smNudge),
                    decoration: BoxDecoration(
                      border: Border(bottom: BorderSide(color: c.ink, width: 2)),
                    ),
                    child: Text(g.title, style: Km1Text.subtitle2.copyWith(color: c.ink)),
                  ),
                ),
                for (final o in g.options) _option(c, g, o),
                const SizedBox(height: Km1Space.xxl),
              ],
              ...extra,
            ],
          ),
        ),
        // onApply がないとき（PC の横の欄で、変えたらすぐ効く）は確定のボタンを出さない / no apply button for live panels
        if (onApply != null || onReset != null)
          DecoratedBox(
            decoration: BoxDecoration(
              color: c.surface,
              border: Border(top: BorderSide(color: c.stroke)),
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: Km1Space.lg, vertical: Km1Space.md),
              child: Row(
                children: [
                  if (onReset != null) TextButton(onPressed: onReset, child: const Text('すべて外す')),
                  const Spacer(),
                  if (onApply != null) FilledButton(onPressed: resultCount == 0 ? null : onApply, child: Text(resultCount == 0 ? '当てはまるものがない' : '${_km1Count(resultCount)}\u00A0${unit}を表示')),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Widget _option(Km1Colors c, Km1FilterGroup g, Km1FilterOption o) {
    final none = o.count == 0 && !o.selected;
    final fg = none ? c.inkDisabled : c.ink;
    return MergeSemantics(
      child: InkWell(
        onTap: none ? null : () => o.onChanged(!o.selected),
        child: Container(
          constraints: const BoxConstraints(minHeight: 44),
          decoration: BoxDecoration(
            border: Border(bottom: BorderSide(color: c.strokeSubtle)),
          ),
          child: Row(
            children: [
              g.multiple
                  ? Checkbox(value: o.selected, onChanged: none ? null : (v) => o.onChanged(v ?? false))
                  : Radio<bool>(value: true, groupValue: o.selected ? true : null, onChanged: none ? null : (_) => o.onChanged(true)),
              const SizedBox(width: Km1Space.xs),
              Expanded(
                child: Text(o.label, style: Km1Text.body1.copyWith(color: fg)),
              ),
              if (o.count != null)
                Text(
                  '${o.count} 件',
                  style: Km1Text.body1.copyWith(color: none ? c.inkDisabled : c.inkSecondary, fontFeatures: _km1Tab),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 比べる物を集める帯。2〜4 個（D53）/ compare tray: collects 2–4 items
class Km1CompareTray extends StatelessWidget {
  const Km1CompareTray({super.key, required this.items, this.max = 4, required this.onRemove, this.onCompare, this.onClear});
  final List<String> items;
  final int max;
  final ValueChanged<int> onRemove;
  final VoidCallback? onCompare;
  final VoidCallback? onClear;

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final need = items.length < 2 ? 2 - items.length : 0;
    return Semantics(
      container: true,
      label: '比べる物',
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: Km1Space.lg, vertical: Km1Space.md),
        decoration: BoxDecoration(
          color: c.surface,
          border: Border(top: BorderSide(color: c.ink, width: 2)),
        ),
        // 見出しと操作を 1 行に、選んだ物はその下で横に動かす / head and actions on one row, items scroll below
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      children: [
                        const TextSpan(text: '比べる '),
                        TextSpan(
                          text: '${items.length} / $max',
                          style: TextStyle(color: c.inkSecondary, fontFeatures: _km1Tab),
                        ),
                      ],
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Km1Text.body1Strong.copyWith(color: c.ink),
                  ),
                ),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (need > 0) Text('あと $need 個選ぶ', style: Km1Text.body1.copyWith(color: c.inkSecondary)),
                    if (onClear != null) TextButton(onPressed: onClear, child: const Text('空にする')),
                    const SizedBox(width: Km1Space.sm),
                    FilledButton(onPressed: items.length < 2 ? null : onCompare, child: const Text('比べる')),
                  ],
                ),
              ],
            ),
            if (items.isNotEmpty) ...[
              const SizedBox(height: Km1Space.sm),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    for (var i = 0; i < items.length; i++) ...[
                      if (i > 0) const SizedBox(width: Km1Space.sm),
                      Container(
                        height: 32,
                        padding: const EdgeInsets.only(left: Km1Space.md),
                        decoration: BoxDecoration(
                          border: Border.all(color: c.strokeStrong),
                          borderRadius: BorderRadius.circular(Km1Radius.md),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(items[i], style: Km1Text.body1.copyWith(color: c.ink)),
                            IconButton(
                              tooltip: '${items[i]} を外す',
                              constraints: const BoxConstraints.tightFor(width: 32, height: 30),
                              padding: EdgeInsets.zero,
                              onPressed: () => onRemove(i),
                              icon: Km1BIcon(Km1BIconName.dismiss, size: Km1Size.iconSm, color: c.inkSecondary),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// 比べる表の 1 行。values は数（num）か文字。best に良い向き（min・max）/ one comparison row
class Km1CompareRow {
  const Km1CompareRow({required this.label, required this.values, this.unit, this.best, this.bestLabel, this.bars = false});
  final String label;
  final List<Object?> values;
  final String? unit;
  final Km1Best? best;
  final String? bestLabel;
  final bool bars;
}

enum Km1Best { min, max }

class Km1CompareSection {
  const Km1CompareSection({this.title, required this.rows});
  final String? title;
  final List<Km1CompareRow> rows;
}

class Km1CompareItem {
  const Km1CompareItem({required this.name, this.sub});
  final String name;
  final String? sub;
}

/// 2〜4 個を横に並べて比べる表（D53）。良い値は太字の紺と文字の印、同じ値の行は薄く、「違いだけ表示」で隠せる。
/// 幅が足りないときは表全体が横に動く。/ Comparison table: best value marked in text, identical rows faded, diff-only toggle.
class Km1CompareTable extends StatefulWidget {
  const Km1CompareTable({super.key, required this.items, required this.sections, this.onRemove, this.diffOnly = false});
  final List<Km1CompareItem> items;
  final List<Km1CompareSection> sections;
  final ValueChanged<int>? onRemove;
  final bool diffOnly;
  @override
  State<Km1CompareTable> createState() => _Km1CompareTableState();
}

class _Km1CompareTableState extends State<Km1CompareTable> {
  late bool diff = widget.diffOnly;
  static const double _labelW = 112, _colW = 148;

  String _text(Object? v, String? unit) {
    if (v == null) return '—';
    if (v is num) return '${km1FormatYen(v, unit: false)}${unit == null ? '' : ' $unit'}';
    return v.toString();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final n = widget.items.length;
    Widget cell(Widget child, {double? w, Color? line, double lineW = 1, EdgeInsets? pad}) => Container(
      width: w ?? _colW,
      padding: pad ?? const EdgeInsets.symmetric(horizontal: Km1Space.md, vertical: Km1Space.sm),
      decoration: BoxDecoration(
        border: Border(
          bottom: BorderSide(color: line ?? c.strokeSubtle, width: lineW),
        ),
      ),
      child: child,
    );
    final labelRows = <Widget>[];
    final valueRows = <Widget>[];
    // 見出しの行 / header row
    labelRows.add(
      _Km1CmpRowLabel(
        label: '',
        color: c.inkSecondary,
        line: c.ink,
        lineW: 2,
        width: _labelW,
        cells: [
          for (var i = 0; i < n; i++)
            cell(
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.items[i].name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Km1Text.subtitle2.copyWith(color: c.ink),
                        ),
                        if (widget.items[i].sub != null)
                          Text(
                            widget.items[i].sub!,
                            style: Km1Text.body1.copyWith(color: c.inkSecondary, fontFeatures: _km1Tab),
                          ),
                      ],
                    ),
                  ),
                  if (widget.onRemove != null)
                    IconButton(
                      tooltip: '${widget.items[i].name} を比較から外す',
                      constraints: const BoxConstraints.tightFor(width: 32, height: 32),
                      padding: EdgeInsets.zero,
                      onPressed: () => widget.onRemove!(i),
                      icon: Km1BIcon(Km1BIconName.dismiss, size: Km1Size.iconSm, color: c.inkSecondary),
                    ),
                ],
              ),
              line: c.ink,
              lineW: 2,
            ),
        ],
      ),
    );
    valueRows.add(const SizedBox.shrink());
    for (final sec in widget.sections) {
      final rows = sec.rows.where((r) {
        final t = r.values.map((v) => _text(v, r.unit)).toSet();
        return !(diff && t.length <= 1);
      }).toList();
      if (rows.isEmpty) continue;
      if (sec.title != null) {
        final head = Padding(
          padding: const EdgeInsets.only(top: Km1Space.lg, bottom: Km1Space.smNudge),
          child: Text(sec.title!, style: Km1Text.body1Strong.copyWith(color: c.ink)),
        );
        labelRows.add(
          Semantics(
            header: true,
            child: Container(
              width: _labelW,
              decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: c.ink)),
              ),
              child: head,
            ),
          ),
        );
        valueRows.add(
          Container(
            width: _colW * n,
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: c.ink)),
            ),
            child: Opacity(opacity: 0, child: head),
          ),
        );
      }
      for (final r in rows) {
        final texts = r.values.map((v) => _text(v, r.unit)).toList();
        final same = texts.toSet().length <= 1;
        final nums = r.values.map((v) => v is num ? v.toDouble() : null).toList();
        final known = nums.whereType<double>().toList();
        double? bestV;
        if (r.best != null && !same && known.length > 1) {
          bestV = r.best == Km1Best.min ? known.reduce((a, b) => a < b ? a : b) : known.reduce((a, b) => a > b ? a : b);
        }
        final top = known.isEmpty ? 0.0 : known.reduce((a, b) => a > b ? a : b);
        final cells = <Widget>[];
        for (var i = 0; i < n; i++) {
          final isBest = bestV != null && nums[i] == bestV;
          cells.add(
            Semantics(
              label: '${widget.items[i].name}、${r.label}、${texts[i]}${isBest ? '、${r.bestLabel ?? (r.best == Km1Best.min ? '最小' : '最大')}' : ''}',
              excludeSemantics: true,
              child: cell(
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      texts[i],
                      style: (isBest ? Km1Text.body1Strong : Km1Text.body1).copyWith(color: isBest ? c.brandInk : (same ? c.inkSecondary : c.ink), fontFeatures: _km1Tab),
                    ),
                    if (r.bars && nums[i] != null && top > 0) ...[
                      const SizedBox(height: Km1Space.xs),
                      Container(
                        height: 4,
                        color: c.surfacePressed,
                        alignment: Alignment.centerLeft,
                        child: FractionallySizedBox(
                          widthFactor: nums[i]! / top,
                          child: Container(color: isBest ? c.brandStroke : c.chartContext),
                        ),
                      ),
                    ],
                    if (isBest)
                      Text(
                        r.bestLabel ?? (r.best == Km1Best.min ? '最小' : '最大'),
                        style: Km1Text.caption1.copyWith(color: c.brandInk, fontWeight: FontWeight.w600),
                      ),
                  ],
                ),
              ),
            ),
          );
        }
        // 行の高さを左右でそろえるため、値の行と項目名を同じ IntrinsicHeight の中に入れる
        // label and values share one IntrinsicHeight so both columns keep the same row height
        labelRows.add(_Km1CmpRowLabel(label: r.label, color: c.inkSecondary, line: c.strokeSubtle, width: _labelW, cells: cells));
        valueRows.add(const SizedBox.shrink());
      }
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('違いだけ表示', style: Km1Text.body1.copyWith(color: c.ink)),
              const SizedBox(width: Km1Space.sm),
              Switch(value: diff, onChanged: (v) => setState(() => diff = v)),
            ],
          ),
        ),
        const SizedBox(height: Km1Space.sm),
        _Km1CmpBody(labels: labelRows, values: valueRows, labelWidth: _labelW, colWidth: _colW, n: n),
      ],
    );
  }
}

class _Km1CmpRowLabel extends StatelessWidget {
  const _Km1CmpRowLabel({required this.label, required this.color, required this.line, this.lineW = 1, required this.width, required this.cells});
  final String label;
  final Color color, line;
  final double lineW;
  final double width;
  final List<Widget> cells;
  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}

/// 表の本体。幅が足りないと表全体が横に動く（Flutter では項目名の列は固定しない）/ table body; scrolls horizontally as a whole
class _Km1CmpBody extends StatelessWidget {
  const _Km1CmpBody({required this.labels, required this.values, required this.labelWidth, required this.colWidth, required this.n});
  final List<Widget> labels, values;
  final double labelWidth, colWidth;
  final int n;
  @override
  Widget build(BuildContext context) {
    final c = context.km1;
    final rows = <Widget>[];
    for (var i = 0; i < labels.length; i++) {
      final l = labels[i];
      if (l is _Km1CmpRowLabel) {
        rows.add(
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Container(
                  width: labelWidth,
                  padding: const EdgeInsets.only(top: Km1Space.sm, bottom: Km1Space.sm, right: Km1Space.md),
                  decoration: BoxDecoration(
                    color: c.surface,
                    border: Border(
                      bottom: BorderSide(color: l.line, width: l.lineW),
                    ),
                  ),
                  child: Text(l.label, style: Km1Text.body1.copyWith(color: l.color)),
                ),
                ...l.cells,
              ],
            ),
          ),
        );
      } else {
        rows.add(Row(crossAxisAlignment: CrossAxisAlignment.start, children: [l, values[i]]));
      }
    }
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: SizedBox(
        width: labelWidth + colWidth * n,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: rows),
      ),
    );
  }
}
