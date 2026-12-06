-- ナビ開発 道路・車両データベース（DEC-010、DEC-011）
-- 表の形を変えたら db/store.mjs の SCHEMA_VERSION を上げる（古い DB は作り直しを促す）
-- 試作は SQLite（Node 22 の node:sqlite）。本番の DB（PostGIS など）は P1 で決めるが、表の形はこのまま移せるようにする。
-- 方針:
--   * 車は全幅で 5 区分（軽・小型・普通・大型・特大）に分け、狭路の判定は区分の「判定幅」で行う。
--   * 全長で 2 区分（標準・長尺）に分け、狭い交差点での曲がりにくさを区分ごとの補正で決める。
--   * 区分ごとの閾値と、道路リンクごとの区分別の狭路レベルを、係数の版（params_version）と組にして溜める。
--     係数を変えたら新しい版で計算し直して足す。古い版は消さない（比較・説明のため）。
--   * 幅員は出典ごとの観測として溜める（1 つにまとめない、data-model.md）。
--   * 何度実行しても同じ結果になるよう、すべて INSERT ... ON CONFLICT で書く。

PRAGMA foreign_keys = ON;

-- ---- 係数 ----
CREATE TABLE IF NOT EXISTS params_versions (
  params_version TEXT PRIMARY KEY,          -- 'v2' など
  status         TEXT NOT NULL,             -- '提案値 v2（未承認）' など
  params_json    TEXT NOT NULL,             -- その版の係数の全体
  created_at     TEXT NOT NULL
);

-- ---- 車幅の 5 区分 ----
CREATE TABLE IF NOT EXISTS vehicle_classes (
  class_id   TEXT PRIMARY KEY CHECK (class_id IN ('kei', 'compact', 'mid', 'large', 'xlarge')),
  label      TEXT NOT NULL,
  sort_order INTEGER NOT NULL UNIQUE
);

-- 区分ごとの判定幅と、物理的に入らない幅（版ごと）
CREATE TABLE IF NOT EXISTS class_rules (
  params_version   TEXT NOT NULL REFERENCES params_versions(params_version),
  class_id         TEXT NOT NULL REFERENCES vehicle_classes(class_id),
  judge_width_m    REAL NOT NULL,           -- 狭路判定に使う車幅（区分の上限幅）
  hard_min_width_m REAL NOT NULL,           -- これ未満の道は物理的に入らない（判定幅＋余裕）
  PRIMARY KEY (params_version, class_id)
);

-- 区分ごとの狭路レベルの閾値（道の幅がこの値「未満」ならそのレベル以上）
CREATE TABLE IF NOT EXISTS class_thresholds (
  params_version TEXT NOT NULL,
  class_id       TEXT NOT NULL,
  level          INTEGER NOT NULL CHECK (level BETWEEN 1 AND 5),
  twoway_lt_m    REAL NOT NULL,             -- 対面通行
  oneway_lt_m    REAL NOT NULL,             -- 一方通行
  PRIMARY KEY (params_version, class_id, level),
  FOREIGN KEY (params_version, class_id) REFERENCES class_rules(params_version, class_id)
);

-- ---- 全長の 2 区分 ----
CREATE TABLE IF NOT EXISTS length_classes (
  length_class_id TEXT PRIMARY KEY CHECK (length_class_id IN ('standard', 'long')),
  label           TEXT NOT NULL,
  max_length_m    REAL NOT NULL,
  sort_order      INTEGER NOT NULL UNIQUE
);

-- 長さの区分ごとの、狭い交差点での補正（版ごと）
CREATE TABLE IF NOT EXISTS length_rules (
  params_version          TEXT NOT NULL REFERENCES params_versions(params_version),
  length_class_id         TEXT NOT NULL REFERENCES length_classes(length_class_id),
  turn_factor             REAL NOT NULL,    -- 狭い道での曲がり・鋭角の右左折の負荷に掛ける倍率
  narrow_turn_from_level  INTEGER NOT NULL, -- どちらかの道がこのレベル以上なら「狭い道での曲がり」
  PRIMARY KEY (params_version, length_class_id)
);

-- ---- 車種（メーカー諸元。グレード違いの最大値） ----
CREATE TABLE IF NOT EXISTS vehicle_models (
  model_id          TEXT PRIMARY KEY,
  maker             TEXT NOT NULL,
  model             TEXT NOT NULL,
  variant           TEXT,
  class_id          TEXT NOT NULL REFERENCES vehicle_classes(class_id),
  length_class_id   TEXT NOT NULL REFERENCES length_classes(length_class_id),
  note              TEXT,
  length_mm         INTEGER NOT NULL,
  width_mm          INTEGER NOT NULL,
  height_mm         INTEGER NOT NULL,
  min_turn_radius_m REAL NOT NULL,
  source_url        TEXT NOT NULL,
  checked_on        TEXT NOT NULL,          -- 出典を確認した日
  updated_at        TEXT NOT NULL
);

-- ---- 道路 ----
CREATE TABLE IF NOT EXISTS areas (
  area_id    TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  meta_json  TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  node_id    TEXT NOT NULL,
  area_id    TEXT NOT NULL REFERENCES areas(area_id),
  name       TEXT,
  x          REAL NOT NULL,
  y          REAL NOT NULL,
  attrs_json TEXT NOT NULL,                 -- 信号・見通し・施設など（data-model.md のノードの項目）
  PRIMARY KEY (area_id, node_id)
);

