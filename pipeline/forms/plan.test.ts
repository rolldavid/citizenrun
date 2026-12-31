import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fixtureAcroForm } from './forms.fixtures.ts';
import type { FormEntry } from './collect.ts';
import {
  acquirePublisherLease,
  isLowerUrgencyForm,
  orderFormEntries,
  planFormShards,
  readFormCheckpoint,
  reconcileFormsPlan,
  releasePublisherLease,
  writeFormsPlan,
} from './plan.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { runStage } from '../lib/runner.ts';
import { makeS12Forms } from '../stages/s12-forms.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';

function entry(overrides: Partial<FormEntry> & { id: string; source_url: string }): FormEntry {
  return {
    id: overrides.id,
    kind: overrides.kind ?? 'declaration',
    title: overrides.title ?? `Fixture Form ${overrides.id}`,
    office_types: overrides.office_types ?? ['city-council'],
    jurisdiction_key: overrides.jurisdiction_key ?? null,
    ballot_line: overrides.ballot_line ?? null,
    source_url: overrides.source_url,
    field_map: overrides.field_map ?? null,
    ...(overrides.distribution === undefined ? {} : { distribution: overrides.distribution }),
    ...(overrides.past_sha256 === undefined ? {} : { past_sha256: overrides.past_sha256 }),
  };
}

