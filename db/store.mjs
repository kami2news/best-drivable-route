// 道路・車両 DB の読み書き（Node 専用。node:sqlite を使う）
// 表の定義は db/schema.sql、設計の説明は docs/db-design.md。
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { PARAMS, PARAMS_STATUS } from '../engine/params.js';
import { VEHICLE_CLASSES, CLASS_ORDER, LENGTH_CLASSES, LENGTH_ORDER, lengthClassOf } from '../engine/vehicle.js';
import { resolveWidthByClass, classThresholds, lengthRules } from '../engine/scoring.js';
import { validateReport, aggregateReports, REPORT_KINDS } from '../engine/reports.js';

const SCHEMA = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
const nowIso = () => new Date().toISOString();
/** 表の形の版（schema.sql を変えたら上げる） */
export const SCHEMA_VERSION = 4;

/** DB を開き、表がなければ作る。path に ':memory:' を渡すとメモリ上に作る */
export function openDb(path) {
  const db = new DatabaseSync(path);
  const v = db.prepare('PRAGMA user_version').get().user_version;
  const empty = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get().n === 0;
  if (!empty && v !== SCHEMA_VERSION) {
    db.close();
    throw new Error(`DB の表の形が古い版（${v}）です。${path} を消してから作り直してください（今の版は ${SCHEMA_VERSION}）。`);
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** 係数の版と、4 区分の判定幅・閾値を書く */
export function saveParamsAndClasses(db, params = PARAMS, status = PARAMS_STATUS, at = nowIso()) {
  tx(db, () => {
    db.prepare(`INSERT INTO params_versions (params_version, status, params_json, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (params_version) DO UPDATE SET status = excluded.status, params_json = excluded.params_json`)
      .run(params.version, status, JSON.stringify(params), at);
    const cls = db.prepare(`INSERT INTO vehicle_classes (class_id, label, sort_order) VALUES (?, ?, ?)
      ON CONFLICT (class_id) DO UPDATE SET label = excluded.label, sort_order = excluded.sort_order`);
    CLASS_ORDER.forEach((id, i) => cls.run(id, VEHICLE_CLASSES[id].label, i + 1));
    const rule = db.prepare(`INSERT INTO class_rules (params_version, class_id, judge_width_m, hard_min_width_m) VALUES (?, ?, ?, ?)
      ON CONFLICT (params_version, class_id) DO UPDATE SET judge_width_m = excluded.judge_width_m, hard_min_width_m = excluded.hard_min_width_m`);
    const th = db.prepare(`INSERT INTO class_thresholds (params_version, class_id, level, twoway_lt_m, oneway_lt_m) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (params_version, class_id, level) DO UPDATE SET twoway_lt_m = excluded.twoway_lt_m, oneway_lt_m = excluded.oneway_lt_m`);
    const lc = db.prepare(`INSERT INTO length_classes (length_class_id, label, max_length_m, sort_order) VALUES (?, ?, ?, ?)
      ON CONFLICT (length_class_id) DO UPDATE SET label = excluded.label, max_length_m = excluded.max_length_m, sort_order = excluded.sort_order`);
    LENGTH_ORDER.forEach((id, i) => lc.run(id, LENGTH_CLASSES[id].label, LENGTH_CLASSES[id].maxLengthM, i + 1));
    const lr = db.prepare(`INSERT INTO length_rules (params_version, length_class_id, turn_factor, narrow_turn_from_level) VALUES (?, ?, ?, ?)
      ON CONFLICT (params_version, length_class_id) DO UPDATE SET turn_factor = excluded.turn_factor, narrow_turn_from_level = excluded.narrow_turn_from_level`);
    for (const r of lengthRules(params)) lr.run(params.version, r.lengthCls, r.turnFactor, r.narrowTurnFromLevel);
    for (const c of classThresholds(params)) {
      rule.run(params.version, c.cls, c.judgeWidthM, c.hardMinWidthM);
      for (const t of c.levels) th.run(params.version, c.cls, t.level, t.twoWayM, t.onewayM);
    }
  });
}

/** 車種の諸元を書く（data/vehicles.js の VEHICLE_SPECS） */
export function saveVehicleModels(db, specs, checkedOn, at = nowIso()) {
  const st = db.prepare(`INSERT INTO vehicle_models (model_id, maker, model, variant, class_id, length_class_id, note, length_mm, width_mm, height_mm,
      min_turn_radius_m, source_url, checked_on, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (model_id) DO UPDATE SET maker = excluded.maker, model = excluded.model, variant = excluded.variant,
      class_id = excluded.class_id, length_class_id = excluded.length_class_id, note = excluded.note, length_mm = excluded.length_mm, width_mm = excluded.width_mm, height_mm = excluded.height_mm,
      min_turn_radius_m = excluded.min_turn_radius_m, source_url = excluded.source_url, checked_on = excluded.checked_on,
      updated_at = excluded.updated_at`);
  tx(db, () => { for (const s of specs) st.run(s.id, s.maker, s.model, s.variant ?? null, s.cls, lengthClassOf(s.lengthMm / 1000).id, s.note ?? null, s.lengthMm, s.widthMm, s.heightMm, s.minTurnRadiusM, s.source, checkedOn, at); });
}

const LINK_COLUMNS = ['id', 'from', 'to', 'name', 'roadClass', 'oneway', 'lengthM', 'widths', 'classLevels'];
const NODE_COLUMNS = ['id', 'name', 'x', 'y'];
const omit = (o, keys) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

/** 道路網（エンジンの area 形式）を書く。幅員は観測として足していく（同じ出典・同じ日付は上書き） */
export function saveArea(db, areaId, area, at = nowIso()) {
  tx(db, () => {
    db.prepare(`INSERT INTO areas (area_id, name, meta_json, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (area_id) DO UPDATE SET name = excluded.name, meta_json = excluded.meta_json, updated_at = excluded.updated_at`)
      .run(areaId, area.meta?.name ?? areaId, JSON.stringify(area.meta ?? {}), at);
    const node = db.prepare(`INSERT INTO nodes (node_id, area_id, name, x, y, attrs_json) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (area_id, node_id) DO UPDATE SET name = excluded.name, x = excluded.x, y = excluded.y, attrs_json = excluded.attrs_json`);
    for (const n of area.nodes) node.run(n.id, areaId, n.name ?? null, n.x, n.y, JSON.stringify(omit(n, NODE_COLUMNS)));
    const link = db.prepare(`INSERT INTO links (link_id, area_id, from_node, to_node, name, road_class, oneway, length_m, attrs_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (area_id, link_id) DO UPDATE SET from_node = excluded.from_node, to_node = excluded.to_node, name = excluded.name,
        road_class = excluded.road_class, oneway = excluded.oneway, length_m = excluded.length_m, attrs_json = excluded.attrs_json,
        updated_at = excluded.updated_at`);
    for (const l of area.links) {
      link.run(l.id, areaId, l.from, l.to, l.name ?? null, l.roadClass ?? null, l.oneway ? 1 : 0, l.lengthM, JSON.stringify(omit(l, LINK_COLUMNS)), at);
      for (const w of l.widths || []) addWidthObservation(db, areaId, l.id, w, at);
    }
  });
}

/** 幅員の観測を 1 件足す（同じ出典・同じ日付なら値を上書き） */
export function addWidthObservation(db, areaId, linkId, { valueM, source, date }, at = nowIso()) {
  db.prepare(`INSERT INTO link_widths (area_id, link_id, value_m, source, observed_on, recorded_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (area_id, link_id, source, observed_on) DO UPDATE SET value_m = excluded.value_m, recorded_at = excluded.recorded_at`)
    .run(areaId, linkId, valueM, source, date, at);
}

/** 道路の項目の観測を溜める（DEC-031）。obs: [{ attr, value, source, date }]。同じ出典・日付なら値を上書き */
export function addAttrObservations(db, areaId, linkId, obs, at = nowIso()) {
  const st = db.prepare(`INSERT INTO link_attr_observations (area_id, link_id, attr, value_json, source, observed_on, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (area_id, link_id, attr, source, observed_on) DO UPDATE SET value_json = excluded.value_json, recorded_at = excluded.recorded_at`);
  for (const o of obs) st.run(areaId, linkId, o.attr, JSON.stringify(o.value), o.source, o.date, at);
}

/** DB の道路網を、区分別の狭路レベルなしで読む（計算の入力用） */
function readRawArea(db, areaId) {
  const a = db.prepare('SELECT meta_json FROM areas WHERE area_id = ?').get(areaId);
  if (!a) throw new Error(`エリア ${areaId} が DB にありません。先に saveArea で書き込んでください。`);
  const nodes = db.prepare('SELECT * FROM nodes WHERE area_id = ? ORDER BY rowid').all(areaId)
    .map((r) => ({ id: r.node_id, name: r.name, x: r.x, y: r.y, ...JSON.parse(r.attrs_json) }));
  const widths = new Map();
  for (const w of db.prepare('SELECT * FROM link_widths WHERE area_id = ? ORDER BY observed_on, source').all(areaId)) {
    if (!widths.has(w.link_id)) widths.set(w.link_id, []);
    widths.get(w.link_id).push({ valueM: w.value_m, source: w.source, date: w.observed_on });
  }
  const links = db.prepare('SELECT * FROM links WHERE area_id = ? ORDER BY rowid').all(areaId).map((r) => ({
    id: r.link_id, from: r.from_node, to: r.to_node, name: r.name, roadClass: r.road_class, oneway: !!r.oneway, lengthM: r.length_m,
    ...JSON.parse(r.attrs_json), widths: widths.get(r.link_id) || [],
  }));
  return { meta: JSON.parse(a.meta_json), nodes, links };
}

/** 区分別の狭路レベルを計算して溜める（その版の値は計算し直して上書き、ほかの版は残す） */
export function computeClassLevels(db, areaId, params = PARAMS, at = nowIso()) {
  const area = readRawArea(db, areaId);
  const st = db.prepare(`INSERT INTO link_class_levels (area_id, link_id, params_version, class_id, status, level, pass_level,
      width_m, max_width_m, hard_blocked, note, computed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (area_id, link_id, params_version, class_id) DO UPDATE SET status = excluded.status, level = excluded.level,
      pass_level = excluded.pass_level, width_m = excluded.width_m, max_width_m = excluded.max_width_m,
      hard_blocked = excluded.hard_blocked, note = excluded.note, computed_at = excluded.computed_at`);
  let n = 0;
  tx(db, () => {
    for (const l of area.links) for (const c of CLASS_ORDER) {
      const w = resolveWidthByClass(l, c, params);
      st.run(areaId, l.id, params.version, c, w.status, w.level, w.passLevel, w.widthM, w.maxM, w.hardBlocked ? 1 : 0, w.note, at);
      n++;
    }
  });
  return n;
}

/** ユーザー報告を 1 件溜める。戻り値は report_id */
export function addUserReport(db, areaId, report) {
  const v = validateReport(report);
  if (!v.ok) throw new Error(v.errors.join(' '));
  const r = v.value;
  return Number(db.prepare(`INSERT INTO user_reports (area_id, link_id, route_signature, kind, width_class, length_class, comment, reported_on)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(areaId, r.linkId, r.routeSignature, r.kind, r.widthClass, r.lengthClass, r.comment, r.reportedOn).lastInsertRowid);
}

/**
 * 運営が報告を確認する（v0.9 §62）。
 * - accepted ＋ 通行不可・工事中 → 通行止めを登録（untilOn まで。省略すると解除するまで）
 * - accepted ＋ 狭い ＋ measuredWidthM → 幅員の観測として足し、区分別レベルを計算し直す
 * - rejected → 何も反映しない（報告は残す）
 */
export function reviewReport(db, reportId, { status, note = null, reviewedOn, untilOn = null, measuredWidthM = null }, params = PARAMS) {
  const r = db.prepare('SELECT * FROM user_reports WHERE report_id = ?').get(reportId);
  if (!r) throw new Error(`報告 ${reportId} が見つかりません。`);
  if (!['accepted', 'rejected'].includes(status)) throw new Error('確認の結果は accepted か rejected にしてください。');
  tx(db, () => {
    db.prepare('UPDATE user_reports SET status = ?, review_note = ?, reviewed_on = ? WHERE report_id = ?').run(status, note, reviewedOn, reportId);
    if (status !== 'accepted' || !r.link_id) return;
    if (r.kind === 'impassable' || r.kind === 'construction') {
      db.prepare(`INSERT INTO link_closures (area_id, link_id, reason, from_on, until_on, report_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(r.area_id, r.link_id, REPORT_KINDS[r.kind].label, reviewedOn, untilOn, reportId, reviewedOn);
    }
    if (r.kind === 'narrow' && Number.isFinite(measuredWidthM)) {
      addWidthObservation(db, r.area_id, r.link_id, { valueM: measuredWidthM, source: `ユーザー報告 #${reportId}（運営確認）`, date: reviewedOn }, reviewedOn);
    }
  });
  if (status === 'accepted' && r.kind === 'narrow' && Number.isFinite(measuredWidthM)) computeClassLevels(db, r.area_id, params);
}

/**
 * エンジンに渡す道路網を読む。各リンクに次を付ける:
 * - classLevels: 指定の版の区分別狭路レベル
 * - reportFlags: 未確認の報告の集計（today から 90 日以内）
 * - closure: today に有効な通行止め
 */
export function loadArea(db, areaId, version = PARAMS.version, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const area = readRawArea(db, areaId);
  const byLink = new Map();
  for (const r of db.prepare('SELECT * FROM link_class_levels WHERE area_id = ? AND params_version = ?').all(areaId, version)) {
    if (!byLink.has(r.link_id)) byLink.set(r.link_id, { version });
    byLink.get(r.link_id)[r.class_id] = {
      cls: r.class_id, status: r.status, level: r.level, passLevel: r.pass_level, widthM: r.width_m, maxM: r.max_width_m,
      hardBlocked: !!r.hard_blocked, note: r.note,
    };
  }
  const open = db.prepare(`SELECT link_id AS linkId, kind, reported_on AS reportedOn FROM user_reports
    WHERE area_id = ? AND status = 'new' AND link_id IS NOT NULL`).all(areaId);
  const flags = aggregateReports(open, today);
  const closures = new Map();
  for (const c of db.prepare(`SELECT * FROM link_closures WHERE area_id = ? AND from_on <= ? AND (until_on IS NULL OR until_on >= ?)
      ORDER BY from_on`).all(areaId, today, today)) closures.set(c.link_id, { reason: c.reason, until: c.until_on });
  for (const l of area.links) {
    if (byLink.has(l.id)) l.classLevels = byLink.get(l.id);
    if (flags.has(l.id)) l.reportFlags = flags.get(l.id);
    if (closures.has(l.id)) l.closure = closures.get(l.id);
  }
  return area;
}

/** 区分ごとの閾値を DB から読む（表示・確認用） */
export function readThresholds(db, version = PARAMS.version) {
  return db.prepare(`SELECT r.class_id, c.label, r.judge_width_m, r.hard_min_width_m, t.level, t.twoway_lt_m, t.oneway_lt_m
    FROM class_rules r JOIN vehicle_classes c USING (class_id)
    JOIN class_thresholds t ON t.params_version = r.params_version AND t.class_id = r.class_id
    WHERE r.params_version = ? ORDER BY c.sort_order, t.level DESC`).all(version);
}
