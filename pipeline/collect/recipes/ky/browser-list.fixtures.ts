// Test helpers for the browser list recipes: the real browser path over a fake page driver, a real
// fetcher over a fake transport (robots.txt only), a memory bucket and a collect context. Every
// page answer here is a fixture the test writes, never a copy of a real list.
import type { PipelineEnv } from '../../../env.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult } from '../../../lib/fetch/browser.ts';
import { createManifestWriter } from '../../../lib/fetch/browser-manifest.ts';
import type { RunManifestWriter } from '../../../lib/fetch/browser-manifest.ts';
import { openBrowserPath } from '../../../lib/fetch/browser-path.ts';
import type {
  FileAnswer,
  PathDriver,
  PathPage,
  PathResponse,
} from '../../../lib/fetch/browser-path.ts';
import { TestClock, makeFetcher, robotsAnswer } from '../../../lib/fetch/test-fakes.ts';
import type { BrowserPath } from '../../../lib/fetch/types.ts';
import { createRunContext } from '../../../lib/runner.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { CollectContext } from '../../types.ts';

export const FIXTURE_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: 'run-fixture',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

/** One scripted answer of the fake page. */
export type FakeAnswer = {
  readonly status: number;
  readonly body?: string;
  readonly contentType?: string;
  readonly setCookies?: readonly string[];
};

/** A page driver whose answers come from the test; no request leaves the process. */
export class FakePathDriver {
  readonly visits: string[] = [];
  readonly presses: string[] = [];
  readonly site: (url: string) => FakeAnswer;
  readonly exportFor: (control: string) => ExportResult | null;

  constructor(
    site: (url: string) => FakeAnswer,
    exportFor: (control: string) => ExportResult | null = () => null,
  ) {
    this.site = site;
    this.exportFor = exportFor;
  }

  response(url: string, answer: FakeAnswer): PathResponse {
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
    let shown: FakeAnswer | null = null;
    const load = (url: string): PathResponse => {
      this.visits.push(url);
      at = url;
      shown = this.site(url);
      return this.response(url, shown);
    };
    return {
      goto: (url) => Promise.resolve(load(url)),
      settle: () => Promise.resolve(),
      content: () => Promise.resolve(shown?.body ?? ''),
      url: () => at ?? 'about:blank',
      navigateForFile: (url): Promise<FileAnswer> =>
        Promise.resolve({ kind: 'document', response: load(url) }),
      pressForDownload: (text) => {
        this.presses.push(text);
        const exported = this.exportFor(text);
        return exported === null
          ? Promise.reject(new BrowserExportError('error', 'export_control'))
          : Promise.resolve(exported);
      },
      fetchInPage: () => Promise.reject(new Error('no page request in this fixture')),
      close: () => Promise.resolve(),
    };
  }

  driver(): PathDriver {
    return {
      newPage: () => Promise.resolve(this.page()),
      formSession: () => Promise.reject(new Error('no form session in this fixture')),
      close: () => Promise.resolve(),
    };
  }
}

export type RecipeHarness = {
  readonly ctx: CollectContext;
  readonly bucket: DataBucket;
  readonly path: BrowserPath;
  readonly manifest: RunManifestWriter;
  readonly fake: FakePathDriver;
  readonly lines: { raw: string; parsed: Record<string, unknown> }[];
};

/** A collect context whose browser is the real path over `fake`, at `now`. */
export async function recipeHarness(opts: {
  readonly fake: FakePathDriver;
  readonly state: string;
  readonly now?: string;
  readonly bucket?: DataBucket;
}): Promise<RecipeHarness> {
  const now = opts.now ?? '2026-12-06T09:30:15.000Z';
  const clock = new TestClock(now);
  const made = await makeFetcher({
    clock,
    ...(opts.bucket === undefined ? {} : { bucket: opts.bucket }),
    handler: (_req, url) => robotsAnswer(url),
  });
  const { log, lines } = captureLogger();
  const manifest = createManifestWriter(made.bucket, 'run-fixture');
  const path = await openBrowserPath(made.fetcher, log, {
    bucket: made.bucket,
    manifest,
    hostCap: 0,
    runId: 'run-fixture',
    clock,
    driver: () => Promise.resolve(opts.fake.driver()),
  });
  const run = createRunContext({
    env: FIXTURE_ENV,
    now: new Date(now),
    bucket: made.bucket,
    fetcher: made.fetcher,
    log,
  });
  const ctx: CollectContext = {
    run,
    fetcher: made.fetcher,
    browser: () => Promise.resolve(path),
    manifest,
    state: opts.state,
    local: false,
  };
  return { ctx, bucket: made.bucket, path, manifest, fake: opts.fake, lines };
}

/** Every key in the bucket, in byte order. */
export async function allKeys(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) {
    keys.push(info.key);
  }
  return keys.sort();
}
