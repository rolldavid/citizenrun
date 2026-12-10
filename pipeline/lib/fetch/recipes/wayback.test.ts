import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../test-fakes.ts';
import type { Scripted } from '../test-fakes.ts';
import type { TransportRequest } from '../transport.ts';
import {
  MirrorRefusedError,
  WaybackIndexError,
  assertMirrorAllowed,
  captureUrlOf,
  fetchCapture,
  findCapture,
  timestampToInstant,
} from './wayback.ts';
import type { WaybackCapture } from './wayback.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const AVAILABLE = readFileSync(join(FIXTURES, 'wayback-available.json'), 'utf8');
const CDX = readFileSync(join(FIXTURES, 'wayback-cdx.json'), 'utf8');
const CAPTURE = readFileSync(join(FIXTURES, 'wayback-capture.html'));
const ORIGINAL = 'https://www.sos.nh.gov/elections';
const KEY = 'collected/zz-fixture/20261209T195006Z.html';
/** The availability API's answer when it holds no capture. */
const NONE_AVAILABLE = '{"url": "sos.nh.gov/elections", "archived_snapshots": {}}';

type Seen = { host: string; path: string; params: URLSearchParams };

async function setup(answer: (req: TransportRequest, url: URL) => Scripted) {
  const seen: Seen[] = [];
  const handler = (req: TransportRequest, url: URL): Scripted => {
    if (url.pathname === '/robots.txt') {
      return robotsAnswer(url);
    }
    seen.push({ host: url.hostname, path: url.pathname, params: url.searchParams });
    return answer(req, url);
  };
  return { ...(await makeFetcher({ handler })), seen };
}

const json = (body: string): Scripted => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body,
});

afterEach(async () => {
  await removeStateDirs();
});

