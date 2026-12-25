import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { MoneyChannel } from '@citizenrun/shared';
import { NO_CHANGES } from '@citizenrun/shared/funding';
import { fundingNoneKey } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import type { PeriodOutside } from './outside.ts';
import {
  candidateLetterOf,
  federalElectionUrl,
  periodOfElection,
  raceOutsideOf,
  sendsRaceMoney,
} from './race-outside.ts';
import type { ScopeFacts } from './scopes.ts';
import { personCycleRow } from './testing/person-cycle.ts';

// The race's outside spending from its candidates' periods (L-29, INV-81). Fixture values throughout.

const ELECTION = { id: 'election-1', officeId: 'office-1', date: '2026-11-03' };
const NONE: PeriodOutside = {
  totals: [],
  listedRows: 0,
  heldRows: 0,
  withheld: false,
  otherOffice: false,
};
const IDS = [1, 2, 3].map((n) => `00000000-0000-7000-8000-00000000000${String(n)}`);

type Total = { channel: MoneyChannel; position: 'support' | 'oppose' | null; cents: number };

function scope(spendingThrough: string | null): ScopeFacts {
  return {
    scope: 'federal',
    isState: false,
    officialHosts: [],
    totalsAsFiled: false,
    stateSiteUrl: null,
    itemisationRuleUrl: null,
    byElectionYear: false,
    agency: null,
    periods: [{ cycle: 2026, summaryThrough: null, spendingThrough }],
  };
}

/** A race whose candidate n has the totals given; `null` is a candidate with no period. */
function race(
  each: ReadonlyArray<
    | ({ totals: Total[]; held?: number } & Partial<
        Pick<PeriodOutside, 'withheld' | 'otherOffice'>
      > &
        Partial<MoneyPersonCycleRow>)
    | null
  >,
  spendingThrough: string | null = '2026-10-14',
  over: { scope?: Partial<ScopeFacts>; heldNone?: readonly number[]; unread?: number } = {},
) {
  const periods = new Map<string, MoneyPersonCycleRow>();
  const outside = new Map<string, PeriodOutside>();
  const candidates = each.map((one, index) => {
    const personId = IDS[index] ?? '';
    if (one !== null) {
      const { totals, held = 0, withheld = false, otherOffice = false, ...cycle } = one;
      periods.set(personId, personCycleRow({ personId, candidateIds: ['H9ZZ00001'], ...cycle }));
      outside.set(personId, {
        totals: totals as PeriodOutside['totals'],
        listedRows: totals.length,
        heldRows: held,
        withheld,
        otherOffice,
      });
    }
    return {
      personId,
      name: `Fixture Candidate ${String(index + 1)}`,
      slug: `fixture-candidate-${String(index + 1)}`,
      key: `zz:person:${String(index)}`,
    };
  });
  const heldNoneLines = new Set(
    (over.heldNone ?? []).map((index) =>
      fundingNoneKey(candidates[index]?.key ?? '', 'federal', 2026, 'ie_none'),
    ),
  );
  return raceOutsideOf(
    {
      candidates,
      unread: over.unread ?? 0,
      year: 2026,
      periods,
      scope: { ...scope(spendingThrough), ...over.scope },
      candidateLetter: 'H',
    },
    { changes: { ...NO_CHANGES, heldNoneLines }, of: (p) => outside.get(p.personId) ?? NONE },
  );
}

const support = (cents: number): Total => ({ channel: 'ie_support', position: 'support', cents });
const oppose = (cents: number): Total => ({ channel: 'ie_oppose', position: 'oppose', cents });

