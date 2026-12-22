import { gunzipSync } from 'node:zlib';
import { DeleteObjectsCommand } from '@aws-sdk/client-s3';
import type { UserRow } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  getTestObject,
  idAt,
  insertFeedEvent,
  insertFeedFeature,
  insertUser,
  listTestKeys,
} from '@citizenrun/db/testing';
import { newId, officeItemKey, postItemKey } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { createMlExportJob } from './export.ts';

// J-ml.export on model-arm rows (TEST-ml-export): the arm and model version of a line come from its
// feed_features row, and a line holds no user, snapshot or item (INV-08). The month partitions the
// rows need are made by the feature and event factories.

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const MODEL_VERSION = '20270316-aaaaaaa+20270316-bbbbbbb+20270316-ccccccc';
/** J-ml.export step 2's keys of a feed line, in order. */
const FEED_LINE_KEYS = [
  'group',
  'snapshot',
  'session',
  'day',
  'card_type',
  'arm',
  'model_version',
  'explore',
  'position',
  'features',
  'engage',
  'deep',
  'hide',
  'dwell_ms',
];

type Line = Record<string, unknown>;

type Fixture = {
  a: UserRow;
  b: UserRow;
  s: string;
  r: string;
  post: string;
  office: string;
  bOffice: string;
};

let clock: FakeClock;
const salt = new Uint8Array(32).fill(7);

// Empties `ml/` in this worker's data bucket, so each case reads its own export.
async function clearMl(): Promise<void> {
  const keys = await listTestKeys('data', 'ml/');
  if (keys.length === 0) {
    return;
  }
  const data = await getTestBucket('data');
  await data.client.send(
    new DeleteObjectsCommand({
      Bucket: data.bucket,
      Delete: { Objects: keys.map((key) => ({ Key: key })), Quiet: true },
    }),
  );
}

beforeEach(async () => {
  clock = new FakeClock();
  await clearMl();
});

/** A's model-arm snapshot S with a post and an office, and B's rules-arm snapshot R with one office. */
async function seed(officeImpressionArm: 'model' | 'rules' = 'model'): Promise<Fixture> {
  const db = getTestDb();
  const snapshotAt = new Date(clock.now().getTime() - 2 * HOUR_MS);
  const at = (minutes: number): Date => new Date(snapshotAt.getTime() + minutes * MINUTE_MS);
  const a = await insertUser(db, { personalize: true });
  const b = await insertUser(db, { personalize: true });
  const s = idAt(snapshotAt);
  const r = idAt(snapshotAt);
  const post = postItemKey(newId());
  const office = officeItemKey(newId());
  const bOffice = officeItemKey(newId());
  const model = { arm: 'model', modelVersion: MODEL_VERSION } as const;
  const rules = { arm: 'rules', modelVersion: null } as const;

  const sessionA = newId();
  await insertFeedFeature(db, {
    snapshotId: s,
    itemKey: post,
    userId: a.id,
    createdAt: snapshotAt,
    features: { term_r: 0.7, base_score: 1.5, position: 0 },
    ...model,
  });
  await insertFeedFeature(db, {
    snapshotId: s,
    itemKey: office,
    userId: a.id,
    createdAt: snapshotAt,
    features: { term_r: 0.2, position: 1 },
    ...model,
  });
  const eventA = { userId: a.id, snapshotId: s, sessionId: sessionA, platform: 'ios' } as const;
  await insertFeedEvent(db, {
    ...eventA,
    ...model,
    itemKey: post,
    cardType: 'post',
    position: 0,
    createdAt: at(1),
  });
  await insertFeedEvent(db, {
    ...eventA,
    ...(officeImpressionArm === 'model' ? model : rules),
    itemKey: office,
    cardType: 'run_against',
    position: 1,
    createdAt: at(1),
  });
  await insertFeedEvent(db, {
    ...eventA,
    ...model,
    itemKey: post,
    cardType: 'post',
    position: 0,
    event: 'open',
    createdAt: at(2),
  });

  await insertFeedFeature(db, {
    snapshotId: r,
    itemKey: bOffice,
    userId: b.id,
    createdAt: snapshotAt,
    features: { term_r: 0.4, position: 0 },
    ...rules,
  });
  await insertFeedEvent(db, {
    ...rules,
    userId: b.id,
    snapshotId: r,
    sessionId: newId(),
    itemKey: bOffice,
    cardType: 'run_against',
    position: 0,
    createdAt: at(1),
  });
  return { a, b, s, r, post, office, bOffice };
}

async function feedLines(): Promise<Line[]> {
  const result = await runJob(createMlExportJob(() => salt), {}, { clock });
  expect(result.outcome).toBe('completed');
  const pointerBytes = await getTestObject('data', 'ml/latest.json');
  if (pointerBytes === null) {
    throw new Error('The export wrote no pointer.');
  }
  const pointer = JSON.parse(new TextDecoder('utf-8').decode(pointerBytes)) as { prefix: string };
  const bytes = await getTestObject('data', `${pointer.prefix}feed.ndjson.gz`);
  if (bytes === null) {
    throw new Error('The export wrote no feed file.');
  }
  return gunzipSync(bytes)
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Line);
}

describe('J-ml.export on the model arm', () => {
  it('model-arm lines carry the arm and the three versions', async () => {
    await seed();
    const lines = await feedLines();
    expect(lines).toHaveLength(3);
    const model = lines.filter((line) => line.arm === 'model');
    expect(model).toHaveLength(2);
    for (const line of model) {
      expect(line.model_version).toBe(MODEL_VERSION);
    }
    const postLine = model.find((line) => line.card_type === 'post');
    expect(postLine).toMatchObject({ engage: 1, position: 0 });
    const officeLine = model.find((line) => line.card_type === 'run_against');
    expect(officeLine).toMatchObject({ engage: 0, position: 1 });
    const rules = lines.filter((line) => line.arm === 'rules');
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ arm: 'rules', model_version: null });
  });

  it('the arm comes from the feature row', async () => {
    await seed('rules');
    const lines = await feedLines();
    const officeLine = lines.find((line) => line.card_type === 'run_against' && line.position === 1);
    expect(officeLine).toMatchObject({ arm: 'model', model_version: MODEL_VERSION });
    expect(lines.filter((line) => line.arm === 'model')).toHaveLength(2);
  });

  it("a model-arm line has the export's keys only", async () => {
    const fixture = await seed();
    const lines = await feedLines();
    expect(lines.length).toBeGreaterThan(0);
    const forbidden = [
      fixture.a.id,
      fixture.b.id,
      fixture.s,
      fixture.r,
      fixture.post,
      fixture.office,
      fixture.bOffice,
    ];
    for (const line of lines) {
      expect(Object.keys(line)).toEqual(FEED_LINE_KEYS);
      const text = JSON.stringify(line);
      for (const value of forbidden) {
        expect(text.includes(value), value).toBe(false);
      }
      for (const value of Object.values(line)) {
        expect(forbidden).not.toContain(value);
      }
    }
  });
});
