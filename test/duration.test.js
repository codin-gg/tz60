import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseDuration, formatDuration, addZonedDuration, diffZoned } from '../index.js'

describe('tz60: ISO-8601 Durations & DST-Aware Wall-Clock Math', () => {
  it('parses and formats signed and fractional ISO-8601 durations', () => {
    const d = parseDuration('-P1Y2M3DT4H5M6.25S')
    assert.deepEqual(d, {
      sign: -1,
      years: 1,
      months: 2,
      weeks: 0,
      days: 3,
      hours: 4,
      minutes: 5,
      seconds: 6,
      milliseconds: 250
    })
    assert.equal(formatDuration(d), '-P1Y2M3DT4H5M6.25S')
  })

  it('distinguishes calendar P1D (preserves 09:00 wall time across 23h DST day) from exact PT24H and clamps month-ends', () => {
    // 2026-03-28T09:00:00+01:00[Europe/Malta] -> next day crosses Spring-Forward (23-hour day!)
    const start = parseDuration ? new Date('2026-03-28T08:00:00.000Z').getTime() : 0

    const plus1CalendarDay = addZonedDuration(start, 'P1D', 'Europe/Malta')
    const plus24ExactHours = addZonedDuration(start, 'PT24H', 'Europe/Malta')

    // P1D lands on 09:00 CEST (+02:00) = 07:00Z (23 elapsed hours!)
    assert.equal(plus1CalendarDay - start, 23 * 3_600_000)
    // PT24H adds 24 exact hours = 08:00Z = 10:00 CEST!
    assert.equal(plus24ExactHours - start, 24 * 3_600_000)

    // Month-end clamping: 2026-01-31 + P1M -> 2026-02-28 (non-leap) and 2028-01-31 + P1M -> 2028-02-29 (leap)
    const jan31 = new Date('2026-01-31T12:00:00Z').getTime()
    const febEnd = addZonedDuration(jan31, 'P1M', 'UTC')
    assert.equal(new Date(febEnd).toISOString(), '2026-02-28T12:00:00.000Z')

    const leapJan31 = new Date('2028-01-31T12:00:00Z').getTime()
    const leapFebEnd = addZonedDuration(leapJan31, 'P1M', 'UTC')
    assert.equal(new Date(leapFebEnd).toISOString(), '2028-02-29T12:00:00.000Z')

    assert.equal(diffZoned(start, plus1CalendarDay, 'hours'), 23)
  })
})
