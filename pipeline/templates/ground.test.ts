import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateRawSync, gunzipSync } from 'node:zlib';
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
import { storedZip } from '../lib/zip.fixtures.ts';
import { AL_GRAPHQL_URL } from './al-law.ts';
import { NJ_STATUTES_ZIP_URL } from './nj-law.ts';
import {
  LARGE_DOCUMENT_MAX_BYTES,
  TEMPLATE_PDF_MAX_BYTES,
  extractStatuteEditionYear,
  groundCited,
  staleEditionWarnings,
} from './ground.ts';
import type { GroundItem, PreviousMarks } from './ground.ts';
import { SECOND_PUBLISHER_EDITION_AT, buildSecondPublisherCorpus } from './second-publisher.ts';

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

  it('grounds structured CSV and JSON exports only when allowStructuredText is enabled', async () => {
    const csvUrl = 'https://example.test/zz/results/2025.csv';
    const aspxCsvUrl = 'https://example.test/zz/resultsCSV.aspx?eid=1';
    const jsonUrl = 'https://example.test/zz/results/export.json';
    const { ctx } = setup({
      [csvUrl]: {
        body: '"County","Race"\n"Fixture","Fixture County Commissioner District 1"\n',
        contentType: 'binary/octet-stream',
      },
      [aspxCsvUrl]: {
        body: '100,"CITY OF FIXTURE DISTRICT 3 COUNCILOR",1\n',
        contentType: 'application/text',
      },
      [jsonUrl]: {
        body: JSON.stringify({ ballotItems: [{ name: 'Fixture City Mayor' }] }),
        contentType: 'application/octet-stream',
      },
    });
    const items = [
      item('csv', 'Fixture County Commissioner District 1', csvUrl),
      item('aspx', 'CITY OF FIXTURE DISTRICT 3 COUNCILOR', aspxCsvUrl),
      item('json', 'Fixture City Mayor', jsonUrl),
    ];
    const defaultMarks = await groundCited(ctx, items, { state: 'ZZ', previous: null });
    expect([
      defaultMarks['csv']?.reason,
      defaultMarks['aspx']?.reason,
      defaultMarks['json']?.reason,
    ]).toEqual(['unsupported_type', 'unsupported_type', 'unsupported_type']);

    const structuredMarks = await groundCited(ctx, items, {
      state: 'ZZ',
      previous: null,
      allowStructuredText: true,
    });
    expect([
      structuredMarks['csv']?.reason,
      structuredMarks['aspx']?.reason,
      structuredMarks['json']?.reason,
    ]).toEqual(['grounded', 'grounded', 'grounded']);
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

  it('logs a stale edition warning when grounding a quote against an outdated constitution PDF URL', async () => {
    const ga2016 =
      'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0';
    const { bucket, fetcher } = setup({
      [ga2016]: { body: pdf, contentType: 'application/pdf' },
    });
    const { log, lines } = captureLogger();
    const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
    const marks = await groundCited(
      ctx,
      [
        {
          path: 'courts.0.powers.0',
          node: { source_url: ga2016, quote: CODE_QUOTE, citation: 'Ga. Const. Art. VI, Sec. IV' },
        },
      ],
      { state: 'GA', previous: null },
    );
    expect(marks['courts.0.powers.0']?.reason).toBe('grounded');
    const warnings = lines
      .filter((line) => line.parsed['event'] === 'templates.stale_edition')
      .map((line) => line.parsed);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      level: 'warn',
      event: 'templates.stale_edition',
      state: 'GA',
      host: 'www.legis.ga.gov',
      pathname:
        '/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf',
      edition_year: 2016,
      current_year: 2026,
      quotes: 1,
    });
  });
});

