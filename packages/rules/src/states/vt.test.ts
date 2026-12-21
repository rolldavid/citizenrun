// Vermont's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (1 V.S.A. § 371(a)), and the state brief's cases through the composed
// module. Every expected date is written by hand from the cited sections and the published
// calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  VT_FIXTURES,
  VT_SCHOOLS_DECLARED_RULES,
  VT_STATE_TEST_CASES,
} from '../__fixtures__/vt/index.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { NeverRolls, RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { vtRules } from './vt.ts';
import { vtCountiesPart } from './vt/counties.ts';
import { vtCourtsPart } from './vt/courts.ts';
import { vtHolidays } from './vt/holidays.ts';
import { vtMunicipalPart } from './vt/municipal.ts';
import { vtPartyPart } from './vt/party.ts';
import { vtSchoolsPart } from './vt/schools.ts';
import { vtSpecialDistrictsPart } from './vt/special-districts.ts';
import { vtStatewidePart } from './vt/statewide.ts';

const PARTS = [
  vtStatewidePart,
  vtCountiesPart,
  vtMunicipalPart,
  vtSchoolsPart,
  vtSpecialDistrictsPart,
  vtCourtsPart,
  vtPartyPart,
] as const;

const never = (fields: NeverRolls['fields'], reason: string): NeverRolls => ({
  never: true,
  fields,
  reason,
});

const ACT_70 =
  'https://legislature.vermont.gov/Documents/2026/Docs/ACTS/ACT070/ACT070%20As%20Enacted.pdf';
const COUNTY_JUDGES_AWAITED =
  "The Secretary of State's 2030 elections calendar and 2030 petition forms, the next cycle of the four-year county judges";
const COUNTY_JUDGES_SPARSE =
  'The assistant judges and probate judges are elected only in the four-year cycle of 2022 and 2026 within the years the holiday lists reach (2019 on), so the 2030 statute case is the third year.';
const LATE_MAY =
  'The petitions open on the fourth Monday in April (April 22 to 28) and close on the fourth Thursday after the first Monday in May (May 25 to 31); no federal legal public holiday and no Vermont legal holiday falls on a Monday in late April or on a Thursday in late May.';
const EARLY_AUGUST =
  'The statements open on the fourth Monday in April (April 22 to 28) and close on the Thursday before the second Tuesday in August (August 3 to 9); no federal legal public holiday and no Vermont legal holiday (Bennington Battle Day is August 16) falls on those days.';
