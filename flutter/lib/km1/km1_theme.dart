// KM1 km1_theme.dart — tokens.json から自動生成。直接編集しない。
// Generated from tokens.json; do not edit by hand.
//
// 使い方 / Usage:
//   MaterialApp(theme: Km1Theme.light(), darkTheme: Km1Theme.dark(), themeMode: ThemeMode.system, ...)
//   色は Theme.of(context).extension<Km1Colors>()! 経由で意味づけトークンを使う。
//   Use semantic tokens via Theme.of(context).extension<Km1Colors>()!.
//
// アイコンは KM1 のアイコン（km1_icons.dart の Km1Icons と KM1Icons.ttf）を使い、Icons.*（Material）は使わない。
// Use KM1 icons (Km1Icons in km1_icons.dart + KM1Icons.ttf); do not use Icons.* (Material).
// Material は土台として使うだけで、見た目は下のテーマで上書きする。
// Material is only the base widget layer; the look is overridden below.

import 'package:flutter/foundation.dart' show defaultTargetPlatform;
import 'package:flutter/material.dart';
// Flutter 3.50 から material.dart が Cupertino の画面切り替えを含まないため、直接読む / Flutter 3.50+ no longer re-exports it from material.dart
import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;

@immutable
class Km1Colors extends ThemeExtension<Km1Colors> {
  const Km1Colors({
    required this.brandDarkTint,
    required this.blueDarkTint,
    required this.redDarkTint,
    required this.greenDarkTint,
    required this.orangeDarkTint,
    required this.canvas,
    required this.surface,
    required this.surfaceSubtle,
    required this.surfaceMuted,
    required this.surfaceSunken,
    required this.surfaceHover,
    required this.surfacePressed,
    required this.fillNeutral,
    required this.ink,
    required this.inkSecondary,
    required this.inkTertiary,
    required this.inkDisabled,
    required this.stroke,
    required this.strokeSubtle,
    required this.strokeStrong,
    required this.chartContext,
    required this.iconInk,
    required this.iconTintStart,
    required this.iconTintEnd,
    required this.brand,
    required this.brandHover,
    required this.brandPressed,
    required this.onBrand,
    required this.onBrandSubtle,
    required this.brandBand,
    required this.brandInk,
    required this.brandTint,
    required this.brandStroke,
    required this.focusRing,
    required this.infoInk,
    required this.infoTint,
    required this.danger,
    required this.dangerInk,
    required this.dangerTint,
    required this.successInk,
    required this.successTint,
    required this.warningInk,
    required this.warningTint,
  });

  final Color brandDarkTint;
  final Color blueDarkTint;
  final Color redDarkTint;
  final Color greenDarkTint;
  final Color orangeDarkTint;
  final Color canvas;
  final Color surface;
  final Color surfaceSubtle;
  final Color surfaceMuted;
  final Color surfaceSunken;
  final Color surfaceHover;
  final Color surfacePressed;
  final Color fillNeutral;
  final Color ink;
  final Color inkSecondary;
  final Color inkTertiary;
  final Color inkDisabled;
  final Color stroke;
  final Color strokeSubtle;
  final Color strokeStrong;
  final Color chartContext;
  final Color iconInk;
  final Color iconTintStart;
  final Color iconTintEnd;
  final Color brand;
  final Color brandHover;
  final Color brandPressed;
  final Color onBrand;
  final Color onBrandSubtle;
  final Color brandBand;
  final Color brandInk;
  final Color brandTint;
  final Color brandStroke;
  final Color focusRing;
  final Color infoInk;
  final Color infoTint;
  final Color danger;
  final Color dangerInk;
  final Color dangerTint;
  final Color successInk;
  final Color successTint;
  final Color warningInk;
  final Color warningTint;

  static const Km1Colors light = Km1Colors(
    brandDarkTint: Color(0xFF333543),
    blueDarkTint: Color(0xFF253341),
    redDarkTint: Color(0xFF3E2E2F),
    greenDarkTint: Color(0xFF273627),
    orangeDarkTint: Color(0xFF42342B),
    canvas: Color(0xFFF5F5F5),
    surface: Color(0xFFFFFFFF),
    surfaceSubtle: Color(0xFFFAFAFA),
    surfaceMuted: Color(0xFFF5F5F5),
    surfaceSunken: Color(0xFFF0F0F0),
    surfaceHover: Color(0xFFF5F5F5),
    surfacePressed: Color(0xFFE0E0E0),
    fillNeutral: Color(0xFFF0F0F0),
    ink: Color(0xFF242424),
    inkSecondary: Color(0xFF616161),
    inkTertiary: Color(0xFF616161),
    inkDisabled: Color(0xFFBDBDBD),
    stroke: Color(0xFFD1D1D1),
    strokeSubtle: Color(0xFFE0E0E0),
    strokeStrong: Color(0xFF616161),
    chartContext: Color(0xFF8A8A8A),
    iconInk: Color(0xFF657283),
    iconTintStart: Color(0xFFF6F8FB),
    iconTintEnd: Color(0xFFD3DCE7),
    brand: Color(0xFF10218B),
    brandHover: Color(0xFF0C1A6E),
    brandPressed: Color(0xFF081257),
    onBrand: Color(0xFFFFFFFF),
    onBrandSubtle: Color(0xFF707AB9),
    brandBand: Color(0xFF10218B),
    brandInk: Color(0xFF10218B),
    brandTint: Color(0xFFECEFFC),
    brandStroke: Color(0xFF10218B),
    focusRing: Color(0xFF000000),
    infoInk: Color(0xFF0F6CBD),
    infoTint: Color(0xFFEBF3FC),
    danger: Color(0xFFB10E1C),
    dangerInk: Color(0xFFB10E1C),
    dangerTint: Color(0xFFFDF3F4),
    successInk: Color(0xFF107C10),
    successTint: Color(0xFFF1FAF1),
    warningInk: Color(0xFFBC4B09),
    warningTint: Color(0xFFFFF9F5),
  );

