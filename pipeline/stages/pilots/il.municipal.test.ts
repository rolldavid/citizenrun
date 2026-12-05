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
import type { OfficeEntry } from '../../templates/schema.ts';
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
      'city-treasurer': ['applies_to', 'eligibility', 'pay'],
      'city-council': [],
      'township-supervisor': ['eligibility'],
      'township-clerk': ['eligibility'],
      'township-trustees': ['seats', 'term_years', 'eligibility', 'placeholder'],
    };
    const strip = (entry: OfficeEntry, fields: readonly string[]) =>
      Object.fromEntries(Object.entries(entry).filter(([key]) => !fields.includes(key)));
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
        expect(strip(entry, fields), entry.key).toEqual(strip(before, fields));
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
    // Each ward elects one of its two in each odd year, and no source says which one when: no
    // contest is given (D-923).
    for (const office of council) {
      expect(datesOf(office.slug)).toEqual([]);
    }
  });

  it('a township gets its officers', () => {
    // The assessor is the counties family's entry; it is not in this fragment.
    expect(rows(DEKALB_TOWNSHIP)).toEqual([
      ['DeKalb township Board of Trustees', 'township-board', 4, false],
      ['DeKalb township Clerk', 'city-officer', 1, false],
      ['DeKalb township Highway Commissioner', 'township-board', 1, false],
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
