import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TzError, CronSchedule, RRuleSchedule, parseCron, parseRRule, formatDuration, diffZoned, formatIxdtf } from '../index.js'

const code = (expected) => (err) => err instanceof TzError && err.code === expected
const iso = (ms) => new Date(ms).toISOString()
const day = (ms) => iso(ms).slice(0, 10)

describe('audit: targeted branch coverage', () => {
  it('walks cron prev() across a year boundary and resolves LW / out-of-month W days', () => {
    assert.equal(iso(new CronSchedule('0 0 L * *').prev(Date.parse('2026-01-01T00:00:00Z'))), '2025-12-31T00:00:00.000Z')
    // LW: Oct 31 2026 is a Saturday, Nov 30 a Monday, Jan 31 2027 a Sunday
    assert.deepEqual(new CronSchedule('0 0 LW * *').take(4, { after: Date.parse('2026-10-01T00:00:00Z') }).map(day), [
      '2026-10-30', '2026-11-30', '2026-12-31', '2027-01-29'
    ])
    // 30W never fires in February (no 30th), but does in March
    assert.equal(day(new CronSchedule('0 0 30W * *').next(Date.parse('2027-02-01T00:00:00Z'))), '2027-03-30')
    assert.deepEqual(parseCron('5/20 * * * *').minute, [5, 25, 45])
  })

  it('covers duration formatting, calendar-diff overshoot and extended-year formatting', () => {
    assert.equal(formatDuration({ seconds: 5 }), 'PT5S')
    // Oct 25 2026 lasts 25 hours in Malta: +24.5h is not yet one calendar day later
    const noon = Date.parse('2026-10-24T10:00:00Z')
    assert.equal(diffZoned(noon, noon + 24.5 * 3_600_000, 'days', 'Europe/Malta'), 0)
    assert.equal(diffZoned(noon, noon + 25 * 3_600_000, 'days', 'Europe/Malta'), 1)
    assert.equal(formatIxdtf(Date.UTC(12026, 0, 1), 'UTC', { fractionalSecondDigits: 0 }), '+012026-01-01T00:00:00+00:00[UTC]')
  })

  it('covers negative BYMONTHDAY expansion, non-numeric BY values and zone fallbacks for dtstart', () => {
    const lastDays = new RRuleSchedule({ dtstart: '2026-01-15T09:00:00Z', rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3' })
    assert.equal(lastDays.timeZone, 'UTC')
    assert.deepEqual(lastDays.take(3).map(day), ['2026-01-31', '2026-02-28', '2026-03-31'])
    const floating = new RRuleSchedule({ dtstart: '2026-01-15T09:00:00', timeZone: 'Asia/Kathmandu', rrule: 'FREQ=DAILY;COUNT=1' })
    assert.deepEqual([floating.timeZone, iso(floating.dtstart)], ['Asia/Kathmandu', '2026-01-15T03:15:00.000Z'])
    assert.throws(() => parseRRule('FREQ=DAILY;BYMONTH=x'), code('ERR_INVALID_RRULE'))
  })
})
