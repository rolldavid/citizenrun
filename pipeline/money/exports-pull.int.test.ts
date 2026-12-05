import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { exportRows, ndjsonGz, writeExports } from './bundle-testing.ts';
import { pullMoneyExports } from './exports-pull.ts';
import { RAW_ENV } from './raw-testing.ts';

const NOW = new Date('2026-12-07T10:37:00.000Z');
const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(async () => {
  await resetStorage();
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'money-exports-'));
  dirs.push(dir);
  return dir;
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

async function context() {
  const { bucket } = await getTestBucket('data');
  const { log, lines } = captureLogger();
  const ctx = createRunContext({ env: RAW_ENV, now: NOW, bucket, fetcher: NO_FETCHER, log });
  return { ctx, bucket, lines };
}

describe('money-exports pull', () => {
  it('every record-reports/ object and record-overrides/current.ndjson.gz arrive under <dir>/<key>', async () => {
    const { ctx, bucket } = await context();
    await writeExports(bucket, { reports: [1, 2, 3], overrides: [101, 102] });
    const second = 'record-reports/2026-12-05/export-2.ndjson.gz';
    await bucket.putBytes(
      second,
      ndjsonGz(exportRows('record-reports').slice(0, 1)),
      'application/gzip',
    );
    // Not an export file: neither copied nor read.
    await bucket.putBytes('record-reports/notes.txt', Buffer.from('x'), 'text/plain');
    const out = await tempDir();
    const report = await pullMoneyExports(ctx, { out });
    expect(await filesUnder(out)).toEqual([
      'record-overrides/current.ndjson.gz',
      'record-reports/2026-12-02/export-1.ndjson.gz',
      second,
    ]);
    for (const key of await filesUnder(out)) {
      expect(Buffer.from(await readFile(join(out, key)))).toEqual(
        Buffer.from((await bucket.getBytes(key)) ?? []),
      );
    }
    expect(report).toEqual({
      reportFiles: 2,
      reportRows: 4,
      reportInvalid: 0,
      overrideFiles: 1,
      overrideRows: 2,
      overrideInvalid: 0,
      skippedKeys: 1,
    });
  });

  it('an empty bucket exits 0 and writes nothing', async () => {
    const { ctx, lines } = await context();
    const out = await tempDir();
    const report = await pullMoneyExports(ctx, { out });
    expect(await filesUnder(out)).toEqual([]);
    expect(report).toMatchObject({ reportFiles: 0, overrideFiles: 0 });
    expect(lines.some((line) => line.parsed.event === 'money.exports_pulled')).toBe(true);
  });

  it('a line that fails its schema is counted and never logged', async () => {
    const { ctx, bucket, lines } = await context();
    const marker = 'https://fixture-marker.example.org/never-logged';
    const [good] = exportRows('record-reports');
    await bucket.putBytes(
      'record-reports/2026-12-03/export-3.ndjson.gz',
      ndjsonGz([good, { report_id: 'not-a-uuid', source_url: marker }]),
      'application/gzip',
    );
    await bucket.putBytes(
      'record-overrides/current.ndjson.gz',
      ndjsonGz([{ override_id: 'bad', source_url: marker }]),
      'application/gzip',
    );
    const out = await tempDir();
    const report = await pullMoneyExports(ctx, { out });
    expect(report).toMatchObject({
      reportFiles: 1,
      reportRows: 1,
      reportInvalid: 1,
      overrideFiles: 1,
      overrideRows: 0,
      overrideInvalid: 1,
    });
    const logged = lines.map((line) => line.raw).join('\n');
    expect(logged).not.toContain(marker);
    expect(logged).not.toContain('fixture-marker');
  });
});
