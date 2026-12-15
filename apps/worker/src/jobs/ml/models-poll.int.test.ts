import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import type { ModelRejection } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { modelsPollJob } from './models-poll.ts';
import { feedModelFixture, feedParityFixture, metricsFixture } from './models-poll.fixtures.ts';

const VERSION = '20270104-aaaaaaa';
const NOW = new Date('2027-01-04T12:00:00.000Z');

type Files = { model?: string; metrics?: string; parity?: string };

type Row = {
  name: string;
  version: string;
  object_key: string;
  model: unknown;
  metrics: unknown;
  status: string;
};

function folder(name: string, version: string): string {
  return `models/${name}/${version}/`;
}

function json(value: unknown): string {
  return JSON.stringify(value);
}

// `text` followed by spaces up to exactly `bytes` bytes (the text is ASCII).
function padded(text: string, bytes: number): string {
  return text + ' '.repeat(bytes - text.length);
}

// The three files of a valid feed model of VERSION.
function validFiles(name: 'feed_engage' | 'feed_deep' | 'feed_hide' = 'feed_engage'): {
  model: string;
  metrics: string;
  parity: string;
} {
  return {
    model: json(feedModelFixture(name, VERSION)),
    metrics: json(metricsFixture(name, VERSION)),
    parity: json(feedParityFixture(name, VERSION)),
  };
}

async function putFiles(name: string, version: string, files: Files): Promise<void> {
  const entries = [
    ['model.json', files.model],
    ['metrics.json', files.metrics],
    ['parity.json', files.parity],
  ] as const;
  for (const [file, text] of entries) {
    if (text !== undefined) {
      await putTestObject(
        'data',
        `${folder(name, version)}${file}`,
        new TextEncoder().encode(text),
        'application/json',
      );
    }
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
  return bytes === null ? null : Buffer.from(bytes).toString('utf8');
}

async function alerts(): Promise<unknown[]> {
  return (await peekQueue('ops.alert')).map((job) => job.data);
}

async function poll(): Promise<RunJobResult> {
  return runJob(modelsPollJob, {}, { clock: new FakeClock(NOW) });
}

function doneLine(): Record<string, unknown> | undefined {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'models.poll.done')
    .at(-1)?.parsed;
}

