# Changelog

## 1.1.0

No export, signature or output format was removed or renamed. Some results
change, because the old ones were wrong. Invalid input that used to return
`NaN` or nonsense now throws `RangeError`.

**New exports**
- `ecefToWgs84`, `enuToEcef`: inverses of the existing conversions.
- `geodesicInverse`, `geodesicDirect`: distance, bearing and destination on the
  ellipsoid, at any range.
- `encodePlusCode`, `decodePlusCode`: full Plus Codes, checked against Google's
  test vectors.
- `normalizeBearing`, `normalizeLon`.
- TypeScript declarations.

**Changed results**
- `encodePlus6`: coordinates exactly on a 0.05° cell edge could be put in the
  neighbouring cell to the south or west, because `0.15 / 0.05` is
  `2.9999999999999996`. About 30% of edges were affected. Points inside a cell
  are unaffected. If you store these keys, recompute any for coordinates that
  are multiples of 0.05°.
- `encodePlus6`: longitude 180 now gives the same key as −180, and latitude 90
  the northernmost cell. Both used to give keys that are not real cells.
- `offsetCoord`: now follows a geodesic. The old version treated the ellipsoid
  as flat, and for a diagonal move at 45° latitude was out by 0.18 m at 1 km,
  18 m at 10 km and 1.8 km at 100 km. It also now works across the antimeridian
  and poles, measures metres at the given altitude, and returns `lon` in
  [−180, 180).
- `headingDelta`: accepts any finite angle, where inputs outside [0, 360) could
  give results outside ±180. An about-turn has always returned −180; the
  documented range is now [−180, 180) to match.
- `makeEma`: normalizes readings to [0, 360).

**New errors**
- Every function now rejects numbers that are missing, not finite, or not of
  type number. `wgs84ToEcef` without `alt` used to return `NaN`.
- `makeEma`: `alpha` outside (0, 1] throws. A `NaN` reading throws and leaves the
  smoother usable; it used to make every later output `NaN`.

**Deprecated**
- `emaSmooth`: its state is shared by everything that imports it. Use
  `makeEma()`. It will stay for all of 1.x.

**Packaging and documentation**
- Requires Node 18 or later, the oldest version tested. CI now runs.
- The README's example bearing, distance, tile key and smoothing result were
  wrong. Its example values are now covered by a test.
- `getHorizontalDistance` is documented as a tangent-plane distance.
- WGS-84 constants are derived from `a` and `1/f`. The effect is below 0.1 µm.
- LICENSE: corrected the upstream copyright year to 2019.

## 1.0.0

Initial library release. Refactored from LocationHelper.java.

**Breaking changes**
- `emaSmooth` is now an exported singleton instance of `makeEma(0.1)` rather than
  a standalone function referencing a module-level variable. Callers using it as
  `emaSmooth(value)` are unaffected.

**New exports**
- `makeEma(alpha?)` — factory for independent, testable EMA smoother instances.
  Use when you have more than one sensor stream, or in tests.
- `getHorizontalDistance(enu)` — companion to `getDistance` that ignores the `up`
  component. Prefer this for ground-navigation and heading-error calculations.

**Bug fixes**
- `encodePlus6`: added `Math.round(n * 1e8) / 1e8` guards before each OLC digit
  extraction to prevent floating-point drift producing an out-of-bounds index
  into `OLC_ALPHA` at the 0.05° precision tier.
- `encodePlus6`: added `_assertLatLon` guard — invalid coordinates now throw
  `RangeError` instead of silently encoding nonsense.
- `wgs84ToEcef`: added `_assertLatLon` guard — `NaN` or out-of-range inputs now
  throw `RangeError` instead of silently propagating `NaN` downstream.
- `offsetCoord`: replaced flat-earth constant (111 320 m/°) with proper WGS-84
  meridional and normal radii of curvature. *(Corrected in 1.1.0: the constant
  was out by about 67 m per 10 km at the equator and 33 m near the poles, not
  ">1 m per 10 km at high latitudes".)*

**Documentation**
- `headingDelta`: JSDoc now explicitly states the sign convention
  (negative = turn left, positive = turn right) and the return range [−180, +180].
- `ecefToEnu`: JSDoc explains why raw `lat`/`lon` is required alongside the ECEF
  struct (needed to construct the rotation matrix).
- All internal helpers renamed with `_` prefix to clarify they are not part of
  the public API.
- `toRad` / `toDeg` renamed to `_toRad` / `_toDeg` — no longer shadowable in
  concatenated-script environments.

**No action needed**
- `OLC_ALPHA[i]` bracket notation retained — universally supported in ES5+.
- `ecefToEnu` parameter order unchanged — the API is ergonomic for its use case;
  JSDoc added instead.
- `getDistance` unchanged — 3-D distance is correct and useful for drone/altitude
  use cases. Use the new `getHorizontalDistance` for flat-surface navigation.
