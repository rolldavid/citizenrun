import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeManifest, writeOpenMarker } from './batch-files.ts';
import { writeFindings } from './findings-file.ts';
import {
  QueueEntrySchema,
  QueueUnionMismatch,
  combineEntries,
  compareQueue,
  findingsExist,
  inFlightKeys,
  mergeIncoming,
  mergedQueue,
  queueKey,
  readQueue,
  unionEntries,
  writeIncoming,
  writeQueue,
} from './queue.ts';
import type { QueueEntry } from './queue.ts';
import { fixtureEntry, fixtureFindingsFile, quietLog } from './queue.fixtures.ts';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);
const HASH_D = 'd'.repeat(64);
const HASH_E = 'e'.repeat(64);

function boardRef(ref: string, key: string, label: string) {
  return { ref, kind: 'office' as const, key, label };
}

describe('queue order', () => {
  it('orders by urgency, then population, then hash', () => {
    const e1 = fixtureEntry({ text_sha256: HASH_C, urgency_days: 3, population: 10 });
    const e2 = fixtureEntry({ text_sha256: HASH_B, urgency_days: 3, population: 500 });
    const e3 = fixtureEntry({ text_sha256: HASH_D, urgency_days: null, population: 9_999 });
    const e4 = fixtureEntry({ text_sha256: HASH_E, urgency_days: 40, population: null });
    const e5 = fixtureEntry({ text_sha256: HASH_A, urgency_days: 3, population: 500 });
    const sorted = [e1, e2, e3, e4, e5].sort(compareQueue);
    expect(sorted).toEqual([e5, e2, e1, e4, e3]);
  });

  it('puts pass A before pass B of one text', () => {
    const a = fixtureEntry({ text_sha256: HASH_A, pass: 'A' });
    const b = fixtureEntry({ text_sha256: HASH_A, pass: 'B' });
    expect([b, a].sort(compareQueue)).toEqual([a, b]);
  });

  it('resubmitted entries come first', () => {
    const urgent = fixtureEntry({ text_sha256: HASH_A, urgency_days: 0, population: 1_000_000 });
    const resubmitted = fixtureEntry({
      text_sha256: HASH_B,
      urgency_days: null,
      population: null,
      resubmit: true,
    });
    expect([urgent, resubmitted].sort(compareQueue)).toEqual([resubmitted, urgent]);
  });

  it('sorts pages with detected names strictly ahead of pages without names', () => {
    const emptyHighUrgency = fixtureEntry({
      text_sha256: HASH_A,
      urgency_days: 0,
      population: 1_000_000,
      has_names: false,
    });
    const unknownPage = fixtureEntry({
      text_sha256: HASH_B,
      urgency_days: 1,
      population: 500_000,
    });
    const namedLowerUrgency = fixtureEntry({
      text_sha256: HASH_C,
      urgency_days: 30,
      population: 500,
      has_names: true,
    });
    expect([emptyHighUrgency, unknownPage, namedLowerUrgency].sort(compareQueue)).toEqual([
      namedLowerUrgency,
      unknownPage,
      emptyHighUrgency,
    ]);
    // Unioning a named entry with an unnamed entry keeps has_names: true.
    expect(
      unionEntries(
        fixtureEntry({ text_sha256: HASH_A, has_names: false }),
        fixtureEntry({ text_sha256: HASH_A, has_names: true }),
      ).has_names,
    ).toBe(true);
  });
});

