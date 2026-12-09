// PIPE-ops-snapshot: the blocker inventory (D-986). Pure: every input is read by the
// caller. A blocker names a host, a source id or an owner item, never a page the crawl watched.
import {
  BLOCKER_KINDS,
  BlockerSchema,
  CronFieldError,
  SafeUrlSchema,
  nextCronFire,
} from '@citizenrun/shared';
import type {
  Blocker,
  BlockerAction,
  BlockerEvidenceSource,
  BlockerKind,
  OwnerSavesIndex,
} from '@citizenrun/shared';
import type { CoverageStats } from '../bundle/coverage.ts';
import type { CrawlReport } from '../crawl/report.ts';
import type { CrawlRegistryEntry, TermsDecision } from '../crawl/registry-schema.ts';
import { sourceHosts } from '../lib/data-files.ts';
import type { SnapshotSource, SourceEntry } from '../lib/data-files.ts';
import type { OwnerSaveItem } from '../lib/data-files-owner-saves.ts';
import type { HostRegistryFile } from '../lib/fetch/hosts.ts';
import type { HostModes, ModeReason } from '../lib/fetch/modes.ts';

/** The secondary aggregators of D-088, as `data/sources.yaml` writes their ids: never a gap. */
export const SECONDARY_AGGREGATORS: ReadonlySet<string> = new Set([
  'ballotpedia',
  'ballotready',
  'cicero',
  'ncsl',
  'csg',
]);

/** A host none of whose watched pages answered this many checks in a row is unreachable. */
export const UNREACHABLE_FAILURES = 7;

const TITLE_MAX = 160;
const TERMS_FORBID = /^terms forbid/i;
const STATE = /^[A-Z]{2}$/;

/** One host's watched pages in the crawl index, counted: the index itself is never kept. */
export type CrawlHostCounts = {
  readonly host: string;
  readonly state: string;
  readonly pages: number;
  /** Pages with `consecutive_failures` of UNREACHABLE_FAILURES or more. */
  readonly failing: number;
  /** The newest `checked_at` of the host's pages, or null when none ever answered. */
  readonly lastChecked: string | null;
};

/** One host's fetch-queue file, counted: its URLs are never kept. */
export type FetchQueueCounts = {
  readonly host: string;
  readonly urls: number;
  readonly oldest: string | null;
};

type CoverageStateStats = CoverageStats['states'][string];

/** The part of the coverage report the blockers read: each state's filing lists and results export. */
export type BlockerCoverage = {
  readonly states: Readonly<
    Record<string, Pick<CoverageStateStats, 'filing_adapters' | 'results_export'>>
  >;
};

export type BlockerInputs = {
  readonly now: Date;
  /** `YYYY-MM-DD` of `now` in UTC. */
  readonly today: string;
  readonly sources: readonly SourceEntry[];
  readonly snapshotSources: readonly SnapshotSource[];
  readonly termsDecisions: readonly TermsDecision[];
  readonly registry: readonly CrawlRegistryEntry[];
  /** The crawl reports of the last 8 days. */
  readonly crawlReports: readonly CrawlReport[];
  readonly crawlHosts: readonly CrawlHostCounts[];
  readonly hostRegistry: HostRegistryFile | null;
  readonly fetchQueues: readonly FetchQueueCounts[];
  readonly coverage: BlockerCoverage | null;
  readonly ownerItems: readonly OwnerSaveItem[];
  readonly ownerSaves: OwnerSavesIndex | null;
  /** The crons of the daily crawl's `crawl` job (pipeline-crawl-daily.yml). */
  readonly crawlDailyCrons: readonly string[];
  /** `pipeline-state/browser/host-modes.json` (PIPE-host-registry, D-1005); null when not read. */
  readonly hostModes?: HostModes | null;
};

export type BlockerResult = {
  readonly blockers: readonly Blocker[];
  /** Candidates whose key or fields did not fit the schema; never written. */
  readonly skipped: number;
};

