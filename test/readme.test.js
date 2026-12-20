import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const indexUrl = new URL('../index.js', import.meta.url).href
const blocks = [...readme.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1])

/**
 * Turns `expression // => expected` lines into deep-equality assertions and
 * points `from 'tz60'` at the local package entry.
 */
function compile (code) {
  const body = code
    .replaceAll("from 'tz60'", `from '${indexUrl}'`)
    .split('\n')
    .map((line) => {
      const m = /^(.+?)\s*\/\/ => (.+)$/.exec(line)
      return m === null ? line : `assert.deepStrictEqual(${m[1]}, ${m[2]})`
    })
    .join('\n')
  return `import assert from 'node:assert'\n${body}`
}

describe('README snippets', () => {
  it('contains runnable js snippets', () => {
    assert.ok(blocks.length >= 5)
  })

  for (const [i, code] of blocks.entries()) {
    it(`runs snippet #${i + 1} and satisfies its // => claims`, () => {
      const res = spawnSync(process.execPath, ['--input-type=module', '-e', compile(code)], { encoding: 'utf8' })
      assert.equal(res.status, 0, `${code}\n${res.stderr}`)
    })
  }
})
