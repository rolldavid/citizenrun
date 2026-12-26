import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { NdjsonGzWriter, readNdjsonGz } from '../../lib/ndjson.ts';
import type { StageOutput } from '../../lib/runner.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { LOBBYING_EDITIONS_KEY, storedEditions } from './editions.ts';
import { StateLobbyingRowSchema } from './rows.ts';
import {
  STATE_LOBBYING_BLOCKING_CHECKS,
  STATE_LOBBYING_CONFLICTS_FILE,
  STATE_LOBBYING_REPORT_FILE,
  STATE_LOBBYING_ROWS_FILE,
  STATE_LOBBYING_STAGE,
  StateLobbyingReportSchema,
  makeStateLobbyingStage,
} from './run.ts';
import type { StateLobbyingDeps } from './run.ts';
import {
  employerYear,
  fixturePeople,
  fixtureReview,
  officialRecord,
  scriptedAdapter,
  streamFetcher,
} from './testing.ts';
import type { ScriptedAdapterInput } from './testing.ts';

// The runner does not list this stage yet; until it does, this file
// commits the stage's output with the runner's order (parts, then final names, then `_meta.json`).
const PREFIX = `stage-out/${STATE_LOBBYING_STAGE}/ZZ/`;
const META_KEY = `${PREFIX}_meta.json`;
const MetaSchema = z.strictObject({
  stage: z.literal(STATE_LOBBYING_STAGE),
  state: z.literal('ZZ'),
  run_id: z.string(),
  files: z.array(z.strictObject({ name: z.string(), rows: z.number(), sha256: z.string() })),
  checks: z.array(
    z.strictObject({ name: z.string(), passed: z.boolean(), detail: z.string().optional() }),
  ),
  datasets: z.record(z.string(), z.unknown()),
});

const NOW = new Date('2026-12-13T12:00:00.000Z');

beforeEach(async () => {
  await resetStorage();
});

/** Records the order of every write to the bucket. */
function recordingBucket(bucket: DataBucket, writes: string[]): DataBucket {
  return new Proxy(bucket, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      const fn = value as (...args: unknown[]) => unknown;
      if (prop === 'putBytes' || prop === 'putStream' || prop === 'putJson') {
        return (key: string, ...rest: unknown[]) => {
          writes.push(key);
          return fn.call(target, key, ...rest);
        };
      }
      return fn.bind(target);
    },
  });
}

async function commitState(
  bucket: DataBucket,
  runId: string,
  input: ScriptedAdapterInput,
): Promise<{ committed: boolean; writes: string[]; failed: string[] }> {
  const writes: string[] = [];
  const recorded = recordingBucket(bucket, writes);
  const { entry } = scriptedAdapter(input);
  const deps: StateLobbyingDeps = {
    adapters: [entry],
    review: () => fixtureReview(),
    people: () => Promise.resolve(fixturePeople()),
  };
  const ctx = fixtureContext({
    bucket: recorded,
    fetcher: streamFetcher(() => undefined),
    now: NOW,
  });
  const stage = makeStateLobbyingStage(deps);
  const parts: { name: string; key: string; type: string }[] = [];
  const out: StageOutput = {
    async writeRows(name, rows) {
      const key = `stage-part/${STATE_LOBBYING_STAGE}/ZZ/${runId}/${name}.ndjson.gz`;
      const writer = new NdjsonGzWriter();
      const upload = recorded.putStream(key, writer.readable, 'application/gzip');
      const fill = async () => {
        for await (const row of rows as AsyncIterable<Readonly<Record<string, unknown>>>) {
          writer.write(row);
          if (writer.needsDrain) await writer.drained();
        }
        return writer.end();
      };
      const [result] = await Promise.all([fill(), upload]);
      parts.push({ name: `${name}.ndjson.gz`, key, type: 'application/gzip' });
      return { name, rows: result.rows, sha256: result.sha256 };
    },
    async writeJson(name, value, schema) {
      schema.parse(value);
      const key = `stage-part/${STATE_LOBBYING_STAGE}/ZZ/${runId}/${name}`;
      const bytes = Buffer.from(JSON.stringify(value));
      await recorded.putBytes(key, bytes, 'application/json');
      parts.push({ name, key, type: 'application/json' });
      return { name, rows: 1, sha256: createHash('sha256').update(bytes).digest('hex') };
    },
  };
  const result = await stage.run(ctx, 'ZZ', { dryRun: false, out });
  const failed = result.checks
    .filter((check) => !check.passed)
    .filter((check) =>
      STATE_LOBBYING_BLOCKING_CHECKS.some(
        (b) => check.name === b || check.name.startsWith(`${b}:`),
      ),
    )
    .map((check) => check.name);
  if (failed.length > 0 || result.skipped === true) {
    await recorded.delete(parts.map((part) => part.key));
    return { committed: false, writes, failed };
  }
  const files: { name: string; rows: number; sha256: string }[] = [];
  for (const part of parts) {
    const body = await recorded.getStream(part.key);
    if (body === null) throw new Error(`the part ${part.name} is missing`);
    const put = await recorded.putStream(`${PREFIX}${part.name}`, body.body, part.type);
    files.push({ name: part.name, rows: 0, sha256: put.sha256 });
  }
  await recorded.delete(parts.map((part) => part.key));
  await recorded.putJson(
    META_KEY,
    {
      stage: STATE_LOBBYING_STAGE,
      state: 'ZZ',
      run_id: runId,
      files,
      checks: [...result.checks],
      datasets: { ...result.datasets },
    },
    MetaSchema,
  );
  await stage.afterCommit?.(ctx, 'ZZ');
  return { committed: true, writes, failed };
}

