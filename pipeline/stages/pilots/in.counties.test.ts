// Indiana's counties fragment, alone (D-950): checked as a fragment and expanded over the captured
// rows of Harrison County (18061), Dearborn County (18029), Ohio County (18115) and the consolidated
// city of Indianapolis, which holds Marion County's officers (the listing has no Marion County
// unit), with the counties part composed alone on the federal holiday list. Every expected value is
// written by hand from the fragment, the cited sections and the capture's listing rows; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  IN_COUNTY_CYCLE,
  IN_COUNTY_GENERAL,
  IN_COUNTY_PARTISAN,
  inCountiesPart,
} from '@citizenrun/rules/states/in/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'in', 'counties');
/** The municipal family's city type, which Marion County's officers' extension entries name. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;

const HARRISON_COUNTY = 'census:190098'; // population 39,978
const DEARBORN_COUNTY = 'census:163424'; // population 51,435
const OHIO_COUNTY = 'census:207932'; // population 5,996, the least populous
const INDIANAPOLIS = 'census:207957'; // Indianapolis city (balance), Marion County's consolidated city

const federal = (year: number) => ({ state: 'IN', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Indiana part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'municipality')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !inCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !inCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'IN', holidays: federal, parts: [inCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'in-counties-'));
  const templatePath = join(tmp, 'in.yaml');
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

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/** The officers Ind. Const. art. 6, sec. 2 elects in each county, with the county assessor. */
function rowOffices(prefix: string): Row[] {
  return [
    [`${prefix} Assessor`, 'county-assessor', 1, false],
    [`${prefix} Auditor`, 'county-clerk', 1, false],
    [`${prefix} Clerk of the Circuit Court`, 'county-row-other', 1, false],
    [`${prefix} Coroner`, 'county-row-other', 1, false],
    [`${prefix} Recorder`, 'county-row-other', 1, false],
    [`${prefix} Sheriff`, 'sheriff', 1, false],
    [`${prefix} Surveyor`, 'county-row-other', 1, false],
    [`${prefix} Treasurer`, 'county-treasurer', 1, false],
  ];
}

