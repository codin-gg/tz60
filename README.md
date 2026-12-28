# tz60
[![ci](https://img.shields.io/github/actions/workflow/status/codin-gg/tz60/ci.yml?style=flat-square&label=ci)](https://github.com/codin-gg/tz60/actions/workflows/ci.yml)
[![cd](https://img.shields.io/github/actions/workflow/status/codin-gg/tz60/cd.yml?style=flat-square&label=cd)](https://github.com/codin-gg/tz60/actions/workflows/cd.yml)
[![dependencies](https://img.shields.io/badge/dependencies-0-blue.svg?style=flat-square&colorB=44CC11)](package.json)
[![linter](https://img.shields.io/badge/style-neostandard-brightgreen.svg?style=flat-square)](https://github.com/neostandard/neostandard)
[![coverage](https://img.shields.io/coverallsCoverage/github/codin-gg/tz60?branch=main&style=flat-square)](https://coveralls.io/github/codin-gg/tz60?branch=main)
[![node](https://img.shields.io/badge/node-22%2B-blue.svg?style=flat-square)](https://nodejs.org/docs/latest-v22.x/api)
[![version](https://img.shields.io/npm/v/tz60.svg?style=flat-square&colorB=007EC6)](https://www.npmjs.com/package/tz60)
[![license](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square&colorB=007EC6)](https://spdx.org/licenses/MIT)

Zero-dependency IANA time zones, RFC 9557 (IXDTF) timestamps, ISO-8601 durations, a DST-safe 5/6-field cron and an RFC 5545 `RRULE` engine for Node.js ≥ 22. It uses V8's own `Intl.DateTimeFormat` zone tables, so there's no tzdata bundled.

```sh
npm install tz60
```

## Time zones

```js
import { epochMsToZoned, getOffsetSeconds, zonedToEpochMs } from 'tz60'

getOffsetSeconds(Date.now(), 'Asia/Kathmandu') // => 20700
epochMsToZoned(Date.UTC(2026, 9, 25, 0, 30), 'Europe/Malta').hour // => 2

const wall = { year: 2026, month: 10, day: 25, hour: 2, minute: 30 } // happens twice in Malta
new Date(zonedToEpochMs(wall, 'Europe/Malta')).toISOString() // => '2026-10-25T00:30:00.000Z'
new Date(zonedToEpochMs(wall, 'Europe/Malta', { disambiguation: 'later' })).toISOString() // => '2026-10-25T01:30:00.000Z'
```

`zonedToEpochMs` looks for every instant whose wall clock matches the input. It probes the offset ±36 h around a naive UTC guess and refines it with a fixed-point step, which keeps it correct for 30-minute shifts (`Australia/Lord_Howe`) and 45-minute offsets (`Pacific/Chatham`).

- **Fold** (fall-back, the wall time happens twice): `'compatible'` and `'earlier'` pick the first instant, `'later'` picks the second, `'reject'` throws.
- **Gap** (spring-forward, the wall time never happens): `'compatible'` and `'later'` move forward by the gap length, `'earlier'` moves back by it, `'reject'` throws `ERR_NONEXISTENT_TIME`.
- **Default** is `'compatible'` everywhere (`zonedToEpochMs`, `parseIxdtf`, `addZonedDuration`, `RRuleSchedule`), matching TC39 Temporal and RFC 5545: the earlier instant on folds, the later one on gaps.

Each zone gets one `Intl.DateTimeFormat`, kept in an LRU cache. Building a new formatter on every call is about 10× slower (see `npm run bench`).

## RFC 9557 / IXDTF

```js
import { parseIxdtf, formatIxdtf } from 'tz60'

const p = parseIxdtf('2026-12-20T22:18:05.123+01:00[Europe/Malta][u-ca=iso8601]')
p.epochMs // => 1797801485123
p.timeZone // => 'Europe/Malta'
p.offsetSeconds // => 3600
p.tags['u-ca'] // => 'iso8601'
formatIxdtf(p.epochMs, 'Europe/Malta') // => '2026-12-20T22:18:05.123+01:00[Europe/Malta]'
parseIxdtf('2026-12-20T21:18:05Z[Europe/Malta]').hour // => 22
```

- **`offset` option:** `'reject'` (the default) throws `ERR_OFFSET_MISMATCH` when the numeric offset isn't valid for the `[zone]` at that wall time. `'prefer'`, `'use'` and `'ignore'` are also accepted.
- **Critical extensions:** an unknown `[!key=value]` tag throws `ERR_CRITICAL_EXTENSION`.
- **`Z` / `-00:00`:** the UTC instant is authoritative under every `offset` mode; with a `[zone]`, the returned wall fields and `offsetSeconds` are projected into that zone.
- **Ranges:** `:60` leap seconds, `24:00` and impossible dates (`2026-02-29`, `2026-04-31`) throw `ERR_INVALID_IXDTF`.

## Durations

```js
import { parseDuration, formatDuration, addZonedDuration, diffZoned } from 'tz60'

const t = Date.parse('2026-03-28T08:00:00Z') // 09:00 in Malta, the day before spring-forward
formatDuration(parseDuration('-P1Y2M3DT4H5M6.25S')) // => '-P1Y2M3DT4H5M6.25S'
addZonedDuration(t, 'P1D', 'Europe/Malta') - t // => 23 * 3_600_000
addZonedDuration(t, 'PT24H', 'Europe/Malta') - t // => 24 * 3_600_000
new Date(addZonedDuration(Date.parse('2028-01-31T12:00:00Z'), 'P1M')).toISOString() // => '2028-02-29T12:00:00.000Z'
diffZoned(t, addZonedDuration(t, 'P1D', 'Europe/Malta'), 'hours') // => 23
```

## Cron

```js
import { CronSchedule, CronTimer, formatIxdtf } from 'tz60'

const job = new CronSchedule('15 30 14 * * FRI#3', { timeZone: 'Europe/Malta' })
const [first, second] = job.take(2, { after: Date.parse('2026-01-01T00:00:00Z') })
formatIxdtf(first, 'Europe/Malta') // => '2026-01-16T14:30:15.000+01:00[Europe/Malta]'
job.prev(second) // => first
job.next(first) // => second
job.matches(first) // => true
for (const t of job) { console.log(new Date(t)); break } // lazy, infinite iterator starting now

const timer = new CronTimer('*/5 * * * *', (at) => console.log('tick', at), { timeZone: 'UTC' }).start()
timer.stop() // or `using timer = ...` (Node 24+) to stop it on scope exit
```

- **Syntax:** 5 or 6 fields, `*`, `,`, `-`, `/`, `JAN..DEC`, `SUN..SAT` (both `0` and `7` mean Sunday), and the `@daily`/`@hourly`/`@weekly`/`@monthly`/`@yearly` shortcuts.
- **`L`:** last day of the month. `L-2` is two days before it, `LW` is the last weekday, and `5L`/`FRIL` is the last Friday.
- **`W`:** nearest weekday that stays inside the month (`1W` on a Saturday fires Monday the 3rd).
- **`#`:** Nth weekday of the month (`FRI#3`).
- **Day matching:** when both day-of-month and day-of-week are restricted, either one can match (OR). If one of them is `*`, only the other applies.
- **DST gaps:** `dstGap: 'coalesce'` (the default) fires once at the transition instant. `'skip'` drops that run.
- **DST folds:** a fixed hour like `30 2 * * *` fires once, on the first pass. Wildcard or step hours (`0 * * * *`) fire in both real hours.
- **Impossible schedules** such as `0 0 31 2 *` or `0 0 31 4,6,9,11 *` throw `ERR_UNSATISFIABLE_SCHEDULE` at construction; every search is bounded by one 400-year Gregorian cycle, so a schedule that only matches skipped DST gaps (`30 2 * 3 SUN#2` in New York with `dstGap: 'skip'`) returns `null` instead of spinning.
- **`CronTimer`:** re-arms against the absolute next run time so it doesn't drift. Its timer is unref'd by default, it emits `'tick'` and `'error'`, and sleeps longer than setTimeout's 2³¹−1 ms limit (~24.8 days) are chunked.

## RRULE

```js
import { RRuleSchedule, formatIxdtf } from 'tz60'

const rule = new RRuleSchedule({
  dtstart: '2026-12-21T10:00:00+01:00[Europe/Malta]',
  rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=4',
  exdates: ['2026-12-23T10:00:00+01:00[Europe/Malta]']
})
const days = [...rule].map((ms) => formatIxdtf(ms, 'Europe/Malta').slice(0, 10))
days // => ['2026-12-21', '2026-12-25', '2026-12-28']
rule.take(2).length // => 2
rule.between(Date.parse('2026-12-24T00:00:00Z'), Date.parse('2026-12-31T00:00:00Z')).length // => 2
```

- **Supported:** `FREQ` from `SECONDLY` to `YEARLY`, plus `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY` (including `1MO` and `-1FR`), `BYMONTH`, `BYMONTHDAY` (including `-1`), `BYHOUR`, `BYMINUTE`, `BYSECOND` and `WKST`.
- **Daily and coarser** frequencies keep the wall-clock time across DST changes.
- **Sub-daily** frequencies step by exact elapsed time.
- **`COUNT`** counts occurrences before `exdates` are removed, as RFC 5545 specifies.
- **Unsatisfiable rules** (`FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30`) throw `ERR_UNSATISFIABLE_SCHEDULE`; iteration stops after a full 400-year cycle without an occurrence.

## Errors

Every failure throws a `TzError` with a stable `code`: `ERR_INVALID_TIMEZONE`, `ERR_INVALID_IXDTF`, `ERR_CRITICAL_EXTENSION`, `ERR_OFFSET_MISMATCH`, `ERR_AMBIGUOUS_TIME`, `ERR_NONEXISTENT_TIME`, `ERR_INVALID_DURATION`, `ERR_INVALID_CRON`, `ERR_INVALID_RRULE` or `ERR_UNSATISFIABLE_SCHEDULE`.

## Development

```sh
npm test      # node --test, including TZ=<zone> date libc cross-checks
npm run lcov  # gates >= 99% lines, >= 94% branches, >= 98% functions and writes lcov.info
npm run lint  # neostandard
npm run bench
```

## License

MIT © Ivo von Putzer Reibegg <ivo.putzer@gmail.com>
