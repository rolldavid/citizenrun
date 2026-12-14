// Alabama's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (Ala. Code § 1-3-8), and the Alabama cases through the composed module.
// Every expected date is written by hand from the cited sections and the published calendars the
// fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AL_COUNTIES_STATE_TEST_CASES,
  AL_FIXTURES,
  AL_MUNICIPAL_FIXTURES,
  AL_PARTY_FIXTURES,
  AL_SCHOOLS_DECLARED_RULES,
  AL_SCHOOLS_STATE_TEST_CASES,
  AL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../__fixtures__/al/index.ts';
import { COMMISSION, DA_13, SHERIFF } from '../__fixtures__/al/counties/offices.ts';
import { MUNICIPAL_OFFICES } from '../__fixtures__/al/municipal/offices.ts';
import { ELMORE_COUNTY_MEMBER } from '../__fixtures__/al/party/offices.ts';
import { PSC_PLACE_1, PSC_PRESIDENT } from '../__fixtures__/al/statewide/offices.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { Citation, ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { alRules } from './al.ts';
import { AL_COUNTY_CIRCUIT, AL_COUNTY_PARTISAN, alCountiesPart } from './al/counties.ts';
import { AL_COURT_COUNTY, AL_COURT_STATE, DECLARATION_2024, alCourtsPart } from './al/courts.ts';
import { alHolidays } from './al/holidays.ts';
import { AL_MUNI_NONPARTISAN, alMunicipalPart } from './al/municipal.ts';
import { AL_PARTY_COMMITTEE, alPartyPart } from './al/party.ts';
import { alSchoolsPart } from './al/schools.ts';
import { alSpecialDistrictsPart } from './al/special-districts.ts';
import {
  AL_DECLARATION_CITATION,
  AL_PARTISAN,
  AL_PENSION_BOARD,
  alStatewidePart,
} from './al/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  alStatewidePart,
  alCountiesPart,
  alMunicipalPart,
  alSchoolsPart,
  alSpecialDistrictsPart,
  alCourtsPart,
  alPartyPart,
] as const;

// The families' declarations, each with its reason as the family test writes it. The family tests
// other than the statewide one run them on the federal list; this test runs them on Alabama's own.

/** § 17-13-5(a): the declaration is due 116 days before the primary and is not moved (D-969). */
function declarationFalls(statute: Citation, reason: string): RuleDeclaration['rolled'] {
  return {
    fallsWhereItFalls: true,
    fields: ['closesOn'],
    on: { daysBeforeContest: 116 },
    statute,
    reason,
  };
}

const STATEWIDE_RULES: readonly RuleDeclaration[] = [
  {
    id: 'al.al_partisan.party_primary',
    trackSet: AL_PARTISAN,
    track: 'party_primary',
    rolled: declarationFalls(
      AL_DECLARATION_CITATION,
      'A party candidate files a declaration of candidacy with the party chair no later than 5 PM on the 116th day before the primary (§ 17-13-5(a), as the Secretary of State’s calendars state it). The primary is a Tuesday, so the day is always a Friday; in a presidential year (primary on 1 to 7 March) it falls on 6 to 12 November of the year before, where Veterans’ Day can be observed. The 2024 calendar dates it on Friday 10 November 2023 and lists that day as Veterans’ Day observed: the date is not moved.',
    ),
  },
  {
    id: 'al.al_partisan.independent',
    trackSet: AL_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'An independent candidate files the petition no later than 5 PM on the day of the primary (§ 17-9-3(a)(3)). The primary is the first Tuesday in March in a presidential year (1 to 7 March), the fourth Tuesday in May before Act 2025-283 (22 to 28 May) and the Tuesday before Memorial Day after it (19 to 25 May). No state holiday of § 1-3-8 falls on a Tuesday in those weeks: the Monday holidays never do, and the fixed-date ones are 1 January, 19 June, 4 July, 11 November and 25 December with their Friday or Monday observances. Mardi Gras is a holiday only in Mobile and Baldwin Counties.',
    },
  },
];

const COUNTY_DECLARATION_REASON =
  'The declaration is due by 5 p.m. 116 days before the primary (17-13-5(a)), always a Friday; the 2024 calendar keeps it on Friday, November 10, 2023, the Veterans Day state holiday it lists, so no weekend or holiday rule moves it.';
