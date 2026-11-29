/**
 * Pure calendar helpers. Dates are always strings: `YYYY-MM-DD` for days and
 * `YYYY-MM` for months. No `Date` objects are used, so results never depend on
 * the host time zone.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTH_RE = /^(\d{4})-(\d{2})$/

export interface YMD {
  y: number
  m: number
  d: number
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

export function daysInMonth(y: number, m: number): number {
  if (m === 2) return isLeapYear(y) ? 29 : 28
  return [4, 6, 9, 11].includes(m) ? 30 : 31
}

/** True when `s` is a real calendar date in `YYYY-MM-DD` form. */
export function isValidDate(s: string): boolean {
  const match = DATE_RE.exec(s)
  if (!match) return false
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)
}

/** True when `s` is a real month in `YYYY-MM` form. */
export function isValidMonth(s: string): boolean {
  const match = MONTH_RE.exec(s)
  if (!match) return false
  const m = Number(match[2])
  return m >= 1 && m <= 12
}

export function parseDate(s: string): YMD {
  if (!isValidDate(s)) throw new Error(`Invalid date "${s}" (expected YYYY-MM-DD)`)
  return { y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)), d: Number(s.slice(8, 10)) }
}

export function formatDate(y: number, m: number, d: number): string {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`
}

export function formatMonth(y: number, m: number): string {
  return `${pad(y, 4)}-${pad(m)}`
}

/** `YYYY-MM-DD` → `YYYY-MM`. */
export function monthOf(date: string): string {
  return date.slice(0, 7)
}

function parseMonth(month: string): { y: number; m: number } {
  if (!isValidMonth(month)) throw new Error(`Invalid month "${month}" (expected YYYY-MM)`)
  return { y: Number(month.slice(0, 4)), m: Number(month.slice(5, 7)) }
}

/** Adds `n` (possibly negative) months to a `YYYY-MM` month. */
export function addMonthsToMonth(month: string, n: number): string {
  const { y, m } = parseMonth(month)
  const idx = y * 12 + (m - 1) + n
  return formatMonth(Math.floor(idx / 12), (idx % 12 + 12) % 12 + 1)
}

/** Number of months from `a` to `b` (`b − a`). */
export function monthDiff(a: string, b: string): number {
  const pa = parseMonth(a)
  const pb = parseMonth(b)
  return (pb.y - pa.y) * 12 + (pb.m - pa.m)
}

export function firstDayOfMonth(month: string): string {
  return `${month}-01`
}

export function lastDayOfMonth(month: string): string {
  const { y, m } = parseMonth(month)
  return formatDate(y, m, daysInMonth(y, m))
}

/**
 * Adds `n` months to `date` keeping its day of month, clamped to the last day
 * when the target month is shorter (31 → 30/28/29).
 */
export function addMonthsClamped(date: string, n: number): string {
  const { d } = parseDate(date)
  const month = addMonthsToMonth(monthOf(date), n)
  const { y, m } = parseMonth(month)
  return formatDate(y, m, Math.min(d, daysInMonth(y, m)))
}

/** Days since 1970-01-01 (proleptic Gregorian), H. Hinnant's algorithm. */
export function toEpochDays(date: string): number {
  const { y: y0, m, d } = parseDate(date)
  const y = m <= 2 ? y0 - 1 : y0
  const era = Math.floor(y / 400)
  const yoe = y - era * 400
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

export function fromEpochDays(days: number): string {
  const z = days + 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365)
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1
  const m = mp < 10 ? mp + 3 : mp - 9
  const y = yoe + era * 400 + (m <= 2 ? 1 : 0)
  return formatDate(y, m, d)
}

export function addDays(date: string, n: number): string {
  return fromEpochDays(toEpochDays(date) + n)
}

/** `b − a` in days. */
export function dayDiff(a: string, b: string): number {
  return toEpochDays(b) - toEpochDays(a)
}

/** Normalises Firefly ISO-8601 timestamps (`2026-04-15T00:00:00+02:00`) to `YYYY-MM-DD`. */
export function toDateOnly(s: string): string {
  return s.slice(0, 10)
}

/** Day of week of a `YYYY-MM-DD` date: 0 = Sunday … 6 = Saturday (1970-01-01 was a Thursday). */
export function dayOfWeek(date: string): number {
  return (((toEpochDays(date) + 4) % 7) + 7) % 7
}

/**
 * Last business day of a `YYYY-MM` month: the last day that is Monday–Friday
 * and not in `holidays` (`YYYY-MM-DD`). Steps back from the end of the month.
 */
export function lastBusinessDay(month: string, holidays: readonly string[] = []): string {
  const skip = new Set(holidays)
  let d = lastDayOfMonth(month)
  for (;;) {
    const dow = dayOfWeek(d)
    if (dow !== 0 && dow !== 6 && !skip.has(d)) return d
    d = addDays(d, -1)
  }
}
