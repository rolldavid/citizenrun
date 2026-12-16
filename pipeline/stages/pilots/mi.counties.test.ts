// Michigan's counties fragment, alone (D-950): checked as a fragment and expanded over the captured
// rows of Wayne County (26163, population 1,771,063, a charter county with an elected executive),
// Oakland County (26125, 1,296,888, an elected executive under MCL 45.559), Macomb County (26099,
// 886,175, a charter county with an elected executive and a combined clerk and register of deeds)
// and Keweenaw County (26083, 2,161, the least populous, whose board size no cited source gives).
// The counties part is composed alone on the federal holiday list. Every expected value is written
// by hand from the fragment, the cited sections and the captures' listing rows; only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  MI_COUNTY_COMMISSION,
  MI_COUNTY_PARTISAN,
  miCountiesPart,
} from '@citizenrun/rules/states/mi/counties';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mi', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mi', 'counties');

const WAYNE = 'census:166615';
const OAKLAND = 'census:166606';
const MACOMB = 'census:166598';
const KEWEENAW = 'census:166594';

const federal = (year: number) => ({ state: 'MI', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids no Michigan part
 * of this family exports. A test-only part declares those ids, and only those, with no contests,
 * so the merged template validates while every id of this fragment must be one the counties part
 * exports.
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
      (id) => !miCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !miCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MI', holidays: federal, parts: [miCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'mi-counties-'));
  const templatePath = join(tmp, 'mi.yaml');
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

function commissioners(county: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The officers of MCL 168.200 a county elects, by the titles the fragment gives them. */
function officers(county: string, omit: readonly string[] = []): Row[] {
  const all: Row[] = [
    [`${county} Clerk`, 'county-clerk', 1, false],
    [`${county} Drain Commissioner`, 'county-row-other', 1, false],
    [`${county} Prosecuting Attorney`, 'district-attorney', 1, false],
    [`${county} Register of Deeds`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Surveyor`, 'county-row-other', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
  return all.filter((row) => !omit.includes(row[0]));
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

// MCL 168.192: each party's August primary on the Tuesday after the first Monday in August, then
// the November general. The window from 400 days before 14 December 2026 to 1,095 days after it
// holds 2026 and 2028.
function cycle(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}
const CYCLE_2026 = cycle('2026-08-04', '2026-11-03');
const CYCLE_2028 = cycle('2028-08-08', '2028-11-07');

describe('Michigan counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MI' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'MI',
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
    expect(offices.map((o) => o.key)).toEqual([
      'wayne-county-commissioners',
      'oakland-county-commissioners',
      'macomb-county-commissioners',
      'genesee-county-commissioners',
      'county-commissioners',
      'wayne-county-executive',
      'oakland-county-executive',
      'macomb-county-executive',
      'sheriff',
      'county-clerk',
      'county-treasurer',
      'prosecuting-attorney',
      'register-of-deeds',
      'drain-commissioner',
      'surveyor',
    ]);
    expect(new Set(offices.map((o) => o.schedule))).toEqual(
      new Set([MI_COUNTY_PARTISAN, MI_COUNTY_COMMISSION]),
    );
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set([MI_COUNTY_PARTISAN]));
    expect(miCountiesPart.schedules).toEqual([MI_COUNTY_PARTISAN, MI_COUNTY_COMMISSION]);
    expect(miCountiesPart.trackSets).toEqual([MI_COUNTY_PARTISAN]);
    // The one placeholder entry is the board of commissioners' (P5 item 13 (d2)).
    expect(offices.filter((o) => o.placeholder === true).map((o) => o.key)).toEqual([
      'county-commissioners',
    ]);
    // MCL 46.415 and 45.471: each board, or its compensation commission, sets county pay.
    expect(whole.template.county_pay).toBe('local');
    expect(whole.template.county_sets).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    // Wayne County's charter abolished the drain commissioner; Macomb County's clerk heads the
    // combined clerk and register of deeds.
    expect(countyOffices(WAYNE)).toEqual(
      [
        ...commissioners('Wayne County', 15),
        ['Wayne County Executive', 'county-executive', 1, false] as Row,
        ...officers('Wayne County', ['Wayne County Drain Commissioner']),
      ].sort(byTitle),
    );
    expect(countyOffices(OAKLAND)).toEqual(
      [
        ...commissioners('Oakland County', 19),
        ['Oakland County Executive', 'county-executive', 1, false] as Row,
        ...officers('Oakland County'),
      ].sort(byTitle),
    );
    expect(countyOffices(MACOMB)).toEqual(
      [
        ...commissioners('Macomb County', 13),
        ['Macomb County Executive', 'county-executive', 1, false] as Row,
        ...officers('Macomb County', ['Macomb County Register of Deeds']),
      ].sort(byTitle),
    );
    expect(countyOffices(KEWEENAW)).toEqual(
      [
        ['Keweenaw County Board of Commissioners', 'county-commission', 1, true] as Row,
        ...officers('Keweenaw County'),
      ].sort(byTitle),
    );
  });

  it('Wayne County takes its county executive', () => {
    // Wayne County Charter § 9.111(a): a four-year term; the first executive was elected in 1982
    // (§ 8.120(b)), so 2026 is in the window. The other counties have no executive entry.
    const executive = officeByTitle(WAYNE, 'Wayne County Executive');
    expect([executive.term_years, executive.partisan, executive.district_key]).toEqual([
      4,
      true,
      'tiger:county:26163',
    ]);
    expect(electionDates(WAYNE, 'Wayne County Executive')).toEqual(CYCLE_2026);
    // Macomb County Charter § 3.2: concurrent with the Governor; MCL 45.559(1): Oakland County's
    // with the county officers.
    expect(electionDates(MACOMB, 'Macomb County Executive')).toEqual(CYCLE_2026);
    expect(electionDates(OAKLAND, 'Oakland County Executive')).toEqual(CYCLE_2028);
    expect(officesOf(run, KEWEENAW).filter((o) => o.office_type_id === 'county-executive')).toEqual(
      [],
    );
  });

  it('county boards take their own district counts', () => {
    // Oakland County's 19 districts and Macomb County's 13 (Charter § 4.1), one commissioner each
    // (MCL 46.409), each on a fallback district of the county's unit until a district layer exists.
    for (const [key, county, count] of [
      [OAKLAND, 'Oakland County', 19],
      [MACOMB, 'Macomb County', 13],
      [WAYNE, 'Wayne County', 15],
    ] as const) {
      const board = officesOf(run, key).filter((o) => o.office_type_id === 'county-commission');
      expect(board, county).toHaveLength(count);
      for (const office of board) {
        expect(office.body_size, county).toBe(count);
        expect(office.placeholder, county).toBe(false);
        expect(office.district_key, county).toMatch(
          new RegExp(`^parent_fallback:${key}:district-\\d+$`),
        );
      }
      // MCL 46.410(2): four-year terms from the 2024 general, so 2028 in the window.
      expect(electionDates(key, `${county} Commissioner, District 1`), county).toEqual(CYCLE_2028);
    }
    // No placeholder board beside a cited one.
    expect(officesOf(run, OAKLAND).filter((o) => o.placeholder)).toEqual([]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    // Keweenaw County: the fixed officers and one office for the board, with the entry's type,
    // title and partisan flag, one seat, every act-on field null, no powers, and the board's
    // elections from its schedule; no step 3 placeholder.
    const board = officeByTitle(KEWEENAW, 'Keweenaw County Board of Commissioners');
    expect([
      board.office_type_id,
      board.placeholder,
      board.seats,
      board.body_size,
      board.term_years,
      board.partisan,
      board.seats_up_next,
      board.district_key,
    ]).toEqual(['county-commission', true, 1, null, null, true, null, 'tiger:county:26083']);
    expect(run.expand.officePowers.filter((p) => p.office_key === board.slug)).toEqual([]);
    const ref = run.expand.officeRefs.find((r) => r.slug === board.slug);
    expect([ref?.schedule, ref?.track_set, ref?.template_key]).toEqual([
      MI_COUNTY_COMMISSION,
      MI_COUNTY_PARTISAN,
      'county-commissioners',
    ]);
    expect(electionDates(KEWEENAW, 'Keweenaw County Board of Commissioners')).toEqual(CYCLE_2028);
    expect(officesOf(run, KEWEENAW).filter((o) => o.title === 'Keweenaw County')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // MCL 168.200(1): the county officers in 2000 and every fourth year after, so 2028.
    for (const office of ['Sheriff', 'Clerk', 'Treasurer', 'Prosecuting Attorney', 'Surveyor']) {
      const title = `Keweenaw County ${office}`;
      expect(electionDates(KEWEENAW, title), title).toEqual(CYCLE_2028);
    }
    // MCL 280.21(1): the drain commissioner in 1976 and every fourth year after.
    expect(electionDates(OAKLAND, 'Oakland County Drain Commissioner')).toEqual(CYCLE_2028);
  });

  it('the papers of a county officer', () => {
    const sheriff = officeByTitle(OAKLAND, 'Oakland County Sheriff');
    const elections = electionsOf(run, sheriff.slug);
    const primary = elections.find((e) => e.kind === 'primary' && e.party === 'republican');
    // 2028: the fifteenth Tuesday before 8 August is 25 April (MCL 168.193(1)), withdrawal by the
    // 28th (MCL 168.194), the $100 fee (MCL 168.193(2)); the write-in declaration by the second
    // Friday before, 28 July (MCL 168.737a(1)).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      ['party_primary', '2028-04-25', '16:00', 10_000, 'the county clerk'],
      ['write_in', '2028-07-28', '16:00', null, 'the filing official for the elective office'],
    ]);
    const general = elections.find((e) => e.kind === 'general');
    // The 110th day before 7 November 2028 is Thursday 20 July (MCL 168.590c(2)); the write-in
    // declaration by Friday 27 October.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2028-07-20', '16:00'],
      ['write_in', '2028-10-27', '16:00'],
    ]);
  });

  it('county officers carry the qualifications of MCL 168.191', () => {
    const clerk = officeByTitle(MACOMB, 'Macomb County Clerk');
    expect(clerk.eligibility?.map((e) => [e.kind, e.value])).toContainEqual([
      'registered_voter',
      'registered and qualified elector of the county by the filing deadline',
    ]);
    const commissioner = officeByTitle(MACOMB, 'Macomb County Commissioner, District 1');
    expect(commissioner.eligibility?.map((e) => e.kind)).toContain('residency');
  });

  it('county pay is left to each county', () => {
    for (const key of [WAYNE, OAKLAND, MACOMB, KEWEENAW]) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => o.pay_annual_cents),
        key,
      ).toEqual(offices.map(() => null));
    }
  });
});