describe('union', () => {
  const first = fixtureEntry({
    text_sha256: HASH_A,
    jurisdiction_keys: ['census:000001'],
    refs: [boardRef('o1', 'fixture-b', 'Fixture B board, Fixture County, 3 seats')],
    fields: ['seats'],
    urgency_days: 10,
    population: 100,
    est_input_tokens: 1000,
    enqueued_at: '2026-11-18T10:00:00.000Z',
  });
  const second = fixtureEntry({
    text_sha256: HASH_A,
    url: 'https://fixture.example.gov/zz/boards-new',
    jurisdiction_keys: ['census:000002'],
    refs: [boardRef('o1', 'fixture-a', 'Fixture A board, Fixture County, 5 seats')],
    fields: ['seats', 'pay_amount'],
    urgency_days: 5,
    population: 900,
    est_input_tokens: 900,
    enqueued_at: '2026-11-19T10:00:00.000Z',
  });

  it('union keeps one entry per text and pass with every jurisdiction and renumbered refs', async () => {
    const bucket = createMemoryBucket();
    await writeQueue(bucket, [first]);
    await writeIncoming(bucket, 'ZZ', 'run-2', [second]);
    const counts = await mergeIncoming(bucket, quietLog());
    expect(counts).toEqual({ files: 1, merged: 1, skippedDone: 0 });
    const queue = await readQueue(bucket);
    expect(queue).toHaveLength(1);
    const merged = queue[0];
    expect(merged?.jurisdiction_keys).toEqual(['census:000001', 'census:000002']);
    expect(merged?.refs).toEqual([
      boardRef('o1', 'fixture-a', 'Fixture A board, Fixture County, 5 seats'),
      boardRef('o2', 'fixture-b', 'Fixture B board, Fixture County, 3 seats'),
    ]);
    expect(merged?.fields).toEqual(['pay_amount', 'seats']);
    expect(merged?.urgency_days).toBe(5);
    expect(merged?.population).toBe(900);
    expect(merged?.enqueued_at).toBe('2026-11-19T10:00:00.000Z');
    expect(merged?.url).toBe('https://fixture.example.gov/zz/boards-new');
    // The larger estimate (1,000) plus the lines the other entry adds, at 2.5 characters a token:
    // the new ref, the new ref's two fields and the old ref's new field.
    const added =
      'o1: Fixture A board, Fixture County, 5 seats\n'.length +
      'o1.pay_amount: dollars, digits with optional cents (52941.00)\n'.length +
      'o1.seats: integer\n'.length +
      'o2.pay_amount: dollars, digits with optional cents (52941.00)\n'.length;
    expect(merged?.est_input_tokens).toBe(1000 + Math.ceil(added / 2.5));
  });

  it('keeps nulls only when both are null and the flags of either', () => {
    const merged = unionEntries(
      { ...first, urgency_days: null, population: null, resubmit: true },
      { ...second, urgency_days: null, population: 7, not_before: '2026-12-01' },
    );
    expect(merged.urgency_days).toBeNull();
    expect(merged.population).toBe(7);
    expect(merged.resubmit).toBe(true);
    expect(merged.not_before).toBe('2026-12-01');
    expect(QueueEntrySchema.safeParse(merged).success).toBe(true);
  });

  it('pass B is replaced, not renumbered', () => {
    const older = fixtureEntry({
      text_sha256: HASH_A,
      pass: 'B',
      refs: [boardRef('o2', 'fixture-b', 'Fixture B board, Fixture County, 3 seats')],
      fields: ['pay_amount'],
      enqueued_at: '2026-11-18T10:00:00.000Z',
    });
    const newer = fixtureEntry({
      text_sha256: HASH_A,
      pass: 'B',
      refs: [boardRef('o3', 'fixture-c', 'Fixture C board, Fixture County, 7 seats')],
      fields: ['filing_fee'],
      enqueued_at: '2026-11-19T10:00:00.000Z',
    });
    expect(unionEntries(older, newer)).toEqual(newer);
    expect(unionEntries(newer, older)).toEqual(newer);
  });

  it('refuses entries of different texts, passes, contents or states', () => {
    expect(() => unionEntries(first, { ...second, text_sha256: HASH_B })).toThrow(
      QueueUnionMismatch,
    );
    expect(() => unionEntries(first, { ...second, pass: 'B' })).toThrow(QueueUnionMismatch);
    expect(() => unionEntries(first, { ...second, content: 'pdf' })).toThrow(QueueUnionMismatch);
    expect(() => unionEntries(first, { ...second, state: 'YY' })).toThrow(QueueUnionMismatch);
  });

  it('names each attribute that differs', () => {
    const mismatchOf = (b: QueueEntry): QueueUnionMismatch | null => {
      try {
        unionEntries(first, b);
        return null;
      } catch (error) {
        return error instanceof QueueUnionMismatch ? error : null;
      }
    };
    expect(mismatchOf({ ...second, state: 'YY' })?.differs).toEqual(['state']);
    const both = mismatchOf({ ...second, state: 'YY', content: 'pdf' });
    expect(both?.differs).toEqual(['content', 'state']);
    expect(both?.message).toContain('differ in content, state');
  });
});

