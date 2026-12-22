/**
 * spatial-utils — WGS-84 / ECEF / ENU navigation library
 *
 * Coordinate math originally ported from LocationHelper.java (see LICENSE).
 *
 * Conventions: angles are degrees, lengths are metres, bearings are clockwise
 * from true north. Inputs outside a function's domain throw RangeError; no
 * function returns NaN or an approximate answer in their place.
 *
 * Frames       wgs84ToEcef ⇄ ecefToWgs84,  ecefToEnu ⇄ enuToEcef
 * Local plane  getAzimuth, getDistance, getHorizontalDistance
 * Ellipsoid    geodesicInverse ⇄ geodesicDirect, offsetCoord
 * Angles       normalizeBearing, normalizeLon, headingDelta, makeEma, emaSmooth
 * Plus Codes   encodePlusCode ⇄ decodePlusCode, encodePlus6
 */

// ── WGS-84 ────────────────────────────────────────────────────────────────────
// a and 1/f define the ellipsoid; everything else is derived from them.

const A   = 6378137;
const F   = 1 / 298.257223563;
const B   = A * (1 - F);
const E2  = F * (2 - F);          // first eccentricity squared
const EP2 = E2 / (1 - E2);        // second eccentricity squared

// Within about 43 km of Earth's centre (the evolute of the ellipsoid) a point
// has more than one geodetic latitude.
const MIN_ECEF_RADIUS = 43000;

// ── Internal helpers (not exported) ───────────────────────────────────────────

function _toRad(d) { return d * Math.PI / 180; }
function _toDeg(r) { return r * 180 / Math.PI; }

function _assertFinite(name, value) {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} must be a finite number, got: ${String(value)}`);
  }
}

function _assertLatLon(lat, lon) {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new RangeError(`lat must be in [−90, 90], got: ${String(lat)}`);
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new RangeError(`lon must be in [−180, 180], got: ${String(lon)}`);
  }
}

function _assertFields(name, obj, keys) {
  for (const k of keys) _assertFinite(`${name}.${k}`, obj?.[k]);
}

/** Radius of curvature in the prime vertical (east–west), metres. */
function _normalRadius(sinLat) {
  return A / Math.sqrt(1 - E2 * sinLat * sinLat);
}

/** Radius of curvature along the meridian (north–south), metres. */
function _meridionalRadius(sinLat) {
  return A * (1 - E2) / Math.pow(1 - E2 * sinLat * sinLat, 1.5);
}

// ── Frames ────────────────────────────────────────────────────────────────────

/**
 * Convert WGS-84 geodetic coordinates to Earth-Centred Earth-Fixed (ECEF).
 *
 * @param {number} lat  Geodetic latitude in degrees [−90, 90]
 * @param {number} lon  Longitude in degrees [−180, 180]
 * @param {number} alt  Height above the ellipsoid in metres (not above sea level)
 * @returns {{ x: number, y: number, z: number }}
 */
export function wgs84ToEcef(lat, lon, alt) {
  _assertLatLon(lat, lon);
  _assertFinite('alt', alt);
  const rLat = _toRad(lat), rLon = _toRad(lon);
  const cLat = Math.cos(rLat), sLat = Math.sin(rLat);
  const N = _normalRadius(sLat);
  return {
    x: (N + alt) * cLat * Math.cos(rLon),
    y: (N + alt) * cLat * Math.sin(rLon),
    z: (N * (1 - E2) + alt) * sLat,
  };
}

/**
 * Convert ECEF to WGS-84 geodetic coordinates. Inverse of wgs84ToEcef.
 *
 * Bowring's method, iterated to convergence. Throws within 43 km of Earth's
 * centre, where geodetic latitude is not unique. On the polar axis, where
 * longitude is undefined, lon is 0.
 *
 * @returns {{ lat: number, lon: number, alt: number }}  lon in [−180, 180)
 */
export function ecefToWgs84(x, y, z) {
  _assertFinite('x', x); _assertFinite('y', y); _assertFinite('z', z);
  const p = Math.hypot(x, y);
  if (Math.hypot(p, z) < MIN_ECEF_RADIUS) {
    throw new RangeError(`ECEF position is within ${MIN_ECEF_RADIUS} m of Earth's centre`);
  }
  let beta = Math.atan2(z, p * (1 - F));   // reduced latitude
  let lat;
  for (let i = 0; i < 50; i++) {
    lat = Math.atan2(
      z + EP2 * B * Math.sin(beta) ** 3,
      p - E2  * A * Math.cos(beta) ** 3,
    );
    const next = Math.atan2((1 - F) * Math.sin(lat), Math.cos(lat));
    const done = Math.abs(next - beta) < 1e-15;
    beta = next;
    if (done) break;
  }
  const sLat = Math.sin(lat);
  return {
    lat: _toDeg(lat),
    lon: p === 0 ? 0 : normalizeLon(_toDeg(Math.atan2(y, x))),
    // This form stays accurate at every latitude; p / cos(lat) − N does not.
    alt: p * Math.cos(lat) + z * sLat - A * Math.sqrt(1 - E2 * sLat * sLat),
  };
}

