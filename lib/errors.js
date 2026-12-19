/**
 * Stable machine-readable error codes thrown by tz60.
 */
export const ERROR_CODES = Object.freeze({
  ERR_INVALID_TIMEZONE: 'ERR_INVALID_TIMEZONE',
  ERR_INVALID_IXDTF: 'ERR_INVALID_IXDTF',
  ERR_CRITICAL_EXTENSION: 'ERR_CRITICAL_EXTENSION',
  ERR_OFFSET_MISMATCH: 'ERR_OFFSET_MISMATCH',
  ERR_AMBIGUOUS_TIME: 'ERR_AMBIGUOUS_TIME',
  ERR_NONEXISTENT_TIME: 'ERR_NONEXISTENT_TIME',
  ERR_INVALID_DURATION: 'ERR_INVALID_DURATION',
  ERR_INVALID_CRON: 'ERR_INVALID_CRON',
  ERR_INVALID_RRULE: 'ERR_INVALID_RRULE',
  ERR_UNSATISFIABLE_SCHEDULE: 'ERR_UNSATISFIABLE_SCHEDULE'
})

/**
 * Error type for every failure raised by tz60, carrying a stable `code`.
 */
export class TzError extends Error {
  constructor (message, code) {
    super(message)
    this.name = 'TzError'
    this.code = code
  }
}
