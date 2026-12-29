import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { DeleteObjectsCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { attachReportContext } from '@citizenrun/db';
import type { UserRow } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertCandidacy,
  insertComment,
  insertConversation,
  insertDistrict,
  insertElection,
  insertFeedEvent,
  insertFeedFeature,
  insertMessage,
  insertOffice,
  insertOfficeScoreSnapshot,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertReport,
  insertResult,
  insertSearchLogRow,
  insertUnmatchedFiling,
  insertUser,
  listTestKeys,
  putTestObject,
} from '@citizenrun/db/testing';
import {
  FEED_FEATURE_NAMES,
  OFFICE_LEVEL_CODES,
  newId,
  officeItemKey,
  postItemKey,
} from '@citizenrun/shared';
import type { JobPayload, OfficeLevel } from '@citizenrun/shared';
import { exportGroupId, exportGroupKey, loadKeyRing } from '@citizenrun/shared/crypto';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bucket } from '../../lib/storage.ts';
import { testWorkerEnv } from '../../testing/env.ts';
import { runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { RetryableJobError } from '../types.ts';
import { createMlExportJob } from './export.ts';
import { EXPORT_FILE_NAMES } from './export-writer.ts';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

class FixtureFailure extends Error {
  override readonly name = 'FixtureFailure';
}

type Line = Record<string, unknown>;

function asRecord(value: unknown): Line {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('not an object');
  }
  return Object.fromEntries(Object.entries(value));
}

function salted(byte: number): () => Uint8Array {
  return () => new Uint8Array(32).fill(byte);
}

// The group key a run with a salt of 32 bytes of `byte` uses, from the harness's APP_SECRET.
function groupKeyOf(byte: number): Uint8Array {
  return exportGroupKey(
    loadKeyRing(testWorkerEnv().APP_SECRET, null),
    new Uint8Array(32).fill(byte),
  );
}

async function runExport(byte = 0, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(createMlExportJob(salted(byte)), {}, overrides);
}

async function objectBytes(key: string): Promise<Uint8Array> {
  const bytes = await getTestObject('data', key);
  if (bytes === null) {
    throw new Error(`missing object ${key}`);
  }
  return bytes;
}

async function objectText(key: string): Promise<string> {
  const bytes = await objectBytes(key);
  return key.endsWith('.gz')
    ? gunzipSync(bytes).toString('utf8')
    : Buffer.from(bytes).toString('utf8');
}

function linesOf(text: string): Line[] {
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => asRecord(JSON.parse(line)));
}

type ExportRead = {
  pointer: Line;
  prefix: string;
  manifest: Line;
  files: Record<string, Line[]>;
  // Every decompressed byte under the prefix and of the pointer, as text.
  everything: string;
};

async function readExport(): Promise<ExportRead> {
  const pointerText = await objectText('ml/latest.json');
  const pointer = asRecord(JSON.parse(pointerText));
  const prefix = String(pointer.prefix);
  const keys = await listTestKeys('data', prefix);
  const texts = [pointerText];
  const files: Record<string, Line[]> = {};
  for (const key of keys) {
    const text = await objectText(key);
    texts.push(text);
    if (key.endsWith('.gz')) {
      files[key.slice(prefix.length)] = linesOf(text);
    }
  }
  const manifest = asRecord(JSON.parse(await objectText(`${prefix}manifest.json`)));
  return { pointer, prefix, manifest, files, everything: texts.join('\n') };
}

function feedLines(read: ExportRead): Line[] {
  return read.files['feed.ndjson.gz'] ?? [];
}

// Empties `ml/` in this worker's data bucket, so each case starts with no export.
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
  await clearMl();
  captureLogs().clear();
});

type SeededUser = {
  user: UserRow;
  snapshotId: string;
  sessionId: string;
  post: string;
  office: string;
};

type ExportFixture = {
  a: SeededUser;
  b: SeededUser;
  c: SeededUser;
  d: SeededUser;
  snapshotAt: Date;
  caption: string;
  comment: string;
  // A's second snapshot, 20 days old: one item opened 8 days after it.
  late: { snapshotId: string; item: string };
  // An item of A's first snapshot with features and no impression.
  unseen: string;
};

