// Re-grounding on change (PIPE-templates; D-945 item 2): the daily crawl's change events
// and page index decide which template values are checked again. A value whose page changed is
// grounded again against the page's new text; a value whose page was re-checked unchanged takes
// the re-check time. A value itself never changes here (rule 2): a quote that is no longer on its
// page is flagged `source_changed` and listed for the state's next template update.
import { gunzipSync } from 'node:zlib';
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import type { CrawlPage } from '../crawl/change.ts';
import { allCrawlStates, readAllIndexRows } from '../crawl/daily.ts';
import { stateOrder } from '../crawl/plan.ts';
import { writeFinal } from '../crawl/report.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import { BucketKeyError, bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { StageFileInvalid } from '../stages/shared/stage-io.ts';
import { checkOf, quoteSha256, readTemplateChecks, templateChecksKey } from './checked.ts';
import type { TemplateChecksFile, TemplateNodeCheck, TemplatePageCheck } from './checked.ts';
import { TemplateChecksFileSchema } from './checked.ts';
import { citedNodes } from './cited.ts';
import { readTemplateOutput } from './output.ts';
import type { TemplateOutput } from './output.ts';
import type { StateTemplate } from './schema.ts';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const JSON_TYPE = 'application/json';

/** `reports/templates/source-changed/<YYYY-MM-DD>.json` (PIPE-templates). */
export function sourceChangedReportKey(day: string): string {
  if (!DAY.test(day)) {
    throw new BucketKeyError('not a valid day');
  }
  return `reports/templates/source-changed/${day}.json`;
}

/** One template value whose source page changed and no longer holds its quote; no page text. */
export const SourceChangedLineSchema = z.strictObject({
  state: StateCodeSchema,
  office_key: z.string().min(1).nullable(), // null for a value that belongs to no office
  field: z.string().min(1).max(300), // the value's path inside its office, or in the template
  url: SafeUrlSchema,
  observed_at: IsoInstantSchema,
});
export type SourceChangedLine = z.infer<typeof SourceChangedLineSchema>;

export const SourceChangedReportSchema = z.strictObject({
  day: IsoDateSchema,
  rows: z.array(SourceChangedLineSchema),
});
export type SourceChangedReport = z.infer<typeof SourceChangedReportSchema>;

/** What the daily crawl saw of the template pages from `since` on. */
export type CrawlObservations = {
  /** Per URL, its latest change event from `since` on. */
  readonly events: ReadonlyMap<string, ChangeEvent>;
  /** Per URL, its crawl index row with the latest check. */
  readonly pages: ReadonlyMap<string, CrawlPage>;
};

export type RegroundCounts = {
  nodes: number;
  pages_checked: number;
  pages_changed: number;
  still_grounded: number;
  source_changed: number;
  rechecked: number;
  not_checked: number;
  never_grounded: number;
  text_missing: number;
};

export function emptyRegroundCounts(): RegroundCounts {
  return {
    nodes: 0,
    pages_checked: 0,
    pages_changed: 0,
    still_grounded: 0,
    source_changed: 0,
    rechecked: 0,
    not_checked: 0,
    never_grounded: 0,
    text_missing: 0,
  };
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function later(a: string, b: string | null | undefined): string {
  return b !== null && b !== undefined && b > a ? b : a;
}

/** The URLs the template's values are read from, and its calendar pages. */
export function templateUrls(template: StateTemplate): Set<string> {
  const urls = new Set<string>();
  for (const { node } of citedNodes(template)) {
    urls.add(node.source_url);
  }
  for (const page of template.calendar_pages) {
    urls.add(page.url);
  }
  return urls;
}

/**
 * The office a cited value belongs to and the value's path inside it: the `key` of an entry of an
 * `offices` or `statewide` list, a chamber's `office_type`, or `us_house` and `us_senate`; a value
 * of no office keeps its whole path.
 */
export function nodeLocation(
  template: StateTemplate,
  path: string,
): { office_key: string | null; field: string } {
  const segments = path.split('.');
  let value: unknown = template;
  let office: { key: string; end: number } | null = null;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] ?? '';
    if (Array.isArray(value)) {
      value = value[Number(segment)];
    } else if (typeof value === 'object' && value !== null) {
      value = (value as Record<string, unknown>)[segment]; // a parsed template object
    } else {
      break;
    }
    const parent = segments[index - 1];
    const record =
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    if (record === null || index === segments.length - 1) {
      continue;
    }
    if ((parent === 'offices' || parent === 'statewide') && typeof record['key'] === 'string') {
      office = { key: record['key'], end: index + 1 };
    } else if (parent === 'legislature' && typeof record['office_type'] === 'string') {
      office = { key: record['office_type'], end: index + 1 };
    } else if (parent === 'federal' && (segment === 'us_house' || segment === 'us_senate')) {
      office = { key: segment, end: index + 1 };
    }
  }
  return office === null
    ? { office_key: null, field: path }
    : { office_key: office.key, field: segments.slice(office.end).join('.') };
}

