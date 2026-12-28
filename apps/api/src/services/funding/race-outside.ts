import type { Db, Tx } from '@citizenrun/db';
import { peopleCyclesInScopes } from '@citizenrun/db/records';
import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type {
  MoneyOutsideTotal,
  RaceCampaigns,
  RaceOutsideMoney,
  RenderedLine,
} from '@citizenrun/shared';
import { sumLikeRows } from '@citizenrun/shared/funding';
import { fundingShown, line } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { loadDisputedPeriods, withShownFigures } from './disputed.ts';
import { coverageOf, httpsOrNull, outsideWire, spendingSpanOf } from './figures.ts';
import {
  heldRowsOf,
  loadOutsideSpending,
  noneKeysOf,
  outsideNoneLine,
  shownOutside,
} from './outside.ts';
import type { OutsideSpending, PeriodOutside } from './outside.ts';
import { measureOf, NO_CAMPAIGNS, raceCampaignsOf } from './race-campaigns.ts';
import { applyRaceRule } from './race.ts';
import { scopeFacts } from './scopes.ts';
import type { ScopeFacts } from './scopes.ts';

// Outside spending in the race for an office (D-1117, L-29): every candidate in the order given, in
// the period of the election, and the race's independent spending for and against. A special and a
// regular election of one seat in one period cannot be told apart, so every total names the election
// year and the period it is of, and none says the money was spent on one election.

const FEDERAL = 'federal';

export type RaceElection = {
  id: string;
  officeId: string;
  officeTypeId: string;
  /** The State the office is of. */
  state: string;
  date: string;
};
/** A person in the race, as the candidate list shows them; no slug without a public page. */
export type RaceCandidate = { personId: string; name: string; slug: string | null };
/** A person on the race's candidate list, with whether they still run (D-1147). */
export type RaceRunner = RaceCandidate & { running: boolean };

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
  election: Pick<RaceElection, 'id' | 'officeId' | 'date'>,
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

/** A congressional district's code in the census geography its district is stored by. */
const CONGRESS_DISTRICT = /^tiger:cd:\d{2}(\d{2})$/;
/** The census code of a delegate's district, which the FEC files under the whole State. */
const DELEGATE_DISTRICT = '98';

/**
 * The FEC's page of a federal election, at its list of independent expenditures; null for a House
 * seat whose district has no census code.
 */
export function federalElectionUrl(i: {
  officeTypeId: string;
  state: string;
  districtKey: string | null;
  date: string;
}): string | null {
  const page = (path: string): string =>
    `https://www.fec.gov/data/elections/${path}/${String(federalPeriod(i.date))}/#independent-expenditures`;
  switch (i.officeTypeId) {
    case 'us-president':
      return page('president');
    case 'us-senate':
      return page(`senate/${i.state}`);
    case 'us-house': {
      const code = CONGRESS_DISTRICT.exec(i.districtKey ?? '')?.[1];
      return code === undefined
        ? null
        : page(`house/${i.state}/${code === DELEGATE_DISTRICT ? '00' : code}`);
    }
    default:
      return null;
  }
}

