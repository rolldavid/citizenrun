// Colorado's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (C.R.S. 24-11-101), and the state brief's cases through the composed
// module. Every expected date is written by hand from the cited sections and the published
// calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CO_COUNTIES_DECLARED_RULES } from '../__fixtures__/co/counties/declarations.ts';
import { GILPIN_OFFICES } from '../__fixtures__/co/counties/offices.ts';
import {
  CO_COURTS_DECLARED_RULES,
  CO_COURTS_STATUTE_CASES,
  COURT_OFFICES,
} from '../__fixtures__/co/courts/index.ts';
import { CO_FIXTURES } from '../__fixtures__/co/index.ts';
import { CO_SCHOOLS_DECLARED_RULES } from '../__fixtures__/co/schools/index.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { coRules } from './co.ts';
import { coCountiesPart } from './co/counties.ts';
import { coCourtsPart, DENVER_COUNTY_COURT_KEY } from './co/courts.ts';
import { coHolidays } from './co/holidays.ts';
import { coMunicipalPart } from './co/municipal.ts';
import { coPartyPart } from './co/party.ts';
import { coSchoolsPart } from './co/schools.ts';
import { coSpecialDistrictsPart } from './co/special-districts.ts';
import { coStatewidePart } from './co/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  coStatewidePart,
  coCountiesPart,
  coMunicipalPart,
  coSchoolsPart,
  coSpecialDistrictsPart,
  coCourtsPart,
  coPartyPart,
] as const;

/** The published calendars with the courts' statute cases that make up three years (D-967). */
const fixtures: readonly RulesFixture[] = [...CO_FIXTURES, ...CO_COURTS_STATUTE_CASES];

/**
 * The statewide family's declarations, as its test wrote them. The party petition's last day is
 * the later of the third Tuesday in March and the 75th day after the first business day in
 * January (1-4-801(5)(a)), extended off a weekend or holiday (1-1-106(4)); 1 January 2038 is a
 * Friday, its first business day Monday 4 January, the 75th day after Saturday 20 March (later than
 * Tuesday 16 March), moved to Monday 22 March. The unaffiliated petition (117th day before the
 * general, a Thursday from 8 to 14 July) and the write-in affidavit (67th day before the primary, a
 * Friday from 18 to 24 April; 110th before the general, a Thursday from 15 to 21 July) never meet a
 * holiday of 24-11-101.
 */
const STATEWIDE_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'co.co_major_party.party_primary',
    trackSet: 'co_major_party',
    track: 'party_primary',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2038, field: 'closesOn', unrolled: '2038-03-20', expected: '2038-03-22' },
      reason:
        'The later of the third Tuesday in March and the 75th day after the first business day in January moves off a weekend under 1-1-106(4); the 2022, 2024 and 2026 published dates (15 March, 19 March, 18 March) fell on business days.',
    },
  },
  {
    id: 'co.co_major_party.independent',
    trackSet: 'co_major_party',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The 117th day before the general election (2 to 8 November) is a Thursday from 8 to 14 July, and no Colorado legal holiday (24-11-101) falls in that range.',
    },
  },
  {
    id: 'co.co_major_party.write_in',
    trackSet: 'co_major_party',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The 67th day before the primary is a Friday from 18 to 24 April and the 110th before the general election a Thursday from 15 to 21 July; no Colorado legal holiday (24-11-101) falls in either range.',
    },
  },
];

/** The union of the families' declarations (municipal, special districts and party declare none). */
const declaredRules: readonly RuleDeclaration[] = [
  ...STATEWIDE_DECLARED_RULES,
  ...CO_COUNTIES_DECLARED_RULES,
  ...CO_SCHOOLS_DECLARED_RULES,
  ...CO_COURTS_DECLARED_RULES,
];

