import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMoneyLegislators } from './inputs.ts';
import { LegislatorSchema } from './types.ts';
import type {
  BFinanceFilerLink,
  CandidateSummaryRow,
  FederalElection,
  FiledCandidate,
  Legislator,
} from './types.ts';
import { buildWindows, fecKindOf, generalElectionDay, seatOf } from './windows.ts';
import type { WindowInputs } from './windows.ts';
import { FIXTURE_NOW, candidateLink, committeeLink, receipt } from './windows.fixtures.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'windows');
const SENATORS = await parseMoneyLegislators(
  readFileSync(join(DIR, 'legislators-current-senators.csv'), 'utf8'),
);
const RACE = JSON.parse(readFileSync(join(DIR, 'zz-race.json'), 'utf8')) as {
  office: { officeKey: string; officeType: 'us-house' };
  elections: Omit<FederalElection, 'officeKey' | 'officeType' | 'state' | 'district'>[];
  incumbent: unknown;
  filings: FiledCandidate[];
};
const INCUMBENT = LegislatorSchema.parse(RACE.incumbent);
const RACE_ELECTIONS: FederalElection[] = RACE.elections.map((e) => ({
  ...e,
  officeKey: RACE.office.officeKey,
  officeType: 'us-house',
  state: 'ZZ',
  district: '01',
}));
const GENERAL = 'zz-us-house-district-1|2026-11-03|general|';

const senator = (bioguide: string): Legislator => {
  const found = SENATORS.find((s) => s.bioguideId === bioguide);
  if (found === undefined) {
    throw new Error(`no fixture senator ${bioguide}`);
  }
  return found;
};

function inputs(over: Partial<WindowInputs>): WindowInputs {
  return {
    cycles: [2024, 2026],
    currentCycle: 2026,
    today: '2026-11-15',
    legislators: [],
    officeholders: [],
    filedCandidates: [],
    elections: [],
    certifiedSenate: new Set(),
    specials: [],
    links: [],
    unregistered: new Set(),
    checked: new Map(),
    candidateSummaries: new Map(),
    ccl: [],
    cm: new Map(),
    rows: [],
    now: FIXTURE_NOW,
    ...over,
  };
}

function summary(candidateId: string, over: Partial<CandidateSummaryRow>): CandidateSummaryRow {
  return {
    cycle: 2026,
    candidateId,
    totalReceiptsCents: null,
    otherCommitteeContributionsCents: null,
    partyContributionsCents: null,
    committeeRefundsCents: null,
    individualItemisedCents: null,
    individualUnitemisedCents: null,
    coverageEnd: null,
    ...over,
  };
}

describe('seatOf', () => {
  it('seat classes and next election years for a class 1, class 2 and class 3 senator on 2027-02-01 and on 2026-11-15', () => {
    expect(generalElectionDay(2026)).toBe('2026-11-03');
    // 2026-11-15, the 2026 general held and not certified: class 2 is up and its next year is 2026.
    expect(seatOf(1, null, 2026, '2026-11-15', false)).toEqual({
      seatClass: 1,
      seatUpInCycle: false,
      nextElectionYear: 2030,
    });
    expect(seatOf(2, null, 2026, '2026-11-15', false)).toEqual({
      seatClass: 2,
      seatUpInCycle: true,
      nextElectionYear: 2026,
    });
    expect(seatOf(3, null, 2026, '2026-11-15', false)).toEqual({
      seatClass: 3,
      seatUpInCycle: false,
      nextElectionYear: 2028,
    });
    // Certification after the election moves class 2 on to 2032.
    expect(seatOf(2, null, 2026, '2026-11-15', true).nextElectionYear).toBe(2032);
    // A certified result before the election day is the earlier general's: nothing moves.
    expect(seatOf(2, null, 2026, '2026-10-01', true).nextElectionYear).toBe(2026);
    // On 2027-01-02 the new Senate has not sat; on 2027-01-03 it has.
    expect(seatOf(2, null, 2026, '2027-01-02', false).nextElectionYear).toBe(2026);
    expect(seatOf(2, null, 2026, '2027-01-03', false).nextElectionYear).toBe(2032);
    // 2027-02-01, in the 2028 cycle.
    expect(seatOf(1, null, 2028, '2027-02-01', false)).toEqual({
      seatClass: 1,
      seatUpInCycle: false,
      nextElectionYear: 2030,
    });
    expect(seatOf(2, null, 2028, '2027-02-01', false)).toEqual({
      seatClass: 2,
      seatUpInCycle: false,
      nextElectionYear: 2032,
    });
    expect(seatOf(3, null, 2028, '2027-02-01', false)).toEqual({
      seatClass: 3,
      seatUpInCycle: true,
      nextElectionYear: 2028,
    });
    expect(seatOf(null, null, 2026, '2026-11-15', false)).toEqual({
      seatClass: null,
      seatUpInCycle: null,
      nextElectionYear: null,
    });
  });

  it('a special election entry makes a class 3 seat up in 2026', () => {
    expect(seatOf(3, { year: 2026 }, 2026, '2026-05-01', false)).toEqual({
      seatClass: 3,
      seatUpInCycle: true,
      nextElectionYear: 2026,
    });
    expect(seatOf(3, { year: 2026 }, 2026, '2027-02-01', false).nextElectionYear).toBe(2028);
    const special = senator('B001267');
    const out = buildWindows(
      inputs({
        legislators: [special],
        specials: [
          {
            state: special.state,
            class: 3,
            person: special.personKey,
            special_election_year: 2026,
            next_election_year: 2026,
            source_url: 'https://www.senate.gov/',
            decided_on: '2026-12-04',
          },
        ],
      }),
    );
    // The seat is up in the current cycle, so the window is that cycle alone.
    expect(
      out.personCycles.map((p) => [p.cycle, p.seat_up_in_cycle, p.window_first_cycle]),
    ).toEqual([[2026, true, 2026]]);
  });
});