/** The race's independent spending of one side; communications to members and naming ones are not in it. */
function sideOf(
  totals: readonly MoneyOutsideTotal[],
  position: 'support' | 'oppose',
  period: RacePeriod,
  scope: ScopeFacts,
  year: number,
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
  const values = { amountCents: cents, year };
  if (period.scope === FEDERAL) {
    return {
      cents,
      line: line(`money.race_outside_${position}`, { ...values, cycle: period.cycle }),
    };
  }
  const span = spendingSpanOf(period, scope) ?? { year };
  return {
    cents,
    line:
      'year' in span
        ? line(`money.race_outside_state_${position}_year`, values)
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
 * checked. The totals are of one period, and say how many of the race's candidates they count in
 * full, those left `unread` included.
 */
export function raceOutsideOf(
  input: {
    candidates: readonly (RaceCandidate & { key: string })[];
    /** How many more people are in the race than `candidates` holds. */
    unread: number;
    /** The calendar year of the race's elections. */
    year: number;
    periods: ReadonlyMap<string, MoneyPersonCycleRow>;
    scope: ScopeFacts;
    /** The first letter of the office's FEC candidate ids; null for a state's race. */
    candidateLetter: string | null;
  },
  spending: OutsideSpending,
): Omit<RaceOutsideMoney, 'sourceUrl'> {
  const { candidateLetter: letter } = input;
  const [period] = [...input.periods.values()].sort((a, b) => b.cycle - a.cycle);
  const read = input.candidates.map((candidate) => {
    const { personId, name, slug } = candidate;
    const pc = input.periods.get(personId);
    if (pc === undefined || period === undefined) {
      return {
        full: false,
        held: false,
        counts: false,
        view: {
          personId,
          name,
          slug,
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
        personId,
        name,
        slug,
        cycle: pc.cycle,
        through: spendingThrough,
        totals: outsideWire(outside, name, pc, input.scope),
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
  const listed = candidates.length + input.unread;
  return {
    status: 'known',
    candidates,
    support: sideOf(totals, 'support', period, input.scope, input.year),
    oppose: sideOf(totals, 'oppose', period, input.scope, input.year),
    counted:
      counted === listed
        ? null
        : line(
            read.some((each) => each.held)
              ? 'money.race_outside_counted_review'
              : 'money.race_outside_counted',
            { counted, listed, year: input.year },
          ),
  };
}

/** The money of a race: what others spent about it, and each candidate's own campaign. */
export type RaceMoney = { outside: RaceOutsideMoney; campaigns: RaceCampaigns };

/**
 * The money of every candidate given of an election, their own and what others spent: `off` while
 * `funding_on` is off, and `not_known` while the office's money scope is not loaded. A fixed number
 * of statements whatever the number of candidates.
 */
export async function raceMoney(
  tx: Db | Tx,
  ctx: RecordContext,
  input: {
    scope: string;
    /** Null when no candidate is listed. */
    election: RaceElection | null;
    candidates: readonly RaceRunner[];
    /** How many more people are in the race than `candidates` holds. */
    unread: number;
    /** The FEC's page of the election; a state's race takes its scope's site. */
    federalUrl?: string | null;
  },
): Promise<RaceMoney> {
  const nothing = (status: 'off' | 'not_known'): RaceMoney => ({
    outside: { status, candidates: [], ...NO_TOTALS, sourceUrl: null },
    campaigns: { status, measure: measureOf(input.scope), ...NO_CAMPAIGNS },
  });
  if (!ctx.switches.fundingOn) {
    return nothing('off');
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
    return nothing('not_known');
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
    return nothing('not_known');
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
  const outside = {
    ...raceOutsideOf(
      {
        candidates: named,
        unread: input.unread,
        year: yearOf(election.date),
        periods,
        scope,
        candidateLetter,
      },
      spending,
    ),
    sourceUrl:
      input.scope === FEDERAL ? (input.federalUrl ?? null) : httpsOrNull(scope.stateSiteUrl),
  };
  const shown = withShownFigures([...periods.values()], disputed);
  return {
    outside,
    campaigns: raceCampaignsOf({
      people: candidates,
      unread: input.unread,
      periods: new Map(shown.map((pc) => [pc.personId, pc])),
      scope,
      own: candidateLetter === null ? null : { letter: candidateLetter, state: election.state },
    }),
  };
}

/**
 * Whether the race says anything a hold or a switch must take back at once: any candidate's figure
 * or "none" line, whether or not a total stands (PC12C-01).
 */
export function sendsRaceMoney(race: Pick<RaceOutsideMoney, 'status' | 'candidates'>): boolean {
  return race.status === 'known' || race.candidates.length > 0;
}
