/**
 * Minimal Map-backed least-recently-used cache.
 * Used to hold one `Intl.DateTimeFormat` per IANA zone: constructing a
 * formatter per call is ~100x slower than reusing a cached instance.
 */
export class LruCache {
  #max
  #map = new Map()

  constructor (max = 64) {
    this.#max = max
  }

  get size () {
    return this.#map.size
  }

  has (key) {
    return this.#map.has(key)
  }

  get (key) {
    if (!this.#map.has(key)) return undefined
    const value = this.#map.get(key)
    this.#map.delete(key)
    this.#map.set(key, value)
    return value
  }

  set (key, value) {
    this.#map.delete(key)
    this.#map.set(key, value)
    if (this.#map.size > this.#max) this.#map.delete(this.#map.keys().next().value)
    return this
  }

  clear () {
    this.#map.clear()
  }
}
