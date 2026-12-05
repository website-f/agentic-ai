// Street map under the CMS site maps (Fauzan, 2 Dec 2026: "Can we use open map?"). OpenStreetMap's standard tiles,
// placed behind Prima's own drawing of the clock-in area and the guard dots. Only the map pictures of the site's area
// are fetched from OpenStreetMap; the guards' readings stay in Prima and are drawn on top by Prima. The public tile
// server is for testing and light use (operations.osmfoundation.org/policies/tiles); a CMS screen running all day
// needs a paid or own tile service before live use. Fauzan's review (2 Dec 2026): Plain drawing is the default for real
// sites; the street map is offered only when the server names an approved or self-hosted tile service (`template`, with
// {z}, {x} and {y}), and the view is fixed to the site's area so the tiles asked for do not follow live readings.

export const OSM_TILE_URL = 'https://tile.openstreetmap.org';
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

export interface MapTile {
  url: string;
  /** Left, top and size as a percentage of the square drawing box. */
  leftPct: number;
  topPct: number;
  sizePct: number;
}

/**
 * The tiles that cover a square drawing box centred on the site, where `halfM` metres from the centre reach
 * `halfUnits` drawing units and the box is `boxUnits` wide with the centre in its middle. The zoom is the largest that
 * keeps each tile at least as big as it is drawn, so pictures are not blown up; at most zoom 19 (the server's limit).
 */
export function osmTiles(
  center: { lat: number; lng: number },
  halfM: number,
  halfUnits = 110,
  boxUnits = 240,
  template = `${OSM_TILE_URL}/{z}/{x}/{y}.png`,
): MapTile[] {
  if (
    !Number.isFinite(center.lat) ||
    !Number.isFinite(center.lng) ||
    !(halfM > 0) ||
    Math.abs(center.lat) > 85
  )
    return [];
  const cos = Math.cos((center.lat * Math.PI) / 180);
  const mPerUnit = halfM / halfUnits;
  // Metres per tile pixel at zoom z: 156543.03392 * cos(lat) / 2^z. Pick z so a tile pixel is no bigger than a unit.
  const z = Math.max(
    0,
    Math.min(19, Math.ceil(Math.log2((156_543.03392 * cos) / mPerUnit))),
  );
  const n = 2 ** z;
  const unitsPerPx = (156_543.03392 * cos) / n / mPerUnit;
  const tileUnits = 256 * unitsPerPx;
  // The site centre in world pixels at zoom z (Web Mercator).
  const latR = (center.lat * Math.PI) / 180;
  const cx = ((center.lng + 180) / 360) * 256 * n;
  const cy =
    ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) *
    256 *
    n;
  const halfBoxPx = boxUnits / 2 / unitsPerPx;
  const x0 = Math.floor((cx - halfBoxPx) / 256);
  const x1 = Math.floor((cx + halfBoxPx) / 256);
  const y0 = Math.max(0, Math.floor((cy - halfBoxPx) / 256));
  const y1 = Math.min(n - 1, Math.floor((cy + halfBoxPx) / 256));
  const out: MapTile[] = [];
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++) {
      const wrapped = ((tx % n) + n) % n;
      const leftUnits = boxUnits / 2 + (tx * 256 - cx) * unitsPerPx;
      const topUnits = boxUnits / 2 + (ty * 256 - cy) * unitsPerPx;
      out.push({
        url: template.replace('{z}', String(z)).replace('{x}', String(wrapped)).replace('{y}', String(ty)),
        leftPct: (leftUnits / boxUnits) * 100,
        topPct: (topUnits / boxUnits) * 100,
        sizePct: (tileUnits / boxUnits) * 100,
      });
    }
  return out;
}

/** The fixed street-map view of a site: its clock-in area and a margin, never widened by where readings are. */
export const fixedMapHalfM = (geofenceM: number): number => Math.max(geofenceM * 1.4, 100);