/**
 * Express the vector from ecefUser to ecefPoi in the local East-North-Up (ENU)
 * frame at the user's position.
 *
 * @param {number}    userLat   Geodetic latitude of observer, degrees. Needed to
 *                              build the rotation even though ecefUser was
 *                              computed from the same position.
 * @param {number}    userLon   Longitude of observer, degrees.
 * @param {{ x,y,z }} ecefUser  Observer ECEF — from wgs84ToEcef.
 * @param {{ x,y,z }} ecefPoi   Target ECEF   — from wgs84ToEcef.
 * @returns {{ east: number, north: number, up: number }}
 */
export function ecefToEnu(userLat, userLon, ecefUser, ecefPoi) {
  _assertLatLon(userLat, userLon);
  _assertFields('ecefUser', ecefUser, ['x', 'y', 'z']);
  _assertFields('ecefPoi', ecefPoi, ['x', 'y', 'z']);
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
 * Find the ECEF position at a given ENU vector from the user.
 * Inverse of ecefToEnu.
 *
 * @returns {{ x: number, y: number, z: number }}
 */
export function enuToEcef(userLat, userLon, ecefUser, enu) {
  _assertLatLon(userLat, userLon);
  _assertFields('ecefUser', ecefUser, ['x', 'y', 'z']);
  _assertFields('enu', enu, ['east', 'north', 'up']);
  const rLat = _toRad(userLat), rLon = _toRad(userLon);
  const cLat = Math.cos(rLat), sLat = Math.sin(rLat);
  const cLon = Math.cos(rLon), sLon = Math.sin(rLon);
  const { east, north, up } = enu;
  return {
    x: ecefUser.x - sLon * east - sLat * cLon * north + cLat * cLon * up,
    y: ecefUser.y + cLon * east - sLat * sLon * north + cLat * sLon * up,
    z: ecefUser.z + cLat * north + sLat * up,
  };
}

// ── Local tangent plane ───────────────────────────────────────────────────────

/**
 * Bearing from the observer to the point of interest.
 * Returns 0 when the two coincide or the POI is directly overhead.
 * @param {{ east: number, north: number }} enu
 * @returns {number} Azimuth in degrees [0, 360)
 */
export function getAzimuth(enu) {
  _assertFields('enu', enu, ['east', 'north']);
  return normalizeBearing(_toDeg(Math.atan2(enu.east, enu.north)));
}

/**
 * Straight-line 3-D distance between observer and POI, including height.
 * @param {{ east: number, north: number, up: number }} enu
 * @returns {number} metres
 */
export function getDistance(enu) {
  _assertFields('enu', enu, ['east', 'north', 'up']);
  return Math.hypot(enu.east, enu.north, enu.up);
}

/**
 * Distance within the observer's tangent plane, ignoring the up component.
 *
 * The plane leaves the curved surface as range grows, so this reads short of
 * the true ground distance: by millimetres at 10 km, about 6 m at 111 km and
 * 6 km at 1,100 km. Use geodesicInverse for long ranges.
 *
 * @param {{ east: number, north: number }} enu
 * @returns {number} metres
 */
export function getHorizontalDistance(enu) {
  _assertFields('enu', enu, ['east', 'north']);
  return Math.hypot(enu.east, enu.north);
}

// ── Geodesics (shortest paths on the ellipsoid) ───────────────────────────────
// T. Vincenty, "Direct and Inverse Solutions of Geodesics on the Ellipsoid with
// Application of Nested Equations", Survey Review XXIII (176), 1975.

/** Vincenty's series terms, shared by the direct and inverse problems. */
function _vincentySeries(cosSqAlpha) {
  const u2 = cosSqAlpha * EP2;
  return {
    a: 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2))),
    b: u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2))),
    c: F / 16 * cosSqAlpha * (4 + F * (4 - 3 * cosSqAlpha)),
  };
}

