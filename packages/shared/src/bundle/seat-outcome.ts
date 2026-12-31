import { z } from 'zod';
import { IsoDateSchema, SafeUrlSchema, SourceKeySchema, text } from './common.ts';

// DN-27: Unified seat vote-outcome and current-holder status tracking.
// Every elected seat carries two separate facts:
// 1. How the last election went (`vote_outcome`)
// 2. Who holds the seat now (`holder_status`)
// Neither `nobody_ran` nor `vacant` may ever be inferred from missing data.

export const SEAT_VOTE_OUTCOMES = [
  'contested',
  'one_candidate',
  'elected_without_vote',
  'won_by_write_in',
  'nobody_ran',
  'result_not_known',
] as const;
export const SeatVoteOutcomeSchema = z.enum(SEAT_VOTE_OUTCOMES);
export type SeatVoteOutcome = z.infer<typeof SeatVoteOutcomeSchema>;

export const SEAT_HOLDER_STATUSES = [
  'elected',
  'appointed',
  'holdover',
  'vacant',
  'not_known',
] as const;
export const SeatHolderStatusSchema = z.enum(SEAT_HOLDER_STATUSES);
export type SeatHolderStatus = z.infer<typeof SeatHolderStatusSchema>;

export const SEAT_OUTCOMES_MAX = 100;

/** One elected seat's vote outcome, current holder status, proving paper, and next vote. */
export const BSeatOutcomeSchema = z
  .strictObject({
    seat_label: text(100).nullable(),
    vote_outcome: SeatVoteOutcomeSchema,
    holder_status: SeatHolderStatusSchema,
    holder_person_key: SourceKeySchema.nullable().optional(),
    vote_date: IsoDateSchema.nullable(),
    proving_source_url: SafeUrlSchema.nullable(),
    proving_quote: text(2000).nullable(),
    appointed_on: IsoDateSchema.nullable().optional(),
    holdover_citation: text(300).nullable().optional(),
    next_vote_date: IsoDateSchema.nullable(),
    next_vote_kind: z.enum(['regular', 'special']).nullable(),
  })
  .refine(
    (s) => s.vote_outcome !== 'nobody_ran' || s.proving_source_url !== null,
    'nobody_ran requires a complete official paper URL proving no candidate ran',
  )
  .refine(
    (s) => s.holder_status !== 'vacant' || s.proving_source_url !== null,
    'vacant requires an explicit official vacancy source URL',
  )
  .refine(
    (s) =>
      s.holder_status !== 'holdover' ||
      (s.holdover_citation !== undefined && s.holdover_citation !== null),
    'holdover requires a statutory citation',
  );
export type BSeatOutcome = z.infer<typeof BSeatOutcomeSchema>;
