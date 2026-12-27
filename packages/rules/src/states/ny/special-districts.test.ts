// New York's special-district part alone (D-950): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from Town Law §§ 174 to 176 and General
// Construction Law § 25-a.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NY_SPECIAL_DISTRICTS_FIXTURES,
  NY_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/ny/special-districts/index.ts';
import { FIRE_COMMISSIONER } from '../../__fixtures__/ny/special-districts/offices.ts';
import { TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NY_DISTRICT_FIRE,
  NY_DISTRICT_FIRE_BELFAST,
  NY_DISTRICT_FIRE_JULY,
  NY_DISTRICT_FIRE_NOVEMBER,
  NY_DISTRICT_FIRE_OTHER_DAY,
  nySpecialDistrictsPart,
} from './special-districts.ts';
import { NY_FIRE_DISTRICT_FILING_RULES, nyFireDistrictFilingRule } from './fire-district-rules.ts';

const rules = partRulesForTest('NY', nySpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_district_fire.nonpartisan',
    trackSet: NY_DISTRICT_FIRE,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The annual election is the second Tuesday in December, December 8 to 14 (Town Law 175(1)); a candidate files twenty days before (176(7)), a Wednesday from November 18 to 24. No public holiday of General Construction Law 24 or of the federal list falls on a Wednesday in that range: Election Day is a Tuesday from November 2 to 8, Veterans Day is November 11, and Thanksgiving is a Thursday from November 22 to 28.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NY',
  rules,
  fixtures: NY_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['townofcopakeny.gov', 'legislation.nysenate.gov'],
  // No section read makes a fire district election partisan; none is passed.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const COMMISSIONER: OfficeRef = fixtureOffice('NY', FIRE_COMMISSIONER, 'hand');

function onSchedule(schedule: string, trackSet: string): OfficeRef {
  return fixtureOffice('NY', { ...FIRE_COMMISSIONER, schedule, trackSet }, 'hand');
}

const FIRE_ISLAND = onSchedule(NY_DISTRICT_FIRE_JULY, NY_DISTRICT_FIRE_OTHER_DAY);
const SALISBURY = onSchedule(NY_DISTRICT_FIRE_NOVEMBER, NY_DISTRICT_FIRE_OTHER_DAY);
const BELFAST = onSchedule(NY_DISTRICT_FIRE_BELFAST, NY_DISTRICT_FIRE_OTHER_DAY);

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function closes(office: OfficeRef, date: string): string | undefined {
  return rules.filingTracks({ office, contest: general(date) })[0]?.closesOn.value;
}

describe('NY special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(NY_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...nySpecialDistrictsPart.schedules, ...nySpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      NY_DISTRICT_FIRE,
      NY_DISTRICT_FIRE_JULY,
      NY_DISTRICT_FIRE_NOVEMBER,
      NY_DISTRICT_FIRE_BELFAST,
      NY_DISTRICT_FIRE,
      NY_DISTRICT_FIRE_OTHER_DAY,
    ]);
    for (const id of ids) {
      expect(id.startsWith('ny_district_'), id).toBe(true);
    }
    expect(nySpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of NY_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('NY', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('fire districts elect one commissioner a year', () => {
    // 175(1): the second Tuesday in December. 2027: December 14; 2028: December 12; 2029:
    // December 11. One contest each year; the fragment's five one-seat groups put one seat up.
    const years = [2027, 2028, 2029].map((year) =>
      rules.contests({ office: COMMISSIONER, year }).map((c) => [c.date, c.kind, c.party]),
    );
    expect(years).toEqual([
      [['2027-12-14', 'general', null]],
      [['2028-12-12', 'general', null]],
      [['2029-12-11', 'general', null]],
    ]);
    expect(weekdayOf('2028-12-12')).toBe(TUESDAY);
    expect(rules.contests({ office: COMMISSIONER, year: 2027 })[0]?.dateCitation.citation).toBe(
      'N.Y. Town Law § 175(1)',
    );
  });

  it('a candidate files with the secretary twenty days before', () => {
    // 2027: December 14 less 20 days is Wednesday 24 November.
    const [track] = rules.filingTracks({ office: COMMISSIONER, contest: general('2027-12-14') });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.closesOn.value).toBe('2027-11-24');
    expect(weekdayOf('2027-11-24')).toBe(WEDNESDAY);
    expect(track?.closesOn.citation.citation).toBe('N.Y. Town Law § 176(7)');
    expect(track?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track?.closesTime).toBeNull();
    expect(track?.signatures).toBeNull();
    expect(track?.whereToFile?.value).toBe('the secretary of the fire district');
  });

  it('the other election days follow their own schedules', () => {
    // 175(1): Fire Island, the second Tuesday in July (2027: July 13); Salisbury, the Tuesday next
    // succeeding the first Monday in November (2027: November 2); Belfast, the first Tuesday in
    // December (2027: December 7).
    const date = (office: OfficeRef) => rules.contests({ office, year: 2027 }).map((c) => c.date);
    expect(date(FIRE_ISLAND)).toEqual(['2027-07-13']);
    expect(date(SALISBURY)).toEqual(['2027-11-02']);
    expect(date(BELFAST)).toEqual(['2027-12-07']);
  });

  it('a filing day on a holiday moves to the next business day', () => {
    // GCL 25-a: 2030's second Tuesday in July is the 9th; twenty days before is Wednesday 19 June,
    // Juneteenth, so Thursday 20 June. 2026's first Tuesday in December is the 1st; twenty days
    // before is Wednesday 11 November, Veterans Day, so Thursday 12 November.
    expect(closes(FIRE_ISLAND, '2030-07-09')).toBe('2030-06-20');
    expect(closes(BELFAST, '2026-12-01')).toBe('2026-11-12');
    const [moved] = rules.filingTracks({ office: BELFAST, contest: general('2026-12-01') });
    expect(moved?.closesOn.citation.citation).toContain('§ 25-a');
    // Salisbury 2027: November 2 less 20 days is Wednesday 13 October, a business day.
    expect(closes(SALISBURY, '2027-11-02')).toBe('2027-10-13');
  });

  it('no track for another contest kind', () => {
    expect(
      rules.filingTracks({
        office: COMMISSIONER,
        contest: { date: '2026-06-23', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of nySpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-05');
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'NY');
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
          const declaration = template.steps.find((s) => s.id === 'prepare_declaration');
          expect(declaration?.note?.quote).toContain('at least twenty days prior');
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('water-district-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('fire-district-board', null, '2023-12-31')).toBeNull();
  });

  it('an id the part does not export is refused', () => {
    const office = onSchedule('ny_district_unknown', 'ny_district_unknown');
    const holidays = (year: number) => ({ state: 'NY', year, holidays: [] });
    expect(() => nySpecialDistrictsPart.contests({ office, year: 2027 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      nySpecialDistrictsPart.filingTracks({ office, contest: general('2027-12-14') }, holidays),
    ).toThrow(RangeError);
  });

  it('applies verified per-district Town Law § 176(7) petition resolutions and closing hours dynamically across election years', () => {
    expect(NY_FIRE_DISTRICT_FILING_RULES.size).toBeGreaterThanOrEqual(200);
    expect(nyFireDistrictFilingRule(null)).toBeNull();
    expect(nyFireDistrictFilingRule('census:999999')).toBeNull();

    // Clarence Fire District No. 1 (Erie): 25-voter petition resolution + 5:00 p.m. closing hour.
    // 2026 notice establishes the local rule pattern, never hardcoding 2026 dates into 2027.
    const clarence = fixtureOffice(
      'NY',
      { ...FIRE_COMMISSIONER, jurisdictionKey: 'census:109766' },
      'clarence',
    );
    const [clarence2027] = rules.filingTracks({
      office: clarence,
      contest: general('2027-12-14'),
    });
    expect(clarence2027?.closesOn.value).toBe('2027-11-24');
    expect(clarence2027?.closesTime?.value).toBe('17:00');
    expect(clarence2027?.closesTime?.citation.citation).toBe('N.Y. Town Law § 176(7)');
    expect(clarence2027?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(clarence2027?.signatures?.citation.citation).toBe('N.Y. Town Law § 176(7)');
    expect(clarence2027?.signatures?.citation.quote).toContain('twenty-five qualified voters');
    expect(clarence2027?.petitionDue?.value).toBe('2027-11-24');

    // Wading River Fire District (Suffolk): 25-voter petition + 3:00 p.m. closing hour.
    const wadingRiver = fixtureOffice(
      'NY',
      { ...FIRE_COMMISSIONER, jurisdictionKey: 'census:109859' },
      'wading-river',
    );
    const [wading2027] = rules.filingTracks({
      office: wadingRiver,
      contest: general('2027-12-14'),
    });
    expect(wading2027?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(wading2027?.closesTime?.value).toBe('15:00');

    // Sand Lake Fire District No. 3 (Rensselaer): written name/letter (0 signatures) + 11:59 p.m.
    const sandLake3 = fixtureOffice(
      'NY',
      { ...FIRE_COMMISSIONER, jurisdictionKey: 'census:131580' },
      'sand-lake-3',
    );
    const [sandLake2027] = rules.filingTracks({
      office: sandLake3,
      contest: general('2027-12-14'),
    });
    expect(sandLake2027?.signatures?.value).toEqual({ kind: 'none' });
    expect(sandLake2027?.signatures?.citation.citation).toBe('N.Y. Town Law § 176(7)');
    expect(sandLake2027?.petitionDue).toBeNull();
    expect(sandLake2027?.closesTime?.value).toBe('23:59');

    // Westport Fire District (Essex): written name/letter + 12:00 noon.
    const westport = fixtureOffice(
      'NY',
      { ...FIRE_COMMISSIONER, jurisdictionKey: 'census:131510' },
      'westport',
    );
    const [westport2027] = rules.filingTracks({
      office: westport,
      contest: general('2027-12-14'),
    });
    expect(westport2027?.signatures?.value).toEqual({ kind: 'none' });
    expect(westport2027?.closesTime?.value).toBe('12:00');

    // Copake Fire District (Columbia): written name/letter, no published closing hour.
    const copake = fixtureOffice(
      'NY',
      { ...FIRE_COMMISSIONER, jurisdictionKey: 'census:206847' },
      'copake',
    );
    const [copake2027] = rules.filingTracks({
      office: copake,
      contest: general('2027-12-14'),
    });
    expect(copake2027?.signatures?.value).toEqual({ kind: 'none' });
    expect(copake2027?.petitionDue).toBeNull();
    expect(copake2027?.closesTime).toBeNull();

    // Unverified district keeps null signatures and null closesTime.
    const unverified = fixtureOffice(
      'NY',
      { ...FIRE_COMMISSIONER, jurisdictionKey: 'census:999999' },
      'unverified',
    );
    const [unverified2027] = rules.filingTracks({
      office: unverified,
      contest: general('2027-12-14'),
    });
    expect(unverified2027?.signatures).toBeNull();
    expect(unverified2027?.petitionDue).toBeNull();
    expect(unverified2027?.closesTime).toBeNull();
  });

  it('no computed 2027 or 2028 date in a fixture', () => {
    expect(JSON.stringify(NY_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2027-|2028-/);
  });
});
