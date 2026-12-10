import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { captureCommitteePage } from './topics-pages.ts';
import { runTopicStep } from './topics-run.ts';
import type { TopicCheck, TopicStepInput } from './topics-run.ts';
import {
  ABOUT_SHA,
  ABOUT_URL,
  cmCommittees,
  fixtureCommittees,
  fixturePage,
  fixtureTopicFiles,
} from './topics-testing.ts';
import type { TopicCommittee } from './topics.ts';

// Made-up committees (zz-committees.json, zz-cm-names.txt) and the saved cm26 excerpt's real rows;
// the own-words page is the made-up `pages/zz-about.html`.
const OWN_WORDS = 'C99999418';
const ENTITY = `fec:${OWN_WORDS}`;
const ISSUE = 'defund-israel';
const KEY = `${ENTITY}|${ISSUE}`;
const HTML = 'text/html; charset=utf-8';
const CHANGED = fixturePage('zz-about-changed.html');
const CHANGED_SHA = createHash('sha256').update(CHANGED).digest('hex');

const COMMITTEES = new Map<string, TopicCommittee>([
  ...(await cmCommittees()),
  ...fixtureCommittees(),
]);

beforeEach(async () => {
  await resetStorage();
});

function step(over: Partial<TopicStepInput> = {}): TopicStepInput {
  return {
    committees: COMMITTEES,
    rowCommitteeIds: new Set(),
    previousLinks: [],
    previousQueues: [],
    previousChecks: [],
    files: fixtureTopicFiles('zz-owner-method.yaml'),
    ...over,
  };
}

function run(bucket: DataBucket, now: string, answers: Readonly<Record<string, FakeAnswer>>) {
  const fetcher = fakeFetcher(bucket, answers);
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(now) });
  return {
    ctx,
    fetches: () => fetcher.requests.filter((r) => r.url === ABOUT_URL).length,
  };
}

/** Saves copy A (the page the decision names) as the owner's capture. */
async function saveCopyA(bucket: DataBucket): Promise<void> {
  const { ctx } = run(bucket, '2026-11-18T12:00:00.000Z', {});
  const saved = await captureCommitteePage(ctx, {
    entityKey: ENTITY,
    url: ABOUT_URL,
    file: { bytes: fixturePage('zz-about.html'), capturedOn: '2026-11-18' },
  });
  expect(saved).toMatchObject({ kind: 'saved', meta: { sha256: ABOUT_SHA } });
}

const LIVE_A = { [ABOUT_URL]: { body: fixturePage('zz-about.html'), contentType: HTML } };

