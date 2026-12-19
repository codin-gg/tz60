import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TzError, zonedToEpochMs, parseIxdtf, formatIxdtf, addZonedDuration } from '../index.js'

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
