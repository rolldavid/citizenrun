import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import {
  PURPOSE_SENTENCE_MAX,
  captureCommitteePage,
  purposeSentences,
  quoteGrounds,
  readSavedPage,
} from './topics-pages.ts';
import { ABOUT_QUOTE, ABOUT_SHA, ABOUT_URL, fixturePage } from './topics-testing.ts';

const ENTITY = 'fec:C99999418';
const NOW = '2026-12-04T12:00:00.000Z';
const PAGE = fixturePage('zz-about.html');
const HTML = 'text/html; charset=utf-8';
/** The private root of every saved copy, as the key builder names it. */
const PRIVATE_ROOT = `${bucketKeys.savedPageKey(ENTITY, ABOUT_SHA, 'html').split('/')[0] ?? ''}/`;

function context(answers: Readonly<Record<string, FakeAnswer>>): {
  bucket: MemoryBucket;
  ctx: ReturnType<typeof fixtureContext>;
  requests: () => number;
  lines: () => string[];
} {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, answers);
  const { log, lines } = captureLogger();
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(NOW), log });
  return {
    bucket,
    ctx,
    requests: () => fetcher.requests.length,
    lines: () => lines.map((line) => line.raw),
  };
}

const privateKeys = (bucket: MemoryBucket) =>
  bucket.keys().filter((key) => key.startsWith(PRIVATE_ROOT));

describe('captureCommitteePage', () => {
  it("a capture saves the page and its sidecar under the entity's prefix", async () => {
    const { bucket, ctx } = context({ [ABOUT_URL]: { body: PAGE, contentType: HTML } });
    const result = await captureCommitteePage(ctx, { entityKey: ENTITY, url: ABOUT_URL });
    expect(createHash('sha256').update(PAGE).digest('hex')).toBe(ABOUT_SHA);
    const htmlKey = bucketKeys.savedPageKey(ENTITY, ABOUT_SHA, 'html');
    const jsonKey = bucketKeys.savedPageKey(ENTITY, ABOUT_SHA, 'json');
    expect(result).toMatchObject({ kind: 'saved', htmlKey });
    expect(privateKeys(bucket).sort()).toEqual([htmlKey, jsonKey].sort());
    expect(await bucket.getBytes(htmlKey)).toEqual(PAGE);
    const sidecar = JSON.parse(
      Buffer.from((await bucket.getBytes(jsonKey)) ?? []).toString('utf8'),
    );
    expect(sidecar).toEqual({
      url: ABOUT_URL,
      fetched_at: NOW,
      sha256: ABOUT_SHA,
      content_type: HTML,
    });
    expect(result.kind === 'saved' && result.meta).toEqual(sidecar);
    expect(result.kind === 'saved' && quoteGrounds(ABOUT_QUOTE, result.text)).toBe(true);
  });

  it('a page that is not HTML is not saved', async () => {
    const { bucket, ctx } = context({
      [ABOUT_URL]: { body: '%PDF-1.4 fixture', contentType: 'application/pdf' },
    });
    expect(await captureCommitteePage(ctx, { entityKey: ENTITY, url: ABOUT_URL })).toEqual({
      kind: 'failed',
      reason: 'not_html',
    });
    expect(privateKeys(bucket)).toEqual([]);
  });

  it('a refused or deferred fetch writes nothing', async () => {
    const refused = context({ [ABOUT_URL]: { kind: 'challenge', status: 403 } });
    expect(await captureCommitteePage(refused.ctx, { entityKey: ENTITY, url: ABOUT_URL })).toEqual({
      kind: 'refused',
      reason: 'challenge',
    });
    expect(privateKeys(refused.bucket)).toEqual([]);

    const blocked = context({ [ABOUT_URL]: { kind: 'disallowed', reason: 'blocked_host' } });
    expect(await captureCommitteePage(blocked.ctx, { entityKey: ENTITY, url: ABOUT_URL })).toEqual({
      kind: 'refused',
      reason: 'blocked_host',
    });

    // The fetcher has no business-hours rule (D-882); a day's cap is the deferral it gives.
    const deferred = context({ [ABOUT_URL]: { kind: 'disallowed', reason: 'daily_cap' } });
    expect(await captureCommitteePage(deferred.ctx, { entityKey: ENTITY, url: ABOUT_URL })).toEqual(
      { kind: 'deferred', reason: 'daily_cap' },
    );
    expect(privateKeys(deferred.bucket)).toEqual([]);

    const failed = context({
      [ABOUT_URL]: { kind: 'error', status: 500, reason: 'http_status' },
    });
    expect(await captureCommitteePage(failed.ctx, { entityKey: ENTITY, url: ABOUT_URL })).toEqual({
      kind: 'failed',
      reason: 'http_status',
    });
    expect(privateKeys(failed.bucket)).toEqual([]);
  });

  it("a hand capture uses the owner's bytes and date", async () => {
    const { bucket, ctx, requests } = context({});
    const bytes = fixturePage('zz-about-changed.html');
    const sha = createHash('sha256').update(bytes).digest('hex');
    const result = await captureCommitteePage(ctx, {
      entityKey: ENTITY,
      url: ABOUT_URL,
      file: { bytes, capturedOn: '2026-11-30' },
    });
    expect(requests()).toBe(0);
    expect(result).toMatchObject({
      kind: 'saved',
      meta: {
        url: ABOUT_URL,
        fetched_at: '2026-11-30T00:00:00.000Z',
        sha256: sha,
        content_type: 'text/html',
      },
    });
    expect(await bucket.getBytes(bucketKeys.savedPageKey(ENTITY, sha, 'html'))).toEqual(bytes);
  });

  it('a copy already saved keeps its sidecar', async () => {
    const { ctx } = context({ [ABOUT_URL]: { body: PAGE, contentType: HTML } });
    await captureCommitteePage(ctx, {
      entityKey: ENTITY,
      url: ABOUT_URL,
      file: { bytes: PAGE, capturedOn: '2026-11-18' },
    });
    const again = await captureCommitteePage(ctx, { entityKey: ENTITY, url: ABOUT_URL });
    expect(again.kind === 'saved' && again.meta.fetched_at).toBe('2026-11-18T00:00:00.000Z');
  });
});

