import { BlockerKindSchema, OpsSnapshotSchema, newId } from '@citizenrun/shared';
import type { Blocker, OpsSnapshot, RunRecord } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  completeOwnerUpload,
  dataDigestFacts,
  getBlocker,
  ingestSnapshot,
  insertOwnerUpload,
  insertRunRecords,
  knownRunRecordIds,
  listBlockers,
  listScheduleRuns,
  listUploadsFor,
  markUploadCopied,
  markUploadFailed,
  newestSnapshotAt,
  setBlockerStatus,
} from './data-ops.ts';
import type { BlockerCursor, BlockerListFilter } from './data-ops.ts';
import { dataBlockers, dataOpsSnapshots, dataOwnerUploads } from './schema/data-ops.ts';
import { getTestDb, insertUser } from './testing/index.ts';

const T0 = new Date('2027-01-11T10:43:00.000Z');
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function at(base: Date, ms: number): Date {
  return new Date(base.getTime() + ms);
}

// A fixture blocker of `kind` keyed by `id`.
function blocker(key: string, overrides: Partial<Blocker> = {}): Blocker {
  const kind = BlockerKindSchema.parse(key.split(':')[0]);
  return {
    key,
    kind,
    state: 'ZZ',
    source_id: null,
    host: null,
    item_id: kind === 'owner_file' ? key.slice('owner_file:'.length) : null,
    title: `Fixture blocker ${key}`,
    reason: 'fixture',
    evidence: { from: kind === 'owner_file' ? 'owner_saves' : 'sources', since: null, count: null },
    action: kind === 'owner_file' ? 'owner_save' : 'permission_email',
    next_retry_at: null,
    url: null,
    save: null,
    auto_status: null,
    consumer: null,
    ...overrides,
  };
}

function snapshot(generatedAt: Date, blockers: readonly Blocker[]): OpsSnapshot {
  return OpsSnapshotSchema.parse({
    version: 1,
    generated_at: generatedAt.toISOString(),
    git_sha: null,
    schedules: [],
    sources: null,
    blockers,
    coverage: null,
    owner_saves: null,
  });
}

async function ingest(generatedAt: Date, blockers: readonly Blocker[]) {
  return getTestDb().transaction((tx) =>
    ingestSnapshot(tx, snapshot(generatedAt, blockers), generatedAt),
  );
}

async function row(key: string) {
  const found = await getBlocker(getTestDb(), key);
  if (found === null) {
    throw new Error(`no blocker ${key}`);
  }
  return found;
}

async function setStatus(
  key: string,
  status: Parameters<typeof setBlockerStatus>[1]['status'],
  expectedStatus: Parameters<typeof setBlockerStatus>[1]['expectedStatus'],
  adminId: string,
  extra: { emailedOn?: string | null; note?: string | null } = {},
) {
  return getTestDb().transaction((tx) =>
    setBlockerStatus(tx, { key, status, expectedStatus, adminId, now: T0, ...extra }),
  );
}

function runRecord(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    version: 1,
    record_id: newId(),
    run_id: 'fixture-run-1',
    workflow: 'pipeline-crawl.yml',
    job: 'crawl',
    trigger: 'schedule',
    command: 'crawl daily',
    scope: null,
    started_at: T0.toISOString(),
    finished_at: at(T0, 60_000).toISOString(),
    exit_code: 0,
    outcome: 'success',
    error_class: null,
    counts: { pages_checked: 3 },
    git_sha: null,
    ...overrides,
  };
}

const ALL: BlockerListFilter = { kind: null, state: null, status: null, cleared: 'false' };

