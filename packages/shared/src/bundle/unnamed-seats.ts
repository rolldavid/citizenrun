import { z } from 'zod';
import { DATED_UNNAMED_SEAT_REASONS, UNNAMED_SEAT_REASONS } from '../constants/unnamed-seats.ts';
import type { UnnamedSeatReason } from '../constants/unnamed-seats.ts';
import { ConfidenceSchema, IsoInstantSchema, SafeUrlSchema, SlugSchema, text } from './common.ts';
import { startsAfter } from '../freshness/part-day.ts';
import { PartDaySchema } from './part-day.ts';

// Why a seat of an office has no name (B-offices `unnamed_seats`): an answer with its proof, never
// worked out from the name that is missing.

/** The reasons that name the office the holder has instead, or has beside this one. */
const OTHER_OFFICE_REASONS: ReadonlySet<string> = new Set<UnnamedSeatReason>([
  'moved_to_other_office',
  'held_by_other_office',
]);
const DATED: ReadonlySet<string> = new Set(DATED_UNNAMED_SEAT_REASONS);
const KNOWN: ReadonlySet<string> = new Set(UNNAMED_SEAT_REASONS);

/** The most answers an office has. */
export const UNNAMED_SEATS_MAX = 100;

/** Whether this build has words for the reason: a later one may be on file. */
export function isUnnamedSeatReason(reason: string): reason is UnnamedSeatReason {
  return KNOWN.has(reason);
}

export const BUnnamedSeatSchema = z
  .strictObject({
    seat_label: text(100).nullable(),
    seats: z.int().min(1).max(1000),
    // A short word and no enum: the loader leaves a reason it does not know out, and takes the office.
    reason: z.string().regex(/^[a-z][a-z_]{0,39}$/),
    as_of: PartDaySchema.nullable(),
    since: PartDaySchema.nullable(),
    other_office_key: SlugSchema.nullable(),
    // Null only where the loader withheld it: the page can be a person's, or its address can name one.
    source_url: SafeUrlSchema.nullable(),
    /** Whose site the source is, `example.gov`, where its address was withheld and the site names nobody. */
    publisher: z
      .string()
      .max(253)
      .regex(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/)
      .nullable()
      .optional(),
    // Null where the words of the source can hold a person's name: the source stands without them.
    quote: text(2000).nullable(),
    confidence: ConfidenceSchema,
    checked_at: IsoInstantSchema,
  })
  .refine((s) => s.seat_label === null || s.seats === 1, 'a seat with a label is one seat')
  .refine((s) => !DATED.has(s.reason) || s.as_of !== null, 'this reason needs the day of its proof')
  .refine(
    (s) => OTHER_OFFICE_REASONS.has(s.reason) === (s.other_office_key !== null),
    'the other office is named where the reason is about one, and nowhere else',
  )
  .refine(
    (s) => [s.as_of, s.since].every((day) => day === null || !startsAfter(day, s.checked_at)),
    'no day of the answer is after the day it was read',
  )
  .refine(
    (s) => s.source_url === null || (s.publisher ?? null) === null,
    'the site is stated only without its address',
  );
export type BUnnamedSeat = z.infer<typeof BUnnamedSeatSchema>;
