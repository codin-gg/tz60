import { TzError } from './errors.js'
import { daysInMonth, fieldsToMs } from './calendar.js'
import { assertTimeZone, epochMsToZoned, getOffsetSeconds, getPossibleEpochMs, zonedToEpochMs } from './zone.js'

const DATE_TIME = /^([+-]\d{6}|\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?([Zz]|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?((?:\[[^\]]*\])*)$/
const OFFSET = /^([+-])(\d{2})(?::?(\d{2}))?(?::?(\d{2}))?$/
const ANNOTATION = /\[(!?)([^\]]*)\]/g
const TAG_KEY = /^[a-z_][a-z0-9_-]*$/
const TAG_VALUE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/
const OFFSET_OPTIONS = new Set(['prefer', 'use', 'ignore', 'reject'])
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
    second: Number(s ?? 0),
    millisecond: frac === undefined ? 0 : Number(frac.slice(0, 3).padEnd(3, '0'))
  }
  if (fields.month < 1 || fields.month > 12) throw invalid(str, 'month out of range')
  if (fields.day < 1 || fields.day > daysInMonth(fields.year, fields.month)) throw invalid(str, 'day out of range')
  // POSIX/IANA time has no leap seconds, so :60 is rejected rather than silently clamped
  if (fields.hour > 23 || fields.minute > 59 || fields.second > 59) throw invalid(str, 'time out of range')
  // RFC 9557 §2: `-00:00` now means the same as `Z` (UTC known, local offset unknown)
  const utc = off === 'Z' || off === 'z' || off === '-00:00' || off === '-0000' || off === '-00'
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
 * Resolves the exact instant honoring `offset`:
 * - 'use': trust the numeric offset, ignore the zone
 * - 'ignore': trust the zone, ignore the numeric offset
 * - 'prefer': use the offset if valid for the zone, else fall back to the zone
 * - 'reject': throw ERR_OFFSET_MISMATCH unless the offset is valid for the zone
 */
function resolveEpochMs (fields, offsetSeconds, utc, tz, str, opts) {
  const { offset = 'reject', disambiguation = 'compatible' } = opts
  if (!OFFSET_OPTIONS.has(offset)) throw new RangeError(`Invalid offset option: ${offset}`)
  const exact = fieldsToMs(fields) - (offsetSeconds ?? 0) * 1000
  if (tz === null || utc || (offsetSeconds !== null && offset === 'use')) return exact
  if (offsetSeconds === null || offset === 'ignore') return zonedToEpochMs(fields, tz, { disambiguation })
  if (getPossibleEpochMs(fields, tz).includes(exact)) return exact
  if (offset === 'prefer') return zonedToEpochMs(fields, tz, { disambiguation })
  throw new TzError(`Offset in ${JSON.stringify(str)} is not valid for ${tz}`, 'ERR_OFFSET_MISMATCH')
}

/**
 * Parses an RFC 9557 / RFC 3339 timestamp into wall-clock fields plus `epochMs`.
 * Options: `offset` ('prefer' | 'use' | 'ignore' | 'reject', default 'reject'),
 * `disambiguation` (default 'compatible'), `timeZone` fallback for floating times.
 * With a zone, the returned wall fields and `offsetSeconds` describe `epochMs`
 * in that zone (`Z[Europe/Malta]` reads back as Malta wall-clock time).
 */
export function parseIxdtf (str, opts = {}) {
  if (typeof str !== 'string') throw invalid(str, 'expected a string')
  const core = parseCore(str)
  const { timeZone, critical, tags } = parseAnnotations(core.suffix, str)
  // a fallback `opts.timeZone` only interprets floating times, never overrides an explicit offset
  const fallback = core.offsetSeconds === null && opts.timeZone !== undefined ? assertTimeZone(opts.timeZone) : null
  const tz = timeZone ?? fallback
  const epochMs = resolveEpochMs(core.fields, core.offsetSeconds, core.utc, tz, str, opts)
  const fields = tz === null ? core.fields : epochMsToZoned(epochMs, tz)
  const offsetSeconds = tz === null ? core.offsetSeconds : getOffsetSeconds(epochMs, tz)
  return { ...fields, offsetSeconds, utc: core.utc, timeZone, critical, calendar: tags['u-ca'] ?? 'iso8601', tags, epochMs }
}

const pad = (n, width = 2) => String(n).padStart(width, '0')

function formatYear (year) {
  if (year >= 0 && year <= 9999) return pad(year, 4)
  return (year < 0 ? '-' : '+') + pad(Math.abs(year), 6)
}

/**
 * Formats a UTC offset in seconds as `±HH:MM` (or `±HH:MM:SS` for LMT offsets).
 */
export function formatOffset (offsetSeconds) {
  const abs = Math.abs(offsetSeconds)
  const base = `${offsetSeconds < 0 ? '-' : '+'}${pad(Math.floor(abs / 3600))}:${pad(Math.floor(abs / 60) % 60)}`
  return abs % 60 === 0 ? base : `${base}:${pad(abs % 60)}`
}

/**
 * Formats an instant as RFC 9557 `YYYY-MM-DDTHH:MM:SS.sss±HH:MM[Zone]`.
 * Options: `timeZoneName` ('auto' | 'critical' | 'never'),
 * `fractionalSecondDigits` (0..3), `calendarName` ('never' | 'always' | 'critical').
 */
export function formatIxdtf (epochMs, timeZone = 'UTC', opts = {}) {
  const { timeZoneName = 'auto', fractionalSecondDigits = 3, calendarName = 'never' } = opts
  const z = epochMsToZoned(epochMs, timeZone)
  const offset = getOffsetSeconds(epochMs, timeZone)
  const digits = Math.max(0, Math.min(3, fractionalSecondDigits))
  const frac = digits === 0 ? '' : '.' + pad(z.millisecond, 3).slice(0, digits)
  let out = `${formatYear(z.year)}-${pad(z.month)}-${pad(z.day)}T${pad(z.hour)}:${pad(z.minute)}:${pad(z.second)}${frac}${formatOffset(offset)}`
  if (timeZoneName !== 'never') out += `[${timeZoneName === 'critical' ? '!' : ''}${timeZone}]`
  if (calendarName !== 'never') out += `[${calendarName === 'critical' ? '!' : ''}u-ca=iso8601]`
  return out
}
