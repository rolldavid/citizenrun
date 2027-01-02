// The files under data/pay/ (PIPE-pay, PIPE-data-registers) and their loaders.
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { loadSources, sourceHosts } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { DataFileError } from '../lib/yaml.ts';
import { loadPayAuthorityRules } from './authority-rules.ts';
import { loadPayEvidenceTables } from './evidence-tables.ts';
import {
  SocrataPayrollFileSchema,
  StatutePayEntrySchema,
  StatutePayFileSchema,
  TitleMapFileSchema,
  loadPayLawRules,
  loadSocrataPayroll,
  loadStatutePayFile,
  loadStatutePayFiles,
  loadTitleMap,
  payDir,
  readStatutePayFile,
  socrataPayrollId,
  titleMapRegisters,
} from './data-files.ts';
import { citedParts } from './schema.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'statutes');

let temp: string | null = null;

afterEach(async () => {
  if (temp !== null) {
    await rm(temp, { recursive: true, force: true });
    temp = null;
  }
});

/** A temporary data folder holding the real office types and the given files under pay/. */
async function dataFolder(files: Readonly<Record<string, unknown>>): Promise<string> {
  temp = await mkdtemp(join(tmpdir(), 'pay-data-files-'));
  await copyFile(join(dataDir(), 'office-types.yaml'), join(temp, 'office-types.yaml'));
  for (const [path, value] of Object.entries(files)) {
    const target = join(temp, 'pay', path);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, typeof value === 'string' ? value : stringify(value));
  }
  return temp;
}

async function fixtureFile(): Promise<Record<string, unknown>> {
  return parse(await readFile(join(FIXTURES, 'zz.yaml'), 'utf8')) as Record<string, unknown>;
}

function entries(file: Record<string, unknown>): Record<string, unknown>[] {
  return file['entries'] as Record<string, unknown>[];
}

const DATASET = {
  id: 'socrata-pay-datafixturegov-abcd-1234',
  domain: 'data.fixture.gov',
  dataset_id: 'abcd-1234',
  jurisdiction_key: 'census:123456',
  title_column: 'job_title',
  amount_column: 'annual_salary',
  rate_kind: 'rate',
  period: 'year',
  year_column: null,
  year_values: null,
  positions: [{ position: 'MAYOR', office_type_id: 'mayor', title_contains: null }],
};

describe('the files under data/pay/', () => {
  it('every file under data/pay/ parses with its schema', async () => {
    const statutes = await loadStatutePayFiles();
    for (const [state, file] of statutes) {
      expect(file.state).toBe(state);
    }
    for (const register of await titleMapRegisters()) {
      expect(await loadTitleMap(register)).not.toBeNull();
    }
    const payroll = await loadSocrataPayroll();
    expect(SocrataPayrollFileSchema.safeParse(payroll).success).toBe(true);
    const authorityRules = loadPayAuthorityRules();
    expect(authorityRules.length).toBeGreaterThanOrEqual(200);
    const lawRules = await loadPayLawRules();
    expect(lawRules.entries.length).toBeGreaterThanOrEqual(200);
    const evidenceTables = loadPayEvidenceTables();
    expect(evidenceTables.tables.length).toBeGreaterThanOrEqual(10);
    // Every file present is one of the six families the loaders read.
    const top = (await readdir(payDir())).sort();
    for (const name of top) {
      expect([
        'authority-rules.yaml',
        'evidence',
        'law-rules.yaml',
        'socrata-payroll.yaml',
        'statutes',
        'title-maps',
      ]).toContain(name);
    }
  });

  it('covers all 51 U.S. jurisdictions in data/pay/statutes with valid entries and citable sources', async () => {
    const statutes = await loadStatutePayFiles();
    const expectedStates = PIPELINE_STATES.map((s) => s.code).sort();
    expect([...statutes.keys()].sort()).toEqual(expectedStates);

    const sources = await loadSources();
    const uncitable = new Set(
      sources
        .filter((row) => row.forbidden && !(row.mode === 'manual' && row.owner_item !== undefined))
        .flatMap((row) => sourceHosts(row)),
    );

    for (const state of expectedStates) {
      const file = await loadStatutePayFile(state);
      expect(file, state).not.toBeNull();
      expect(file?.state, state).toBe(state);
      expect(file?.entries.length, state).toBeGreaterThanOrEqual(1);
      for (const entry of file?.entries ?? []) {
        for (const [part, node] of citedParts(entry)) {
          const host = new URL(node.source_url).hostname;
          expect(
            [...uncitable].some((h) => host === h || host.endsWith(`.${h}`)),
            `${state}:${entry.key}:${part}:${node.source_url}`,
          ).toBe(false);
        }
      }
    }

    // Spot-check all 12 newly added jurisdictions (51/51 nationwide statute pay coverage).
    const newlyAdded = [
      ['AK', 'ak-supreme-court-full-time'],
      ['AL', 'al-appellate-judges-full-time'],
      ['AR', 'ar-governor'],
      ['CT', 'ct-local-school-board-unpaid'],
      ['DC', 'dc-anc-commissioner-unpaid'],
      ['DE', 'de-school-board-unpaid'],
      ['HI', 'hi-governor'],
      ['IA', 'ia-school-board-unpaid'],
      ['IL', 'il-supreme-court-justice'],
      ['NH', 'nh-register-of-probate'],
      ['TN', 'tn-governor'],
      ['VT', 'vt-states-attorney-full-time'],
    ] as const;
    for (const [state, key] of newlyAdded) {
      const file = statutes.get(state);
      expect(
        file?.entries.some((e) => e.key === key),
        `${state} missing ${key}`,
      ).toBe(true);
    }
  });

  it('every payroll dataset has its data/sources.yaml row', async () => {
    const ids = new Set((await loadSources()).map((entry) => entry.id));
    for (const dataset of (await loadSocrataPayroll()).datasets) {
      expect(ids.has(dataset.id), dataset.id).toBe(true);
    }
  });

  it('the fixture ZZ statute file parses', async () => {
    const file = await readStatutePayFile(
      join(FIXTURES, 'zz.yaml'),
      new Set([
        'sheriff',
        'fire-district-board',
        'county-commission',
        'county-clerk',
        'county-treasurer',
        'county-executive',
        'city-council',
      ]),
    );
    expect(file.state).toBe('ZZ');
    expect(file.entries.map((entry) => entry.key)).toEqual([
      'zz-sheriff-salary',
      'zz-fire-commissioner-maximum',
      'zz-county-officer-benefits',
      'zz-county-executive-hours',
      'zz-village-council-unpaid',
    ]);
    const loaded = await loadStatutePayFiles(FIXTURES);
    expect([...loaded.keys()]).toEqual(['ZZ']);
    const maximum = loaded.get('ZZ')?.entries[1];
    expect(maximum?.pay).toBeNull();
    expect(maximum?.pay_max).toMatchObject({
      amount_cents: 12800,
      period: 'day',
      annual_cap_cents: 1228800,
    });
  });
});

