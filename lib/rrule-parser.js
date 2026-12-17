import { TzError } from './errors.js'
import { parseIxdtf } from './ixdtf.js'
import { zonedToEpochMs } from './zone.js'

export const FREQUENCIES = ['SECONDLY', 'MINUTELY', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
export const WEEKDAYS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }

const BYDAY = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/
const BASIC_UNTIL = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/

function invalid (str, why) {
  return new TzError(`Invalid RRULE ${JSON.stringify(str)}: ${why}`, 'ERR_INVALID_RRULE')
}

function intList (value, min, max, str, key, allowNegative = false) {
  return value.split(',').map((tok) => {
    const n = /^[+-]?\d+$/.test(tok) ? Number(tok) : NaN
    const abs = Math.abs(n)
    if (!(abs >= min && abs <= max) || (n < 0 && !allowNegative)) throw invalid(str, `${key} value ${tok} out of range`)
    return n
  })
}

function positiveInt (value, str, key) {
  if (!/^\d+$/.test(value) || Number(value) < 1) throw invalid(str, `${key} must be a positive integer`)
  return Number(value)
}

/**
 * UNTIL in RFC 5545 basic form (`20261231T235959Z`, floating local time or
 * date-only = inclusive end of that local day) or RFC 9557 extended form.
 */
function parseUntil (value, timeZone, str) {
  const m = BASIC_UNTIL.exec(value)
  try {
    if (m === null) return parseIxdtf(value, { timeZone }).epochMs
    const [, y, mo, d, h, mi, s, z] = m
    const wall = { year: +y, month: +mo, day: +d, hour: +(h ?? 23), minute: +(mi ?? 59), second: +(s ?? 59), millisecond: h === undefined ? 999 : 0 }
    if (z === 'Z') return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second)
    return zonedToEpochMs(wall, timeZone, { disambiguation: 'compatible' })
  } catch {
    throw invalid(str, `bad UNTIL ${value}`)
  }
}

/**
 * Parses an RFC 5545 RRULE value (`FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4`).
 */
export function parseRRule (str, { timeZone = 'UTC' } = {}) {
  if (typeof str !== 'string') throw invalid(str, 'expected a string')
  const rule = {
    freq: null,
    interval: 1,
    count: null,
    until: null,
    byDay: null,
    byMonth: null,
    byMonthDay: null,
    byHour: null,
    byMinute: null,
    bySecond: null,
    wkst: WEEKDAYS.MO
  }
  const seen = new Set()
  for (const part of str.replace(/^RRULE:/i, '').split(';')) {
    if (part === '') continue
    const [rawKey, value = '', extra] = part.split('=')
    const key = rawKey.toUpperCase()
    if (extra !== undefined || value === '') throw invalid(str, `malformed part ${part}`)
    if (seen.has(key)) throw invalid(str, `duplicate ${key}`)
    seen.add(key)
    const upper = value.toUpperCase()
    switch (key) {
      case 'FREQ':
        if (!FREQUENCIES.includes(upper)) throw invalid(str, `unknown FREQ ${value}`)
        rule.freq = upper
        break
      case 'INTERVAL': rule.interval = positiveInt(value, str, key); break
      case 'COUNT': rule.count = positiveInt(value, str, key); break
      case 'UNTIL': rule.until = parseUntil(value, timeZone, str); break
      case 'BYMONTH': rule.byMonth = intList(value, 1, 12, str, key); break
      case 'BYMONTHDAY': rule.byMonthDay = intList(value, 1, 31, str, key, true); break
      case 'BYHOUR': rule.byHour = intList(value, 0, 23, str, key); break
      case 'BYMINUTE': rule.byMinute = intList(value, 0, 59, str, key); break
      case 'BYSECOND': rule.bySecond = intList(value, 0, 59, str, key); break
      case 'WKST':
        if (!Object.hasOwn(WEEKDAYS, upper)) throw invalid(str, `unknown WKST ${value}`)
        rule.wkst = WEEKDAYS[upper]
        break
      case 'BYDAY':
        rule.byDay = upper.split(',').map((tok) => {
          const m = BYDAY.exec(tok)
          const n = Number(m?.[1] ?? 0)
          if (m === null || Math.abs(n) > 53 || (m[1] !== undefined && n === 0)) throw invalid(str, `bad BYDAY ${tok}`)
          return { n, wd: WEEKDAYS[m[2]] }
        })
        break
      default:
        throw invalid(str, `unsupported rule part ${key}`)
    }
  }
  if (rule.freq === null) throw invalid(str, 'FREQ is required')
  if (rule.count !== null && rule.until !== null) throw invalid(str, 'COUNT and UNTIL are mutually exclusive')
  if (rule.byDay?.some(({ n }) => n !== 0) && rule.freq !== 'MONTHLY' && rule.freq !== 'YEARLY') {
    throw invalid(str, 'numeric BYDAY ordinals require FREQ=MONTHLY or FREQ=YEARLY')
  }
  for (const key of ['byMonth', 'byMonthDay', 'byHour', 'byMinute', 'bySecond']) {
    if (rule[key] !== null) rule[key] = [...new Set(rule[key])].sort((a, b) => a - b)
  }
  return rule
}
