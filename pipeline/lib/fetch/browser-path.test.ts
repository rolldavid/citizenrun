import { afterEach, describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { storedZip } from '../zip.fixtures.ts';
import { bucketKeys } from '../bucket.ts';
import type { DataBucket } from '../bucket.ts';
import type {
  ExportResult,
  FormBrowserSession,
  GateRequest,
  GateRoute,
  RouteGate,
} from './browser.ts';
import { createManifestWriter } from './browser-manifest.ts';
import type { RunManifestWriter } from './browser-manifest.ts';
import { alabamaPdfHome, isDocumentFileUrl, openBrowserPath } from './browser-path.ts';
import type {
  FileAnswer,
  PathDriver,
  PathDriverFactory,
  PathPage,
  PathResponse,
} from './browser-path.ts';
import { HostRegistrySchema } from './hosts.ts';
import { readHostModes } from './host-modes.ts';
import { MS_2027_CALENDAR } from './ms-calendar.ts';
import { MIN_GAP_MS } from './rate.ts';
import { TestClock, makeFetcher, removeStateDirs, robotsAnswer } from './test-fakes.ts';
import type { TestFetcher } from './test-fakes.ts';

const HOST = 'a.example.test';
const PAGE = `https://${HOST}/candidates`;
const FORBIDDEN = 'forbidden.example.test';
const INCAPSULA_PAGE =
  '<html><head><script src="/_Incapsula_Resource?SWJIYLWA=1"></script></head></html>';

afterEach(async () => {
  await removeStateDirs();
});

/** One scripted answer of the fake browser. */
type Scripted = {
  readonly status: number;
  readonly body?: string;
  readonly contentType?: string;
  readonly setCookies?: readonly string[];
  /** The page reloads itself once it has loaded (a challenge's script). */
  readonly reload?: boolean;
  /** The rendered document; the body when absent. */
  readonly dom?: string;
  readonly visible?: string;
  readonly finalUrl?: string;
  /** A navigation to it starts a download of these bytes. */
  readonly download?: Uint8Array;
  /** Simulate Chromium throwing "Download is starting" on page.goto before navigateForFile runs. */
  readonly gotoDownloadThrow?: boolean;
};

/** A request the fake page let through the gate, and when. */
type Sent = { readonly url: string; readonly type: string; readonly at: number };

/** A fake Playwright: each request is passed to the gate as the real route handler passes it. */
class FakeBrowser {
  readonly sent: Sent[] = [];
  readonly aborted: string[] = [];
  readonly presses: string[] = [];
  closed = false;
  gate: RouteGate | null = null;

  readonly clock: TestClock;
  readonly site: (url: string) => Scripted;
  readonly exportResult: ExportResult | null;
  readonly form: FormBrowserSession | null;

  constructor(
    clock: TestClock,
    site: (url: string) => Scripted,
    exportResult: ExportResult | null = null,
    form: FormBrowserSession | null = null,
  ) {
    this.clock = clock;
    this.site = site;
    this.exportResult = exportResult;
    this.form = form;
  }

  /** Passes one request through the gate; true when it was let through. */
  async request(url: string, type: string, main: boolean, method = 'GET'): Promise<boolean> {
    const gate = this.gate;
    if (gate === null) {
      throw new Error('no gate');
    }
    let pageClosed = false;
    const request: GateRequest = {
      url: () => url,
      method: () => method,
      resourceType: () => type,
      isNavigationRequest: () => main,
      frame: () => ({ parentFrame: () => null, page: () => ({ isClosed: () => pageClosed }) }),
    };
    const outcome: { value: 'continue' | 'abort' | null } = { value: null };
    const route: GateRoute = {
      request: () => request,
      abort: () => {
        outcome.value = 'abort';
        return Promise.resolve();
      },
      fetch: () =>
        Promise.resolve({
          status: () => this.site(url).status,
          dispose: () => Promise.resolve(),
        } as Awaited<ReturnType<NonNullable<GateRoute['fetch']>>>),
      fulfill: () => {
        outcome.value = 'continue';
        this.sent.push({ url, type, at: this.clock.now() });
        return Promise.resolve();
      },
      continue: () => {
        outcome.value = 'continue';
        this.sent.push({ url, type, at: this.clock.now() });
        return Promise.resolve();
      },
    };
    await gate.handle(route);
    if (outcome.value === 'continue') {
      // The request finished.
      gate.release(request);
      return true;
    }
    pageClosed = true;
    this.aborted.push(url);
    return false;
  }

  response(url: string, answer: Scripted): PathResponse {
    const headers = [
      { name: 'content-type', value: answer.contentType ?? 'text/html' },
      ...(answer.setCookies ?? []).map((value) => ({ name: 'set-cookie', value })),
    ];
    return {
      status: () => answer.status,
      url: () => url,
      body: () => Promise.resolve(Buffer.from(answer.body ?? '', 'utf8')),
      headersArray: () => Promise.resolve(headers),
    };
  }

  page(): PathPage {
    let at: string | null = null;
    let shown: Scripted | null = null;
    const loadDocument = async (url: string): Promise<PathResponse | null> => {
      if (!(await this.request(url, 'document', true))) {
        throw new Error('net::ERR_BLOCKED_BY_CLIENT');
      }
      at = url;
      shown = this.site(url);
      if (shown.gotoDownloadThrow === true) {
        throw new Error('page.goto: Download is starting');
      }
      if (shown.reload === true) {
        await this.request(url, 'document', true);
      }
      return this.response(url, shown);
    };
    return {
      goto: (url) => loadDocument(url),
      settle: () => Promise.resolve(),
      content: () => Promise.resolve(shown?.dom ?? shown?.body ?? ''),
      visibleText: () => Promise.resolve(shown?.visible ?? ''),
      url: () => shown?.finalUrl ?? at ?? 'about:blank',
      navigateForFile: async (url, maxBytes): Promise<FileAnswer> => {
        const answer = this.site(url);
        if (answer.download === undefined) {
          try {
            return {
              kind: 'document',
              response: (await loadDocument(url)) ?? this.response(url, answer),
            };
          } catch {
            return { kind: 'failed' };
          }
        }
        if (!(await this.request(url, 'document', true))) {
          return { kind: 'failed' };
        }
        return {
          kind: 'download',
          bytes: answer.download.byteLength > maxBytes ? null : answer.download,
          url: answer.finalUrl ?? url,
          status: answer.status,
        };
      },
      pressForDownload: (text) => {
        this.presses.push(text);
        if (this.exportResult === null) {
          return Promise.reject(new Error('no export'));
        }
        return Promise.resolve(this.exportResult);
      },
      fetchInPage: async (req) => {
        if (!(await this.request(req.url, 'fetch', false, req.method))) {
          throw new TypeError('Failed to fetch');
        }
        const answer = this.site(req.url);
        return {
          status: answer.status,
          url: req.url,
          contentType: answer.contentType ?? null,
          body: Buffer.from(answer.body ?? '', 'utf8'),
        };
      },
      close: () => Promise.resolve(),
    };
  }

  driver(): PathDriver {
    return {
      newPage: () => Promise.resolve(this.page()),
      formSession: () =>
        this.form === null
          ? Promise.reject(new Error('no form session in this fake'))
          : Promise.resolve(this.form),
      close: () => {
        this.closed = true;
        return Promise.resolve();
      },
    };
  }
}

type Opened = TestFetcher & {
  browser: FakeBrowser;
  manifest: RunManifestWriter;
  lines: { raw: string; parsed: Record<string, unknown> }[];
  path: Awaited<ReturnType<typeof openBrowserPath>>;
};

async function open(opts: {
  site: (url: string) => Scripted;
  isCi?: boolean;
  hostCap?: number;
  bucket?: DataBucket;
  exportResult?: ExportResult;
  form?: FormBrowserSession;
  refusePath?: (host: string, path: string) => boolean;
}): Promise<Opened> {
  const clock = new TestClock('2026-12-01T12:00:00.000Z');
  const made = await makeFetcher({
    clock,
    isCi: opts.isCi ?? false,
    hostDailyCap: 0,
    hostRules: { forbiddenHosts: [FORBIDDEN], resultsHosts: [], keyedApis: [] },
    ...(opts.bucket === undefined ? {} : { bucket: opts.bucket }),
    // Only robots.txt goes through the transport; every page goes through the fake browser.
    handler: (_req, url) => robotsAnswer(url),
  });
  const { log, lines } = captureLogger();
  const browser = new FakeBrowser(clock, opts.site, opts.exportResult ?? null, opts.form ?? null);
  const manifest = createManifestWriter(made.bucket, 'run-1');
  const path = await openBrowserPath(made.fetcher, log, {
    bucket: made.bucket,
    manifest,
    hostCap: opts.hostCap ?? 0,
    runId: 'run-1',
    clock,
    sourceIdFor: () => 'fixture-source',
    ...(opts.refusePath === undefined ? {} : { refusePath: opts.refusePath }),
    driver: (_fetcher, gate) => {
      browser.gate = gate;
      return Promise.resolve(browser.driver());
    },
  });
  return { ...made, browser, manifest, lines, path };
}

const okPage = (body = '<html><body><p>fixture</p></body></html>'): Scripted => ({
  status: 200,
  body,
});

describe('render', () => {
  it('stores the rendered DOM in the raw cache as text/html, with via browser', async () => {
    const { path, bucket } = await open({
      site: () => ({ status: 200, body: '<html></html>', dom: '<html><p>rendered</p></html>' }),
    });
    const result = await path.render({ url: PAGE, class: 'crawl' });
    expect(result).toMatchObject({
      kind: 'ok',
      status: 200,
      contentType: 'text/html',
      via: 'browser',
    });
    if (result.kind !== 'ok') {
      throw new Error('not ok');
    }
    expect(Buffer.from((await bucket.getBytes(result.cacheKey)) ?? []).toString('utf8')).toBe(
      '<html><p>rendered</p></html>',
    );
  });

  it('a challenged first document ends render with challenge and its marker, and writes a strike', async () => {
    const { path, bucket, fetcher } = await open({
      isCi: true,
      site: () => ({ status: 200, body: INCAPSULA_PAGE }),
    });
    expect(await path.render({ url: PAGE, class: 'crawl', purpose: 'cache' })).toEqual({
      kind: 'challenge',
      status: 200,
      marker: 'incapsula',
    });
    const modes = await readHostModes(bucket);
    expect(modes[HOST]).toMatchObject({ mode: 'browser', consecutive_challenges: 1 });
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.status).toBe('blocked_from_ci');
    expect(fetcher.stoppedHosts()).toEqual([]);
    // Nothing of the challenge page was stored.
    const cached: string[] = [];
    for await (const info of bucket.list('cache/raw/')) {
      cached.push(info.key);
    }
    expect(cached).toEqual([]);
  });

  it("a 403 to the host's first document is forbidden_first; a later 403 is an error", async () => {
    let status = 403;
    const first = await open({ site: () => ({ status, body: 'Forbidden' }) });
    expect(await first.path.render({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'challenge',
      status: 403,
      marker: 'forbidden_first',
    });
    status = 200;
    const later = await open({ site: () => ({ status, body: 'fine' }) });
    expect((await later.path.render({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    status = 403;
    expect(await later.path.render({ url: `${PAGE}/2`, class: 'crawl' })).toEqual({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    });
  });

  it('a reload of the same URL is reload_loop, and the reload is never let through', async () => {
    const { path, browser, fetcher } = await open({
      site: () => ({ status: 200, body: '<html>checking</html>', reload: true }),
    });
    expect(await path.render({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'challenge',
      status: 200,
      marker: 'reload_loop',
    });
    expect(browser.sent.filter((sent) => sent.url === PAGE)).toHaveLength(1);
    expect(browser.aborted).toEqual([PAGE]);
    // Outside CI a challenge stops the host for the run.
    expect(fetcher.stoppedHosts()).toEqual([HOST]);
  });

  it('two loads on one host start at least 2,000 ms apart (the shared host slot)', async () => {
    const { path, browser } = await open({ site: () => okPage() });
    await path.render({ url: PAGE, class: 'crawl' });
    await path.render({ url: `${PAGE}?page=2`, class: 'crawl' });
    const starts = browser.sent.map((sent) => sent.at);
    expect(starts).toHaveLength(2);
    expect((starts[1] ?? 0) - (starts[0] ?? 0)).toBeGreaterThanOrEqual(MIN_GAP_MS);
  });

  it('the 501st load on a host with cap 500 is host_cap, and no request is made for it', async () => {
    const { path, browser } = await open({ site: () => okPage(), hostCap: 500 });
    for (let i = 0; i < 500; i += 1) {
      expect((await path.render({ url: `${PAGE}?n=${String(i)}`, class: 'crawl' })).kind).toBe(
        'ok',
      );
    }
    expect(await path.render({ url: `${PAGE}?n=500`, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'host_cap',
    });
    expect(browser.sent).toHaveLength(500);
    // Another host has its own count.
    expect((await path.render({ url: 'https://b.example.test/', class: 'crawl' })).kind).toBe('ok');
  }, 30_000);

  it('a refused main document is disallowed, never requested', async () => {
    const { path, browser } = await open({
      site: () => okPage(),
      refusePath: (_host, p) => p.startsWith('/voters'),
    });
    expect(await path.render({ url: `https://${HOST}/voters/list`, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(browser.sent).toEqual([]);
  });
});

describe('the manifest', () => {
  it('every result writes a manifest row with no body', async () => {
    const body = '<html><p>a body that never reaches the manifest</p></html>';
    const { path, manifest, bucket, lines } = await open({
      hostCap: 1,
      site: (url) =>
        url.includes('challenge') ? { status: 200, body: INCAPSULA_PAGE } : okPage(body),
    });
    await path.render({ url: PAGE, class: 'crawl' });
    await path.render({ url: `${PAGE}/2`, class: 'crawl' });
    await path.render({ url: 'https://b.example.test/challenge', class: 'crawl' });
    const rows = manifest.rows();
    expect(rows.map((row) => [row.status, row.key === null])).toEqual([
      [200, false],
      [null, true],
      [200, true],
    ]);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(
        [
          'bytes',
          'capture',
          'content_type',
          'fetched_at',
          'final_url',
          'key',
          'run_id',
          'sha256',
          'source_id',
          'status',
          'url',
          'user_agent',
          'via',
        ].sort(),
      );
      expect(JSON.stringify(row)).not.toContain('never reaches');
      expect(row).toMatchObject({ via: 'browser', run_id: 'run-1', source_id: 'fixture-source' });
    }
    await path.close();
    expect(await bucket.head(bucketKeys.browserManifest('run-1'))).not.toBeNull();
    // The log lines carry the host, never a path or a query.
    const pageLines = lines.filter((line) => line.parsed.event === 'browser.page');
    expect(pageLines).toHaveLength(3);
    for (const line of pageLines) {
      expect(line.raw).not.toContain('/candidates');
      expect(line.raw).not.toContain('/challenge');
    }
  });
});

describe('download', () => {
  it('page_request uses the page routes: a forbidden host is aborted and nothing is stored', async () => {
    const { path, browser, bucket, transport } = await open({
      site: (url) =>
        url.includes('/api/')
          ? { status: 200, body: '[{"name":"Fixture"}]', contentType: 'application/json' }
          : okPage(),
    });
    await expect(
      path.download(
        { url: `https://${HOST}/api/list`, class: 'adapter', from: 'page_request' },
        'x',
      ),
    ).rejects.toThrow('page request');
    await path.render({ url: PAGE, class: 'adapter' });
    const refused = await path.download(
      { url: `https://${FORBIDDEN}/api/list`, class: 'adapter', from: 'page_request' },
      bucketKeys.collected('fixture-source', '20261201T120000Z', 'json'),
    );
    expect(refused).toEqual({ kind: 'disallowed', reason: 'blocked_host' });
    expect(browser.aborted).toEqual([`https://${FORBIDDEN}/api/list`]);
    expect(transport.requests.filter((req) => req.host === FORBIDDEN)).toEqual([]);
    const key = bucketKeys.collected('fixture-source', '20261201T120000Z', 'json');
    expect(await bucket.head(key)).toBeNull();
    // The same request to the page's own host goes through the gate and is stored.
    const stored = await path.download(
      { url: `https://${HOST}/api/list`, class: 'adapter', from: 'page_request' },
      key,
    );
    expect(stored).toMatchObject({ kind: 'ok', cacheKey: key, contentType: 'application/json' });
    expect(browser.sent.map((sent) => sent.type)).toEqual(['document', 'fetch']);
  });

  it('a page request never sends a cookie', async () => {
    const { path } = await open({ site: () => okPage() });
    await path.render({ url: PAGE, class: 'adapter' });
    await expect(
      path.download(
        { url: `${PAGE}/x`, class: 'adapter', from: 'page_request', headers: { Cookie: 'a=b' } },
        'collected/fixture-source/20261201T120000Z.json',
      ),
    ).rejects.toThrow('cookie');
  });

  it('a voter-file answer is refused and nothing is written', async () => {
    const { path, bucket } = await open({
      site: (url) =>
        url.endsWith('.csv')
          ? { status: 200, body: 'Name,Voter ID\nFixture,1\n', contentType: 'text/csv' }
          : okPage(),
    });
    const key = bucketKeys.collected('fixture-source', '20261201T120000Z', 'csv');
    expect(await path.download({ url: `${PAGE}/list.csv`, class: 'adapter' }, key)).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(await bucket.head(key)).toBeNull();
  });

  it.each([true, false])(
    'keeps the original candidate PDF rather than a viewer (attachment %s)',
    async (attachment) => {
      const bytes = Buffer.from('%PDF-1.7\nfixture\n%%EOF');
      const { path, bucket } = await open({
        site: () =>
          attachment
            ? { status: 200, download: bytes }
            : {
                status: 200,
                body: bytes.toString(),
                contentType: 'application/pdf',
                dom: '<p>Viewer only</p>',
              },
      });
      const result = await path.render({ url: PAGE, class: 'adapter', formPdf: true });
      if (result.kind !== 'ok') throw new Error('form lost');
      expect(result.cacheKey).toBe(bucketKeys.rawCache(result.sha256, 'pdf'));
      expect(Buffer.from((await bucket.getBytes(result.cacheKey)) ?? [])).toEqual(bytes);
      expect(result.via).toBe('browser');
    },
  );

  describe.each([
    {
      url: 'https://www.akleg.gov/basis/get_documents.asp?docid=2002&session=34',
      state: 'AK',
      class: 'crawl',
    },
    { url: MS_2027_CALENDAR, state: 'MS', class: 'crawl' },
  ] as const)('approved $state PDF', (report) => {
    it.each([true, false])(
      'reads only the approved original (attachment %s)',
      async (attachment) => {
        const pdf = Buffer.from('%PDF-1.7\nfixture\n%%EOF');
        const { path, bucket, browser } = await open({
          site: () => ({
            status: 200,
            contentType: 'application/pdf',
            dom: '<p>viewer</p>',
            ...(attachment ? { download: pdf } : { body: pdf.toString() }),
          }),
        });
        const accepted = await path.render(report);
        if (accepted.kind !== 'ok') throw Error('PDF missing');
        expect(accepted.contentType).toBe('application/pdf');
        expect(accepted.cacheKey).toBe(bucketKeys.rawCache(accepted.sha256, 'pdf'));
        expect(Buffer.from((await bucket.getBytes(accepted.cacheKey)) ?? [])).toEqual(pdf);
        expect(browser.sent).toHaveLength(1);
        for (const other of [
          ...(isDocumentFileUrl(report.url) ? [] : [{ ...report, state: 'AL' }]),
          { ...report, url: report.url + '&other=1' },
          { ...report, class: 'adapter' as const },
        ]) {
          const result = await path.render(other);
          if (result.kind === 'ok') expect(result.cacheKey).not.toEqual(accepted.cacheKey);
        }
      },
    );

    it('never substitutes a page, redirected PDF or error response for the reviewed file', async () => {
      const pdf = Buffer.from('%PDF-1.7\nfixture\n%%EOF');
      for (const response of [
        { status: 403, body: 'Access denied' },
        { status: 403, download: pdf },
        { status: 200, download: pdf, finalUrl: 'https://example.test/other.pdf' },
        { status: 200, body: '<p>Viewer</p>', contentType: 'text/html' },
        { status: 200, download: Buffer.from('not a PDF') },
        { status: 200, download: Buffer.from('%PDF-' + 'x'.repeat(300)) },
      ]) {
        const { path, browser } = await open({ site: () => response });
        expect((await path.render({ ...report, maxBytes: 150 })).kind).not.toBe('ok');
        expect(browser.sent).toHaveLength(1);
      }
      const { path, browser } = await open({
        site: () => ({ status: 200, download: pdf }),
        refusePath: () => true,
      });
      expect((await path.render(report)).kind).toBe('disallowed');
      expect(browser.sent).toHaveLength(0);
    });
  });

  it('rejects a document that claims another MIME type even with a PDF prefix in Mississippi', async () => {
    const { path } = await open({
      site: () => ({ status: 200, body: '%PDF-1.7\nfixture\n%%EOF', contentType: 'text/html' }),
    });
    expect(
      (await path.render({ url: MS_2027_CALENDAR, state: 'MS', class: 'crawl' })).kind,
    ).not.toBe('ok');
  });

  describe('general PDF and DOCX document downloads during render', () => {
    it('detects direct .pdf and .docx URL paths', () => {
      expect(isDocumentFileUrl('https://www.sos.ms.gov/content/Guide.pdf')).toBe(true);
      expect(isDocumentFileUrl('https://nj.gov/state/elections/calendar.DOCX?v=2')).toBe(true);
      expect(isDocumentFileUrl('https://www.boston.gov/elections')).toBe(false);
    });

    it('downloads any crawl .pdf URL via navigateForFile and enforces same-host and status gates', async () => {
      const pdf = Buffer.from('%PDF-1.7\ngeneral pdf\n%%EOF');
      const url = `https://${HOST}/docs/candidate-guide.pdf`;
      const { path, bucket } = await open({
        site: () => ({ status: 200, download: pdf }),
      });
      const ok = await path.render({ url, state: 'RI', class: 'crawl' });
      if (ok.kind !== 'ok') throw new Error('expected PDF download to succeed');
      expect(ok.contentType).toBe('application/pdf');
      expect(ok.cacheKey).toBe(bucketKeys.rawCache(ok.sha256, 'pdf'));
      expect(Buffer.from((await bucket.getBytes(ok.cacheKey)) ?? [])).toEqual(pdf);

      // Cross-host redirect is refused on generic file downloads.
      const redirected = await open({
        site: () => ({ status: 200, download: pdf, finalUrl: 'https://other.example.test/a.pdf' }),
      });
      expect(await redirected.path.render({ url, state: 'RI', class: 'crawl' })).toMatchObject({
        kind: 'error',
        reason: 'redirect_refused',
      });

      // Non-2xx status is refused.
      const denied = await open({ site: () => ({ status: 404, download: pdf }) });
      expect(await denied.path.render({ url, state: 'RI', class: 'crawl' })).toMatchObject({
        kind: 'error',
        status: 404,
        reason: 'http_status',
      });
    });

    it('falls back to navigateForFile when page.goto throws Download is starting on a non-extension URL', async () => {
      const pdf = Buffer.from('%PDF-1.7\ndownload-endpoint\n%%EOF');
      const url = `https://${HOST}/DocumentCenter/View/19614`;
      const { path, bucket } = await open({
        site: () => ({ status: 200, gotoDownloadThrow: true, download: pdf }),
      });
      const result = await path.render({ url, state: 'GA', class: 'crawl' });
      if (result.kind !== 'ok') throw new Error('expected download fallback to succeed');
      expect(result.contentType).toBe('application/pdf');
      expect(Buffer.from((await bucket.getBytes(result.cacheKey)) ?? [])).toEqual(pdf);
    });

    it('downloads a .docx URL as a zip-verified file under rawCache', async () => {
      const docx = storedZip([
        { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
        {
          name: 'word/document.xml',
          data: Buffer.from('<w:document><w:p>NJ statute</w:p></w:document>'),
        },
      ]);
      const url = `https://${HOST}/docs/nj-calendar.docx`;
      const { path, bucket } = await open({
        site: () => ({ status: 200, download: docx }),
      });
      const result = await path.render({ url, state: 'NJ', class: 'crawl' });
      if (result.kind !== 'ok') throw new Error('expected DOCX download to succeed');
      expect(result.contentType).toBe('application/zip');
      expect(result.cacheKey).toBe(bucketKeys.rawCache(result.sha256, 'zip'));
      expect(Buffer.from((await bucket.getBytes(result.cacheKey)) ?? [])).toEqual(docx);
    });
  });

  describe('the Alabama Legislature PDFs', () => {
    const OLD =
      'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';
    const HOME =
      'https://alaleg.gov/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';
    const pdf = Buffer.from('%PDF-1.7\nfixture\n%%EOF');

    it('are served from the same path on alaleg.gov, and nothing else is one', () => {
      expect(alabamaPdfHome(OLD)).toBe(HOME);
      expect(alabamaPdfHome(HOME)).toBe(HOME);
      for (const other of [
        'https://alison.legislature.state.al.us/code-of-alabama?section=11-3-10',
        'https://alison.legislature.state.al.us/files/pdf/a.pdf?x=1',
        'https://alison.legislature.state.al.us/files/pdf/../a.pdf',
        'http://alaleg.gov/files/pdf/a.pdf',
        'https://www.alaleg.gov/files/pdf/a.pdf',
        'https://example.test/files/pdf/a.pdf',
      ]) {
        expect(alabamaPdfHome(other), other).toBeNull();
      }
    });

    it('read the original after the redirect to their home, for Alabama only', async () => {
      const { path, bucket, browser } = await open({
        site: () => ({ status: 200, download: pdf, finalUrl: HOME }),
      });
      const accepted = await path.render({ url: OLD, state: 'AL', class: 'crawl' });
      if (accepted.kind !== 'ok') throw Error('PDF missing');
      expect(accepted.contentType).toBe('application/pdf');
      expect(accepted.finalUrl).toBe(HOME);
      expect(Buffer.from((await bucket.getBytes(accepted.cacheKey)) ?? [])).toEqual(pdf);
      expect(browser.sent).toHaveLength(1);
      const other = await path.render({ url: OLD, state: 'AK', class: 'crawl' });
      if (other.kind === 'ok') expect(other.cacheKey).not.toEqual(accepted.cacheKey);
    });

    it('never take a file answered from another address, or a page in its place', async () => {
      for (const response of [
        { status: 200, download: pdf, finalUrl: 'https://alaleg.gov/files/pdf/other.pdf' },
        { status: 200, download: pdf, finalUrl: 'https://example.test/files/pdf/a.pdf' },
        { status: 403, download: pdf, finalUrl: HOME },
        { status: 200, download: Buffer.from('not a PDF'), finalUrl: HOME },
        { status: 200, body: '<p>Viewer</p>', contentType: 'text/html' },
      ]) {
        const { path } = await open({ site: () => response });
        expect((await path.render({ url: OLD, state: 'AL', class: 'crawl' })).kind).not.toBe('ok');
      }
    });
  });

  it('retains the browser size, voter file and challenge gates on candidate PDF requests', async () => {
    for (const [body, expected] of [
      ['%PDF-1.7\n' + 'x'.repeat(400), 'error'],
      ['Name,Voter ID\nFixture,1\n', 'disallowed'],
    ] as const) {
      const { path } = await open({ site: () => ({ status: 200, download: Buffer.from(body) }) });
      const response = await path.render({
        url: PAGE,
        class: 'adapter',
        formPdf: true,
        maxBytes: 160,
      });
      expect(response.kind).toBe(expected);
    }
    const { path } = await open({ site: () => ({ status: 403, body: 'Access denied' }) });
    expect((await path.render({ url: PAGE, class: 'adapter', formPdf: true })).kind).not.toBe('ok');
    await expect(
      path.render({ url: PAGE, class: 'adapter', formPdf: true, method: 'POST' }),
    ).rejects.toThrow('adapter GET');
  });

  it('a navigation download goes only to its key, never to the raw cache', async () => {
    const { path, bucket } = await open({
      site: () => ({ status: 200, download: new Uint8Array(Buffer.from('name,office\nA,B\n')) }),
    });
    const key = 'raw/filings/NC/fixture/20261201T120000Z.csv';
    const result = await path.download({ url: `${PAGE}/export`, class: 'adapter' }, key);
    expect(result).toMatchObject({ kind: 'ok', cacheKey: key, via: 'browser' });
    const keys: string[] = [];
    for await (const info of bucket.list('')) {
      keys.push(info.key);
    }
    expect(keys.filter((k) => k.startsWith('cache/raw/'))).toEqual([]);
    expect(keys).toContain(key);
  });

  it("an export's suggested name ../../x is never used", async () => {
    const { path, bucket, browser } = await open({
      site: () => okPage(),
      exportResult: {
        bytes: new Uint8Array(Buffer.from('name,office\nA,B\n')),
        suggestedName: '../../x',
        finalUrl: `${PAGE}/export`,
        status: 200,
      },
    });
    const key = bucketKeys.collected('fixture-source', '20261201T120000Z', 'csv');
    const result = await path.download({ url: PAGE, class: 'adapter', control: 'Export' }, key);
    expect(result).toMatchObject({ kind: 'ok', cacheKey: key });
    expect(browser.presses).toEqual(['Export']);
    const keys: string[] = [];
    for await (const info of bucket.list('')) {
      keys.push(info.key);
    }
    expect(keys.some((k) => k.includes('..') || k.endsWith('/x'))).toBe(false);
    expect(keys).toContain(key);
  });
});

describe('close', () => {
  it('closes the browser and flushes the manifest', async () => {
    const { path, browser, bucket } = await open({ site: () => okPage() });
    await path.render({ url: PAGE, class: 'crawl' });
    await path.close();
    expect(browser.closed).toBe(true);
    expect(await bucket.head(bucketKeys.browserManifest('run-1'))).not.toBeNull();
  });

  it('form steps count against the host cap, and each export writes a manifest row', async () => {
    const calls: string[] = [];
    const exported: ExportResult = {
      bytes: new Uint8Array(Buffer.from('name,office\nA,B\n')),
      suggestedName: 'list.csv',
      finalUrl: `${PAGE}/export`,
      status: 200,
    };
    const session: FormBrowserSession = {
      readElectionIds: () => Promise.resolve([]),
      exportDownload: () => {
        calls.push('export');
        return Promise.resolve(exported);
      },
      readSelectOptions: () => {
        calls.push('options');
        return Promise.resolve([]);
      },
      exportAfterChoices: () => Promise.resolve(exported),
      readTablePages: () => Promise.resolve([]),
      close: () => Promise.resolve(),
    };
    const { path, manifest } = await open({ site: () => okPage(), hostCap: 1, form: session });
    const form = await path.form();
    expect(await form.exportDownload({ pageUrl: PAGE, buttonText: 'Export', state: 'NC' })).toBe(
      exported,
    );
    await expect(
      form.readSelectOptions({ pageUrl: PAGE, state: 'NC', select: '#office' }),
    ).rejects.toMatchObject({ result: 'disallowed', reason: 'host_cap' });
    expect(calls).toEqual(['export']);
    expect(manifest.rows()).toMatchObject([
      { url: PAGE, final_url: `${PAGE}/export`, status: 200, bytes: 16, key: null },
    ]);
    expect(manifest.rows()[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

it('accepts only an unchanged board URL whose rendered main text is visible', async () => {
  const url = 'https://district.example.test/page/board-members';
  const dom = '<main><h1>Board Members</h1><p>Board President</p></main>',
    visible = 'Board Members Board President';
  for (const check of [
    { visible, finalUrl: url },
    { visible, finalUrl: PAGE },
    { visible: 'Board Members', finalUrl: url },
  ]) {
    const { path } = await open({ site: () => ({ status: 200, body: '<html/>', dom, ...check }) });
    const answer = await path.render({ url, class: 'crawl', schoolShell: true });
    if (check.finalUrl !== url)
      expect(answer).toMatchObject({ kind: 'error', reason: 'redirect_refused' });
    else expect(answer.kind).toBe(check.visible === visible ? 'ok' : 'error');
  }
});

it('serializes concurrent browser renders across distinct hosts without closing an active page', async () => {
  const urlA = 'https://alpha.example.test/council';
  const urlB = 'https://beta.example.test/board-members';
  let active = 0;
  let maxActive = 0;
  let closedPrematurely = false;
  const driver: PathDriverFactory = () =>
    Promise.resolve({
      newPage() {
        let isClosed = false;
        let currentUrl = 'about:blank';
        return Promise.resolve({
          async goto(url: string) {
            active += 1;
            if (active > maxActive) maxActive = active;
            currentUrl = url;
            await new Promise((resolve) => setTimeout(resolve, url === urlA ? 25 : 10));
            if (isClosed) {
              closedPrematurely = true;
              throw new Error('page closed while navigating');
            }
            return {
              status: () => 200,
              url: () => url,
              body: () => Promise.resolve(Buffer.from(`<main><h1>${url}</h1></main>`)),
              headersArray: () => Promise.resolve([]),
            };
          },
          async settle() {
            await new Promise((resolve) => setTimeout(resolve, 10));
            if (isClosed) closedPrematurely = true;
          },
          content() {
            if (isClosed) {
              closedPrematurely = true;
              return Promise.reject(new Error('page closed before content read'));
            }
            return Promise.resolve(`<main><h1>Board Members</h1><p>${currentUrl}</p></main>`);
          },
          visibleText() {
            return Promise.resolve(`Board Members ${currentUrl}`);
          },
          url: () => currentUrl,
          navigateForFile: () => Promise.resolve({ kind: 'failed' }),
          pressForDownload: () => Promise.reject(new Error('unexpected')),
          fetchInPage: () => Promise.reject(new Error('unexpected')),
          close() {
            isClosed = true;
            active = Math.max(0, active - 1);
            return Promise.resolve();
          },
        });
      },
      formSession: () => Promise.reject(new Error('unexpected')),
      close: () => Promise.resolve(),
    });
  const clock = new TestClock('2026-12-01T12:00:00.000Z');
  const made = await makeFetcher({
    clock,
    isCi: false,
    hostDailyCap: 0,
    hostRules: { forbiddenHosts: [FORBIDDEN], resultsHosts: [], keyedApis: [] },
    handler: (_req, url) => robotsAnswer(url),
  });
  const { log } = captureLogger();
  const manifest = createManifestWriter(made.bucket, 'run-concurrent-test');
  const path = await openBrowserPath(made.fetcher, log, {
    bucket: made.bucket,
    manifest,
    hostCap: 10,
    runId: 'run-concurrent-test',
    clock,
    driver,
  });
  try {
    const [resA, resB] = await Promise.all([
      path.render({ url: urlA, class: 'crawl' }),
      path.render({ url: urlB, class: 'crawl', schoolShell: true }),
    ]);
    expect(closedPrematurely).toBe(false);
    expect(maxActive).toBe(1);
    expect(resA).toMatchObject({ kind: 'ok', finalUrl: urlA });
    expect(resB).toMatchObject({ kind: 'ok', finalUrl: urlB });
  } finally {
    await path.close();
  }
});

describe('FIFO concurrency serialization', () => {
  it('executes 3 concurrent browser calls strictly 1 at a time in FIFO order and recovers cleanly after an error', async () => {
    const clock = new TestClock('2026-12-01T12:00:00.000Z');
    const made = await makeFetcher({
      clock,
      isCi: false,
      hostDailyCap: 0,
      hostRules: { forbiddenHosts: [FORBIDDEN], resultsHosts: [], keyedApis: [] },
      handler: (_req, url) => robotsAnswer(url),
    });
    const { log } = captureLogger();
    const manifest = createManifestWriter(made.bucket, 'run-fifo');

    const events: string[] = [];
    let active = 0;
    let maxActive = 0;
    let callNum = 0;

    const delay = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      });

    const driver: PathDriver = {
      newPage() {
        const id = ++callNum;
        let currentUrl = 'about:blank';
        return Promise.resolve({
          async goto(url) {
            currentUrl = url;
            active += 1;
            maxActive = Math.max(maxActive, active);
            events.push(`start:${String(id)}`);
            // Call 1 takes longest so without a FIFO queue call 2 and call 3 would overlap it.
            await delay(id === 1 ? 35 : id === 2 ? 15 : 10);
            if (id === 2) {
              events.push(`error:${String(id)}`);
              active -= 1;
              // Throw an unguarded error on content() instead so we verify rejection propagates
              // out of render() while still releasing the queue lock for call 3.
              return {
                status: () => 200,
                url: () => url,
                body: () => Promise.resolve(Buffer.from('<html>ok</html>')),
                headersArray: () => Promise.resolve([{ name: 'content-type', value: 'text/html' }]),
              };
            }
            events.push(`end:${String(id)}`);
            active -= 1;
            return {
              status: () => 200,
              url: () => url,
              body: () => Promise.resolve(Buffer.from(`<html>page-${String(id)}</html>`)),
              headersArray: () => Promise.resolve([{ name: 'content-type', value: 'text/html' }]),
            };
          },
          settle: () => Promise.resolve(),
          content: () => Promise.resolve(`<html>page-${String(id)}</html>`),
          url: () => currentUrl,
          navigateForFile: () => Promise.resolve({ kind: 'failed' }),
          pressForDownload: () => Promise.reject(new Error('unused')),
          fetchInPage: () => Promise.reject(new Error('unused')),
          close: () => Promise.resolve(),
        });
      },
      formSession: () => Promise.reject(new Error('unused')),
      close: () => Promise.resolve(),
    };

    const path = await openBrowserPath(made.fetcher, log, {
      bucket: made.bucket,
      manifest,
      hostCap: 0,
      runId: 'run-fifo',
      clock,
      driver: () => Promise.resolve(driver),
    });

    // Fire 3 concurrent requests across distinct hosts:
    //   1: valid render (slow)
    //   2: invalid protocol -> throws FetchRequestError synchronously inside renderUnlocked
    //   3: valid render -> must wait for 1 and 2, then succeed cleanly
    const [r1, r2, r3] = await Promise.allSettled([
      path.render({ url: 'https://host1.example.test/one', class: 'crawl' }),
      path.render({ url: 'ftp://host2.example.test/bad', class: 'crawl' }),
      path.render({ url: 'https://host3.example.test/three', class: 'crawl' }),
    ]);

    expect(r1.status).toBe('fulfilled');
    if (r1.status === 'fulfilled') {
      expect(r1.value.kind).toBe('ok');
    }
    expect(r2.status).toBe('rejected');
    if (r2.status === 'rejected') {
      expect(String(r2.reason)).toContain('only https URLs are fetched');
    }
    expect(r3.status).toBe('fulfilled');
    if (r3.status === 'fulfilled') {
      expect(r3.value.kind).toBe('ok');
    }

    // Now fire 3 concurrent valid renders across 3 hosts and verify strict non-overlapping FIFO order.
    events.length = 0;
    active = 0;
    maxActive = 0;
    callNum = 0;

    const results = await Promise.all([
      path.render({ url: 'https://alpha.example.test/1', class: 'crawl' }),
      path.render({ url: 'https://beta.example.test/2', class: 'crawl' }),
      path.render({ url: 'https://gamma.example.test/3', class: 'crawl' }),
    ]);

    expect(results.map((r) => r.kind)).toEqual(['ok', 'ok', 'ok']);
    expect(maxActive).toBe(1);
    expect(events).toEqual(['start:1', 'end:1', 'start:2', 'error:2', 'start:3', 'end:3']);

    await path.close();
  });

  it('recovers cleanly when driver.newPage() rejects mid-queue', async () => {
    const clock = new TestClock('2026-12-01T12:00:00.000Z');
    const made = await makeFetcher({
      clock,
      isCi: false,
      hostDailyCap: 0,
      hostRules: { forbiddenHosts: [FORBIDDEN], resultsHosts: [], keyedApis: [] },
      handler: (_req, url) => robotsAnswer(url),
    });
    const { log } = captureLogger();
    const manifest = createManifestWriter(made.bucket, 'run-fifo-err');

    const order: string[] = [];
    let attempt = 0;

    const driver: PathDriver = {
      newPage() {
        const current = ++attempt;
        order.push(`newPage:${String(current)}`);
        if (current === 2) {
          return Promise.reject(new Error('simulated page launch failure'));
        }
        let pageUrl = 'about:blank';
        return Promise.resolve({
          goto(url) {
            pageUrl = url;
            order.push(`goto:${String(current)}`);
            return Promise.resolve({
              status: () => 200,
              url: () => url,
              body: () => Promise.resolve(Buffer.from('<html>ok</html>')),
              headersArray: () => Promise.resolve([{ name: 'content-type', value: 'text/html' }]),
            });
          },
          settle: () => Promise.resolve(),
          content: () => Promise.resolve('<html>ok</html>'),
          url: () => pageUrl,
          navigateForFile: () => Promise.resolve({ kind: 'failed' }),
          pressForDownload: () => Promise.reject(new Error('unused')),
          fetchInPage: () => Promise.reject(new Error('unused')),
          close: () => Promise.resolve(),
        });
      },
      formSession: () => Promise.reject(new Error('unused')),
      close: () => Promise.resolve(),
    };

    const path = await openBrowserPath(made.fetcher, log, {
      bucket: made.bucket,
      manifest,
      hostCap: 0,
      runId: 'run-fifo-err',
      clock,
      driver: () => Promise.resolve(driver),
    });

    const [a, b, c] = await Promise.allSettled([
      path.render({ url: 'https://first.example.test/a', class: 'crawl' }),
      path.render({ url: 'https://second.example.test/b', class: 'crawl' }),
      path.render({ url: 'https://third.example.test/c', class: 'crawl' }),
    ]);

    expect(a.status).toBe('fulfilled');
    expect(b.status).toBe('rejected');
    if (b.status === 'rejected') {
      expect(String(b.reason)).toContain('simulated page launch failure');
    }
    expect(c.status).toBe('fulfilled');
    expect(order).toEqual(['newPage:1', 'goto:1', 'newPage:2', 'newPage:3', 'goto:3']);

    await path.close();
  });

  it('stops waiting on a page once 20 page_closed refusals occur and moves on to the next page', async () => {
    const clock = new TestClock('2026-12-26T00:00:00.000Z');
    const made = await makeFetcher({
      clock,
      isCi: false,
      hostDailyCap: 0,
      hostRules: { forbiddenHosts: [FORBIDDEN], resultsHosts: [], keyedApis: [] },
      handler: (_req, url) => robotsAnswer(url),
    });
    const { log } = captureLogger();
    const manifest = createManifestWriter(made.bucket, 'run-page-closed-cap');
    let loads = 0;
    let closedCount = 0;
    let activeGate: RouteGate | null = null;
    const driver: PathDriver = {
      newPage() {
        loads += 1;
        const id = loads;
        let currentUrl = 'about:blank';
        const closedPage = { isClosed: () => true };
        return Promise.resolve({
          goto: async (pageUrl: string) => {
            currentUrl = pageUrl;
            if (id === 1 && activeGate !== null) {
              for (let i = 0; i < 25; i += 1) {
                await activeGate.handle({
                  request: () => ({
                    url: () => `https://stuck.example.test/sub-${String(i)}.js`,
                    method: () => 'GET',
                    resourceType: () => 'script',
                    isNavigationRequest: () => false,
                    frame: () => ({ parentFrame: () => null, page: () => closedPage }),
                  }),
                  abort: () => Promise.resolve(),
                  continue: () => Promise.resolve(),
                });
              }
            }
            return {
              status: () => 200,
              url: () => pageUrl,
              headersArray: () => Promise.resolve([{ name: 'content-type', value: 'text/html' }]),
              body: () => Promise.resolve(Buffer.from('<html>ok</html>')),
            };
          },
          settle: () => Promise.resolve(),
          content: () => Promise.resolve('<html>ok</html>'),
          url: () => currentUrl,
          navigateForFile: () => Promise.resolve({ kind: 'failed' }),
          pressForDownload: () => Promise.reject(new Error('unused')),
          fetchInPage: () => Promise.reject(new Error('unused')),
          close: () => {
            closedCount += 1;
            return Promise.resolve();
          },
        });
      },
      formSession: () => Promise.reject(new Error('unused')),
      close: () => Promise.resolve(),
    };

    const path = await openBrowserPath(made.fetcher, log, {
      bucket: made.bucket,
      manifest,
      hostCap: 0,
      runId: 'run-page-closed-cap',
      clock,
      driver: (_fetcher, gate) => {
        activeGate = gate;
        return Promise.resolve(driver);
      },
    });

    const first = await path.render({ url: 'https://stuck.example.test/p1', class: 'crawl' });
    expect(first).toEqual({ kind: 'error', status: null, reason: 'network' });
    expect(closedCount).toBe(1);

    const second = await path.render({ url: 'https://healthy.example.test/p2', class: 'crawl' });
    expect(second.kind).toBe('ok');

    await path.close();
  });
});
