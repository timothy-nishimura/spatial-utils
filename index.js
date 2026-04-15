/**
 * spatial-utils — WGS-84 / ECEF / ENU navigation library
 *
 * Ported from LocationHelper.java, refactored for ESM library use.
 * All Actor-Critic review findings applied (see CHANGELOG.md).
 *
 * Public API:
 *   wgs84ToEcef(lat, lon, alt) → {x, y, z}
 *   ecefToEnu(userLat, userLon, ecefUser, ecefPoi) → {east, north, up}
 *   getAzimuth(enu) → degrees [0, 360)
 *   getDistance(enu) → metres (3-D Euclidean)
 *   getHorizontalDistance(enu) → metres (horizontal only, ignores elevation)
 *   offsetCoord(lat, lon, alt, metersN, metersE) → {lat, lon, alt}
 *   headingDelta(a, b) → degrees [−180, +180]
 *   makeEma(alpha?) → smoothFn(value) — stateful EMA compass smoother
 *   emaSmooth(value) → degrees — default instance, α = 0.1
 *   encodePlus6(lat, lon) → string — 6-char Plus Code zone key + ".json"
 */

// ── Constants ─────────────────────────────────────────────────────────────────

const WGS84_A  = 6378137.0;
const WGS84_E2 = 0.00669437999014;

// ── Internal helpers (not exported) ───────────────────────────────────────────

function _toRad(d) { return d * Math.PI / 180; }
function _toDeg(r) { return r * 180 / Math.PI; }

/**
 * Assert that lat/lon are finite numbers within valid WGS-84 ranges.
 * Throws RangeError early so NaN cannot silently propagate downstream.
 * @param {number} lat
 * @param {number} lon
 */
function _assertLatLon(lat, lon) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RangeError(`lat must be in [−90, 90], got: ${lat}`);
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new RangeError(`lon must be in [−180, 180], got: ${lon}`);
  }
}

/**
 * WGS-84 normal radius of curvature at the given latitude.
 * @param {number} sinLat  Math.sin(toRad(lat))
 * @returns {number} metres
 */
function _normalRadius(sinLat) {
  return WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
}

/**
 * WGS-84 meridional radius of curvature at the given latitude.
 * More accurate than the flat-earth 111320 m/° constant, especially
 * at high latitudes (error can exceed 1 m per 10 km near the poles).
 * @param {number} lat  degrees
 * @returns {number} metres per radian
 */
