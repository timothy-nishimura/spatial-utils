# spatial-utils

Lightweight, dependency-free WGS-84 navigation utilities for JavaScript:
coordinate conversion (WGS-84 ⇄ ECEF ⇄ ENU), distance, bearing and destination
on the ellipsoid, compass smoothing, and Plus Codes.

Originally developed for a location-based AR project. Core coordinate math
ported and refactored from
[dat-ng/ar-location-based-android](https://github.com/dat-ng/ar-location-based-android).

---

## Install

The package is installed from GitHub; it is not on the npm registry.

```bash
npm install github:timothy-nishimura/spatial-utils#v1.1.0
```

Or drop `index.js` directly into your project: no dependencies, pure ESM.
TypeScript declarations are included. Requires Node 18+ or any modern browser.

---

## Usage

```js
import {
  wgs84ToEcef, ecefToEnu, getAzimuth, getHorizontalDistance,
  geodesicInverse, headingDelta, makeEma, encodePlus6,
} from 'spatial-utils';

// Convert two GPS positions to ECEF
const userEcef = wgs84ToEcef(37.7749, -122.4194, 0);   // San Francisco
const poiEcef  = wgs84ToEcef(37.7751, -122.4180, 0);   // nearby POI

// Express the POI in the user's East-North-Up frame
const enu = ecefToEnu(37.7749, -122.4194, userEcef, poiEcef);

const bearing  = getAzimuth(enu);              // 79.8°
const distance = getHorizontalDistance(enu);   // 125.3 m

// Smooth raw compass readings, then find how far to turn to face the POI
const smooth = makeEma(0.1);
const delta  = headingDelta(smooth(compassHeading), bearing);
// negative → turn left, positive → turn right

// Long range: San Francisco to New York, along the ellipsoid
const trip = geodesicInverse(37.7749, -122.4194, 40.7128, -74.0060);
// trip.distance → 4139.1 km, trip.initialBearing → 69.9°

// Plus Code zone key for tile-based caching
const tile = encodePlus6(37.7749, -122.4194);  // "849VQH.json"
```

---

## Conventions

- Angles are degrees, lengths are metres. Bearings are clockwise from true
  north; a phone's magnetic compass needs a declination correction first.
- Altitude is height above the WGS-84 **ellipsoid**. Height above sea level
  differs from it by up to about 100 m, depending on where you are.
- Input that is not a finite number, or is outside the documented range, throws
  `RangeError`. No function returns `NaN`.

### Which distance?

| Function | Measures | Use it for |
|---|---|---|
| `getHorizontalDistance` | Across the observer's flat tangent plane | Nearby points. Reads short by millimetres at 10 km, about 6 m at 111 km, 6 km at 1,100 km |
| `getDistance` | Straight line, including height | Line of sight, drones |
| `geodesicInverse` | Along Earth's surface | Any range |

---

## API

### Coordinate conversion

#### `wgs84ToEcef(lat, lon, alt)` → `{ x, y, z }`
Geodetic coordinates to Earth-Centred Earth-Fixed. `lat` in [−90, 90], `lon` in
[−180, 180], `alt` in metres.

#### `ecefToWgs84(x, y, z)` → `{ lat, lon, alt }`
The inverse, with `lon` in [−180, 180). On the polar axis `lon` is 0. Throws
within 43 km of Earth's centre, where latitude is not unique.

#### `ecefToEnu(userLat, userLon, ecefUser, ecefPoi)` → `{ east, north, up }`
The vector from observer to POI in the observer's ENU frame. `userLat` and
`userLon` are needed to build the rotation even if `ecefUser` was computed from
the same position.

#### `enuToEcef(userLat, userLon, ecefUser, enu)` → `{ x, y, z }`
The inverse: the ECEF position at an ENU vector from the observer.

---

### Distance & bearing

#### `getAzimuth(enu)` → `number`
Bearing from observer to POI, degrees [0, 360).

#### `getDistance(enu)` → `number`
Straight-line 3-D distance, including height.

#### `getHorizontalDistance(enu)` → `number`
Distance within the tangent plane, ignoring height.

#### `geodesicInverse(lat1, lon1, lat2, lon2)` → `{ distance, initialBearing, finalBearing }`
Shortest path along the ellipsoid (Vincenty). Within 0.1 mm of GeographicLib.
Throws for some pairs that are nearly opposite each other on Earth, where this
method has no solution. If you need those, use
[GeographicLib](https://geographiclib.sourceforge.io/).

#### `geodesicDirect(lat, lon, bearing, distance)` → `{ lat, lon, finalBearing }`
Where you arrive after travelling `distance` metres (≥ 0) from a starting bearing.

#### `offsetCoord(lat, lon, alt, metersN, metersE)` → `{ lat, lon, alt }`
Moves a coordinate by metres north and east, as one straight geodesic move,
measured at the given altitude. Works across the poles and antimeridian.

---

### Angles & smoothing

#### `headingDelta(a, b)` → `number`
Shortest turn from bearing `a` to bearing `b`, degrees [−180, 180).
Negative = turn left, positive = turn right. An exact about-turn is −180.

#### `normalizeBearing(deg)` → `number`
Wraps to [0, 360).

#### `normalizeLon(deg)` → `number`
Wraps to [−180, 180).

#### `makeEma(alpha = 0.1)` → `smoothFn(value)`
Creates an exponential moving average compass smoother that handles the 0°/360°
wrap. `alpha` is in (0, 1]; lower is smoother but laggier. The smoothing depends
on how often you call it, so keep the sample rate steady.

```js
const smooth = makeEma(0.2);
smooth(350);  // → 350
smooth(5);    // → 353
```

An invalid reading throws and leaves the smoother's state unchanged.

#### `emaSmooth(value)` → `number`
**Deprecated.** One α = 0.1 smoother shared by everything that imports it. Use
`makeEma()`.

---

### Plus Codes

#### `encodePlusCode(lat, lon, length = 10)` → `string`
Encodes a full [Plus Code](https://maps.google.com/pluscodes/). `length` is 2, 4,
6, 8 or 10–15 digits; 10 is a cell of about 14 m.

```js
encodePlusCode(37.7749, -122.4194);     // → "849VQHFJ+X6"
encodePlusCode(37.7749, -122.4194, 6);  // → "849VQH00+"
```

#### `decodePlusCode(code)` → `{ latLo, lonLo, latHi, lonHi, lat, lon, length }`
Returns the cell's bounds, centre and digit count. Short codes, which need a
reference location, are rejected.

```js
decodePlusCode('849VQH00+');
// → { latLo: 37.75, lonLo: -122.45, latHi: 37.8, lonHi: -122.4,
//     lat: 37.775, lon: -122.425, length: 6 }
```

#### `encodePlus6(lat, lon)` → `string`
A 6-digit zone key (a 0.05° cell) with `.json` appended, for use as a tile cache
filename. To decode a key, restore the padding it leaves out:
`decodePlusCode(key.slice(0, 6) + '00+')`.

```js
encodePlus6(37.7749, -122.4194);  // → "849VQH.json"
```

---

## Development

```bash
npm test            # unit tests, no install needed
npm run test:types  # checks index.d.ts with TypeScript
```

## Changelog

See [CHANGELOG.md](./CHANGELOG.md).

## License

MIT © 2026 Timothy Nishimura.
Core coordinate math ported from
[dat-ng/ar-location-based-android](https://github.com/dat-ng/ar-location-based-android)
© 2019 Dat Nguyen, also MIT licensed.
