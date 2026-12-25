import type { Db, Tx } from '@citizenrun/db';
import { peopleCyclesInScopes } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { MoneyOutsideTotal, RaceOutsideMoney, RenderedLine } from '@citizenrun/shared';
import { sumLikeRows } from '@citizenrun/shared/funding';
import { fundingShown, line } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { loadDisputedPeriods } from './disputed.ts';
import { coverageOf, outsideWire, spendingSpanOf } from './figures.ts';
import {
  heldRowsOf,
  loadOutsideSpending,
  noneKeysOf,
  outsideNoneLine,
  shownOutside,
} from './outside.ts';
import type { OutsideSpending, PeriodOutside } from './outside.ts';
import { applyRaceRule } from './race.ts';
import { scopeFacts } from './scopes.ts';
import type { ScopeFacts } from './scopes.ts';

// Outside spending in the race for an office (D-1117, L-29): every listed candidate in the order
// given, in the period of the election, and the race's independent spending for and against. A
// special and a regular election of one seat in one period cannot be told apart, so every line names
// the period and none says the money was spent on this election.

const FEDERAL = 'federal';

export type RaceElection = { id: string; officeId: string; officeTypeId: string; date: string };
/** A candidate as the office page lists them. */
export type RaceCandidate = { personId: string; name: string };

/** The first letter of the FEC candidate ids of each federal office. */
const CANDIDATE_LETTERS: Readonly<Record<string, string>> = {
  'us-house': 'H',
  'us-senate': 'S',
  'us-president': 'P',
};

/** The letter a race's federal spending rows are kept by; null for a state's race. */
export function candidateLetterOf(scope: string, officeTypeId: string): string | null {
  return scope === FEDERAL ? (CANDIDATE_LETTERS[officeTypeId] ?? '-') : null;
}

type RacePeriod = Pick<MoneyPersonCycleRow, 'scope' | 'cycle' | 'windowFrom' | 'windowTo'>;

/**
 * Whether two candidates' periods are one. Where campaigns are kept by election year the year alone
 * says so: the stored window is each campaign's own first and last contribution.
 */
function samePeriod(a: RacePeriod, b: RacePeriod, byYear: boolean): boolean {
  return (
    a.cycle === b.cycle && (byYear || (a.windowFrom === b.windowFrom && a.windowTo === b.windowTo))
  );
}

type Totals = Pick<RaceOutsideMoney, 'support' | 'oppose' | 'counted'>;
const NO_TOTALS: Totals = { support: null, oppose: null, counted: null };

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/** The two-year federal period an election falls in. */
function federalPeriod(date: string): number {
  const year = yearOf(date);
  return year + (year % 2);
}

/**
 * The person's period of the election: the one stored for that election, else the newest one for
 * its office whose federal period or state window holds the election's date, or whose year is the
 * election's where campaigns are kept `byYear`. Never another period.
 */
export function periodOfElection(
  cycles: readonly MoneyPersonCycleRow[],
  election: Omit<RaceElection, 'officeTypeId'>,
  byYear: boolean,
): MoneyPersonCycleRow | null {
  const newest = [...cycles].sort((a, b) => b.cycle - a.cycle);
  const named = newest.find((pc) => pc.electionId === election.id);
  if (named !== undefined) {
    return named;
  }
  return (
    newest.find((pc) => {
      if (pc.officeId !== election.officeId) {
        return false;
      }
      if (pc.scope === FEDERAL) {
        return pc.cycle === federalPeriod(election.date);
      }
      return byYear
        ? pc.cycle === yearOf(election.date)
        : pc.windowFrom !== null &&
            pc.windowTo !== null &&
            pc.windowFrom <= election.date &&
            election.date <= pc.windowTo;
    }) ?? null
  );
}

/** The race's independent spending of one side; communications to members and naming ones are not in it. */
function sideOf(
  totals: readonly MoneyOutsideTotal[],
  position: 'support' | 'oppose',
  period: RacePeriod,
  scope: ScopeFacts,
): RaceOutsideMoney['support'] {
  const ofSide = totals.filter(
    (total) =>
      total.position === position &&
      (total.channel === `ie_${position}` || total.channel === 'state_ie'),
  );
  if (ofSide.length === 0) {
    return null;
  }
  const cents = sumLikeRows(
    ofSide.map((total) => ({ channel: total.channel, amountNetCents: total.cents })),
  );
  const values = { amountCents: cents };
  if (period.scope === FEDERAL) {
    return {
      cents,
      line: line(`money.race_outside_${position}`, { ...values, cycle: period.cycle }),
    };
  }
  const span = spendingSpanOf(period, scope) ?? { year: period.cycle };
  return {
    cents,
    line:
      'year' in span
        ? line(`money.race_outside_state_${position}_year`, { ...values, year: span.year })
        : line(`money.race_outside_state_${position}`, {
            ...values,
            from: span.from,
            to: span.to,
          }),
  };
}

