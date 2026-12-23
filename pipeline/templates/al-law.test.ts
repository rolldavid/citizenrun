import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import {
  AL_GRAPHQL_URL,
  alabamaCodeSection,
  alabamaSectionRequest,
  extractAlabamaSectionText,
  fetchAlabamaSection,
} from './al-law.ts';

const NOW = new Date('2026-12-22T20:00:00.000Z');

describe('alabamaCodeSection', () => {
  it('recognizes both alison.legislature.state.al.us and alaleg.gov code section URLs', () => {
    expect(
      alabamaCodeSection('https://alison.legislature.state.al.us/code-of-alabama?section=11-3-10'),
    ).toBe('11-3-10');
    expect(alabamaCodeSection('https://alaleg.gov/code-of-alabama?section=40-9B-5')).toBe(
      '40-9B-5',
    );
    expect(
      alabamaCodeSection(
        'https://alison.legislature.state.al.us/code-of-alabama?section=45-22-100.03',
      ),
    ).toBe('45-22-100.03');
    expect(
      alabamaCodeSection(
        'https://alison.legislature.state.al.us/code-of-alabama?section=35-9A-461',
      ),
    ).toBe('35-9A-461');
    expect(
      alabamaCodeSection('https://alison.legislature.state.al.us/code-of-alabama?section=12-17-61'),
    ).toBe('12-17-61');
  });

  it('rejects PDFs, other hosts, missing sections, and malformed section identifiers', () => {
    expect(
      alabamaCodeSection(
        'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf',
      ),
    ).toBeNull();
    expect(alabamaCodeSection('https://example.test/code-of-alabama?section=11-3-10')).toBeNull();
    expect(alabamaCodeSection('https://alaleg.gov/code-of-alabama')).toBeNull();
    expect(
      alabamaCodeSection('https://alaleg.gov/code-of-alabama?section=11-3-10;drop'),
    ).toBeNull();
    expect(alabamaCodeSection('http://alaleg.gov/code-of-alabama?section=11-3-10')).toBeNull();
  });
});

describe('alabamaSectionRequest', () => {
  it('builds a POST request to the public GraphQL endpoint with no redirect following', () => {
    const req = alabamaSectionRequest('11-3-10', 'AL');
    expect(req.url).toBe(AL_GRAPHQL_URL);
    expect(req.class).toBe('api');
    expect(req.method).toBe('POST');
    expect(req.state).toBe('AL');
    expect(req.headers).toEqual({
      'content-type': 'application/json',
      'x-requested-with': 'XMLHttpRequest',
    });
    expect(req.followRedirect?.('https://alaleg.gov/other')).toBe(false);
    const parsed = JSON.parse(new TextDecoder().decode(req.body)) as {
      query: string;
      variables: { displayId: string };
    };
    expect(parsed.variables).toEqual({ displayId: '11-3-10' });
    expect(parsed.query).toContain('codesOfAlabama');
  });
});

describe('extractAlabamaSectionText', () => {
  const encode = (obj: unknown) => new TextEncoder().encode(JSON.stringify(obj));

  it('extracts plain text from title, content HTML, and history for the requested section', () => {
    const body = encode({
      data: {
        codesOfAlabama: {
          data: [
            {
              displayId: '11-3-10',
              title: 'Section 11-3-10 Authority as to Roads.',
              content:
                '<p>The county commission shall possess authority in relation to roads &amp; bridges.</p>',
              history: '(Code 1940, T. 12, &sect;11.)',
            },
          ],
        },
      },
    });
    const out = extractAlabamaSectionText('11-3-10', body, 'application/json; charset=utf-8');
    expect(out.kind).toBe('text');
    if (out.kind === 'text') {
      expect(out.text).toContain('Section 11-3-10 Authority as to Roads.');
      expect(out.text).toContain(
        'The county commission shall possess authority in relation to roads & bridges.',
      );
      expect(out.text).toContain('§11.');
    }
  });

  it('rejects non-JSON content types, mismatched displayIds, and empty or blank results', () => {
    const html = new TextEncoder().encode('<html></html>');
    expect(extractAlabamaSectionText('11-3-10', html, 'text/html')).toEqual({
      kind: 'none',
      reason: 'unsupported_type',
    });
    const wrongSection = encode({
      data: {
        codesOfAlabama: {
          data: [{ displayId: '11-3-11', title: 'Other', content: '<p>Other</p>', history: null }],
        },
      },
    });
    expect(extractAlabamaSectionText('11-3-10', wrongSection, 'application/json')).toEqual({
      kind: 'none',
      reason: 'fetch_error',
    });
    const empty = encode({ data: { codesOfAlabama: { data: [] } } });
    expect(extractAlabamaSectionText('11-3-10', empty, 'application/json')).toEqual({
      kind: 'none',
      reason: 'fetch_error',
    });
    const blankRow = encode({
      data: {
        codesOfAlabama: {
          data: [{ displayId: '11-3-10', title: '   ', content: '   ', history: null }],
        },
      },
    });
    expect(extractAlabamaSectionText('11-3-10', blankRow, 'application/json')).toEqual({
      kind: 'none',
      reason: 'fetch_error',
    });
  });
});

