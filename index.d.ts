export interface EcefCoord { x: number; y: number; z: number; }

export interface EnuCoord { east: number; north: number; up: number; }

export interface LatLonAlt { lat: number; lon: number; alt: number; }

export interface GeodesicInverseResult {
  /** Metres along the ellipsoid. */
  distance: number;
  /** Bearing at the first point, degrees [0, 360). */
  initialBearing: number;
  /** Bearing on arrival at the second point, degrees [0, 360). */
  finalBearing: number;
}

export interface GeodesicDirectResult {
  lat: number;
  /** Degrees [−180, 180). */
  lon: number;
  /** Bearing on arrival, degrees [0, 360). */
  finalBearing: number;
}

export interface PlusCodeCell {
  latLo: number; lonLo: number;
  latHi: number; lonHi: number;
  /** Cell centre. */
  lat: number; lon: number;
  /** Number of significant digits, 2–15. */
  length: number;
}

/** Full Plus Code digit counts. */
export type PlusCodeLength = 2 | 4 | 6 | 8 | 10 | 11 | 12 | 13 | 14 | 15;

/** Stateful: call it with each successive compass reading. */
export type EmaSmootherFn = (newVal: number) => number;

// All functions throw RangeError for non-finite or out-of-range input.

/** WGS-84 geodetic → ECEF. `alt` is metres above the ellipsoid, not sea level. */
export function wgs84ToEcef(lat: number, lon: number, alt: number): EcefCoord;

/** ECEF → WGS-84 geodetic. Throws within 43 km of Earth's centre. */
export function ecefToWgs84(x: number, y: number, z: number): LatLonAlt;

/** ECEF vector from user to POI, in the user's East-North-Up frame. */
export function ecefToEnu(
  userLat: number, userLon: number, ecefUser: EcefCoord, ecefPoi: EcefCoord,
): EnuCoord;

/** ECEF position at an ENU vector from the user. Inverse of ecefToEnu. */
export function enuToEcef(
  userLat: number, userLon: number, ecefUser: EcefCoord, enu: EnuCoord,
): EcefCoord;

/** Azimuth from observer to POI, degrees [0, 360). */
export function getAzimuth(enu: Pick<EnuCoord, 'east' | 'north'>): number;

/** Straight-line 3-D distance in metres, including height. */
export function getDistance(enu: EnuCoord): number;

/** Tangent-plane distance in metres. For long ranges use geodesicInverse. */
export function getHorizontalDistance(enu: Pick<EnuCoord, 'east' | 'north'>): number;

/** Ground distance and bearings. Throws for some nearly antipodal pairs. */
export function geodesicInverse(
  lat1: number, lon1: number, lat2: number, lon2: number,
): GeodesicInverseResult;

/** Destination after travelling `distance` metres (≥ 0) from a starting bearing. */
export function geodesicDirect(
  lat: number, lon: number, bearing: number, distance: number,
): GeodesicDirectResult;

/** Move by metres north and east, along one geodesic, at constant altitude. */
export function offsetCoord(
  lat: number, lon: number, alt: number, metersN: number, metersE: number,
): LatLonAlt;

/** Wrap any finite angle to [0, 360). */
export function normalizeBearing(deg: number): number;

/** Wrap any finite angle to [−180, 180). */
export function normalizeLon(deg: number): number;

/** Shortest turn from `a` to `b`, degrees [−180, 180): negative = left, positive = right. */
export function headingDelta(a: number, b: number): number;

/** Independent compass smoother with wrap-around. `alpha` in (0, 1], default 0.1. */
export function makeEma(alpha?: number): EmaSmootherFn;

/** @deprecated State is shared by every importer. Use makeEma(). */
export const emaSmooth: EmaSmootherFn;

/** Encode a full Plus Code, e.g. "849VQHFJ+X6". Default length 10. */
export function encodePlusCode(lat: number, lon: number, length?: PlusCodeLength): string;

/** Decode a full Plus Code to its cell. Throws for short or invalid codes. */
export function decodePlusCode(code: string): PlusCodeCell;

/** 6-digit Plus Code zone key plus ".json", e.g. "849VQH.json". */
export function encodePlus6(lat: number, lon: number): string;
