// Alabama's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from Code of Ala. 1975, §§ 16-3-1,
// 16-8-2, 16-9-2, 17-9-3, 17-12-15, 17-13-3, 17-13-5 and 45-22-100.01 and the Secretary of State's
// calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AL_SCHOOLS_DECLARED_RULES,
  AL_SCHOOLS_FIXTURES,
  AL_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/al/schools/index.ts';
import {
  BIBB_SUPERINTENDENT,
  CULLMAN_BOARD_1,
  CULLMAN_BOARD_2,
  CULLMAN_SUPERINTENDENT,
  stateBoard,
} from '../../__fixtures__/al/schools/offices.ts';
import { FRIDAY, TUESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AL_SCHOOL_COUNTY,
  AL_SCHOOL_PARTISAN,
  AL_SCHOOL_STATE,
  CITED_CYCLES,
  CITED_YEARS,
  SUPERINTENDENT_KEYS,
  alSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('AL', alSchoolsPart);

const suite: StateSuiteInput = {
  state: 'AL',
  rules,
  fixtures: AL_SCHOOLS_FIXTURES,
  declaredRules: AL_SCHOOLS_DECLARED_RULES,
  officialHosts: ['www.sos.alabama.gov', 'alison.legislature.state.al.us'],
  partisanOfficeTypes: ['school-board', 'school-superintendent', 'state-education-board'],
  partyPrimaryExempt: false,
};

const office = (o: Parameters<typeof fixtureOffice>[1], id = 'o'): OfficeRef =>
  fixtureOffice('AL', o, id);
/** A county board's placeholder office (Baldwin County): no cited cycle and no derived cycle. */
const placeholderBoard = (): OfficeRef => ({
  ...office(CULLMAN_BOARD_2),
  templateKey: 'county-board-of-education',
  countyGeoid: '01003',
  termYears: 6,
  derivedCycle: null,
});

function tracks(o: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: o, contest });
}

function dates(o: OfficeRef, year: number) {
  return rules.contests({ office: o, year }).map((c) => [c.date, c.kind, c.party]);
}

