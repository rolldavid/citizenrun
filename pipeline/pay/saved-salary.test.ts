import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { loadOwnerSaves } from '../lib/data-files-owner-saves.ts';
import { loadSources } from '../lib/data-files.ts';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../owner-saves/match.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { groundCited } from '../templates/ground.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { NC_SALARY_ISSUE } from './appropriations.ts';
import { loadStatutePayFile } from './data-files.ts';
import * as salary from './saved-salary.ts';

const url = salary.MO_SALARY_ISSUE;
const id = 'mo-register-elected-salaries';
const digest = '6ca9d0d64f6b61e808b683662fc951e73047ef68f1ffebc6161f3b6c71ea6f12';
const savedAt = '2026-12-20T18:49:15.822Z';
const now = new Date('2027-01-15T23:00:00.000Z');
const local = { kind: 'disallowed', reason: 'local_only' } as const;
const quote = 'The published salary is one thousand dollars per year.';
const nodes = [{ path: 'office.pay', node: { source_url: url, quote, citation: 'Fixture' } }];

function context(answer: FakeAnswer = local) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, { [url]: answer });
  return fixtureContext({ bucket, fetcher, now });
}

async function indexed(overrides: Partial<OwnerSaveEntry> = {}) {
  const ctx = context();
  const save: OwnerSaveEntry = {
    version: 1,
    save_id: saveIdOf(digest),
    folder: 'mo',
    name: 'v51n23.pdf',
    item_id: id,
    sha256: digest,
    bytes: 4_925_466,
    content_type: 'application/pdf',
    saved_at: savedAt,
    via: 'folder',
    seeded: null,
    seed_error: null,
    ...overrides,
  };
  await writeOwnerSavesIndex(
    ctx,
    buildOwnerSavesIndex({ now, previous: null, saves: [save], unmatched: [] }),
  );
  return ctx;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Missouri FY27 pay schedules', () => {
  it('ties the saved file to the registered URL for every cited rate', async () => {
    const item = matchSave('mo', 'v51n23.pdf', await loadOwnerSaves());
    expect(item).toMatchObject({
      id,
      url,
      state: 'MO',
      seed: { kind: 'none' },
      consumer: { workflow: 'pipeline-base.yml', job: 'pay' },
    });
    expect((await loadSources()).find((s) => s.id === id)).toMatchObject({ owner_item: id, url });
    const file = await loadStatutePayFile('MO');
    expect(file?.entries.filter((e) => e.pay?.source_url === url)).toHaveLength(7);
  });

  it('refuses another edition, source, date or scope before opening any file', async () => {
    for (const invalid of [
      { item_id: null },
      { name: 'other.pdf' },
      { sha256: '0'.repeat(64) },
      { saved_at: '2026-11-30T14:00:00.000Z' },
      { saved_at: '2027-03-01T00:00:00.000Z' },
    ]) {
      const ctx = await indexed(invalid);
      const head = vi.spyOn(ctx.bucket, 'head');
      expect(await salary.savedSalaryText(ctx, 'MO', url, null)).toBeNull();
      expect(head).not.toHaveBeenCalled();
    }
    const ctx = await indexed();
    const head = vi.spyOn(ctx.bucket, 'head');
    expect(await salary.savedSalaryText(ctx, 'MO', url, now.toISOString())).toBeNull();
    expect(await salary.savedSalaryText(ctx, 'KS', url, null)).toBeNull();
    expect(await salary.savedSalaryText(ctx, 'MO', url + '?other', null)).toBeNull();
    expect(
      await salary.savedSalaryText({ ...ctx, today: '2027-07-01' }, 'MO', url, null),
    ).toBeNull();
    expect(head).not.toHaveBeenCalled();
  });

  it('rejects a missing, truncated or substituted object even with a matching sidecar', async () => {
    const ctx = await indexed();
    const key = bucketKeys.ownerSave('mo', saveIdOf(digest), 'pdf');
    expect(await salary.savedSalaryText(ctx, 'MO', url, null)).toBeNull();
    for (const size of [2, 4_925_466]) {
      await ctx.bucket.putBytes(key, new Uint8Array(size), 'application/pdf');
      expect(await salary.savedSalaryText(ctx, 'MO', url, null)).toBeNull();
    }
  });

  it('checks the actual text and retains the saved date across both readers', async () => {
    const ctx = context();
    const entries = (await loadStatutePayFile('MO'))?.entries ?? [];
    const text = quote + ' ' + (entries[0]?.pay?.quote ?? '');
    vi.spyOn(salary, 'savedSalaryText').mockResolvedValue({ text, savedAt });
    const marks = await groundCited(ctx, nodes, { state: 'MO', previous: null });
    expect(marks['office.pay']).toMatchObject({ grounded: true, checked_at: savedAt });
    const result = await groundStatutes(ctx, 'MO', entries, { rows: [], pages: [] });
    expect(result.pages).toMatchObject([{ checked_at: savedAt, etag: null, last_modified: null }]);
    expect(result.rows.filter((r) => r.grounded.pay?.grounded)).toHaveLength(1);
    const schedule = result.rows.filter((r) => r.pay?.source_url === url);
    expect(schedule).toHaveLength(7);
    expect(schedule.every((r) => r.grounded.pay?.checked_at === savedAt)).toBe(true);
    // School-board service comes from a separate statute, outside the saved salary issue.
    const board = result.rows.find((r) => r.key === 'ordinary-school-board-membership');
    expect(board).toBeDefined();
    expect(board?.grounded.pay?.checked_at).not.toBe(savedAt);
    expect(board?.grounded.pay?.grounded).not.toBe(true);
    // Both 65.230 schedules have five independent proofs each, and the three
    // special-district pay_max entries cite separate statutes. None can
    // be verified with the saved judicial issue.
    const meetings = result.rows.filter((r) => r.service_schedule);
    expect(meetings).toHaveLength(2);
    expect(meetings.every((r) => Object.values(r.grounded).every((m) => !m.grounded))).toBe(true);
    expect(result.counts).toMatchObject({ statute_saved: 1, statute_quote_ungrounded: 92 });
  });

  it('retains a newer negative check through repeated local-only responses', async () => {
    const ctx = await indexed();
    const head = vi.spyOn(ctx.bucket, 'head');
    const mark = {
      grounded: false,
      checked_at: now.toISOString(),
      text_sha256: '1'.repeat(64),
      reason: 'not_found',
    } as const;
    const previous = { 'office.pay': { ...mark, quote, source_url: url } };
    for (let attempt = 0; attempt < 2; attempt++) {
      const marks = await groundCited(ctx, nodes, { state: 'MO', previous });
      expect(marks['office.pay']).toEqual(mark);
      Object.assign(previous['office.pay'], marks['office.pay']);
    }
    expect(head).not.toHaveBeenCalled();
  });

  it('never substitutes saved evidence for a changed, challenged or forbidden response', async () => {
    const read = vi.spyOn(salary, 'savedSalaryText');
    const entries = (await loadStatutePayFile('MO'))?.entries ?? [];
    for (const answer of [
      { body: 'Updated schedule.', contentType: 'text/plain' },
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'disallowed', reason: 'terms_unread' },
      { kind: 'challenge', status: 403 },
    ] as const) {
      const ctx = context(answer);
      const marks = await groundCited(ctx, nodes, { state: 'MO', previous: null });
      expect(marks['office.pay']?.grounded).toBe(false);
      const result = await groundStatutes(ctx, 'MO', entries, { rows: [], pages: [] });
      expect(result.rows.some((r) => r.grounded.pay?.grounded)).toBe(false);
    }
    expect(read).not.toHaveBeenCalled();
  });
});