describe('findCapture', () => {
  it('takes the capture time from the availability answer and builds the id_ address', async () => {
    const { fetcher, seen } = await setup(() => json(AVAILABLE));
    const capture = await findCapture(fetcher, 'sos.nh.gov/elections', { at: '2026-11-01' });
    expect(capture).toEqual({
      originalUrl: ORIGINAL,
      captureUrl: `https://web.archive.org/web/20261103131337id_/${ORIGINAL}`,
      timestamp: '20261103131337',
      capturedAt: '2026-11-03T13:13:37.000Z',
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.host).toBe('archive.org');
    expect(seen[0]?.path).toBe('/wayback/available');
    expect(seen[0]?.params.get('url')).toBe('sos.nh.gov/elections');
    expect(seen[0]?.params.get('timestamp')).toBe('20261101000000');
  });

  it('falls back to the capture index when the availability API has none', async () => {
    const { fetcher, seen } = await setup((_req, url) =>
      url.hostname === 'archive.org' ? json(NONE_AVAILABLE) : json(CDX),
    );
    const capture = await findCapture(fetcher, 'sos.nh.gov/elections');
    expect(capture).toEqual({
      originalUrl: ORIGINAL,
      captureUrl: `https://web.archive.org/web/20261127085345id_/${ORIGINAL}`,
      timestamp: '20261127085345',
      capturedAt: '2026-11-27T08:53:45.000Z',
    });
    expect(seen.map((entry) => `${entry.host}${entry.path}`)).toEqual([
      'archive.org/wayback/available',
      'web.archive.org/cdx/search/cdx',
    ]);
    const cdx = seen[1]?.params;
    expect(cdx?.get('output')).toBe('json');
    expect(cdx?.get('filter')).toBe('statuscode:200');
    expect(cdx?.get('limit')).toBe('-1');
  });

  it('is null when neither index lists a capture, and throws when neither answers', async () => {
    const none = await setup((_req, url) =>
      url.hostname === 'archive.org' ? json(NONE_AVAILABLE) : json('[]'),
    );
    expect(await findCapture(none.fetcher, 'sos.nh.gov/elections')).toBeNull();
    await removeStateDirs();
    const down = await setup(() => ({ status: 404, body: 'not found' }));
    await expect(findCapture(down.fetcher, 'sos.nh.gov/elections')).rejects.toThrow(
      WaybackIndexError,
    );
  });
});

describe('fetchCapture', () => {
  const capture: WaybackCapture = {
    originalUrl: ORIGINAL,
    captureUrl: captureUrlOf('20261103131337', ORIGINAL),
    timestamp: '20261103131337',
    capturedAt: '2026-11-03T13:13:37.000Z',
  };

  it('requests the id_ address and decodes a gzip-encoded text body', async () => {
    const { fetcher, bucket, seen } = await setup(() => ({
      status: 200,
      headers: { 'content-type': 'text/html; charset=UTF-8' },
      body: new Uint8Array(gzipSync(CAPTURE)),
    }));
    const { result, provenance } = await fetchCapture(fetcher, capture, KEY, { bucket });
    expect(seen.map((entry) => `${entry.host}${entry.path}`)).toEqual([
      `web.archive.org/web/20261103131337id_/${ORIGINAL}`,
    ]);
    expect(Buffer.from((await bucket.getBytes(KEY)) ?? [])).toEqual(CAPTURE);
    expect(result).toMatchObject({
      kind: 'ok',
      cacheKey: KEY,
      bytes: CAPTURE.byteLength,
      sha256: createHash('sha256').update(CAPTURE).digest('hex'),
    });
    expect(provenance).toEqual({
      via: 'wayback',
      url: ORIGINAL,
      capture: {
        url: `https://web.archive.org/web/20261103131337id_/${ORIGINAL}`,
        capturedAt: '2026-11-03T13:13:37.000Z',
      },
      asOf: '2026-11-03T13:13:37.000Z',
    });
  });

  it('keeps a plain body and a gzip file as served', async () => {
    const plain = await setup(() => ({
      status: 200,
      headers: { 'content-type': 'text/html; charset=UTF-8' },
      body: CAPTURE,
    }));
    await fetchCapture(plain.fetcher, capture, KEY, { bucket: plain.bucket });
    expect(Buffer.from((await plain.bucket.getBytes(KEY)) ?? [])).toEqual(CAPTURE);
    await removeStateDirs();
    const archive = new Uint8Array(gzipSync(CAPTURE));
    const file = await setup(() => ({
      status: 200,
      headers: { 'content-type': 'application/gzip' },
      body: archive,
    }));
    await fetchCapture(file.fetcher, capture, KEY, { bucket: file.bucket });
    expect(await file.bucket.getBytes(KEY)).toEqual(archive);
  });

  it('refuses a redirect to another capture time', async () => {
    const { fetcher, bucket } = await setup(() => ({
      status: 302,
      headers: { location: `https://web.archive.org/web/20250101000000id_/${ORIGINAL}` },
    }));
    const { result } = await fetchCapture(fetcher, capture, KEY, { bucket });
    expect(result).toMatchObject({ kind: 'error', reason: 'redirect_refused' });
    expect(await bucket.getBytes(KEY)).toBeNull();
  });
});

describe('assertMirrorAllowed', () => {
  it('refuses a terms_forbid row and a row the pipeline never fetches', () => {
    expect(() => {
      assertMirrorAllowed({ id: 'zz-terms', mode_reason: 'terms_forbid' });
    }).toThrow(MirrorRefusedError);
    expect(() => {
      assertMirrorAllowed({ id: 'zz-forbidden', forbidden: true });
    }).toThrow(MirrorRefusedError);
    expect(() => {
      assertMirrorAllowed({ id: 'zz-link', link_only: true });
    }).toThrow(MirrorRefusedError);
  });

  it('allows a row whose live host refuses technically or is gone', () => {
    for (const reason of ['challenge_honest_browser', 'refused_plain_client', 'unreachable']) {
      expect(() => {
        assertMirrorAllowed({ id: 'zz-ok', mode_reason: reason, forbidden: false });
      }).not.toThrow();
    }
  });
});

describe('timestampToInstant', () => {
  it('reads only a real 14-digit time', () => {
    expect(timestampToInstant('20261103131337')).toBe('2026-11-03T13:13:37.000Z');
    expect(timestampToInstant('20261332000000')).toBeNull();
    expect(timestampToInstant('2026110313133')).toBeNull();
  });
});