// A snapshot 2 days old with two items: P, a post shown first, opened, bookmarked and dwelt on
// twice; O, an office shown second as an exploration, then hidden.
async function seedUserItems(user: UserRow, snapshotAt: Date, post: string): Promise<SeededUser> {
  const db = getTestDb();
  const snapshotId = newId();
  const sessionId = newId();
  const office = officeItemKey(newId());
  const at = (minutes: number): Date => new Date(snapshotAt.getTime() + minutes * MINUTE_MS);
  await insertFeedFeature(db, {
    snapshotId,
    itemKey: post,
    userId: user.id,
    createdAt: snapshotAt,
    features: { term_r: 0.7, base_score: 1.5, position: 0 },
  });
  // A key the feed writer never stores, holding text: the export must drop it.
  await db.execute(
    sql`update feed_features set features = features || '{"note": "text"}'::jsonb
        where snapshot_id = ${snapshotId}::uuid and item_key = ${post}`,
  );
  await insertFeedFeature(db, {
    snapshotId,
    itemKey: office,
    userId: user.id,
    createdAt: snapshotAt,
    features: { term_r: 0.2, explore: 1, position: 1 },
  });
  const event = { userId: user.id, snapshotId, sessionId };
  await insertFeedEvent(db, {
    ...event,
    itemKey: post,
    cardType: 'post',
    position: 0,
    explore: false,
    createdAt: at(1),
  });
  await insertFeedEvent(db, {
    ...event,
    itemKey: office,
    cardType: 'run_against',
    position: 1,
    explore: true,
    createdAt: at(1),
  });
  for (const kind of ['open', 'bookmark'] as const) {
    await insertFeedEvent(db, {
      ...event,
      itemKey: post,
      cardType: 'post',
      event: kind,
      createdAt: at(5),
    });
  }
  await insertFeedEvent(db, {
    ...event,
    itemKey: post,
    cardType: 'post',
    event: 'dwell',
    value: 4200,
    createdAt: at(6),
  });
  await insertFeedEvent(db, {
    ...event,
    itemKey: post,
    cardType: 'post',
    event: 'dwell',
    value: 1100,
    createdAt: at(7),
  });
  await insertFeedEvent(db, {
    ...event,
    itemKey: office,
    cardType: 'run_against',
    event: 'hide',
    createdAt: at(8),
  });
  return { user, snapshotId, sessionId, post, office };
}

async function seedExportFixture(): Promise<ExportFixture> {
  const db = getTestDb();
  const snapshotAt = new Date(Date.now() - 2 * DAY_MS);
  const name = (): string => `Fixture Name ${marker()}`;
  const userA = await insertUser(db, { name: name() });
  const userB = await insertUser(db, { name: name(), personalize: false });
  const userC = await insertUser(db, { name: name(), status: 'deleting' });
  const userD = await insertUser(db, {
    name: name(),
    status: 'suspended',
    suspendedAt: new Date(),
    suspendedReason: 'spam',
  });
  const post = await insertPost(db, { authorId: userA.id });
  const comment = await insertComment(db, { postId: post.id, authorId: userA.id });
  const a = await seedUserItems(userA, snapshotAt, postItemKey(post.id));
  const b = await seedUserItems(userB, snapshotAt, postItemKey(newId()));
  const c = await seedUserItems(userC, snapshotAt, postItemKey(newId()));
  const d = await seedUserItems(userD, snapshotAt, postItemKey(newId()));

  // A second snapshot of A, 20 days old: the open comes 8 days after it, outside the window.
  const lateAt = new Date(Date.now() - 20 * DAY_MS);
  const late = { snapshotId: newId(), item: officeItemKey(newId()) };
  await insertFeedFeature(db, {
    snapshotId: late.snapshotId,
    itemKey: late.item,
    userId: userA.id,
    createdAt: lateAt,
  });
  const lateEvent = { userId: userA.id, snapshotId: late.snapshotId, itemKey: late.item };
  await insertFeedEvent(db, { ...lateEvent, createdAt: new Date(lateAt.getTime() + MINUTE_MS) });
  await insertFeedEvent(db, {
    ...lateEvent,
    event: 'open',
    createdAt: new Date(lateAt.getTime() + 8 * DAY_MS),
  });

  // An item of the first snapshot with features and an open but no impression.
  const unseen = officeItemKey(newId());
  await insertFeedFeature(db, {
    snapshotId: a.snapshotId,
    itemKey: unseen,
    userId: userA.id,
    createdAt: snapshotAt,
  });
  await insertFeedEvent(db, {
    userId: userA.id,
    snapshotId: a.snapshotId,
    sessionId: a.sessionId,
    itemKey: unseen,
    event: 'open',
    createdAt: new Date(snapshotAt.getTime() + MINUTE_MS),
  });

  return {
    a,
    b,
    c,
    d,
    snapshotAt,
    caption: post.caption ?? '',
    comment: comment.body,
    late,
    unseen,
  };
}

