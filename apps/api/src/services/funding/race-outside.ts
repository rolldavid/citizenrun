import type { Db, Tx } from '@citizenrun/db';
import { peopleCyclesInScopes } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { MoneyOutsideTotal, RaceOutsideMoney, RenderedLine } from '@citizenrun/shared';
import { sumLikeRows } from '@citizenrun/shared/funding';
import { fundingShown, line } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { loadDisputedPeriods } from './disputed.ts';
import { coverageOf, outsideWire } from './figures.ts';
import { loadOutsideSpending, noneKeysOf, outsideNoneLine, shownOutside } from './outside.ts';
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

function samePeriod(a: RacePeriod, b: RacePeriod): boolean {
  return a.cycle === b.cycle && a.windowFrom === b.windowFrom && a.windowTo === b.windowTo;
}

type Totals = Pick<RaceOutsideMoney, 'support' | 'oppose' | 'counted'>;
const NO_TOTALS: Totals = { support: null, oppose: null, counted: null };

/** The two-year federal period an election falls in. */
function federalPeriod(date: string): number {
  const year = Number(date.slice(0, 4));
  return year + (year % 2);
}

/**
 * The person's period of the election: the one stored for that election, else the newest one for
 * its office whose federal period or state window holds the election's date. Never another period.
 */
export function periodOfElection(
  cycles: readonly MoneyPersonCycleRow[],
  election: Omit<RaceElection, 'officeTypeId'>,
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
      return pc.scope === FEDERAL
        ? pc.cycle === federalPeriod(election.date)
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
  const side =
    period.scope === FEDERAL
      ? line(`money.race_outside_${position}`, { amountCents: cents, cycle: period.cycle })
      : line(`money.race_outside_state_${position}`, {
          amountCents: cents,
          from: period.windowFrom,
          to: period.windowTo,
        });
  return { cents, line: side };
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
  if (outside.otherOffice && read.proven) {
    // Spending names them as a candidate for another office, so "none" is said of this one only.
    return line('money.race_outside_none', {
      name: candidate.name,
      through: read.spendingThrough,
    });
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
  return said ?? line('money.ie_unchecked', {});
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
    const counts = samePeriod(pc, period);
    const listed = outside.listedRows > 0;
    return {
      full: counts && outside.heldRows === 0 && (listed || proven),
      held: outside.heldRows > 0,
      counts: counts && (listed || proven),
      view: {
        personId: candidate.personId,
        cycle: pc.cycle,
        through: spendingThrough,
        totals: outsideWire(outside, candidate.name, pc),
        none: noneOf(candidate, pc, outside, { spendingThrough, proven }, spending),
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
    support: sideOf(totals, 'support', period),
    oppose: sideOf(totals, 'oppose', period),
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
  input: { scope: string; election: RaceElection; candidates: readonly RaceCandidate[] },
): Promise<RaceOutsideMoney> {
  const empty = { candidates: [], ...NO_TOTALS };
  if (!ctx.switches.fundingOn) {
    return { status: 'off', ...empty };
  }
  // A person listed twice, in a primary and its runoff, is one candidate, at their first place.
  const candidates = [...new Map(input.candidates.map((c) => [c.personId, c])).values()];
  if (!fundingShown(ctx, FEDERAL) || !fundingShown(ctx, input.scope) || candidates.length === 0) {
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
    const pc = periodOfElection(ofPerson, input.election);
    if (pc !== null) {
      periods.set(personId, pc);
    }
  }
  const keyOf = new Map(keys.map((row) => [row.id, row.key]));
  const named = candidates.map((c) => ({ ...c, key: keyOf.get(c.personId) ?? '' }));
  const candidateLetter = candidateLetterOf(input.scope, input.election.officeTypeId);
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
