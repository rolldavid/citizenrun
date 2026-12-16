// Both ingest stages over the composed records method, against the test store: the Congress
// fixture set (the saved Voteview excerpts, BILLSTATUS files, Clerk XML and BILLS texts) and the
// saved Open States dump excerpts, served by fake fetchers that make no request.
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { bucketKeys, recordsStateKey, versionMapKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadRecordsFiles, loadRubricFilesSync } from '../lib/data-files.ts';
import { makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { recordsKeepSet } from '../lib/housekeeping.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { billTextUrl } from '../sources/govinfo-text.ts';
import { clerkUrl } from '../sources/house-clerk.ts';
import { dumpUrl } from '../sources/openstates-dump/range.ts';
import type { DumpTableName } from '../sources/openstates-dump/tables.ts';
import { rangeHandler } from '../sources/openstates-dump/testing-dump.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { congressBucket, savedText, storeEmptyPastCongresses } from './congress.fixtures.ts';
import { recordsIngestStages } from './ingest.ts';
import { readPreviousReport, readRecordsRows } from './io.ts';
import type { RecordsIngestStage } from './io.ts';
import { excerptDump, field, readExcerpts, writeRestoredTables } from './openstates.fixtures.ts';
import type { Excerpt } from './openstates.fixtures.ts';
import {
  DumpCursorSchema,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
} from './rows.ts';
import type { RecordsIngestFile } from './rows.ts';
import type { VersionMapRow } from './types.ts';

const SOURCES = join(import.meta.dirname, '..', 'sources', '__fixtures__');
const CONGRESS_NOW = new Date('2026-12-08T12:00:00.000Z');
const STATES_NOW = new Date('2026-12-03T12:00:00.000Z');
const CONGRESS: RecordsIngestStage = 's13-records-congress';
const OPENSTATES: RecordsIngestStage = 's13-records-openstates';
const STATES = ['NC', 'TX'] as const;
const CASE_MS = 300_000;

// The Texas HB 8 vote event of 2025-09-03 and its bill (2026-11 dump excerpts).
const TX_HB8_VOTE = 'openstates:ocd-vote/f0f4d203-b418-4663-9276-f393b8824dc8';
const TX_HB8 = 'ocd-bill/30d9e146-eff9-48bc-b338-3c5bb49b28d6';
/** Dates a test change sets on HB 8's versions (the dump gives none): only Enrolled is later. */
const HB8_DATES: Readonly<Record<string, string>> = {
  Introduced: '2025-08-15',
  'House Committee Report': '2025-08-25',
  Engrossed: '2025-08-29',
  Enrolled: '2025-09-10',
};

const FILES = loadRecordsFiles(repoRoot());
const RUBRIC = loadRubricFilesSync(dataDir());

type Recording = { bucket: DataBucket; writes: string[] };

/** The bucket with every written key kept, in order. */
function recording(bucket: DataBucket): Recording {
  const writes: string[] = [];
  const wrapped = new Proxy(bucket, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (
        (prop === 'putBytes' || prop === 'putJson' || prop === 'putStream') &&
        typeof value === 'function'
      ) {
        return (...args: unknown[]) => {
          if (typeof args[0] === 'string') writes.push(args[0]);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  return { bucket: wrapped, writes };
}

/** The saved Clerk files and BILLS texts by their URLs. */
async function savedAnswers(): Promise<Map<string, { body: string; contentType: string }>> {
  const answers = new Map<string, { body: string; contentType: string }>();
  for (const name of readdirSync(join(SOURCES, 'congress', 'clerk'))) {
    const match = /^house_(\d+)_(\d)_(\d+)\.xml$/.exec(name);
    if (match === null) continue;
    answers.set(clerkUrl(Number(match[1]), Number(match[2]) as 1 | 2, Number(match[3])), {
      body: await savedText('congress', 'clerk', name),
      contentType: 'application/xml',
    });
  }
  for (const [congress, session, type, number, code, dir] of [
    [119, 2, 'hr', 1834, 'eh', 'govinfo'],
    [119, 2, 'hr', 6500, 'eh', 'govinfo'],
    [118, 1, 'hr', 6126, 'eh', join('congress', 'bills')],
  ] as const) {
    answers.set(billTextUrl(congress, session, type, number, code), {
      body: await savedText(dir, `BILLS-${String(congress)}${type}${String(number)}${code}.xml`),
      contentType: 'text/xml',
    });
  }
  return answers;
}

const NOT_FOUND: FetchResult = { kind: 'error', status: 404, reason: 'http_status' };

/**
 * Answers a fetch from the saved files (any other URL, the Senate's among them, is a 404),
 * storing the body under its raw-cache key as the real fetcher does; a conditional download is
 * not modified, so the stage reads the datasets the bucket holds.
 */
function savedFetcher(
  bucket: DataBucket,
  answers: ReadonlyMap<string, { body: string; contentType: string }>,
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const answer = answers.get(req.url);
      if (answer === undefined) return NOT_FOUND;
      const bytes = Buffer.from(answer.body);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'xml');
      await bucket.putBytes(cacheKey, bytes, answer.contentType);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: answer.contentType,
        etag: null,
        lastModified: null,
        sha256,
        bytes: bytes.byteLength,
        cacheKey,
      };
    },
    download(req) {
      requests.push(req);
      return Promise.resolve(
        req.conditional === undefined ? NOT_FOUND : { kind: 'not_modified', finalUrl: req.url },
      );
    },
    stream() {
      return Promise.reject(new Error('the Congress fixture fetcher streams nothing'));
    },
  };
}

