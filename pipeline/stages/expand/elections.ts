// The elections of every office with a schedule (PIPE-expand step 8): this stage's offices and the
// legislative and congressional offices of stage 2, each contest of the window an election row
// with its turnout class and the proof of its date. A congressional office whose next regular
// general lies beyond the window gets that one election too (D-940). A contest the rules give only
// through the office's result-derived cycle, and step 8b's November generals of an office with no
// schedule, carry the derived mark (D-942 O-A).
import { BElectionSchema } from '@citizenrun/shared';
import type { BElection, FieldMetaRow } from '@citizenrun/shared';
import { novemberElectionDay } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { resolve } from '../../lib/confidence.ts';
import { federalOfficeOf, nextFederalGeneral } from '../federal.ts';
import { electionWindow, officeContests } from '../shared/contests.ts';
import type { OfficeContests, WindowContest } from '../shared/contests.ts';
import { computedEvidence } from '../shared/evidence.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { turnoutClasses, turnoutKey } from './turnout.ts';
import type { DatedContest } from './turnout.ts';

export type ElectionRef = { readonly ref: OfficeRefRow; readonly statewide: boolean };

/** The rules' contests of a stage 2 congressional office with no general after `today` gain its next. */
function withNextFederal(
  ref: OfficeRefRow,
  contests: readonly WindowContest[],
  today: string,
): readonly WindowContest[] {
  const federal = ref.origin === 's02-known' ? federalOfficeOf(ref) : null;
  if (federal === null || contests.some((c) => c.kind === 'general' && c.date > today)) {
    return contests;
  }
  return [...contests, nextFederalGeneral(federal, today)];
}

/** The cycle a contest was produced through, and the date's rule citation (none for step 8b). */
type DerivedVia = { readonly cycle: DerivedCycleRow; readonly ruleCitation: string | null };

/**
 * The office's contests with its derived cycle, and which of them only that cycle produced: the
 * module's answer with the cycle set less its answer with none, compared contest by contest, so a
 * module never needs to say which of its contests a derived cycle gave.
 */
function scheduledContests(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  today: string,
): { readonly office: OfficeContests; readonly derived: ReadonlySet<WindowContest> } {
  const office = officeContests(ref, state, rules, today);
  const cycle = ref.derived_cycle ?? null;
  if (cycle === null || ref.schedule === null) {
    return { office, derived: new Set() };
  }
  const cited = new Set(
    officeContests({ ...ref, derived_cycle: null }, state, rules, today).contests.map((c) =>
      JSON.stringify(c),
    ),
  );
  return {
    office,
    derived: new Set(office.contests.filter((c) => !cited.has(JSON.stringify(c)))),
  };
}

/**
 * Step 8b: an office with no schedule and a November cycle is elected on the November election
 * day of each cycle year after the anchoring result (D-923: k ≥ 1) inside the window, and on the
 * first such day after `today` when none in the window is.
 */
function novemberContests(
  ref: OfficeRefRow,
  cycle: DerivedCycleRow,
  today: string,
): WindowContest[] {
  const window = electionWindow(today);
  const contest = (year: number): WindowContest => ({
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: cycle.citation,
    electsOutright: false,
    seatsUp: ref.seats,
  });
  const contests: WindowContest[] = [];
  let year = cycle.first + cycle.every;
  for (; novemberElectionDay(year) <= window.to; year += cycle.every) {
    if (novemberElectionDay(year) >= window.from) {
      contests.push(contest(year));
    }
  }
  if (!contests.some((c) => c.date > today)) {
    contests.push(contest(year));
  }
  return contests;
}

/** The proof of a derived election's date (D-942 O-A): low, no quote, the result as its source. */
function derivedMeta(via: DerivedVia, fallbackCheckedAt: string): FieldMetaRow {
  return {
    source_url: via.cycle.citation.sourceUrl,
    quote: null,
    confidence: 'low',
    checked_at: via.cycle.checked_at ?? fallbackCheckedAt,
    ...(via.ruleCitation === null ? {} : { rule_citation: via.ruleCitation }),
    derived: { rule: 'result_cycle', inputs: [via.cycle.result_key] },
  };
}