describe('fetchAlabamaSection', () => {
  function sequencedFetcher(
    responses: readonly (
      | { readonly body: unknown; readonly contentType?: string }
      | Exclude<FetchResult, { kind: 'ok' }>
      | { readonly throwForbidden: true }
    )[],
  ) {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    let index = 0;
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        const next = responses[Math.min(index, responses.length - 1)];
        index += 1;
        if (next === undefined) {
          return { kind: 'error', status: null, reason: 'network' };
        }
        if ('throwForbidden' in next) {
          throw new ForbiddenHostError('alaleg.gov');
        }
        if ('kind' in next) {
          return next;
        }
        const bytes = new TextEncoder().encode(JSON.stringify(next.body));
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const contentType = next.contentType ?? 'application/json; charset=utf-8';
        const cacheKey = bucketKeys.rawCache(sha256, 'bin');
        await bucket.putBytes(cacheKey, bytes, contentType);
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType,
          etag: null,
          lastModified: null,
          sha256,
          bytes: bytes.byteLength,
          cacheKey,
        };
      },
      download() {
        return Promise.reject(new Error('unused'));
      },
      stream() {
        return Promise.reject(new Error('unused'));
      },
    };
    return { requests, ctx: fixtureContext({ bucket, fetcher, now: NOW }) };
  }

  it('retries once when GraphQL returns an empty payload and succeeds on the second try', async () => {
    const { ctx, requests } = sequencedFetcher([
      { body: { data: { codesOfAlabama: { data: [] } } } },
      {
        body: {
          data: {
            codesOfAlabama: {
              data: [
                {
                  displayId: '24-1-24',
                  title: 'Section 24-1-24',
                  content:
                    '<p>(a) Except as provided in subsection (b), an authority shall consist of five commissioners appointed by the mayor, who shall designate the first chair.</p>',
                  history: null,
                },
              ],
            },
          },
        },
      },
    ]);
    const out = await fetchAlabamaSection(ctx, '24-1-24', 'AL');
    expect(requests).toHaveLength(2);
    expect(out.result.kind).toBe('ok');
    expect(out.page?.kind).toBe('text');
    if (out.page?.kind === 'text') {
      expect(out.page.text).toContain('five commissioners appointed by the mayor');
    }
  });

  it('retries once on a transient 503 error and succeeds on recovery', async () => {
    const { ctx, requests } = sequencedFetcher([
      { kind: 'error', status: 503, reason: 'http_status' },
      {
        body: {
          data: {
            codesOfAlabama: {
              data: [
                {
                  displayId: '12-17-61',
                  title: 'Section 12-17-61',
                  content:
                    '<p>Each county shall constitute a district and shall have one resident district judge.</p>',
                  history: null,
                },
              ],
            },
          },
        },
      },
    ]);
    const out = await fetchAlabamaSection(ctx, '12-17-61', 'AL');
    expect(requests).toHaveLength(2);
    expect(out.page?.kind).toBe('text');
  });

  it('does not retry on a challenge, disallowed refusal, or forbidden host', async () => {
    const challenged = sequencedFetcher([{ kind: 'challenge', status: 403 }]);
    const outChallenge = await fetchAlabamaSection(challenged.ctx, '12-17-61', 'AL');
    expect(challenged.requests).toHaveLength(1);
    expect(outChallenge.result).toEqual({ kind: 'challenge', status: 403 });

    const forbidden = sequencedFetcher([{ throwForbidden: true }]);
    const outForbidden = await fetchAlabamaSection(forbidden.ctx, '12-17-61', 'AL');
    expect(forbidden.requests).toHaveLength(1);
    expect(outForbidden.result).toEqual({ kind: 'disallowed', reason: 'blocked_host' });
  });
});
