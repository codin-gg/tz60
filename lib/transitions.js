import { getOffsetSeconds } from './zone.js'

const STEP_MS = 7 * 86_400_000

/**
 * First whole second in (lo, hi] whose offset differs from the offset at `lo`
 * (assumes at most one transition inside the bracket).
 */
function bisect (lo, hi, timeZone) {
  const offLo = getOffsetSeconds(lo, timeZone)
  while (hi - lo > 1000) {
    const mid = lo + Math.floor((hi - lo) / 2000) * 1000
    if (getOffsetSeconds(mid, timeZone) === offLo) lo = mid
    else hi = mid
  }
  return hi
}

/**
 * First instant in (fromMs, toMs] where the UTC offset changes, or null.
 * Probes in weekly strides, then bisects to one-second precision.
 */
export function nextTransition (fromMs, toMs, timeZone) {
  const off = getOffsetSeconds(fromMs, timeZone)
  for (let lo = fromMs; lo < toMs;) {
    const hi = Math.min(lo + STEP_MS, toMs)
    if (getOffsetSeconds(hi, timeZone) !== off) return bisect(lo, hi, timeZone)
    lo = hi
  }
  return null
}

/**
 * Start of the constant-offset segment containing `fromMs`, if it begins in
 * (toMs, fromMs]; otherwise null. The returned instant observes the new offset.
 */
export function prevTransition (fromMs, toMs, timeZone) {
  const off = getOffsetSeconds(fromMs, timeZone)
  for (let hi = fromMs; hi > toMs;) {
    const lo = Math.max(hi - STEP_MS, toMs)
    if (getOffsetSeconds(lo, timeZone) !== off) return bisect(lo, hi, timeZone)
    hi = lo
  }
  return null
}
