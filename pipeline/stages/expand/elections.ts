// The elections of every office with a schedule (PIPE-expand step 8): this stage's offices and the
// legislative and congressional offices of stage 2, each contest of the window an election row
// with its turnout class and the proof of its date. A congressional office whose next regular
// general lies beyond the window gets that one election too (D-940). A contest the rules give only
// through the office's result-derived cycle, and step 8b's contests of an office with no schedule,
// carry the derived mark (D-942 O-A); one given only through a cited election page's cycle carries
// that page and its quote (D-1016 A2).
import { BElectionSchema } from '@citizenrun/shared';
import type { BElection, FieldMetaRow } from '@citizenrun/shared';
import { novemberElectionDay } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { resolve } from '../../lib/confidence.ts';
import { federalOfficeOf, nextFederalGeneral } from '../federal.ts';
import { electionWindow, nextScheduledContests, officeContests } from '../shared/contests.ts';
import type { OfficeContests, WindowContest } from '../shared/contests.ts';
import { computedEvidence } from '../shared/evidence.ts';
import type { DerivedCycleRow, OfficeRefRow } from '../shared/office-ref.ts';
import { probeContests, probeOffice } from './derived-cycle.ts';
import type { HeldCycle } from './derived-cycle.ts';
import { turnoutClasses, turnoutKey } from './turnout.ts';
import type { DatedContest } from './turnout.ts';

export type ElectionRef = { readonly ref: OfficeRefRow; readonly statewide: boolean };

/**
 * When a scheduled office has no upcoming electing contest after `today` inside the window, append
 * all contests of its next scheduled election year beyond the window from the state's rules
 * (falling back to the federal schedule for stage 2 congressional offices when the rules omit later
 * years).
 */
function withNextScheduled(
  ref: OfficeRefRow,
  state: string,
  rules: StateRules,
  office: OfficeContests,
  today: string,
): readonly WindowContest[] {
  if (
    office.contests.some(
      (c) => c.date > today && (c.kind === 'general' || c.kind === 'retention' || c.electsOutright),
    )
  ) {
    return office.contests;
  }
  if (!office.yearsUnknown && ref.schedule !== null) {
    const next = nextScheduledContests(ref, state, rules, today);
    if (next.length > 0) {
      return [...office.contests, ...next];
    }
  }
  const federal = ref.origin === 's02-known' ? federalOfficeOf(ref) : null;
  if (federal === null) {
    return office.contests;
  }
  return [...office.contests, nextFederalGeneral(federal, today)];
}

/** The cycle a contest was produced through, and the date's rule citation (none for step 8b). */
type DerivedVia = {
  readonly cycle: DerivedCycleRow;
  readonly ruleCitation: string | null;
  readonly fromPageDate?: boolean;
};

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
): {
  readonly contests: readonly WindowContest[];
  readonly yearsUnknown: boolean;
  readonly derived: ReadonlySet<WindowContest>;
} {
  const office = officeContests(ref, state, rules, today);
  const contests = withNextScheduled(ref, state, rules, office, today);
  const cycle = ref.derived_cycle ?? null;
  if (cycle === null || ref.schedule === null) {
    return { contests, yearsUnknown: office.yearsUnknown, derived: new Set() };
  }
  const withoutCycle = { ...ref, derived_cycle: null };
  const withoutCycleOffice = officeContests(withoutCycle, state, rules, today);
  const cited = new Set(
    withNextScheduled(withoutCycle, state, rules, withoutCycleOffice, today).map((c) =>
      JSON.stringify(c),
    ),
  );
  return {
    contests,
    yearsUnknown: office.yearsUnknown,
    derived: new Set(contests.filter((c) => !cited.has(JSON.stringify(c)))),
  };
}

/**
 * The votes an office's held cycles date in the window up to `today` that `known` does not have,
 * each with the cycle that gave it.
 */
