// Ohio's municipal family (D-950): the fragment `data/templates/oh/municipal.yaml` checked alone,
// compared with the single file it was copied from, and expanded with `fragmentTemplateForTest` and
// Ohio's module over saved units of Mercer County (39107) and Summit County (39153): two villages,
// four cities and a township. Every expected value below is written by hand from the fragment, its
// cited sections, the saved listing rows and the published fixtures of the rules package, never
// computed by the code under test. Only this family's offices are asserted. Akron's council is its
// charter's, which no source read gives yet, so it takes the placeholder entry; the other charter
// cities are expanded in oh.municipal-charter.test.ts.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ohRules } from '@citizenrun/rules/states/oh';
import { ohBaseRules } from '@citizenrun/rules/states/oh/base';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh', 'municipal');

const MENDON_VILLAGE = 'census:172532'; // population 613
const COLDWATER_VILLAGE = 'census:172531'; // population 4,729
const MUNROE_FALLS_CITY = 'census:110814'; // population 4,987
const CELINA_CITY = 'census:191176'; // population 10,945
const CUYAHOGA_FALLS_CITY = 'census:172627'; // population 50,979
const AKRON_CITY = 'census:209096'; // population 189,664
const BLACK_CREEK_TOWNSHIP = 'census:173066';

/**
 * Fields the family completed on entries it moved, each with its cited section; every other field
 * equals the single file's.
 */
const COMPLETED: Readonly<Record<string, readonly (keyof OfficeEntry)[]>> = {
  'village-mayor': ['pay', 'eligibility', 'powers', 'term_start'],
  'village-council': ['stagger', 'pay', 'eligibility', 'job_restrictions', 'powers'],
  'township-trustee': ['pay', 'eligibility', 'powers', 'term_start'],
  'township-fiscal-officer': ['pay', 'eligibility', 'powers', 'term_start'],
};

/**
 * Entries the family retyped once the office type existed: the township fiscal officer moved as a
 * `city-officer` and is a `township-officer` now (R.C. 507.01 names a township office).
 */
const RETYPED: Readonly<Record<string, { readonly from: string; readonly to: string }>> = {
  'township-fiscal-officer': { from: 'city-officer', to: 'township-officer' },
};