/** A county whose board and council sizes no source read gives: the two placeholder entries. */
function placeholderBodies(county: string): Row[] {
  return [
    [`${county} Board of Commissioners`, 'county-executive', 1, true],
    [`${county} Council`, 'county-commission', 1, true],
  ];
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

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds the sheriffs' and county assessors' 2026 elections: the May 5 primary (IC 3-10-1-3) and the
// November 3 general (IC 3-10-2-1); their next, in 2030, lies beyond it.
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-05-05', 'primary', 'democratic'],
  ['2026-05-05', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];

describe('Indiana counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'IN' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'IN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => o.key)).toEqual([
      'harrison-board-of-commissioners',
      'board-of-commissioners',
      'harrison-county-council-at-large',
      'harrison-county-council',
      'county-council',
      'auditor',
      'recorder',
      'treasurer',
      'sheriff',
      'coroner',
      'surveyor',
      'clerk-of-the-circuit-court',
      'assessor',
      'prosecuting-attorney',
      'dearborn-ohio-prosecuting-attorney',
    ]);
    const marion = whole.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices);
    const all = [...offices, ...marion];
    expect([...new Set(all.map((o) => o.schedule))].sort()).toEqual([
      IN_COUNTY_CYCLE,
      IN_COUNTY_GENERAL,
    ]);
    expect([...new Set(all.map((o) => o.track_set))]).toEqual([IN_COUNTY_PARTISAN]);
    expect(
      all.filter((o) => o.schedule === IN_COUNTY_GENERAL).map((o) => [o.key, o.stagger]),
    ).toEqual(
      ['sheriff', 'assessor', 'marion-sheriff', 'marion-assessor'].map((key) => [
        key,
        [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      ]),
    );
    expect(whole.template.county_pay).toBe('local');
    expect(inCountiesPart.countyPay).toBeUndefined();
    expect(all.every((o) => o.pay === null)).toBe(true);
  });

  it('the placeholder entries carry no count', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const entries = whole.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.placeholder === true);
    expect(entries.map((o) => [o.key, o.office_type])).toEqual([
      ['board-of-commissioners', 'county-executive'],
      ['county-council', 'county-commission'],
    ]);
    for (const entry of entries) {
      expect(entry.applies_to).toBeNull();
      expect(entry.seats).toEqual({
        arrangement: 'at_large',
        count: null,
        district_count: null,
        label_pattern: null,
      });
      expect(entry.body_size).toBeNull();
      expect(entry.stagger).toEqual([]);
      expect(entry.term_years).toBeNull();
      expect(entry.schedule).toBe(IN_COUNTY_CYCLE);
    }
  });

  it('each saved unit expands to its offices', () => {
    // Harrison County: its own pages give a three-member board of commissioners and a seven-member
    // council, three at large and four from districts.
    expect(unitOffices(HARRISON_COUNTY)).toEqual(
      (
        [
          ['Harrison County Board of Commissioners', 'county-executive', 3, false],
          ['Harrison County Council, At Large', 'county-commission', 3, false],
          ['Harrison County Council, District 1', 'county-commission', 1, false],
          ['Harrison County Council, District 2', 'county-commission', 1, false],
          ['Harrison County Council, District 3', 'county-commission', 1, false],
          ['Harrison County Council, District 4', 'county-commission', 1, false],
          ['Harrison County Prosecuting Attorney', 'district-attorney', 1, false],
          ...rowOffices('Harrison County'),
        ] as Row[]
      ).sort(byTitle),
    );
    // Dearborn County: the placeholder bodies, its officers, and the prosecuting attorney of the
    // circuit it shares with Ohio County.
    expect(unitOffices(DEARBORN_COUNTY)).toEqual(
      (
        [
          ...placeholderBodies('Dearborn County'),
          ['Prosecuting Attorney, Dearborn and Ohio Counties', 'district-attorney', 1, false],
          ...rowOffices('Dearborn County'),
        ] as Row[]
      ).sort(byTitle),
    );
    // Ohio County: no prosecuting attorney of its own.
    expect(unitOffices(OHIO_COUNTY)).toEqual(
      ([...placeholderBodies('Ohio County'), ...rowOffices('Ohio County')] as Row[]).sort(byTitle),
    );
  });

  it('county council has district and at-large seats', () => {
    const atLarge = officeByTitle(HARRISON_COUNTY, 'Harrison County Council, At Large');
    expect([atLarge.seats, atLarge.body_size, atLarge.term_years]).toEqual([3, 7, 4]);
    expect(atLarge.district_key).toBe('tiger:county:18061');
    for (const n of [1, 2, 3, 4]) {
      const district = officeByTitle(
        HARRISON_COUNTY,
        `Harrison County Council, District ${String(n)}`,
      );
      expect(district.district_key).toBe(
        `parent_fallback:${HARRISON_COUNTY}:district-${String(n)}`,
      );
      expect([district.seats, district.body_size, district.partisan]).toEqual([1, 7, true]);
    }
  });

  it('Marion County and Indianapolis take the consolidated offices', () => {
    // The listing holds Marion County only as its consolidated city: Marion County's officers are
    // the extension entries of the city type, and the board of commissioners and county council
    // are not elected there (the Mayor of Indianapolis is the county executive and the City-County
    // Council the fiscal body, both the municipal family's).
    expect(unitOffices(INDIANAPOLIS)).toEqual(
      (
        [
          ['Marion County Prosecuting Attorney', 'district-attorney', 1, false],
          ...rowOffices('Marion County'),
        ] as Row[]
      ).sort(byTitle),
    );
    expect(
      officesOf(run, INDIANAPOLIS).every((o) => o.district_key === 'tiger:place:1836003'),
    ).toBe(true);
    expect(electionDates(INDIANAPOLIS, 'Marion County Sheriff')).toEqual(ELECTED_2026);
  });

  it('the prosecuting attorney of Dearborn and Ohio counties sits on their union', () => {
    const office = officeByTitle(
      DEARBORN_COUNTY,
      'Prosecuting Attorney, Dearborn and Ohio Counties',
    );
    expect(office.district_key).toBe('county_union:IN:in-prosecutor-dearborn-ohio');
    expect(
      officesOf(run, OHIO_COUNTY).filter((o) => o.office_type_id === 'district-attorney'),
    ).toEqual([]);
  });

  it('a county with no sourced board sizes gets the placeholder entries', () => {
    for (const [key, county] of [
      [DEARBORN_COUNTY, 'Dearborn County'],
      [OHIO_COUNTY, 'Ohio County'],
    ] as const) {
      for (const title of [`${county} Board of Commissioners`, `${county} Council`]) {
        const office = officeByTitle(key, title);
        expect(office).toMatchObject({
          placeholder: true,
          seats: 1,
          body_size: null,
          term_years: null,
          pay_annual_cents: null,
          where_to_file: null,
        });
        expect(run.expand.officePowers.filter((p) => p.office_key === office.slug)).toEqual([]);
        // The cycle schedule gives no year without a result-derived cycle (D-923).
        expect(electionsOf(run, office.slug)).toEqual([]);
      }
    }
    // Harrison takes its own entries, not the placeholders.
    expect(officesOf(run, HARRISON_COUNTY).filter((o) => o.placeholder)).toEqual([]);
  });

  it('sheriffs and assessors are elected in 2026; the other officers only on a derived cycle', () => {
    for (const [key, county] of [
      [HARRISON_COUNTY, 'Harrison County'],
      [OHIO_COUNTY, 'Ohio County'],
      [INDIANAPOLIS, 'Marion County'],
    ] as const) {
      expect(electionDates(key, `${county} Sheriff`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${county} Assessor`)).toEqual(ELECTED_2026);
      for (const name of ['Auditor', 'Recorder', 'Treasurer', 'Coroner', 'Surveyor']) {
        expect(electionDates(key, `${county} ${name}`), name).toEqual([]);
      }
    }
  });

  it('the declaration window closes at noon on the eighty-eighth day', () => {
    const sheriff = officeByTitle(HARRISON_COUNTY, 'Harrison County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-01-07', '2026-02-06', '12:00']]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-07-15', '12:00'],
      // Noon July 3, 2026 is the observed Independence Day: the next business day (IC 3-5-4-1.5).
      ['write_in', '2026-07-06', '12:00'],
    ]);
  });

  it('elections follow the schedules', () => {
    for (const key of [HARRISON_COUNTY, DEARBORN_COUNTY, OHIO_COUNTY, INDIANAPOLIS]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2024-12-11', office.title).toBe(true);
          expect(election.election_date <= '2029-01-14', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
    expect(run.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });
});
