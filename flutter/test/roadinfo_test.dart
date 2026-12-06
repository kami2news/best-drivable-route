// 道路の詳しい情報（lib/roadinfo.dart）が JavaScript 版（app/roadinfo.js）と同じ結果を出すか。
// 見本は node tools/export-roadinfo-golden.mjs で作る（test/fixtures/roadinfo-golden.json）。DEC-031
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:navi/engine/core.dart';
import 'package:navi/roadinfo.dart';

final params = loadParams(File('assets/data/params.json').readAsStringSync());
final golden = jsonDecode(File('test/fixtures/roadinfo-golden.json').readAsStringSync()) as J;

Vehicle veh(J v) => Vehicle(id: v['id'] as String? ?? 'v', name: v['name'] as String? ?? '', lengthM: d(v['lengthM']), widthM: d(v['widthM']), heightM: d(v['heightM']), minTurnRadiusM: d(v['minTurnRadiusM']), note: '');

void main() {
  group('道路の情報（JavaScript 版と同じ）', () {
    for (final g in jList(golden['infos'])) {
      final link = jOf(g['link'])!;
      final dir = g['dir'] as String?;
      final want = jOf(g['info'])!;
      test('${link['id']} ${link['name']} ${(g['vehicle'] as Map)['name']} 向き=$dir', () {
        final got = roadInfo(link, veh(jOf(g['vehicle'])!), params, dir: dir);
        expect(got.title, want['title']);
        expect(got.ref, want['ref']);
        expect(got.levelText, want['levelText']);
        expect([for (final r in got.rows) [r.key, r.value, r.note, r.tone]], [for (final r in jList(want['rows'])) [r['key'], r['value'], r['note'], r['tone']]]);
        expect([for (final c in got.classes) [c.id, c.level, c.text, c.mine]], [for (final c in jList(want['classes'])) [c['id'], c['level'], c['text'], c['mine']]]);
        expect(got.notes, (want['notes'] as List).cast<String>());
      });
    }
  });

  group('経路の区間（JavaScript 版と同じ）', () {
    final byId = {for (final g in jList(golden['infos'])) (jOf(g['link'])!['id'] as String): jOf(g['link'])!};
    for (final g in jList(golden['sections'])) {
      test('区間 ${(g['vehicle'] as Map)['name']}', () {
        final arcs = [for (final a in jList(g['arcs'])) Arc(byId[a['id']]!, 'x', 'y', a['dir'] as String)];
        final got = routeSections(arcs, veh(jOf(g['vehicle'])!), params);
        final want = jList(g['sections']);
        expect(got.length, want.length);
        for (var i = 0; i < got.length; i++) {
          expect(got[i].title, want[i]['title']);
          expect(got[i].ref, want[i]['ref']);
          expect(got[i].lengthM, closeTo(d(want[i]['lengthM']), 1e-6));
          expect(got[i].maxLevel, want[i]['maxLevel']);
          expect(got[i].facts, (want[i]['facts'] as List).cast<String>());
          expect([for (final c in got[i].cautions) [c.tone, c.text]], [for (final c in jList(want[i]['cautions'])) [c['tone'], c['text']]]);
        }
      });
    }
  });
}
