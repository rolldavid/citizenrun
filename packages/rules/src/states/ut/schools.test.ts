// Utah's school and education part alone (D-951): its fixtures through the shared checker with the
// federal holiday list, and its own cases worked by hand from Utah Code 20A-1-104, 20A-9-201,
// 20A-9-201.5, 20A-9-406, 20A-9-408, 20A-9-502, 20A-9-503, 20A-9-601, 20A-14-103 and 20A-14-203.
// The unaffiliated deadlines of 2024 and 2026 moved over Utah's own Juneteenth holiday: those
// fixtures and their declaration are the state test's.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  UT_SCHOOLS_FIXTURES,
  UT_SCHOOLS_STATE_TEST_DECLARATIONS,
  UT_SCHOOLS_STATE_TEST_FIXTURES,
} from '../../__fixtures__/ut/schools/index.ts';
import {
  LOCAL_BOARD,
  STATE_BOARD_DISTRICT_1,
  STATE_BOARD_DISTRICT_3,
} from '../../__fixtures__/ut/schools/offices.ts';
import { FRIDAY, MONDAY, SATURDAY, weekdayOf } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  UT_SCHOOL_BOARD,
  UT_SCHOOL_NONPARTISAN,
  UT_SCHOOL_STATE_BOARD,
  utSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('UT', utSchoolsPart);

const declaredRules: RuleDeclaration[] = [
  {
    id: 'ut.ut_school_state_board.party_primary',
    trackSet: UT_SCHOOL_STATE_BOARD,
    track: 'party_primary',
    // Utah Code 20A-9-201.5(1) (2026-05-06): the period begins on the first business day in
    // January. New Year's Day 2026 is not one, and the 2026 manual opens it on Friday, January 2.
    rolled: {
      caseId: 'ut-2026-regular-stateBoardDistrict1-democratic',
      field: 'opensOn',
      unrolled: '2026-01-01',
      direction: 'next_business_day',
    },
  },
];

declaredRules.push({
  id: 'ut.ut_school_state_board.write_in',
  trackSet: UT_SCHOOL_STATE_BOARD,
  track: 'write_in',
  // Utah Code 20A-9-601(1)(a) (2025-05-07): the last business day at least 65 days before the
  // general, so the deadline is a business day in every year by its own words.
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'The write-in deadline is the last business day at least 65 calendar days before the regular general election, so it is a business day by definition',
  },
  // The text took effect on 7 May 2025; 2026 is the one published year since (D-888).
  years: {
    newRegime: true,
    since: '2025-05-07',
    statute: {
      citation: 'Utah Code 20A-9-601(1)(a)',
      sourceUrl: 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S601_2025050720250507.html',
      quote:
        'with the appropriate filing officer no later than 5 p.m. on the last business day that is at least 65 calendar days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
      validFrom: '2025-05-07',
      validTo: null,
    },
    fields: ['closesOn'],
    reason:
      'The 65-day write-in rule counted back to a business day took effect in 2025; 2026 is its only published year',
  },
});

const PERIOD_NOW_STATUTE = {
  citation: 'Utah Code 20A-9-201.5(1)',
  sourceUrl: 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S201.5_2026050620260506.html',
  quote:
    'the filing period to file a declaration of candidacy for an elective office that is to be filled at the next regular general election: (a) begins at 8 a.m. on the first business day in January of an even-numbered year; and (b) ends at 5 p.m. on the fifth business day in January of an even-numbered year; and',
  validFrom: '2026-05-06',
  validTo: null,
};

