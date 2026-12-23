// Michigan's statewide family part, run alone with the state's holidays. Every expected date is
// worked by hand from the calendars the fixtures quote and the sections the part cites, never read
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MI_STATEWIDE_FIXTURES,
  MI_STATEWIDE_STATUTE_CASES,
} from '../../__fixtures__/mi/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  REPRESENTATIVE,
  SECRETARY_OF_STATE,
  SENATOR,
  US_REPRESENTATIVE,
} from '../../__fixtures__/mi/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { miHolidays } from './holidays.ts';
import {
  MI_AUGUST_PRIMARY,
  MI_CONVENTION,
  MI_CONVENTION_EXECUTIVE,
  MI_CONVENTION_SECTION,
  MI_GUBERNATORIAL,
  MI_PARTISAN,
  MI_PENSION_BOARD,
  miPrimary,
  miStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('MI', miStatewidePart, miHolidays);

const PETITION_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    "A party's nominating petition is due by 4 p.m. of the fifteenth Tuesday before the August primary (MCL 168.53, 168.93, 168.133, 168.163). The primary is the Tuesday after the first Monday in August, 2 to 8 August, so the deadline is a Tuesday from 19 to 25 April. MCL 168.13 moves a day off a Saturday, Sunday or legal holiday, but no holiday of MCL 435.101 falls in April. The 2022, 2024 and 2026 calendars show 19 April, 23 April and 21 April, none moved.",
};
const QUALIFYING_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    'A qualifying petition is due by 4 p.m. of the 110th day before the November election (MCL 168.590c(2)). The election is a Tuesday from 2 to 8 November, so the deadline is a Thursday from 15 to 21 July. The only July holiday of MCL 435.101 is July 4, with the Monday after it when it is a Sunday (MCL 435.102), so no deadline can meet one. The 2022, 2024 and 2026 calendars show 21 July, 18 July and 16 July, none moved.',
};
const WRITE_IN_NEVER_ROLLS: RuleDeclaration['rolled'] = {
  never: true,
  fields: ['closesOn'],
  reason:
    "A write-in candidate's declaration of intent is due by 4 p.m. on the second Friday before the election (MCL 168.737a(1)): for an August primary on 2 to 8 August a Friday from 22 to 28 July, for a November general on 2 to 8 November a Friday from 23 to 29 October. No holiday of MCL 435.101 falls on either range (Columbus Day is a Monday, Veterans Day November 11). The 2022, 2024 and 2026 calendars show 22 July and 28 October, 26 July and 25 October, 24 July and 23 October.",
};
const CONVENTION_AWAITED =
  "The Bureau of Elections' 2018 Michigan Election Dates booklet on michigan.gov, which answered every automated request with an Access Denied page; it replaces the 2030 statute case when a copy is read from an election authority's own host.";

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mi.mi_partisan.party_primary',
    trackSet: MI_PARTISAN,
    track: 'party_primary',
    rolled: PETITION_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_partisan.independent',
    trackSet: MI_PARTISAN,
    track: 'independent',
    rolled: QUALIFYING_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_partisan.write_in',
    trackSet: MI_PARTISAN,
    track: 'write_in',
    rolled: WRITE_IN_NEVER_ROLLS,
  },
  {
    id: 'mi.mi_convention.independent',
    trackSet: MI_CONVENTION,
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: CONVENTION_AWAITED,
      roll: QUALIFYING_NEVER_ROLLS,
      reason:
        'The Secretary of State and the Attorney General are elected only in gubernatorial years, so the 2022 and 2026 calendars are the published years in reach; the 2030 statute case is worked by hand from MCL 168.590c(2).',
    },
  },
  {
    id: 'mi.mi_convention.write_in',
    trackSet: MI_CONVENTION,
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: CONVENTION_AWAITED,
      roll: WRITE_IN_NEVER_ROLLS,
      reason:
        'The Secretary of State and the Attorney General are elected only in gubernatorial years, so the 2022 and 2026 calendars are the published years in reach; the 2030 statute case is worked by hand from MCL 168.737a(1).',
    },
  },
];

/**
 * The partisan office types: the convention offices (`statewide-executive-other`,
 * `secretary-of-state`, `attorney-general`) are left out, since a fall state convention nominates
 * them and no candidate files for the nomination (MCL 168.72).
 */
const PARTISAN_OFFICE_TYPES = ['governor', 'state-senate', 'state-house', 'us-house', 'us-senate'];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'MI',
    rules,
    fixtures: [...MI_STATEWIDE_FIXTURES, ...MI_STATEWIDE_STATUTE_CASES],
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
    officeTypeId: 'x',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: MI_GUBERNATORIAL,
    trackSet: MI_PARTISAN,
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

