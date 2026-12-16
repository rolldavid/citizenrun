// Stage s08-campaign-links (PIPE-campaign-links): per state, the campaign websites of Form 1 and
// of the state's lists, the donate and volunteer links of each campaign's own home page, one check
// of every kept link, and `campaign_links.ndjson.gz` (B-campaign_links). A campaign's home page is
// read again when its subject is new, when the daily crawl saw its host change, and otherwise once
// a week; between reads its links are carried from the last output. The stage-internal files
// `link_checks`, `form1_index`, `site_reads` and `coverage` hold what the next run needs.
import {
  BCampaignLinkSchema,
  BFilingSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SourceKeySchema,
  campaignLinkSourceKey,
  looksPersonal,
} from '@citizenrun/shared';
import type { BCampaignLink, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { readChangeEvents } from '../crawl/change-events.ts';
import { registrableDomain } from '../crawlers/discover.ts';
import { readCommittees } from '../filings/adapters/fec/committees.ts';
import type { FecCommittee } from '../filings/adapters/fec/committees.ts';
import type { LinkSource } from '../filings/links.ts';
import { repoRoot } from '../lib/paths.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import type { RunContext, StageId, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { loadLegislators } from '../money/inputs.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { Form1IndexRowSchema, form1Links } from './form1.ts';
import type { Form1IndexRow } from './form1.ts';
import { LINK_SOURCES, SOURCE_KIND_ORDER, stateListLinks } from './links.ts';
import type { GatheredLink } from './links.ts';
import { loadPlatforms } from './platforms.ts';
import type { Platform } from './platforms.ts';
import { allowedTarget, checkLink, readHomePage, robotsReaderOf, siteLinks } from './site-links.ts';
import type { LinkCheck, RobotsReader } from './site-links.ts';

export const CAMPAIGN_LINKS_STAGE: StageId = 's08-campaign-links';
export const CAMPAIGN_LINKS_FILE = 'campaign_links';
export const LINK_CHECKS_FILE = 'link_checks';
export const FORM1_INDEX_FILE = 'form1_index';
export const SITE_READS_FILE = 'site_reads';
export const COVERAGE_FILE = 'coverage';

/** A campaign home page is read again at least this often. */
export const SITE_READ_INTERVAL_MS = 7 * 86_400_000;

/** One kept URL's consecutive failed checks (4xx or 5xx), the stage-internal `link_checks` row. */
export const LinkCheckRowSchema = z.strictObject({
  url: SafeUrlSchema,
  failures: z.int().min(0),
});
export type LinkCheckRow = z.infer<typeof LinkCheckRowSchema>;

/** When a subject's campaign home page was last read, the stage-internal `site_reads` row. */
export const SiteReadRowSchema = z.strictObject({
  subject_key: SourceKeySchema,
  website: SafeUrlSchema,
  read_at: IsoInstantSchema,
});
export type SiteReadRow = z.infer<typeof SiteReadRowSchema>;

const CoverageRowSchema = z.strictObject({ name: z.string(), value: z.int().min(0) });

/**
 * The next reachability of a URL from one check: true on 2xx or 3xx; false on the second
 * consecutive 4xx or 5xx (the first keeps the last value); null when robots.txt does not allow the
 * check; a check that could not be made keeps the last value.
 */
export function nextReachability(
  check: Exclude<LinkCheck, { kind: 'dropped' }>,
  previous: { readonly reachable: boolean | null; readonly failures: number },
): { reachable: boolean | null; failures: number } {
  switch (check.kind) {
    case 'reachable':
      return { reachable: true, failures: 0 };
    case 'unreachable': {
      const failures = previous.failures + 1;
      return { reachable: failures >= 2 ? false : previous.reachable, failures };
    }
    case 'not_checked':
      return check.reason === 'robots'
        ? { reachable: null, failures: 0 }
        : { reachable: previous.reachable, failures: previous.failures };
  }
}

/** Gathered links of one subject, kind and URL, the first by T-campaign_links source order kept. */
export type MergedLink = GatheredLink & { readonly secondSourceUrl: string | null };

/**
 * A URL without its query and fragment: the links of one subject and kind that differ only there
 * (a donate page's amount buttons, a tracking parameter) are one link.
 */
export function linkKey(url: string): string {
  const parsed = new URL(url);
  parsed.search = '';
  parsed.hash = '';
  return parsed.href;
}

/**
 * Pure: one link per (subject, kind, URL without its query). The first source kind in
 * T-campaign_links order wins; within a kind a URL with no query comes before one with a query,
 * and otherwise the first gathered is kept.
 */
export function mergeLinks(links: readonly GatheredLink[]): MergedLink[] {
  const ordered = links
    .map((link, index) => {
      const parsed = new URL(link.url);
      return {
        link,
        key: linkKey(link.url),
        bare: parsed.search === '' && parsed.hash === '',
        index,
      };
    })
    .sort(
      (a, b) =>
        SOURCE_KIND_ORDER.indexOf(a.link.sourceKind) -
          SOURCE_KIND_ORDER.indexOf(b.link.sourceKind) ||
        Number(b.bare) - Number(a.bare) ||
        a.index - b.index,
    );
  const out = new Map<string, MergedLink>();
  for (const { link, key } of ordered) {
    const id = `${link.subjectKey}\n${link.kind}\n${key}`;
    const kept = out.get(id);
    if (kept === undefined) {
      out.set(id, { ...link, secondSourceUrl: null });
    } else if (kept.secondSourceUrl === null && link.sourceUrl !== kept.sourceUrl) {
      out.set(id, { ...kept, secondSourceUrl: link.sourceUrl });
    }
  }
  return [...out.values()];
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The field_meta of a link row: its source, the text it was read from, and a confidence by source. */
function fieldMeta(link: MergedLink, checkedAt: string): Record<string, FieldMetaRow> {
  const quote =
    link.quote !== null && link.quote !== '' && !looksPersonal(link.quote) ? link.quote : null;
  const confidence =
    quote === null ? 'low' : link.sourceKind === 'campaign_site' ? 'medium' : 'high';
  return {
    url: {
      source_url: link.sourceUrl,
      quote,
      confidence,
      checked_at: checkedAt,
      ...(link.secondSourceUrl === null ? {} : { second_source_url: link.secondSourceUrl }),
    },
  };
}

async function readRowsOr<T>(
  ctx: RunContext,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const rows: T[] = [];
  try {
    for await (const row of readStageRows(ctx.bucket, CAMPAIGN_LINKS_STAGE, state, name, schema)) {
      rows.push(row);
    }
  } catch (error) {
    if (error instanceof StageOutputMissingError || error instanceof StageOutputMismatchError) {
      return [];
    }
    throw error;
  }
  return rows;
}

/** The FEC filing key of each House and Senate candidate id in the state's filings. */
async function fecFilingKeys(ctx: RunContext, state: string): Promise<Map<string, string>> {
  const keys = new Map<string, string>();
  const rows: { candidateId: string; key: string }[] = [];
  try {
    for await (const row of readStageRows(ctx.bucket, 's08-filings', state, 'fec', BFilingSchema)) {
      const id = /\/data\/candidate\/([HS][A-Z0-9]{8})\/?$/.exec(row.raw.source_url)?.[1];
      if (id !== undefined) {
        rows.push({ candidateId: id, key: row.filing_key });
      }
    }
  } catch (error) {
    if (error instanceof StageOutputMissingError || error instanceof StageOutputMismatchError) {
      return keys;
    }
    throw error;
  }
  for (const row of rows.sort((a, b) => byteOrder(a.key, b.key))) {
    if (!keys.has(row.candidateId)) {
      keys.set(row.candidateId, row.key);
    }
  }
  return keys;
}

export type CampaignLinksDeps = {
  readonly robots?: (ctx: RunContext) => RobotsReader;
  readonly platforms?: () => Promise<readonly Platform[]>;
  readonly mapping?: () => FecMapping;
  readonly committees?: (ctx: RunContext) => Promise<readonly FecCommittee[] | null>;
  /** The person source key of each FEC candidate id Congress lists. */
  readonly personKeys?: (ctx: RunContext) => Promise<ReadonlyMap<string, string>>;
  readonly linkSources?: readonly LinkSource[];
};

/** A value computed once per run context. */
function perRun<T>(make: (ctx: RunContext) => Promise<T>): (ctx: RunContext) => Promise<T> {
  const cache = new WeakMap<RunContext, Promise<T>>();
  return (ctx) => {
    let found = cache.get(ctx);
    if (found === undefined) {
      found = make(ctx);
      cache.set(ctx, found);
    }
    return found;
  };
}

async function legislatorKeys(ctx: RunContext): Promise<ReadonlyMap<string, string>> {
  const keys = new Map<string, string>();
  for (const member of await loadLegislators(ctx)) {
    for (const id of member.fecIds) {
      keys.set(id, member.personKey);
    }
  }
  return keys;
}

/** The hosts whose pages the daily crawl saw change in the state since `since` (a UTC day). */
async function changedHosts(ctx: RunContext, state: string, since: string): Promise<Set<string>> {
  const hosts = new Set<string>();
  for await (const event of readChangeEvents(ctx, state, since)) {
    if (event.kind !== 'gone') {
      hosts.add(event.host.toLowerCase());
    }
  }
  return hosts;
}

function counter(map: Map<string, number>, name: string, by = 1): void {
  map.set(name, (map.get(name) ?? 0) + by);
}

export function createCampaignLinksStage(deps: CampaignLinksDeps = {}): StageModule {
  let mapping: FecMapping | null = null;
  const platforms = perRun(() => (deps.platforms ?? (() => loadPlatforms()))());
  const committees = perRun(deps.committees ?? readCommittees);
  const personKeys = perRun(deps.personKeys ?? legislatorKeys);

  return {
    id: CAMPAIGN_LINKS_STAGE,
    milestone: 8,
    blockingChecks: [],
    states(): Promise<readonly string[]> {
      return Promise.resolve(PIPELINE_STATES.map((state) => state.code));
    },
    async run(ctx: RunContext, state: string, opts: StageOptions): Promise<StageResult> {
      const now = ctx.now.toISOString();
      const counts = new Map<string, number>();
      const robots = (deps.robots ?? ((run: RunContext) => robotsReaderOf(run.fetcher)))(ctx);
      const listed = await platforms(ctx);

      // The last output: links, check counts, Form 1 reads and home page reads.
      const previousRows = await readRowsOr(ctx, state, CAMPAIGN_LINKS_FILE, BCampaignLinkSchema);
      const previousBySourceKey = new Map(previousRows.map((row) => [row.source_key, row]));
      const previousReachable = new Map<string, boolean | null>();
      for (const row of previousRows) {
        if (!previousReachable.has(row.url) || row.reachable !== null) {
          previousReachable.set(row.url, row.reachable);
        }
      }
      const failures = new Map(
        (await readRowsOr(ctx, state, LINK_CHECKS_FILE, LinkCheckRowSchema)).map((row) => [
          row.url,
          row.failures,
        ]),
      );
      const form1Index = new Map(
        (await readRowsOr(ctx, state, FORM1_INDEX_FILE, Form1IndexRowSchema)).map((row) => [
          row.committee_id,
          row,
        ]),
      );
      const siteReads = new Map(
        (await readRowsOr(ctx, state, SITE_READS_FILE, SiteReadRowSchema)).map((row) => [
          `${row.subject_key}\n${row.website}`,
          row,
        ]),
      );
      const meta = await readStageMeta(ctx.bucket, CAMPAIGN_LINKS_STAGE, state).catch(() => null);
      const since =
        meta?.finished_at.slice(0, 10) ??
        new Date(ctx.now.getTime() - SITE_READ_INTERVAL_MS).toISOString().slice(0, 10);

      // Source 1: Form 1.
      let form1Rows: Form1IndexRow[] = [];
      const gathered: GatheredLink[] = [];
      const fecCommittees = await committees(ctx);
      if (fecCommittees === null) {
        counter(counts, 'form1_committees_file_missing');
      } else {
        mapping ??= (deps.mapping ?? (() => loadFecMapping(repoRoot())))();
        const form1 = await form1Links(ctx, {
          state,
          mapping,
          committees: fecCommittees,
          personKeys: await personKeys(ctx),
          filingKeys: await fecFilingKeys(ctx, state),
          index: form1Index,
        });
        form1Rows = form1.index;
        gathered.push(...form1.links);
        for (const [name, value] of Object.entries(form1.counts)) {
          counter(counts, `form1_${name}`, value);
        }
      }

      // Source 2: the state's lists and registrations.
      const lists = await stateListLinks(ctx, state, deps.linkSources ?? LINK_SOURCES);
      gathered.push(...lists.links);
      for (const [name, value] of Object.entries(lists.counts)) {
        counter(counts, `list_${name}`, value);
      }

      // Source 3: each campaign's own home page, when due.
      const changed = await changedHosts(ctx, state, since);
      const websites = mergeLinks(gathered.filter((link) => link.kind === 'website'));
      const due = new Set<string>();
      const visited = new Set<string>();
      const reads: SiteReadRow[] = [];
      for (const site of websites) {
        const pair = `${site.subjectKey}\n${site.url}`;
        if (visited.has(pair)) {
          continue;
        }
        visited.add(pair);
        const last = siteReads.get(pair);
        const host = new URL(site.url).hostname.toLowerCase();
        const isDue =
          last === undefined ||
          ctx.now.getTime() - Date.parse(last.read_at) >= SITE_READ_INTERVAL_MS ||
          changed.has(host);
        const carried = previousRows.filter(
          (row) =>
            row.subject_key === site.subjectKey &&
            row.source_kind === 'campaign_site' &&
            row.source_url === site.url,
        );
        const carry = (): void => {
          for (const row of carried) {
            gathered.push({
              subjectKey: row.subject_key,
              kind: row.kind,
              url: row.url,
              sourceKind: 'campaign_site',
              sourceUrl: row.source_url,
              quote: row.field_meta['url']?.quote ?? null,
              checkedAt: row.checked_at,
            });
          }
        };
        if (!isDue) {
          carry();
          reads.push(last);
          counter(counts, 'sites_carried');
          continue;
        }
        const campaignDomain = registrableDomain(host);
        const page = await readHomePage(ctx, { url: site.url, state, campaignDomain });
        if (page.kind === 'refused') {
          carry();
          if (last !== undefined) {
            reads.push(last);
          }
          counter(counts, 'sites_refused');
          continue;
        }
        due.add(pair);
        reads.push({ subject_key: site.subjectKey, website: site.url, read_at: now });
        counter(counts, 'sites_read');
        for (const link of siteLinks(page.html, page.finalUrl, campaignDomain, listed)) {
          gathered.push({
            subjectKey: site.subjectKey,
            kind: link.kind,
            url: link.url,
            sourceKind: 'campaign_site',
            sourceUrl: site.url,
            quote: link.anchor === '' ? null : link.anchor,
            checkedAt: now,
          });
        }
      }

      // One check per URL for links found today and for links never checked; the rest keep theirs.
      const checks = new Map<string, LinkCheck>();
      const failureRows = new Map<string, number>();
      const rows: BCampaignLink[] = [];
      let invalid = 0;
      for (const link of mergeLinks(gathered)) {
        const sourceKey = campaignLinkSourceKey(link.subjectKey, link.kind, link.url);
        const previous = previousBySourceKey.get(sourceKey);
        const siteDomain = registrableDomain(
          new URL(link.sourceKind === 'campaign_site' ? link.sourceUrl : link.url).hostname,
        );
        const fresh =
          previous === undefined ||
          due.has(
            `${link.subjectKey}\n${link.sourceKind === 'campaign_site' ? link.sourceUrl : link.url}`,
          );
        let reachable: boolean | null;
        let checkedAt: string;
        if (fresh) {
          let check = checks.get(link.url);
          if (check === undefined) {
            check = await checkLink(ctx, robots, {
              url: link.url,
              state,
              allowRedirect: (next) =>
                allowedTarget(
                  next,
                  siteDomain,
                  listed,
                  link.kind === 'website' ? undefined : link.kind,
                ),
            });
            checks.set(link.url, check);
            counter(counts, `check_${check.kind}`);
          }
          if (check.kind === 'dropped') {
            counter(counts, `dropped_${check.reason}`);
            continue;
          }
          const next = nextReachability(check, {
            reachable: previousReachable.get(link.url) ?? null,
            failures: failures.get(link.url) ?? 0,
          });
          reachable = next.reachable;
          failureRows.set(link.url, next.failures);
          checkedAt =
            check.kind === 'not_checked' && check.reason !== 'robots' ? link.checkedAt : now;
        } else {
          reachable = previous.reachable;
          checkedAt = previous.checked_at;
          if (!failureRows.has(link.url)) {
            failureRows.set(link.url, failures.get(link.url) ?? 0);
          }
        }
        const row = {
          source_key: sourceKey,
          subject_key: link.subjectKey,
          kind: link.kind,
          url: link.url,
          source_kind: link.sourceKind,
          source_url: link.sourceUrl,
          reachable,
          checked_at: checkedAt,
          field_meta: fieldMeta(link, checkedAt),
        };
        const parsed = BCampaignLinkSchema.safeParse(row);
        if (!parsed.success) {
          invalid += 1;
          continue;
        }
        rows.push(parsed.data);
        counter(counts, `rows_${link.kind}_${link.sourceKind}`);
        counter(
          counts,
          `rows_reachable_${reachable === null ? 'unknown' : reachable ? 'true' : 'false'}`,
        );
      }
      rows.sort((a, b) => byteOrder(a.source_key, b.source_key));

      const files = [
        await opts.out.writeRows(CAMPAIGN_LINKS_FILE, rows),
        await opts.out.writeRows(
          LINK_CHECKS_FILE,
          [...failureRows]
            .filter(([url]) => rows.some((row) => row.url === url))
            .sort(([a], [b]) => byteOrder(a, b))
            .map(([url, count]) => LinkCheckRowSchema.parse({ url, failures: count })),
        ),
        await opts.out.writeRows(
          FORM1_INDEX_FILE,
          form1Rows.sort((a, b) => byteOrder(a.committee_id, b.committee_id)),
        ),
        await opts.out.writeRows(
          SITE_READS_FILE,
          reads.sort((a, b) =>
            byteOrder(`${a.subject_key}\n${a.website}`, `${b.subject_key}\n${b.website}`),
          ),
        ),
        await opts.out.writeRows(
          COVERAGE_FILE,
          [...counts]
            .sort(([a], [b]) => byteOrder(a, b))
            .map(([name, value]) => CoverageRowSchema.parse({ name, value })),
        ),
      ];
      ctx.log.info('campaign_links.state', {
        state,
        rows: rows.length,
        invalid,
        sitesRead: counts.get('sites_read') ?? 0,
      });
      return {
        files,
        checks: [
          {
            name: `campaign_links_valid:${state}`,
            passed: invalid === 0,
            detail: `${String(invalid)} link rows failed B-campaign_links and were left out`,
          },
        ],
        datasets: {},
      };
    },
  };
}

/** The stage module the command line runs. */
export const s08CampaignLinks: StageModule = createCampaignLinksStage();
