import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { textSha256 } from '../crawlers/text-store.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from './__fixtures__/zz-fake-fetcher.ts';
import { indexCitationPages } from '../collect/citation-pages.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { AL_GRAPHQL_URL } from './al-law.ts';
import { LARGE_DOCUMENT_MAX_BYTES, TEMPLATE_PDF_MAX_BYTES, groundCited } from './ground.ts';
import type { GroundItem, PreviousMarks } from './ground.ts';

// Hand-written statute section fixtures in the ZZ world, an HTML page and its PDF form (D-876).
const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's03');
const CODE_URL = 'https://example.test/zz/code?cite=24.050';
const CODE_QUOTE = 'beginning the first Monday in May and ending the following Friday';
const NOW = new Date('2026-11-21T20:00:00.000Z');

// A one-page PDF with no text on it.
const BLANK_PDF = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj
trailer << /Root 1 0 R >>
%%EOF
`;

let html: Uint8Array;
let pdf: Uint8Array;

beforeAll(async () => {
  html = new Uint8Array(await readFile(join(FIXTURES, 'zz-statute-section.html')));
  pdf = new Uint8Array(await readFile(join(FIXTURES, 'zz-statute-section.pdf')));
});

function item(path: string, quote: string, url = CODE_URL): GroundItem {
  return { path, node: { source_url: url, quote, citation: 'ZZ Fixture Code 24.050' } };
}

function setup(answers: Readonly<Record<string, FakeAnswer>>) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, answers);
  return { bucket, fetcher, ctx: fixtureContext({ bucket, fetcher, now: NOW }) };
}

const htmlPage = (): Record<string, FakeAnswer> => ({
  [CODE_URL]: { body: html, contentType: 'text/html; charset=utf-8' },
});

const earlier: PreviousMarks = {
  'a.quote': {
    grounded: true,
    checked_at: '2026-06-01T00:00:00.000Z',
    text_sha256: 'b'.repeat(64),
    reason: 'grounded',
    source_url: CODE_URL,
    quote: CODE_QUOTE,
  },
};

describe('groundCited', () => {
  it('a statute page grounds the filing-week quote', async () => {
    const { ctx, bucket } = setup(htmlPage());
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    const sha = textSha256(extractHtmlText(new TextDecoder().decode(html)));
    expect(marks).toEqual({
      a: {
        grounded: true,
        checked_at: '2026-11-21T20:00:00.000Z',
        text_sha256: sha,
        reason: 'grounded',
      },
    });
    const stored = await bucket.getBytes(bucketKeys.textCache(sha));
    expect(stored === null ? null : textSha256(gunzipSync(stored).toString('utf8'))).toBe(sha);
  });

  it('a quote the page does not contain is not grounded', async () => {
    const { ctx } = setup(htmlPage());
    const marks = await groundCited(
      ctx,
      [item('a', 'beginning the first Tuesday in June and ending the following Friday')],
      {
        state: 'ZZ',
        previous: null,
      },
    );
    expect(marks['a']).toMatchObject({
      grounded: false,
      reason: 'not_found',
      checked_at: '2026-11-21T20:00:00.000Z',
    });
  });

  it('a refused fetch carries an earlier grounding', async () => {
    const { ctx } = setup({ [CODE_URL]: { kind: 'disallowed', reason: 'daily_cap' } });
    const marks = await groundCited(ctx, [item('a.quote', CODE_QUOTE)], {
      state: 'ZZ',
      previous: earlier,
    });
    expect(marks).toEqual({
      'a.quote': {
        grounded: true,
        checked_at: '2026-06-01T00:00:00.000Z',
        text_sha256: 'b'.repeat(64),
        reason: 'carried',
      },
    });
  });

  it('an earlier grounding of another quote is not carried', async () => {
    const { ctx } = setup({ [CODE_URL]: { kind: 'challenge', status: 403 } });
    const marks = await groundCited(ctx, [item('a.quote', 'ending the following Friday')], {
      state: 'ZZ',
      previous: earlier,
    });
    expect(marks['a.quote']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'challenge',
    });
  });

  it('a refused fetch with no earlier grounding is ungrounded', async () => {
    const { ctx } = setup({ [CODE_URL]: { kind: 'disallowed', reason: 'daily_cap' } });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    expect(marks['a']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'refused',
    });
  });

  it('maps not_https and fetch errors to their reasons', async () => {
    const other = 'https://example.test/zz/other';
    const { ctx } = setup({
      [CODE_URL]: { kind: 'disallowed', reason: 'not_https' },
      [other]: { kind: 'error', status: 500, reason: 'http_status' },
    });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE), item('b', CODE_QUOTE, other)], {
      state: null,
      previous: null,
    });
    expect([marks['a']?.reason, marks['b']?.reason]).toEqual(['not_https', 'fetch_error']);
  });

  it('a windows-1252 page grounds a quote across its single-byte no-break space', async () => {
    // The encoding is declared only by an http-equiv meta; the header carries no charset.
    const page = Uint8Array.from(
      '<html><head><meta http-equiv=Content-Type content="text/html; charset=windows-1252"></head>' +
        '<body><p class=MsoNormal>Region 31:\xa0Kane County</p></body></html>',
      (char) => char.charCodeAt(0),
    );
    const { ctx } = setup({ [CODE_URL]: { body: page, contentType: 'text/html' } });
    const marks = await groundCited(ctx, [item('a', 'Region 31: Kane County')], {
      state: 'ZZ',
      previous: null,
    });
    expect(marks['a']).toMatchObject({
      grounded: true,
      reason: 'grounded',
      text_sha256: textSha256('Region 31: Kane County'),
    });
  });

  it('one request per URL', async () => {
    const { ctx, fetcher } = setup(htmlPage());
    const marks = await groundCited(
      ctx,
      [item('a', CODE_QUOTE), item('b', 'the following Friday'), item('c', 'no such text')],
      {
        state: 'ZZ',
        previous: null,
      },
    );
    expect(fetcher.requests).toEqual([
      { url: CODE_URL, class: 'crawl', method: 'GET', state: 'ZZ' },
    ]);
    expect([marks['a']?.reason, marks['b']?.reason, marks['c']?.reason]).toEqual([
      'grounded',
      'grounded',
      'not_found',
    ]);
  });

  it('a records host is fetched with its registered class', async () => {
    const url = 'https://www.senate.gov/senators/SenateSalariesSince1789.htm';
    const { ctx, fetcher } = setup({
      [url]: { body: html, contentType: 'text/html; charset=utf-8' },
    });
    await groundCited(ctx, [item('pay', CODE_QUOTE, url)], { state: null, previous: null });
    expect(fetcher.requests).toEqual([{ url, class: 'adapter', method: 'GET' }]);
  });

  it('a listed document over the page limit is asked for with its own cap, and no other is', async () => {
    const large = 'https://waterburyct.org/filestorage/103431/106697/106738/2025_Charter.pdf';
    expect(LARGE_DOCUMENT_MAX_BYTES.get(large)).toBe(40_000_000);
    const { ctx, fetcher } = setup({
      ...htmlPage(),
      [large]: { body: pdf, contentType: 'application/pdf' },
    });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE), item('b', CODE_QUOTE, large)], {
      state: 'ZZ',
      previous: null,
    });
    expect(fetcher.requests).toEqual([
      { url: CODE_URL, class: 'crawl', method: 'GET', state: 'ZZ' },
      { url: large, class: 'crawl', method: 'GET', maxBytes: 40_000_000, state: 'ZZ' },
    ]);
    expect(marks['b']).toMatchObject({ grounded: true, reason: 'grounded' });
  });

  it('a refused host leaves its quote refused instead of failing', async () => {
    const { ctx, fetcher } = setup(htmlPage());
    const refusing = {
      ...fetcher,
      fetch: () => Promise.reject(new ForbiddenHostError('example.test')),
    };
    const marks = await groundCited({ ...ctx, fetcher: refusing }, [item('a', CODE_QUOTE)], {
      state: 'ZZ',
      previous: null,
    });
    expect(marks['a']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'refused',
    });
  });

  it('the PDF form of the section grounds the quote', async () => {
    const { ctx } = setup({ [CODE_URL]: { body: pdf, contentType: 'application/pdf' } });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    expect(marks['a']).toMatchObject({ grounded: true, reason: 'grounded' });
  });

  it('a PDF without a text layer leaves its quotes ungrounded', async () => {
    const { ctx } = setup({ [CODE_URL]: { body: BLANK_PDF, contentType: 'application/pdf' } });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    expect(marks['a']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'no_text_layer',
    });
  });

  it('an unreadable PDF and an unsupported type leave their quotes ungrounded', async () => {
    const other = 'https://example.test/zz/sheet';
    const { ctx } = setup({
      [CODE_URL]: {
        body: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
        contentType: 'application/pdf',
      },
      [other]: { body: 'a,b\n', contentType: 'text/csv' },
    });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE), item('b', CODE_QUOTE, other)], {
      state: 'ZZ',
      previous: null,
    });
    expect([marks['a']?.reason, marks['b']?.reason]).toEqual([
      'pdf_unreadable',
      'unsupported_type',
    ]);
  });

  it('logs one line per URL with the host, result and quote count, never a quote', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, htmlPage()), now: NOW, log });
    await groundCited(ctx, [item('a', CODE_QUOTE), item('b', 'the following Friday')], {
      state: 'ZZ',
      previous: null,
    });
    const ground = lines.filter((line) => line.parsed['event'] === 'templates.ground');
    expect(
      ground.map((line) => [line.parsed['host'], line.parsed['result'], line.parsed['quotes']]),
    ).toEqual([['example.test', 'ok', 2]]);
    expect(lines.some((line) => line.raw.includes('Friday') || line.raw.includes('cite='))).toBe(
      false,
    );
  });

  it('a plain-text page is read as UTF-8', async () => {
    const { ctx } = setup({
      [CODE_URL]: { body: `Filing: ${CODE_QUOTE}.`, contentType: 'text/plain' },
    });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    expect(marks['a']?.reason).toBe('grounded');
  });

  it('allows larger bodies for cited PDF URLs while keeping the default limit on HTML pages', async () => {
    const pdfUrl = 'https://example.test/zz/charter/2025_Charter.pdf';
    const { ctx, fetcher } = setup({
      [pdfUrl]: { body: pdf, contentType: 'application/pdf' },
    });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE, pdfUrl)], {
      state: 'CT',
      previous: null,
    });
    expect(marks['a']?.reason).toBe('grounded');
    expect(fetcher.requests).toEqual([
      {
        url: pdfUrl,
        class: 'crawl',
        method: 'GET',
        maxBytes: TEMPLATE_PDF_MAX_BYTES,
        state: 'CT',
      },
    ]);
  });

  it('grounds Code of Alabama section URLs directly via the public GraphQL endpoint', async () => {
    const alUrl = 'https://alison.legislature.state.al.us/code-of-alabama?section=12-17-61';
    const quote =
      'Each county shall constitute a district and shall have one resident district judge';
    const graphqlBody = JSON.stringify({
      data: {
        codesOfAlabama: {
          data: [
            {
              displayId: '12-17-61',
              title: 'Section 12-17-61 Number of Judges in Each District.',
              content: `<p>${quote}, except that:</p><p>(1) Lee County shall have two resident district judges.</p>`,
              history: '(Acts 1975, No. 1205.)',
            },
          ],
        },
      },
    });
    const { ctx, fetcher } = setup({
      [AL_GRAPHQL_URL]: { body: graphqlBody, contentType: 'application/json; charset=utf-8' },
    });
    const marks = await groundCited(ctx, [item('district.count', quote, alUrl)], {
      state: 'AL',
      previous: null,
    });
    expect(marks['district.count']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]).toMatchObject({
      url: AL_GRAPHQL_URL,
      class: 'api',
      method: 'POST',
      state: 'AL',
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'XMLHttpRequest',
      },
    });
  });

  it('falls back to the cited Alabama code page when GraphQL fails persistently', async () => {
    const alUrl = 'https://alison.legislature.state.al.us/code-of-alabama?section=24-1-24';
    const quote =
      'Except as provided in subsection (b), an authority shall consist of five commissioners appointed by the mayor, who shall designate the first chair.';
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        if (req.url === AL_GRAPHQL_URL) {
          return { kind: 'error', status: 503, reason: 'http_status' };
        }
        const bytes = new TextEncoder().encode(
          `<html><body><main><h1>Section 24-1-24</h1><p>(a) ${quote}</p></main></body></html>`,
        );
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const cacheKey = bucketKeys.rawCache(sha256, 'html');
        await bucket.putBytes(cacheKey, bytes, 'text/html');
        return {
          kind: 'ok',
          finalUrl: alUrl,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256,
          bytes: bytes.byteLength,
          cacheKey,
          via: 'browser',
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const marks = await groundCited(ctx, [item('housing', quote, alUrl)], {
      state: 'AL',
      previous: null,
    });
    expect(marks['housing']).toMatchObject({ grounded: true, reason: 'grounded' });
    // Two GraphQL attempts followed by one fallback render of the cited URL.
    expect(requests.map((req) => req.url)).toEqual([AL_GRAPHQL_URL, AL_GRAPHQL_URL, alUrl]);
  });

  it('retries once when a browser-rendered page first returns an empty SPA shell', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const bodies = [
      '<html><body><main></main></body></html>',
      `<html><body><main><p>${CODE_QUOTE} and all required statutory filing steps apply across every jurisdiction in the state.</p></main></body></html>`,
    ];
    let index = 0;
    const fetcher: Fetcher = {
      async fetch(req): Promise<FetchResult> {
        requests.push(req);
        const bytes = new TextEncoder().encode(bodies[Math.min(index, bodies.length - 1)] ?? '');
        index += 1;
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const cacheKey = bucketKeys.rawCache(sha256, 'html');
        await bucket.putBytes(cacheKey, bytes, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256,
          bytes: bytes.byteLength,
          cacheKey,
          via: 'browser',
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    expect(requests).toHaveLength(2);
    expect(marks['a']).toMatchObject({ grounded: true, reason: 'grounded' });
  });

  it('reports fetch_error instead of not_found when a browser-rendered page stays empty', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      async fetch(req): Promise<FetchResult> {
        requests.push(req);
        const bytes = new TextEncoder().encode('<html><body><main></main></body></html>');
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        const cacheKey = bucketKeys.rawCache(sha256, 'html');
        await bucket.putBytes(cacheKey, bytes, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256,
          bytes: bytes.byteLength,
          cacheKey,
          via: 'browser',
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    expect(requests).toHaveLength(2);
    expect(marks['a']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'fetch_error',
    });
  });

  it('an RTF document grounds the quote', async () => {
    const rtf = `{\\rtf1\\ansi{\\fonttbl{\\f0 Times;}}\\pard Filing: ${CODE_QUOTE}.\\par}`;
    const { ctx } = setup({
      [CODE_URL]: { body: rtf, contentType: 'application/rtf' },
    });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE)], { state: 'ZZ', previous: null });
    expect(marks['a']?.reason).toBe('grounded');
  });

  it('honors allowSavedCitation generically across states for verified HTML and PDF captures', async () => {
    const bucket = createMemoryBucket();
    const htmlUrl = 'https://elections.example.ca.gov/2026/supervisors';
    const pdfUrl = 'https://elections.example.tx.gov/2026/commissioners.pdf';
    const savedAt = '2026-11-19T10:00:00.000Z';
    const htmlBytes = new TextEncoder().encode(
      '<html><body><p>County Supervisor, 2nd District elected in 2024.</p></body></html>',
    );
    const htmlSha = createHash('sha256').update(htmlBytes).digest('hex');
    const htmlKey = bucketKeys.rawCache(htmlSha, 'html');
    await bucket.putBytes(htmlKey, htmlBytes, 'text/html');

    const pdfSha = createHash('sha256').update(pdf).digest('hex');
    const pdfKey = bucketKeys.rawCache(pdfSha, 'pdf');
    await bucket.putBytes(pdfKey, pdf, 'application/pdf');

    await indexCitationPages(bucket, [
      {
        run_id: 'local-1',
        source_id: null,
        url: htmlUrl,
        final_url: htmlUrl,
        via: 'browser_local',
        user_agent: 'FixtureBrowser/0.0.0',
        status: 200,
        content_type: 'text/html',
        bytes: htmlBytes.byteLength,
        sha256: htmlSha,
        key: htmlKey,
        capture: null,
        fetched_at: savedAt,
      },
      {
        run_id: 'local-1',
        source_id: null,
        url: pdfUrl,
        final_url: pdfUrl,
        via: 'browser_local',
        user_agent: 'FixtureBrowser/0.0.0',
        status: 200,
        content_type: 'application/pdf',
        bytes: pdf.byteLength,
        sha256: pdfSha,
        key: pdfKey,
        capture: null,
        fetched_at: savedAt,
      },
    ]);

    const fetcher = fakeFetcher(bucket, {
      [htmlUrl]: { kind: 'disallowed', reason: 'local_only', localBrowser: true },
      [pdfUrl]: { kind: 'challenge', status: 403 },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });

    // Without allowSavedCitation, generic non-NV saved citations are not substituted.
    const withoutOpt = await groundCited(
      ctx,
      [item('ca.d2', 'County Supervisor, 2nd District', htmlUrl)],
      { state: 'CA', previous: null },
    );
    expect(withoutOpt['ca.d2']?.grounded).toBe(false);

    // With allowSavedCitation, verified saved HTML and PDF captures ground at their original savedAt.
    const caMarks = await groundCited(
      ctx,
      [item('ca.d2', 'County Supervisor, 2nd District', htmlUrl)],
      { state: 'CA', previous: null, allowSavedCitation: true },
    );
    expect(caMarks['ca.d2']).toMatchObject({
      grounded: true,
      checked_at: savedAt,
      reason: 'grounded',
    });

    const txMarks = await groundCited(ctx, [item('tx.pdf', CODE_QUOTE, pdfUrl)], {
      state: 'TX',
      previous: null,
      allowSavedCitation: true,
    });
    expect(txMarks['tx.pdf']).toMatchObject({
      grounded: true,
      checked_at: savedAt,
      reason: 'grounded',
    });
    expect(fetcher.requests.some((req) => req.url === htmlUrl && req.checkCitation === true)).toBe(
      true,
    );
  });
});
