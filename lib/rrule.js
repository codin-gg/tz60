import { TzError } from './errors.js'
import { civilFromDays } from './calendar.js'
import { parseIxdtf } from './ixdtf.js'
import { parseRRule } from './rrule-parser.js'
import { dayTimes, periodDays } from './rrule-expand.js'
import { assertTimeZone, epochMsToZoned, zonedToEpochMs } from './zone.js'

const MAX_EMPTY_PERIODS = 10_000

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
  }

  get timeZone () { return this.#timeZone }
  get dtstart () { return this.#dtstart }
  get rule () { return structuredClone(this.#rule) }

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
   * Every generated occurrence (COUNT applies here, before EXDATE removal).
   */
  * #generate () {
    const { count, until } = this.#rule
    let emitted = 0
    for (let k = 0, empty = 0; empty < MAX_EMPTY_PERIODS; k++) {
      const candidates = this.#period(k).filter((ms) => ms >= this.#dtstart)
      empty = candidates.length === 0 ? empty + 1 : 0
      for (const ms of candidates) {
        if (until !== null && ms > until) return
        yield ms
        if (count !== null && ++emitted >= count) return
      }
    }
  }

  [Symbol.iterator] () {
    return this.#generate()
  }
}
