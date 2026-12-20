import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  TzError,
  CronSchedule,
  zonedToEpochMs,
  getPossibleEpochMs,
  getOffsetSeconds,
  parseIxdtf,
  formatIxdtf,
  addZonedDuration
} from '../index.js'
import { nextTransition, prevTransition } from '../lib/transitions.js'

const code = (expected) => (err) => err instanceof TzError && err.code === expected

describe('audit: dst disambiguation defaults', () => {
  it('defaults zonedToEpochMs to compatible (earlier on folds, later on gaps) like the rest of the package', () => {
    const fold = { year: 2026, month: 10, day: 25, hour: 2, minute: 30 }
    const gap = { year: 2026, month: 3, day: 29, hour: 2, minute: 30 }
    assert.equal(zonedToEpochMs(fold, 'Europe/Malta'), Date.UTC(2026, 9, 25, 0, 30))
    assert.equal(zonedToEpochMs(fold, 'Europe/Malta'), zonedToEpochMs(fold, 'Europe/Malta', { disambiguation: 'compatible' }))
    assert.equal(zonedToEpochMs(fold, 'Europe/Malta'), parseIxdtf('2026-10-25T02:30[Europe/Malta]').epochMs)
    assert.equal(zonedToEpochMs(gap, 'Europe/Malta'), Date.UTC(2026, 2, 29, 1, 30))
    const dayBefore = Date.UTC(2026, 9, 24, 0, 30)
    assert.equal(addZonedDuration(dayBefore, 'P1D', 'Europe/Malta'), zonedToEpochMs(fold, 'Europe/Malta'))
  })
})

describe('audit: rfc 9557 Z / -00:00 instants and calendar range checks', () => {
  it('treats Z and -00:00 with a [TimeZone] as the authoritative instant and projects zone wall-clock fields', () => {
    const exact = Date.UTC(2026, 11, 20, 21, 18, 5)
    for (const str of ['2026-12-20T21:18:05Z[Europe/Malta]', '2026-12-20T21:18:05-00:00[Europe/Malta]', '2026-12-20T21:18:05-00:00[!Europe/Malta]']) {
      for (const offset of [undefined, 'reject', 'prefer', 'use', 'ignore']) {
        const p = parseIxdtf(str, { offset })
        assert.equal(p.epochMs, exact, `${str} ${offset}`)
        assert.equal(p.utc, true)
        assert.deepEqual([p.hour, p.minute, p.second, p.offsetSeconds], [22, 18, 5, 3600])
        assert.equal(formatIxdtf(p.epochMs, p.timeZone), '2026-12-20T22:18:05.000+01:00[Europe/Malta]')
      }
    }
    const bare = parseIxdtf('2026-12-20T21:18:05-00:00')
    assert.deepEqual([bare.epochMs, bare.utc, bare.hour], [exact, true, 21])
  })

  it('projects the resolved instant into the zone when the numeric offset is overridden', () => {
    const p = parseIxdtf('2026-12-20T22:18:05+05:00[Europe/Malta]', { offset: 'use' })
    assert.deepEqual([p.hour, p.offsetSeconds], [18, 3600])
    const fold = parseIxdtf('2026-10-25T02:30:00+01:00[Europe/Malta]')
    assert.deepEqual([fold.hour, fold.minute, fold.offsetSeconds], [2, 30, 3600])
  })

  it('rejects :60 leap seconds and out-of-range calendar fields', () => {
    for (const bad of ['2016-12-31T23:59:60Z', '2026-12-20T22:18:60+01:00[Europe/Malta]', '2026-02-29T00:00Z', '2026-04-31T00:00Z', '2026-01-01T24:00Z', '2026-01-01T23:60Z', '2026-00-10T00:00Z']) {
      assert.throws(() => parseIxdtf(bad), code('ERR_INVALID_IXDTF'), bad)
    }
    assert.equal(parseIxdtf('2028-02-29T00:00Z').day, 29)
  })
})

