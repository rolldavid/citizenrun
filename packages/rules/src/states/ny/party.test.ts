import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NY_PARTY_FIXTURES } from '../../__fixtures__/ny/party/index.ts';
import { ERIE_COUNTY_COMMITTEE } from '../../__fixtures__/ny/party/offices.ts';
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
  CITY_HOURS,
  COUNTY_COMMITTEE_TYPE,
  DECLINATION,
  ENROLLED_RESIDENT,
  FILING_HOURS,
  FILING_PERIOD,
  FILING_PERIOD_2026,
  FIRST_SERVED_YEAR,
  NY_PARTY_COUNTY_COMMITTEE,
  OTB_DEADLINE,
  OTB_SIGNATURES,
  OTB_SIGNING_WINDOW,
  PLACE_OF_FILING,
  PRIMARY_DATE,
  SIGNATURES,
  SIGNING_WINDOW,
  SIGNING_WINDOW_2026,
  WESTCHESTER_HOURS,
  lastDesignatingDay,
  nyPartyPart,
  primaryDate,
} from './party.ts';

/** The part composed alone with the federal holidays (a family other than statewide gives none, D-951). */
const rules = partRulesForTest('NY', nyPartyPart);

const erie: OfficeRef = fixtureOffice('NY', ERIE_COUNTY_COMMITTEE, 'erie county committee');
/** The same seat with no result-derived cycle: section 2-106(3) gives it no year. */
const noCycle: OfficeRef = { ...erie, derivedCycle: null };
const newYorkCounty: OfficeRef = { ...noCycle, countyGeoid: '36061' };
const westchester: OfficeRef = { ...noCycle, countyGeoid: '36119' };

const designatingDeclaration: RuleDeclaration = {
  id: 'ny.ny_party_county_committee.party_primary',
  trackSet: NY_PARTY_COUNTY_COMMITTEE,
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['opensOn', 'closesOn', 'petitionDue'],
    reason:
      'The primary is the fourth Tuesday in June (22 to 28 June). The filing period opens on the thirteenth Monday before it (29 March to 4 April) and closes on the twelfth Thursday (1 to 7 April), and in 2026 on the twelfth Monday (6 April 2026); none of those days can be a Saturday, a Sunday or a federal holiday (Washington’s Birthday is in February, Memorial Day in late May)',
  },
};

const writeInDeclaration: RuleDeclaration = {
  id: 'ny.ny_party_county_committee.write_in',
  trackSet: NY_PARTY_COUNTY_COMMITTEE,
  track: 'write_in',
  rolled: {
    never: true,
    fields: ['closesOn', 'petitionDue'],
    reason:
      'The opportunity-to-ballot petition is due on the eleventh Thursday before the primary, the fourth Tuesday in June: always a Thursday from 8 to 14 April, which no federal holiday reaches',
  },
};