describe('staleEditionWarnings', () => {
  it('detects outdated constitution and statute edition years while ignoring current, undated, and non-code URLs', () => {
    const ga2016 =
      'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/2ga-const-(v2)-2016-pdf.pdf?sfvrsn=f5de823e_0';
    const ga2025 =
      'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t46-(v34)-2025-pdf.pdf?sfvrsn=48adb3c4_0';
    const mn2022 = 'https://www.revisor.mn.gov/statutes/2022/cite/204C.33';
    const mnCurrent = 'https://www.revisor.mn.gov/statutes/cite/204C.33';
    const bill = 'https://gov.georgia.gov/document/2021-signed-legislation/hb-974/download';
    const guide =
      'https://jcaoc.georgiacourts.gov/wp-content/uploads/2020/07/Your-Guide-2020-pdf.pdf';

    expect(extractStatuteEditionYear(ga2016, 'Ga. Const. Art. VI, Sec. IV', 2026)).toBe(2016);
    expect(extractStatuteEditionYear(ga2025, 'O.C.G.A. § 46-2-1', 2026)).toBe(2025);
    expect(extractStatuteEditionYear(mn2022, 'Minn. Stat. 204C.33', 2026)).toBe(2022);
    expect(extractStatuteEditionYear(mnCurrent, 'Minn. Stat. 204C.33', 2026)).toBeNull();
    expect(extractStatuteEditionYear(bill, 'Georgia HB 974', 2026)).toBeNull();
    expect(extractStatuteEditionYear(guide, 'Ga. Const. Art. VI', 2026)).toBeNull();

    const warnings = staleEditionWarnings(
      [
        {
          path: 'courts.0.powers.0',
          node: { source_url: ga2016, quote: 'a', citation: 'Ga. Const. Art. VI, Sec. IV' },
        },
        {
          path: 'courts.1.powers.0',
          node: { source_url: ga2016, quote: 'b', citation: 'Ga. Const. Art. VI, Sec. IV' },
        },
        {
          path: 'statewide.0.pay',
          node: { source_url: ga2025, quote: 'c', citation: 'O.C.G.A. § 46-2-1' },
        },
        {
          path: 'counties.0.canvass',
          node: { source_url: mn2022, quote: 'd', citation: 'Minn. Stat. 204C.33' },
        },
        {
          path: 'counties.1.canvass',
          node: { source_url: mnCurrent, quote: 'e', citation: 'Minn. Stat. 204C.33' },
        },
        {
          path: 'courts.0.pay',
          node: { source_url: bill, quote: 'f', citation: 'Georgia HB 974' },
        },
      ],
      2026,
    );
    expect(warnings).toEqual([
      { url: ga2016, editionYear: 2016, currentYear: 2026, quotes: 2 },
      { url: mn2022, editionYear: 2022, currentYear: 2026, quotes: 1 },
    ]);
  });

  it('grounds multiple New Jersey gateway URLs with a single fetch of STATUTES-TEXT.zip', async () => {
    const njUrl1 =
      'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/37993/38549?f=templates$fn=document-frame.htm$3.0';
    const njUrl2 =
      'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/112/1246?f=templates$fn=document-frameset.htm$3.0';
    const archive = storedZip([
      {
        name: 'STATUTES.TXT',
        data: Buffer.from(
          [
            'New Jersey Permanent Statutes through P.L.2026 c.90',
            `19:13-5. ${CODE_QUOTE}.`,
            '40:20-20. The board of county commissioners shall consist of five members.',
          ].join('\n'),
          'utf8',
        ),
      },
    ]);
    const { ctx, fetcher } = setup({
      [NJ_STATUTES_ZIP_URL]: { body: new Uint8Array(archive), contentType: 'application/zip' },
    });
    const marks = await groundCited(
      ctx,
      [
        item('nj.a', CODE_QUOTE, njUrl1),
        item('nj.b', 'The board of county commissioners shall consist of five members.', njUrl2),
      ],
      { state: 'NJ', previous: null },
    );
    expect(marks['nj.a']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks['nj.b']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]?.url).toBe(NJ_STATUTES_ZIP_URL);
  });

  it('grounds www.nysenate.gov citations via the open public PDF endpoint without an API key', async () => {
    const nyHtmlUrl = 'https://www.nysenate.gov/legislation/laws/PBO/3';
    const nyOpenPdf = 'https://legislation.nysenate.gov/pdf/laws/PBO3';
    const { ctx, fetcher } = setup({
      [nyOpenPdf]: { body: pdf, contentType: 'application/pdf' },
    });
    const marks = await groundCited(ctx, [item('ny.pbo', CODE_QUOTE, nyHtmlUrl)], {
      state: 'NY',
      previous: null,
    });
    expect(marks['ny.pbo']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(fetcher.requests).toEqual([
      {
        url: nyOpenPdf,
        class: 'crawl',
        method: 'GET',
        maxBytes: TEMPLATE_PDF_MAX_BYTES,
        state: 'NY',
      },
    ]);
  });

  it('falls back to the Augusta GA official charter PDF when Municode is challenged or refused', async () => {
    const columbusMunicode =
      'https://library.municode.com/ga/columbus/codes/code_of_ordinances?nodeId=PTICH';
    const augustaColumbusPdf = 'https://www.augustaga.gov/DocumentCenter/View/19614';
    const { ctx, fetcher } = setup({
      [columbusMunicode]: { kind: 'challenge', status: 403 },
      [augustaColumbusPdf]: { body: pdf, contentType: 'application/pdf' },
    });
    const marks = await groundCited(ctx, [item('ga.columbus', CODE_QUOTE, columbusMunicode)], {
      state: 'GA',
      previous: null,
    });
    expect(marks['ga.columbus']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(fetcher.requests.map((r) => r.url)).toEqual([columbusMunicode, augustaColumbusPdf]);
  });

  it('extracts paragraphs from a DOCX file even when served as application/zip', async () => {
    const xml = Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${CODE_QUOTE}</w:t></w:r></w:p></w:body></w:document>`,
      'utf8',
    );
    const name = Buffer.from('word/document.xml', 'utf8');
    const compressed = deflateRawSync(xml);
    let crc = 0xffffffff;
    for (const byte of xml) {
      crc ^= byte;
      for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(xml.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(xml.length, 24);
    central.writeUInt16LE(name.length, 28);
    const offset = local.length + name.length + compressed.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length + name.length, 12);
    eocd.writeUInt32LE(offset, 16);
    const docxBytes = new Uint8Array(Buffer.concat([local, name, compressed, central, name, eocd]));

    const docxUrl = 'https://nj.gov/elections/schedule.docx';
    const { ctx } = setup({
      [docxUrl]: { body: docxBytes, contentType: 'application/zip' },
    });
    const marks = await groundCited(ctx, [item('a', CODE_QUOTE, docxUrl)], {
      state: 'NJ',
      previous: null,
    });
    expect(marks['a']).toMatchObject({
      grounded: true,
      reason: 'grounded',
      checked_at: NOW.toISOString(),
    });
  });

  it('falls back to the second law publisher when a covered state host challenges, preserving edition date and newer prior checks', async () => {
    const ncUrl =
      'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_7A/GS_7A-61.html';
    const ncQuote =
      'Each district attorney shall devote his full time to the duties of his office.';
    const corpus = buildSecondPublisherCorpus('NC', [
      {
        section_number: '7A-61',
        section_title: 'District attorney',
        text: ncQuote,
        act_status: 'in_force',
      },
    ]);
    const { ctx } = setup({
      [ncUrl]: { kind: 'challenge', status: 403 },
    });
    const ncItem: GroundItem = {
      path: 'statewide.0.job_restrictions.0',
      node: { source_url: ncUrl, quote: ncQuote, citation: 'G.S. 7A-61' },
    };

    const marks = await groundCited(ctx, [ncItem], {
      state: 'NC',
      previous: null,
      secondPublisher: () => Promise.resolve(corpus),
    });
    expect(marks['statewide.0.job_restrictions.0']).toMatchObject({
      grounded: true,
      reason: 'grounded',
      checked_at: SECOND_PUBLISHER_EDITION_AT,
    });

    // Never replace a newer earlier check date with an older second-publisher edition date.
    const newerPrevious: PreviousMarks = {
      'statewide.0.job_restrictions.0': {
        grounded: true,
        checked_at: '2026-11-15T00:00:00.000Z',
        text_sha256: 'd'.repeat(64),
        reason: 'grounded',
        source_url: ncUrl,
        quote: ncQuote,
      },
    };
    const preserved = await groundCited(ctx, [ncItem], {
      state: 'NC',
      previous: newerPrevious,
      secondPublisher: () => Promise.resolve(corpus),
    });
    expect(preserved['statewide.0.job_restrictions.0']).toEqual({
      grounded: true,
      checked_at: '2026-11-15T00:00:00.000Z',
      text_sha256: 'd'.repeat(64),
      reason: 'carried',
    });

    // Strict calendar rule paths never use the second law publisher fallback.
    const strictMarks = await groundCited(ctx, [ncItem], {
      state: 'NC',
      previous: null,
      rulePaths: new Set(['statewide.0.job_restrictions.0']),
      secondPublisher: () => Promise.resolve(corpus),
    });
    expect(strictMarks['statewide.0.job_restrictions.0']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'challenge',
    });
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

  it('treats an HTML response at a PDF URL as a refusal and preserves prior verified proof', async () => {
    const payPdfUrl = 'https://example.test/nm/official-pay-table.pdf';
    const blockHtml =
      '<!DOCTYPE html><html><head><title>Access Denied</title></head><body><p>Request blocked by security policy.</p></body></html>';
    const priorPdfMark: PreviousMarks = {
      'statewide.0.pay': {
        grounded: true,
        checked_at: '2026-10-15T12:00:00.000Z',
        text_sha256: 'c'.repeat(64),
        reason: 'grounded',
        source_url: payPdfUrl,
        quote: CODE_QUOTE,
      },
    };

    // Case 1: HTTP 200 text/html at a .pdf URL carries the prior verified proof and its date.
    const htmlHeader = setup({
      [payPdfUrl]: { body: blockHtml, contentType: 'text/html; charset=utf-8' },
    });
    const carried = await groundCited(
      htmlHeader.ctx,
      [item('statewide.0.pay', CODE_QUOTE, payPdfUrl)],
      {
        state: 'ZZ',
        previous: priorPdfMark,
      },
    );
    expect(carried['statewide.0.pay']).toEqual({
      grounded: true,
      checked_at: '2026-10-15T12:00:00.000Z',
      text_sha256: 'c'.repeat(64),
      reason: 'carried',
    });

    // Without prior proof, it is marked refused rather than not_found.
    const noPrior = await groundCited(
      htmlHeader.ctx,
      [item('statewide.0.pay', CODE_QUOTE, payPdfUrl)],
      {
        state: 'ZZ',
        previous: null,
      },
    );
    expect(noPrior['statewide.0.pay']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'refused',
    });

    // Case 2: HTTP 200 claiming application/pdf but sending an HTML block body also preserves prior proof.
    const spoofedHeader = setup({
      [payPdfUrl]: { body: blockHtml, contentType: 'application/pdf' },
    });
    const carriedSpoofed = await groundCited(
      spoofedHeader.ctx,
      [item('statewide.0.pay', CODE_QUOTE, payPdfUrl)],
      { state: 'ZZ', previous: priorPdfMark },
    );
    expect(carriedSpoofed['statewide.0.pay']).toEqual({
      grounded: true,
      checked_at: '2026-10-15T12:00:00.000Z',
      text_sha256: 'c'.repeat(64),
      reason: 'carried',
    });
  });
});
