import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { riRules } from '@citizenrun/rules/states/ri';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import { appliesTo } from '../expand/offices.ts';
import type { ExpandUnit, ExpandUnitKind } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ri');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri');

// Counties have no local officers in Rhode Island. Their compact statewide inventory
// supplies all active units for the coverage test below.
const FAMILIES = [
  'statewide',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];
const STATE = 'state:RI';
const GOVERNOR = 'Governor of Rhode Island';
const PROVIDENCE = 'census:112811';
const WARWICK = 'census:118574';
const TIVERTON = 'census:134388';
const KINGSTON_WATER = 'census:134407';
const NEWPORT_DEMOCRATS = 'party:RI:44005:democratic';
const JUDGE = 'Judge of probate, Tiverton town';
const WARWICK_SCHOOL = 'School Committee, Warwick School District';
const PRIMARY_AND_GENERAL = [
  '2026-09-09 primary democratic',
  '2026-09-09 primary republican',
  '2026-11-03 general',
];
type Row = [string, string, number, boolean, string];

const runs = new Map<Family, PilotRun>();
let template: StateTemplate;

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'RI',
    officeTypeIds,
    powerIds,
    rules: riRules,
    isFixture: false,
  });
  if (!result.ok) {
    throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
  }
  template = result.template;
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: riRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): string[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function tracksOn(
  run: PilotRun,
  jurisdictionKey: string,
  title: string,
  date: string,
  kind: 'primary' | 'general',
) {
  const office = officeByTitle(run, jurisdictionKey, title);
  const election = electionsOf(run, office.slug).find(
    (e) =>
      e.election_date === date &&
      e.kind === kind &&
      (kind === 'general' || e.party === 'republican'),
  );
  if (election === undefined) {
    throw new Error(`no ${kind} on ${date} for ${title}`);
  }
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.opens_on,
    t.petition_due,
    t.closes_on,
    t.closes_time,
  ]);
}

