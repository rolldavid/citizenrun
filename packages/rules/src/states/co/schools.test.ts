// Colorado's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from C.R.S. 1-1-106, 1-4-101, 1-4-102,
// 1-4-201, 1-4-801, 1-4-802, 1-4-803, 1-4-1102, 22-2-105, 22-31-104, 22-31-107, 22-31-131 and
// 23-20-102.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CO_SCHOOLS_DECLARED_RULES,
  CO_SCHOOLS_FIXTURES,
} from '../../__fixtures__/co/schools/index.ts';
import {
  COLLEGE_BOARD,
  REGENT_DISTRICT_1,
  REGENT_DISTRICT_2,
  SCHOOL_BOARD,
} from '../../__fixtures__/co/schools/offices.ts';
import { FRIDAY, SATURDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
  CO_SCHOOL_BOARD,
  CO_SCHOOL_DIRECTOR,
  CO_SCHOOL_DIRECTOR_SEAT,
  CO_SCHOOL_STATEWIDE_BOARD,
  STATEWIDE_SEAT_CYCLES,
  coSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('CO', coSchoolsPart);

const suite: StateSuiteInput = {
  state: 'CO',
  rules,
  fixtures: CO_SCHOOLS_FIXTURES,
  declaredRules: CO_SCHOOLS_DECLARED_RULES,
  officialHosts: ['www.coloradosos.gov', 'olls.info'],
  partisanOfficeTypes: ['university-regent'],
  partyPrimaryExempt: false,
};

type FixtureOffice = StateSuiteInput['fixtures'][number]['cases'][number]['office'];

function office(o: FixtureOffice, extra: Partial<OfficeRef> = {}): OfficeRef {
  return { ...fixtureOffice('CO', o, 'hand'), ...extra };
}

function tracksFor(o: FixtureOffice, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office: office(o), contest });
}

function contestDays(o: OfficeRef, year: number) {
  return rules.contests({ office: o, year }).map((c) => [c.date, c.kind, c.party]);
}

const DENVER_SEAT: FixtureOffice = {
  ...SCHOOL_BOARD,
  templateKey: 'denver-board-director-districts',
  schedule: CO_SCHOOL_DIRECTOR_SEAT,
};

