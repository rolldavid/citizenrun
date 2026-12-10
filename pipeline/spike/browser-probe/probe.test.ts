import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import type { Handler } from '../../lib/fetch/test-fakes.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { LoadResult, PageLoader } from './load.ts';
import {
  BrowserProbeReportSchema,
  browserOutcome,
  captureUrl,
  httpOutcome,
  parseHosts,
  probeHosts,
  readHostModes,
  registerHosts,
  targetsForHosts,
} from './probe.ts';

const FIXTURES = await readFile(
  join(import.meta.dirname, '__fixtures__', 'zz-sources.yaml'),
  'utf8',
);
const SOURCES: readonly SourceEntry[] = z.array(SourceEntrySchema).parse(parse(FIXTURES));

const INCAPSULA_BODY =
  '<html><head><META NAME="robots" CONTENT="noindex"><script src="/_Incapsula_Resource?SWJIYLWA=fixture"></script></head><body></body></html>';
const DATE = '2026-12-09';

/** A loader that answers each URL from `answers` and records what it was asked. */
function fakeLoader(answers: Readonly<Record<string, LoadResult>>) {
  const asked: string[] = [];
  let opened = 0;
  const loader: PageLoader = {
    load(url) {
      asked.push(url);
      return Promise.resolve(answers[url] ?? { kind: 'error', reason: 'load' });
    },
    close: () => Promise.resolve(),
  };
  return {
    asked,
    opened: () => opened,
    open: () => {
      opened += 1;
      return Promise.resolve(loader);
    },
  };
}

type Loaded = Extract<LoadResult, { kind: 'loaded' }>;

function loaded(textChars: number, extra: Partial<Loaded> = {}): Loaded {
  return {
    kind: 'loaded',
    status: 200,
    bodyHead: '<html>BODY-WORDS</html>',
    setCookieNames: [],
    sameUrlReloads: 0,
    textChars,
    hasForm: false,
    hasTable: true,
    dom: null,
    ...extra,
  };
}

const handlerFor =
  (pages: Readonly<Record<string, { status: number; body: string }>>): Handler =>
  (_req, url) =>
    url.pathname === '/robots.txt'
      ? robotsAnswer(url)
      : (pages[url.href] ?? { status: 404, body: 'not found' });

afterEach(async () => {
  await removeStateDirs();
});

describe('the probe targets', () => {
  it('takes the first register URL, then the home page', () => {
    const targets = targetsForHosts(
      ['blocked.example', 'unknown.example', 'terms.example'],
      SOURCES,
      () => false,
    );
    expect(targets).toEqual([
      {
        host: 'blocked.example',
        pages: ['https://blocked.example/candidates/list', 'https://blocked.example/'],
        skipTerms: false,
      },
      { host: 'unknown.example', pages: ['https://unknown.example/'], skipTerms: false },
      {
        host: 'terms.example',
        pages: ['https://terms.example/list', 'https://terms.example/'],
        skipTerms: true,
      },
    ]);
    // A host the fetcher holds forbidden is skipped whatever the register says.
    expect(targetsForHosts(['plain.example'], SOURCES, () => true)[0]?.skipTerms).toBe(true);
  });

  it('--from-register lists blocked, browser and refused rows and the recorded hosts, and excludes link_only and terms_forbid rows', () => {
    const hosts = registerHosts(SOURCES, {
      'recorded.example': {
        mode: 'browser-local',
        consecutive_challenges: 2,
        last_result: 'challenge',
        last_checked_at: '2026-12-08T02:00:00.000Z',
        since: '2026-12-08T02:00:00.000Z',
      },
    });
    expect(hosts).toEqual([
      'blocked.example',
      'rendered.example',
      'refused.example',
      'recorded.example',
    ]);
    expect(hosts).not.toContain('linked.example');
    expect(hosts).not.toContain('terms.example');
    expect(registerHosts(SOURCES, {})).not.toContain('recorded.example');
  });

  it('reads the recorded host modes, none when the file is absent', async () => {
    const bucket = createMemoryBucket();
    expect(await readHostModes(bucket)).toEqual({});
  });

  it('takes only host names in --hosts', () => {
    expect(parseHosts('WWW.Site.example,www.site.example,other.example')).toEqual([
      'www.site.example',
      'other.example',
    ]);
    expect(parseHosts('site.example/path')).toBeNull();
    expect(parseHosts('https://site.example')).toBeNull();
    expect(parseHosts('')).toBeNull();
  });
});

