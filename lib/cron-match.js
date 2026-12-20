import { TzError } from './errors.js'
import { dayOfWeek, daysInMonth, fieldsToMs, msToFields } from './calendar.js'

const SEARCH_YEARS = 400 // one full Gregorian cycle: anything rarer never matches
const MAX_DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/**
 * Static satisfiability: weekday rules occur in every month of the 400-year
 * cycle, so only a day-of-month-only rule (dow `*`) can be impossible, e.g.
 * `31 2` (Feb 31st) or `31 4,6,9,11` (31st of 30-day months).
 */
export function isSatisfiable ({ dom, dow, month }) {
  if (dom.star || !dow.star) return true
  return month.some((m) => {
    const dim = MAX_DAYS_IN_MONTH[m - 1]
    return dom.lastWeekday ||
      [...dom.values].some((d) => d <= dim) ||
      dom.last.some((offset) => dim - offset >= 1) ||
      dom.nearest.some((n) => n <= dim)
  })
}

/**
 * Nearest weekday (Mon..Fri) to day `n`, never leaving the month:
 * Saturday 1st -> Monday 3rd, Sunday 31st (last day) -> Friday 29th.
 */
export function nearestWeekday (year, month, n) {
  const dim = daysInMonth(year, month)
  if (n > dim) return -1
  const wd = dayOfWeek(year, month, n)
  if (wd === 6) return n === 1 ? 3 : n - 1
  if (wd === 0) return n === dim ? n - 2 : n + 1
  return n
}

function lastWeekday (year, month) {
  const dim = daysInMonth(year, month)
  const wd = dayOfWeek(year, month, dim)
  return wd === 6 ? dim - 1 : wd === 0 ? dim - 2 : dim
}

function domMatches (dom, year, month, day) {
  const dim = daysInMonth(year, month)
  return dom.values.has(day) ||
    dom.last.some((offset) => day === dim - offset) ||
    (dom.lastWeekday && day === lastWeekday(year, month)) ||
    dom.nearest.some((n) => day === nearestWeekday(year, month, n))
}

function dowMatches (dow, year, month, day) {
  const wd = dayOfWeek(year, month, day)
  return dow.values.has(wd) ||
    (dow.last.has(wd) && day + 7 > daysInMonth(year, month)) ||
    dow.nth.some(([w, n]) => w === wd && Math.ceil(day / 7) === n)
}

/**
 * Vixie-cron day rule: when both dom and dow are restricted either may match
 * (OR); when one of them is `*` only the other one applies (AND).
 */
export function dayMatches (ast, year, month, day) {
  const { dom, dow } = ast
  if (dom.star) return dow.star || dowMatches(dow, year, month, day)
  if (dow.star) return domMatches(dom, year, month, day)
  return domMatches(dom, year, month, day) || dowMatches(dow, year, month, day)
}

const nextIn = (list, v) => list.find((x) => x >= v)
const prevIn = (list, v) => list.findLast((x) => x <= v)

/**
 * Smallest matching wall-clock time >= `fromMs` on the zone-less wall
 * timeline (whole seconds), or null when none exists within 400 years.
 */
export function nextWall (ast, fromMs) {
  let { year, month, day, hour, minute, second, millisecond } = msToFields(Math.ceil(fromMs / 1000) * 1000)
  const endYear = year + SEARCH_YEARS
  while (year <= endYear) {
    if (!ast.month.includes(month)) {
      const m = nextIn(ast.month, month)
      if (m === undefined) [year, month] = [year + 1, ast.month[0]]
      else month = m
      day = 1; hour = minute = second = 0
    } else if (day > daysInMonth(year, month)) {
      if (++month > 12) [year, month] = [year + 1, 1]
      day = 1; hour = minute = second = 0
    } else if (!dayMatches(ast, year, month, day)) {
      day++; hour = minute = second = 0
    } else {
      const h = nextIn(ast.hour, hour)
      if (h === undefined) { day++; hour = minute = second = 0; continue }
      if (h !== hour) [hour, minute, second] = [h, 0, 0]
      const mi = nextIn(ast.minute, minute)
      if (mi === undefined) { hour++; minute = second = 0; continue }
      if (mi !== minute) [minute, second] = [mi, 0]
      const s = nextIn(ast.second, second)
      if (s === undefined) { minute++; second = 0; continue }
      return fieldsToMs({ year, month, day, hour, minute, second: s, millisecond })
    }
  }
  throw new TzError(`No match for ${JSON.stringify(ast.source)} within ${SEARCH_YEARS} years`, 'ERR_UNSATISFIABLE_SCHEDULE')
}

/**
 * Largest matching wall-clock time <= `fromMs` on the zone-less wall
 * timeline (whole seconds), or null when none exists within 400 years.
 */
export function prevWall (ast, fromMs) {
  let { year, month, day, hour, minute, second, millisecond } = msToFields(Math.floor(fromMs / 1000) * 1000)
  const endYear = year - SEARCH_YEARS
  const endOfDay = () => { hour = 23; minute = 59; second = 59 }
  while (year >= endYear) {
    if (!ast.month.includes(month)) {
      const m = prevIn(ast.month, month)
      if (m === undefined) [year, month] = [year - 1, ast.month.at(-1)]
      else month = m
      day = daysInMonth(year, month); endOfDay()
    } else if (day < 1) {
      if (--month < 1) [year, month] = [year - 1, 12]
      day = daysInMonth(year, month); endOfDay()
    } else if (!dayMatches(ast, year, month, day)) {
      day--; endOfDay()
    } else {
      const h = prevIn(ast.hour, hour)
      if (h === undefined) { day--; endOfDay(); continue }
      if (h !== hour) [hour, minute, second] = [h, 59, 59]
      const mi = prevIn(ast.minute, minute)
      if (mi === undefined) { hour--; minute = second = 59; continue }
      if (mi !== minute) [minute, second] = [mi, 59]
      const s = prevIn(ast.second, second)
      if (s === undefined) { minute--; second = 59; continue }
      return fieldsToMs({ year, month, day, hour, minute, second: s, millisecond })
    }
  }
  throw new TzError(`No match for ${JSON.stringify(ast.source)} within ${SEARCH_YEARS} years`, 'ERR_UNSATISFIABLE_SCHEDULE')
}