describe('raceOutsideOf', () => {
  it('keeps the order given and totals for and against apart, independent spending only', () => {
    const found = race([
      { totals: [oppose(300), { channel: 'ec', position: null, cents: 90_000 }] },
      {
        totals: [
          support(100),
          oppose(50),
          { channel: 'comm_cost_support', position: 'support', cents: 70_000 },
        ],
      },
      { totals: [support(900)] },
    ]);
    expect(found.status).toBe('known');
    expect(found.candidates.map((c) => c.personId)).toEqual(IDS);
    expect(found.support).toEqual({
      cents: 1_000,
      line: {
        template: 'money.race_outside_support',
        values: { amountCents: 1_000, year: 2026, cycle: 2026 },
      },
    });
    expect(found.oppose).toEqual({
      cents: 350,
      line: {
        template: 'money.race_outside_oppose',
        values: { amountCents: 350, year: 2026, cycle: 2026 },
      },
    });
    expect(found.counted).toBeNull();
    // Messages to members and ads that only name a candidate stay the candidate's own.
    expect(found.candidates[0]?.totals.map((t) => [t.channel, t.cents])).toEqual([
      ['ie_oppose', 300],
      ['ec', 90_000],
    ]);
  });

  it("a state's independent spending counts on its side", () => {
    const state = { scope: 'WA', windowFrom: '2025-01-01', windowTo: '2026-12-31' };
    const found = race(
      [
        { ...state, totals: [{ channel: 'state_ie', position: 'support', cents: 10 }] },
        { ...state, totals: [{ channel: 'state_ie', position: 'oppose', cents: 20 }] },
        { ...state, totals: [] },
      ],
      undefined,
      { scope: { scope: 'WA', isState: true } },
    );
    expect([found.support?.cents, found.oppose?.cents]).toEqual([10, 20]);
    expect(found.support?.line).toEqual({
      template: 'money.race_outside_state_support',
      values: { amountCents: 10, year: 2026, from: '2025-01-01', to: '2026-12-31' },
    });
    // The file was read, and a spender in it may still be unidentified: never "none".
    expect(found.candidates[2]?.none?.template).toBe('money.ie_unchecked');
    expect(found.counted?.values).toEqual({ counted: 2, listed: 3, year: 2026 });
  });

  it("campaigns kept by election year are one period whatever each campaign's own dates are", () => {
    const own = (windowFrom: string | null, windowTo: string | null, cents: number) => ({
      scope: 'WA',
      windowFrom,
      windowTo,
      totals: [{ channel: 'state_ie', position: 'support', cents } as const],
    });
    const found = race(
      [
        own('2025-02-01', '2026-06-30', 5_000),
        own('2025-07-14', '2026-05-02', 900_000),
        own(null, null, 400_000),
      ],
      null,
      { scope: { scope: 'WA', isState: true, byElectionYear: true } },
    );
    expect(found.support).toEqual({
      cents: 1_305_000,
      line: {
        template: 'money.race_outside_state_support_year',
        values: { amountCents: 1_305_000, year: 2026 },
      },
    });
    expect(found.counted).toBeNull();
    // Each candidate's own line names the year too.
    expect(found.candidates.map((c) => c.totals[0]?.line.values.year)).toEqual([2026, 2026, 2026]);
  });

  it('a "none" line under review is said before any other, and the candidate is not counted', () => {
    const found = race([{ totals: [support(5)] }, { totals: [] }], undefined, { heldNone: [1] });
    expect(found.candidates[1]?.none?.template).toBe('money.under_review');
    expect(found.counted).toEqual({
      template: 'money.race_outside_counted_review',
      values: { counted: 1, listed: 2, year: 2026 },
    });
    const other = race([{ totals: [], otherOffice: true }], undefined, { heldNone: [0] });
    expect(other.candidates[0]?.none?.template).toBe('money.under_review');
    expect(other.status).toBe('not_known');
  });

  it('people past those read are in how many the totals count', () => {
    const all = [{ totals: [support(5)] }, { totals: [oppose(7)] }];
    expect(race(all).counted).toBeNull();
    expect(race(all, undefined, { unread: 40 }).counted).toEqual({
      template: 'money.race_outside_counted',
      values: { counted: 2, listed: 42, year: 2026 },
    });
  });

  it('names each candidate, one of whom nothing is known too', () => {
    const [known, unknown] = race([{ totals: [support(5)] }, null]).candidates;
    expect(known).toMatchObject({ name: 'Fixture Candidate 1', slug: 'fixture-candidate-1' });
    expect(unknown).toMatchObject({ name: 'Fixture Candidate 2', slug: 'fixture-candidate-2' });
  });

  it('a candidate whose link is in dispute is said to be under review', () => {
    const found = race([{ totals: [support(5)] }, { totals: [], withheld: true }]);
    expect(found.counted).toEqual({
      template: 'money.race_outside_counted_review',
      values: { counted: 1, listed: 2, year: 2026 },
    });
  });

  it('a candidate with a row under review is counted in part, and the line says so', () => {
    const found = race([{ totals: [support(5)], held: 1 }, { totals: [support(7)] }]);
    expect(found.support?.cents).toBe(12);
    expect(found.counted).toEqual({
      template: 'money.race_outside_counted_review',
      values: { counted: 1, listed: 2, year: 2026 },
    });
  });

  it('nobody with spending and some unchecked still says how many were checked', () => {
    const found = race([{ totals: [] }, null]);
    expect(found).toMatchObject({ status: 'known', support: null, oppose: null });
    expect(found.counted?.values).toEqual({ counted: 1, listed: 2, year: 2026 });
  });

  it('spending about another office of the candidate is never denied', () => {
    const found = race([{ totals: [], otherOffice: true }]);
    expect(found.candidates[0]?.none).toEqual({
      template: 'money.race_outside_none',
      values: { name: 'Fixture Candidate 1', through: '2026-10-14' },
    });
  });

  it('with no candidate id for this office, or a link in dispute, nothing is known', () => {
    for (const over of [{ candidateIds: ['S9ZZ00001'] }, { withheld: true }]) {
      const found = race([{ totals: [], ...over }]);
      expect(found.status).toBe('not_known');
      expect(found.candidates[0]?.none?.template).toBe('money.ie_unchecked');
    }
  });

  it('two periods are never added: the totals are of the newest', () => {
    const found = race([{ totals: [support(5)] }, { totals: [support(9)], cycle: 2024 }]);
    expect(found.support?.cents).toBe(5);
    expect(found.counted?.values).toEqual({ counted: 1, listed: 2, year: 2026 });
  });

  it('a candidate with none says so only when the period is covered and the file was read', () => {
    const templates = (found: ReturnType<typeof race>) =>
      found.candidates.map((c) => c.none?.template ?? null);
    expect(templates(race([{ totals: [] }, { totals: [support(5)] }]))).toEqual([
      'money.ie_none',
      null,
    ]);
    expect(
      templates(
        race([
          null,
          { totals: [], coverage: 'race_pending' },
          { totals: [], coverage: 'no_report' },
        ]),
      ),
    ).toEqual(['money.ie_unchecked', 'money.ie_unchecked', 'money.ie_unchecked']);
    const unread = race([{ totals: [] }], null);
    expect(templates(unread)).toEqual(['money.ie_unchecked']);
    expect(unread.status).toBe('not_known');
  });

  it('spending about a candidate with no report of their own is said, and a pending race claims nothing', () => {
    const found = race([
      { totals: [oppose(400)], coverage: 'no_report' },
      { totals: [oppose(9_000)], coverage: 'race_pending' },
    ]);
    expect(found.oppose?.cents).toBe(400);
    expect(found.candidates.map((c) => c.totals.length)).toEqual([1, 0]);
    expect(found.candidates.map((c) => c.none?.template ?? null)).toEqual([
      null,
      'money.ie_unchecked',
    ]);
  });

  it('the totals say how many candidates they count when it is not all of them', () => {
    const found = race([{ totals: [support(5)] }, null, { totals: [] }]);
    expect(found.counted).toEqual({
      template: 'money.race_outside_counted',
      values: { counted: 2, listed: 3, year: 2026 },
    });
  });

  it('a race nobody is known in is not known, with no total', () => {
    expect(race([null, null])).toMatchObject({
      status: 'not_known',
      support: null,
      oppose: null,
      counted: null,
    });
  });
});

