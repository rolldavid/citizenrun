import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MO_PARTY_FIXTURES, MO_PARTY_STATE_TEST_CASES } from '../../__fixtures__/mo/party/index.ts';
import { SCOTT_COMMITTEE } from '../../__fixtures__/mo/party/offices.ts';
import { weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  COUNTY_COMMITTEE_KEY,
  DECLARATION_CLOSES,
  DECLARATION_OPENS,
  ELECTION_AUTHORITY,
  ELECTED_AT_PRIMARY,
  ELECTED_EACH_PRIMARY,
  ELECTED_GUBERNATORIAL,
  FEE_JACKSON,
  FEE_ST_LOUIS,
  FIRST_SERVED_YEAR,
  JACKSON_COUNTY_GEOID,
  MO_PARTY_COMMITTEE,
  MO_PARTY_COMMITTEE_GUBERNATORIAL,
  MO_PARTY_COMMITTEE_TRACKS,
  NO_FEE,
  PARTY_OFFICE_TYPE,
  PETITION_IN_LIEU,
  RESIDENCY,
  ST_LOUIS_COMMITTEE_KEY,
  ST_LOUIS_YEARS,
  WRITE_IN_COMMITTEES,
  WRITE_IN_DEADLINE,
  isGubernatorialYear,
  moPartyPart,
  primaryDay,
} from './party.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MO', moPartyPart);

/** Scott County's committee, as the 2024 and 2026 fixtures run it. */
const scott: OfficeRef = fixtureOffice('MO', SCOTT_COMMITTEE, 'scott committee');
/** Jackson County's committee: the twenty-five dollar fee of RSMo 115.611.2(2). */
const jackson: OfficeRef = { ...scott, countyGeoid: JACKSON_COUNTY_GEOID };
/** St. Louis County's committee: the primary before each gubernatorial election. */
const stLouisCounty: OfficeRef = {
  ...scott,
  templateKey: ST_LOUIS_COMMITTEE_KEY,
  schedule: MO_PARTY_COMMITTEE_GUBERNATORIAL,
  termYears: 4,
  countyGeoid: '29189',
};
/** The City of St. Louis's committee, on the same entry. */
const stLouisCity: OfficeRef = { ...stLouisCounty, countyGeoid: '29510' };

const declaration: RuleDeclaration = {
  id: 'mo.mo_party_committee.party_primary',
  trackSet: MO_PARTY_COMMITTEE_TRACKS,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn', 'closesOn'],
    reason:
      'The window opens on the last Tuesday in February, from February 22 to 29, and closes on the last Tuesday in March, from March 25 to 31; no legal holiday of the state or the federal list falls on a Tuesday in those weeks, so neither date can move.',
  },
};