  static const Km1Colors dark = Km1Colors(
    brandDarkTint: Color(0xFF333543),
    blueDarkTint: Color(0xFF253341),
    redDarkTint: Color(0xFF3E2E2F),
    greenDarkTint: Color(0xFF273627),
    orangeDarkTint: Color(0xFF42342B),
    canvas: Color(0xFF141414),
    surface: Color(0xFF292929),
    surfaceSubtle: Color(0xFF1F1F1F),
    surfaceMuted: Color(0xFF141414),
    surfaceSunken: Color(0xFF0A0A0A),
    surfaceHover: Color(0xFF383838),
    surfacePressed: Color(0xFF1F1F1F),
    fillNeutral: Color(0xFF383838),
    ink: Color(0xFFFFFFFF),
    inkSecondary: Color(0xFFADADAD),
    inkTertiary: Color(0xFFADADAD),
    inkDisabled: Color(0xFF5C5C5C),
    stroke: Color(0xFF666666),
    strokeSubtle: Color(0xFF525252),
    strokeStrong: Color(0xFFD6D6D6),
    chartContext: Color(0xFF8A8A8A),
    iconInk: Color(0xFF9AA7B8),
    iconTintStart: Color(0xFF3B4452),
    iconTintEnd: Color(0xFF2A313B),
    brand: Color(0xFF3A4FD1),
    brandHover: Color(0xFF4A5FE0),
    brandPressed: Color(0xFF2C3FB8),
    onBrand: Color(0xFFFFFFFF),
    onBrandSubtle: Color(0xFF707AB9),
    brandBand: Color(0xFF10218B),
    brandInk: Color(0xFF99A6FF),
    brandTint: Color(0xFF333543),
    brandStroke: Color(0xFF7A8CF5),
    focusRing: Color(0xFFFFFFFF),
    infoInk: Color(0xFF479EF5),
    infoTint: Color(0xFF253341),
    danger: Color(0xFFC50F1F),
    dangerInk: Color(0xFFE37D80),
    dangerTint: Color(0xFF3E2E2F),
    successInk: Color(0xFF54B054),
    successTint: Color(0xFF273627),
    warningInk: Color(0xFFFAA06B),
    warningTint: Color(0xFF42342B),
  );

  @override
  Km1Colors copyWith({
    Color? brandDarkTint,
    Color? blueDarkTint,
    Color? redDarkTint,
    Color? greenDarkTint,
    Color? orangeDarkTint,
    Color? canvas,
    Color? surface,
    Color? surfaceSubtle,
    Color? surfaceMuted,
    Color? surfaceSunken,
    Color? surfaceHover,
    Color? surfacePressed,
    Color? fillNeutral,
    Color? ink,
    Color? inkSecondary,
    Color? inkTertiary,
    Color? inkDisabled,
    Color? stroke,
    Color? strokeSubtle,
    Color? strokeStrong,
    Color? chartContext,
    Color? iconInk,
    Color? iconTintStart,
    Color? iconTintEnd,
    Color? brand,
    Color? brandHover,
    Color? brandPressed,
    Color? onBrand,
    Color? onBrandSubtle,
    Color? brandBand,
    Color? brandInk,
    Color? brandTint,
    Color? brandStroke,
    Color? focusRing,
    Color? infoInk,
    Color? infoTint,
    Color? danger,
    Color? dangerInk,
    Color? dangerTint,
    Color? successInk,
    Color? successTint,
    Color? warningInk,
    Color? warningTint,
  }) => Km1Colors(
    brandDarkTint: brandDarkTint ?? this.brandDarkTint,
    blueDarkTint: blueDarkTint ?? this.blueDarkTint,
    redDarkTint: redDarkTint ?? this.redDarkTint,
    greenDarkTint: greenDarkTint ?? this.greenDarkTint,
    orangeDarkTint: orangeDarkTint ?? this.orangeDarkTint,
    canvas: canvas ?? this.canvas,
    surface: surface ?? this.surface,
    surfaceSubtle: surfaceSubtle ?? this.surfaceSubtle,
    surfaceMuted: surfaceMuted ?? this.surfaceMuted,
    surfaceSunken: surfaceSunken ?? this.surfaceSunken,
    surfaceHover: surfaceHover ?? this.surfaceHover,
    surfacePressed: surfacePressed ?? this.surfacePressed,
    fillNeutral: fillNeutral ?? this.fillNeutral,
    ink: ink ?? this.ink,
    inkSecondary: inkSecondary ?? this.inkSecondary,
    inkTertiary: inkTertiary ?? this.inkTertiary,
    inkDisabled: inkDisabled ?? this.inkDisabled,
    stroke: stroke ?? this.stroke,
    strokeSubtle: strokeSubtle ?? this.strokeSubtle,
    strokeStrong: strokeStrong ?? this.strokeStrong,
    chartContext: chartContext ?? this.chartContext,
    iconInk: iconInk ?? this.iconInk,
    iconTintStart: iconTintStart ?? this.iconTintStart,
    iconTintEnd: iconTintEnd ?? this.iconTintEnd,
    brand: brand ?? this.brand,
    brandHover: brandHover ?? this.brandHover,
    brandPressed: brandPressed ?? this.brandPressed,
    onBrand: onBrand ?? this.onBrand,
    onBrandSubtle: onBrandSubtle ?? this.onBrandSubtle,
    brandBand: brandBand ?? this.brandBand,
    brandInk: brandInk ?? this.brandInk,
    brandTint: brandTint ?? this.brandTint,
    brandStroke: brandStroke ?? this.brandStroke,
    focusRing: focusRing ?? this.focusRing,
    infoInk: infoInk ?? this.infoInk,
    infoTint: infoTint ?? this.infoTint,
    danger: danger ?? this.danger,
    dangerInk: dangerInk ?? this.dangerInk,
    dangerTint: dangerTint ?? this.dangerTint,
    successInk: successInk ?? this.successInk,
    successTint: successTint ?? this.successTint,
    warningInk: warningInk ?? this.warningInk,
    warningTint: warningTint ?? this.warningTint,
  );