describe('audit: 30-minute Lord Howe dst and prev/next symmetry', () => {
  const LH = 'Australia/Lord_Howe'
  const lh = (ms) => formatIxdtf(ms, LH, { fractionalSecondDigits: 0, timeZoneName: 'never' })

  it('resolves the 30-minute spring-forward gap (02:00 -> 02:30) in every disambiguation mode', () => {
    const gap = { year: 2026, month: 10, day: 4, hour: 2, minute: 15 }
    assert.deepEqual(getPossibleEpochMs(gap, LH), [])
    assert.equal(lh(zonedToEpochMs(gap, LH)), '2026-10-04T02:45:00+11:00')
    assert.equal(zonedToEpochMs(gap, LH, { disambiguation: 'later' }), zonedToEpochMs(gap, LH))
    assert.equal(lh(zonedToEpochMs(gap, LH, { disambiguation: 'earlier' })), '2026-10-04T01:45:00+10:30')
    assert.equal(zonedToEpochMs(gap, LH) - zonedToEpochMs(gap, LH, { disambiguation: 'earlier' }), 1_800_000)
    assert.throws(() => zonedToEpochMs(gap, LH, { disambiguation: 'reject' }), code('ERR_NONEXISTENT_TIME'))
    const t = nextTransition(Date.UTC(2026, 9, 1), Date.UTC(2026, 9, 10), LH)
    assert.equal(t, Date.UTC(2026, 9, 3, 15, 30))
    assert.equal(getOffsetSeconds(t, LH) - getOffsetSeconds(t - 1000, LH), 1800)
  })

  it('resolves the 30-minute fall-back fold (02:00 -> 01:30) in every disambiguation mode', () => {
    const fold = { year: 2026, month: 4, day: 5, hour: 1, minute: 45 }
    const [earlier, later] = getPossibleEpochMs(fold, LH)
    assert.equal(later - earlier, 1_800_000)
    assert.equal(zonedToEpochMs(fold, LH), earlier)
    assert.equal(zonedToEpochMs(fold, LH, { disambiguation: 'earlier' }), earlier)
    assert.equal(zonedToEpochMs(fold, LH, { disambiguation: 'later' }), later)
    assert.deepEqual([lh(earlier), lh(later)], ['2026-04-05T01:45:00+11:00', '2026-04-05T01:45:00+10:30'])
    assert.throws(() => zonedToEpochMs(fold, LH, { disambiguation: 'reject' }), code('ERR_AMBIGUOUS_TIME'))
    const t = prevTransition(Date.UTC(2026, 4, 1), Date.UTC(2026, 3, 1), LH)
    assert.equal(t, Date.UTC(2026, 3, 4, 15))
    assert.equal(getOffsetSeconds(t - 1000, LH) - getOffsetSeconds(t, LH), 1800)
  })

  it('coalesces, skips and de-duplicates cron runs across the 30-minute shifts', () => {
    const after = Date.parse('2026-10-02T00:00:00Z')
    assert.deepEqual(new CronSchedule('15 2 * * *', { timeZone: LH }).take(3, { after }).map(lh), [
      '2026-10-03T02:15:00+10:30', '2026-10-04T02:30:00+11:00', '2026-10-05T02:15:00+11:00'
    ])
    assert.deepEqual(new CronSchedule('15 2 * * *', { timeZone: LH, dstGap: 'skip' }).take(2, { after }).map(lh), [
      '2026-10-03T02:15:00+10:30', '2026-10-05T02:15:00+11:00'
    ])
    const foldAfter = Date.parse('2026-04-03T00:00:00Z')
    assert.deepEqual(new CronSchedule('45 1 * * *', { timeZone: LH }).take(3, { after: foldAfter }).map(lh), [
      '2026-04-04T01:45:00+11:00', '2026-04-05T01:45:00+11:00', '2026-04-06T01:45:00+10:30'
    ])
    const foldStart = Date.parse('2026-04-04T14:20:00Z') // 01:20+11:00, 40 minutes before the fold
    assert.deepEqual(new CronSchedule('*/15 * * * *', { timeZone: LH }).take(5, { after: foldStart }).map(lh), [
      '2026-04-05T01:30:00+11:00', '2026-04-05T01:45:00+11:00', '2026-04-05T01:30:00+10:30', '2026-04-05T01:45:00+10:30', '2026-04-05T02:00:00+10:30'
    ])
    assert.deepEqual(new CronSchedule('*/15 1-2 * * *', { timeZone: LH }).take(3, { after: foldStart }).map(lh), [
      '2026-04-05T01:30:00+11:00', '2026-04-05T01:45:00+11:00', '2026-04-05T02:00:00+10:30'
    ])
  })

  it('keeps prev(t[i]) === t[i-1] and next(t[i-1]) === t[i] for 50 runs across Malta and New York transitions', () => {
    const transitions = {
      'Europe/Malta': ['2026-03-29T01:00:00Z', '2026-10-25T01:00:00Z'],
      'America/New_York': ['2026-03-08T07:00:00Z', '2026-11-01T06:00:00Z']
    }
    for (const [timeZone, instants] of Object.entries(transitions)) {
      for (const [expr, leadMs] of [['30 2 * * *', 20 * 86_400_000], ['*/15 * * * *', 5 * 3_600_000]]) {
        const cron = new CronSchedule(expr, { timeZone })
        for (const instant of instants) {
          const transition = Date.parse(instant)
          const runs = cron.take(50, { after: transition - leadMs })
          assert.equal(runs.length, 50)
          assert.ok(runs[0] < transition && transition < runs[49], `${expr} ${timeZone} spans ${instant}`)
          for (let i = 1; i < runs.length; i++) {
            assert.equal(cron.prev(runs[i]), runs[i - 1], `${expr} ${timeZone} prev #${i}`)
            assert.equal(cron.next(runs[i - 1]), runs[i], `${expr} ${timeZone} next #${i}`)
          }
        }
      }
    }
  })
})
