# tz60

Zero-dependency IANA time zones, RFC 9557 (IXDTF) timestamps, ISO-8601 durations, a DST-safe 5/6-field cron and an RFC 5545 `RRULE` engine for Node.js ≥ 22. It uses V8's own `Intl.DateTimeFormat` zone tables, so there's no tzdata bundled.

```sh
npm install tz60
```

## Time zones

```js
import { epochMsToZoned, getOffsetSeconds, zonedToEpochMs } from 'tz60'

getOffsetSeconds(Date.now(), 'Asia/Kathmandu') // 20700 (+05:45)

const wall = { year: 2026, month: 10, day: 25, hour: 2, minute: 30 }
zonedToEpochMs(wall, 'Europe/Malta', { disambiguation: 'earlier' }) // 00:30Z (+02:00)
zonedToEpochMs(wall, 'Europe/Malta', { disambiguation: 'reject' })  // throws ERR_AMBIGUOUS_TIME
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
p.epochMs; p.timeZone; p.offsetSeconds; p.tags['u-ca']
formatIxdtf(p.epochMs, 'Europe/Malta') // '2026-12-20T22:18:05.123+01:00[Europe/Malta]'
```

- **`offset` option:** `'reject'` (the default) throws `ERR_OFFSET_MISMATCH` when the numeric offset isn't valid for the `[zone]` at that wall time. `'prefer'`, `'use'` and `'ignore'` are also accepted.
- **Critical extensions:** an unknown `[!key=value]` tag throws `ERR_CRITICAL_EXTENSION`.

## Durations

```js
import { parseDuration, formatDuration, addZonedDuration, diffZoned } from 'tz60'

addZonedDuration(t, 'P1D', 'Europe/Malta')   // same wall time the next day (23 h across spring-forward)
addZonedDuration(t, 'PT24H', 'Europe/Malta') // exactly 24 elapsed hours
addZonedDuration(jan31, 'P1M')               // clamps to Feb 28 (or Feb 29 in leap years)
diffZoned(a, b, 'hours')                     // exact units; years..days count wall-clock calendar units
```

## Cron

```js
import { CronSchedule, CronTimer } from 'tz60'

const job = new CronSchedule('15 30 14 * * FRI#3', { timeZone: 'Europe/Malta' })
job.next(); job.prev(); job.take(5); job.matches(ms); for (const t of job) break

using timer = new CronTimer('*/5 * * * *', (at) => work(at), { timeZone: 'UTC' }).start()
```

- **Syntax:** 5 or 6 fields, `*`, `,`, `-`, `/`, `JAN..DEC`, `SUN..SAT` (both `0` and `7` mean Sunday), and the `@daily`/`@hourly`/`@weekly`/`@monthly`/`@yearly` shortcuts.
- **`L`:** last day of the month. `L-2` is two days before it, `LW` is the last weekday, and `5L`/`FRIL` is the last Friday.
- **`W`:** nearest weekday that stays inside the month (`1W` on a Saturday fires Monday the 3rd).
- **`#`:** Nth weekday of the month (`FRI#3`).
- **Day matching:** when both day-of-month and day-of-week are restricted, either one can match (OR). If one of them is `*`, only the other applies.
- **DST gaps:** `dstGap: 'coalesce'` (the default) fires once at the transition instant. `'skip'` drops that run.
- **DST folds:** a fixed hour like `30 2 * * *` fires once, on the first pass. Wildcard or step hours (`0 * * * *`) fire in both real hours.
- **`CronTimer`:** re-arms against the absolute next run time so it doesn't drift. Its timer is unref'd by default, and it emits `'tick'` and `'error'`.

## RRULE

```js
import { RRuleSchedule } from 'tz60'

const rule = new RRuleSchedule({
  dtstart: '2026-12-21T10:00:00+01:00[Europe/Malta]',
  rrule: 'FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=4',
  exdates: ['2026-12-23T10:00:00+01:00[Europe/Malta]']
})
;[...rule]; rule.take(10); rule.between(start, end)
```

- **Supported:** `FREQ` from `SECONDLY` to `YEARLY`, plus `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY` (including `1MO` and `-1FR`), `BYMONTH`, `BYMONTHDAY` (including `-1`), `BYHOUR`, `BYMINUTE`, `BYSECOND` and `WKST`.
- **Daily and coarser** frequencies keep the wall-clock time across DST changes.
- **Sub-daily** frequencies step by exact elapsed time.
- **`COUNT`** counts occurrences before `exdates` are removed, as RFC 5545 specifies.

## Errors

Every failure throws a `TzError` with a stable `code`: `ERR_INVALID_TIMEZONE`, `ERR_INVALID_IXDTF`, `ERR_CRITICAL_EXTENSION`, `ERR_OFFSET_MISMATCH`, `ERR_AMBIGUOUS_TIME`, `ERR_NONEXISTENT_TIME`, `ERR_INVALID_DURATION`, `ERR_INVALID_CRON` or `ERR_INVALID_RRULE`.

## Development

```sh
npm test          # node --test, including TZ=<zone> date libc cross-checks
npm run coverage  # requires at least 95% line and function coverage
npm run lint      # neostandard
npm run bench
```

## License

MIT © Ivo von Putzer Reibegg <ivo.putzer@gmail.com>