  @override
  Km1Colors lerp(ThemeExtension<Km1Colors>? other, double t) {
    if (other is! Km1Colors) return this;
    return Km1Colors(
      brandDarkTint: Color.lerp(brandDarkTint, other.brandDarkTint, t)!,
      blueDarkTint: Color.lerp(blueDarkTint, other.blueDarkTint, t)!,
      redDarkTint: Color.lerp(redDarkTint, other.redDarkTint, t)!,
      greenDarkTint: Color.lerp(greenDarkTint, other.greenDarkTint, t)!,
      orangeDarkTint: Color.lerp(orangeDarkTint, other.orangeDarkTint, t)!,
      canvas: Color.lerp(canvas, other.canvas, t)!,
      surface: Color.lerp(surface, other.surface, t)!,
      surfaceSubtle: Color.lerp(surfaceSubtle, other.surfaceSubtle, t)!,
      surfaceMuted: Color.lerp(surfaceMuted, other.surfaceMuted, t)!,
      surfaceSunken: Color.lerp(surfaceSunken, other.surfaceSunken, t)!,
      surfaceHover: Color.lerp(surfaceHover, other.surfaceHover, t)!,
      surfacePressed: Color.lerp(surfacePressed, other.surfacePressed, t)!,
      fillNeutral: Color.lerp(fillNeutral, other.fillNeutral, t)!,
      ink: Color.lerp(ink, other.ink, t)!,
      inkSecondary: Color.lerp(inkSecondary, other.inkSecondary, t)!,
      inkTertiary: Color.lerp(inkTertiary, other.inkTertiary, t)!,
      inkDisabled: Color.lerp(inkDisabled, other.inkDisabled, t)!,
      stroke: Color.lerp(stroke, other.stroke, t)!,
      strokeSubtle: Color.lerp(strokeSubtle, other.strokeSubtle, t)!,
      strokeStrong: Color.lerp(strokeStrong, other.strokeStrong, t)!,
      chartContext: Color.lerp(chartContext, other.chartContext, t)!,
      iconInk: Color.lerp(iconInk, other.iconInk, t)!,
      iconTintStart: Color.lerp(iconTintStart, other.iconTintStart, t)!,
      iconTintEnd: Color.lerp(iconTintEnd, other.iconTintEnd, t)!,
      brand: Color.lerp(brand, other.brand, t)!,
      brandHover: Color.lerp(brandHover, other.brandHover, t)!,
      brandPressed: Color.lerp(brandPressed, other.brandPressed, t)!,
      onBrand: Color.lerp(onBrand, other.onBrand, t)!,
      onBrandSubtle: Color.lerp(onBrandSubtle, other.onBrandSubtle, t)!,
      brandBand: Color.lerp(brandBand, other.brandBand, t)!,
      brandInk: Color.lerp(brandInk, other.brandInk, t)!,
      brandTint: Color.lerp(brandTint, other.brandTint, t)!,
      brandStroke: Color.lerp(brandStroke, other.brandStroke, t)!,
      focusRing: Color.lerp(focusRing, other.focusRing, t)!,
      infoInk: Color.lerp(infoInk, other.infoInk, t)!,
      infoTint: Color.lerp(infoTint, other.infoTint, t)!,
      danger: Color.lerp(danger, other.danger, t)!,
      dangerInk: Color.lerp(dangerInk, other.dangerInk, t)!,
      dangerTint: Color.lerp(dangerTint, other.dangerTint, t)!,
      successInk: Color.lerp(successInk, other.successInk, t)!,
      successTint: Color.lerp(successTint, other.successTint, t)!,
      warningInk: Color.lerp(warningInk, other.warningInk, t)!,
      warningTint: Color.lerp(warningTint, other.warningTint, t)!,
    );
  }
}