describe('North Carolina session law, FY2027 court schedules', () => {
  const item = 'nc-sl2026-41-salaries';
  const sha256 = '4780ef2624788c234a79af78ae19900e8fb14ca0d9ca10d79dbdb1d2bba33034';
  const ncSave = {
    folder: 'nc',
    name: 'sl2026-41.pdf',
    item_id: item,
    sha256,
    save_id: saveIdOf(sha256),
    bytes: 4_383_182,
  };
  it('pins the full edition and refuses newer checks, mismatched files and expired use', async () => {
    expect(matchSave('nc', ncSave.name, await loadOwnerSaves())).toMatchObject({
      id: item,
      state: 'NC',
      url: NC_SALARY_ISSUE,
      seed: { kind: 'none' },
      consumer: { workflow: 'pipeline-base.yml', job: 'pay' },
    });
    expect((await loadSources()).find((s) => s.id === item)).toMatchObject({
      owner_item: item,
      url: NC_SALARY_ISSUE,
    });
    const ctx = await indexed(ncSave);
    const head = vi.spyOn(ctx.bucket, 'head');
    expect(await salary.savedSalaryText(ctx, 'NC', NC_SALARY_ISSUE, now.toISOString())).toBeNull();
    expect(await salary.savedSalaryText(ctx, 'MI', NC_SALARY_ISSUE, null)).toBeNull();
    expect(
      await salary.savedSalaryText({ ...ctx, today: '2027-07-01' }, 'NC', NC_SALARY_ISSUE, null),
    ).toBeNull();
    expect(head).not.toHaveBeenCalled();
    const object = bucketKeys.ownerSave('nc', ncSave.save_id, 'pdf');
    await ctx.bucket.putBytes(object, new Uint8Array(ncSave.bytes), 'application/pdf');
    expect(await salary.savedSalaryText(ctx, 'NC', NC_SALARY_ISSUE, null)).toBeNull();
    expect(head).toHaveBeenCalledWith(object);
  });
  it('uses the original check time and grounds each quote only after a missing network response', async () => {
    const entries = ((await loadStatutePayFile('NC'))?.entries ?? []).filter(
      (r) => r.pay?.source_url === NC_SALARY_ISSUE,
    );
    expect(entries).toHaveLength(3);
    const read = vi.spyOn(salary, 'savedSalaryText').mockResolvedValue({
      text: entries
        .slice(0, 2)
        .map((r) => r.pay?.quote)
        .join(' '),
      savedAt,
    });
    for (const answer of [
      { body: 'Changed schedule.', contentType: 'text/plain' },
      { kind: 'error', reason: 'http_status', status: 403 },
      { kind: 'error', reason: 'network', status: 503 },
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'challenge', status: 403 },
      { kind: 'error', reason: 'network', status: null },
    ] as const) {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, { [NC_SALARY_ISSUE]: answer });
      const ctx = fixtureContext({ bucket, fetcher, now });
      const result = await groundStatutes(ctx, 'NC', entries, { rows: [], pages: [] });
      if (
        'kind' in answer &&
        answer.kind === 'error' &&
        answer.reason === 'network' &&
        answer.status === null
      ) {
        expect(read).toHaveBeenCalledWith(ctx, 'NC', NC_SALARY_ISSUE, null);
        expect(result.counts).toMatchObject({ statute_saved: 1, statute_quote_ungrounded: 2 });
        expect(result.rows.filter((r) => r.grounded.pay?.grounded)).toHaveLength(2);
        expect(result.rows.every((r) => r.grounded.pay?.checked_at === savedAt)).toBe(true);
      } else expect(read).not.toHaveBeenCalled();
    }
  });
});