describe('the data operations tables', () => {
  it('ingest keeps statuses', async () => {
    const admin = await insertUser(getTestDb());
    const first = await ingest(T0, [
      blocker('owner_file:zz-roster'),
      blocker('policy:fixture.example.test'),
    ]);
    expect(first).toMatchObject({ blockers: 2, added: 2, cleared: 0 });
    expect(
      await setStatus('owner_file:zz-roster', 'emailed', 'open', admin.id, {
        emailedOn: '2027-01-10',
      }),
    ).toMatchObject({ after: { status: 'emailed', emailedOn: '2027-01-10' } });
    expect(
      await setStatus('policy:fixture.example.test', 'emailed', 'open', admin.id, {
        emailedOn: '2027-01-09',
        note: 'Fixture note',
      }),
    ).not.toBe('stale');

    // A newer snapshot lists the owner file only: it keeps its status; the policy row clears.
    const second = await ingest(at(T0, DAY_MS), [
      blocker('owner_file:zz-roster', { title: 'Fixture blocker renamed' }),
    ]);
    expect(second).toMatchObject({ blockers: 1, added: 0, cleared: 1 });
    expect(await row('owner_file:zz-roster')).toMatchObject({
      status: 'emailed',
      emailedOn: '2027-01-10',
      statusSetBy: admin.id,
      title: 'Fixture blocker renamed',
      firstSeenAt: T0,
      lastSeenAt: at(T0, DAY_MS),
      clearedAt: null,
    });
    expect(await row('policy:fixture.example.test')).toMatchObject({
      status: 'emailed',
      clearedAt: at(T0, DAY_MS),
      lastSeenAt: T0,
    });

    // It returns: only its cleared_at reopens; its status, note and first sighting stay.
    const third = await ingest(at(T0, 2 * DAY_MS), [
      blocker('owner_file:zz-roster'),
      blocker('policy:fixture.example.test'),
    ]);
    expect(third).toMatchObject({ added: 0, cleared: 0 });
    expect(await row('policy:fixture.example.test')).toMatchObject({
      status: 'emailed',
      emailedOn: '2027-01-09',
      statusNote: 'Fixture note',
      clearedAt: null,
      firstSeenAt: T0,
      lastSeenAt: at(T0, 2 * DAY_MS),
    });
  });

  it('a snapshot no newer than the stored one changes nothing', async () => {
    expect(await ingest(T0, [blocker('policy:fixture.example.test')])).not.toBeNull();
    expect(await ingest(T0, [])).toBeNull();
    expect(await ingest(at(T0, -HOUR_MS), [])).toBeNull();
    expect(await newestSnapshotAt(getTestDb())).toEqual(T0);
    expect((await row('policy:fixture.example.test')).clearedAt).toBeNull();
    const [counted] = await getTestDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(dataOpsSnapshots);
    expect(counted?.n).toBe(1);
  });

  it('an empty snapshot clears every blocker', async () => {
    await ingest(T0, [blocker('policy:a.example.test'), blocker('technical:b.example.test')]);
    expect(await ingest(at(T0, HOUR_MS), [])).toMatchObject({ cleared: 2 });
    expect((await row('technical:b.example.test')).clearedAt).toEqual(at(T0, HOUR_MS));
  });

  it('R2', async () => {
    const admin = await insertUser(getTestDb());
    const keys = ['open', 'emailed', 'closed', 'loaded'].map((name) => `owner_file:zz-${name}`);
    await ingest(
      T0,
      keys.map((key) => blocker(key)),
    );
    await setStatus('owner_file:zz-emailed', 'emailed', 'open', admin.id, {
      emailedOn: '2027-01-10',
    });
    await setStatus('owner_file:zz-closed', 'closed', 'open', admin.id);
    await setStatus('owner_file:zz-loaded', 'loaded', 'open', admin.id);

    const result = await ingest(
      at(T0, DAY_MS),
      keys.map((key) => blocker(key, { auto_status: 'received' })),
    );
    expect(result).toMatchObject({ received: 2, loaded: 0 });
    expect((await row('owner_file:zz-open')).status).toBe('received');
    expect(await row('owner_file:zz-emailed')).toMatchObject({
      status: 'received',
      emailedOn: '2027-01-10',
      statusSetAt: at(T0, DAY_MS),
      statusSetBy: null,
    });
    // Never closed, never moved back from loaded.
    expect((await row('owner_file:zz-closed')).status).toBe('closed');
    expect(await row('owner_file:zz-loaded')).toMatchObject({
      status: 'loaded',
      statusSetBy: admin.id,
    });

    // A seeded save moves received on to loaded, and closed still stays.
    const later = await ingest(
      at(T0, 2 * DAY_MS),
      keys.map((key) => blocker(key, { auto_status: 'loaded' })),
    );
    expect(later).toMatchObject({ received: 0, loaded: 2 });
    expect((await row('owner_file:zz-open')).status).toBe('loaded');
    expect((await row('owner_file:zz-closed')).status).toBe('closed');
  });

  it('an item marked closed is closed on first insert only', async () => {
    const admin = await insertUser(getTestDb());
    await ingest(T0, [blocker('owner_file:zz-done', { auto_status: 'closed' })]);
    expect(await row('owner_file:zz-done')).toMatchObject({
      status: 'closed',
      statusSetAt: T0,
      statusSetBy: null,
    });
    await setStatus('owner_file:zz-done', 'open', 'closed', admin.id);
    await ingest(at(T0, DAY_MS), [blocker('owner_file:zz-done', { auto_status: 'closed' })]);
    expect((await row('owner_file:zz-done')).status).toBe('open');
  });

  it('a received status is never set on a blocker that is not an owner file', async () => {
    await ingest(T0, [blocker('policy:fixture.example.test', { auto_status: 'received' })]);
    expect((await row('policy:fixture.example.test')).status).toBe('open');
  });

  it('stale status write', async () => {
    const admin = await insertUser(getTestDb());
    await ingest(T0, [blocker('owner_file:zz-roster')]);
    const before = await row('owner_file:zz-roster');
    expect(await setStatus('owner_file:zz-roster', 'closed', 'emailed', admin.id)).toBe('stale');
    expect(await row('owner_file:zz-roster')).toEqual(before);
    expect(await setStatus('owner_file:zz-missing', 'closed', 'open', admin.id)).toBeNull();
  });

  it('a status write records the admin and keeps what it leaves out', async () => {
    const admin = await insertUser(getTestDb());
    await ingest(T0, [blocker('owner_file:zz-roster')]);
    const emailed = await setStatus('owner_file:zz-roster', 'emailed', 'open', admin.id, {
      emailedOn: '2027-01-10',
      note: 'Fixture note',
    });
    expect(emailed).toEqual({
      before: { status: 'open', emailedOn: null, note: null },
      after: { status: 'emailed', emailedOn: '2027-01-10', note: 'Fixture note' },
    });
    const received = await setStatus('owner_file:zz-roster', 'received', 'emailed', admin.id);
    expect(received).toMatchObject({
      after: { status: 'received', emailedOn: '2027-01-10', note: 'Fixture note' },
    });
    expect(await row('owner_file:zz-roster')).toMatchObject({
      statusSetAt: T0,
      statusSetBy: admin.id,
    });
    // An emailed status needs its date.
    await expect(
      setStatus('owner_file:zz-roster', 'emailed', 'received', admin.id, { emailedOn: null }),
    ).rejects.toThrow();
  });

  it('run records are stored once', async () => {
    const records = [runRecord(), runRecord({ outcome: 'failure', exit_code: 1 }), runRecord()];
    expect(await insertRunRecords(getTestDb(), records)).toBe(3);
    expect(await insertRunRecords(getTestDb(), records)).toBe(0);
    const known = await knownRunRecordIds(getTestDb(), [
      ...records.map((record) => record.record_id),
      newId(),
    ]);
    expect([...known].sort()).toEqual(records.map((record) => record.record_id).sort());
    const runs = await listScheduleRuns(getTestDb(), at(T0, -HOUR_MS));
    expect(runs).toHaveLength(3);
    expect(runs[0]).toMatchObject({
      workflow: 'pipeline-crawl.yml',
      job: 'crawl',
      trigger: 'schedule',
      startedAt: T0,
      counts: { pages_checked: 3 },
    });
    expect(await listScheduleRuns(getTestDb(), at(T0, HOUR_MS))).toEqual([]);
  });

  it('lists blockers in the order of kind, status, state and title, page by page', async () => {
    const admin = await insertUser(getTestDb());
    await ingest(T0, [
      blocker('unreachable:a.example.test', { state: 'AA' }),
      blocker('policy:b.example.test', { state: 'BB' }),
      blocker('policy:c.example.test', { state: null }),
      blocker('policy:d.example.test', { state: 'AA' }),
      blocker('owner_file:zz-two', { state: 'ZZ', title: 'B title' }),
      blocker('owner_file:zz-one', { state: 'ZZ', title: 'A title' }),
      blocker('missing_reader:zz-results', { state: 'ZZ' }),
      blocker('technical:e.example.test', { state: 'ZZ' }),
    ]);
    await setStatus('policy:d.example.test', 'emailed', 'open', admin.id, {
      emailedOn: '2027-01-10',
    });
    const keys: string[] = [];
    let cursor: BlockerCursor | null = null;
    for (let page = 0; page < 5; page += 1) {
      const result: Awaited<ReturnType<typeof listBlockers>> = await listBlockers(
        getTestDb(),
        ALL,
        cursor,
        3,
        T0,
      );
      keys.push(...result.rows.map((found) => found.key));
      cursor = result.next;
      if (cursor === null) {
        break;
      }
    }
    expect(keys).toEqual([
      'owner_file:zz-one',
      'owner_file:zz-two',
      'policy:b.example.test',
      'policy:c.example.test',
      'policy:d.example.test',
      'technical:e.example.test',
      'missing_reader:zz-results',
      'unreachable:a.example.test',
    ]);
    const policies = await listBlockers(
      getTestDb(),
      { ...ALL, kind: 'policy', state: 'AA' },
      null,
      10,
      T0,
    );
    expect(policies.rows.map((found) => found.key)).toEqual(['policy:d.example.test']);
    const emailed = await listBlockers(getTestDb(), { ...ALL, status: 'emailed' }, null, 10, T0);
    expect(emailed.rows.map((found) => found.key)).toEqual(['policy:d.example.test']);
    await expect(listBlockers(getTestDb(), ALL, null, 101, T0)).rejects.toThrow(RangeError);
  });

  it('the cleared filter adds the blockers cleared within a week', async () => {
    await ingest(at(T0, -10 * DAY_MS), [
      blocker('policy:old.example.test'),
      blocker('policy:recent.example.test'),
      blocker('policy:kept.example.test'),
    ]);
    await ingest(at(T0, -9 * DAY_MS), [
      blocker('policy:recent.example.test'),
      blocker('policy:kept.example.test'),
    ]);
    await ingest(at(T0, -DAY_MS), [blocker('policy:kept.example.test')]);
    const open = await listBlockers(getTestDb(), ALL, null, 10, T0);
    expect(open.rows.map((found) => found.key)).toEqual(['policy:kept.example.test']);
    const recent = await listBlockers(getTestDb(), { ...ALL, cleared: 'recent' }, null, 10, T0);
    expect(recent.rows.map((found) => found.key).sort()).toEqual([
      'policy:kept.example.test',
      'policy:recent.example.test',
    ]);
  });

  it('uploads are recorded, completed once, copied or failed once', async () => {
    const admin = await insertUser(getTestDb());
    await ingest(T0, [blocker('owner_file:zz-roster')]);
    const id = newId();
    const inserted = await getTestDb().transaction((tx) =>
      insertOwnerUpload(tx, {
        id,
        blockerKey: 'owner_file:zz-roster',
        folder: 'zz',
        fileName: 'fixture roster.pdf',
        contentType: 'application/pdf',
        declaredBytes: 10,
        mediaKey: `owner-saves/u-${id}.pdf`,
        uploadedBy: admin.id,
        now: T0,
      }),
    );
    expect(inserted).toMatchObject({ id, createdAt: T0, completedAt: null });
    const first = await getTestDb().transaction((tx) => completeOwnerUpload(tx, id, at(T0, 1000)));
    expect(first).toMatchObject({ completed: true, row: { completedAt: at(T0, 1000) } });
    const second = await getTestDb().transaction((tx) => completeOwnerUpload(tx, id, at(T0, 2000)));
    expect(second).toMatchObject({ completed: false, row: { completedAt: at(T0, 1000) } });
    expect(await getTestDb().transaction((tx) => completeOwnerUpload(tx, newId(), T0))).toBeNull();

    const listed = await listBlockers(getTestDb(), ALL, null, 10, T0);
    expect(listed.rows[0]?.uploadsWaiting).toBe(1);

    const copied = { id, dataKey: `owner-saves/zz/u-${id}.pdf`, sha256: 'a'.repeat(64), bytes: 10 };
    expect(await markUploadCopied(getTestDb(), { ...copied, now: at(T0, 3000) })).toBe(true);
    expect(await markUploadCopied(getTestDb(), { ...copied, now: at(T0, 4000) })).toBe(false);
    expect(await markUploadFailed(getTestDb(), id, 'copy_failed')).toBe(false);
    expect(await listUploadsFor(getTestDb(), 'owner_file:zz-roster')).toMatchObject([
      { id, copiedAt: at(T0, 3000), bytes: 10, failedReason: null },
    ]);
    expect((await listBlockers(getTestDb(), ALL, null, 10, T0)).rows[0]?.uploadsWaiting).toBe(0);

    // A blocker that leaves the table leaves its uploads unlinked.
    await getTestDb().delete(dataBlockers).where(eq(dataBlockers.key, 'owner_file:zz-roster'));
    const [unlinked] = await getTestDb()
      .select({ blockerKey: dataOwnerUploads.blockerKey })
      .from(dataOwnerUploads)
      .where(eq(dataOwnerUploads.id, id));
    expect(unlinked).toEqual({ blockerKey: null });
  });

  it("the digest's facts", async () => {
    const admin = await insertUser(getTestDb());
    const since = at(T0, -7 * DAY_MS);
    await ingest(at(since, -DAY_MS), [
      blocker('policy:gone.example.test'),
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => blocker(`owner_file:zz-item${String(n)}`)),
    ]);
    await setStatus('owner_file:zz-item7', 'emailed', 'open', admin.id, {
      emailedOn: '2027-01-02',
    });
    await setStatus('owner_file:zz-item6', 'closed', 'open', admin.id);
    await ingest(at(since, DAY_MS), [
      blocker('technical:new.example.test', { state: null }),
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => blocker(`owner_file:zz-item${String(n)}`)),
    ]);
    const facts = await dataDigestFacts(getTestDb(), since, 5);
    expect(facts.newBlockers).toEqual({
      total: 1,
      rows: [
        { kind: 'technical', state: null, title: 'Fixture blocker technical:new.example.test' },
      ],
    });
    expect(facts.cleared).toEqual({
      total: 1,
      rows: [{ kind: 'policy', state: 'ZZ', title: 'Fixture blocker policy:gone.example.test' }],
    });
    expect(facts.owner).toMatchObject({ open: 5, emailed: 1, received: 0 });
    expect(facts.owner.rows).toHaveLength(5);
    expect(facts.owner.rows.every((found) => found.status === 'open')).toBe(true);
    expect(facts.uploadsCopied).toEqual([]);
    // Nothing happened after a later `since`.
    const empty = await dataDigestFacts(getTestDb(), at(T0, DAY_MS), 5);
    expect(empty.newBlockers).toEqual({ total: 0, rows: [] });
    expect(empty.cleared).toEqual({ total: 0, rows: [] });
  });
});
