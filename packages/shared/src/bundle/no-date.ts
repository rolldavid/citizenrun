import { z } from 'zod';
import { MONTH_DAY_PATTERN, NO_DATE_REASONS } from '../constants/no-date.ts';

const MonthDaySchema = z.string().regex(MONTH_DAY_PATTERN);

/**
 * Why an office has no date for its next election (B-offices `no_date`), never set where nothing
 * proves it. `from` and `to` are the first and the last day of a window, and null for every other reason.
 */
export const BNoDateSchema = z
  .strictObject({
    reason: z.enum(NO_DATE_REASONS),
    from: MonthDaySchema.nullable(),
    to: MonthDaySchema.nullable(),
  })
  .refine(
    (row) =>
      row.reason === 'window'
        ? row.from !== null && row.to !== null && row.from <= row.to
        : row.from === null && row.to === null,
    'a window, and no other reason, has its first and its last day in order',
  );
export type BNoDate = z.infer<typeof BNoDateSchema>;
