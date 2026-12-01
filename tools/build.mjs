// app/ と engine/ を 1 つの HTML にまとめる（配布・アーティファクト用）
// 使い方: node tools/build.mjs  → dist/navi-prototype.html
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// モジュールを依存順に並べ、import と export の記述を外して 1 つのスクリプトにする
const order = ['engine/params.js', 'engine/vehicle.js', 'engine/graph.js', 'engine/scoring.js', 'engine/reports.js', 'engine/router.js',
  'data/sample-area.js', 'data/tsurugamine-area.js', 'data/vehicles.js', 'app/icons.js', 'app/app.js'];
const js = order.map((f) => {
  let s = read(f);
  s = s.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];\s*$/gm, '');
  s = s.replace(/^export\s+\{[^}]*\}\s+from\s+['"][^'"]+['"];\s*$/gm, '');
  s = s.replace(/^export\s+(const|function|class|let)\s/gm, '$1 ');
  return `// ---- ${f}\n${s}`;
}).join('\n');

let html = read('app/index.html');
const css = (p) => `<style>\n${read(p)}\n</style>`;
html = html.replace('<link rel="stylesheet" href="vendor/km1/tokens.css">', () => css('app/vendor/km1/tokens.css'));
html = html.replace('<link rel="stylesheet" href="vendor/km1/bundle.css">', () => css('app/vendor/km1/bundle.css'));
html = html.replace('<link rel="stylesheet" href="style.css">', () => css('app/style.css'));
html = html.replace('<script type="module" src="app.js"></script>', () => `<script type="module">\n${js}\n</script>`);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/navi-prototype.html'), html);
console.log('dist/navi-prototype.html', (html.length / 1024).toFixed(0), 'KB');
