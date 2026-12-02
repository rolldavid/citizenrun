// Test helpers of the filings framework; never imported by non-test code.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { ElectionKindSchema, looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, BFiling, Logger } from '@citizenrun/shared';
import { expect } from 'vitest';
import { z } from 'zod';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, StageMetaSchema, createRunContext } from '../lib/runner.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { putRawSnapshot } from '../filings/raw-snapshot.ts';
import type {
  AdapterClass,
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../filings/types.ts';
import { captureLogger } from './capture-log.ts';
import { createMemoryBucket } from './memory-bucket.ts';

/** The list URL of every fixture adapter and row. */
export const FIXTURE_LIST_URL = 'https://example.test/fixture-list';

/** Every string of `value` with its path, `raw.name` style. */
function strings(value: unknown, path: string): { path: string; text: string }[] {
  if (typeof value === 'string') {
    return [{ path, text: value }];
  }
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.flatMap((item, i) => strings(item, `${path}[${String(i)}]`));
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) =>
      strings(inner, path === '' ? key : `${path}.${key}`),
    );
  }
  return [];
}

/** Fails the test naming the row index and field (never the value) when any string matches `looksPersonal` (D-084). */
export function expectNoPersonalData(rows: readonly (ParsedFiling | BFiling)[]): void {
  rows.forEach((row, index) => {
    const found = strings(row, '').find((item) => looksPersonal(item.text));
    if (found !== undefined) {
      expect.fail(`row ${String(index)} field ${found.path} looks like personal data`);
    }
  });
}

/** An in-memory implementation of the DataBucket methods the runner and replay call, for unit tests. */
export function memoryBucket(): DataBucket & { keys(): string[] } {
  const bucket = createMemoryBucket();
  return { ...bucket, keys: () => [...bucket.keys()] };
}

/** A row of state ZZ with fixture values. */
export function fixtureFilingRow(overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture Person',
    first_name: 'Fixture',
    middle_name: null,
    last_name: 'Person',
    suffix: null,
    office_text: 'Fixture County Commissioner District 1',
    district_text: 'District 1',
    jurisdiction_text: 'Fixture County',
    party: null,
    filed_on: '2027-03-01',
    status: 'filed',
    election_date: '2027-11-02',
    source_url: FIXTURE_LIST_URL,
    ...overrides,
  };
}

/**
 * An adapter of state ZZ: its n-th fetch stores `bodies[n]` under raw/filings/ and returns it, and
 * a fetch past the last body is not modified (null); `rows` parses a body. `fetch` replaces the
 * stored-body fetch, for a test of a refusal.
 */
export function fakeAdapter(input: {
  id: string;
  state: 'ZZ';
  class: AdapterClass;
  conditional: boolean;
  bodies: readonly Uint8Array[];
  rows: (body: Uint8Array) => ParseResult;
  fetch?: (ctx: AdapterContext) => Promise<RawSnapshot | null>;
}): FilingAdapter & { fetches(): number } {
  let calls = 0;
  return {
    id: input.id,
    state: input.state,
    class: input.class,
    conditional: input.conditional,
    coversLocalOffices: true,
    fetches: () => calls,
    async fetch(ctx) {
      calls += 1;
      if (input.fetch !== undefined) {
        return input.fetch(ctx);
      }
      const body = input.bodies[calls - 1];
      if (body === undefined) {
        return null;
      }
      return putRawSnapshot(ctx.run.bucket, {
        state: input.state,
        source: input.id,
        now: ctx.run.now,
        ext: 'csv',
        body,
        url: FIXTURE_LIST_URL,
        status: 200,
      });
    },
    parse(raw) {
      return input.rows(raw);
    },
  };
}

const ParseContextSchema = z.strictObject({
  state: z.string(),
  today: z.string(),
  checkedAt: z.string(),
  jurisdictions: z.array(
    z.strictObject({
      key: z.string(),
      kind: z.string(),
      name: z.string(),
      parentKey: z.string().nullable(),
    }),
  ),
  districts: z.array(
    z.strictObject({ key: z.string(), jurisdictionKey: z.string(), name: z.string() }),
  ),
  offices: z.array(
    z.strictObject({
      slug: z.string(),
      title: z.string(),
      jurisdictionKey: z.string(),
      districtKey: z.string(),
      officeTypeId: z.string(),
      seats: z.number().nullable(),
      placeholder: z.boolean(),
    }),
  ),
  elections: z.array(
    z.strictObject({
      key: z.string(),
      officeSlug: z.string(),
      date: z.string(),
      kind: ElectionKindSchema,
      party: z.string().nullable(),
    }),
  ),
  tracks: z.array(
    z.strictObject({
      electionKey: z.string(),
      opensOn: z.string().nullable(),
      closesOn: z.string().nullable(),
    }),
  ),
  officeholders: z.array(
    z.strictObject({
      key: z.string(),
      officeSlug: z.string(),
      personKey: z.string(),
      seatLabel: z.string().nullable(),
      seatUpNext: z.boolean().nullable(),
      until: z.string().nullable(),
    }),
  ),
});

/** The ParseContext a `.fixtures.ts` file exports (its first export that is one), for adapters' contest-map fixtures; throws when it exports none. */
export function parseContextFromFile(path: string): ParseContext {
  const load = createRequire(import.meta.url);
  const exports: unknown = load(resolve(path));
  if (exports !== null && typeof exports === 'object') {
    for (const value of Object.values(exports)) {
      const parsed = ParseContextSchema.safeParse(value);
      if (parsed.success) {
        return parsed.data;
      }
    }
  }
  throw new Error('the file exports no ParseContext');
}

/** A ParsedFiling of a fixture row, election kind general and no office hint unless given. */
export function fixtureParsedFiling(
  overrides: Partial<AllowedFilingRow> = {},
  extra: Partial<Omit<ParsedFiling, 'row'>> = {},
): ParsedFiling {
  return {
    row: fixtureFilingRow(overrides),
    electionKind: extra.electionKind ?? 'general',
    officeHint: extra.officeHint ?? null,
    facts: extra.facts ?? [],
  };
}

const FIXTURE_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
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

/** A run context over `bucket` at `now`, with no fetcher and a kept log; the run id is `runId`. */
export function filingsRunContext(input: {
  bucket: DataBucket;
  now: string | Date;
  runId?: string;
  log?: Logger;
}): RunContext {
  return createRunContext({
    env: { ...FIXTURE_ENV, PIPELINE_RUN_ID: input.runId ?? 'fixture-run' },
    now: new Date(input.now),
    bucket: input.bucket,
    fetcher: NO_FETCHER,
    log: input.log ?? captureLogger().log,
  });
}

/** Writes a complete stage output of `state`: each file's rows, then `_meta.json` listing them. */
export async function writeStageOutput(
  bucket: DataBucket,
  stage: StageId,
  state: string,
  files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
): Promise<void> {
  const entries = [];
  for (const [name, rows] of Object.entries(files)) {
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(
      bucketKeys.stageOut(stage, state, `${name}.ndjson.gz`),
      bytes,
      'application/gzip',
    );
    entries.push({
      name,
      rows: rows.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  await bucket.putJson(
    bucketKeys.stageMeta(stage, state),
    {
      stage,
      state,
      run_id: 'fixture-run',
      started_at: '2027-01-01T00:00:00.000Z',
      finished_at: '2027-01-01T00:00:01.000Z',
      git_sha: null,
      files: entries,
      checks: [],
      datasets: {},
    },
    StageMetaSchema,
  );
}
