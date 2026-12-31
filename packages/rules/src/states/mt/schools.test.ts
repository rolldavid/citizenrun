// Montana's school and education part alone (D-950): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from MCA 20-20-105, 20-3-305,
// 13-1-104, 13-1-107, 13-10-201, 13-10-211 and 13-10-501 to 13-10-503 and from the published
// school election calendars and county election notices of 2024 to 2027.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MT_SCHOOLS_FIXTURES } from '../../__fixtures__/mt/schools/index.ts';
import { COUNTY_SUPERINTENDENT, TRUSTEE } from '../../__fixtures__/mt/schools/offices.ts';
import {
  MONDAY,
  SUNDAY,
  daysBefore,
  federalHolidays,
  isBusinessDay,
  weekdayOf,
} from '../../dates.ts';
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
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, IsoDate, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MT_SCHOOL_PARTISAN,
  MT_SCHOOL_TRUSTEE,
  mtSchoolsPart,
  regularSchoolElectionDay,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('MT', mtSchoolsPart);

/** 13-10-201(7) as 2025 HB 207 left it: the declaration window the part serves from 2026. */
const DECLARATION_WINDOW = {
  citation: 'MCA 13-10-201(7)',
  sourceUrl:
    'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0020/section_0010/0130-0100-0020-0010.html',
  quote:
    "Except as provided in 13-10-211, a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
  validFrom: '2026-01-01',
  validTo: null,
} as const;

const PETITION_STATUTE = {
  citation: 'MCA 13-10-503(2)',
  sourceUrl:
    'https://mca.legmt.gov/bills/mca/title_0130/chapter_0100/part_0050/section_0030/0130-0100-0050-0030.html',
  quote:
    'each petition for nomination must be filed before the scheduled primary election or the filing deadline for the special or general election if a primary election is not scheduled.',
  validFrom: '2026-01-01',
  validTo: null,
} as const;

