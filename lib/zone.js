import { TzError } from './errors.js'
import { LruCache } from './lru.js'
import { fieldsToMs } from './calendar.js'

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
