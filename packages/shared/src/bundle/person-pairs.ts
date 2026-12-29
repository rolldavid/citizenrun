import { z } from 'zod';
import { nameKey } from '../names/name-key.ts';
import { nicknameHit } from '../names/nickname.ts';
import type { NicknamePairs } from '../names/nickname.ts';
import { parseName, readSuffix } from '../names/parse.ts';
import type { Suffix } from '../names/parse.ts';
import { surnamesAgree } from '../names/surnames.ts';
import { SafeUrlSchema, SourceKeySchema, text } from './common.ts';

// Two records of one person (B-person_merges): the key that goes and the key that stays. The page of
// the first forwards to the page of the second, so a wrong pair sends a reader, and everyone who
// follows, to somebody else: a father to his son. Two pages of one person are only untidy. So a pair
// needs a proof, and even then nothing may speak against it (D-1167).

/**
 * What shows two records to be one person: one official number, a page that says so, or the seat: both
 * came into an office of one seat within a week, both were in it together, and nobody else is. The last
 * one is not taken from the file: the loader reads it from its own rows (heldByOne). Whoever is new in
 * the seat may have followed the other one: lists give the first day of the term for both.
 */
export const PAIR_PROOFS = ['shared_id', 'official_page', 'one_seat'] as const;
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
    /**
     * `shared_id`: one official number stands in both records. `official_page`: a page says so.
     * `one_seat`: both hold the one seat of an office, which needs no source of its own.
     */
    proof: z.enum(PAIR_PROOFS).nullable(),
    source_url: SafeUrlSchema.nullable(),
    quote: text(2000).nullable(),
    /** The surname one of the records still has, where the quoted source says it is a former one. */
    former_surname: text(100).nullable(),
  })
  .refine(
    (row) => row.source_key === personPairKey(row.old_key, row.new_key),
    'source_key is <old key>|<new key>',
  )
  .refine((row) => row.old_key !== row.new_key, 'a pair is of two keys')
  .refine(
    (row) =>
      (row.source_url === null) === (row.quote === null) &&
      (row.proof === 'one_seat' || (row.proof === null) === (row.quote === null)) &&
      (row.former_surname === null || row.proof === 'shared_id' || row.proof === 'official_page'),
    'a proof but for the one of the seat has its source and its words, and nothing else has them',
  );
export type BPersonMerge = z.infer<typeof BPersonMergeSchema>;

/** One holding of a seat, as one of the two records has it. */
export type PairSeat = {
  readonly officeKey: string;
  readonly seatLabel: string | null;
  /** The first and the last day, `YYYY-MM-DD`; null when not known, or still in the seat. */
  readonly since: string | null;
  readonly until: string | null;
  /** No end is on file, neither a last day nor the end of a term that is over. */
  readonly open: boolean;
  /** The office has one seat, which is known; the two of the pair were in it before, and nobody else is. */
  readonly onlySeat: boolean;
};

/** One of the two records: its name as written and in its columns, and every seat it has. */
export type PairSide = {
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  readonly seats: readonly PairSeat[];
};

/**
 * Why two records are not taken for one person. `not_proven`: nothing shows it. `two_people`: their
 * names say so. `other_seat`: they hold different seats at the same time. `other_term`: they came into
 * one office on different days, as a son after his father.
 */
export type PairDoubt = 'not_proven' | 'two_people' | 'other_seat' | 'other_term';

type ReadName = {
  given: readonly string[];
  /** The first name is written out, and not an initial or two. */
  full: boolean;
  surname: readonly string[];
  nickname: string | null;
  /** `unread`: a suffix nobody can read, or the name and its column have two. */
  suffix: Suffix | 'unread' | null;
};

const wordsOf = (...parts: readonly (string | null)[]): string[] =>
  parts.flatMap((part) => nameKey(part, null)?.split(' ') ?? []);

/** An initial before a period, a space, a hyphen or the end, or two capitals. */
const INITIALS = /^\p{L}(?:[.\s-]|$)|^\p{Lu}{2}$/u;

function readName(side: PairSide): ReadName {
  const parsed = parseName(side.name);
  const column = (side.suffix ?? '').trim();
  const written = column === '' ? parsed.suffix : (readSuffix(column) ?? 'unread');
  const first = (side.first ?? parsed.first ?? '').trim();
  return {
    full: first !== '' && !INITIALS.test(first),
    given: wordsOf(side.first ?? parsed.first, side.middle ?? parsed.middle),
    surname: wordsOf(side.last ?? parsed.last),
    nickname: parsed.nickname,
    suffix: parsed.suffix !== null && parsed.suffix !== written ? 'unread' : written,
  };
}