async function rows<T>(
  ctx: RunContext,
  stage: RecordsIngestStage,
  scope: string,
  file: RecordsIngestFile,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readRecordsRows(ctx, stage, scope, file, schema)) out.push(row);
  return out;
}

async function versionMap(bucket: DataBucket, body: string): Promise<VersionMapRow[]> {
  const found = await bucket.getStream(versionMapKey(body));
  if (found === null) throw new Error(`no version map for ${body}`);
  const out: VersionMapRow[] = [];
  for await (const row of readNdjsonGz(found.body, VersionMapRowSchema)) out.push(row);
  return out;
}

type Excerpts = Map<DumpTableName, Excerpt>;

/** Sets the `date` of each HB 8 version row named in HB8_DATES (a test change, never saved). */
function datedHb8(excerpts: Excerpts): Excerpts {
  const out = new Map(
    [...excerpts].map(([table, excerpt]) => [table, { ...excerpt, lines: [...excerpt.lines] }]),
  );
  const versions = out.get('opencivicdata_billversion');
  if (versions === undefined) throw new Error('no billversion excerpt');
  const columns =
    /\(([^)]*)\)/
      .exec(versions.copyStmt)?.[1]
      ?.split(',')
      .map((c) => c.trim()) ?? [];
  const at = columns.indexOf('date');
  versions.lines = versions.lines.map((line) => {
    const date = HB8_DATES[field(versions, line, 'note')];
    if (field(versions, line, 'bill_id') !== TX_HB8 || date === undefined) return line;
    const fields = line.split('\t');
    fields[at] = date;
    return fields.join('\t');
  });
  return out;
}

/** The Open States stage over the given excerpts, through the real fetcher and a fake transport. */
async function runStates(
  bucket: DataBucket,
  excerpts: Excerpts,
  opts: { runId: string; restore?: { dir: string; month: string } },
) {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({
    handler: rangeHandler({ [dumpUrl('2026-11')]: excerptDump(excerpts) }),
    bucket,
    log,
  });
  const ctx = fixtureContext({
    bucket,
    fetcher: made.fetcher,
    now: STATES_NOW,
    log,
    runId: opts.runId,
  });
  const stages = recordsIngestStages(FILES, RUBRIC, {
    states: STATES,
    restore: opts.restore ?? null,
  });
  const result = await runStage(stages.openstates, ctx, STATES, { dryRun: false });
  return { ctx, result, lines, transport: made.transport };
}

let home: Recording;
let excerpts: Excerpts;
let congressCtx: RunContext;
let congressExit: number;
let statesRun: Awaited<ReturnType<typeof runStates>>;
let statesWrites: string[];

beforeAll(async () => {
  await resetStorage();
  home = recording((await getTestBucket('data')).bucket);
  // The Congress datasets, laid out as the stage's earlier runs left them in the home.
  const memory = await congressBucket();
  await storeEmptyPastCongresses(memory);
  for (const key of memory.keys()) await home.bucket.copyFrom(memory, key);

  const { log } = captureLogger();
  const fetcher = savedFetcher(home.bucket, await savedAnswers());
  congressCtx = fixtureContext({
    bucket: home.bucket,
    fetcher,
    now: CONGRESS_NOW,
    log,
    runId: 'records-congress-int-1',
  });
  congressExit = (
    await runStage(recordsIngestStages(FILES, RUBRIC).congress, congressCtx, ['US'], {
      dryRun: false,
    })
  ).exitCode;

  excerpts = await readExcerpts();
  const before = home.writes.length;
  statesRun = await runStates(home.bucket, excerpts, { runId: 'records-openstates-int-1' });
  statesWrites = home.writes.slice(before);
}, CASE_MS);

