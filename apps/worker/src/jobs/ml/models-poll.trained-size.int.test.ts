import { getTestDb, getTestObject, putTestObject, resetStorage } from '@citizenrun/db/testing';
import { FEED_RANKER_INPUTS, MODEL_MAX_BYTES, expectedModel } from '@citizenrun/shared';
import { FakeClock, makeSyntheticFeedRanker, makeSyntheticGbdt } from '@citizenrun/shared/testing';
import type { SyntheticFeedRanker, SyntheticGbdt } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { modelsPollJob } from './models-poll.ts';

// TEST-model-registry's registration at the size training writes (ML-train-params) and at
// L-model-validate's caps (CTL-30). The models are synthetic fixtures whose parity rows come from
// the TypeScript evaluator; they test size, caps and registration, never LightGBM agreement.

const NOW = new Date('2027-03-16T12:00:00.000Z');
const LONG_TIMEOUT_MS = 120_000;
const FEED_VERSIONS = {
  engage: '20270316-aaaaaaa',
  deep: '20270316-bbbbbbb',
  hide: '20270316-ccccccc',
};

type Row = {
  name: string;
  version: string;
  object_key: string;
  model: unknown;
  metrics: unknown;
  status: string;
};

let ranker: SyntheticFeedRanker;

beforeAll(() => {
  ranker = makeSyntheticFeedRanker(FEED_VERSIONS);
});

beforeEach(async () => {
  await resetStorage();
});

/** A synthetic model over the feed ranker's inputs and categories. */
function feedModel(name: string, version: string, trees: number, leaves: number): SyntheticGbdt {
  const expected = expectedModel(name);
  if (expected === null) {
    throw new Error(`${name} has no expected inputs.`);
  }
  return makeSyntheticGbdt({
    name,
    version,
    featureNames: FEED_RANKER_INPUTS,
    categories: expected.categories,
    objective: 'binary',
    trees,
    leaves,
    seed: 20261115,
  });
}

function folder(name: string, version: string): string {
  return `models/${name}/${version}/`;
}

async function putModel(
  name: string,
  version: string,
  files: { modelJson: string; metricsJson: string; parityJson: string },
): Promise<void> {
  const entries = [
    ['model.json', files.modelJson],
    ['metrics.json', files.metricsJson],
    ['parity.json', files.parityJson],
  ] as const;
  for (const [file, text] of entries) {
    await putTestObject(
      'data',
      `${folder(name, version)}${file}`,
      new TextEncoder().encode(text),
      'application/json',
    );
  }
}

async function rows(): Promise<Row[]> {
  return getTestDb().execute<Row>(
    sql`select name, version, object_key, model, metrics, status from model_versions
        order by name, version`,
    'objects',
  );
}

async function markerText(name: string, version: string): Promise<string | null> {
  const bytes = await getTestObject('data', `${folder(name, version)}rejected.json`);
  return bytes === null ? null : new TextDecoder('utf-8').decode(bytes);
}

async function alerts(): Promise<unknown[]> {
  return (await peekQueue('ops.alert')).map((job) => job.data);
}

async function poll(): Promise<RunJobResult> {
  return runJob(modelsPollJob, {}, { clock: new FakeClock(NOW) });
}

