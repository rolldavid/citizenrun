// Test helpers for the own-words tests: the saved fixture pages, a fetcher that answers from them,
// the fixture full bundle and the fixture data files. Every person, host and address is made up.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import { BPersonQuoteSchema } from '@citizenrun/shared/kinds';
import type { BundleManifest, Logger } from '@citizenrun/shared';
import type { z } from 'zod';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadIssues } from '../lib/data-files.ts';
import { OwnWordsSourcesFileSchema, RecordsBodiesFileSchema } from '../lib/data-files-records.ts';
import { parseDataFile } from '../lib/data-files-yaml.ts';
import type { Fetcher, FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { dataDir } from '../lib/paths.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { labelFindingsKey } from './label-queue.ts';
import type { OwnWordsInputs } from './own-words.ts';
import {
  OfficeFactsRowSchema,
  OfficeholderFactsRowSchema,
  PersonFactsRowSchema,
  buildPeopleFacts,
} from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';
import { OwnWordsReportSchema } from './own-words-report.ts';
import type { OwnWordsReport } from './own-words-report.ts';

export const OWN_WORDS_FIXTURES = join(import.meta.dirname, '__fixtures__', 'own-words');

export const FM1_KEY = 'bioguide:Z900001';
export const FM2_KEY = 'bioguide:Z900002';
export const FM1_NAME = 'Fixture Member 1';
export const FIXTURE_PARTY = 'zzparty';

export const FM1_HOME = 'https://www.fm1.example.test/';
export const FM1_INDEX = 'https://www.fm1.example.test/press-releases/';
export const FM1_RELEASE = 'https://www.fm1.example.test/press-releases/2026-03-02-transit.html';
export const FM1_RENT = 'https://www.fm1.example.test/press-releases/2026-04-10-rent.html';
export const FM1_STATEMENT = 'https://www.fm1.example.test/news/2026/transit-plan.html';
export const FM1_ARCHIVE_STATEMENT = 'https://www.fm1.example.test/archive/2026-05-01.html';
export const FM1_ARCHIVE_OTHER = 'https://www.fm1.example.test/archive/2026-05-02.html';
export const FM2_CAMPAIGN = 'https://fm2-campaign.example.test/';

export const TEST_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

/** A saved fixture page: its bytes and the URL and content type of its sidecar. */
export function fixturePage(name: string): { url: string; html: string; contentType: string } {
  const meta = JSON.parse(
    readFileSync(join(OWN_WORDS_FIXTURES, `${name}.html.meta.json`), 'utf8'),
  ) as {
    url: string;
    contentType: string;
  };
  return {
    url: meta.url,
    html: readFileSync(join(OWN_WORDS_FIXTURES, `${name}.html`), 'utf8'),
    contentType: meta.contentType,
  };
}

/** Every fixture page by its sidecar URL; the second version of the release is left out. */
export function fixtureSite(): Map<string, Answer> {
  const site = new Map<string, Answer>();
  for (const name of [
    'fm1-home',
    'fm1-press-index',
    'fm1-release-jsonld',
    'fm1-release-meta',
    'fm1-statement-time',
    'fm1-archive-statement',
    'fm1-archive-other',
    'fm2-campaign',
  ]) {
    const page = fixturePage(name);
    site.set(page.url, { kind: 'html', html: page.html });
  }
  return site;
}

export type Answer =
  | { kind: 'html'; html: string; etag?: string }
  | { kind: 'pdf'; bytes: Uint8Array }
  | { kind: 'status'; status: number }
  | { kind: 'not_modified' }
  | { kind: 'challenge' }
  | { kind: 'disallowed'; reason: Extract<FetchResult, { kind: 'disallowed' }>['reason'] };

/**
 * A fetcher that answers from a map of URLs (404 for any other), storing an answered body in the
 * bucket's raw cache as the pipeline's fetcher does, and recording every request.
 */
export class FakePageFetcher implements Fetcher {
  readonly requests: FetchRequest[] = [];
  private readonly bucket: DataBucket;
  readonly answers: Map<string, Answer>;

  constructor(bucket: DataBucket, answers: Map<string, Answer>) {
    this.bucket = bucket;
    this.answers = answers;
  }

  async fetch(req: FetchRequest): Promise<FetchResult> {
    this.requests.push(req);
    const answer = this.answers.get(req.url) ?? { kind: 'status', status: 404 };
    switch (answer.kind) {
      case 'html':
      case 'pdf': {
        const bytes = answer.kind === 'html' ? Buffer.from(answer.html, 'utf8') : answer.bytes;
        const contentType = answer.kind === 'html' ? 'text/html; charset=utf-8' : 'application/pdf';
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const cacheKey = bucketKeys.rawCache(sha256, answer.kind);
        await this.bucket.putBytes(cacheKey, bytes, contentType);
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType,
          etag: answer.kind === 'html' ? (answer.etag ?? `"${sha256.slice(0, 12)}"`) : null,
          lastModified: null,
          sha256,
          bytes: bytes.byteLength,
          cacheKey,
        };
      }
      case 'status':
        return { kind: 'error', status: answer.status, reason: 'http_status' };
      case 'not_modified':
        return { kind: 'not_modified', finalUrl: req.url };
      case 'challenge':
        return { kind: 'challenge', status: 403 };
      case 'disallowed':
        return { kind: 'disallowed', reason: answer.reason };
    }
  }

  download(): Promise<FetchResult> {
    return Promise.reject(new Error('the own-words tests download nothing'));
  }

  stream(): Promise<never> {
    return Promise.reject(new Error('the own-words tests stream nothing'));
  }
}