describe('combineEntries', () => {
  it('gives the union, a refusal past the bounds, or the mismatch with what differs', () => {
    const queued = fixtureEntry({ text_sha256: HASH_A, state: 'YY' });
    const union = combineEntries(queued, fixtureEntry({ text_sha256: HASH_A, state: 'YY' }));
    expect(union).toEqual({ kind: 'union', entry: unionEntries(queued, queued) });
    const wide = fixtureEntry({
      text_sha256: HASH_A,
      state: 'YY',
      jurisdiction_keys: Array.from(
        { length: 50 },
        (_, i) => `census:${String(i + 100).padStart(6, '0')}`,
      ),
    });
    expect(combineEntries(queued, wide)).toEqual({ kind: 'refused' });
    expect(
      combineEntries(queued, fixtureEntry({ text_sha256: HASH_A, state: 'ZZ', content: 'pdf' })),
    ).toEqual({
      kind: 'mismatch',
      sample: {
        textHashPrefix: HASH_A.slice(0, 12),
        pass: 'A',
        differs: ['content', 'state'],
        queued: { state: 'YY', content: 'text' },
        incoming: { state: 'ZZ', content: 'pdf' },
      },
    });
  });
});

describe('merge', () => {
  it('merge skips an incoming entry whose findings exist', async () => {
    const bucket = createMemoryBucket();
    const entry = fixtureEntry({ text_sha256: HASH_A });
    await writeFindings(bucket, fixtureFindingsFile(entry));
    expect(await findingsExist(bucket, HASH_A, 'A')).toBe(true);
    expect(await findingsExist(bucket, HASH_A, 'B')).toBe(false);
    await writeIncoming(bucket, 'ZZ', 'run-1', [entry]);
    const counts = await mergeIncoming(bucket, quietLog());
    expect(counts).toEqual({ files: 1, merged: 0, skippedDone: 1 });
    expect(await readQueue(bucket)).toEqual([]);
  });

  it('truncated and invalid findings are retried up to the attempt cap and then treated as done', async () => {
    const bucket = createMemoryBucket();
    const cases: readonly (readonly [string, 'truncated' | 'invalid'])[] = [
      [HASH_A, 'truncated'],
      [HASH_B, 'invalid'],
    ];
    for (const [sha, status] of cases) {
      const entry = fixtureEntry({ text_sha256: sha });
      // Legacy file without attempt (treated as attempt 1) is retryable.
      await writeFindings(bucket, { ...fixtureFindingsFile(entry, []), status });
      expect(await findingsExist(bucket, sha, 'A')).toBe(false);
      // Explicit attempt 1 is retryable.
      await writeFindings(bucket, { ...fixtureFindingsFile(entry, []), status, attempt: 1 });
      expect(await findingsExist(bucket, sha, 'A')).toBe(false);
      // Attempt 2 hits the cap and is no longer retried.
      await writeFindings(bucket, { ...fixtureFindingsFile(entry, []), status, attempt: 2 });
      expect(await findingsExist(bucket, sha, 'A')).toBe(true);
    }
    // Pass B respects the same retryable status cap.
    const passBEntry = fixtureEntry({ text_sha256: HASH_C, pass: 'B' });
    await writeFindings(bucket, { ...fixtureFindingsFile(passBEntry, []), status: 'invalid' });
    expect(await findingsExist(bucket, HASH_C, 'B')).toBe(false);
    await writeFindings(bucket, {
      ...fixtureFindingsFile(passBEntry, []),
      status: 'invalid',
      attempt: 2,
    });
    expect(await findingsExist(bucket, HASH_C, 'B')).toBe(true);
  });

  it("merge deletes the incoming files it merged and writeIncoming removes the state's older files", async () => {
    const bucket = createMemoryBucket();
    const zz1 = fixtureEntry({ text_sha256: HASH_A });
    const zz2 = fixtureEntry({ text_sha256: HASH_B });
    const yy = fixtureEntry({ text_sha256: HASH_C, state: 'YY' });
    await writeIncoming(bucket, 'ZZ', 'run-1', [zz1]);
    await writeIncoming(bucket, 'YY', 'run-1', [yy]);
    await writeIncoming(bucket, 'ZZ', 'run-2', [zz1, zz2]);
    expect(bucket.keys().filter((key) => key.startsWith('pipeline-state/ai/incoming/'))).toEqual([
      bucketKeys.aiQueueIncoming('YY', 'run-1'),
      bucketKeys.aiQueueIncoming('ZZ', 'run-2'),
    ]);
    const { log, lines } = captureLogger();
    expect(await mergeIncoming(bucket, log)).toEqual({ files: 2, merged: 3, skippedDone: 0 });
    expect(bucket.keys().filter((key) => key.startsWith('pipeline-state/ai/incoming/'))).toEqual(
      [],
    );
    expect((await readQueue(bucket)).map(queueKey)).toEqual([
      `${HASH_A}|A`,
      `${HASH_B}|A`,
      `${HASH_C}|A`,
    ]);
    const merged = lines.find((line) => line.parsed.event === 'ai_queue.merged');
    expect(merged?.parsed).toMatchObject({ files: 2, merged: 3, skippedDone: 0 });
  });

  it('a second merge of the same files changes nothing', async () => {
    const bucket = createMemoryBucket();
    const entries: QueueEntry[] = [
      fixtureEntry({ text_sha256: HASH_A, jurisdiction_keys: ['census:000002'] }),
      fixtureEntry({ text_sha256: HASH_B }),
    ];
    await writeQueue(bucket, [fixtureEntry({ text_sha256: HASH_A })]);
    await writeIncoming(bucket, 'ZZ', 'run-1', entries);
    await mergeIncoming(bucket, quietLog());
    const once = await readQueue(bucket);
    // A crash between the queue write and the delete leaves the same file to merge again.
    await writeIncoming(bucket, 'ZZ', 'run-1', entries);
    await mergeIncoming(bucket, quietLog());
    expect(await readQueue(bucket)).toEqual(once);
    expect(await mergeIncoming(bucket, quietLog())).toEqual({
      files: 0,
      merged: 0,
      skippedDone: 0,
    });
    expect(await readQueue(bucket)).toEqual(once);
  });

  it('a text found in two states keeps the queued entry, merges the rest and logs the pair', async () => {
    const bucket = createMemoryBucket();
    const yy = fixtureEntry({ text_sha256: HASH_A, state: 'YY' });
    const zzShared = fixtureEntry({
      text_sha256: HASH_A,
      state: 'ZZ',
      jurisdiction_keys: ['census:000009'],
    });
    const zzOwn = fixtureEntry({ text_sha256: HASH_B, state: 'ZZ' });
    await writeIncoming(bucket, 'YY', 'run-1', [yy]);
    await writeIncoming(bucket, 'ZZ', 'run-1', [zzShared, zzOwn]);
    const { log, lines } = captureLogger();
    expect(await mergeIncoming(bucket, log)).toEqual({ files: 2, merged: 2, skippedDone: 0 });
    expect(await readQueue(bucket)).toEqual([yy, zzOwn].sort(compareQueue));
    expect(bucket.keys().filter((key) => key.startsWith('pipeline-state/ai/incoming/'))).toEqual(
      [],
    );
    const warned = lines.filter((line) => line.parsed.event === 'ai_queue.union_mismatch');
    expect(warned.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        level: 'warn',
        step: 'merge',
        entries: 1,
        samples: [
          {
            textHashPrefix: HASH_A.slice(0, 12),
            pass: 'A',
            differs: ['state'],
            queued: { state: 'YY', content: 'text' },
            incoming: { state: 'ZZ', content: 'text' },
          },
        ],
      }),
    ]);
    // The line names the pair and never the page: no URL, no label.
    expect(warned[0]?.raw).not.toContain(yy.url);
    expect(warned[0]?.raw).not.toContain(yy.refs[0]?.label ?? 'label');
    // A repeated merge of the same files is idempotent.
    const once = await readQueue(bucket);
    await writeIncoming(bucket, 'ZZ', 'run-1', [zzShared, zzOwn]);
    await mergeIncoming(bucket, quietLog());
    expect(await readQueue(bucket)).toEqual(once);
  });

  it('writes the queue in queue order and reads an absent queue as empty', async () => {
    const bucket = createMemoryBucket();
    expect(await readQueue(bucket)).toEqual([]);
    const late = fixtureEntry({ text_sha256: HASH_A, urgency_days: 50 });
    const soon = fixtureEntry({ text_sha256: HASH_B, urgency_days: 1 });
    await writeQueue(bucket, [late, soon]);
    expect(await readQueue(bucket)).toEqual([soon, late]);
  });

  it('refuses to write an entry outside the schema', async () => {
    const bucket = createMemoryBucket();
    await expect(
      writeQueue(bucket, [fixtureEntry({ est_input_tokens: 60_001 })]),
    ).rejects.toThrow();
    expect(bucket.keys()).toEqual([]);
  });
});

