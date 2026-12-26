// The correction loop end to end against the local store (PIPE-field-report-loop): a fixture ZZ
// full bundle built by the writer, the worker's export of three reports, the real fetcher over a
// fake transport, the AI runner's submit and collect with FakeAi, the writer again, and the loop's
// three runs. Every host, slug, report id and value here is a fixture.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  BFieldReportResolutionSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BundlePointerSchema,
} from '@citizenrun/shared';
import type { BJurisdiction, BOffice, Logger } from '@citizenrun/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  writeZzStageOutputs,
  zzBundleDeps,
  zzContext,
  zzTemplatesDir,
} from '../bundle/testing/zz-outputs.ts';
import { runBundle } from '../bundle/writer.ts';
import type { BundleDeps } from '../bundle/writer.ts';
import { writePageIndex } from '../crawlers/page-index.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { PipelineFetcher } from '../lib/fetch/fetcher.ts';
import { TestClock, makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import type { FakeTransport } from '../lib/fetch/test-fakes.ts';
import type { RunContext } from '../lib/runner.ts';
import { fixtureContext, quietLog } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { runCollect } from './collect.ts';
import {
  FIELD_REPORT_STATE_KEY,
  FieldReportsFromError,
  readFieldReportState,
  runFieldReports,
} from './field-reports.ts';
import type { FieldReportRecord } from './field-reports.ts';
import { readFindings } from './findings-file.ts';
import { customIdFor } from './prompts.ts';
import { readQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import { runSubmit } from './submit.ts';

const MINUTE = 60_000;
/**
 * A Saturday, so no rule tied to the weekday defers the fetch. It lies before the store's own
 * clock, so the findings file collect writes is newer than the loop's pending request.
 */
const SETUP_AT = new Date('2026-11-28T15:00:00.000Z');
/** Each step's clock, a minute after the one before. */
const at = (step: number): Date => new Date(SETUP_AT.getTime() + step * MINUTE);

const EXPORT_DATE = '2026-11-27';
const REPORTED_AT = '2026-11-27T12:00:00.000Z';
const R1 = '00000000-0000-4000-8000-0000000000a1';
const R2 = '00000000-0000-4000-8000-0000000000a2';
const R3 = '00000000-0000-4000-8000-0000000000a3';
/** Reports of another environment, read from a pulled folder. */
const R4 = '00000000-0000-4000-8000-0000000000a4';
const R5 = '00000000-0000-4000-8000-0000000000a5';
const R6 = '00000000-0000-4000-8000-0000000000a6';

/** The official page R1 names: a `.gov` host, admitted by the host rule. */
const GOV_HOST = 'clerk.fixture.example.gov';
const GOV_URL = `https://${GOV_HOST}/filing-fees`;
/** R2's link: a host no rule admits. */
const OTHER_URL = 'https://www.example.com/fees';
/** A host of the ZZ crawl's page index. */
const INDEXED_HOST = 'records.fixture-archive.example';

const FEE_QUOTE = 'The filing fee for this office is $75.';
const FEE_CENTS = 7500;
/** The fixture page served at GOV_URL. */
const GOV_PAGE = [
  '<!doctype html>',
  '<html lang="en"><head><meta charset="utf-8"><title>Fixture County Clerk: Filing</title></head>',
  '<body><main>',
  '<h1>Filing for office in Fixture County</h1>',
  '<p>Candidates file with the Fixture County Clerk during the filing period.</p>',
  `<p>${FEE_QUOTE}</p>`,
  '<p>Bring a completed declaration of candidacy.</p>',
  '</main></body></html>',
].join('\n');

type World = {
  readonly bucket: DataBucket;
  readonly deps: BundleDeps;
  readonly office: BOffice;
  readonly fetcher: PipelineFetcher;
  readonly transport: FakeTransport;
  readonly clock: TestClock;
  readonly ai: FakeAi;
  readonly logs: { raw: string }[];
};

let world: World;

function decode(bytes: Uint8Array): string {
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  return (isGzip ? gunzipSync(bytes) : Buffer.from(bytes)).toString('utf8');
}

async function bundleRows<T>(
  bucket: DataBucket,
  version: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const bytes = await bucket.getBytes(bucketKeys.bundleFile(version, `${name}.ndjson.gz`));
  expect(bytes).not.toBeNull();
  return decode(bytes ?? new Uint8Array())
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => schema.parse(JSON.parse(line)));
}

async function newestVersion(bucket: DataBucket): Promise<string> {
  const pointer = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
  expect(pointer).not.toBeNull();
  return pointer?.version ?? '';
}

/** A run's context at `now`; each run has its own id, as each command run does. */
function context(now: Date, log: Logger = quietLog()): RunContext {
  const runId = `field-reports-int-${String(now.getTime())}`;
  return fixtureContext({ bucket: world.bucket, fetcher: world.fetcher, now, runId, log });
}

/** The loop's run at `now`, its log kept for the scan of step 6. */
async function loop(now: Date, fromDir: string | null = null) {
  const { log, lines } = captureLogger();
  const result = await runFieldReports(context(now, log), { dryRun: false, fromDir });
  world.logs.push(...lines);
  return result;
}

async function recordOf(id: string): Promise<FieldReportRecord> {
  const state = await readFieldReportState(world.bucket);
  const record = state?.reports[id];
  expect(record).toBeDefined();
  return record as FieldReportRecord;
}

async function onlyEntry(): Promise<QueueEntry> {
  const queue = await readQueue(world.bucket);
  expect(queue).toHaveLength(1);
  return queue[0] as QueueEntry;
}

/** Every key of every JSON value in `value`, at any depth. */
function keysOf(value: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) keysOf(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      into.add(key);
      keysOf(item, into);
    }
  }
  return into;
}

