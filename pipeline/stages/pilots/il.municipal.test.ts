// Illinois's municipal family fragment expanded in process over the captured rows of DeKalb County
// (17037) and the City of Chicago (cut from Cook County), with the state's module composed with the
// family's part (D-951). Every expected value below is written by hand from
// data/templates/il/municipal.yaml, the capture's listing rows and the rules.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import { ilRules } from '@citizenrun/rules/states/il';
import { ilBaseRules } from '@citizenrun/rules/states/il/base';
import { ilMunicipalPart } from '@citizenrun/rules/states/il/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { asWritten, fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'il', 'municipal.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'il',
  'single-file',
  'zz-il.yaml',
);
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il', 'municipal');
const MERGED = join(repoRoot(), 'data', 'templates', 'il');

const CHICAGO = 'census:162236';
const DEKALB_CITY = 'census:102649';
const SYCAMORE_CITY = 'census:162287';
const SANDWICH_CITY = 'census:124905';
const CORTLAND_TOWN = 'census:124903';
const SOMONAUK_VILLAGE = 'census:162286';
const DEKALB_TOWNSHIP = 'census:162841';

const rules = composeStateRules({
  state: 'IL',
  holidays: (year) => ilRules.holidays(year),
  base: ilBaseRules,
  parts: [ilMunicipalPart],
});

let run: PilotRun;
let dir: string;