const LATE_JANUARY =
  'The sixth Monday before the first Tuesday of March (1 to 7 March) falls from 24 to 31 January, when no legal holiday of the State or the nation falls, and 17 V.S.A. § 2681 moves it for none';

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  {
    id: 'vt.vt_partisan.party_primary',
    trackSet: 'vt_partisan',
    track: 'party_primary',
    rolled: never(
      ['closesOn', 'petitionDue'],
      '17 V.S.A. § 2356(a): the fourth Thursday after the first Monday in May is always a Thursday from 25 to 31 May (the first Monday is 1 to 7 May, the Thursday after it 4 to 10 May, three weeks on). Of the legal holidays of 1 V.S.A. § 371(a) only Memorial Day, the last Monday in May, falls in late May, and it is a Monday, so 17 V.S.A. § 2103(13) never moves the day',
    ),
  },
  {
    id: 'vt.vt_partisan.independent',
    trackSet: 'vt_partisan',
    track: 'independent',
    rolled: never(
      ['closesOn', 'petitionDue'],
      '17 V.S.A. § 2402(d)(1)(C): the Thursday preceding the primary (the second Tuesday in August, 8 to 14 August) is 3 to 9 August. No legal holiday of 1 V.S.A. § 371(a) falls between 3 and 9 August: Independence Day is 4 July and Bennington Battle Day 16 August, so 17 V.S.A. § 2103(13) never moves the day',
    ),
  },
  {
    id: 'vt.vt_partisan.write_in',
    trackSet: 'vt_partisan',
    track: 'write_in',
    rolled: never(
      ['closesOn'],
      '17 V.S.A. §§ 2370(a)(1) and 2472(b)(5)(A): the Thursday preceding the primary is 3 to 9 August, and the Thursday preceding the general election (the Tuesday after the first Monday in November, 2 to 8 November) is 28 October to 3 November. No legal holiday of 1 V.S.A. § 371(a) falls on those days (Bennington Battle Day is 16 August, Indigenous Peoples’ Day a Monday, Veterans’ Day 11 November)',
    ),
    years: {
      newRegime: true,
      since: '2025-06-25',
      statute: {
        citation: '17 V.S.A. § 2370(a)(1) (2025, No. 70, § 9)',
        sourceUrl: ACT_70,
        quote:
          'In order to have votes listed for a write-in candidate under section 2587 of this title, not later than 5:00 p.m. on the Thursday preceding the primary election, a write-in candidate for the General Assembly, any State office, or any federal office shall complete a form of the Secretary of State’s design affirming that the candidate wants to have received votes listed under subdivision 2587(e)(3) of this title.',
        validFrom: '2025-06-25',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        '2025, No. 70 (effective 25 June 2025) made the write-in registration a filing for the primary and the general election; the 2026 cycle is the first that has it',
    },
  },
  // Counties.
  {
    id: 'vt.vt_county_partisan.party_primary',
    trackSet: 'vt_county_partisan',
    track: 'party_primary',
    rolled: never(['opensOn', 'closesOn', 'petitionDue'], LATE_MAY),
  },
  {
    id: 'vt.vt_county_partisan.independent',
    trackSet: 'vt_county_partisan',
    track: 'independent',
    rolled: never(['opensOn', 'closesOn', 'petitionDue'], EARLY_AUGUST),
  },
  // Municipal.
  {
    id: 'vt.vt_muni_australian.nonpartisan',
    trackSet: 'vt_muni_australian',
    track: 'nonpartisan',
    rolled: never(['closesOn', 'petitionDue'], LATE_JANUARY),
  },
  // Schools.
  ...VT_SCHOOLS_DECLARED_RULES,
  // Courts.
  {
    id: 'vt.vt_court_partisan.party_primary',
    trackSet: 'vt_court_partisan',
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: COUNTY_JUDGES_AWAITED,
      roll: never(['opensOn', 'closesOn', 'petitionDue'], LATE_MAY),
      reason: COUNTY_JUDGES_SPARSE,
    },
  },
  {
    id: 'vt.vt_court_partisan.independent',
    trackSet: 'vt_court_partisan',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: COUNTY_JUDGES_AWAITED,
      roll: never(['opensOn', 'closesOn', 'petitionDue'], EARLY_AUGUST),
      reason: COUNTY_JUDGES_SPARSE,
    },
  },
  {
    id: 'vt.vt_court_jp.independent',
    trackSet: 'vt_court_jp',
    track: 'independent',
    rolled: never(
      ['opensOn', 'closesOn', 'petitionDue'],
      'The statements open on the fourth Monday in April (April 22 to 28) and close on the third Monday in July (July 15 to 21); no federal legal public holiday and no Vermont legal holiday (Independence Day is July 4) falls on those days.',
    ),
    years: {
      newRegime: true,
      since: '2025-06-25',
      statute: {
        citation: '17 V.S.A. § 2402(d)(1)(B)',
        sourceUrl: 'https://legislature.vermont.gov/statutes/section/17/049/02402',
        quote:
          'in the case of nomination for justice of the peace, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the third Monday in July before each primary election',
        validFrom: '2025-06-25',
        validTo: null,
      },
      fields: ['closesOn', 'petitionDue'],
      reason:
        '2025, No. 70, § 26, in force on passage on 25 June 2025, moved the last day from the third day after the primary to the third Monday in July; the 2026 calendar is the only one published under it.',
    },
  },
  // Special districts and party: no rule of either part gives a track.
];

runStateRulesSuite({
  state: 'VT',
  rules: vtRules,
  fixtures: VT_FIXTURES,
  declaredRules,
  // The Secretary of State's site and file host and the General Assembly's site (vermont.gov), the
  // City of Winooski's clerk, the Town of Brattleboro and the Town of Waterbury, which publishes the
  // Edward Farrar Utility District's minutes and warnings.
  officialHosts: ['vermont.gov', 'www.winooskivt.gov', 'brattleboro.gov', 'waterburyvt.com'],
  // The statewide, congressional and legislative offices, the county officers and the county
  // judges file on party primary petitions and independent statements; town, school, district and
  // party offices are on no party's ballot.
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'state-treasurer',
    'attorney-general',
    'us-senate',
    'us-house',
    'state-senate',
    'state-house',
    'sheriff',
    'district-attorney',
    'county-row-other',
    'trial-judge',
  ],
  partyPrimaryExempt: false,
});

function ref(overrides: Partial<OfficeRef> & Pick<OfficeRef, 'templateKey' | 'officeTypeId'>) {
  return {
    state: 'VT',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: 'vt_primary_general',
    trackSet: 'vt_partisan',
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  } satisfies OfficeRef;
}

