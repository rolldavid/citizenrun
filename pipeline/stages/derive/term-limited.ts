// PIPE-derived step 3: "term-limited" from a holder's terms in the office counted against the
// office's cited limit. Congress has no limit (U.S. Constitution, Article I). Pure.
import { SafeUrlSchema, TERM_BEGINS_WITHIN_DAYS } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BPerson, BResult, FieldMetaRow } from '@citizenrun/shared';
import type { CitedNode } from '../../templates/cited.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { evaluateTermStart } from '../../templates/term-start.ts';
import { HOUSE_TERM, SENATE_TERM } from '../federal.ts';
import { personReadings, winnerReadings } from './holders.ts';
import type { HistoryHolder, TermHistory } from './histories.ts';
import {
  DERIVE_STAGE,
  bump,
  byteOrder,
  dayNumber,
  isCurrentHolder,
  proofEvidence,
} from './output.ts';
import type { Counts, DerivedFact } from './output.ts';

/** The constitutional clause each chamber's term is set by, which sets no limit on terms. */
const CONGRESS_TERMS: Readonly<Record<string, CitedNode>> = {
  'us-house': HOUSE_TERM,
  'us-senate': SENATE_TERM,
};

const FILLS_SEAT: ReadonlySet<string> = new Set(['general', 'general_runoff', 'special']);

/** A vote that a result on file says someone won. */
export type Win = { readonly officeTypeId: string; readonly day: string };

/**
 * The votes for one of `offices` that a result says a person of the name won. Another person of the
 * same name can only leave a value unknown, never make one.
 */
export function winsByName(
  results: readonly BResult[],
  offices: readonly BOffice[],
): (person: BPerson | undefined) => readonly Win[] {
  const types = new Map(offices.map((office) => [office.slug, office.office_type_id]));
  const byName = new Map<string, Set<Win>>();
  for (const result of results) {
    const officeTypeId = types.get(result.office_key);
    if (officeTypeId === undefined || !FILLS_SEAT.has(result.kind)) continue;
    for (const winner of (result.candidates ?? []).filter((candidate) => candidate.winner)) {
      const win = { officeTypeId, day: result.election_date };
      for (const reading of winnerReadings(winner)) {
        byName.set(reading, (byName.get(reading) ?? new Set()).add(win));
      }
    }
  }
  return (person) => [
    ...new Set(personReadings(person).flatMap((reading) => [...(byName.get(reading) ?? [])])),
  ];
}

export type TermLimitedInput = {
  readonly today: string;
  /** The state's postal code. */
  readonly state: string;
  readonly offices: readonly BOffice[];
  /** The sourced holders of the state. */
  readonly holders: readonly BOfficeholder[];
  readonly history: (
    holder: BOfficeholder,
    asked: Pick<HistoryHolder, 'termYears' | 'officeTypeId' | 'bothChambers'>,
  ) => TermHistory | null;
  /** The votes for a state or federal office that a result says the holder won. */
  readonly wins: (holder: BOfficeholder) => readonly Win[];
  /** The days of the general elections on file for the office, held and to come. */
  readonly choiceDays: (office: BOffice) => readonly string[];
  /** The cited first day of a term, by office. */
  readonly termStarts: ReadonlyMap<string, TermStartRule>;
};

/** How far from its cited first day a member's own first day may lie. */
const START_SLACK_DAYS = 14;
/** How far the same election can lie from this one's calendar day in another year. */
const ELECTION_SHIFT_DAYS = 7;

type LimitScope = {
  /** Terms in either chamber count to the one limit. */
  readonly bothChambers?: true;
  /** The first day whose service counts. */
  readonly countsFrom?: string;
};

/** The chambers whose limit is not on the terms in that chamber alone, by state. */
const LIMIT_SCOPES: Readonly<Record<string, LimitScope>> = {
  // "in the Senate, the Assembly, or both, in any combination of terms": Cal. Const. art. IV, § 2(a)(4).
  CA: { bothChambers: true },
  // "terms or partial terms that combined total more than 12 years": Mich. Const. art. IV, § 54(1).
  MI: { bothChambers: true },
  // "no more than 12 years in the Oklahoma State Legislature": Okla. Const. art. V, § 17A.
  OK: { bothChambers: true },
  // "prospective effect only", from the first day of January after the vote of 2022: N.D. Const.
  // art. XV, §§ 3, 5 (https://ndlegis.gov/constit/a15.pdf).
  ND: { countsFrom: '2023-01-01' },
};
const CHAMBERS: readonly string[] = ['state-senate', 'state-house'];

function scopeOf(state: string, office: BOffice): LimitScope | undefined {
  return CHAMBERS.includes(office.office_type_id) ? LIMIT_SCOPES[state] : undefined;
}