export function testContext(opts: {
  bucket: DataBucket;
  fetcher: Fetcher;
  now: string;
  log: Logger;
  runId?: string;
}): RunContext {
  return createRunContext({
    env: { ...TEST_ENV, PIPELINE_RUN_ID: opts.runId ?? 'own-words-test' },
    now: new Date(opts.now),
    bucket: opts.bucket,
    fetcher: opts.fetcher,
    log: opts.log,
  });
}

export const FULL_VERSION = '20261201T020000Z-full';

function fixtureRows(name: string): Record<string, unknown>[] {
  return readFileSync(join(OWN_WORDS_FIXTURES, 'full', `zz-${name}.ndjson`), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** Publishes the fixture full bundle (people, officeholders, offices), its manifest and pointer. */
export async function publishFixtureFullBundle(bucket: DataBucket): Promise<void> {
  const files: BundleManifest['files'] = [];
  for (const name of ['offices', 'people', 'officeholders'] as const) {
    const rows = fixtureRows(name);
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(`bundles/${FULL_VERSION}/${name}.ndjson.gz`, bytes, 'application/gzip');
    files.push({
      name,
      state: null,
      path: `${name}.ndjson.gz`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      rows: rows.length,
    });
  }
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version: FULL_VERSION,
    schema_version: 1,
    schema_revision: 14,
    created_at: '2026-12-01T02:00:00.000Z',
    git_sha: 'f'.repeat(40),
    geometry_version: '20261201T010000Z-geometry',
    tiger_vintage: null,
    states: ['ZZ'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  await bucket.putJson(`bundles/${FULL_VERSION}/manifest.json`, manifest, BundleManifestSchema);
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: FULL_VERSION,
      manifest: `bundles/${FULL_VERSION}/manifest.json`,
      published_at: '2026-12-01T02:10:00.000Z',
    },
    BundlePointerSchema,
  );
}

/** Stores a fixture `W` findings file (`zz-<name>.W.json`) where collect writes it; returns its text hash. */
export async function putFixtureFindings(bucket: DataBucket, name: string): Promise<string> {
  const text = readFileSync(join(OWN_WORDS_FIXTURES, `zz-${name}.W.json`), 'utf8');
  const sha = (JSON.parse(text) as { text_sha256: string }).text_sha256;
  await bucket.putBytes(labelFindingsKey(sha, 'W'), Buffer.from(text, 'utf8'), 'application/json');
  return sha;
}

/** The fixture bodies with no reviewed entry, or with the fixture reviewed sources; the repository's issues. */
export async function fixtureInputs(withReviewed: boolean): Promise<OwnWordsInputs> {
  const read = <T>(name: string, schema: z.ZodType<T>): T => {
    const path = join(OWN_WORDS_FIXTURES, name);
    return parseDataFile(readFileSync(path, 'utf8'), path, schema);
  };
  const issues = await loadIssues(dataDir());
  return {
    bodies: read('zz-bodies.yaml', RecordsBodiesFileSchema),
    reviewed: withReviewed ? read('zz-own-words-sources.yaml', OwnWordsSourcesFileSchema) : [],
    issues: issues.map((issue) => ({ id: issue.id, name: issue.name })),
  };
}

/** The scope's written `person_quotes` rows; throws when the file is absent. */
export async function readQuoteRows(
  bucket: DataBucket,
  scope: string,
): Promise<z.infer<typeof BPersonQuoteSchema>[]> {
  const found = await bucket.getStream(
    bucketKeys.stageOut('s13-own-words', scope, 'person_quotes.ndjson.gz'),
  );
  if (found === null) throw new Error('no person_quotes file');
  const rows: z.infer<typeof BPersonQuoteSchema>[] = [];
  for await (const row of readNdjsonGz(found.body, BPersonQuoteSchema)) rows.push(row);
  return rows;
}

/** The scope's written report and its bytes; throws when it is absent. */
export async function readReport(
  bucket: DataBucket,
  scope: string,
): Promise<{ report: OwnWordsReport; bytes: Uint8Array }> {
  const bytes = await bucket.getBytes(
    bucketKeys.stageOut('s13-own-words', scope, 'report-own-words.json'),
  );
  if (bytes === null) throw new Error('no report-own-words.json');
  const report = OwnWordsReportSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')));
  return { report, bytes };
}

/** The people facts of the fixture full bundle, without a bucket. */
export function fixtureFacts(): PeopleFacts {
  return buildPeopleFacts({
    fullVersion: FULL_VERSION,
    people: fixtureRows('people').map((row) => PersonFactsRowSchema.parse(row)),
    officeholders: fixtureRows('officeholders').map((row) => OfficeholderFactsRowSchema.parse(row)),
    offices: fixtureRows('offices').map((row) => OfficeFactsRowSchema.parse(row)),
  });
}