// Counts the GetObject calls on the test data bucket until the returned function removes the
// watcher; `failFirst` makes the first one throw.
async function watchGets(name: string, failFirst = false): Promise<{
  gets: () => number;
  stop: () => void;
}> {
  const data = await getTestBucket('data');
  let gets = 0;
  data.client.middlewareStack.add(
    (next, context) => async (args) => {
      if (context.commandName === 'GetObjectCommand') {
        gets += 1;
        if (failFirst && gets === 1) {
          throw new Error('The store failed.');
        }
      }
      return next(args);
    },
    { step: 'initialize', name },
  );
  return {
    gets: () => gets,
    stop: () => {
      data.client.middlewareStack.remove(name);
    },
  };
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-models.poll', () => {
  it('registers a valid model', async () => {
    const files = validFiles();
    await putFiles('feed_engage', VERSION, files);

    const result = await poll();

    expect(result.outcome).toBe('completed');
    const found = await rows();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      name: 'feed_engage',
      version: VERSION,
      object_key: `models/feed_engage/${VERSION}/model.json`,
      status: 'candidate',
    });
    expect(found[0]?.model).toEqual(JSON.parse(files.model));
    expect(found[0]?.metrics).toEqual(JSON.parse(files.metrics));
    expect(await alerts()).toEqual([]);
    expect(await markerText('feed_engage', VERSION)).toBeNull();
    expect(doneLine()).toMatchObject({ listed: 1, registered: 1, rejected: 0, ignoredKeys: 0 });
  });

  it('registers once', async () => {
    await putFiles('feed_engage', VERSION, validFiles());
    expect((await poll()).outcome).toBe('completed');
    const first = await rows();

    expect((await poll()).outcome).toBe('completed');

    expect(await rows()).toEqual(first);
    expect(await alerts()).toEqual([]);
    expect(doneLine()).toMatchObject({ listed: 1, registered: 0, rejected: 0 });
  });

  it('is idempotent', async () => {
    await putFiles('feed_deep', VERSION, validFiles('feed_deep'));
    await putFiles('feed_hide', VERSION, { ...validFiles('feed_hide'), metrics: '[1]' });

    expect((await poll()).outcome).toBe('completed');
    const marker = await markerText('feed_hide', VERSION);
    expect((await poll()).outcome).toBe('completed');

    expect((await rows()).map((row) => row.name)).toEqual(['feed_deep']);
    expect(await markerText('feed_hide', VERSION)).toBe(marker);
    expect(await alerts()).toHaveLength(1);
  });

  it('waits for all three files', async () => {
    const files = validFiles();
    await putFiles('feed_engage', VERSION, { model: files.model, metrics: files.metrics });

    expect((await poll()).outcome).toBe('completed');
    expect(await rows()).toEqual([]);
    expect(await markerText('feed_engage', VERSION)).toBeNull();
    expect(await alerts()).toEqual([]);

    await putFiles('feed_engage', VERSION, { parity: files.parity });
    expect((await poll()).outcome).toBe('completed');
    expect((await rows()).map((row) => [row.name, row.version])).toEqual([
      ['feed_engage', VERSION],
    ]);
  });

  it('a bucket error is retried', async () => {
    await putFiles('feed_engage', VERSION, validFiles());
    const watcher = await watchGets('models-poll-fail-once', true);
    try {
      const failed = await poll();
      expect(failed.outcome).toBe('failed');
      expect(await rows()).toEqual([]);
      expect(await markerText('feed_engage', VERSION)).toBeNull();
      expect(await alerts()).toEqual([]);

      const retried = await poll();
      expect(retried.outcome).toBe('completed');
      expect(await rows()).toHaveLength(1);
    } finally {
      watcher.stop();
    }
  });

  it('ignores keys outside the layout and versions already refused', async () => {
    const files = validFiles();
    await putTestObject('data', 'models/feed_engage/loose.json', new Uint8Array([123, 125]), 'application/json');
    await putTestObject('data', 'models/Feed/v1/model.json', new Uint8Array([123, 125]), 'application/json');
    await putTestObject(
      'data',
      `models/feed_engage/${VERSION}/extra/model.json`,
      new Uint8Array([123, 125]),
      'application/json',
    );
    await putFiles('feed_engage', '20270105-bbbbbbb', files);
    await putTestObject(
      'data',
      'models/feed_engage/20270105-bbbbbbb/rejected.json',
      new TextEncoder().encode(json({ reason: 'bad_format', detail: null, at: NOW.toISOString() })),
      'application/json',
    );

    expect((await poll()).outcome).toBe('completed');

    expect(await rows()).toEqual([]);
    expect(await alerts()).toEqual([]);
    expect(doneLine()).toMatchObject({ listed: 1, registered: 0, rejected: 0, ignoredKeys: 3 });
  });

  it('a one-letter name is refused as an unknown model without a download', async () => {
    await putFiles('a', VERSION, validFiles());
    const watcher = await watchGets('models-poll-one-letter');
    try {
      expect((await poll()).outcome).toBe('completed');
      expect(watcher.gets()).toBe(0);
    } finally {
      watcher.stop();
    }
    expect(JSON.parse((await markerText('a', VERSION)) ?? 'null')).toMatchObject({
      reason: 'feature_mismatch',
    });
  });

  describe('refuses bad models', () => {
    // Each case's files and code; `name` is the folder the files are stored under.
    const cases: { title: string; name: string; files: () => Files; code: ModelRejection }[] = [
      {
        title: 'a 6 MB model is refused',
        name: 'feed_engage',
        files: () => ({ ...validFiles(), model: padded(validFiles().model, 6_000_000) }),
        code: 'too_large',
      },
      {
        title: 'a 5,000,001-byte model is refused',
        name: 'feed_engage',
        files: () => ({ ...validFiles(), model: padded(validFiles().model, 5_000_001) }),
        code: 'too_large',
      },
      {
        title: 'a multiclass model is refused',
        name: 'feed_engage',
        files: () => ({
          ...validFiles(),
          model: json({ ...feedModelFixture('feed_engage', VERSION), num_tree_per_iteration: 2 }),
        }),
        code: 'bad_format',
      },
      {
        title: 'an averaged model is refused',
        name: 'feed_engage',
        files: () => ({
          ...validFiles(),
          model: json({ ...feedModelFixture('feed_engage', VERSION), average_output: true }),
        }),
        code: 'bad_format',
      },
      {
        title: 'a linear tree is refused',
        name: 'feed_engage',
        files: () => {
          const model = feedModelFixture('feed_engage', VERSION);
          const [first, ...rest] = model.trees;
          const linear = { ...first, left_child: { leaf_value: 0.1, leaf_const: 0.1 } };
          return { ...validFiles(), model: json({ ...model, trees: [linear, ...rest] }) };
        },
        code: 'bad_format',
      },
      {
        title: 'a tree of depth 65 is refused',
        name: 'feed_engage',
        files: () => {
          const model = feedModelFixture('feed_engage', VERSION);
          const split = model.trees[0];
          if (split === undefined || !('split_feature' in split)) {
            throw new Error('The fixture model starts with a split.');
          }
          // A chain of 65 numerical splits on term_r, each going left to the next.
          let chain: unknown = { leaf_value: 0.1 };
          for (let depth = 0; depth < 65; depth += 1) {
            chain = {
              split_feature: split.split_feature,
              decision_type: '<=',
              threshold: 0.5,
              default_left: true,
              missing_type: 'NaN',
              left_child: chain,
              right_child: { leaf_value: -0.2 },
            };
          }
          return {
            ...validFiles(),
            model: json({ ...model, trees: [chain, ...model.trees.slice(1)] }),
          };
        },
        code: 'bad_format',
      },
      {
        title: 'another objective is refused',
        name: 'feed_engage',
        files: () => ({
          ...validFiles(),
          model: json({
            ...feedModelFixture('feed_engage', VERSION),
            objective: 'multiclass num_class:3',
          }),
        }),
        code: 'unsupported_objective',
      },
      {
        title: 'metrics that are not an object are refused',
        name: 'feed_engage',
        files: () => ({ ...validFiles(), metrics: '[1]' }),
        code: 'missing_metrics',
      },
      {
        title: 'a model failing parity is refused',
        name: 'feed_engage',
        files: () => {
          const parity = feedParityFixture('feed_engage', VERSION);
          const [first, ...rest] = parity.rows;
          if (first === undefined) {
            throw new Error('The fixture parity file has rows.');
          }
          const off = { ...first, raw: first.raw + 1e-8 };
          return { ...validFiles(), parity: json({ ...parity, rows: [off, ...rest] }) };
        },
        code: 'parity_failed',
      },
      {
        title: 'an unknown name is refused',
        name: 'votes_point',
        files: () => ({
          model: json({ ...feedModelFixture('feed_engage', VERSION), name: 'votes_point' }),
          metrics: json(metricsFixture('votes_point', VERSION)),
          parity: json(feedParityFixture('votes_point', VERSION)),
        }),
        code: 'feature_mismatch',
      },
      {
        title: 'an unknown name is refused before the size check',
        name: 'votes_point',
        files: () => ({
          model: padded(
            json({ ...feedModelFixture('feed_engage', VERSION), name: 'votes_point' }),
            6_000_000,
          ),
          metrics: json(metricsFixture('votes_point', VERSION)),
          parity: json(feedParityFixture('votes_point', VERSION)),
        }),
        code: 'feature_mismatch',
      },
      {
        title: "a model under another model's path is refused",
        name: 'feed_engage',
        files: () => validFiles('feed_deep'),
        code: 'bad_format',
      },
    ];

    for (const { title, name, files, code } of cases) {
      it(title, async () => {
        await putFiles(name, VERSION, files());
        const watcher = await watchGets(`models-poll-${code}`);
        let first: RunJobResult;
        try {
          first = await poll();
        } finally {
          watcher.stop();
        }

        expect(first.outcome).toBe('completed');
        expect(await rows()).toEqual([]);
        const marker = await markerText(name, VERSION);
        expect(JSON.parse(marker ?? 'null')).toEqual({
          reason: code,
          detail: null,
          at: NOW.toISOString(),
        });
        const expectedAlert = { kind: 'model_rejected', values: { name, version: VERSION, reason: code } };
        expect(await alerts()).toEqual([expectedAlert]);
        if (code === 'too_large' || code === 'feature_mismatch') {
          // Refused from the name or the listed size: nothing was downloaded.
          expect(watcher.gets()).toBe(0);
        }
        expect(doneLine()).toMatchObject({ listed: 1, registered: 0, rejected: 1 });

        expect((await poll()).outcome).toBe('completed');
        expect(await markerText(name, VERSION)).toBe(marker);
        expect(await alerts()).toEqual([expectedAlert]);
        expect(await rows()).toEqual([]);
      });
    }
  });
});
