import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { TzError, CronSchedule, CronTimer, RRuleSchedule, parseCron, parseRRule, formatIxdtf } from '../index.js'

const code = (expected) => (err) => err instanceof TzError && err.code === expected
const iso = (ms) => new Date(ms).toISOString()
const at = (s) => Date.parse(s)

describe('cron parser and schedule edge cases', () => {
  it('parses macros, names, wrapping ranges and rejects invalid expressions', () => {
    assert.deepEqual(parseCron('@weekly').dow.values, new Set([0]))
    assert.equal(parseCron('@hourly').hourRepeat, true)
    assert.deepEqual(parseCron('0 9 * jan-MAR,DEC FRI-MON').month, [1, 2, 3, 12])
    assert.deepEqual(parseCron('0 9 * * FRI-MON').dow.values, new Set([5, 6, 0, 1]))
    assert.deepEqual(parseCron('0 22-1 * * *').hour, [0, 1, 22, 23])
    assert.deepEqual(parseCron('0 0 L-2,LW * ?').dom.last, [2])
    assert.equal(parseCron('5 0 0 * * *').fields, 6)
    const bad = ['* * * *', '60 * * * *', '*/0 * * * *', '1-2-3 * * * *', '? * * * *', '*/x * * * *', '/5 * * * *',
      '@often', '0 0 * FOO *', '0 0 32W * *', '0 0 * * FRI#6', '0 0 * * L', '0 0 1,,2 * *', 42]
    for (const expr of bad) assert.throws(() => parseCron(expr), code('ERR_INVALID_CRON'), String(expr))
    assert.throws(() => new CronSchedule('* * * * *', { dstGap: 'maybe' }), code('ERR_INVALID_CRON'))
    assert.throws(() => new CronSchedule('* * * * *', { timeZone: 'Mars/Base' }), code('ERR_INVALID_TIMEZONE'))
  })

  it('evaluates L, LW, W, # and the dom/dow OR rule', () => {
    const lastFri = new CronSchedule('0 12 * * 5L')
    assert.equal(iso(lastFri.next(at('2026-01-01T00:00:00Z'))), '2026-01-30T12:00:00.000Z')
    const lw = new CronSchedule('0 12 LW * *')
    assert.equal(iso(lw.next(at('2026-05-01T00:00:00Z'))), '2026-05-29T12:00:00.000Z') // May 31 2026 is Sunday
    const w31 = new CronSchedule('0 0 31W * *')
    assert.equal(iso(w31.next(at('2026-05-01T00:00:00Z'))), '2026-05-29T00:00:00.000Z') // Sunday 31st -> Friday 29th
    const lMinus = new CronSchedule('0 0 L-1 * *')
    assert.equal(iso(lMinus.next(at('2026-02-01T00:00:00Z'))), '2026-02-27T00:00:00.000Z')
    const either = new CronSchedule('0 0 13 * FRI') // 13th OR any Friday
    assert.deepEqual(either.take(3, { after: at('2026-02-01T00:00:00Z') }).map(iso), [
      '2026-02-06T00:00:00.000Z', '2026-02-13T00:00:00.000Z', '2026-02-20T00:00:00.000Z'
    ])
    assert.equal(new CronSchedule('0 0 30 2 *').next(0), null)
    assert.equal(new CronSchedule('0 0 30 2 *').prev(0), null)
  })

  it('walks backwards symmetrically across dst gaps and folds', () => {
    const cases = [
      ['30 2 * * *', 'Europe/Malta'], ['*/15 * * * *', 'Europe/Malta'], ['*/15 2 * * *', 'Europe/Malta'],
      ['15 2 * * *', 'Australia/Lord_Howe'], ['45 1 * * *', 'Australia/Lord_Howe'], ['0 30 2 * * *', 'Europe/Malta', 'skip']
    ]
    for (const [expr, timeZone, dstGap] of cases) {
      const cron = new CronSchedule(expr, { timeZone, dstGap })
      for (const start of ['2026-03-28T00:00:00Z', '2026-04-04T00:00:00Z', '2026-10-03T00:00:00Z', '2026-10-24T00:00:00Z']) {
        const runs = cron.take(30, { after: at(start) })
        for (let i = runs.length - 1; i > 0; i--) assert.equal(cron.prev(runs[i]), runs[i - 1], `${expr} ${timeZone}`)
        for (const ms of runs) assert.equal(cron.matches(ms), true)
      }
    }
  })

  it('fires wildcard hours in both passes of a fold and honours dstGap skip', () => {
    const quarter = new CronSchedule('0 * * * *', { timeZone: 'Europe/Malta' })
    assert.deepEqual(quarter.take(3, { after: at('2026-10-24T23:30:00Z') }).map((ms) => formatIxdtf(ms, 'Europe/Malta')), [
      '2026-10-25T02:00:00.000+02:00[Europe/Malta]',
      '2026-10-25T02:00:00.000+01:00[Europe/Malta]',
      '2026-10-25T03:00:00.000+01:00[Europe/Malta]'
    ])
    const skip = new CronSchedule('30 2 * * *', { timeZone: 'Europe/Malta', dstGap: 'skip' })
    assert.equal(skip.timeZone, 'Europe/Malta')
    assert.equal(skip.dstGap, 'skip')
    assert.equal(skip.expression, '30 2 * * *')
    assert.equal(formatIxdtf(skip.next(at('2026-03-28T02:00:00Z')), 'Europe/Malta'), '2026-03-30T02:30:00.000+02:00[Europe/Malta]')
    assert.equal(skip.matches(at('2026-03-30T00:30:00.500Z')), false)
  })

  it('iterates lazily', () => {
    const everySecond = new CronSchedule('* * * * * *')
    const it = everySecond[Symbol.iterator]()
    const first = it.next().value
    assert.equal(it.next().value - first, 1000)
    assert.deepEqual([...everySecond.iterate({ after: 0, before: 3000 })], [1000, 2000])
    assert.ok(everySecond.prev() <= Date.now())
    assert.equal(everySecond.take(1).length, 1)
  })

  it('ticks a drift-free disposable CronTimer', async () => {
    const ticks = []
    const done = new Promise((resolve) => {
      const timer = new CronTimer('* * * * * *', (ms) => ticks.push(ms), { unref: false })
      timer.on('tick', (ms) => {
        assert.equal(ms % 1000, 0)
        assert.equal(timer.running, true)
        timer.stop()
        resolve(timer)
      })
      assert.equal(timer.start(), timer.start())
      assert.ok(timer.nextAt > Date.now() - 1000)
    })
    const timer = await done
    assert.equal(ticks.length, 1)
    assert.equal(timer.running, false)
    assert.equal(timer.nextAt, null)

    const errors = []
    const failing = new CronTimer(new CronSchedule('* * * * * *'), () => { throw new Error('boom') }, { unref: false })
    await new Promise((resolve) => {
      failing.on('error', (err) => { errors.push(err.message); failing[Symbol.dispose](); resolve() })
      failing.start()
    })
    assert.deepEqual(errors, ['boom'])
    assert.equal(failing.schedule.expression, '* * * * * *')
    const never = new CronTimer('0 0 30 2 *').start()
    assert.equal(never.running, false)
  })
})