describe('change entries in the merge', () => {
  const office = boardRef('o1', 'fixture-b', 'Fixture B board, Fixture County, 3 seats');
  const contest = {
    ref: 'c1',
    kind: 'contest' as const,
    key: 'contest|2026-11-03|general|independent|jur:census:000001',
    label: '2026-11-03 general, independent filers',
  };

  it('change events and incoming files merge alike', async () => {
    const bucket = createMemoryBucket();
    // The crawl's incoming entry and the change entry of one unit: one queue entry, A's union.
    const crawled = fixtureEntry({
      text_sha256: HASH_A,
      refs: [office],
      fields: ['seats'],
      urgency_days: 12,
      enqueued_at: '2026-11-18T10:00:00.000Z',
    });
    const changed = fixtureEntry({
      text_sha256: HASH_A,
      refs: [office, { ...contest, ref: 'c1' }],
      fields: ['seats', 'filing_closes'],
      urgency_days: 0,
      enqueued_at: '2026-11-19T10:00:00.000Z',
      page_kind: 'notice',
    });
    await writeIncoming(bucket, 'ZZ', 'run-1', [crawled]);
    const { log, lines } = captureLogger();
    expect(await mergeIncoming(bucket, log, [changed])).toEqual({
      files: 1,
      merged: 2,
      skippedDone: 0,
    });
    const queue = await readQueue(bucket);
    expect(queue).toEqual([unionEntries(crawled, changed)]);
    expect(queue[0]).toMatchObject({
      refs: [office, contest],
      fields: ['seats', 'filing_closes'],
      urgency_days: 0,
      page_kind: 'notice',
    });
    expect(
      lines.find((line) => line.parsed.event === 'ai_queue.changes_merged')?.parsed,
    ).toMatchObject({ entries: 1, merged: 1, skippedInFlight: 0 });
    // The same change entry merged again changes nothing, with or without an incoming file.
    await mergeIncoming(bucket, quietLog(), [changed]);
    expect(await readQueue(bucket)).toEqual(queue);
  });

  it('a change entry alone writes the queue; one with current findings is skipped', async () => {
    const bucket = createMemoryBucket();
    const fresh = fixtureEntry({ text_sha256: HASH_B, page_kind: 'site' });
    const done = fixtureEntry({ text_sha256: HASH_C, page_kind: 'site' });
    await writeFindings(bucket, fixtureFindingsFile(done));
    expect(await mergeIncoming(bucket, quietLog(), [fresh, done])).toEqual({
      files: 0,
      merged: 1,
      skippedDone: 1,
    });
    expect(await readQueue(bucket)).toEqual([fresh]);
  });

  it('a change entry whose request is in flight is not merged again', async () => {
    const bucket = createMemoryBucket();
    const sent = fixtureEntry({ text_sha256: HASH_D, page_kind: 'notice' });
    const pending = fixtureEntry({ text_sha256: HASH_E, page_kind: 'notice' });
    const manifest = (entry: QueueEntry, batchId: string | null) => ({
      run_id: 'submit-1',
      created_at: '2026-11-20T13:47:00.000Z',
      purpose: 'extract' as const,
      model: 'claude-haiku-5-5',
      prompt_versions: { A: 'extract-v1' as const, B: 'second-pass-v1' as const },
      batch_id: batchId,
      items: [
        {
          custom_id: `${entry.text_sha256.slice(0, 40)}A`,
          text_sha256: entry.text_sha256,
          pass: 'A' as const,
          refs: entry.refs,
          fields: entry.fields,
          entry,
          reserved_micro_usd: 900,
        },
      ],
    });
    await writeManifest(
      bucket,
      bucketKeys.aiBatchManifest('msgbatch_open_1'),
      manifest(sent, 'msgbatch_open_1'),
    );
    await writeOpenMarker(bucket, {
      batch_id: 'msgbatch_open_1',
      created_at: '2026-11-20T13:47:00.000Z',
      purpose: 'extract',
      items: 1,
    });
    await writeManifest(
      bucket,
      bucketKeys.aiBatchPendingManifest('submit-2', 1),
      manifest(pending, null),
    );
    expect([...(await inFlightKeys(bucket))].sort()).toEqual([queueKey(sent), queueKey(pending)]);
    const fresh = fixtureEntry({ text_sha256: HASH_A, page_kind: 'notice' });
    const { log, lines } = captureLogger();
    const result = await mergedQueue(bucket, log, [sent, pending, fresh]);
    expect(result.queue).toEqual([fresh]);
    expect(result.changesMerged).toBe(1);
    expect(
      lines.find((line) => line.parsed.event === 'ai_queue.changes_merged')?.parsed,
    ).toMatchObject({ entries: 3, merged: 1, skippedInFlight: 2 });
  });

  it('a union keeps the page kind the urgent run looks for first', () => {
    const site = fixtureEntry({ text_sha256: HASH_A, page_kind: 'site' });
    const notice = fixtureEntry({ text_sha256: HASH_A, page_kind: 'notice' });
    const calendar = fixtureEntry({ text_sha256: HASH_A, page_kind: 'calendar' });
    const none = fixtureEntry({ text_sha256: HASH_A });
    expect(unionEntries(site, notice).page_kind).toBe('notice');
    expect(unionEntries(calendar, site).page_kind).toBe('calendar');
    expect(unionEntries(notice, calendar).page_kind).toBe('notice');
    expect(unionEntries(none, site).page_kind).toBe('site');
    expect('page_kind' in unionEntries(none, none)).toBe(false);
    expect(QueueEntrySchema.safeParse({ ...site, page_kind: 'statute' }).success).toBe(false);
  });
});
