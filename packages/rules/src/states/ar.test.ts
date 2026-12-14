// Arkansas's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (Ark. Code §§ 1-5-101 to 104 and the federal days § 7-1-108 reads in),
// and the Arkansas cases through the composed module. Every expected date is written by hand from
// the cited sections and the published calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AR_COUNTIES_STATE_TEST_CASES,
  AR_COURTS_STATE_TEST_CASES,
  AR_FIXTURES,
  AR_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../__fixtures__/ar/index.ts';
import {
  CRAIGHEAD_JUSTICE_OF_THE_PEACE,
  PARTISAN_FIXTURE_OFFICES,
  PULASKI_SHERIFF,
} from '../__fixtures__/ar/counties/offices.ts';
import { CIRCUIT_JUDGE_SIXTH } from '../__fixtures__/ar/courts/offices.ts';
import { PULASKI_COMMITTEE_MEMBER } from '../__fixtures__/ar/party/offices.ts';
import { BOARD_MEMBER } from '../__fixtures__/ar/schools/offices.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { arRules } from './ar.ts';
import { AR_COUNTY_PARTISAN, AR_COUNTY_PROSECUTOR, arCountiesPart } from './ar/counties.ts';
import { AR_COURT_JUDICIAL, arCourtsPart } from './ar/courts.ts';
import { arHolidays } from './ar/holidays.ts';
import { AR_MUNI_MAYOR_COUNCIL, arMunicipalPart } from './ar/municipal.ts';
import { AR_PARTY_COMMITTEE, arPartyPart } from './ar/party.ts';
import { AR_SCHOOL_PETITION, arSchoolsPart } from './ar/schools.ts';
import { arSpecialDistrictsPart } from './ar/special-districts.ts';
import { AR_PARTY, AR_PENSION_BOARD, AR_PENSION_TRUSTEE, arStatewidePart } from './ar/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  arStatewidePart,
  arCountiesPart,
  arMunicipalPart,
  arSchoolsPart,
  arSpecialDistrictsPart,
  arCourtsPart,
  arPartyPart,
] as const;

/**
 * The 2026 party filing period opened at noon on Monday 3 November 2025 and, by statute, closed at
 * noon on the eighth day after, Tuesday 11 November, Veterans Day (a state holiday of § 1-5-101 and
 * a federal one); the 2026 calendar and handbook move it to Wednesday 12 November (§ 7-1-108). Every
 * family that files in that period declares the same roll, each on its own case.
 */
function veteransDay(caseId: string): RuleDeclaration['rolled'] {
  return { caseId, field: 'closesOn', unrolled: '2025-11-11', direction: 'next_business_day' };
}

/** The union of the families' declarations, in the family order, each as its family test has it. */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ar.ar_party.party_primary',
    trackSet: AR_PARTY,
    track: 'party_primary',
    rolled: veteransDay('ar-2026-state-house-primary'),
  },
  {
    id: 'ar.ar_party.independent',
    trackSet: AR_PARTY,
    track: 'independent',
    rolled: veteransDay('ar-2026-state-house-independent'),
  },
  {
    id: 'ar.ar_county_partisan.party_primary',
    trackSet: AR_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: veteransDay('ar-2026-primary-pulaski-sheriff'),
  },
  {
    id: 'ar.ar_county_partisan.independent',
    trackSet: AR_COUNTY_PARTISAN,
    track: 'independent',
    rolled: veteransDay('ar-2026-general-pulaski-sheriff-independent'),
  },
  {
    id: 'ar.ar_county_prosecutor.nonpartisan',
    trackSet: AR_COUNTY_PROSECUTOR,
    track: 'nonpartisan',
    rolled: veteransDay('ar-2026-primary-prosecuting-attorney-district-6'),
  },
  {
    id: 'ar.ar_muni_mayor_council.independent',
    trackSet: AR_MUNI_MAYOR_COUNCIL,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The filing week ends ninety days before the general election (14-42-206(b)(1)), always a Tuesday from November 2 to 8, so it ends on a Wednesday from August 4 to 10 and opens on the Wednesday a week earlier, from July 28 to August 3; no legal holiday of the state or the nation falls in either range',
    },
  },
  {
    id: 'ar.ar_school_petition.nonpartisan',
    trackSet: AR_SCHOOL_PETITION,
    track: 'nonpartisan',
    rolled: veteransDay('ar-2026-school'),
    years: {
      newRegime: true,
      since: '2023-11-06',
      statute: {
        citation: 'Ark. Code § 7-7-203(c)(1)(B) (Act 462 of 2023)',
        sourceUrl:
          'https://arkleg.state.ar.us/Acts/FTPDocument?path=%2FACTS%2F2023R%2FPublic%2F&file=462.pdf&ddBienniumSession=2023%2F2023R',
        quote: '12:00 noon on the first Monday in November preceding the general primary',
        validFrom: '2023-11-06',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'The eight-day party filing period in which school candidates file (Act 462 of 2023) first governed the 2024 election, whose period opened on November 6, 2023; the 2024 and 2026 calendars are fixtured and no 2028 calendar is published.',
    },
  },
  {
    id: 'ar.ar_court_judicial.nonpartisan',
    trackSet: AR_COURT_JUDICIAL,
    track: 'nonpartisan',
    rolled: veteransDay('ar-2026-nonpartisan-circuit-judge-sixth'),
  },
  {
    id: 'ar.ar_party_committee.party_primary',
    trackSet: AR_PARTY_COMMITTEE,
    track: 'party_primary',
    rolled: veteransDay('ar-2026-primary-pulaski-committee-republican'),
  },
];

