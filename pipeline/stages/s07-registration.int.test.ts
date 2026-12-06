// The registration stage against the storage harness: the EAVS excerpt stored as both editions, a
// Michigan stage 1 output of two counties, and one run without --fetch.
import { join } from 'node:path';
import { BDistrictRegistrationSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { EAVS_EDITIONS } from '../sources/eavs.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { S07_REGISTRATION_FILES, makeS07Registration } from './s07-registration.ts';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const EXCERPT = join(
  import.meta.dirname,
  '..',
  'sources',
  '__fixtures__',
  'eavs',
  'eavs-2024-excerpt.csv',
);

/** Stores the excerpt, zipped under each edition's member name, as that edition's download. */
async function storeEditions(bucket: DataBucket): Promise<void> {
  const csv = (await readSavedSample(EXCERPT)).bytes;
  for (const edition of EAVS_EDITIONS) {
    const written = await bucket.putBytes(
      bucketKeys.dataset(edition.dataset, edition.edition, edition.file),
      storedZip([{ name: edition.member, data: csv }]),
      'application/zip',
    );
    await bucket.putJson(
      bucketKeys.dataset(edition.dataset, edition.edition, EDITION_RECORD_FILE),
      {
        dataset: edition.dataset,
        edition: edition.edition,
        downloaded_on: '2026-12-05',
        source_url: edition.url,
        seeded: false,
        files: [
          {
            name: edition.file,
            url: edition.url,
            sha256: written.sha256,
            bytes: written.bytes,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );
  }
}

beforeEach(async () => {
  await resetStorage();
});

describe('s07-registration', () => {
  it("writes a fixture state's rows, coverage, conflicts file and datasets", async () => {
    const { bucket } = await getTestBucket('data');
    await storeEditions(bucket);
    await writeStageOutput(bucket, 's01-base', 'MI', {
      districts: [
        { source_key: 'tiger:state:26' },
        { source_key: 'tiger:county:26001' },
        { source_key: 'tiger:county:26003' },
      ],
    });
    const module = makeS07Registration({
      fetch: false,
      loadStateStatistics: () => Promise.resolve({ states: [] }),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: testRunId() });
    const run = await runStage(module, ctx, ['MI'], { dryRun: false });
    expect(run.exitCode).toBe(0);

    const rows = [];
    for await (const row of readStageRows(
      bucket,
      's07-registration',
      'MI',
      S07_REGISTRATION_FILES.registrations,
      BDistrictRegistrationSchema,
    )) {
      rows.push(row);
    }
    // Both editions hold the excerpt, so each county has a 2022 and a 2024 row.
    expect(rows.map((row) => [row.source_key, row.registered, row.active])).toEqual([
      ['tiger:county:26001|2022-11-08|eavs', 10638, 9199],
      ['tiger:county:26001|2024-11-05|eavs', 10638, 9199],
      ['tiger:county:26003|2022-11-08|eavs', 7725, 6573],
      ['tiger:county:26003|2024-11-05|eavs', 7725, 6573],
    ]);
    expect(rows[1]?.source_url).toBe(EAVS_EDITIONS[0]?.url);
    expect(rows[1]?.checked_at).toBe('2026-12-05T00:00:00.000Z');

    const coverage: Record<string, number> = {};
    for await (const row of readStageRows(
      bucket,
      's07-registration',
      'MI',
      S07_REGISTRATION_FILES.coverage,
      z.object({ name: z.string(), value: z.number() }),
    )) {
      coverage[row.name] = row.value;
    }
    expect(coverage).toEqual({
      eavs_duplicate: 0,
      eavs_missing: 0,
      eavs_rows: 4,
      eavs_unmapped: 0,
      registration_conflict: 0,
      state_stats_duplicate: 0,
      'state_stats_rows:cd': 0,
      'state_stats_rows:county': 0,
      'state_stats_rows:sldl': 0,
      'state_stats_rows:sldu': 0,
      'state_stats_unmapped:cd': 0,
      'state_stats_unmapped:county': 0,
      'state_stats_unmapped:sldl': 0,
      'state_stats_unmapped:sldu': 0,
    });

    const meta = await readStageMeta(bucket, 's07-registration', 'MI');
    expect(Object.keys(meta?.datasets ?? {}).sort()).toEqual(['eavs-2022', 'eavs-2024']);
    expect(meta?.checks.find((check) => check.name === 'registration:MI')?.detail).toContain(
      'eavs_rows=4',
    );

    const report = await bucket.getStream(bucketKeys.conflictsReport('s07-registration', 'MI'));
    if (report === null) throw new Error('no conflicts file');
    const conflicts = [];
    for await (const row of readNdjsonGz(report.body, ConflictRowSchema)) conflicts.push(row);
    expect(conflicts).toEqual([]);
  });
});