const GOVERNOR = ref({ templateKey: 'governor', officeTypeId: 'governor' });
const HOUSE = ref({ templateKey: 'state-house', officeTypeId: 'state-house' });
const SHERIFF = ref({
  templateKey: 'sheriff',
  officeTypeId: 'sheriff',
  jurisdictionKind: 'county',
  countyGeoid: '50007',
  schedule: 'vt_county_four_year',
  trackSet: 'vt_county_partisan',
  termYears: 4,
});
const TOWN = {
  jurisdictionKind: 'township',
  countyGeoid: '50025',
  partisan: null,
  schedule: 'vt_muni_town_meeting',
  staggerGroup: 'A',
  termYears: 3,
} as const;
const FLOOR_SELECTBOARD = ref({
  ...TOWN,
  templateKey: 'town-selectboard-floor-1',
  officeTypeId: 'township-board',
  trackSet: 'vt_muni_floor',
});
const AUSTRALIAN_SELECTBOARD = ref({
  ...TOWN,
  templateKey: 'town-selectboard-australian-1',
  officeTypeId: 'township-board',
  trackSet: 'vt_muni_australian',
});
const JUSTICE = ref({
  templateKey: 'justices-of-the-peace-town-2000',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'township',
  countyGeoid: '50007',
  schedule: 'vt_court_jp',
  trackSet: 'vt_court_jp',
  population: 2109,
});
const TOWN_COMMITTEE = ref({
  templateKey: 'town-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  countyGeoid: '50007',
  schedule: 'vt_party_no_public_election',
  trackSet: 'vt_party_no_filing',
});

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function track(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = vtRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return only;
}