runStateRulesSuite({
  state: 'CO',
  rules: coRules,
  fixtures,
  declaredRules,
  // The Secretary of State (the owner's saved copies), the statutes' publisher, and the county and
  // municipal election authorities whose calendars the families fixtured.
  officialHosts: [
    'coloradosos.gov',
    'www.coloradosos.gov',
    'olls.info',
    'leg.colorado.gov',
    'fremontcountyco.gov',
    'elbertcounty-co.gov',
    'larimer.org',
    'bouldercounty.gov',
    'wellingtoncolorado.gov',
    'townoflyons.com',
  ],
  // Nominated at the primary by assembly or petition (1-4-102) or by an unaffiliated petition. The
  // Lieutenant Governor (named by the governor candidate, 1-4-502(3)(a)) is left out, with its own
  // case in the statewide family's test; judges stand for retention with no party.
  partisanOfficeTypes: [
    'governor',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'state-senate',
    'state-house',
    ...new Set(GILPIN_OFFICES.map((office) => office.officeTypeId)),
    'university-regent',
  ],
  partyPrimaryExempt: false,
});

/** The holidays each family's own test ran its part on. */
function familyRules(trackSet: string) {
  const part = PARTS.find((p) => p.trackSets.includes(trackSet));
  if (part === undefined) {
    throw new Error(`no part answers ${trackSet}`);
  }
  return part === coStatewidePart
    ? partRulesForTest('CO', part, coHolidays)
    : partRulesForTest('CO', part);
}

function fixtureContests(): readonly { office: OfficeRef; contest: ContestRef; id: string }[] {
  const out: { office: OfficeRef; contest: ContestRef; id: string }[] = [];
  for (const fixture of fixtures) {
    for (const fixtureCase of fixture.cases) {
      out.push({
        office: fixtureOffice('CO', fixtureCase.office, fixtureCase.id),
        contest: fixtureCase.contest,
        id: fixtureCase.id,
      });
    }
    for (const contest of fixture.contests) {
      const office = fixtureOffice('CO', contest.office, contest.id);
      for (const out2 of coRules.contests({ office, year: contest.year })) {
        out.push({
          office,
          contest: { date: out2.date, kind: out2.kind, party: out2.party },
          id: contest.id,
        });
      }
    }
  }
  return out;
}