beforeAll(async () => {
  // The stubbed legislature, federal block and party committee name the fixture template's ids, which
  // Illinois's module does not export: the test takes them from the single file instead, and
  // asserts on this family's offices alone.
  const { template, stubbed } = await fragmentTemplateForTest(FRAGMENT);
  const single = StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'il'));
  expect(stubbed).toEqual(expect.arrayContaining(['legislature', 'federal', 'party_committee']));
  const text = serializeTemplate({
    ...template,
    legislature: single.legislature,
    federal: single.federal,
    party_committee: single.party_committee,
  });
  dir = await mkdtemp(join(tmpdir(), 'il-municipal-'));
  const templatePath = join(dir, 'il.yaml');
  await writeFile(templatePath, text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

/** `count` ward offices of a city, each twice when the city elects two alderpersons per ward. */
function wardRows(city: string, wards: number, perWard: number): Row[] {
  const out: Row[] = [];
  for (let n = 1; n <= wards; n += 1) {
    for (let k = 0; k < perWard; k += 1) {
      out.push([`${city} Alderperson, Ward ${String(n)}`, 'city-council', 1, false]);
    }
  }
  return out;
}

function sorted(list: Row[]): Row[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function datesOf(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

describe('Illinois municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      {
        state: 'IL',
      },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the moved entries are unchanged', async () => {
    const single = asWritten(
      StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'il')),
    );
    const fragment = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal') as {
      government_types: { key: string; kind: string; offices: OfficeEntry[] }[];
    };
    // The fields this family corrected, each with its source in the fragment: the 65 ILCS
    // 5/3.1-10-5 eligibility and the pay each municipality fixes by ordinance (3.1-50-5); the
    // 4-year term of 3.1-15-10; Chicago, whose own entries hold its mayor, clerk and treasurer; the
    // township eligibility of 60 ILCS 1/55-5; the 4 township trustees of 60 ILCS 1/50-40.
    const corrected: Readonly<Record<string, readonly string[]>> = {
      'village-president': ['term_years', 'eligibility', 'pay'],
      'village-trustees': ['eligibility', 'pay'],
      'village-clerk': ['eligibility', 'pay'],
      mayor: ['applies_to', 'term_years', 'eligibility', 'pay'],
      'city-clerk': ['applies_to', 'eligibility', 'pay'],
      'city-treasurer': ['applies_to', 'eligibility', 'pay', 'seats'],
      'city-council': ['pay'],
      // The statute pass: the clerk is a township officer (O-K); the township board sets each
      // township officer's pay (60 ILCS 1/65-20(a)).
      'township-supervisor': ['eligibility', 'pay'],
      'township-clerk': ['eligibility', 'office_type', 'pay'],
      'township-trustees': ['seats', 'term_years', 'eligibility', 'placeholder', 'pay'],
    };
    // The statute pass adds each entry's powers and term start (D-942), compared by the statute
    // pass cases below.
    const statutePass = ['powers', 'term_start'];
    const strip = (entry: OfficeEntry, fields: readonly string[]) =>
      Object.fromEntries(
        Object.entries(entry).filter(
          ([key]) => !fields.includes(key) && !statutePass.includes(key),
        ),
      );
    let compared = 0;
    for (const type of fragment.government_types) {
      const original = single.government_types.find((t) => t.key === type.key);
      expect(original, type.key).toBeDefined();
      if (original === undefined) continue;
      // The government type's own fields are copied unchanged.
      const withoutOffices = (value: object) =>
        Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'offices'));
      const originalOffices = original.offices;
      expect(withoutOffices(type)).toEqual(withoutOffices(original));
      for (const entry of type.offices) {
        const fields = corrected[entry.key];
        if (fields === undefined) continue;
        const before = originalOffices.find((o) => o.key === entry.key);
        expect(before, entry.key).toBeDefined();
        if (before === undefined) continue;
        if (entry.key === 'city-treasurer') {
          // The only seat edit restores the remainder of the statute's sentence.
          const count = before.seats.count;
          if (!count) throw new Error('missing original city treasurer count');
          expect(entry.seats).toEqual({
            ...before.seats,
            count: {
              ...count,
              quote:
                count.quote +
                ' (except in the case of a city of 10,000 or fewer inhabitants that, by ordinance, allows for the appointment of a city treasurer by the mayor, subject to the advice and consent of the city council).',
            },
          });
        }
        const stripFields =
          entry.key === 'village-trustees' ? [...fields, 'elected_in_part'] : fields;
        expect(strip(entry, stripFields), entry.key).toEqual(strip(before, stripFields));
        compared += 1;
      }
      // Every entry of the single file's type is in the fragment, but the township assessor, whose
      // type (county-assessor) is the counties family's.
      for (const before of originalOffices) {
        if (before.key === 'township-assessor') continue;
        expect(
          type.offices.some((o) => o.key === before.key),
          before.key,
        ).toBe(true);
      }
    }
    expect(compared).toBe(Object.keys(corrected).length);
  });

  it('each saved unit expands to its offices', () => {
    // A city of 40,491 (65 ILCS 5/3.1-20-10(a)(4)): 14 alderpersons, two in each of 7 wards.
    expect(rows(DEKALB_CITY)).toEqual(
      sorted([
        ['DeKalb city Clerk', 'city-officer', 1, false],
        ['DeKalb city Mayor', 'mayor', 1, false],
        ['DeKalb city Treasurer', 'city-officer', 1, false],
        ...wardRows('DeKalb city', 7, 2),
      ]),
    );
    // A city of 7,299 ((a)(2)): 8 alderpersons in 4 wards.
    expect(rows(SANDWICH_CITY).filter((r) => r[1] === 'city-council')).toEqual(
      sorted(wardRows('Sandwich city', 4, 2)),
    );
    // A village: president, 6 trustees (3.1-25-5) and clerk.
    expect(rows(SOMONAUK_VILLAGE)).toEqual([
      ['Somonauk village Board of Trustees', 'city-council', 6, false],
      ['Somonauk village Clerk', 'city-officer', 1, false],
      ['Somonauk village President', 'mayor', 1, false],
    ]);
    // An incorporated town: president and clerk (3.1-15-5), and its trustees' placeholder.
    expect(rows(CORTLAND_TOWN)).toEqual([
      ['Cortland town Board of Trustees', 'city-council', 1, true],
      ['Cortland town Clerk', 'city-officer', 1, false],
      ['Cortland town President', 'mayor', 1, false],
    ]);
  });

  it('Chicago wards fall back to the city', () => {
    expect(rows(CHICAGO)).toEqual(
      sorted([
        ['Chicago city Clerk', 'city-officer', 1, false],
        ['Chicago city Mayor', 'mayor', 1, false],
        ['Chicago city Treasurer', 'city-officer', 1, false],
        ...wardRows('Chicago city', 50, 1),
      ]),
    );
    const wards = officesOf(run, CHICAGO).filter((o) => o.office_type_id === 'city-council');
    expect(wards.map((o) => o.district_key).sort()).toEqual(
      Array.from(
        { length: 50 },
        (_, i) => `parent_fallback:${CHICAGO}:ward-${String(i + 1)}`,
      ).sort(),
    );
  });

  it("Chicago's offices are elected in February with an April runoff", () => {
    // 65 ILCS 20/21-5 and 21-22: 1943 and every fourth year, so 2027 in the window.
    for (const office of officesOf(run, CHICAGO)) {
      expect(datesOf(office.slug), office.title).toEqual([
        ['2027-02-23', 'primary', null],
        ['2027-04-06', 'general', null],
      ]);
    }
  });

  it('a ward city gets two alderpersons per ward', () => {
    // A city of 18,968 ((a)(3)): 10 alderpersons in 5 wards, on each ward's fallback district.
    const council = officesOf(run, SYCAMORE_CITY).filter(
      (o) => o.office_type_id === 'city-council',
    );
    expect(council).toHaveLength(10);
    const byWard = new Map<string, number>();
    for (const office of council) {
      byWard.set(office.district_key, (byWard.get(office.district_key) ?? 0) + 1);
    }
    expect([...byWard.entries()].sort()).toEqual(
      Array.from({ length: 5 }, (_, i): [string, number] => [
        `parent_fallback:${SYCAMORE_CITY}:ward-${String(i + 1)}`,
        2,
      ]).sort(),
    );
    // Each ward elects one of its two staggered alderpersons every odd consolidated election.
    const seenDates = new Set(council.flatMap((office) => datesOf(office.slug).map((d) => d[0])));
    expect([...seenDates].sort()).toEqual(['2027-04-06', '2029-04-03']);
  });

  it('a township gets its officers', () => {
    // The assessor is the counties family's entry; it is not in this fragment. The clerk and the
    // highway commissioner are township officers (O-K).
    expect(rows(DEKALB_TOWNSHIP)).toEqual([
      ['DeKalb township Board of Trustees', 'township-board', 4, false],
      ['DeKalb township Clerk', 'township-officer', 1, false],
      ['DeKalb township Highway Commissioner', 'township-officer', 1, false],
      ['DeKalb township Supervisor', 'township-board', 1, false],
    ]);
    for (const office of officesOf(run, DEKALB_TOWNSHIP)) {
      expect(office.district_key).toBe('tiger:cousub:1703719174');
    }
    // 605 ILCS 5/6-116: elected in 1981 and every 4 years, so 2029 in the window, at the
    // consolidated election (10 ILCS 5/2A-1.2).
    const highway = officesOf(run, DEKALB_TOWNSHIP).find((o) => o.title.endsWith('Commissioner'));
    expect(datesOf(highway?.slug ?? '')).toEqual([['2029-04-03', 'general', null]]);
  });
});