describe('runTopicStep', () => {
  it('no topics folder means every hit is queued', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx, fetches } = run(bucket, '2026-12-04T12:00:00.000Z', {});
    const { build, checks, report } = await runTopicStep(
      ctx,
      step({ rowCommitteeIds: new Set(COMMITTEES.keys()), files: fixtureTopicFiles() }),
    );
    expect(report.hits).toBeGreaterThan(0);
    expect(build.links).toEqual([]);
    expect(checks).toEqual([]);
    expect(fetches()).toBe(0);
    const entries = build.queues.flatMap((q) => q.entries);
    expect(entries).toHaveLength(report.hits);
    expect(entries.every((e) => e.reason === 'new_hit')).toBe(true);
    expect(build.lists.map((l) => l.listed_count)).toEqual([0, 0, 0]);
    expect(build.lists.reduce((sum, l) => sum + l.queued_count, 0)).toBe(report.hits);
    // Party, candidate, leadership and platform committees were skipped and counted.
    expect(report.skippedKind).toBeGreaterThanOrEqual(4);
  });

  it('the re-check runs once a UTC month', async () => {
    const { bucket } = await getTestBucket('data');
    await saveCopyA(bucket);
    const first = run(bucket, '2026-11-02T12:00:00.000Z', LIVE_A);
    const one = await runTopicStep(first.ctx, step());
    expect(first.fetches()).toBe(1);
    expect(one.checks).toEqual([
      {
        key: KEY,
        quote_url: ABOUT_URL,
        saved_copy_sha256: ABOUT_SHA,
        live_checked_at: '2026-11-02T12:00:00.000Z',
        live_grounded: true,
      },
    ]);
    expect(one.build.links).toEqual([expect.objectContaining({ status: 'listed' })]);

    const second = run(bucket, '2026-11-23T12:00:00.000Z', LIVE_A);
    const two = await runTopicStep(second.ctx, step({ previousChecks: one.checks }));
    expect(second.fetches()).toBe(0);
    expect(two.checks).toEqual(one.checks);

    const third = run(bucket, '2026-12-01T00:30:00.000Z', LIVE_A);
    const three = await runTopicStep(third.ctx, step({ previousChecks: two.checks }));
    expect(third.fetches()).toBe(1);
    expect(three.checks[0]?.live_checked_at).toBe('2026-12-01T00:30:00.000Z');
    expect(three.report.rechecks).toEqual({ made: 1, deferred: 0, gone: 0 });
  });

  it('a deferred re-check keeps the previous check', async () => {
    const { bucket } = await getTestBucket('data');
    await saveCopyA(bucket);
    const previous: TopicCheck = {
      key: KEY,
      quote_url: ABOUT_URL,
      saved_copy_sha256: ABOUT_SHA,
      live_checked_at: '2026-10-15T12:00:00.000Z',
      live_grounded: true,
    };
    // The fetcher defers a crawl past the host's daily cap; there is no business-hours rule (D-882).
    const { ctx, fetches } = run(bucket, '2026-12-04T12:00:00.000Z', {
      [ABOUT_URL]: { kind: 'disallowed', reason: 'daily_cap' },
    });
    const { build, checks, report } = await runTopicStep(ctx, step({ previousChecks: [previous] }));
    expect(fetches()).toBe(1);
    expect(checks).toEqual([previous]);
    expect(report.rechecks).toEqual({ made: 0, deferred: 1, gone: 0 });
    expect(build.links).toEqual([expect.objectContaining({ status: 'listed' })]);
    expect(build.queues.flatMap((q) => q.entries)).toEqual([]);
  });

  it('a quote missing from the live page queues quote_gone', async () => {
    const { bucket } = await getTestBucket('data');
    await saveCopyA(bucket);
    const { ctx } = run(bucket, '2026-12-04T12:00:00.000Z', {
      [ABOUT_URL]: { body: CHANGED, contentType: HTML },
    });
    const { build, checks, report } = await runTopicStep(ctx, step());
    expect(checks).toEqual([expect.objectContaining({ key: KEY, live_grounded: false })]);
    expect(report.rechecks).toEqual({ made: 1, deferred: 0, gone: 1 });
    expect(build.links).toEqual([
      expect.objectContaining({
        entity_key: ENTITY,
        status: 'listed',
        saved_copy_sha256: ABOUT_SHA,
      }),
    ]);
    const queue = build.queues.find((q) => q.issue_id === ISSUE);
    expect(queue?.entries).toEqual([
      expect.objectContaining({ fec_id: OWN_WORDS, reason: 'quote_gone' }),
    ]);
    expect(build.lists.find((l) => l.issue_id === ISSUE)?.queued_count).toBe(0);
  });

  it('the named copy is used and a new copy with another hash is refused', async () => {
    const { bucket } = await getTestBucket('data');
    await saveCopyA(bucket);
    const sameMonth: TopicCheck = {
      key: KEY,
      quote_url: ABOUT_URL,
      saved_copy_sha256: ABOUT_SHA,
      live_checked_at: '2026-12-01T12:00:00.000Z',
      live_grounded: true,
    };
    const present = run(bucket, '2026-12-04T12:00:00.000Z', {
      [ABOUT_URL]: { body: CHANGED, contentType: HTML },
    });
    const withA = await runTopicStep(present.ctx, step({ previousChecks: [sameMonth] }));
    // Copy A grounds the quote with no fetch, even though the live page has changed.
    expect(present.fetches()).toBe(0);
    expect(withA.report.groundings.grounded).toBe(1);
    expect(withA.build.links).toEqual([expect.objectContaining({ status: 'listed' })]);

    await bucket.delete([
      bucketKeys.savedPageKey(ENTITY, ABOUT_SHA, 'html'),
      bucketKeys.savedPageKey(ENTITY, ABOUT_SHA, 'json'),
    ]);
    const missing = run(bucket, '2026-12-04T12:00:00.000Z', {
      [ABOUT_URL]: { body: CHANGED, contentType: HTML },
    });
    const withoutA = await runTopicStep(missing.ctx, step({ previousChecks: [sameMonth] }));
    expect(missing.fetches()).toBe(1);
    expect(withoutA.report.groundings.copy_hash_differs).toBe(1);
    expect(withoutA.build.links).toEqual([]);
    expect(withoutA.build.queues.find((q) => q.issue_id === ISSUE)?.entries).toEqual([
      expect.objectContaining({
        fec_id: OWN_WORDS,
        reason: 'saved_copy_missing',
        detail: CHANGED_SHA,
      }),
    ]);
    // The fresh copy is saved under its own hash; the decision's copy stays missing.
    expect(await bucket.getBytes(bucketKeys.savedPageKey(ENTITY, CHANGED_SHA, 'html'))).toEqual(
      CHANGED,
    );
    // A queued decision is not re-checked.
    expect(withoutA.checks).toEqual([]);

    const again = run(bucket, '2026-12-04T12:00:00.000Z', LIVE_A);
    const refetched = await runTopicStep(again.ctx, step({ previousChecks: [sameMonth] }));
    // A fresh copy that hashes to the named copy is used.
    expect(refetched.report.groundings.grounded).toBe(1);
    expect(refetched.build.links).toEqual([expect.objectContaining({ status: 'listed' })]);
  });
});
