import { z } from 'zod';
import { middleConflict } from '../names/conflicts.ts';
import { nameKey } from '../names/name-key.ts';
import { parseName } from '../names/parse.ts';
import type { Suffix } from '../names/parse.ts';
import { SafeUrlSchema, SourceKeySchema, text } from './common.ts';

// Two records of one person (B-person_merges): the key that goes and the key that stays. The page of
// the first forwards to the page of the second, so a wrong pair sends a reader, and everyone who
// follows, to somebody else: a father to his son. The rules here say what a pair needs before it is
// taken. The loader and the bundle writer can both run them; everything they do not settle is a no.

/** What shows two records to be one person, where their first day in one seat does not show it. */
export const PAIR_PROOFS = ['shared_id', 'official_page'] as const;
export type PairProof = (typeof PAIR_PROOFS)[number];

/** `<key that goes>|<key that stays>`. */
export function personPairKey(oldKey: string, newKey: string): string {
  return `${oldKey}|${newKey}`;
}

/** One line of person_merges.ndjson.gz (B-person_merges). */
export const BPersonMergeSchema = z
  .strictObject({
    source_key: text(1201),
    old_key: SourceKeySchema,
    new_key: SourceKeySchema,
    /** `shared_id`: one register names both records. `official_page`: a page of the government says so. */
    proof: z.enum(PAIR_PROOFS).nullable(),
    source_url: SafeUrlSchema.nullable(),
    quote: text(2000).nullable(),
  })
  .refine(
    (row) => row.source_key === personPairKey(row.old_key, row.new_key),
    'source_key is <old key>|<new key>',
  )
  .refine((row) => row.old_key !== row.new_key, 'a pair is of two keys')
  .refine(
    (row) =>
      (row.proof === null) === (row.source_url === null) &&
      (row.proof === null) === (row.quote === null),
    'a proof has its source and its words, and nothing else has them',
  );
export type BPersonMerge = z.infer<typeof BPersonMergeSchema>;

/** One holding of a seat, as one of the two records has it. */
export type PairSeat = {
  readonly officeKey: string;
  readonly seatLabel: string | null;
  /** The first and the last day, `YYYY-MM-DD`; null when not known, or still in the seat. */
  readonly since: string | null;
  readonly until: string | null;
};

/** One of the two records: every name and every seat it has. */
export type PairSide = {
  readonly names: readonly {
    readonly name: string;
    readonly first: string | null;
    readonly middle: string | null;
    readonly last: string | null;
    readonly suffix: string | null;
  }[];
  readonly parties: readonly string[];
  readonly seats: readonly PairSeat[];
};

/**
 * Why two records are not taken for one person. `two_people`: their names say so. `other_seat`: they
 * hold different seats at the same time. `other_term`: they came into one seat on different days.
 * `not_proven`: nothing speaks against it, and nothing shows it.
 */
export type PairDoubt = 'two_people' | 'other_seat' | 'other_term' | 'not_proven';

/** First days this far apart are one day written by two sources; further apart, two people's. */
const ONE_DAY_WITHIN = 7;
const DAY_MS = 86_400_000;

type ReadName = {
  first: string | null;
  middle: string | null;
  last: string | null;
  suffix: Suffix | null;
};

const SUFFIX_WORDS: Readonly<Record<string, Suffix>> = {
  jr: 'jr',
  junior: 'jr',
  sr: 'sr',
  senior: 'sr',
  ii: 'ii',
  iii: 'iii',
  iv: 'iv',
  v: 'v',
  vi: 'vi',
};

function readName(written: PairSide['names'][number]): ReadName {
  const parsed = parseName(written.name);
  const word = (written.suffix ?? '').toLowerCase().replace(/[^a-z]/gu, '');
  return {
    first: nameKey(written.first ?? parsed.first, null),
    middle: written.middle ?? parsed.middle,
    last: nameKey(null, written.last ?? parsed.last),
    suffix: SUFFIX_WORDS[word] ?? parsed.suffix,
  };
}