abstract final class Km1Space {
  static const double none = 0.0;
  static const double xxs = 2.0;
  static const double xs = 4.0;
  static const double smNudge = 6.0;
  static const double sm = 8.0;
  static const double mdNudge = 10.0;
  static const double md = 12.0;
  static const double lg = 16.0;
  static const double xl = 20.0;
  static const double xxl = 24.0;
  static const double xxxl = 32.0;
  static const double targetCompact = 32.0;
  static const double target = 44.0;
}

/// 用途別の余白（KM1-TOK-001）。新しい値ではなく Km1Space を指す。/ Role spacing aliases pointing to Km1Space.
abstract final class Km1SpaceRole {
  static const double layoutSectionGap = Km1Space.xxl;
  static const double layoutRegionGap = Km1Space.xxxl;
  static const double containerCardPaddingCompact = Km1Space.md;
  static const double containerCardPaddingRegular = Km1Space.lg;
  static const double containerCardPaddingSpacious = Km1Space.xxl;
  static const double collectionItemGapCompact = Km1Space.xs;
  static const double collectionItemGapRegular = Km1Space.sm;
  static const double collectionItemGapSpacious = Km1Space.lg;
}

/// 密度（KM1-TOK-001-C）。Card・Table・SortableList だけに使う。操作領域は変えない。
/// Density for Card, Table and SortableList only; never changes hit areas.
enum Km1Density {
  compact,
  regular,
  spacious;

  /// コンテナ（Card）の内側の余白 / Container (Card) padding
  double get containerPadding => switch (this) {
    Km1Density.compact => Km1SpaceRole.containerCardPaddingCompact,
    Km1Density.regular => Km1SpaceRole.containerCardPaddingRegular,
    Km1Density.spacious => Km1SpaceRole.containerCardPaddingSpacious,
  };

  /// 集合部品の項目の間 / Gap between collection items
  double get itemGap => switch (this) {
    Km1Density.compact => Km1SpaceRole.collectionItemGapCompact,
    Km1Density.regular => Km1SpaceRole.collectionItemGapRegular,
    Km1Density.spacious => Km1SpaceRole.collectionItemGapSpacious,
  };

  /// 表の行の最小の高さ。compact は中身に合わせる（操作部品のある行は、その部品の高さが残る）。
  /// Minimum table row height; compact follows content (rows with controls keep the control's height).
  double rowMinHeight(double target) => switch (this) {
    Km1Density.compact => 0,
    Km1Density.regular => target,
    Km1Density.spacious => target + Km1Space.sm,
  };
}

abstract final class Km1Radius {
  static const double none = 0.0;
  static const double sm = 2.0;
  static const double md = 4.0;
  static const double lg = 6.0;
  static const double xl = 8.0;
  static const double xxl = 12.0;
  static const double circular = 9999.0;
}

abstract final class Km1Shadow {
  static const List<BoxShadow> shadow2 = [
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.12), offset: Offset(0.0, 0.0), blurRadius: 2.0),
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.14), offset: Offset(0.0, 1.0), blurRadius: 2.0),
  ];
  static const List<BoxShadow> shadow4 = [
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.12), offset: Offset(0.0, 0.0), blurRadius: 2.0),
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.14), offset: Offset(0.0, 2.0), blurRadius: 4.0),
  ];
  static const List<BoxShadow> shadow8 = [
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.12), offset: Offset(0.0, 0.0), blurRadius: 2.0),
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.14), offset: Offset(0.0, 4.0), blurRadius: 8.0),
  ];
  static const List<BoxShadow> shadow16 = [
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.12), offset: Offset(0.0, 0.0), blurRadius: 2.0),
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.14), offset: Offset(0.0, 8.0), blurRadius: 16.0),
  ];
  static const List<BoxShadow> shadow28 = [
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.12), offset: Offset(0.0, 0.0), blurRadius: 8.0),
    BoxShadow(color: Color.fromRGBO(0, 0, 0, 0.24), offset: Offset(0.0, 14.0), blurRadius: 28.0),
  ];
}

abstract final class Km1Text {
  static const String fontFamily = 'Noto Sans JP';
  static const List<String> fontFamilyFallback = ['Hiragino Sans', 'Yu Gothic UI', 'Meiryo UI', 'Noto Sans CJK JP', 'Segoe UI'];
  static const TextStyle display = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 68.0, height: 84.0 / 68.0, fontWeight: FontWeight.w600);
  static const TextStyle largeTitle = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 40.0, height: 52.0 / 40.0, fontWeight: FontWeight.w600);
  static const TextStyle readout = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 56.0, height: 64.0 / 56.0, fontWeight: FontWeight.w300);
  static const TextStyle title = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 28.0, height: 36.0 / 28.0, fontWeight: FontWeight.w600);
  static const TextStyle subtitle1 = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 20.0, height: 28.0 / 20.0, fontWeight: FontWeight.w600);
  static const TextStyle subtitle2 = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 16.0, height: 24.0 / 16.0, fontWeight: FontWeight.w600);
  static const TextStyle body2 = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 16.0, height: 26.0 / 16.0, fontWeight: FontWeight.w400);
  static const TextStyle body1 = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 14.0, height: 20.0 / 14.0, fontWeight: FontWeight.w400);
  static const TextStyle body1Para = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 14.0, height: 24.0 / 14.0, fontWeight: FontWeight.w400);
  static const TextStyle body1Strong = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 14.0, height: 20.0 / 14.0, fontWeight: FontWeight.w600);
  static const TextStyle caption1 = TextStyle(fontFamily: fontFamily, fontFamilyFallback: fontFamilyFallback, fontSize: 12.0, height: 18.0 / 12.0, fontWeight: FontWeight.w400);
}

