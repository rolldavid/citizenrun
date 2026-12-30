import { z } from 'zod';
import { MONTH_DAY_PATTERN, NO_DATE_REASONS } from '../constants/no-date.ts';
import { IsoDateSchema } from './common.ts';

const MonthDaySchema = z.string().regex(MONTH_DAY_PATTERN);

export const BNoDateFilingWindowSchema = z.strictObject({
  election_date: IsoDateSchema,
  opens_on: IsoDateSchema.nullable(),
  closes_on: IsoDateSchema.nullable(),
});
export type BNoDateFilingWindow = z.infer<typeof BNoDateFilingWindowSchema>;

/**
 * Why an office has no date for its next election (B-offices `no_date`), never set where nothing
 * proves it. `from` and `to` are the first and the last day of a window, and null for every other
 * reason. `dates` (and optional `filing_windows`) are set for `statutory_days` alone.
 */
export const BNoDateSchema = z
  .strictObject({
    reason: z.enum(NO_DATE_REASONS),
    from: MonthDaySchema.nullable(),
    to: MonthDaySchema.nullable(),
    dates: z.array(IsoDateSchema).min(1).optional(),
    filing_windows: z.array(BNoDateFilingWindowSchema).min(1).optional(),
  })
  .refine((row) => {
    if (row.reason === 'window') {
      return (
        row.from !== null &&
        row.to !== null &&
        row.from <= row.to &&
        row.dates === undefined &&
        row.filing_windows === undefined
      );
    }
    if (row.reason === 'statutory_days') {
      if (row.from !== null || row.to !== null || row.dates === undefined) {
        return false;
      }
      for (let i = 1; i < row.dates.length; i += 1) {
        if ((row.dates[i] ?? '') <= (row.dates[i - 1] ?? '')) {
          return false;
        }
      }
      return true;
    }
    return (
      row.from === null &&
      row.to === null &&
      row.dates === undefined &&
      row.filing_windows === undefined
    );
  }, 'window requires ordered from/to; statutory_days requires ascending dates; other reasons carry neither');
export type BNoDate = z.infer<typeof BNoDateSchema>;