async function readRows(bucket: DataBucket) {
  const object = await bucket.getStream(`${PREFIX}${STATE_LOBBYING_ROWS_FILE}.ndjson.gz`);
  if (object === null) return null;
  const rows = [];
  for await (const row of readNdjsonGz(object.body, StateLobbyingRowSchema)) rows.push(row);
  return rows;
}

const GOOD: ScriptedAdapterInput = {
  employerYears: [employerYear({ employerId: '11' }), employerYear({ employerId: '12' })],
  crossChecks: [{ employerId: '11', year: 2025, totalCents: 105_000 }],
  officials: [officialRecord({ recordId: '501' })],
};

describe('state lobbying run on the object store', () => {
  it('the run writes rows, report and _meta last for a fixture state with a fixture review file', async () => {
    const { bucket } = await getTestBucket('data');
    const first = await commitState(bucket, 'zz-run-1', GOOD);
    expect(first.committed).toBe(true);
    const rows = await readRows(bucket);
    expect(rows?.map((row) => [row.kind, row.source_key])).toEqual([
      ['employer_year', 'lobby:ZZ:zz-lobby-employers:11-2025'],
      ['employer_year', 'lobby:ZZ:zz-lobby-employers:12-2025'],
      ['official_employment', 'lobby:ZZ:zz-lobby-officials:501'],
    ]);
    const report = await bucket.getJson(
      `${PREFIX}${STATE_LOBBYING_REPORT_FILE}`,
      StateLobbyingReportSchema,
    );
    expect(report?.rows).toEqual({ employer_year: 2, official_employment: 1, official_benefit: 0 });
    // The fixture state has no list of official hosts: every row is stored and none can be sent.
    expect(report?.rows_not_sendable).toBe(3);
    expect(await bucket.head(`${PREFIX}${STATE_LOBBYING_CONFLICTS_FILE}`)).not.toBeNull();
    const finals = first.writes.filter((key) => key.startsWith(PREFIX));
    expect(finals.at(-1)).toBe(META_KEY);
    // The editions are stored only after _meta.json.
    expect(first.writes.at(-1)).toBe(LOBBYING_EDITIONS_KEY);
    expect(first.writes.indexOf(META_KEY)).toBeLessThan(first.writes.length - 1);
    expect(
      await storedEditions(
        fixtureContext({ bucket, fetcher: streamFetcher(() => undefined), now: NOW }),
        'ZZ',
      ),
    ).toEqual({
      'zz-lobby-employers': 'zz-employers-edition-1',
      'zz-lobby-officials': 'zz-officials-edition-1',
    });
    const leftover = [];
    for await (const object of bucket.list('stage-part/')) leftover.push(object.key);
    expect(leftover).toEqual([]);
  });

  it("a failed dataset keeps the state's last good output", async () => {
    const { bucket } = await getTestBucket('data');
    await commitState(bucket, 'zz-run-1', GOOD);
    const meta = await bucket.getBytes(META_KEY);
    const before = await readRows(bucket);
    const second = await commitState(bucket, 'zz-run-2', {
      employerYears: [employerYear({ employerId: '11', compensationCents: 1 })],
      failOn: 'officialRecords',
    });
    expect(second.committed).toBe(false);
    expect(second.failed).toEqual(['dataset:zz-lobby-officials']);
    expect(second.writes.filter((key) => key.startsWith(PREFIX))).toEqual([]);
    expect(await readRows(bucket)).toEqual(before);
    expect(await bucket.getBytes(META_KEY)).toEqual(meta);
  });
});
