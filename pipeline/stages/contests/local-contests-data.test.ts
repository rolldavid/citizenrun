// data/local-contests.yaml against the measured history fixtures: every rule loads and holds no
// personal data, every fixture family the rules placed still places on the same inventory key, and
// each state's share of local office groups placed is above the bar or the state is listed with the
// reason the rules cannot reach it (PIPE-contest-inventory, D-942 O-B).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { INVENTORY_UNIT_KINDS, LocalContestRulesSchema, loadLocalContestRules } from './rules.ts';
import type { LocalContestRule } from './rules.ts';
import { foldUnitName, placeGroup, resolveInventoryContest } from './resolve.ts';
import type { InventoryOfficeRef, PlaceableGroup, UnitIndexEntry } from './resolve.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'history');
const RULES_TEXT = readFileSync(join(dataDir(), 'local-contests.yaml'), 'utf8');
const RULES = parseYamlWith(RULES_TEXT, 'data/local-contests.yaml', LocalContestRulesSchema);

/** The share of a state's local office groups the rules must place. */
const BAR = 0.6;

/** The classes a measured group was counted in; only `local` groups are in the bar's denominator. */
const GROUP_CLASSES = ['local', 'court_district', 'ballot', 'state'] as const;
const REASONS = ['no_rule', 'unit_not_found', 'unit_ambiguous', 'label_unreadable'] as const;

const UnitSchema = z.strictObject({
  key: z.string().regex(/^census:\d{6}$/),
  kind: z.enum(INVENTORY_UNIT_KINDS),
  name: z.string().min(1).max(200),
  county_geoids: z.array(z.string().regex(/^\d{5}$/)),
  active: z.boolean(),
});

const FamilySchema = z.strictObject({
  source: z.string(),
  year: z.int().min(2018).max(2030),
  kind: z.enum(['general', 'primary', 'general_runoff', 'special']),
  office_text: z.string().min(1).max(300),
  district_text: z.string().max(200).nullable(),
  jurisdiction_text: z.string().max(200).nullable(),
  county_fips: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  class: z.enum(GROUP_CLASSES),
  groups: z.int().min(1),
  key: z.string(),
});

const StateFixtureSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  source: z.string(),
  years_read: z.array(z.int()),
  groups: z.int().min(0),
  years: z.record(
    z.string().regex(/^\d{4}$/),
    z.strictObject({ groups: z.int().min(0), placed: z.int().min(0) }),
  ),
  unplaced: z.partialRecord(z.enum(GROUP_CLASSES), z.partialRecord(z.enum(REASONS), z.int())),
  families: z.array(FamilySchema),
  units: z.array(UnitSchema),
});
type StateFixture = z.infer<typeof StateFixtureSchema>;

const ResultsGroupSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  source: z.string(),
  year: z.int(),
  election_date: z.iso.date().optional(),
  kind: z.literal('general').optional(),
  special: z.boolean().optional(),
  magnitude: z.int().positive().optional(),
  county_fips: z
    .string()
    .regex(/^\d{5}$/)
    .optional(),
  office_text: z.string(),
  district_text: z.string().nullable(),
  jurisdiction_text: z.string().nullable(),
  key: z.string().optional(),
});
const ResultsFixtureSchema = z.strictObject({
  note: z.string(),
  groups: z.array(ResultsGroupSchema),
  unplaced: z.array(ResultsGroupSchema),
  units: z.array(UnitSchema),
});

/**
 * States whose local office groups the rules cannot place above the bar, each with why. A state
 * leaves this list when its share passes the bar (the last case checks both directions).
 */
const BELOW_BAR: Readonly<Record<string, string>> = {
  CA: 'the MEDSL file names no city or district body; the county results sources place the rest',
  CO: 'district attorneys sit by judicial district and transit directors by lettered district',
  DC: 'advisory neighborhood commission districts are no unit and their labels are no seat label',
  GA: 'seats written AT-LARGE or by place name, and soil and water districts of several counties',
  HI: 'Honolulu is a city unit and the Maui council residency areas are no seat label',
  IA: 'township trustees and clerks: the townships are not stage 1 units',
  IL: 'every local string is a circuit judge, an advisory question or a regional superintendent',
  IN: 'school corporations, county councils and several county row offices of one type',
  MA: 'sheriffs and commissioners of counties that are no units, and district attorneys by district',
  MD: 'BOARD OF EDUCATION is a STATE string of the office map, so no rule may match it',
  MO: 'every local row is a circuit judge',
  MT: 'combined offices, justices of the peace, and Butte-Silver Bow, which is no county unit',
  NC: 'seats labelled by letter or name, and district attorneys by prosecutorial district',
  NE: 'college, natural resources and power districts of several counties elected by subdistricts the file does not name',
  NJ: 'municipal offices written in many forms, regional school boards and unexpired terms',
  NM: 'commissioners by district with no district written; COUNTY CLERK and PROBATE JUDGE are office map strings',
  NV: 'justices of the peace by township and seats labelled by letter',
  NY: 'town offices written in many forms, and city and family court judges',
  SC: 'CLERK OF COURT and PROBATE JUDGE are office map strings; counties with several school districts',
  TX: 'county offices numbered by precinct and place, a label form the rules do not read',
  VA: 'seats named by magisterial district or ordinal ward, and city school boards by number',
  WV: 'COUNTY CLERK is an office map string; surveyors share their type with circuit clerks',
};

/**
 * Rules whose measured strings all name a unit stage 1 does not hold, so they place nothing in the
 * measure: San Francisco's sheriff (the city and county is a city unit, not a county unit).
 */
const MATCHED_WITHOUT_UNIT: readonly string[] = [
  'CA medsl ^SHERIFF$',
  'MA medsl ^(?:REPRESENTATIVE )?TOWN MEETING(?: MEMBERS?)?$',
];