/** The last day on which a term filled by the vote of `day` may still be to begin. */
function begunBy(day: string): number {
  return dayNumber(day) + TERM_BEGINS_WITHIN_DAYS + ELECTION_SHIFT_DAYS;
}

type Seat = {
  readonly from: string;
  /** Null for the present seat. */
  readonly until: string | null;
  /** The general elections on file for the seat; none when those of one of its numbers are not. */
  readonly choiceDays: readonly string[];
  readonly rule: TermStartRule | undefined;
};

type Whole = {
  /** The whole terms that have begun, the present one with them. */
  readonly begun: number;
  /** The same, and the one the holder has won that is still to begin. */
  readonly won: number;
};

/**
 * How many whole terms the holder has had in one seat of the run: those that began while they held it,
 * after elections a whole number of terms away from one on file, and that they served until the
 * seat's next election. A term they came or left in the middle of is not one. Seats of an office that
 * are filled in different years each have their own terms, and whose the holder's is need not be
 * known: the fewest count. Null when no election is on file.
 */
function wholeTermsIn(
  seat: Seat,
  input: {
    readonly today: string;
    readonly termYears: number;
    /** The last vote that gave the holder another office; no term filled before the next one counts. */
    readonly wonElsewhere: string | null;
    readonly wonAgain: string | null;
    readonly countsFrom: string | null;
  },
): Whole | null {
  const { today, termYears, wonElsewhere, wonAgain, countsFrom } = input;
  if (seat.choiceDays.length === 0 || !Number.isInteger(termYears) || termYears < 1) return null;
  const from = dayNumber(seat.from);
  const counts = seat.choiceDays.map((choice): Whole => {
    const dayIn = (year: number) => `${String(year)}${choice.slice(4)}`;
    let [begunTerms, wonTerms] = [0, 0];
    for (
      let year = Number(seat.from.slice(0, 4)) - 1;
      year <= Number(today.slice(0, 4));
      year += 1
    ) {
      if ((year - Number(choice.slice(0, 4))) % termYears !== 0) continue;
      const electionDate = dayIn(year);
      let begun = begunBy(electionDate);
      let slack = 0;
      if (seat.rule !== undefined) {
        const start = evaluateTermStart(seat.rule, year, { electionDate });
        begun = dayNumber(start.kind === 'exact' ? start.date : start.latest);
        slack = START_SLACK_DAYS;
      }
      if (from > begun + slack) continue;
      if (countsFrom !== null && begun < dayNumber(countsFrom)) continue;
      if (
        wonElsewhere !== null &&
        dayNumber(electionDate) <= dayNumber(wonElsewhere) + ELECTION_SHIFT_DAYS
      ) {
        continue;
      }
      if (
        seat.until !== null &&
        dayNumber(seat.until) < dayNumber(dayIn(year + termYears)) - ELECTION_SHIFT_DAYS
      ) {
        continue;
      }
      if (begun <= dayNumber(today)) begunTerms += 1;
      if (begun <= dayNumber(today) || String(year) === wonAgain?.slice(0, 4)) wonTerms += 1;
    }
    return { begun: begunTerms, won: wonTerms };
  });
  return {
    begun: Math.min(...counts.map(({ begun }) => begun)),
    won: Math.min(...counts.map(({ won }) => won)),
  };
}

/**
 * true when the whole consecutive terms reach the limit; false when one more stays within it; else
 * null. Whether a part of a term counts to a limit is for each law to say, so it reaches none. More
 * terms than the limit lets anyone be elected to say that the history or the limit is misread.
 */
export function limitValue(
  history: TermHistory,
  limit: number,
  /** The run's whole terms by the elections of its seats; null when not known. */
  whole: Whole | null,
): boolean | null {
  // By the days alone, the first term may be a part of one, and a short role was counted as a term.
  const byDays = history.consecutive - history.shortRoles - 1;
  const terms = whole?.begun ?? byDays;
  if ((whole?.won ?? byDays) > limit) return null;
  if (terms >= limit) return true;
  if (history.lifetime !== null && Math.max(history.lifetime, terms) + 1 <= limit) return false;
  return null;
}

/** The number of an office's district, as its slug ends with it. */
function districtOf(office: BOffice): string | undefined {
  return /-district-([a-z0-9]+)$/.exec(office.slug)?.[1];
}

/**
 * The whole terms of the holder's run, each by the elections of the seat held then. A seat with no
 * election on file adds none to a run that has others. Null when nothing is known of the elections of
 * a run in one seat, or of the day the run began.
 */
