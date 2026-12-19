import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  TzError,
  parseIxdtf,
  formatIxdtf,
  parseOffset,
  formatOffset,
  parseDuration,
  formatDuration,
  addZonedDuration,
  diffZoned
} from '../index.js'

const code = (expected) => (err) => err instanceof TzError && err.code === expected

describe('ixdtf parser and formatter options', () => {
  it('parses offsets, Z instants, floating times and fallback zones', () => {
    assert.equal(parseOffset('+05:45'), 20700)
    assert.equal(parseOffset('-0930'), -34200)
    assert.equal(parseOffset('+01'), 3600)
    assert.equal(parseOffset('+24:00'), null)
    assert.equal(parseOffset('nope'), null)
    assert.equal(formatOffset(-34200), '-09:30')
    assert.equal(formatOffset(3484), '+00:58:04')

    const z = parseIxdtf('2026-12-20t22:18:05,5z[Europe/Malta]')
    assert.equal(z.utc, true)
    assert.equal(z.epochMs, Date.UTC(2026, 11, 20, 22, 18, 5, 500))
    assert.equal(parseIxdtf('2026-12-20').epochMs, Date.UTC(2026, 11, 20))
    assert.equal(parseIxdtf('2026-12-20T10:00', { timeZone: 'Asia/Kathmandu' }).epochMs, Date.UTC(2026, 11, 20, 4, 15))
    assert.equal(parseIxdtf('2026-12-20T10:00+01:00', { timeZone: 'Asia/Kathmandu' }).epochMs, Date.UTC(2026, 11, 20, 9))
    assert.throws(() => parseIxdtf('2026-12-31T23:59:60Z'), code('ERR_INVALID_IXDTF'))
    assert.equal(parseIxdtf('+012026-01-01T00:00Z').year, 12026)
    assert.equal(parseIxdtf('2026-01-01T00:00[!UTC]').critical, true)
    assert.equal(parseIxdtf('2026-01-01T00:00Z[x-foo=bar][u-ca=gregory]').calendar, 'gregory')
  })

  it('applies offset policies across a dst fold', () => {
    const later = '2026-10-25T02:30:00+01:00[Europe/Malta]'
    assert.equal(parseIxdtf(later).epochMs, Date.UTC(2026, 9, 25, 1, 30))
    assert.equal(parseIxdtf(later, { offset: 'prefer' }).epochMs, Date.UTC(2026, 9, 25, 1, 30))
    assert.equal(parseIxdtf(later, { offset: 'ignore' }).epochMs, Date.UTC(2026, 9, 25, 0, 30))
    assert.equal(parseIxdtf(later, { offset: 'ignore', disambiguation: 'later' }).epochMs, Date.UTC(2026, 9, 25, 1, 30))
    const wrong = '2026-12-20T22:18:05+05:00[Europe/Malta]'
    assert.equal(parseIxdtf(wrong, { offset: 'use' }).epochMs, Date.UTC(2026, 11, 20, 17, 18, 5))
    assert.equal(parseIxdtf(wrong, { offset: 'prefer' }).epochMs, Date.UTC(2026, 11, 20, 21, 18, 5))
    assert.throws(() => parseIxdtf(wrong), code('ERR_OFFSET_MISMATCH'))
    assert.throws(() => parseIxdtf(wrong, { offset: 'bogus' }), RangeError)
  })

  it('rejects malformed timestamps and annotations', () => {
    for (const bad of ['2026-13-01', '2026-02-29', '2026-01-01T24:00', '2026-01-01Z', '-000000-01-01', '2026-01-01T00:00+25:00', 'x', '2026-01-01T00:00[u-ca=x][UTC]', '2026-01-01T00:00[BAD=1]']) {
      assert.throws(() => parseIxdtf(bad), code('ERR_INVALID_IXDTF'), bad)
    }
    assert.throws(() => parseIxdtf(42), code('ERR_INVALID_IXDTF'))
    assert.throws(() => parseIxdtf('2026-01-01T00:00[Mars/Base]'), code('ERR_INVALID_TIMEZONE'))
    assert.throws(() => parseIxdtf('2026-01-01T00:00Z[!u-ca=hebrew]'), code('ERR_CRITICAL_EXTENSION'))
  })

  it('formats with zone, fraction and calendar options', () => {
    const t = Date.UTC(2026, 11, 20, 21, 18, 5, 120)
    assert.equal(formatIxdtf(t), '2026-12-20T21:18:05.120+00:00[UTC]')
    assert.equal(formatIxdtf(t, 'Pacific/Chatham', { fractionalSecondDigits: 0, timeZoneName: 'never' }), '2026-12-21T11:03:05+13:45')
    assert.equal(formatIxdtf(t, 'Europe/Malta', { fractionalSecondDigits: 2, timeZoneName: 'critical', calendarName: 'critical' }), '2026-12-20T22:18:05.12+01:00[!Europe/Malta][!u-ca=iso8601]')
    assert.equal(formatIxdtf(t, 'UTC', { calendarName: 'always' }).endsWith('[UTC][u-ca=iso8601]'), true)
    const bc = new Date(0)
    bc.setUTCFullYear(-5, 0, 1)
    assert.equal(formatIxdtf(bc.getTime(), 'UTC', { fractionalSecondDigits: 0 }), '-000005-01-01T00:00:00+00:00[UTC]')
  })
})

