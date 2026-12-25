// Minnesota's counties family (D-950): its fragment checked alone and its offices expanded over
// saved county units with the family's rules part. Every expected value is written by hand from
// the fragment, the saved units and the cited sources, never computed by the code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { mnRules } from '@citizenrun/rules/states/mn';
import { mnCountiesPart } from '@citizenrun/rules/states/mn/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'counties');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');

const HENNEPIN = 'census:167358';
const OLMSTED = 'census:167373';
const RAMSEY = 'census:106736';
const TRAVERSE = 'census:128644';

let units: PilotUnits;
let run: PilotRun;
let dir: string;

type RulesPart = Parameters<typeof composeStateRules>[0]['parts'][number];

/** The ids of the sections `fragmentTemplateForTest` stubbed, which the counties part does not export. */
function stubPart(template: StateTemplate, own: ReadonlySet<string>): RulesPart {
  const ids = (pick: (entry: { schedule: string; track_set: string }) => string) =>
    [
      ...template.legislature,
      template.federal.us_house,
      template.federal.us_senate,
      ...template.party_committee.offices,
      ...template.government_types.flatMap((type) => type.offices),
    ]
      .map(pick)
      .filter((id, i, all) => !own.has(id) && all.indexOf(id) === i);
  return {
    family: 'stubbed sections',
    schedules: ids((e) => e.schedule),
    trackSets: ids((e) => e.track_set),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'mn-counties-'));
  const path = join(dir, 'mn.yaml');
  await writeFile(path, text);
  const own = new Set([...mnCountiesPart.schedules, ...mnCountiesPart.trackSets]);
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: path,
    rules: composeStateRules({
      state: 'MN',
      // The part moves no date, so it reads no holiday.
      holidays: (year) => ({ state: 'MN', year, holidays: [] }),
      parts: [mnCountiesPart, stubPart(template, own)],
    }),
    units,
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function summary(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function office(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(title: string): readonly string[] {
  return electionsOf(run, office(title).slug).map((e) => `${e.election_date} ${e.kind}`);
}

function commissioners(name: string, count: number) {
  return Array.from(
    { length: count },
    (_, i) =>
      ['county-commission', `${name} Commissioner, District ${String(i + 1)}`, 1, false] as const,
  );
}

describe('MN counties family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const text = await readFile(FRAGMENT, 'utf8');
    expect(checkFragment(text, 'counties', { officeTypeIds }, { state: 'MN' })).toEqual({
      ok: true,
    });
  });

  it('the fragment names exactly the part ids', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const named = new Set(
      [...text.matchAll(/(?:schedule|track_set): '([a-z0-9_]+)'/g)].map((m) => m[1]),
    );
    expect([...named].sort()).toEqual(
      [...mnCountiesPart.schedules, ...mnCountiesPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // Traverse County: five commissioners (Minn. Stat. 375.01) and the officers of 382.01, but not
    // the coroner, whom each county elects or appoints (390.005, subd. 1).
    expect(summary(TRAVERSE)).toEqual(
      [
        ['district-attorney', 'Traverse County Attorney', 1, false],
        ['county-clerk', 'Traverse County Auditor', 1, false],
        ...commissioners('Traverse County', 5),
        ['county-row-other', 'Traverse County Recorder', 1, false],
        ['sheriff', 'Traverse County Sheriff', 1, false],
        ['county-treasurer', 'Traverse County Treasurer', 1, false],
      ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
    );
    // Hennepin and Ramsey Counties: seven commissioners (375.01); the auditor, treasurer and
    // recorder are appointed (383B.025, subd. 1; 383A.20, subd. 2(a)).
    for (const [key, name] of [
      [HENNEPIN, 'Hennepin County'],
      [RAMSEY, 'Ramsey County'],
    ] as const) {
      expect(summary(key)).toEqual(
        [
          ['district-attorney', `${name} Attorney`, 1, false],
          ...commissioners(name, 7),
          ['sheriff', `${name} Sheriff`, 1, false],
        ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
      );
    }
    // Olmsted County: seven commissioners (the county's own page) and the officers of 382.01.
    expect(summary(OLMSTED)).toEqual(
      [
        ['district-attorney', 'Olmsted County Attorney', 1, false],
        ['county-clerk', 'Olmsted County Auditor', 1, false],
        ...commissioners('Olmsted County', 7),
        ['county-row-other', 'Olmsted County Recorder', 1, false],
        ['sheriff', 'Olmsted County Sheriff', 1, false],
        ['county-treasurer', 'Olmsted County Treasurer', 1, false],
      ].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)),
    );
    expect(placeholderCount(run, 'county')).toBe(0);
  });

  it('a county board gets one seat per district', () => {
    const board = officesOf(run, TRAVERSE).filter((o) => o.office_type_id === 'county-commission');
    expect(board.map((o) => [o.seats, o.district_key])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [1, `parent_fallback:${TRAVERSE}:district-${String(n)}`]),
    );
  });

  it('county offices are nonpartisan and carry their qualifications', () => {
    const sheriff = office('Traverse County Sheriff');
    expect(sheriff.partisan).toBe(false);
    expect(sheriff.eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '21'],
      ['residency', 'resident of the county for 30 days before the general election'],
      ['other', 'eligible voter'],
      ['other', 'licensed as a peace officer in Minnesota'],
    ]);
    const commissioner = office('Hennepin County Commissioner, District 3');
    expect(commissioner.eligibility?.map((e) => e.kind)).toEqual(['min_age', 'residency', 'other']);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-10-30 to 2029-12-03. The county officers are elected in 2026 and
    // 2030 (Minn. Stat. 382.01: 1918 and every fourth year); the state primary is the second
    // Tuesday in August and the general the first Tuesday after the first Monday in November.
    expect(dates('Traverse County Sheriff')).toEqual([
      '2026-08-11 primary',
      '2026-11-03 general',
      '2030-08-13 primary',
      '2030-11-05 general',
    ]);
    expect(dates('Hennepin County Attorney')).toEqual([
      '2026-08-11 primary',
      '2026-11-03 general',
      '2030-08-13 primary',
      '2030-11-05 general',
    ]);
    // Each commissioner district's years are its county board's (375.025, subd. 4).
    expect(dates('Traverse County Commissioner, District 1')).toEqual([]);
    expect(dates('Olmsted County Commissioner, District 7')).toEqual([]);
  });

  it('county officers file their affidavit in the state filing period', () => {
    const [primary, general] = electionsOf(run, office('Olmsted County Auditor').slug);
    const affidavit = tracksOf(run, primary?.source_key ?? '');
    expect(affidavit.map((t) => [t.track, t.opens_on, t.closes_on])).toEqual([
      ['nonpartisan', '2026-05-19', '2026-06-02'],
    ]);
    const writeIn = tracksOf(run, general?.source_key ?? '');
    expect(writeIn.map((t) => [t.track, t.closes_on])).toEqual([['write_in', '2026-10-15']]);
  });
});