describe('Colorado composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(coRules.state).toBe('CO');
    expect(coRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(coRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(coRules.holidays(2026)).toEqual(coHolidays(2026));
  });

  it("the state's holidays move none of the cases the families left", async () => {
    // No family listed a case for the state test: each case gives the same tracks through the
    // composed module as through its own part on the holidays its family test used.
    await eachZone(() => {
      let checked = 0;
      for (const fixture of fixtures) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('CO', fixtureCase.office, fixtureCase.id);
          const dates = (tracks: readonly TrackOut[]) =>
            tracks.map((t) => [
              t.track,
              t.opensOn?.value ?? null,
              t.closesOn.value,
              t.petitionDue?.value ?? null,
            ]);
          expect(
            dates(coRules.filingTracks({ office, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(
            dates(
              familyRules(fixtureCase.office.trackSet).filingTracks({
                office,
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
      for (const { office, contest, id } of fixtureContests()) {
        const kinds = coRules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
        checked += 1;
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('every run plan of the composed module passes the shared check', () => {
    const kinds: readonly (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      'incumbent',
      null,
    ];
    let checked = 0;
    for (const part of PARTS) {
      for (const type of part.runPlanOfficeTypes) {
        for (const track of kinds) {
          for (const on of ['2026-12-07', '2027-06-01']) {
            const plan = coRules.runPlan(type, track, on);
            if (plan !== null) {
              assertRunPlanTemplate(plan, 'CO');
              checked += 1;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('the major-party petition route carries the note on both routes', () => {
    // 1-4-102: "All candidates for nominations to be made at any primary election shall be placed
    // on the primary election ballot either by certificate of designation by assembly or by
    // petition."
    const plan = coRules.runPlan('county-commission', 'party_primary', '2026-12-07');
    expect(plan).not.toBeNull();
    const step = plan?.steps.find((s) => s.id === 'collect_signatures');
    expect(step?.note?.quote ?? '').toContain(
      'certificate of designation by assembly or by petition',
    );
    expect(step?.note?.ruleCitation).toBe('C.R.S. 1-4-102');
  });

  it('special districts elect in odd years only, in May', () => {
    // 1-13.5-111(1): the regular special district election on the Tuesday after the first Monday
    // in May of each odd-numbered year: 4 May 2027 and 8 May 2029.
    const office: OfficeRef = {
      state: 'CO',
      templateKey: 'fire-protection-district-board',
      officeTypeId: 'fire-district-board',
      jurisdictionKind: 'special_district',
      countyGeoid: null,
      partisan: false,
      schedule: 'co_district_regular',
      trackSet: 'co_district_self_nomination',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    const days = (year: number) => coRules.contests({ office, year }).map((c) => [c.date, c.kind]);
    expect([days(2026), days(2027), days(2028), days(2029)]).toEqual([
      [],
      [['2027-05-04', 'general']],
      [],
      [['2029-05-08', 'general']],
    ]);
  });
});

// The courts' statute pass through the composed module (D-942, D-950): every justice and
// judge outside Denver's county court stands for retention under Colo. Const. art. VI, sec. 25, on
// the general election ballot of each even year (1-4-201); Denver's county judges under Denver
// Charter 4.1.5. Colorado elects no judge in a contested election, so no contested cycle is tested.
describe('Colorado statute pass, composed rules', () => {
  const courtOffices = COURT_OFFICES.map((office) =>
    fixtureOffice('CO', office, `statute-pass-${office.templateKey}`),
  );
  const denver: OfficeRef = {
    state: 'CO',
    templateKey: DENVER_COUNTY_COURT_KEY,
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: false,
    schedule: 'co_court_retention',
    trackSet: 'co_court_retention',
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
  // The general election (the Tuesday after the first Monday in November), the declaration's first
  // day (six months before, a Sunday moved to the Monday under 1-1-106(4); the 2026 calendar gives
  // 4 May) and its last day (three months before, always a Monday; the 2026 calendar gives 3 August).
  const YEARS = [
    { year: 2022, general: '2022-11-08', opens: '2022-05-09', closes: '2022-08-08' },
    { year: 2024, general: '2024-11-05', opens: '2024-05-06', closes: '2024-08-05' },
    { year: 2026, general: '2026-11-03', opens: '2026-05-04', closes: '2026-08-03' },
  ] as const;

  it('retention contests are retention', () => {
    for (const office of courtOffices) {
      for (const { year, general, opens, closes } of YEARS) {
        const contests = coRules.contests({ office, year });
        expect(
          contests.map((c) => [c.date, c.kind, c.party, c.electsOutright]),
          `${office.templateKey} ${String(year)}`,
        ).toEqual([[general, 'retention', null, false]]);
        const tracks = coRules.filingTracks({
          office,
          contest: { date: general, kind: 'retention', party: null },
        });
        expect(
          tracks.map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value]),
          `${office.templateKey} ${String(year)}`,
        ).toEqual([['incumbent', opens, closes]]);
        expect(tracks[0]?.whereToFile?.value).toBe('the secretary of state');
      }
    }
  });

  it('no retention without an anchored year', () => {
    // No general election is held in an odd year (1-4-201), so no retention question.
    for (const office of [...courtOffices, denver]) {
      for (const year of [2023, 2025, 2027]) {
        expect(coRules.contests({ office, year }), `${office.templateKey} ${String(year)}`).toEqual(
          [],
        );
      }
    }
  });

  it('a general on the retention date files no declaration', () => {
    for (const office of [...courtOffices, denver]) {
      expect(
        coRules.filingTracks({
          office,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
        office.templateKey,
      ).toEqual([]);
    }
  });

  it("a Denver county judge files the declaration with Denver's Election Commission", () => {
    // Denver Charter 4.1.5: "not more than six months nor less than three months prior to the next
    // biennial November state election"; the last day is three months before, a Monday, and no text
    // read moves the Sunday first day, so it is not known.
    expect(
      coRules.contests({ office: denver, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2026-11-03', 'retention', null]]);
    const tracks = coRules.filingTracks({
      office: denver,
      contest: { date: '2026-11-03', kind: 'retention', party: null },
    });
    expect(
      tracks.map((t) => [
        t.track,
        t.opensOn,
        t.closesOn.value,
        t.closesOn.citation.citation,
        t.whereToFile?.value,
      ]),
    ).toEqual([
      [
        'incumbent',
        null,
        '2026-08-03',
        'Denver Charter 4.1.5',
        'the Election Commission of the City and County of Denver',
      ],
    ]);
  });
});
