import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CronSchedule, RRuleSchedule, formatIxdtf } from '../index.js'

describe('tz60: Timezone-Aware Cron (5/6-field, L, W, #) & RFC 5545 RRULE', () => {
  it('evaluates 6-field seconds cron, L (last day), W (nearest weekday), and # (Nth weekday)', () => {
    // 3rd Friday of every month at 14:30:15 in Europe/Malta
    const nthFri = new CronSchedule('15 30 14 * * FRI#3', { timeZone: 'Europe/Malta' })
    const hits = nthFri.take(2, { after: Date.parse('2026-01-01T00:00:00Z') })
    assert.equal(formatIxdtf(hits[0], 'Europe/Malta'), '2026-01-16T14:30:15.000+01:00[Europe/Malta]')
    assert.equal(formatIxdtf(hits[1], 'Europe/Malta'), '2026-02-20T14:30:15.000+01:00[Europe/Malta]')

    // Nearest weekday to the 1st of the month (1W): Nov 1, 2026 is Sunday -> Monday Nov 2!
    // May 1, 2027 is Saturday -> Friday May 3? NO! W rule never crosses month boundary: Saturday 1W -> Monday 3rd!
    const nearestWeekday = new CronSchedule('0 9 1W * *', { timeZone: 'UTC' })
    const wNov = nearestWeekday.next(Date.parse('2026-10-31T00:00:00Z'))
    assert.equal(new Date(wNov).toISOString(), '2026-11-02T09:00:00.000Z')
    const wMay = nearestWeekday.next(Date.parse('2027-04-30T00:00:00Z'))
    assert.equal(new Date(wMay).toISOString(), '2027-05-03T09:00:00.000Z')

    // Last day of February in non-leap (2026 -> Feb 28) and leap year (2028 -> Feb 29)
    const lastFeb = new CronSchedule('0 0 L 2 *', { timeZone: 'UTC' })
    assert.equal(new Date(lastFeb.next(Date.parse('2026-01-01T00:00:00Z'))).toISOString(), '2026-02-28T00:00:00.000Z')
    assert.equal(new Date(lastFeb.next(Date.parse('2028-01-01T00:00:00Z'))).toISOString(), '2028-02-29T00:00:00.000Z')
  })

  it('handles DST Spring-Forward gap and Fall-Back fold without double-firing a daily 02:30 cron job', () => {
    const nightly = new CronSchedule('30 2 * * *', { timeZone: 'Europe/Malta' })

    // Across Spring-Forward (2026-03-29 02:30 does not exist -> coalesces cleanly to 03:00 gap boundary or skips per policy; default 'coalesce' fires once at 03:00 CEST = 01:00Z)
    const springRuns = nightly.take(3, { after: Date.parse('2026-03-28T00:00:00Z') })
    assert.equal(formatIxdtf(springRuns[0], 'Europe/Malta'), '2026-03-28T02:30:00.000+01:00[Europe/Malta]')
    assert.equal(formatIxdtf(springRuns[1], 'Europe/Malta'), '2026-03-29T03:00:00.000+02:00[Europe/Malta]')
    assert.equal(formatIxdtf(springRuns[2], 'Europe/Malta'), '2026-03-30T02:30:00.000+02:00[Europe/Malta]')

    // Across Fall-Back (2026-10-25 02:30 happens twice -> MUST fire ONLY ONCE on the first occurrence +02:00!)
    const fallRuns = nightly.take(3, { after: Date.parse('2026-10-24T00:00:00Z') })
    assert.equal(formatIxdtf(fallRuns[0], 'Europe/Malta'), '2026-10-24T02:30:00.000+02:00[Europe/Malta]')
    assert.equal(formatIxdtf(fallRuns[1], 'Europe/Malta'), '2026-10-25T02:30:00.000+02:00[Europe/Malta]')
    assert.equal(formatIxdtf(fallRuns[2], 'Europe/Malta'), '2026-10-26T02:30:00.000+01:00[Europe/Malta]')
  })

  it('generates RFC 5545 RRULE recurrences via synchronous Iterator and Excludes EXDATEs', () => {
    const rule = new RRuleSchedule({
      dtstart: '2026-12-21T10:00:00+01:00[Europe/Malta]', // Monday
      rrule: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE,FR;COUNT=4',
      exdates: ['2026-12-23T10:00:00+01:00[Europe/Malta]'] // Skip Wednesday!
    })

    const out = [...rule].map((ms) => formatIxdtf(ms, 'Europe/Malta'))
    assert.deepEqual(out, [
      '2026-12-21T10:00:00.000+01:00[Europe/Malta]', // Mon
      '2026-12-25T10:00:00.000+01:00[Europe/Malta]', // Fri (Wed excluded!)
      '2026-12-28T10:00:00.000+01:00[Europe/Malta]'  // Mon (4th candidate generated, 3 yielded after EXDATE)
    ])
  })
})
