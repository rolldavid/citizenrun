// The ASP.NET "Export to CSV" grids as collect recipes (D-1005 item 1): VoteWA's candidate list and
// scheduled races, Montana's candidate filing grid and TRACER's results. Each is a thin wrapper.
// Over HTTP it replays the page's own export postback (`aspnetExport`); when the page's mode is
// `browser`, or in collect-local, the browser path's form session presses the control as a visitor
// does. A list goes only to its raw/filings key with the archiver's sidecar (7.1 rule 8), never to
// the cache, and nothing here logs a field of it. The existing adapters keep their own paths.
import { load } from 'cheerio';
import { bucketKeys } from '../../../lib/bucket.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { aspnetExport } from '../../../lib/fetch/recipes/aspnet-export.ts';
import type { AspnetExportVariant } from '../../../lib/fetch/recipes/aspnet-export.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { recordRawSnapshot } from '../../../filings/raw-snapshot.ts';
import { electionOptions } from '../../../filings/adapters/wa-sos/export.ts';
import type { CollectContext, CollectOutcome, CollectRecipe, CollectedFile } from '../../types.ts';
import { hostOf, outcomeOf, registerModeOf } from './transport.ts';
import type { ModeOf } from './transport.ts';

/** The control's visible text on every grid here. */
export const EXPORT_TO_CSV = 'Export to CSV';

export type AspnetListSpec = {
  readonly id: string;
  readonly sourceId: string;
  readonly state: string;
  /** The grid's page; null while it is not known (no value is invented). */
  readonly pageUrl: string | null;
  /** True when the page lists one grid per election (`?e=<election id>`). */
  readonly perElection: boolean;
  /** Optional list of scheduled-race years (`?y=<year>`), exported one CSV per year. */
  readonly years?: readonly number[] | undefined;
  /** The export control's UniqueID when a capture recorded it; else it is read from the page. */
  readonly target: string | null;
  readonly variant: AspnetExportVariant;
  /** Only collect-local runs it (a host whose terms refuse automation, R2). */
  readonly localOnly: boolean;
  readonly hosts: readonly string[];
};

/**
 * The export control's UniqueID on a page: an input whose value, title or alt is the control's
 * text, an input named as a grid's CSV export control, or a link that posts back with the text.
 * Null when there is none or more than one.
 */
export function findExportTarget(html: string, text: string = EXPORT_TO_CSV): string | null {
  const $ = load(html);
  const want = text.trim().toLowerCase();
  const found = new Set<string>();
  for (const element of $('input[name]').toArray()) {
    const input = $(element);
    const name = input.attr('name') ?? '';
    const labels = [input.attr('value'), input.attr('title'), input.attr('alt')].map((value) =>
      (value ?? '').trim().toLowerCase(),
    );
    if (labels.includes(want) || name.endsWith('$ExportToCsvButton')) {
      found.add(name);
    }
  }
  for (const element of $('a[href]').toArray()) {
    const link = $(element);
    if (link.text().replace(/\s+/gu, ' ').trim().toLowerCase() !== want) {
      continue;
    }
    const match = /__doPostBack\(\s*'([^']+)'/u.exec(link.attr('href') ?? '');
    if (match?.[1] !== undefined) {
      found.add(match[1]);
    }
  }
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

/** One election's grid URL. */
function electionUrl(pageUrl: string, id: string): string {
  const url = new URL(pageUrl);
  url.searchParams.set('e', id);
  return url.href;
}

/** One scheduled-race year's grid URL (`?y=<year>`). */
export function scheduledYearUrl(pageUrl: string, year: number): string {
  const url = new URL(pageUrl);
  url.searchParams.set('y', String(year));
  return url.href;
}