const SENATOR_REF = office({ ...SENATOR, population: 266_418 });
const AG_REF = office(ATTORNEY_GENERAL);
const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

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

describe('MI statewide part', () => {
  it('the primary date is computed from the code', async () => {
    await eachZone(() => {
      // The calendars: August 2, 2022; August 6, 2024; August 4, 2026 (MCL 168.534); the generals
      // November 8, 2022, November 5, 2024 and November 3, 2026.
      expect(dates(office(REPRESENTATIVE), 2022)).toEqual(year('2022-08-02', '2022-11-08'));
      expect(dates(office(US_REPRESENTATIVE), 2024)).toEqual(year('2024-08-06', '2024-11-05'));
      expect(dates(office(REPRESENTATIVE), 2026)).toEqual(year('2026-08-04', '2026-11-03'));
      // Worked by hand: August 2028's first Monday is the 7th, so the primary is Tuesday 8 August.
      expect(miPrimary(2028)).toBe('2028-08-08');
      expect(dates(office(REPRESENTATIVE), 2027)).toEqual([]);
    });
  });

  it('the August primary petition deadline', async () => {
    await eachZone(() => {
      // The Wayne County calendar: "Tuesday, April 21, 2026 4 p.m. Nominating petitions (or $100 if
      // applicable) ... Withdrawal deadline elapses at 4 p.m. on April 24."; write-ins on July 24.
      expect(shape(SENATOR_REF, PRIMARY_2026)).toEqual([
        ['party_primary', null, '2026-04-21', '16:00', '2026-04-24'],
        ['write_in', null, '2026-07-24', '16:00', null],
      ]);
      const [petition] = rules.filingTracks({ office: SENATOR_REF, contest: PRIMARY_2026 });
      // MCL 168.163(2): $100 in lieu of the petition; MCL 168.544f: 500 to 1,000 signatures for a
      // district of 200,000 to 499,999 people (Senate district 1 has 266,418).
      expect(petition?.fee?.value).toEqual({ kind: 'fixed', cents: 10_000 });
      expect(petition?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'range', min: 500, max: 1_000 }],
      ]);
      expect(petition?.closesOn.citation.citation).toBe('MCL 168.163(1)');
      expect(petition?.withdrawalDeadline?.citation.citation).toBe('MCL 168.164');
    });
  });

  it('the Governor files a petition and pays no fee', () => {
    const [petition] = rules.filingTracks({ office: office(GOVERNOR), contest: PRIMARY_2026 });
    // MCL 168.53: with the Secretary of State; MCL 168.544f's statewide row: 15,000 to 30,000.
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
    expect(petition?.signatures?.value).toEqual({ kind: 'range', min: 15_000, max: 30_000 });
    expect(petition?.whereToFile?.value).toBe('Secretary of State');
    expect(petition?.withdrawalDeadline?.citation.citation).toBe('MCL 168.54');
  });

  it('an independent files a qualifying petition 110 days before the general', async () => {
    await eachZone(() => {
      // "Thursday, July 16, 2026 4 p.m. ... Withdrawal deadline elapses at 4 p.m. on July 20." The
      // third day after the 16th is Sunday the 19th, moved to Monday (MCL 168.13).
      expect(shape(SENATOR_REF, GENERAL_2026)).toEqual([
        ['independent', null, '2026-07-16', '16:00', '2026-07-20'],
        ['write_in', null, '2026-10-23', '16:00', null],
      ]);
      const [qualifying] = rules.filingTracks({ office: SENATOR_REF, contest: GENERAL_2026 });
      expect(qualifying?.signatures?.value).toEqual({ kind: 'range', min: 1_500, max: 3_000 });
      expect(qualifying?.fee?.value).toEqual({ kind: 'none' });
      // A statewide qualifying petition's count is left unknown.
      const [governor] = rules.filingTracks({ office: office(GOVERNOR), contest: GENERAL_2026 });
      expect(governor?.signatures).toBeNull();
    });
  });

  it('a convention office has a general and no primary', () => {
    // Const. 1963, art. V, § 21 and MCL 168.72: the 2026 general of November 3 only.
    expect(dates(AG_REF, 2026)).toEqual(['2026-11-03 general null']);
    expect(dates(AG_REF, 2024)).toEqual([]);
    expect(dates(office(LIEUTENANT_GOVERNOR), 2022)).toEqual(['2022-11-08 general null']);
    expect(dates(office(SECRETARY_OF_STATE), 2030)).toEqual(['2030-11-05 general null']);
  });

  it('a convention office has no party primary track', () => {
    // The convention nominates; the Attorney General's 2026 general has an independent's
    // qualifying petition and a write-in declaration, as the 2026 calendar gives them.
    expect(shape(AG_REF, GENERAL_2026)).toEqual([
      ['independent', null, '2026-07-16', '16:00', '2026-07-20'],
      ['write_in', null, '2026-10-23', '16:00', null],
    ]);
    // The Lieutenant Governor runs jointly with the Governor and files nothing of his own.
    expect(
      rules.filingTracks({ office: office(LIEUTENANT_GOVERNOR), contest: GENERAL_2026 }),
    ).toEqual([]);
    // A primary contest never reaches a convention office; asked anyway, it has no track.
    expect(rules.filingTracks({ office: AG_REF, contest: PRIMARY_2026 })).toEqual([]);
  });

  it('the convention path is a run plan note', () => {
    expect(rules.runPlan('attorney-general', 'party_primary', '2026-06-01')).toBeNull();
    const plan = rules.runPlan('attorney-general', null, '2026-06-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      expect(() => {
        assertRunPlanTemplate(plan, 'MI');
      }).not.toThrow();
      const choose = plan.steps.find((s) => s.id === 'choose_ballot_line');
      expect(choose?.note?.ruleCitation).toBe('MCL 168.72');
      expect(choose?.note?.quote).toBe(
        'At its fall state convention, each political party may nominate a candidate for each of the offices of lieutenant governor, secretary of state and attorney general.',
      );
      expect(choose?.note?.quote).toBe(MI_CONVENTION_SECTION.quote);
    }
    for (const type of ['statewide-executive-other', 'secretary-of-state']) {
      expect(rules.runPlan(type, 'party_primary', '2026-06-01'), type).toBeNull();
      expect(rules.runPlan(type, null, '2026-06-01')?.steps[1]?.note?.ruleCitation, type).toBe(
        'MCL 168.72',
      );
    }
    // The Lieutenant Governor has no independent filer of his own.
    expect(rules.runPlan('statewide-executive-other', 'independent', '2026-06-01')).toBeNull();
  });

  it('convention office types are left out of the party-primary case', () => {
    for (const type of ['statewide-executive-other', 'secretary-of-state', 'attorney-general']) {
      expect(PARTISAN_OFFICE_TYPES).not.toContain(type);
    }
  });

  it('the Senate is elected in gubernatorial years', () => {
    // Const. 1963, art. IV, § 2: at the same election as the governor; 2022, 2026, 2030.
    expect(dates(SENATOR_REF, 2024)).toEqual([]);
    expect(dates(SENATOR_REF, 2026)).toEqual(year('2026-08-04', '2026-11-03'));
    expect(dates(SENATOR_REF, 2028)).toEqual([]);
    expect(dates(office(GOVERNOR), 2030)).toEqual(year('2030-08-06', '2030-11-05'));
  });

  it('results are determined by the twentieth day after', () => {
    const certify = (o: OfficeRef, c: ContestRef) =>
      rules.certificationDate({ office: o, contest: c })?.value ?? null;
    // MCL 168.842(1): 20 days after November 3, 2026 is Monday November 23.
    expect(certify(office(GOVERNOR), GENERAL_2026)).toBe('2026-11-23');
    expect(certify(AG_REF, GENERAL_2026)).toBe('2026-11-23');
    expect(certify(office(GOVERNOR), PRIMARY_2026)).toBeNull();
    // A district of one county is canvassed by its county's board (MCL 168.841(1)).
    expect(certify(SENATOR_REF, GENERAL_2026)).toBeNull();
  });

  it('pension trustees have no contest', () => {
    // MCL 38.1545: the delegates elect at the annual meeting the board calls.
    const trustees = office({
      templateKey: 'mers-retirement-board-officer-members',
      officeTypeId: 'pension-board',
      schedule: MI_PENSION_BOARD,
      trackSet: MI_PENSION_BOARD,
      partisan: null,
    });
    for (const y of [2026, 2027, 2028]) {
      expect(rules.contests({ office: trustees, year: y })).toEqual([]);
    }
    expect(rules.filingTracks({ office: trustees, contest: GENERAL_2026 })).toEqual([]);
    expect(rules.certificationDate({ office: trustees, contest: GENERAL_2026 })).toBeNull();
    expect(rules.runPlan('pension-board', 'nonpartisan', '2026-03-01')).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of [...MI_STATEWIDE_FIXTURES, ...MI_STATEWIDE_STATUTE_CASES]) {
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
    for (const fixture of MI_STATEWIDE_FIXTURES) {
      for (const c of fixture.cases) {
        for (const t of rules.filingTracks({ office: office(c.office), contest: c.contest })) {
          if (t.closesTime !== null) {
            expect(t.closesTime.citation.quote, c.id).toContain('4 p.m.');
          }
        }
      }
    }
  });

  it('holidays carry citations', () => {
    const calendar = miHolidays(2026);
    for (const holiday of calendar.holidays) {
      expect(holiday.citation.citation).toMatch(/^MCL 435\.10[12]/);
      expect(holiday.citation.quote).not.toBe('');
      expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/www\.legislature\.mi\.gov\//);
    }
    // Worked by hand from MCL 435.101(1): July 4, 2026 is a Saturday and stays; no Monday is added.
    expect(calendar.holidays.map((h) => h.date)).toEqual([
      '2026-01-01',
      '2026-01-19',
      '2026-02-12',
      '2026-02-16',
      '2026-05-25',
      '2026-06-19',
      '2026-07-04',
      '2026-09-07',
      '2026-10-12',
      '2026-11-11',
      '2026-11-26',
      '2026-12-25',
    ]);
    // 2022: Christmas on a Sunday adds Monday 26 December (MCL 435.102); Juneteenth is not yet a
    // holiday, since 2023 PA 54 took effect on 12 July 2023.
    const days2022 = miHolidays(2022).holidays.map((h) => h.date);
    expect(days2022).toContain('2022-12-26');
    expect(days2022).not.toContain('2022-06-20');
    expect(days2022).not.toContain('2022-06-19');
    // 2033: June 19 is a Sunday, so Monday 20 June is a holiday too.
    expect(miHolidays(2033).holidays.map((h) => h.date)).toEqual(
      expect.arrayContaining(['2033-06-19', '2033-06-20']),
    );
    expect(() => miHolidays(2018)).toThrow(RangeError);
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id is checked by the family's expansion test.
    expect(miStatewidePart.schedules).toEqual([
      MI_GUBERNATORIAL,
      MI_AUGUST_PRIMARY,
      MI_CONVENTION_EXECUTIVE,
      MI_PENSION_BOARD,
    ]);
    expect(miStatewidePart.trackSets).toEqual([MI_PARTISAN, MI_CONVENTION, MI_PENSION_BOARD]);
    for (const id of [...miStatewidePart.schedules, ...miStatewidePart.trackSets]) {
      expect(id).toMatch(/^mi_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^mi_(county|muni|school|court|district|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    const tracks = ['party_primary', 'independent', 'write_in', null] as const;
    let checked = 0;
    for (const type of miStatewidePart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(type, track, '2026-01-01');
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
      expect(rules.runPlan(type, 'write_in', '2026-01-01') !== null).toBe(
        type !== 'statewide-executive-other',
      );
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // governor, senate and house: party primary and independent; secretary of state and attorney
    // general: independent and the convention plan; the lieutenant governor: the convention plan.
    // Congress adds two primary and two independent routes. Seven offices allow write-ins.
    expect(checked).toBe(22);
    for (const type of ['us-house', 'us-senate']) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, track, '2026-01-01');
        expect(plan?.steps.some((s) => s.id === 'register_committee')).toBe(false);
      }
    }
    expect(rules.runPlan('governor', null, '2026-01-01')).toBeNull();
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-01-01')).toBeNull();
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
    // A State Senate candidate: the petition is the filing, due by the deadline (MCL 168.163(1)).
    const plan = rules.runPlan('state-senate', 'party_primary', '2026-04-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'MCL 168.163(1)',
    );
  });

  it('run plan for an independent filer', () => {
    const plan = rules.runPlan('governor', 'independent', '2026-04-01');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(FILER_STEPS);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'MCL 168.590c(2)',
    );
    expect(plan?.state).toBe('MI');
  });

  it('no computed date in a fixture', () => {
    // The unverified "by Apr 20, 2027" and any 2028 date are in no fixture; no MI row of
    // data/wave-dates.yaml exists (D-380).
    const text = JSON.stringify([...MI_STATEWIDE_FIXTURES, ...MI_STATEWIDE_STATUTE_CASES]);
    expect(text).not.toContain('2027-04-20');
    expect(text).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: office(GOVERNOR), year: 2021 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({
        office: office(GOVERNOR),
        contest: { date: '2102-08-02', kind: 'primary', party: 'democratic' },
      }),
    ).toThrow(RangeError);
    expect(
      rules.contests({ office: office({ schedule: MI_CONVENTION_EXECUTIVE }), year: 2027 }),
    ).toEqual([]);
  });
});
