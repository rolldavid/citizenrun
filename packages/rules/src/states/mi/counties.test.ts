// Michigan's counties family part, run alone on the federal holiday list (no deadline of the family
// meets a Michigan holiday the federal list lacks). Every expected date is worked by hand from the
// calendars the fixtures quote and the sections the part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MI_COUNTIES_FIXTURES } from '../../__fixtures__/mi/counties/index.ts';
import {
  CLERK,
  COMMISSIONER,
  MACOMB_EXECUTIVE,
  OAKLAND_EXECUTIVE,
  SHERIFF,
  WAYNE_EXECUTIVE,
} from '../../__fixtures__/mi/counties/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MI_COUNTY_COMMISSION,
  MI_COUNTY_PARTISAN,
  MI_COUNTY_RUN_PLAN_TYPES,
  miCountiesPart,
  miCountyPrimary,
} from './counties.ts';

const rules = partRulesForTest('MI', miCountiesPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mi.mi_county_partisan.party_primary',
    trackSet: MI_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        "A party candidate's nominating petition or fee is due by 4 p.m. of the fifteenth Tuesday before the August primary (MCL 168.193(1); MCL 46.411 with 168.163(1)). The primary is the Tuesday after the first Monday in August, 2 to 8 August, so the deadline is a Tuesday from 19 to 25 April, and no holiday of MCL 435.101 falls in April. The 2022, 2024 and 2026 calendars show 19 April, 23 April and 21 April, none moved.",
    },
  },
  {
    id: 'mi.mi_county_partisan.independent',
    trackSet: MI_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A qualifying petition is due by 4 p.m. of the 110th day before the November election (MCL 168.590c(2)): the election is a Tuesday from 2 to 8 November, so the deadline is a Thursday from 15 to 21 July. The only July holiday of MCL 435.101 is July 4, with the Monday after it when it is a Sunday (MCL 435.102). The 2022, 2024 and 2026 calendars show 21 July, 18 July and 16 July, none moved.',
    },
  },
  {
    id: 'mi.mi_county_partisan.write_in',
    trackSet: MI_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        "A write-in candidate's declaration of intent is due by 4 p.m. on the second Friday before the election (MCL 168.737a(1)): a Friday from 22 to 28 July for the August primary, from 23 to 29 October for the November general. No holiday of MCL 435.101 falls on either range. The 2022, 2024 and 2026 calendars show 22 July and 28 October, 26 July and 25 October, 24 July and 23 October.",
    },
  },
];

/** Every partisan office type of the fragment: each is nominated at the August primary. */
const PARTISAN_OFFICE_TYPES = [...MI_COUNTY_RUN_PLAN_TYPES];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'MI',
    rules,
    fixtures: MI_COUNTIES_FIXTURES,
    declaredRules,
    // The Legislature's host and the county clerks' hosts that publish the Bureau's calendars.
    officialHosts: [
      'www.legislature.mi.gov',
      'www.cheboygancounty.net',
      'montcalmcountymi.gov',
      'www.waynecountymi.gov',
    ],
    partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MI',
    templateKey: 'x',
    officeTypeId: 'sheriff',
    jurisdictionKind: 'county',
    countyGeoid: null,
    partisan: true,
    schedule: MI_COUNTY_PARTISAN,
    trackSet: MI_COUNTY_PARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