describe('the probe', () => {
  it('a terms_forbid row is skipped:terms and gets no request', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({ handler: handlerFor({}) });
    const loader = fakeLoader({});
    const { log } = captureLogger();
    const report = await probeHosts(
      { fetcher, bucket, log, loader: loader.open, date: DATE, isCi: true },
      targetsForHosts(['terms.example'], SOURCES, (host) => fetcher.isForbidden(host)),
    );
    expect(report.hosts).toEqual([
      {
        host: 'terms.example',
        http: 'skipped:terms',
        browser: 'skipped:terms',
        text_chars: null,
        has_form: null,
        has_table: null,
      },
    ]);
    expect(transport.requests).toEqual([]);
    expect(loader.opened()).toBe(0);
    expect(loader.asked).toEqual([]);
  });

  it('reports an HTTP challenge and browser content side by side', async () => {
    const page = 'https://rendered.example/app';
    const { fetcher, bucket } = await makeFetcher({
      handler: handlerFor({ [page]: { status: 200, body: INCAPSULA_BODY } }),
    });
    const loader = fakeLoader({ [page]: loaded(4200) });
    const { log } = captureLogger();
    const report = await probeHosts(
      { fetcher, bucket, log, loader: loader.open, date: DATE, isCi: true },
      targetsForHosts(['rendered.example'], SOURCES, () => false),
    );
    expect(report).toEqual({
      date: DATE,
      runner: true,
      hosts: [
        {
          host: 'rendered.example',
          http: 'challenge:incapsula',
          browser: 'content',
          text_chars: 4200,
          has_form: false,
          has_table: true,
        },
      ],
    });
    // The first page decided both channels: the home page was not requested.
    expect(loader.asked).toEqual([page]);
    expect(await bucket.getJson(bucketKeys.browserProbe(DATE), BrowserProbeReportSchema)).toEqual(
      report,
    );
  });

  it('an error on the first page goes on to the home page', async () => {
    const home = 'https://blocked.example/';
    const { fetcher, bucket } = await makeFetcher({
      handler: handlerFor({ [home]: { status: 200, body: '<html>Fixture home</html>' } }),
    });
    const loader = fakeLoader({ [home]: loaded(300) });
    const report = await probeHosts(
      {
        fetcher,
        bucket,
        log: captureLogger().log,
        loader: loader.open,
        date: DATE,
        isCi: false,
      },
      targetsForHosts(['blocked.example'], SOURCES, () => false),
    );
    expect(report.hosts[0]).toMatchObject({ http: 'content', browser: 'content', text_chars: 300 });
    expect(loader.asked).toEqual(['https://blocked.example/candidates/list', home]);
    expect(report.runner).toBe(false);
  });

  it('the report and the log lines hold no URL path and no body text', async () => {
    const page = 'https://secret.example/very-secret-path?q=needle';
    const sources = z.array(SourceEntrySchema).parse([
      {
        ...SOURCES.find((entry) => entry.id === 'fixture-plain'),
        id: 'fixture-secret',
        url: page,
      },
    ]);
    const { fetcher, bucket } = await makeFetcher({
      handler: handlerFor({ [page]: { status: 403, body: 'BODY-WORDS cf-chl' } }),
    });
    const loader = fakeLoader({ [page]: loaded(10, { bodyHead: 'BODY-WORDS' }) });
    const { log, lines } = captureLogger();
    const report = await probeHosts(
      { fetcher, bucket, log, loader: loader.open, date: DATE, isCi: true },
      targetsForHosts(['secret.example'], sources, () => false),
    );
    // The fetcher names the marker once it classifies a 403 itself; either way it is a challenge.
    expect(report.hosts[0]?.http).toMatch(/^challenge:/);
    expect(report.hosts[0]?.browser).toBe('content');
    const probeLines = lines.filter((line) =>
      String(line.parsed.event).startsWith('browser_probe.'),
    );
    expect(probeLines.map((line) => line.parsed.event)).toEqual([
      'browser_probe.host',
      'browser_probe.done',
    ]);
    for (const text of [
      JSON.stringify(report),
      ...probeLines.map((line) => line.raw),
      Buffer.from((await bucket.getBytes(bucketKeys.browserProbe(DATE))) ?? []).toString('utf8'),
    ]) {
      expect(text).not.toContain('very-secret-path');
      expect(text).not.toContain('needle');
      expect(text).not.toContain('BODY-WORDS');
    }
  });
});

