# Changelog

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
  meridional and normal radii of curvature. Eliminates errors of >1 m per 10 km
  at high latitudes.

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
