// `records-local --discover` against the test store: the scripted fetcher keeps the bodies it
// answers in a cache of its own, so the store holds only what the test put there, and a run that
// writes nothing to the bucket or to the repository's `data/` leaves both byte for byte as they were.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { writeParsedListing } from '../sources/census-gus.ts';
import { DISCOVERY_OPENER } from '../sources/legistar-discover.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { writeLocalDataTree } from './__fixtures__/local/zz-local.ts';
import {
  byPath,
  clientOf,
  discoverContext,
  fixtureActsPaths,
  json,
  legistarErrorAnswer,
  listingRow,
  seattlePaths,
  streamingFetcher,
} from './__fixtures__/local-discover/zz-local-discover.ts';
import type { Answer, StreamingFetcher } from './__fixtures__/local-discover/zz-local-discover.ts';
import {
  CLIENTS_FILE,
  DiscoverProgressSchema,
  DiscoveryReportSchema,
  PROBES_FILE,
  PROGRESS_FILE,
  REPORT_FILE,
  readDiscoverProbes,
  runLocalDiscoverWithResult,
} from './local-discover.ts';

const CASE_MS = 120_000;
/** A client of the fixture tree's `legistar-clients.yaml`, re-checked by every pass. */
const LISTED_CLIENT = 'a2gov';

/** The store, with every read of a fetcher cache key served from `cache` instead. */
function withCache(store: DataBucket, cache: DataBucket): DataBucket {
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === 'getBytes') {
        return (key: string) => (key.startsWith('cache/') ? cache : target).getBytes(key);
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

async function storeDigest(store: DataBucket): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for await (const info of store.list('')) {
    const bytes = await store.getBytes(info.key);
    out.set(
      info.key,
      createHash('sha256')
        .update(bytes ?? new Uint8Array())
        .digest('hex'),
    );
  }
  return out;
}

async function treeDigest(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (at: string, rel: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      const name = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) await walk(path, name);
      else
        out.set(
          name,
          createHash('sha256')
            .update(await readFile(path))
            .digest('hex'),
        );
    }
  };
  await walk(dir, '');
  return out;
}

let store: DataBucket;
let work: string;
let out: string;
let root: string;