it('a federal race keeps the candidate ids of its own office, and a state race has none', () => {
  expect(
    ['us-house', 'us-senate', 'us-president'].map((type) => candidateLetterOf('federal', type)),
  ).toEqual(['H', 'S', 'P']);
  expect(candidateLetterOf('WA', 'state-house')).toBeNull();
});

describe('periodOfElection', () => {
  const row = (over: Partial<MoneyPersonCycleRow>) =>
    personCycleRow({ officeId: ELECTION.officeId, ...over });

  it('is the period stored for the election, before any other', () => {
    const named = row({ cycle: 2024, electionId: ELECTION.id });
    expect(periodOfElection([row({ cycle: 2026 }), named], ELECTION, false)).toBe(named);
  });

  it('federal is the two-year period of the election, a state the window that holds its date', () => {
    const federal = row({ cycle: 2026 });
    expect(
      periodOfElection([row({ cycle: 2028 }), federal, row({ cycle: 2024 })], ELECTION, false),
    ).toBe(federal);
    const state = row({
      scope: 'WA',
      cycle: 2026,
      windowFrom: '2025-01-01',
      windowTo: '2026-12-31',
    });
    const past = row({
      scope: 'WA',
      cycle: 2025,
      windowFrom: '2023-01-01',
      windowTo: '2024-12-31',
    });
    expect(periodOfElection([past, state], ELECTION, false)).toBe(state);
    expect(periodOfElection([past], ELECTION, false)).toBeNull();
  });

  it("is the period of the election's year where the scope is kept by it, not by its dates", () => {
    // The last gift came in long before election day.
    const own = { scope: 'WA', windowFrom: '2025-02-01', windowTo: '2026-06-30' };
    const [now, past] = [row({ ...own, cycle: 2026 }), row({ ...own, cycle: 2025 })];
    expect(periodOfElection([past, now], ELECTION, true)).toBe(now);
    expect(periodOfElection([past], ELECTION, true)).toBeNull();
  });

  it('never takes money raised for another office', () => {
    expect(
      periodOfElection([row({ cycle: 2026, officeId: 'office-2' })], ELECTION, false),
    ).toBeNull();
  });
});

