// Test support for the notice-list tests: the made-up dataset files under
// `__fixtures__/notice-list/`, the run context and the inline file builders. Every person,
// address, email and link here is a fixture value (10 section 2.2).
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Logger } from '@citizenrun/shared';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { CONGRESS_DATASET, LEGISLATORS_FILE } from '../sources/congress.ts';
import { OPENSTATES_DATASET, OPENSTATES_HEADER } from '../sources/openstates.ts';

export const NOTICE_FIXTURES = join(import.meta.dirname, '__fixtures__', 'notice-list');
/**
 * A data folder holding the fixture bodies (`zz-bodies.yaml`) as `records/bodies.yaml`, made in a
 * new temporary folder; the caller removes it.
 */
export function noticeDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'notice-data-'));
  mkdirSync(join(dir, 'records'));
  copyFileSync(join(NOTICE_FIXTURES, 'zz-bodies.yaml'), join(dir, 'records', 'bodies.yaml'));
  return dir;
}
export const NOTICE_NOW = new Date('2026-12-09T14:05:09.123Z');
export const NOTICE_RUN_ID = '20261209T140509Z';
export const NOTICE_EDITION = '2026-12-01';

/** The strings no log line, report or other key may hold. */
export const PRIVATE_MARKERS = [
  'Fixture St',
  'fixture@example.test',
  'example.test/contact',
  'Z9000',
  'ocd-person/',
] as const;

export const NOTICE_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: 'notice-list-test',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

export function noticeContext(bucket: DataBucket, log: Logger, now: Date = NOTICE_NOW): RunContext {
  return createRunContext({ env: NOTICE_ENV, now, bucket, fetcher: NO_FETCHER, log });
}

export function fixtureText(name: string): string {
  return readFileSync(join(NOTICE_FIXTURES, name), 'utf8');
}

const CONGRESS_HEADER: readonly string[] = (
  fixtureText('zz-legislators-current.csv').split('\n')[0] ?? ''
).split(',');

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function csvText(
  header: readonly string[],
  rows: readonly Readonly<Record<string, string>>[],
): string {
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(header.map((name) => csvCell(row[name] ?? '')).join(','));
  }
  return `${lines.join('\n')}\n`;
}

/** A legislators-current.csv text with the real header and the given cells. */
export function congressCsv(rows: readonly Readonly<Record<string, string>>[]): string {
  return csvText(CONGRESS_HEADER, rows);
}

/** An Open States people CSV text with the real header and the given cells. */
export function openStatesCsv(rows: readonly Readonly<Record<string, string>>[]): string {
  return csvText(OPENSTATES_HEADER, rows);
}

/** Stores `text` as the dataset file of one edition. */
export async function putDatasetText(
  bucket: DataBucket,
  dataset: string,
  edition: string,
  file: string,
  text: string,
): Promise<void> {
  await bucket.putBytes(bucketKeys.dataset(dataset, edition, file), Buffer.from(text), 'text/csv');
}

/** Stores the fixture legislators file and the fixture `zz.csv` as the newest editions. */
export async function putNoticeDatasets(bucket: DataBucket): Promise<void> {
  await putDatasetText(
    bucket,
    CONGRESS_DATASET,
    NOTICE_EDITION,
    LEGISLATORS_FILE,
    fixtureText('zz-legislators-current.csv'),
  );
  await putDatasetText(bucket, OPENSTATES_DATASET, NOTICE_EDITION, 'zz.csv', fixtureText('zz.csv'));
}

/** Every key of the bucket, in byte order. */
export async function allKeys(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) {
    keys.push(info.key);
  }
  return keys.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}