function _meridionalRadius(lat) {
  const sinLat = Math.sin(_toRad(lat));
  const denom  = 1 - WGS84_E2 * sinLat * sinLat;
  return WGS84_A * (1 - WGS84_E2) / Math.pow(denom, 1.5);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Convert WGS-84 geodetic coordinates to Earth-Centred Earth-Fixed (ECEF).
 *
 * @param {number} lat  Geodetic latitude in degrees [−90, 90]
 * @param {number} lon  Longitude in degrees [−180, 180]
 * @param {number} alt  Ellipsoidal altitude in metres
 * @returns {{ x: number, y: number, z: number }}
 */
export function wgs84ToEcef(lat, lon, alt) {
  _assertLatLon(lat, lon);
  const rLat = _toRad(lat), rLon = _toRad(lon);
  const cLat = Math.cos(rLat), sLat = Math.sin(rLat);
  const cLon = Math.cos(rLon), sLon = Math.sin(rLon);
  const N = _normalRadius(sLat);
  return {
    x: (N + alt) * cLat * cLon,
    y: (N + alt) * cLat * sLon,
    z: (N * (1 - WGS84_E2) + alt) * sLat,
  };
}

/**
 * Project the vector from ecefUser to ecefPoi into the local
 * East-North-Up (ENU) frame centred on the user's position.
 *
 * @param {number}          userLat   Geodetic latitude of observer, degrees.
 *                                    Needed to construct the ENU rotation matrix;
 *                                    must be passed even if ecefUser was already
 *                                    computed from the same position.
 * @param {number}          userLon   Longitude of observer, degrees.
 * @param {{ x,y,z }}       ecefUser  Observer ECEF — from wgs84ToEcef.
 * @param {{ x,y,z }}       ecefPoi   Target ECEF   — from wgs84ToEcef.
 * @returns {{ east: number, north: number, up: number }}
 */
export function ecefToEnu(userLat, userLon, ecefUser, ecefPoi) {
  const rLat = _toRad(userLat), rLon = _toRad(userLon);
  const cLat = Math.cos(rLat), sLat = Math.sin(rLat);
  const cLon = Math.cos(rLon), sLon = Math.sin(rLon);
  const dx = ecefPoi.x - ecefUser.x;
  const dy = ecefPoi.y - ecefUser.y;
  const dz = ecefPoi.z - ecefUser.z;
  return {
    east:  -sLon * dx + cLon * dy,
    north: -sLat * cLon * dx - sLat * sLon * dy + cLat * dz,
    up:     cLat * cLon * dx + cLat * sLon * dy + sLat * dz,
  };
}

/**
 * Compute the bearing from the observer to the point of interest.
 * @param {{ east: number, north: number }} enu
 * @returns {number} Azimuth in degrees [0, 360)
 */
export function getAzimuth(enu) {
  return (_toDeg(Math.atan2(enu.east, enu.north)) + 360) % 360;
}

/**
 * 3-D Euclidean distance between observer and POI.
 * Includes the vertical (up) component — use getHorizontalDistance
 * when operating on a flat surface or comparing agents at different altitudes.
 * @param {{ east: number, north: number, up: number }} enu
 * @returns {number} metres
 */
export function getDistance(enu) {
  return Math.sqrt(enu.east ** 2 + enu.north ** 2 + enu.up ** 2);
}

/**
 * Horizontal distance between observer and POI, ignoring elevation difference.
 * Preferred over getDistance for ground-navigation and heading-error calculations.
 * @param {{ east: number, north: number }} enu
 * @returns {number} metres
 */
export function getHorizontalDistance(enu) {
  return Math.sqrt(enu.east ** 2 + enu.north ** 2);
}

/**
 * Offset a WGS-84 coordinate by a given number of metres north and east.
 * Uses the WGS-84 ellipsoid radii of curvature (not the 111320 m/° sphere
 * approximation) for consistency with the rest of this module.
 *
 * @param {number} lat     degrees
 * @param {number} lon     degrees
 * @param {number} alt     metres
 * @param {number} metersN northing offset in metres
 * @param {number} metersE easting offset in metres
 * @returns {{ lat: number, lon: number, alt: number }}
 */
export function offsetCoord(lat, lon, alt, metersN, metersE) {
  const M    = _meridionalRadius(lat);
  const sinL = Math.sin(_toRad(lat));
  const N    = _normalRadius(sinL);
  const dLat = metersN / M;
  const dLon = metersE / (N * Math.cos(_toRad(lat)));
  return { lat: lat + _toDeg(dLat), lon: lon + _toDeg(dLon), alt };
}

/**
 * Signed angular difference from bearing `a` to bearing `b`,
 * taking the shortest path around the circle.
 *
 * @param {number} a  Current bearing, degrees [0, 360)
 * @param {number} b  Target bearing, degrees [0, 360)
 * @returns {number}  Degrees in [−180, +180].
 *                    Negative → turn left; positive → turn right.
 */
export function headingDelta(a, b) {
  return ((b - a) + 540) % 360 - 180;
}

/**
 * Factory for a stateful exponential moving average compass smoother.
 * Handles the 0°/360° wrap-around correctly.
 *
 * Use this to create independent smoother instances (e.g. one per sensor
 * stream, one per test). The module also exports `emaSmooth` as a default
 * singleton instance at α = 0.1 for convenience.
 *
 * @param {number} [alpha=0.1]  Smoothing factor in (0, 1].
 *                              Lower = smoother but laggier.
 * @returns {(newVal: number) => number}
 *
 * @example
 * const smooth = makeEma(0.2);
 * smooth(350); // → 350
 * smooth(5);   // → 352  (wraps correctly, not (350+5)/2 = 177.5)
 */
export function makeEma(alpha = 0.1) {
  let s = null;
  return function smooth(newVal) {
    if (s === null) { s = newVal; return newVal; }
    let delta = newVal - s;
    if (delta >  180) delta -= 360;
    if (delta < -180) delta += 360;
    s = (s + delta * alpha + 360) % 360;
    return s;
  };
}

/**
 * Default EMA compass smoother — α = 0.1 per original spec.
 * Stateful singleton; fine for single-sensor use.
 * If you need multiple independent streams, use makeEma() instead.
 */
export const emaSmooth = makeEma(0.1);

// ── Plus Code encoding ────────────────────────────────────────────────────────

const _OLC_ALPHA = '23456789CFGHJMPQRVWX';

/**
 * Encode a lat/lon to a 6-character Open Location Code (Plus Code) zone key,
 * appended with ".json" for use as a cache file name.
 *
 * @param {number} lat  degrees [−90, 90]
 * @param {number} lon  degrees [−180, 180]
 * @returns {string}  e.g. "9C3WGQ.json"
 */
export function encodePlus6(lat, lon) {
  _assertLatLon(lat, lon);
  let nLat = lat + 90;
  let nLon = lon + 180;
  let code = '';
  const steps = [20, 1, 0.05];
  for (let i = 0; i < 3; i++) {
    // Round away floating-point drift before indexing into the 20-char alphabet.
    // Without this, nLat/nLon at the 0.05° step can produce indices of 20
    // (off the end of OLC_ALPHA) due to accumulated IEEE 754 error.
    nLat = Math.round(nLat * 1e8) / 1e8;
    nLon = Math.round(nLon * 1e8) / 1e8;
    const li = Math.floor(nLat / steps[i]) % 20;
    const lo = Math.floor(nLon / steps[i]) % 20;
    code += _OLC_ALPHA[li] + _OLC_ALPHA[lo];
    nLat = nLat % steps[i];
    nLon = nLon % steps[i];
  }
  return code + '.json';
}