const SUITE: StateSuiteInput = {
  state: 'NY',
  rules,
  fixtures: NY_PARTY_FIXTURES,
  declaredRules: [designatingDeclaration, writeInDeclaration],
  officialHosts: ['erie.gov', 'elections.ny.gov', 'legislation.nysenate.gov'],
  // A party position is elected at the party's primary only, by the party's enrolled members
  // (Election Law §§ 1-104(9), 2-104(1)): no independent filer exists (PIPE-rules-fixtures rule 2).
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

/** Every contest the fixtures hold, as the rules give it. */
function fixtureContests(): { office: OfficeRef; contest: ContestRef }[] {
  return NY_PARTY_FIXTURES.flatMap((fixture) =>
    fixture.contests.flatMap((c) => {
      const office = fixtureOffice('NY', c.office, c.id);
      return rules
        .contests({ office, year: c.year })
        .map((out) => ({ office, contest: { date: out.date, kind: out.kind, party: out.party } }));
    }),
  );
}

function primaryOf(year: number, party = 'democratic'): ContestRef {
  return { date: primaryDate(year), kind: 'primary', party };
}

describe('New York party part', () => {
  it('fixtures reproduce the published calendars', async () => {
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
    // The pipeline's family test checks that data/templates/ny/party.yaml names each id.
    expect(nyPartyPart.family).toBe('party');
    expect(nyPartyPart.schedules).toEqual([NY_PARTY_COUNTY_COMMITTEE]);
    expect(nyPartyPart.trackSets).toEqual([NY_PARTY_COUNTY_COMMITTEE]);
    for (const id of [...nyPartyPart.schedules, ...nyPartyPart.trackSets]) {
      expect(id).toMatch(/^ny_party_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(nyPartyPart.schedules);
    expect(rules.trackSets).toEqual(nyPartyPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = fixtureContests();
      // 2022, 2024 and 2026, one primary per party of the four.
      expect(contests).toHaveLength(12);
      for (const { office, contest } of contests) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['party_primary', 'write_in']);
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(nyPartyPart.runPlanOfficeTypes).toEqual([COUNTY_COMMITTEE_TYPE]);
    for (const on of ['2022-01-03', '2026-01-05', '2026-12-31', '2027-01-04']) {
      const plan = rules.runPlan(COUNTY_COMMITTEE_TYPE, 'party_primary', on);
      expect(plan).not.toBeNull();
      if (plan === null) {
        continue;
      }
      assertRunPlanTemplate(plan, 'NY');
      expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
        ['check_eligibility', 'always', null, []],
        ['choose_ballot_line', 'partisan', null, []],
        ['collect_signatures', 'signatures', 'petition_due', ['petition']],
        ['prepare_declaration', 'always', 'closes_on', ['declaration']],
        ['pay_filing_fee', 'fee', 'closes_on', []],
        ['file_paperwork', 'always', 'closes_on', []],
        ['confirm_on_ballot', 'always', null, []],
      ]);
      const notes = Object.fromEntries(plan.steps.map((s) => [s.id, s.note?.quote ?? null]));
      expect(notes['check_eligibility']).toBe(ENROLLED_RESIDENT.quote);
      expect(notes['collect_signatures']).toBe(SIGNING_WINDOW.quote);
      expect(notes['file_paperwork']).toBe(PLACE_OF_FILING.quote);
    }
    // The write-in petition names no candidate: the generic template serves it, as every other track.
    for (const track of [...TRACKS.filter((t) => t !== 'party_primary'), null]) {
      expect(rules.runPlan(COUNTY_COMMITTEE_TYPE, track, '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan(COUNTY_COMMITTEE_TYPE, 'party_primary', '2021-12-31')).toBeNull();
    expect(rules.runPlan('party-committee', 'party_primary', '2026-01-05')).toBeNull();
  });

  it('a county committee is elected in the years its cycle gives, at the June primary', async () => {
    // Worked by hand: the fourth Tuesday in June. 1 June 2028 is a Thursday, so the Tuesdays are 6,
    // 13, 20 and 27 June; 1 June 2030 is a Saturday, so 4, 11, 18 and 25 June.
    const expected: Record<number, string> = {
      2022: '2022-06-28',
      2024: '2024-06-25',
      2026: '2026-06-23',
      2028: '2028-06-27',
      2030: '2030-06-25',
    };
    await eachZone(() => {
      for (let year = FIRST_SERVED_YEAR; year <= 2031; year += 1) {
        const contests = rules.contests({ office: erie, year });
        const date = expected[year];
        if (date === undefined) {
          expect(contests, String(year)).toEqual([]);
          continue;
        }
        expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
          [date, 'primary', 'democratic', true],
          [date, 'primary', 'republican', true],
          [date, 'primary', 'conservative', true],
          [date, 'primary', 'working_families', true],
        ]);
        expect(contests.every((c) => c.dateCitation === PRIMARY_DATE)).toBe(true);
      }
    });
  });

  it('with no derived cycle, section 2-106(3) gives no year', () => {
    for (let year = FIRST_SERVED_YEAR; year <= 2035; year += 1) {
      expect(rules.contests({ office: noCycle, year })).toEqual([]);
    }
    // An odd-year committee: its cycle anchored on 2025.
    const odd: OfficeRef = {
      ...erie,
      derivedCycle: erie.derivedCycle === null ? null : { ...erie.derivedCycle, first: 2025 },
    };
    expect(rules.contests({ office: odd, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: odd, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-06-22',
      '2027-06-22',
      '2027-06-22',
      '2027-06-22',
    ]);
  });

  it('the designating petition is the filing, due on the last day of the filing period', () => {
    // 2030 by hand: the primary is 25 June. The thirteenth Monday before it is 1 April (85 days),
    // the twelfth Thursday 4 April (82 days); signatures count from 37 days before, 26 February;
    // a designation is declined by the fourth day after, 8 April.
    const [track, ...rest] = rules.filingTracks({ office: erie, contest: primaryOf(2030) });
    expect(rest.map((t) => t.track)).toEqual(['write_in']);
    expect(track?.track).toBe('party_primary');
    expect(track?.opensOn).toEqual({ value: '2030-04-01', citation: FILING_PERIOD });
    expect(track?.closesOn).toEqual({ value: '2030-04-04', citation: FILING_PERIOD });
    expect(track?.petitionDue).toEqual(track?.closesOn);
    expect(track?.petitionOpens).toEqual({ value: '2030-02-26', citation: SIGNING_WINDOW });
    expect(track?.withdrawalDeadline).toEqual({ value: '2030-04-08', citation: DECLINATION });
    expect(track?.closesTime).toEqual({ value: '17:00', citation: FILING_HOURS });
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures).toEqual({
      value: { kind: 'percent_of_registered', percent: 5 },
      citation: SIGNATURES,
    });
    expect(track?.whereToFile).toEqual({
      value: 'the county board of elections',
      citation: PLACE_OF_FILING,
    });
  });

  it('for 2026 only, the filing period ends on the twelfth Monday', () => {
    const [designating] = rules.filingTracks({ office: erie, contest: primaryOf(2026) });
    expect(designating?.closesOn).toEqual({ value: '2026-04-06', citation: FILING_PERIOD_2026 });
    expect(designating?.petitionOpens).toEqual({
      value: '2026-02-24',
      citation: SIGNING_WINDOW_2026,
    });
    expect(lastDesignatingDay('2026-06-23')).toBe('2026-04-06');
    // 2025 and 2027 keep the twelfth Thursday: 3 April 2025 and 1 April 2027.
    expect(lastDesignatingDay('2025-06-24')).toBe('2025-04-03');
    expect(lastDesignatingDay('2027-06-22')).toBe('2027-04-01');
    expect(
      rules.filingTracks({ office: erie, contest: primaryOf(2027) })[0]?.closesOn.citation,
    ).toBe(FILING_PERIOD);
  });

  it('the opportunity-to-ballot petition opens the position to write-ins', () => {
    // 2030 by hand: due on the eleventh Thursday before 25 June, 11 April (75 days); signatures
    // count from sixteen days before the last designating day (4 April), 19 March.
    const write = rules
      .filingTracks({ office: erie, contest: primaryOf(2030) })
      .find((t) => t.track === 'write_in');
    expect(write?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(write?.closesOn).toEqual({ value: '2030-04-11', citation: OTB_DEADLINE });
    expect(write?.petitionDue).toEqual(write?.closesOn);
    expect(write?.petitionOpens).toEqual({ value: '2030-03-19', citation: OTB_SIGNING_WINDOW });
    expect(write?.closesTime).toEqual({ value: '17:00', citation: FILING_HOURS });
    expect(write?.withdrawalDeadline).toBeNull();
    expect(write?.signatures?.citation).toBe(OTB_SIGNATURES);
  });

  it('the city and Westchester take designating petitions until midnight', () => {
    const [city, cityWrite] = rules.filingTracks({
      office: newYorkCounty,
      contest: primaryOf(2026, 'working_families'),
    });
    expect(city?.closesTime).toEqual({ value: '23:59', citation: CITY_HOURS });
    expect(city?.whereToFile?.value).toBe('the Board of Elections in the City of New York');
    expect(cityWrite?.closesTime?.value).toBe('17:00');
    expect(cityWrite?.whereToFile?.value).toBe('the Board of Elections in the City of New York');
    const [county] = rules.filingTracks({
      office: westchester,
      contest: primaryOf(2026, 'conservative'),
    });
    expect(county?.closesTime).toEqual({ value: '23:59', citation: WESTCHESTER_HOURS });
    expect(county?.whereToFile?.value).toBe('the county board of elections');
  });

  it('a contest other than the June primary has no track and no certification', () => {
    for (const contest of [
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-06-16', kind: 'primary', party: 'democratic' },
    ] as const) {
      for (const office of [erie, newYorkCounty]) {
        expect(rules.filingTracks({ office, contest })).toEqual([]);
        expect(rules.certificationDate({ office, contest })).toBeNull();
      }
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'NY', year, holidays: [] });
    expect(() =>
      nyPartyPart.contests({ office: { ...erie, schedule: 'ny_primary' }, year: 2026 }, holidays),
    ).toThrow(new RangeError('NY party: unknown schedule ny_primary'));
    expect(() =>
      nyPartyPart.filingTracks(
        { office: { ...erie, trackSet: 'ny_designating_petition' }, contest: primaryOf(2026) },
        holidays,
      ),
    ).toThrow(new RangeError('NY party: unknown track set ny_designating_petition'));
    expect(() => rules.contests({ office: erie, year: FIRST_SERVED_YEAR - 1 })).toThrow(RangeError);
    expect(() => rules.contests({ office: erie, year: 2101 })).toThrow(RangeError);
  });
});
