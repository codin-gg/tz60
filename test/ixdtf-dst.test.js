import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseIxdtf,
  formatIxdtf,
  zonedToEpochMs,
  epochMsToZoned,
  getOffsetSeconds,
  TzError
} from '../index.js'

describe('tz60: RFC 9557 IXDTF & IANA DST Disambiguation', () => {
  it('parses and formats RFC 9557 IXDTF timestamps and rejects unknown critical [!... ] extensions', () => {
    const parsed = parseIxdtf('2026-12-20T22:18:05.123+01:00[Europe/Malta][u-ca=iso8601]')
    assert.equal(parsed.year, 2026)
    assert.equal(parsed.month, 12)
    assert.equal(parsed.day, 20)
    assert.equal(parsed.hour, 22)
    assert.equal(parsed.minute, 18)
    assert.equal(parsed.second, 5)
    assert.equal(parsed.millisecond, 123)
    assert.equal(parsed.offsetSeconds, 3600)
    assert.equal(parsed.timeZone, 'Europe/Malta')
    assert.equal(parsed.tags['u-ca'], 'iso8601')

    const formatted = formatIxdtf(parsed.epochMs, 'Europe/Malta')
    assert.equal(formatted, '2026-12-20T22:18:05.123+01:00[Europe/Malta]')

    // RFC 9557 Section 4.1: unknown critical suffix flag [!foo=bar] MUST be rejected
    assert.throws(
      () => parseIxdtf('2026-12-20T22:18:05+01:00[Europe/Malta][!x-unknown=1]'),
      (err) => err instanceof TzError && err.code === 'ERR_CRITICAL_EXTENSION'
    )

    // Offset mismatch against critical timezone [!Europe/Malta] when +05:00 is impossible
    assert.throws(
      () => parseIxdtf('2026-12-20T22:18:05+05:00[!Europe/Malta]', { offset: 'reject' }),
      (err) => err instanceof TzError && err.code === 'ERR_OFFSET_MISMATCH'
    )
  })

  it('resolves DST Fall-Back fold (2026-10-25 02:30 Europe/Malta) across earlier, later, compatible, and reject', () => {
    const wall = { year: 2026, month: 10, day: 25, hour: 2, minute: 30, second: 0 }

    const earlier = zonedToEpochMs(wall, 'Europe/Malta', { disambiguation: 'earlier' })
    const later = zonedToEpochMs(wall, 'Europe/Malta', { disambiguation: 'later' })
    const compat = zonedToEpochMs(wall, 'Europe/Malta', { disambiguation: 'compatible' })

    // Fold repeats 02:00..02:59 -> earlier is CEST (+02:00 = 00:30Z), later is CET (+01:00 = 01:30Z)
    assert.equal(later - earlier, 3_600_000)
    assert.equal(compat, earlier)
    assert.equal(getOffsetSeconds(earlier, 'Europe/Malta'), 7200)
    assert.equal(getOffsetSeconds(later, 'Europe/Malta'), 3600)

    assert.throws(
      () => zonedToEpochMs(wall, 'Europe/Malta', { disambiguation: 'reject' }),
      (err) => err instanceof TzError && err.code === 'ERR_AMBIGUOUS_TIME'
    )
  })

  it('resolves DST Spring-Forward gap (2026-03-29 02:30 Europe/Malta) across compatible, earlier, later, and reject', () => {
    const gap = { year: 2026, month: 3, day: 29, hour: 2, minute: 30, second: 0 }

    const compat = zonedToEpochMs(gap, 'Europe/Malta', { disambiguation: 'compatible' })
    const later = zonedToEpochMs(gap, 'Europe/Malta', { disambiguation: 'later' })
    const earlier = zonedToEpochMs(gap, 'Europe/Malta', { disambiguation: 'earlier' })

    // Spring forward skips 02:00->03:00: 'compatible'/'later' shifts forward by gap length (03:30 +02:00 = 01:30Z)
    // 'earlier' shifts back by gap length (01:30 +01:00 = 00:30Z)
    assert.equal(compat, later)
    assert.equal(epochMsToZoned(later, 'Europe/Malta').hour, 3)
    assert.equal(epochMsToZoned(later, 'Europe/Malta').minute, 30)
    assert.equal(epochMsToZoned(earlier, 'Europe/Malta').hour, 1)
    assert.equal(epochMsToZoned(earlier, 'Europe/Malta').minute, 30)

    assert.throws(
      () => zonedToEpochMs(gap, 'Europe/Malta', { disambiguation: 'reject' }),
      (err) => err instanceof TzError && err.code === 'ERR_NONEXISTENT_TIME'
    )
  })
})