function _deltaSigma(b, sinSigma, cosSigma, cos2SigmaM) {
  return b * sinSigma * (cos2SigmaM + b / 4 * (
    cosSigma * (-1 + 2 * cos2SigmaM ** 2)
    - b / 6 * cos2SigmaM * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2SigmaM ** 2)));
}

function _deltaLon(c, sinAlpha, sigma, sinSigma, cosSigma, cos2SigmaM) {
  return (1 - c) * F * sinAlpha * (sigma + c * sinSigma * (
    cos2SigmaM + c * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
}

/**
 * Ground distance and bearings between two points, along the ellipsoid.
 *
 * Vincenty's inverse solution, accurate to well under a millimetre. It has no
 * solution for some pairs that are nearly opposite each other on Earth; those
 * throw RangeError. Coincident points give 0 for all three values.
 *
 * @returns {{ distance: number, initialBearing: number, finalBearing: number }}
 *          metres, and degrees [0, 360) at the start and at the end of the path
 */
export function geodesicInverse(lat1, lon1, lat2, lon2) {
  _assertLatLon(lat1, lon1);
  _assertLatLon(lat2, lon2);
  const L  = _toRad(normalizeLon(lon2 - lon1));
  const U1 = Math.atan((1 - F) * Math.tan(_toRad(lat1)));
  const U2 = Math.atan((1 - F) * Math.tan(_toRad(lat2)));
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);

  let lambda = L;
  for (let i = 0; i < 200; i++) {
    const sinL = Math.sin(lambda), cosL = Math.cos(lambda);
    const east  = cosU2 * sinL;
    const north = cosU1 * sinU2 - sinU1 * cosU2 * cosL;
    const sinSigma = Math.hypot(east, north);
    const cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosL;
    if (sinSigma === 0) {
      if (cosSigma > 0) return { distance: 0, initialBearing: 0, finalBearing: 0 };
      break;
    }
    const sigma      = Math.atan2(sinSigma, cosSigma);
    const sinAlpha   = cosU1 * cosU2 * sinL / sinSigma;
    const cosSqAlpha = 1 - sinAlpha * sinAlpha;
    // An equatorial line has cos²α = 0, and the term vanishes.
    const cos2SigmaM = cosSqAlpha > 1e-15 ? cosSigma - 2 * sinU1 * sinU2 / cosSqAlpha : 0;
    const { a, b, c } = _vincentySeries(cosSqAlpha);
    const next = L + _deltaLon(c, sinAlpha, sigma, sinSigma, cosSigma, cos2SigmaM);
    if (Math.abs(next) > Math.PI + 1e-12) break;
    if (Math.abs(next - lambda) < 1e-12) {
      return {
        distance: B * a * (sigma - _deltaSigma(b, sinSigma, cosSigma, cos2SigmaM)),
        initialBearing: normalizeBearing(_toDeg(Math.atan2(east, north))),
        finalBearing: normalizeBearing(_toDeg(
          Math.atan2(cosU1 * sinL, -sinU1 * cosU2 + cosU1 * sinU2 * cosL))),
      };
    }
    lambda = next;
  }
  throw new RangeError(
    `no geodesic solution for nearly antipodal points: ${lat1},${lon1} and ${lat2},${lon2}`);
}

/**
 * Travel a distance from a point along a starting bearing, on the ellipsoid.
 * Inverse of geodesicInverse. At a pole, the bearing is relative to the
 * meridian given by lon.
 *
 * @param {number} bearing   degrees clockwise from north; any finite value
 * @param {number} distance  metres, ≥ 0
 * @returns {{ lat: number, lon: number, finalBearing: number }} lon in [−180, 180)
 */
export function geodesicDirect(lat, lon, bearing, distance) {
  _assertLatLon(lat, lon);
  _assertFinite('bearing', bearing);
  _assertFinite('distance', distance);
  if (distance < 0) throw new RangeError(`distance must be ≥ 0, got: ${distance}`);
  if (distance === 0) {
    return { lat, lon: normalizeLon(lon), finalBearing: normalizeBearing(bearing) };
  }
  const alpha1 = _toRad(normalizeBearing(bearing));
  const sinA1 = Math.sin(alpha1), cosA1 = Math.cos(alpha1);
  const tanU1 = (1 - F) * Math.tan(_toRad(lat));
  const U1 = Math.atan(tanU1);
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1);
  const sigma1 = Math.atan2(tanU1, cosA1);
  const sinAlpha = cosU1 * sinA1;
  const { a, b, c } = _vincentySeries(1 - sinAlpha * sinAlpha);

  const sigma0 = distance / (B * a);
  let sigma = sigma0, sinSigma, cosSigma, cos2SigmaM;
  for (let i = 0; i < 200; i++) {
    sinSigma = Math.sin(sigma);
    cosSigma = Math.cos(sigma);
    cos2SigmaM = Math.cos(2 * sigma1 + sigma);
    const next = sigma0 + _deltaSigma(b, sinSigma, cosSigma, cos2SigmaM);
    const done = Math.abs(next - sigma) < 1e-13;
    sigma = next;
    if (done) break;
  }
  sinSigma = Math.sin(sigma);
  cosSigma = Math.cos(sigma);
  cos2SigmaM = Math.cos(2 * sigma1 + sigma);

  const back = sinU1 * sinSigma - cosU1 * cosSigma * cosA1;
  const lat2 = Math.atan2(
    sinU1 * cosSigma + cosU1 * sinSigma * cosA1,
    (1 - F) * Math.hypot(sinAlpha, back));
  const lambda = Math.atan2(sinSigma * sinA1, cosU1 * cosSigma - sinU1 * sinSigma * cosA1);
  const dLon = lambda - _deltaLon(c, sinAlpha, sigma, sinSigma, cosSigma, cos2SigmaM);
  return {
    lat: _toDeg(lat2),
    lon: normalizeLon(lon + _toDeg(dLon)),
    finalBearing: normalizeBearing(_toDeg(Math.atan2(sinAlpha, -back))),
  };
}

