// Florida's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Miami-Dade County (12086, population 2,838,461), Broward County (12011,
// 2,037,472), Collier County (12021, 416,233) and Liberty County (12077, 7,955): the charter county
// with its own commission and mayor, a charter county on the statutory default, a non-charter
// county of the 20th circuit and the least populous county. The counties part is composed alone on
// the federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the captures' listing rows; only this family's offices are asserted. The state
// attorneys and public defenders are statewide entries on their circuits' county unions, so their
// offices sit on the state's own unit.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  FL_COUNTY_MIAMI_DADE,
  FL_COUNTY_PARTISAN,
  FL_COUNTY_STATE_ATTORNEY,
  flCountiesPart,
} from '@citizenrun/rules/states/fl/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'fl', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl', 'counties');

const MIAMI_DADE = 'census:207649'; // Judicial Circuit 11
const BROWARD = 'census:212191'; // Judicial Circuit 17
const COLLIER = 'census:161549'; // Judicial Circuit 20
const LIBERTY = 'census:161557'; // Judicial Circuit 2
const STATE = 'state:FL';
const DEFAULT_COUNTIES: readonly [string, string][] = [
  [BROWARD, 'Broward County'],
  [COLLIER, 'Collier County'],
  [LIBERTY, 'Liberty County'],
];

