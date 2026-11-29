/**
 * Pure calendar helpers. Dates are always strings: `YYYY-MM-DD` for days and
 * `YYYY-MM` for months. No `Date` objects are used, so results never depend on
 * the host time zone.
 */
export interface YMD {
    y: number;
    m: number;
    d: number;
}
export declare function isLeapYear(y: number): boolean;
export declare function daysInMonth(y: number, m: number): number;
/** True when `s` is a real calendar date in `YYYY-MM-DD` form. */
export declare function isValidDate(s: string): boolean;
/** True when `s` is a real month in `YYYY-MM` form. */
export declare function isValidMonth(s: string): boolean;
export declare function parseDate(s: string): YMD;
export declare function formatDate(y: number, m: number, d: number): string;
export declare function formatMonth(y: number, m: number): string;
/** `YYYY-MM-DD` → `YYYY-MM`. */
export declare function monthOf(date: string): string;
/** Adds `n` (possibly negative) months to a `YYYY-MM` month. */
export declare function addMonthsToMonth(month: string, n: number): string;
/** Number of months from `a` to `b` (`b − a`). */
export declare function monthDiff(a: string, b: string): number;
export declare function firstDayOfMonth(month: string): string;
export declare function lastDayOfMonth(month: string): string;
/**
 * Adds `n` months to `date` keeping its day of month, clamped to the last day
 * when the target month is shorter (31 → 30/28/29).
 */
export declare function addMonthsClamped(date: string, n: number): string;
/** Days since 1970-01-01 (proleptic Gregorian), H. Hinnant's algorithm. */
export declare function toEpochDays(date: string): number;
export declare function fromEpochDays(days: number): string;
export declare function addDays(date: string, n: number): string;
/** `b − a` in days. */
export declare function dayDiff(a: string, b: string): number;
/** Normalises Firefly ISO-8601 timestamps (`2026-04-15T00:00:00+02:00`) to `YYYY-MM-DD`. */
export declare function toDateOnly(s: string): string;
/** Day of week of a `YYYY-MM-DD` date: 0 = Sunday … 6 = Saturday (1970-01-01 was a Thursday). */
export declare function dayOfWeek(date: string): number;
/**
 * Last business day of a `YYYY-MM` month: the last day that is Monday–Friday
 * and not in `holidays` (`YYYY-MM-DD`). Steps back from the end of the month.
 */
export declare function lastBusinessDay(month: string, holidays?: readonly string[]): string;
