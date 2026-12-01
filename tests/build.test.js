// 1 ファイルにまとめた画面試作が、構文エラーなく読み込めるか（名前の重複などを検出する）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('画面試作の 1 ファイル版: スクリプトに構文エラー・名前の重複がない', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  execFileSync(process.execPath, [path.join(root, 'tools/build.mjs')], { cwd: root });
  const html = fs.readFileSync(path.join(root, 'dist/navi-prototype.html'), 'utf8');
  const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(m, 'モジュールのスクリプトがない');
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'navi-')), 'app.mjs');
  fs.writeFileSync(tmp, m[1]);
  execFileSync(process.execPath, ['--check', tmp]); // 失敗すると例外
});
