// Ohio's charter cities of 145,000 people or more (D-950): the municipal fragment
// `data/templates/oh/municipal.yaml` expanded with `fragmentTemplateForTest` and Ohio's module over
// saved units of Franklin (39049), Cuyahoga (39035), Hamilton (39061) and Lucas (39095) counties:
// Columbus, Cleveland, Cincinnati and Toledo. Each city's council comes from its own charter or
// council in place of R.C. 731.01's wards (Akron, whose council no source read gives, is in
// oh.municipal.test.ts). Every expected value below is written by hand from the fragment's cited
// texts and the saved listing rows, never computed by the code under test.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { serializeTemplate } from '../../templates/fragments.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'oh', 'municipal.yaml');
const SINGLE_FILE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'single-file',
  'zz-oh.yaml',
);
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'oh',
  'charter-cities',
);

const COLUMBUS = 'census:209050'; // population 933,263
const CLEVELAND = 'census:172358'; // population 365,379
const CINCINNATI = 'census:191166'; // population 314,915
const TOLEDO = 'census:205133'; // population 265,638

let run: PilotRun;
let dir: string;

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  const single = StateTemplateSchema.parse(
    parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml'),
  );
  // The stubbed legislature, federal block and party committee name the fixture template's ids,
  // which Ohio's module does not export: they are taken from the single file instead.
  const text = serializeTemplate({
    ...fragment.template,
    legislature: single.legislature,
    federal: single.federal,
    party_committee: single.party_committee,
  });
  dir = await mkdtemp(join(tmpdir(), 'oh-charter-'));
  const templatePath = join(dir, 'oh.yaml');
  await writeFile(templatePath, text);
  run = await runPilotExpansion({
    templatePath,
    rules: ohBaseRules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function sorted(list: readonly Row[]): Row[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function rows(jurisdictionKey: string): Row[] {
  return sorted(
    officesOf(run, jurisdictionKey).map((o): Row => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ]),
  );
}

/** The statutory city officers every city keeps (R.C. 733.02 to 733.49). */
function officers(name: string): Row[] {
  return [
    [`${name} Mayor`, 'mayor', 1, false],
    [`${name} President of Council`, 'city-officer', 1, false],
    [`${name} Auditor`, 'city-officer', 1, false],
    [`${name} Treasurer`, 'city-officer', 1, false],
    [`${name} Director of Law`, 'city-officer', 1, false],
  ];
}

function seats(name: string, label: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${name} Council, ${label} ${String(i + 1)}`,
    'city-council',
    1,
    false,
  ]);
}

function office(jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(jurisdictionKey: string, title: string): [string, string, string | null][] {
  return electionsOf(run, office(jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

function trackCount(jurisdictionKey: string, title: string): number {
  return electionsOf(run, office(jurisdictionKey, title).slug).flatMap((e) =>
    tracksOf(run, e.source_key),
  ).length;
}

describe('Ohio charter cities', () => {
  it('each city gets its own council in place of the statutory wards', () => {
    // Columbus charter secs. 3, 3-2 and 4: nine members by district and four at large.
    // Columbus does not elect a separate president of council or city treasurer.
    expect(rows(COLUMBUS)).toEqual(
      sorted([
        ['Columbus city Mayor', 'mayor', 1, false],
        ['Columbus city Auditor', 'city-officer', 1, false],
        ['Columbus city Director of Law', 'city-officer', 1, false],
        ...seats('Columbus city', 'District', 9),
        ['Columbus city Council, At Large', 'city-council', 4, false],
      ]),
    );
    // Cleveland: fifteen members, one from each ward.
    expect(rows(CLEVELAND)).toEqual(
      sorted([...officers('Cleveland city'), ...seats('Cleveland city', 'Ward', 15)]),
    );
    // Cincinnati charter art. IX, sec. 8: nine members elected together.
    expect(rows(CINCINNATI)).toEqual(
      sorted([
        ...officers('Cincinnati city'),
        ['Cincinnati city Council', 'city-council', 9, false],
      ]),
    );
    // Toledo: six members at large and six from districts.
    expect(rows(TOLEDO)).toEqual(
      sorted([
        ...officers('Toledo city'),
        ...seats('Toledo city', 'District', 6),
        ['Toledo city Council, At Large', 'city-council', 6, false],
      ]),
    );
    for (const key of [COLUMBUS, CLEVELAND, CINCINNATI, TOLEDO]) {
      expect(
        officesOf(run, key).filter((o) => o.title.includes(', Ward 16') || o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('district seats stand in through the city until a ward layer is loaded', () => {
    expect(office(COLUMBUS, 'Columbus city Council, District 4').district_key).toBe(
      'parent_fallback:census:209050:district-4',
    );
    expect(office(CLEVELAND, 'Cleveland city Council, Ward 15').district_key).toBe(
      'parent_fallback:census:172358:ward-15',
    );
    expect(office(TOLEDO, 'Toledo city Council, District 6').district_key).toBe(
      'parent_fallback:census:205133:district-6',
    );
    // The members at large stand on the city's TIGER place.
    expect(office(COLUMBUS, 'Columbus city Council, At Large').district_key).toBe(
      'tiger:place:3918000',
    );
  });

  it('terms and the nonpartisan ballot follow each charter', () => {
    expect(
      [
        office(COLUMBUS, 'Columbus city Council, District 1'),
        office(COLUMBUS, 'Columbus city Council, At Large'),
        office(CLEVELAND, 'Cleveland city Council, Ward 1'),
        office(CINCINNATI, 'Cincinnati city Council'),
        office(TOLEDO, 'Toledo city Council, At Large'),
        office(TOLEDO, 'Toledo city Council, District 1'),
      ].map((o) => [o.term_years, o.partisan]),
    ).toEqual([
      [4, false],
      [4, false],
      [4, false],
      [2, false],
      [4, false],
      [4, false],
    ]);
    // Columbus charter sec. 6: a district member has lived in the district a year.
    const district = office(COLUMBUS, 'Columbus city Council, District 7');
    expect(
      (district.eligibility ?? []).filter((e) => e.kind === 'residency').map((e) => e.value),
    ).toEqual([
      'resided in the district for at least one year before the regular primary election',
    ]);
  });

  it('Columbus elects its districts in the charter years, at a nonpartisan primary', () => {
    // Sec. 4-2: districts 2, 5, 6, 8 and 9 in 2027; districts 1, 3, 4 and 7 in 2029.
    expect(dates(COLUMBUS, 'Columbus city Council, District 2')).toEqual([
      ['2027-05-04', 'primary', null],
      ['2027-11-02', 'general', null],
    ]);
    expect(dates(COLUMBUS, 'Columbus city Council, District 7')).toEqual([
      ['2029-05-08', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    // Two seats at large in 2027 and two more in 2029.
    expect(dates(COLUMBUS, 'Columbus city Council, At Large')).toEqual([
      ['2027-05-04', 'primary', null],
      ['2027-11-02', 'general', null],
      ['2029-05-08', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(office(COLUMBUS, 'Columbus city Council, At Large').seats_up_next).toBe(2);
    // Each charter sets its own petition: no filing track is computed.
    expect(trackCount(COLUMBUS, 'Columbus city Council, District 2')).toBe(0);
  });

  it('Cleveland elects every ward together, every fourth year from 2025', () => {
    expect(dates(CLEVELAND, 'Cleveland city Council, Ward 9')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
  });

  it('Cincinnati elects its council at each odd-year general', () => {
    expect(dates(CINCINNATI, 'Cincinnati city Council')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(trackCount(CINCINNATI, 'Cincinnati city Council')).toBe(0);
  });

  it("Toledo's election years are not known yet", () => {
    expect(dates(TOLEDO, 'Toledo city Council, At Large')).toEqual([]);
    expect(dates(TOLEDO, 'Toledo city Council, District 3')).toEqual([]);
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
