// The browser probe (D-1005): for each host, whether the plain client and an honest headless
// browser get content, a challenge (and which), a block or an error. A host whose terms forbid
// automated collection is never requested (D-987, D-989). The report and the log lines carry host
// names and results only: never a URL path, a query or a body (PIPE-reachability). `capture`
// renders one page for a fixture, a development read (D-1006).
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IsoDateSchema } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { sourceHostRules, sourceHosts } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { CHALLENGE_SCAN_CHARS, classifyChallenge } from '../../lib/fetch/challenge.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { RECORD_HOST_CLASSES } from '../../lib/fetch/hosts.ts';
import { NO_MODE_RULES, effectiveMode } from '../../lib/fetch/modes.ts';
import type { HostModes, ModeReason } from '../../lib/fetch/modes.ts';
import type { FetchResult } from '../../lib/fetch/types.ts';
import type { LoadResult, PageFacts, PageLoader } from './load.ts';

/**
 * One channel's result for a host: `content`, `challenge:<marker>` (`unmarked` when the fetcher
 * named none), `blocked:<status or refusal>`, `error:<reason>` or `skipped:terms`.
 */
export const ProbeResultSchema = z
  .string()
  .regex(/^(content|challenge:[a-z_]+|blocked:[a-z0-9_]+|error:[a-z0-9_]+|skipped:terms)$/);
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

export const ProbeHostSchema = z.strictObject({
  host: z.string().min(1).max(253),
  http: ProbeResultSchema,
  browser: ProbeResultSchema,
  text_chars: z.int().min(0).nullable(),
  has_form: z.boolean().nullable(),
  has_table: z.boolean().nullable(),
});
export type ProbeHost = z.infer<typeof ProbeHostSchema>;

/** `pipeline-state/browser/probe/<date>.json`. */
export const BrowserProbeReportSchema = z.strictObject({
  date: IsoDateSchema,
  /** True when the probe ran on a CI runner. */
  runner: z.boolean(),
  hosts: z.array(ProbeHostSchema),
});
export type BrowserProbeReport = z.infer<typeof BrowserProbeReportSchema>;

/** `pipeline-state/browser/host-modes.json` as the probe reads it (PIPE-host-registry). */
export const HostModesFileSchema = z.record(
  z.string(),
  z.object({
    mode: z.enum(['browser', 'browser-local']),
    consecutive_challenges: z.int().min(0),
    last_result: z.enum(['ok', 'challenge', 'error']),
    last_checked_at: z.string().min(10),
    since: z.string().min(10),
  }),
);

/** The most hosts one probe takes. */
export const MAX_PROBE_HOSTS = 200;
/** The pages one host is probed with: its first register URL and its home page. */
export const MAX_PAGES_PER_HOST = 2;

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** The hosts of a `--hosts` value, lower-cased; null when any is not a host name. */
export function parseHosts(value: string): readonly string[] | null {
  const hosts = value.split(',').map((host) => host.trim().toLowerCase());
  if (hosts.length > MAX_PROBE_HOSTS || hosts.some((host) => !HOSTNAME.test(host))) {
    return null;
  }
  return [...new Set(hosts)];
}

export type ProbeTarget = {
  readonly host: string;
  /** At most two https URLs, in the order they are tried. */
  readonly pages: readonly string[];
  /** True when the host's terms keep it from any automated request (D-987). */
  readonly skipTerms: boolean;
};

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/** A row the probe never requests a page for: its terms forbid it, or it is never fetched. */
function termsRefuse(entry: SourceEntry): boolean {
  return entry.mode_reason === 'terms_forbid' || entry.forbidden || entry.link_only === true;
}

/** The probe targets of the given hosts: each host's first register URL, then its home page. */
export function targetsForHosts(
  hosts: readonly string[],
  sources: readonly SourceEntry[],
  isForbidden: (host: string) => boolean,
): readonly ProbeTarget[] {
  return hosts.map((host) => {
    const onHost = sources.filter((entry) => sourceHosts(entry).includes(host));
    const first = sources.find((entry) => hostOf(entry.url) === host);
    const pages = [
      ...new Set([...(first === undefined ? [] : [first.url]), `https://${host}/`]),
    ].slice(0, MAX_PAGES_PER_HOST);
    return {
      host,
      pages,
      skipTerms: isForbidden(host) || onHost.some(termsRefuse),
    };
  });
}

const PROBED_REASONS: ReadonlySet<ModeReason> = new Set([
  'refused_plain_client',
  'challenge_honest_browser',
]);