// The statute pass (D-942): each municipal and township entry of a core type carries the powers its
// statute grants, with the granting sentence; each entry whose statute fixes the day a term begins
// carries it; the township clerk and highway commissioner are township officers (O-K). Run on the
// merged template with the registered module, over this family's saved units.
type PowerRow = [power: string, relevance: number];

const COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['tax-abatements', 3],
  ['building-energy-codes', 2],
  ['water-supply-rates', 3],
  ['public-power-governance', 3],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['local-transport-funding', 2],
  ['public-employee-bargaining', 2],
];
// The mayor's veto (65 ILCS 5/3.1-40-45), the village president's (3.1-45-5), and the town
// president as one of the corporate authorities (1-1-2(2)(b)): each power held with the council.
const EXECUTIVE: readonly PowerRow[] = [
  ['zoning-land-use', 2],
  ['property-tax-levy', 2],
  ['police-jail-budget', 2],
];
const TOWNSHIP_BOARD: readonly PowerRow[] = [
  ['property-tax-levy', 3],
  ['local-transport-funding', 2],
  ['public-health-programs', 2],
  ['public-fund-investment', 2],
];
const HIGHWAY_COMMISSIONER: readonly PowerRow[] = [
  ['local-transport-funding', 2],
  ['property-tax-levy', 2],
];
const ALDERPERSON_KEYS = ['3000', '15000', '20000', '50000', '70000', '90000', '500000'].flatMap(
  (n) => [`city-alderpersons-to-${n}-a`, `city-alderpersons-to-${n}-b`],
);
const MUNICIPAL_CLERK: readonly PowerRow[] = [['election-administration', 1]];
const MUNICIPAL_TREASURER: readonly PowerRow[] = [['public-fund-investment', 3]];
const PLACEHOLDER_COUNCIL: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['property-tax-levy', 3],
  ['building-energy-codes', 3],
  ['police-jail-budget', 2],
];
const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'chicago-mayor': EXECUTIVE,
  'chicago-clerk': MUNICIPAL_CLERK,
  'chicago-treasurer': MUNICIPAL_TREASURER,
  'chicago-alderpersons': COUNCIL,
  'village-president': EXECUTIVE,
  'village-trustees': COUNCIL,
  'village-clerk': MUNICIPAL_CLERK,
  mayor: EXECUTIVE,
  'city-clerk': MUNICIPAL_CLERK,
  'city-council': PLACEHOLDER_COUNCIL,
  'city-treasurer': MUNICIPAL_TREASURER,
  'rockford-alderpersons': COUNCIL,
  'grayville-commissioners': COUNCIL,
  ...Object.fromEntries(ALDERPERSON_KEYS.map((key) => [key, COUNCIL])),
  'town-president': EXECUTIVE,
  'town-trustees': PLACEHOLDER_COUNCIL,
  'town-clerk': MUNICIPAL_CLERK,
  'township-clerk': [['election-administration', 1]],
  'township-supervisor': TOWNSHIP_BOARD,
  'township-trustees': TOWNSHIP_BOARD,
  'highway-commissioner': HIGHWAY_COMMISSIONER,
};
const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
// The third Monday of May after the election (65 ILCS 20/21-5(b), 21-22(a); 60 ILCS 1/50-15(b),
// 50-40).
const MAY_THIRD_MONDAY = {
  month: 5,
  day: null,
  nth_weekday: { n: 3, weekday: 'mon' },
  year_offset: 0,
};