/** What a candidate with no total says; null with one. */
function noneOf(
  candidate: RaceCandidate & { key: string },
  pc: MoneyPersonCycleRow,
  outside: PeriodOutside,
  read: { spendingThrough: string | null; proven: boolean },
  spending: OutsideSpending,
): RenderedLine | null {
  if (outside.listedRows > 0) {
    return null;
  }
  const noneKey = noneKeysOf(candidate.key, [pc.cycle]).get(`${String(pc.cycle)}|ie_none`) ?? null;
  const said = outsideNoneLine(
    {
      scope: pc.scope,
      coverage: coverageOf(pc.coverage),
      // With no candidate id for this office nothing was looked for, so nothing is denied.
      spendingThrough: read.proven ? read.spendingThrough : null,
      outside,
      noneKey,
    },
    candidate.name,
    spending.changes,
  );
  if (outside.otherOffice && read.proven && !isUnderReview(said)) {
    // Spending names them as a candidate for another office, so "none" is said of this one only.
    return line('money.race_outside_none', {
      name: candidate.name,
      through: read.spendingThrough,
    });
  }
  return said ?? line('money.ie_unchecked', {});
}

/** Whether the "none" line is itself held or withdrawn: nothing is said of the candidate then. */
function isUnderReview(said: RenderedLine | null): boolean {
  return said?.template === 'money.under_review';
}

/**
 * The race from its candidates' periods, after the race rule. A candidate with no row says that none
 * is reported only when their period and its spending file prove it; any other says it is not
 * checked. The totals are of one period, and say how many candidates they count in full.
 */
export function raceOutsideOf(
  input: {
    candidates: readonly (RaceCandidate & { key: string })[];
    periods: ReadonlyMap<string, MoneyPersonCycleRow>;
    scope: ScopeFacts;
    /** The first letter of the office's FEC candidate ids; null for a state's race. */
    candidateLetter: string | null;
  },
  spending: OutsideSpending,
): RaceOutsideMoney {
  const { candidateLetter: letter } = input;
  const [period] = [...input.periods.values()].sort((a, b) => b.cycle - a.cycle);
  const read = input.candidates.map((candidate) => {
    const pc = input.periods.get(candidate.personId);
    if (pc === undefined || period === undefined) {
      return {
        full: false,
        held: false,
        counts: false,
        view: {
          personId: candidate.personId,
          cycle: null,
          through: null,
          totals: [],
          none: line('money.ie_unchecked', {}),
        },
      };
    }
    const coverage = coverageOf(pc.coverage);
    const outside = shownOutside(spending, pc, coverage);
    const spendingThrough =
      input.scope.periods.find((each) => each.cycle === pc.cycle)?.spendingThrough ?? null;
    // Only a federal file proves that nobody spent (INV-81), and only for an id it was read by.
    const proven =
      pc.scope === FEDERAL &&
      coverage === 'covered' &&
      spendingThrough !== null &&
      !outside.withheld &&
      outside.heldRows === 0 &&
      (letter === null || pc.candidateIds.some((id) => id.startsWith(letter)));
    const none = noneOf(candidate, pc, outside, { spendingThrough, proven }, spending);
    const heldRows = heldRowsOf(outside);
    const known = outside.listedRows > 0 || (proven && !isUnderReview(none));
    const counts = known && samePeriod(pc, period, input.scope.byElectionYear);
    return {
      full: counts && heldRows === 0,
      held: heldRows > 0 || isUnderReview(none),
      counts,
      view: {
        personId: candidate.personId,
        cycle: pc.cycle,
        through: spendingThrough,
        totals: outsideWire(outside, candidate.name, pc, input.scope),
        none,
      },
    };
  });
  const candidates = read.map((each) => each.view);
  const counting = read.filter((each) => each.counts);
  if (period === undefined || counting.length === 0) {
    return { status: 'not_known', candidates, ...NO_TOTALS };
  }
  const totals = counting.flatMap((each) => each.view.totals);
  const counted = read.filter((each) => each.full).length;
  return {
    status: 'known',
    candidates,
    support: sideOf(totals, 'support', period, input.scope),
    oppose: sideOf(totals, 'oppose', period, input.scope),
    counted:
      counted === candidates.length
        ? null
        : line(
            read.some((each) => each.held)
              ? 'money.race_outside_counted_review'
              : 'money.race_outside_counted',
            { counted, listed: candidates.length },
          ),
  };
}

/**
 * Outside spending for every listed candidate of an election: `off` while `funding_on` is off, and
 * `not_known` while the office's money scope is not loaded. A fixed number of statements whatever
 * the number of candidates.
 */
