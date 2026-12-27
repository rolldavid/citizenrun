// Arizona's school and education part alone (D-950): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from A.R.S. 1-243, 15-424, 15-1442,
// 16-201, 16-211, 16-311, 16-312 and 16-341, Laws 2024, ch. 1, Laws 2025, ch. 18 and Laws 2026,
// ch. 1, and from the published calendars of 2022 to 2026.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AZ_SCHOOLS_DECLARED_RULES,
  AZ_SCHOOLS_FIXTURES,
} from '../../__fixtures__/az/schools/index.ts';
import {
  COUNTY_SUPERINTENDENT,
  SCHOOL_BOARD,
  STATE_SUPERINTENDENT,
} from '../../__fixtures__/az/schools/offices.ts';
import { MONDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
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
import type { ContestRef, IsoDate, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AZ_SCHOOL_BOARD,
  AZ_SCHOOL_COLLEGE,
  AZ_SCHOOL_PARTISAN,
  AZ_SCHOOL_PRIMARY_PARTIES,
  azSchoolsPart,
  primaryOf,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('AZ', azSchoolsPart);

const suite: StateSuiteInput = {
  state: 'AZ',
  rules,
  fixtures: AZ_SCHOOLS_FIXTURES,
  declaredRules: AZ_SCHOOLS_DECLARED_RULES,
  officialHosts: ['azleg.gov', 'schoolsup.org', 'greenlee.az.gov'],
  // Board members are nonpartisan; the two superintendents are partisan.
  partisanOfficeTypes: ['state-education-board', 'school-superintendent'],
  partyPrimaryExempt: false,
};

const board = fixtureOffice('AZ', SCHOOL_BOARD, 'hand');
const state = fixtureOffice('AZ', STATE_SUPERINTENDENT, 'hand');
const county = fixtureOffice('AZ', COUNTY_SUPERINTENDENT, 'hand');
const college: OfficeRef = {
  ...board,
  templateKey: 'college-precinct-board',
  officeTypeId: 'community-college-board',
  schedule: AZ_SCHOOL_COLLEGE,
  termYears: 6,
};

function general(date: IsoDate): ContestRef {
  return { date, kind: 'general', party: null };
}

function primary(date: IsoDate, party: string): ContestRef {
  return { date, kind: 'primary', party };
}

function byTrack(tracks: readonly TrackOut[]): Readonly<Record<string, TrackOut>> {
  return Object.fromEntries(tracks.map((t) => [t.track, t]));
}

describe('AZ school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(azSchoolsPart.schedules).toEqual([
      AZ_SCHOOL_BOARD,
      AZ_SCHOOL_COLLEGE,
      AZ_SCHOOL_PARTISAN,
    ]);
    expect(azSchoolsPart.trackSets).toEqual([AZ_SCHOOL_BOARD, AZ_SCHOOL_PARTISAN]);
    for (const id of [...azSchoolsPart.schedules, ...azSchoolsPart.trackSets]) {
      expect(id.startsWith('az_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of AZ_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('AZ', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
      for (const contest of fixture.contests) {
        const office = fixtureOffice('AZ', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules.filingTracks({ office, contest: out }).map((t) => t.track);
          expect(new Set(kinds).size, `${contest.id} ${out.date}`).toBe(kinds.length);
        }
      }
    }
  });

  it('boards are elected at the even-year November general', () => {
    // 15-424(A), 15-1442(B): the general election, the first Tuesday after the first Monday in
    // November of even years (16-211).
    expect(rules.contests({ office: board, year: 2026 }).map((c) => [c.date, c.kind])).toEqual([
      ['2026-11-03', 'general'],
    ]);
    expect(rules.contests({ office: board, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: college, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    expect(rules.contests({ office: college, year: 2028 })[0]?.dateCitation.citation).toBe(
      'A.R.S. § 15-1442(B)',
    );
    // The part serves the elections from 2022.
    expect(rules.contests({ office: board, year: 2020 })).toEqual([]);
  });

  it('school board nomination papers', () => {
    // 2026: the 150th day before Tuesday 3 November is Saturday 6 June, the 120th Monday 6 July,
    // the 106th Monday 20 July (16-311(B), 16-312(B)(2)); the timetable prints the same.
    const tracks = byTrack(rules.filingTracks({ office: board, contest: general('2026-11-03') }));
    const paper = tracks['nonpartisan'];
    expect([
      paper?.opensOn?.value,
      paper?.closesOn.value,
      paper?.closesTime?.value,
      paper?.petitionDue?.value,
    ]).toEqual(['2026-06-06', '2026-07-06', '17:00', '2026-07-06']);
    expect(paper?.closesOn.citation.citation).toBe('A.R.S. § 16-311(B)');
    expect(paper?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 0.5 });
    expect(paper?.whereToFile?.value).toBe('the county school superintendent');
    expect(paper?.fee?.value).toEqual({ kind: 'none' });
    expect(paper?.fee?.citation.citation).toBe('Ariz. Const. art. VII, § 14');
    expect([tracks['write_in']?.opensOn?.value, tracks['write_in']?.closesOn.value]).toEqual([
      '2026-06-06',
      '2026-07-20',
    ]);
    // A community college candidate files the same window with the county officer.
    const collegeTracks = byTrack(
      rules.filingTracks({ office: college, contest: general('2026-11-03') }),
    );
    expect(collegeTracks['nonpartisan']?.whereToFile?.value).toBe(
      'the county officer for the community college district',
    );
    expect(collegeTracks['nonpartisan']?.signatures?.value).toEqual({
      kind: 'percent_of_registered',
      percent: 0.25,
    });
    // Only the November general has board tracks.
    expect(rules.filingTracks({ office: board, contest: general('2027-11-02') })).toEqual([]);
    expect(
      rules.filingTracks({ office: board, contest: primary('2026-07-21', 'republican') }),
    ).toEqual([]);
  });

  it('the nomination deadline moves off an observed holiday (1-243(A))', () => {
    // 2032: the 120th day before Tuesday 2 November is Monday 5 July, the observed Independence
    // Day; the paper is due Tuesday 6 July, cited to 1-243(A).
    const paper = byTrack(rules.filingTracks({ office: board, contest: general('2032-11-02') }))[
      'nonpartisan'
    ];
    expect(paper?.closesOn.value).toBe('2032-07-06');
    expect(paper?.closesOn.citation.citation).toBe('A.R.S. § 1-243(A)');
    // 2030: Monday 8 July, a business day, as the statute counts it.
    const paper2030 = byTrack(
      rules.filingTracks({ office: board, contest: general('2030-11-05') }),
    )['nonpartisan'];
    expect(paper2030?.closesOn.value).toBe('2030-07-08');
    expect(weekdayOf(paper2030?.closesOn.value ?? '')).toBe(MONDAY);
  });

  it('one-time primary dates are versions', () => {
    // 2022: the first Tuesday in August (16-201 before Laws 2026, ch. 1); 2024: July 30 (Laws 2024,
    // ch. 1, § 20); 2026: the second to last Tuesday in July (Laws 2026, ch. 1, § 2).
    expect(primaryOf(2022).date).toBe('2022-08-02');
    expect(primaryOf(2022).citation.citation).toContain('before Laws 2026, ch. 1');
    expect(primaryOf(2024).date).toBe('2024-07-30');
    expect(primaryOf(2024).citation.citation).toBe('Laws 2024, ch. 1, § 20 (HB 2785)');
    expect(primaryOf(2026).date).toBe('2026-07-21');
    expect(primaryOf(2026).citation.citation).toBe('A.R.S. § 16-201 (Laws 2026, ch. 1, § 2)');
    // The second to last Tuesday in July: of 4, 11, 18 and 25 July 2028 the 18th; of 2, 9, 16, 23
    // and 30 July 2030 the 23rd.
    expect(primaryOf(2028).date).toBe('2028-07-18');
    expect(primaryOf(2030).date).toBe('2030-07-23');
    const contests = rules.contests({ office: state, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-07-21', 'primary', 'republican'],
      ['2026-07-21', 'primary', 'democratic'],
      ['2026-07-21', 'primary', 'libertarian'],
      ['2026-07-21', 'primary', 'green'],
      ['2026-07-21', 'primary', 'no_labels'],
      ['2026-11-03', 'general', null],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('A.R.S. § 16-201 (Laws 2026, ch. 1, § 2)');
    expect(AZ_SCHOOL_PRIMARY_PARTIES.citation.sourceUrl).toContain('2026-Primary-Canvass');
    // No party list before 2026 was read: the 2024 general only.
    expect(rules.contests({ office: county, year: 2024 }).map((c) => c.kind)).toEqual(['general']);
  });

  it('the window is 150 to 120 days before the primary', () => {
    // 2024: July 30 less 150 days is Saturday 2 March, which opens on Monday 4 March; less 120
    // days is Monday 1 April, the published last day.
    const tracks = byTrack(
      rules.filingTracks({ office: county, contest: primary('2024-07-30', 'democratic') }),
    );
    expect([
      tracks['party_primary']?.opensOn?.value,
      tracks['party_primary']?.closesOn.value,
      tracks['party_primary']?.whereToFile?.value,
    ]).toEqual(['2024-03-04', '2024-04-01', 'the county elections officer']);
    // 2026: July 21 less 150 days is Saturday 21 February, opened Monday 23 February; less 120
    // days is Monday 23 March. A state office files with the secretary of state.
    const state2026 = byTrack(
      rules.filingTracks({ office: state, contest: primary('2026-07-21', 'green') }),
    );
    expect([
      state2026['party_primary']?.opensOn?.value,
      state2026['party_primary']?.closesOn.value,
      state2026['party_primary']?.whereToFile?.value,
    ]).toEqual(['2026-02-23', '2026-03-23', 'the secretary of state']);
    // The independent petition is filed in the same window (16-341(C)).
    const independent = byTrack(
      rules.filingTracks({ office: state, contest: general('2026-11-03') }),
    )['independent'];
    expect([independent?.opensOn?.value, independent?.closesOn.value]).toEqual([
      '2026-02-23',
      '2026-03-23',
    ]);
    // A primary on another day has no tracks.
    expect(
      rules.filingTracks({ office: state, contest: primary('2026-08-04', 'republican') }),
    ).toEqual([]);
  });

  it('the write-in nomination paper', () => {
    // Before Laws 2025, ch. 18: the fortieth day (2024 general: 26 September); after: the sixtieth
    // (2026 general: 4 September).
    const w2024 = byTrack(rules.filingTracks({ office: county, contest: general('2024-11-05') }))[
      'write_in'
    ];
    expect(w2024?.closesOn.value).toBe('2024-09-26');
    expect(w2024?.closesOn.citation.citation).toContain('before Laws 2025, ch. 18');
    const w2026 = byTrack(rules.filingTracks({ office: state, contest: general('2026-11-03') }))[
      'write_in'
    ];
    expect([w2026?.opensOn?.value, w2026?.closesOn.value, w2026?.closesTime?.value]).toEqual([
      '2026-06-08',
      '2026-09-04',
      '17:00',
    ]);
    expect(w2026?.closesOn.citation.citation).toBe('A.R.S. § 16-312(B) (Laws 2025, ch. 18)');
  });

  it('no closing hour without a source', () => {
    for (const contest of [general('2026-11-03'), primary('2026-07-21', 'republican')]) {
      for (const office of [board, state, county, college]) {
        for (const track of rules.filingTracks({ office, contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, `${office.templateKey} ${track.track}`).toMatch(
              /5:00 p\.m\./,
            );
          }
        }
      }
    }
  });

  it('no certification date: the canvass sections give a latest day only', () => {
    expect(rules.certificationDate({ office: board, contest: general('2026-11-03') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(azSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'community-college-board',
      'state-education-board',
      'school-superintendent',
    ]);
    const cases = [
      ['school-board', 'nonpartisan', '2026-06-06'],
      ['community-college-board', 'nonpartisan', '2026-06-06'],
      ['state-education-board', 'party_primary', '2026-02-23'],
      ['state-education-board', 'independent', '2026-02-23'],
      ['school-superintendent', 'party_primary', '2028-02-22'],
      ['school-superintendent', 'independent', '2028-02-22'],
    ] as const;
    for (const [type, track, on] of cases) {
      const template = rules.runPlan(type, track, on);
      expect(template, `${type} ${track}`).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'AZ');
        }).not.toThrow();
        expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
    }
    expect(rules.runPlan('school-board', 'write_in', '2026-06-06')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2021-12-31')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2026-02-23')).toBeNull();
  });

  it('run plan for a school board filer', () => {
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-06-06');
    expect(template).not.toBeNull();
    if (template !== null) {
      assertRunPlanTemplate(template, 'AZ');
      expect(template.steps[2]?.note?.ruleCitation).toBe('A.R.S. § 15-422(A)');
      expect(template.steps[3]?.note?.ruleCitation).toBe('A.R.S. § 16-311(B)');
    }
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('school-superintendent', 'party_primary', '2028-02-22');
    expect(template).not.toBeNull();
    if (template !== null) {
      assertRunPlanTemplate(template, 'AZ');
      expect(template.steps[0]?.note?.ruleCitation).toBe('A.R.S. § 15-301(A)');
      expect(template.steps[1]?.note?.ruleCitation).toBe('A.R.S. § 16-301(A)');
      expect(template.steps[3]?.note?.ruleCitation).toBe('A.R.S. § 16-311(A); A.R.S. § 16-311(G)');
    }
  });

  it('an id the part does not own throws', () => {
    const holidays = (year: number) => rules.holidays(year);
    expect(() =>
      azSchoolsPart.contests({ office: { ...board, schedule: 'az_other' }, year: 2026 }, holidays),
    ).toThrow(RangeError);
    expect(() =>
      azSchoolsPart.filingTracks(
        { office: { ...board, trackSet: 'az_other' }, contest: general('2026-11-03') },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's 2028 window is computed from the statute: never a fixture (D-380).
    for (const fixture of AZ_SCHOOLS_FIXTURES) {
      expect(/2028-/.test(JSON.stringify(fixture)), fixture.source.url).toBe(false);
    }
  });
});
