// Pennsylvania's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (the Legal Holiday Law, from the statewide family), and the state
// brief's cases through the composed module. Every expected date is written by hand from the cited
// sections and the Department of State's published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { BERKS_COMMISSIONERS } from '../__fixtures__/pa/counties/offices.ts';
import { PA_COURTS_RETENTION_FIXTURES } from '../__fixtures__/pa/courts/index.ts';
import {
  COMMON_PLEAS_ALLEGHENY,
  DISTRICT_JUDGE_ALLEGHENY,
  SUPERIOR_COURT,
} from '../__fixtures__/pa/courts/offices.ts';
import { PA_FIXTURES } from '../__fixtures__/pa/index.ts';
import { OFFICES } from '../__fixtures__/pa/municipal/offices.ts';
import { SCHOOL_DIRECTORS } from '../__fixtures__/pa/schools/offices.ts';
import { STATE_HOUSE } from '../__fixtures__/pa/statewide/offices.ts';
import type { StateHolidays } from '../compose.ts';
import { federalHolidays } from '../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { paRules } from './pa.ts';
import { paCountiesPart } from './pa/counties.ts';
import { paCourtsPart } from './pa/courts.ts';
import { paHolidays } from './pa/holidays.ts';
import { paMunicipalPart } from './pa/municipal.ts';
import { paPartyPart } from './pa/party.ts';
import { paSchoolsPart } from './pa/schools.ts';
import { paSpecialDistrictsPart } from './pa/special-districts.ts';
import { paStatewidePart } from './pa/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  paStatewidePart,
  paCountiesPart,
  paMunicipalPart,
  paSchoolsPart,
  paSpecialDistrictsPart,
  paCourtsPart,
  paPartyPart,
] as const;

const NEVER_ROLLS_FIELDS = ['opensOn', 'closesOn', 'petitionDue'] as const;

/** A petition window declared never to roll, with the family's own proof. */
function neverRolls(trackSet: string, reason: string): RuleDeclaration {
  return {
    id: `pa.${trackSet}.party_primary`,
    trackSet,
    track: 'party_primary',
    rolled: { never: true, fields: [...NEVER_ROLLS_FIELDS], reason },
  };
}

/** Nomination papers whose August 1 deadline a published calendar moved off a weekend (1 Pa.C.S. § 1908). */
function papersRolled(trackSet: string, caseId: string, unrolled: string): RuleDeclaration {
  return {
    id: `pa.${trackSet}.independent`,
    trackSet,
    track: 'independent',
    rolled: { caseId, field: 'closesOn', unrolled, direction: 'next_business_day' },
  };
}

/** A retention declaration whose first Monday of January a published calendar moved back. */
function retentionRolled(trackSet: string, caseId: string): RuleDeclaration {
  return {
    id: `pa.${trackSet}.incumbent`,
    trackSet,
    track: 'incumbent',
    rolled: {
      caseId,
      field: 'closesOn',
      unrolled: '2023-01-02',
      direction: 'previous_business_day',
    },
  };
}

const STATEWIDE_PETITIONS =
  "Election Code §§ 908 and 913(d): the window runs from the 13th to the 10th Tuesday before the § 603(a) primary. The primary is the 4th Tuesday of April (April 22 to 28) in a presidential year and the 3rd Tuesday of May (May 15 to 21) in the other even years, so the 13th Tuesday falls January 21 to 27 or February 12 to 18 and the 10th Tuesday February 11 to 17 or March 6 to 12. No holiday of the Legal Holiday Law's section 1 or of 5 U.S.C. 6103 can fall on a Tuesday in those ranges: Dr. Martin Luther King, Jr. Day and Presidents' Day are Mondays, no fixed-date holiday falls in them, and Good Friday is a Friday no earlier than March 20";
const MUNICIPAL_PETITIONS =
  'Petitions run from the thirteenth to the tenth Tuesday before the municipal primary, the third Tuesday of May (15 to 21 May): Tuesdays from 13 to 19 February and from 6 to 12 March, on which no legal holiday of the Commonwealth or the nation falls';