/** States whose files read hold no local row at all. */
const NO_LOCAL_ROWS: ReadonlySet<string> = new Set(['PA', 'TN']);

function units(rows: readonly z.infer<typeof UnitSchema>[]): readonly UnitIndexEntry[] {
  return rows.map((row) => ({
    key: row.key,
    kind: row.kind,
    name: row.name,
    folded: foldUnitName(row.name, []),
    countyGeoids: row.county_geoids,
    active: row.active,
  }));
}

function group(row: {
  source: string;
  office_text: string;
  district_text: string | null;
  jurisdiction_text: string | null;
  county_fips?: string | null | undefined;
  election_date?: string | undefined;
  kind?: string | undefined;
  special?: boolean | undefined;
  magnitude?: number | undefined;
}): PlaceableGroup {
  return {
    source: row.source,
    ...(row.election_date !== undefined &&
    row.kind === 'general' &&
    row.special !== undefined &&
    row.magnitude !== undefined
      ? {
          electionDate: row.election_date,
          kind: row.kind,
          special: row.special,
          magnitude: row.magnitude,
        }
      : {}),
    officeText: row.office_text,
    districtText: row.district_text,
    jurisdictionText: row.jurisdiction_text,
    countyFips: row.county_fips ?? null,
  };
}

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
}

const STATE_FILES = readdirSync(FIXTURES)
  .filter((name) => /^[a-z]{2}\.json$/.test(name))
  .sort();
const STATES: readonly StateFixture[] = STATE_FILES.map((name) =>
  StateFixtureSchema.parse(readFixture(name)),
);
const RESULT_FILES = [
  'results-sources.json',
  'ca-ceda.json',
  'in-trustee.json',
  'state-results-rules.json',
];
const samples = RESULT_FILES.map((name) => ResultsFixtureSchema.parse(readFixture(name)));
const RESULTS = {
  groups: samples.flatMap((sample) => sample.groups),
  unplaced: samples.flatMap((sample) => sample.unplaced),
  units: samples.flatMap((sample) => sample.units),
};

type Measure = { localGroups: number; localPlaced: number; placedRules: Set<LocalContestRule> };

/** Places every family of a state with the repository's rules. */
function measure(fixture: StateFixture): Measure {
  const index = units(fixture.units);
  const placedRules = new Set<LocalContestRule>();
  let localPlaced = 0;
  let localGroups = 0;
  for (const family of fixture.families) {
    const placed = placeGroup(group(family), RULES, index, fixture.state);
    if (family.class === 'local') localGroups += family.groups;
    if ('reason' in placed) continue;
    placedRules.add(placed.rule);
    if (family.class === 'local') localPlaced += family.groups;
  }
  for (const count of Object.values(fixture.unplaced.local ?? {})) localGroups += count;
  return { localGroups, localPlaced, placedRules };
}

const MEASURED = new Map(STATES.map((fixture) => [fixture.state, measure(fixture)]));

// Personal data the rules and fixtures must never hold (D-084).
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;
const PHONE = /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/;
const STREET =
  /\b\d{1,6} [A-Za-z]+(?: [A-Za-z]+)? (?:STREET|ST|AVENUE|AVE|ROAD|RD|DRIVE|DR|LANE|LN|BOULEVARD|BLVD)\b/i;
/** A judge's retention, a recall or a vote on a person names that person: never a placed family. */
const NAMES_A_PERSON = /\b(?:RETAIN|RETAINED|RETENTION|RECALL)\b|\bSHALL\b/;