/**
 * The change events and index rows of `urls`: every state's change events from `since` (and those
 * of `extraStates`, which a fixture state needs), the latest per URL, and every index row, the one
 * with the latest check per URL.
 */
export async function loadObservations(
  ctx: RunContext,
  since: string,
  urls: ReadonlySet<string>,
  extraStates: readonly string[] = [],
): Promise<CrawlObservations> {
  const events = new Map<string, ChangeEvent>();
  for (const state of stateOrder([...extraStates, ...allCrawlStates()])) {
    for await (const event of readChangeEvents(ctx, state, since)) {
      if (!urls.has(event.url)) continue;
      const seen = events.get(event.url);
      if (seen === undefined || event.observed_at >= seen.observed_at) {
        events.set(event.url, event);
      }
    }
  }
  const pages = new Map<string, CrawlPage>();
  for (const row of await readAllIndexRows(ctx.bucket)) {
    if (!urls.has(row.url)) continue;
    const seen = pages.get(row.url);
    if (seen === undefined || (row.checked_at ?? '') > (seen.checked_at ?? '')) {
      pages.set(row.url, row);
    }
  }
  return { events, pages };
}

/** The stored text of `sha`, or null when the cache does not hold it. */
export function bucketTextReader(
  ctx: Pick<RunContext, 'bucket'>,
): (sha: string) => Promise<string | null> {
  const cache = new Map<string, Promise<string | null>>();
  return (sha) => {
    let found = cache.get(sha);
    if (found === undefined) {
      found = (async () => {
        const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(sha));
        if (bytes === null) return null;
        try {
          return gunzipSync(bytes).toString('utf8');
        } catch {
          return null;
        }
      })();
      cache.set(sha, found);
    }
    return found;
  };
}

export type RegroundInput = {
  readonly state: string;
  readonly output: TemplateOutput;
  readonly previous: TemplateChecksFile | null;
  readonly observations: CrawlObservations;
  /** The first UTC day whose observations count, `YYYY-MM-DD`. */
  readonly since: string;
  readonly now: Date;
  readonly textOf: (sha: string) => Promise<string | null>;
};

export type RegroundOutcome = {
  readonly file: TemplateChecksFile;
  readonly lines: readonly SourceChangedLine[];
  readonly counts: RegroundCounts;
};

type Grounding = 'grounded' | 'not_found' | 'missing';

/**
 * The state's re-check file after the crawl's observations from `since`, and the values to list.
 * Per cited value of the template output:
 * - its page has a change event: the quote is grounded again against the event's text (a `gone`
 *   page has none); grounded keeps the value with the event's time (or a later unchanged re-check
 *   of the same text), not grounded flags it `source_changed` and lists it;
 * - its page was re-checked unchanged: the value takes the re-check time, keeping an earlier flag;
 *   when the crawl's text of the page is not the text the value was last checked against, the
 *   quote is grounded against it first, as for a change;
 * - its page was not checked: the value keeps its earlier entry.
 * Only a value that was grounded, by stage 3 or by an earlier re-check, is checked: an ungrounded
 * quote is never raised. An entry never moves back in time.
 */