export async function raceOutsideMoney(
  tx: Db | Tx,
  ctx: RecordContext,
  input: {
    scope: string;
    /** Null when no candidate is listed. */
    election: RaceElection | null;
    candidates: readonly RaceCandidate[];
  },
): Promise<RaceOutsideMoney> {
  const empty = { candidates: [], ...NO_TOTALS };
  if (!ctx.switches.fundingOn) {
    return { status: 'off', ...empty };
  }
  // A person listed twice, in a primary and its runoff, is one candidate, at their first place.
  const candidates = [...new Map(input.candidates.map((c) => [c.personId, c])).values()];
  const { election } = input;
  if (
    !fundingShown(ctx, FEDERAL) ||
    !fundingShown(ctx, input.scope) ||
    election === null ||
    candidates.length === 0
  ) {
    return { status: 'not_known', ...empty };
  }
  const personIds = candidates.map((c) => c.personId);
  const [scope, disputed, cycles, keys] = await Promise.all([
    scopeFacts(tx, input.scope),
    loadDisputedPeriods(tx, { personIds, scopes: [input.scope] }),
    peopleCyclesInScopes(tx, personIds, [input.scope]),
    // index: people_pkey
    tx.execute<{ id: string; key: string }>(
      sql`select id, source_key as key from people where id = any(${sql.param(personIds)}::uuid[])`,
      'objects',
    ),
  ]);
  if (scope === null) {
    return { status: 'not_known', ...empty };
  }
  const byPerson = new Map<string, MoneyPersonCycleRow[]>();
  for (const pc of await applyRaceRule(tx, cycles)) {
    byPerson.set(pc.personId, [...(byPerson.get(pc.personId) ?? []), pc]);
  }
  const periods = new Map<string, MoneyPersonCycleRow>();
  for (const [personId, ofPerson] of byPerson) {
    const pc = periodOfElection(ofPerson, election, scope.byElectionYear);
    if (pc !== null) {
      periods.set(personId, pc);
    }
  }
  const keyOf = new Map(keys.map((row) => [row.id, row.key]));
  const named = candidates.map((c) => ({ ...c, key: keyOf.get(c.personId) ?? '' }));
  const candidateLetter = candidateLetterOf(input.scope, election.officeTypeId);
  const spending = await loadOutsideSpending(tx, {
    personIds,
    scopes: [input.scope],
    disputed,
    candidateLetter,
    noneKeys: named.flatMap((c) => {
      const pc = periods.get(c.personId);
      return pc?.scope === FEDERAL ? [...noneKeysOf(c.key, [pc.cycle]).values()] : [];
    }),
  });
  return raceOutsideOf({ candidates: named, periods, scope, candidateLetter }, spending);
}

/** A candidacy as an office page lists it, soonest election first. */
type ListedCandidacy = {
  electionId: string;
  electionDate: string;
  person: { id: string; name: string };
};

/**
 * The race an office page's candidates are in: the election of the first one listed, which is the
 * soonest with a candidate, with everyone listed for it or for a later one of the same year, as a
 * primary and its general election are. The next election that can still be filed for may be
 * another race, so it does not decide.
 */
export function raceOfListed(
  office: { id: string; officeTypeId: string },
  listed: readonly ListedCandidacy[],
): { election: RaceElection | null; candidates: RaceCandidate[] } {
  const [first] = listed;
  if (first === undefined) {
    return { election: null, candidates: [] };
  }
  const year = yearOf(first.electionDate);
  return {
    election: {
      id: first.electionId,
      officeId: office.id,
      officeTypeId: office.officeTypeId,
      date: first.electionDate,
    },
    candidates: listed
      .filter((candidacy) => yearOf(candidacy.electionDate) === year)
      .map(({ person }) => ({ personId: person.id, name: person.name })),
  };
}

/**
 * The outside spending an office page carries. A federal office reads the federal scope and any
 * other its state's, as its Funding pointer does.
 */
export function officeRaceOutside(
  tx: Db | Tx,
  ctx: RecordContext,
  office: { id: string; officeTypeId: string; level: string; state: string },
  listed: readonly ListedCandidacy[],
): Promise<RaceOutsideMoney> {
  return raceOutsideMoney(tx, ctx, {
    scope: office.level === FEDERAL ? FEDERAL : office.state,
    ...raceOfListed(office, listed),
  });
}

/**
 * Whether the race says anything a hold or a switch must take back at once: any candidate's figure
 * or "none" line, whether or not a total stands (PC12C-01).
 */
export function sendsRaceMoney(race: RaceOutsideMoney): boolean {
  return race.status === 'known' || race.candidates.length > 0;
}
