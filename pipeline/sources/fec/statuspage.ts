// The FEC's own status of its downloads and API, read first on every money run (PIPE-money-bulk
// step 1). The run reads the status page's public JSON summary, /api/v2/summary.json (its robots.txt
// is recorded and no longer limits the request, D-982): a component of the bulk files, the downloads,
// the data refresh or the openFEC API that is not operational, or an unresolved incident or a
// maintenance in progress that names them, means the service is not operational. When the summary
// cannot be read, the run reads the page's public incident feed instead (D-961). A status the run
// cannot read from either is `unreadable`, which the run treats as status unknown: it logs
// `fec.status_unknown` and proceeds.
import { z } from 'zod';
import { parseXml } from '../../lib/xml.ts';
import type { RunContext } from '../../lib/runner.ts';

export const SOURCE_IDS = ['fec-status'] as const;

/** The status page's public JSON summary: components, unresolved incidents, maintenances (D-982). */
export const FEC_STATUS_SUMMARY_URL = 'https://fecgov.statuspage.io/api/v2/summary.json';

/** The incident feed of the FEC's status page, read when the summary cannot be (D-961). */
export const FEC_STATUS_FEED_URL = 'https://fecgov.statuspage.io/history.rss';

export type FecStatus =
  | { kind: 'operational' }
  | { kind: 'outage'; components: string[] }
  | { kind: 'unreadable'; reason: 'fetch_failed' | 'invalid_feed' };

/** An update that ends an incident or a maintenance; any other latest update leaves it open. */
const CLOSED_UPDATES: ReadonlySet<string> = new Set(['resolved', 'completed', 'postmortem']);
/** A maintenance announced and not yet begun. */
const NOT_STARTED_UPDATES: ReadonlySet<string> = new Set(['scheduled']);

/** What the money run reads from the FEC: its bulk files and their refresh, and the API. */
const SERVICE_TERMS = /\b(?:bulk|downloads?|data refresh|api)\b/i;

const LATEST_UPDATE = /<strong>\s*([^<]+?)\s*<\/strong>/i;
const TAGS = /<[^>]*>/g;

function asArray(value: unknown): unknown[] {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null && '#text' in value) {
    const inner = (value as Record<string, unknown>)['#text'];
    return typeof inner === 'string' ? inner : '';
  }
  return '';
}

/**
 * The status the feed gives (pure). The feed lists incidents newest first; each item's
 * description holds its updates newest first, each led by its status in `<strong>`.
 */
export function judgeFecStatus(feed: string): FecStatus {
  let doc: unknown;
  try {
    doc = parseXml(feed);
  } catch {
    return { kind: 'unreadable', reason: 'invalid_feed' };
  }
  const channel = (doc as { rss?: { channel?: unknown } } | null)?.rss?.channel;
  if (typeof channel !== 'object' || channel === null) {
    return { kind: 'unreadable', reason: 'invalid_feed' };
  }
  const open: string[] = [];
  for (const item of asArray((channel as { item?: unknown }).item)) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const record = item as Record<string, unknown>;
    const title = text(record['title']).trim();
    const description = text(record['description']);
    const latest = LATEST_UPDATE.exec(description)?.[1]?.trim().toLowerCase() ?? '';
    if (CLOSED_UPDATES.has(latest) || NOT_STARTED_UPDATES.has(latest)) {
      continue;
    }
    const plain = `${title} ${description.replace(TAGS, ' ')}`;
    if (SERVICE_TERMS.test(plain)) {
      open.push(title === '' ? 'untitled incident' : title.slice(0, 200));
    }
  }
  return open.length === 0
    ? { kind: 'operational' }
    : { kind: 'outage', components: open.slice(0, 50) };
}

/** A named record of the summary: a component, an incident or a maintenance. */
const NamedSchema = z
  .object({ id: z.string().max(100).optional(), name: z.string().max(500) })
  .loose();

