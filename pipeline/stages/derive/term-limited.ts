// PIPE-derived step 3: "term-limited" from a holder's terms in the office counted against the
// office's cited limit. Congress has no limit (U.S. Constitution, Article I). Pure.
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, FieldMetaRow } from '@citizenrun/shared';
import type { CitedNode } from '../../templates/cited.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { evaluateTermStart } from '../../templates/term-start.ts';
import { HOUSE_TERM, SENATE_TERM } from '../federal.ts';
import type { TermHistory } from './histories.ts';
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

export type TermLimitedInput = {
  readonly today: string;
  readonly offices: readonly BOffice[];
  /** The sourced holders of the state. */
  readonly holders: readonly BOfficeholder[];
  readonly history: (holder: BOfficeholder, termYears: number) => TermHistory | null;
  /** The days of the general elections on file for the office, held and to come. */
  readonly choiceDays: (office: BOffice) => readonly string[];
  /** The cited first day of a term, by office. */
  readonly termStarts: ReadonlyMap<string, TermStartRule>;
};

/** How far from its cited first day a member's own first day may lie. */
const START_SLACK_DAYS = 14;
/** With no cited first day: how long after its election a term may begin, the middle of January. */
const START_WITHIN_DAYS = 75;
/** How far the same election can lie from this one's calendar day in another year. */
const ELECTION_SHIFT_DAYS = 7;

/**
 * How many whole terms of the seat the run holds, the present one with them: the terms that began
 * since `runStart`, after elections a whole number of terms away from one on file. A term the run
 * began in the middle of is not one. Seats of an office that are filled in different years each have
 * their own terms, and whose the holder's is need not be known: the fewest count. Null when no
 * election is on file.
 */
function wholeTerms(
  runStart: string,
  today: string,
  termYears: number,
  choiceDays: readonly string[],
  rule: TermStartRule | undefined,
): number | null {
  if (choiceDays.length === 0 || !Number.isInteger(termYears) || termYears < 1) return null;
  const [from, to] = [dayNumber(runStart), dayNumber(today)];
  const counts = choiceDays.map((choice) => {
    const first = Number(runStart.slice(0, 4)) - 1;
    const last = Number(today.slice(0, 4));
    let count = 0;
    for (let year = first; year <= last; year += 1) {
      if ((year - Number(choice.slice(0, 4))) % termYears !== 0) continue;
      const electionDate = `${String(year)}${choice.slice(4)}`;
      let begun = dayNumber(electionDate) + START_WITHIN_DAYS + ELECTION_SHIFT_DAYS;
      let slack = 0;
      if (rule !== undefined) {
        const start = evaluateTermStart(rule, year, { electionDate });
        begun = dayNumber(start.kind === 'exact' ? start.date : start.latest);
        slack = START_SLACK_DAYS;
      }
      if (from <= begun + slack && begun <= to) count += 1;
    }
    return count;
  });
  return Math.min(...counts);
}

/**
 * true when the whole consecutive terms reach the limit; false when one more stays within it; else
 * null. Whether a part of a term counts to a limit is for each law to say, so it reaches none.
 */
export function limitValue(
  history: TermHistory,
  limit: number,
  /** The run's whole terms by the elections of the seat; null when not known. */
  whole: number | null,
): boolean | null {
  // By the days alone, the first term may be a part of one, and a short role was counted as a term.
  const terms = Math.min(
    history.consecutive,
    whole ?? history.consecutive - history.shortRoles - 1,
  );
  if (terms >= limit) return true;
  if (history.lifetime + 1 <= limit) return false;
  return null;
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
    const history = input.history(holder, office.term_years);
    if (history === null) {
      bump(counts, 'term_history_unknown');
      continue;
    }
    const whole =
      history.runStart === null
        ? null
        : wholeTerms(
            history.runStart,
            input.today,
            office.term_years,
            input.choiceDays(office),
            input.termStarts.get(office.slug),
          );
    const value = limitValue(history, limit, whole);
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