/** One declaration per (track set, track) pair the fixtures exercise (PIPE-rules-fixtures rule 5). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mt.mt_school_trustee.nonpartisan',
    trackSet: MT_SCHOOL_TRUSTEE,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The window opens 145 days (a Thursday from 7 to 13 December) before a Tuesday election held from 2 to 8 May, and closes 40 days before it (a Thursday from 23 to 29 March) until 2025 HB 406 and 85 days before it (a Monday from 6 to 12 February) after; no holiday of 1-1-216 or of the federal list falls on those days.',
    },
  },
  {
    id: 'mt.mt_school_trustee.write_in',
    trackSet: MT_SCHOOL_TRUSTEE,
    track: 'write_in',
    // 65 days before Tuesday 5 May 2026 is Sunday 1 March; the Cascade County notice gives Monday
    // 2 March (1-1-307).
    rolled: {
      caseId: 'mt-2026-school-trustee-filing',
      field: 'closesOn',
      unrolled: '2026-03-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'mt.mt_school_partisan.party_primary',
    trackSet: MT_SCHOOL_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The declaration opens 105 days (a Tuesday from 16 to 22 February) and closes 90 days (a Wednesday from 3 to 9 March) before a primary held from 2 to 8 June; Presidents Day is a Monday and no other holiday of 1-1-216 or of the federal list falls on those days.',
    },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: DECLARATION_WINDOW,
      fields: ['closesOn'],
      reason:
        'The 105-to-90-day window of 13-10-201(7) as 2025 HB 207 left it first applies to the 2026 primary; 2026 is its only published year.',
    },
  },
  {
    // The petitions' week-before day is the last Monday in May, Memorial Day (1-1-216), so
    // 1-1-307 always moves it to the Tuesday; the 2026 calendar marks the move.
    id: 'mt.mt_school_partisan.independent',
    trackSet: MT_SCHOOL_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'mt-2026-general-county-superintendent-independent',
      field: 'petitionDue',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
    years: {
      newRegime: true,
      since: '2026-01-01',
      statute: PETITION_STATUTE,
      fields: ['closesOn'],
      reason:
        'The part serves the county superintendent from the 2026 cycle (13-10-503 as 2025 HB 207 left it); the 2026 general is its only published year.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MT',
  rules,
  fixtures: MT_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: [
    'mca.legmt.gov',
    'archive.legmt.gov',
    'opi.mt.gov',
    'opifiles.mt.gov',
    'sgcountymt.gov',
    'cascadecountymt.gov',
    'beaverheadcountymt.gov',
    'yellowstonecountymt.gov',
  ],
  // School elections are nonpartisan; the county superintendent of schools is partisan.
  partisanOfficeTypes: ['school-superintendent'],
  partyPrimaryExempt: false,
};

const trustee = fixtureOffice('MT', TRUSTEE, 'hand');
const superintendent = fixtureOffice('MT', COUNTY_SUPERINTENDENT, 'hand');

function general(date: IsoDate): ContestRef {
  return { date, kind: 'general', party: null };
}

function trusteeTracks(date: IsoDate): readonly TrackOut[] {
  return rules.filingTracks({ office: trustee, contest: general(date) });
}

describe('MT school and education rules', () => {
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
    expect(mtSchoolsPart.schedules).toEqual([MT_SCHOOL_TRUSTEE, MT_SCHOOL_PARTISAN]);
    expect(mtSchoolsPart.trackSets).toEqual([MT_SCHOOL_TRUSTEE, MT_SCHOOL_PARTISAN]);
    for (const id of [...mtSchoolsPart.schedules, ...mtSchoolsPart.trackSets]) {
      expect(id.startsWith('mt_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of MT_SCHOOLS_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('MT', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules.filingTracks({ office, contest: out }).map((t) => t.track);
          expect(new Set(kinds).size, `${contest.id} ${out.date}`).toBe(kinds.length);
        }
      }
    }
  });

  it('the May school election', () => {
    // The first Tuesday after the first Monday in May: 6 May 2025 and 5 May 2026.
    for (const [year, date] of [
      [2025, '2025-05-06'],
      [2026, '2026-05-05'],
    ] as const) {
      const contests = rules.contests({ office: trustee, year });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([[date, 'general', null]]);
      expect(contests[0]?.dateCitation.citation).toBe('MCA 20-20-105(1)');
      expect(trusteeTracks(date).map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    }
  });

  it('the declaration of intent under the text before and after 2025 HB 406', () => {
    // 2025: 145 days before 6 May is Thursday 12 December 2024; 40 days before is Thursday 27
    // March; the ballot was certified by Friday 4 April (30 days before is Sunday 6 April), so the
    // write-in and withdrawal deadline is Thursday 3 April.
    const [before, beforeWriteIn] = trusteeTracks('2025-05-06');
    expect([
      before?.opensOn?.value,
      before?.closesOn.value,
      before?.withdrawalDeadline?.value,
    ]).toEqual(['2024-12-12', '2025-03-27', '2025-04-03']);
    expect([beforeWriteIn?.closesOn.value, beforeWriteIn?.closesTime?.value]).toEqual([
      '2025-04-03',
      '17:00',
    ]);
    expect(before?.fee?.value).toEqual({ kind: 'none' });
    expect(before?.fee?.citation.citation).toBe('MCA 20-3-311; MCA 13-10-202(6)');
    // 2026: 145 days before 5 May is Thursday 11 December 2025; 85 days before is Monday 9 February.
    const [after] = trusteeTracks('2026-05-05');
    expect([
      after?.opensOn?.value,
      after?.closesOn.value,
      after?.withdrawalDeadline?.value,
    ]).toEqual(['2025-12-11', '2026-02-09', '2026-02-09']);
    expect(after?.closesOn.citation.citation).toBe('MCA 20-3-305(2)(a)');
    expect(after?.whereToFile?.value).toBe('the clerk of the district');
    expect(after?.fee?.value).toEqual({ kind: 'none' });
    expect(after?.signatures?.value).toEqual({ kind: 'none' });
    expect(after?.closesTime).toBeNull();
  });

  it('2027 May 4 trustee regression: 85-day withdrawal is 2027-02-08 and 65-day rolled write-in is 2027-03-01', () => {
    const election2027 = regularSchoolElectionDay(2027);
    expect(election2027).toBe('2027-05-04');
    const [regular, writeIn] = trusteeTracks(election2027);
    expect(regular?.track).toBe('nonpartisan');
    expect(regular?.opensOn?.value).toBe('2026-12-10');
    expect(regular?.closesOn.value).toBe('2027-02-08');
    expect(regular?.withdrawalDeadline?.value).toBe('2027-02-08');
    expect(regular?.withdrawalDeadline?.citation.citation).toBe('MCA 20-3-305(3)(b)');
    expect(writeIn?.track).toBe('write_in');
    expect(writeIn?.closesOn.value).toBe('2027-03-01');
    expect(writeIn?.closesTime?.value).toBe('17:00');
  });

  it('the write-in day is always a Sunday, filed on the Monday after', () => {
    for (let year = 2026; year <= 2060; year++) {
      const election = regularSchoolElectionDay(year);
      const unrolled = daysBefore(election, 65);
      expect(weekdayOf(unrolled), String(year)).toBe(SUNDAY);
      const writeIn = trusteeTracks(election).find((t) => t.track === 'write_in');
      expect(writeIn?.closesOn.value, String(year)).toBe(daysBefore(election, 64));
      expect(weekdayOf(writeIn?.closesOn.value ?? ''), String(year)).toBe(MONDAY);
      expect(
        isBusinessDay(writeIn?.closesOn.value ?? '', {
          state: 'MT',
          year,
          holidays: federalHolidays(year),
        }),
      ).toBe(true);
    }
  });

  it('only the regular school election day has filing tracks', () => {
    expect(trusteeTracks('2026-06-02')).toEqual([]);
    expect(
      rules.filingTracks({
        office: trustee,
        contest: { date: '2026-05-05', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(rules.contests({ office: trustee, year: 2023 })).toEqual([]);
  });

  it('the county superintendent runs at the even-year primaries and general', () => {
    const contests = rules.contests({ office: superintendent, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'libertarian'],
      ['2026-06-02', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(rules.contests({ office: superintendent, year: 2027 })).toEqual([]);
    // The part serves 13-10-201 as 2025 HB 207 left it, from 2026.
    expect(rules.contests({ office: superintendent, year: 2024 })).toEqual([]);
  });

  it('the county superintendent files for the primary, by petition or as a write-in', () => {
    const primary: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
    const [party, primaryWriteIn] = rules.filingTracks({
      office: superintendent,
      contest: primary,
    });
    expect(party?.track).toBe('party_primary');
    expect(party?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 0.5 });
    expect(party?.signatures?.value).toEqual({ kind: 'none' });
    expect(party?.alternatives[0]?.kind).toBe('petition_in_lieu_of_fee');
    expect(party?.withdrawalDeadline?.value).toBe('2026-03-04');
    expect(party?.whereToFile?.value).toBe('the county election administrator');
    // 13-10-211(1): 90 days before the primary, Wednesday 4 March, 5 p.m.
    expect([
      primaryWriteIn?.track,
      primaryWriteIn?.closesOn.value,
      primaryWriteIn?.closesTime?.value,
    ]).toEqual(['write_in', '2026-03-04', '17:00']);
    expect(primaryWriteIn?.signatures?.value).toEqual({ kind: 'none' });
    const [independent, generalWriteIn] = rules.filingTracks({
      office: superintendent,
      contest: general('2026-11-03'),
    });
    // The declaration of intent and the petition filed before the primary (13-10-503(2)): by
    // Monday 1 June; the signatures a week earlier, Monday 25 May, Memorial Day, so Tuesday 26 May
    // (1-1-307), as the Secretary of State's 2026 calendar publishes them; signed by 4% of the last
    // winner's vote (13-10-502(2)(b)).
    expect([
      independent?.track,
      independent?.opensOn,
      independent?.closesOn.value,
      independent?.petitionDue?.value,
    ]).toEqual(['independent', null, '2026-06-01', '2026-05-26']);
    expect(independent?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 4,
      base: 'last_same_office',
    });
    // 90 days before Tuesday 3 November 2026 is Wednesday 5 August.
    expect([generalWriteIn?.track, generalWriteIn?.closesOn.value]).toEqual([
      'write_in',
      '2026-08-05',
    ]);
  });

  it('a community college trustee files with the county election administrator', () => {
    // 20-15-221(4): in the period of 20-3-305(2), with the county election administrator.
    const college = {
      ...trustee,
      templateKey: 'community-college-trustees',
      officeTypeId: 'community-college-board',
    };
    const [declaration, writeIn] = rules.filingTracks({
      office: college,
      contest: general('2026-05-05'),
    });
    expect([
      declaration?.track,
      declaration?.opensOn?.value,
      declaration?.closesOn.value,
      declaration?.whereToFile?.value,
      declaration?.whereToFile?.citation.citation,
    ]).toEqual([
      'nonpartisan',
      '2025-12-11',
      '2026-02-09',
      'the county election administrator',
      'MCA 20-15-221(4)',
    ]);
    expect([writeIn?.track, writeIn?.closesOn.value, writeIn?.whereToFile]).toEqual([
      'write_in',
      '2026-03-02',
      null,
    ]);
  });

  it('school trustee elections finalize within 25 days under MCA 20-3-321(1) and 20-20-415', () => {
    const cert = rules.certificationDate({ office: trustee, contest: general('2026-05-05') });
    expect(cert?.value).toBe('2026-05-30');
    expect(cert?.citation.citation).toContain('20-20-415');
  });

  it('run plans pass the shared check', () => {
    expect(mtSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'school-superintendent']);
    const cases = [
      ['school-board', 'nonpartisan', '2026-01-01'],
      ['school-superintendent', 'party_primary', '2026-02-17'],
      ['school-superintendent', 'independent', '2026-02-17'],
    ] as const;
    for (const [type, track, on] of cases) {
      const template = rules.runPlan(type, track, on);
      expect(template, `${type} ${track}`).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'MT');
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
    expect(
      rules.runPlan('school-board', 'nonpartisan', '2026-01-01')?.steps[3]?.note?.ruleCitation,
    ).toBe('MCA 20-3-305(2)(a)');
    expect(rules.runPlan('school-board', 'write_in', '2026-01-01')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2025-06-01')).toBeNull();
    expect(rules.runPlan('school-superintendent', 'party_primary', '2025-06-01')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2026-02-17')).toBeNull();
  });

  it('an id the part does not own throws', () => {
    const holidays = (year: number) => rules.holidays(year);
    expect(() =>
      mtSchoolsPart.contests(
        { office: { ...trustee, schedule: 'mt_other' }, year: 2026 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      mtSchoolsPart.filingTracks(
        { office: { ...trustee, trackSet: 'mt_other' }, contest: general('2026-05-05') },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's MT date, 2027-12-09 (basis computed_from_statute), is the opening of
    // the 2028 window that 20-3-305 gives: never a fixture (D-380).
    const window2028 = trusteeTracks(regularSchoolElectionDay(2028))[0]?.opensOn?.value;
    expect(window2028).toBe('2027-12-09');
    for (const fixture of MT_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes('2027-12-09'), fixture.source.url).toBe(false);
      expect(/2028-/.test(text), fixture.source.url).toBe(false);
    }
  });
});