/// アイコン・線・幅 / Icon sizes, stroke widths, widths
abstract final class Km1Size {
  static const double iconSm = 16.0;
  static const double iconMd = 20.0;
  static const double iconLg = 24.0;
  static const double iconXl = 32.0;
  static const double strokeThin = 1.0;
  static const double strokeThick = 2.0;
  static const double strokeAccent = 4.0;
  static const double controlSm = 24.0;
  static const double controlLg = 40.0;
  static const double controlLgTouch = 48.0;
  static const double dialogWidth = 480.0;
  static const double dialogWidthSm = 420.0;
  static const double contentWidth = 720.0;
}

/// 画面幅の区切り / Breakpoints
abstract final class Km1Breakpoint {
  static const double md = 480.0;
  static const double lg = 640.0;
  static const double xl = 1024.0;
  static const double xxl = 1366.0;

  /// 編集をダイアログで開く幅か / Wide enough to edit in a dialog
  static bool useDialog(BuildContext context) => MediaQuery.sizeOf(context).width >= lg;

  /// サイドバーを常時表示する幅か / Wide enough for a persistent sidebar
  static bool useSidebar(BuildContext context) => MediaQuery.sizeOf(context).width >= xl;
}

/// 動き / Motion（duration・curve。tokens.json の duration・easing から）
abstract final class Km1Motion {
  /// hover・pressed の色の変化。
  static const Duration faster = Duration(milliseconds: 100);

  /// スイッチ・下線・チェックの切り替え、消えるとき。
  static const Duration fast = Duration(milliseconds: 150);

  /// ダイアログ・ポップオーバー・画面が現れるとき。
  static const Duration normal = Duration(milliseconds: 200);

  /// 数が回って止まる・目盛りの棒が伸びるとき（D52）。変わった数にだけ使う。
  static const Duration slow = Duration(milliseconds: 400);

  /// 新しく来た行の淡い塗りが消えるまで（D52）。1 回だけ。
  static const Duration highlight = Duration(milliseconds: 2400);

  /// その場での変化（色・切り替え）。
  static const Curve easyEase = Cubic(0.33, 0, 0.67, 1);

  /// 現れるとき。
  static const Curve decelerate = Cubic(0, 0, 0, 1);

  /// 消えるとき。
  static const Curve accelerate = Cubic(1, 0, 1, 1);

  /// 数が回って止まる・棒が伸びて止まる（D52）。速く動き出し、ゆっくり止まる。
  static const Curve settle = Cubic(0.2, 0.8, 0.2, 1);

  /// 出入りで動かしてよい距離の上限 / Max travel for enter and exit
  static const double maxShift = 8;
}

/// 分類色 / Category colors — 帯と淡い塗りだけに使い、文字には使わない。
abstract final class Km1Category {
  static const Color blue = Color(0xFF0F6CBD);
  static const Color cornflower = Color(0xFF4F6BED);
  static const Color cyan = Color(0xFF0099BC);
  static const Color teal = Color(0xFF038387);
  static const Color seafoam = Color(0xFF00B294);
  static const Color green = Color(0xFF13A10E);
  static const Color lime = Color(0xFF8BBF26);
  static const Color marigold = Color(0xFFEAA300);
  static const Color pumpkin = Color(0xFFF7630C);
  static const Color darkOrange = Color(0xFFCA5010);
  static const Color red = Color(0xFFD13438);
  static const Color cranberry = Color(0xFFC50F1F);
  static const Color pink = Color(0xFFE43BA6);
  static const Color berry = Color(0xFFC239B3);
  static const Color purple = Color(0xFF8764B8);
  static const Color grape = Color(0xFF5C2E91);
  static const Color brown = Color(0xFF8E562E);
  static const Color gray = Color(0xFF7A7574);
  static const List<Color> all = [blue, cornflower, cyan, teal, seafoam, green, lime, marigold, pumpkin, darkOrange, red, cranberry, pink, berry, purple, grape, brown, gray];

  /// 淡い塗り（ライト 14%、ダーク 32%）/ Tint fill (14% light, 32% dark)
  static Color tint(Color c, Brightness b) => c.withValues(alpha: b == Brightness.dark ? 0.32 : 0.14);
}

/// 暗幕 / Scrim
const Color kKm1Scrim = Color(0x66000000);

/// OS ごとの操作領域の最小値（KM1-TOK-001-D）。名前と意味は共通、値は OS ごと。/ Minimum hit area per OS.
abstract final class Km1PlatformTarget {
  static const double webMouse = Km1Space.targetCompact;
  static const double webTouch = Km1Space.target;
  static const double android = Km1Size.controlLgTouch;
  static const double ios = Km1Space.target;
  static const double windows = Km1Space.targetCompact;
  static const double macos = Km1Space.targetCompact;
}