const COUNTY_PETITION_REASON =
  "The independent's petition is due on the day of the primary (17-9-3(a)(3)): the first Tuesday in March in a presidential year (March 1 to 7), else the fourth Tuesday in May (to 2024) or the Tuesday before Memorial Day (May 19 to 25); no legal holiday of the federal list falls on those Tuesdays.";

const PRIMARY_2026: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

const sheriff = fixtureOffice('AL', SHERIFF, 'sheriff');
const commission = fixtureOffice('AL', COMMISSION, 'county commission');
const districtAttorney = fixtureOffice('AL', DA_13, 'district attorney');

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = alRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

// The counties family cites the statute as its module gives it (the 2026 calendar's words).
const COUNTY_DECLARATION_STATUTE = only(sheriff, PRIMARY_2026, 'party_primary').closesOn.citation;

function countyRules(trackSet: string): readonly RuleDeclaration[] {
  return [
    {
      id: `al.${trackSet}.party_primary`,
      trackSet,
      track: 'party_primary',
      rolled: declarationFalls(COUNTY_DECLARATION_STATUTE, COUNTY_DECLARATION_REASON),
    },
    {
      id: `al.${trackSet}.independent`,
      trackSet,
      track: 'independent',
      rolled: { never: true, fields: ['closesOn'], reason: COUNTY_PETITION_REASON },
    },
  ];
}

const MUNICIPAL_RULES: readonly RuleDeclaration[] = [
  {
    id: 'al.al_muni_nonpartisan.nonpartisan',
    trackSet: AL_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Qualifying opens on the second Tuesday in June (8 to 14 June) and closes on the fourth Tuesday in June (22 to 28 June) under the text in force since 2022 (11-46-22(a), 11-46-25(g)); no Alabama or federal legal holiday falls on a Tuesday in either range (Jefferson Davis Birthday is the first Monday in June, Juneteenth is 19 June). The earlier text, answered here only for the 2016 and 2020 cycles, put them on the first and third Tuesdays in July: 5 and 19 July 2016, 7 and 21 July 2020, none a holiday',
    },
  },
];

const COURT_DECLARATION_REASON =
  'Ala. Code § 17-13-5(a) fixes the declaration on the 116th day before the primary, always a Friday, and the 2024 calendar keeps it on Friday, November 10, 2023, the observed Veterans Day';
const COURT_PETITION_REASON =
  'Ala. Code § 17-9-3(a)(3) makes the petition due on the day of the primary: the first Tuesday in March (March 1 to 7), the fourth Tuesday in May to 2024 (May 22 to 28) or the Tuesday before Memorial Day from 2025 (May 19 to 25), when no holiday of the list falls';

function courtRules(trackSet: string): readonly RuleDeclaration[] {
  return [
    {
      id: `al.${trackSet}.party_primary`,
      trackSet,
      track: 'party_primary',
      rolled: declarationFalls(DECLARATION_2024, COURT_DECLARATION_REASON),
    },
    {
      id: `al.${trackSet}.independent`,
      trackSet,
      track: 'independent',
      rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: COURT_PETITION_REASON },
    },
  ];
}

const PARTY_RULES: readonly RuleDeclaration[] = [
  {
    id: 'al.al_party_committee.party_primary',
    trackSet: AL_PARTY_COMMITTEE,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The declaration is due on the 116th day before a Tuesday primary, always a Friday: 9 February 2018 (first Tuesday in June), 28 January 2022 (fourth Tuesday in May), and from Act 2025-283 the Friday 23 to 29 January before a primary on 19 to 25 May, the Tuesday before Memorial Day; no federal or Alabama holiday falls on a Friday from 23 January to 1 February (New Year’s Day is 1 January, the King and Lee birthday the third Monday in January)',
    },
  },
];

