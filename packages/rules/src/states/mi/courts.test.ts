// Michigan's courts family part, run alone on the federal holiday list (no deadline of the family
// meets a Michigan holiday the federal list lacks). Every expected date is worked by hand from the
// calendars the fixtures quote and the sections the part cites, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MI_COURTS_FIXTURES, MI_COURTS_STATUTE_CASES } from '../../__fixtures__/mi/courts/index.ts';
import {
  APPEALS,
  CIRCUIT,
  DISTRICT,
  JUSTICE,
  PROBATE,
  PROBATE_DISTRICT,
} from '../../__fixtures__/mi/courts/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MI_COURT_APPEALS,
  MI_COURT_CIRCUIT,
  MI_COURT_DISTRICT,
  MI_COURT_PROBATE,
  MI_COURT_PROBATE_DISTRICT,
  MI_COURT_SUPREME,
  miCourtPrimary,
  miCourtsPart,
} from './courts.ts';

const rules = partRulesForTest('MI', miCourtsPart);

const TRIAL_SETS = [
  MI_COURT_APPEALS,
  MI_COURT_CIRCUIT,
  MI_COURT_PROBATE,
  MI_COURT_PROBATE_DISTRICT,
  MI_COURT_DISTRICT,
] as const;

const never = (reason: string) => ({ never: true, fields: ['closesOn'], reason }) as const;

const INCUMBENT_REASON =
  "An incumbent judge's affidavit of candidacy is due not less than 134 days before the August primary (MCL 168.409b(6), 168.413a(1), 168.433a(1), 168.467c(1)). The primary is the Tuesday after the first Monday in August, 2 to 8 August, so the 134th day before is a Monday from 21 to 27 March, and no holiday of MCL 435.101 falls in March. The 2022, 2024 and 2026 calendars show 21, 25 and 23 March (the 2020 booklet 23 March), none moved.";
const PETITION_REASON =
  'A nominating petition is due by 4 p.m. of the fifteenth Tuesday before the August primary (MCL 168.409b(1), 168.413(1), 168.433(1), 168.467b(1)): a Tuesday from 19 to 25 April, and no holiday of MCL 435.101 falls in April. The 2022, 2024 and 2026 calendars show 19, 23 and 21 April (the 2020 booklet 21 April), none moved.';
const WRITE_IN_REASON =
  "A write-in candidate's declaration of intent is due by 4 p.m. on the second Friday before the election (MCL 168.737a(1)): a Friday from 22 to 28 July for the August primary, from 23 to 29 October for the November general. No holiday of MCL 435.101 falls on either range. The 2022, 2024 and 2026 calendars show 22 July and 28 October, 26 July and 25 October, 24 July and 23 October.";

