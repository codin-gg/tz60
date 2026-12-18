import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  TzError,
  ERROR_CODES,
  isLeapYear,
  daysInMonth,
  dayOfWeek,
  addCalendarDays,
  addCalendarMonths,
  isValidTimeZone,
  epochMsToZoned,
  getOffsetSeconds,
  getPossibleEpochMs,
  zonedToEpochMs
} from '../index.js'
import { LruCache } from '../lib/lru.js'
import { nextTransition, prevTransition } from '../lib/transitions.js'

const ZONES = ['Europe/Malta', 'America/New_York', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'Pacific/Chatham', 'Pacific/Marquesas']

describe('calendar, cache and zone engine', () => {
  it('computes proleptic gregorian calendar facts', () => {
    assert.equal(isLeapYear(2000), true)
    assert.equal(isLeapYear(1900), false)
    assert.equal(isLeapYear(2028), true)
    assert.equal(daysInMonth(2026, 2), 28)
    assert.equal(daysInMonth(2028, 2), 29)
    assert.equal(daysInMonth(2026, 4), 30)
    assert.equal(dayOfWeek(2026, 11, 1), 0)
    assert.equal(dayOfWeek(2027, 5, 1), 6)
    assert.equal(dayOfWeek(1, 1, 1), 1)
    assert.deepEqual(addCalendarDays(2026, 12, 31, 1), { year: 2027, month: 1, day: 1 })
    assert.deepEqual(addCalendarMonths(2026, 3, 31, -1), { year: 2026, month: 2, day: 28 })
    assert.deepEqual(addCalendarMonths(2026, 1, 15, 25), { year: 2028, month: 2, day: 15 })
  })

  it('evicts the least recently used entry', () => {
    const lru = new LruCache(2)
    lru.set('a', 1).set('b', 2)
    assert.equal(lru.get('a'), 1)
    lru.set('c', 3)
    assert.equal(lru.has('b'), false)
    assert.equal(lru.has('a'), true)
    assert.equal(lru.get('missing'), undefined)
    assert.equal(lru.size, 2)
    lru.clear()
    assert.equal(lru.size, 0)
  })

  it('validates time zones and exposes stable error codes', () => {
    assert.equal(isValidTimeZone('Europe/Malta'), true)
    assert.equal(isValidTimeZone('+05:30'), true)
    assert.equal(isValidTimeZone('Mars/Olympus'), false)
    assert.equal(isValidTimeZone(''), false)
    assert.equal(isValidTimeZone(42), false)
    assert.throws(() => epochMsToZoned(0, 'Mars/Olympus'), (err) => err instanceof TzError && err.code === ERROR_CODES.ERR_INVALID_TIMEZONE)
    assert.throws(() => epochMsToZoned(NaN, 'UTC'), TypeError)
    assert.throws(() => zonedToEpochMs({ month: 1 }, 'UTC'), TypeError)
    assert.throws(() => zonedToEpochMs({ year: 2026, day: Infinity }, 'UTC'), TypeError)
    assert.throws(() => zonedToEpochMs({ year: 2026 }, 'UTC', { disambiguation: 'nope' }), RangeError)
    assert.equal(new TzError('x', 'ERR_INVALID_CRON').name, 'TzError')
  })

  it('never renders midnight as hour 24 and handles BC years and LMT offsets', () => {
    assert.equal(epochMsToZoned(Date.UTC(2026, 0, 1), 'UTC').hour, 0)
    assert.equal(epochMsToZoned(Date.UTC(2025, 11, 31, 23), 'Europe/Malta').hour, 0)
    const bc = new Date(0)
    bc.setUTCFullYear(-50, 0, 1)
    assert.equal(epochMsToZoned(bc.getTime(), 'UTC').year, -50)
    assert.equal(getOffsetSeconds(Date.UTC(1800, 0, 1), 'Europe/Malta'), 3484)
    assert.equal(epochMsToZoned(-1, 'UTC').millisecond, 999)
  })

  it('round-trips every 7 hours of 2026 through sub-hour and negative offset zones', () => {
    for (const tz of ZONES) {
      for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 7 * 3_600_000 + 17_000) {
        const wall = epochMsToZoned(t, tz)
        const candidates = getPossibleEpochMs(wall, tz)
        assert.ok(candidates.includes(t), `${tz} @${t}`)
        assert.equal(zonedToEpochMs(wall, tz, { disambiguation: candidates.at(-1) === t ? 'later' : 'earlier' }), t)
      }
    }
  })

  it('resolves 30-minute Lord Howe gaps and folds and balances overflowing fields', () => {
    const fold = getPossibleEpochMs({ year: 2026, month: 4, day: 5, hour: 1, minute: 45 }, 'Australia/Lord_Howe')
    assert.equal(fold[1] - fold[0], 1_800_000)
    const gap = { year: 2026, month: 10, day: 4, hour: 2, minute: 10 }
    assert.deepEqual(getPossibleEpochMs(gap, 'Australia/Lord_Howe'), [])
    assert.equal(epochMsToZoned(zonedToEpochMs(gap, 'Australia/Lord_Howe', { disambiguation: 'compatible' }), 'Australia/Lord_Howe').minute, 40)
    assert.equal(epochMsToZoned(zonedToEpochMs(gap, 'Australia/Lord_Howe', { disambiguation: 'earlier' }), 'Australia/Lord_Howe').hour, 1)
    assert.equal(zonedToEpochMs({ year: 2026, month: 13, day: 1 }, 'UTC'), Date.UTC(2027, 0, 1))
    assert.equal(zonedToEpochMs({ year: 2026, month: 3, day: 29, hour: 2, minute: 30 }, 'Europe/Malta'), Date.UTC(2026, 2, 29, 1, 30))
  })

  it('locates utc offset transitions forwards and backwards', () => {
    const from = Date.UTC(2026, 0, 1)
    const to = Date.UTC(2026, 11, 31)
    assert.equal(nextTransition(from, to, 'Europe/Malta'), Date.UTC(2026, 2, 29, 1))
    assert.equal(prevTransition(to, from, 'Europe/Malta'), Date.UTC(2026, 9, 25, 1))
    assert.equal(nextTransition(from, to, 'Asia/Kathmandu'), null)
    assert.equal(prevTransition(to, from, 'UTC'), null)
  })
})