describe('sendsRaceMoney', () => {
  it('a race with any candidate is never kept by a cache', () => {
    expect(sendsRaceMoney(race([null]))).toBe(true);
    expect(sendsRaceMoney({ ...race([]), candidates: [] })).toBe(false);
  });
});

describe('federalElectionUrl', () => {
  const of = (over: Partial<Parameters<typeof federalElectionUrl>[0]>) =>
    federalElectionUrl({
      officeTypeId: 'us-house',
      state: 'NC',
      districtKey: 'tiger:cd:3702',
      date: '2026-11-03',
      ...over,
    });
  const PAGE = 'https://www.fec.gov/data/elections';

  it('is the page of the seat in the period the election falls in', () => {
    expect(of({})).toBe(`${PAGE}/house/NC/02/2026/#independent-expenditures`);
    expect(of({ date: '2025-09-09' })).toBe(`${PAGE}/house/NC/02/2026/#independent-expenditures`);
    expect(of({ officeTypeId: 'us-senate', districtKey: null })).toBe(
      `${PAGE}/senate/NC/2026/#independent-expenditures`,
    );
    expect(of({ officeTypeId: 'us-president', date: '2028-11-07' })).toBe(
      `${PAGE}/president/2028/#independent-expenditures`,
    );
  });

  it("files a delegate's seat under the whole State, as one at large is", () => {
    expect(of({ state: 'DC', districtKey: 'tiger:cd:1198' })).toContain('/house/DC/00/2026/');
    expect(of({ state: 'AK', districtKey: 'tiger:cd:0200' })).toContain('/house/AK/00/2026/');
  });

  it('is null for a district with no census code and for any other office', () => {
    expect(of({ districtKey: null })).toBeNull();
    expect(of({ districtKey: 'zz:fixture:1' })).toBeNull();
    expect(of({ officeTypeId: 'us-delegate' })).toBeNull();
  });
});
