import { TzError } from './errors.js'
import { daysInMonth, fieldsToMs } from './calendar.js'

const DATE_TIME = /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?([Zz]|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?((?:\[[^\]]*\])*)$/
const OFFSET = /^([+-])(\d{2})(?::?(\d{2}))?(?::?(\d{2}))?$/

function invalid (str, why) {
  return new TzError(`Invalid IXDTF string ${JSON.stringify(str)}: ${why}`, 'ERR_INVALID_IXDTF')
}

/**
 * Parses a numeric UTC offset (`+01:00`, `-0930`, `+05`) into seconds.
 */
export function parseOffset (str) {
  const m = OFFSET.exec(str)
  if (m === null) return null
  const [, sign, hh, mm = '0', ss = '0'] = m
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) return null
  return (sign === '-' ? -1 : 1) * (Number(hh) * 3600 + Number(mm) * 60 + Number(ss))
}

/**
 * Tokenizes the RFC 3339 date-time core into validated wall-clock fields.
 */
function parseCore (str) {
  const m = DATE_TIME.exec(str)
  if (m === null) throw invalid(str, 'does not match RFC 3339 / RFC 9557 grammar')
  const [, y, mo, d, h, mi, s, frac, off, suffix] = m
  if (y === '-000000') throw invalid(str, 'negative zero year')
  if (off !== undefined && h === undefined) throw invalid(str, 'offset without time')
  const fields = {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: Number(h ?? 0),
    minute: Number(mi ?? 0),
    second: Math.min(Number(s ?? 0), 59), // clamp leap second 60 -> 59
    millisecond: frac === undefined ? 0 : Number(frac.slice(0, 3).padEnd(3, '0'))
  }
  if (fields.month < 1 || fields.month > 12) throw invalid(str, 'month out of range')
  if (fields.day < 1 || fields.day > daysInMonth(fields.year, fields.month)) throw invalid(str, 'day out of range')
  if (fields.hour > 23 || fields.minute > 59 || Number(s ?? 0) > 60) throw invalid(str, 'time out of range')
  const utc = off === 'Z' || off === 'z'
  const offsetSeconds = off === undefined ? null : utc ? 0 : parseOffset(off)
  if (offsetSeconds === null && off !== undefined) throw invalid(str, 'offset out of range')
  return { fields, offsetSeconds, utc, suffix }
}

/**
 * Parses an RFC 9557 / RFC 3339 timestamp into wall-clock fields plus `epochMs`.
 */
export function parseIxdtf (str, opts = {}) {
  if (typeof str !== 'string') throw invalid(str, 'expected a string')
  const { fields, offsetSeconds, utc } = parseCore(str)
  const epochMs = fieldsToMs(fields) - (offsetSeconds ?? 0) * 1000
  return { ...fields, offsetSeconds, utc, epochMs }
}