export async function regroundNodes(input: RegroundInput): Promise<RegroundOutcome> {
  const { output, previous, observations, state } = input;
  const sinceStart = `${input.since}T00:00:00.000Z`;
  const counts = emptyRegroundCounts();
  const lines: SourceChangedLine[] = [];
  const nodes: Record<string, TemplateNodeCheck> = {};

  const recheckOf = (url: string): string | null => {
    const at = observations.pages.get(url)?.checked_at ?? null;
    return at !== null && at >= sinceStart ? at : null;
  };
  const groundAgainst = async (quote: string, sha: string | null): Promise<Grounding> => {
    if (sha === null) return 'not_found';
    const text = await input.textOf(sha);
    if (text === null) return 'missing';
    return isQuoteGrounded(quote, textKeys(text)) ? 'grounded' : 'not_found';
  };

  for (const { path, node } of citedNodes(output.template)) {
    counts.nodes += 1;
    const url = node.source_url;
    const mark = output.grounded[path];
    const prev = checkOf(previous, path, node);
    const keep = () => {
      if (prev !== null) nodes[path] = prev;
    };
    const event = observations.events.get(url);
    const row = observations.pages.get(url);
    const recheck = recheckOf(url);
    if (event === undefined && recheck === null) {
      counts.not_checked += 1;
      keep();
      continue;
    }
    if (mark?.grounded !== true && prev === null) {
      counts.never_grounded += 1;
      continue;
    }

    let sha: string | null;
    let at: string;
    if (event !== undefined) {
      sha = event.text_sha256;
      at = event.observed_at;
      if (
        recheck !== null &&
        row !== undefined &&
        event.change_sha256 !== null &&
        row.change_sha256 === event.change_sha256 &&
        row.text_sha256 === event.text_sha256
      ) {
        at = later(at, recheck);
      }
    } else {
      const checkedAt = recheck ?? '';
      const verified = prev?.text_sha256 ?? mark?.text_sha256 ?? null;
      const current = row?.text_sha256 ?? null;
      if (current === null || current === verified) {
        const entry: TemplateNodeCheck = {
          source_url: url,
          quote_sha256: quoteSha256(node.quote),
          checked_at: later(checkedAt, prev?.checked_at),
          source_changed: prev?.source_changed ?? false,
          text_sha256: current ?? verified,
        };
        nodes[path] = entry;
        counts.rechecked += 1;
        continue;
      }
      sha = current;
      at = checkedAt;
    }

    const result = await groundAgainst(node.quote, sha);
    if (result === 'missing') {
      counts.text_missing += 1;
      keep();
      continue;
    }
    const entry: TemplateNodeCheck = {
      source_url: url,
      quote_sha256: quoteSha256(node.quote),
      checked_at: at,
      source_changed: result === 'not_found',
      text_sha256: sha,
    };
    if (prev !== null && prev.checked_at > entry.checked_at) {
      nodes[path] = prev;
      continue;
    }
    nodes[path] = entry;
    if (entry.source_changed) {
      counts.source_changed += 1;
      const listed = prev !== null && prev.source_changed && prev.text_sha256 === entry.text_sha256;
      if (!listed) {
        lines.push({ state, ...nodeLocation(output.template, path), url, observed_at: at });
      }
    } else {
      counts.still_grounded += 1;
    }
  }

  const pages: Record<string, TemplatePageCheck> = {};
  for (const url of [...templateUrls(output.template)].sort(byString)) {
    const event = observations.events.get(url);
    const recheck = recheckOf(url);
    const before = previous?.pages[url];
    if (event === undefined && recheck === null) {
      if (before !== undefined) pages[url] = before;
      continue;
    }
    counts.pages_checked += 1;
    if (event !== undefined) counts.pages_changed += 1;
    const page: TemplatePageCheck = {
      checked_at: event === undefined ? (recheck ?? '') : later(event.observed_at, recheck),
      unchanged: event === undefined,
    };
    pages[url] = before !== undefined && before.checked_at > page.checked_at ? before : page;
  }

  const file = TemplateChecksFileSchema.parse({
    schema_version: 1,
    state,
    written_at: input.now.toISOString(),
    pages,
    nodes,
  });
  lines.sort(
    (a, b) =>
      byString(a.url, b.url) ||
      byString(a.office_key ?? '', b.office_key ?? '') ||
      byString(a.field, b.field),
  );
  return { file, lines, counts };
}

/** The state's stage 3 output, or null when there is none or it cannot be read. */
async function templateOutputOf(ctx: RunContext, state: string): Promise<TemplateOutput | null> {
  try {
    return await readTemplateOutput(ctx, state);
  } catch (error) {
    if (error instanceof StageFileInvalid) {
      ctx.log.warn('templates.reground_output_unreadable', { state });
      return null;
    }
    throw error;
  }
}

function lineKey(line: SourceChangedLine): string {
  return JSON.stringify([line.state, line.url, line.office_key, line.field, line.observed_at]);
}

