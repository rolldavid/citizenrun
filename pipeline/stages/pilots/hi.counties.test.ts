// Hawaii's counties fragment, alone (D-950): checked as a fragment and validated merged with the
// fixture template's sections, with the counties part composed alone on the federal holiday list.
// Every expected value is written by hand from the fragment and the cited charters and manuals;
// only this family's offices are asserted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  HI_COUNTY_HAWAII,
  HI_COUNTY_KAUAI,
  HI_COUNTY_MAUI,
  HI_COUNTY_NONPARTISAN,
  hiCountiesPart,
} from '@citizenrun/rules/states/hi/counties';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'counties.yaml');

const federal = (year: number) => ({ state: 'HI', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Hawaii part exports yet. A test-only part declares those ids, and only those, with
 * no contests, so the merged template validates while every id of this fragment must be one the
 * counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !hiCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !hiCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'HI', holidays: federal, parts: [hiCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let text: string;
let rules: StateRules;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  text = whole.text;
  rules = withStubbedIds(template);
}, 60_000);

function countyOffices(): readonly OfficeEntry[] {
  return template.government_types.filter((t) => t.kind === 'county').flatMap((t) => t.offices);
}

/** The offices of one county unit's name: [key, office type, title, arrangement, seats]. */
function officesOf(name: string): [string, string, string, string, number | null][] {
  return countyOffices()
    .filter((o) => o.applies_to?.name_pattern === `^${name}$`)
    .map((o) => [
      o.key,
      o.office_type,
      o.title,
      o.seats.arrangement,
      o.seats.count?.value ?? o.seats.district_count?.value ?? null,
    ]);
}

const MAUI_SEATS = [
  'Lanai',
  'Molokai',
  'East Maui',
  'West Maui',
  'Makawao-Haiku-Paia',
  'Upcountry',
  'South Maui',
  'Kahului',
  'Wailuku-Waihee-Waikapu',
];

describe('Hawaii counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'HI' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(text, {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = countyOffices();
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([
      HI_COUNTY_HAWAII,
      HI_COUNTY_MAUI,
      HI_COUNTY_KAUAI,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([HI_COUNTY_NONPARTISAN]);
    expect(hiCountiesPart.schedules).toEqual([HI_COUNTY_HAWAII, HI_COUNTY_MAUI, HI_COUNTY_KAUAI]);
    expect(hiCountiesPart.trackSets).toEqual([HI_COUNTY_NONPARTISAN]);
    // Each county's salary commission sets its officers' pay, so the part gives no countyPay.
    expect(template.county_pay).toBe('local');
    expect(hiCountiesPart.countyPay).toBeUndefined();
    expect(offices.every((o) => o.pay !== null && 'local' in o.pay)).toBe(true);
    // No body of this family is left to each unit: no placeholder entry.
    expect(offices.filter((o) => o.placeholder === true)).toEqual([]);
  });

  it('each county takes its charter offices', () => {
    expect(officesOf('Hawaii County')).toEqual([
      ['hawaii-county-mayor', 'county-executive', '{jurisdiction} Mayor', 'at_large', 1],
      [
        'hawaii-county-prosecuting-attorney',
        'district-attorney',
        '{jurisdiction} Prosecuting Attorney',
        'at_large',
        1,
      ],
      [
        'hawaii-county-council',
        'county-commission',
        '{jurisdiction} Council Member, {label}',
        'by_district',
        9,
      ],
    ]);
    // Maui's prosecuting attorney is appointed (Charter § 8-3.2), so Maui has no such office.
    expect(officesOf('Maui County').map(([key, type]) => [key, type])).toEqual([
      ['maui-county-mayor', 'county-executive'],
      ...MAUI_SEATS.map((seat) => [
        `maui-county-council-${seat.toLowerCase().replace(/ /g, '-')}`,
        'county-commission',
      ]),
    ]);
    expect(officesOf('Kauai County')).toEqual([
      ['kauai-county-mayor', 'county-executive', '{jurisdiction} Mayor', 'at_large', 1],
      [
        'kauai-county-prosecuting-attorney',
        'district-attorney',
        '{jurisdiction} Prosecuting Attorney',
        'at_large',
        1,
      ],
      ['kauai-county-council', 'county-commission', '{jurisdiction} Council Member', 'at_large', 7],
    ]);
    expect(countyOffices()).toHaveLength(3 + 10 + 3);
  });

  it('Maui council seats are at large with residency areas', () => {
    const seats = countyOffices().filter((o) => o.key.startsWith('maui-county-council-'));
    expect(seats.map((o) => o.title)).toEqual(
      MAUI_SEATS.map((seat) => `{jurisdiction} Council Member, ${seat} Residency Seat`),
    );
    for (const seat of seats) {
      // One seat each, elected by every voter of the county (Charter § 3-1), every two years.
      expect([seat.seats.arrangement, seat.seats.count?.value, seat.body_size?.value]).toEqual([
        'at_large',
        1,
        9,
      ]);
      expect([seat.term_years?.value, seat.term_limit_terms?.value, seat.stagger]).toEqual([
        2,
        5,
        [],
      ]);
      expect(seat.eligibility.map((e) => [e.kind, e.citation])).toEqual([
        ['residency', 'Maui County Charter § 3-1'],
        ['registered_voter', 'Maui County Charter § 3-3'],
      ]);
    }
  });

  it('Hawaii County council is elected by numbered district', () => {
    const council = countyOffices().find((o) => o.key === 'hawaii-county-council');
    expect(council?.seats.label_pattern).toBe('District {n}');
    expect(council?.seats.district_count?.quote).toBe(
      '9 of 9 nonpartisan seats; Council districts 1 - 9',
    );
    // A by-district office carries no stagger group: all nine seats each even year.
    expect(council?.stagger).toEqual([]);
  });

  it('four-year offices are elected in their cycle years', () => {
    const cycle = (key: string) => {
      const entry = countyOffices().find((o) => o.key === key);
      return entry?.stagger.map((g) => [g.every, g.first]);
    };
    // The 2024 proclamation elects Hawaii County's mayor and prosecuting attorney and Kauai's
    // prosecuting attorney; the 2022 and 2026 proclamations elect the Maui and Kauai mayors.
    expect(cycle('hawaii-county-mayor')).toEqual([[4, 2024]]);
    expect(cycle('hawaii-county-prosecuting-attorney')).toEqual([[4, 2024]]);
    expect(cycle('kauai-county-prosecuting-attorney')).toEqual([[4, 2024]]);
    expect(cycle('maui-county-mayor')).toEqual([[4, 2022]]);
    expect(cycle('kauai-county-mayor')).toEqual([[4, 2022]]);
  });

  it('every county office is nonpartisan', () => {
    for (const office of countyOffices()) {
      expect(office.partisan?.value, office.key).toBe(false);
    }
  });
});