/** The keys of an object's JSON body or NDJSON lines; none for a body that is not JSON. */
function jsonKeys(text: string): Set<string> {
  const keys = new Set<string>();
  for (const part of [text, ...text.split('\n')]) {
    if (part.trim() === '') continue;
    try {
      keysOf(JSON.parse(part), keys);
    } catch {
      // Not JSON: a page body or a text unit, which carries no keys.
    }
  }
  return keys;
}

beforeAll(async () => {
  await resetStorage();
  const { bucket } = await getTestBucket('data');
  // The deployed loader reads the revision that carries the resolutions file.
  await bucket.putBytes(
    bucketKeys.loaderInfo(),
    Buffer.from(
      JSON.stringify({ schema_version: 1, schema_revision: 5, updated_at: SETUP_AT.toISOString() }),
    ),
    'application/json',
  );
  await writeZzStageOutputs(bucket);
  const deps = zzBundleDeps(await zzTemplatesDir(), { writerRevision: 5 });
  const built = await runBundle(
    await zzContext(bucket, SETUP_AT),
    { kind: 'full', dryRun: false, states: [] },
    deps,
  );
  expect(built.status).toBe('published');
  const version = await newestVersion(bucket);
  // An office of ZZ whose filing fee the bundle does not know yet, so the report's value fills it.
  const jurisdictions = new Map(
    (await bundleRows(bucket, version, 'jurisdictions', BJurisdictionSchema)).map(
      (row): [string, BJurisdiction] => [row.source_key, row],
    ),
  );
  const office = (await bundleRows(bucket, version, 'offices', BOfficeSchema)).find(
    (row) =>
      !row.placeholder &&
      row.filing_fee_cents === null &&
      jurisdictions.get(row.jurisdiction_key)?.state === 'ZZ',
  );
  expect(office).toBeDefined();
  await writePageIndex(bucket, 'ZZ', [
    {
      url: `https://${INDEXED_HOST}/a`,
      host: INDEXED_HOST,
      jurisdiction_key: office?.jurisdiction_key ?? '',
      kind: 'html',
      status: 200,
      etag: null,
      last_modified: null,
      raw_sha256: null,
      text_sha256: null,
      fetched_at: null,
      checked_at: null,
      selected: true,
      reason: 'fixture',
    },
  ]);
  const slug = office?.slug ?? '';
  const rows = [
    { report_id: R1, office_slug: slug, field: 'filing_fee_cents', source_url: GOV_URL },
    { report_id: R2, office_slug: slug, field: 'filing_fee_cents', source_url: OTHER_URL },
    { report_id: R3, office_slug: slug, field: 'filing_fee_cents', source_url: null },
  ].map((row) => JSON.stringify({ ...row, created_at: REPORTED_AT }));
  await bucket.putBytes(
    bucketKeys.fieldReports(EXPORT_DATE, 'fixture-export-1'),
    new Uint8Array(gzipSync(`${rows.join('\n')}\n`)),
    'application/gzip',
  );
  // The real fetcher over a fake transport: a 404 robots file and the page, nothing else.
  const clock = new TestClock(at(1).getTime());
  const made = await makeFetcher({
    clock,
    bucket,
    handler: (_req, url) => {
      if (url.pathname === '/robots.txt') return { status: 404, body: 'not found' };
      if (url.href === GOV_URL) {
        return {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: GOV_PAGE,
        };
      }
      return { status: 404, body: 'not found' };
    },
  });
  world = {
    bucket,
    deps,
    office: office as BOffice,
    fetcher: made.fetcher,
    transport: made.transport,
    clock,
    ai: new FakeAi({ now: () => new Date(clock.now()) }),
    logs: [],
  };
}, 300_000);

