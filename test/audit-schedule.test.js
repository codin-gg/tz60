import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TzError, CronSchedule } from '../index.js'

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
})