describe('rrule parser and schedule edge cases', () => {
  const malta = (ms) => formatIxdtf(ms, 'Europe/Malta', { timeZoneName: 'never', fractionalSecondDigits: 0 })

  it('parses rule parts and rejects invalid rules', () => {
    const rule = parseRRule('RRULE:FREQ=MONTHLY;BYDAY=1MO,-1FR;BYMONTHDAY=-1,15,15;UNTIL=20261231T235959Z;WKST=SU;BYHOUR=9;BYMINUTE=0;BYSECOND=0')
    assert.deepEqual(rule.byDay, [{ n: 1, wd: 1 }, { n: -1, wd: 5 }])
    assert.deepEqual(rule.byMonthDay, [-1, 15])
    assert.equal(rule.wkst, 0)
    assert.equal(rule.until, Date.UTC(2026, 11, 31, 23, 59, 59))
    assert.equal(parseRRule('FREQ=DAILY;UNTIL=20261231', { timeZone: 'Europe/Malta' }).until, Date.UTC(2026, 11, 31, 22, 59, 59, 999))
    assert.equal(parseRRule('FREQ=DAILY;UNTIL=20261231T100000', { timeZone: 'Asia/Kathmandu' }).until, Date.UTC(2026, 11, 31, 4, 15))
    assert.equal(parseRRule('FREQ=DAILY;UNTIL=2026-12-31T10:00:00+01:00').until, Date.UTC(2026, 11, 31, 9))
    const bad = ['', 'FREQ=DAILY;COUNT=2;UNTIL=20260101', 'FREQ=WEEKLY;BYDAY=1MO', 'FREQ=DAILY;BYSETPOS=1', 'FREQ=DAILY;COUNT=0',
      'FREQ=HOURLY;FREQ=DAILY', 'FREQ=DAILY;BYDAY=0MO', 'FREQ=DAILY;BYMONTHDAY=0', 'FREQ=DAILY;UNTIL=x', 'FREQ=DAILY;INTERVAL',
      'FREQ=DAILY;WKST=XX', 'FREQ=DAILY;BYHOUR=-1', 'FREQ=NEVER', 'FREQ=DAILY;BYDAY=XX', 42]
    for (const str of bad) assert.throws(() => parseRRule(str), code('ERR_INVALID_RRULE'), String(str))
    assert.throws(() => new RRuleSchedule({ rrule: 'FREQ=DAILY' }), code('ERR_INVALID_RRULE'))
    assert.throws(() => new RRuleSchedule({ dtstart: 0, rrule: 'FREQ=DAILY', exdates: 'x' }), code('ERR_INVALID_RRULE'))
    assert.throws(() => new RRuleSchedule({ dtstart: 0, rrule: 'FREQ=DAILY', exdates: [{}] }), code('ERR_INVALID_RRULE'))
  })

  it('expands monthly, yearly, weekly and daily rules in wall-clock time', () => {
    const take = (opts, n) => new RRuleSchedule(opts).take(n).map(malta)
    assert.deepEqual(take({ dtstart: '2026-01-01T09:00:00[Europe/Malta]', rrule: 'FREQ=MONTHLY;BYDAY=-1FR;COUNT=3' }, 5), [
      '2026-01-30T09:00:00+01:00', '2026-02-27T09:00:00+01:00', '2026-03-27T09:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-01-31T09:00:00[Europe/Malta]', rrule: 'FREQ=MONTHLY;BYMONTH=1,3,4' }, 3), [
      '2026-01-31T09:00:00+01:00', '2026-03-31T09:00:00+02:00', '2027-01-31T09:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-01-01T00:00:00[Europe/Malta]', rrule: 'FREQ=YEARLY;BYMONTHDAY=13;BYDAY=FR' }, 3), [
      '2026-02-13T00:00:00+01:00', '2026-03-13T00:00:00+01:00', '2026-11-13T00:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-01-01T00:00:00[Europe/Malta]', rrule: 'FREQ=YEARLY;BYDAY=-1SU' }, 2), [
      '2026-12-27T00:00:00+01:00', '2027-12-26T00:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-01-01T00:00:00[Europe/Malta]', rrule: 'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU;BYHOUR=2;BYMINUTE=30' }, 1), [
      '2026-03-29T03:30:00+02:00' // 02:30 does not exist: resolved 'compatible'
    ])
    assert.deepEqual(take({ dtstart: '2028-02-29T08:00:00[Europe/Malta]', rrule: 'FREQ=YEARLY;INTERVAL=2' }, 2), [
      '2028-02-29T08:00:00+01:00', '2032-02-29T08:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-12-21T10:00:00[Europe/Malta]', rrule: 'FREQ=WEEKLY;BYDAY=SU,TU;WKST=SU;BYMONTH=12' }, 3), [
      '2026-12-22T10:00:00+01:00', '2026-12-27T10:00:00+01:00', '2026-12-29T10:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-03-27T09:00:00[Europe/Malta]', rrule: 'FREQ=DAILY;BYDAY=SA,SU;BYMONTHDAY=28,29,-1' }, 3), [
      '2026-03-28T09:00:00+01:00', '2026-03-29T09:00:00+02:00', '2026-05-31T09:00:00+02:00'
    ])
    assert.deepEqual(new RRuleSchedule({ dtstart: 0, rrule: 'FREQ=MONTHLY;BYMONTH=2;BYMONTHDAY=30' }).take(1), [])
  })

  it('steps sub-daily frequencies by exact elapsed time', () => {
    const take = (opts, n) => new RRuleSchedule(opts).take(n).map(malta)
    assert.deepEqual(take({ dtstart: '2026-10-25T01:00:00+02:00[Europe/Malta]', rrule: 'FREQ=HOURLY;COUNT=3' }, 5), [
      '2026-10-25T01:00:00+02:00', '2026-10-25T02:00:00+02:00', '2026-10-25T02:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-03-29T01:00:00[Europe/Malta]', rrule: 'FREQ=HOURLY;BYMINUTE=0,30;BYHOUR=1,3' }, 3), [
      '2026-03-29T01:00:00+01:00', '2026-03-29T01:30:00+01:00', '2026-03-29T03:00:00+02:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-01-01T00:00:00[Europe/Malta]', rrule: 'FREQ=MINUTELY;INTERVAL=15;BYHOUR=9;BYMINUTE=0,45;BYDAY=MO' }, 3), [
      '2026-01-05T09:00:00+01:00', '2026-01-05T09:45:00+01:00', '2026-01-12T09:00:00+01:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-01-01T00:00:07[Europe/Malta]', rrule: 'FREQ=SECONDLY;BYMONTH=6;BYHOUR=12;BYMINUTE=0;BYSECOND=0,30' }, 3), [
      '2026-06-01T12:00:00+02:00', '2026-06-01T12:00:30+02:00', '2026-06-02T12:00:00+02:00'
    ])
    assert.deepEqual(take({ dtstart: '2026-01-01T00:00:00[Europe/Malta]', rrule: 'FREQ=MINUTELY;BYSECOND=15,45;COUNT=3' }, 5), [
      '2026-01-01T00:00:15+01:00', '2026-01-01T00:00:45+01:00', '2026-01-01T00:01:15+01:00'
    ])
  })

  it('removes exdates and slices occurrences', () => {
    const daily = new RRuleSchedule({
      dtstart: Date.UTC(2026, 11, 21, 9),
      timeZone: 'Europe/Malta',
      rrule: 'FREQ=DAILY;UNTIL=20261231T235959Z',
      exdates: [Date.UTC(2026, 11, 22, 9), new Date(Date.UTC(2026, 11, 23, 9)), '2026-12-24T10:00:00[Europe/Malta]']
    })
    assert.equal(daily.timeZone, 'Europe/Malta')
    assert.equal(daily.dtstart, Date.UTC(2026, 11, 21, 9))
    assert.equal(daily.rule.freq, 'DAILY')
    assert.equal(daily.exdates.length, 3)
    assert.equal([...daily].length, 8)
    assert.deepEqual(daily.take(2).map(iso), ['2026-12-21T09:00:00.000Z', '2026-12-25T09:00:00.000Z'])
    assert.deepEqual(daily.take(0), [])
    assert.equal(daily.between(Date.UTC(2026, 11, 25, 9), Date.UTC(2026, 11, 27, 9)).length, 3)
    assert.equal(daily.between(Date.UTC(2026, 11, 25, 9), Date.UTC(2026, 11, 27, 9), { inclusive: false }).length, 1)
    assert.equal(iso(daily.next(Date.UTC(2026, 11, 30))), '2026-12-30T09:00:00.000Z')
    assert.equal(daily.next(Date.UTC(2027, 0, 1)), null)
  })
})
