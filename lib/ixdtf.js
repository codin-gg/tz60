import { TzError } from './errors.js'
import { daysInMonth, fieldsToMs } from './calendar.js'
import { assertTimeZone, zonedToEpochMs } from './zone.js'

const DATE_TIME = /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?([Zz]|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?((?:\[[^\]]*\])*)$/
const OFFSET = /^([+-])(\d{2})(?::?(\d{2}))?(?::?(\d{2}))?$/
const ANNOTATION = /\[(!?)([^\]]*)\]/g
const TAG_KEY = /^[a-z_][a-z0-9_-]*$/
const TAG_VALUE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/
// Extensions tz60 understands; any other `[!key=value]` must be rejected (RFC 9557 §3.3)
const KNOWN_TAGS = { 'u-ca': new Set(['iso8601', 'gregory']) }

function isKnownTag (key, value) {
  return Object.hasOwn(KNOWN_TAGS, key) && KNOWN_TAGS[key].has(value.toLowerCase())
}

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
 * Parses RFC 9557 suffix annotations: one leading `[TimeZone]` (optionally
 * critical `[!TimeZone]`) followed by `[key=value]` / `[!key=value]` tags.
 */
function parseAnnotations (suffix, str) {
  const tags = Object.create(null)
  let timeZone = null
  let critical = false
  let index = 0
  for (const [, bang, body] of suffix.matchAll(ANNOTATION)) {
    const eq = body.indexOf('=')
    if (eq === -1) {
      if (index !== 0) throw invalid(str, 'time zone annotation must come first')
      timeZone = assertTimeZone(body)
      critical = bang === '!'
    } else {
      const key = body.slice(0, eq)
      const value = body.slice(eq + 1)
      if (!TAG_KEY.test(key) || !TAG_VALUE.test(value)) throw invalid(str, `malformed annotation [${body}]`)
      if (bang === '!' && !isKnownTag(key, value)) {
        throw new TzError(`Unsupported critical extension [!${body}] in ${JSON.stringify(str)}`, 'ERR_CRITICAL_EXTENSION')
      }
      if (!(key in tags)) tags[key] = value
    }
    index++
  }
  return { timeZone, critical, tags }
}

/**
 * Parses an RFC 9557 / RFC 3339 timestamp into wall-clock fields plus `epochMs`.
 */
export function parseIxdtf (str, opts = {}) {
  if (typeof str !== 'string') throw invalid(str, 'expected a string')
  const { fields, offsetSeconds, utc, suffix } = parseCore(str)
  const { timeZone, critical, tags } = parseAnnotations(suffix, str)
  const tz = timeZone ?? opts.timeZone ?? null
  const epochMs = offsetSeconds !== null || tz === null
    ? fieldsToMs(fields) - (offsetSeconds ?? 0) * 1000
    : zonedToEpochMs(fields, tz, { disambiguation: opts.disambiguation ?? 'compatible' })
  return { ...fields, offsetSeconds, utc, timeZone, critical, calendar: tags['u-ca'] ?? 'iso8601', tags, epochMs }
}
