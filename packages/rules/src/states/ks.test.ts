// Kansas's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (the legal holidays of K.S.A. 35-107(a)), and Kansas cases through the
// composed module. Every expected date is written by hand from the cited sections and the
// calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  KS_FIXTURES,
  KS_MUNICIPAL_FIXTURES,
  KS_SCHOOLS_DECLARED_RULES,
  KS_SPECIAL_DISTRICTS_DECLARED_RULES,
  KS_STATE_TEST_CASES,
} from '../__fixtures__/ks/index.ts';
import { SALINE_2024_OFFICERS } from '../__fixtures__/ks/counties/offices.ts';
import { SALINE_COMMITTEE } from '../__fixtures__/ks/party/offices.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { ksRules } from './ks.ts';
import { KS_COUNTY_PARTISAN, ksCountiesPart } from './ks/counties.ts';
import { KS_COURT_PARTISAN, ksCourtsPart } from './ks/courts.ts';
import { KS_HOLIDAYS_FIRST_YEAR, ksHolidays } from './ks/holidays.ts';
import { KS_MUNI_CITY_FILING, KS_MUNI_TOWNSHIP_FILING, ksMunicipalPart } from './ks/municipal.ts';
import { KS_PARTY_PRECINCT_TRACKS, ksPartyPart } from './ks/party.ts';
import { ksSchoolsPart } from './ks/schools.ts';
import { ksSpecialDistrictsPart } from './ks/special-districts.ts';
import { KS_PARTISAN, ksStatewidePart } from './ks/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  ksStatewidePart,
  ksCountiesPart,
  ksMunicipalPart,
  ksSchoolsPart,
  ksSpecialDistrictsPart,
  ksCourtsPart,
  ksPartyPart,
] as const;