function lineFor(lines: readonly Line[], snapshot: string, position: number): Line | undefined {
  return lines.find((line) => line.snapshot === snapshot && line.position === position);
}

// The data bucket with a client whose first put of a manifest throws.
async function manifestFailingBucket(): Promise<Bucket> {
  const data = await getTestBucket('data');
  const real = data.client;
  type Send = (...args: Parameters<S3Client['send']>) => Promise<unknown>;
  let failed = false;
  const send: Send = async (...args) => {
    const [command] = args;
    if (
      !failed &&
      command instanceof PutObjectCommand &&
      (command.input.Key ?? '').endsWith('/manifest.json')
    ) {
      failed = true;
      throw new FixtureFailure('fixture put failure');
    }
    return (real.send as Send).apply(real, args);
  };
  const client = new Proxy(real, {
    get(target, property): unknown {
      return property === 'send' ? send : (Reflect.get(target, property, target) as unknown);
    },
  });
  return { client, bucket: data.bucket };
}

// A name the store refuses, so every call fails.
async function missingDataBucket(): Promise<Bucket> {
  const data = await getTestBucket('data');
  return { client: data.client, bucket: `${data.bucket}_gone` };
}

function doneLines(): Line[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'ml.export.done')
    .map((line) => line.parsed);
}