const STATE_COMMITTEE =
  "The State committee is elected at the general primary of the Governor's years, the third Tuesday of May (15 to 21 May); the window opens on the thirteenth Tuesday before it (13 to 19 February) and closes on the tenth (6 to 12 March), always Tuesdays, and the 2022 order's dates (Friday 18 March, Monday 28 March 2022) are business days. No holiday of the Legal Holiday Law or the federal list falls on a Tuesday from 13 to 19 February or from 6 to 12 March (Washington's Birthday is a Monday)";

/** The union of the families' declarations, each as its family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: 1 August 2026 a Saturday, printed 3 August.
  neverRolls('pa_partisan', STATEWIDE_PETITIONS),
  papersRolled('pa_partisan', 'pa-statewide-2026-general-state-house', '2026-08-01'),
  // Counties, municipal, schools: 1 August 2021 a Sunday, printed 2 August.
  neverRolls('pa_county_partisan', MUNICIPAL_PETITIONS),
  papersRolled(
    'pa_county_partisan',
    'pa-2021-municipal-philadelphia-district-attorney-independent',
    '2021-08-01',
  ),
  neverRolls('pa_muni_borough_township', MUNICIPAL_PETITIONS),
  papersRolled('pa_muni_borough_township', 'pa-2021-muni-papers-due-boroughCouncil', '2021-08-01'),
  neverRolls('pa_muni_third_class_city', MUNICIPAL_PETITIONS),
  papersRolled('pa_muni_third_class_city', 'pa-2021-muni-papers-due-cityController', '2021-08-01'),
  neverRolls('pa_school_cross_file', MUNICIPAL_PETITIONS),
  papersRolled(
    'pa_school_cross_file',
    'pa-2021-municipal-schoolDirectors-independent',
    '2021-08-01',
  ),
  // Courts: 1 August 2027 a Sunday, printed 2 August.
  neverRolls('pa_court_partisan', MUNICIPAL_PETITIONS),
  papersRolled('pa_court_partisan', 'pa-2027-superior-court-papers', '2027-08-01'),
  neverRolls('pa_court_cross_file', MUNICIPAL_PETITIONS),
  papersRolled('pa_court_cross_file', 'pa-2027-common-pleas-allegheny-papers', '2027-08-01'),
  // Party.
  neverRolls('pa_party_state_committee', STATE_COMMITTEE),
  // Courts, the declaration of candidacy for retention (art. V, § 15(b)): the first Monday of
  // January 2023 was the New Year's holiday (2 January), published as Friday, 30 December 2022.
  retentionRolled('pa_court_partisan', 'pa-2023-retention-declaration-superior-court'),
  retentionRolled('pa_court_cross_file', 'pa-2023-retention-declaration-common-pleas-allegheny'),
];

/** Every fixture of the state: the families' and the courts family's retention declarations. */
const STATE_FIXTURES: readonly RulesFixture[] = [...PA_FIXTURES, ...PA_COURTS_RETENTION_FIXTURES];

describe('every family fixture reproduces the published calendars', () => {
  runStateRulesSuite({
    state: 'PA',
    rules: paRules,
    fixtures: STATE_FIXTURES,
    declaredRules,
    // The General Assembly's statute hosts and the Department of State's.
    officialHosts: ['pa.gov', 'legis.state.pa.us', 'palegis.us'],
    // Every office below is nominated at a party's primary or by nomination papers (Election Code
    // §§ 902, 951); the party offices are chosen at the primary only and have no independent filer.
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'state-treasurer',
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
      ...new Set(
        STATE_FIXTURES.flatMap((f) => f.cases)
          .map((c) => c.office.officeTypeId)
          .filter((type) =>
            [
              'county-commission',
              'sheriff',
              'district-attorney',
              'county-treasurer',
              'county-row-other',
              'mayor',
              'city-council',
              'township-board',
              'city-officer',
              'township-officer',
              'school-board',
              'state-appellate-judge',
              'trial-judge',
              'justice-of-the-peace',
            ].includes(type),
          ),
      ),
    ],
    partyPrimaryExempt: false,
  });
});

