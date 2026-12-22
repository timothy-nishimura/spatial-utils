import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as su from '../index.js';

const near = (actual, expected, eps, msg = '') =>
  assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ${expected} ± ${eps}, got ${actual}`);
/** Bearings and longitudes: compare around the circle. */
const nearAngle = (actual, expected, eps, msg = '') => {
  const d = Math.abs(actual - expected) % 360;
  assert.ok(Math.min(d, 360 - d) <= eps, `${msg} expected ${expected}° ± ${eps}, got ${actual}°`);
};
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const csv = (name) => read(`./fixtures/${name}`)
  .split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(','));
const enuBetween = (lat, lon, alt, lat2, lon2, alt2) => su.ecefToEnu(
  lat, lon, su.wgs84ToEcef(lat, lon, alt), su.wgs84ToEcef(lat2, lon2, alt2));

const A = 6378137;
const B = A * (1 - 1 / 298.257223563);

// ── ECEF / ENU ────────────────────────────────────────────────────────────────

test('wgs84ToEcef: axes land on the ellipsoid semi-axes', () => {
  assert.deepEqual(su.wgs84ToEcef(0, 0, 0), { x: A, y: 0, z: 0 });
  near(su.wgs84ToEcef(0, 90, 0).y, A, 1e-8);
  near(su.wgs84ToEcef(90, 0, 0).z, B, 1e-8);
  near(su.wgs84ToEcef(-90, 0, 100).z, -B - 100, 1e-8);
});

test('ecefToWgs84 inverts wgs84ToEcef, including poles, antimeridian and orbit', () => {
  for (let lat = -90; lat <= 90; lat += 7.5) {
    for (let lon = -180; lon <= 180; lon += 22.5) {
      for (const alt of [-10000, 0, 8848, 400e3, 35786e3]) {
        const e = su.wgs84ToEcef(lat, lon, alt);
        const g = su.ecefToWgs84(e.x, e.y, e.z);
        const at = `${lat},${lon},${alt}`;
        near(g.lat, lat, 1e-11, at);
        near(g.alt, alt, 1e-6, at);
        if (Math.abs(lat) < 90) nearAngle(g.lon, lon, 1e-11, at);
        assert.ok(g.lon >= -180 && g.lon < 180, at);
      }
    }
  }
});

test('ecefToWgs84: exact pole works; positions near the centre throw', () => {
  assert.deepEqual(su.ecefToWgs84(0, 0, B), { lat: 90, lon: 0, alt: 0 });
  assert.equal(su.ecefToWgs84(-0, -0, -B).lon, 0);
  assert.throws(() => su.ecefToWgs84(0, 0, 0), RangeError);
  assert.throws(() => su.ecefToWgs84(1000, 0, 1000), RangeError);
});

test('enuToEcef inverts ecefToEnu', () => {
  for (const [lat, lon] of [[0, 0], [51.5, -0.1], [-33.9, 151.2], [90, 0], [-90, 45], [10, 180]]) {
    const user = su.wgs84ToEcef(lat, lon, 50);
    const enu = { east: 1234.5, north: -987.6, up: 54.3 };
    const back = su.ecefToEnu(lat, lon, user, su.enuToEcef(lat, lon, user, enu));
    for (const k of ['east', 'north', 'up']) near(back[k], enu[k], 1e-8, `${lat},${lon} ${k}`);
  }
});

test('azimuth and distance: cardinal directions and altitude', () => {
  const az = (dLat, dLon) => su.getAzimuth(enuBetween(0, 0, 0, dLat, dLon, 0));
  nearAngle(az(0.001, 0), 0, 1e-9);
  nearAngle(az(0, 0.001), 90, 1e-9);
  nearAngle(az(-0.001, 0), 180, 1e-9);
  nearAngle(az(0, -0.001), 270, 1e-9);
  const up = enuBetween(51.5, -0.1, 0, 51.5, -0.1, 500);
  near(su.getHorizontalDistance(up), 0, 1e-6);
  near(su.getDistance(up), 500, 1e-6);
});

// ── Geodesics ─────────────────────────────────────────────────────────────────

const dms = (d, m, s) => Math.sign(d) * (Math.abs(d) + m / 60 + s / 3600);
// Published by Geoscience Australia for GRS80, whose flattening differs from
// WGS-84 only in the 9th significant digit (< 0.1 mm over this line).
const FLINDERS = [dms(-37, 57, 3.72030), dms(144, 25, 29.52440)];
const BUNINYONG = [dms(-37, 39, 10.15610), dms(143, 55, 35.38390)];

test('geodesics match the published Flinders Peak–Buninyong line', () => {
  const inv = su.geodesicInverse(...FLINDERS, ...BUNINYONG);
  near(inv.distance, 54972.271, 1e-3);
  near(inv.initialBearing, dms(306, 52, 5.37), 1e-5);
  near(inv.finalBearing, dms(307, 10, 25.07), 1e-5);
  const dir = su.geodesicDirect(...FLINDERS, inv.initialBearing, inv.distance);
  near(dir.lat, BUNINYONG[0], 1e-9);
  near(dir.lon, BUNINYONG[1], 1e-9);
  near(dir.finalBearing, inv.finalBearing, 1e-8);
});

test('geodesicInverse: closed-form lines on the equator and meridian', () => {
  near(su.geodesicInverse(0, 0, 0, 90).distance, A * Math.PI / 2, 1e-4);
  near(su.geodesicInverse(0, 179.5, 0, -179.5).distance, A * Math.PI / 180, 1e-4);
  near(su.geodesicInverse(-90, 0, 90, 0).distance, 20003931.4586, 1e-3); // half meridian ellipse
  assert.deepEqual(su.geodesicInverse(12, 34, 12, 34), { distance: 0, initialBearing: 0, finalBearing: 0 });
});

test('geodesicInverse undoes geodesicDirect across the globe', () => {
  for (let lat = -90; lat <= 90; lat += 15) {
    for (const lon of [-180, -77, 0, 179.999]) {
      for (let brg = 0; brg < 360; brg += 40) {
        for (const d of [0.01, 1, 1000, 1e5, 5e6, 1.5e7]) {
          const p = su.geodesicDirect(lat, lon, brg, d);
          near(su.geodesicInverse(lat, lon, p.lat, p.lon).distance, d, 1e-3, `${lat},${lon} ${brg}° ${d} m`);
          assert.ok(p.lon >= -180 && p.lon < 180);
        }
      }
    }
  }
});

test('geodesicInverse throws instead of guessing for near-antipodal points', () => {
  assert.throws(() => su.geodesicInverse(0, 0, 0, 180), RangeError);
  assert.throws(() => su.geodesicInverse(0, 0, 0.5, 179.7), RangeError);
  assert.throws(() => su.geodesicInverse(30, 0, -30, 180), RangeError);
});

test('getHorizontalDistance is a tangent-plane distance, not a long-range one', () => {
  const plane = su.getHorizontalDistance(enuBetween(0, 0, 0, 0, 1, 0));
  near(su.geodesicInverse(0, 0, 0, 1).distance - plane, 5.65, 0.01);
});

// ── offsetCoord ───────────────────────────────────────────────────────────────

test('offsetCoord travels the requested distance at every range and latitude', () => {
  for (const lat of [0, 45, -60, 80, 89.9]) {
    for (const d of [100, 1000, 1e4, 1e5]) {
      const p = su.offsetCoord(lat, 10, 0, d, d);
      const g = su.geodesicInverse(lat, 10, p.lat, p.lon);
      near(g.distance, d * Math.SQRT2, 1e-3, `lat ${lat} d ${d}`);
      nearAngle(g.initialBearing, 45, 1e-4, `lat ${lat} d ${d}`);
    }
  }
});

test('offsetCoord stays valid across the antimeridian and poles', () => {
  const east = su.offsetCoord(0, 179.999, 0, 0, 1000);
  near(east.lon, -179.992017, 1e-6);
  const over = su.offsetCoord(89.999, 0, 0, 1000, 0);
  near(over.lat, 89.992047, 1e-6);
  nearAngle(over.lon, 180, 1e-6);
  const pole = su.offsetCoord(90, 0, 0, 0, 10);
  near(su.geodesicInverse(90, 0, pole.lat, pole.lon).distance, 10, 1e-6);
  for (const p of [east, over, pole]) assert.doesNotThrow(() => su.wgs84ToEcef(p.lat, p.lon, p.alt));
});

test('offsetCoord measures metres at the given altitude', () => {
  const p = su.offsetCoord(45, 0, 10000, 0, 1000);
  near(enuBetween(45, 0, 10000, p.lat, p.lon, 10000).east, 1000, 0.001);
  assert.equal(p.alt, 10000);
});

test('offsetCoord with no offset returns the same point', () => {
  assert.deepEqual(su.offsetCoord(12.3, 45.6, 7, 0, 0), { lat: 12.3, lon: 45.6, alt: 7 });
});

// ── Angles and smoothing ──────────────────────────────────────────────────────

test('normalizeBearing and normalizeLon', () => {
  for (const [i, o] of [[0, 0], [360, 0], [-90, 270], [725, 5], [-1e-20, 0]]) assert.equal(su.normalizeBearing(i), o);
  for (const [i, o] of [[180, -180], [-180, -180], [190, -170], [-190, 170], [12.3, 12.3]]) assert.equal(su.normalizeLon(i), o);
});

test('headingDelta: shortest turn, in [-180, 180) for any finite input', () => {
  for (const [a, b, d] of [[0, 90, 90], [90, 0, -90], [350, 10, 20], [10, 350, -20], [0, 0, 0],
    [0, 180, -180], [180, 0, -180], [720, 0, 0], [0, -600, 120], [0, -190, 170]]) {
    assert.equal(su.headingDelta(a, b), d, `${a}→${b}`);
  }
});

test('makeEma: wraps through north in both directions', () => {
  const up = su.makeEma(0.2); up(350); near(up(5), 353, 1e-9);
  const down = su.makeEma(0.5); down(5); near(down(345), 355, 1e-9);
});

test('makeEma: instances are independent of each other and of emaSmooth', () => {
  const a = su.makeEma(0.5), b = su.makeEma(0.5);
  a(100); b(200); su.emaSmooth(300);
  near(a(100), 100, 1e-9); near(b(200), 200, 1e-9); near(su.emaSmooth(300), 300, 1e-9);
});

test('makeEma: normalizes readings to [0, 360)', () => {
  assert.equal(su.makeEma()(370), 10);
  const s = su.makeEma(1); s(5); assert.equal(s(-10), 350);
});

test('makeEma: a bad reading throws and does not corrupt later output', () => {
  const s = su.makeEma(0.5); s(10);
  for (const bad of [NaN, Infinity, null, undefined, '20']) assert.throws(() => s(bad), RangeError);
  assert.equal(s(20), 15);
});

test('makeEma: alpha must be in (0, 1]', () => {
  for (const bad of [0, -0.1, 1.1, 5, NaN, null]) assert.throws(() => su.makeEma(bad), RangeError);
  assert.doesNotThrow(() => su.makeEma(1));
});

// ── Plus Codes ────────────────────────────────────────────────────────────────

const OLC = '23456789CFGHJMPQRVWX';
/** Integer-only oracle: i, j count 0.05° cells from the south-west corner. */
const tile = (i, j) => {
  i = Math.min(i, 3599); j %= 7200;
  return [400, 20, 1].map((s) => OLC[Math.floor(i / s) % 20] + OLC[Math.floor(j / s) % 20]).join('') + '.json';
};

test('encodePlus6 is right on every cell edge, including lat 90 and lon 180', () => {
  for (let i = 0; i <= 3600; i++) assert.equal(su.encodePlus6((i - 1800) / 20, 0.02), tile(i, 3600));
  for (let j = 0; j <= 7200; j++) assert.equal(su.encodePlus6(0.02, (j - 3600) / 20), tile(1800, j));
  assert.equal(su.encodePlus6(39.48564, -105.05), '85FPFX.json');
  assert.equal(su.encodePlus6(0, 180), su.encodePlus6(0, -180));
});

test("encodePlusCode matches Google's test vectors", () => {
  const rows = csv('encoding.csv');
  assert.ok(rows.length > 250);
  for (const [lat, lon, , , length, expected] of rows) {
    // The vectors also cover clipping and wrapping, which this library leaves to the caller.
    const la = Math.max(-90, Math.min(90, Number(lat)));
    assert.equal(su.encodePlusCode(la, su.normalizeLon(Number(lon)), Number(length)), expected, `${lat},${lon} @${length}`);
  }
});

test("decodePlusCode matches Google's test vectors, and re-encodes", () => {
  const rows = csv('decoding.csv');
  assert.ok(rows.length > 250);
  for (const [code, length, latLo, lonLo, latHi, lonHi] of rows) {
    const c = su.decodePlusCode(code);
    assert.equal(c.length, Number(length), code);
    near(c.latLo, Number(latLo), 1e-10, code); near(c.lonLo, Number(lonLo), 1e-10, code);
    near(c.latHi, Number(latHi), 1e-10, code); near(c.lonHi, Number(lonHi), 1e-10, code);
    const canonical = code.slice(0, 16); // digits past the 15th carry no meaning
    assert.equal(su.encodePlusCode(c.lat, c.lon, c.length), canonical);
    assert.equal(su.encodePlusCode(c.latLo, c.lonLo, c.length), canonical);
  }
});

test('decodePlusCode rejects short, malformed and impossible codes', () => {
  for (const bad of ['', '+', '849VQH', 'QHFJ+X5', '849VQHFJ', '849VQHFJ+X', '849VQHFJ++X5', '849VQH0J+',
    '849VQH00+22', '00000000+', '849V0H00+', '84900000+', '849AQHFJ+X5', 'F2222222+22', '2W222222+22', null, 5]) {
    assert.throws(() => su.decodePlusCode(bad), RangeError, String(bad));
  }
  assert.deepEqual(su.decodePlusCode('849vqhfj+x5'), su.decodePlusCode('849VQHFJ+X5'));
});

test('encodePlusCode rejects lengths that are not Plus Code lengths', () => {
  for (const bad of [0, 1, 3, 5, 7, 9, 6.5, 16.5, NaN, Infinity, '10']) assert.throws(() => su.encodePlusCode(0, 0, bad), RangeError);
});

// ── Validation ────────────────────────────────────────────────────────────────

test('every numeric argument is validated', () => {
  const o = { x: A, y: 0, z: 0 }, enu = { east: 1, north: 1, up: 1 };
  const calls = {
    wgs84ToEcef: [0, 0, 0], ecefToWgs84: [A, 0, 0], ecefToEnu: [0, 0, o, o], enuToEcef: [0, 0, o, enu],
    getAzimuth: [enu], getDistance: [enu], getHorizontalDistance: [enu], offsetCoord: [0, 0, 0, 1, 1],
    geodesicInverse: [0, 0, 1, 1], geodesicDirect: [0, 0, 0, 1], headingDelta: [0, 1],
    normalizeBearing: [0], normalizeLon: [0], encodePlus6: [0, 0], encodePlusCode: [0, 0],
  };
  for (const [name, args] of Object.entries(calls)) {
    assert.doesNotThrow(() => su[name](...args), name);
    args.forEach((arg, i) => {
      const bads = typeof arg === 'number' ? [NaN, Infinity, null, '5']
        : Object.keys(arg).filter((k) => !(name !== 'getDistance' && name.startsWith('get') && k === 'up'))
          .map((k) => ({ ...arg, [k]: NaN }));
      for (const bad of bads) {
        assert.throws(() => su[name](...args.with?.(i, bad) ?? args.map((v, j) => (j === i ? bad : v))), RangeError, `${name} arg ${i}`);
      }
    });
  }
  for (const [lat, lon] of [[91, 0], [-91, 0], [0, 181], [0, -181]]) {
    for (const f of [su.wgs84ToEcef, su.encodePlus6]) assert.throws(() => f(lat, lon, 0), RangeError);
    assert.throws(() => su.ecefToEnu(lat, lon, o, o), RangeError);
    assert.throws(() => su.geodesicInverse(0, 0, lat, lon), RangeError);
  }
  assert.throws(() => su.wgs84ToEcef(0, 0), RangeError);
  assert.throws(() => su.geodesicDirect(0, 0, 0, -1), RangeError);
});

// ── Documentation ─────────────────────────────────────────────────────────────

test('numbers shown in the README are what the code returns', () => {
  const readme = read('../README.md');
  const SF = [37.7749, -122.4194], POI = [37.7751, -122.4180];
  const enu = enuBetween(...SF, 0, ...POI, 0);
  const ema = su.makeEma(0.2); ema(350);
  const g = su.geodesicInverse(...SF, 40.7128, -74.0060);
  const cell = su.decodePlusCode('849VQH00+');
  const shown = [
    `${su.getAzimuth(enu).toFixed(1)}°`, `${su.getHorizontalDistance(enu).toFixed(1)} m`,
    `→ ${ema(5)}`, `"${su.encodePlus6(...SF)}"`, `"${su.encodePlusCode(...SF)}"`, `"${su.encodePlusCode(...SF, 6)}"`,
    `${(g.distance / 1000).toFixed(1)} km`, `${g.initialBearing.toFixed(1)}°`,
    `latLo: ${cell.latLo}, lonLo: ${cell.lonLo}, latHi: ${cell.latHi}, lonHi: ${cell.lonHi}`,
  ];
  for (const s of shown) assert.ok(readme.includes(s), `README should show ${s}`);
});