afterAll(async () => {
  await removeStateDirs();
});

// The cases share one home bucket: the second run must follow the first, and the restore run
// moves the dump cursor, so the cases keep their order under TEST_SHUFFLE.
describe('the records ingest over the fixture sets', { timeout: CASE_MS, shuffle: false }, () => {
  it('Congress end to end', async () => {
    expect(congressExit).toBe(0);
    const ctx = congressCtx;
    const rollCalls = await rows(ctx, CONGRESS, 'US', 'roll_calls', RecordsRollCallRowSchema);
    expect(rollCalls.length).toBeGreaterThan(0);
    expect(
      (await rows(ctx, CONGRESS, 'US', 'member_votes', RecordsMemberVoteRowSchema)).length,
    ).toBeGreaterThan(0);
    const measures = await rows(ctx, CONGRESS, 'US', 'measures', RecordsMeasureRowSchema);
    expect(measures.map((m) => m.source_key)).toContain('congress:118:hr:6126');
    const versions = await rows(ctx, CONGRESS, 'US', 'measure_versions', RecordsVersionRowSchema);
    const selection = await rows(ctx, CONGRESS, 'US', 'selection', SelectionRowSchema);
    for (const body of ['us-house', 'us-senate']) {
      expect((await versionMap(home.bucket, body)).length).toBeGreaterThan(0);
    }
    const report = await readPreviousReport(ctx, CONGRESS, 'US');
    expect(report).toMatchObject({ stage: CONGRESS, scope: 'US' });

    // H.R. 6126 is selected in the House and its engrossed text has a mixed code half.
    expect(selection).toContainEqual(
      expect.objectContaining({
        body_key: 'us-house',
        measure_key: 'congress:118:hr:6126',
        selected: true,
      }),
    );
    const hr6126 = versions.find((v) => v.source_key === 'congress:118:hr:6126@eh');
    expect(hr6126?.code_half?.mixed).toBe(true);
    expect(hr6126?.text_sha256).not.toBeNull();

    // S.J.Res. 98's discharge and its point of order are two deciding kinds.
    const discharge = rollCalls.find(
      (r) => r.measure_key === 'congress:119:sjres:98' && /discharge/i.test(r.question),
    );
    expect(discharge?.not_counted_reason).toBe('two_deciding_kinds');
    // Every House roll call is classified by the House's rule file.
    expect(rollCalls.filter((r) => r.body_key === 'us-house' && r.rule_id === null)).toEqual([]);
  });

  it('states end to end', async () => {
    const { ctx, result } = statesRun;
    expect(result.exitCode).toBe(0);
    expect(result.summaries.map((s) => [s.state, s.status])).toEqual([
      ['NC', 'done'],
      ['TX', 'done'],
    ]);
    for (const state of STATES) {
      expect(
        (await rows(ctx, OPENSTATES, state, 'roll_calls', RecordsRollCallRowSchema)).length,
      ).toBeGreaterThan(0);
      const report = await readPreviousReport(ctx, OPENSTATES, state);
      expect(report).toMatchObject({ stage: OPENSTATES, scope: state, transport: 'fetch' });
    }
    for (const body of ['nc-house', 'nc-senate', 'tx-house', 'tx-senate']) {
      expect(await home.bucket.head(versionMapKey(body))).not.toBeNull();
    }
    // The Texas artefact rows (Present, Absent) are counted.
    const tx = await readPreviousReport(ctx, OPENSTATES, 'TX');
    expect(tx?.counts['artefact_rows']).toBeGreaterThan(0);
    expect(tx?.rates['artefact_share']).toBeGreaterThan(0);
    // No state chamber has a rule file yet: every roll call is unknown.
    for (const state of STATES) {
      for (const row of await rows(
        ctx,
        OPENSTATES,
        state,
        'roll_calls',
        RecordsRollCallRowSchema,
      )) {
        expect(row).toMatchObject({ kind: 'unknown', rule_id: null });
      }
    }
    // The cursor is written after both states' _meta.json.
    const cursorAt = statesWrites.lastIndexOf(recordsStateKey('dump-cursor.json'));
    expect(cursorAt).toBeGreaterThan(-1);
    for (const state of STATES) {
      const metaAt = statesWrites.findIndex(
        (key) => key.startsWith(`stage-out/${OPENSTATES}/${state}/`) && key.endsWith('/_meta.json'),
      );
      expect(metaAt).toBeGreaterThan(-1);
      expect(metaAt).toBeLessThan(cursorAt);
    }
  });

  it('a second run is not modified', async () => {
    const before = home.writes.length;
    const again = await runStates(home.bucket, excerpts, { runId: 'records-openstates-int-2' });
    expect(again.result.exitCode).toBe(0);
    const written = home.writes.slice(before);
    expect(written.filter((key) => key.startsWith(`stage-out/${OPENSTATES}/`))).toEqual([]);
    expect(written.filter((key) => key.startsWith('pipeline-state/records/'))).toEqual([]);
    expect(
      again.lines.filter((line) => line.parsed.event === 'records.openstates_not_modified'),
    ).toHaveLength(2);
  });

  it('housekeeping keeps the run texts', async () => {
    const { log } = captureLogger();
    const keep = await recordsKeepSet({ bucket: home.bucket, log });
    let mapRows = 0;
    for (const body of [
      'us-house',
      'us-senate',
      'nc-house',
      'nc-senate',
      'tx-house',
      'tx-senate',
    ]) {
      for (const row of await versionMap(home.bucket, body)) {
        mapRows += 1;
        for (const sha of [row.text_sha256, ...row.division_text_sha256, row.full_text_sha256]) {
          if (sha !== null) expect(keep.textKeys.has(bucketKeys.textCache(sha))).toBe(true);
        }
        if (row.raw_sha256 !== null) expect(keep.rawHashes.has(row.raw_sha256)).toBe(true);
      }
    }
    expect(mapRows).toBeGreaterThan(0);
    // The runs stored a text for every kept text key, so the keep set names real objects.
    expect(keep.textKeys.size).toBeGreaterThan(0);
    for (const key of keep.textKeys) expect(await home.bucket.head(key)).not.toBeNull();
  });

  it('restore path', async () => {
    const fetched = new Map<string, unknown[]>();
    const FILE_SCHEMAS = [
      ['roll_calls', RecordsRollCallRowSchema],
      ['member_votes', RecordsMemberVoteRowSchema],
      ['members', RecordsMemberServiceRowSchema],
      ['measures', RecordsMeasureRowSchema],
      ['measure_versions', RecordsVersionRowSchema],
      ['measure_sponsors', RecordsSponsorRowSchema],
      ['selection', SelectionRowSchema],
    ] as const;
    for (const state of STATES) {
      for (const [file, schema] of FILE_SCHEMAS) {
        fetched.set(
          `${state}/${file}`,
          await rows(statesRun.ctx, OPENSTATES, state, file, schema as z.ZodType),
        );
      }
    }
    const dir = mkdtempSync(join(tmpdir(), 'records-restore-'));
    await writeRestoredTables(excerpts, dir);
    const restored = await runStates(home.bucket, excerpts, {
      runId: 'records-openstates-int-3',
      restore: { dir, month: '2026-11' },
    });
    expect(restored.result.exitCode).toBe(0);
    expect(restored.transport.pages()).toEqual([]);
    for (const state of STATES) {
      for (const [file, schema] of FILE_SCHEMAS) {
        expect(await rows(restored.ctx, OPENSTATES, state, file, schema as z.ZodType)).toEqual(
          fetched.get(`${state}/${file}`),
        );
      }
      expect(await readPreviousReport(restored.ctx, OPENSTATES, state)).toMatchObject({
        transport: 'restore',
      });
    }
    const cursor = await home.bucket.getJson(recordsStateKey('dump-cursor.json'), DumpCursorSchema);
    expect(cursor?.states['TX']).toMatchObject({ dump_month: '2026-11', last_modified: 'restore' });
  });

  it('state version rows carry their notes', async () => {
    const target = (await getTestBucket('target')).bucket;
    const run = await runStates(target, datedHb8(excerpts), { runId: 'records-openstates-int-4' });
    expect(run.result.exitCode).toBe(0);
    const versions = await rows(
      run.ctx,
      OPENSTATES,
      'TX',
      'measure_versions',
      RecordsVersionRowSchema,
    );
    const hb8 = versions.find((v) => v.measure_key === `openstates:${TX_HB8}`);
    expect(hb8?.dated_versions).toEqual([
      { date: '2025-08-15', note: 'Introduced' },
      { date: '2025-08-25', note: 'House Committee Report' },
      { date: '2025-08-29', note: 'Engrossed' },
      { date: '2025-09-10', note: 'Enrolled' },
    ]);
    // The only version after the vote of 2025-09-03 is the enrolled text, the text it passed.
    const tie = (await versionMap(target, 'tx-house')).find(
      (row) => row.roll_call_key === TX_HB8_VOTE,
    );
    expect(tie?.version_key).not.toBeNull();
    expect(tie?.version_key).toBe(hb8?.source_key);
    expect(tie?.reason).not.toBe('text_changed');
  });
});