describe('J-ml.export', () => {
  it('numbers, labels and card type only: no column holds a user id, handle or email', async () => {
    const fixture = await seedExportFixture();
    const result = await runExport();
    expect(result.outcome).toBe('completed');
    const read = await readExport();

    const users = [fixture.a, fixture.b, fixture.c, fixture.d];
    const forbidden = [
      marker(),
      fixture.caption,
      fixture.comment,
      fixture.unseen,
      fixture.late.item,
      fixture.late.snapshotId,
      ...users.flatMap((seeded) => [
        seeded.user.id,
        seeded.user.handle ?? marker(),
        seeded.user.email ?? marker(),
        seeded.user.name ?? marker(),
        seeded.post,
        seeded.office,
        seeded.snapshotId,
        seeded.sessionId,
      ]),
    ];
    expect(fixture.caption).toContain(marker());
    expect(fixture.comment).toContain(marker());
    for (const value of forbidden) {
      expect(value.length).toBeGreaterThan(0);
      expect(read.everything.includes(value), value).toBe(false);
    }
    expect(read.everything).not.toMatch(/post:|office:/);

    const lines = feedLines(read);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(Object.keys(line)).toEqual([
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
      ]);
      const features = asRecord(line.features);
      for (const [name, value] of Object.entries(features)) {
        expect((FEED_FEATURE_NAMES as readonly string[]).includes(name), name).toBe(true);
        expect(typeof value === 'number' && Number.isFinite(value), name).toBe(true);
      }
    }
    // The stored extra key is dropped and the served ones kept.
    const key = groupKeyOf(0);
    const first = lineFor(lines, exportGroupId(key, fixture.a.snapshotId), 0);
    expect(first?.features).toEqual({ term_r: 0.7, base_score: 1.5, position: 0 });
  });

  it('labels from the next seven days', async () => {
    const fixture = await seedExportFixture();
    expect((await runExport()).outcome).toBe('completed');
    const lines = feedLines(await readExport());
    const key = groupKeyOf(0);
    const snapshot = exportGroupId(key, fixture.a.snapshotId);
    const day = fixture.snapshotAt.toISOString().slice(0, 10);

    expect(lineFor(lines, snapshot, 0)).toEqual({
      group: exportGroupId(key, fixture.a.user.id),
      snapshot,
      session: exportGroupId(key, fixture.a.sessionId),
      day,
      card_type: 'post',
      arm: 'rules',
      model_version: null,
      explore: false,
      position: 0,
      features: { term_r: 0.7, base_score: 1.5, position: 0 },
      engage: 1,
      deep: 1,
      hide: 0,
      dwell_ms: 4200,
    });
    expect(lineFor(lines, snapshot, 1)).toMatchObject({
      card_type: 'run_against',
      explore: true,
      position: 1,
      engage: 0,
      deep: 0,
      hide: 1,
      dwell_ms: null,
    });

    // The open 8 days after the second snapshot is outside its window.
    const late = lines.filter(
      (line) => line.snapshot === exportGroupId(key, fixture.late.snapshotId),
    );
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({ engage: 0, deep: 0, hide: 0, dwell_ms: null });

    // The item with no impression is not exported: A has exactly P, O and the late item.
    expect(
      lines.filter((line) => line.group === exportGroupId(key, fixture.a.user.id)),
    ).toHaveLength(3);
  });

  it('a fresh group id per export: group ids differ between two runs for the same user', async () => {
    const fixture = await seedExportFixture();
    expect((await runExport(0)).outcome).toBe('completed');
    const zero = feedLines(await readExport());
    expect((await runExport(1)).outcome).toBe('completed');
    const one = feedLines(await readExport());

    const zeroKey = groupKeyOf(0);
    const oneKey = groupKeyOf(1);
    const zeroLine = lineFor(zero, exportGroupId(zeroKey, fixture.a.snapshotId), 0);
    const oneLine = lineFor(one, exportGroupId(oneKey, fixture.a.snapshotId), 0);
    expect(zeroLine).toBeDefined();
    expect(oneLine).toBeDefined();
    expect(zeroLine?.group).not.toBe(oneLine?.group);
    expect(zeroLine?.snapshot).not.toBe(oneLine?.snapshot);
    expect(zeroLine?.session).not.toBe(oneLine?.session);
    expect(zeroLine?.group).toBe(
      exportGroupId(
        exportGroupKey(loadKeyRing(testWorkerEnv().APP_SECRET, null), new Uint8Array(32)),
        fixture.a.user.id,
      ),
    );
    expect(zeroLine?.group).toMatch(/^[0-9a-f]{16}$/);
  });

  it('who is left out: a personalize-off user is absent', async () => {
    const fixture = await seedExportFixture();
    // A feature row of A older than 180 days, in an earlier month's partition, with its impression.
    const oldAt = new Date(Date.now() - 200 * DAY_MS);
    const old = { snapshotId: newId(), itemKey: officeItemKey(newId()) };
    await insertFeedFeature(getTestDb(), { ...old, userId: fixture.a.user.id, createdAt: oldAt });
    await insertFeedEvent(getTestDb(), {
      ...old,
      userId: fixture.a.user.id,
      createdAt: new Date(oldAt.getTime() + MINUTE_MS),
    });

    expect((await runExport()).outcome).toBe('completed');
    const lines = feedLines(await readExport());
    const key = groupKeyOf(0);
    expect(new Set(lines.map((line) => line.group))).toEqual(
      new Set([exportGroupId(key, fixture.a.user.id)]),
    );
    for (const seeded of [fixture.b, fixture.c, fixture.d]) {
      const group = exportGroupId(key, seeded.user.id);
      expect(lines.some((line) => line.group === group)).toBe(false);
    }
    const oldSnapshot = exportGroupId(key, old.snapshotId);
    expect(lines.some((line) => line.snapshot === oldSnapshot)).toBe(false);
    expect(lines).toHaveLength(3);
  });

  it('one window, one file: the previous export is deleted', async () => {
    await seedExportFixture();
    expect((await runExport()).outcome).toBe('completed');
    const first = await readExport();
    expect(await listTestKeys('data', first.prefix)).toHaveLength(6);
    const stray = `ml/exports/${newId()}/feed.ndjson.gz`;
    await putTestObject('data', stray, new Uint8Array([1, 2, 3]), 'application/gzip');
    captureLogs().clear();

    expect((await runExport()).outcome).toBe('completed');
    const second = await readExport();
    expect(second.prefix).not.toBe(first.prefix);
    expect(await listTestKeys('data', first.prefix)).toEqual([]);
    expect(await getTestObject('data', stray)).toBeNull();
    const remaining = await listTestKeys('data', 'ml/exports/');
    expect(remaining).toHaveLength(6);
    expect(remaining.every((key) => key.startsWith(second.prefix))).toBe(true);
    const done = doneLines();
    expect(done).toHaveLength(1);
    expect(done[0]?.deletedObjects).toBe(7);
    expect(done[0]?.exportId).toBe(second.manifest.export_id);
  });

  it('gzipped NDJSON', async () => {
    await seedExportFixture();
    expect((await runExport()).outcome).toBe('completed');
    const read = await readExport();
    const exportId = String(read.manifest.export_id);
    expect(read.prefix).toBe(`ml/exports/${exportId}/`);
    expect(Object.keys(read.manifest)).toEqual([
      'export_id',
      'created_at',
      'window_days',
      'commit',
      'files',
    ]);
    expect(read.manifest.window_days).toBe(180);
    expect(read.manifest.commit).toBeNull();
    expect(Number.isNaN(Date.parse(String(read.manifest.created_at)))).toBe(false);
    expect(read.pointer).toEqual({ ...read.manifest, prefix: read.prefix });
    expect(Object.keys(read.pointer)).toEqual([...Object.keys(read.manifest), 'prefix']);

    const files = read.manifest.files;
    expect(Array.isArray(files)).toBe(true);
    const listed = (Array.isArray(files) ? files : []).map(asRecord);
    expect(listed.map((file) => file.name)).toEqual([...EXPORT_FILE_NAMES]);
    for (const file of listed) {
      const bytes = await objectBytes(`${read.prefix}${String(file.name)}`);
      expect(file.bytes).toBe(bytes.length);
      expect(file.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      const text = gunzipSync(bytes).toString('utf8');
      const lines = linesOf(text);
      expect(file.rows).toBe(lines.length);
      expect(text === '' || text.endsWith('\n')).toBe(true);
    }
    expect(listed[0]?.rows).toBe(3);
  });

  it('votes, ease, matcher and search lines', async () => {
    const db = getTestDb();
    const [type] = await db.execute<{ id: string; electorate: string; level: OfficeLevel }>(
      sql`select id, electorate, level from office_types where electorate <> 'public' order by id limit 1`,
      'objects',
    );
    if (type === undefined) {
      throw new Error('No office type with a non-public electorate.');
    }
    const district = await insertDistrict(db, { population: 52_000, population18: 40_100 });
    const office = await insertOffice(db, {
      districtId: district.id,
      officeTypeId: type.id,
      seats: 3,
      seatsUpNext: 2,
      electorate: 1_234,
    });
    const result = await insertResult(db, {
      officeId: office.id,
      electionDate: '2025-11-04',
      totalVotes: 900,
      winnerVotes: 500,
      marginVotes: 100,
      contested: true,
      certified: true,
    });

    // An office whose number of seats is not known.
    const unknownSeats = await insertOffice(db, { seats: 1, seatsKnown: false });
    await insertResult(db, { officeId: unknownSeats.id, electionDate: '2025-11-04' });
    const placeholder = await insertOffice(db, { placeholder: true });
    await insertResult(db, { officeId: placeholder.id, electionDate: '2025-11-04' });

    // Two seats of one day: one of a ward, one that the whole office votes on.
    const wards = await insertOffice(db, { seats: 5 });
    const ofWards = { officeId: wards.id, electionDate: '2025-11-04', totalVotes: 800 };
    await insertResult(db, { ...ofWards, seat: 'ward-1', winnerVotes: 800, contested: false });
    // A tenth of the votes went to names not listed: whether somebody ran against the winner is not known.
    await insertResult(db, { ...ofWards, seat: 'ward-2', winnerVotes: 720, contested: false });
    await insertResult(db, {
      ...ofWards,
      seat: 'seat-1',
      winnerVotes: 500,
      marginVotes: 200,
      contested: true,
    });

    // Ease: four elections of one office.
    const easeOffice = await insertOffice(db);
    const election = async (date: string, certified: boolean): Promise<string> => {
      const row = await insertElection(db, { officeId: easeOffice.id, electionDate: date });
      await insertResult(db, {
        officeId: easeOffice.id,
        electionId: row.id,
        electionDate: date,
        certified,
      });
      await insertOfficeScoreSnapshot(db, {
        officeId: easeOffice.id,
        electionId: row.id,
        takenOn: '2024-09-01',
        ease: '0.625',
        easeInputs: [{ input: 'pressure', value: 1 }],
        votesToWin: 1_200,
      });
      return row.id;
    };
    const incumbentElection = await election('2024-11-05', true);
    const newcomerElection = await election('2023-11-07', true);
    const noWinnerElection = await election('2022-11-08', true);
    const uncertifiedElection = await election('2021-11-02', false);
    const incumbent = await insertPerson(db);
    await insertOfficeholder(db, {
      officeId: easeOffice.id,
      personId: incumbent.id,
      since: '2020-01-01',
      until: null,
    });
    await insertCandidacy(db, {
      electionId: incumbentElection,
      personId: incumbent.id,
      status: 'won',
    });
    const newcomer = await insertPerson(db);
    // A past holder whose term ended before taken_on counts as a newcomer.
    await insertOfficeholder(db, {
      officeId: easeOffice.id,
      personId: newcomer.id,
      since: '2010-01-01',
      until: '2014-01-01',
    });
    await insertCandidacy(db, {
      electionId: newcomerElection,
      personId: newcomer.id,
      status: 'won',
    });
    await insertCandidacy(db, { electionId: noWinnerElection, status: 'lost' });
    await insertCandidacy(db, { electionId: uncertifiedElection, status: 'won' });

    // Matcher: one decided filing, one undecided, one decided result.
    await insertUnmatchedFiling(db, {
      features: { name_score: 0.9 },
      resolution: 'matched',
      resolvedAt: new Date(),
    });
    await insertUnmatchedFiling(db);
    await insertUnmatchedFiling(db, {
      kind: 'result',
      features: { name_score: 0.1 },
      resolution: 'rejected',
      resolvedAt: new Date(),
    });

    // Search: one query five times in mixed case, one four times.
    for (const query of [
      'Fixture Mayor',
      'fixture mayor',
      'FIXTURE MAYOR',
      'fixture Mayor',
      'fixture mayor',
    ]) {
      await insertSearchLogRow(db, {
        query,
        resultOfficeIds: [office.id],
        clickedOfficeId: office.id,
      });
    }
    for (let i = 0; i < 4; i += 1) {
      await insertSearchLogRow(db, { query: 'fixture council' });
    }

    expect((await runExport()).outcome).toBe('completed');
    const read = await readExport();

    const [stored] = await db.execute<{ geometry_quality: string }>(
      sql`select geometry_quality from districts where id = ${district.id}::uuid`,
      'objects',
    );
    const votes = (read.files['votes.ndjson.gz'] ?? []).filter(
      (line) => line.office_id === office.id,
    );
    expect(votes).toEqual([
      {
        office_id: office.id,
        office_type_id: type.id,
        state: office.state,
        election_date: '2025-11-04',
        kind: result.kind,
        turnout_class: result.turnoutClass,
        electorate_kind: type.electorate,
        total_votes: 900,
        winner_votes: 500,
        margin_votes: 100,
        contested: true,
        certified: true,
        seats: 3,
        seats_up_next: 2,
        electorate: 1_234,
        population: 52_000,
        population_18: 40_100,
        geometry_quality: stored?.geometry_quality,
      },
    ]);

    expect(
      (read.files['votes.ndjson.gz'] ?? [])
        .filter((line) => [unknownSeats.id, placeholder.id].includes(String(line.office_id)))
        .map((line) => line.seats),
    ).toEqual([null, null]);
    // The votes on a ward are no share of the whole office's voters.
    expect(
      (read.files['votes.ndjson.gz'] ?? [])
        .filter((line) => line.office_id === wards.id)
        .map((line) => [line.contested, line.total_votes, line.winner_votes, line.margin_votes])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      [false, null, null, null],
      [null, null, null, null],
      [true, 800, 500, 200],
    ]);

    const ease = read.files['ease.ndjson.gz'] ?? [];
    const easeOf = (electionId: string): Line | undefined =>
      ease.find((line) => line.election_id === electionId);
    expect(easeOf(incumbentElection)).toEqual({
      office_id: easeOffice.id,
      election_id: incumbentElection,
      taken_on: '2024-09-01',
      ease: 0.625,
      ease_inputs: [{ input: 'pressure', value: 1 }],
      votes_to_win: 1_200,
      newcomer_won: false,
    });
    expect(easeOf(newcomerElection)?.newcomer_won).toBe(true);
    expect(easeOf(noWinnerElection)?.newcomer_won).toBeNull();
    expect(easeOf(uncertifiedElection)).toBeUndefined();
    expect(ease).toHaveLength(3);

    expect(read.files['matcher.ndjson.gz']).toEqual([
      { features: { name_score: 0.9 }, resolution: 'matched' },
    ]);

    const search = read.files['search.ndjson.gz'] ?? [];
    expect(search).toHaveLength(5);
    expect(search.map((line) => line.query)).toEqual([
      'Fixture Mayor',
      'fixture mayor',
      'FIXTURE MAYOR',
      'fixture Mayor',
      'fixture mayor',
    ]);
    expect(search[0]).toEqual({
      query: 'Fixture Mayor',
      power_scores: null,
      result_office_ids: [office.id],
      clicked_office_id: office.id,
      day: new Date().toISOString().slice(0, 10),
      best_power_score: 0,
      result_count: 1,
      question: 0,
      results: [
        {
          rules_rank: 0,
          office_level: OFFICE_LEVEL_CODES[type.level],
          power_match: 0,
          power_relevance: 0,
          log10_population: Math.log10(52_000),
          clicked: 1,
        },
      ],
    });
  });

  it('the same payload run twice', async () => {
    await seedExportFixture();
    expect((await runExport()).outcome).toBe('completed');
    expect((await runExport()).outcome).toBe('completed');
    const done = doneLines();
    expect(done).toHaveLength(2);
    const read = await readExport();
    expect(read.manifest.export_id).toBe(done[1]?.exportId);
    const keys = await listTestKeys('data', 'ml/exports/');
    expect(new Set(keys.map((key) => key.split('/')[2]))).toEqual(
      new Set([String(read.manifest.export_id)]),
    );
  });

  it('is idempotent', async () => {
    await seedExportFixture();
    expect((await runExport()).outcome).toBe('completed');
    const first = await readExport();
    expect((await runExport()).outcome).toBe('completed');
    const second = await readExport();

    expect(second.manifest.export_id).not.toBe(first.manifest.export_id);
    expect(second.files).toEqual(first.files);
    const keys = await listTestKeys('data', 'ml/exports/');
    expect(keys.every((key) => key.startsWith(second.prefix))).toBe(true);
  });

  it('a failed upload leaves the pointer', async () => {
    await seedExportFixture();
    expect((await runExport()).outcome).toBe('completed');
    const first = await readExport();

    const failed = await runExport(0, { storage: { data: await manifestFailingBucket() } });
    expect(failed.outcome).toBe('failed');
    expect(failed.error).toBeInstanceOf(FixtureFailure);
    const after = await readExport();
    expect(after.pointer).toEqual(first.pointer);
    const orphans = (await listTestKeys('data', 'ml/exports/')).filter(
      (key) => !key.startsWith(first.prefix),
    );
    expect(orphans).toHaveLength(5);

    captureLogs().clear();
    expect((await runExport()).outcome).toBe('completed');
    const third = await readExport();
    const remaining = await listTestKeys('data', 'ml/exports/');
    expect(remaining.every((key) => key.startsWith(third.prefix))).toBe(true);
    expect(doneLines()[0]?.deletedObjects).toBe(11);
  });

  it('the salt is dropped', async () => {
    await seedExportFixture();
    const salt = new Uint8Array(32).fill(1);
    expect(
      (
        await runJob(
          createMlExportJob(() => salt),
          {},
        )
      ).outcome,
    ).toBe('completed');
    expect([...salt].every((byte) => byte === 0)).toBe(true);

    const thrown = new Uint8Array(32).fill(1);
    const failed = await runJob(
      createMlExportJob(() => thrown),
      {},
      {
        storage: { data: await missingDataBucket() },
      },
    );
    expect(failed.outcome).toBe('failed');
    expect([...thrown].every((byte) => byte === 0)).toBe(true);
  });

  it('a shutdown stops the run for a retry', async () => {
    await seedExportFixture();
    const controller = new AbortController();
    controller.abort();
    const salt = new Uint8Array(32).fill(1);
    const stopped = await runJob(
      createMlExportJob(() => salt),
      {},
      { signal: controller.signal },
    );
    expect(stopped.outcome).toBe('failed');
    expect(stopped.error).toBeInstanceOf(RetryableJobError);
    expect([...salt].every((byte) => byte === 0)).toBe(true);
    expect(await getTestObject('data', 'ml/latest.json')).toBeNull();
  });

  it('a payload that is not empty is refused for good', async () => {
    const extra: Record<string, unknown> = { x: 1 };
    const result = await runJob(createMlExportJob(salted(0)), extra as JobPayload<'ml.export'>);
    expect(result.outcome).toBe('permanent');
    expect(await getTestObject('data', 'ml/latest.json')).toBeNull();
  });

  it('no event value in the logs', async () => {
    const fixture = await seedExportFixture();
    expect((await runExport()).outcome).toBe('completed');
    const done = doneLines();
    expect(done).toHaveLength(1);
    expect(Object.keys(done[0] ?? {})).toEqual(
      expect.arrayContaining([
        'exportId',
        'feedRows',
        'votesRows',
        'easeRows',
        'matcherRows',
        'searchRows',
        'deletedObjects',
      ]),
    );
    expect(done[0]?.feedRows).toBe(3);
    for (const name of ['votesRows', 'easeRows', 'matcherRows', 'searchRows', 'deletedObjects']) {
      expect(done[0]?.[name], name).toBe(0);
    }

    const key = groupKeyOf(0);
    const values = [
      marker(),
      exportGroupId(key, fixture.a.user.id),
      exportGroupId(key, fixture.a.snapshotId),
      exportGroupId(key, fixture.a.sessionId),
      fixture.a.snapshotId,
      fixture.a.sessionId,
      fixture.a.post,
      fixture.a.office,
      ...[fixture.a, fixture.b, fixture.c, fixture.d].flatMap((seeded) => [
        seeded.user.id,
        seeded.user.handle ?? marker(),
      ]),
    ];
    const lines = captureLogs().lines;
    expect(lines.length).toBeGreaterThan(0);
    for (const value of values) {
      expect(
        lines.some((line) => line.raw.includes(value)),
        value,
      ).toBe(false);
    }
  });

  it('a message marker appears in no exported byte', async () => {
    const fixture = await seedExportFixture();
    const db = getTestDb();
    const a = fixture.a.user;
    const b = fixture.b.user;
    // Message text in all three stores: two messages, the preview and a report's window.
    const c = await insertConversation(db, { users: [a.id, b.id] });
    const m1 = await insertMessage(db, { conversationId: c.id, senderId: a.id });
    const m2 = await insertMessage(db, { conversationId: c.id, senderId: b.id });
    const reportId = await db.transaction(async (tx) => {
      const report = await insertReport(tx, {
        reporterId: b.id,
        targetType: 'message',
        targetId: m1.id,
      });
      await attachReportContext(tx, {
        reportId: report.id,
        reporterId: b.id,
        conversationId: c.id,
        anchorMessageId: m1.id,
        kind: 'message',
      });
      return report.id;
    });

    // Positive control, read raw (this is a test file).
    const bodies = await db.execute<{ body: string | null }>(
      sql`select body from messages where id = any(${sql.param([m1.id, m2.id])}::uuid[])`,
      'objects',
    );
    const [preview] = await db.execute<{ last_preview: string | null }>(
      sql`select last_preview from conversations where id = ${c.id}::uuid`,
      'objects',
    );
    const [context] = await db.execute<{ context: string | null }>(
      sql`select context::text as context from reports where id = ${reportId}::uuid`,
      'objects',
    );
    const stored = [
      ...bodies.map((row) => row.body ?? ''),
      preview?.last_preview ?? '',
      context?.context ?? '',
    ];
    expect(stored, 'fixture holds no message marker').toHaveLength(4);
    for (const value of stored) {
      expect(value.includes(marker()), 'fixture holds no message marker').toBe(true);
    }

    // One run.
    expect((await runExport()).outcome).toBe('completed');
    const pointerText = await objectText('ml/latest.json');
    const prefix = String(asRecord(JSON.parse(pointerText)).prefix);
    const keys = await listTestKeys('data', prefix);
    expect(keys.map((key) => key.slice(prefix.length)).sort()).toEqual(
      [...EXPORT_FILE_NAMES, 'manifest.json'].sort(),
    );
    const objects: Array<[string, string]> = [['ml/latest.json', pointerText]];
    for (const key of keys) {
      objects.push([key, await objectText(key)]);
    }
    expect(linesOf(await objectText(`${prefix}feed.ndjson.gz`)).length).toBeGreaterThan(0);

    // No exported byte holds the marker, the message text or an id of the conversation's rows.
    const values: Array<[string, string]> = [
      ['marker', marker()],
      ['message text', `Fixture message ${marker()}`],
      ['conversation id', c.id],
      ['message id', m1.id],
      ['message id', m2.id],
      ['report id', reportId],
    ];
    for (const [key, text] of objects) {
      for (const [kind, value] of values) {
        expect(text.includes(value), `${key} holds a ${kind}`).toBe(false);
      }
    }
  });
});
