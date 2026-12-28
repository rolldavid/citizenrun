import { z } from 'zod';
import { PAST_TERM_BASES, PAST_TERM_CHOSEN } from '../constants/people-over-time.ts';
import { clearlyAfter, startsAfter } from '../freshness/part-day.ts';
import { middleConflict, suffixConflict } from '../names/conflicts.ts';
import { nameKey } from '../names/name-key.ts';
import { parseName } from '../names/parse.ts';
import { IsoInstantSchema, SafeUrlSchema, SlugSchema, SourceKeySchema, text } from './common.ts';
import { PastDaySchema } from './part-day.ts';
import { kebab } from './slug.ts';

// The terms of an office that are over (B-office_past_terms), known to the day, the month, the year or
// an edition of a list. A holder with a full last day and a page of their own stands in `officeholders`;
// everyone else here. A name without a safe join has no page and no link.

/** `<office key>|<name, kebab-case>`: what a takedown of a bare name matches, whatever the last day. */
export function pastHolderKey(officeKey: string, name: string): string {
  return `${officeKey}|${kebab(name)}`;
}

/** `<office key>|<name, kebab-case>|<last listed>` (T-office_past_terms). */
export function pastTermKey(officeKey: string, name: string, lastListed: string): string {
  return `${pastHolderKey(officeKey, name)}|${lastListed}`;
}

/** The bases that state a last day themselves, so that no later list has to. */
const STATES_THE_END: ReadonlySet<string> = new Set(['register', 'wikidata']);

/** One line of office_past_terms.ndjson.gz (B-office_past_terms). */
export const BOfficePastTermSchema = z
  .strictObject({
    source_key: text(500),
    office_key: SlugSchema,
    person_key: SourceKeySchema.nullable(),
    name: text(200),
    seat_label: text(100).nullable(),
    /** The first and the last day a source names the person in the seat. */
    first_listed: PastDaySchema.nullable(),
    last_listed: PastDaySchema,
    /** The first day a source names somebody else, or nobody: the proof that the term is over. */
    next_listed: PastDaySchema.nullable(),
    basis: z.enum(PAST_TERM_BASES),
    chosen: z.enum(PAST_TERM_CHOSEN).nullable(),
    source_url: SafeUrlSchema,
    next_source_url: SafeUrlSchema.nullable(),
    quote: text(2000),
    checked_at: IsoInstantSchema,
  })
  .refine((t) => kebab(t.name) !== '', 'a name has a letter')
  .refine(
    (t) => t.source_key === pastTermKey(t.office_key, t.name, t.last_listed),
    'source_key is <office key>|<name>|<last listed>',
  )
  .refine(
    (t) => t.first_listed === null || !clearlyAfter(t.first_listed, t.last_listed),
    'a term is first listed before it is last listed',
  )
  .refine(
    (t) => (t.next_listed === null) === (t.next_source_url === null),
    'the next list and its address stand together',
  )
  .refine(
    (t) => t.next_listed !== null || STATES_THE_END.has(t.basis),
    'a term known from lists needs the list after it',
  )
  .refine(
    (t) => t.next_listed === null || !clearlyAfter(t.last_listed, t.next_listed),
    'the next list is not older than the last one',
  )
  .refine(
    (t) =>
      [t.last_listed, t.next_listed].every(
        (day) => day === null || !startsAfter(day, t.checked_at),
      ),
    'no day of the term is after the day it was read',
  );
export type BOfficePastTerm = z.infer<typeof BOfficePastTermSchema>;

/**
 * Whether two names of one office can be one person: the same first and last name, and neither a
 * suffix nor a middle initial that says otherwise. Someone in the seat today is no past holder of it,
 * so a doubt keeps the past term out.
 */
export function mayBeOneHolder(a: string, b: string): boolean {
  const [one, other] = [parseName(a), parseName(b)];
  const key = nameKey(one.first, one.last);
  return (
    kebab(a) === kebab(b) ||
    (key !== null &&
      key === nameKey(other.first, other.last) &&
      !suffixConflict(one.suffix, other.suffix) &&
      !middleConflict(one.middle, other.middle))
  );
}