describe('CO school and education rules', () => {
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
  });

  it('ids carry the family prefix', () => {
    // That each is named by an entry of the fragment is checked where the fragment is read
    // (co.schools.test.ts validates the fragment against this part).
    for (const id of [...coSchoolsPart.schedules, ...coSchoolsPart.trackSets]) {
      expect(id.startsWith('co_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const contests = [
      ...CO_SCHOOLS_FIXTURES.flatMap((f) =>
        f.cases.map((c) => ({ office: c.office, contest: c.contest })),
      ),
      { office: COLLEGE_BOARD, contest: { date: '2027-11-02', kind: 'general', party: null } },
      { office: REGENT_DISTRICT_1, contest: { date: '2028-11-07', kind: 'general', party: null } },
    ] as const;
    for (const { office: o, contest } of contests) {
      const kinds = tracksFor(o, contest).map((t) => t.track);
      expect(new Set(kinds).size, `${o.templateKey} ${contest.date}`).toBe(kinds.length);
    }
  });

  it('school directors in November of odd years', () => {
    // C.R.S. 22-31-104(1): the first Tuesday in November of each odd-numbered year.
    expect(contestDays(office(SCHOOL_BOARD), 2025)).toEqual([['2025-11-04', 'general', null]]);
    expect(contestDays(office(SCHOOL_BOARD), 2026)).toEqual([]);
    // 2033: 1 November is a Tuesday, so the school election is that day, not the 8th.
    expect(contestDays(office(SCHOOL_BOARD), 2033)).toEqual([['2033-11-01', 'general', null]]);
    expect(weekdayOf('2033-11-01')).toBe(TUESDAY);
    // A trustee is elected at the same regular biennial school election (C.R.S. 23-71-110(5)).
    const trustee = rules.contests({ office: office(COLLEGE_BOARD), year: 2027 });
    expect(trustee.map((c) => [c.date, c.dateCitation.citation])).toEqual([
      ['2027-11-02', 'C.R.S. 23-71-110(5)'],
    ]);
  });

  it('a director district seat is elected only on its derived cycle', () => {
    // No cited text gives a Denver director district's years: none without a derived cycle (D-923).
    expect(contestDays(office(DENVER_SEAT), 2027)).toEqual([]);
    const cycle = {
      first: 2023,
      every: 4,
      citation: {
        citation: 'certified result',
        sourceUrl: 'https://www.coloradosos.gov/',
        quote: 'fixture cycle',
        validFrom: '2023-11-07',
        validTo: null,
      },
    };
    const seat = office(DENVER_SEAT, { derivedCycle: cycle });
    expect(contestDays(seat, 2025)).toEqual([]);
    expect(contestDays(seat, 2027)).toEqual([['2027-11-02', 'general', null]]);
    expect(rules.contests({ office: seat, year: 2027 })[0]?.dateCitation.citation).toBe(
      'C.R.S. 22-31-131(1)',
    );
  });

  it('the petition and the write-in affidavit', () => {
    const election: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    const [petition, writeIn] = tracksFor(SCHOOL_BOARD, election);
    expect(petition?.track).toBe('nonpartisan');
    expect(petition?.petitionOpens?.value).toBe('2027-08-04');
    expect(petition?.closesOn.value).toBe('2027-08-27');
    expect(petition?.whereToFile?.citation.citation).toBe('C.R.S. 22-31-107(2)');
    expect(petition?.signatures?.value).toEqual({ kind: 'range', min: 25, max: 50 });
    expect(petition?.signatures?.citation.citation).toBe('C.R.S. 1-4-803(1)(a)');
    expect(writeIn?.track).toBe('write_in');
    expect(writeIn?.closesOn.value).toBe('2027-08-30');
    expect(writeIn?.whereToFile).toMatchObject({
      value: 'the school district’s designated election official',
      citation: { citation: 'C.R.S. 1-4-1101(1)' },
    });
    expect(writeIn?.closesTime).toBeNull();
    expect(writeIn?.petitionOpens).toBeNull();
    // A trustee files the same petition (C.R.S. 23-71-110(5)); the section names no officer to
    // file with.
    const [trustee] = tracksFor(COLLEGE_BOARD, election);
    expect([trustee?.closesOn.value, trustee?.whereToFile]).toEqual(['2027-08-27', null]);
    // 2025: the 64th day before 4 November is Labor Day; C.R.S. 1-1-106(5) shortens it.
    const moved = tracksFor(SCHOOL_BOARD, { date: '2025-11-04', kind: 'general', party: null })[1];
    expect([moved?.closesOn.value, moved?.closesOn.citation.citation]).toEqual([
      '2025-08-29',
      'C.R.S. 1-1-106(5)',
    ]);
    expect(weekdayOf('2025-08-29')).toBe(FRIDAY);
  });

  it('withholds the school write-in recipient on other offices, dates and cycles', () => {
    const contest: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    for (const other of [
      office(COLLEGE_BOARD),
      office(DENVER_SEAT),
      office(SCHOOL_BOARD, { schedule: CO_SCHOOL_DIRECTOR_SEAT }),
      office(SCHOOL_BOARD, { partisan: null }),
      office(SCHOOL_BOARD, { jurisdictionKind: 'city' }),
      office(SCHOOL_BOARD, { templateKey: 'unverified' }),
    ]) {
      expect(rules.filingTracks({ office: other, contest })[1]?.whereToFile).toBeNull();
    }
    for (const date of ['2025-11-04', '2027-11-09', '2028-11-07']) {
      expect(tracksFor(SCHOOL_BOARD, { ...contest, date })[1]?.whereToFile).toBeNull();
    }
    expect(tracksFor(SCHOOL_BOARD, { ...contest, party: 'republican' })[1]?.whereToFile).toBeNull();
    expect(tracksFor(SCHOOL_BOARD, { ...contest, kind: 'primary' })).toEqual([]);
  });

  it('keeps enrollment criteria and affidavit instructions on their own plans', () => {
    const notes = (type: string, track: 'nonpartisan' | 'write_in') =>
      rules.runPlan(type, track, '2027-01-01')?.steps.flatMap((s) => (s.note ? [s.note] : []));
    const petition = notes('school-board', 'nonpartisan');
    expect(petition?.map((n) => n.ruleCitation)).toEqual([
      'C.R.S. 1-4-803(1)(a)',
      'C.R.S. 22-31-107(2)',
    ]);
    expect(petition?.[0]?.quote).toContain('at least twenty-five eligible electors');
    expect(petition?.[0]?.quote).toContain('at least fifty eligible electors');
    expect(notes('school-board', 'write_in')?.map((n) => n.ruleCitation)).toEqual([
      'C.R.S. 1-4-1101(1)',
      'C.R.S. 1-4-1102(2)',
    ]);
    expect(notes('community-college-board', 'write_in')).toEqual([]);
  });

  it('each Regent seat keeps its six-year cycle', () => {
    // C.R.S. 23-20-102(2): the 2002 group (second, sixth, seventh), 2022 (first, fourth, eighth)
    // and 1976 (third, fifth, at large).
    const years = (key: string) =>
      [2022, 2024, 2026, 2028, 2030, 2032, 2034].filter(
        (y) =>
          rules.contests({ office: office({ ...REGENT_DISTRICT_2, templateKey: key }), year: y })
            .length > 0,
      );
    expect(years('cu-regent-district-2')).toEqual([2026, 2032]);
    expect(years('cu-regent-district-1')).toEqual([2022, 2028, 2034]);
    expect(years('cu-regent-at-large')).toEqual([2024, 2030]);
    // The State Board of Education: 2026 group (first, third, seventh); 2024 (second, fourth,
    // eighth); 2028 (fifth, sixth, at large), per C.R.S. 22-2-105(1) and (3).
    expect(years('state-board-of-education-district-7')).toEqual([2026, 2032]);
    expect(years('state-board-of-education-district-8')).toEqual([2024, 2030]);
    expect(years('state-board-of-education-at-large')).toEqual([2022, 2028, 2034]);
    expect(STATEWIDE_SEAT_CYCLES.size).toBe(18);
    expect(contestDays(office(REGENT_DISTRICT_2), 2026)).toEqual([
      ['2026-06-30', 'primary', 'democratic'],
      ['2026-06-30', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
  });

  it('the major-party petition route', () => {
    const primary: ContestRef = { date: '2026-06-30', kind: 'primary', party: 'republican' };
    const party = tracksFor(REGENT_DISTRICT_2, primary).filter((t) => t.track === 'party_primary');
    expect(party).toHaveLength(1);
    expect([
      party[0]?.petitionOpens?.value,
      party[0]?.petitionDue?.value,
      party[0]?.closesOn.value,
    ]).toEqual(['2026-01-02', '2026-03-18', '2026-03-18']);
    // 2038: the 75th day after Monday 4 January is Saturday 20 March; extended to Monday 22 March.
    expect(weekdayOf('2038-03-20')).toBe(SATURDAY);
    const in2038 = tracksFor(REGENT_DISTRICT_2, {
      date: '2038-06-29',
      kind: 'primary',
      party: 'democratic',
    })[0];
    expect([in2038?.closesOn.value, in2038?.closesOn.citation.citation]).toEqual([
      '2038-03-22',
      'C.R.S. 1-1-106(4)',
    ]);
    // No text read covers the petition dates before 7 August 2024 (D-330).
    expect(
      tracksFor(REGENT_DISTRICT_2, {
        date: '2024-06-25',
        kind: 'primary',
        party: 'democratic',
      }).map((t) => t.track),
    ).not.toContain('party_primary');
  });

  it('run plans pass the shared check', () => {
    expect(coSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'community-college-board',
      'state-education-board',
      'university-regent',
    ]);
    for (const type of coSchoolsPart.runPlanOfficeTypes) {
      for (const track of [
        'party_primary',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ] as const) {
        const t = rules.runPlan(type, track, '2026-07-01');
        expect(t, `${type} ${String(track)}`).not.toBeNull();
        if (t !== null) {
          assertRunPlanTemplate(t, 'CO');
        }
      }
    }
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-01-02')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2026-07-01')).toBeNull();
  });

  it('run plan for a major-party filer', () => {
    const t = rules.runPlan('university-regent', 'party_primary', '2026-07-01');
    expect(t?.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    const collect = t?.steps.find((s) => s.id === 'collect_signatures');
    expect(collect?.note?.ruleCitation).toBe('C.R.S. 1-4-102');
    expect(collect?.note?.quote).toContain(
      'either by certificate of designation by assembly or by petition',
    );
  });

  it('run plan for an unaffiliated filer and a school director', () => {
    const unaffiliated = rules.runPlan('university-regent', 'independent', '2026-07-01');
    expect(unaffiliated?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'C.R.S. 1-4-802(1)(d)(I)',
    );
    const director = rules.runPlan('school-board', 'nonpartisan', '2026-07-01');
    expect(director?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'C.R.S. 22-31-107(2)',
    );
  });

  it('the schedules and track sets', () => {
    expect(coSchoolsPart.schedules).toEqual([
      CO_SCHOOL_BOARD,
      CO_SCHOOL_DIRECTOR_SEAT,
      CO_SCHOOL_STATEWIDE_BOARD,
    ]);
    expect(coSchoolsPart.trackSets).toEqual([CO_SCHOOL_DIRECTOR, CO_SCHOOL_STATEWIDE_BOARD]);
  });
});