type Candidate = Omit<Blocker, 'key' | 'kind'> & {
  readonly priority: number;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function title(prefix: string, what: string): string {
  return cut(`${prefix.trim()}: ${what}`, TITLE_MAX);
}

/** A title whose `what` (an instruction) is kept whole: only the prefix is shortened. */
function instruction(prefix: string, what: string): string {
  const tail = `: ${what}`;
  const room = TITLE_MAX - tail.length;
  return room >= 8 ? `${cut(prefix.trim(), room)}${tail}` : title(prefix, what);
}

/** What the owner runs for a page only a browser on their machine can collect (PIPE-local-fetch). */
function collectLocal(itemId: string | null): string {
  return itemId === null
    ? 'run pnpm pipeline collect-local, or save the page by hand'
    : `run pnpm pipeline collect-local --item ${itemId}, or save the page by hand`;
}

/** What an `http` row's gap reason says is missing (D-1005). */
const GAP_TITLES: Readonly<Partial<Record<ModeReason, string>>> = {
  not_enabled: 'the agency has not switched the page on yet',
  server_error: 'the site answers with an error',
  page_missing: 'the page is gone from the site',
  unreachable: 'the site does not answer',
};

function dayStart(day: string): string {
  return `${day}T00:00:00.000Z`;
}

function safeUrl(url: string | null | undefined): string | null {
  return url !== null && url !== undefined && SafeUrlSchema.safeParse(url).success ? url : null;
}

function stateOf(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && STATE.test(value) ? value : null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function minInstant(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

/** The earliest next fire of the crons after `now`, as an instant; null when none fires. */
function nextFire(crons: readonly string[], now: Date): string | null {
  let best: Date | null = null;
  for (const cron of crons) {
    try {
      const at = nextCronFire(cron, now);
      if (at !== null && (best === null || at < best)) best = at;
    } catch (error) {
      if (!(error instanceof CronFieldError)) throw error;
    }
  }
  return best?.toISOString() ?? null;
}

const KIND_ORDER: ReadonlyMap<BlockerKind, number> = new Map(
  BLOCKER_KINDS.map((kind, index) => [kind, index] as const),
);

class Inventory {
  readonly #byKey = new Map<string, { kind: BlockerKind; candidates: Candidate[] }>();

  add(kind: BlockerKind, id: string, candidate: Candidate): void {
    const key = `${kind}:${id.toLowerCase()}`;
    const found = this.#byKey.get(key);
    if (found === undefined) {
      this.#byKey.set(key, { kind, candidates: [candidate] });
    } else {
      found.candidates.push(candidate);
    }
  }

  /** One blocker per key: the first candidate by priority, with the others' facts merged in. */
  result(): BlockerResult {
    const blockers: Blocker[] = [];
    let skipped = 0;
    for (const [key, { kind, candidates }] of this.#byKey) {
      const ordered = [...candidates].sort((a, b) => a.priority - b.priority);
      const primary = ordered[0];
      if (primary === undefined) continue;
      const first = <T>(pick: (c: Candidate) => T | null): T | null => {
        for (const c of ordered) {
          const value = pick(c);
          if (value !== null) return value;
        }
        return null;
      };
      const counts = ordered
        .map((c) => c.evidence.count)
        .filter((count): count is number => count !== null);
      const parsed = BlockerSchema.safeParse({
        key,
        kind,
        state: first((c) => c.state),
        source_id: first((c) => c.source_id),
        host: first((c) => c.host),
        item_id: first((c) => c.item_id),
        title: primary.title,
        reason: primary.reason,
        evidence: {
          from: primary.evidence.from,
          since: ordered.reduce<string | null>((at, c) => minInstant(at, c.evidence.since), null),
          count: counts.length === 0 ? null : counts.reduce((sum, count) => sum + count, 0),
        },
        action: primary.action,
        next_retry_at: ordered.reduce<string | null>(
          (at, c) => minInstant(at, c.next_retry_at),
          null,
        ),
        url: first((c) => c.url),
        save: primary.save,
        auto_status: primary.auto_status,
        consumer: primary.consumer,
      });
      if (parsed.success) {
        blockers.push(parsed.data);
      } else {
        skipped += 1;
      }
    }
    blockers.sort(
      (a, b) =>
        (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0) || byteOrder(a.key, b.key),
    );
    return { blockers, skipped };
  }
}

function candidate(fields: {
  priority: number;
  title: string;
  reason: string;
  from: BlockerEvidenceSource;
  action: BlockerAction;
  state?: string | null;
  sourceId?: string | null;
  host?: string | null;
  itemId?: string | null;
  since?: string | null;
  count?: number | null;
  nextRetryAt?: string | null;
  url?: string | null;
  save?: Blocker['save'];
  autoStatus?: Blocker['auto_status'];
  consumer?: Blocker['consumer'];
}): Candidate {
  return {
    priority: fields.priority,
    state: stateOf(fields.state),
    source_id: fields.sourceId ?? null,
    host: fields.host ?? null,
    item_id: fields.itemId ?? null,
    title: fields.title,
    reason: cut(fields.reason, 80),
    evidence: { from: fields.from, since: fields.since ?? null, count: fields.count ?? null },
    action: fields.action,
    next_retry_at: fields.nextRetryAt ?? null,
    url: safeUrl(fields.url),
    save: fields.save ?? null,
    auto_status: fields.autoStatus ?? null,
    consumer: fields.consumer ?? null,
  };
}

/** Every blocker of the inputs, one per key, in kind then key order. */
export function buildBlockers(inputs: BlockerInputs): BlockerResult {
  const inventory = new Inventory();
  const nextCrawl = nextFire(inputs.crawlDailyCrons, inputs.now);

  const registryByHost = new Map<string, CrawlRegistryEntry>();
  const inventoryHosts = new Set<string>();
  for (const entry of inputs.registry) {
    const host = hostOf(entry.site);
    if (host !== null) {
      if (!registryByHost.has(host)) registryByHost.set(host, entry);
      inventoryHosts.add(host);
    }
    for (const page of entry.pages) {
      const pageHost = hostOf(page.url);
      if (pageHost !== null) inventoryHosts.add(pageHost);
    }
  }
  for (const counts of inputs.crawlHosts) inventoryHosts.add(counts.host.toLowerCase());

  const sourceById = new Map(inputs.sources.map((entry) => [entry.id, entry] as const));
  const sourceByHost = new Map<string, SourceEntry>();
  for (const entry of inputs.sources) {
    for (const host of sourceHosts(entry)) {
      if (!sourceByHost.has(host)) sourceByHost.set(host, entry);
    }
  }

  /** The row's publisher, the registry site's name on the host, or the host. */
  const prefixFor = (host: string, row?: SourceEntry): string =>
    row?.publisher ?? sourceByHost.get(host)?.publisher ?? registryByHost.get(host)?.name ?? host;
  const hostState = (host: string): string | null =>
    stateOf(sourceByHost.get(host)?.state) ?? stateOf(registryByHost.get(host)?.state);
  const hostUrl = (host: string): string | null =>
    safeUrl(sourceByHost.get(host)?.url) ?? safeUrl(registryByHost.get(host)?.site);

  // --- policy ---
  const decided = new Map(inputs.termsDecisions.map((row) => [row.host, row] as const));
  for (const row of inputs.termsDecisions) {
    if (row.decision !== 'refuse') continue;
    inventory.add(
      'policy',
      row.host,
      candidate({
        priority: 0,
        title: title(prefixFor(row.host), 'its terms refuse automated collection'),
        reason: 'terms_refused',
        from: 'terms_decisions',
        action: 'permission_email',
        state: hostState(row.host),
        host: row.host,
        since: dayStart(row.read_on),
        url: hostUrl(row.host),
      }),
    );
  }
  for (const entry of inputs.sources) {
    if (SECONDARY_AGGREGATORS.has(entry.id)) continue;
    const forbidden = entry.forbidden;
    const termsForbid = TERMS_FORBID.test(entry.basis);
    if (!forbidden && !termsForbid) continue;
    for (const host of sourceHosts(entry)) {
      inventory.add(
        'policy',
        host,
        candidate({
          priority: forbidden ? 1 : 2,
          title: title(entry.publisher, 'its terms forbid automated collection'),
          reason: forbidden ? 'forbidden' : 'terms_forbid',
          from: 'sources',
          action: 'permission_email',
          state: entry.state ?? hostState(host),
          sourceId: entry.id,
          host,
          since: entry.terms_read_on === null ? null : dayStart(entry.terms_read_on),
          url: entry.url,
        }),
      );
    }
  }
  const held = new Map<string, { since: string; days: Set<string> }>();
  for (const report of inputs.crawlReports) {
    for (const host of report.held_hosts) {
      const found = held.get(host);
      if (found === undefined) {
        held.set(host, { since: report.started_at, days: new Set([report.day]) });
      } else {
        found.since = minInstant(found.since, report.started_at) ?? found.since;
        found.days.add(report.day);
      }
    }
  }
  for (const [host, { since, days }] of held) {
    if (decided.get(host)?.decision === 'allow') continue;
    inventory.add(
      'policy',
      host,
      candidate({
        priority: 3,
        title: title(prefixFor(host), 'its terms wait for a reading'),
        reason: 'terms_held',
        from: 'crawl_report',
        action: 'terms_decision',
        state: hostState(host),
        host,
        since,
        count: days.size,
        url: hostUrl(host),
      }),
    );
  }

  // --- technical ---
  const technicalRetry = (host: string): string | null =>
    inventoryHosts.has(host) ? nextCrawl : null;
  for (const [rawHost, entry] of Object.entries(inputs.hostRegistry ?? {})) {
    if (entry.status !== 'blocked_from_ci') continue;
    const host = rawHost.toLowerCase();
    inventory.add(
      'technical',
      host,
      candidate({
        priority: 0,
        title: title(prefixFor(host), "the site blocks the pipeline's requests"),
        reason: entry.reason ?? 'blocked_from_ci',
        from: 'host_registry',
        action: 'agency_email_or_save',
        state: hostState(host),
        host,
        since: entry.since,
        nextRetryAt: technicalRetry(host),
        url: hostUrl(host),
      }),
    );
  }
  for (const entry of inputs.sources) {
    if (entry.adapter !== 'none' || entry.reason !== 'blocked') continue;
    for (const host of sourceHosts(entry)) {
      inventory.add(
        'technical',
        host,
        candidate({
          priority: 1,
          title: title(entry.publisher, "the site blocks the pipeline's requests"),
          reason: 'source_blocked',
          from: 'sources',
          action: 'agency_email_or_save',
          state: entry.state ?? hostState(host),
          sourceId: entry.id,
          host,
          nextRetryAt: technicalRetry(host),
          url: entry.url,
        }),
      );
    }
  }
  for (const queue of inputs.fetchQueues) {
    if (queue.urls === 0) continue;
    const host = queue.host.toLowerCase();
    inventory.add(
      'technical',
      host,
      candidate({
        priority: 2,
        title: title(prefixFor(host), 'pages wait for a fetch the pipeline cannot make'),
        reason: 'fetch_queue',
        from: 'fetch_queue',
        action: 'agency_email_or_save',
        state: hostState(host),
        host,
        since: queue.oldest,
        count: queue.urls,
        nextRetryAt: technicalRetry(host),
        url: hostUrl(host),
      }),
    );
  }

  // --- unreachable ---
  for (const counts of inputs.crawlHosts) {
    if (counts.pages === 0 || counts.failing < counts.pages) continue;
    const host = counts.host.toLowerCase();
    inventory.add(
      'unreachable',
      host,
      candidate({
        priority: 0,
        title: title(
          registryByHost.get(host)?.name ?? prefixFor(host),
          `no answer for ${String(UNREACHABLE_FAILURES)} checks or more`,
        ),
        reason: 'no_answer',
        from: 'crawl_index',
        action: 'auto_retry',
        state: stateOf(counts.state) ?? hostState(host),
        host,
        since: counts.lastChecked,
        count: counts.pages,
        nextRetryAt: nextCrawl,
        url: safeUrl(registryByHost.get(host)?.site),
      }),
    );
  }
  for (const entry of inputs.snapshotSources) {
    const windows = entry.windows ?? [];
    const open = windows.some((window) => window.from <= inputs.today && inputs.today <= window.to);
    const parked = !entry.always && !open;
    if (entry.blocked !== true && !parked) continue;
    const next = windows
      .map((window) => window.from)
      .filter((from) => from > inputs.today)
      .sort()[0];
    const row = sourceById.get(entry.source);
    inventory.add(
      'unreachable',
      entry.source,
      candidate({
        priority: 1,
        title: title(
          row?.publisher ?? entry.source,
          entry.blocked === true ? 'the archive copy is blocked' : 'outside its collection windows',
        ),
        reason: entry.blocked === true ? 'snapshot_blocked' : 'parked',
        from: 'snapshot_sources',
        action: 'auto_retry',
        state: entry.state,
        sourceId: row === undefined ? null : row.id,
        host: row === undefined ? null : (sourceHosts(row)[0] ?? null),
        nextRetryAt: next === undefined ? null : dayStart(next),
        url: row?.url ?? null,
      }),
    );
  }

  // --- missing reader ---
  for (const entry of inputs.sources) {
    if (entry.adapter !== 'none' || entry.reason === undefined || entry.reason === 'blocked') {
      continue;
    }
    inventory.add(
      'missing_reader',
      entry.id,
      candidate({
        priority: 0,
        title: title(entry.publisher, `no reader yet for ${entry.name}`),
        reason: entry.reason,
        from: 'sources',
        action: 'follow_up_package',
        state: entry.state ?? null,
        sourceId: entry.id,
        host: sourceHosts(entry)[0] ?? null,
        url: entry.url,
      }),
    );
  }
  for (const [state, stats] of Object.entries(inputs.coverage?.states ?? {})) {
    for (const adapter of stats.filing_adapters) {
      if (adapter.status !== 'none') continue;
      const row = sourceById.get(adapter.id);
      const id = adapter.id === '' ? `${state.toLowerCase()}-${adapter.scope}` : adapter.id;
      inventory.add(
        'missing_reader',
        id,
        candidate({
          priority: 1,
          title: title(
            row?.publisher ?? state,
            `no reader yet for the ${adapter.scope} filing list`,
          ),
          reason: adapter.reason ?? 'no_filing_adapter',
          from: 'coverage',
          action: 'follow_up_package',
          state: row?.state ?? state,
          sourceId: row?.id ?? null,
          host: row === undefined ? null : (sourceHosts(row)[0] ?? null),
          url: row?.url ?? null,
        }),
      );
    }
    const results = stats.results_export;
    if (results !== null && results.status === 'none') {
      const row = sourceById.get(results.source);
      const id = results.source === '' ? `${state.toLowerCase()}-results` : results.source;
      inventory.add(
        'missing_reader',
        id,
        candidate({
          priority: 1,
          title: title(row?.publisher ?? state, 'no reader yet for the results export'),
          reason: 'no_results_export',
          from: 'coverage',
          action: 'follow_up_package',
          state: row?.state ?? state,
          sourceId: row?.id ?? null,
          host: row === undefined ? null : (sourceHosts(row)[0] ?? null),
          url: row?.url ?? null,
        }),
      );
    }
  }

  // --- source modes (D-1005) ---
  const itemById = new Map(inputs.ownerItems.map((item) => [item.id, item] as const));
  for (const entry of inputs.sources) {
    if (SECONDARY_AGGREGATORS.has(entry.id)) continue;
    const reason = entry.mode_reason;
    const item = entry.owner_item === undefined ? undefined : itemById.get(entry.owner_item);
    const itemId = item?.id ?? entry.owner_item ?? null;
    const save: Blocker['save'] =
      item === undefined
        ? null
        : { folder: item.folder, save_as: item.save_as, also_named: [...item.also_named] };
    const since = entry.mode_checked_on === undefined ? null : dayStart(entry.mode_checked_on);
    const shared = {
      from: 'sources',
      state: entry.state ?? item?.state ?? null,
      sourceId: entry.id,
      itemId,
      since,
      url: item?.url ?? entry.url,
      save,
      consumer: item?.consumer ?? null,
    } as const;
    if (entry.mode === 'browser-local' && entry.owner_item !== undefined) {
      for (const host of sourceHosts(entry)) {
        inventory.add(
          'technical',
          host,
          candidate({
            ...shared,
            priority: -2,
            title: instruction(entry.publisher, collectLocal(itemId)),
            reason: reason ?? 'browser_local',
            action: 'owner_save',
            host,
          }),
        );
      }
    } else if (entry.mode === 'manual' && reason === 'terms_forbid') {
      for (const host of sourceHosts(entry)) {
        const refusalOnRecord =
          decided.get(host)?.decision === 'refuse' ||
          inputs.sources.some(
            (row) =>
              !SECONDARY_AGGREGATORS.has(row.id) &&
              (row.forbidden || TERMS_FORBID.test(row.basis)) &&
              sourceHosts(row).includes(host),
          );
        inventory.add(
          'policy',
          host,
          candidate({
            ...shared,
            priority: 4,
            title: instruction(
              entry.publisher,
              'its terms forbid automated collection; save the page by hand',
            ),
            reason,
            action: refusalOnRecord ? 'permission_email' : 'terms_decision',
            host,
          }),
        );
      }
    } else if (entry.mode === 'manual' && reason === 'login_or_captcha') {
      for (const host of sourceHosts(entry)) {
        inventory.add(
          'technical',
          host,
          candidate({
            ...shared,
            priority: -3,
            title: instruction(
              entry.publisher,
              'the page needs a login or a check; save it by hand',
            ),
            reason,
            action: 'agency_email_or_save',
            host,
          }),
        );
      }
    } else if (entry.mode === 'http' && reason !== undefined) {
      const what = GAP_TITLES[reason];
      if (what === undefined) continue;
      const host = sourceHosts(entry)[0] ?? null;
      const schedule = entry.schedule;
      const scheduled =
        schedule !== undefined && 'cron' in schedule ? nextFire([schedule.cron], inputs.now) : null;
      inventory.add(
        'unreachable',
        entry.id,
        candidate({
          ...shared,
          priority: 2,
          title: title(entry.publisher, what),
          reason,
          action: 'auto_retry',
          host,
          nextRetryAt: scheduled ?? (host === null ? null : technicalRetry(host)),
        }),
      );
    }
  }
  const strictHosts = new Set<string>();
  for (const entry of inputs.sources) {
    if (entry.mode !== 'browser-local' && entry.mode !== 'manual') continue;
    for (const host of sourceHosts(entry)) strictHosts.add(host);
  }
  for (const [rawHost, mode] of Object.entries(inputs.hostModes ?? {})) {
    if (mode.mode !== 'browser-local') continue;
    const host = rawHost.toLowerCase();
    if (strictHosts.has(host)) continue;
    // A row checked after the host took its mode has decided it again (PIPE-host-registry).
    const rows = inputs.sources.filter((entry) => sourceHosts(entry).includes(host));
    const flippedOn = mode.since.slice(0, 10);
    if (rows.some((entry) => (entry.mode_checked_on ?? '') > flippedOn)) continue;
    const itemId = rows.find((entry) => entry.owner_item !== undefined)?.owner_item ?? null;
    inventory.add(
      'technical',
      host,
      candidate({
        priority: -1,
        title: instruction(prefixFor(host), collectLocal(itemId)),
        reason: 'flipped_browser_local',
        from: 'host_registry',
        action: 'follow_up_package',
        state: hostState(host),
        sourceId: rows[0]?.id ?? null,
        host,
        itemId,
        since: mode.since,
        url: hostUrl(host),
      }),
    );
  }

  // --- owner files ---
  const savesByItem = new Map<string, OwnerSavesIndex['saves'][number][]>();
  for (const save of inputs.ownerSaves?.saves ?? []) {
    if (save.item_id === null) continue;
    savesByItem.set(save.item_id, [...(savesByItem.get(save.item_id) ?? []), save]);
  }
  for (const item of inputs.ownerItems) {
    const saves = savesByItem.get(item.id) ?? [];
    const autoStatus: Blocker['auto_status'] = item.closed
      ? 'closed'
      : saves.some((save) => save.seeded !== null)
        ? 'loaded'
        : saves.length > 0
          ? 'received'
          : null;
    inventory.add(
      'owner_file',
      item.id,
      candidate({
        priority: 0,
        title: cut(item.title, TITLE_MAX),
        reason: 'owner_save',
        from: 'owner_saves',
        action: 'owner_save',
        state: item.state,
        itemId: item.id,
        host: hostOf(item.url),
        since: saves.reduce<string | null>((at, save) => minInstant(at, save.saved_at), null),
        count: saves.length,
        url: item.url,
        save: { folder: item.folder, save_as: item.save_as, also_named: [...item.also_named] },
        autoStatus,
        consumer: item.consumer,
      }),
    );
  }

  return inventory.result();
}