/**
 * The election rows of `refs`, each office's contests by slug for its seats up next, the number
 * of offices whose election years no cited source gives (D-923), the number of rows marked derived
 * and the number of offices whose derived cycle still gives no dated contest. With no rules module
 * there are none.
 */
export function buildElections(input: {
  readonly refs: readonly ElectionRef[];
  readonly rules: StateRules | null;
  readonly state: string;
  readonly today: string;
  readonly now: Date;
  readonly newestRetrievedOn: string | null;
}): {
  readonly elections: readonly BElection[];
  readonly contestsBySlug: ReadonlyMap<string, readonly WindowContest[]>;
  readonly yearsUnknown: number;
  readonly derivedElections: number;
  readonly derivedCycleDateUnknown: number;
} {
  const contestsBySlug = new Map<string, readonly WindowContest[]>();
  const rules = input.rules;
  if (rules === null) {
    return {
      elections: [],
      contestsBySlug,
      yearsUnknown: 0,
      derivedElections: 0,
      derivedCycleDateUnknown: 0,
    };
  }
  let yearsUnknown = 0;
  let derivedCycleDateUnknown = 0;
  const dated: DatedContest[] = [];
  const pending: { ref: OfficeRefRow; contest: WindowContest; via: DerivedVia | null }[] = [];
  for (const { ref, statewide } of input.refs) {
    const cycle = ref.derived_cycle ?? null;
    let contests: readonly WindowContest[];
    let viaOf: (contest: WindowContest) => DerivedVia | null = () => null;
    if (ref.schedule === null && cycle !== null) {
      contests = novemberContests(ref, cycle, input.today);
      viaOf = () => ({ cycle, ruleCitation: null });
    } else {
      const { office, derived } = scheduledContests(ref, input.state, rules, input.today);
      if (office.yearsUnknown) {
        yearsUnknown += 1;
        if (cycle !== null) {
          derivedCycleDateUnknown += 1;
        }
      }
      contests = withNextFederal(ref, office.contests, input.today);
      if (cycle !== null) {
        viaOf = (contest) =>
          derived.has(contest) ? { cycle, ruleCitation: contest.dateCitation.citation } : null;
      }
    }
    contestsBySlug.set(ref.slug, contests);
    for (const contest of contests) {
      dated.push({
        state: input.state,
        date: contest.date,
        kind: contest.kind,
        party: contest.party,
        officeTypeId: ref.office_type_id,
        statewide,
      });
      pending.push({ ref, contest, via: viaOf(contest) });
    }
  }
  const classes = turnoutClasses(dated);
  const elections: BElection[] = [];
  const seen = new Set<string>();
  let derivedElections = 0;
  for (const { ref, contest, via } of pending) {
    const sourceKey = `${ref.slug}|${turnoutKey(contest)}`;
    if (seen.has(sourceKey)) {
      continue;
    }
    seen.add(sourceKey);
    const evidence = computedEvidence(
      contest.date,
      contest.dateCitation,
      input.newestRetrievedOn,
      input.now,
    );
    let meta: FieldMetaRow | null;
    if (via === null) {
      meta = resolve('election_date', [evidence], input.now).meta;
    } else {
      meta = derivedMeta(via, evidence.checked_at);
      derivedElections += 1;
    }
    elections.push(
      BElectionSchema.parse({
        source_key: sourceKey,
        office_key: ref.slug,
        election_date: contest.date,
        kind: contest.kind,
        party: contest.party,
        turnout_class: classes.get(turnoutKey(contest)),
        deadline_conflict: null,
        field_meta: meta === null ? {} : { election_date: meta },
      }),
    );
  }
  return { elections, contestsBySlug, yearsUnknown, derivedElections, derivedCycleDateUnknown };
}
