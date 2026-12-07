// Hawaii's counties fragment, alone (D-950): checked as a fragment and validated merged with the
// fixture template's sections, with the counties part composed alone on the federal holiday list,
// and expanded over the saved county units and the City and County of Honolulu. Every expected
// value is written by hand from the fragment and the cited charters and manuals; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  HI_COUNTY_HAWAII,
  HI_COUNTY_HONOLULU,
  HI_COUNTY_KAUAI,
  HI_COUNTY_MAUI,
  HI_COUNTY_NONPARTISAN,
  hiCountiesPart,
} from '@citizenrun/rules/states/hi/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf as unitOffices,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'counties.yaml');
const SAVED = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'hi', 'counties');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const HAWAII = 'census:184856';
const MAUI = 'census:189877';
const KAUAI = 'census:162013';
const HONOLULU = 'census:183701';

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
let run: PilotRun;
let scratch: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  // The municipal family writes the full `municipality` entry (kind `city`) that this fragment's
  // extension entry adds the Honolulu prosecuting attorney to.
  const whole = await fragmentTemplateForTest(FRAGMENT, { stubKinds: { municipality: 'city' } });
  template = whole.template;
  text = whole.text;
  rules = withStubbedIds(template);
  scratch = await mkdtemp(join(tmpdir(), 'hi-counties-'));
  const templatePath = join(scratch, 'hi.yaml');
  await writeFile(templatePath, text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(SAVED),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function countyOffices(): readonly OfficeEntry[] {
  return template.government_types.filter((t) => t.kind === 'county').flatMap((t) => t.offices);
}

/** This family's offices on the municipal family's `municipality` type. */
function municipalityOffices(): readonly OfficeEntry[] {
  return template.government_types
    .filter((t) => t.key === 'municipality')
    .flatMap((t) => t.offices);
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
    const offices = [...countyOffices(), ...municipalityOffices()];
    const schedules = [HI_COUNTY_HAWAII, HI_COUNTY_MAUI, HI_COUNTY_KAUAI, HI_COUNTY_HONOLULU];
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual(schedules);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([HI_COUNTY_NONPARTISAN]);
    expect(hiCountiesPart.schedules).toEqual(schedules);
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

  it("Honolulu's prosecuting attorney is added to the municipal type", () => {
    // The fragment carries the entry as an extension of `municipality`, never a full entry of it.
    expect(
      [...fragmentText.matchAll(/^ {2}- key: '([a-z-]+)'\n {4}offices:/gm)].map((m) => m[1]),
    ).toEqual(['municipality']);
    expect(
      municipalityOffices().map((o) => [
        o.key,
        o.office_type,
        o.title,
        o.applies_to,
        o.seats.count?.value,
        o.term_years?.value,
        o.term_limit_terms?.value,
        o.stagger.map((g) => [g.every, g.first]),
        o.schedule,
      ]),
    ).toEqual([
      [
        'honolulu-prosecuting-attorney',
        'district-attorney',
        'Prosecuting Attorney of the City and County of Honolulu',
        null,
        1,
        4,
        2,
        // Elected with the mayor "every fourth year following the 1992 election" (§ 13-116(1)).
        [[4, 2024]],
        HI_COUNTY_HONOLULU,
      ],
    ]);
  });

  it('every county office is nonpartisan', () => {
    for (const office of [...countyOffices(), ...municipalityOffices()]) {
      expect(office.partisan?.value, office.key).toBe(false);
    }
  });

  it('each saved unit expands to its offices', () => {
    // [title, office type, seats, district key] of each saved unit, worked from the fragment: each
    // county's own district is its TIGER county; the Hawaii County council's nine districts are
    // parent-fallback districts labelled `District {n}`; Honolulu's own district is the place it
    // joins (Urban Honolulu CDP, 1571550).
    const rows = (key: string) =>
      unitOffices(run, key)
        .map((o) => [o.title, o.office_type_id, o.seats, o.district_key])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'en'));
    const byTitle = (list: (string | number)[][]) =>
      list.sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'en'));
    expect(rows(HAWAII)).toEqual(
      byTitle([
        ['Hawaii County Mayor', 'county-executive', 1, 'tiger:county:15001'],
        ['Hawaii County Prosecuting Attorney', 'district-attorney', 1, 'tiger:county:15001'],
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
          `Hawaii County Council Member, District ${String(n)}`,
          'county-commission',
          1,
          `parent_fallback:${HAWAII}:district-${String(n)}`,
        ]),
      ]),
    );
    expect(rows(MAUI)).toEqual(
      byTitle([
        ['Maui County Mayor', 'county-executive', 1, 'tiger:county:15009'],
        ...MAUI_SEATS.map((seat) => [
          `Maui County Council Member, ${seat} Residency Seat`,
          'county-commission',
          1,
          'tiger:county:15009',
        ]),
      ]),
    );
    expect(rows(KAUAI)).toEqual(
      byTitle([
        ['Kauai County Council Member', 'county-commission', 7, 'tiger:county:15007'],
        ['Kauai County Mayor', 'county-executive', 1, 'tiger:county:15007'],
        ['Kauai County Prosecuting Attorney', 'district-attorney', 1, 'tiger:county:15007'],
      ]),
    );
    expect(rows(HONOLULU)).toEqual([
      [
        'Prosecuting Attorney of the City and County of Honolulu',
        'district-attorney',
        1,
        'tiger:place:1571550',
      ],
    ]);
    // No office of this family is a placeholder, and every one is nonpartisan.
    for (const key of [HAWAII, MAUI, KAUAI, HONOLULU]) {
      for (const o of unitOffices(run, key)) {
        expect([o.placeholder, o.partisan], o.title).toEqual([false, false]);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-02 to 2029-12-06. Primaries on the second Saturday of August
    // (HRS § 12-2: 2026-08-08, 2028-08-12), generals on the Tuesday after the first Monday of
    // November (2026-11-03, 2028-11-07), every primary nonpartisan (party null).
    const dates = (key: string, title: string) => {
      const office = unitOffices(run, key).find((o) => o.title === title);
      expect(office, title).toBeDefined();
      return electionsOf(run, office?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]);
    };
    const y2026 = [
      ['2026-08-08', 'primary', null],
      ['2026-11-03', 'general', null],
    ];
    const y2028 = [
      ['2028-08-12', 'primary', null],
      ['2028-11-07', 'general', null],
    ];
    // Two-year councils: both years.
    expect(dates(HAWAII, 'Hawaii County Council Member, District 1')).toEqual([...y2026, ...y2028]);
    expect(dates(KAUAI, 'Kauai County Council Member')).toEqual([...y2026, ...y2028]);
    for (const seat of MAUI_SEATS) {
      expect(dates(MAUI, `Maui County Council Member, ${seat} Residency Seat`), seat).toEqual([
        ...y2026,
        ...y2028,
      ]);
    }
    // Four-year offices in their cycle year.
    expect(dates(HAWAII, 'Hawaii County Mayor')).toEqual(y2028);
    expect(dates(HAWAII, 'Hawaii County Prosecuting Attorney')).toEqual(y2028);
    expect(dates(MAUI, 'Maui County Mayor')).toEqual(y2026);
    expect(dates(KAUAI, 'Kauai County Mayor')).toEqual(y2026);
    expect(dates(KAUAI, 'Kauai County Prosecuting Attorney')).toEqual(y2028);
    expect(dates(HONOLULU, 'Prosecuting Attorney of the City and County of Honolulu')).toEqual(
      y2028,
    );
  });

  it('the nomination paper is the one track, on the primary', () => {
    // HRS §§ 12-2.5, 12-5(b), 12-6: issued from the first working day of February, due by 4:30
    // p.m. on the first Tuesday in June; $500 for mayor, $250 otherwise; 15 signers. The general
    // has no filing.
    const tracks = (key: string, title: string, date: string) => {
      const office = unitOffices(run, key).find((o) => o.title === title);
      const election = electionsOf(run, office?.slug ?? '').find((e) => e.election_date === date);
      return tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.signatures,
      ]);
    };
    expect(tracks(MAUI, 'Maui County Mayor', '2026-08-08')).toEqual([
      ['nonpartisan', '2026-02-02', '2026-06-02', '16:30', 50_000, 15],
    ]);
    expect(tracks(MAUI, 'Maui County Mayor', '2026-11-03')).toEqual([]);
    // 1 February 2028 is a Tuesday, a working day; the first Tuesday in June 2028 is June 6.
    expect(tracks(HAWAII, 'Hawaii County Prosecuting Attorney', '2028-08-12')).toEqual([
      ['nonpartisan', '2028-02-01', '2028-06-06', '16:30', 25_000, 15],
    ]);
  });
});
