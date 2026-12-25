import type { Db, Tx } from '@citizenrun/db';
import { peopleCyclesInScopes } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { MoneyOutsideTotal, RaceOutsideMoney } from '@citizenrun/shared';
import { sumLikeRows } from '@citizenrun/shared/funding';
import { fundingShown, line } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { coverageOf, outsideWire } from './figures.ts';
import { loadOutsideSpending, noneKeysOf, outsideNoneLine, shownOutside } from './outside.ts';
import type { OutsideSpending } from './outside.ts';
import { applyRaceRule } from './race.ts';
import { scopeFacts } from './scopes.ts';
import type { ScopeFacts } from './scopes.ts';

// Outside spending in the race for an office (D-1117, L-29): every listed candidate in the order
// given, in the period of the election, and the race's independent spending for and against.

const FEDERAL = 'federal';

export type RaceElection = { id: string; officeId: string; date: string };
/** A candidate as the office page lists them. */
export type RaceCandidate = { personId: string; name: string };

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
  election: RaceElection,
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
  return {
    cents,
    line: line(
      position === 'support' ? 'money.race_outside_support' : 'money.race_outside_oppose',
      { amountCents: cents },
    ),
  };
}

/**
 * The race from its candidates' periods, after the race rule. A candidate with no row says that none
 * is reported only when their period and its spending file prove it; any other says it is not
 * checked, and the totals say how many candidates they count.
 */
export function raceOutsideOf(
  input: {
    candidates: readonly (RaceCandidate & { key: string })[];
    periods: ReadonlyMap<string, MoneyPersonCycleRow>;
    scope: ScopeFacts;
  },
  spending: OutsideSpending,
): RaceOutsideMoney {
  const read = input.candidates.map((candidate) => {
    const pc = input.periods.get(candidate.personId) ?? null;
    if (pc === null) {
      return {
        known: false,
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
      input.scope.periods.find((period) => period.cycle === pc.cycle)?.spendingThrough ?? null;
    const proven = coverage === 'covered' && outside.heldRows === 0 && spendingThrough !== null;
    return {
      known: outside.listedRows > 0 || proven,
      view: {
        personId: candidate.personId,
        cycle: pc.cycle,
        through: spendingThrough,
        totals: outsideWire(outside, candidate.name, pc.cycle),
        none:
          outside.listedRows > 0
            ? null
            : (outsideNoneLine(
                {
                  scope: pc.scope,
                  coverage,
                  spendingThrough,
                  outside,
                  noneKey:
                    noneKeysOf(candidate.key, [pc.cycle]).get(`${String(pc.cycle)}|ie_none`) ??
                    null,
                },
                candidate.name,
                spending.changes,
              ) ?? line('money.ie_unchecked', {})),
      },
    };
  });
  const candidates = read.map((each) => each.view);
  const counted = read.filter((each) => each.known).length;
  const totals = candidates.flatMap((candidate) => candidate.totals);
  const support = sideOf(totals, 'support');
  const oppose = sideOf(totals, 'oppose');
  const summed: Totals =
    support === null && oppose === null
      ? NO_TOTALS
      : {
          support,
          oppose,
          counted:
            counted === candidates.length
              ? null
              : line('money.race_outside_counted', { counted, listed: candidates.length }),
        };
  return { status: counted === 0 ? 'not_known' : 'known', candidates, ...summed };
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
  const [scope, cycles, keys] = await Promise.all([
    scopeFacts(tx, input.scope),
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
  const spending = await loadOutsideSpending(tx, {
    personIds,
    scopes: [input.scope],
    noneKeys: named.flatMap((c) => {
      const pc = periods.get(c.personId);
      return pc?.scope === FEDERAL ? [...noneKeysOf(c.key, [pc.cycle]).values()] : [];
    }),
  });
  return raceOutsideOf({ candidates: named, periods, scope }, spending);
}