describe('readSavedPage', () => {
  it('a tampered saved copy reads as missing', async () => {
    const { bucket, ctx } = context({});
    await captureCommitteePage(ctx, {
      entityKey: ENTITY,
      url: ABOUT_URL,
      file: { bytes: PAGE, capturedOn: '2026-11-18' },
    });
    const read = await readSavedPage(ctx, ENTITY, ABOUT_SHA);
    expect(read?.meta.sha256).toBe(ABOUT_SHA);
    expect(read !== null && quoteGrounds(ABOUT_QUOTE, read.text)).toBe(true);

    await bucket.putBytes(
      bucketKeys.savedPageKey(ENTITY, ABOUT_SHA, 'html'),
      fixturePage('zz-about-changed.html'),
      'text/html',
    );
    expect(await readSavedPage(ctx, ENTITY, ABOUT_SHA)).toBeNull();
    expect(await readSavedPage(ctx, ENTITY, 'b'.repeat(64))).toBeNull();
  });
});

describe('quoteGrounds and purposeSentences', () => {
  it('the tight key grounds a quote across spacing and quotes', () => {
    const text = 'Our aim:\n“Keep  the fixture’s data honest” — every day.';
    expect(quoteGrounds('"Keep the fixture\'s data honest" - every day.', text)).toBe(true);
    expect(quoteGrounds('"Keep the fixture\'s data wrong" - every day.', text)).toBe(false);
    expect(quoteGrounds('', text)).toBe(false);
  });

  it('purpose sentences', () => {
    const text = extractHtmlText(decodeHtml(PAGE, 'text/html'));
    const sentences = purposeSentences(text, 3);
    expect(sentences).toHaveLength(3);
    expect(sentences[0]).toBe(ABOUT_QUOTE);
    expect(sentences[1]).toBe('We back the people who agree with that aim!');
    expect(sentences[2]?.startsWith('Our members believe that a long sentence')).toBe(true);
    expect(sentences[2]?.endsWith('?')).toBe(false);
    for (const sentence of sentences) {
      expect(sentence.length).toBeLessThanOrEqual(PURPOSE_SENTENCE_MAX);
    }
    expect(text).toContain(`${sentences[2] ?? ''} `);
    expect(purposeSentences(text, 10)).toHaveLength(4);
  });

  it('no log line holds page text or a private key', async () => {
    const { ctx, lines } = context({ [ABOUT_URL]: { body: PAGE, contentType: HTML } });
    await captureCommitteePage(ctx, { entityKey: ENTITY, url: ABOUT_URL });
    await captureCommitteePage(ctx, {
      entityKey: ENTITY,
      url: ABOUT_URL,
      file: { bytes: fixturePage('zz-about-changed.html'), capturedOn: '2026-11-30' },
    });
    await readSavedPage(ctx, ENTITY, ABOUT_SHA);
    const logged = lines();
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).not.toContain(PRIVATE_ROOT);
      expect(line).not.toContain('/about');
      expect(line).not.toContain(ABOUT_SHA);
      for (const word of ['Fixture Own Words', 'honest', 'aim', 'members', 'something else']) {
        expect(line).not.toContain(word);
      }
    }
  });
});