/// 操作領域 / Hit areas (WCAG 2.2 2.5.5 AAA = 44, 2.5.8 AA = 24)
const double kKm1Target = Km1Space.target;
const double kKm1TargetCompact = Km1Space.targetCompact;

abstract final class Km1Theme {
  /// 端末ごとの部品の高さ / Control height per platform
  /// Android 48dp（Android の推奨）、iOS・iPadOS 44pt（Apple HIG）、
  /// Windows・macOS・Linux 32px（マウス中心）。
  /// Android 48dp, iOS/iPadOS 44pt, desktop 32px (pointer-first).
  static double targetFor(TargetPlatform p) {
    switch (p) {
      case TargetPlatform.android:
      case TargetPlatform.fuchsia:
        return Km1PlatformTarget.android;
      case TargetPlatform.iOS:
        return Km1PlatformTarget.ios;
      case TargetPlatform.macOS:
        return Km1PlatformTarget.macos;
      default:
        return Km1PlatformTarget.windows;
    }
  }

  /// タッチ操作が主な端末か（iOS・Android）。Web でも端末の OS で決まる。
  /// Whether touch is the main input (iOS, Android); on the web it follows the device OS.
  static bool get isTouch => defaultTargetPlatform == TargetPlatform.iOS || defaultTargetPlatform == TargetPlatform.android;

  /// [touch] を省くと端末から決める。[touch] が true なら少なくとも 44（Windows のタブレット姿勢など）。
  /// Omit [touch] to decide from the platform; touch: true forces at least 44 (e.g. Windows tablet posture).
  static ThemeData light({bool? touch}) => _build(Km1Colors.light, Brightness.light, touch);
  static ThemeData dark({bool? touch}) => _build(Km1Colors.dark, Brightness.dark, touch);

  static ThemeData _build(Km1Colors c, Brightness b, bool? touchOverride) {
    final platform = defaultTargetPlatform;
    final bool touch = touchOverride ?? isTouch;
    final double platformTarget = targetFor(platform);
    final double target = touch ? (platformTarget < kKm1Target ? kKm1Target : platformTarget) : platformTarget;
    final double fieldSize = touch ? 16 : 14;
    final tapSize = touch ? MaterialTapTargetSize.padded : MaterialTapTargetSize.shrinkWrap;
    final scheme = ColorScheme(
      brightness: b,
      primary: c.brand,
      onPrimary: c.onBrand,
      secondary: c.brandInk,
      onSecondary: c.surface,
      error: c.danger,
      onError: c.onBrand,
      surface: c.surface,
      onSurface: c.ink,
      outline: c.strokeStrong,
      outlineVariant: c.stroke,
    );
    final minTarget = Size(target, target);
    final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(Km1Radius.md));
    final focusSide = BorderSide(color: c.focusRing, width: 2);

    OutlineInputBorder border(Color color, [double w = 1]) => OutlineInputBorder(
      borderRadius: BorderRadius.circular(Km1Radius.md),
      borderSide: BorderSide(color: color, width: w),
    );