describe('buildWindows', () => {
  it("Jacky Rosen's window covers 2023-24 and 2025-26", () => {
    const rosen = senator('R000608');
    expect(rosen.senateClass).toBe(1);
    const out = buildWindows(inputs({ legislators: [rosen] }));
    expect(out.personCycles.map((p) => [p.cycle, p.window_first_cycle, p.seat_class])).toEqual([
      [2024, 2024, 1],
      [2026, 2024, 1],
    ]);
    expect(out.personCycles.map((p) => p.next_election_year)).toEqual([2030, 2030]);
    expect(out.personCycles.map((p) => p.role)).toEqual(['candidate', 'officeholder']);
  });

  it('a class 3 senator on a build without 2022 gets window_gap for 2022', () => {
    const class3 = senator('B001267');
    expect(class3.senateClass).toBe(3);
    const links = [2024, 2026].map((cycle) =>
      committeeLink({
        personKey: class3.personKey,
        candidateId: class3.fecIds[0] ?? '',
        committeeId: 'C99200001',
        cycle,
      }),
    );
    const out = buildWindows(inputs({ legislators: [class3], links }));
    expect(out.personCycles.map((p) => [p.cycle, p.coverage, p.window_first_cycle])).toEqual([
      [2022, 'window_gap', 2022],
      [2024, 'covered', 2022],
      [2026, 'covered', 2022],
    ]);
    const class2 = senator('C001035');
    const two = buildWindows(inputs({ legislators: [class2] }));
    expect(
      two.personCycles.map((p) => [p.cycle, p.window_first_cycle, p.seat_up_in_cycle]),
    ).toEqual([[2026, 2026, true]]);
  });

  function raceInputs(over: Partial<WindowInputs> = {}): WindowInputs {
    const links: BFinanceFilerLink[] = [
      ...[2024, 2026].flatMap((cycle) => [
        candidateLink({ personKey: INCUMBENT.personKey, candidateId: 'H4ZZ01001', cycle }),
        committeeLink({
          personKey: INCUMBENT.personKey,
          candidateId: 'H4ZZ01001',
          committeeId: 'C99300001',
          cycle,
        }),
      ]),
      candidateLink({
        personKey: 'filing:fixture-zz-linked',
        candidateId: 'H6ZZ01002',
        cycle: 2026,
        reviewedOn: '2026-11-20',
      }),
      committeeLink({
        personKey: 'filing:fixture-zz-linked',
        candidateId: 'H6ZZ01002',
        committeeId: 'C99300002',
        cycle: 2026,
      }),
    ];
    return inputs({
      legislators: [INCUMBENT],
      officeholders: [
        {
          personKey: INCUMBENT.personKey,
          officeKey: RACE.office.officeKey,
          officeType: 'us-house',
        },
      ],
      filedCandidates: RACE.filings,
      elections: RACE_ELECTIONS,
      links,
      ...over,
    });
  }

  it("a race with three filed candidates, two linked and one unreviewed, gives all three race_pending for the coming cycle and leaves the incumbent's 2023-24 row covered", () => {
    const out = buildWindows(raceInputs());
    const rows = new Map(out.personCycles.map((p) => [p.source_key, p]));
    expect(out.racePending).toEqual([GENERAL]);
    for (const person of [
      INCUMBENT.personKey,
      'filing:fixture-zz-linked',
      'filing:fixture-zz-unreviewed',
    ]) {
      const row = rows.get(`${person}|federal|2026`);
      expect(row?.coverage).toBe('race_pending');
      expect(row?.election_key).toBe(GENERAL);
    }
    // The sitting member's own filing is the member's row, not a second person.
    expect(rows.has('filing:fixture-zz-incumbent|federal|2026')).toBe(false);
    expect(rows.get(`${INCUMBENT.personKey}|federal|2026`)?.role).toBe('both');
    expect(rows.get(`${INCUMBENT.personKey}|federal|2024`)).toMatchObject({
      coverage: 'covered',
      election_key: null,
    });
  });

  it('an unregistered decision gives no_registration and does not make the race pending', () => {
    const out = buildWindows(
      raceInputs({ unregistered: new Set(['filing:fixture-zz-unreviewed|2026']) }),
    );
    expect(out.racePending).toEqual([]);
    const coverage = Object.fromEntries(
      out.personCycles.filter((p) => p.cycle === 2026).map((p) => [p.person_key, p.coverage]),
    );
    expect(coverage).toEqual({
      [INCUMBENT.personKey]: 'covered',
      'filing:fixture-zz-linked': 'covered',
      'filing:fixture-zz-unreviewed': 'no_registration',
    });
  });

  it('elections_in_cycle counts a primary, a general and a runoff as 3', () => {
    const out = buildWindows(raceInputs());
    const row = out.personCycles.find(
      (p) => p.person_key === INCUMBENT.personKey && p.cycle === 2026,
    );
    expect(row?.elections_in_cycle).toBe(3);
    expect(row?.office_key).toBe(RACE.office.officeKey);
    // No election of the office is listed for 2023-24.
    const earlier = out.personCycles.find(
      (p) => p.person_key === INCUMBENT.personKey && p.cycle === 2024,
    );
    expect(earlier?.elections_in_cycle).toBeNull();
  });

  it('committee money is OTHER_POL_CMTE_CONTRIB plus POL_PTY_CONTRIB less CMTE_REFUNDS, summed over two candidate ids', () => {
    const person = INCUMBENT.personKey;
    const links = [
      committeeLink({
        personKey: person,
        candidateId: 'H4ZZ01001',
        committeeId: 'C99300001',
        cycle: 2026,
      }),
      committeeLink({
        personKey: person,
        candidateId: 'S6ZZ00001',
        committeeId: 'C99300009',
        cycle: 2026,
        group: 'senate_2026',
      }),
    ];
    const summaries = new Map([
      [
        '2026|H4ZZ01001',
        summary('H4ZZ01001', {
          totalReceiptsCents: 100_000_000,
          otherCommitteeContributionsCents: 30_000_000,
          partyContributionsCents: 1_000_000,
          committeeRefundsCents: 500_000,
          individualItemisedCents: 40_000_000,
          individualUnitemisedCents: 10_000_000,
          candidateContributionsCents: 100_000,
          candidateLoansCents: 2_500_000,
          coverageEnd: '2026-09-30',
        }),
      ],
      [
        '2026|S6ZZ00001',
        summary('S6ZZ00001', {
          totalReceiptsCents: 50_000_000,
          otherCommitteeContributionsCents: 5_000_000,
          partyContributionsCents: 0,
          committeeRefundsCents: 100_000,
          individualItemisedCents: 20_000_000,
          individualUnitemisedCents: 5_000_000,
          candidateContributionsCents: 0,
          coverageEnd: '2026-10-15',
        }),
      ],
    ]);
    const cm = new Map([
      [
        '2026|C99400001',
        {
          cycle: 2026,
          committeeId: 'C99400001',
          name: 'FIXTURE TRADE PAC',
          designation: 'B' as const,
          type: 'Q',
          filingFrequency: 'M',
          orgType: 'T',
          connectedOrgName: null,
          candidateId: null,
        },
      ],
      [
        '2026|C99400002',
        {
          cycle: 2026,
          committeeId: 'C99400002',
          name: 'FIXTURE PARTY COMMITTEE',
          designation: 'U' as const,
          type: 'Y',
          filingFrequency: 'M',
          orgType: null,
          connectedOrgName: null,
          candidateId: null,
        },
      ],
    ]);
    const rows = [
      receipt({
        channel: 'direct',
        committeeId: 'C99400001',
        cycle: 2026,
        cents: 500_000,
        recipient: 'C99300001',
      }),
      receipt({
        channel: 'direct',
        committeeId: 'C99400002',
        cycle: 2026,
        cents: 1_500_000,
        recipient: 'C99300009',
      }),
    ];
    const out = buildWindows(
      inputs({
        legislators: [INCUMBENT],
        links,
        candidateSummaries: summaries,
        cm,
        rows,
        checked: new Map([
          [
            `${person}|2026`,
            { candidateIds: ['H4ZZ01001', 'S6ZZ00001'], candidateIdsChecked: true },
          ],
        ]),
      }),
    );
    const row = out.personCycles.find((p) => p.cycle === 2026);
    expect(row).toMatchObject({
      candidate_ids: ['H4ZZ01001', 'S6ZZ00001'],
      candidate_ids_checked: true,
      total_receipts_cents: 150_000_000,
      committee_money_cents: 30_000_000 + 1_000_000 - 500_000 + 5_000_000 + 0 - 100_000,
      individual_itemised_cents: 60_000_000,
      individual_unitemised_cents: 15_000_000,
      candidate_contributions_cents: 100_000,
      candidate_loans_cents: 2_500_000,
      through: '2026-10-15',
      campaign_report_filed: true,
      lobbyist_pac_cents: 500_000,
      type_breakdown: [
        { fec_kind: 'party', cents: 1_500_000 },
        { fec_kind: 'pac_trade', cents: 500_000 },
      ],
      coverage: 'covered',
    });
    expect(
      row?.linked_committees.map((c) => ('committee_id' in c ? c.committee_id : null)),
    ).toEqual(['C99300001', 'C99300009']);
  });

  it('with no candidate summary the totals and the type breakdown are null, and a summary with no rows gives []', () => {
    const person = INCUMBENT.personKey;
    const links = [
      committeeLink({
        personKey: person,
        candidateId: 'H4ZZ01001',
        committeeId: 'C99300001',
        cycle: 2026,
      }),
    ];
    const none = buildWindows(inputs({ legislators: [INCUMBENT], links }));
    expect(none.personCycles[0]).toMatchObject({
      total_receipts_cents: null,
      committee_money_cents: null,
      type_breakdown: null,
      candidate_contributions_cents: null,
      candidate_loans_cents: null,
      through: null,
      campaign_report_filed: false,
      candidate_ids_checked: false,
    });
    const some = buildWindows(
      inputs({
        legislators: [INCUMBENT],
        links,
        candidateSummaries: new Map([
          [
            '2026|H4ZZ01001',
            summary('H4ZZ01001', { totalReceiptsCents: 1, coverageEnd: '2025-03-31' }),
          ],
        ]),
      }),
    );
    expect(some.personCycles[0]).toMatchObject({ type_breakdown: [], total_receipts_cents: 1 });
  });

  it('fecKindOf follows the committee type, the designation and ORG_TP', () => {
    const cm = (type: string | null, designation: 'D' | 'U' | null, orgType: string | null) => ({
      cycle: 2026,
      committeeId: 'C99400009',
      name: 'FIXTURE',
      designation,
      type,
      filingFrequency: null,
      orgType,
      connectedOrgName: null,
      candidateId: null,
    });
    expect(fecKindOf(cm('X', 'U', null))).toBe('party');
    expect(fecKindOf(cm('Q', 'D', 'C'))).toBe('leadership_pac');
    expect(fecKindOf(cm('H', 'U', null))).toBe('candidate_committee');
    expect(fecKindOf(cm('Q', 'U', 'L'))).toBe('pac_labor');
    expect(fecKindOf(cm('N', 'U', null))).toBe('pac_other');
    expect(fecKindOf(cm('I', 'U', null))).toBe('other_committee');
    expect(fecKindOf(undefined)).toBe('other_committee');
  });
});
