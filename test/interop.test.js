import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { formatIxdtf, zonedToEpochMs } from '../index.js'

const hasDate = spawnSync('date', ['+%s'], { stdio: 'ignore' }).status === 0
const isBsdDate = spawnSync('date', ['-r', '0', '+%Y'], { stdio: 'ignore' }).status === 0

function osFormatEpoch (epochSec, tz) {
  const args = isBsdDate
    ? ['-r', String(epochSec), '+%Y-%m-%dT%H:%M:%S%z']
    : ['-d', `@${epochSec}`, '+%Y-%m-%dT%H:%M:%S%z']
  const res = spawnSync('date', args, {
    env: { ...process.env, TZ: tz },
    encoding: 'utf8'
  })
  assert.equal(res.status, 0)
  // Normalize +0100 -> +01:00 and -0930 -> -09:30
  return res.stdout.trim().replace(/([+-]\d{2})(\d{2})$/, '$1:$2')
}

describe('Native OS libc tzdata Interop (`TZ=<zone> date`)', () => {
  it('matches OS libc local wall-clock & sub-hour/negative UTC offsets across weird global zones', { skip: !hasDate }, () => {
    const zones = [
      'Europe/Malta',
      'America/New_York',
      'Asia/Kathmandu',      // +05:45 (45-minute offset!)
      'Australia/Lord_Howe', // +10:30 / +11:00 (30-minute DST shift!)
      'Pacific/Chatham',     // +12:45 / +13:45
      'Pacific/Marquesas'    // -09:30
    ]

    const probeEpochs = [
      1774746600, // March 2026
      1782000000, // June 2026
      1792891800, // Oct 2026
      1797800000  // Dec 2026
    ]

    for (const tz of zones) {
      for (const sec of probeEpochs) {
        const expectedPrefix = osFormatEpoch(sec, tz)
        const actual = formatIxdtf(sec * 1000, tz)
        // Strip `.000` ms and `[Zone]` suffix to compare `YYYY-MM-DDTHH:MM:SS±HH:MM`
        const normalizedActual = actual.replace('.000', '').replace(/\[.*$/, '')
        assert.equal(normalizedActual, expectedPrefix, `Mismatch for ${tz} at @${sec}`)

        // Round-trip back from wall components -> epochMs
        const [dPart, tPart] = expectedPrefix.slice(0, 19).split('T')
        const [year, month, day] = dPart.split('-').map(Number)
        const [hour, minute, second] = tPart.split(':').map(Number)
        const rtMs = zonedToEpochMs({ year, month, day, hour, minute, second }, tz)
        assert.equal(rtMs, sec * 1000)
      }
    }
  })
})