function wholeTerms(
  input: TermLimitedInput,
  holder: BOfficeholder,
  office: BOffice,
  termYears: number,
  history: TermHistory,
): Whole | null {
  if (history.runStart === null) return null;
  const { today } = input;
  const wins = [...input.wins(holder)].sort((a, b) => byteOrder(a.day, b.day));
  const hasBegun = ({ day }: Win): boolean => begunBy(day) < dayNumber(today);
  const elsewhere = wins.findLast(
    (win) => win.officeTypeId !== office.office_type_id && hasBegun(win),
  );
  const again = wins.findLast(
    (win) => win.officeTypeId === office.office_type_id && win.day <= today && !hasBegun(win),
  );
  const countsFrom = scopeOf(input.state, office)?.countsFrom ?? null;
  const present = districtOf(office);
  const daysAt = (district: string): readonly string[] => {
    const seat =
      district.toLowerCase() === present
        ? office
        : input.offices.find(
            (other) =>
              other.office_type_id === office.office_type_id &&
              districtOf(other) === district.toLowerCase(),
          );
    return seat === undefined ? [] : input.choiceDays(seat);
  };
  const run: readonly Omit<Seat, 'rule'>[] =
    history.seats.length === 0
      ? [{ from: history.runStart, until: null, choiceDays: input.choiceDays(office) }]
      : history.seats.map(({ districts, from, until }) => {
          const days = districts.map(daysAt);
          return {
            from: from ?? today,
            until,
            choiceDays: days.some((each) => each.length === 0) ? [] : days.flat(),
          };
        });
  const terms = run.map((seat) =>
    wholeTermsIn(
      { ...seat, rule: input.termStarts.get(office.slug) },
      {
        today,
        termYears,
        wonElsewhere: elsewhere?.day ?? null,
        wonAgain: again?.day ?? null,
        countsFrom,
      },
    ),
  );
  // The days of the run then say nothing of how many of its terms count.
  const partly =
    countsFrom !== null ||
    (elsewhere !== undefined && begunBy(elsewhere.day) >= dayNumber(history.runStart));
  if (terms.length === 1 && terms[0] === null && !partly) return null;
  return {
    begun: terms.reduce((sum, each) => sum + (each?.begun ?? 0), 0),
    won: terms.reduce((sum, each) => sum + (each?.won ?? 0), 0),
  };
}

function fact(holder: BOfficeholder, value: boolean, meta: FieldMetaRow): DerivedFact {
  return {
    table: 'officeholders',
    key: holder.source_key,
    field: 'term_limited',
    value,
    evidence: proofEvidence(value, meta),
    origin: DERIVE_STAGE,
    meta,
  };
}

/**
 * `term_limited` facts on the current holders of offices with a cited limit, and of Congress
 * (PIPE-derived step 3).
 */
export function termLimited(
  input: TermLimitedInput,
  now: Date,
): { facts: DerivedFact[]; counts: Counts } {
  const counts: Counts = {};
  const offices = new Map(input.offices.map((office) => [office.slug, office]));
  const facts: DerivedFact[] = [];
  const holders = [...input.holders]
    .filter((holder) => isCurrentHolder(holder, input.today))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
  for (const holder of holders) {
    const office = offices.get(holder.office_key);
    if (office === undefined) continue;
    const congress = CONGRESS_TERMS[office.office_type_id];
    if (congress !== undefined) {
      facts.push(
        fact(holder, false, {
          source_url: congress.source_url,
          quote: congress.quote,
          confidence: 'medium',
          checked_at: now.toISOString(),
          rule_citation: congress.citation,
          derived: { rule: 'term_count', inputs: [office.slug] },
        }),
      );
      bump(counts, 'term_limited_false');
      continue;
    }
    const limit = office.term_limit_terms;
    if (limit === null || office.term_years === null) continue;
    const termYears = office.term_years;
    const scope = scopeOf(input.state, office);
    const history = input.history(holder, {
      termYears,
      officeTypeId: office.office_type_id,
      bothChambers: scope?.bothChambers === true,
    });
    if (history === null) {
      bump(counts, 'term_history_unknown');
      continue;
    }
    const value = limitValue(history, limit, wholeTerms(input, holder, office, termYears, history));
    if (value === null) {
      bump(counts, 'term_limited_unknown');
      continue;
    }
    const citation = office.field_meta['term_limit_terms']?.rule_citation;
    const meta: FieldMetaRow = {
      source_url: SafeUrlSchema.safeParse(history.sourceUrl).success ? history.sourceUrl : null,
      quote: null,
      confidence: 'low',
      checked_at: history.checkedAt,
      ...(citation === undefined ? {} : { rule_citation: citation }),
      derived: { rule: 'term_count', inputs: [office.slug] },
    };
    facts.push(fact(holder, value, meta));
    bump(counts, value ? 'term_limited_true' : 'term_limited_false');
  }
  return { facts, counts };
}