describe('the statute pay schema', () => {
  it('refuses an entry with both pay and a pay maximum whose pay kind is none', async () => {
    const file = await fixtureFile();
    const unpaid = entries(file)[4] ?? {};
    const maximum = entries(file)[1] ?? {};
    const both = { ...unpaid, pay_max: maximum['pay_max'] };
    expect(StatutePayEntrySchema.safeParse(both).success).toBe(false);
    // The same pay with a salary kind is accepted beside the maximum.
    const salaried = {
      ...both,
      pay: { ...(unpaid['pay'] as object), kind: 'salary', amount_cents: 100 },
    };
    expect(StatutePayEntrySchema.safeParse(salaried).success).toBe(true);
  });

  it('refuses an unknown office type', async () => {
    const file = await fixtureFile();
    const first = entries(file)[0] ?? {};
    entries(file)[0] = { ...first, office_types: ['sheriff', 'county-dogcatcher'] };
    const dir = await dataFolder({ 'statutes/zz.yaml': file });
    await expect(loadStatutePayFiles(join(dir, 'pay', 'statutes'), dir)).rejects.toThrow(
      /county-dogcatcher is not an office type/,
    );
  });

  it('refuses a file whose state differs from its name, and a repeated entry key', async () => {
    const file = await fixtureFile();
    const dir = await dataFolder({ 'statutes/zy.yaml': file });
    await expect(loadStatutePayFiles(join(dir, 'pay', 'statutes'), dir)).rejects.toThrow(
      /does not match the file name/,
    );
    const repeated = { ...file, entries: [entries(file)[0], entries(file)[0]] };
    const again = await dataFolder({ 'statutes/zz.yaml': repeated });
    await expect(loadStatutePayFiles(join(again, 'pay', 'statutes'), again)).rejects.toThrow(
      /key is repeated/,
    );
  });

  it('refuses an unknown key, a pay of another form and hours past 80', async () => {
    const file = await fixtureFile();
    const first = entries(file)[0] ?? {};
    expect(StatutePayFileSchema.safeParse({ ...file, extra: 1 }).success).toBe(false);
    expect(StatutePayEntrySchema.safeParse({ ...first, pay: { rule: 'county_pay' } }).success).toBe(
      false,
    );
    const hours = entries(file)[3] ?? {};
    const long = { ...(hours['hours_per_week'] as object), value: 81 };
    expect(StatutePayEntrySchema.safeParse({ ...hours, hours_per_week: long }).success).toBe(false);
  });
});

