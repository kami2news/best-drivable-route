// KM1 のアイコン（KM1_icons.zip を展開した svg フォルダ）から、試作で使うものだけを app/icons.js に書き出す
// 使い方: node tools/gen-icons.mjs <KM1_icons/icons/svg のパス>
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
const names = ['location', 'search', 'map', 'settings', 'arrow-left', 'arrow-up', 'arrow-right', 'clock', 'money',
  'status-info', 'status-warning', 'status-success', 'status-error', 'play', 'pause', 'flag', 'refresh', 'edit', 'add',
  'dismiss', 'chevron-right', 'check', 'shield', 'filter', 'history', 'send', 'chat'];
const out = {};
for (const n of names) {
  for (const size of [20, 24]) {
    const f = path.join(dir, `km1_${n}_${size}-regular.svg`);
    if (!fs.existsSync(f)) { console.error('見つかりません:', f); process.exit(1); }
    let s = fs.readFileSync(f, 'utf8').trim();
    s = s.replace(/<title>[^<]*<\/title>/, '').replace(/<svg /, '<svg aria-hidden="true" focusable="false" class="f2-icon f2-icon--b" ');
    s = s.replace(/stop-color="#F6F8FB"/g, 'class="km1-tint-a" stop-color="#F6F8FB"').replace(/stop-color="#D3DCE7"/g, 'class="km1-tint-b" stop-color="#D3DCE7"');
    s = s.replace(/id="km1-([a-z-]+)-fill"/g, `id="km1-$1-fill-${size}"`).replace(/url\(#km1-([a-z-]+)-fill\)/g, `url(#km1-$1-fill-${size})`);
    out[`${n}@${size}`] = s;
  }
}
const header = '// 自動生成（tools/gen-icons.mjs）。直接編集しない。\n// KM1 のアイコン（MIT、A.Kamiya）。もとにした絵は Fluent System Icons（Microsoft、MIT）。\n';
fs.writeFileSync('app/icons.js', header + 'export const ICONS = ' + JSON.stringify(out, null, 0) + ';\n' +
  "export const icon = (name, size = 20) => ICONS[`${name}@${size}`] || '';\n");
console.log('icons:', Object.keys(out).length);