/** Adds `lines` to the day's report, keeping what an earlier run of the day listed. */
async function addToReport(ctx: RunContext, lines: readonly SourceChangedLine[]): Promise<void> {
  if (lines.length === 0) return;
  const key = sourceChangedReportKey(ctx.today);
  const earlier = await ctx.bucket.readIndexFile(key, SourceChangedReportSchema);
  const rows = new Map<string, SourceChangedLine>();
  for (const line of [...(earlier?.rows ?? []), ...lines]) {
    rows.set(lineKey(line), line);
  }
  const report: SourceChangedReport = SourceChangedReportSchema.parse({
    day: ctx.today,
    rows: [...rows.values()].sort(
      (a, b) =>
        byString(a.state, b.state) ||
        byString(a.url, b.url) ||
        byString(a.office_key ?? '', b.office_key ?? '') ||
        byString(a.field, b.field) ||
        byString(a.observed_at, b.observed_at),
    ),
  });
  await writeFinal(ctx, key, new TextEncoder().encode(`${JSON.stringify(report)}\n`), JSON_TYPE);
}

export type RegroundStateResult = {
  readonly state: string;
  /** False when the state has no stage 3 output to re-ground. */
  readonly regrounded: boolean;
  readonly counts: RegroundCounts;
  readonly listed: number;
};

async function regroundOutput(
  ctx: RunContext,
  state: string,
  output: TemplateOutput,
  since: string,
  observations: CrawlObservations,
): Promise<RegroundStateResult> {
  const outcome = await regroundNodes({
    state,
    output,
    previous: await readTemplateChecks(ctx, state),
    observations,
    since,
    now: ctx.now,
    textOf: bucketTextReader(ctx),
  });
  await writeFinal(
    ctx,
    templateChecksKey(state),
    new TextEncoder().encode(`${JSON.stringify(outcome.file)}\n`),
    JSON_TYPE,
  );
  await addToReport(ctx, outcome.lines);
  ctx.log.info('templates.reground', {
    state,
    nodes: outcome.counts.nodes,
    pagesChecked: outcome.counts.pages_checked,
    pagesChanged: outcome.counts.pages_changed,
    stillGrounded: outcome.counts.still_grounded,
    sourceChanged: outcome.counts.source_changed,
    rechecked: outcome.counts.rechecked,
    textMissing: outcome.counts.text_missing,
  });
  return { state, regrounded: true, counts: outcome.counts, listed: outcome.lines.length };
}

function skipped(state: string): RegroundStateResult {
  return { state, regrounded: false, counts: emptyRegroundCounts(), listed: 0 };
}

/**
 * Re-grounds one state's template values on the daily crawl's observations from `since` (a UTC
 * day): writes `pipeline-state/templates/checked/<ST>.json` and adds the values whose source
 * changed to the day's report. A state with no stage 3 output is skipped and writes nothing.
 */
export async function regroundChanged(
  ctx: RunContext,
  state: string,
  since: string,
  observations?: CrawlObservations,
): Promise<RegroundStateResult> {
  const output = await templateOutputOf(ctx, state);
  if (output === null) return skipped(state);
  const seen =
    observations ?? (await loadObservations(ctx, since, templateUrls(output.template), [state]));
  return regroundOutput(ctx, state, output, since, seen);
}

/** `templates-reground` over `scope` (`all`: the 50 states and DC), the observations read once. */
export async function regroundStates(
  ctx: RunContext,
  scope: readonly string[] | 'all',
  since: string,
): Promise<RegroundStateResult[]> {
  const states = stateOrder(scope === 'all' ? PIPELINE_STATES.map((row) => row.code) : scope);
  const outputs = new Map<string, TemplateOutput>();
  const urls = new Set<string>();
  for (const state of states) {
    const output = await templateOutputOf(ctx, state);
    if (output === null) continue;
    outputs.set(state, output);
    for (const url of templateUrls(output.template)) urls.add(url);
  }
  const observations: CrawlObservations =
    outputs.size === 0
      ? { events: new Map<string, ChangeEvent>(), pages: new Map<string, CrawlPage>() }
      : await loadObservations(ctx, since, urls, [...outputs.keys()]);
  const results: RegroundStateResult[] = [];
  for (const state of states) {
    const output = outputs.get(state);
    results.push(
      output === undefined
        ? skipped(state)
        : await regroundOutput(ctx, state, output, since, observations),
    );
  }
  return results;
}