describe('the title maps', () => {
  it('reads a register title map and refuses an unknown office type or another register', async () => {
    const map = {
      register: 'zz-register',
      rows: [{ position: 'COUNCIL MEMBER', office_type_id: 'city-council', title_contains: null }],
    };
    const dir = await dataFolder({ 'title-maps/zz-register.yaml': map });
    expect(await loadTitleMap('zz-register', dir)).toEqual(map);
    expect(await loadTitleMap('nowhere', dir)).toBeNull();
    expect(await titleMapRegisters(dir)).toEqual(['zz-register']);
    expect(TitleMapFileSchema.safeParse({ ...map, extra: true }).success).toBe(false);

    const unknown = { ...map, rows: [{ ...map.rows[0], office_type_id: 'town-crier' }] };
    const bad = await dataFolder({ 'title-maps/zz-register.yaml': unknown });
    await expect(loadTitleMap('zz-register', bad)).rejects.toThrow(DataFileError);

    const other = await dataFolder({
      'title-maps/zz-register.yaml': { ...map, register: 'zz-other' },
    });
    await expect(loadTitleMap('zz-register', other)).rejects.toThrow(
      /does not match the file name/,
    );
  });
});

describe('the Socrata payroll list', () => {
  it('reads an entry and names its id from the domain and dataset id', async () => {
    expect(socrataPayrollId('data.fixture.gov', 'abcd-1234')).toBe(DATASET.id);
    const dir = await dataFolder({ 'socrata-payroll.yaml': { datasets: [DATASET] } });
    expect((await loadSocrataPayroll(dir)).datasets).toEqual([DATASET]);
  });

  it('refuses a dataset id not of the xxxx-xxxx form', () => {
    for (const datasetId of ['abcd1234', 'ABCD-1234', 'abcd-12345', 'abc-1234']) {
      const file = { datasets: [{ ...DATASET, dataset_id: datasetId }] };
      expect(SocrataPayrollFileSchema.safeParse(file).success, datasetId).toBe(false);
    }
  });

  it('refuses an unknown office type, an id of another form and a year column with no year', async () => {
    const unknown = {
      ...DATASET,
      positions: [{ ...DATASET.positions[0], office_type_id: 'town-crier' }],
    };
    const dir = await dataFolder({ 'socrata-payroll.yaml': { datasets: [unknown] } });
    await expect(loadSocrataPayroll(dir)).rejects.toThrow(/town-crier is not an office type/);

    const renamed = { ...DATASET, id: 'socrata-pay-fixture' };
    const named = await dataFolder({ 'socrata-payroll.yaml': { datasets: [renamed] } });
    await expect(loadSocrataPayroll(named)).rejects.toThrow(/id is not socrata-pay-/);

    const yearless = { ...DATASET, year_column: 'fiscal_year' };
    const year = await dataFolder({ 'socrata-payroll.yaml': { datasets: [yearless] } });
    await expect(loadSocrataPayroll(year)).rejects.toThrow(/year_column needs the year_value/);
  });

  it('reads a year list that skips a year, and refuses years out of order, repeated, before 2018 or with no year column', async () => {
    const skipping = { ...DATASET, year_column: 'fiscal_year', year_values: [2018, 2020, 2021] };
    const ok = await dataFolder({ 'socrata-payroll.yaml': { datasets: [skipping] } });
    expect((await loadSocrataPayroll(ok)).datasets[0]?.year_values).toEqual([2018, 2020, 2021]);

    for (const years of [
      [2020, 2018],
      [2018, 2018],
    ]) {
      const bad = { ...skipping, year_values: years };
      const dir = await dataFolder({ 'socrata-payroll.yaml': { datasets: [bad] } });
      await expect(loadSocrataPayroll(dir), String(years)).rejects.toThrow(
        /year_values are not in ascending order, each once/,
      );
    }
    const early = { datasets: [{ ...skipping, year_values: [2017, 2018] }] };
    expect(SocrataPayrollFileSchema.safeParse(early).success).toBe(false);
    const empty = { datasets: [{ ...skipping, year_values: [] }] };
    expect(SocrataPayrollFileSchema.safeParse(empty).success).toBe(false);

    const columnless = { ...DATASET, year_column: null, year_values: [2018] };
    const dir = await dataFolder({ 'socrata-payroll.yaml': { datasets: [columnless] } });
    await expect(loadSocrataPayroll(dir)).rejects.toThrow(/year_values need the year_column/);
  });

  it('refuses a jurisdiction key that is not a Census unit key', () => {
    const file = { datasets: [{ ...DATASET, jurisdiction_key: 'ocd:123456' }] };
    expect(SocrataPayrollFileSchema.safeParse(file).success).toBe(false);
  });

  it('reads a missing file as an empty list', async () => {
    const dir = await dataFolder({});
    expect(await loadSocrataPayroll(dir)).toEqual({ datasets: [] });
    expect(await loadStatutePayFiles(join(dir, 'pay', 'statutes'), dir)).toEqual(new Map());
  });
});