function heldContests(
  ref: OfficeRefRow,
  held: readonly HeldCycle[],
  known: readonly WindowContest[],
  state: string,
  rules: StateRules,
  today: string,
): ReadonlyMap<WindowContest, DerivedVia | null> {
  const seen = new Set(known.map(turnoutKey));
  const found = new Map<WindowContest, DerivedVia | null>();
  for (const { cycle, onlyFirst } of held) {
    const own = scheduledContests({ ...ref, derived_cycle: cycle }, state, rules, today);
    for (const contest of own.contests) {
      if (
        contest.date > today ||
        (onlyFirst && Number(contest.date.slice(0, 4)) !== cycle.first) ||
        seen.has(turnoutKey(contest))
      ) {
        continue;
      }
      seen.add(turnoutKey(contest));
      found.set(
        contest,
        own.derived.has(contest) ? { cycle, ruleCitation: contest.dateCitation.citation } : null,
      );
    }
  }
  return found;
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

/** The years a cycle's elections are looked for past the window, as officeContests probes. */
const BEYOND_YEARS = 15;

/**
 * Step 8b for a cycle whose anchoring results fell on a date the rules give other than November's
 * (D-1016 A2): the contests the cycle's `date_schedule` gives an office like this one in each cycle
 * year after the anchoring result inside the window, and those after `today` of the first cycle
 * year that has any when none in the window is. A year the module refuses gives none.
 */
function ruleDateContests(
  ref: OfficeRefRow,
  cycle: DerivedCycleRow,
  schedule: string,
  rules: StateRules,
  state: string,
  today: string,
): WindowContest[] {
  const window = electionWindow(today);
  const lastYear = Number(window.to.slice(0, 4));
  const office = probeOffice(ref, state, rules, schedule, {
    first: cycle.first,
    every: cycle.every,
    citation: cycle.citation,
  });
  const contests: WindowContest[] = [];
  let year = cycle.first + cycle.every;
  for (; year <= lastYear; year += cycle.every) {
    for (const contest of probeContests(rules, office, year)) {
      if (contest.date >= window.from && contest.date <= window.to) {
        contests.push({ ...contest, seatsUp: ref.seats });
      }
    }
  }
  if (contests.some((c) => c.date > today)) {
    return contests;
  }
  for (; year <= lastYear + BEYOND_YEARS; year += cycle.every) {
    const next = probeContests(rules, office, year).filter((c) => c.date > today);
    if (next.length > 0) {
      for (const contest of next) {
        contests.push({ ...contest, seatsUp: ref.seats });
      }
      break;
    }
  }
  return contests;
}

/**
 * The proof of a cycle election's date. From a result (D-942 O-A): low, no quote, the result as
 * its source and the derived mark. From a cited election page whose quote was grounded (D-1016
 * A2), including a dated page row confirmed by an agreeing certified result: the page and its
 * quote at medium, one grounded source.
 */
function cycleMeta(via: DerivedVia, fallbackCheckedAt: string): FieldMetaRow {
  const ruleCitation = via.ruleCitation === null ? {} : { rule_citation: via.ruleCitation };
  const resultKey = via.cycle.result_key;
  if (
    via.fromPageDate === true ||
    via.cycle.basis === 'page' ||
    via.cycle.election_date !== undefined ||
    resultKey === null
  ) {
    return {
      source_url: via.cycle.citation.sourceUrl,
      quote: via.cycle.citation.quote,
      confidence: 'medium',
      checked_at: via.cycle.checked_at ?? fallbackCheckedAt,
      ...ruleCitation,
    };
  }
  return {
    source_url: via.cycle.citation.sourceUrl,
    quote: null,
    confidence: 'low',
    checked_at: via.cycle.checked_at ?? fallbackCheckedAt,
    ...ruleCitation,
    derived: { rule: 'result_cycle', inputs: [resultKey] },
  };
}

/**
 * Contests dated directly by a grounded `local-cycles` page row (`election_date`, optional
 * `second_date` / `second_kind`, and optional `seats_up`), skipping dates already produced by
 * state rules and emitting nothing for `cancelled` rows.
 */
function datedCycleContests(
  ref: OfficeRefRow,
  cycle: DerivedCycleRow,
  existingDates: ReadonlySet<string>,
): WindowContest[] {
  if (cycle.election_date === undefined || cycle.status === 'cancelled') {
    return [];
  }
  const seatsUp = cycle.seats_up ?? ref.seats;
  const out: WindowContest[] = [];
  if (!existingDates.has(cycle.election_date)) {
    out.push({
      date: cycle.election_date,
      kind: 'general',
      party: null,
      dateCitation: cycle.citation,
      electsOutright: true,
      seatsUp,
    });
  }
  if (
    cycle.second_date !== undefined &&
    cycle.second_kind !== undefined &&
    !existingDates.has(cycle.second_date)
  ) {
    out.push({
      date: cycle.second_date,
      kind: cycle.second_kind,
      party: null,
      dateCitation: cycle.citation,
      electsOutright: cycle.second_kind === 'general' || cycle.second_kind === 'general_runoff',
      seatsUp,
    });
  }
  return out;
}

/**
 * The election rows of `refs`, each office's contests by slug for its seats up next, the number
 * of offices whose election years no cited source gives (D-923), the number of rows marked derived,
 * the number of rows dated through a cited election page's cycle and the number of offices whose
 * cycle still gives no dated contest. `heldCycles` adds the votes already held of an office's
 * cycles that do not decide its next vote. With no rules module there are none.
 */
export function buildElections(input: {
  readonly refs: readonly ElectionRef[];
  readonly rules: StateRules | null;
  readonly state: string;
  readonly today: string;
  readonly now: Date;
  readonly newestRetrievedOn: string | null;
  readonly heldCycles: ReadonlyMap<string, readonly HeldCycle[]>;
}): {
  readonly elections: readonly BElection[];
  readonly contestsBySlug: ReadonlyMap<string, readonly WindowContest[]>;
  readonly yearsUnknown: number;
  readonly derivedElections: number;
  readonly pageCycleElections: number;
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
      pageCycleElections: 0,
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
      const dateSchedule = cycle.date_schedule ?? null;
      if (cycle.election_date !== undefined) {
        contests = datedCycleContests(ref, cycle, new Set());
        viaOf = () => ({ cycle, ruleCitation: cycle.citation.citation, fromPageDate: true });
      } else if (cycle.basis === 'page') {
        // A page gives years, never the date of an office no schedule dates.
        contests = [];
      } else if (dateSchedule === null) {
        contests = novemberContests(ref, cycle, input.today);
        viaOf = () => ({ cycle, ruleCitation: null });
      } else {
        contests = ruleDateContests(ref, cycle, dateSchedule, rules, input.state, input.today);
        viaOf = (contest) => ({ cycle, ruleCitation: contest.dateCitation.citation });
      }
      if (contests.length === 0) {
        derivedCycleDateUnknown += 1;
      }
    } else {
      const scheduled = scheduledContests(ref, input.state, rules, input.today);
      const scheduledWithSeats =
        cycle?.seats_up !== undefined
          ? scheduled.contests.map((contest) => ({ ...contest, seatsUp: cycle.seats_up ?? null }))
          : scheduled.contests;
      const derivedContestKeys = new Set([...scheduled.derived].map((c) => turnoutKey(c)));
      const datedPageContests =
        cycle !== null && cycle.election_date !== undefined
          ? datedCycleContests(ref, cycle, new Set(scheduledWithSeats.map((c) => c.date)))
          : [];
      const datedPageSet = new Set(datedPageContests);
      if (scheduled.yearsUnknown && datedPageContests.length === 0) {
        yearsUnknown += 1;
        if (cycle !== null) {
          derivedCycleDateUnknown += 1;
        }
      }
      const held = heldContests(
        ref,
        input.heldCycles.get(ref.slug) ?? [],
        scheduledWithSeats,
        input.state,
        rules,
        input.today,
      );
      contests = [...held.keys(), ...scheduledWithSeats, ...datedPageContests];
      viaOf = (contest) =>
        datedPageSet.has(contest) && cycle !== null
          ? { cycle, ruleCitation: cycle.citation.citation, fromPageDate: true }
          : cycle !== null && derivedContestKeys.has(turnoutKey(contest))
            ? { cycle, ruleCitation: contest.dateCitation.citation }
            : (held.get(contest) ?? null);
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
  let pageCycleElections = 0;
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
      meta = cycleMeta(via, evidence.checked_at);
      if (meta.derived === undefined) {
        pageCycleElections += 1;
      } else {
        derivedElections += 1;
      }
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
        elects_outright: contest.electsOutright, // D-1016 A3
        field_meta: meta === null ? {} : { election_date: meta },
      }),
    );
  }
  return {
    elections,
    contestsBySlug,
    yearsUnknown,
    derivedElections,
    pageCycleElections,
    derivedCycleDateUnknown,
  };
}