declaredRules.push(
  {
    id: 'ut.ut_school_nonpartisan.nonpartisan',
    trackSet: UT_SCHOOL_NONPARTISAN,
    track: 'nonpartisan',
    // Utah Code 20A-9-201.5(1) (2026-05-06): the first business day in January. New Year's Day 2026
    // is not one, and the 2026 calendar opens the period on Friday, January 2.
    rolled: {
      caseId: 'ut-2026-calendar-localBoard-declaration',
      field: 'opensOn',
      unrolled: '2026-01-01',
      direction: 'next_business_day',
    },
    // The local board track cites the declaration period, the county clerk and the $50 fee of the
    // texts in force from 6 May 2026; 2026 is its one published year (D-888).
    years: {
      newRegime: true,
      since: '2026-05-06',
      statute: PERIOD_NOW_STATUTE,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The declaration period of the first to the fifth business day in January took effect on 6 May 2026; 2026 is its only published year',
    },
  },
  {
    id: 'ut.ut_school_nonpartisan.write_in',
    trackSet: UT_SCHOOL_NONPARTISAN,
    track: 'write_in',
    // Utah Code 20A-9-601(1)(a) (2025-05-07): the last business day at least 65 days before the
    // general, a business day by its own words.
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in deadline is the last business day at least 65 calendar days before the regular general election, so it is a business day by definition',
    },
    years: {
      newRegime: true,
      since: '2025-05-07',
      statute: {
        citation: 'Utah Code 20A-9-601(1)(a)',
        sourceUrl: 'https://le.utah.gov/xcode/Title20A/Chapter9/C20A-9-S601_2025050720250507.html',
        quote:
          'with the appropriate filing officer no later than 5 p.m. on the last business day that is at least 65 calendar days before the date of the regular general election or the municipal general election in which the individual intends to be a write-in candidate.',
        validFrom: '2025-05-07',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'The 65-day write-in rule counted back to a business day took effect in 2025; 2026 is its only published year',
    },
  },
);

const suite: StateSuiteInput = {
  state: 'UT',
  rules,
  fixtures: UT_SCHOOLS_FIXTURES,
  declaredRules,
  officialHosts: ['vote.utah.gov', 'le.utah.gov'],
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

function tracksFor(
  office: StateSuiteInput['fixtures'][number]['cases'][number]['office'],
  contest: ContestRef,
): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('UT', office, 'hand'), contest });
}

function dates(tracks: readonly TrackOut[]) {
  return tracks.map((t) => ({
    track: t.track,
    opensOn: t.opensOn?.value ?? null,
    closesOn: t.closesOn.value,
    closesTime: t.closesTime?.value ?? null,
  }));
}

const PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
const LOCAL_PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: null };