describe('Illinois statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;
  let ownKeys: Set<string>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: ilRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
    const fragment = parseYaml(await readFile(FRAGMENT, 'utf8'), 'municipal') as {
      government_types: { offices: { key: string }[] }[];
    };
    ownKeys = new Set(fragment.government_types.flatMap((t) => t.offices.map((o) => o.key)));
  }, 60_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const found: Record<string, PowerRow[]> = {};
    for (const type of template.government_types) {
      for (const o of type.offices) {
        if (!ownKeys.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.source_url.startsWith(ILCS), p.source_url).toBe(true);
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // Placeholder council entries carry their statutory powers on the template entry.
    expect(entry('city-council').powers.map((p): PowerRow => [p.power, p.relevance])).toEqual(
      PLACEHOLDER_COUNCIL,
    );
    expect(entry('town-trustees').powers.map((p): PowerRow => [p.power, p.relevance])).toEqual(
      PLACEHOLDER_COUNCIL,
    );

    // The expanded offices carry the entry's quoted rows in place of the national defaults.
    const cases: [string, string, string][] = [
      [CHICAGO, 'Chicago city Mayor', 'chicago-mayor'],
      [CHICAGO, 'Chicago city Clerk', 'chicago-clerk'],
      [CHICAGO, 'Chicago city Treasurer', 'chicago-treasurer'],
      [CHICAGO, 'Chicago city Alderperson, Ward 1', 'chicago-alderpersons'],
      [DEKALB_CITY, 'DeKalb city Mayor', 'mayor'],
      [DEKALB_CITY, 'DeKalb city Clerk', 'city-clerk'],
      [DEKALB_CITY, 'DeKalb city Treasurer', 'city-treasurer'],
      [SOMONAUK_VILLAGE, 'Somonauk village President', 'village-president'],
      [SOMONAUK_VILLAGE, 'Somonauk village Board of Trustees', 'village-trustees'],
      [SOMONAUK_VILLAGE, 'Somonauk village Clerk', 'village-clerk'],
      [CORTLAND_TOWN, 'Cortland town President', 'town-president'],
      [CORTLAND_TOWN, 'Cortland town Clerk', 'town-clerk'],
      [DEKALB_TOWNSHIP, 'DeKalb township Supervisor', 'township-supervisor'],
      [DEKALB_TOWNSHIP, 'DeKalb township Clerk', 'township-clerk'],
      [DEKALB_TOWNSHIP, 'DeKalb township Board of Trustees', 'township-trustees'],
      [DEKALB_TOWNSHIP, 'DeKalb township Highway Commissioner', 'highway-commissioner'],
    ];
    for (const [jurisdiction, title, key] of cases) {
      const expected = STATUTE_POWERS[key] ?? [];
      expect(powerRows(jurisdiction, title), title).toEqual(
        byPower(
          entry(key).powers.map(
            (p, i) => [expected[i]?.[0] ?? '', expected[i]?.[1], p.quote, p.source_url] as const,
          ),
        ),
      );
    }
    // Every ward alderperson of a ward city (Sycamore: 10 in 5 wards) has the council's rows.
    const sycamore = officesOf(merged, SYCAMORE_CITY).filter(
      (o) => o.office_type_id === 'city-council',
    );
    expect(sycamore).toHaveLength(10);
    for (const o of sycamore) {
      expect(
        byPower(
          merged.expand.officePowers
            .filter((p) => p.office_key === o.slug)
            .map((p) => [p.power_id, p.relevance, p.quote === null] as const),
        ),
        o.title,
      ).toEqual(byPower(COUNCIL.map(([power, relevance]) => [power, relevance, false] as const)));
    }
    // Municipal clerks certify consolidated-election candidates under 10 ILCS 5/10-15, municipal
    // treasurers invest public funds under 65 ILCS 5/3.1-35-50(c), and a placeholder office has no
    // rows.
    expect(entry('city-clerk').powers[0]?.quote).toContain(
      'each local election official with whom certificates of nomination or nominating petitions have been filed shall certify',
    );
    expect(entry('city-treasurer').powers[0]?.quote).toContain(
      'The municipal treasurer may enter into agreements of any definite or indefinite term regarding the deposit, redeposit, investment, reinvestment, or withdrawal of municipal funds.',
    );
    expect(entry('township-clerk').powers[0]?.quote).toContain(
      'each local election official shall certify the public questions',
    );
    expect(powerRows(CORTLAND_TOWN, 'Cortland town Board of Trustees')).toEqual([]);
  });

  it('terms start as the law says', () => {
    const citations: Readonly<Record<string, string>> = {
      'chicago-mayor': '65 ILCS 20/21-5(b)',
      'chicago-alderpersons': '65 ILCS 20/21-22(a)',
      'township-supervisor': '60 ILCS 1/50-15(b)',
      'township-clerk': '60 ILCS 1/50-15(b)',
      'township-trustees': '60 ILCS 1/50-40',
    };
    for (const [key, citation] of Object.entries(citations)) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation], key).toEqual([MAY_THIRD_MONDAY, citation]);
      expect(start?.source_url.startsWith(ILCS), key).toBe(true);
    }
    // Chicago's 2027 election seats its officers on 17 May 2027; the 2029 township election seats
    // its officers on 21 May 2029.
    const chicago = entry('chicago-mayor').term_start?.value;
    expect(chicago === undefined ? null : termStartDate(chicago, 2027)).toBe('2027-05-17');
    const township = entry('township-trustees').term_start?.value;
    expect(township === undefined ? null : termStartDate(township, 2029)).toBe('2029-05-21');
    // Chicago clerk and treasurer also begin at noon on the third Monday in May (2027 Candidates
    // Guide, citing 65 ILCS 20/21-5(b), 21-12).
    for (const key of ['chicago-clerk', 'chicago-treasurer']) {
      const start = entry(key).term_start;
      expect(start?.value, key).toEqual(MAY_THIRD_MONDAY);
      expect(start?.source_url, key).toBe(
        'https://www.elections.il.gov/agencyforms/1%20CANDIDATES%20GUIDE/2027%20Candidates%20Guide.pdf',
      );
    }
    // 65 ILCS 5/3.1-10-15 starts every other municipal term at the first meeting after receipt of
    // official election results, no later than June 30 of the election year.
    const municipalWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'fixed', month: 6, day: 30, year_offset: 0 },
    };
    for (const key of [
      'mayor',
      'village-president',
      'village-trustees',
      'village-clerk',
      'town-president',
      'town-clerk',
      'city-clerk',
      'city-treasurer',
      ...ALDERPERSON_KEYS,
    ]) {
      expect(entry(key).term_start?.value, key).toEqual(municipalWindow);
      expect(entry(key).term_start?.citation, key).toBe('65 ILCS 5/3.1-10-15');
    }
    const highwayStart = entry('highway-commissioner').term_start;
    expect(highwayStart?.value).toEqual({
      month: 5,
      day: null,
      nth_weekday: { n: 3, weekday: 'mon' },
      year_offset: 0,
    });
    expect(highwayStart === null ? null : termStartDate(highwayStart.value, 2025)).toBe(
      '2025-05-19',
    );
  });

  it('uses the 1981 cycle for the three elected township offices of 10 ILCS 5/2A-33', () => {
    for (const role of ['Supervisor', 'Board of Trustees', 'Clerk']) {
      const row = office(DEKALB_TOWNSHIP, 'DeKalb township ' + role);
      const contests = electionsOf(merged, row.slug);
      expect(contests.map((e) => [e.election_date, e.kind])).toEqual([['2029-04-03', 'general']]);
      expect(contests[0]?.field_meta['election_date']?.source_url).toBe(
        ILCS + '001000050K2A-33.htm',
      );
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    for (const key of ['township-clerk', 'highway-commissioner']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set, e.applies_to], key).toEqual([
        'township-officer',
        'il_township',
        'il_township_caucus',
        null,
      ]);
    }
    expect(
      officesOf(merged, DEKALB_TOWNSHIP)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder, o.district_key])
        .sort(),
    ).toEqual([
      ['DeKalb township Clerk', 1, false, 'tiger:cousub:1703719174'],
      ['DeKalb township Highway Commissioner', 1, false, 'tiger:cousub:1703719174'],
    ]);
    // 60 ILCS 1/65-20(a) and 605 ILCS 5/6-207(a): the township board sets each officer's pay, so
    // no amount and no range is stored.
    for (const key of [
      'township-supervisor',
      'township-clerk',
      'township-trustees',
      'highway-commissioner',
    ]) {
      expect([entry(key).pay, entry(key).pay_range], key).toEqual([{ local: true }, null]);
    }
    // 605 ILCS 5/6-116: the highway commissioner's 2029 election stays on its cycle.
    const highway = office(DEKALB_TOWNSHIP, 'DeKalb township Highway Commissioner');
    expect(electionsOf(merged, highway.slug).map((e) => [e.election_date, e.kind])).toEqual([
      ['2029-04-03', 'general'],
    ]);
  });

  it('excludes Aurora and Naperville from the 20-ward statutory bracket and non-elected clerk/treasurer', () => {
    for (const key of ['city-clerk', 'city-treasurer']) {
      expect(entry(key).applies_to?.exclude_unit_keys, key).toEqual([
        'census:189929',
        'census:162299',
      ]);
    }
    for (const key of ['city-alderpersons-to-500000-a', 'city-alderpersons-to-500000-b']) {
      expect(entry(key).applies_to?.exclude_unit_keys, key).toEqual([
        'census:189929',
        'census:162299',
        'census:102882',
        'census:162682',
      ]);
    }
  });
});
