import { TzError } from './errors.js'
import { LruCache } from './lru.js'
import { fieldsToMs, msToFields } from './calendar.js'

const PROBE_MS = 36 * 3_600_000
const DISAMBIGUATIONS = new Set(['compatible', 'earlier', 'later', 'reject'])

const formatters = new LruCache(256)

/**
 * Returns the cached `Intl.DateTimeFormat` for `timeZone`, creating it once.
 * `hourCycle: 'h23'` keeps midnight from being rendered as hour `24`.
 */
export function getFormatter (timeZone) {
  let formatter = formatters.get(timeZone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      era: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

export function isValidTimeZone (timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') return false
  try {
    getFormatter(timeZone)
    return true
  } catch {
    return false
  }
}

export function assertTimeZone (timeZone) {
  if (!isValidTimeZone(timeZone)) {
    throw new TzError(`Invalid IANA time zone: ${String(timeZone)}`, 'ERR_INVALID_TIMEZONE')
  }
  return timeZone
}

function formatter (timeZone) {
  try {
    return getFormatter(timeZone)
  } catch {
    return getFormatter(assertTimeZone(timeZone))
  }
}

/**
 * Exact instant -> wall-clock fields in `timeZone`.
 */
export function epochMsToZoned (epochMs, timeZone) {
  if (!Number.isFinite(epochMs)) throw new TypeError(`Invalid epoch milliseconds: ${epochMs}`)
  const out = { year: 0, month: 0, day: 0, hour: 0, minute: 0, second: 0, millisecond: ((epochMs % 1000) + 1000) % 1000 }
  let bc = false
  for (const { type, value } of formatter(timeZone).formatToParts(epochMs)) {
    switch (type) {
      case 'era': bc = value === 'BC' || value === 'B'; break
      case 'year': out.year = Number(value); break
      case 'month': out.month = Number(value); break
      case 'day': out.day = Number(value); break
      case 'hour': out.hour = Number(value) % 24; break // guard 'h24' style 24 -> 0
      case 'minute': out.minute = Number(value); break
      case 'second': out.second = Number(value); break
    }
  }
  if (bc) out.year = 1 - out.year
  return out
}

/**
 * UTC offset (in seconds, east positive) observed in `timeZone` at `epochMs`.
 */
export function getOffsetSeconds (epochMs, timeZone) {
  return Math.round((fieldsToMs(epochMsToZoned(epochMs, timeZone)) - epochMs) / 1000)
}

function sameWall (a, b) {
  return a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour &&
    a.minute === b.minute && a.second === b.second && a.millisecond === b.millisecond
}

function toGuess (fields) {
  if (fields === null || typeof fields !== 'object' || !Number.isInteger(fields.year)) {
    throw new TypeError('Wall-clock fields require at least an integer `year`')
  }
  const guess = fieldsToMs(fields)
  if (!Number.isFinite(guess)) throw new TypeError('Wall-clock fields must be finite numbers')
  return guess
}

/**
 * Probes offsets 36h before/after the naive UTC guess plus a fixed-point
 * refinement, keeping every candidate whose wall clock round-trips exactly.
 */
function probe (fields, timeZone) {
  const guess = toGuess(fields)
  const wall = msToFields(guess)
  const before = getOffsetSeconds(guess - PROBE_MS, timeZone)
  const after = getOffsetSeconds(guess + PROBE_MS, timeZone)
  const t1 = guess - getOffsetSeconds(guess, timeZone) * 1000
  const t2 = guess - getOffsetSeconds(t1, timeZone) * 1000
  const found = []
  for (const offset of new Set([before, after, (guess - t1) / 1000, (guess - t2) / 1000])) {
    const candidate = guess - offset * 1000
    if (!found.includes(candidate) && sameWall(epochMsToZoned(candidate, timeZone), wall)) found.push(candidate)
  }
  return { guess, before, after, found: found.sort((a, b) => a - b) }
}

/**
 * Every exact instant whose wall clock in `timeZone` equals `fields`:
 * one (unambiguous), two (DST fold) or none (DST gap).
 */
export function getPossibleEpochMs (fields, timeZone) {
  return probe(fields, timeZone).found
}

/**
 * Wall-clock fields in `timeZone` -> exact instant, resolving DST folds and
 * gaps per `disambiguation` ('compatible' | 'earlier' | 'later' | 'reject').
 */
export function zonedToEpochMs (fields, timeZone, { disambiguation = 'compatible' } = {}) {
  if (!DISAMBIGUATIONS.has(disambiguation)) throw new RangeError(`Invalid disambiguation: ${disambiguation}`)
  const { guess, before, after, found } = probe(fields, timeZone)
  if (found.length === 1) return found[0]
  if (found.length === 2) {
    if (disambiguation === 'reject') {
      throw new TzError(`Ambiguous wall-clock time in ${timeZone} (DST fold)`, 'ERR_AMBIGUOUS_TIME')
    }
    return disambiguation === 'later' ? found[1] : found[0]
  }
  if (disambiguation === 'reject') {
    throw new TzError(`Nonexistent wall-clock time in ${timeZone} (DST gap)`, 'ERR_NONEXISTENT_TIME')
  }
  // Gap of (after - before) seconds, e.g. 3600 in Europe/Malta, 1800 in Australia/Lord_Howe.
  // 'compatible'/'later' read the wall time with the pre-gap offset (lands at wall + gap),
  // 'earlier' reads it with the post-gap offset (lands at wall - gap).
  return disambiguation === 'earlier' ? guess - after * 1000 : guess - before * 1000
}