/** `federalHolidays` serves 2021 on; before it, the list of the year 28 later moved back 28 years. */
const CALENDAR_CYCLE = 28;
const federalBack: StateHolidays = (year) => {
  if (year >= 2021) {
    return { state: 'PA', year, holidays: federalHolidays(year) };
  }
  const holidays = federalHolidays(year + CALENDAR_CYCLE).map((h) => ({
    ...h,
    date: `${String(year)}${h.date.slice(4)}`,
  }));
  return { state: 'PA', year, holidays };
};

function office(fixture: Parameters<typeof fixtureOffice>[1], id: string): OfficeRef {
  return fixtureOffice('PA', fixture, id);
}

function track(of: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = paRules.filingTracks({ office: of, contest }).find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${of.templateKey} on ${contest.date}`);
  }
  return found;
}

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

describe('Pennsylvania composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(paRules.state).toBe('PA');
    expect(paRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(paRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(paRules.holidays(2026)).toEqual(paHolidays(2026));
    // The statewide family's list serves the years before the federal list's first (2021) that the
    // 2018 fixtures and the never-roll walks reach.
    expect(paHolidays(2017).holidays.length).toBeGreaterThan(0);
  });

  it("the state's holidays move none of the cases the families left", async () => {
    // No family listed a case for the state test: every published date lies on a day where the
    // federal list and the Legal Holiday Law agree, so each case gives the same tracks through the
    // composed module as through its own part on the federal list.
    await eachZone(() => {
      let checked = 0;
      for (const fixture of PA_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const of = office(fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const dates = (tracks: readonly TrackOut[]) =>
            tracks.map((t) => [
              t.track,
              t.opensOn?.value,
              t.closesOn.value,
              t.petitionDue?.value ?? null,
            ]);
          expect(
            dates(paRules.filingTracks({ office: of, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(
            dates(
              partRulesForTest('PA', part, federalBack).filingTracks({
                office: of,
                contest: fixtureCase.contest,
              }),
            ),
          );
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of PA_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = paRules
            .filingTracks({
              office: office(fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const of = office(contest.office, contest.id);
          for (const out of paRules.contests({ office: of, year: contest.year })) {
            const kinds = paRules
              .filingTracks({
                office: of,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((t) => t.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
          }
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('the 2027 petition window', async () => {
    await eachZone(() => {
      // A borough council's 2027 municipal primary, 18 May: petitions from the 13th Tuesday
      // before it, 16 February, to the 10th, 9 March (the 2027 calendar's dates).
      const party = track(
        office(OFFICES.boroughCouncil, 'window'),
        primary('2027-05-18', 'democratic'),
        'party_primary',
      );
      expect([
        party.petitionOpens?.value,
        party.opensOn?.value,
        party.petitionDue?.value,
        party.closesOn.value,
      ]).toEqual(['2027-02-16', '2027-02-16', '2027-03-09', '2027-03-09']);
    });
  });

  it('the 2027 independent papers close in August', async () => {
    await eachZone(() => {
      // From the 10th Wednesday before the primary, 10 March, to 1 August, a Sunday, moved to
      // Monday 2 August (1 Pa.C.S. § 1908; the 2027 calendar).
      const papers = track(
        office(OFFICES.boroughCouncil, 'papers'),
        general('2027-11-02'),
        'independent',
      );
      expect([papers.opensOn?.value, papers.closesOn.value]).toEqual(['2027-03-10', '2027-08-02']);
    });
  });

  it('the presidential-year primary moves the window', async () => {
    await eachZone(() => {
      // 2024: the primary is the fourth Tuesday of April, 23 April; the 13th Tuesday before is
      // 23 January and the 10th 13 February. 2026: the third Tuesday of May, 19 May; 17 February
      // and 10 March. Both as the 2024 and 2026 calendars print them.
      const house = office(STATE_HOUSE, 'presidential');
      const of2024 = track(house, primary('2024-04-23', 'republican'), 'party_primary');
      const of2026 = track(house, primary('2026-05-19', 'republican'), 'party_primary');
      expect([of2024.opensOn?.value, of2024.closesOn.value]).toEqual(['2024-01-23', '2024-02-13']);
      expect([of2026.opensOn?.value, of2026.closesOn.value]).toEqual(['2026-02-17', '2026-03-10']);
    });
  });

  it('cross-filing offices have a primary per party', () => {
    // School directors are cross-filed (25 P.S. § 2870(f)): one primary per party with a primary,
    // each with its own petition track, and the municipal election.
    const directors = office(SCHOOL_DIRECTORS, 'cross-file');
    const contests = paRules.contests({ office: directors, year: 2027 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2027-05-18', 'primary', 'democratic'],
      ['2027-05-18', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ]);
    for (const party of ['democratic', 'republican']) {
      expect(
        paRules
          .filingTracks({ office: directors, contest: primary('2027-05-18', party) })
          .map((t) => t.track),
        party,
      ).toEqual(['party_primary']);
    }
  });

  it('a retention question takes the declaration of candidacy for retention', () => {
    // Art. V, § 15(b): the declaration is due on or before the first Monday of January of the
    // election's year, 4 January 2027, with the Secretary of the Commonwealth (42 Pa.C.S.
    // § 3153(a)); it may be revoked until the thirteenth Tuesday before the 18 May 2027 municipal
    // primary, 16 February (Election Code § 978.2).
    const superior = office(SUPERIOR_COURT, 'retention');
    const retention = paRules
      .contests({ office: superior, year: 2027 })
      .find((c) => c.kind === 'retention');
    expect(retention?.date).toBe('2027-11-02');
    expect(
      paRules
        .filingTracks({
          office: superior,
          contest: { date: '2027-11-02', kind: 'retention', party: null },
        })
        .map((t) => [
          t.track,
          t.opensOn,
          t.closesOn.value,
          t.withdrawalDeadline?.value,
          t.whereToFile?.value,
        ]),
    ).toEqual([
      ['incumbent', null, '2027-01-04', '2027-02-16', 'the Secretary of the Commonwealth'],
    ]);
  });

  it('county pay is left to each county: no countyPay', () => {
    // 1971 Act 113 sec. 10.1(a): the commissioners fix every county officer's salary; the template's
    // county_pay is local, so no part gives countyPay and the module answers null.
    expect(PARTS.every((part) => part.countyPay === undefined)).toBe(true);
    expect(
      paRules.countyPay({ office: office(BERKS_COMMISSIONERS, 'pay'), year: 2027 }),
    ).toBeNull();
  });

  it('pension trustees have no contest', () => {
    const trustees: OfficeRef = {
      state: 'PA',
      templateKey: 'psers-professional-members',
      officeTypeId: 'pension-board',
      jurisdictionKind: 'state',
      countyGeoid: null,
      partisan: null,
      schedule: 'pa_pension_board',
      trackSet: 'pa_pension_board',
      staggerGroup: null,
      termYears: 3,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    for (const year of [2026, 2027, 2028]) {
      expect(paRules.contests({ office: trustees, year }), String(year)).toEqual([]);
    }
  });

  it('every run plan passes the shared check', async () => {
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
        const alone = partRulesForTest('PA', part, paHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = paRules.runPlan(officeTypeId, kind, '2026-03-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-03-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'PA');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('run plan for a party-primary filer, an independent filer and a cross-filing school director', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    for (const [officeTypeId, kind] of [
      ['county-commission', 'party_primary'],
      ['county-commission', 'independent'],
      ['school-board', 'party_primary'],
    ] as const) {
      const plan = paRules.runPlan(officeTypeId, kind, '2027-01-04');
      if (plan === null) {
        throw new Error(`no ${kind} run plan for ${officeTypeId}`);
      }
      assertRunPlanTemplate(plan, 'PA');
      expect(
        plan.steps.map((s) => [s.id, s.anchor]),
        `${officeTypeId} ${kind}`,
      ).toEqual(generic);
    }
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's PA row is computed_from_statute, a 2028 date: no 2028 date is
    // published yet, so none is a fixture (D-380).
    for (const fixture of PA_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});

describe('Pennsylvania statute pass, composed rules', () => {
  const superior = office(SUPERIOR_COURT, 'statute-pass');
  const allegheny = office(COMMON_PLEAS_ALLEGHENY, 'statute-pass');
  const districtJudge = office(DISTRICT_JUDGE_ALLEGHENY, 'statute-pass');

  it('retention contests are retention', async () => {
    await eachZone(() => {
      // Each by hand: the municipal election (the Tuesday after the first Monday of November) and
      // the declaration's first Monday of January of the same year, moved to Friday 30 December
      // 2022 in 2023; revocation on the thirteenth Tuesday before the third Tuesday of May.
      for (const [ref, year, election, due, revoke] of [
        [superior, 2025, '2025-11-04', '2025-01-06', '2025-02-18'],
        [allegheny, 2023, '2023-11-07', '2022-12-30', '2023-02-14'],
        [allegheny, 2021, '2021-11-02', '2021-01-04', '2021-02-16'],
      ] as const) {
        const retention = paRules
          .contests({ office: ref, year })
          .filter((c) => c.kind === 'retention');
        expect(
          retention.map((c) => [c.date, c.kind, c.party, c.electsOutright]),
          `${ref.templateKey} ${String(year)}`,
        ).toEqual([[election, 'retention', null, false]]);
        expect(
          paRules
            .filingTracks({
              office: ref,
              contest: { date: election, kind: 'retention', party: null },
            })
            .map((t) => [
              t.track,
              t.closesOn.value,
              t.withdrawalDeadline?.value,
              t.fee?.value,
              t.signatures?.value,
            ]),
          `${ref.templateKey} ${String(year)}`,
        ).toEqual([['incumbent', due, revoke, { kind: 'none' }, { kind: 'none' }]]);
      }
      // Each published declaration through the composed module equals its fixture.
      for (const fixture of PA_COURTS_RETENTION_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          expect(
            paRules
              .filingTracks({
                office: office(fixtureCase.office, fixtureCase.id),
                contest: fixtureCase.contest,
              })
              .map((t) => [t.track, t.closesOn.value, t.withdrawalDeadline?.value]),
            fixtureCase.id,
          ).toEqual(fixtureCase.expect.map((e) => [e.track, e.closesOn, e.withdrawalDeadline]));
        }
      }
    });
  });

  it('a magisterial district judge stands for no retention', () => {
    // Art. V, § 15(b) speaks of "a justice or judge"; the magisterial schedule gives no question.
    expect(
      paRules.contests({ office: districtJudge, year: 2027 }).filter((c) => c.kind === 'retention'),
    ).toEqual([]);
    expect(
      paRules.filingTracks({
        office: districtJudge,
        contest: { date: '2027-11-02', kind: 'retention', party: null },
      }),
    ).toEqual([]);
  });

  it('no retention without an anchored year', () => {
    // Retention questions fall at the municipal elections of odd years only (art. V, § 15(b)).
    for (const ref of [superior, allegheny]) {
      for (const year of [2024, 2026, 2028]) {
        expect(
          paRules.contests({ office: ref, year }).filter((c) => c.kind === 'retention'),
          `${ref.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
    }
  });

  it('judicial contests follow their cycle', () => {
    // Art. V, § 13(a): judges are elected at the municipal election, 2 November 2027, nominated at
    // the 18 May 2027 primaries; none in 2028.
    for (const ref of [superior, allegheny, districtJudge]) {
      expect(
        paRules
          .contests({ office: ref, year: 2027 })
          .filter((c) => c.kind !== 'retention')
          .map((c) => [c.date, c.kind, c.party]),
        ref.templateKey,
      ).toEqual([
        ['2027-05-18', 'primary', 'democratic'],
        ['2027-05-18', 'primary', 'republican'],
        ['2027-11-02', 'general', null],
      ]);
      expect(paRules.contests({ office: ref, year: 2028 }), ref.templateKey).toEqual([]);
    }
  });
});
