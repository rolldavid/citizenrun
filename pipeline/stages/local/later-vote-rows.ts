// The stage files between the lists of stage 9b and the votes of stage 10, for the stages that
// only read them. Pure, and without the rules that write them.
import { IsoDateSchema, SafeUrlSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import type { BOfficeholder } from '@citizenrun/shared';
import { z } from 'zod';

/** One line of the stage's `list_names` file: since when a list names these people on an office. */
export const ListNamesRowSchema = z.strictObject({
  office_key: SlugSchema,
  list: z.string().min(1).max(2100),
  names: z.array(z.string().min(1).max(600)).min(1),
  /** The day a new name came, or the day of the first reading while none has. */
  since: IsoDateSchema,
  /** False while `since` is only the day of the first reading: the names can be older. */
  changed: z.boolean(),
  /** The names that came on `since`, when the list changed. */
  added: z.array(z.string().min(1).max(600)).optional(),
  /** Who was on the list before a change and is not now. */
  left: z.array(z.string().min(1).max(600)).optional(),
  read_on: IsoDateSchema,
});
export type ListNamesRow = z.infer<typeof ListNamesRowSchema>;

/**
 * One line of the stage's `list_days` file: a holder whose list is later than the last vote, or who
 * can have won a vote since with no result on file (then never before the first day of the term).
 */
export const ListDayRowSchema = z.strictObject({
  holder_key: SourceKeySchema,
  listed_on: IsoDateSchema,
});
export type ListDayRow = z.infer<typeof ListDayRowSchema>;

/** One line of the stage's `later_votes` file: an office whose list is older than its last vote. */
export const LaterVoteRowSchema = z.strictObject({
  office_key: SlugSchema,
  /** The day of the office's last vote when the list is older and lacks a winner; else null. */
  election_date: IsoDateSchema.nullable(),
  /** A holder row of the older list. */
  list_row: SourceKeySchema,
  /** The winners of that vote: beside the holders kept, only they can sit there. */
  winners: z.array(z.string().min(1).max(300)),
  /** The names held back because the vote replaced them. */
  replaced: z.array(z.string().min(1).max(300)),
  /** The names held back because they took another seat of the body. */
  moved: z.array(z.string().min(1).max(300)),
});
export type LaterVoteRow = z.infer<typeof LaterVoteRowSchema>;

/**
 * One line of the stage's `wanted_results` queue: an office whose list was filed or dated before
 * a past election and has no certified result on file yet. Carries no person names.
 */
export const WantedResultRowSchema = z.strictObject({
  office_key: SlugSchema,
  /** The most recent election day on or before `today` that lacks a certified result on file. */
  election_date: IsoDateSchema,
  /** The newest stated filing or edition date of the list naming this board. */
  list_date: IsoDateSchema,
  /** Source directory or dataset key (for example `tx-spdpid` or a county directory key). */
  list_source: z.string().min(1).max(200),
});
export type WantedResultRow = z.infer<typeof WantedResultRowSchema>;

/** Reason in `listed_holders`: the term of the officer a list still names is over. */
export const TERM_OVER = 'term_over';
/** Reason in `listed_holders`: somebody else was elected in the officer's place and has begun. */
export const REPLACED = 'replaced';
/** Reason in `listed_holders`: the office was voted on after the day of the list. */
export const OLDER_THAN_VOTE = 'older_than_vote';

/** The lines of `listed_holders` as another stage reads them. */
export const ListedNameSchema = z.looseObject({
  office_key: z.string().max(120).nullable(),
  name: z.string().min(1).max(300),
  source_url: SafeUrlSchema,
  reason: z.string().optional(),
});
export type ListedName = z.infer<typeof ListedNameSchema>;

/** The row of an older list a derived holder's proof names, or null for any other holder. */
export function listRowOf(row: BOfficeholder): string | null {
  const mark = row.field_meta['person']?.derived;
  return mark?.rule === 'result_winner' ? (mark.inputs[1] ?? null) : null;
}