const declaredRules: readonly RuleDeclaration[] = [
  ...TRIAL_SETS.flatMap((set): RuleDeclaration[] => [
    {
      id: `mi.${set}.incumbent`,
      trackSet: set,
      track: 'incumbent',
      rolled: never(INCUMBENT_REASON),
    },
    {
      id: `mi.${set}.nonpartisan`,
      trackSet: set,
      track: 'nonpartisan',
      rolled: never(PETITION_REASON),
    },
    { id: `mi.${set}.write_in`, trackSet: set, track: 'write_in', rolled: never(WRITE_IN_REASON) },
  ]),
  {
    // The term expires on January 1 after the general (MCL 168.399); 180 days before it is 5 July,
    // a Sunday in 2026, moved to Monday 6 July (MCL 168.13).
    id: `mi.${MI_COURT_SUPREME}.incumbent`,
    trackSet: MI_COURT_SUPREME,
    track: 'incumbent',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited:
        "The 2020 Michigan Election Dates booklet's case (Monday July 6, 2020), once the state's holiday list reaches 2020 (D-1000 item 3)",
      roll: {
        caseId: 'mi-court-2026-justice-incumbent',
        field: 'closesOn',
        unrolled: '2026-07-05',
        direction: 'next_business_day',
      },
      reason:
        'The 2022 and 2026 calendars follow the statute; the 2024 calendar printed Thursday July 4, a day before the 180th, and is earlier practice (D-962); the 2020 calendar waits for a holiday list that reaches 2020, so the 2030 statute case is the third year.',
    },
  },
  {
    id: `mi.${MI_COURT_SUPREME}.nonpartisan`,
    trackSet: MI_COURT_SUPREME,
    track: 'nonpartisan',
    rolled: never(
      'A qualifying petition is due by 4 p.m. of the 110th day before the November election (MCL 168.590c(2)): the election is a Tuesday from 2 to 8 November, so the deadline is a Thursday from 15 to 21 July. The only July holiday of MCL 435.101 is July 4, with the Monday after it when it is a Sunday (MCL 435.102). The 2022, 2024 and 2026 calendars show 21, 18 and 16 July, none moved.',
    ),
  },
  {
    id: `mi.${MI_COURT_SUPREME}.write_in`,
    trackSet: MI_COURT_SUPREME,
    track: 'write_in',
    rolled: never(WRITE_IN_REASON),
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'MI',
    rules,
    fixtures: [...MI_COURTS_FIXTURES, ...MI_COURTS_STATUTE_CASES],
    declaredRules,
    // The Legislature's host and the county clerks' hosts that publish the Bureau's calendars.
    officialHosts: [
      'www.legislature.mi.gov',
      'www.cheboygancounty.net',
      'montcalmcountymi.gov',
      'www.waynecountymi.gov',
    ],
    // Every judicial office is elected at a nonpartisan election (Const. 1963, art. VI, §§ 2, 8,
    // 12, 16; MCL 168.467a); the justices' party nomination is a convention's (MCL 168.392).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

function office(partial: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'MI',
    templateKey: 'x',
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: false,
    schedule: MI_COURT_CIRCUIT,
    trackSet: MI_COURT_CIRCUIT,
    staggerGroup: null,
    termYears: 6,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const dates = (o: OfficeRef, year: number) =>
  rules.contests({ office: o, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);

const shape = (o: OfficeRef, c: ContestRef) =>
  rules
    .filingTracks({ office: o, contest: c })
    .map((t) => [
      t.track,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.whereToFile?.value ?? null,
      t.withdrawalDeadline?.value ?? null,
    ]);

const PRIMARY_2026: ContestRef = { date: '2026-08-04', kind: 'primary', party: null };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

describe('MI courts part', () => {
  it('judges are nominated at the nonpartisan August primary', async () => {
    await eachZone(() => {
      // The calendars: August 4, 2026 and November 3, 2026; no party on either contest.
      for (const o of [APPEALS, CIRCUIT, PROBATE, PROBATE_DISTRICT, DISTRICT]) {
        expect(dates(office(o), 2026), o.templateKey).toEqual([
          '2026-08-04 primary null',
          '2026-11-03 general null',
        ]);
        expect(dates(office(o), 2025), o.templateKey).toEqual([]);
      }
      // Worked by hand: August 2028's first Monday is the 7th, so the primary is Tuesday 8 August.
      expect(miCourtPrimary(2028)).toBe('2028-08-08');
      const [primary] = rules.contests({ office: office(PROBATE), year: 2026 });
      expect(primary?.dateCitation.citation).toBe('MCL 168.432');
      expect(primary?.electsOutright).toBe(false);
    });
  });

  it('a justice is nominated at convention, by affidavit or by petition', async () => {
    await eachZone(() => {
      // MCL 168.392, 168.396: the general of every even year and no primary.
      expect(dates(office(JUSTICE), 2026)).toEqual(['2026-11-03 general null']);
      expect(dates(office(JUSTICE), 2027)).toEqual([]);
      // No party_primary track: the incumbent's affidavit (180 days before January 1, 2027 is
      // Sunday July 5, moved to Monday July 6), the qualifying petition of a candidate without
      // party affiliation (the 110th day before November 3 is Thursday July 16; withdrawal by
      // Sunday the 19th, moved to Monday July 20) and the write-in declaration (October 23).
      expect(shape(office(JUSTICE), GENERAL_2026)).toEqual([
        ['incumbent', '2026-07-06', null, 'the secretary of state', null],
        ['nonpartisan', '2026-07-16', '16:00', 'the secretary of state', '2026-07-20'],
        ['write_in', '2026-10-23', '16:00', 'the filing official for the elective office', null],
      ]);
      const [, qualifying] = rules.filingTracks({ office: office(JUSTICE), contest: GENERAL_2026 });
      expect(qualifying?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_governor',
      });
      expect(qualifying?.signatures?.citation.citation).toBe('MCL 168.590b(2)');
      // 2024: 180 days before January 1, 2025 is Friday July 5. The 2024 calendar printed
      // Thursday July 4; the 2026 calendar governs (D-962) and the family record lists 2024.
      expect(shape(office(JUSTICE), GENERAL_2024)[0]?.[1]).toBe('2024-07-05');
      // The convention path is the run plan's note, on the eligibility step of a nonpartisan office.
      expect(rules.runPlan('state-appellate-judge', 'party_primary', '2026-06-01')).toBeNull();
      const plan = rules.runPlan('state-appellate-judge', null, '2026-06-01');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'MI');
        expect(plan.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
          'MCL 168.392',
        );
      }
    });
  });

  it('incumbent judges file an affidavit', async () => {
    await eachZone(() => {
      // The 2026 calendar: affidavits by March 23 (withdrawal March 26), petitions by 4 p.m. April
      // 21 (withdrawal April 24), write-ins by 4 p.m. July 24.
      expect(shape(office(CIRCUIT), PRIMARY_2026)).toEqual([
        ['incumbent', '2026-03-23', null, 'the secretary of state', '2026-03-26'],
        ['nonpartisan', '2026-04-21', '16:00', 'the secretary of state', '2026-04-24'],
        ['write_in', '2026-07-24', '16:00', 'the filing official for the elective office', null],
      ]);
      // A county's probate judge files with the county clerk; a probate district's with the
      // secretary of state (MCL 168.433(1), 168.433a(1), 600.811(1)).
      expect(shape(office(PROBATE), PRIMARY_2026).map((t) => t[3])).toEqual([
        'the county clerk',
        'the county clerk',
        'the filing official for the elective office',
      ]);
      expect(shape(office(PROBATE_DISTRICT), PRIMARY_2026).map((t) => t[3])).toEqual([
        'the secretary of state',
        'the secretary of state',
        'the filing official for the elective office',
      ]);
      const [affidavit] = rules.filingTracks({ office: office(DISTRICT), contest: PRIMARY_2026 });
      expect(affidavit?.closesOn.citation.citation).toBe('MCL 168.467c(1)');
      // The general takes only the write-in declaration.
      expect(shape(office(APPEALS), GENERAL_2026)).toEqual([
        ['write_in', '2026-10-23', '16:00', 'the filing official for the elective office', null],
      ]);
    });
  });

  it('petition signatures follow the nonpartisan column', () => {
    // MCL 168.544f: a district of 154,316 people takes 600 to 1,000 signatures.
    const [, petition] = rules.filingTracks({
      office: office({ ...CIRCUIT, population: 154_316 }),
      contest: PRIMARY_2026,
    });
    expect(petition?.signatures?.value).toEqual({ kind: 'range', min: 600, max: 1_000 });
    const [, unknown] = rules.filingTracks({ office: office(CIRCUIT), contest: PRIMARY_2026 });
    expect(unknown?.signatures).toBeNull();
  });

  it('the canvass ends by the twentieth or the fourteenth day', () => {
    const certify = (o: OfficeRef, c: ContestRef) =>
      rules.certificationDate({ office: o, contest: c });
    // MCL 168.842(1): 20 days after November 3, 2026 is Monday November 23.
    expect(certify(office(CIRCUIT), GENERAL_2026)?.value).toBe('2026-11-23');
    expect(certify(office(JUSTICE), GENERAL_2026)?.citation.citation).toBe('MCL 168.842(1)');
    // MCL 168.822(1): 14 days after August 4, 2026 is Tuesday August 18.
    expect(certify(office(PROBATE), PRIMARY_2026)?.value).toBe('2026-08-18');
    expect(certify(office({ schedule: 'mi_other' }), GENERAL_2026)).toBeNull();
  });

  it('one track of each kind', () => {
    for (const fixture of MI_COURTS_FIXTURES) {
      for (const c of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(c.office), contest: c.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, c.id).toBe(kinds.length);
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of MI_COURTS_FIXTURES) {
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
    // That the fragment names each id, and only these, is checked by the family's expansion test.
    for (const id of [...miCourtsPart.schedules, ...miCourtsPart.trackSets]) {
      expect(id).toMatch(/^mi_court_[a-z0-9_]+$/);
    }
    expect(miCourtsPart.family).toBe('courts');
    expect(miCourtsPart.countyPay).toBeUndefined();
  });

  it('run plans pass the shared check', () => {
    const tracks: (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'nonpartisan',
      'incumbent',
      'write_in',
      null,
    ];
    let checked = 0;
    for (const type of miCourtsPart.runPlanOfficeTypes) {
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
      expect(rules.runPlan(type, 'party_primary', '2026-01-01')).toBeNull();
      expect(rules.runPlan(type, 'nonpartisan', '2019-12-31')).toBeNull();
    }
    // Two office types with a petition and an affidavit plan each, and the justices' convention plan.
    // Both also have a write-in declaration.
    expect(checked).toBe(7);
    expect(rules.runPlan('trial-judge', null, '2026-01-01')).toBeNull();
    const petition = rules.runPlan('trial-judge', 'nonpartisan', '2026-01-01');
    expect(petition?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'MCL 168.413(1)',
    );
    const affidavit = rules.runPlan('state-appellate-judge', 'incumbent', '2026-01-01');
    expect(affidavit?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'MCL 168.409b(6)',
    );
  });

  it('no computed date in a fixture', () => {
    // The unverified "by Apr 20, 2027" and any 2028 date are in no fixture (D-380).
    const text = JSON.stringify(MI_COURTS_FIXTURES);
    expect(text).not.toContain('2027-04-20');
    expect(text).not.toMatch(/2028-/);
  });

  it('years outside the rules throw', () => {
    expect(() => rules.contests({ office: office(CIRCUIT), year: 2019 })).toThrow(RangeError);
    expect(() =>
      rules.filingTracks({
        office: office(JUSTICE),
        contest: { date: '2102-11-08', kind: 'general', party: null },
      }),
    ).toThrow(RangeError);
    expect(rules.contests({ office: office({ schedule: 'mi_other' }), year: 2026 })).toEqual([]);
  });
});