    return ThemeData(
      useMaterial3: true,
      brightness: b,
      colorScheme: scheme,
      scaffoldBackgroundColor: c.surface,
      canvasColor: c.surface,
      fontFamily: Km1Text.fontFamily,
      fontFamilyFallback: Km1Text.fontFamilyFallback,
      // 画面の切り替え: iOS・macOS は端からのスワイプで戻れる Cupertino の動き、ほかは Flutter の既定。
      // Page transitions: Cupertino (edge-swipe back) on iOS and macOS; Flutter defaults elsewhere.
      pageTransitionsTheme: const PageTransitionsTheme(builders: {TargetPlatform.iOS: CupertinoPageTransitionsBuilder(), TargetPlatform.macOS: CupertinoPageTransitionsBuilder()}),
      // Material のスプラッシュは使わず、状態は色の変化で示す。 / No ink splash; states are shown by color.
      splashFactory: NoSplash.splashFactory,
      highlightColor: Colors.transparent,
      textTheme: TextTheme(
        displayLarge: Km1Text.display.copyWith(color: c.ink),
        headlineLarge: Km1Text.largeTitle.copyWith(color: c.ink),
        headlineMedium: Km1Text.title.copyWith(color: c.ink),
        headlineSmall: Km1Text.title.copyWith(color: c.ink),
        titleLarge: Km1Text.subtitle1.copyWith(color: c.ink),
        titleMedium: Km1Text.subtitle1.copyWith(color: c.ink),
        titleSmall: Km1Text.subtitle2.copyWith(color: c.ink),
        // 入力中の文字は bodyLarge。スマホ 16px、PC 14px。 / Field text: 16px on touch, 14px on PC.
        bodyLarge: (touch ? Km1Text.body2 : Km1Text.body1).copyWith(color: c.ink),
        bodyMedium: Km1Text.body1.copyWith(color: c.ink),
        bodySmall: Km1Text.caption1.copyWith(color: c.inkSecondary),
        labelLarge: Km1Text.body1Strong.copyWith(color: c.ink),
        labelMedium: Km1Text.caption1.copyWith(color: c.inkSecondary),
        labelSmall: Km1Text.caption1.copyWith(color: c.inkSecondary),
      ),
      extensions: [c],
      dividerTheme: DividerThemeData(color: c.strokeSubtle, thickness: 1, space: 1),
      materialTapTargetSize: tapSize,
      visualDensity: VisualDensity.standard,
      focusColor: c.focusRing,
      hoverColor: c.surfaceHover,

      // ボタン / Buttons — 主 = 塗り、副 = 枠、三次 = 文字のみ。画面に主は 1 つ。
      filledButtonTheme: FilledButtonThemeData(
        style: ButtonStyle(
          minimumSize: WidgetStatePropertyAll(minTarget),
          padding: const WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: Km1Space.md)),
          shape: WidgetStatePropertyAll(shape),
          textStyle: const WidgetStatePropertyAll(Km1Text.body1Strong),
          foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.disabled) ? c.inkDisabled : c.onBrand),
          backgroundColor: WidgetStateProperty.resolveWith((s) {
            if (s.contains(WidgetState.disabled)) return c.surfaceMuted;
            if (s.contains(WidgetState.pressed)) return c.brandPressed;
            if (s.contains(WidgetState.hovered)) return c.brandHover;
            return c.brand;
          }),
          side: WidgetStateProperty.resolveWith((s) {
            if (s.contains(WidgetState.focused)) return focusSide;
            if (s.contains(WidgetState.disabled)) return BorderSide(color: c.stroke);
            return BorderSide(color: c.brandStroke);
          }),
          elevation: const WidgetStatePropertyAll(0),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: ButtonStyle(
          minimumSize: WidgetStatePropertyAll(minTarget),
          padding: const WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: Km1Space.md)),
          shape: WidgetStatePropertyAll(shape),
          textStyle: const WidgetStatePropertyAll(Km1Text.body1Strong),
          foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.disabled) ? c.inkDisabled : c.ink),
          backgroundColor: WidgetStateProperty.resolveWith((s) {
            if (s.contains(WidgetState.disabled)) return c.surface;
            if (s.contains(WidgetState.pressed)) return c.surfacePressed;
            if (s.contains(WidgetState.hovered)) return c.surfaceHover;
            return c.surface;
          }),
          side: WidgetStateProperty.resolveWith((s) {
            if (s.contains(WidgetState.focused)) return focusSide;
            return BorderSide(color: s.contains(WidgetState.disabled) ? c.stroke : c.strokeStrong);
          }),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: ButtonStyle(
          minimumSize: WidgetStatePropertyAll(minTarget),
          padding: const WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: Km1Space.md)),
          shape: WidgetStatePropertyAll(shape),
          textStyle: const WidgetStatePropertyAll(Km1Text.body1Strong),
          foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.disabled) ? c.inkDisabled : c.ink),
          backgroundColor: WidgetStateProperty.resolveWith((s) {
            if (s.contains(WidgetState.pressed)) return c.surfacePressed;
            if (s.contains(WidgetState.hovered)) return c.surfaceHover;
            return Colors.transparent;
          }),
          side: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.focused) ? focusSide : BorderSide.none),
        ),
      ),
      // ナビの選択中は、淡い紺の面・太字・塗りのアイコン（Web と同じ。線は足さない。D25・D33）
      // Nav selection: brand tint, bold label, filled icon (same as Web; no bar)
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: c.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        height: 64,
        indicatorColor: c.brandTint,
        indicatorShape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(Km1Radius.md))),
        labelTextStyle: WidgetStateProperty.resolveWith(
          (s) => s.contains(WidgetState.selected) ? Km1Text.caption1.copyWith(color: c.brandInk, fontWeight: FontWeight.w600) : Km1Text.caption1.copyWith(color: c.inkSecondary),
        ),
        iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(size: Km1Size.iconLg, color: s.contains(WidgetState.selected) ? c.brandInk : c.inkSecondary)),
      ),
      navigationRailTheme: NavigationRailThemeData(
        backgroundColor: c.surface,
        elevation: 0,
        indicatorColor: c.brandTint,
        indicatorShape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(Km1Radius.md))),
        selectedIconTheme: IconThemeData(size: Km1Size.iconLg, color: c.brandInk),
        unselectedIconTheme: IconThemeData(size: Km1Size.iconLg, color: c.inkSecondary),
        selectedLabelTextStyle: Km1Text.caption1.copyWith(color: c.brandInk, fontWeight: FontWeight.w600),
        unselectedLabelTextStyle: Km1Text.caption1.copyWith(color: c.inkSecondary),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: ButtonStyle(
          minimumSize: WidgetStatePropertyAll(minTarget),
          fixedSize: WidgetStatePropertyAll(minTarget),
          shape: WidgetStatePropertyAll(shape),
          foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.disabled) ? c.inkDisabled : c.ink),
          backgroundColor: WidgetStateProperty.resolveWith((s) {
            if (s.contains(WidgetState.pressed)) return c.surfacePressed;
            if (s.contains(WidgetState.hovered)) return c.surfaceHover;
            return Colors.transparent;
          }),
          side: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.focused) ? focusSide : BorderSide.none),
        ),
      ),

      // 入力欄 / Inputs — 文字はスマホ 16px、PC 14px。ヒントは上、エラーは下。
      inputDecorationTheme: InputDecorationTheme(
        isDense: false,
        filled: true,
        fillColor: c.surface,
        contentPadding: const EdgeInsets.symmetric(horizontal: Km1Space.mdNudge, vertical: Km1Space.mdNudge),
        constraints: BoxConstraints(minHeight: target),
        hintStyle: TextStyle(fontSize: fieldSize, height: (fieldSize + 8) / fieldSize, color: c.inkTertiary),
        labelStyle: Km1Text.body1.copyWith(color: c.inkSecondary),
        floatingLabelBehavior: FloatingLabelBehavior.never,
        helperStyle: Km1Text.caption1.copyWith(color: c.inkSecondary),
        errorStyle: Km1Text.caption1.copyWith(color: c.dangerInk),
        border: border(c.strokeStrong),
        enabledBorder: border(c.strokeStrong),
        focusedBorder: border(c.focusRing, 2),
        errorBorder: border(c.danger),
        focusedErrorBorder: border(c.danger, 2),
        disabledBorder: border(c.stroke),
      ),
      textSelectionTheme: TextSelectionThemeData(cursorColor: c.brandInk, selectionColor: c.brandTint),

      // 選択系 / Selection controls — 選択の縁は brandStroke。
      checkboxTheme: CheckboxThemeData(
        materialTapTargetSize: tapSize,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Km1Radius.sm)),
        side: WidgetStateBorderSide.resolveWith((s) => BorderSide(color: s.contains(WidgetState.disabled) ? c.stroke : (s.contains(WidgetState.selected) ? c.brandStroke : c.strokeStrong), width: 1)),
        fillColor: WidgetStateProperty.resolveWith((s) {
          if (s.contains(WidgetState.disabled)) return c.surfaceMuted;
          return s.contains(WidgetState.selected) ? c.brand : Colors.transparent;
        }),
        checkColor: WidgetStatePropertyAll(c.onBrand),
      ),
      radioTheme: RadioThemeData(
        materialTapTargetSize: tapSize,
        fillColor: WidgetStateProperty.resolveWith((s) {
          if (s.contains(WidgetState.disabled)) return c.inkDisabled;
          return s.contains(WidgetState.selected) ? c.brandStroke : c.strokeStrong;
        }),
      ),
      switchTheme: SwitchThemeData(
        materialTapTargetSize: tapSize,
        thumbColor: WidgetStateProperty.resolveWith((s) {
          if (s.contains(WidgetState.disabled)) return c.inkDisabled;
          return s.contains(WidgetState.selected) ? c.onBrand : c.inkSecondary;
        }),
        trackColor: WidgetStateProperty.resolveWith((s) {
          if (s.contains(WidgetState.disabled)) return c.surfaceMuted;
          return s.contains(WidgetState.selected) ? c.brand : c.surfaceMuted;
        }),
        trackOutlineColor: WidgetStateProperty.resolveWith((s) {
          if (s.contains(WidgetState.disabled)) return c.stroke;
          return s.contains(WidgetState.selected) ? c.brandStroke : c.strokeStrong;
        }),
      ),

      // タブ / Tabs
      tabBarTheme: TabBarThemeData(
        labelColor: c.ink,
        unselectedLabelColor: c.inkSecondary,
        labelStyle: Km1Text.body1Strong,
        unselectedLabelStyle: Km1Text.body1,
        indicatorColor: c.brandStroke,
        dividerColor: c.strokeSubtle,
        indicatorSize: TabBarIndicatorSize.label,
        overlayColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.pressed) ? c.surfacePressed : (s.contains(WidgetState.hovered) ? c.surfaceHover : null)),
      ),

      // カード・ダイアログ / Cards & dialogs
      cardTheme: CardThemeData(
        color: c.surface,
        surfaceTintColor: Colors.transparent,
        // 縁 1px・角 4px・影なし（D47）/ 1px stroke, 4px corners, no shadow
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Km1Radius.md),
          side: BorderSide(color: c.stroke),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: c.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Km1Radius.xl),
          side: BorderSide(color: c.stroke),
        ),
        titleTextStyle: Km1Text.subtitle1.copyWith(color: c.ink),
        contentTextStyle: Km1Text.body1Para.copyWith(color: c.ink),
        actionsPadding: const EdgeInsets.all(Km1Space.xxl),
      ),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: c.surfaceSunken,
        contentTextStyle: Km1Text.body1Para.copyWith(color: c.ink),
        // 操作（元に戻す）は紺の文字だけにせず、枠のボタンと同じ見た目（Web と同じ。D32）
        // The action is outlined like a secondary button, not bare navy text (same as Web)
        actionTextColor: c.ink,
        actionBackgroundColor: c.surface,
        actionOverflowThreshold: 0.25,
        behavior: SnackBarBehavior.floating,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(Km1Radius.lg),
          side: BorderSide(color: c.stroke),
        ),
      ),
      listTileTheme: ListTileThemeData(minTileHeight: target, textColor: c.ink, iconColor: c.ink),
    );
  }
}