describe('AL school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
    expect(AL_SCHOOLS_STATE_TEST_CASES).toEqual([]);
  });

  // That each id is named by an entry of data/templates/al/schools.yaml is asserted in
  // pipeline/stages/pilots/al.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(alSchoolsPart.schedules).toEqual([AL_SCHOOL_PARTISAN]);
    expect(alSchoolsPart.trackSets).toEqual([AL_SCHOOL_COUNTY, AL_SCHOOL_STATE]);
    for (const id of [...alSchoolsPart.schedules, ...alSchoolsPart.trackSets]) {
      expect(id.startsWith('al_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of AL_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const o = office(fixtureCase.office, fixtureCase.id);
        for (const year of [2022, 2024, 2026]) {
          for (const contest of rules.contests({ office: o, year })) {
            const kinds = tracks(o, contest).map((t) => t.track);
            expect(new Set(kinds).size, `${fixtureCase.id} ${contest.date}`).toBe(kinds.length);
          }
        }
      }
    }
  });

  it('the presidential-year primary date', () => {
    // 2024: the first Tuesday in March (17-13-3(b)); 2026: the Tuesday before Memorial Day, 25 May.
    expect(dates(office(CULLMAN_SUPERINTENDENT), 2024)[0]).toEqual([
      '2024-03-05',
      'primary',
      'democratic',
    ]);
    expect(dates(office(BIBB_SUPERINTENDENT), 2026)[0]).toEqual([
      '2026-05-19',
      'primary',
      'democratic',
    ]);
    // 2028: the first Tuesday in March, the date the Secretary of State's chart gives.
    expect(dates(office(stateBoard(1)), 2028)[0]).toEqual(['2028-03-07', 'primary', 'democratic']);
  });

  it('a runoff follows the primary', () => {
    expect(dates(office(CULLMAN_BOARD_2), 2026)).toEqual([
      ['2026-05-19', 'primary', 'democratic'],
      ['2026-05-19', 'primary', 'republican'],
      ['2026-06-16', 'primary_runoff', 'democratic'],
      ['2026-06-16', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    // 2024: six weeks after the primary, as the 2024 calendar publishes it.
    expect(dates(office(CULLMAN_BOARD_1), 2024)[2]).toEqual([
      '2024-04-16',
      'primary_runoff',
      'democratic',
    ]);
    for (const contest of rules.contests({ office: office(CULLMAN_BOARD_2), year: 2026 })) {
      if (contest.kind === 'primary_runoff') {
        expect(tracks(office(CULLMAN_BOARD_2), contest)).toEqual([]);
      }
    }
  });

  it('each office is elected only in its cited or derived years', () => {
    // Cullman County: districts one, three and five from 1968, the others from 1970, every four years.
    expect(dates(office(CULLMAN_BOARD_1), 2026)).toEqual([]);
    expect(dates(office(CULLMAN_BOARD_2), 2024)).toEqual([]);
    expect(dates(office(CULLMAN_BOARD_1), 2028)).toHaveLength(5);
    // The superintendents: Bibb on the 2022 and 2026 ballots only; Cullman from 2024 every four years.
    expect(dates(office(BIBB_SUPERINTENDENT), 2024)).toEqual([]);
    expect(dates(office(BIBB_SUPERINTENDENT), 2030)).toEqual([]);
    expect(dates(office(CULLMAN_SUPERINTENDENT), 2026)).toEqual([]);
    expect(dates(office(CULLMAN_SUPERINTENDENT), 2028)).toHaveLength(5);
    // The State Board: even districts in 2026 and 2030, odd districts in 2028 and 2032.
    expect(dates(office(stateBoard(8)), 2030)).toHaveLength(5);
    expect(dates(office(stateBoard(8)), 2028)).toEqual([]);
    expect(dates(office(stateBoard(7)), 2032)).toHaveLength(5);
    expect(dates(office(stateBoard(7)), 2030)).toEqual([]);
    expect(CITED_CYCLES.get('state-board-of-education-district-2')?.first).toBe(2026);
    // A county board placed per unit: no cited cycle and no derived cycle, so no year (D-923).
    for (const year of [2022, 2024, 2026, 2028]) {
      expect(dates(placeholderBoard(), year)).toEqual([]);
    }
    // With a result-derived cycle, the derived years.
    const derived: OfficeRef = {
      ...placeholderBoard(),
      derivedCycle: {
        first: 2022,
        every: 6,
        citation: {
          citation: 'a result',
          sourceUrl: 'https://www.sos.alabama.gov/',
          quote: 'a result',
          validFrom: '2022-01-01',
          validTo: null,
        },
      },
    };
    expect(dates(derived, 2028)).toHaveLength(5);
    expect(dates(derived, 2026)).toEqual([]);
    expect(dates(office(CULLMAN_BOARD_2), 2027)).toEqual([]);
  });

  it('each county superintendent is elected in the years its ballots list it', () => {
    const superintendent = (templateKey: string): OfficeRef => ({
      ...office(BIBB_SUPERINTENDENT),
      templateKey,
    });
    // On the 2022 and 2026 general election sample ballots: Madison, St. Clair.
    for (const key of [
      'madison-county-superintendent-of-education',
      'st-clair-county-superintendent-of-education',
    ]) {
      expect(dates(superintendent(key), 2022), key).toHaveLength(5);
      expect(dates(superintendent(key), 2026), key).toHaveLength(5);
      expect(dates(superintendent(key), 2024), key).toEqual([]);
    }
    // On the 2024 sample ballot only: Blount, Chambers; a later year needs a ballot or a derived cycle.
    for (const key of [
      'blount-county-superintendent-of-education',
      'chambers-county-superintendent-of-education',
    ]) {
      expect(dates(superintendent(key), 2024), key).toHaveLength(5);
      expect(dates(superintendent(key), 2026), key).toEqual([]);
      expect(dates(superintendent(key), 2028), key).toEqual([]);
    }
    expect(dates(superintendent('blount-county-superintendent-of-education'), 2024)[0]).toEqual([
      '2024-03-05',
      'primary',
      'democratic',
    ]);
    // Bibb, Cullman and the 34 counties of the table: 36 elected superintendents.
    expect(SUPERINTENDENT_KEYS).toHaveLength(36);
    for (const key of SUPERINTENDENT_KEYS) {
      expect(
        CITED_YEARS.has(key) || CITED_CYCLES.has(key),
        `${key} has a cited year or cycle`,
      ).toBe(true);
    }
    const chambers = CITED_YEARS.get('chambers-county-superintendent-of-education')?.get(2024);
    expect(chambers?.sourceUrl).toBe(
      'https://www.sos.alabama.gov/sites/default/files/sample-ballots/2024/gen/Chambers-Sample.pdf',
    );
    expect(chambers?.quote).toBe('FOR SUPERINTENDENT, CHAMBERS COUNTY, BOARD OF EDUCATION');
  });

  it('qualifying is with the party', () => {
    const [party] = tracks(office(CULLMAN_BOARD_2), {
      date: '2026-05-19',
      kind: 'primary',
      party: 'republican',
    });
    expect(party?.track).toBe('party_primary');
    expect(party?.closesOn.value).toBe('2026-01-23');
    expect(weekdayOf('2026-01-23')).toBe(FRIDAY);
    expect(party?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(party?.whereToFile?.value).toBe('The county party chairman');
    expect(party?.closesOn.citation.citation).toContain('§ 17-13-5(a)');
    const [state] = tracks(office(stateBoard(8)), {
      date: '2026-05-19',
      kind: 'primary',
      party: 'democratic',
    });
    expect(state?.whereToFile?.value).toBe('The state party chairman');
    // The independent petition: its own deadline, the day of the primary.
    const [independent] = tracks(office(CULLMAN_BOARD_2), {
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(independent?.track).toBe('independent');
    expect(independent?.closesOn.value).toBe('2026-05-19');
    expect(weekdayOf('2026-05-19')).toBe(TUESDAY);
    expect(independent?.whereToFile?.value).toBe('The judge of probate of the county');
    expect(independent?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 3,
      base: 'last_governor',
    });
    const [stateIndependent] = tracks(office(stateBoard(8)), {
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(stateIndependent?.whereToFile?.value).toBe('The Secretary of State');
  });

  it('the qualifying fee is the party’s', () => {
    // No section read sets the party qualifying fee: null. An independent pays none.
    const [party] = tracks(office(BIBB_SUPERINTENDENT), {
      date: '2026-05-19',
      kind: 'primary',
      party: 'republican',
    });
    expect(party?.fee).toBeNull();
    const [independent] = tracks(office(BIBB_SUPERINTENDENT), {
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(independent?.fee?.value).toEqual({ kind: 'none' });
    expect(independent?.fee?.citation.quote).toBe('No qualifying fee is required.');
  });

  it('no closing hour without a source', () => {
    for (const fixture of AL_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const o = office(fixtureCase.office, fixtureCase.id);
        for (const track of tracks(o, fixtureCase.contest)) {
          expect(track.closesTime?.value, fixtureCase.id).toBe('17:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('5 PM');
        }
      }
    }
  });

  it('certification is the county canvass, or not known', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const county = rules.certificationDate({ office: office(CULLMAN_BOARD_2), contest: general });
    expect(county?.value).toBe('2026-11-13');
    expect(weekdayOf('2026-11-13')).toBe(FRIDAY);
    expect(rules.certificationDate({ office: office(stateBoard(8)), contest: general })).toBeNull();
    expect(
      rules.certificationDate({
        office: office(CULLMAN_BOARD_2),
        contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(alSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'school-superintendent',
      'state-education-board',
    ]);
    for (const type of alSchoolsPart.runPlanOfficeTypes) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(type, track, '2026-01-15');
        expect(template, `${type} ${track}`).not.toBeNull();
        if (template === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(template, 'AL');
        }).not.toThrow();
        expect(template.steps.map((step) => [step.id, step.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', track === 'independent' ? 'closes_on' : 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
    }
    expect(
      rules
        .runPlan('school-board', 'independent', '2026-01-15')
        ?.steps.find((step) => step.id === 'collect_signatures')?.note?.ruleCitation,
    ).toContain('§ 17-9-3(a)(3)');
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('university-regent', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2021-06-01')).toBeNull();
  });

  it('a year before the first published calendar throws', () => {
    expect(() => rules.contests({ office: office(CULLMAN_BOARD_2), year: 2020 })).toThrow(
      RangeError,
    );
  });
});