function hhmmss(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

/** Writes the archiver's sidecar beside a list stored at `key`. */
async function finish(
  ctx: CollectContext,
  spec: AspnetListSpec,
  stored: {
    key: string;
    url: string;
    finalUrl: string;
    status: number;
    sha256: string;
    bytes: number;
    via: 'http' | 'browser' | 'browser_local';
  },
): Promise<CollectedFile> {
  const fetchedAt = ctx.run.now.toISOString();
  await recordRawSnapshot(ctx.run.bucket, {
    bodyKey: stored.key,
    url: stored.url,
    fetchedAt,
    status: stored.status,
    etag: null,
    lastModified: null,
    sha256: stored.sha256,
    bytes: stored.bytes,
  });
  if (stored.via === 'http') {
    ctx.manifest.add({
      source_id: spec.sourceId,
      url: stored.url,
      final_url: stored.finalUrl,
      fetched_at: fetchedAt,
      via: 'http',
      user_agent: ctx.fetcher.userAgent,
      status: stored.status,
      sha256: stored.sha256,
      bytes: stored.bytes,
      content_type: 'text/csv',
      key: stored.key,
      capture: null,
      run_id: ctx.run.runId,
    });
  }
  return {
    key: stored.key,
    sha256: stored.sha256,
    bytes: stored.bytes,
    contentType: 'text/csv',
    url: stored.url,
    finalUrl: stored.finalUrl,
    fetchedAt,
    via: stored.via,
    capture: null,
  };
}

function rawKey(ctx: CollectContext, spec: AspnetListSpec, part: string | null): string {
  return bucketKeys.rawFilings(
    spec.state,
    ctx.run.today,
    spec.sourceId,
    hhmmss(ctx.run.now),
    'csv',
    part ?? undefined,
  );
}

function browserFailure(error: unknown, pageUrl: string): CollectOutcome {
  if (!(error instanceof BrowserExportError)) {
    throw error;
  }
  switch (error.result) {
    case 'challenge':
      return { result: 'challenge', host: hostOf(pageUrl), marker: error.marker };
    case 'disallowed':
      return { result: 'disallowed', reason: error.reason };
    case 'error':
      return { result: 'error', reason: error.reason };
  }
}

/** The browser path: the form session reads the election ids and presses the control. */
async function viaBrowser(
  ctx: CollectContext,
  spec: AspnetListSpec,
  pageUrl: string,
): Promise<CollectOutcome> {
  const via = ctx.local ? 'browser_local' : 'browser';
  let form: FormBrowserSession;
  let targets: readonly { readonly url: string; readonly part: string | null }[];
  try {
    form = await (await ctx.browser()).form();
    if (spec.years !== undefined && spec.years.length > 0) {
      targets = spec.years.map((year) => ({
        url: scheduledYearUrl(pageUrl, year),
        part: String(year),
      }));
    } else if (spec.perElection) {
      targets = (await form.readElectionIds(pageUrl, spec.state, null)).map((id) => ({
        url: electionUrl(pageUrl, String(id)),
        part: String(id),
      }));
    } else {
      targets = [{ url: pageUrl, part: null }];
    }
  } catch (error) {
    return browserFailure(error, pageUrl);
  }
  const files: CollectedFile[] = [];
  for (const { url, part } of targets) {
    let exported;
    try {
      exported = await form.exportDownload({
        pageUrl: url,
        buttonText: EXPORT_TO_CSV,
        state: spec.state,
      });
    } catch (error) {
      return browserFailure(error, pageUrl);
    }
    const key = rawKey(ctx, spec, part);
    const written = await ctx.run.bucket.putBytes(key, exported.bytes, 'text/csv');
    files.push(
      await finish(ctx, spec, {
        key,
        url,
        finalUrl: exported.finalUrl,
        status: exported.status,
        sha256: written.sha256,
        bytes: written.bytes,
        via,
      }),
    );
  }
  return files.length === 0
    ? { result: 'error', reason: 'no_elections' }
    : { result: 'saved', files, rows: null };
}

/** The HTTP path: the page is read into memory, then each grid's export is posted back. */
async function viaHttp(
  ctx: CollectContext,
  spec: AspnetListSpec,
  pageUrl: string,
): Promise<CollectOutcome> {
  const purpose = `snapshot:${spec.sourceId}`;
  let target = spec.target;
  let targets: readonly { readonly url: string; readonly part: string | null }[];
  if (spec.years !== undefined && spec.years.length > 0) {
    targets = spec.years.map((year) => ({
      url: scheduledYearUrl(pageUrl, year),
      part: String(year),
    }));
    if (target === null) {
      const firstUrl = targets[0]?.url ?? pageUrl;
      const page = await readInMemory(
        ctx.fetcher,
        { url: firstUrl, class: 'adapter', method: 'GET', state: spec.state, purpose },
        PAGE_MAX_BYTES,
      );
      if (page.kind !== 'read') {
        return outcomeOf(page, firstUrl);
      }
      target = findExportTarget(Buffer.from(page.bytes).toString('utf8'));
      if (target === null) {
        return { result: 'error', reason: 'no_target' };
      }
    }
  } else {
    const page = await readInMemory(
      ctx.fetcher,
      { url: pageUrl, class: 'adapter', method: 'GET', state: spec.state, purpose },
      PAGE_MAX_BYTES,
    );
    if (page.kind !== 'read') {
      return outcomeOf(page, pageUrl);
    }
    const html = Buffer.from(page.bytes).toString('utf8');
    target = spec.target ?? findExportTarget(html);
    if (target === null) {
      return { result: 'error', reason: 'no_target' };
    }
    targets = spec.perElection
      ? electionOptions(html).map((option) => ({
          url: electionUrl(pageUrl, option.id),
          part: option.id,
        }))
      : [{ url: pageUrl, part: null }];
  }
  const files: CollectedFile[] = [];
  for (const { url, part } of targets) {
    const key = rawKey(ctx, spec, part);
    const result = await aspnetExport(ctx.fetcher, {
      pageUrl: url,
      target,
      variant: spec.variant,
      sink: { rawKey: key },
      state: spec.state,
      purpose,
      log: ctx.run.log,
    });
    if (result.kind === 'format') {
      return { result: 'error', reason: result.reason };
    }
    if (result.kind !== 'ok') {
      return outcomeOf(result, url);
    }
    files.push(
      await finish(ctx, spec, {
        key: result.cacheKey,
        url,
        finalUrl: result.finalUrl,
        status: result.status,
        sha256: result.sha256,
        bytes: result.bytes,
        via: 'http',
      }),
    );
  }
  return files.length === 0
    ? { result: 'error', reason: 'no_elections' }
    : { result: 'saved', files, rows: null };
}

export async function runAspnetList(
  ctx: CollectContext,
  spec: AspnetListSpec,
  modeOf: ModeOf,
): Promise<CollectOutcome> {
  if (spec.localOnly && !ctx.local) {
    return { result: 'disallowed', reason: 'local_only' };
  }
  if (spec.pageUrl === null) {
    return { result: 'not_enabled', reason: 'export_not_known' };
  }
  const mode = await modeOf(spec.pageUrl);
  if (!ctx.local && (mode === 'browser-local' || mode === 'manual')) {
    return { result: 'disallowed', reason: 'local_only' };
  }
  return ctx.local || mode === 'browser'
    ? viaBrowser(ctx, spec, spec.pageUrl)
    : viaHttp(ctx, spec, spec.pageUrl);
}

export function aspnetListRecipe(spec: AspnetListSpec, modeOf?: ModeOf): CollectRecipe {
  return {
    id: spec.id,
    sourceId: spec.sourceId,
    state: spec.state,
    kind: 'postback',
    hosts: spec.hosts,
    sink: 'raw_filings',
    run: (ctx) => runAspnetList(ctx, spec, modeOf ?? registerModeOf(ctx.run.bucket)),
  };
}

/** VoteWA's candidate lists, one export per election of the page's list. */
export const VOTEWA_CANDIDATES: AspnetListSpec = {
  id: 'wa-sos-export',
  sourceId: 'wa-sos',
  state: 'WA',
  pageUrl: 'https://voter.votewa.gov/CandidateList.aspx',
  perElection: true,
  target: null,
  variant: 'grid',
  localOnly: false,
  hosts: ['voter.votewa.gov'],
};

/** The scheduled-race export years covering a full six-year Washington district cycle. */
export const VOTEWA_SCHEDULED_RACES_YEARS = [2026, 2027, 2028, 2029, 2030, 2031, 2032] as const;

/** VoteWA's scheduled races: one export per scheduled year (`?y=2026`..`?y=2032`), posting each year's hidden fields. */
export const VOTEWA_SCHEDULED_RACES: AspnetListSpec = {
  id: 'wa-scheduled-races-export',
  sourceId: 'wa-scheduled-races',
  state: 'WA',
  pageUrl: 'https://voter.votewa.gov/ScheduledRaces.aspx',
  perElection: false,
  years: VOTEWA_SCHEDULED_RACES_YEARS,
  target: 'ctl00$ContentPlaceHolder1$grdScheduled$ctl00$ctl02$ctl00$ExportToCsvButton',
  variant: 'grid',
  localOnly: false,
  hosts: ['voter.votewa.gov'],
};

/** Montana's candidate filing grid, one export per election. */
export const MONTANA_CANDIDATES: AspnetListSpec = {
  id: 'mt-sos-export',
  sourceId: 'mt-sos',
  state: 'MT',
  pageUrl: 'https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx',
  perElection: true,
  target: null,
  variant: 'grid',
  localOnly: false,
  hosts: ['candidatefiling.mt.gov'],
};

/**
 * TRACER's candidate search results, exported with the TRACER variant. Its terms refuse automated
 * collection (R2), so only collect-local runs it. The results page and its export control were not
 * recorded with the owner's saves: not known yet, so the recipe reads `not_enabled` until they are.
 */
export const TRACER_RESULTS: AspnetListSpec = {
  id: 'co-tracer-candidates-export',
  sourceId: 'co-tracer-candidates',
  state: 'CO',
  pageUrl: null,
  perElection: false,
  target: null,
  variant: 'tracer_results',
  localOnly: true,
  hosts: ['tracer.sos.colorado.gov'],
};
