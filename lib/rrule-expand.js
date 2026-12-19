import { civilFromDays as civil, daysFromCivil, daysInMonth } from './calendar.js'

/**
 * Weekday (0 = Sunday) of an epoch day.
 */
export const weekdayOf = (epochDay) => (((epochDay + 4) % 7) + 7) % 7

const unique = (days) => [...new Set(days)].sort((a, b) => a - b)

// Periods after which a DAILY..YEARLY rule repeats: the Gregorian calendar
// (weekdays included) repeats every 400 years = 4800 months = 20871 weeks = 146097 days.
const CYCLE = { YEARLY: 400, MONTHLY: 4800, WEEKLY: 20871, DAILY: 146097 }
const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b))

/**
 * Number of consecutive periods after which a day-or-coarser rule cycles.
 */
export function cyclePeriods ({ freq, interval }) {
  return CYCLE[freq] / gcd(CYCLE[freq], interval)
}

/**
 * Whether some period of a DAILY..YEARLY rule ever contains a date.
 */
export function hasReachableDay (rule, start) {
  const periods = cyclePeriods(rule)
  for (let k = 0; k < periods; k++) if (periodDays(rule, start, k).length > 0) return true
  return false
}

/**
 * Whether BYMONTH/BYMONTHDAY admit any date (every month/day pair meets every
 * weekday within 400 years, so BYDAY cannot make a limiting filter impossible).
 */
export function hasMatchingDay ({ byMonth, byMonthDay }) {
  return (byMonth ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).some((month) =>
    (month === 2 ? [28, 29] : [daysInMonth(2001, month)]).some((dim) =>
      byMonthDay === null || byMonthDay.some((d) => (d > 0 ? d <= dim : -d <= dim))))
}

/**
 * BYDAY within the epoch-day range [from, to): plain weekdays match every
 * occurrence, `1MO` the first and `-1FR` the last occurrence in the range.
 */
function byDayInRange (byDay, from, to) {
  const out = []
  for (const { n, wd } of byDay) {
    const hits = []
    for (let d = from + ((wd - weekdayOf(from) + 7) % 7); d < to; d += 7) hits.push(d)
    if (n === 0) out.push(...hits)
    else {
      const hit = n > 0 ? hits[n - 1] : hits[hits.length + n]
      if (hit !== undefined) out.push(hit)
    }
  }
  return out
}

/**
 * Days of one month matching BYMONTHDAY (negative = from month end) and/or
 * BYDAY (intersected when both are set), defaulting to DTSTART's day.
 */
function monthDays (rule, year, month, start) {
  const from = daysFromCivil(year, month, 1)
  const dim = daysInMonth(year, month)
  let days = null
  if (rule.byMonthDay !== null) {
    days = rule.byMonthDay
      .map((d) => (d > 0 ? d : dim + d + 1))
      .filter((d) => d >= 1 && d <= dim)
      .map((d) => from + d - 1)
  }
  if (rule.byDay !== null) {
    const hits = byDayInRange(rule.byDay, from, from + dim)
    days = days === null ? hits : days.filter((d) => hits.includes(d))
  }
  return days ?? (start.day <= dim ? [from + start.day - 1] : [])
}

function yearDays (rule, year, start) {
  if (rule.byMonth !== null) return rule.byMonth.flatMap((m) => monthDays(rule, year, m, start))
  if (rule.byMonthDay !== null) return Array.from({ length: 12 }, (_, i) => monthDays(rule, year, i + 1, start)).flat()
  if (rule.byDay !== null) return byDayInRange(rule.byDay, daysFromCivil(year, 1, 1), daysFromCivil(year + 1, 1, 1))
  return monthDays(rule, year, start.month, start)
}

/**
 * Whether a single civil date passes the BYMONTH / BYMONTHDAY / BYDAY filters
 * (used by DAILY and sub-daily frequencies, where BYxxx limit rather than expand).
 */
export function dayPasses (rule, { year, month, day }) {
  if (rule.byMonth !== null && !rule.byMonth.includes(month)) return false
  if (rule.byMonthDay !== null) {
    const dim = daysInMonth(year, month)
    if (!rule.byMonthDay.some((d) => (d > 0 ? d : dim + d + 1) === day)) return false
  }
  if (rule.byDay !== null) {
    const wd = weekdayOf(daysFromCivil(year, month, day))
    if (!rule.byDay.some((x) => x.wd === wd)) return false
  }
  return true
}

/**
 * Sorted epoch days of the k-th period of a DAILY/WEEKLY/MONTHLY/YEARLY rule.
 * `start` holds DTSTART's wall-clock fields.
 */
export function periodDays (rule, start, k) {
  const step = k * rule.interval
  switch (rule.freq) {
    case 'YEARLY':
      return unique(yearDays(rule, start.year + step, start))
    case 'MONTHLY': {
      const total = start.year * 12 + start.month - 1 + step
      const year = Math.floor(total / 12)
      const month = total - year * 12 + 1
      if (rule.byMonth !== null && !rule.byMonth.includes(month)) return []
      return unique(monthDays(rule, year, month, start))
    }
    case 'WEEKLY': {
      const startDay = daysFromCivil(start.year, start.month, start.day)
      const weekStart = startDay - ((weekdayOf(startDay) - rule.wkst + 7) % 7) + 7 * step
      const wds = rule.byDay === null ? [weekdayOf(startDay)] : rule.byDay.map((x) => x.wd)
      const days = wds.map((wd) => weekStart + ((wd - rule.wkst + 7) % 7))
      return unique(rule.byMonth === null ? days : days.filter((d) => dayPasses({ ...rule, byDay: null }, civil(d))))
    }
    default: {
      const day = daysFromCivil(start.year, start.month, start.day) + step
      return dayPasses(rule, civil(day)) ? [day] : []
    }
  }
}

/**
 * Sorted `[hour, minute, second]` tuples for day-or-coarser frequencies.
 */
export function dayTimes (rule, start) {
  const out = []
  for (const hour of rule.byHour ?? [start.hour]) {
    for (const minute of rule.byMinute ?? [start.minute]) {
      for (const second of rule.bySecond ?? [start.second]) out.push([hour, minute, second])
    }
  }
  return out
}
