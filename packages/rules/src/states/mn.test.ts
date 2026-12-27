// Minnesota's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (Minn. Stat. 645.44), and the state brief's cases through the
// composed module. Every expected date is written by hand from the cited sections and the
// published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_FIXTURES } from '../__fixtures__/mn/index.ts';
import { OFFICES as MUNICIPAL_OFFICES } from '../__fixtures__/mn/municipal/offices.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE } from '../__fixtures__/mn/statewide/offices.ts';
import { TUESDAY, daysBefore, weekdayOf } from '../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { mnRules } from './mn.ts';
import { mnCountiesPart } from './mn/counties.ts';
import { mnCourtsPart } from './mn/courts.ts';
import { mnHolidays } from './mn/holidays.ts';
import { mnMunicipalPart } from './mn/municipal.ts';
import { mnPartyPart } from './mn/party.ts';
import { mnSchoolsPart } from './mn/schools.ts';
import { mnSpecialDistrictsPart } from './mn/special-districts.ts';
import { mnStatewidePart } from './mn/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const PARTS = [
  mnStatewidePart,
  mnCountiesPart,
  mnMunicipalPart,
  mnSchoolsPart,
  mnSpecialDistrictsPart,
  mnCourtsPart,
  mnPartyPart,
] as const;

/** A rule whose rolled fields are Tuesdays no holiday of 645.44 reaches (each family's proof). */
function neverRolls(
  trackSet: string,
  track: TrackKind,
  fields: readonly ('opensOn' | 'closesOn' | 'petitionDue')[],
  reason: string,
): RuleDeclaration {
  return {
    id: `mn.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields, reason },
  };
}

const PRIMARY_WINDOW =
  'Opens on the 84th and closes on the 70th day before the second Tuesday in August (204B.09, subd. 1(a)): Tuesdays from 16 to 22 May and from 30 May to 5 June, where only Memorial Day, a Monday, is a holiday of 645.44';
const WRITE_IN =
  'Opens on the 84th day before the primary (a Tuesday, 16 to 22 May) and closes on the 7th day before the general (a Tuesday, 26 October to 1 November) or from 2026 its 19th day (a Thursday, 14 to 20 October): no holiday of 645.44 falls there';
const NO_PRIMARY_WINDOW =
  'Filed 112 to 98 days (98 to 84 before 2026) before the first Tuesday after the first Monday in November: Tuesdays from 13 July to 16 August, which no holiday of 645.44 reaches (Independence Day is held on 3 to 5 July)';

/** The union of the seven families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide (204B.09, subds. 1 and 3; 204B.08).
  neverRolls('mn_partisan', 'party_primary', ['opensOn', 'closesOn'], PRIMARY_WINDOW),
  neverRolls('mn_partisan', 'independent', ['opensOn', 'closesOn', 'petitionDue'], PRIMARY_WINDOW),
  neverRolls('mn_partisan', 'write_in', ['opensOn', 'closesOn'], WRITE_IN),
  // Counties.
  neverRolls('mn_county_nonpartisan', 'nonpartisan', ['opensOn', 'closesOn'], PRIMARY_WINDOW),
  neverRolls('mn_county_nonpartisan', 'write_in', ['opensOn', 'closesOn'], WRITE_IN),
  // Municipal (205.13, subd. 1a).
  neverRolls('mn_muni_no_primary', 'nonpartisan', ['opensOn', 'closesOn'], NO_PRIMARY_WINDOW),
  neverRolls('mn_muni_with_primary', 'nonpartisan', ['opensOn', 'closesOn'], PRIMARY_WINDOW),
  neverRolls(
    'mn_muni_town',
    'nonpartisan',
    ['closesOn'],
    'Affidavits for the March town election close 56 days before the second Tuesday in March: a Tuesday from 11 to 18 January, which no holiday of 645.44 reaches; 645.15 moves only a last day, so the opening is not rolled',
  ),
  // Schools (205A.06, subd. 1a).
  neverRolls('mn_school_nonpartisan', 'nonpartisan', ['opensOn', 'closesOn'], NO_PRIMARY_WINDOW),
  neverRolls(
    'mn_school_primary_nonpartisan',
    'nonpartisan',
    ['opensOn', 'closesOn'],
    PRIMARY_WINDOW,
  ),
  // Special districts and courts (204B.09, subd. 1).
  neverRolls('mn_district_county_filing', 'nonpartisan', ['opensOn', 'closesOn'], PRIMARY_WINDOW),
  neverRolls('mn_court_appellate', 'nonpartisan', ['opensOn', 'closesOn'], PRIMARY_WINDOW),
  neverRolls('mn_court_district', 'nonpartisan', ['opensOn', 'closesOn'], PRIMARY_WINDOW),
];

runStateRulesSuite({
  state: 'MN',
  rules: mnRules,
  fixtures: MN_FIXTURES,
  declaredRules,
  officialHosts: [
    'sos.mn.gov',
    'revisor.mn.gov',
    'goodhuecountymn.gov',
    'silvercreekmnlakeco.gov',
    'northfieldschools.org',
    'duluthmn.gov',
    'olmstedcounty.gov',
    'vote.minneapolismn.gov',
  ],
  // Every other office of the state is on a nonpartisan ballot (200.02, subd. 28; 204B.06,
  // subd. 6; 205.13, subd. 1(a); 205A.06, subd. 1).
  partisanOfficeTypes: ['governor', 'state-senate', 'state-house'],
  partyPrimaryExempt: false,
});

function stateOffice(partial: Parameters<typeof fixtureOffice>[1]): OfficeRef {
  return {
    state: 'MN',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    jurisdictionKind: 'state',
    ...partial,
  };
}

const HOUSE = stateOffice(STATE_HOUSE);
const SENATE = stateOffice(STATE_SENATE);
const GOV = stateOffice(GOVERNOR);
const PENSION: OfficeRef = {
  ...stateOffice({
    templateKey: 'pera-member-trustees',
    officeTypeId: 'pension-board',
    schedule: 'mn_pension_board',
    trackSet: 'mn_pension_board',
  }),
  partisan: null,
};
const CITY = fixtureOffice('MN', MUNICIPAL_OFFICES.cityNoPrimary, 'city without a primary');

const primary = (date: string, party: string | null): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function track(office: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = mnRules.filingTracks({ office, contest }).filter((t) => t.track === kind);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return only;
}

describe('Minnesota composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(mnRules.state).toBe('MN');
    expect(mnRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(mnRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(mnRules.holidays(2026)).toEqual(mnHolidays(2026));
  });

  it("the state's holidays move none of the cases the families left", async () => {
    // No family listed a case for the state test: every published date lies on a weekday no
    // holiday of 645.44 reaches, so each case gives the same tracks through the composed module
    // as through its own part alone on the federal list.
    await eachZone(() => {
      let checked = 0;
      for (const fixture of MN_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('MN', fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const dates = (tracks: readonly TrackOut[]) =>
            tracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value]);
          expect(
            dates(mnRules.filingTracks({ office, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(
            dates(
              partRulesForTest('MN', part).filingTracks({ office, contest: fixtureCase.contest }),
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
      for (const fixture of MN_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = mnRules
            .filingTracks({
              office: fixtureOffice('MN', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const office = fixtureOffice('MN', contest.office, contest.id);
          for (const out of mnRules.contests({ office, year: contest.year })) {
            const kinds = mnRules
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

  it('the 2026 primary filing period', async () => {
    await eachZone(() => {
      // The 2026 calendar: "Tuesday, May 19, 2026 Tuesday, June 2, 2026 Candidate filing period".
      const affidavit = track(HOUSE, primary('2026-08-11', 'republican'), 'party_primary');
      expect([affidavit.opensOn?.value, affidavit.closesOn.value]).toEqual([
        '2026-05-19',
        '2026-06-02',
      ]);
      // 204B.09, subd. 1(a): nominating petitions are filed in the same window.
      const petition = track(HOUSE, general('2026-11-03'), 'independent');
      expect([
        petition.opensOn?.value,
        petition.closesOn.value,
        petition.petitionDue?.value,
      ]).toEqual(['2026-05-19', '2026-06-02', '2026-06-02']);
    });
  });

  it('the 2026 period with no primary', async () => {
    await eachZone(() => {
      // 205.13, subd. 1a from 2026: the 112th to the 98th day before 3 November 2026.
      const filing = track(CITY, general('2026-11-03'), 'nonpartisan');
      expect([filing.opensOn?.value, filing.closesOn.value]).toEqual(['2026-07-14', '2026-07-28']);
    });
  });

  it('the windows count back from the election', async () => {
    await eachZone(() => {
      // Second Tuesdays in August, worked by hand: 9 August 2022, 13 August 2024, 11 August 2026.
      const cases = [
        ['2022-08-09', '2022-05-17', '2022-05-31'],
        ['2024-08-13', '2024-05-21', '2024-06-04'],
        ['2026-08-11', '2026-05-19', '2026-06-02'],
      ] as const;
      for (const [day, opens, closes] of cases) {
        expect([daysBefore(day, 84), daysBefore(day, 70)]).toEqual([opens, closes]);
        const t = track(HOUSE, primary(day, 'democratic_farmer_labor'), 'party_primary');
        expect([t.opensOn?.value, t.closesOn.value], day).toEqual([opens, closes]);
        expect(weekdayOf(t.closesOn.value)).toBe(TUESDAY);
      }
    });
  });

  it('the senate follows its cycle', async () => {
    await eachZone(() => {
      // Art. IV, secs. 3 and 4: two-year terms in the years ending in 0, four-year terms in the
      // years ending in 2 and 6; no Senate election in 2024 or 2028.
      const years = [2020, 2022, 2024, 2026, 2028, 2030, 2032];
      const elected = years.filter((year) => mnRules.contests({ office: SENATE, year }).length > 0);
      expect(elected).toEqual([2020, 2022, 2026, 2030, 2032]);
      expect(
        mnRules.contests({ office: SENATE, year: 2026 }).map((c) => [c.date, c.kind]),
      ).toContainEqual(['2026-11-03', 'general']);
    });
  });

  it('write-in requests are a track', async () => {
    await eachZone(() => {
      // 204B.09, subd. 3(a) from 2026: the 19th day before 3 November 2026 is 15 October.
      const writeIn = track(GOV, general('2026-11-03'), 'write_in');
      expect(writeIn.closesOn.value).toBe('2026-10-15');
      expect(writeIn.closesOn.citation.citation.length).toBeGreaterThan(0);
    });
  });

  it('the petition in lieu of the fee is an alternative', async () => {
    await eachZone(() => {
      // 204B.11, subd. 2(c): 500 signatures for a legislative office.
      const filing = track(HOUSE, primary('2026-08-11', 'republican'), 'party_primary');
      expect(filing.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'fixed', count: 500 }],
      ]);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = mnRules.holidays(2026).holidays;
      expect(holidays.length).toBe(11);
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      expect(mnRules.contests({ office: PENSION, year: 2026 })).toEqual([]);
      expect(mnRules.filingTracks({ office: PENSION, contest: general('2026-11-03') })).toEqual([]);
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
        const alone = partRulesForTest('MN', part, mnHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = mnRules.runPlan(officeTypeId, kind, '2026-06-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-06-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'MN');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
      expect(mnRules.runPlan('pension-board', null, '2026-06-01')).toBeNull();
    });
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    for (const kind of ['party_primary', 'independent'] as const) {
      const plan = mnRules.runPlan('state-house', kind, '2026-05-19');
      if (plan === null) {
        throw new Error(`no ${kind} run plan for state-house`);
      }
      assertRunPlanTemplate(plan, 'MN');
      expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['register_committee', null],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
    }
  });

  it('no computed date in a fixture', () => {
    // D-380: research's computed 2027 window and any 2028 date never become fixtures.
    for (const fixture of MN_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/2027-07-(1[3-9]|2[0-7])/);
      expect(text, fixture.source.url).not.toMatch(/20(2[89]|[3-9]\d)-\d\d-\d\d/);
    }
  });

  it('computes 2027 Minnesota township and odd-year municipal election dates and filing windows', () => {
    // March town general election (Minn. Stat. 205.075, subd. 1): 2nd Tuesday in March 2027 ->
    // 2027-03-09; affidavits (205.13, subd. 1a: 70 to 56 days prior) run 2026-12-29 to 2027-01-12.
    const marchTown = fixtureOffice('MN', MUNICIPAL_OFFICES.town, '2027 March town');
    expect(mnRules.contests({ office: marchTown, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-03-09',
    ]);
    const marchTrack = track(marchTown, general('2027-03-09'), 'nonpartisan');
    expect(marchTrack.opensOn?.value).toBe('2026-12-29');
    expect(marchTrack.closesOn.value).toBe('2027-01-12');
    expect(marchTrack.withdrawalDeadline?.value).toBe('2027-01-14');
    expect(
      mnRules.certificationDate({ office: marchTown, contest: general('2027-03-09') })?.value,
    ).toBe('2027-03-11');

    // Odd-year municipal primary (2nd Tuesday in August 2027 -> 2027-08-10) and general
    // (1st Tuesday after 1st Monday in November 2027 -> 2027-11-02): primary affidavits run
    // 2027-05-18 to 2027-06-01; no-primary affidavits run 2027-07-13 to 2027-07-27.
    const cityWithPrimary = fixtureOffice(
      'MN',
      MUNICIPAL_OFFICES.cityWithPrimary,
      '2027 city primary',
    );
    const primaryTrack = track(cityWithPrimary, primary('2027-08-10', null), 'nonpartisan');
    expect(primaryTrack.opensOn?.value).toBe('2027-05-18');
    expect(primaryTrack.closesOn.value).toBe('2027-06-01');

    const noPrimaryTrack = track(CITY, general('2027-11-02'), 'nonpartisan');
    expect(noPrimaryTrack.opensOn?.value).toBe('2027-07-13');
    expect(noPrimaryTrack.closesOn.value).toBe('2027-07-27');
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('MN', {
        templateKey: 'fixture-school-board',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        schedule: 'mn_school_unknown',
        trackSet: 'mn_school_nonpartisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(mnRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(mnRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of mnRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('MN', {
        templateKey: 'fixture-school-board',
        officeTypeId: 'school-board',
        jurisdictionKind: 'school_district',
        schedule: 'mn_school_general',
        trackSet: 'mn_school_nonpartisan',
        termYears: 4,
      });
      const years = [2026, 2027, 2028];
      expect(generalYears(mnRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(mnRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(mnRules, cited, years),
        );
      }
    });
  });
});

describe('result-derived cycles in the other uncited branches (D-942)', () => {
  it('a Three Rivers key with no cited years is elected in its derived cycle', async () => {
    await eachZone(() => {
      const office = fixtureRef('MN', {
        templateKey: 'fixture-three-rivers-commissioner',
        officeTypeId: 'special-district-board',
        jurisdictionKind: 'special_district',
        schedule: 'mn_district_three_rivers',
        trackSet: 'mn_district_nonpartisan',
        termYears: 6,
      });
      const derived = withDerivedCycle(office, fixtureDerivedCycle(2024, 4));
      expect(generalYears(mnRules, office, [2026, 2028])).toEqual([]);
      expect(generalYears(mnRules, derived, [2026, 2028])).toEqual([2028]);
    });
  });
});