/**
 * The hosts `--from-register` probes, in register order: those of rows whose effective mode is
 * `browser` or `browser-local`, whose `ci_status` is `blocked`, or whose `mode_reason` is
 * `refused_plain_client` or `challenge_honest_browser`. A `terms_forbid`, `forbidden` or
 * `link_only` row puts no host on the list.
 */
export function registerHosts(
  sources: readonly SourceEntry[],
  hostModes: HostModes,
): readonly string[] {
  const rules = sourceHostRules(sources).modeRules ?? NO_MODE_RULES;
  const hosts: string[] = [];
  for (const entry of sources) {
    if (termsRefuse(entry)) {
      continue;
    }
    const { mode } = effectiveMode(entry.url, rules, hostModes);
    const listed =
      mode === 'browser' ||
      mode === 'browser-local' ||
      entry.ci_status === 'blocked' ||
      (entry.mode_reason !== undefined && PROBED_REASONS.has(entry.mode_reason));
    if (listed) {
      hosts.push(...sourceHosts(entry));
    }
  }
  return [...new Set(hosts)];
}

/** The recorded host modes in the bucket, or none when the file is absent. */
export async function readHostModes(bucket: DataBucket): Promise<HostModes> {
  return (await bucket.getJson(bucketKeys.browserHostModes(), HostModesFileSchema)) ?? {};
}

type Outcome = { readonly result: ProbeResult; readonly facts: PageFacts | null };

const BLOCK_STATUSES: ReadonlySet<number> = new Set([401, 403, 407, 429, 451]);

function statusOutcome(status: number): ProbeResult {
  return BLOCK_STATUSES.has(status) ? `blocked:${String(status)}` : `error:http_${String(status)}`;
}

/** What the plain client's answer was. A 2xx body is scanned for a challenge before it counts. */
export async function httpOutcome(result: FetchResult, bucket: DataBucket): Promise<ProbeResult> {
  switch (result.kind) {
    case 'ok': {
      const bytes = await bucket.getBytes(result.cacheKey);
      const head =
        bytes === null ? '' : Buffer.from(bytes).subarray(0, CHALLENGE_SCAN_CHARS).toString('utf8');
      const marker = classifyChallenge({ status: result.status, bodyHead: head });
      return marker === null ? 'content' : `challenge:${marker}`;
    }
    case 'not_modified':
      return 'content';
    case 'challenge':
      return `challenge:${result.marker ?? 'unmarked'}`;
    case 'disallowed':
      return `blocked:${result.reason}`;
    case 'error':
      return result.reason === 'http_status' && result.status !== null
        ? statusOutcome(result.status)
        : `error:${result.reason}`;
  }
}

/** What the honest browser's load was. */
export function browserOutcome(result: LoadResult): Outcome {
  switch (result.kind) {
    case 'loaded':
      if (result.status >= 200 && result.status < 300) {
        return {
          result: 'content',
          facts: {
            textChars: result.textChars,
            hasForm: result.hasForm,
            hasTable: result.hasTable,
          },
        };
      }
      return { result: statusOutcome(result.status), facts: null };
    case 'challenge':
      return { result: `challenge:${result.marker}`, facts: null };
    case 'download':
      return { result: result.bytes === null ? 'error:too_large' : 'content', facts: null };
    case 'refused':
      return { result: `blocked:${result.reason}`, facts: null };
    case 'error':
      return { result: `error:${result.reason}`, facts: null };
  }
}

/**
 * Tries the pages in order through one channel: content, a challenge or a block decides the
 * host's result at once and no further page is requested; an error goes on to the next page and
 * is the result when no page does better.
 */
async function channel(
  pages: readonly string[],
  attempt: (url: string) => Promise<Outcome>,
): Promise<Outcome> {
  let first: Outcome | null = null;
  for (const page of pages) {
    const outcome = await attempt(page);
    if (!outcome.result.startsWith('error:')) {
      return outcome;
    }
    first ??= outcome;
  }
  return first ?? { result: 'error:no_page', facts: null };
}

export type ProbeDeps = {
  readonly fetcher: PipelineFetcher;
  readonly bucket: DataBucket;
  readonly log: Logger;
  /** The page loader, opened on the first host that is requested. */
  readonly loader: () => Promise<PageLoader>;
  readonly date: string;
  readonly isCi: boolean;
};