/** Two words of which one is the other, or its initial. */
const sameOrInitial = (a: string, b: string): boolean =>
  a === b || ((a.length === 1 || b.length === 1) && a.charAt(0) === b.charAt(0));

/** Whether two names can be one person's; what cannot be read, or is missing, is a no. */
function canBeOne(
  a: ReadName,
  b: ReadName,
  formerSurname: string | null,
  nicknames: NicknamePairs,
): boolean {
  if (a.suffix !== b.suffix || a.suffix === 'unread') {
    return false;
  }
  const former = wordsOf(formerSurname).join('');
  const isFormer = ({ surname }: ReadName): boolean => surname.join('') === former;
  if (
    !surnamesAgree(a.surname, b.surname) &&
    !(former !== '' && a.surname.length > 0 && b.surname.length > 0 && (isFormer(a) || isFormer(b)))
  ) {
    return false;
  }
  const [[firstA, middleA], [firstB, middleB]] = [a.given, b.given];
  return (
    firstA !== undefined &&
    firstB !== undefined &&
    (sameOrInitial(firstA, firstB) ||
      nicknameHit(firstA, firstB, a.nickname, b.nickname, nicknames)) &&
    (middleA === undefined || middleB === undefined || sameOrInitial(middleA, middleB))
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
 * Whether the two are in different seats at one time, of one body or of two: nothing on file says
 * which offices one person may hold together. A seat that both have at that time is no such sign: one
 * record may only know a second seat the other does not.
 */
function apartAtOneTime(a: readonly PairSeat[], b: readonly PairSeat[]): boolean {
  const shared = (seat: PairSeat, others: readonly PairSeat[]): boolean =>
    others.some((other) => !differentSeats(seat, other) && atOneTime(seat, other));
  const ownOfB = b.filter((seat) => !shared(seat, a));
  return a
    .filter((seat) => !shared(seat, b))
    .some((one) => ownOfB.some((other) => differentSeats(one, other) && atOneTime(one, other)));
}

/** How far apart two lists may say that one holder came into office. */
const ONE_START_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The office whose one seat both hold since about one day; null when there is none. */
function heldByOne(a: readonly PairSeat[], b: readonly PairSeat[]): string | null {
  const one = a.find((seat) =>
    b.some(
      (other) =>
        seat.officeKey === other.officeKey &&
        [seat, other].every(({ open, onlySeat }) => open && onlySeat) &&
        seat.since !== null &&
        other.since !== null &&
        Math.abs(Date.parse(seat.since) - Date.parse(other.since)) <= ONE_START_DAYS * DAY_MS,
    ),
  );
  return one?.officeKey ?? null;
}

/** Whether there is an office in which each of the two has a first day, and they share none. */
function otherFirstDays(a: readonly PairSeat[], b: readonly PairSeat[]): boolean {
  const days = (seats: readonly PairSeat[], office: string): string[] =>
    seats.flatMap((seat) => (seat.officeKey === office && seat.since !== null ? [seat.since] : []));
  return a.some(({ officeKey }) => {
    const [one, other] = [days(a, officeKey), days(b, officeKey)];
    return one.length > 0 && other.length > 0 && !one.some((day) => other.includes(day));
  });
}

/** Why the two records of a pair are not taken for one person; null when they are. */
export function pairDoubt(
  a: PairSide,
  b: PairSide,
  pair: {
    readonly proof: PairProof | null;
    readonly formerSurname: string | null;
    readonly nicknames: NicknamePairs;
  },
): PairDoubt | null {
  if (pair.proof === null) {
    return 'not_proven';
  }
  const bySeat = pair.proof === 'one_seat';
  const office = bySeat ? heldByOne(a.seats, b.seats) : null;
  if (bySeat && office === null) {
    return 'not_proven';
  }
  const names = [readName(a), readName(b)] as const;
  // A seat says nothing of the name: J. and Jane may be a husband and his widow.
  if (
    (bySeat && !names.every(({ full }) => full)) ||
    !canBeOne(...names, pair.formerSurname, pair.nicknames)
  ) {
    return bySeat ? 'not_proven' : 'two_people';
  }
  if (apartAtOneTime(a.seats, b.seats)) {
    return 'other_seat';
  }
  const elsewhere = a.seats.filter(({ officeKey }) => officeKey !== office);
  return otherFirstDays(elsewhere, b.seats) ? 'other_term' : null;
}