describe('duration codec and zoned arithmetic edge cases', () => {
  it('round-trips and validates durations', () => {
    assert.equal(formatDuration(parseDuration('P2W')), 'P2W')
    assert.equal(formatDuration(parseDuration('PT0S')), 'PT0S')
    assert.equal(formatDuration({ minutes: 90 }), 'PT90M')
    assert.equal(formatDuration({ seconds: 1, milliseconds: 1500 }), 'PT2.5S')
    assert.equal(formatDuration('P1Y'), 'P1Y')
    for (const bad of ['P', 'PT', 'P1DT', 'P1H', '1D', 'P1.5D', 7, null]) {
      assert.throws(() => typeof bad === 'string' ? parseDuration(bad) : formatDuration(bad), code('ERR_INVALID_DURATION'))
    }
    assert.throws(() => parseDuration(5), code('ERR_INVALID_DURATION'))
    assert.throws(() => formatDuration({ days: -1 }), code('ERR_INVALID_DURATION'))
  })

  it('adds negative and mixed durations and diffs calendar units', () => {
    const t = Date.parse('2026-03-31T10:00:00Z')
    assert.equal(new Date(addZonedDuration(t, '-P1M')).toISOString(), '2026-02-28T10:00:00.000Z')
    assert.equal(new Date(addZonedDuration(t, { weeks: 1, hours: 1 })).toISOString(), '2026-04-07T11:00:00.000Z')
    assert.equal(addZonedDuration(t, 'PT0.5S') - t, 500)
    const gapDay = Date.parse('2026-03-28T01:30:00Z') // 02:30 CET, next day 02:30 is in the gap
    assert.equal(new Date(addZonedDuration(gapDay, 'P1D', 'Europe/Malta')).toISOString(), '2026-03-29T01:30:00.000Z')
    assert.throws(() => addZonedDuration(gapDay, 'P1D', 'Europe/Malta', { disambiguation: 'reject' }), code('ERR_NONEXISTENT_TIME'))

    const a = Date.parse('2026-01-31T12:00:00Z')
    const b = Date.parse('2026-02-28T12:00:00Z')
    assert.equal(diffZoned(a, b, 'months'), 1)
    assert.equal(diffZoned(b, a, 'months'), 0)
    assert.equal(diffZoned(a, b, 'days'), 28)
    assert.equal(diffZoned(a, b, 'weeks'), 4)
    assert.equal(diffZoned(a, Date.parse('2030-01-30T12:00:00Z'), 'years'), 3)
    assert.equal(diffZoned(b, a, 'days', { timeZone: 'Europe/Malta' }), -28)
    assert.equal(diffZoned(Date.parse('2026-03-28T08:00:00Z'), Date.parse('2026-03-29T07:00:00Z'), 'days', 'Europe/Malta'), 1)
    assert.equal(diffZoned(0, 1500, 'seconds'), 1)
    assert.equal(diffZoned(1500, 0), -1500)
    assert.throws(() => diffZoned(0, 1, 'fortnights'), RangeError)
  })
})