beforeEach(async () => {
  await resetStorage();
  store = (await getTestBucket('data')).bucket;
  work = await mkdtemp(join(tmpdir(), 'zz-local-discover-'));
  out = join(work, 'out');
  root = join(work, 'repo');
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

/** A run context over the store; the fetcher answers by `script`, the opener `seattle` with 200. */
function harness(script: (url: URL) => Answer | undefined): {
  ctx: ReturnType<typeof discoverContext>;
  fetcher: StreamingFetcher;
} {
  const cache = createMemoryBucket();
  const fetcher = streamingFetcher(cache, (url) => script(url));
  return { ctx: discoverContext(withCache(store, cache), fetcher), fetcher };
}

const SEATTLE_UNIT = listingRow({
  pid6: '999001',
  unit_name: 'SEATTLE CITY',
  state: 'WA',
  web_address: 'https://www.seattle.gov/',
  population: 755_078,
});
const SMALL_UNIT = listingRow({ pid6: '900009', unit_name: 'SMALL FIXTURE CITY', population: 900 });

describe('records-local --discover', () => {
  it(
    'resumes within the budget',
    async () => {
      await mkdir(join(root, 'data', 'records'), { recursive: true });
      const names = Array.from({ length: 12 }, (_, i) => `fixture-name-${String(i + 1)}`);
      const namesFile = join(work, 'names.txt');
      await writeFile(namesFile, `${names.join('\n')}\n`);
      const notClient = await legistarErrorAnswer('not_client');
      const { ctx, fetcher } = harness((url) =>
        clientOf(url) === DISCOVERY_OPENER ? json([]) : notClient,
      );
      await writeParsedListing(ctx, [SMALL_UNIT]);
      // A budget of 6: the opener and five probes a run.
      const opts = { out, namesFile, repoRoot: root, requestBudget: 6 };
      const nexts: number[] = [];
      for (let run = 0; run < 3; run += 1) {
        const result = await runLocalDiscoverWithResult(ctx, opts);
        expect(result.exitCode).toBe(0);
        const progress = DiscoverProgressSchema.parse(
          JSON.parse(await readFile(join(out, PROGRESS_FILE), 'utf8')),
        );
        nexts.push(progress.next);
        if (run < 2) {
          expect(result.stopped).toBe('budget');
          expect(progress.done).toBe(false);
        } else {
          expect(result.stopped).toBe('done');
          expect(progress.done).toBe(true);
        }
      }
      expect(nexts).toEqual([5, 10, 12]);
      const probed = fetcher.requests.map((r) => clientOf(new URL(r.url)));
      expect(probed.filter((name) => name !== DISCOVERY_OPENER)).toEqual(names);
      expect(probed.filter((name) => name === DISCOVERY_OPENER)).toHaveLength(3);
      expect((await readDiscoverProbes(out)).map((p) => [p.name, p.answer])).toEqual(
        names.map((name) => [name, 'not_client']),
      );
      // A finished folder is reported and left as it is.
      const before = await treeDigest(out);
      const again = await runLocalDiscoverWithResult(ctx, opts);
      expect(again).toMatchObject({ exitCode: 0, stopped: 'finished_before', next: 12 });
      expect(await treeDigest(out)).toEqual(before);
      expect(fetcher.requests).toHaveLength(15);
    },
    CASE_MS,
  );

  it(
    'classifies clients',
    async () => {
      writeLocalDataTree(root);
      const namesFile = join(work, 'names.txt');
      await writeFile(namesFile, 'fixtureclient\nfixture-acts\n');
      const replies = new Map([...(await seattlePaths()), ...(await fixtureActsPaths())]);
      const notClient = await legistarErrorAnswer('not_client');
      const { ctx } = harness(byPath(replies, notClient));
      await writeParsedListing(ctx, [SEATTLE_UNIT, SMALL_UNIT]);
      const result = await runLocalDiscoverWithResult(ctx, { out, namesFile, repoRoot: root });
      expect(result).toMatchObject({ exitCode: 0, stopped: 'done', next: 9, total: 9 });
      const report = DiscoveryReportSchema.parse(
        JSON.parse(await readFile(join(out, REPORT_FILE), 'utf8')),
      );
      expect(report.universe).toBe(1);
      expect(report.names).toBe(9);
      expect(report.answers).toEqual({
        ok: 2,
        not_client: 7,
        token_required: 0,
        events_not_public: 0,
        error: 0,
      });
      expect(report.statuses).toMatchObject({ member_votes: 1, actions_only: 1 });
      expect(report.clients).toEqual([
        {
          client: 'seattle',
          pid6: '999001',
          state: 'WA',
          main_body_id: '138',
          main_body_name: 'City Council',
          events_365: 1,
          last_event_on: '2025-12-02',
          status: 'member_votes',
        },
        {
          client: 'fixture-acts',
          pid6: null,
          state: null,
          main_body_id: '1',
          main_body_name: 'Fixture City Council',
          events_365: 2,
          last_event_on: '2025-12-09',
          status: 'actions_only',
        },
      ]);
      const probes = await readDiscoverProbes(out);
      expect(probes.find((p) => p.name === 'fixtureclient')?.answer).toBe('not_client');
      // The listed clients are re-checked, with the PID6 of their jurisdiction.
      expect(probes.find((p) => p.name === LISTED_CLIENT)).toMatchObject({ pid6: '999002' });
    },
    CASE_MS,
  );

  it(
    'writes only to the out folder',
    async () => {
      writeLocalDataTree(root);
      const replies = new Map([...(await seattlePaths()), ...(await fixtureActsPaths())]);
      const { ctx } = harness(byPath(replies, await legistarErrorAnswer('not_client')));
      await writeParsedListing(ctx, [SEATTLE_UNIT, SMALL_UNIT]);
      const storeBefore = await storeDigest(store);
      const dataBefore = await treeDigest(join(root, 'data'));
      const result = await runLocalDiscoverWithResult(ctx, {
        out,
        namesFile: null,
        repoRoot: root,
      });
      expect(result.stopped).toBe('done');
      expect(await storeDigest(store)).toEqual(storeBefore);
      expect([...storeBefore.keys()]).toEqual(['datasets/census-gus/2026/parsed.ndjson.gz']);
      expect(await treeDigest(join(root, 'data'))).toEqual(dataBefore);
      expect((await readdir(out)).sort()).toEqual(
        [CLIENTS_FILE, REPORT_FILE, PROBES_FILE, PROGRESS_FILE].sort(),
      );
    },
    CASE_MS,
  );

  it(
    'a missing census listing stops with census_gus_missing',
    async () => {
      writeLocalDataTree(root);
      const { ctx, fetcher } = harness(() => json([]));
      const result = await runLocalDiscoverWithResult(ctx, {
        out,
        namesFile: null,
        repoRoot: root,
      });
      expect(result).toMatchObject({ exitCode: 1, stopped: 'census_gus_missing' });
      expect(existsSync(join(out, PROGRESS_FILE))).toBe(false);
      expect(fetcher.requests).toEqual([]);
    },
    CASE_MS,
  );
});
