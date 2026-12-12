import { TzError } from './errors.js'
import { LruCache } from './lru.js'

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