// The statute pass (D-942): the merged template, data/templates/mn/, expanded with the registered
// module over the same saved county units. Every expected power, relevance, URL and rule below is
// written by hand from the cited sections of the Minnesota Statutes.
const MERGED = join(repoRoot(), 'data', 'templates', 'mn');
const STATUTES = 'https://www.revisor.mn.gov/statutes/cite/';

type PowerRow = readonly [string, number, string];

/** The county board's powers every board entry carries. */
const BOARD: readonly PowerRow[] = [
  ['building-energy-codes', 2, `${STATUTES}326B.121`],
  ['tax-abatements', 3, `${STATUTES}469.1813`],
  ['police-jail-budget', 2, `${STATUTES}641.01`],
  ['public-health-programs', 2, `${STATUTES}145A.03`],
  ['local-transport-funding', 2, `${STATUTES}163.02`],
  ['property-tax-levy', 2, `${STATUTES}275.07`],
  ['public-employee-bargaining', 2, `${STATUTES}179A.03`],
  ['assessment-appeals', 2, `${STATUTES}274.13`],
];
/** Minn. Stat. 394.21, subd. 1: county zoning, written where the entry's counties all qualify. */
const ZONING: PowerRow = ['zoning-land-use', 3, `${STATUTES}394.21`];

describe('Minnesota statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: mnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function countyEntry(key: string): OfficeEntry {
    const county = merged.template.template.government_types.find((t) => t.key === 'county');
    const entry = county?.offices.find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return first;
  }

  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function sorted(rows: readonly PowerRow[]): PowerRow[] {
    return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    const cases: readonly (readonly [string, string, string, readonly PowerRow[]])[] = [
      [
        TRAVERSE,
        'Traverse County Commissioner, District 1',
        'county-commissioner',
        [ZONING, ...BOARD],
      ],
      [
        OLMSTED,
        'Olmsted County Commissioner, District 7',
        'county-commissioner-olmsted',
        [ZONING, ...BOARD],
      ],
      // Hennepin's board is the seven-member entry, which also covers Ramsey: 394.21, subd. 1
      // authorizes only counties under 300,000 in the 1950 census, so zoning is not written there.
      [HENNEPIN, 'Hennepin County Commissioner, District 3', 'county-commissioner-seven', BOARD],
      [RAMSEY, 'Ramsey County Commissioner, District 7', 'county-commissioner-seven', BOARD],
      [
        TRAVERSE,
        'Traverse County Sheriff',
        'county-sheriff',
        [['jail-and-patrol', 3, `${STATUTES}387.03`]],
      ],
      [
        HENNEPIN,
        'Hennepin County Attorney',
        'county-attorney',
        [['charging-decisions', 3, `${STATUTES}388.051`]],
      ],
      [
        OLMSTED,
        'Olmsted County Auditor',
        'county-auditor',
        [['election-administration', 2, `${STATUTES}201.021`]],
      ],
      [
        TRAVERSE,
        'Traverse County Treasurer',
        'county-treasurer',
        [['public-fund-investment', 2, `${STATUTES}385.07`]],
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      const rows = powerRows(jurisdiction, title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual(sorted(expected));
      // Each row carries its entry's own quote, never a national default's empty one.
      const quotes = new Map(countyEntry(key).powers.map((p) => [p.power, p.quote]));
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
      }
    }
    // Two quotes as the Minnesota Statutes give them.
    const sheriff = powerRows(TRAVERSE, 'Traverse County Sheriff');
    expect(sheriff[0]?.quote).toBe(
      'The sheriff shall keep and preserve the peace of the county, for which purpose the sheriff may require the aid of such persons or power of the county as the sheriff deems necessary.',
    );
    const levy = powerRows(TRAVERSE, 'Traverse County Commissioner, District 2').find(
      (p) => p.power_id === 'property-tax-levy',
    );
    expect(levy?.quote).toBe(
      'the taxes voted by cities, counties, school districts, and special districts shall be certified by the proper authorities to the county auditor on or before five working days after December 20 in each year.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The recorder's type has no national default, and the entry carries its cited deed-tax
    // recording enforcement power (Minn. Stat. § 287.241, subd. 1).
    expect(countyEntry('county-recorder').powers).toEqual([
      {
        power: 'property-tax-levy',
        relevance: 1,
        citation: 'Minn. Stat. § 287.241, subd. 1',
        source_url: 'https://www.revisor.mn.gov/statutes/cite/287.241',
        quote:
          "The county recorder or registrar of titles shall record any deed or instrument when the statement sets forth that the transfer is tax exempt, or when documentary stamps or the treasurer's receipt appear for the amount of deed tax recited in the statement.",
      },
    ]);
    expect(
      powerRows(TRAVERSE, 'Traverse County Recorder').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([['property-tax-levy', 1, 'https://www.revisor.mn.gov/statutes/cite/287.241']]);
    // A board entry with statute powers carries no default the statute pass could not quote: the
    // national county-commission defaults zoning-land-use (seven-member entry) and
    // local-wage-labor-standards (every entry) are gone, and no row is left without its quote.
    const hennepin = powerRows(HENNEPIN, 'Hennepin County Commissioner, District 1');
    expect(hennepin.map((p) => p.power_id)).not.toContain('zoning-land-use');
    expect(hennepin.map((p) => p.power_id)).not.toContain('local-wage-labor-standards');
    expect(hennepin.every((p) => p.quote !== null && p.source_url !== null)).toBe(true);
    // The auditor's default election-rules-enforcement (statewide rules) is not carried either.
    expect(powerRows(TRAVERSE, 'Traverse County Auditor').map((p) => p.power_id)).toEqual([
      'election-administration',
    ]);
  });

  it('terms start as the law says', () => {
    const firstMondayOfJanuaryNextYear = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    const board = countyEntry('county-commissioner').term_start;
    expect(board?.value).toEqual(firstMondayOfJanuaryNextYear);
    expect([board?.source_url, board?.citation]).toEqual([
      `${STATUTES}204D.02`,
      'Minn. Stat. 204D.02, subd. 2',
    ]);
    for (const key of [
      'county-auditor',
      'county-treasurer',
      'county-recorder',
      'county-sheriff',
      'county-attorney',
    ]) {
      const rule = countyEntry(key).term_start;
      expect(rule?.value, key).toEqual(firstMondayOfJanuaryNextYear);
      expect([rule?.source_url, rule?.citation], key).toEqual([
        `${STATUTES}382.01`,
        'Minn. Stat. 382.01',
      ]);
    }
    for (const key of [
      'county-commissioner-seven',
      'county-commissioner-dakota',
      'county-commissioner-olmsted',
    ]) {
      expect(countyEntry(key).term_start?.value, key).toEqual(firstMondayOfJanuaryNextYear);
    }
    // A sheriff elected on 2026-11-03 takes office on the first Monday of January 2027.
    const rule = countyEntry('county-sheriff').term_start;
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-04');
  });
});