describe('the outcomes', () => {
  it('maps the plain client results', async () => {
    const bucket = createMemoryBucket();
    expect(await httpOutcome({ kind: 'challenge', status: 403, marker: 'akamai' }, bucket)).toBe(
      'challenge:akamai',
    );
    expect(await httpOutcome({ kind: 'challenge', status: 403 }, bucket)).toBe(
      'challenge:unmarked',
    );
    expect(await httpOutcome({ kind: 'disallowed', reason: 'blocked_host' }, bucket)).toBe(
      'blocked:blocked_host',
    );
    expect(await httpOutcome({ kind: 'error', status: 403, reason: 'http_status' }, bucket)).toBe(
      'blocked:403',
    );
    expect(await httpOutcome({ kind: 'error', status: 404, reason: 'http_status' }, bucket)).toBe(
      'error:http_404',
    );
    expect(await httpOutcome({ kind: 'error', status: null, reason: 'timeout' }, bucket)).toBe(
      'error:timeout',
    );
    expect(
      await httpOutcome({ kind: 'not_modified', finalUrl: 'https://a.example/' }, bucket),
    ).toBe('content');
  });

  it('maps the browser results', () => {
    expect(
      browserOutcome({ kind: 'challenge', status: 200, marker: 'reload_loop', sameUrlReloads: 1 })
        .result,
    ).toBe('challenge:reload_loop');
    expect(browserOutcome({ kind: 'refused', reason: 'daily_cap' }).result).toBe(
      'blocked:daily_cap',
    );
    expect(browserOutcome(loaded(5, { status: 451 })).result).toBe('blocked:451');
    expect(browserOutcome(loaded(5, { status: 500 })).result).toBe('error:http_500');
    expect(browserOutcome({ kind: 'download', bytes: null }).result).toBe('error:too_large');
  });
});

describe('capture', () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir !== null) {
      await rm(dir, { recursive: true, force: true });
      dir = null;
    }
  });

  it('writes the rendered DOM to the local folder under its sha256', async () => {
    dir = await mkdtemp(join(tmpdir(), 'probe-capture-'));
    const url = 'https://site.example/page';
    const loader = fakeLoader({ [url]: loaded(5, { dom: '<html>Fixture page</html>' }) });
    const bucket = createMemoryBucket();
    const result = await captureUrl(
      { loader: await loader.open(), bucket, runId: 'run-1', localOut: dir },
      url,
    );
    expect(result).toMatchObject({ kind: 'saved', bytes: 25, extension: 'html' });
    if (result.kind !== 'saved') {
      throw new Error('not saved');
    }
    expect(await readdir(dir)).toEqual([`${result.sha256}.html`]);
    expect(await readFile(join(dir, `${result.sha256}.html`), 'utf8')).toBe(
      '<html>Fixture page</html>',
    );
    expect(bucket.keys()).toEqual([]);
  });

  it('keeps a download under its magic-byte type in the run folder of the bucket', async () => {
    const url = 'https://site.example/export';
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01]);
    const loader = fakeLoader({ [url]: { kind: 'download', bytes } });
    const bucket = createMemoryBucket();
    const result = await captureUrl(
      { loader: await loader.open(), bucket, runId: 'run-1', localOut: null },
      url,
    );
    if (result.kind !== 'saved') {
      throw new Error('not saved');
    }
    expect(result.extension).toBe('zip');
    expect(result.where).toBe(bucketKeys.fixtureCapture('run-1', result.sha256, 'zip'));
    expect(await bucket.getBytes(result.where)).toEqual(bytes);
  });

  it('a challenge saves nothing', async () => {
    const url = 'https://site.example/page';
    const loader = fakeLoader({
      [url]: { kind: 'challenge', status: 200, marker: 'incapsula', sameUrlReloads: 0 },
    });
    const bucket = createMemoryBucket();
    expect(
      await captureUrl(
        { loader: await loader.open(), bucket, runId: 'run-1', localOut: null },
        url,
      ),
    ).toEqual({ kind: 'not_saved', result: 'challenge:incapsula' });
    expect(bucket.keys()).toEqual([]);
  });
});
