// CMS street map tiles (apps/web/src/osm-tiles.ts), evaluated from the exact TS. Synthetic coordinates; no network.
const fs = require('node:fs'),
  vm = require('node:vm'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/osm-tiles.ts'), 'utf8');
const out = {};
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
  exports: out,
  Math,
  Number,
});

// 1. A site in Kuala Lumpur, 150 m to the drawing's edge: street zoom, tiles cover the whole square box.
const site = { lat: 3.139, lng: 101.6869 };
const tiles = out.osmTiles(site, 150);
assert.ok(tiles.length >= 1 && tiles.length <= 9, `tiles ${tiles.length}`);
const z = Number(tiles[0].url.split('/')[3]);
assert.ok(z >= 16 && z <= 19, `zoom ${z}`);
assert.ok(tiles.every((t) => t.url.startsWith('https://tile.openstreetmap.org/') && t.url.endsWith('.png')));
const left = Math.min(...tiles.map((t) => t.leftPct)),
  top = Math.min(...tiles.map((t) => t.topPct));
const right = Math.max(...tiles.map((t) => t.leftPct + t.sizePct)),
  bottom = Math.max(...tiles.map((t) => t.topPct + t.sizePct));
assert.ok(left <= 0 && top <= 0 && right >= 100 && bottom >= 100, 'box covered');
// No tile is blown up: drawn at most as big as the picture (a tile pixel no bigger than a drawing unit).
assert.ok(tiles[0].sizePct <= (256 / 240) * 100 + 1e-9);

// 2. The site centre sits in the middle of the box: the tile holding it contains 50%, 50%.
const n = 2 ** z;
const tx = Math.floor(((site.lng + 180) / 360) * n);
const holder = tiles.find(
  (t) => t.url.includes(`/${z}/${tx}/`) && t.leftPct <= 50 && t.leftPct + t.sizePct >= 50 && t.topPct <= 50 && t.topPct + t.sizePct >= 50,
);
assert.ok(holder, 'centre tile');

// 3. A wider view zooms out; the zoom never passes the server's 19; bad input draws nothing.
assert.ok(Number(out.osmTiles(site, 1500)[0].url.split('/')[3]) < z);
assert.equal(Number(out.osmTiles(site, 5)[0].url.split('/')[3]), 19);
assert.equal(out.osmTiles({ lat: NaN, lng: 1 }, 100).length, 0);
assert.equal(out.osmTiles(site, 0).length, 0);
assert.equal(out.OSM_ATTRIBUTION, '© OpenStreetMap contributors');

// 4. Fauzan's review (2 Dec 2026): an approved or self-hosted service's address is used as given, and the fixed view
// depends only on the site's clock-in area, never on where readings are.
const own = out.osmTiles(site, 150, 110, 240, 'https://maps.example.invalid/tiles/{z}/{x}/{y}.png');
assert.ok(own.length === tiles.length && own.every((t) => t.url.startsWith('https://maps.example.invalid/tiles/') && !t.url.includes('{')));
assert.equal(own[0].url.split('/').slice(4).join('/'), tiles[0].url.split('/').slice(3).join('/'));
assert.equal(out.fixedMapHalfM(50), 100);
assert.equal(out.fixedMapHalfM(200), 280);
console.log('osm-tiles: all checks passed');
