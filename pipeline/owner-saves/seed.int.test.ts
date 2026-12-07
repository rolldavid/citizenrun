import { createHash } from 'node:crypto';
import { OwnerSaveSidecarSchema } from '@citizenrun/shared';
import type { OwnerSaveSidecar } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { FormEntrySchema, ManualSeedSchema } from '../forms/collect.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { FIXTURE_NOW, fixtureContext, fixtureItem } from './__fixtures__/zz-fixtures.ts';
import { defaultSeedDeps, seedFileName, seedSave } from './seed.ts';
import type { SeedDeps } from './seed.ts';
import type { BucketSave } from './store.ts';

beforeEach(async () => {
  await resetStorage();
});

const SOURCE = 'https://www2.census.gov/programs-surveys/school-finances/tables/2024/';
const DATASET_ITEM = fixtureItem({
  id: 'us-school-finance',
  state: 'TX',
  url: SOURCE,
  save_as: 'elsec24t.xlsx',
  seed: { kind: 'dataset', dataset: 'school-finance', edition: '2024' },
});
const FORM_URL = 'https://www.example.gov/forms/fixture-declaration.pdf';
const FORM_ITEM = fixtureItem({
  id: 'tn-fixture-form',
  state: 'TN',
  url: FORM_URL,
  save_as: 'fixture-declaration.pdf',
  seed: { kind: 'form', state: 'TN' },
});

/** Stores `body` as a save of `folder` named `name` and returns it as a listing would. */
async function storedSave(
  bucket: DataBucket,
  folder: string,
  name: string,
  body: string,
): Promise<BucketSave> {
  const bytes = new TextEncoder().encode(body);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const saveId = `f-${sha256.slice(0, 24)}`;
  const objectKey = bucketKeys.ownerSave(folder, saveId, 'bin');
  await bucket.putBytes(objectKey, bytes, 'application/octet-stream');
  const sidecar: OwnerSaveSidecar = {
    version: 1,
    save_id: saveId,
    folder,
    name,
    sha256,
    bytes: bytes.byteLength,
    content_type: 'application/octet-stream',
    saved_at: '2026-12-06T09:00:00.000Z',
    via: 'folder',
  };
  await bucket.putJson(
    bucketKeys.ownerSaveSidecar(folder, saveId),
    sidecar,
    OwnerSaveSidecarSchema,
  );
  return { sidecar, objectKey };
}

async function datasetKeys(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list(bucketKeys.datasetPrefix('school-finance'))) {
    out.push(info.key);
  }
  return out.sort();
}

function formsDeps(): SeedDeps {
  const entry = FormEntrySchema.parse({
    id: 'tn-fixture-declaration',
    kind: 'declaration',
    title: 'Fixture declaration',
    office_types: null,
    jurisdiction_key: null,
    ballot_line: null,
    source_url: FORM_URL,
    field_map: null,
  });
  return {
    ...defaultSeedDeps(),
    loadFormsLibrary: () => Promise.resolve({ entries: [entry], maps: new Map() }),
  };
}

