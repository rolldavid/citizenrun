// New Mexico's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (NMSA 1978, 12-5-2 and 12-5-3), the case the municipal family left
// to the state test among them, and the New Mexico cases through the composed module. Every
// expected date is written by hand from the cited sections and the Secretary of State's and the
// local election authorities' published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NM_COUNTIES_DECLARED_RULES } from '../__fixtures__/nm/counties/declarations.ts';
import {
  NM_COUNTIES_STATE_TEST_CASES,
  NM_FIXTURES,
  NM_MUNICIPAL_FIXTURES,
  NM_MUNICIPAL_STATE_TEST_FIXTURES,
} from '../__fixtures__/nm/index.ts';
import { MUNICIPAL_OFFICES } from '../__fixtures__/nm/municipal/offices.ts';
import { LOVINGTON_BOARD } from '../__fixtures__/nm/schools/offices.ts';
import { GOVERNOR, REPRESENTATIVE } from '../__fixtures__/nm/statewide/offices.ts';
import { evaluateSignatures } from '../evaluate.ts';
import {
  checkMatchesCalendar,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { nmRules } from './nm.ts';
import { nmCountiesPart } from './nm/counties.ts';
import { nmCourtsPart } from './nm/courts.ts';
import { nmHolidays } from './nm/holidays.ts';
import { nmMunicipalPart } from './nm/municipal.ts';
import { nmPartyPart } from './nm/party.ts';
import { nmSchoolsPart } from './nm/schools.ts';
import { nmSpecialDistrictsPart } from './nm/special-districts.ts';
import { nmStatewidePart } from './nm/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  nmStatewidePart,
  nmCountiesPart,
  nmMunicipalPart,
  nmSchoolsPart,
  nmSpecialDistrictsPart,
  nmCourtsPart,
  nmPartyPart,
] as const;

// NMSA 1978, § 1-1-22 keeps a deadline expressed as a day of the week where it falls and moves
// another off a weekend or state-recognized holiday. Every New Mexico filing day is a fixed weekday
// that no holiday of 12-5-2 can reach, so each rule the fixtures exercise never rolls.
const PARTISAN_FILING =
  'The filing day is the first Tuesday in February (1 to 7 February) or the second Tuesday of March (8 to 14 March) under 1-8-26; no 12-5-2 holiday falls in either range, and 1-1-22 leaves a deadline expressed as a day of the week where it falls.';
const PARTISAN_WRITE_IN =
  'The primary write-in day is the third Tuesday in March (15 to 21 March) and the general one the twenty-third day after the primary, a Thursday from 25 June to 1 July; no 12-5-2 holiday falls in either range.';
const TWENTY_THIRD_DAY =
  'The twenty-third day after the primary (2 to 8 June) is a Thursday from 25 June to 1 July, and no 12-5-2 holiday falls in that range.';
const LOCAL_TUESDAYS =
  'The declaration day is the seventieth and the write-in day the sixty-third day before the regular local election, the first Tuesday after the first Monday in November (1-22-3(A)): Tuesdays from 24 to 30 August and from 31 August to 6 September, when no 12-5-2 holiday falls; Labor Day is a Monday.';
const OFFICER_TUESDAYS =
  'The declaration day is the fifty-sixth and the write-in day the forty-ninth day before the municipal officer election, the first Tuesday in March (1-22-3.1(A), (E)): Tuesdays from 4 to 11 January and from 11 to 18 January, after New Year and when no 12-5-2 holiday falls; Martin Luther King, Jr. day is a Monday.';
const COURT_TUESDAYS =
  'NMSA 1978, §§ 1-8-26 and 1-8-36.1(C) fix the filing days on the first Tuesday in February, the second and the third Tuesdays in March (1 to 7 February, 8 to 21 March), and § 1-1-22 keeps a deadline expressed as a day of the week on that day; no holiday falls on those Tuesdays';

