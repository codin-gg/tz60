import { TzError } from './errors.js'

const FIELDS_5 = ['minute', 'hour', 'dom', 'month', 'dow']
const FIELDS_6 = ['second', ...FIELDS_5]
const BOUNDS = {
  second: [0, 59],
  minute: [0, 59],
  hour: [0, 23],
  dom: [1, 31],
  month: [1, 12],
  dow: [0, 7]
}
const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const NAMES = {
  month: Object.fromEntries(MONTH_NAMES.map((name, i) => [name, i + 1])),
  dow: Object.fromEntries(DAY_NAMES.map((name, i) => [name, i]))
}
const MACROS = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *'
}

function invalid (expr, why) {
  return new TzError(`Invalid cron expression ${JSON.stringify(expr)}: ${why}`, 'ERR_INVALID_CRON')
}

function parseValue (tok, field, expr) {
  const [min, max] = BOUNDS[field]
  const named = NAMES[field]?.[tok.toUpperCase()]
  const n = named ?? (/^\d+$/.test(tok) ? Number(tok) : NaN)
  if (!(n >= min && n <= max)) throw invalid(expr, `${field} value ${JSON.stringify(tok)} out of range ${min}-${max}`)
  return n
}

/**
 * Expands one comma list (`*`, `n`, `a-b`, `* /s`, `a/s`, `a-b/s`) into values.
 * Ranges may wrap (`22-2` hours, `FRI-MON` weekdays). `special` claims
 * modifier items (`L`, `W`, `#`) before generic parsing.
 */
function parseList (raw, field, expr, special) {
  const [min, max] = BOUNDS[field]
  const values = new Set()
  let star = false
  for (const item of raw.split(',')) {
    if (special !== undefined && special(item)) continue
    const parts = item.split('/')
    if (parts.length > 2 || parts[0] === '') throw invalid(expr, `malformed ${field} item ${JSON.stringify(item)}`)
    const [range, stepTok] = parts
    const step = stepTok === undefined ? 1 : Number(stepTok)
    if (!Number.isInteger(step) || step < 1 || !/^\d+$/.test(stepTok ?? '1')) throw invalid(expr, `bad step in ${JSON.stringify(item)}`)
    let lo, hi
    if (range === '*' || (range === '?' && (field === 'dom' || field === 'dow'))) {
      [lo, hi] = [min, max]
      if (stepTok === undefined) star = true
    } else if (range.includes('-')) {
      const bounds = range.split('-')
      if (bounds.length !== 2) throw invalid(expr, `malformed range ${JSON.stringify(range)}`)
      lo = parseValue(bounds[0], field, expr)
      hi = parseValue(bounds[1], field, expr)
    } else {
      lo = parseValue(range, field, expr)
      hi = stepTok === undefined ? lo : max
    }
    const span = hi >= lo ? hi - lo : hi - lo + (max - min + 1)
    for (let i = 0; i <= span; i += step) values.add(min + ((lo - min + i) % (max - min + 1)))
  }
  return { star, values }
}

const sorted = (set) => [...set].sort((a, b) => a - b)

/**
 * Compiles a 5-field (`min hour dom month dow`) or 6-field
 * (`sec min hour dom month dow`) cron expression into a matcher AST.
 */
export function parseCron (expression) {
  if (typeof expression !== 'string') throw invalid(expression, 'expected a string')
  const trimmed = expression.trim()
  const macro = MACROS[trimmed.toLowerCase()]
  if (macro === undefined && trimmed.startsWith('@')) throw invalid(expression, 'unknown macro')
  const tokens = (macro ?? trimmed).split(/\s+/)
  if (tokens.length !== 5 && tokens.length !== 6) throw invalid(expression, 'expected 5 or 6 fields')
  const names = tokens.length === 6 ? FIELDS_6 : FIELDS_5
  const raw = Object.fromEntries(names.map((name, i) => [name, tokens[i]]))
  raw.second ??= '0'

  const dom = { star: false, values: null, last: [], lastWeekday: false, nearest: [] }
  const dow = { star: false, values: null, nth: [], last: new Set() }
  Object.assign(dom, parseList(raw.dom, 'dom', expression, domSpecial))
  Object.assign(dow, parseList(raw.dow, 'dow', expression, dowSpecial))
  if (dow.values.delete(7)) dow.values.add(0)

  function domSpecial (item) {
    const upper = item.toUpperCase()
    let m
    if (upper === 'LW') dom.lastWeekday = true
    else if ((m = /^L(?:-(\d+))?$/.exec(upper))) dom.last.push(Math.min(Number(m[1] ?? 0), 30))
    else if ((m = /^(\d+)W$/.exec(upper))) dom.nearest.push(parseValue(m[1], 'dom', expression))
    else return false
    return true
  }

  function dowSpecial (item) {
    const m = /^(\w+?)(?:L|#([1-5]))$/i.exec(item)
    if (m === null) return false
    const wd = parseValue(m[1], 'dow', expression) % 7
    if (m[2] === undefined) dow.last.add(wd)
    else dow.nth.push([wd, Number(m[2])])
    return true
  }

  return {
    source: expression,
    fields: tokens.length,
    second: sorted(parseList(raw.second, 'second', expression).values),
    minute: sorted(parseList(raw.minute, 'minute', expression).values),
    hour: sorted(parseList(raw.hour, 'hour', expression).values),
    month: sorted(parseList(raw.month, 'month', expression).values),
    dom,
    dow,
    // wildcard/step hours legitimately match both passes of a DST fold
    hourRepeat: /[*/]/.test(raw.hour)
  }
}
