// Stage `s13-records-local` against the test store, with the scripted fetcher serving the made-up
// fixture-city meeting: the order of its writes, the snapshot a second run reads, aliases added
// later, and `records-local --plan`.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultCliDeps, main } from '../cli.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { fromReplies, localFiles } from './__fixtures__/local/zz-local.ts';
import {
  addAliases,
  fixtureCityReplies,
  person,
  publishLocalPeople,
  readyState,
  seedClients,
  stageHarness,
  stageRoot,
} from './__fixtures__/local/zz-local-stage.ts';
import {
  LOCAL_STAGE,
  localSelectionKey,
  localVersionMapKey,
  readLocalOutput,
  runRecordsLocal,
} from './local.ts';
import { LEGISTAR_CLIENTS_STATE_KEY, readClientsState } from './local-state.ts';
import { writeParsedListing } from '../sources/census-gus.ts';
import { backfillOwed, fixtureTowns } from './__fixtures__/local-daily/zz-daily-discovery.ts';
import {
  DISCOVERY_PROGRESS_KEY,
  MonthlyProbesSchema,
  MonthlyProgressSchema,
  discoveryProbesKey,
} from './local-discover.ts';

const CITY = 'legistar:fixture-city';
const CASE_MS = 120_000;

/** The bucket with every written key kept, in order; `failOn` makes a write to that key throw. */
function recording(
  bucket: DataBucket,
  failOn: string | null = null,
): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  const wrapped = new Proxy(bucket, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (
        (prop === 'putBytes' || prop === 'putJson' || prop === 'putStream') &&
        typeof value === 'function'
      ) {
        return (...args: unknown[]) => {
          if (typeof args[0] === 'string') {
            if (args[0] === failOn) {
              return Promise.reject(new Error('a fixture write failure'));
            }
            writes.push(args[0]);
          }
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

let store: DataBucket;

beforeEach(async () => {
  await resetStorage();
  store = (await getTestBucket('data')).bucket;
  await publishLocalPeople(store);
});

describe('s13-records-local in the test store', () => {
  it(
    'writes the output, then the version maps, then the client state',
    async () => {
      const { files } = stageRoot();
      const seed = stageHarness(store, () => undefined);
      await seedClients(seed.ctx, { 'fixture-city': readyState('1') });
      const { bucket, writes } = recording(store);
      const h = stageHarness(bucket, fromReplies(fixtureCityReplies()));
      const result = await runRecordsLocal(h.ctx, { states: ['ZZ'], files: files() });
      expect(result.checks).toEqual([{ name: 'local_output:ZZ', passed: true, detail: 'done' }]);
      const meta = writes.indexOf(bucketKeys.stageMeta(LOCAL_STAGE, 'ZZ'));
      const versionMap = writes.indexOf(localVersionMapKey(CITY));
      const selection = writes.indexOf(localSelectionKey(CITY));
      const clients = writes.indexOf(LEGISTAR_CLIENTS_STATE_KEY);
      expect(meta).toBeGreaterThan(-1);
      expect(versionMap).toBeGreaterThan(meta);
      expect(selection).toBeGreaterThan(meta);
      expect(clients).toBeGreaterThan(Math.max(versionMap, selection));
      expect(clients).toBe(writes.length - 1);
      // Every tag document is in the text cache before the output's _meta.json.
      const out = await readLocalOutput(h.ctx, 'ZZ');
      const tagged = (out?.versions ?? []).filter((row) => row.text_sha256 !== null);
      expect(tagged.length).toBeGreaterThan(0);
      for (const row of tagged) {
        const at = writes.indexOf(bucketKeys.textCache(row.text_sha256 ?? ''));
        expect(at).toBeGreaterThan(-1);
        expect(at).toBeLessThan(meta);
      }
      // Under pipeline-state/records/ only the client state and the body's two objects are new.
      expect(
        [...new Set(writes.filter((key) => key.startsWith('pipeline-state/records/')))].sort(),
      ).toEqual(
        [LEGISTAR_CLIENTS_STATE_KEY, localSelectionKey(CITY), localVersionMapKey(CITY)].sort(),
      );
      expect((await readClientsState(h.ctx)).clients['fixture-city']?.processed_on).toBe(
        '2025-12-20',
      );

      // A run that throws after the output leaves the previous state object.
      const previous = await store.getBytes(LEGISTAR_CLIENTS_STATE_KEY);
      const failing = recording(store, localVersionMapKey(CITY));
      const changed = stageHarness(
        failing.bucket,
        fromReplies(fixtureCityReplies('2025-12-21T10:00:00.5')),
        '2025-12-22T12:00:00.000Z',
      );
      const second = await runRecordsLocal(changed.ctx, { states: ['ZZ'], files: files() });
      expect(second.checks).toEqual([{ name: 'local_output:ZZ', passed: false, detail: 'failed' }]);
      expect(failing.writes).toContain(bucketKeys.stageMeta(LOCAL_STAGE, 'ZZ'));
      expect(failing.writes).not.toContain(LEGISTAR_CLIENTS_STATE_KEY);
      expect(await store.getBytes(LEGISTAR_CLIENTS_STATE_KEY)).toEqual(previous);
    },
    CASE_MS,
  );

  it(
    'a second run reads the snapshot and fetches only changed events',
    async () => {
      const { files } = stageRoot();
      const seed = stageHarness(store, () => undefined);
      await seedClients(seed.ctx, { 'fixture-city': readyState('1') });
      const first = stageHarness(store, fromReplies(fixtureCityReplies()));
      await runRecordsLocal(first.ctx, { states: ['ZZ'], files: files() });
      const firstOut = await readLocalOutput(first.ctx, 'ZZ');
      // Events, the items, two items' votes, office records, then the selected matter's text.
      expect(first.fetcher.requests).toHaveLength(7);

      const same = stageHarness(
        store,
        fromReplies(fixtureCityReplies()),
        '2025-12-21T12:00:00.000Z',
      );
      await runRecordsLocal(same.ctx, { states: ['ZZ'], files: files() });
      expect(same.fetcher.requests.map((r) => new URL(r.req.url).pathname)).toEqual([
        '/v1/fixture-city/Events',
        '/v1/fixture-city/Bodies/1/OfficeRecords',
      ]);
      const sameOut = await readLocalOutput(same.ctx, 'ZZ');
      // The same roll calls from the stored snapshot, checked again at this run's start.
      const unchecked = (rows: readonly { checked_at: string }[] | undefined) =>
        (rows ?? []).map((row) => ({ ...row, checked_at: null }));
      expect(unchecked(sameOut?.rollCalls)).toEqual(unchecked(firstOut?.rollCalls));
      expect(sameOut?.rollCalls.every((row) => row.checked_at === '2025-12-21T12:00:00.000Z')).toBe(
        true,
      );
      expect(sameOut?.memberVotes).toEqual(firstOut?.memberVotes);

      const changed = stageHarness(
        store,
        fromReplies(fixtureCityReplies('2025-12-21T10:00:00.5')),
        '2025-12-22T12:00:00.000Z',
      );
      await runRecordsLocal(changed.ctx, { states: ['ZZ'], files: files() });
      expect(changed.fetcher.requests.map((r) => new URL(r.req.url).pathname)).toEqual([
        '/v1/fixture-city/Events',
        '/v1/fixture-city/Events/900/EventItems',
        '/v1/fixture-city/EventItems/9001/Votes',
        '/v1/fixture-city/EventItems/9002/Votes',
        '/v1/fixture-city/Bodies/1/OfficeRecords',
      ]);
    },
    CASE_MS,
  );

  it(
    'aliases added later link stored votes with no new request',
    async () => {
      const { root, files } = stageRoot({ aliases: false });
      const seed = stageHarness(store, () => undefined);
      await seedClients(seed.ctx, { 'fixture-city': readyState('1') });
      const first = stageHarness(store, fromReplies(fixtureCityReplies()));
      await runRecordsLocal(first.ctx, { states: ['ZZ'], files: files() });
      expect((await readLocalOutput(first.ctx, 'ZZ'))?.memberVotes).toEqual([]);

      // A run with no change and no alias table, for the request count.
      const plain = stageHarness(
        store,
        fromReplies(fixtureCityReplies()),
        '2025-12-21T12:00:00.000Z',
      );
      await runRecordsLocal(plain.ctx, { states: ['ZZ'], files: files() });

      addAliases(root);
      const linked = stageHarness(
        store,
        fromReplies(fixtureCityReplies()),
        '2025-12-22T12:00:00.000Z',
      );
      await runRecordsLocal(linked.ctx, { states: ['ZZ'], files: files() });
      expect(linked.fetcher.requests).toHaveLength(plain.fetcher.requests.length);
      const out = await readLocalOutput(linked.ctx, 'ZZ');
      expect([...new Set(out?.memberVotes.map((row) => row.person_key))].sort()).toEqual(
        [person(1), person(2), person(3), person(6)].sort(),
      );
      expect(out?.personMatches.map((row) => row.source_name)).not.toContain('Fixture Member 1');
    },
    CASE_MS,
  );

  it(
    'the daily run continues the month in the store, then backfills, and writes the client state last',
    async () => {
      const { files } = stageRoot();
      const seed = stageHarness(store, () => undefined);
      await writeParsedListing(seed.ctx, fixtureTowns(5));
      await seedClients(seed.ctx, { 'fixture-city': backfillOwed('2025-11-08') });
      const city = fromReplies(fixtureCityReplies());
      const notClient = {
        body: JSON.stringify({ Message: 'LegistarConnectionString setting is not set up' }),
        contentType: 'application/json; charset=utf-8',
        status: 500,
      };
      const { bucket, writes } = recording(store);
      const h = stageHarness(bucket, (url) =>
        url.pathname.startsWith('/v1/fixture-city/') ? city(url) : notClient,
      );
      const result = await runRecordsLocal(h.ctx, {
        states: ['ZZ'],
        files: files(),
        withDiscovery: true,
        requestBudget: 20,
        discoveryBudget: 6,
      });
      expect(result.checks).toEqual([{ name: 'local_output:ZZ', passed: true, detail: 'done' }]);
      const paths = h.fetcher.requests.map((r) => new URL(r.req.url).pathname);
      expect(paths).toHaveLength(20);
      // The head pass (5), six probes, then the backfill with the rest.
      expect(paths.slice(5, 11).every((path) => !path.startsWith('/v1/fixture-city/'))).toBe(true);
      expect(paths.slice(11).every((path) => path === '/v1/fixture-city/Events')).toBe(true);
      const progress = await store.getJson(DISCOVERY_PROGRESS_KEY, MonthlyProgressSchema);
      expect(progress).toMatchObject({ month: '2025-12', next: 6, done: false });
      const probes = await store.getJson(discoveryProbesKey('2025-12'), MonthlyProbesSchema);
      expect(probes?.answers.not_client).toBe(6);
      // The month's progress is saved before the output; the client state is written last.
      const meta = writes.indexOf(bucketKeys.stageMeta(LOCAL_STAGE, 'ZZ'));
      expect(writes.lastIndexOf(DISCOVERY_PROGRESS_KEY)).toBeLessThan(meta);
      expect(writes.indexOf(LEGISTAR_CLIENTS_STATE_KEY)).toBe(writes.length - 1);
      expect((await readClientsState(h.ctx)).clients['fixture-city']).toMatchObject({
        processed_on: '2025-12-20',
        backfill_done: false,
        head_modified_after: '2025-12-10T10:00:00.500Z',
      });
    },
    CASE_MS,
  );

  it('records-local --plan prints the states and makes no request', async () => {
    const printed: string[] = [];
    const log = vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
      printed.push(parts.map(String).join(' '));
    });
    let fetchers = 0;
    try {
      const { log: logger } = captureLogger();
      const code = await main(['records-local', '--plan'], {
        ...defaultCliDeps(),
        makeLogger: () => logger,
        loadEnv: () => {
          throw new Error('--plan reads no environment');
        },
        makeFetcher: () => {
          fetchers += 1;
          return Promise.resolve(null);
        },
        recordsLocalFiles: () => localFiles(),
      });
      expect(code).toBe(0);
    } finally {
      log.mockRestore();
    }
    expect(printed).toEqual(['states=["WA","MI","CA","ZZ"]']);
    expect(fetchers).toBe(0);
    expect(await store.getBytes(LEGISTAR_CLIENTS_STATE_KEY)).toBeNull();
    expect(await store.getBytes(bucketKeys.stageMeta(LOCAL_STAGE, 'ZZ'))).toBeNull();
  });
});
