import { copyFile, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createLogger } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDataBucket } from '../lib/bucket.ts';
import { SourceEntrySchema } from '../lib/data-files.ts';
import { filingsRunContext, writeStageOutput } from '../testing/filings.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { fixtureUnit } from './__fixtures__/inventory/zz-units.ts';
import {
  buildInventory,
  crawlSitesKey,
  loadInventoryRegisters,
  readInventory,
} from './inventory.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'inventory');
const NOW = '2026-12-02T05:00:00.000Z';

/** The two register rows the inventory reads: the unit websites list and a forbidden host. */
const SOURCES = [
  SourceEntrySchema.parse({
    id: 'unit-websites',
    kind: 'crawl_host',
    name: 'Fixture unit websites',
    publisher: 'Fixture publisher',
    url: 'https://www.example.gov/fixture-units.zip',
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture basis.',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
  }),
  SourceEntrySchema.parse({
    id: 'fixture-forbidden',
    kind: 'crawl_host',
    name: 'Fixture forbidden host',
    publisher: 'Fixture publisher',
    url: 'https://www.fixture-forbidden.example.gov/data',
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture basis.',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    forbidden: true,
  }),
];

const NC_UNITS = [
  fixtureUnit({
    source_key: 'census:000101',
    name: 'Fixture County',
    population: 52_000,
    website: 'https://www.fixture-county-nc.example.gov/elections',
  }),
  fixtureUnit({
    source_key: 'census:000102',
    kind: 'city',
    name: 'Fixture Town',
    population: 3_100,
    website: 'https://fixture-town-nc.example.gov/',
  }),
  fixtureUnit({ source_key: 'census:000103', kind: 'township', name: 'Fixture Township' }),
];
const VA_UNITS = [
  fixtureUnit({
    source_key: 'census:000201',
    kind: 'city',
    name: 'Fixture City',
    state: 'VA',
    population: 8_000,
    website: 'https://www.fixture-city-va.example.gov/',
  }),
  fixtureUnit({
    source_key: 'census:000202',
    kind: 'city',
    name: 'Fixture Refused Town',
    state: 'VA',
    website: 'https://www.fixture-refused.example.gov/town',
  }),
  fixtureUnit({
    source_key: 'census:000203',
    name: 'Fixture Forbidden County',
    state: 'VA',
    website: 'https://www.fixture-forbidden.example.gov/',
  }),
];

async function expected(state: string): Promise<string> {
  return readFile(join(FIXTURES, 'expected', `zz-${state}.ndjson`), 'utf8');
}

const dirs: string[] = [];

/** An empty templates folder: these fixture states have no template. */
async function emptyDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'crawl-templates-'));
  dirs.push(dir);
  return dir;
}

/** The fixture registries under the file names the loader reads, in a temporary folder. */
async function registriesDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'crawl-inventory-'));
  dirs.push(dir);
  const source = join(FIXTURES, 'registries');
  for (const name of await readdir(source)) {
    await copyFile(join(source, name), join(dir, name.replace(/^zz-/, '')));
  }
  return dir;
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

beforeEach(async () => {
  await resetStorage();
});

describe('buildInventory', () => {
  it('writes the expected inventory and counts for two states and the national entries', async () => {
    const { bucket } = await getTestBucket('data');
    await writeStageOutput(bucket, 's01-base', 'NC', { jurisdictions: NC_UNITS });
    await writeStageOutput(bucket, 's01-base', 'VA', { jurisdictions: VA_UNITS });
    const ctx = filingsRunContext({ bucket, now: NOW });
    const registers = await loadInventoryRegisters({
      registriesDir: await registriesDir(),
      sources: SOURCES,
      templatesDir: await emptyDir(),
    });

    const counts = [];
    for (const state of ['NC', 'VA', 'US']) {
      counts.push(await buildInventory(ctx, state, registers));
    }
    expect(counts).toEqual([
      {
        state: 'NC',
        unitsKnown: true,
        unitsWithWebsite: 2,
        byCategory: {
          unit: 1,
          election_authority: 2,
          legislature: 0,
          court: 0,
          party: 0,
          finance_agency: 0,
          other_public: 0,
          governing_body: 0,
        },
        sites: 3,
        droppedExcluded: 0,
        droppedRefused: 0,
        merged: 1,
        templatePages: 0,
        templatePagesScreened: 0,
        templatePagesExcluded: 0,
        templatePagesUnplaced: 0,
        governingBodies: 0,
      },
      {
        state: 'VA',
        unitsKnown: true,
        unitsWithWebsite: 3,
        byCategory: {
          unit: 1,
          election_authority: 1,
          legislature: 0,
          court: 0,
          party: 0,
          finance_agency: 0,
          other_public: 0,
          governing_body: 0,
        },
        sites: 2,
        droppedExcluded: 1,
        droppedRefused: 2,
        merged: 0,
        templatePages: 0,
        templatePagesScreened: 0,
        templatePagesExcluded: 0,
        templatePagesUnplaced: 0,
        governingBodies: 0,
      },
      {
        state: 'US',
        unitsKnown: true,
        unitsWithWebsite: 0,
        byCategory: {
          unit: 0,
          election_authority: 0,
          legislature: 0,
          court: 0,
          party: 0,
          finance_agency: 1,
          other_public: 0,
          governing_body: 0,
        },
        sites: 1,
        droppedExcluded: 0,
        droppedRefused: 0,
        merged: 0,
        templatePages: 0,
        templatePagesScreened: 0,
        templatePagesExcluded: 0,
        templatePagesUnplaced: 0,
        governingBodies: 0,
      },
    ]);
    for (const state of ['NC', 'VA', 'US']) {
      const bytes = await bucket.getBytes(crawlSitesKey(state));
      expect(bytes).not.toBeNull();
      expect(gunzipSync(bytes ?? new Uint8Array()).toString('utf8')).toBe(await expected(state));
    }
    expect((await readInventory(bucket, 'VA'))?.map((site) => site.site_key)).toEqual([
      'census:000201',
      'election_authority:va-fixture-state-board',
    ]);
  });

  it('writes an empty inventory with units not known when stage 1 has no output', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = filingsRunContext({ bucket, now: NOW });
    const registers = await loadInventoryRegisters({
      registriesDir: await registriesDir(),
      sources: SOURCES,
      templatesDir: await emptyDir(),
    });
    const counts = await buildInventory(ctx, 'WA', registers);
    expect(counts).toMatchObject({ unitsKnown: false, sites: 0 });
    await expect(readInventory(bucket, 'WA')).resolves.toEqual([]);
  });

  it('writes nothing on a dry run', async () => {
    const { bucket, config } = await getTestBucket('data');
    await writeStageOutput(bucket, 's01-base', 'NC', { jurisdictions: NC_UNITS });
    const dryBucket = createDataBucket(config, {
      dryRun: true,
      log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
    });
    const ctx = filingsRunContext({ bucket: dryBucket, now: NOW });
    const registers = await loadInventoryRegisters({
      registriesDir: await registriesDir(),
      sources: SOURCES,
      templatesDir: await emptyDir(),
    });
    const counts = await buildInventory(ctx, 'NC', registers);
    expect(counts.byCategory.unit).toBe(1);
    await expect(readInventory(bucket, 'NC')).resolves.toBeNull();
  });
});
