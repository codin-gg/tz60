import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { zonedToEpochMs, parseIxdtf, addZonedDuration } from '../index.js'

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