let fragment: FragmentTemplate;
let single: ReturnType<typeof StateTemplateSchema.parse>;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  single = StateTemplateSchema.parse(parseYaml(await readFile(SINGLE_FILE, 'utf8'), 'oh.yaml'));
  // The stubbed legislature, federal block and party committee name the fixture template's ids,
  // which Ohio's module does not export: they are taken from the single file instead.
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  const text = serializeTemplate({
    ...fragment.template,
    legislature: single.legislature,
    federal: single.federal,
    party_committee: single.party_committee,
  });
  dir = await mkdtemp(join(tmpdir(), 'oh-municipal-'));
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

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function sorted(list: readonly Row[]): Row[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** A statutory city's offices with `wards` ward seats (R.C. 731.01(A), 733.02 to 733.49). */
function statutoryCity(name: string, wards: number): Row[] {
  const out: Row[] = [
    [`${name} Mayor`, 'mayor', 1, false],
    [`${name} Council, At Large`, 'city-council', 3, false],
    [`${name} President of Council`, 'city-officer', 1, false],
    [`${name} Auditor`, 'city-officer', 1, false],
    [`${name} Treasurer`, 'city-officer', 1, false],
    [`${name} Director of Law`, 'city-officer', 1, false],
  ];
  for (let n = 1; n <= wards; n += 1) {
    out.push([`${name} Council, Ward ${String(n)}`, 'city-council', 1, false]);
  }
  return sorted(out);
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

/** Each eligibility row's kind and value, sorted, so the assertion does not hang on row order. */
function kinds(
  list: readonly { readonly kind: string; readonly value: string }[] | null,
): string[][] {
  return (list ?? [])
    .map((e) => [e.kind, e.value])
    .sort((a, b) => (`${a[0] ?? ''}${a[1] ?? ''}` < `${b[0] ?? ''}${b[1] ?? ''}` ? -1 : 1));
}

function stripped(entry: OfficeEntry, fields: readonly (keyof OfficeEntry)[]) {
  return Object.fromEntries(
    Object.entries(entry).filter(([field]) => !(fields as readonly string[]).includes(field)),
  );
}

describe('Ohio municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'OH' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the moved entries are unchanged', () => {
    const moved = single.government_types.filter((t) => t.kind === 'city' || t.kind === 'township');
    expect(moved.map((t) => [t.key, t.offices.map((o) => o.key)])).toEqual([
      ['municipality', ['village-mayor', 'village-council']],
      ['township', ['township-trustee', 'township-fiscal-officer']],
    ]);
    // The fragment writes the same two types, in the same order.
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['municipality', 'city'],
      ['township', 'township'],
    ]);
    for (const type of moved) {
      const own = fragment.template.government_types.find((t) => t.key === type.key);
      expect(own, type.key).toBeDefined();
      const { offices: movedOffices, ...movedHead } = type;
      const { offices: ownOffices, ...ownHead } = own ?? ({} as GovernmentType);
      expect(ownHead).toEqual(movedHead);
      for (const entry of movedOffices) {
        const mine = ownOffices.find((o) => o.key === entry.key);
        expect(mine, entry.key).toBeDefined();
        const fields = COMPLETED[entry.key] ?? [];
        const retyped = RETYPED[entry.key];
        if (retyped !== undefined) {
          expect([entry.office_type, mine?.office_type], entry.key).toEqual([
            retyped.from,
            retyped.to,
          ]);
        }
        const compared: readonly (keyof OfficeEntry)[] =
          retyped === undefined ? fields : [...fields, 'office_type'];
        expect(stripped(mine ?? entry, compared), entry.key).toEqual(stripped(entry, compared));
        // A completed field was empty in the single file.
        for (const field of fields) {
          expect([null, []], `${entry.key}.${field}`).toContainEqual(entry[field]);
        }
      }
    }
  });

  it('each saved unit expands to its offices', () => {
    // A village of fewer than two thousand people: mayor and six council members (moved), clerk
    // (R.C. 733.26) and treasurer (R.C. 733.42).
    expect(rows(MENDON_VILLAGE)).toEqual([
      ['Mendon village Clerk', 'city-officer', 1, false],
      ['Mendon village Council', 'city-council', 6, false],
      ['Mendon village Mayor', 'mayor', 1, false],
      ['Mendon village Treasurer', 'city-officer', 1, false],
    ]);
    // A village of two thousand or more: the same offices, nominated as R.C. 3513.01(B) keeps them.
    expect(rows(COLDWATER_VILLAGE)).toEqual([
      ['Coldwater village Clerk', 'city-officer', 1, false],
      ['Coldwater village Council', 'city-council', 6, false],
      ['Coldwater village Mayor', 'mayor', 1, false],
      ['Coldwater village Treasurer', 'city-officer', 1, false],
    ]);
    // Cities under 25,000 people: four wards and three members at large.
    expect(rows(CELINA_CITY)).toEqual(statutoryCity('Celina city', 4));
    // Munroe Falls is a charter city whose four statutory city officers (president of council,
    // auditor, treasurer, director of law) are excluded.
    expect(rows(MUNROE_FALLS_CITY)).toEqual(
      statutoryCity('Munroe Falls city', 4).filter(([, type]) => type !== 'city-officer'),
    );
    // 50,979 people: two more wards at 25,000 and one at 40,000, so seven wards (charter excludes
    // the four statutory city officers).
    expect(rows(CUYAHOGA_FALLS_CITY)).toEqual(
      statutoryCity('Cuyahoga Falls city', 7).filter(([, type]) => type !== 'city-officer'),
    );
    // 189,664 people: a charter city, whose council R.C. 731.01 does not set. No source read gives
    // its seats, so the council is the placeholder entry's one office; the statutory wards,
    // members at large, and non-elected statutory officers (president of council, auditor,
    // treasurer, director of law) are not made.
    expect(rows(AKRON_CITY)).toEqual(
      sorted([
        ['Akron city Mayor', 'mayor', 1, false],
        ['Akron city Council', 'city-council', 1, true],
      ]),
    );
    // A township: three trustees and the fiscal officer, a township officer (R.C. 507.01).
    expect(rows(BLACK_CREEK_TOWNSHIP)).toEqual([
      ['Black Creek township Board of Trustees', 'township-board', 3, false],
      ['Black Creek township Fiscal Officer', 'township-officer', 1, false],
    ]);
  });

  it('a city with wards and at-large seats', () => {
    // No ward layer is loaded, so each ward stands in through the city's own place.
    const wards = officesOf(run, CELINA_CITY)
      .filter((o) => o.title.includes(', Ward '))
      .map((o) => [o.title, o.district_key, o.seats])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
    expect(wards).toEqual([
      ['Celina city Council, Ward 1', 'parent_fallback:census:191176:ward-1', 1],
      ['Celina city Council, Ward 2', 'parent_fallback:census:191176:ward-2', 1],
      ['Celina city Council, Ward 3', 'parent_fallback:census:191176:ward-3', 1],
      ['Celina city Council, Ward 4', 'parent_fallback:census:191176:ward-4', 1],
    ]);
    // The members at large and the citywide officers stand on the city's TIGER place.
    expect(
      officesOf(run, CELINA_CITY)
        .filter((o) => !o.title.includes(', Ward '))
        .map((o) => o.district_key),
    ).toEqual(Array.from({ length: 6 }, () => 'tiger:place:3912868'));
    // Two-year terms (R.C. 731.03(A), 733.09(A)); four years for the other officers.
    expect(
      [
        'Celina city Council, At Large',
        'Celina city Council, Ward 1',
        'Celina city President of Council',
        'Celina city Mayor',
        'Celina city Auditor',
        'Celina city Treasurer',
        'Celina city Director of Law',
      ].map((title) => office(CELINA_CITY, title).term_years),
    ).toEqual([2, 2, 2, 4, 4, 4, 4]);
    // Every member is elected each odd-numbered year (R.C. 731.03(A)); Celina is not among the
    // 41 Ohio places confirmed to print party affiliations, so only the November general is listed.
    const everyOddYearGeneral: [string, string, string | null][] = [
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ];
    expect(dates(CELINA_CITY, 'Celina city Council, At Large')).toEqual(everyOddYearGeneral);
    expect(dates(CELINA_CITY, 'Celina city Council, Ward 3')).toEqual(everyOddYearGeneral);
    expect(dates(CELINA_CITY, 'Celina city President of Council')).toEqual(everyOddYearGeneral);
    // No section names the year of a four-year city office, so its elections read "not known yet".
    expect(dates(CELINA_CITY, 'Celina city Mayor')).toEqual([]);
    expect(dates(CELINA_CITY, 'Celina city Director of Law')).toEqual([]);
  });

  it('uses the nonpartisan filing window for unverified cities and keeps ward vs at-large counts for partisan places', () => {
    for (const title of ['Celina city Council, Ward 2', 'Celina city Council, At Large']) {
      const general = electionsOf(run, office(CELINA_CITY, title).slug).find(
        (e) => e.kind === 'general' && e.election_date === '2027-11-02',
      );
      expect(general).toBeDefined();
      const tracks = tracksOf(run, general?.source_key ?? '');
      expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
      expect(tracks.find((t) => t.track === 'nonpartisan')).toMatchObject({
        opens_on: null,
        closes_on: '2027-08-04',
        signatures: null,
      });
    }
    // Verified partisan place (Parma, census:194867) keeps distinct ward (25) vs at-large (50) counts.
    for (const [templateKey, count] of [
      ['city-council-4-wards', 25],
      ['city-council-at-large', 50],
    ] as const) {
      const tracks = ohBaseRules.filingTracks({
        office: {
          state: 'OH',
          officeTypeId: 'city-council',
          templateKey,
          jurisdictionKind: 'city',
          jurisdictionKey: 'census:194867',
          countyGeoid: '39035',
          schedule: 'oh_municipal_primary',
          trackSet: 'oh_partisan',
          partisan: true,
          population: 79_350,
          payAnnualCents: null,
          termYears: 2,
          staggerGroup: null,
          derivedCycle: null,
        },
        contest: { date: '2027-05-04', kind: 'primary', party: 'democratic' },
      });
      const primary = tracks.find((t) => t.track === 'party_primary');
      expect(primary?.closesOn.value).toBe('2027-02-03');
      expect(primary?.signatures?.value).toEqual({ kind: 'fixed', count });
      if (count === 25) expect(primary?.signatures?.citation.quote).toContain('elected by ward');
    }
  });

  it('cited eligibility and local pay reach the offices', () => {
    const ward = office(CELINA_CITY, 'Celina city Council, Ward 2');
    // R.C. 731.02: an elector of the city who has lived in the ward for a year.
    expect(kinds(ward.eligibility)).toEqual([
      [
        'outside_employment_ban',
        'may not hold any other public office except notary public or member of the state militia, be interested in any contract with the city, or hold employment with the city',
      ],
      ['registered_voter', 'elector of the city'],
      ['residency', 'resided in the ward for at least one year immediately preceding election'],
    ]);
    // The legislative authority fixes the pay (R.C. 731.08, 731.13): no amount is known.
    const mayor = office(MENDON_VILLAGE, 'Mendon village Mayor');
    expect([ward.pay_annual_cents, mayor.pay_annual_cents]).toEqual([null, null]);
    expect(kinds(mayor.eligibility)).toEqual([
      ['registered_voter', 'elector of the village'],
      ['residency', 'resided in the village for at least one year immediately preceding election'],
    ]);
  });

  it('village elections follow the stagger and the size of the village', () => {
    // R.C. 731.09(A): four members in 1965 and every four years after, two in 1963 and every four.
    expect(office(MENDON_VILLAGE, 'Mendon village Council').seats_up_next).toBe(2);
    expect(dates(MENDON_VILLAGE, 'Mendon village Council')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // Under two thousand people: no primary (R.C. 3513.01(C)); a nominating petition due 4 p.m. on
    // 6 August 2025 and a write-in declaration by 25 August (2025-municipal-general.fixtures.ts).
    const general2025 = electionsOf(run, office(MENDON_VILLAGE, 'Mendon village Council').slug)[0];
    expect(
      tracksOf(run, general2025?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['nonpartisan', '2025-08-06', '16:00'],
      ['write_in', '2025-08-25', '16:00'],
    ]);
    // Two thousand or more, not confirmed partisan: November general only with the same stagger.
    expect(dates(COLDWATER_VILLAGE, 'Coldwater village Council')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // The 2025 general: nonpartisan filing window (90 days before general) plus write-in.
    const coldwater2025 = electionsOf(
      run,
      office(COLDWATER_VILLAGE, 'Coldwater village Council').slug,
    )[0];
    expect(
      tracksOf(run, coldwater2025?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['nonpartisan', '2025-08-06', '16:00'],
      ['write_in', '2025-08-25', '16:00'],
    ]);
    // R.C. 3513.01(A) sets the statutory partisan default for cities and villages of 2,000 or more
    // unless a local charter or petition rule provides otherwise; villages under 2,000 are nonpartisan.
    expect(office(COLDWATER_VILLAGE, 'Coldwater village Council').partisan).toBe(true);
    expect(office(MENDON_VILLAGE, 'Mendon village Council').partisan).toBe(false);
    // Village mayors outside Cuyahoga County default to the 2023/2027 cycle; village clerks stay undated.
    expect(dates(MENDON_VILLAGE, 'Mendon village Mayor')).toEqual([
      ['2027-11-02', 'general', null],
    ]);
    expect(dates(COLDWATER_VILLAGE, 'Coldwater village Clerk')).toEqual([]);
  });

  it('a township elects its trustees on their statutory years', () => {
    // R.C. 505.01: two trustees in 1949 and every four years, one in 1951 and every four years.
    expect(dates(BLACK_CREEK_TOWNSHIP, 'Black Creek township Board of Trustees')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // R.C. 507.01: the fiscal officer in 2007 and every four years.
    expect(dates(BLACK_CREEK_TOWNSHIP, 'Black Creek township Fiscal Officer')).toEqual([
      ['2027-11-02', 'general', null],
    ]);
  });

  it("no unit of the family takes a placeholder but Akron's council", () => {
    for (const key of [
      MENDON_VILLAGE,
      COLDWATER_VILLAGE,
      MUNROE_FALLS_CITY,
      CELINA_CITY,
      CUYAHOGA_FALLS_CITY,
      BLACK_CREEK_TOWNSHIP,
    ]) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
    const akron = officesOf(run, AKRON_CITY).filter((o) => o.placeholder);
    expect(akron.map((o) => [o.title, o.seats, o.term_years, o.district_key])).toEqual([
      ['Akron city Council', 1, null, 'tiger:place:3901000'],
    ]);
    // Its schedule names no year for the key, so it has no election.
    expect(electionsOf(run, akron[0]?.slug ?? '')).toEqual([]);
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-941, D-942) on the merged template, data/templates/oh/, expanded with Ohio's
// composed module over the same saved units. Each expected power id, relevance and section is
// written by hand from the sections cited in the fragment.
describe('Ohio statute pass, municipal', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'oh');
  const RC = 'https://codes.ohio.gov/ohio-revised-code/section-';
  let merged: StateTemplate;
  let statute: PilotRun;

  beforeAll(async () => {
    const text = await readTemplateFile(MERGED);
    merged = StateTemplateSchema.parse(parseYaml(text, 'oh'));
    statute = await runPilotExpansion({
      templatePath: MERGED,
      rules: ohRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.government_types.flatMap((t) => t.offices).find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const found = officesOf(statute, jurisdictionKey).find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return statute.expand.officePowers.filter((p) => p.office_key === found.slug);
  }

  /** The office's rows as [power, relevance, source], sorted by power id. */
  function ids(jurisdictionKey: string, title: string): [string, number, string | null][] {
    return powersOf(jurisdictionKey, title)
      .map((p): [string, number, string | null] => [p.power_id, p.relevance, p.source_url])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  /** Each row's quote and source equal the entry's power of the same id. */
  function expectQuotesOf(jurisdictionKey: string, title: string, key: string): void {
    const rows = powersOf(jurisdictionKey, title);
    const own = entry(key).powers;
    expect(rows.length, title).toBe(own.length);
    for (const row of rows) {
      const power = own.find((p) => p.power === row.power_id);
      expect([row.quote, row.source_url], `${title} ${row.power_id}`).toEqual([
        power?.quote,
        power?.source_url,
      ]);
    }
  }

  it('statute powers carry their quotes', () => {
    // A village mayor sits on the village planning commission and names the marshal, whom the
    // legislative authority confirms (R.C. 713.01, 737.15): neither power is the mayor's alone.
    expect(ids(MENDON_VILLAGE, 'Mendon village Mayor')).toEqual([
      ['police-jail-budget', 1, `${RC}737.15`],
      ['zoning-land-use', 1, `${RC}713.01`],
    ]);
    expectQuotesOf(MENDON_VILLAGE, 'Mendon village Mayor', 'village-mayor');
    // A city mayor approves or returns every ordinance and any item of an appropriation
    // (R.C. 731.27), and appoints the board of health (R.C. 3709.05(A)).
    expect(ids(CELINA_CITY, 'Celina city Mayor')).toEqual([
      ['police-jail-budget', 2, `${RC}731.27`],
      ['property-tax-levy', 2, `${RC}731.27`],
      ['public-health-programs', 1, `${RC}3709.05`],
      ['zoning-land-use', 2, `${RC}731.27`],
    ]);
    expectQuotesOf(CELINA_CITY, 'Celina city Mayor', 'city-mayor');
    // A village council: zoning, building rules, utility prices, tax increment exemptions,
    // police, streets, levies, pay and the investment of interim moneys (R.C. 713.07 to 731.13,
    // 135.14).
    const villageCouncil: [string, number, string][] = [
      ['building-energy-codes', 2, `${RC}3781.01`],
      ['local-transport-funding', 2, `${RC}723.01`],
      ['police-jail-budget', 2, `${RC}737.16`],
      ['property-tax-levy', 2, `${RC}5705.03`],
      ['public-employee-bargaining', 2, `${RC}731.13`],
      ['public-fund-investment', 2, `${RC}135.14`],
      ['tax-abatements', 3, `${RC}5709.40`],
      ['utility-rates', 2, `${RC}743.26`],
      ['zoning-land-use', 3, `${RC}713.07`],
    ];
    expect(ids(MENDON_VILLAGE, 'Mendon village Council')).toEqual(villageCouncil);
    expect(ids(COLDWATER_VILLAGE, 'Coldwater village Council')).toEqual(villageCouncil);
    expectQuotesOf(COLDWATER_VILLAGE, 'Coldwater village Council', 'larger-village-council');
    // A statutory city's council, at large and by ward: the city's police force and board of
    // health, the pay of its employees and its interim moneys (R.C. 737.05, 3709.05(A), 731.08,
    // 135.14).
    const cityCouncil: [string, number, string][] = [
      ['building-energy-codes', 2, `${RC}3781.01`],
      ['local-transport-funding', 2, `${RC}723.01`],
      ['police-jail-budget', 2, `${RC}737.05`],
      ['property-tax-levy', 2, `${RC}5705.03`],
      ['public-employee-bargaining', 2, `${RC}731.08`],
      ['public-fund-investment', 2, `${RC}135.14`],
      ['public-health-programs', 2, `${RC}3709.05`],
      ['tax-abatements', 3, `${RC}5709.40`],
      ['utility-rates', 2, `${RC}743.26`],
      ['zoning-land-use', 3, `${RC}713.07`],
    ];
    expect(ids(CELINA_CITY, 'Celina city Council, At Large')).toEqual(cityCouncil);
    expect(ids(CUYAHOGA_FALLS_CITY, 'Cuyahoga Falls city Council, Ward 7')).toEqual(cityCouncil);
    expectQuotesOf(CELINA_CITY, 'Celina city Council, Ward 2', 'city-council-4-wards');
    // The township trustees (R.C. 519.02, 505.75, 5709.73, 505.48, 5571.02, 5705.03, 135.14): a
    // type with no national default now has an Impact.
    expect(ids(BLACK_CREEK_TOWNSHIP, 'Black Creek township Board of Trustees')).toEqual([
      ['building-energy-codes', 2, `${RC}505.75`],
      ['local-transport-funding', 2, `${RC}5571.02`],
      ['police-jail-budget', 2, `${RC}505.48`],
      ['property-tax-levy', 2, `${RC}5705.03`],
      ['public-fund-investment', 2, `${RC}135.14`],
      ['tax-abatements', 3, `${RC}5709.73`],
      ['zoning-land-use', 3, `${RC}519.02`],
    ]);
    expectQuotesOf(
      BLACK_CREEK_TOWNSHIP,
      'Black Creek township Board of Trustees',
      'township-trustee',
    );
    // A municipal treasurer invests interim moneys with the legislative authority (R.C. 135.14(B),
    // 135.01(M)): the city-officer default, now quoted.
    expect(ids(CELINA_CITY, 'Celina city Treasurer')).toEqual([
      ['public-fund-investment', 2, `${RC}135.14`],
    ]);
    expectQuotesOf(CELINA_CITY, 'Celina city Treasurer', 'city-treasurer');
    expect(ids(MENDON_VILLAGE, 'Mendon village Treasurer')).toEqual([
      ['public-fund-investment', 2, `${RC}135.14`],
    ]);
    expectQuotesOf(COLDWATER_VILLAGE, 'Coldwater village Treasurer', 'larger-village-treasurer');
    // The president of council casts the tie-breaking vote on the city's legislative authority
    // (R.C. 733.09(A)), and the director of law prosecutes mayor's court cases (R.C. 733.52).
    expect(ids(CELINA_CITY, 'Celina city President of Council')).toEqual([
      ['property-tax-levy', 1, `${RC}733.09`],
      ['zoning-land-use', 1, `${RC}733.09`],
    ]);
    expectQuotesOf(CELINA_CITY, 'Celina city President of Council', 'city-council-president');
    expect(ids(CELINA_CITY, 'Celina city Director of Law')).toEqual([
      ['charging-decisions', 3, `${RC}733.52`],
    ]);
    expectQuotesOf(CELINA_CITY, 'Celina city Director of Law', 'city-director-of-law');
    // The city auditor serves on the municipal treasury investment board (R.C. 731.57).
    expect(ids(CELINA_CITY, 'Celina city Auditor')).toEqual([
      ['public-fund-investment', 2, `${RC}731.57`],
    ]);
    expectQuotesOf(CELINA_CITY, 'Celina city Auditor', 'city-auditor');
    // The fiscal officer performs treasury functions (R.C. 135.01(M)), and
    // sets assistants' compensation within the budget (R.C. 507.021(A)–(B)).
    const fiscal = 'Black Creek township Fiscal Officer';
    expect(ids(BLACK_CREEK_TOWNSHIP, fiscal)).toEqual([
      ['public-employee-bargaining', 1, `${RC}507.021`],
      ['public-fund-investment', 2, `${RC}135.14`],
    ]);
    expectQuotesOf(BLACK_CREEK_TOWNSHIP, fiscal, 'township-fiscal-officer');
    expect(entry('township-fiscal-officer').powers.map((p) => p.citation)).toEqual([
      expect.stringContaining('135.01(L)–(M)'),
      expect.stringContaining('assistants'),
    ]);
  });

  it('terms start as the law says', () => {
    const rule = (key: string) => entry(key).term_start?.value ?? null;
    const january = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const april = { month: 4, day: 1, nth_weekday: null, year_offset: 1 };
    // "commencing on the first day of January next after his election" (R.C. 733.24, 733.02).
    expect(rule('village-mayor')).toEqual(january);
    expect(rule('city-mayor')).toEqual(january);
    // The village clerk's term begins on the first day of April (R.C. 733.26).
    expect(rule('village-clerk')).toEqual(april);
    expect(rule('larger-village-clerk')).toEqual(april);
    // Council members, the president, auditor, treasurer and director of law: January
    // (R.C. 731.03(A), 733.09(A), 733.10, 733.42, 733.49).
    for (const key of [
      'city-council-at-large',
      'city-council-4-wards',
      'city-council-14-wards',
      'city-council-president',
      'city-auditor',
      'city-treasurer',
      'village-treasurer',
      'city-director-of-law',
    ]) {
      expect(rule(key), key).toEqual(january);
    }
    // Trustees in January (R.C. 505.01), the fiscal officer in April (R.C. 507.01).
    expect(rule('township-trustee')).toEqual(january);
    expect(rule('township-fiscal-officer')).toEqual(april);
    // R.C. 731.09 names no day for the village council's terms, and the charters read none.
    expect(rule('village-council')).toBeNull();
    expect(rule('columbus-council-district-1')).toBeNull();
    // The day a term begins: a village mayor elected in 2025 takes office on 1 January 2026, a
    // fiscal officer elected in 2027 on 1 April 2028.
    expect(termStartDate(january, 2025)).toBe('2026-01-01');
    expect(termStartDate(april, 2027)).toBe('2028-04-01');
    expect(entry('village-mayor').term_start?.citation).toBe('R.C. 733.24');
    expect(entry('township-fiscal-officer').term_start?.citation).toBe('R.C. 507.01');
  });

  it('elected superintendents, regents and township officers', () => {
    // Ohio's one elective township officer besides the trustees is the fiscal officer
    // (R.C. 507.01); constables are designated by the trustees (R.C. 509.01(B)).
    expect(
      officesOf(statute, BLACK_CREEK_TOWNSHIP)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.office_type_id, o.seats, o.term_years]),
    ).toEqual([['Black Creek township Fiscal Officer', 'township-officer', 1, 4]]);
  });
});