describe('filing forms sharding, publisher leases, checkpointing and reconciliation', () => {
  it('groups shared-publisher states on one shard, balances by observed runtime, and preserves daily coverage', () => {
    const plan = planFormShards(
      [
        {
          state: 'NJ',
          observedSeconds: 600,
          nearestCloseOn: '2027-03-01',
          oldestCheckedAt: null,
          entries: [
            entry({
              id: 'nj-declaration',
              source_url: 'https://shared-portal.example.invalid/nj/decl.pdf',
            }),
            entry({
              id: 'nj-held-past',
              source_url: 'https://shared-portal.example.invalid/nj/past.pdf',
              distribution: 'past-edition',
            }),
          ],
        },
        {
          state: 'NY',
          observedSeconds: 300,
          nearestCloseOn: '2027-04-01',
          oldestCheckedAt: '2026-12-27T00:00:00.000Z',
          entries: [
            entry({
              id: 'ny-declaration',
              source_url: 'https://shared-portal.example.invalid/ny/decl.pdf',
            }),
          ],
        },
        {
          state: 'OH',
          observedSeconds: 500,
          nearestCloseOn: '2027-02-15',
          oldestCheckedAt: null,
          entries: [
            entry({
              id: 'oh-declaration',
              source_url: 'https://ohio-forms.example.invalid/decl.pdf',
            }),
          ],
        },
        {
          state: 'PA',
          observedSeconds: 450,
          nearestCloseOn: '2027-03-10',
          oldestCheckedAt: '2026-12-28T00:00:00.000Z',
          entries: [
            entry({
              id: 'pa-declaration',
              source_url: 'https://pa-forms.example.invalid/decl.pdf',
            }),
          ],
        },
      ],
      {
        planId: 'forms-20261229',
        day: '2026-12-29',
        now: new Date('2026-12-29T22:23:00.000Z'),
        maxShards: 3,
      },
    );

    expect(plan.cadence).toBe('daily');
    expect(plan.shards).toHaveLength(3);
    // NJ and NY share shared-portal.example.invalid -> they MUST land in the exact same shard.
    const sharedShard = plan.shards.find((s) => s.states.includes('NJ'));
    expect(sharedShard?.states).toEqual(['NJ', 'NY']);
    expect(sharedShard?.publishers).toContain('shared-portal.example.invalid');
    for (const other of plan.shards) {
      if (other.index === sharedShard?.index) continue;
      expect(other.publishers).not.toContain('shared-portal.example.invalid');
    }
    // Ordinary active forms stay daily; only explicitly low-urgency held form rotates weekly.
    expect(plan.states).toEqual(expect.arrayContaining(['NJ', 'NY', 'OH', 'PA']));
    expect(
      isLowerUrgencyForm(
        entry({ id: 'nj-declaration', source_url: 'https://a.example.invalid/1.pdf' }),
      ),
    ).toBe(false);
    expect(
      isLowerUrgencyForm(
        entry({
          id: 'nj-held-past',
          source_url: 'https://a.example.invalid/2.pdf',
          distribution: 'past-edition',
        }),
      ),
    ).toBe(true);
  });

  it('orders oldest unfinished and nearest close forms first', () => {
    const a = entry({ id: 'nj-a', source_url: 'https://a.example.invalid/a.pdf' });
    const b = entry({ id: 'nj-b', source_url: 'https://a.example.invalid/b.pdf' });
    const c = entry({ id: 'nj-c', source_url: 'https://a.example.invalid/c.pdf' });
    const ordered = orderFormEntries(
      [a, b, c],
      new Map([
        [
          'nj-a',
          {
            id: 'nj-a',
            source_url: a.source_url,
            sha256: 'a'.repeat(64),
            etag: null,
            last_modified: null,
            validators: false,
            checked_at: '2026-12-28T10:00:00.000Z',
            origin: 'fetched',
            last_result: 'ok',
            last_attempt_at: '2026-12-28T10:00:00.000Z',
          },
        ],
        [
          'nj-b',
          {
            id: 'nj-b',
            source_url: b.source_url,
            sha256: null,
            etag: null,
            last_modified: null,
            validators: false,
            checked_at: null,
            origin: null,
            last_result: 'error',
            last_attempt_at: '2026-12-27T10:00:00.000Z',
          },
        ],
      ]),
      new Map([
        ['nj-a', '2027-02-01'],
        ['nj-b', '2027-03-01'],
        ['nj-c', '2027-01-20'],
      ]),
    );
    // Unfinished (nj-c nearest close, then nj-b) come before finished (nj-a).
    expect(ordered.map((e) => e.id)).toEqual(['nj-c', 'nj-b', 'nj-a']);
  });

  it('enforces per-publisher leases across shards and reclaims expired leases', async () => {
    const bucket = createMemoryBucket();
    const t0 = new Date('2026-12-29T22:23:00.000Z');
    const first = await acquirePublisherLease(bucket, {
      host: 'forms.example.invalid',
      owner: 'run-1-shard-0',
      planId: 'plan-1',
      now: t0,
      ttlMs: 120_000,
    });
    expect(first.acquired).toBe(true);

    const contender = await acquirePublisherLease(bucket, {
      host: 'forms.example.invalid',
      owner: 'run-1-shard-1',
      planId: 'plan-1',
      now: new Date(t0.getTime() + 30_000),
      ttlMs: 120_000,
    });
    expect(contender.acquired).toBe(false);

    // After TTL expiry, another shard reclaims cleanly.
    const reclaimed = await acquirePublisherLease(bucket, {
      host: 'forms.example.invalid',
      owner: 'run-1-shard-1',
      planId: 'plan-1',
      now: new Date(t0.getTime() + 180_000),
      ttlMs: 120_000,
    });
    expect(reclaimed.acquired).toBe(true);

    await releasePublisherLease(bucket, 'forms.example.invalid', 'run-1-shard-1');
    const afterRelease = await acquirePublisherLease(bucket, {
      host: 'forms.example.invalid',
      owner: 'run-2-shard-0',
      planId: 'plan-2',
      now: new Date(t0.getTime() + 181_000),
    });
    expect(afterRelease.acquired).toBe(true);
  });

  it('interrupts a forms shard mid-run, fails reconciliation for the missing form, then recovers cleanly from checkpoint without refetching completed forms', async () => {
    const bucket = createMemoryBucket();
    const pdf1 = await (await fixtureAcroForm(1)).save();
    const pdf2 = await (await fixtureAcroForm(2)).save();
    const sha1 = createHash('sha256').update(pdf1).digest('hex');
    const sha2 = createHash('sha256').update(pdf2).digest('hex');
    const url1 = 'https://forms.example.invalid/zz/form-1.pdf';
    const url2 = 'https://forms.example.invalid/zz/form-2.pdf';
    const formEntries: readonly FormEntry[] = [
      entry({ id: 'zz-form-1', source_url: url1 }),
      entry({ id: 'zz-form-2', source_url: url2 }),
    ];

    const fetchedUrls: string[] = [];
    const fetcher: Fetcher = {
      async fetch(req) {
        fetchedUrls.push(req.url);
        const bytes = req.url === url1 ? pdf1 : pdf2;
        const sha = req.url === url1 ? sha1 : sha2;
        const cacheKey = bucketKeys.rawCache(sha, 'pdf');
        await bucket.putBytes(cacheKey, bytes, 'application/pdf');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/pdf',
          etag: `"${sha.slice(0, 8)}"`,
          lastModified: null,
          sha256: sha,
          bytes: bytes.byteLength,
          cacheKey,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const planId = 'forms-interrupt-test';
    const t0 = new Date('2026-12-29T22:23:00.000Z');
    const plan = planFormShards([{ state: 'ZZ', entries: formEntries }], {
      planId,
      day: '2026-12-29',
      now: t0,
    });
    await writeFormsPlan(bucket, plan);

    const { log } = captureLogger();
    const ctx1 = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-29T22:24:00.000Z'),
      runId: 'run-attempt-1',
      log,
    });

    // Simulate shard crash/interruption immediately after form #1 checkpoints.
    const interruptedStage = makeS12Forms({
      states: () => Promise.resolve(['ZZ']),
      library: () => () => Promise.resolve({ entries: formEntries, maps: new Map() }),
      refusals: () => Promise.resolve(() => null),
      planId,
      onFormCheckpoint: (_state, formId) => {
        if (formId === 'zz-form-1') {
          throw new Error('simulated_shard_timeout');
        }
      },
    });

    const attempt1 = await runStage(interruptedStage, ctx1, ['ZZ'], { dryRun: false });
    expect(attempt1.exitCode).toBe(1);
    expect(fetchedUrls).toEqual([url1]);

    // Checkpoint holds form 1, while reconciliation FAILS because form 2 lacks an outcome.
    const cpMid = await readFormCheckpoint(bucket, 'ZZ', planId);
    expect(cpMid?.completed_state).toBe(false);
    expect(Object.keys(cpMid?.entries ?? {})).toEqual(['zz-form-1']);

    const midReconcile = await reconcileFormsPlan(ctx1, plan);
    expect(midReconcile.ok).toBe(false);
    expect(midReconcile.completedForms).toBe(1);
    expect(midReconcile.missing).toEqual([
      { state: 'ZZ', formId: 'zz-form-2', shard: 0, reason: 'form_missing_from_run' },
    ]);

    // Resume the shard: form 1 is restored from checkpoint (never re-fetched) and form 2 completes.
    const ctx2 = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-29T22:26:00.000Z'),
      runId: 'run-attempt-2',
      log,
    });
    const resumedStage = makeS12Forms({
      states: () => Promise.resolve(['ZZ']),
      library: () => () => Promise.resolve({ entries: formEntries, maps: new Map() }),
      refusals: () => Promise.resolve(() => null),
      planId,
    });
    const attempt2 = await runStage(resumedStage, ctx2, ['ZZ'], { dryRun: false });
    expect(attempt2.exitCode).toBe(0);
    // Exactly one fetch per form across both attempts!
    expect(fetchedUrls).toEqual([url1, url2]);

    const finalReconcile = await reconcileFormsPlan(ctx2, plan);
    expect(finalReconcile.ok).toBe(true);
    expect(finalReconcile.plannedForms).toBe(2);
    expect(finalReconcile.completedForms).toBe(2);
    expect(finalReconcile.missing).toEqual([]);
  });

  it('plans list-page watches from PlannedFormWork entries carrying list_page_url', async () => {
    const { planFormListWatches } = await import('./plan.ts');
    const watches = planFormListWatches(
      [
        {
          state: 'WI',
          nearestOpenOn: '2027-01-10',
          nearestCloseOn: '2027-01-25',
          entries: [
            {
              id: 'wi-sample-form',
              kind: 'petition',
              title: 'Nomination Paper',
              office_types: ['city-council'],
              jurisdiction_key: null,
              ballot_line: null,
              source_url: 'https://elections.example.gov/forms/el-169.pdf',
              list_page_url: 'https://elections.example.gov/forms',
              field_map: null,
            },
          ],
        },
      ],
      {
        today: '2026-12-20',
        lastCheckedByUrl: new Map([['https://elections.example.gov/forms', '2026-12-19']]),
      },
    );
    expect(watches).toHaveLength(1);
    expect(watches[0]).toMatchObject({
      state: 'WI',
      listPageUrl: 'https://elections.example.gov/forms',
      cadence: 'daily',
      due: true,
    });
  });
});