/**
 * Offset a WGS-84 coordinate by metres north and east.
 *
 * The offset is one straight move: hypot(N, E) metres along the geodesic whose
 * starting bearing is atan2(E, N). Metres are measured at the given altitude,
 * and altitude is kept. Valid at any latitude, across poles and the antimeridian.
 *
 * @param {number} lat     degrees
 * @param {number} lon     degrees
 * @param {number} alt     metres above the ellipsoid
 * @param {number} metersN northing offset in metres
 * @param {number} metersE easting offset in metres
 * @returns {{ lat: number, lon: number, alt: number }} lon in [−180, 180)
 */
export function offsetCoord(lat, lon, alt, metersN, metersE) {
  _assertLatLon(lat, lon);
  _assertFinite('alt', alt);
  _assertFinite('metersN', metersN);
  _assertFinite('metersE', metersE);
  const bearing = Math.atan2(metersE, metersN);
  // Euler's formula: radius of curvature in the direction of travel.
  const sLat = Math.sin(_toRad(lat));
  const R = 1 / (Math.cos(bearing) ** 2 / _meridionalRadius(sLat)
               + Math.sin(bearing) ** 2 / _normalRadius(sLat));
  if (R + alt <= 0) throw new RangeError(`alt is below Earth's centre, got: ${alt}`);
  const surface = Math.hypot(metersN, metersE) * R / (R + alt);
  const p = geodesicDirect(lat, lon, _toDeg(bearing), surface);
  return { lat: p.lat, lon: p.lon, alt };
}

// ── Angles ────────────────────────────────────────────────────────────────────

/** Wrap any finite angle to a bearing in [0, 360). */
export function normalizeBearing(deg) {
  _assertFinite('bearing', deg);
  return ((deg % 360) + 360) % 360;
}

/** Wrap any finite angle to a longitude in [−180, 180). 180 becomes −180. */
export function normalizeLon(deg) {
  _assertFinite('lon', deg);
  if (deg >= -180 && deg < 180) return deg;   // avoid needless rounding
  return normalizeBearing(deg + 180) - 180;
}