const SUITE: StateSuiteInput = {
  state: 'AR',
  rules: arRules,
  fixtures: AR_FIXTURES,
  declaredRules,
  // The Secretary of State, the State Board of Election Commissioners and the General Assembly.
  officialHosts: ['sos.arkansas.gov', 'sbec.arkansas.gov', 'arkleg.state.ar.us'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'attorney-general',
    'secretary-of-state',
    'state-treasurer',
    'oil-gas-land-commission',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
    ...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId)),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const sheriff = fixtureOffice('AR', PULASKI_SHERIFF, 'sheriff');
const justice = fixtureOffice('AR', CRAIGHEAD_JUSTICE_OF_THE_PEACE, 'justice of the peace');
const circuitJudge = fixtureOffice('AR', CIRCUIT_JUDGE_SIXTH, 'circuit judge');
const schoolBoard = fixtureOffice('AR', BOARD_MEMBER, 'school board');
const committee = fixtureOffice('AR', PULASKI_COMMITTEE_MEMBER, 'committee member');

const PRIMARY_2026: ContestRef = { date: '2026-03-03', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

function contestRows(office: OfficeRef, year: number) {
  return arRules.contests({ office, year }).map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = arRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('AR', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        tracks: arRules.filingTracks({ office, contest: fixtureCase.contest }),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('AR', contest.office, contest.id);
      for (const found of arRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          tracks: arRules.filingTracks({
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
  const plan = arRules.runPlan(officeTypeId, track, on);
  if (plan === null) {
    throw new Error(`no run plan for ${officeTypeId} ${String(track)} on ${on}`);
  }
  assertRunPlanTemplate(plan, 'AR');
  return plan.steps.map((s) => [s.id, s.when, s.anchor]);
}

const GENERIC_STEPS = [
  ['check_eligibility', 'always', null],
  ['choose_ballot_line', 'partisan', null],
  ['collect_signatures', 'signatures', 'petition_due'],
  ['prepare_declaration', 'always', 'closes_on'],
  ['pay_filing_fee', 'fee', 'closes_on'],
  ['file_paperwork', 'always', 'closes_on'],
  ['confirm_on_ballot', 'always', null],
];

describe('Arkansas composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(arRules.state).toBe('AR');
    expect(arRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(arRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(arRules.holidays(2026)).toEqual(arHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 3, counties 3, municipal 3, schools 2, special districts 0, courts 3, party 3.
      expect(AR_FIXTURES).toHaveLength(17);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to this test: the one published date that moved, the 2026 party
      // filing deadline, moved over Veterans Day, which both lists hold.
      expect([
        ...AR_COUNTIES_STATE_TEST_CASES,
        ...AR_COURTS_STATE_TEST_CASES,
        ...AR_SPECIAL_DISTRICTS_STATE_TEST_CASES,
      ]).toEqual([]);
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // 11 November 2025 is Veterans Day on the state's list; Christmas Eve is a state holiday the
      // federal list lacks; the list is served from 2019, the year before 2020.
      const dates2025 = arHolidays(2025).holidays.map((h) => h.date);
      expect(dates2025).toEqual(expect.arrayContaining(['2025-11-11', '2025-12-24']));
      expect(() => arHolidays(2018)).toThrow(RangeError);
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
          // "12:00 noon", "12:00 NOON", "3:00 p.m." or "5:00 p.m." in the cited text.
          expect(track.closesTime.citation.quote, id).toMatch(
            /12:00 noon|noon|3:00 p\.m\.|5:00 p\.m\./i,
          );
          expect(['12:00', '15:00', '17:00'], id).toContain(track.closesTime.value);
        }
      }
    });
  });

  it('holidays carry citations', () => {
    for (const year of [2019, 2021, 2026]) {
      for (const holiday of arHolidays(year).holidays) {
        expect(holiday.citation.citation, holiday.name).not.toBe('');
        expect(holiday.citation.quote, holiday.name).not.toBe('');
      }
    }
  });

  it('the party filing period', async () => {
    await eachZone(() => {
      // The 2026 calendar: party filing from noon Monday 3 November 2025 to noon on the eighth day,
      // moved from Veterans Day to Wednesday 12 November; the independent files in the same
      // period and the petition is due at noon on 1 May 2026.
      const party = only(sheriff, PRIMARY_2026, 'party_primary');
      expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
        '2025-11-03',
        '2025-11-12',
        '12:00',
      ]);
      const independent = only(sheriff, GENERAL_2026, 'independent');
      expect([
        independent.opensOn?.value,
        independent.closesOn.value,
        independent.closesTime?.value,
        independent.petitionDue?.value,
      ]).toEqual(['2025-11-03', '2025-11-12', '12:00', '2026-05-01']);
    });
  });

  it('the general primary is a runoff', async () => {
    await eachZone(() => {
      // The 2026 calendar: preferential primary 3 March, general primary 31 March, general
      // 3 November, county runoff 1 December.
      expect(contestRows(sheriff, 2026)).toEqual([
        ['2026-03-03', 'primary', 'democratic', false],
        ['2026-03-03', 'primary', 'republican', false],
        ['2026-03-31', 'primary_runoff', 'democratic', false],
        ['2026-03-31', 'primary_runoff', 'republican', false],
        ['2026-11-03', 'general', null, false],
        ['2026-12-01', 'general_runoff', null, false],
      ]);
    });
  });

  it('judges are elected at the primary', async () => {
    await eachZone(() => {
      // The nonpartisan general election with the preferential primary on 3 March 2026, its
      // runoff with the general on 3 November.
      expect(contestRows(circuitJudge, 2026)).toEqual([
        ['2026-03-03', 'primary', null, true],
        ['2026-11-03', 'general', null, false],
      ]);
    });
  });

  it('the party sets its own fee', async () => {
    await eachZone(() => {
      // No section read fixes a county candidate's party filing fee: each party sets its own.
      expect(only(sheriff, PRIMARY_2026, 'party_primary').fee).toBeNull();
      expect(only(justice, PRIMARY_2026, 'party_primary').fee).toBeNull();
    });
  });

  it('school elections fall on their own date', async () => {
    await eachZone(() => {
      // 2026: the annual school election with the preferential primary on 3 March and its runoff
      // with the general on 3 November (Act 503 of 2025).
      expect(contestRows(schoolBoard, 2026)).toEqual([
        ['2026-03-03', 'general', null, false],
        ['2026-11-03', 'general_runoff', null, false],
      ]);
      // 2024: each district held its election in March or November by its own choice, so no
      // contest is listed; a March filer closed on 14 November 2023 and a November petitioner on
      // 7 August 2024, as the 2024 calendar gives them.
      expect(contestRows(schoolBoard, 2024)).toEqual([]);
      const march = only(
        schoolBoard,
        { date: '2024-03-05', kind: 'general', party: null },
        'nonpartisan',
      );
      const november = only(
        schoolBoard,
        { date: '2024-11-05', kind: 'general', party: null },
        'nonpartisan',
      );
      expect([march.closesOn.value, november.closesOn.value]).toEqual(['2023-11-14', '2024-08-07']);
    });
  });

  it("justices of the peace elect with the county's partisan cycle", async () => {
    await eachZone(() => {
      expect(contestRows(justice, 2026)).toEqual([
        ['2026-03-03', 'primary', 'democratic', false],
        ['2026-03-03', 'primary', 'republican', false],
        ['2026-03-31', 'primary_runoff', 'democratic', false],
        ['2026-03-31', 'primary_runoff', 'republican', false],
        ['2026-11-03', 'general', null, false],
        ['2026-12-01', 'general_runoff', null, false],
      ]);
    });
  });

  it("committee members are chosen at their own party's primary", async () => {
    await eachZone(() => {
      expect(contestRows(committee, 2026)).toEqual([
        ['2026-03-03', 'primary', 'democratic', true],
        ['2026-03-03', 'primary', 'republican', true],
      ]);
    });
  });

  it('pension trustees have no contest', () => {
    const trustees: OfficeRef = {
      state: 'AR',
      templateKey: 'atrs-elected-trustees',
      officeTypeId: 'pension-board',
      jurisdictionKind: 'state',
      countyGeoid: null,
      partisan: false,
      schedule: AR_PENSION_BOARD,
      trackSet: AR_PENSION_TRUSTEE,
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(arRules.contests({ office: trustees, year: 2026 })).toEqual([]);
    expect(arRules.filingTracks({ office: trustees, contest: GENERAL_2026 })).toEqual([]);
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
        const alone = partRulesForTest('AR', part, arHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2021-11-01', '2023-11-01', '2025-11-01', '2026-06-01']) {
            for (const kind of tracks) {
              const template = arRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'AR');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(40);
    });
  });

  it('run plan for a party filer', () => {
    expect(steps('county-commission', 'party_primary', '2025-11-01')).toEqual(GENERIC_STEPS);
  });

  it('run plan for an independent filer', () => {
    expect(steps('county-commission', 'independent', '2025-11-01')).toEqual(GENERIC_STEPS);
  });

  it('run plan for a judicial filer', () => {
    expect(steps('trial-judge', 'nonpartisan', '2025-11-01')).toEqual(GENERIC_STEPS);
  });

  it('run plan for a school filer', () => {
    // A school candidate files the petition with the declaration in the party filing period: the
    // petition step is anchored to the close.
    expect(steps('school-board', 'nonpartisan', '2025-11-01')).toEqual(
      GENERIC_STEPS.map((step) =>
        step[0] === 'collect_signatures' ? ['collect_signatures', 'signatures', 'closes_on'] : step,
      ),
    );
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: no 2028 calendar of Arkansas's is published, so no 2028 date is a fixture.
    for (const fixture of SUITE.fixtures) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
