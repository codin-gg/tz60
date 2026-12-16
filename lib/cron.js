import { TzError } from './errors.js'
import { parseCron } from './cron-parser.js'
import { nextWall } from './cron-match.js'
import { nextTransition } from './transitions.js'
import { assertTimeZone, epochMsToZoned, getOffsetSeconds, getPossibleEpochMs } from './zone.js'

const DST_GAP_POLICIES = new Set(['coalesce', 'skip'])
const FOLD_PROBE_MS = 6 * 3_600_000
const MAX_SEGMENTS = 10_000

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
   * First firing instant strictly after `afterMs`, or null.
   */
  next (afterMs = Date.now()) {
    const tz = this.#timeZone
    let t = Math.floor(afterMs / 1000) * 1000 + 1000
    for (let i = 0; i < MAX_SEGMENTS; i++) {
      const offset = getOffsetSeconds(t, tz) * 1000
      const wall = nextWall(this.#ast, t + offset)
      if (wall === null) return null
      const candidate = wall - offset
      const transition = nextTransition(t, candidate, tz)
      if (transition === null) {
        if (!this.#isFoldRepeat(candidate, offset)) return candidate
        t = candidate + 1000
        continue
      }
      const offsetAfter = getOffsetSeconds(transition, tz) * 1000
      // wall times in [transition + offset, transition + offsetAfter) never happen
      if (offsetAfter > offset && this.#dstGap === 'coalesce' && wall < transition + offsetAfter) return transition
      t = transition
    }
    return null
  }
}
