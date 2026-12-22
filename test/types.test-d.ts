// Compiled by CI, never run: checks index.d.ts from a consumer's point of view.
import * as su from 'spatial-utils';

const ecef: su.EcefCoord = su.wgs84ToEcef(0, 0, 0);
const geo: su.LatLonAlt = su.ecefToWgs84(ecef.x, ecef.y, ecef.z);
const enu: su.EnuCoord = su.ecefToEnu(0, 0, ecef, su.enuToEcef(0, 0, ecef, { east: 1, north: 1, up: 1 }));
const numbers: number[] = [
  geo.lat, su.getAzimuth({ east: 1, north: 1 }), su.getHorizontalDistance(enu), su.getDistance(enu),
  su.geodesicInverse(0, 0, 1, 1).distance, su.geodesicDirect(0, 0, 90, 1).finalBearing,
  su.offsetCoord(0, 0, 0, 1, 1).lon, su.headingDelta(0, 1), su.normalizeBearing(1), su.normalizeLon(1),
  su.makeEma()(1), su.makeEma(0.5)(1), su.emaSmooth(1), su.decodePlusCode('849VQH00+').latLo,
];
const strings: string[] = [su.encodePlus6(0, 0), su.encodePlusCode(0, 0), su.encodePlusCode(0, 0, 11)];

// @ts-expect-error alt is required
su.wgs84ToEcef(0, 0);
// @ts-expect-error getDistance needs the up component
su.getDistance({ east: 1, north: 1 });
// @ts-expect-error 7 is not a Plus Code length
su.encodePlusCode(0, 0, 7);

export { numbers, strings };