/** The union of the families' declarations, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_RULES,
  ...countyRules(AL_COUNTY_PARTISAN),
  ...countyRules(AL_COUNTY_CIRCUIT),
  ...MUNICIPAL_RULES,
  ...AL_SCHOOLS_DECLARED_RULES,
  ...courtRules(AL_COURT_STATE),
  ...courtRules(AL_COURT_COUNTY),
  ...PARTY_RULES,
];

const SUITE: StateSuiteInput = {
  state: 'AL',
  rules: alRules,
  fixtures: AL_FIXTURES,
  declaredRules,
  // The Secretary of State, the Legislature and its services agency, and the two cities whose
  // published notices the municipal family cites.
  officialHosts: [
    'www.sos.alabama.gov',
    'sos.alabama.gov',
    'alison.legislature.state.al.us',
    'alaleg.gov',
    'mtnbrook.org',
    'phenixcityal.gov',
  ],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'utility-commission',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
    'county-commission',
    'sheriff',
    'district-attorney',
    'county-assessor',
    'county-treasurer',
    'county-row-other',
    'school-board',
    'school-superintendent',
    'state-education-board',
    'state-appellate-judge',
    'trial-judge',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

function contestRows(office: OfficeRef, year: number) {
  return alRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('AL', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        tracks: alRules.filingTracks({ office, contest: fixtureCase.contest }),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('AL', contest.office, contest.id);
      for (const found of alRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          tracks: alRules.filingTracks({
            office,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

function steps(officeTypeId: string, track: TrackKind | null, on: string) {
  const plan = alRules.runPlan(officeTypeId, track, on);
  if (plan === null) {
    throw new Error(`no run plan for ${officeTypeId} ${String(track)} on ${on}`);
  }
  assertRunPlanTemplate(plan, 'AL');
  return plan.steps.map((s) => [s.id, s.anchor]);
}

describe('Alabama composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(alRules.state).toBe('AL');
    expect(alRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(alRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(alRules.holidays(2026)).toEqual(alHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6, counties 3, municipal 3, schools 3, special districts 0, courts 3, party 4.
      expect(AL_FIXTURES).toHaveLength(22);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: no published date moved over an Alabama holiday.
      expect([
        ...AL_COUNTIES_STATE_TEST_CASES,
        ...AL_SCHOOLS_STATE_TEST_CASES,
        ...AL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
      ]).toEqual([]);
      // The 2016 and 2020 municipal notices and the 2018 committee calendar run their roll walks
      // here on Alabama's own list, served from 2015 (D-1000).
      expect(AL_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date))).toEqual(
        expect.arrayContaining(['2016-08-23', '2020-08-25']),
      );
      expect(AL_PARTY_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date))).toContain(
        '2018-06-05',
      );
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // 2015: Independence Day on a Saturday is kept on Friday, July 3 (§ 1-3-8(a) as it then
      // stood); no Juneteenth before 2025.
      const dates2015 = alHolidays(2015).holidays.map((h) => h.date);
      expect(dates2015).toContain('2015-07-03');
      expect(dates2015).not.toContain('2015-06-19');
      expect(() => alHolidays(2014)).toThrow(RangeError);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(40);
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const { id, tracks } of everyTrack()) {
        for (const track of tracks) {
          if (track.closesTime === null) {
            continue;
          }
          // "5 PM", "5 p.m.", "5:00 p.m." or "5:00 P.M." in the cited text.
          expect(track.closesTime.citation.quote, id).toMatch(/5(:00)? ?(PM|p\.m\.)/i);
          expect(track.closesTime.value, id).toBe('17:00');
        }
      }
    });
  });

  it('holidays carry citations', () => {
    for (const year of [2015, 2018, 2026]) {
      for (const holiday of alHolidays(year).holidays) {
        expect(holiday.citation.citation, holiday.name).not.toBe('');
        expect(holiday.citation.quote, holiday.name).not.toBe('');
      }
    }
  });

  it('the presidential-year primary date', async () => {
    await eachZone(() => {
      // The 2024 calendar: 5 March, runoff 16 April; the 2026 calendar: 19 May, runoff 16 June.
      expect(contestRows(sheriff, 2024)).toEqual([
        ['2024-03-05', 'primary', 'democratic', false],
        ['2024-03-05', 'primary', 'republican', false],
        ['2024-04-16', 'primary_runoff', 'democratic', false],
        ['2024-04-16', 'primary_runoff', 'republican', false],
        ['2024-11-05', 'general', null, false],
      ]);
      expect(contestRows(sheriff, 2026)).toEqual([
        ['2026-05-19', 'primary', 'democratic', false],
        ['2026-05-19', 'primary', 'republican', false],
        ['2026-06-16', 'primary_runoff', 'democratic', false],
        ['2026-06-16', 'primary_runoff', 'republican', false],
        ['2026-11-03', 'general', null, false],
      ]);
    });
  });

  it('qualifying is with the party', async () => {
    await eachZone(() => {
      // The 2026 calendar: declarations by 5 PM on Friday, January 23, 2026; the independent's
      // petition by the day of the primary, with the judge of probate for a county office.
      const declaration = only(commission, PRIMARY_2026, 'party_primary');
      expect([
        declaration.closesOn.value,
        declaration.closesTime?.value,
        declaration.whereToFile?.value,
      ]).toEqual(['2026-01-23', '17:00', 'The county party chairman']);
      const independent = only(commission, GENERAL_2026, 'independent');
      expect([independent.closesOn.value, independent.whereToFile?.value]).toEqual([
        '2026-05-19',
        'The judge of probate of the county',
      ]);
      expect(only(districtAttorney, PRIMARY_2026, 'party_primary').whereToFile?.value).toBe(
        'The state party chairman',
      );
    });
  });

  it('municipal elections follow their cycle', async () => {
    await eachZone(() => {
      const council = fixtureOffice('AL', MUNICIPAL_OFFICES.council, 'council');
      // The 2025 municipal calendar: August 26, runoff September 23; none in 2026.
      expect(contestRows(council, 2025)).toEqual([
        ['2025-08-26', 'general', null, false],
        ['2025-09-23', 'general_runoff', null, false],
      ]);
      expect(contestRows(council, 2026)).toEqual([]);
      // Qualifying from the second Tuesday in June to the fourth (§§ 11-46-22(a), 11-46-25(g)).
      const track = only(
        council,
        { date: '2025-08-26', kind: 'general', party: null },
        'nonpartisan',
      );
      expect([track.opensOn?.value, track.closesOn.value]).toEqual(['2025-06-10', '2025-06-24']);
    });
  });

  it('the Public Service Commission is statewide', async () => {
    await eachZone(() => {
      const president = fixtureOffice('AL', PSC_PRESIDENT, 'psc president');
      const place1 = fixtureOffice('AL', PSC_PLACE_1, 'psc place 1');
      expect(contestRows(president, 2024).map((r) => r[0])).toEqual([
        '2024-03-05',
        '2024-03-05',
        '2024-04-16',
        '2024-04-16',
        '2024-11-05',
      ]);
      expect(contestRows(place1, 2026).map((r) => r[0])).toEqual([
        '2026-05-19',
        '2026-05-19',
        '2026-06-16',
        '2026-06-16',
        '2026-11-03',
      ]);
    });
  });

  it('party committees are elected at the gubernatorial primary', async () => {
    await eachZone(() => {
      const member = fixtureOffice('AL', ELMORE_COUNTY_MEMBER, 'committee member');
      expect(contestRows(member, 2026)).toEqual([
        ['2026-05-19', 'primary', 'democratic', true],
        ['2026-05-19', 'primary', 'republican', true],
      ]);
      expect(contestRows(member, 2024)).toEqual([]);
    });
  });

  it('pension trustees have no contest', () => {
    // The Board of Control conducts its trustees' ballot by its own rules (§ 16-25-19(b)(4), (c)).
    const trustees: OfficeRef = {
      state: 'AL',
      templateKey: 'trs-board-elected-trustees',
      officeTypeId: 'pension-board',
      jurisdictionKind: 'state',
      countyGeoid: null,
      partisan: null,
      schedule: AL_PENSION_BOARD,
      trackSet: AL_PENSION_BOARD,
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(alRules.contests({ office: trustees, year: 2026 })).toEqual([]);
    expect(alRules.filingTracks({ office: trustees, contest: GENERAL_2026 })).toEqual([]);
  });

  it('run plans pass the state-template rules', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('AL', part, alHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-03-01', '2024-01-15', '2025-06-01', '2026-01-15', '2026-12-07']) {
            for (const kind of tracks) {
              const template = alRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'AL');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(40);
    });
  });

  it('run plan for a party-primary filer', () => {
    expect(steps('county-commission', 'party_primary', '2026-01-15')).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
  });

  it('run plan for an independent filer', () => {
    // The petition is the filing (§ 17-9-3(a)(3)): its step is anchored to the track's close.
    expect(steps('county-commission', 'independent', '2026-01-15')).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
  });

  it('run plan for a municipal filer', () => {
    expect(steps('city-council', 'nonpartisan', '2025-06-01').map((s) => s[0])).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: no 2028 calendar of Alabama's is published, so no 2028 date is a fixture.
    for (const fixture of SUITE.fixtures) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