const SUITE: StateSuiteInput = {
  state: 'MO',
  rules,
  fixtures: MO_PARTY_FIXTURES,
  declaredRules: [declaration],
  officialHosts: ['www.carrollcountymo.gov', 'www.scottcountymo.com', 'www.stlouis-mo.gov'],
  // A committee member is chosen at the party's primary only: no independent filer exists.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

/** Every contest the fixtures hold, as the rules give it, with each office the part answers. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return MO_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('MO', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

function primary(year: number): ContestRef {
  return { date: primaryDay(year), kind: 'primary', party: null };
}

describe('Missouri party part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(MO_PARTY_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkCyclesPresent,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/mo/party.yaml names each id.
    expect(moPartyPart.family).toBe('party');
    expect(moPartyPart.schedules).toEqual([MO_PARTY_COMMITTEE, MO_PARTY_COMMITTEE_GUBERNATORIAL]);
    expect(moPartyPart.trackSets).toEqual([MO_PARTY_COMMITTEE_TRACKS]);
    for (const id of [...moPartyPart.schedules, ...moPartyPart.trackSets]) {
      expect(id).toMatch(/^mo_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(moPartyPart.schedules);
    expect(rules.trackSets).toEqual(moPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      expect(contests).toHaveLength(3);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary', 'write_in']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(moPartyPart.runPlanOfficeTypes).toEqual([PARTY_OFFICE_TYPE]);
    const plan = rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2026-02-24');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'MO');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      expect(
        plan.steps.filter((s) => s.note !== null).map((s) => [s.id, s.note?.ruleCitation]),
      ).toEqual([
        ['check_eligibility', RESIDENCY.citation],
        ['prepare_declaration', ELECTION_AUTHORITY.citation],
        ['pay_filing_fee', expect.stringContaining('RSMo 115.611.3 and 115.357.3')],
        ['file_paperwork', DECLARATION_CLOSES.citation],
      ]);
    }
    // Every other track and null take the generic template; so do other types and earlier dates.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(PARTY_OFFICE_TYPE, track, '2026-02-24')).toBeNull();
    }
    expect(rules.runPlan('party-committee', 'party_primary', '2026-02-24')).toBeNull();
    expect(rules.runPlan(PARTY_OFFICE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
  });

  it('committee seats at the August primary', async () => {
    // The 2026 fixture: Scott County's committees on the primary of 4 August 2026, one contest whose
    // party is the office's (PIPE-expand step 8), elected outright (RSMo 115.613.1).
    expect(ELECTED_AT_PRIMARY.quote).toContain('shall be members of the county or city committee');
    await eachZone(() => {
      const [contest, ...rest] = rules.contests({ office: scott, year: 2026 });
      expect(rest).toEqual([]);
      expect(contest).toEqual({
        date: '2026-08-04',
        kind: 'primary',
        party: null,
        dateCitation: expect.objectContaining({ citation: 'RSMo 115.121.2' }) as unknown,
        electsOutright: true,
      });
      const tracks = rules.filingTracks({ office: scott, contest: primary(2026) });
      expect(tracks.map((t) => t.track)).toContain('party_primary');
    });
  });

  it('every other county elects at each primary', async () => {
    expect(ELECTED_EACH_PRIMARY.quote).toContain('shall be elected at each primary election');
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        expect(
          rules.contests({ office: scott, year }).map((c) => c.date),
          String(year),
        ).toEqual(year % 2 === 0 ? [primaryDay(year)] : []);
      }
    });
    // Worked by hand from RSMo 115.121.2: 7 August 2028 and 5 August 2030 are the first Mondays.
    expect([primaryDay(2028), primaryDay(2030)]).toEqual(['2028-08-08', '2030-08-06']);
  });

  it('the City of St. Louis and St. Louis County elect before each gubernatorial election', async () => {
    // RSMo 115.609; the City's election board gives the years 2028, 2032: every fourth year from 2024.
    expect(ELECTED_GUBERNATORIAL.quote).toContain(
      'immediately preceding each gubernatorial election',
    );
    expect(ST_LOUIS_YEARS.quote).toContain('every four years: in 2028, 2032');
    await eachZone(() => {
      for (const office of [stLouisCounty, stLouisCity]) {
        for (let year = FIRST_SERVED_YEAR; year <= 2033; year += 1) {
          const want = year === 2024 || year === 2028 || year === 2032 ? [primaryDay(year)] : [];
          expect(
            rules.contests({ office, year }).map((c) => c.date),
            `${String(office.countyGeoid)} ${String(year)}`,
          ).toEqual(want);
          expect(isGubernatorialYear(year)).toBe(want.length === 1);
        }
      }
    });
  });

  it('the 2026 filing window opens and closes at the stated hours', () => {
    const [track] = rules.filingTracks({ office: scott, contest: primary(2026) });
    expect(track?.track).toBe('party_primary');
    expect(track?.opensOn).toEqual({ value: '2026-02-24', citation: DECLARATION_OPENS });
    expect(track?.closesOn).toEqual({ value: '2026-03-31', citation: DECLARATION_CLOSES });
    expect(track?.closesTime).toEqual({ value: '17:00', citation: DECLARATION_CLOSES });
    // The opening hour is in the cited text and has no field: 8:00 a.m.
    expect(DECLARATION_OPENS.quote).toContain('8:00 a.m. on the last Tuesday in February');
    expect(DECLARATION_CLOSES.quote).toContain('5:00 p.m. on the last Tuesday in March');
    expect(track?.whereToFile).toEqual({
      value: 'County or city election authority',
      citation: ELECTION_AUTHORITY,
    });
    expect([track?.signatures?.value, track?.petitionDue, track?.withdrawalDeadline]).toEqual([
      { kind: 'none' },
      null,
      null,
    ]);
  });

  it('the last Tuesday in February of a leap year', () => {
    // A rule test of the statute's words, not a fixture: the last Tuesday in February 2028 is the
    // 29th, and the last Tuesday in March 2028 the 28th (RSMo 115.349.2, 115.611.4).
    const [track] = rules.filingTracks({ office: scott, contest: primary(2028) });
    expect(track?.opensOn?.value).toBe('2028-02-29');
    expect(track?.closesOn.value).toBe('2028-03-28');
  });

  it('the fee has a petition alternative', () => {
    const feeAndAlternatives = (office: OfficeRef) => {
      const [track] = rules.filingTracks({ office, contest: primary(2024) });
      return {
        fee: track?.fee,
        alternatives: track?.alternatives.map((a) => [
          a.kind,
          a.signatures.value,
          a.signatures.citation,
        ]),
      };
    };
    const petition = [
      'petition_in_lieu_of_fee',
      { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
      PETITION_IN_LIEU,
    ];
    // RSMo 115.611.2(1): one hundred dollars in the City of St. Louis and St. Louis County.
    for (const office of [stLouisCounty, stLouisCity]) {
      expect(feeAndAlternatives(office)).toEqual({
        fee: { value: { kind: 'fixed', cents: 10_000 }, citation: FEE_ST_LOUIS },
        alternatives: [petition],
      });
    }
    // RSMo 115.611.2(2): twenty-five dollars in Jackson County, as its clerk states it.
    expect(feeAndAlternatives(jackson)).toEqual({
      fee: { value: { kind: 'fixed', cents: 2_500 }, citation: FEE_JACKSON },
      alternatives: [petition],
    });
    // RSMo 115.611.2(3): no fee anywhere else, so no petition in its place.
    expect(feeAndAlternatives(scott)).toEqual({
      fee: { value: { kind: 'none' }, citation: NO_FEE },
      alternatives: [],
    });
    expect(FEE_JACKSON.sourceUrl).toMatch(/^https:\/\/www\.jacksongov\.org\//);
  });

  it('a write-in candidate files by 5:00 p.m. on the second Friday before the primary', async () => {
    // RSMo 115.453(4), and (5): a party committee's write-in candidate needs no separate plurality.
    expect(WRITE_IN_COMMITTEES.quote).toContain(
      'Except for candidates for political party committees',
    );
    await eachZone(() => {
      for (const [year, friday] of [
        [2022, '2022-07-22'],
        [2024, '2024-07-26'],
        [2026, '2026-07-24'],
      ] as const) {
        const writeIn = rules
          .filingTracks({ office: scott, contest: primary(year) })
          .find((t) => t.track === 'write_in');
        expect(writeIn?.closesOn).toEqual({ value: friday, citation: WRITE_IN_DEADLINE });
        expect(weekdayOf(friday)).toBe(5);
        expect(writeIn?.closesTime?.value).toBe('17:00');
        expect([writeIn?.opensOn, writeIn?.fee?.value, writeIn?.signatures?.value]).toEqual([
          null,
          { kind: 'none' },
          { kind: 'none' },
        ]);
      }
    });
  });

  it('a contest other than the primary has no track and no certification', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    for (const office of [scott, stLouisCounty]) {
      expect(rules.filingTracks({ office, contest: general })).toEqual([]);
      expect(rules.certificationDate({ office, contest: general })).toBeNull();
      expect(rules.certificationDate({ office, contest: primary(2024) })).toBeNull();
    }
    expect(scott.templateKey).toBe(COUNTY_COMMITTEE_KEY);
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MO', year, holidays: [] });
    expect(() =>
      moPartyPart.contests({ office: { ...scott, schedule: 'mo_primary' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('MO party: unknown schedule mo_primary'));
    expect(() =>
      moPartyPart.filingTracks(
        { office: { ...scott, trackSet: 'mo_partisan' }, contest: primary(2026) },
        holidays,
      ),
    ).toThrow(new RangeError('MO party: unknown track set mo_partisan'));
    expect(() => rules.contests({ office: scott, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: stLouisCity, year: 2101 })).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // Missouri's wave-dates row is computed from statute (2027-12-14): never a fixture (D-380).
    const text = JSON.stringify(MO_PARTY_FIXTURES);
    expect(text).not.toContain('2027-12-14');
    expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
  });
});
