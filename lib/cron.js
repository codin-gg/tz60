import { EventEmitter } from 'node:events'
import { TzError } from './errors.js'
import { parseCron } from './cron-parser.js'
import { isSatisfiable, nextWall, prevWall } from './cron-match.js'
import { nextTransition, prevTransition } from './transitions.js'
import { assertTimeZone, epochMsToZoned, getOffsetSeconds, getPossibleEpochMs } from './zone.js'

const DST_GAP_POLICIES = new Set(['coalesce', 'skip'])
const FOLD_PROBE_MS = 6 * 3_600_000
// one Gregorian cycle: a schedule silent this long (e.g. only matching skipped
// DST gaps) never fires again under the zone's recurring rules
const HORIZON_MS = 146_097 * 86_400_000
const MAX_TIMEOUT_MS = 2 ** 31 - 1

/**
 * Timezone-aware cron schedule. Walks constant-offset segments of the zone,
 * matching wall-clock times arithmetically and applying the DST policy:
 * - gap (spring-forward): `dstGap: 'coalesce'` fires once at the transition
 *   instant, `'skip'` drops the nonexistent wall times
 * - fold (fall-back): fixed hours fire once (first pass); wildcard/step hours
 *   fire in both real UTC hours
 */
export class CronSchedule {
  #ast
  #timeZone
  #dstGap

  constructor (expression, { timeZone = 'UTC', dstGap = 'coalesce' } = {}) {
    if (!DST_GAP_POLICIES.has(dstGap)) throw new TzError(`Invalid dstGap policy: ${dstGap}`, 'ERR_INVALID_CRON')
    this.#ast = parseCron(expression)
    if (!isSatisfiable(this.#ast)) {
      throw new TzError(`Cron expression ${JSON.stringify(expression)} can never fire`, 'ERR_UNSATISFIABLE_SCHEDULE')
    }
    this.#timeZone = assertTimeZone(timeZone)
    this.#dstGap = dstGap
  }

  get expression () { return this.#ast.source }
  get timeZone () { return this.#timeZone }
  get dstGap () { return this.#dstGap }

  /**
   * True when `epochMs` is the second pass of a DST fold for a cron whose
   * hour field is fixed (so it must not fire twice).
   */
  #isFoldRepeat (epochMs, offsetMs) {
    if (this.#ast.hourRepeat) return false
    if (getOffsetSeconds(epochMs - FOLD_PROBE_MS, this.#timeZone) * 1000 <= offsetMs) return false
    const candidates = getPossibleEpochMs(epochMsToZoned(epochMs, this.#timeZone), this.#timeZone)
    return candidates.length === 2 && candidates[1] === epochMs
  }

  /**
   * True when `transition` starts a DST gap that swallowed at least one
   * matching wall time, so `dstGap: 'coalesce'` fires exactly at it.
   */
  #gapFiresAt (transition) {
    if (this.#dstGap !== 'coalesce') return false
    const before = getOffsetSeconds(transition - 1000, this.#timeZone) * 1000
    const after = getOffsetSeconds(transition, this.#timeZone) * 1000
    if (after <= before) return false
    const wall = nextWall(this.#ast, transition + before)
    return wall < transition + after
  }

  /**
   * First firing instant strictly after `afterMs`, or null.
   */
  next (afterMs = Date.now()) {
    const tz = this.#timeZone
    let t = Math.floor(afterMs / 1000) * 1000 + 1000
    if (this.#gapFiresAt(t)) return t
    for (const horizon = t + HORIZON_MS; t <= horizon;) {
      const offset = getOffsetSeconds(t, tz) * 1000
      const wall = nextWall(this.#ast, t + offset)
      const candidate = wall - offset
      const transition = nextTransition(t, candidate, tz)
      if (transition === null) {
        if (!this.#isFoldRepeat(candidate, offset)) return candidate
        t = candidate + 1000
        continue
      }
      if (this.#gapFiresAt(transition)) return transition
      t = transition
    }
    return null
  }

  /**
   * Last firing instant strictly before `beforeMs`, or null.
   */
  prev (beforeMs = Date.now()) {
    const tz = this.#timeZone
    let t = Math.ceil(beforeMs / 1000) * 1000 - 1000
    for (const horizon = t - HORIZON_MS; t >= horizon;) {
      const offset = getOffsetSeconds(t, tz) * 1000
      const wall = prevWall(this.#ast, t + offset)
      const candidate = wall - offset
      const segmentStart = prevTransition(t, candidate, tz)
      if (segmentStart === null) {
        if (!this.#isFoldRepeat(candidate, offset)) return candidate
        t = candidate - 1000
        continue
      }
      if (this.#gapFiresAt(segmentStart)) return segmentStart
      t = segmentStart - 1000
    }
    return null
  }

  /**
   * Whether the schedule fires exactly at `epochMs`.
   */
  matches (epochMs) {
    return this.next(epochMs - 1) === epochMs
  }

  /**
   * The next `n` firing instants after `after` (default now).
   */
  take (n, { after = Date.now() } = {}) {
    const out = []
    for (const ms of this.iterate({ after })) {
      if (out.length >= n) break
      out.push(ms)
    }
    return out
  }

  /**
   * Lazily yields firing instants in (after, before).
   */
  * iterate ({ after = Date.now(), before = Infinity } = {}) {
    for (let t = this.next(after); t !== null && t < before; t = this.next(t)) yield t
  }

  [Symbol.iterator] () {
    return this.iterate()
  }
}

/**
 * Drift-free cron timer. Every wake-up re-reads the clock and re-arms against
 * the absolute next firing instant, so setTimeout jitter never accumulates.
 * Emits `'tick'` (epochMs) and `'error'` (listener exceptions). Unref'd by
 * default so it never keeps the process alive; disposable via `using`.
 */
export class CronTimer extends EventEmitter {
  #schedule
  #onTick
  #unref
  #timer = null
  #nextAt = null

  constructor (schedule, onTick, { unref = true, ...scheduleOpts } = {}) {
    super()
    this.#schedule = schedule instanceof CronSchedule ? schedule : new CronSchedule(schedule, scheduleOpts)
    this.#onTick = onTick
    this.#unref = unref
  }

  get schedule () { return this.#schedule }
  get running () { return this.#timer !== null }
  get nextAt () { return this.#nextAt }

  start () {
    if (this.#timer === null) this.#arm(Date.now())
    return this
  }

  stop () {
    clearTimeout(this.#timer)
    this.#timer = null
    this.#nextAt = null
    return this
  }

  #arm (afterMs) {
    this.#nextAt = this.#schedule.next(afterMs)
    if (this.#nextAt === null) return this.stop()
    this.#wait()
  }

  #wait () {
    const delay = Math.min(Math.max(this.#nextAt - Date.now(), 0), MAX_TIMEOUT_MS)
    this.#timer = setTimeout(() => this.#fire(), delay)
    if (this.#unref) this.#timer.unref()
  }

  #fire () {
    if (Date.now() < this.#nextAt) return this.#wait() // early wake-up or chunked long delay
    const at = this.#nextAt
    this.#arm(Math.max(at, Date.now() - 1)) // skip ticks missed while suspended
    try {
      this.#onTick?.(at)
      this.emit('tick', at)
    } catch (err) {
      this.emit('error', err)
    }
  }

  [Symbol.dispose] () {
    this.stop()
  }
}
