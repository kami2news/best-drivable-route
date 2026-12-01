import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoadGraph, planRoutes, checkPassable, roadLoad, DEFAULT_VEHICLE, DEFAULT_OPTIONS, validateReport, aggregateReports, ownReportEffects } from '../engine/index.js';
import { openDb, saveParamsAndClasses, saveArea, computeClassLevels, loadArea, addUserReport, reviewReport } from '../db/store.mjs';
import { SAMPLE_AREA } from '../data/sample-area.js';
import { link } from './helpers.js';

const TODAY = '2026-12-01';
const rep = (kind, linkId, reportedOn = TODAY, extra = {}) => ({ kind, linkId, reportedOn, ...extra });

test('報告の入力検査: 種類・道・コメントの長さ', () => {
  assert.equal(validateReport({ reportedOn: TODAY, linkId: 'x' }).ok, false);
  assert.match(validateReport({ kind: 'narrow', reportedOn: TODAY }).errors[0], /どの道/);
  assert.equal(validateReport({ kind: 'better_route', routeSignature: 'a>b', reportedOn: TODAY }).ok, true);
  assert.match(validateReport(rep('narrow', 'x', TODAY, { comment: 'あ'.repeat(201) })).errors[0], /200 文字以内/);
  assert.equal(validateReport(rep('narrow', 'x', '2026/12/01')).ok, false);
});

test('未確認の報告: 2 件で「要確認」、90 日より古い報告は数えない', () => {
  assert.equal(aggregateReports([rep('narrow', 'a')], TODAY).get('a').needsCheck, false);
  assert.equal(aggregateReports([rep('narrow', 'a'), rep('hard_to_drive', 'a')], TODAY).get('a').needsCheck, true);
  assert.equal(aggregateReports([rep('narrow', 'a', '2026-08-01'), rep('narrow', 'a')], TODAY).get('a').needsCheck, false);
  assert.equal(aggregateReports([rep('wrong_guidance', 'a'), rep('better_route', 'a')], TODAY).size, 0);
});

test('要確認の道は除外しないが、Confidence が低になって負荷が増える', () => {
  const l = link('L', 'A', 'B');
  const flagged = { ...l, reportFlags: { count: 2, kinds: { narrow: 2 }, needsCheck: true } };
  assert.equal(checkPassable(flagged, DEFAULT_VEHICLE, DEFAULT_OPTIONS).passable, true);
  const a = roadLoad(l, DEFAULT_VEHICLE), b = roadLoad(flagged, DEFAULT_VEHICLE);
  assert.equal(b.confidence, 'low');
  assert.ok(b.points > a.points);
});

test('自分の「通行不可」は自分の経路で 30 日避ける。通行止めは誰の経路でも除外', () => {
  const l = link('L', 'A', 'B');
  const own = (d) => ({ ...DEFAULT_OPTIONS, ownReports: ownReportEffects([rep('impassable', 'L', d)], TODAY) });
  const c = checkPassable(l, DEFAULT_VEHICLE, own('2026-11-20'));
  assert.equal(c.passable, false); assert.equal(c.reasons[0].kind, 'preference');
  assert.equal(checkPassable(l, DEFAULT_VEHICLE, own('2026-10-01')).passable, true);
  const closed = checkPassable({ ...l, closure: { reason: '工事中', until: '2026-12-20' } }, DEFAULT_VEHICLE, DEFAULT_OPTIONS);
  assert.equal(closed.reasons[0].kind, 'closure');
  assert.match(closed.reasons[0].text, /2026-12-20 まで/);
});

function db() {
  const d = openDb(':memory:');
  saveParamsAndClasses(d); saveArea(d, 'sample', SAMPLE_AREA, TODAY); computeClassLevels(d, 'sample');
  return d;
}

test('DB: 報告が 2 件たまるとリンクに要確認が付き、候補に報告のある長さが出る', () => {
  const d = db();
  addUserReport(d, 'sample', rep('narrow', 'L-S-r1', '2026-11-20', { widthClass: 'compact', lengthClass: 'standard' }));
  assert.equal(loadArea(d, 'sample', undefined, { today: TODAY }).links.find((l) => l.id === 'L-S-r1').reportFlags.needsCheck, false);
  addUserReport(d, 'sample', rep('hard_to_drive', 'L-S-r1', '2026-11-28'));
  const area = loadArea(d, 'sample', undefined, { today: TODAY });
  assert.equal(area.links.find((l) => l.id === 'L-S-r1').reportFlags.needsCheck, true);
  const r = planRoutes(new RoadGraph(area), ['S', 'T'], DEFAULT_VEHICLE);
  const fast = r.candidates.find((c) => c.nodeIds.includes('r1'));
  assert.ok(fast, '抜け道を通る候補がある');
  assert.equal(fast.reportedM, 640);
  assert.match(fast.reportNotes[0], /報告が 2 件（未確認）/);
});

test('DB: 運営が「工事中」を確認すると期限まで通行止め、却下なら何も変わらない', () => {
  const d = db();
  const id = addUserReport(d, 'sample', rep('construction', 'L-S-r1'));
  const id2 = addUserReport(d, 'sample', rep('impassable', 'L-r1-r2'));
  reviewReport(d, id, { status: 'accepted', reviewedOn: TODAY, untilOn: '2026-12-20' });
  reviewReport(d, id2, { status: 'rejected', reviewedOn: TODAY, note: '現地で通行できることを確認' });
  const at = (today) => loadArea(d, 'sample', undefined, { today }).links;
  assert.deepEqual(at('2026-12-10').find((l) => l.id === 'L-S-r1').closure, { reason: '工事中', until: '2026-12-20' });
  assert.equal(at('2026-12-21').find((l) => l.id === 'L-S-r1').closure, undefined);
  assert.equal(at('2026-12-10').find((l) => l.id === 'L-r1-r2').closure, undefined);
  const r = planRoutes(new RoadGraph(loadArea(d, 'sample', undefined, { today: '2026-12-10' })), ['S', 'T'], DEFAULT_VEHICLE);
  assert.ok(r.candidates.every((c) => !c.nodeIds.includes('r1') || c.nodeIds[1] !== 'r1'));
  assert.ok(r.blocked.some((b) => b.kind === 'closure'));
});

test('DB: 「狭い」の報告を確認して実測幅を入れると、幅員の観測が増えて狭路レベルが変わる', () => {
  const d = db();
  const before = loadArea(d, 'sample').links.find((l) => l.id === 'L-S-r1').classLevels.compact;
  const id = addUserReport(d, 'sample', rep('narrow', 'L-S-r1'));
  reviewReport(d, id, { status: 'accepted', reviewedOn: TODAY, measuredWidthM: 2.2 });
  const after = loadArea(d, 'sample').links.find((l) => l.id === 'L-S-r1');
  assert.equal(after.widths.length, 2);
  assert.equal(after.classLevels.compact.status, 'conflict');
  assert.ok(after.classLevels.compact.level > before.level, `${before.level} → ${after.classLevels.compact.level}`);
});
