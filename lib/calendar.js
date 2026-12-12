/**
 * Pure proleptic Gregorian calendar arithmetic (no Date objects, no zones).
 * Months are 1-based, weekdays are 0 (Sunday) .. 6 (Saturday).
 */

const DAY_MS = 86_400_000
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

export function isLeapYear (year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

export function daysInMonth (year, month) {
  return month === 2 && isLeapYear(year) ? 29 : MONTH_DAYS[month - 1]
}

/**
 * Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
 */
export function daysFromCivil (year, month, day) {
  const y = month <= 2 ? year - 1 : year
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const mp = (month + 9) % 12
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

/**
 * Inverse of daysFromCivil: civil `{ year, month, day }` for an epoch day.
 */
export function civilFromDays (days) {
  const z = days + 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1
  const month = mp < 10 ? mp + 3 : mp - 9
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day }
}

export function dayOfWeek (year, month, day) {
  return (((daysFromCivil(year, month, day) + 4) % 7) + 7) % 7
}

/**
 * Balanced wall-clock fields -> milliseconds on a UTC-like timeline.
 * Month overflow is carried into the year; other fields overflow linearly.
 */
export function fieldsToMs ({ year, month = 1, day = 1, hour = 0, minute = 0, second = 0, millisecond = 0 }) {
  const y = year + Math.floor((month - 1) / 12)
  const m = (((month - 1) % 12) + 12) % 12 + 1
  return daysFromCivil(y, m, 1) * DAY_MS + (day - 1) * DAY_MS +
    hour * 3_600_000 + minute * 60_000 + second * 1000 + millisecond
}

/**
 * Milliseconds on a UTC-like timeline -> balanced wall-clock fields.
 */
export function msToFields (ms) {
  const days = Math.floor(ms / DAY_MS)
  let rest = ms - days * DAY_MS
  const { year, month, day } = civilFromDays(days)
  const hour = Math.floor(rest / 3_600_000)
  rest -= hour * 3_600_000
  const minute = Math.floor(rest / 60_000)
  rest -= minute * 60_000
  const second = Math.floor(rest / 1000)
  return { year, month, day, hour, minute, second, millisecond: rest - second * 1000 }
}

/**
 * Adds `n` calendar days to a civil date.
 */
export function addCalendarDays (year, month, day, n) {
  return civilFromDays(daysFromCivil(year, month, day) + n)
}

/**
 * Adds `n` calendar months, clamping the day to the target month's end
 * (2026-01-31 + 1 month -> 2026-02-28).
 */
export function addCalendarMonths (year, month, day, n) {
  const total = year * 12 + (month - 1) + n
  const y = Math.floor(total / 12)
  const m = total - y * 12 + 1
  return { year: y, month: m, day: Math.min(day, daysInMonth(y, m)) }
}