afterAll(async () => {
  await removeStateDirs();
  await Promise.all(pullDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const pullDirs: string[] = [];

/** A folder `field-reports pull` could have written: one export of the rows, and its pull.json. */
async function pulledFolder(
  exportId: string,
  reports: readonly { id: string; url: string | null }[],
  opts: { pullFile: boolean } = { pullFile: true },
): Promise<{ dir: string; key: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'field-reports-from-'));
  pullDirs.push(dir);
  const key = bucketKeys.fieldReports(EXPORT_DATE, exportId);
  const rows = reports.map(({ id, url }) =>
    JSON.stringify({
      report_id: id,
      office_slug: world.office.slug,
      field: 'filing_fee_cents',
      source_url: url,
      created_at: REPORTED_AT,
    }),
  );
  await mkdir(dirname(join(dir, key)), { recursive: true });
  await writeFile(join(dir, key), gzipSync(`${rows.join('\n')}\n`));
  if (opts.pullFile) {
    await writeFile(
      join(dir, 'pull.json'),
      JSON.stringify({
        format: 'citizenrun-field-reports-pull',
        since: EXPORT_DATE,
        exports: 1,
        rows: rows.length,
        invalidRows: 0,
      }),
    );
  }
  return { dir, key };
}

// Each step and each group goes on from the one before it, so the order is never shuffled.
describe('the field-report correction loop', { shuffle: false }, () => {
  describe('end to end', { shuffle: false }, () => {
    it('step 1: triage, the host rule, the fetch and one pass A entry at the head of the queue', async () => {
      const result = await loop(at(1));
      expect(result.newReports).toBe(3);
      expect((await recordOf(R1)).status).toBe('queued');
      const r2 = await recordOf(R2);
      expect(r2.status).toBe('host_not_allowed');
      expect(r2.url).toBeNull();
      expect(r2.host).toBe('www.example.com');
      expect((await recordOf(R3)).status).toBe('no_link');
      // Only the admitted official host was requested: its robots file and the page.
      expect(world.transport.requests.length).toBeGreaterThan(0);
      expect(new Set(world.transport.requests.map((req) => req.host))).toEqual(new Set([GOV_HOST]));
      expect(world.transport.pages(GOV_HOST).map((req) => req.url)).toEqual([GOV_URL]);
      const entry = await onlyEntry();
      expect(entry.pass).toBe('A');
      expect(entry.urgency_days).toBe(0);
      expect(entry.refs.map((ref) => [ref.ref, ref.kind, ref.key])).toEqual([
        ['o1', 'office', world.office.slug],
      ]);
      expect(entry.fields).toEqual(['filing_fee']);
    });

    it('step 2: ai-submit and ai-collect send one request with no tools and write the findings', async () => {
      const entry = await onlyEntry();
      world.ai.script(customIdFor(entry), {
        kind: 'findings',
        findings: [{ field: 'o1.filing_fee', value: '75', quote: FEE_QUOTE }],
      });
      world.clock.set(at(2).getTime());
      const submitted = await runSubmit(context(at(2)), {
        ai: world.ai,
        budgetUsd: 42,
        purpose: 'extract',
      });
      expect(submitted.exitCode).toBe(0);
      expect(submitted.batches).toHaveLength(1);
      world.ai.endAllBatches();
      world.clock.set(at(3).getTime());
      const collected = await runCollect(context(at(3)), {
        ai: world.ai,
        budgetUsd: 42,
        rebuildStates: () => Promise.resolve(),
      });
      expect(collected.exitCode).toBe(0);
      expect(collected.items).toBe(1);
      // The one request for the text: no tools, one office ref and only o1.filing_fee (D-286 rule 7).
      const sent = world.ai.requests.filter(
        (r) => r.via === 'batch' && r.key === customIdFor(entry),
      );
      expect(sent).toHaveLength(1);
      const params = sent[0]?.params as Record<string, unknown>;
      expect(params).not.toHaveProperty('tools');
      const user = (sent[0]?.request.content ?? [])
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('\n');
      const offices = /<offices>\n([\s\S]*?)\n<\/offices>/.exec(user)?.[1]?.split('\n') ?? [];
      expect(offices.map((line) => line.split(':')[0])).toEqual(['o1']);
      expect(user).not.toContain('<contests>');
      const fields = /<fields>\n([\s\S]*?)\n<\/fields>/.exec(user)?.[1]?.split('\n') ?? [];
      expect(fields.map((line) => line.split(':')[0])).toEqual(['o1.filing_fee']);
      const findings = await readFindings(world.bucket, entry.text_sha256, 'A');
      expect(findings).not.toBeNull();
      expect(await world.bucket.head(bucketKeys.findings(entry.text_sha256, 'A'))).not.toBeNull();
    });

    it('step 3: the loop turns the grounded finding into field_report evidence', async () => {
      await loop(at(4));
      const record = await recordOf(R1);
      expect(record.status).toBe('supported');
      expect(record.evidence).toHaveLength(1);
      expect(record.evidence[0]).toMatchObject({
        table: 'offices',
        key: world.office.slug,
        column: 'filing_fee_cents',
        kind: 'field_report',
        value: FEE_CENTS,
        source_url: GOV_URL,
        quote: FEE_QUOTE,
      });
    });

    it('step 4: the writer merges the evidence and lists R1 in field_report_resolutions', async () => {
      const built = await runBundle(
        context(at(5)),
        { kind: 'full', dryRun: false, states: [] },
        world.deps,
      );
      expect(built.status).toBe('published');
      const version = await newestVersion(world.bucket);
      const resolutions = await bundleRows(
        world.bucket,
        version,
        'field_report_resolutions',
        BFieldReportResolutionSchema,
      );
      expect(resolutions).toEqual([
        {
          source_key: R1,
          report_id: R1,
          office_key: world.office.slug,
          field: 'filing_fee_cents',
        },
      ]);
      const office = (await bundleRows(world.bucket, version, 'offices', BOfficeSchema)).find(
        (row) => row.slug === world.office.slug,
      );
      expect(office?.filing_fee_cents).toBe(FEE_CENTS);
    });

    it('step 5: the loop settles R1 as resolved after the bundle built after its evidence', async () => {
      await loop(at(6));
      expect((await recordOf(R1)).status).toBe('resolved');
      expect((await recordOf(R2)).status).toBe('host_not_allowed');
      expect((await recordOf(R3)).status).toBe('no_link');
    });

    it('step 6: no object holds a user id or a message, and the loop logged no URL', async () => {
      const scanned: string[] = [];
      for await (const info of world.bucket.list('')) {
        const bytes = await world.bucket.getBytes(info.key);
        if (bytes === null) continue;
        scanned.push(info.key);
        const keys = jsonKeys(decode(bytes));
        expect(keys.has('user_id'), info.key).toBe(false);
        expect(keys.has('message'), info.key).toBe(false);
      }
      expect(scanned).toContain(FIELD_REPORT_STATE_KEY);
      expect(scanned).toContain(bucketKeys.fieldReports(EXPORT_DATE, 'fixture-export-1'));
      expect(world.logs.length).toBeGreaterThan(0);
      for (const line of world.logs) {
        expect(line.raw).not.toMatch(/https?:\/\//);
        expect(line.raw).not.toContain(GOV_HOST);
        expect(line.raw).not.toContain('www.example.com');
      }
    });
  });

  describe('the exports of a pulled folder', { shuffle: false }, () => {
    let pulled: { dir: string; key: string };

    it('reads pulled exports', async () => {
      pulled = await pulledFolder('pulled-export-1', [
        { id: R4, url: OTHER_URL },
        { id: R5, url: null },
      ]);
      const result = await loop(at(7), pulled.dir);
      expect(result).toMatchObject({ exportsRead: 1, invalidRows: 0, newReports: 2 });
      expect(await recordOf(R4)).toMatchObject({
        status: 'host_not_allowed',
        host: 'www.example.com',
        url: null,
        export_key: pulled.key,
      });
      expect(await recordOf(R5)).toMatchObject({ status: 'no_link', export_key: pulled.key });
      expect((await readFieldReportState(world.bucket))?.exports_read).toEqual([
        bucketKeys.fieldReports(EXPORT_DATE, 'fixture-export-1'),
        pulled.key,
      ]);
      // The pulled file is never copied into the home bucket.
      expect(await world.bucket.head(pulled.key)).toBeNull();
    });

    it('skips report ids already handled', async () => {
      const before = await recordOf(R1);
      const second = await pulledFolder('pulled-export-2', [
        { id: R1, url: OTHER_URL },
        { id: R6, url: null },
      ]);
      const result = await loop(at(8), second.dir);
      expect(result).toMatchObject({ exportsRead: 1, newReports: 1 });
      expect(await recordOf(R1)).toEqual(before);
      expect(await recordOf(R6)).toMatchObject({ status: 'no_link', export_key: second.key });
    });

    it('skips an export already read', async () => {
      const before = await readFieldReportState(world.bucket);
      const result = await loop(at(9), pulled.dir);
      expect(result).toMatchObject({ exportsRead: 0, invalidRows: 0, newReports: 0 });
      expect(await readFieldReportState(world.bucket)).toEqual(before);
    });

    it('refuses a folder without pull.json', async () => {
      const before = await readFieldReportState(world.bucket);
      const { dir } = await pulledFolder('pulled-export-3', [{ id: R6, url: null }], {
        pullFile: false,
      });
      await expect(loop(at(10), dir)).rejects.toBeInstanceOf(FieldReportsFromError);
      expect(await readFieldReportState(world.bucket)).toEqual(before);
    });
  });
});
