import { TzError } from './errors.js'
import { addCalendarDays, addCalendarMonths } from './calendar.js'
import { epochMsToZoned, zonedToEpochMs } from './zone.js'

const DURATION = /^([+-])?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:[.,](\d{1,9}))?S)?)?$/i
const UNITS = ['years', 'months', 'weeks', 'days', 'hours', 'minutes', 'seconds', 'milliseconds']

function invalid (input, why) {
  return new TzError(`Invalid ISO-8601 duration ${JSON.stringify(input)}: ${why}`, 'ERR_INVALID_DURATION')
}

/**
 * Parses an ISO-8601 duration (`-P1Y2M3DT4H5M6.25S`, `P2W`) into
 * `{ sign, years, months, weeks, days, hours, minutes, seconds, milliseconds }`.
 */
export function parseDuration (str) {
  if (typeof str !== 'string') throw invalid(str, 'expected a string')
  const m = DURATION.exec(str)
  if (m === null || /T$/i.test(str) || m.slice(2, 9).every((v) => v === undefined)) {
    throw invalid(str, 'does not match PnYnMnWnDTnHnMnS')
  }
  const [, sign, years, months, weeks, days, hours, minutes, seconds, frac] = m
  return {
    sign: sign === '-' ? -1 : 1,
    years: Number(years ?? 0),
    months: Number(months ?? 0),
    weeks: Number(weeks ?? 0),
    days: Number(days ?? 0),
    hours: Number(hours ?? 0),
    minutes: Number(minutes ?? 0),
    seconds: Number(seconds ?? 0),
    milliseconds: frac === undefined ? 0 : Number(frac.slice(0, 3).padEnd(3, '0'))
  }
}

/**
 * Validates a duration-like object (or parses a string) into a full record.
 */
export function toDuration (input) {
  if (typeof input === 'string') return parseDuration(input)
  if (input === null || typeof input !== 'object') throw invalid(input, 'expected a string or object')
  const out = { sign: input.sign === -1 ? -1 : 1 }
  for (const unit of UNITS) {
    const value = input[unit] ?? 0
    if (!Number.isSafeInteger(value) || value < 0) throw invalid(input, `${unit} must be a non-negative integer`)
    out[unit] = value
  }
  return out
}

/**
 * Formats a duration record back to its canonical ISO-8601 string.
 */
export function formatDuration (dur) {
  const d = toDuration(dur)
  const totalMs = d.seconds * 1000 + d.milliseconds
  const secs = Math.floor(totalMs / 1000)
  const ms = totalMs % 1000
  let date = ''
  if (d.years) date += `${d.years}Y`
  if (d.months) date += `${d.months}M`
  if (d.weeks) date += `${d.weeks}W`
  if (d.days) date += `${d.days}D`
  let time = ''
  if (d.hours) time += `${d.hours}H`
  if (d.minutes) time += `${d.minutes}M`
  if (totalMs) time += ms ? `${secs}.${String(ms).padStart(3, '0').replace(/0+$/, '')}S` : `${secs}S`
  if (date === '' && time === '') return 'PT0S'
  return `${d.sign === -1 ? '-' : ''}P${date}${time ? `T${time}` : ''}`
}

/**
 * Adds a duration to an instant the Temporal way: calendar units (Y/M/W/D)
 * move the wall clock in `timeZone` (clamping month ends, re-resolving DST via
 * `disambiguation`, default 'compatible'), then H/M/S/ms add exact elapsed time.
 */
export function addZonedDuration (epochMs, durOrStr, timeZone = 'UTC', opts = {}) {
  const d = toDuration(durOrStr)
  const s = d.sign
  let out = epochMs
  if (d.years || d.months || d.weeks || d.days) {
    const z = epochMsToZoned(epochMs, timeZone)
    const ym = addCalendarMonths(z.year, z.month, z.day, s * (d.years * 12 + d.months))
    const ymd = addCalendarDays(ym.year, ym.month, ym.day, s * (d.weeks * 7 + d.days))
    out = zonedToEpochMs({ ...z, ...ymd }, timeZone, { disambiguation: opts.disambiguation ?? 'compatible' })
  }
  return out + s * (d.hours * 3_600_000 + d.minutes * 60_000 + d.seconds * 1000 + d.milliseconds)
}

const EXACT_MS = { hours: 3_600_000, minutes: 60_000, seconds: 1000, milliseconds: 1 }
const APPROX_MS = { years: 31_556_952_000, months: 2_629_746_000, weeks: 604_800_000, days: 86_400_000 }

/**
 * Whole `unit`s between two instants, truncated toward zero.
 * hours..milliseconds count exact elapsed time; years..days count wall-clock
 * calendar units in `timeZone` (4th argument or `{ timeZone }`, default UTC).
 */
export function diffZoned (aMs, bMs, unit = 'milliseconds', opts = {}) {
  if (Object.hasOwn(EXACT_MS, unit)) return Math.trunc((bMs - aMs) / EXACT_MS[unit]) + 0
  if (!Object.hasOwn(APPROX_MS, unit)) throw new RangeError(`Invalid diff unit: ${unit}`)
  const timeZone = typeof opts === 'string' ? opts : (opts.timeZone ?? 'UTC')
  const sign = bMs >= aMs ? 1 : -1
  const reached = (k) => {
    const t = addZonedDuration(aMs, { sign: k < 0 ? -1 : 1, [unit]: Math.abs(k) }, timeZone)
    return sign > 0 ? t <= bMs : t >= bMs
  }
  let n = Math.trunc((bMs - aMs) / APPROX_MS[unit])
  while (n !== 0 && !reached(n)) n -= sign
  while (reached(n + sign)) n += sign
  return n + 0
}