/** Probes each target through the plain client, then through the honest browser. */
export async function probeHosts(
  deps: ProbeDeps,
  targets: readonly ProbeTarget[],
): Promise<BrowserProbeReport> {
  const hosts: ProbeHost[] = [];
  for (const target of targets) {
    if (target.skipTerms) {
      hosts.push({
        host: target.host,
        http: 'skipped:terms',
        browser: 'skipped:terms',
        text_chars: null,
        has_form: null,
        has_table: null,
      });
      deps.log.info('browser_probe.host', {
        host: target.host,
        http: 'skipped:terms',
        browser: 'skipped:terms',
      });
      continue;
    }
    const http = await channel(target.pages, async (url) => {
      try {
        // A records host is read with its own class; any other host as an adapter's page.
        const fetched = await deps.fetcher.fetch({
          url,
          class: RECORD_HOST_CLASSES[target.host] ?? 'adapter',
        });
        return { result: await httpOutcome(fetched, deps.bucket), facts: null };
      } catch {
        return { result: 'error:request_failed', facts: null };
      }
    });
    const loader = await deps.loader();
    const browser = await channel(target.pages, async (url) => {
      try {
        return browserOutcome(await loader.load(url));
      } catch {
        return { result: 'error:load', facts: null };
      }
    });
    hosts.push({
      host: target.host,
      http: http.result,
      browser: browser.result,
      text_chars: browser.facts?.textChars ?? null,
      has_form: browser.facts?.hasForm ?? null,
      has_table: browser.facts?.hasTable ?? null,
    });
    deps.log.info('browser_probe.host', {
      host: target.host,
      http: http.result,
      browser: browser.result,
    });
  }
  const report = BrowserProbeReportSchema.parse({ date: deps.date, runner: deps.isCi, hosts });
  await deps.bucket.putJson(bucketKeys.browserProbe(deps.date), report, BrowserProbeReportSchema);
  deps.log.info('browser_probe.done', {
    hosts: hosts.length,
    content: hosts.filter((row) => row.browser === 'content').length,
    challenged: hosts.filter((row) => row.browser.startsWith('challenge:')).length,
    skipped: hosts.filter((row) => row.browser === 'skipped:terms').length,
  });
  return report;
}

/** The extension of captured bytes by their magic bytes; a suggested name is never used. */
export function captureExtension(bytes: Uint8Array): 'pdf' | 'zip' | 'bin' {
  const head = Buffer.from(bytes.subarray(0, 5));
  if (head.toString('latin1') === '%PDF-') {
    return 'pdf';
  }
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) {
    return 'zip';
  }
  return 'bin';
}

const CONTENT_TYPES: Readonly<Record<'html' | 'pdf' | 'zip' | 'bin', string>> = {
  html: 'text/html; charset=utf-8',
  pdf: 'application/pdf',
  zip: 'application/zip',
  bin: 'application/octet-stream',
};

export type CaptureResult =
  | {
      readonly kind: 'saved';
      readonly sha256: string;
      readonly bytes: number;
      readonly extension: string;
      /** The file written, or the bucket key in a run. */
      readonly where: string;
    }
  | { readonly kind: 'not_saved'; readonly result: ProbeResult };

/**
 * Renders `url` once and keeps the DOM, or a download as untrusted bytes (never opened), under
 * `<sha256>.<ext>`: in `localOut` on a development machine, else at `fixtures-capture/<run id>/`.
 * A challenge, a refusal or an error saves nothing.
 */
export async function captureUrl(
  deps: {
    readonly loader: PageLoader;
    readonly bucket: DataBucket;
    readonly runId: string;
    readonly localOut: string | null;
  },
  url: string,
): Promise<CaptureResult> {
  const loaded = await deps.loader.load(url, { keepDom: true });
  let body: Uint8Array;
  let extension: 'html' | 'pdf' | 'zip' | 'bin';
  if (loaded.kind === 'loaded' && loaded.dom !== null && loaded.status < 300) {
    body = new Uint8Array(Buffer.from(loaded.dom, 'utf8'));
    extension = 'html';
  } else if (loaded.kind === 'download' && loaded.bytes !== null) {
    body = loaded.bytes;
    extension = captureExtension(body);
  } else {
    return { kind: 'not_saved', result: browserOutcome(loaded).result };
  }
  const sha256 = createHash('sha256').update(body).digest('hex');
  if (deps.localOut !== null) {
    mkdirSync(deps.localOut, { recursive: true });
    const file = join(deps.localOut, `${sha256}.${extension}`);
    writeFileSync(file, body);
    return { kind: 'saved', sha256, bytes: body.byteLength, extension, where: file };
  }
  const key = bucketKeys.fixtureCapture(deps.runId, sha256, extension);
  await deps.bucket.putBytes(key, body, CONTENT_TYPES[extension]);
  return { kind: 'saved', sha256, bytes: body.byteLength, extension, where: key };
}