/**
 * Signed angular difference from bearing `a` to bearing `b`,
 * taking the shortest path around the circle.
 *
 * @param {number} a  Current bearing, degrees; any finite value
 * @param {number} b  Target bearing, degrees; any finite value
 * @returns {number}  Degrees in [−180, 180).
 *                    Negative → turn left; positive → turn right.
 *                    An exact about-turn is −180.
 */
export function headingDelta(a, b) {
  _assertFinite('a', a);
  _assertFinite('b', b);
  return normalizeBearing(b - a + 180) - 180;
}

/**
 * Factory for a stateful exponential moving average compass smoother.
 * Handles the 0°/360° wrap-around correctly.
 *
 * Each call moves the output a fraction alpha of the way to the new reading, so
 * the amount of smoothing depends on how often you call it. A reading that is
 * not a finite number throws and leaves the state unchanged.
 *
 * @param {number} [alpha=0.1]  Smoothing factor in (0, 1].
 *                              Lower = smoother but laggier.
 * @returns {(newVal: number) => number}  Smoothed bearing in [0, 360)
 *
 * @example
 * const smooth = makeEma(0.2);
 * smooth(350); // → 350
 * smooth(5);   // → 353  (15° clockwise × 0.2, not a dip towards 180)
 */
export function makeEma(alpha = 0.1) {
  if (!Number.isFinite(alpha) || alpha <= 0 || alpha > 1) {
    throw new RangeError(`alpha must be in (0, 1], got: ${String(alpha)}`);
  }
  let s = null;
  return function smooth(newVal) {
    const v = normalizeBearing(newVal);
    s = s === null ? v : normalizeBearing(s + headingDelta(s, v) * alpha);
    return s;
  };
}

/**
 * Shared EMA compass smoother, α = 0.1.
 * @deprecated Every importer in the process shares and changes this one state.
 *             Use makeEma() to get your own. Kept for 1.x compatibility.
 */
export const emaSmooth = makeEma(0.1);

// ── Plus Codes (Open Location Code) ───────────────────────────────────────────
// Encoding works in whole units of the finest (15-digit) cell. Repeatedly
// dividing degrees by 0.05 does not: 0.15 / 0.05 is 2.9999999999999996.

const _OLC_ALPHABET = '23456789CFGHJMPQRVWX';
const _OLC_MAX_LENGTH = 15;
const _OLC_LAT_UNITS = 8000 * 5 ** 5;    // 15-digit cells per degree
const _OLC_LON_UNITS = 8000 * 4 ** 5;

/** Finest-cell height and width, in units, of a code with this many digits. */
function _olcCellUnits(length) {
  if (length <= 10) {
    const pair = 20 ** (5 - length / 2);
    return { lat: pair * 5 ** 5, lon: pair * 4 ** 5 };
  }
  return { lat: 5 ** (15 - length), lon: 4 ** (15 - length) };
}

/**
 * floor(deg × unitsPerDegree), except that a product within floating-point
 * error of a whole number counts as that number, so that a coordinate written
 * on a cell edge lands in the cell that starts there. The tolerance is below
 * 0.1 micrometres on the ground.
 */
function _olcUnits(deg, unitsPerDegree) {
  const v = deg * unitsPerDegree;
  const nearest = Math.round(v);
  return Math.abs(v - nearest) < 1e-6 ? nearest : Math.floor(v);
}

/**
 * Encode a coordinate as a full Plus Code (Open Location Code).
 *
 * @param {number} lat          degrees [−90, 90]
 * @param {number} lon          degrees [−180, 180]
 * @param {number} [length=10]  digits: 2, 4, 6, 8, or 10–15. 10 is a cell of
 *                              about 14 m, 11 about 3 m. Larger integers are
 *                              treated as 15, as the specification requires.
 * @returns {string}  e.g. "849VQHFJ+X6", or "849VQH00+" at length 6
 */
