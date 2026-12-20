import { describe, it, mock, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { CronTimer, CronSchedule } from '../index.js'

const MAX_TIMEOUT_MS = 2 ** 31 - 1

describe('audit: CronTimer handle hygiene', () => {
  let sleeps
  let cleared
  let restore

  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-03-01T00:00:00Z') })
    const { setTimeout: mockedSet, clearTimeout: mockedClear } = globalThis
    sleeps = []
    cleared = []
    globalThis.setTimeout = (fn, delay) => {
      const handle = mockedSet(fn, delay)
      const sleep = { delay, unref: false, handle }
      const unref = handle.unref.bind(handle)
      handle.unref = () => { sleep.unref = true; return unref() }
      sleeps.push(sleep)
      return handle
    }
    globalThis.clearTimeout = (handle) => { cleared.push(handle); return mockedClear(handle) }
    restore = () => { globalThis.setTimeout = mockedSet; globalThis.clearTimeout = mockedClear }
  })

  afterEach(() => {
    restore()
    mock.timers.reset()
  })

  function advanceTo (target) {
    while (Date.now() < target) mock.timers.tick(Math.min(MAX_TIMEOUT_MS, target - Date.now()))
  }

  it('chunks a leap-day job ~2 years away into <= 2^31-1 ms sleeps and fires exactly once on time', () => {
    const target = Date.parse('2028-02-29T12:00:00Z')
    const ticks = []
    const timer = new CronTimer('0 12 29 2 *', (at) => ticks.push(at)).start()
    assert.equal(timer.nextAt, target)
    assert.equal(sleeps[0].delay, MAX_TIMEOUT_MS)
    advanceTo(target - 1)
    assert.deepEqual(ticks, [])
    assert.equal(timer.running, true)
    advanceTo(target)
    assert.deepEqual(ticks, [target])
    assert.ok(sleeps.length >= Math.ceil((target - Date.parse('2026-03-01T00:00:00Z')) / MAX_TIMEOUT_MS))
    assert.ok(sleeps.every((s) => s.delay >= 0 && s.delay <= MAX_TIMEOUT_MS), 'no TimeoutOverflowWarning-sized delay')
    assert.equal(timer.nextAt, Date.parse('2032-02-29T12:00:00Z'))
    timer.stop()
  })

  it('unrefs every sleep by default and keeps them referenced with unref: false', () => {
    const background = new CronTimer('*/5 * * * *').start()
    advanceTo(Date.now() + 15 * 60_000)
    assert.ok(sleeps.length >= 3 && sleeps.every((s) => s.unref))
    background.stop()
    sleeps.length = 0
    const foreground = new CronTimer('*/5 * * * *', null, { unref: false }).start()
    advanceTo(Date.now() + 15 * 60_000)
    assert.ok(sleeps.length >= 3 && sleeps.every((s) => !s.unref))
    foreground.stop()
  })

  it('clears its pending handle on stop() and [Symbol.dispose]() and can be restarted', () => {
    const ticks = []
    const timer = new CronTimer(new CronSchedule('* * * * *'), (at) => ticks.push(at)).start()
    const pending = sleeps.at(-1).handle
    timer.stop()
    assert.ok(cleared.includes(pending))
    assert.deepEqual([timer.running, timer.nextAt], [false, null])
    advanceTo(Date.now() + 5 * 60_000)
    assert.deepEqual(ticks, [])

    timer.start()
    assert.equal(timer.running, true)
    advanceTo(timer.nextAt)
    assert.equal(ticks.length, 1)
    const again = sleeps.at(-1).handle
    timer[Symbol.dispose]()
    assert.ok(cleared.includes(again))
    advanceTo(Date.now() + 5 * 60_000)
    assert.equal(ticks.length, 1)
    timer.stop() // idempotent
  })

  it('stops cleanly when a tick handler stops the timer', () => {
    const timer = new CronTimer('* * * * *', () => timer.stop()).start()
    advanceTo(Date.now() + 3 * 60_000)
    assert.equal(timer.running, false)
  })
})
