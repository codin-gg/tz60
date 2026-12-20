import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TzError, CronSchedule, CronTimer, RRuleSchedule, parseCron } from '../index.js'
import { nextWall, prevWall } from '../lib/cron-match.js'

const code = (expected) => (err) => err instanceof TzError && err.code === expected
const iso = (ms) => new Date(ms).toISOString()

function timed (fn) {
  const t0 = performance.now()
  const out = fn()
  return { out, ms: performance.now() - t0 }
}

describe('audit: impossible and sparse cron schedules', () => {
  it('rejects never-matching day-of-month cron expressions up front instead of searching forever', () => {
    for (const expr of ['0 0 31 2 *', '0 0 30 2 *', '0 0 31 4,6,9,11 *', '0 0 31W 2 *', '0 0 L-30 2 *', '0 0 30,31 2 *']) {
      const { ms } = timed(() => assert.throws(() => new CronSchedule(expr), code('ERR_UNSATISFIABLE_SCHEDULE'), expr))
      assert.ok(ms < 50, `${expr} took ${ms}ms`)
    }
    // the 6th Friday of a month is not valid cron syntax (# accepts 1-5)
    assert.throws(() => new CronSchedule('0 0 * * FRI#6'), code('ERR_INVALID_CRON'))
  })

  it('keeps satisfiable OR / weekday forms of the same days', () => {
    const febFridays = new CronSchedule('0 0 31 2 FRI') // dom OR dow: any Friday in February
    assert.equal(iso(febFridays.next(Date.parse('2026-03-01T00:00:00Z'))), '2027-02-05T00:00:00.000Z')
    const lastOfFeb = new CronSchedule('0 0 L 2 *')
    assert.equal(iso(lastOfFeb.prev(Date.parse('2026-03-01T00:00:00Z'))), '2026-02-28T00:00:00.000Z')
  })

  it('advances leap-day schedules across non-leap years and the 2100 century gap', () => {
    const leap = new CronSchedule('0 12 29 2 *', { timeZone: 'UTC' })
    assert.equal(iso(leap.next(Date.parse('2026-03-01T00:00:00Z'))), '2028-02-29T12:00:00.000Z')
    const { out, ms } = timed(() => leap.next(Date.parse('2096-03-01T00:00:00Z')))
    assert.equal(iso(out), '2104-02-29T12:00:00.000Z')
    assert.ok(ms < 100, `took ${ms}ms`)
    assert.equal(iso(leap.prev(Date.parse('2104-01-01T00:00:00Z'))), '2096-02-29T12:00:00.000Z')
    assert.deepEqual(leap.take(3, { after: Date.parse('2095-01-01T00:00:00Z') }).map(iso), [
      '2096-02-29T12:00:00.000Z', '2104-02-29T12:00:00.000Z', '2108-02-29T12:00:00.000Z'
    ])
  })

  it('finds decades-sparse weekday schedules (5th Monday of February) in bounded time', () => {
    const fifthMonday = new CronSchedule('0 0 * 2 MON#5', { timeZone: 'Europe/Malta' })
    const { out, ms } = timed(() => fifthMonday.next(Date.parse('2026-01-01T00:00:00Z')))
    assert.equal(iso(out), '2044-02-28T23:00:00.000Z') // Mon 2044-02-29 00:00 CET
    assert.ok(ms < 100, `took ${ms}ms`)
    assert.equal(fifthMonday.prev(out), Date.parse('2016-02-28T23:00:00Z'))
  })

  it('bounds schedules whose only matches fall into skipped dst gaps', () => {
    // 02:30 on the 2nd Sunday of March never exists in New York since 2007 (nor on Malta's last March Sunday)
    for (const [expr, timeZone, lastRun] of [['30 2 * 3 SUN#2', 'America/New_York', '2006-03-12T07:30:00Z'], ['30 2 * 3 SUN#5', 'Europe/Malta', '1980-03-30T01:30:00Z']]) {
      const skip = new CronSchedule(expr, { timeZone, dstGap: 'skip' })
      const { out, ms } = timed(() => skip.next(Date.parse('2026-01-01T00:00:00Z')))
      assert.equal(out, null)
      assert.ok(ms < 500, `${expr} took ${ms}ms`)
      assert.equal(skip.prev(Date.parse('2026-01-01T00:00:00Z')), Date.parse(lastRun))
      assert.deepEqual([...skip.iterate({ after: Date.parse('2026-01-01T00:00:00Z') })], [])
      assert.equal(new CronTimer(skip).start().running, false)
    }
  })

  it('guards the raw wall-clock search with a 400-year horizon', () => {
    const impossible = parseCron('0 0 31 2 *')
    assert.throws(() => nextWall(impossible, 0), code('ERR_UNSATISFIABLE_SCHEDULE'))
    assert.throws(() => prevWall(impossible, 0), code('ERR_UNSATISFIABLE_SCHEDULE'))
  })
})

describe('audit: impossible and sparse rrule schedules', () => {
  const dtstart = '2026-12-21T10:00:00[Europe/Malta]' // Monday

  it('rejects rules whose BYxxx filters can never produce a date', () => {
    const impossible = [
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30',
      'FREQ=MONTHLY;BYMONTH=4,6,9,11;BYMONTHDAY=31',
      'FREQ=MONTHLY;BYDAY=5FR;BYMONTHDAY=1',
      'FREQ=DAILY;INTERVAL=7;BYDAY=TU',
      'FREQ=WEEKLY;BYMONTH=2;BYMONTHDAY=30',
      'FREQ=HOURLY;BYMONTH=2;BYMONTHDAY=-30',
      'FREQ=SECONDLY;BYMONTH=2;BYMONTHDAY=30'
    ]
    for (const rrule of impossible) {
      const { ms } = timed(() => assert.throws(() => new RRuleSchedule({ dtstart, rrule }), code('ERR_UNSATISFIABLE_SCHEDULE'), rrule))
      assert.ok(ms < 250, `${rrule} took ${ms}ms`)
    }
  })

  it('terminates iteration of stride-unreachable sub-daily rules within one 400-year cycle', () => {
    const weeklyHours = new RRuleSchedule({ dtstart, rrule: 'FREQ=HOURLY;INTERVAL=168;BYDAY=TU' }) // every Monday, never Tuesday
    const { out, ms } = timed(() => weeklyHours.take(1))
    assert.deepEqual(out, [])
    assert.ok(ms < 2000, `took ${ms}ms`)
  })

  it('generates yearly leap-day rules across the 2100 century gap', () => {
    const leap = new RRuleSchedule({ dtstart: '2096-02-29T12:00:00Z[UTC]', rrule: 'FREQ=YEARLY;COUNT=3' })
    assert.deepEqual([...leap].map(iso), ['2096-02-29T12:00:00.000Z', '2104-02-29T12:00:00.000Z', '2108-02-29T12:00:00.000Z'])
    const sparse = new RRuleSchedule({ dtstart: '2026-01-01T00:00:00Z[UTC]', rrule: 'FREQ=MONTHLY;BYMONTH=2;BYDAY=5MO;COUNT=1' })
    assert.deepEqual([...sparse].map(iso), ['2044-02-29T00:00:00.000Z'])
  })
})