/** The fixture case `id`. */
function caseOf(id: string) {
  const found = KS_FIXTURES.flatMap((fixture) => fixture.cases).find(
    (fixtureCase) => fixtureCase.id === id,
  );
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

/** The office of the fixture case `id`, as the composed module receives it. */
function officeOf(id: string): OfficeRef {
  return fixtureOffice('KS', caseOf(id).office, id);
}

/** June 1, 2024 was a Saturday: K.S.A. 25-205(a) moves the deadline to the next business day. */
function rolledJuneFirst(id: string, trackSet: string, caseId: string): RuleDeclaration {
  return {
    id,
    trackSet,
    track: 'party_primary',
    rolled: {
      caseId,
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  };
}

/** The Monday before the first Tuesday of August (K.S.A. 25-305(b)), from July 31 to August 6. */
function neverRolls(
  trackSet: string,
  fields: readonly ('closesOn' | 'petitionDue')[],
): RuleDeclaration {
  return {
    id: `ks.${trackSet}.independent`,
    trackSet,
    track: 'independent',
    rolled: {
      never: true,
      fields,
      reason:
        'Noon on the Monday before the first Tuesday of August (K.S.A. 25-305(b)): always a Monday from July 31 to August 6. No holiday of K.S.A. 35-107(a) falls in that range: the summer has only Independence Day, July 4, and the next is Labor Day, the first Monday in September.',
    },
  };
}

/**
 * The union of the families' declarations, in the family order. Every family declared on rolls
 * over a weekend or on a range no holiday reaches, so each declaration holds on Kansas's own list
 * as written by the family.
 */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide (the family test already runs on Kansas's holidays).
  rolledJuneFirst('ks.ks_partisan.party_primary', KS_PARTISAN, 'ks-2024-senate-declaration'),
  neverRolls(KS_PARTISAN, ['closesOn']),
  // Counties.
  rolledJuneFirst(
    'ks.ks_county_partisan.party_primary',
    KS_COUNTY_PARTISAN,
    'ks-2024-county-clerk-primary',
  ),
  neverRolls(KS_COUNTY_PARTISAN, ['closesOn', 'petitionDue']),
  // Municipal: the city declaration rolled over Sunday, June 1, 2025.
  {
    id: 'ks.ks_muni_city_filing.nonpartisan',
    trackSet: KS_MUNI_CITY_FILING,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ks-2025-city-declaration-mayor',
      field: 'closesOn',
      unrolled: '2025-06-01',
      direction: 'next_business_day',
    },
  },
  rolledJuneFirst(
    'ks.ks_muni_township_filing.party_primary',
    KS_MUNI_TOWNSHIP_FILING,
    'ks-2024-township-party-trustee-democratic',
  ),
  neverRolls(KS_MUNI_TOWNSHIP_FILING, ['closesOn', 'petitionDue']),
  // Schools.
  ...KS_SCHOOLS_DECLARED_RULES,
  // Special districts.
  ...KS_SPECIAL_DISTRICTS_DECLARED_RULES,
  // Courts.
  rolledJuneFirst(
    'ks.ks_court_partisan.party_primary',
    KS_COURT_PARTISAN,
    'ks-2024-district-judge-district-18-primary',
  ),
  neverRolls(KS_COURT_PARTISAN, ['closesOn', 'petitionDue']),
  // Party.
  rolledJuneFirst(
    'ks.ks_party_precinct.party_primary',
    KS_PARTY_PRECINCT_TRACKS,
    'ks-2024-primary-douglasCommittee',
  ),
];

/** The hosts of the Secretary of State, the Revisor of Statutes and the county election offices. */
const OFFICIAL_HOSTS = [
  'sos.ks.gov',
  'ksrevisor.gov',
  'sedgwickcounty.org',
  'salinecountyks.gov',
  'finneycounty.org',
  'dgcoks.gov',
  'labettecounty.com',
  'jocoelection.org',
];

const SUITE: StateSuiteInput = {
  state: 'KS',
  rules: ksRules,
  fixtures: KS_FIXTURES,
  declaredRules,
  officialHosts: OFFICIAL_HOSTS,
  // The statewide family's partisan office types, the county officers of the 2024 fixture, the
  // district judges of the fourteen districts that elect them, the township officers and the State
  // Board of Education. City, school, college and water district offices are nonpartisan, and a
  // precinct committee member has no independent filer.
  partisanOfficeTypes: [
    ...new Set([
      'governor',
      'statewide-executive-other',
      'secretary-of-state',
      'attorney-general',
      'state-treasurer',
      'insurance-commissioner',
      'state-senate',
      'state-house',
      'us-house',
      'us-senate',
      ...SALINE_2024_OFFICERS.map((office) => office.officeTypeId),
      'township-board',
      'township-officer',
      'state-education-board',
      'trial-judge',
    ]),
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of KS_FIXTURES) {
    for (const fixtureCase of fixture.cases) {
      out.push({
        id: fixtureCase.id,
        tracks: ksRules.filingTracks({
          office: fixtureOffice('KS', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        }),
      });
    }
    for (const contest of fixture.contests) {
      const target = fixtureOffice('KS', contest.office, contest.id);
      for (const found of ksRules.contests({ office: target, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${String(found.party)}`,
          tracks: ksRules.filingTracks({
            office: target,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

function trackRows(office: OfficeRef, contest: ContestRef) {
  return ksRules
    .filingTracks({ office, contest })
    .map((t) => [
      t.track,
      t.opensOn?.value ?? null,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.petitionDue?.value ?? null,
    ]);
}

describe('Kansas composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(ksRules.state).toBe('KS');
    expect(ksRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(ksRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(ksRules.holidays(2026)).toEqual(ksHolidays(2026));
    // The template's county_pay is not chapter-wide, and no family part gives countyPay.
    expect(PARTS.filter((part) => part.countyPay !== undefined)).toEqual([]);
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 8, counties 3, municipal 6, schools 9, special districts 6, courts 6, party 3.
      expect([KS_FIXTURES.length, KS_MUNICIPAL_FIXTURES.length]).toEqual([41, 6]);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case: every published move was over a weekend (June 1, 2024, a Saturday;
      // June 1, 2025, a Sunday), which both lists treat alike.
      expect(KS_STATE_TEST_CASES).toEqual([]);
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // The 2020 fixtures (statewide, party) need the 2019 calendar, which the state's list serves
      // (K.S.A. 35-107 from 2019); the federal list starts in 2021.
      expect(KS_HOLIDAYS_FIRST_YEAR).toBe(2019);
      expect(() => ksRules.holidays(2018)).toThrow(RangeError);
      expect(caseOf('ks-2020-house-declaration').expect[0]?.closesOn).toBe('2020-06-01');
      // The two moved dates the families fixtured, through the composed module.
      expect(caseOf('ks-2024-senate-declaration').expect[0]?.closesOn).toBe('2024-06-03');
      expect(
        trackRows(officeOf('ks-2024-senate-declaration'), {
          date: '2024-08-06',
          kind: 'primary',
          party: 'republican',
        })[0],
      ).toEqual(['party_primary', null, '2024-06-03', '12:00', null]);
      // Juneteenth is on the federal list and not on Kansas's; no Kansas deadline reaches June 19.
      expect(federalHolidays(2024).map((h) => h.date)).toContain('2024-06-19');
      expect(ksRules.holidays(2024).holidays.map((h) => h.date)).not.toContain('2024-06-19');
      // K.S.A. 35-107(a): no holiday from July 31 to August 6, where every independent deadline
      // falls, in any year the calendar serves.
      for (let year = KS_HOLIDAYS_FIRST_YEAR; year <= 2100; year += 1) {
        const dates = ksRules.holidays(year).holidays.map((h) => h.date.slice(5));
        expect(
          dates.filter((d) => d >= '07-31' && d <= '08-06'),
          String(year),
        ).toEqual([]);
        expect(
          dates.filter((d) => d >= '06-01' && d <= '06-03'),
          String(year),
        ).toEqual([]);
      }
    });
  });

  it('a write-in deadline on Columbus Day stays where it falls', async () => {
    await eachZone(() => {
      // K.S.A. 25-305(g): noon on the fourth Monday before the general of 3 November 2026, Monday
      // 12 October, Columbus Day (K.S.A. 35-107(a)); the section moves no date.
      expect(ksRules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-10-12');
      const house = officeOf('ks-2026-house-declaration');
      const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      expect(trackRows(house, general)).toEqual([
        ['independent', null, '2026-08-03', '12:00', null],
        ['write_in', null, '2026-10-12', '12:00', null],
      ]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(100);
    });
  });

  it('the 2028 cycle of a state office', async () => {
    await eachZone(() => {
      // K.S.A. 25-203: the primary on the first Tuesday of August, 1 August 2028; 25-101(a): the
      // general on the Tuesday succeeding the first Monday in November, 7 November 2028. The House
      // every even year. 25-205(a): declarations by noon on June 1 (a Thursday in 2028, unmoved);
      // 25-305(b): an independent by noon on the Monday before the primary, 31 July; 25-305(g): a
      // write-in by noon on the fourth Monday before each election, 10 July and 16 October.
      const house = officeOf('ks-2026-house-declaration');
      expect(
        ksRules
          .contests({ office: house, year: 2028 })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
      ).toEqual([
        ['2028-08-01', 'primary', 'democratic', false],
        ['2028-08-01', 'primary', 'republican', false],
        ['2028-11-07', 'general', null, false],
      ]);
      expect(
        trackRows(house, { date: '2028-08-01', kind: 'primary', party: 'republican' }),
      ).toEqual([
        ['party_primary', null, '2028-06-01', '12:00', null],
        ['write_in', null, '2028-07-10', '12:00', null],
      ]);
      expect(trackRows(house, { date: '2028-11-07', kind: 'general', party: null })).toEqual([
        ['independent', null, '2028-07-31', '12:00', null],
        ['write_in', null, '2028-10-16', '12:00', null],
      ]);
    });
  });

  it('a precinct committee member is elected at the primary', async () => {
    await eachZone(() => {
      // K.S.A. 25-3801(a): elected at the primary of each even year, the first Tuesday of August;
      // the declaration by noon on June 1 (25-205(a)); 2027 has no contest.
      const precinct = fixtureOffice('KS', SALINE_COMMITTEE, 'precinct committee');
      expect(
        ksRules.contests({ office: precinct, year: 2028 }).map((c) => [c.date, c.kind]),
      ).toEqual([['2028-08-01', 'primary']]);
      expect(ksRules.contests({ office: precinct, year: 2027 })).toEqual([]);
      expect(
        trackRows(precinct, { date: '2028-08-01', kind: 'primary', party: 'republican' }),
      ).toEqual([['party_primary', null, '2028-06-01', '12:00', null]]);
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
        const alone = partRulesForTest('KS', part, ksHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-01-10', '2024-05-01', '2025-12-15', '2026-05-01', '2027-12-15']) {
            for (const kind of tracks) {
              const template = ksRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'KS');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2028 calendar of Kansas's is published, so no fixture holds a 2028 date.
    for (const fixture of KS_FIXTURES) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