const SummarySchema = z
  .object({
    components: z
      .array(
        z
          .object({
            id: z.string().max(100),
            name: z.string().max(500),
            status: z.string().max(100),
            group: z.boolean().optional(),
            group_id: z.string().max(100).nullable().optional(),
          })
          .loose(),
      )
      .max(1000),
    incidents: z
      .array(
        NamedSchema.extend({
          status: z.string().max(100),
          incident_updates: z
            .array(z.object({ body: z.string().max(20_000).nullable() }).loose())
            .max(200)
            .optional(),
          components: z.array(NamedSchema).max(1000).optional(),
        }),
      )
      .max(500),
    scheduled_maintenances: z
      .array(
        NamedSchema.extend({
          status: z.string().max(100),
          incident_updates: z
            .array(z.object({ body: z.string().max(20_000).nullable() }).loose())
            .max(200)
            .optional(),
          components: z.array(NamedSchema).max(1000).optional(),
        }),
      )
      .max(500),
  })
  .loose();

/** The group of the openFEC API's components: every component in it is the API. */
const API_GROUP = /\bopenfec api\b/i;

/**
 * The status the summary gives (pure): each component of the bulk files, the downloads, the data
 * refresh or the API (by its name or its group's) that is not `operational`; each unresolved
 * incident, and each maintenance `in_progress` or `verifying`, whose name, updates or components
 * name them.
 */
export function judgeFecSummary(json: string): FecStatus {
  let parsed: z.infer<typeof SummarySchema>;
  try {
    const result = SummarySchema.safeParse(JSON.parse(json));
    if (!result.success) {
      return { kind: 'unreadable', reason: 'invalid_feed' };
    }
    parsed = result.data;
  } catch {
    return { kind: 'unreadable', reason: 'invalid_feed' };
  }
  const groups = new Map(
    parsed.components.filter((c) => c.group === true).map((c) => [c.id, c.name]),
  );
  const groupOf = (groupId: string | null | undefined): string | null =>
    groupId === null || groupId === undefined ? null : (groups.get(groupId) ?? null);
  // The components the money run depends on, by id.
  const service = new Set(
    parsed.components
      .filter((component) => {
        const group = groupOf(component.group_id);
        return (
          component.group !== true &&
          (SERVICE_TERMS.test(component.name) || (group !== null && API_GROUP.test(group)))
        );
      })
      .map((component) => component.id),
  );
  const open: string[] = [];
  for (const component of parsed.components) {
    if (!service.has(component.id) || component.status === 'operational') {
      continue;
    }
    const group = groupOf(component.group_id);
    open.push((group === null ? component.name : `${group}: ${component.name}`).slice(0, 200));
  }
  const events = [
    ...parsed.incidents.filter((incident) => !CLOSED_UPDATES.has(incident.status)),
    ...parsed.scheduled_maintenances.filter(
      (maintenance) => maintenance.status === 'in_progress' || maintenance.status === 'verifying',
    ),
  ];
  for (const event of events) {
    const plain = [
      event.name,
      ...(event.incident_updates ?? []).map((update) => update.body ?? ''),
      ...(event.components ?? []).map((component) => component.name),
    ].join(' ');
    const touchesService = (event.components ?? []).some(
      (component) => component.id !== undefined && service.has(component.id),
    );
    if (touchesService || SERVICE_TERMS.test(plain) || API_GROUP.test(plain)) {
      open.push(event.name === '' ? 'untitled incident' : event.name.slice(0, 200));
    }
  }
  return open.length === 0
    ? { kind: 'operational' }
    : { kind: 'outage', components: [...new Set(open)].slice(0, 50) };
}

/** One read (class `api`) of `url`, as text; null when it was refused or failed. */
async function readText(ctx: RunContext, url: string): Promise<string | null> {
  let result;
  try {
    result = await ctx.fetcher.fetch({ url, class: 'api' });
  } catch {
    return null;
  }
  if (result.kind !== 'ok') {
    return null;
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  return bytes === null ? null : Buffer.from(bytes).toString('utf8');
}

/**
 * Reads the JSON summary and judges it; when it cannot be read or judged, reads the incident feed
 * instead (D-961) and returns its verdict, or `fetch_failed` when the feed cannot be read either.
 */
export async function readFecStatus(ctx: RunContext): Promise<FecStatus> {
  const summary = await readText(ctx, FEC_STATUS_SUMMARY_URL);
  if (summary !== null) {
    const judged = judgeFecSummary(summary);
    if (judged.kind !== 'unreadable') {
      return judged;
    }
  }
  const feed = await readText(ctx, FEC_STATUS_FEED_URL);
  if (feed === null) {
    return { kind: 'unreadable', reason: 'fetch_failed' };
  }
  return judgeFecStatus(feed);
}