function never(
  trackSet: string,
  track: TrackKind,
  fields: readonly ('opensOn' | 'closesOn' | 'petitionDue')[],
  reason: string,
): RuleDeclaration {
  return {
    id: `nm.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields: [...fields], reason },
  };
}

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  never('nm_partisan', 'party_primary', ['opensOn', 'closesOn', 'petitionDue'], PARTISAN_FILING),
  never('nm_partisan', 'write_in', ['opensOn', 'closesOn'], PARTISAN_WRITE_IN),
  never('nm_partisan', 'independent', ['opensOn', 'closesOn', 'petitionDue'], TWENTY_THIRD_DAY),
  // Counties.
  ...NM_COUNTIES_DECLARED_RULES,
  // Municipal.
  never('nm_muni_local_filing', 'nonpartisan', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_muni_local_filing', 'write_in', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_muni_officer_filing', 'nonpartisan', ['opensOn', 'closesOn'], OFFICER_TUESDAYS),
  never('nm_muni_officer_filing', 'write_in', ['opensOn', 'closesOn'], OFFICER_TUESDAYS),
  // Schools.
  never('nm_school_local_nonpartisan', 'nonpartisan', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_school_local_nonpartisan', 'write_in', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never(
    'nm_school_pec_partisan',
    'party_primary',
    ['opensOn', 'closesOn', 'petitionDue'],
    PARTISAN_FILING,
  ),
  never('nm_school_pec_partisan', 'write_in', ['opensOn', 'closesOn'], PARTISAN_WRITE_IN),
  never(
    'nm_school_pec_partisan',
    'independent',
    ['opensOn', 'closesOn', 'petitionDue'],
    TWENTY_THIRD_DAY,
  ),
  // Special districts.
  never('nm_district_local', 'nonpartisan', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_district_local', 'write_in', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_district_flood_petition', 'nonpartisan', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_district_flood_petition', 'write_in', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  // Courts.
  never('nm_court_muni_local_filing', 'nonpartisan', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_court_muni_local_filing', 'write_in', ['opensOn', 'closesOn'], LOCAL_TUESDAYS),
  never('nm_court_muni_officer_filing', 'nonpartisan', ['opensOn', 'closesOn'], OFFICER_TUESDAYS),
  never('nm_court_muni_officer_filing', 'write_in', ['opensOn', 'closesOn'], OFFICER_TUESDAYS),
  never(
    'nm_court_partisan',
    'party_primary',
    ['opensOn', 'closesOn', 'petitionDue'],
    COURT_TUESDAYS,
  ),
  never(
    'nm_court_partisan',
    'write_in',
    ['opensOn', 'closesOn'],
    `${COURT_TUESDAYS}; ${TWENTY_THIRD_DAY}`,
  ),
  never(
    'nm_court_partisan',
    'independent',
    ['opensOn', 'closesOn', 'petitionDue'],
    TWENTY_THIRD_DAY,
  ),
  never('nm_court_partisan', 'incumbent', ['opensOn', 'closesOn'], TWENTY_THIRD_DAY),
  // Party: no rule gives a track.
];

const SUITE: StateSuiteInput = {
  state: 'NM',
  rules: nmRules,
  fixtures: NM_FIXTURES,
  declaredRules,
  // The Secretary of State's host, the Compilation Commission's code host, and the clerks' hosts of
  // Santa Fe and Bernalillo counties, the Town of Taos and the City of Rio Rancho; the Secretary of State's former
  // host name, under which the 2022 primary candidate guide was published.
  officialHosts: [
    'sos.nm.gov',
    'www.sos.nm.gov',
    'www.sos.state.nm.us',
    'nmonesource.com',
    'santafecountynm.gov',
    'www.santafecountynm.gov',
    'www.berncoclerk.gov',
    'taosnm.gov',
    'www.taosnm.gov',
    'rrnm.gov',
  ],
  // Nominated at a party primary (1-8-1(A), 1-8-21): the executive, the legislature, the Public
  // Education Commission, the county offices, the district attorneys and the judges. The local election and municipal officer
  // election offices are nonpartisan (1-22-3(B), 1-22-3.1(D)(1)), and the party offices are chosen
  // at the parties' own meetings (1-7-3(H)).
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'oil-gas-land-commission',
    'state-senate',
    'state-house',
    'state-education-board',
    'county-commission',
    'county-clerk',
    'county-treasurer',
    'county-assessor',
    'sheriff',
    'district-attorney',
    'state-appellate-judge',
    'trial-judge',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const house = fixtureOffice('NM', REPRESENTATIVE, 'house');
const governor = fixtureOffice('NM', GOVERNOR, 'governor');
const schoolBoard = fixtureOffice('NM', LOVINGTON_BOARD, 'school board');
const localBody = fixtureOffice('NM', MUNICIPAL_OFFICES['governing-body-local'], 'local body');
const officerBody = fixtureOffice(
  'NM',
  MUNICIPAL_OFFICES['governing-body-officer'],
  'officer body',
);

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = nmRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function contestDates(office: OfficeRef, year: number): string[] {
  return nmRules.contests({ office, year }).map((c) => `${c.date} ${c.kind}`);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of NM_FIXTURES) {
    for (const fixtureCase of fixture.cases) {
      const office = fixtureOffice('NM', fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: nmRules.filingTracks({ office, contest: fixtureCase.contest }).map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('NM', contest.office, contest.id);
      for (const found of nmRules.contests({ office, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: nmRules
            .filingTracks({
              office,
              contest: { date: found.date, kind: found.kind, party: found.party },
            })
            .map((t) => t.track),
        });
      }
    }
  }
  return out;
}

describe('New Mexico composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(nmRules.state).toBe('NM');
    expect(nmRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(nmRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(nmRules.holidays(2026)).toEqual(nmHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Each family's fixtures are all here: 8 statewide, 7 counties, 7 municipal (the 2020
      // municipal officer election among them), 6 schools, 4 special districts, 12 courts, none of
      // the party family.
      expect(NM_FIXTURES).toHaveLength(44);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // The counties family leaves no case; the municipal family leaves the Town of Taos's 2020
      // municipal officer election, before the federal list's first year. It reproduces the notice
      // with New Mexico's holidays: no 12-5-2 holiday falls on Tuesday 7 or 14 January 2020.
      expect(NM_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(NM_MUNICIPAL_STATE_TEST_FIXTURES).toHaveLength(1);
      expect(NM_MUNICIPAL_FIXTURES).not.toContain(NM_MUNICIPAL_STATE_TEST_FIXTURES[0]);
      expect(
        checkMatchesCalendar({ ...SUITE, fixtures: NM_MUNICIPAL_STATE_TEST_FIXTURES }),
      ).toEqual([]);
      const contest = general('2020-03-03');
      const declaration = only(officerBody, contest, 'nonpartisan');
      expect([declaration.opensOn?.value, declaration.closesOn.value]).toEqual([
        '2020-01-07',
        '2020-01-07',
      ]);
      expect(only(officerBody, contest, 'write_in').closesOn.value).toBe('2020-01-14');
      // The state's list answers for 2019 and 2020, which the never-roll walks of the 2020 cases
      // read (the federal list starts in 2021).
      expect(nmRules.holidays(2019).holidays[0]?.date).toBe('2019-01-01');
      expect(nmRules.holidays(2020).holidays.map((h) => h.date)).toContain('2020-11-11');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(50);
    });
  });

  it('the 2026 primary windows', async () => {
    await eachZone(() => {
      // The 2026 proclamation: state representatives file on Tuesday, March 10, 2026, 9 a.m. to
      // 5 p.m. (1-8-26(B)); primary write-ins on the third Tuesday in March, March 17
      // (1-8-36.1(C)).
      const contest = primary('2026-06-02', 'democratic');
      const party = only(house, contest, 'party_primary');
      expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
        '2026-03-10',
        '2026-03-10',
        '17:00',
      ]);
      expect(party.closesOn.citation.citation.length).toBeGreaterThan(0);
      const writeIn = only(house, contest, 'write_in');
      expect(writeIn.closesOn.value).toBe('2026-03-17');
      expect(writeIn.closesOn.citation.citation.length).toBeGreaterThan(0);
      // The governor files on the first Tuesday in February, February 3 (1-8-26(A)).
      expect(only(governor, contest, 'party_primary').closesOn.value).toBe('2026-02-03');
    });
  });

  it('the regular local election is in November of odd years', async () => {
    await eachZone(() => {
      // 1-22-3(A): the first Tuesday after the first Monday in November of odd years; 4 November
      // 2025, none in 2026.
      expect(contestDates(schoolBoard, 2025)).toEqual(['2025-11-04 general']);
      expect(contestDates(schoolBoard, 2026)).toEqual([]);
    });
  });

  it('before the Local Election Act the old version applies', async () => {
    await eachZone(() => {
      // The school board elections before the Act's regular local elections are not modelled:
      // never the Act's November date.
      expect(contestDates(schoolBoard, 2017)).toEqual([]);
    });
  });

  it('municipalities on two schedules', async () => {
    await eachZone(() => {
      // A governing body at the regular local election (4 November 2025) and one at the municipal
      // officer election, the first Tuesday in March of even years (3 March 2026; 1-22-3.1(A)).
      expect(contestDates(localBody, 2025)).toEqual(['2025-11-04 general']);
      expect(contestDates(localBody, 2026)).toEqual([]);
      expect(contestDates(officerBody, 2026)).toEqual(['2026-03-03 general']);
      expect(contestDates(officerBody, 2025)).toEqual([]);
    });
  });

  it('signature percentages evaluate to null', async () => {
    await eachZone(() => {
      // 1-8-33(B): two percent of the party's primary vote for governor.
      const t = only(governor, primary('2026-06-02', 'republican'), 'party_primary');
      if (t.signatures === null) {
        throw new Error("no signature rule on the governor's party track");
      }
      expect(t.signatures.value.kind).toBe('percent_of_votes');
      expect(evaluateSignatures(t.signatures.value, { office: governor })).toBeNull();
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = nmRules.holidays(2026).holidays;
      // 12-5-2: ten days; Independence day 2026 a Saturday (not moved; 12-5-3 moves a Sunday).
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-07-04',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation, holiday.name).toMatch(/12-5-[23]/);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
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
        const alone = partRulesForTest('NM', part, nmHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2025-08-26', '2026-06-01']) {
            for (const kind of tracks) {
              const template = nmRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'NM');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('run plan for a party-primary filer', () => {
    const plan = nmRules.runPlan('state-house', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no party run plan for state-house');
    }
    assertRunPlanTemplate(plan, 'NM');
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    // Legislative candidates file the petition with the declaration (1-8-30(B)).
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'NMSA 1978, § 1-8-30(B)',
    );
    // A statewide candidate may reach the ballot by the convention or by more signatures
    // (1-8-21(A)).
    const statewide = nmRules.runPlan('governor', 'party_primary', '2026-01-15');
    if (statewide === null) {
      throw new Error('no party run plan for governor');
    }
    assertRunPlanTemplate(statewide, 'NM');
    const signatures = statewide.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.ruleCitation).toBe('NMSA 1978, § 1-8-21(A)');
    expect(signatures?.note?.quote).toContain(
      'Candidates who seek, but do not obtain, preprimary convention designation',
    );
  });

  it('run plan for a local nonpartisan filer', () => {
    const plan = nmRules.runPlan('school-board', 'nonpartisan', '2025-08-01');
    if (plan === null) {
      throw new Error('no nonpartisan run plan for school-board');
    }
    assertRunPlanTemplate(plan, 'NM');
    // The declaration is filed on the filing day (1-22-7(A)).
    expect(plan.steps.map((step) => [step.id, step.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    // No party run plan for a nonpartisan office.
    expect(nmRules.runPlan('school-board', 'party_primary', '2025-08-01')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: the NM row of data/wave-dates.yaml, computed from statute, and every later date.
    for (const fixture of NM_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes('2028-02-01'), fixture.source.url).toBe(false);
      expect(text, fixture.source.url).not.toMatch(/20(2[7-9]|[3-9]\d)-\d\d-\d\d/);
    }
  });
});
