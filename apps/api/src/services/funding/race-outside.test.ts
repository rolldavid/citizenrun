import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { MoneyChannel } from '@citizenrun/shared';
import type { OutsideTotals } from '@citizenrun/shared/funding';
import { NO_CHANGES } from '@citizenrun/shared/funding';
import { describe, expect, it } from 'vitest';
import { periodOfElection, raceOutsideOf } from './race-outside.ts';
import type { ScopeFacts } from './scopes.ts';
import { personCycleRow } from './testing/person-cycle.ts';

// The race's outside spending from its candidates' periods (L-29, INV-81). Fixture values throughout.

const ELECTION = { id: 'election-1', officeId: 'office-1', date: '2026-11-03' };
const NONE: OutsideTotals = { totals: [], listedRows: 0, heldRows: 0 };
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
    agency: null,
    periods: [{ cycle: 2026, summaryThrough: null, spendingThrough }],
  };
}

/** A race whose candidate n has the totals given; `null` is a candidate with no period. */
function race(
  each: ReadonlyArray<{ totals: Total[]; held?: number; coverage?: string } | null>,
  spendingThrough: string | null = '2026-10-14',
) {
  const periods = new Map<string, MoneyPersonCycleRow>();
  const outside = new Map<string, OutsideTotals>();
  const candidates = each.map((one, index) => {
    const personId = IDS[index] ?? '';
    if (one !== null) {
      periods.set(
        personId,
        personCycleRow({ personId, cycle: 2026, coverage: one.coverage ?? 'covered' }),
      );
      outside.set(personId, {
        totals: one.totals as OutsideTotals['totals'],
        listedRows: one.totals.length,
        heldRows: one.held ?? 0,
      });
    }
    return {
      personId,
      name: `Fixture Candidate ${String(index + 1)}`,
      key: `zz:person:${String(index)}`,
    };
  });
  return raceOutsideOf(
    { candidates, periods, scope: scope(spendingThrough) },
    { changes: NO_CHANGES, of: (p) => outside.get(p.personId) ?? NONE },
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
      line: { template: 'money.race_outside_support', values: { amountCents: 1_000 } },
    });
    expect(found.oppose).toEqual({
      cents: 350,
      line: { template: 'money.race_outside_oppose', values: { amountCents: 350 } },
    });
    expect(found.counted).toBeNull();
    // Messages to members and ads that only name a candidate stay the candidate's own.
    expect(found.candidates[0]?.totals.map((t) => [t.channel, t.cents])).toEqual([
      ['ie_oppose', 300],
      ['ec', 90_000],
    ]);
  });

  it("a state's independent spending counts on its side", () => {
    const found = race([
      { totals: [{ channel: 'state_ie', position: 'support', cents: 10 }] },
      { totals: [{ channel: 'state_ie', position: 'oppose', cents: 20 }] },
    ]);
    expect([found.support?.cents, found.oppose?.cents]).toEqual([10, 20]);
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
      values: { counted: 2, listed: 3 },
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

describe('periodOfElection', () => {
  const row = (over: Partial<MoneyPersonCycleRow>) =>
    personCycleRow({ officeId: ELECTION.officeId, ...over });

  it('is the period stored for the election, before any other', () => {
    const named = row({ cycle: 2024, electionId: ELECTION.id });
    expect(periodOfElection([row({ cycle: 2026 }), named], ELECTION)).toBe(named);
  });

  it('federal is the two-year period of the election, a state the window that holds its date', () => {
    const federal = row({ cycle: 2026 });
    expect(periodOfElection([row({ cycle: 2028 }), federal, row({ cycle: 2024 })], ELECTION)).toBe(
      federal,
    );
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
    expect(periodOfElection([past, state], ELECTION)).toBe(state);
    expect(periodOfElection([past], ELECTION)).toBeNull();
  });

  it('never takes money raised for another office', () => {
    expect(periodOfElection([row({ cycle: 2026, officeId: 'office-2' })], ELECTION)).toBeNull();
  });
});