function contestRows(office: OfficeRef, year: number): string[] {
  return vtRules
    .contests({ office, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
}

describe('Vermont composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(vtRules.state).toBe('VT');
    expect(vtRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(vtRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(vtRules.holidays(2026)).toEqual(vtHolidays(2026));
  });

  it("every family's fixtures reproduce the published calendars", () => {
    // The shared suite above runs every fixture; here, each family contributes its own.
    const families = PARTS.map(
      (part) =>
        VT_FIXTURES.filter((fixture) =>
          [...fixture.contests, ...fixture.cases].some((c) =>
            part.trackSets.includes(c.office.trackSet),
          ),
        ).length,
    );
    // Statewide 5, counties 5, municipal 3, schools 3, special districts 3, courts 6, party 0.
    expect(families).toEqual([5, 5, 3, 3, 3, 6, 0]);
    expect(VT_FIXTURES).toHaveLength(25);
  });

  it("the state's holidays move the cases the families left", async () => {
    // No family listed a case for the state test: every published date lies on a day where the
    // federal list and 1 V.S.A. § 371(a) agree, so each case gives the same tracks through the
    // composed module as through its own part alone, as its family test runs it (the statewide
    // part on the state's holidays, whose 2020 fixture the federal list does not reach; every
    // other part on the federal list).
    expect(VT_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      let checked = 0;
      for (const fixture of VT_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('VT', fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const dates = (tracks: readonly TrackOut[]) =>
            tracks.map((t) => [
              t.track,
              t.opensOn?.value ?? null,
              t.closesOn.value,
              t.petitionDue?.value ?? null,
            ]);
          expect(
            dates(vtRules.filingTracks({ office, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(
            dates(
              partRulesForTest(
                'VT',
                part,
                part === vtStatewidePart ? vtHolidays : undefined,
              ).filingTracks({ office, contest: fixtureCase.contest }),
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
      for (const fixture of VT_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = vtRules
            .filingTracks({
              office: fixtureOffice('VT', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const office = fixtureOffice('VT', contest.office, contest.id);
          for (const out of vtRules.contests({ office, year: contest.year })) {
            const kinds = vtRules
              .filingTracks({
                office,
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

  it('the primary petition deadline', async () => {
    await eachZone(() => {
      // The 2026 calendar: primary petitions from Monday 27 April to 5:00 p.m. on Thursday 28 May;
      // independent statements to 5:00 p.m. on Thursday 6 August (17 V.S.A. §§ 2356(a), 2402(d)).
      const party = track(HOUSE, primary('2026-08-11'), 'party_primary');
      expect([
        party.opensOn?.value,
        party.closesOn.value,
        party.closesTime?.value,
        party.petitionDue?.value,
      ]).toEqual(['2026-04-27', '2026-05-28', '17:00', '2026-05-28']);
      const independent = track(HOUSE, general('2026-11-03'), 'independent');
      expect([
        independent.opensOn?.value,
        independent.closesOn.value,
        independent.closesTime?.value,
      ]).toEqual(['2026-04-27', '2026-08-06', '17:00']);
    });
  });

  it('town meeting is on the statutory day', async () => {
    await eachZone(() => {
      // 17 V.S.A. § 2640(a): the first Tuesday of March.
      expect(contestRows(FLOOR_SELECTBOARD, 2024)).toEqual(['2024-03-05 general']);
      expect(contestRows(FLOOR_SELECTBOARD, 2025)).toEqual(['2025-03-04 general']);
      expect(contestRows(AUSTRALIAN_SELECTBOARD, 2026)).toEqual(['2026-03-03 general']);
    });
  });

  it('a floor-nomination town files nothing', async () => {
    await eachZone(() => {
      expect(
        vtRules.filingTracks({ office: FLOOR_SELECTBOARD, contest: general('2026-03-03') }),
      ).toEqual([]);
    });
  });

  it('an Australian-ballot town files a petition', async () => {
    await eachZone(() => {
      // The 2026 calendar: by 5:00 p.m. on Monday 26 January, the sixth Monday before 3 March.
      const petition = track(AUSTRALIAN_SELECTBOARD, general('2026-03-03'), 'nonpartisan');
      expect([petition.closesOn.value, petition.closesTime?.value]).toEqual([
        '2026-01-26',
        '17:00',
      ]);
    });
  });

  it('justices of the peace have no party primary track', async () => {
    await eachZone(() => {
      const tracks = vtRules.filingTracks({ office: JUSTICE, contest: general('2026-11-03') });
      expect(tracks.map((t) => t.track)).toEqual(['independent']);
      // The 2026 calendar: the third Monday in July, 20 July (17 V.S.A. § 2402(d)(1)(B)).
      expect(tracks[0]?.closesOn.value).toBe('2026-07-20');
      expect(tracks[0]?.closesOn.citation.citation.length ?? 0).toBeGreaterThan(0);
    });
  });

  it('county officers follow their term', async () => {
    await eachZone(() => {
      // Vt. Const. ch. II, § 50: four years, elected in 2022 and 2026.
      const years = [2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
        (year) => vtRules.contests({ office: SHERIFF, year }).length > 0,
      );
      expect(years).toEqual([2026, 2030]);
    });
  });

  it('statewide offices every two years', async () => {
    await eachZone(() => {
      expect(contestRows(GOVERNOR, 2024)).toEqual([
        '2024-08-13 primary democratic',
        '2024-08-13 primary progressive',
        '2024-08-13 primary republican',
        '2024-11-05 general',
      ]);
      expect(contestRows(GOVERNOR, 2025)).toEqual([]);
      expect(contestRows(GOVERNOR, 2026)).toEqual([
        '2026-08-11 primary democratic',
        '2026-08-11 primary progressive',
        '2026-08-11 primary republican',
        '2026-11-03 general',
      ]);
    });
  });

  it('party seats chosen at caucus have no contest', async () => {
    await eachZone(() => {
      for (const year of [2024, 2025, 2026, 2027, 2028]) {
        expect(vtRules.contests({ office: TOWN_COMMITTEE, year }), String(year)).toEqual([]);
      }
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = vtRules.holidays(2026).holidays;
      // 1 V.S.A. § 371(a) names thirteen days, Juneteenth among them from 30 May 2024.
      expect(holidays).toHaveLength(13);
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
      const named = Object.fromEntries(holidays.map((h) => [h.name, h.date]));
      expect(named['Town Meeting Day']).toBe('2026-03-03');
      expect(named['Bennington Battle Day']).toBe('2026-08-16');
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of VT_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          for (const out of vtRules.filingTracks({
            office: fixtureOffice('VT', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })) {
            if (out.closesTime !== null) {
              expect(out.closesTime.citation.quote, fixtureCase.id).toMatch(/5:00 p\.m\./);
            }
          }
        }
      }
    });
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
        const alone = partRulesForTest('VT', part, vtHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = vtRules.runPlan(officeTypeId, kind, '2026-04-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-04-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'VT');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('run plan for a party-primary filer, an independent filer and an Australian-ballot town filer', () => {
    for (const kind of ['party_primary', 'independent'] as const) {
      const plan = vtRules.runPlan('state-house', kind, '2026-04-01');
      if (plan === null) {
        throw new Error(`no ${kind} run plan for state-house`);
      }
      assertRunPlanTemplate(plan, 'VT');
      // 17 V.S.A. § 2921(a)(1): register before filing the consent.
      expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['register_committee', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
    }
    const town = vtRules.runPlan('township-board', 'nonpartisan', '2026-01-05');
    if (town === null) {
      throw new Error('no run plan for an Australian-ballot town filer');
    }
    assertRunPlanTemplate(town, 'VT');
    expect(town.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      '17 V.S.A. § 2681(a)(1)(A)',
    );
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml's Vermont row (basis computed_from_statute) opens 2028-04-24,
    // and no 2027 to 2029 date has been published. The courts family's 2030 file is a statute
    // case of a sparse declaration (D-967, D-969), not a calendar fixture.
    for (const fixture of VT_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-04-24');
      expect(text, fixture.source.url).not.toMatch(/202[789]-\d\d-\d\d/);
    }
  });
});
