import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cmsMapTiles } from '../src/guard-phone.controller';

// Fauzan's review (2 Dec 2026): Plain drawing is the default for real sites; the street map needs an approved or
// self-hosted tile service set on the server. Synthetic addresses only; no network.
test('the CMS street map is off unless the server names an approved https tile service', () => {
  assert.equal(cmsMapTiles({}), null);
  assert.equal(cmsMapTiles({ CMS_MAP_TILE_URL: '' }), null);
  assert.equal(cmsMapTiles({ CMS_MAP_TILE_URL: 'http://maps.example.invalid/{z}/{x}/{y}.png' }), null);
  assert.equal(cmsMapTiles({ CMS_MAP_TILE_URL: 'https://maps.example.invalid/{z}/{x}.png' }), null);
  // The public OpenStreetMap server is never accepted as the approved service.
  assert.equal(cmsMapTiles({ CMS_MAP_TILE_URL: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' }), null);
  assert.equal(cmsMapTiles({ CMS_MAP_TILE_URL: 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png' }), null);
  assert.deepEqual(
    cmsMapTiles({ CMS_MAP_TILE_URL: 'https://maps.example.invalid/tiles/{z}/{x}/{y}.png', CMS_MAP_TILE_CREDIT: 'Own tiles' }),
    {
      url: 'https://maps.example.invalid/tiles/{z}/{x}/{y}.png',
      credit: 'Own tiles',
    },
  );
});