describe('Rhode Island merged template', () => {
  it('expands statewide offices and skips county government', () => {
    expect(rulesFor('RI')).toBe(riRules);
    const run = family('statewide');
    expect(rows(run, STATE)).toContainEqual([GOVERNOR, 'governor', 1, false, 'tiger:state:44']);
    expect(run.expand.jurisdictions.filter((j) => j.kind === 'county')).toEqual([]);
    // The eighth Tuesday falls the day after Labor Day in 2026, so the primary
    // moves to Wednesday under § 17-15-1. The Governor has a four-year term.
    expect(datesOf(run, STATE, GOVERNOR)).toEqual(PRIMARY_AND_GENERAL);
    expect(tracksOn(run, STATE, GOVERNOR, '2026-09-09', 'primary')).toEqual([
      ['party_primary', '2026-06-22', '2026-07-10', '2026-06-24', '16:00'],
    ]);
    expect(tracksOn(run, STATE, GOVERNOR, '2026-11-03', 'general')).toEqual([
      ['independent', '2026-06-22', '2026-07-10', '2026-06-24', '16:00'],
    ]);
  });
  it('keeps a city ward and a town probate judge on their own districts', () => {
    const ward = 'City Council member, Providence city, Ward 1';
    const city = family('municipal');
    expect(rows(city, PROVIDENCE)).toHaveLength(16);
    expect(rows(city, PROVIDENCE)).toContainEqual([
      ward,
      'city-council',
      1,
      false,
      'parent_fallback:census:112811:ward-1',
    ]);
    expect(datesOf(city, PROVIDENCE, ward)).toEqual(PRIMARY_AND_GENERAL);
    const courts = family('courts');
    expect(rows(courts, TIVERTON)).toContainEqual([
      JUDGE,
      'trial-judge',
      1,
      false,
      'tiger:cousub:4400570880',
    ]);
    expect(datesOf(courts, TIVERTON, JUDGE)).toEqual([
      ...PRIMARY_AND_GENERAL,
      '2028-09-12 primary democratic',
      '2028-09-12 primary republican',
      '2028-11-07 general',
    ]);
  });
  it('distinguishes nonpartisan school elections, unknown district seats and appointed boards', () => {
    const schools = family('schools');
    expect(rows(schools, WARWICK)).toEqual([
      [WARWICK_SCHOOL, 'school-board', 1, true, 'tiger:unsd:4401110'],
    ]);
    expect(datesOf(schools, WARWICK, WARWICK_SCHOOL)).toEqual([
      '2026-11-03 general',
      '2028-11-07 general',
    ]);
    const special = family('special-districts');
    expect(rows(special, KINGSTON_WATER)).toEqual([
      ['Kingston Water District', 'special-district-other', 1, true, 'county_approx:census:134407'],
    ]);
    expect(datesOf(special, KINGSTON_WATER, 'Kingston Water District')).toEqual([]);
    expect(rows(special, 'census:112825')).toEqual([]); // Providence Housing Authority
  });
  it('creates a committee seat per county and party with just that party’s primary', () => {
    const run = family('party');
    const title = 'Newport County Democratic Party Ward and Town Committee Member';
    expect(run.expand.jurisdictions.filter((j) => j.kind === 'party')).toHaveLength(4);
    expect(rows(run, NEWPORT_DEMOCRATS)).toEqual([
      [title, 'party-precinct-committee', 1, true, 'county_approx:party:RI:44005:democratic'],
    ]);
    expect(datesOf(run, NEWPORT_DEMOCRATS, title)).toEqual([
      '2026-09-09 primary democratic',
      '2028-09-12 primary democratic',
    ]);
  });
  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(FAMILIES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

type SavedUnit = {
  readonly key: string;
  readonly kind: ExpandUnitKind;
  readonly name: string;
  readonly UNIT_TYPE?: string | null;
  readonly FUNCTION_NAME: string | null;
  readonly SCHOOL_LEVEL_DESCRIPTION?: string | null;
  readonly POPULATION: number | null;
};

function expandUnit(unit: SavedUnit): ExpandUnit {
  const code = /^(\d+)/.exec(unit.UNIT_TYPE ?? '')?.[1];
  return {
    key: unit.key,
    kind: unit.kind,
    name: unit.name,
    population: unit.POPULATION,
    censusActive: true,
    timezone: null,
    unitTypeCode: code === undefined ? null : Number(code),
    functionName: unit.FUNCTION_NAME,
    schoolLevel: unit.SCHOOL_LEVEL_DESCRIPTION ?? null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${unit.key}`,
    exactViaKeys: [],
  };
}

type Coverage = 'entry' | 'placeholder entry' | 'step 3 placeholder' | 'not elected' | 'uncovered';

/** How expansion places a unit: on an entry, a `placeholder: true` entry, step 3, or nowhere. */
function coverage(unit: SavedUnit): Coverage {
  const match = matchUnit(expandUnit(unit), template);
  if (match.kind === 'special_district') {
    const block = template.special_districts[match.index];
    if (block === undefined) {
      return 'uncovered';
    }
    if (!block.elected.value) {
      return 'not elected';
    }
    return block.offices.length > 0 ? 'entry' : 'step 3 placeholder';
  }
  if (match.kind === 'none') {
    // A special district no block classifies gets PIPE-expand step 3's placeholder office.
    return unit.kind === 'special_district' ? 'step 3 placeholder' : 'uncovered';
  }
  const type = template.government_types[match.index];
  if (type === undefined) {
    return 'uncovered';
  }
  if (!type.elected.value) {
    return 'not elected';
  }
  const applying = type.offices.filter((entry, j) =>
    appliesTo(
      entry,
      `government_types.${String(match.index)}.offices.${String(j)}`,
      unit.name,
      unit.POPULATION,
    ),
  );
  if (applying.some((entry) => entry.placeholder !== true)) {
    return 'entry';
  }
  // A type with no applying entry gives each unit PIPE-expand step 3's placeholder office.
  return applying.length > 0 ? 'placeholder entry' : 'step 3 placeholder';
}

it('places every active Rhode Island unit without inferring an election for an appointed board', async () => {
  const text = await readFile(join(FIXTURE, 'counties', 'units.ndjson'), 'utf8');
  const units = text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as SavedUnit);
  expect(new Set(units.map((u) => u.key)).size).toBe(161);
  const counts: Record<string, Partial<Record<Coverage, number>>> = {};
  for (const unit of units) {
    if (unit.key === STATE) continue; // covered by the Governor above
    const kind = (counts[unit.kind] ??= {});
    const placed = coverage(unit);
    expect(placed, unit.name).not.toBe('uncovered');
    kind[placed] = (kind[placed] ?? 0) + 1;
  }
  expect(counts).toEqual({
    city: { entry: 8 },
    township: { entry: 29, 'placeholder entry': 2 },
    school_district: { entry: 2, 'placeholder entry': 29, 'step 3 placeholder': 5 },
    special_district: { 'not elected': 34, 'step 3 placeholder': 51 },
  });
});