const IDS = [FL_COUNTY_PARTISAN, FL_COUNTY_STATE_ATTORNEY, FL_COUNTY_MIAMI_DADE];
const federal = (year: number) => ({ state: 'FL', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Florida part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide.filter((o) => !IDS.includes(o.schedule)),
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !flCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !flCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'FL', holidays: federal, parts: [flCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'fl-counties-'));
  const templatePath = join(tmp, 'fl.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/** The five constitutional officers of Art. VIII, s. 1(d), Fla. Const., less those `skip` names. */
function constitutional(county: string, skip: readonly string[] = []): Row[] {
  return (
    [
      [`${county} Clerk of the Circuit Court`, 'county-row-other', 1, false],
      [`${county} Property Appraiser`, 'county-assessor', 1, false],
      [`${county} Sheriff`, 'sheriff', 1, false],
      [`${county} Supervisor of Elections`, 'county-clerk', 1, false],
      [`${county} Tax Collector`, 'county-treasurer', 1, false],
    ] satisfies Row[]
  ).filter((row) => !skip.includes(row[0]));
}

function commissioners(county: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The state attorneys' and public defenders' offices on the state's own unit. */
function circuitOffices() {
  return officesOf(run, STATE).filter((o) => /^(State Attorney|Public Defender), /.test(o.title));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// ss. 100.031 and 100.061: each party's primary on the Tuesday eleven weeks before the general
// election. The window from 400 days before 14 December 2026 to 1,095 days after it holds 2026
// and 2028.
function cycle(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}
const CYCLE_2026 = cycle('2026-08-18', '2026-11-03');
const CYCLE_2028 = cycle('2028-08-22', '2028-11-07');

describe('Florida counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'FL' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => t.key)).toEqual(['county']);
    const offices = county.flatMap((t) => t.offices);
    const circuit = whole.template.statewide.filter((o) => IDS.includes(o.schedule));
    expect(circuit).toHaveLength(40);
    const used = [...offices, ...circuit];
    expect(new Set(used.map((o) => o.schedule))).toEqual(new Set(IDS));
    expect(new Set(used.map((o) => o.track_set))).toEqual(new Set(IDS));
    expect(new Set(flCountiesPart.schedules)).toEqual(new Set(IDS));
    expect(new Set(flCountiesPart.trackSets)).toEqual(new Set(IDS));
    expect(offices.filter((o) => o.placeholder === true)).toEqual([]);
    // Chapter 145 fixes the officers' salaries except where a county charter does (s. 145.012).
    expect(whole.template.county_pay).toBe('mixed');
  });

  it('each saved unit expands to its offices', () => {
    // A county on the default: five commissioners (s. 124.01(1)) and the five constitutional
    // officers (Art. VIII, s. 1(d)).
    for (const [key, county] of DEFAULT_COUNTIES) {
      expect(countyOffices(key), county).toEqual(
        [...commissioners(county, 5), ...constitutional(county)].sort(byTitle),
      );
    }
    // Miami-Dade: thirteen commissioners (charter s. 1.03(A)), the mayor (s. 2.01), its own
    // nonpartisan property appraiser (s. 5.04(A)) and the other four constitutional officers.
    const name = 'Miami-Dade County';
    expect(countyOffices(MIAMI_DADE)).toEqual(
      [
        ...commissioners(name, 13),
        ...constitutional(name),
        [`${name} Mayor`, 'county-executive', 1, false] satisfies Row,
      ].sort(byTitle),
    );
    const appraiser = officeByTitle(MIAMI_DADE, `${name} Property Appraiser`);
    expect(appraiser.partisan).toBe(false);
  });

  it('a county on the default elects five commissioners by district', () => {
    for (const [key, county] of DEFAULT_COUNTIES) {
      for (const n of [1, 2, 3, 4, 5]) {
        const office = officeByTitle(key, `${county} Commissioner, District ${String(n)}`);
        expect(office.body_size, county).toBe(5);
        expect(office.district_key, county).toBe(`parent_fallback:${key}:district-${String(n)}`);
        expect(office.partisan, county).toBe(true);
      }
    }
    const commissioner = officeByTitle(MIAMI_DADE, 'Miami-Dade County Commissioner, District 13');
    expect([commissioner.body_size, commissioner.partisan]).toEqual([13, false]);
  });

  it('elections follow the schedules', () => {
    // s. 100.041(1) and s. 98.015(1): the constitutional officers in years that are multiples of
    // 4; s. 100.041(2)(a): odd districts then, even districts in the other even years.
    for (const [key, county] of DEFAULT_COUNTIES) {
      for (const office of ['Sheriff', 'Tax Collector', 'Commissioner, District 1']) {
        const title = `${county} ${office}`;
        expect(electionDates(key, title), title).toEqual(CYCLE_2028);
      }
      for (const office of ['Commissioner, District 2', 'Commissioner, District 4']) {
        const title = `${county} ${office}`;
        expect(electionDates(key, title), title).toEqual(CYCLE_2026);
      }
    }
    // Miami-Dade's charter offices: nonpartisan at the primary, the general holding the runoff;
    // even districts in 2026, odd districts and the mayor in 2028.
    expect(electionDates(MIAMI_DADE, 'Miami-Dade County Commissioner, District 2')).toEqual([
      ['2026-08-18', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    for (const title of ['Miami-Dade County Mayor', 'Miami-Dade County Commissioner, District 3']) {
      expect(electionDates(MIAMI_DADE, title), title).toEqual([
        ['2028-08-22', 'primary', null],
        ['2028-11-07', 'general', null],
      ]);
    }
  });

  it('keeps current sheriff pay separate from the future qualifying fee basis', () => {
    const sheriff = officeByTitle(LIBERTY, 'Liberty County Sheriff');
    const pay = sheriff.pay_annual_cents;
    if (pay === null) {
      throw new Error('chapter 145 prices a non-charter county sheriff');
    }
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // s. 99.061(2): noon of the 71st day (June 12, 2028) to noon of the 67th (June 16); s. 99.092(1):
    // F.S. 99.092(1) uses the salary authorized on July 1, 2027 for this window.
    // The present rate cannot price those routes. A write-in still pays zero.
    expect(pay).toBeGreaterThan(0);
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'party_primary',
        '2028-06-12',
        '2028-06-16',
        '12:00',
        null,
        'The supervisor of elections of the county',
      ],
    ]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '')
        .map((t) => [t.track, t.opens_on, t.closes_on, t.fee_cents])
        .sort(byTitle),
    ).toEqual([
      ['independent', '2028-06-12', '2028-06-16', null],
      ['write_in', '2028-06-12', '2028-06-16', 0],
    ]);
    // A charter county's officers are not priced by the chapter here (s. 145.012).
    expect(officeByTitle(BROWARD, 'Broward County Sheriff').pay_annual_cents).toBeNull();
  });

  it('state attorneys and public defenders sit on their circuits', async () => {
    // s. 26.021: twenty circuits, every county in exactly one.
    const sets = (await fragmentTemplateForTest(FRAGMENT)).template.county_sets;
    expect(sets).toHaveLength(20);
    const all = sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(67);
    expect(new Set(all).size).toBe(67);
    expect(sets.find((set) => set.id === 'sa-pd-circuit-11')?.counties).toEqual(['12086']);
    expect(sets.find((set) => set.id === 'sa-pd-circuit-4')?.counties).toEqual([
      '12019',
      '12031',
      '12089',
    ]);
    // The run holds the circuits of the saved counties.
    expect(run.template.template.county_sets.map((set) => set.id)).toEqual([
      'sa-pd-circuit-2',
      'sa-pd-circuit-11',
      'sa-pd-circuit-17',
      'sa-pd-circuit-20',
    ]);
    const rows = circuitOffices()
      .map((o) => [o.title, o.office_type_id, o.district_key])
      .sort(byTitle);
    expect(rows).toEqual(
      [2, 11, 17, 20]
        .flatMap((n) => [
          [
            `Public Defender, Judicial Circuit ${String(n)}`,
            'county-row-other',
            `county_union:FL:sa-pd-circuit-${String(n)}`,
          ],
          [
            `State Attorney, Judicial Circuit ${String(n)}`,
            'district-attorney',
            `county_union:FL:sa-pd-circuit-${String(n)}`,
          ],
        ])
        .sort(byTitle),
    );
    for (const [key] of [...DEFAULT_COUNTIES, [MIAMI_DADE, '']]) {
      expect(
        officesOf(run, key ?? '').filter((o) => o.office_type_id === 'district-attorney'),
      ).toEqual([]);
    }
    // Circuits 1 to 19 elect in 2024 and 2028, the 20th in 2022 and 2026 (the Division's
    // calendars); s. 99.061(1): noon of the 120th day to noon of the 116th, with the Department.
    expect(electionDates(STATE, 'State Attorney, Judicial Circuit 11')).toEqual(CYCLE_2028);
    expect(electionDates(STATE, 'Public Defender, Judicial Circuit 20')).toEqual(CYCLE_2026);
    const attorney = officeByTitle(STATE, 'State Attorney, Judicial Circuit 20');
    const primary = electionsOf(run, attorney.slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.where_to_file,
      ]),
    ).toEqual([['party_primary', '2026-04-20', '2026-04-24', '12:00', 'The Department of State']]);
  });

  it('resign-to-run is a cited restriction', () => {
    // s. 99.012(3)(a) covers every officer of this family.
    const offices = [
      ...[...DEFAULT_COUNTIES.map(([key]) => key), MIAMI_DADE].flatMap((key) =>
        officesOf(run, key),
      ),
      ...circuitOffices(),
    ];
    expect(offices.length).toBeGreaterThan(0);
    for (const office of offices) {
      const items = office.eligibility ?? [];
      expect(
        items.filter((r) => r.kind === 'resign_to_run').map((r) => r.source_url),
        office.title,
      ).toEqual(['https://www.flsenate.gov/Laws/Statutes/2025/99.012']);
    }
  });
});