const year = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general null`,
];

const shape = (o: OfficeRef, c: ContestRef) =>
  rules
    .filingTracks({ office: o, contest: c })
    .map((t) => [
      t.track,
      t.opensOn?.value ?? null,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.withdrawalDeadline?.value ?? null,
    ]);

const PRIMARY_2024: ContestRef = { date: '2024-08-06', kind: 'primary', party: 'democratic' };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'republican' };

describe('MI counties part', () => {
  it('the primary date is computed from the code', async () => {
    await eachZone(() => {
      // The calendars: August 6, 2024 and August 4, 2026 (MCL 168.192); the generals November 5,
      // 2024 and November 3, 2026.
      expect(dates(office(SHERIFF), 2024)).toEqual(year('2024-08-06', '2024-11-05'));
      expect(dates(office(WAYNE_EXECUTIVE), 2026)).toEqual(year('2026-08-04', '2026-11-03'));
      expect(dates(office(SHERIFF), 2027)).toEqual([]);
      // Worked by hand: August 2028's first Monday is the 7th, so the primary is Tuesday 8 August.
      expect(miCountyPrimary(2028)).toBe('2028-08-08');
    });
  });

  it('commissioners are elected every fourth year from 2024', () => {
    // MCL 46.410(2): four-year terms from the 2024 general; 2028's general is November 7.
    const commissioner = office(COMMISSIONER);
    expect(dates(commissioner, 2024)).toEqual(year('2024-08-06', '2024-11-05'));
    expect(dates(commissioner, 2026)).toEqual([]);
    expect(dates(commissioner, 2028)).toEqual(year('2028-08-08', '2028-11-07'));
    expect(dates(commissioner, 2032)).toEqual(year('2032-08-03', '2032-11-02'));
    // The two-year terms before 2021 PA 122 are not served.
    expect(() => rules.contests({ office: commissioner, year: 2022 })).toThrow(RangeError);
    const [, , general] = rules.contests({ office: commissioner, year: 2024 });
    expect(general?.dateCitation.citation).toBe('MCL 46.410(2)');
  });

  it('the August primary petition deadline', async () => {
    await eachZone(() => {
      // The Wayne County calendar: "Tuesday, April 21, 2026 4 p.m. Nominating petitions (or $100 if
      // applicable) ... Withdrawal deadline elapses at 4 p.m. on April 24."; write-ins on July 24.
      const executive = office(WAYNE_EXECUTIVE);
      expect(shape(executive, PRIMARY_2026)).toEqual([
        ['party_primary', null, '2026-04-21', '16:00', '2026-04-24'],
        ['write_in', null, '2026-07-24', '16:00', null],
      ]);
      const [petition] = rules.filingTracks({ office: executive, contest: PRIMARY_2026 });
      // MCL 168.193(2): $100 in lieu of the petition; MCL 168.544f: 2,000 to 4,000 signatures for a
      // county of 1,000,000 to 1,999,999 people (Wayne County has 1,771,063).
      expect(petition?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
      expect(petition?.signatures?.value).toEqual({ kind: 'none' });
      expect(petition?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'range', min: 2_000, max: 4_000 }],
      ]);
      expect(petition?.closesOn.citation.citation).toBe('MCL 168.193(1)');
      expect(petition?.withdrawalDeadline?.citation.citation).toBe('MCL 168.194');
      expect(petition?.whereToFile?.value).toBe('the county clerk');
    });
  });

  it('a commissioner files with the county clerk by the representatives deadline', () => {
    // MCL 46.411: a petition or the $100 fee by the state representatives' deadline (MCL 168.163(1)).
    const [petition, writeIn] = rules.filingTracks({
      office: office(COMMISSIONER),
      contest: PRIMARY_2024,
    });
    expect(petition?.track).toBe('party_primary');
    expect(petition?.closesOn.value).toBe('2024-04-23');
    expect(petition?.closesOn.citation.citation).toBe('MCL 46.411');
    expect(petition?.closesTime?.citation.citation).toBe('MCL 168.163(1)');
    expect(petition?.fee?.citation.citation).toBe('MCL 46.411');
    // The district's population is not carried, so no signature count is given; no section read
    // sets the withdrawal day.
    expect(petition?.alternatives).toEqual([]);
    expect(petition?.withdrawalDeadline).toBeNull();
    expect(writeIn?.closesOn.value).toBe('2024-07-26');
  });

  it('an independent files a qualifying petition 110 days before the general', () => {
    // "Thursday, July 18, 2024 4:00 p.m. ... Withdrawal deadline elapses at 4:00 p.m. on July 22."
    // The third day after the 18th is Sunday the 21st, moved to Monday (MCL 168.13).
    const sheriff = office(SHERIFF);
    expect(shape(sheriff, GENERAL_2024)).toEqual([
      ['independent', null, '2024-07-18', '16:00', '2024-07-22'],
      ['write_in', null, '2024-10-25', '16:00', null],
    ]);
    const [qualifying] = rules.filingTracks({ office: sheriff, contest: GENERAL_2024 });
    // MCL 168.544f's qualifying column for 1,000,000 to 1,999,999 people: 6,000 to 12,000.
    expect(qualifying?.signatures?.value).toEqual({ kind: 'range', min: 6_000, max: 12_000 });
    expect(qualifying?.fee?.value).toEqual({ kind: 'none' });
    // A county of 886,175 (Macomb) takes the row below 1,000,000: 3,000 to 6,000.
    const [macomb] = rules.filingTracks({
      office: office(MACOMB_EXECUTIVE),
      contest: GENERAL_2024,
    });
    expect(macomb?.signatures?.value).toEqual({ kind: 'range', min: 3_000, max: 6_000 });
    const [unknown] = rules.filingTracks({ office: office({}), contest: GENERAL_2024 });
    expect(unknown?.signatures).toBeNull();
  });

  it('the canvass is concluded by the fourteenth day after', () => {
    const certify = (o: OfficeRef, c: ContestRef) =>
      rules.certificationDate({ office: o, contest: c })?.value ?? null;
    // MCL 168.822(1): 14 days after November 5, 2024 is Tuesday November 19; after August 6,
    // Tuesday August 20.
    expect(certify(office(CLERK), GENERAL_2024)).toBe('2024-11-19');
    expect(certify(office(COMMISSIONER), PRIMARY_2024)).toBe('2024-08-20');
    expect(
      rules.certificationDate({ office: office(CLERK), contest: GENERAL_2024 })?.citation.citation,
    ).toBe('MCL 168.822(1)');
    expect(certify(office({ schedule: 'mi_other' }), GENERAL_2024)).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of MI_COUNTIES_FIXTURES) {
      for (const c of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(c.office), contest: c.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, c.id).toBe(kinds.length);
      }
      for (const c of fixture.contests) {
        for (const contest of rules.contests({ office: office(c.office), year: c.year })) {
          const kinds = rules
            .filingTracks({ office: office(c.office), contest })
            .map((t) => t.track);
          expect(new Set(kinds).size, c.id).toBe(kinds.length);
        }
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of MI_COUNTIES_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('4 p.m.');
          }
        }
      }
    }
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(miCountiesPart.schedules).toEqual([MI_COUNTY_PARTISAN, MI_COUNTY_COMMISSION]);
    expect(miCountiesPart.trackSets).toEqual([MI_COUNTY_PARTISAN]);
    for (const id of [...miCountiesPart.schedules, ...miCountiesPart.trackSets]) {
      expect(id).toMatch(/^mi_county_[a-z0-9_]+$/);
    }
    expect(miCountiesPart.family).toBe('counties');
    expect(miCountiesPart.countyPay).toBeUndefined();
  });

  it('run plans pass the shared check', () => {
    const tracks = ['party_primary', 'independent', 'nonpartisan', 'write_in', null] as const;
    let checked = 0;
    for (const type of miCountiesPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2024-01-01');
        if (plan !== null) {
          checked += 1;
          expect(
            () => {
              assertRunPlanTemplate(plan, 'MI');
            },
            `${type} ${String(track)}`,
          ).not.toThrow();
        }
      }
      expect(rules.runPlan(type, null, '2024-01-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // Seven office types, each with a party-primary, independent and write-in plan.
    expect(checked).toBe(21);
    expect(rules.runPlan('school-board', 'nonpartisan', '2024-01-01')).toBeNull();
  });

  const FILER_STEPS = [
    ['check_eligibility', null],
    ['choose_ballot_line', null],
    ['collect_signatures', 'closes_on'],
    ['prepare_declaration', 'closes_on'],
    ['register_committee', null],
    ['pay_filing_fee', 'closes_on'],
    ['file_paperwork', 'closes_on'],
    ['confirm_on_ballot', null],
  ];

  it('run plan for a party-primary filer', () => {
    // A county clerk candidate: the petition (or fee) is the filing, due by the deadline.
    const plan = rules.runPlan('county-clerk', 'party_primary', '2024-03-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'MCL 168.193(1)',
    );
    expect(
      rules.runPlan('county-commission', 'party_primary', '2024-03-01')?.steps[2]?.note
        ?.ruleCitation,
    ).toBe('MCL 46.411');
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('county-clerk', 'independent', '2024-03-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'MCL 168.590c(2)',
    );
    expect(plan?.state).toBe('MI');
  });

  it('no computed date in a fixture', () => {
    // The unverified "by Apr 20, 2027" and any 2028 date are in no fixture (D-380).
    const text = JSON.stringify(MI_COUNTIES_FIXTURES);
    expect(text).not.toContain('2027-04-20');
    expect(text).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: office(SHERIFF), year: 2021 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({
        office: office(OAKLAND_EXECUTIVE),
        contest: { date: '2102-08-02', kind: 'primary', party: 'democratic' },
      }),
    ).toThrow(RangeError);
    expect(rules.contests({ office: office({ schedule: 'mi_other' }), year: 2026 })).toEqual([]);
  });
});
