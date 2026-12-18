import { performance } from 'node:perf_hooks'
import {
  epochMsToZoned,
  getOffsetSeconds,
  zonedToEpochMs,
  parseIxdtf,
  formatIxdtf,
  addZonedDuration,
  CronSchedule,
  RRuleSchedule
} from '../index.js'

const ZONES = ['Europe/Malta', 'America/New_York', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'Pacific/Chatham']
const START = Date.UTC(2026, 0, 1)

function bench (name, iterations, fn) {
  for (let i = 0; i < Math.min(iterations, 1000); i++) fn(i) // warm-up
  const t0 = performance.now()
  for (let i = 0; i < iterations; i++) fn(i)
  const ms = performance.now() - t0
  const ops = Math.round(iterations / (ms / 1000))
  console.log(`${name.padEnd(42)} ${ops.toLocaleString('en-US').padStart(12)} ops/s  ${((ms * 1000) / iterations).toFixed(2).padStart(8)} µs/op`)
}

const at = (i) => START + i * 3_600_123
const tz = (i) => ZONES[i % ZONES.length]

console.log(`tz60 bench — node ${process.version}\n`)

bench('new Intl.DateTimeFormat per call (baseline)', 20_000, (i) => {
  new Intl.DateTimeFormat('en-US', { timeZone: tz(i), hourCycle: 'h23', hour: '2-digit' }).formatToParts(at(i))
})
bench('epochMsToZoned (cached formatter)', 200_000, (i) => epochMsToZoned(at(i), tz(i)))
bench('getOffsetSeconds', 200_000, (i) => getOffsetSeconds(at(i), tz(i)))
bench('zonedToEpochMs', 50_000, (i) => zonedToEpochMs({ year: 2026, month: 1 + (i % 12), day: 1 + (i % 28), hour: i % 24, minute: 30 }, tz(i)))
bench('parseIxdtf (with [zone] verification)', 50_000, () => parseIxdtf('2026-12-20T22:18:05.123+01:00[Europe/Malta][u-ca=iso8601]'))
bench('formatIxdtf', 100_000, (i) => formatIxdtf(at(i), tz(i)))
bench('addZonedDuration P1M2DT3H', 50_000, (i) => addZonedDuration(at(i), 'P1M2DT3H', tz(i)))

const nightly = new CronSchedule('30 2 * * *', { timeZone: 'Europe/Malta' })
const nthFriday = new CronSchedule('15 30 14 * * FRI#3', { timeZone: 'Australia/Lord_Howe' })
const quarterly = new CronSchedule('*/15 * * * *', { timeZone: 'Asia/Kathmandu' })
bench('CronSchedule.next  30 2 * * *', 20_000, (i) => nightly.next(at(i)))
bench('CronSchedule.next  15 30 14 * * FRI#3', 20_000, (i) => nthFriday.next(at(i)))
bench('CronSchedule.next  */15 * * * *', 50_000, (i) => quarterly.next(at(i)))
bench('CronSchedule.prev  30 2 * * *', 20_000, (i) => nightly.prev(at(i)))

const weekly = new RRuleSchedule({ dtstart: '2026-01-05T10:00:00[Europe/Malta]', rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=520' })
bench('RRuleSchedule 520 weekly occurrences', 50, () => [...weekly])