describe('seedSave', () => {
  it('dataset seed and conflict', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = fixtureContext(bucket);
    const first = await storedSave(bucket, 'tx', 'elsec24t.xlsx', 'the first fixture workbook');
    const seeded = await seedSave(ctx, first, DATASET_ITEM, null);
    expect(seeded).toEqual({
      seeded: { key: 'datasets/school-finance/2024/elsec24t.xlsx', at: FIXTURE_NOW.toISOString() },
      seed_error: null,
    });
    const recordKey = bucketKeys.dataset('school-finance', '2024', EDITION_RECORD_FILE);
    const record = await bucket.getJson(recordKey, EditionRecordSchema);
    expect(record?.seeded).toBe(true);
    expect(record?.source_url).toBe(SOURCE);
    expect(record?.files.map((file) => file.sha256)).toEqual([first.sidecar.sha256]);
    const before = await datasetKeys(bucket);

    // The same bytes again (a later run without the index) are found in the edition.
    expect((await seedSave(ctx, first, DATASET_ITEM, null)).seeded?.key).toBe(
      'datasets/school-finance/2024/elsec24t.xlsx',
    );

    const { log, lines } = captureLogger();
    const other = await storedSave(bucket, 'tx', 'elsec24t.xlsx', 'a second, other workbook');
    const conflict = await seedSave(fixtureContext(bucket, { log }), other, DATASET_ITEM, null);
    expect(conflict).toEqual({ seeded: null, seed_error: 'seed_conflict' });
    expect(await datasetKeys(bucket)).toEqual(before);
    expect(await bucket.getJson(recordKey, EditionRecordSchema)).toEqual(record);
    expect(lines.some((line) => line.parsed.event === 'owner_saves.seed_conflict')).toBe(true);
  });

  it('seeds a save once', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = fixtureContext(bucket);
    const save = await storedSave(bucket, 'tx', 'elsec24t.xlsx', 'a fixture workbook');
    const earlier = {
      seeded: { key: 'datasets/school-finance/2024/elsec24t.xlsx', at: '2026-12-01T10:43:00.000Z' },
      seed_error: null,
    };
    expect(await seedSave(ctx, save, DATASET_ITEM, earlier)).toEqual(earlier);
    expect(await datasetKeys(bucket)).toEqual([]);
  });

  it('an item that seeds nothing is not seeded', async () => {
    const { bucket } = await getTestBucket('data');
    const save = await storedSave(bucket, 'tn', 'x.pdf', 'a fixture');
    const item = fixtureItem({ id: 'tn-nothing', state: 'TN' });
    expect(await seedSave(fixtureContext(bucket), save, item, null)).toEqual({
      seeded: null,
      seed_error: null,
    });
  });

  it('a file the seed code refuses gives seed_refused with its code in the log', async () => {
    const { bucket } = await getTestBucket('data');
    const { log, lines } = captureLogger();
    const ctx = fixtureContext(bucket, { log });
    const notPdf = await storedSave(bucket, 'tn', 'fixture-declaration.pdf', 'not a pdf');
    expect(await seedSave(ctx, notPdf, FORM_ITEM, null, formsDeps())).toEqual({
      seeded: null,
      seed_error: 'seed_refused',
    });
    const unlisted = fixtureItem({ ...FORM_ITEM, id: 'tn-unlisted-form', url: SOURCE });
    const pdf = await storedSave(bucket, 'tn', 'fixture-declaration.pdf', '%PDF-1.4 fixture');
    expect((await seedSave(ctx, pdf, unlisted, null, formsDeps())).seed_error).toBe('seed_refused');
    const refused = lines.filter((line) => line.parsed.event === 'owner_saves.seed_refused');
    expect(refused.map((line) => line.parsed.errorCode)).toEqual([
      'forms_seed.not_pdf',
      'forms_seed.unknown_url',
    ]);
    const badDataset = fixtureItem({
      ...DATASET_ITEM,
      id: 'tx-bad-dataset',
      seed: { kind: 'dataset', dataset: 'not-a-registered-dataset', edition: '2024' },
    });
    const workbook = await storedSave(bucket, 'tx', 'elsec24t.xlsx', 'a fixture workbook');
    expect((await seedSave(ctx, workbook, badDataset, null)).seed_error).toBe('seed_refused');
  });

  it('seeds a form with the save instant as its as-of date', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = fixtureContext(bucket);
    const save = await storedSave(bucket, 'tn', 'fixture-declaration.pdf', '%PDF-1.4 fixture');
    const result = await seedSave(ctx, save, FORM_ITEM, null, formsDeps());
    const key = bucketKeys.formsManual('TN', save.sidecar.sha256, 'pdf');
    expect(result).toEqual({ seeded: { key, at: FIXTURE_NOW.toISOString() }, seed_error: null });
    const seed = await bucket.getJson(
      bucketKeys.formsManual('TN', save.sidecar.sha256, 'json'),
      ManualSeedSchema,
    );
    expect(seed?.source_url).toBe(FORM_URL);
    expect(seed?.fetched_at).toBe('2026-12-06T09:00:00.000Z');
  });
});

describe('seedFileName', () => {
  it('gives a name the seed code takes', () => {
    expect(seedFileName('elsec24t.xlsx')).toBe('elsec24t.xlsx');
    expect(seedFileName('forms/Form 2-A (rev).pdf ')).toBe('Form_2-A__rev_.pdf');
    expect(seedFileName('.hidden')).toBe('_.hidden');
    expect(seedFileName('')).toBe('file');
  });
});
