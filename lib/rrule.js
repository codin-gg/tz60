import { TzError } from './errors.js'
import { addCalendarDays, civilFromDays } from './calendar.js'
import { parseIxdtf } from './ixdtf.js'
import { parseRRule } from './rrule-parser.js'
import { cyclePeriods, dayPasses, dayTimes, hasMatchingDay, hasReachableDay, periodDays } from './rrule-expand.js'
import { assertTimeZone, epochMsToZoned, zonedToEpochMs } from './zone.js'

const SUB_DAILY_MS = { HOURLY: 3_600_000, MINUTELY: 60_000, SECONDLY: 1000 }
const CYCLE_MS = 146_097 * 86_400_000 // 400 Gregorian years

function invalid (why) {
  return new TzError(`Invalid RRuleSchedule: ${why}`, 'ERR_INVALID_RRULE')
}

/**
 * RFC 5545 recurrence set: DTSTART + RRULE (+ EXDATEs) evaluated in an IANA
 * zone. Day-or-coarser frequencies step the wall clock (09:00 stays 09:00
 * across DST); nonexistent local times resolve 'compatible' (RFC 5545 §3.3.5).
 */
export class RRuleSchedule {
  #rule
  #timeZone
  #dtstart
  #start
  #exdates

  constructor ({ dtstart, rrule, timeZone, exdates = [] } = {}) {
    if (typeof dtstart === 'string') {
      const parsed = parseIxdtf(dtstart, { timeZone })
      this.#timeZone = assertTimeZone(parsed.timeZone ?? timeZone ?? 'UTC')
      this.#dtstart = parsed.epochMs
    } else if (Number.isFinite(dtstart)) {
      this.#timeZone = assertTimeZone(timeZone ?? 'UTC')
      this.#dtstart = dtstart
    } else {
      throw invalid('dtstart must be an RFC 9557 string or epoch milliseconds')
    }
    this.#start = epochMsToZoned(this.#dtstart, this.#timeZone)
    this.#rule = parseRRule(rrule, { timeZone: this.#timeZone })
    const subDaily = Object.hasOwn(SUB_DAILY_MS, this.#rule.freq)
    if (subDaily ? !hasMatchingDay(this.#rule) : !hasReachableDay(this.#rule, this.#start)) {
      throw new TzError(`RRULE ${JSON.stringify(rrule)} can never produce an occurrence`, 'ERR_UNSATISFIABLE_SCHEDULE')
    }
    if (!Array.isArray(exdates)) throw invalid('exdates must be an array')
    this.#exdates = new Set(exdates.map((ex) => this.#toEpochMs(ex)))
  }

  #toEpochMs (value) {
    if (typeof value === 'string') return parseIxdtf(value, { timeZone: this.#timeZone }).epochMs
    if (value instanceof Date) return value.getTime()
    if (Number.isFinite(value)) return value
    throw invalid(`unsupported exdate ${String(value)}`)
  }

  get timeZone () { return this.#timeZone }
  get dtstart () { return this.#dtstart }
  get rule () { return structuredClone(this.#rule) }
  get exdates () { return [...this.#exdates].sort((a, b) => a - b) }

  /**
   * Candidate instants of the k-th period, sorted ascending.
   */
  #period (k) {
    const times = dayTimes(this.#rule, this.#start)
    const out = []
    for (const epochDay of periodDays(this.#rule, this.#start, k)) {
      const date = civilFromDays(epochDay)
      for (const [hour, minute, second] of times) {
        const wall = { ...date, hour, minute, second, millisecond: this.#start.millisecond }
        out.push(zonedToEpochMs(wall, this.#timeZone, { disambiguation: 'compatible' }))
      }
    }
    return [...new Set(out)].sort((a, b) => a - b)
  }

  /**
   * First instant at or after a wall-clock hour start (gaps resolve forward).
   */
  #wallStart (fields) {
    return zonedToEpochMs(fields, this.#timeZone, { disambiguation: 'compatible' })
  }

  /**
   * HOURLY/MINUTELY/SECONDLY step exact elapsed time (DST-safe), expanding
   * finer BYMINUTE/BYSECOND within each step and limiting by coarser BYxxx.
   */
  * #subDaily () {
    const rule = this.#rule
    const unit = SUB_DAILY_MS[rule.freq]
    const stride = unit * rule.interval
    for (let k = 0, lastHit = this.#dtstart; this.#dtstart + k * stride - lastHit <= CYCLE_MS;) {
      const p = this.#dtstart + k * stride
      const z = epochMsToZoned(p, this.#timeZone)
      const skipTo = !dayPasses(rule, z)
        ? this.#wallStart({ ...addCalendarDays(z.year, z.month, z.day, 1), hour: 0 })
        : rule.byHour !== null && !rule.byHour.includes(z.hour) && unit < 3_600_000
          ? this.#wallStart({ year: z.year, month: z.month, day: z.day, hour: z.hour + 1 })
          : null
      if (skipTo !== null) {
        // jump whole strides over filtered-out days/hours instead of probing each one
        k = Math.max(k + 1, Math.ceil((skipTo - this.#dtstart) / stride))
        continue
      }
      const out = []
      if (rule.byHour === null || rule.byHour.includes(z.hour)) {
        const minutes = unit === 3_600_000 ? (rule.byMinute ?? [z.minute]) : [z.minute]
        const seconds = unit >= 60_000 ? (rule.bySecond ?? [z.second]) : [z.second]
        for (const minute of minutes) {
          if (unit < 3_600_000 && rule.byMinute !== null && !rule.byMinute.includes(minute)) continue
          for (const second of seconds) {
            if (unit === 1000 && rule.bySecond !== null && !rule.bySecond.includes(second)) continue
            out.push(p + ((minute - z.minute) * 60 + (second - z.second)) * 1000)
          }
        }
      }
      if (out.length > 0) lastHit = p
      yield out.sort((a, b) => a - b)
      k++
    }
  }

  * #periods () {
    if (Object.hasOwn(SUB_DAILY_MS, this.#rule.freq)) {
      yield * this.#subDaily()
      return
    }
    // a full calendar cycle without a date means the remaining periods never match
    for (let k = 0, empty = 0, cycle = cyclePeriods(this.#rule); empty < cycle; k++) {
      const candidates = this.#period(k)
      empty = candidates.length === 0 ? empty + 1 : 0
      yield candidates
    }
  }

  /**
   * Every generated occurrence (COUNT applies here, before EXDATE removal).
   */
  * #generate () {
    const { count, until } = this.#rule
    let emitted = 0
    for (const period of this.#periods()) {
      for (const ms of period) {
        if (ms < this.#dtstart) continue
        if (until !== null && ms > until) return
        yield ms
        if (count !== null && ++emitted >= count) return
      }
    }
  }

  /**
   * Occurrences in chronological order, EXDATEs removed.
   */
  * [Symbol.iterator] () {
    for (const ms of this.#generate()) if (!this.#exdates.has(ms)) yield ms
  }

  /**
   * The first `n` occurrences (optionally strictly after `after`).
   */
  take (n, { after = -Infinity } = {}) {
    const out = []
    if (n <= 0) return out
    for (const ms of this) {
      if (ms <= after) continue
      out.push(ms)
      if (out.length >= n) break
    }
    return out
  }

  /**
   * First occurrence strictly after `afterMs`, or null.
   */
  next (afterMs = Date.now()) {
    return this.take(1, { after: afterMs })[0] ?? null
  }

  /**
   * Occurrences within [startMs, endMs] (bounds exclusive with `inclusive: false`).
   */
  between (startMs, endMs, { inclusive = true } = {}) {
    const out = []
    for (const ms of this) {
      if (inclusive ? ms > endMs : ms >= endMs) break
      if (inclusive ? ms >= startMs : ms > startMs) out.push(ms)
    }
    return out
  }
}