/**
 * Whether two names cannot be one person's: another suffix, or one on one side alone, which is how a
 * list tells a son from his father, or another middle initial.
 */
function namesDiffer(a: ReadName, b: ReadName): boolean {
  return a.suffix !== b.suffix || middleConflict(a.middle, b.middle);
}

/** Whether two names read as one: the same last name, and one first name the start of the other. */
function namesAgree(a: ReadName, b: ReadName): boolean {
  return (
    a.last !== null &&
    a.last === b.last &&
    a.first !== null &&
    b.first !== null &&
    (a.first.startsWith(b.first) || b.first.startsWith(a.first))
  );
}

/** Whether two holdings share a day; a day that is not known shuts nothing out. */
function atOneTime(a: PairSeat, b: PairSeat): boolean {
  const before = (x: PairSeat, y: PairSeat): boolean =>
    x.until !== null && y.since !== null && x.until <= y.since;
  return !before(a, b) && !before(b, a);
}

const labelOf = (seat: PairSeat): string | null =>
  seat.seatLabel === null
    ? null
    : seat.seatLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, ' ')
        .trim();

function differentSeats(a: PairSeat, b: PairSeat): boolean {
  if (a.officeKey !== b.officeKey) {
    return true;
  }
  const [one, other] = [labelOf(a), labelOf(b)];
  return one !== null && other !== null && one !== other;
}

/**
 * Whether the two are in different seats at one time. A seat that both have at that time is no such
 * sign: one record may only know a second seat the other does not.
 */
function apartAtOneTime(a: readonly PairSeat[], b: readonly PairSeat[]): boolean {
  const shared = (seat: PairSeat, others: readonly PairSeat[]): boolean =>
    others.some((other) => !differentSeats(seat, other) && atOneTime(seat, other));
  const ownOfA = a.filter((seat) => !shared(seat, b));
  const ownOfB = b.filter((seat) => !shared(seat, a));
  return ownOfA.some((one) =>
    ownOfB.some((other) => differentSeats(one, other) && atOneTime(one, other)),
  );
}

const daysApart = (a: string, b: string): number =>
  Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/**
 * What the first days of the two in the offices both have held say: `same`, a day they share;
 * `other`, an office in which each has a day and no two are near; null, nothing.
 */
function firstDays(a: PairSide, b: PairSide): 'same' | 'other' | null {
  let same = false;
  for (const office of new Set(a.seats.map((seat) => seat.officeKey))) {
    const days = (side: PairSide): string[] =>
      side.seats.flatMap((seat) =>
        seat.officeKey === office && seat.since !== null ? [seat.since] : [],
      );
    const [one, other] = [days(a), days(b)];
    if (one.length === 0 || other.length === 0) {
      continue;
    }
    if (!one.some((day) => other.some((next) => daysApart(day, next) <= ONE_DAY_WITHIN))) {
      return 'other';
    }
    same = true;
  }
  return same ? 'same' : null;
}

/**
 * Why the two records are not taken for one person; null when they are. What speaks against it counts
 * whatever proof the pair brings. Without a proof the two must have come into one seat on one day,
 * under names that read as one: a father and a son with one name are told apart by nothing else.
 */
export function pairDoubt(a: PairSide, b: PairSide, proof: PairProof | null): PairDoubt | null {
  const [namesA, namesB] = [a.names.map(readName), b.names.map(readName)];
  if (namesA.some((one) => namesB.some((other) => namesDiffer(one, other)))) {
    return 'two_people';
  }
  if (apartAtOneTime(a.seats, b.seats)) {
    return 'other_seat';
  }
  const days = firstDays(a, b);
  if (days === 'other') {
    return 'other_term';
  }
  if (proof !== null) {
    return null;
  }
  const partiesDiffer =
    a.parties.length > 0 &&
    b.parties.length > 0 &&
    !a.parties.some((party) => b.parties.includes(party));
  if (partiesDiffer) {
    return 'two_people';
  }
  return days === 'same' && namesA.some((one) => namesB.some((other) => namesAgree(one, other)))
    ? null
    : 'not_proven';
}
