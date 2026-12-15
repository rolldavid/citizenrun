// Texas's legal holidays, the calendar every family of the state computes with (D-950, D-951).
// They are the base module's: the national holidays Election Code § 1.006(f)(1) adopts, with the
// day taken in lieu of one that falls on a Sunday, and the state holidays of Government Code
// § 662.003(b)(1) to (6) that § 1.006(f)(2) names. The base keeps them, so the calendar is one.
import type { StateHolidays } from '../../compose.ts';
import { txBaseRules } from './base.ts';

/** The calendar of `year` (2022 to 2100), each holiday with its citation. */
export const txHolidays: StateHolidays = (year) => txBaseRules.holidays(year);