describe('data/local-contests.yaml', () => {
  it('loads with every office type known', async () => {
    const rules = await loadLocalContestRules();
    expect(rules.length).toBe(RULES.length);
  });

  it('holds no email, phone number, street address or link', () => {
    expect(RULES_TEXT).not.toMatch(EMAIL);
    expect(RULES_TEXT).not.toMatch(PHONE);
    expect(RULES_TEXT).not.toMatch(STREET);
    expect(RULES_TEXT).not.toMatch(/https?:\/\//);
  });

  it('writes no pattern twice for one state and source', () => {
    const seen = new Set<string>();
    for (const rule of RULES) {
      const key = `${rule.state}|${rule.source}|${rule.office_pattern}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it('every rule of a measured state places at least one measured family', () => {
    const measured = new Set([...STATES.map((s) => s.state)]);
    const used = new Set<LocalContestRule>();
    for (const m of MEASURED.values()) for (const rule of m.placedRules) used.add(rule);
    const index = units(RESULTS.units);
    for (const row of RESULTS.groups) {
      const placed = placeGroup(group(row), RULES, index, row.state);
      if (!('reason' in placed)) used.add(placed.rule);
    }
    const unused = RULES.filter((rule) => measured.has(rule.state) && !used.has(rule)).map(
      (rule) => `${rule.state} ${rule.source} ${rule.office_pattern}`,
    );
    expect(unused).toEqual(MATCHED_WITHOUT_UNIT);
  });
});

describe('the history fixtures', () => {
  it('cover every state of the measure, one file each', () => {
    expect(STATES.map((s) => s.state)).toEqual(
      STATE_FILES.map((name) => name.slice(0, 2).toUpperCase()),
    );
    expect(STATES.length).toBeGreaterThanOrEqual(34);
  });

  it('hold counts, offices and places only: no personal data', () => {
    for (const name of [...STATE_FILES, ...RESULT_FILES]) {
      const text = readFileSync(join(FIXTURES, name), 'utf8');
      expect(text, name).not.toMatch(EMAIL);
      expect(text, name).not.toMatch(PHONE);
      expect(text, name).not.toMatch(STREET);
      expect(text, name).not.toMatch(/"(?:candidate|name_on_ballot|votes|party)"/);
    }
    for (const fixture of STATES) {
      for (const family of fixture.families) {
        expect(family.office_text, fixture.state).not.toMatch(NAMES_A_PERSON);
      }
    }
  });

  it('count every group once: by year, and as placed families or unplaced counts', () => {
    for (const fixture of STATES) {
      const byYear = Object.values(fixture.years).reduce((n, y) => n + y.groups, 0);
      const placedByYear = Object.values(fixture.years).reduce((n, y) => n + y.placed, 0);
      const placed = fixture.families.reduce((n, f) => n + f.groups, 0);
      const unplaced = Object.values(fixture.unplaced)
        .flatMap((reasons) => Object.values(reasons))
        .reduce((n, c) => n + c, 0);
      expect(byYear, fixture.state).toBe(fixture.groups);
      expect(placed + unplaced, fixture.state).toBe(fixture.groups);
      expect(placedByYear, fixture.state).toBe(placed);
    }
  });
});

describe('placement of the measured local contests', () => {
  it.each(STATES.map((s) => [s.state, s] as const))(
    '%s: every family the rules placed still places on its key',
    (_state, fixture) => {
      const index = units(fixture.units);
      for (const family of fixture.families) {
        const placed = placeGroup(group(family), RULES, index, fixture.state);
        expect('reason' in placed ? placed.reason : placed.key, family.office_text).toBe(
          family.key,
        );
      }
    },
  );

  it.each(
    STATES.filter((s) => !(s.state in BELOW_BAR) && !NO_LOCAL_ROWS.has(s.state)).map(
      (s) => [s.state] as const,
    ),
  )(`%s places more than ${String(BAR * 100)}% of its local office groups`, (state) => {
    const m = MEASURED.get(state);
    expect(m).toBeDefined();
    if (m === undefined) return;
    expect(m.localGroups).toBeGreaterThan(0);
    expect(m.localPlaced / m.localGroups).toBeGreaterThan(BAR);
  });

  it('a state is listed below the bar exactly when its share is at or under it', () => {
    for (const fixture of STATES) {
      if (NO_LOCAL_ROWS.has(fixture.state)) {
        expect(fixture.groups, fixture.state).toBe(0);
        continue;
      }
      const m = MEASURED.get(fixture.state);
      if (m === undefined) continue;
      const share = m.localGroups === 0 ? 0 : m.localPlaced / m.localGroups;
      expect(fixture.state in BELOW_BAR, `${fixture.state} ${share.toFixed(3)}`).toBe(share <= BAR);
    }
  });

  it('binds the 17 Arizona Recorder contest groups to 15 countywide Recorder seats only', () => {
    const az = STATES.find((fixture) => fixture.state === 'AZ');
    if (!az) throw new Error('missing Arizona history fixture');
    const index = units(az.units);
    const recorders = az.families.filter((family) =>
      family.office_text.endsWith(' COUNTY RECORDER'),
    );
    expect(recorders).toHaveLength(15);
    expect(new Set(recorders.map((row) => row.key)).size).toBe(15);
    expect(recorders.reduce((n, r) => n + r.groups, 0)).toBe(17);
    for (const row of recorders) {
      const county = index.find(
        (u) => u.kind === 'county' && u.countyGeoids.includes(row.county_fips ?? ''),
      );
      if (!county) throw new Error('missing county');
      const key = 'AZ|' + county.key + '|county-row-other|all';
      const recorder: InventoryOfficeRef = {
        slug: 'recorder',
        identity: county.key + '|county-recorder',
        office_type_id: 'county-row-other',
        jurisdiction_key: county.key,
        district_key: county.key,
        title: county.name + ' Recorder',
      };
      const clerk = {
        ...recorder,
        slug: 'court-clerk',
        identity: county.key + '|clerk-of-superior-court',
        title: county.name + ' Clerk of the Superior Court',
      };
      const resolve = (offices: InventoryOfficeRef[]) =>
        resolveInventoryContest(group(row), { state: 'AZ', rules: RULES, units: index, offices });
      expect(resolve([clerk, recorder])).toEqual({ key, officeSlug: 'recorder' });
      expect(resolve([clerk])).toEqual({ reason: 'no_office' });
      expect(resolve([recorder, { ...recorder, slug: 'duplicate' }])).toEqual({
        reason: 'no_office',
      });
      expect(resolve([{ ...recorder, office_type_id: 'county-clerk' }])).toEqual({
        reason: 'no_office',
      });
    }
  });

  it('leaves Texas MEDSL tax assessor-collectors unplaced and preserves separate results offices', () => {
    const texas = STATES.find((fixture) => fixture.state === 'TX');
    if (!texas) throw new Error('missing Texas history fixture');
    const index = units(texas.units);
    const place = (source: string, officeText: string) =>
      placeGroup(
        group({
          source,
          office_text: officeText,
          district_text: null,
          jurisdiction_text: 'Harris County',
          county_fips: '48201',
        }),
        RULES,
        index,
        'TX',
      );
    expect(place('medsl', 'HARRIS COUNTY TAX ASSESSOR-COLLECTOR')).toMatchObject({
      reason: 'no_rule',
    });
    expect(place('clarity-enr', 'County Tax Assessor-Collector')).toMatchObject({
      key: 'TX|census:175891|county-assessor|all',
    });
    expect(place('clarity-enr', 'County Treasurer')).toMatchObject({
      key: 'TX|census:175891|county-treasurer|all',
    });
  });

  it('places the local contests the results sources name, on the same keys', () => {
    const index = units(RESULTS.units);
    for (const row of RESULTS.groups) {
      const placed = placeGroup(group(row), RULES, index, row.state);
      expect('reason' in placed ? placed.reason : placed.key, row.office_text).toBe(row.key);
    }
    for (const row of RESULTS.unplaced) {
      const placed = placeGroup(group(row), RULES, index, row.state);
      expect('reason' in placed ? placed.reason : placed.key, row.office_text).toBe('no_rule');
    }
  });

  it('places Florida Enhanced Voting county/municipal and Michigan Clarity non-ordinal/partial local contests', () => {
    const flUnits = units([
      {
        key: 'census:194474',
        kind: 'county',
        name: 'Volusia County',
        county_geoids: ['12127'],
        active: true,
      },
      {
        key: 'census:194499',
        kind: 'city',
        name: 'Deltona city',
        county_geoids: ['12127'],
        active: true,
      },
      {
        key: 'census:194500',
        kind: 'school_district',
        name: 'Volusia County School District',
        county_geoids: ['12127'],
        active: true,
      },
    ]);
    const flPlace = (officeText: string) =>
      placeGroup(
        group({
          source: 'enhanced-voting',
          office_text: officeText,
          district_text: null,
          jurisdiction_text: 'Volusia County',
          county_fips: '12127',
        }),
        RULES,
        flUnits,
        'FL',
      );
    expect(flPlace('Mayor Deltona')).toMatchObject({ key: 'FL|census:194499|mayor|all' });
    expect(flPlace('City Commissioner Deltona District 2')).toMatchObject({
      key: 'FL|census:194499|city-council|2',
    });
    expect(flPlace('County Sheriff')).toMatchObject({ key: 'FL|census:194474|sheriff|all' });
    expect(flPlace('Property Appraiser')).toMatchObject({
      key: 'FL|census:194474|county-assessor|all',
    });
    expect(flPlace('Tax Collector')).toMatchObject({
      key: 'FL|census:194474|county-treasurer|all',
    });
    expect(flPlace('Supervisor of Elections')).toMatchObject({
      key: 'FL|census:194474|county-clerk|all',
    });
    expect(flPlace('Clerk of the Circuit Court and Comptroller')).toMatchObject({
      key: 'FL|census:194474|county-row-other|all',
    });
    expect(flPlace('School Board Member District 3')).toMatchObject({
      key: 'FL|census:194500|school-board|3',
    });

    const miUnits = units([
      {
        key: 'census:166606',
        kind: 'county',
        name: 'Oakland County',
        county_geoids: ['26125'],
        active: true,
      },
      {
        key: 'census:166700',
        kind: 'city',
        name: 'Pontiac city',
        county_geoids: ['26125'],
        active: true,
      },
    ]);
    const miPlace = (officeText: string) =>
      placeGroup(
        group({
          source: 'clarity-enr',
          office_text: officeText,
          district_text: null,
          jurisdiction_text: 'Oakland',
          county_fips: '26125',
        }),
        RULES,
        miUnits,
        'MI',
      );
    expect(miPlace('County Commissioner District 5 - Democratic')).toMatchObject({
      key: 'MI|census:166606|county-commission|5',
    });
    expect(miPlace('County Sheriff Partial Term Ending 12/31/2028 - Republican')).toMatchObject({
      key: 'MI|census:166606|sheriff|all',
    });
    expect(miPlace('County Clerk & Register of Deeds')).toMatchObject({
      key: 'MI|census:166606|county-clerk|all',
    });
    expect(miPlace('Pontiac Mayor')).toMatchObject({ key: 'MI|census:166700|mayor|all' });
    expect(miPlace('Pontiac City Clerk')).toMatchObject({
      key: 'MI|census:166700|city-officer|all|clerk',
    });

    const inUnits = units([
      {
        key: 'census:163419',
        kind: 'county',
        name: 'Adams County',
        county_geoids: ['18001'],
        active: true,
      },
    ]);
    expect(
      placeGroup(
        group({
          source: 'medsl',
          office_text: 'ADAMS COUNTY COMMISSIONER',
          district_text: '01',
          jurisdiction_text: 'ADAMS',
          county_fips: '18001',
        }),
        RULES,
        inUnits,
        'IN',
      ),
    ).toMatchObject({
      key: 'IN|census:163419|county-executive|all',
      label: null,
    });

    const nyUnits = units([
      {
        key: 'census:186680',
        kind: 'township',
        name: 'Adams town',
        county_geoids: ['36045'],
        active: true,
      },
    ]);
    const nyJusticeRules = RULES.filter(
      (r) => r.state === 'NY' && r.source === 'medsl' && r.title === 'Town Justice',
    );
    expect(nyJusticeRules).toHaveLength(2);
    for (const rule of nyJusticeRules) {
      expect(rule.office_type_id).toBe('trial-judge');
      expect(rule.match_title).toBeUndefined();
    }
    expect(
      placeGroup(
        group({
          source: 'medsl',
          office_text: 'ADAMS TOWN JUSTICE',
          district_text: null,
          jurisdiction_text: 'JEFFERSON',
          county_fips: '36045',
        }),
        RULES,
        nyUnits,
        'NY',
      ),
    ).toMatchObject({
      key: 'NY|census:186680|trial-judge|all',
    });
  });

  it('resolves all 36 NY town council contests onto town council rather than town supervisor', () => {
    const ny = STATES.find((fixture) => fixture.state === 'NY');
    if (!ny) throw new Error('missing New York history fixture');
    const index = units(ny.units);
    const townCouncils = ny.families.filter((family) =>
      /\bTOWN\b.*\bCOUNCIL/u.test(family.office_text),
    );
    expect(townCouncils).toHaveLength(36);
    const unitByKey = new Map(index.map((u) => [u.key, u]));
    for (const row of townCouncils) {
      const unitKey = row.key.split('|')[1];
      if (!unitKey) throw new Error(`missing unit key in ${row.key}`);
      const unit = unitByKey.get(unitKey);
      if (!unit) throw new Error(`missing unit ${unitKey}`);
      const townSlug = unit.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const offices: InventoryOfficeRef[] = [
        {
          slug: `ny-${townSlug}-supervisor`,
          identity: `${unitKey}|town-supervisor|tiger:cousub:3600000000`,
          office_type_id: 'township-board',
          jurisdiction_key: unitKey,
          district_key: 'tiger:cousub:3600000000',
          title: `${unit.name} Supervisor`,
        },
        {
          slug: `ny-${townSlug}-council`,
          identity: `${unitKey}|town-council|tiger:cousub:3600000000`,
          office_type_id: 'city-council',
          jurisdiction_key: unitKey,
          district_key: 'tiger:cousub:3600000000',
          title: `${unit.name} Council`,
        },
      ];
      const resolved = resolveInventoryContest(group(row), {
        state: 'NY',
        rules: RULES,
        units: index,
        offices,
      });
      expect(resolved, row.office_text).toEqual({
        officeSlug: `ny-${townSlug}-council`,
        key: `NY|${unitKey}|city-council|all`,
      });
    }
  });

  it('resolves NE, MO, IL, WI, and AK local contest fixture titles to template offices with zero ambiguous collisions', () => {
    const neUnits = units([
      {
        key: 'census:980101',
        kind: 'county',
        name: 'Adams County',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980102',
        kind: 'city',
        name: 'Hastings city',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980103',
        kind: 'city',
        name: 'Ayr village',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980104',
        kind: 'school_district',
        name: 'Hastings Public Schools',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980105',
        kind: 'school_district',
        name: 'Educational Serv Unit 9',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980106',
        kind: 'school_district',
        name: 'Central Community College Area',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980107',
        kind: 'special_district',
        name: 'Central Platte Natural Resources District',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980108',
        kind: 'special_district',
        name: 'Southern Public Power District',
        county_geoids: ['31001'],
        active: true,
      },
      {
        key: 'census:980109',
        kind: 'special_district',
        name: 'Juniata Rural Fire Protection District',
        county_geoids: ['31001'],
        active: true,
      },
    ]);
    const neOffices: InventoryOfficeRef[] = [
      {
        slug: 'ne-adams-commissioner-d1',
        identity: 'census:980101|county-commissioners|parent_fallback:census:980101:district-1',
        jurisdiction_key: 'census:980101',
        office_type_id: 'county-commission',
        district_key: 'parent_fallback:census:980101:district-1',
        title: 'Adams County Board of Commissioners, District 1',
      },
      {
        slug: 'ne-adams-register-of-deeds',
        identity: 'census:980101|register-of-deeds|census:980101',
        jurisdiction_key: 'census:980101',
        office_type_id: 'county-row-other',
        district_key: 'census:980101',
        title: 'Adams County Register of Deeds',
      },
      {
        slug: 'ne-adams-surveyor',
        identity: 'census:980101|surveyor|census:980101',
        jurisdiction_key: 'census:980101',
        office_type_id: 'county-row-other',
        district_key: 'census:980101',
        title: 'Adams County Surveyor',
      },
      {
        slug: 'ne-hastings-mayor',
        identity: 'census:980102|mayor|census:980102',
        jurisdiction_key: 'census:980102',
        office_type_id: 'mayor',
        district_key: 'census:980102',
        title: 'Hastings city Mayor',
      },
      {
        slug: 'ne-ayr-trustees',
        identity: 'census:980103|village-board|census:980103',
        jurisdiction_key: 'census:980103',
        office_type_id: 'city-council',
        district_key: 'census:980103',
        title: 'Ayr village Board of Trustees',
      },
      {
        slug: 'ne-hastings-school-board',
        identity: 'census:980104|school-board|census:980104',
        jurisdiction_key: 'census:980104',
        office_type_id: 'school-board',
        district_key: 'census:980104',
        title: 'Hastings Public Schools Board of Education',
      },
      {
        slug: 'ne-esu-9-d2',
        identity: 'census:980105|esu-board|parent_fallback:census:980105:district-2',
        jurisdiction_key: 'census:980105',
        office_type_id: 'school-board',
        district_key: 'parent_fallback:census:980105:district-2',
        title: 'Educational Serv Unit 9 Board, District 2',
      },
      {
        slug: 'ne-central-cc-d3',
        identity: 'census:980106|cc-board|parent_fallback:census:980106:district-3',
        jurisdiction_key: 'census:980106',
        office_type_id: 'community-college-board',
        district_key: 'parent_fallback:census:980106:district-3',
        title: 'Central Community College Area Board of Governors, District 3',
      },
      {
        slug: 'ne-cpnrd-s8',
        identity: 'census:980107|nrd|parent_fallback:census:980107:subdistrict-8',
        jurisdiction_key: 'census:980107',
        office_type_id: 'soil-water-conservation-board',
        district_key: 'parent_fallback:census:980107:subdistrict-8',
        title: 'Central Platte Natural Resources District Board of Directors, Subdistrict 8',
      },
      {
        slug: 'ne-southern-ppd-al',
        identity: 'census:980108|ppd|census:980108',
        jurisdiction_key: 'census:980108',
        office_type_id: 'public-power-board',
        district_key: 'census:980108',
        title: 'Southern Public Power District Board of Directors, At Large',
      },
      {
        slug: 'ne-juniata-fire',
        identity: 'census:980109|fire|census:980109',
        jurisdiction_key: 'census:980109',
        office_type_id: 'fire-district-board',
        district_key: 'census:980109',
        title: 'Juniata Rural Fire Protection District Board of Directors',
      },
    ];
    const resolveNe = (source: string, officeText: string) =>
      resolveInventoryContest(
        group({
          source,
          office_text: officeText,
          district_text: null,
          jurisdiction_text: 'Adams County',
          county_fips: '31001',
        }),
        { state: 'NE', rules: RULES, units: neUnits, offices: neOffices },
      );
    expect(resolveNe('ne-county-results', 'Commissioner District 1')).toMatchObject({
      officeSlug: 'ne-adams-commissioner-d1',
    });
    expect(resolveNe('ne-county-results', 'Register of Deeds')).toMatchObject({
      officeSlug: 'ne-adams-register-of-deeds',
    });
    expect(resolveNe('ne-county-results', 'County Surveyor')).toMatchObject({
      officeSlug: 'ne-adams-surveyor',
    });
    expect(resolveNe('ne-county-results', 'Hastings Mayor')).toMatchObject({
      officeSlug: 'ne-hastings-mayor',
    });
    expect(resolveNe('ne-county-results', 'Ayr Village Board')).toMatchObject({
      officeSlug: 'ne-ayr-trustees',
    });
    expect(
      resolveNe('ne-county-results', 'Hastings Public Schools Board of Education'),
    ).toMatchObject({ officeSlug: 'ne-hastings-school-board' });
    expect(
      resolveNe('ne-canvass-book', 'Educational Service Unit No. 9 - District 2'),
    ).toMatchObject({ officeSlug: 'ne-esu-9-d2' });
    expect(resolveNe('ne-canvass-book', 'Central Community College - District 3')).toMatchObject({
      officeSlug: 'ne-central-cc-d3',
    });
    expect(
      resolveNe('ne-canvass-book', 'Central Platte Natural Resources District - Subdistrict 8'),
    ).toMatchObject({ officeSlug: 'ne-cpnrd-s8' });
    expect(
      resolveNe('ne-county-results', 'Southern Public Power District - At Large'),
    ).toMatchObject({ officeSlug: 'ne-southern-ppd-al' });
    expect(resolveNe('ne-county-results', 'Juniata Rural Fire Protection District')).toMatchObject({
      officeSlug: 'ne-juniata-fire',
    });
    expect(resolveNe('ne-county-results', 'State Treasurer')).toMatchObject({ reason: 'no_rule' });

    const moUnits = units([
      {
        key: 'census:980201',
        kind: 'county',
        name: 'Boone County',
        county_geoids: ['29019'],
        active: true,
      },
      {
        key: 'census:980202',
        kind: 'city',
        name: 'Columbia city',
        county_geoids: ['29019'],
        active: true,
      },
      {
        key: 'census:980203',
        kind: 'school_district',
        name: 'Columbia 93 School District',
        county_geoids: ['29019'],
        active: true,
      },
      {
        key: 'census:980204',
        kind: 'special_district',
        name: 'Boone County Fire Protection District',
        county_geoids: ['29019'],
        active: true,
      },
      {
        key: 'census:980205',
        kind: 'special_district',
        name: 'Barton County Ambulance District',
        county_geoids: ['29019'],
        active: true,
      },
    ]);
    const moOffices: InventoryOfficeRef[] = [
      {
        slug: 'mo-boone-presiding',
        identity: 'census:980201|presiding|census:980201',
        jurisdiction_key: 'census:980201',
        office_type_id: 'county-commission',
        district_key: 'census:980201',
        title: 'Boone County Presiding Commissioner',
      },
      {
        slug: 'mo-boone-collector',
        identity: 'census:980201|collector|census:980201',
        jurisdiction_key: 'census:980201',
        office_type_id: 'county-treasurer',
        district_key: 'census:980201',
        title: 'Boone County Collector of Revenue',
      },
      {
        slug: 'mo-boone-treasurer',
        identity: 'census:980201|treasurer|census:980201',
        jurisdiction_key: 'census:980201',
        office_type_id: 'county-treasurer',
        district_key: 'census:980201',
        title: 'Boone County Treasurer',
      },
      {
        slug: 'mo-boone-clerk',
        identity: 'census:980201|clerk|census:980201',
        jurisdiction_key: 'census:980201',
        office_type_id: 'county-clerk',
        district_key: 'census:980201',
        title: 'Boone County Clerk of the County Commission',
      },
      {
        slug: 'mo-boone-auditor',
        identity: 'census:980201|auditor|census:980201',
        jurisdiction_key: 'census:980201',
        office_type_id: 'county-clerk',
        district_key: 'census:980201',
        title: 'Boone County Auditor',
      },
      {
        slug: 'mo-columbia-mayor',
        identity: 'census:980202|mayor|census:980202',
        jurisdiction_key: 'census:980202',
        office_type_id: 'mayor',
        district_key: 'census:980202',
        title: 'Columbia city Mayor',
      },
      {
        slug: 'mo-columbia-school',
        identity: 'census:980203|school|census:980203',
        jurisdiction_key: 'census:980203',
        office_type_id: 'school-board',
        district_key: 'census:980203',
        title: 'Columbia 93 School District Board of Education',
      },
      {
        slug: 'mo-boone-fire',
        identity: 'census:980204|fire|census:980204',
        jurisdiction_key: 'census:980204',
        office_type_id: 'fire-district-board',
        district_key: 'census:980204',
        title: 'Boone County Fire Protection District Board',
      },
      {
        slug: 'mo-barton-ambulance',
        identity: 'census:980205|ambulance|census:980205',
        jurisdiction_key: 'census:980205',
        office_type_id: 'special-district-other',
        district_key: 'census:980205',
        title: 'Barton County Ambulance District Board of Directors',
      },
    ];
    const resolveMo = (officeText: string) =>
      resolveInventoryContest(
        group({
          source: 'mo-county-results',
          office_text: officeText,
          district_text: null,
          jurisdiction_text: 'Boone County',
          county_fips: '29019',
        }),
        { state: 'MO', rules: RULES, units: moUnits, offices: moOffices },
      );
    expect(resolveMo('Presiding Commissioner')).toMatchObject({ officeSlug: 'mo-boone-presiding' });
    expect(resolveMo('Collector of Revenue')).toMatchObject({ officeSlug: 'mo-boone-collector' });
    expect(resolveMo('County Treasurer')).toMatchObject({ officeSlug: 'mo-boone-treasurer' });
    expect(resolveMo('County Clerk')).toMatchObject({ officeSlug: 'mo-boone-clerk' });
    expect(resolveMo('County Auditor')).toMatchObject({ officeSlug: 'mo-boone-auditor' });
    expect(resolveMo('City of Columbia Mayor')).toMatchObject({ officeSlug: 'mo-columbia-mayor' });
    expect(resolveMo('Columbia 93 School District Board of Education')).toMatchObject({
      officeSlug: 'mo-columbia-school',
    });
    expect(resolveMo('Boone County Fire Protection District')).toMatchObject({
      officeSlug: 'mo-boone-fire',
    });
    expect(resolveMo('Barton County Ambulance District')).toMatchObject({
      officeSlug: 'mo-barton-ambulance',
    });
    expect(resolveMo('Missouri State Auditor')).toMatchObject({ reason: 'no_rule' });

    const ilUnits = units([
      {
        key: 'census:980301',
        kind: 'city',
        name: 'Batavia city',
        county_geoids: ['17089'],
        active: true,
      },
      {
        key: 'census:980302',
        kind: 'township',
        name: 'Aurora township',
        county_geoids: ['17089'],
        active: true,
      },
      {
        key: 'census:980303',
        kind: 'special_district',
        name: 'Batavia Park District',
        county_geoids: ['17089'],
        active: true,
      },
      {
        key: 'census:980304',
        kind: 'special_district',
        name: 'Elburn & Countryside Fire Protection District',
        county_geoids: ['17089'],
        active: true,
      },
    ]);
    const ilOffices: InventoryOfficeRef[] = [
      {
        slug: 'il-batavia-mayor',
        identity: 'census:980301|mayor|census:980301',
        jurisdiction_key: 'census:980301',
        office_type_id: 'mayor',
        district_key: 'census:980301',
        title: 'Batavia city Mayor',
      },
      {
        slug: 'il-batavia-w6',
        identity: 'census:980301|alderperson|parent_fallback:census:980301:ward-6',
        jurisdiction_key: 'census:980301',
        office_type_id: 'city-council',
        district_key: 'parent_fallback:census:980301:ward-6',
        title: 'Batavia city Alderperson, Ward 6',
      },
      {
        slug: 'il-aurora-twp-supervisor',
        identity: 'census:980302|supervisor|census:980302',
        jurisdiction_key: 'census:980302',
        office_type_id: 'township-board',
        district_key: 'census:980302',
        title: 'Aurora township Supervisor',
      },
      {
        slug: 'il-aurora-twp-trustees',
        identity: 'census:980302|trustees|census:980302',
        jurisdiction_key: 'census:980302',
        office_type_id: 'township-board',
        district_key: 'census:980302',
        title: 'Aurora township Board of Trustees',
      },
      {
        slug: 'il-batavia-park',
        identity: 'census:980303|park|census:980303',
        jurisdiction_key: 'census:980303',
        office_type_id: 'special-district-other',
        district_key: 'census:980303',
        title: 'Batavia Park District Board of Commissioners',
      },
      {
        slug: 'il-elburn-fire',
        identity: 'census:980304|fire|census:980304',
        jurisdiction_key: 'census:980304',
        office_type_id: 'fire-district-board',
        district_key: 'census:980304',
        title: 'Elburn & Countryside Fire Protection District Board of Trustees',
      },
    ];
    const resolveIl = (source: string, officeText: string) =>
      resolveInventoryContest(
        group({
          source,
          office_text: officeText,
          district_text: null,
          jurisdiction_text: 'Kane County',
          county_fips: '17089',
        }),
        { state: 'IL', rules: RULES, units: ilUnits, offices: ilOffices },
      );
    expect(resolveIl('il-kane-results', 'CITY OF BATAVIA FOR MAYOR')).toMatchObject({
      officeSlug: 'il-batavia-mayor',
    });
    expect(
      resolveIl('il-kane-results', 'CITY OF BATAVIA, WARD 6 FOR ALDERPERSON,, WARD 6'),
    ).toMatchObject({ officeSlug: 'il-batavia-w6' });
    expect(resolveIl('il-kane-results', 'AURORA TOWNSHIP FOR SUPERVISOR')).toMatchObject({
      officeSlug: 'il-aurora-twp-supervisor',
    });
    expect(resolveIl('il-kane-results', 'AURORA TOWNSHIP FOR TRUSTEE')).toMatchObject({
      officeSlug: 'il-aurora-twp-trustees',
    });
    expect(
      resolveIl(
        'il-kane-results',
        'BATAVIA PARK DISTRICT FOR PARK COMMISSIONER TO SERVE A FULL 6-YEAR TERM',
      ),
    ).toMatchObject({ officeSlug: 'il-batavia-park' });
    expect(
      resolveIl('il-county-results', 'Elburn & Countryside Fire Protection District Trustee'),
    ).toMatchObject({ officeSlug: 'il-elburn-fire' });

    const wiUnits = units([
      {
        key: 'census:980401',
        kind: 'county',
        name: 'Dane County',
        county_geoids: ['55025'],
        active: true,
      },
      {
        key: 'census:980402',
        kind: 'city',
        name: 'Madison city',
        county_geoids: ['55025'],
        active: true,
      },
      {
        key: 'census:980403',
        kind: 'school_district',
        name: 'Madison Metropolitan School District',
        county_geoids: ['55025'],
        active: true,
      },
    ]);
    const wiOffices: InventoryOfficeRef[] = [
      {
        slug: 'wi-dane-supervisors',
        identity: 'census:980401|supervisors|census:980401',
        jurisdiction_key: 'census:980401',
        office_type_id: 'county-commission',
        district_key: 'census:980401',
        title: 'Dane County Board of Supervisors',
        seats: 37,
      },
      {
        slug: 'wi-madison-mayor',
        identity: 'census:980402|mayor|census:980402',
        jurisdiction_key: 'census:980402',
        office_type_id: 'mayor',
        district_key: 'census:980402',
        title: 'Madison city Mayor',
      },
      {
        slug: 'wi-madison-school-board',
        identity: 'census:980403|school|census:980403',
        jurisdiction_key: 'census:980403',
        office_type_id: 'school-board',
        district_key: 'census:980403',
        title: 'Madison Metropolitan School District School Board',
        seats: 7,
      },
    ];
    const resolveWi = (source: string, officeText: string) =>
      resolveInventoryContest(
        group({
          source,
          office_text: officeText,
          district_text: null,
          jurisdiction_text: 'Dane County',
          county_fips: '55025',
        }),
        { state: 'WI', rules: RULES, units: wiUnits, offices: wiOffices },
      );
    expect(
      resolveWi('wi-dane-results', 'Dane County Board of Supervisors, District 6'),
    ).toMatchObject({ officeSlug: 'wi-dane-supervisors', seatLabel: 'district-6' });
    expect(
      resolveWi('wi-dane-results', 'Madison Metropolitan School District Board Member (2)'),
    ).toMatchObject({ officeSlug: 'wi-madison-school-board' });
    expect(resolveWi('wi-county-canvass', 'City of Madison Mayor')).toMatchObject({
      officeSlug: 'wi-madison-mayor',
    });

    const akUnits = units([
      {
        key: 'census:980501',
        kind: 'county',
        name: 'Matanuska-Susitna Borough',
        county_geoids: ['02170'],
        active: true,
      },
      {
        key: 'census:980502',
        kind: 'school_district',
        name: 'Matanuska-Susitna Borough School District',
        county_geoids: ['02170'],
        active: true,
      },
      {
        key: 'census:980503',
        kind: 'city',
        name: 'Wrangell city and borough',
        county_geoids: ['02275'],
        active: true,
      },
      {
        key: 'census:980504',
        kind: 'school_district',
        name: 'Lower Kuskokwim School District',
        county_geoids: ['02050'],
        active: true,
      },
    ]);
    const akOffices: InventoryOfficeRef[] = [
      {
        slug: 'ak-matsu-assembly-d1',
        identity: 'census:980501|assembly|parent_fallback:census:980501:district-1',
        jurisdiction_key: 'census:980501',
        office_type_id: 'county-commission',
        district_key: 'parent_fallback:census:980501:district-1',
        title: 'Matanuska-Susitna Borough Assembly Member, District 1',
      },
      {
        slug: 'ak-matsu-school-board',
        identity: 'census:980502|school|census:980502',
        jurisdiction_key: 'census:980502',
        office_type_id: 'school-board',
        district_key: 'census:980502',
        title: 'Matanuska-Susitna Borough School District School Board',
        seats: 7,
      },
      {
        slug: 'ak-wrangell-mayor',
        identity: 'census:980503|mayor|census:980503',
        jurisdiction_key: 'census:980503',
        office_type_id: 'mayor',
        district_key: 'census:980503',
        title: 'Wrangell city and borough Mayor',
      },
      {
        slug: 'ak-wrangell-assembly',
        identity: 'census:980503|assembly|census:980503',
        jurisdiction_key: 'census:980503',
        office_type_id: 'city-council',
        district_key: 'census:980503',
        title: 'Wrangell city and borough Governing Body',
        seats: 6,
      },
      {
        slug: 'ak-lower-kuskokwim-reaa',
        identity: 'census:980504|reaa|census:980504',
        jurisdiction_key: 'census:980504',
        office_type_id: 'school-board',
        district_key: 'census:980504',
        title: 'Lower Kuskokwim School District Regional School Board',
        seats: 7,
      },
    ];
    expect(
      resolveInventoryContest(
        group({
          source: 'ak-county-results',
          office_text: 'Assembly District No. 1',
          district_text: null,
          jurisdiction_text: 'Matanuska-Susitna Borough',
          county_fips: '02170',
        }),
        { state: 'AK', rules: RULES, units: akUnits, offices: akOffices },
      ),
    ).toMatchObject({ officeSlug: 'ak-matsu-assembly-d1' });
    expect(
      resolveInventoryContest(
        group({
          source: 'ak-county-results',
          office_text: 'School Board District No. 3',
          district_text: null,
          jurisdiction_text: 'Matanuska-Susitna Borough',
          county_fips: '02170',
        }),
        { state: 'AK', rules: RULES, units: akUnits, offices: akOffices },
      ),
    ).toMatchObject({ officeSlug: 'ak-matsu-school-board', seatLabel: 'district-3' });
    expect(
      resolveInventoryContest(
        group({
          source: 'ak-county-results',
          office_text: 'BOROUGH MAYOR',
          district_text: null,
          jurisdiction_text: 'Wrangell City and Borough',
          county_fips: '02275',
        }),
        { state: 'AK', rules: RULES, units: akUnits, offices: akOffices },
      ),
    ).toMatchObject({ officeSlug: 'ak-wrangell-mayor' });
    expect(
      resolveInventoryContest(
        group({
          source: 'ak-county-results',
          office_text: 'ASSEMBLY',
          district_text: null,
          jurisdiction_text: 'Wrangell City and Borough',
          county_fips: '02275',
        }),
        { state: 'AK', rules: RULES, units: akUnits, offices: akOffices },
      ),
    ).toMatchObject({ officeSlug: 'ak-wrangell-assembly' });
    expect(
      resolveInventoryContest(
        group({
          source: 'ak-doe-results',
          office_text: 'REAA #4 Lower Kuskokwim School District Seat A',
          district_text: null,
          jurisdiction_text: null,
          county_fips: '02050',
        }),
        { state: 'AK', rules: RULES, units: akUnits, offices: akOffices },
      ),
    ).toMatchObject({ officeSlug: 'ak-lower-kuskokwim-reaa', seatLabel: 'seat-a' });
  });
});