describe('J-models.poll at trained size', () => {
  it(
    'registers three trained-size feed models',
    async () => {
      const versions = {
        feed_engage: FEED_VERSIONS.engage,
        feed_deep: FEED_VERSIONS.deep,
        feed_hide: FEED_VERSIONS.hide,
      };
      for (const [name, version] of Object.entries(versions)) {
        const files = ranker[name as keyof SyntheticFeedRanker];
        expect(new TextEncoder().encode(files.modelJson).length).toBeLessThan(MODEL_MAX_BYTES);
        await putModel(name, version, files);
      }

      expect((await poll()).outcome).toBe('completed');

      const found = await rows();
      expect(found.map((row) => [row.name, row.version, row.status])).toEqual([
        ['feed_deep', FEED_VERSIONS.deep, 'candidate'],
        ['feed_engage', FEED_VERSIONS.engage, 'candidate'],
        ['feed_hide', FEED_VERSIONS.hide, 'candidate'],
      ]);
      for (const row of found) {
        const files = ranker[row.name as keyof SyntheticFeedRanker];
        expect(row.object_key).toBe(`models/${row.name}/${row.version}/model.json`);
        // jsonb reorders keys: compare parsed objects.
        expect(row.model).toEqual(JSON.parse(files.modelJson));
        expect(row.metrics).toEqual(JSON.parse(files.metricsJson));
        expect(await markerText(row.name, row.version)).toBeNull();
      }
      expect(await alerts()).toEqual([]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'registers at the tree caps',
    async () => {
      await putModel('feed_engage', '20270316-ddddddd', feedModel('feed_engage', '20270316-ddddddd', 2000, 2));
      await putModel('feed_deep', '20270316-eeeeeee', feedModel('feed_deep', '20270316-eeeeeee', 1, 1024));

      expect((await poll()).outcome).toBe('completed');

      expect((await rows()).map((row) => [row.name, row.version, row.status])).toEqual([
        ['feed_deep', '20270316-eeeeeee', 'candidate'],
        ['feed_engage', '20270316-ddddddd', 'candidate'],
      ]);
      expect(await markerText('feed_engage', '20270316-ddddddd')).toBeNull();
      expect(await markerText('feed_deep', '20270316-eeeeeee')).toBeNull();
      expect(await alerts()).toEqual([]);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'refuses beyond the tree caps',
    async () => {
      const refused = [
        { name: 'feed_engage', version: '20270316-fffffff', trees: 2001, leaves: 2 },
        { name: 'feed_deep', version: '20270316-0000001', trees: 1, leaves: 1025 },
      ];
      for (const { name, version, trees, leaves } of refused) {
        await putModel(name, version, feedModel(name, version, trees, leaves));
      }

      expect((await poll()).outcome).toBe('completed');

      expect(await rows()).toEqual([]);
      const markers = new Map<string, string | null>();
      for (const { name, version } of refused) {
        const text = await markerText(name, version);
        markers.set(`${name}/${version}`, text);
        expect(JSON.parse(text ?? 'null')).toMatchObject({ reason: 'bad_format', detail: null });
      }
      const first = await alerts();
      expect(first).toHaveLength(2);
      for (const { name, version } of refused) {
        const forVersion = first.filter((alert) => {
          const values = (alert as { values?: { name?: unknown; version?: unknown } }).values;
          return values?.name === name && values.version === version;
        });
        expect(forVersion).toEqual([
          expect.objectContaining({
            kind: 'model_rejected',
            values: { name, version, reason: 'bad_format' },
          }),
        ]);
      }

      expect((await poll()).outcome).toBe('completed');

      for (const { name, version } of refused) {
        expect(await markerText(name, version)).toBe(markers.get(`${name}/${version}`));
      }
      expect(await rows()).toEqual([]);
      expect(await alerts()).toHaveLength(2);
    },
    LONG_TIMEOUT_MS,
  );

  it(
    'a trained-size model failing parity by 2e-9 is refused',
    async () => {
      const files = ranker.feed_engage;
      const parity = structuredClone(files.parity);
      const row = parity.rows[17];
      if (row === undefined) {
        throw new Error('The parity file has no row 17.');
      }
      row.raw += 2e-9;
      await putModel('feed_engage', FEED_VERSIONS.engage, {
        modelJson: files.modelJson,
        metricsJson: files.metricsJson,
        parityJson: JSON.stringify(parity),
      });

      expect((await poll()).outcome).toBe('completed');

      expect(await rows()).toEqual([]);
      expect(JSON.parse((await markerText('feed_engage', FEED_VERSIONS.engage)) ?? 'null')).toMatchObject({
        reason: 'parity_failed',
      });
      expect(await alerts()).toEqual([
        expect.objectContaining({
          kind: 'model_rejected',
          values: { name: 'feed_engage', version: FEED_VERSIONS.engage, reason: 'parity_failed' },
        }),
      ]);
    },
    LONG_TIMEOUT_MS,
  );
});
