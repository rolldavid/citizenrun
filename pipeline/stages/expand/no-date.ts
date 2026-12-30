// Why an office has no date for its next election (PIPE-expand step 11): one reason, and only
// one that a law or a certified result on file proves. An office without one reads "not known yet" as before.
import type { BElection, BNoDate, BOffice, FieldMetaRow } from '@citizenrun/shared';
import { isDatedByLaw, noDateRuleFor } from '@citizenrun/rules';
import type { ContestOut, StateRules } from '@citizenrun/rules';
import { resolve } from '../../lib/confidence.ts';
import { officeContests } from '../shared/contests.ts';
import { computedEvidence } from '../shared/evidence.ts';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { HeldCycle } from './derived-cycle.ts';

type Reason = { readonly noDate: BNoDate; readonly meta: FieldMetaRow };

export type NoDateInput = {
  readonly state: string;
  readonly rules: StateRules | null;
  readonly refs: readonly OfficeRefRow[];
  readonly elections: readonly BElection[];
  /** The cycles of the votes already held, of every office whose results give one. */
  readonly heldCycles: ReadonlyMap<string, readonly HeldCycle[]>;
  readonly today: string;
  readonly now: Date;
  readonly newestRetrievedOn: string | null;
};

/** The years from the run's on in which the rules are asked for a contest: longer than any term. */
const YEARS_AHEAD = 15;

/** The next contest that elects by the rules alone, whose citation is the law that dates it. */
function nextDatedByLaw(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  today: string,
): ContestOut | null {
  const office = toRulesOfficeRef(ref, state);
  const first = Number(today.slice(0, 4));
  for (let year = first; year <= first + YEARS_AHEAD; year += 1) {
    let contests: readonly ContestOut[];
    try {
      contests = rules.contests({ office, year });
    } catch (error) {
      if (error instanceof RangeError) {
        continue; // a year the module does not serve
      }
      throw error;
    }
    const next = contests.find(
      (c) => c.date >= today && (c.kind === 'general' || c.electsOutright),
    );
    if (next !== undefined) {
      return next;
    }
  }
  return null;
}

function reasonOf(input: NoDateInput, rules: StateRules, ref: OfficeRefRow): Reason | null {
  const { state, today, now, newestRetrievedOn } = input;
  const proved = (noDate: BNoDate, law: Parameters<typeof computedEvidence>[1]): Reason | null => {
    const { meta } = resolve(
      'no_date',
      [computedEvidence(noDate.reason, law, newestRetrievedOn, now)],
      now,
    );
    return meta === null ? null : { noDate, meta };
  };
  const rule = noDateRuleFor(state, ref, today);
  if (rule !== null) {
    const { reason, from, to, dates, filingWindows, law } = rule;
    return proved(
      {
        reason,
        from,
        to,
        ...(dates !== undefined ? { dates: [...dates] } : {}),
        ...(filingWindows !== undefined
          ? {
              filing_windows: filingWindows.map((w) => ({
                election_date: w.electionDate,
                opens_on: w.opensOn,
                closes_on: w.closesOn,
              })),
            }
          : {}),
      },
      law,
    );
  }
  if (!officeContests(ref, state, rules, today).yearsUnknown) {
    return null;
  }
  // The newest certified result that filled a part of the board, whose other part may vote sooner.
  const part = ref.seats > 1 ? input.heldCycles.get(ref.slug)?.[0]?.cycle : undefined;
  if (part !== undefined && part.result_key !== null) {
    return {
      noDate: { reason: 'part_unknown', from: null, to: null },
      meta: {
        source_url: part.citation.sourceUrl,
        quote: null, // the words of a result are the names of its winners
        confidence: 'low',
        checked_at: part.checked_at ?? now.toISOString(),
        derived: { rule: 'result_cycle', inputs: [part.result_key] },
      },
    };
  }
  const next = isDatedByLaw(ref.schedule ?? '') ? nextDatedByLaw(ref, state, rules, today) : null;
  return next === null
    ? null
    : proved({ reason: 'year_unknown', from: null, to: null }, next.dateCitation);
}

/**
 * The offices, each without an election from today on with its reason (B-offices `no_date`) where one is
 * proved. A placeholder has none, and neither has an office no schedule dates.
 */
export function withNoDateReasons(
  offices: readonly BOffice[],
  input: NoDateInput,
): readonly BOffice[] {
  const { rules, today } = input;
  if (rules === null) {
    return offices;
  }
  const refs = new Map(input.refs.map((ref) => [ref.slug, ref]));
  const dated = new Set(
    input.elections.filter((e) => e.election_date >= today).map((e) => e.office_key),
  );
  return offices.map((office) => {
    const ref = refs.get(office.slug);
    if (
      office.placeholder ||
      dated.has(office.slug) ||
      ref === undefined ||
      ref.schedule === null
    ) {
      return office;
    }
    const reason = reasonOf(input, rules, ref);
    return reason === null
      ? office
      : {
          ...office,
          no_date: reason.noDate,
          field_meta: { ...office.field_meta, no_date: reason.meta },
        };
  });
}