CREATE TABLE IF NOT EXISTS links (
  link_id    TEXT NOT NULL,
  area_id    TEXT NOT NULL REFERENCES areas(area_id),
  from_node  TEXT NOT NULL,
  to_node    TEXT NOT NULL,
  name       TEXT,
  road_class TEXT,
  oneway     INTEGER NOT NULL DEFAULT 0,
  length_m   REAL NOT NULL,
  attrs_json TEXT NOT NULL,                 -- 幅員（widths）以外のリンクの項目
  updated_at TEXT NOT NULL,
  PRIMARY KEY (area_id, link_id),
  FOREIGN KEY (area_id, from_node) REFERENCES nodes(area_id, node_id),
  FOREIGN KEY (area_id, to_node) REFERENCES nodes(area_id, node_id)
);

-- 幅員の観測（出典ごと・日付ごとに溜める）
CREATE TABLE IF NOT EXISTS link_widths (
  area_id     TEXT NOT NULL,
  link_id     TEXT NOT NULL,
  value_m     REAL NOT NULL,
  source      TEXT NOT NULL,
  observed_on TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (area_id, link_id, source, observed_on),
  FOREIGN KEY (area_id, link_id) REFERENCES links(area_id, link_id)
);

-- 区分別の狭路レベル（前計算の結果。版 × 区分 × リンク）
CREATE TABLE IF NOT EXISTS link_class_levels (
  area_id        TEXT NOT NULL,
  link_id        TEXT NOT NULL,
  params_version TEXT NOT NULL,
  class_id       TEXT NOT NULL,
  status         TEXT NOT NULL CHECK (status IN ('measured', 'conflict', 'range', 'unknown')),
  level          INTEGER NOT NULL CHECK (level BETWEEN 0 AND 5),  -- 快適性の評価に使うレベル（安全側）
  pass_level     INTEGER CHECK (pass_level BETWEEN 0 AND 5),      -- 除外の判定に使うレベル（不明なら NULL）
  width_m        REAL,                                            -- 評価に使った幅（最小）
  max_width_m    REAL,                                            -- 出典の最大
  hard_blocked   INTEGER NOT NULL DEFAULT 0,                      -- 物理的に入らない
  note           TEXT NOT NULL,
  computed_at    TEXT NOT NULL,
  PRIMARY KEY (area_id, link_id, params_version, class_id),
  FOREIGN KEY (area_id, link_id) REFERENCES links(area_id, link_id),
  FOREIGN KEY (params_version, class_id) REFERENCES class_rules(params_version, class_id)
);

-- ---- ユーザー報告（v0.9 §28）。人や端末の ID、時刻、位置の軌跡は持たない（§29・§53） ----
CREATE TABLE IF NOT EXISTS user_reports (
  report_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  area_id         TEXT NOT NULL REFERENCES areas(area_id),
  link_id         TEXT,                     -- 道路についての報告（狭い・通行不可・工事中・走りにくい）
  route_signature TEXT,                     -- ルートについての報告（案内がおかしい・このルートの方がよい）
  kind            TEXT NOT NULL CHECK (kind IN ('narrow', 'impassable', 'construction', 'hard_to_drive', 'wrong_guidance', 'better_route')),
  width_class     TEXT REFERENCES vehicle_classes(class_id),        -- 報告した車の区分だけ
  length_class    TEXT REFERENCES length_classes(length_class_id),
  comment         TEXT CHECK (comment IS NULL OR length(comment) <= 200),
  reported_on     TEXT NOT NULL,            -- 日付だけ（時刻は持たない）
  status          TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'rejected')),
  review_note     TEXT,
  reviewed_on     TEXT,
  CHECK (link_id IS NOT NULL OR route_signature IS NOT NULL),
  FOREIGN KEY (area_id, link_id) REFERENCES links(area_id, link_id)
);
CREATE INDEX IF NOT EXISTS idx_reports_open ON user_reports (area_id, status, link_id, reported_on);

-- 通行止め（運営が確認した報告や規制情報。v0.9 §62・§63 の手動修正）
CREATE TABLE IF NOT EXISTS link_closures (
  closure_id  INTEGER PRIMARY KEY AUTOINCREMENT,
  area_id     TEXT NOT NULL,
  link_id     TEXT NOT NULL,
  reason      TEXT NOT NULL,
  from_on     TEXT NOT NULL,
  until_on    TEXT,                         -- NULL は解除するまで
  report_id   INTEGER REFERENCES user_reports(report_id),
  created_at  TEXT NOT NULL,
  FOREIGN KEY (area_id, link_id) REFERENCES links(area_id, link_id)
);

-- 道路の項目の観測（道路名・路線番号・車線数・最高速度・一方通行・勾配・カーブ・構造。DEC-031）
-- 幅員と同じく、出典・日付ごとに溜める。リンクの attrs_json には採用した値を入れ、ここには根拠を残す
CREATE TABLE IF NOT EXISTS link_attr_observations (
  area_id     TEXT NOT NULL,
  link_id     TEXT NOT NULL,
  attr        TEXT NOT NULL,                -- 'name' 'ref' 'laneCount' 'speedLimitKmh' 'oneway' 'gradePct' 'curveRadiusM' 'structure'
  value_json  TEXT NOT NULL,
  source      TEXT NOT NULL,                -- 'OSM' 'DEM5A' 'DEM10B' 'shape' 'GSI'
  observed_on TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (area_id, link_id, attr, source, observed_on),
  FOREIGN KEY (area_id, link_id) REFERENCES links(area_id, link_id)
);

CREATE INDEX IF NOT EXISTS idx_levels_by_class ON link_class_levels (params_version, class_id, level);
