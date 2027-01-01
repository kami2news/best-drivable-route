import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { readChunk } from '../tools/chunk-io.mjs';
import { applyExpressway } from '../prep/expressway.js';

test('東京駅の東: 通行止めの首都高八重洲線のトンネルを、外堀通りとして通さない（DEC-069）', () => {
  const nodes = new Map(), links = new Map(), box = [139.766, 35.676, 139.7715, 35.6861], n = 2 ** 14, x = Math.floor(((139.769 + 180) / 360) * n);
  for (const f of fs.readdirSync('data/regions/shutoken/c')) { const [a, b] = f.split(/[-.]/).map(Number); if (Math.abs(a - x) > 1 || Math.abs(b - 6451) > 3) continue; const c = readChunk(`data/regions/shutoken/c/${f}`); for (const nd of c.nodes) nodes.set(nd.id, nd); for (const l of c.links) links.set(l.id, l); }
  const inBox = (l) => [l.from, l.to].every((id) => { const p = nodes.get(id); return p && p.lon > box[0] && p.lon < box[2] && p.lat > box[1] && p.lat < box[3]; });
  const tunnels = () => [...links.values()].filter((l) => inBox(l) && l.gsi?.state === 2 && l.roadClass !== 'residential');
  assert.ok(tunnels().length > 30, '元のデータには、トンネルの線がある');
  applyExpressway(nodes, links, JSON.parse(gunzipSync(fs.readFileSync('data/regions/shutoken-expressway.json.gz'))), box);
  assert.equal(tunnels().length, 0);
  assert.ok([...links.values()].filter((l) => inBox(l) && l.ref === '都道405号').length > 10, '地上の外堀通りは残る');
});