export function encodePlusCode(lat, lon, length = 10) {
  _assertLatLon(lat, lon);
  if (!Number.isInteger(length) || length < 2 || (length < 10 && length % 2 === 1)) {
    throw new RangeError(`length must be 2, 4, 6, 8 or an integer ≥ 10, got: ${String(length)}`);
  }
  length = Math.min(length, _OLC_MAX_LENGTH);
  // The north pole belongs to the northernmost cell.
  let la = Math.min(_olcUnits(lat, _OLC_LAT_UNITS) + 90 * _OLC_LAT_UNITS, 180 * _OLC_LAT_UNITS - 1);
  let lo = _olcUnits(normalizeLon(lon), _OLC_LON_UNITS) + 180 * _OLC_LON_UNITS;

  let digits = '';
  for (let i = 2; i <= Math.min(length, 10); i += 2) {
    const unit = _olcCellUnits(i);
    digits += _OLC_ALPHABET[Math.floor(la / unit.lat)] + _OLC_ALPHABET[Math.floor(lo / unit.lon)];
    la %= unit.lat;
    lo %= unit.lon;
  }
  for (let i = 11; i <= length; i++) {
    const unit = _olcCellUnits(i);
    digits += _OLC_ALPHABET[Math.floor(la / unit.lat) * 4 + Math.floor(lo / unit.lon)];
    la %= unit.lat;
    lo %= unit.lon;
  }
  return `${digits.slice(0, 8).padEnd(8, '0')}+${digits.slice(8)}`;
}

/**
 * Decode a full Plus Code to the cell it names.
 *
 * Short codes such as "QHFJ+X6" need a reference location and are rejected.
 * Digits after the 15th are ignored, as the specification requires.
 *
 * @param {string} code  upper or lower case
 * @returns {{ latLo: number, lonLo: number, latHi: number, lonHi: number,
 *             lat: number, lon: number, length: number }}
 *          cell bounds, cell centre, and number of digits
 */
export function decodePlusCode(code) {
  const text = typeof code === 'string' ? code.toUpperCase() : '';
  const digits = text.replace(/0*\+/, '').slice(0, _OLC_MAX_LENGTH);
  const padded = /^(?=.{8}\+$)([2-9CFGHJMPQRVWX]{2}){1,3}0+\+$/.test(text);
  const full   = /^[2-9CFGHJMPQRVWX]{8}\+([2-9CFGHJMPQRVWX]{2,})?$/.test(text);
  // The first pair covers 180° × 360°, so only 9 × 18 of its values exist.
  if (!(padded || full) || _OLC_ALPHABET.indexOf(digits[0]) > 8 || _OLC_ALPHABET.indexOf(digits[1]) > 17) {
    throw new RangeError(`not a valid full Plus Code: ${String(code)}`);
  }
  let la = 0, lo = 0;
  for (let i = 0; i < digits.length; i++) {
    const v = _OLC_ALPHABET.indexOf(digits[i]);
    if (i < 10) {
      const unit = _olcCellUnits(i - i % 2 + 2);
      if (i % 2 === 0) la += v * unit.lat; else lo += v * unit.lon;
    } else {
      const unit = _olcCellUnits(i + 1);
      la += Math.floor(v / 4) * unit.lat;
      lo += (v % 4) * unit.lon;
    }
  }
  la -= 90 * _OLC_LAT_UNITS;
  lo -= 180 * _OLC_LON_UNITS;
  const cell = _olcCellUnits(digits.length);
  return {
    latLo: la / _OLC_LAT_UNITS,
    lonLo: lo / _OLC_LON_UNITS,
    latHi: (la + cell.lat) / _OLC_LAT_UNITS,
    lonHi: (lo + cell.lon) / _OLC_LON_UNITS,
    lat: (la + cell.lat / 2) / _OLC_LAT_UNITS,
    lon: (lo + cell.lon / 2) / _OLC_LON_UNITS,
    length: digits.length,
  };
}

/**
 * Encode a coordinate as a 6-digit Plus Code zone key (a 0.05° cell) with
 * ".json" appended, for use as a cache file name.
 *
 * The key leaves out the standard "00+" padding. To decode one:
 * decodePlusCode(key.slice(0, 6) + '00+').
 *
 * @param {number} lat  degrees [−90, 90]
 * @param {number} lon  degrees [−180, 180]
 * @returns {string}  e.g. "849VQH.json"
 */
export function encodePlus6(lat, lon) {
  return encodePlusCode(lat, lon, 6).slice(0, 6) + '.json';
}