describe('UT school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That each is named by an entry of the fragment is checked where the fragment is read: the
    // expansion test validates the fragment against this part (ut.schools.test.ts).
    for (const id of [...utSchoolsPart.schedules, ...utSchoolsPart.trackSets]) {
      expect(id.startsWith('ut_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    const contests = [
      ...[...UT_SCHOOLS_FIXTURES, ...UT_SCHOOLS_STATE_TEST_FIXTURES].flatMap((f) =>
        f.cases.map((c) => ({ office: c.office, contest: c.contest })),
      ),
      { office: STATE_BOARD_DISTRICT_1, contest: GENERAL_2026 },
      { office: LOCAL_BOARD, contest: LOCAL_PRIMARY_2026 },
      { office: LOCAL_BOARD, contest: GENERAL_2026 },
    ];
    for (const { office, contest } of contests) {
      const kinds = tracksFor(office, contest).map((t) => t.track);
      expect(new Set(kinds).size, `${office.templateKey} ${contest.date}`).toBe(kinds.length);
    }
  });

  it('the signature path rides on the party track', () => {
    const tracks = tracksFor(STATE_BOARD_DISTRICT_1, PRIMARY_2026);
    expect(tracks.map((t) => t.track)).toEqual(['party_primary']);
    const [party] = tracks;
    // The notice of intent is filed in the declaration period (20A-9-408(3)(a)), so the signature
    // path opens on its first day; its deadline follows the party's convention (20A-9-408(12)) and
    // its count is the lesser of two numbers (20A-9-408(8)(b)(v)): neither has a form the track holds.
    expect(party?.petitionOpens?.value).toBe('2026-01-02');
    expect(party?.petitionOpens?.citation.citation).toBe('Utah Code 20A-9-408(3)(a)');
    expect(party?.petitionDue).toBeNull();
    expect(party?.signatures).toBeNull();
    expect(party?.fee).toBeNull();
  });

  it('unaffiliated candidates file their own way', () => {
    // 20A-9-502(5)(a): from the start of the declaration period to 5 p.m. on June 15, a Monday in
    // 2026 that the federal list leaves a business day; the write-in declaration (20A-9-601(1)(a)):
    // 65 days before 3 November 2026 is Sunday 30 August, so the last business day at least that
    // far before is Friday 28 August.
    expect(dates(tracksFor(STATE_BOARD_DISTRICT_1, GENERAL_2026))).toEqual([
      { track: 'independent', opensOn: '2026-01-02', closesOn: '2026-06-15', closesTime: '17:00' },
      { track: 'write_in', opensOn: null, closesOn: '2026-08-28', closesTime: '17:00' },
    ]);
    expect(weekdayOf('2026-08-28')).toBe(FRIDAY);
    // 2022 (20A-9-503(1)(a)(i) as it stood): the certificate is filed in the declaration period of
    // February 28 to March 4, 2022.
    const in2022 = tracksFor(STATE_BOARD_DISTRICT_1, {
      date: '2022-11-08',
      kind: 'general',
      party: null,
    });
    expect(dates(in2022)[0]).toEqual({
      track: 'independent',
      opensOn: '2022-02-28',
      closesOn: '2022-03-04',
      closesTime: '17:00',
    });
    expect(in2022[0]?.closesOn.citation.citation).toBe('Utah Code 20A-9-503(1)(a)(i)');
    expect(in2022[0]?.petitionDue).toBeNull();
    // No text read covers a general before 3 March 2022: no unaffiliated track (D-330).
    expect(
      tracksFor(STATE_BOARD_DISTRICT_1, { date: '2020-11-03', kind: 'general', party: null }).map(
        (t) => t.track,
      ),
    ).not.toContain('independent');
  });

  it('a June 15 on a weekend or holiday moves to the next business day', () => {
    // 2024: June 15 is a Saturday; on the federal list Monday the 17th is a business day
    // (20A-1-104(3)(b)(iv) as it stood from 2019). The published June 18 needs Utah's Juneteenth
    // on the 17th, so that case is the state test's.
    expect(weekdayOf('2024-06-15')).toBe(SATURDAY);
    const in2024 = tracksFor(STATE_BOARD_DISTRICT_3, GENERAL_2024);
    const unaffiliated2024 = in2024.find((t) => t.track === 'independent');
    expect([unaffiliated2024?.opensOn?.value, unaffiliated2024?.closesOn.value]).toEqual([
      '2024-01-02',
      '2024-06-17',
    ]);
    expect(unaffiliated2024?.closesOn.citation.citation).toBe('Utah Code 20A-1-104(3)(b)(iv)');
    expect(unaffiliated2024?.petitionDue?.value).toBe('2024-06-17');
    // 2030: June 15 is a Saturday; 20A-1-104(4) extends it to Monday the 17th.
    expect(weekdayOf('2030-06-15')).toBe(SATURDAY);
    const in2030 = tracksFor(STATE_BOARD_DISTRICT_1, {
      date: '2030-11-05',
      kind: 'general',
      party: null,
    });
    const unaffiliated2030 = in2030.find((t) => t.track === 'independent');
    expect(unaffiliated2030?.closesOn.value).toBe('2030-06-17');
    expect(unaffiliated2030?.closesOn.citation.citation).toBe('Utah Code 20A-1-104(4)');
    // 2026 on a calendar holding Utah's Juneteenth: June 19, 2026 is a Friday, so the holiday is
    // the Monday before it, June 15 (Utah Code 63G-1-301), and the deadline moves to June 16.
    expect(weekdayOf('2026-06-15')).toBe(MONDAY);
    const juneteenth = (year: number): HolidayCalendar => ({
      state: 'UT',
      year,
      holidays:
        year === 2026
          ? [
              {
                date: '2026-06-15',
                name: 'Juneteenth National Freedom Day',
                citation: {
                  citation: 'Utah Code 63G-1-301(2)(c)',
                  sourceUrl:
                    'https://le.utah.gov/xcode/Title63G/Chapter1/C63G-1-S301_2026050620260506.html',
                  quote:
                    'June 19 falls on a Tuesday, Wednesday, Thursday, or Friday, the preceding Monday is the legal holiday.',
                  validFrom: '2026-05-06',
                  validTo: null,
                },
              },
            ]
          : [],
    });
    const moved = utSchoolsPart
      .filingTracks(
        { office: fixtureOffice('UT', STATE_BOARD_DISTRICT_1, 'hand'), contest: GENERAL_2026 },
        juneteenth,
      )
      .find((t) => t.track === 'independent');
    expect([moved?.closesOn.value, moved?.closesOn.citation.citation]).toEqual([
      '2026-06-16',
      'Utah Code 20A-1-104(4)',
    ]);
  });

  it('the state test runs the unaffiliated rule', () => {
    // Every state-test case is of the one declared rule, in three contest years, and on the federal
    // list the module gives the published date only where Utah's holidays add nothing: 2022.
    const cases = UT_SCHOOLS_STATE_TEST_FIXTURES.flatMap((f) => f.cases);
    expect(cases.map((c) => c.id)).toEqual([
      'ut-2022-general-stateBoardDistrict1-unaffiliated',
      'ut-2024-general-stateBoardDistrict3-unaffiliated',
      'ut-2026-general-stateBoardDistrict1-unaffiliated',
    ]);
    const [declaration] = UT_SCHOOLS_STATE_TEST_DECLARATIONS;
    for (const c of cases) {
      expect([c.office.trackSet, c.expect.map((e) => e.track)]).toEqual([
        declaration?.trackSet,
        [declaration?.track],
      ]);
    }
    expect(
      checkMatchesCalendar({ ...suite, fixtures: UT_SCHOOLS_STATE_TEST_FIXTURES }).map((p) => [
        p.where,
        p.detail,
      ]),
    ).toEqual([
      [
        'ut-2024-general-stateBoardDistrict3-unaffiliated',
        'independent.closesOn is "2024-06-17"; the calendar says "2024-06-18"',
      ],
      [
        'ut-2026-general-stateBoardDistrict1-unaffiliated',
        'independent.closesOn is "2026-06-15"; the calendar says "2026-06-16"',
      ],
    ]);
  });

  it('business days are counted in January', () => {
    // 2028: 1 January is a Saturday; Monday the 3rd is the first business day and Friday the 7th
    // the fifth; 2030: Tuesday 1 January is New Year's Day, so 2, 3, 4, 7 and 8 January.
    const in2028 = tracksFor(STATE_BOARD_DISTRICT_3, {
      date: '2028-06-27',
      kind: 'primary',
      party: 'democratic',
    });
    expect(dates(in2028)).toEqual([
      {
        track: 'party_primary',
        opensOn: '2028-01-03',
        closesOn: '2028-01-07',
        closesTime: '17:00',
      },
    ]);
    const in2030 = tracksFor(STATE_BOARD_DISTRICT_1, {
      date: '2030-06-25',
      kind: 'primary',
      party: 'democratic',
    });
    expect(dates(in2030)[0]).toMatchObject({ opensOn: '2030-01-02', closesOn: '2030-01-08' });
    expect(in2030[0]?.closesOn.citation.quote).toContain('fifth business day in January');
  });

  it('the local board declaration', () => {
    const tracks = tracksFor(LOCAL_BOARD, LOCAL_PRIMARY_2026);
    expect(dates(tracks)).toEqual([
      { track: 'nonpartisan', opensOn: '2026-01-02', closesOn: '2026-01-08', closesTime: '17:00' },
    ]);
    expect(tracks[0]?.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(tracks[0]?.signatures?.value).toEqual({ kind: 'none' });
    expect(tracks[0]?.whereToFile?.value).toBe('the county clerk');
    const localGeneral = tracksFor(LOCAL_BOARD, GENERAL_2026);
    expect(dates(localGeneral).map((t) => [t.track, t.closesOn])).toEqual([
      ['write_in', '2026-08-28'],
    ]);
    expect(localGeneral[0]?.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(localGeneral[0]?.fee?.citation.citation).toBe(
      'Utah Code 20A-9-601(4)(a), 20A-9-201(8)(a)(i)',
    );
    expect(localGeneral[0]?.signatures?.value).toEqual({ kind: 'none' });
    expect(localGeneral[0]?.whereToFile?.value).toBe('the county clerk');
    expect(localGeneral[0]?.whereToFile?.citation.citation).toBe('Utah Code 20A-9-101(6)(c)');
    // A contest before the cited texts took effect gets no track it cannot cite.
    expect(tracksFor(LOCAL_BOARD, { date: '2024-06-25', kind: 'primary', party: null })).toEqual(
      [],
    );
  });

  it('state board districts alternate', () => {
    const years = (office: typeof STATE_BOARD_DISTRICT_1) =>
      [2026, 2027, 2028, 2029, 2030, 2032].filter(
        (year) => rules.contests({ office: fixtureOffice('UT', office, 'hand'), year }).length > 0,
      );
    expect(years(STATE_BOARD_DISTRICT_1)).toEqual([2026, 2030]);
    expect(years(STATE_BOARD_DISTRICT_3)).toEqual([2028, 2032]);
    // The 2024 group's general is cited to the 2026 text, which was not yet in force: none.
    expect(
      rules.contests({ office: fixtureOffice('UT', STATE_BOARD_DISTRICT_3, 'hand'), year: 2024 }),
    ).toEqual([]);
  });

  it('local boards are elected at each regular election', () => {
    const office = fixtureOffice('UT', LOCAL_BOARD, 'hand');
    expect(
      rules
        .contests({ office, year: 2026 })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
    ).toEqual([
      ['2026-06-23', 'primary', null, false],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(rules.contests({ office, year: 2027 })).toEqual([]);
    expect(rules.contests({ office, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-06-27',
      '2028-11-07',
    ]);
  });

  it('run plans pass the shared check', () => {
    expect(utSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'state-education-board']);
    const cases: [string, TrackKind | null][] = [
      ['state-education-board', 'party_primary'],
      ['state-education-board', 'independent'],
      ['state-education-board', 'write_in'],
      ['state-education-board', null],
      ['school-board', 'nonpartisan'],
      ['school-board', 'write_in'],
    ];
    for (const [type, track] of cases) {
      const template = rules.runPlan(type, track, '2026-06-01');
      expect(template, `${type} ${String(track)}`).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'UT');
        }).not.toThrow();
        expect(template.steps.map((s) => s.id)).toEqual([
          'check_eligibility',
          'choose_ballot_line',
          'collect_signatures',
          'prepare_declaration',
          'register_committee',
          'pay_filing_fee',
          'file_paperwork',
          'confirm_on_ballot',
        ]);
      }
    }
    // Before the cited texts there is no template; another office type is not this part's.
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-01-02')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2026-06-01')).toBeNull();
  });

  it('run plan for a qualified-party filer', () => {
    const template = rules.runPlan('state-education-board', 'party_primary', '2026-06-01');
    const step = template?.steps.find((s) => s.id === 'collect_signatures');
    expect(step?.note?.ruleCitation).toBe('Utah Code 20A-9-406(3)');
    expect(step?.note?.quote).toContain('Section 20A-9-407, Section 20A-9-408, or both');
    const committee = template?.steps.find((s) => s.id === 'register_committee');
    expect(committee?.anchor).toBeNull();
    expect(committee?.note?.ruleCitation).toBe('Utah Code 20A-11-1301(1)(a)(i)');
  });

  it('run plan for an unaffiliated filer', () => {
    const template = rules.runPlan('state-education-board', 'independent', '2026-06-01');
    const step = template?.steps.find((s) => s.id === 'collect_signatures');
    expect(step?.anchor).toBe('petition_due');
    expect(step?.note?.ruleCitation).toBe('Utah Code 20A-9-502(5)(a)');
  });

  it('the schedules and track sets are the fragment ids and local school boards use the 14-day county canvass', () => {
    expect(utSchoolsPart.schedules).toEqual([UT_SCHOOL_BOARD, UT_SCHOOL_STATE_BOARD]);
    expect(utSchoolsPart.trackSets).toEqual([UT_SCHOOL_NONPARTISAN, UT_SCHOOL_STATE_BOARD]);
    expect(
      rules.certificationDate({
        office: fixtureOffice('UT', STATE_BOARD_DISTRICT_1, 'hand'),
        contest: GENERAL_2026,
      }),
    ).toBeNull();
    const localOffice = fixtureOffice('UT', LOCAL_BOARD, 'hand');
    const local2026 = rules.certificationDate({
      office: localOffice,
      contest: GENERAL_2026,
    });
    expect(local2026?.value).toBe('2026-11-17');
    expect(local2026?.citation.citation).toBe('Utah Code 20A-4-301(1)(b)');
    const local2024 = rules.certificationDate({
      office: localOffice,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    expect(local2024?.value).toBe('2024-11-19');
    expect(local2024?.citation.validFrom).toBe('2018-01-01');
    expect(local2024?.citation.validTo).toBe('2025-05-06');
    expect(
      rules.certificationDate({
        office: localOffice,
        contest: { date: '2026-06-23', kind: 'primary', party: null },
      })?.value,
    ).toBe('2026-07-07');
  });
});

it('keeps state board alternatives separate from local board evidence', () => {
  const p: ContestRef = { date: '2028-06-27', kind: 'primary', party: 'democratic' };
  const g: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
  const tracks = [...tracksFor(STATE_BOARD_DISTRICT_3, p), ...tracksFor(STATE_BOARD_DISTRICT_3, g)];
  expect(tracks).toHaveLength(3);
  for (const track of tracks)
    expect(track.whereToFile?.citation.citation).toBe('Utah Code 20A-9-101(6)(b)–(d)');
  expect(tracksFor(LOCAL_BOARD, p)[0]?.whereToFile?.citation.citation).toBe(
    'Utah Code 20A-14-203(1)(a)',
  );
});
