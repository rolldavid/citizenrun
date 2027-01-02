// CivicClerk multi-tenant sitting roster reader (`civicclerk-rosters`): extracts distinct voting
// and roll-call members across the 482 PID-mapped CivicClerk tenants in
// `data/civicclerk-tenants.json` using the public OData API
// (`https://<tenant>.api.civicclerk.com/v1/`).
//
// Enforces polite per-host pacing (1 req/2s/host), immediate stop-on-challenge/403/429 per host,
// and zero-PII output through `cleanRows`.
import { DEFAULT_HOST_POOL_MAX_IN_FLIGHT, runHostPool } from '../../lib/host-pool.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  civicclerkHost,
  detectCivicClerkTurnoverEvents,
  detectCivicClerkTurnoverFromMeetings,
  extractCivicClerkSittingRoster,
  loadCivicClerkTenants,
  loadDiscoveredCivicClerkPortals,
} from '../civicclerk.ts';
import type {
  CivicClerkPacerOptions,
  CivicClerkTenant,
  CivicClerkTurnoverEvent,
  CivicClerkUnitKind,
  DiscoveredCivicClerkPortal,
} from '../civicclerk.ts';
import { cleanRows, countsOf, selectRotatingSlice, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['civicclerk-rosters'] as const;

export const CIVICCLERK_ROSTERS_KEY = 'civicclerk-rosters';

/** Default nightly rotating slice of CivicClerk tenants per state. */
export const DEFAULT_CIVICCLERK_MAX_TENANTS = 25;

export const CIVICCLERK_ROSTERS: DirectorySource = {
  key: CIVICCLERK_ROSTERS_KEY,
  state: 'US',
  name: 'CivicClerk Multi-Tenant Sitting Governing Body Rosters',
  publisher: 'Local governments publishing public meeting minutes on CivicClerk',
  url: 'https://stjosephmo.api.civicclerk.com/v1/Events',
  hosts: [],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://stjosephmo.portal.civicclerk.com/',
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Multi-tenant CivicClerk OData API reader covering 482 Census-PID-mapped municipalities, counties, and townships across 46 states from data/civicclerk-tenants.json. Extracts sitting members from recorded minutesItemVotes and roll-call attendance lines with polite pacing (1 req/2s/host), stop-on-challenge/403/429, and zero PII.',
};

/** Reads one CivicClerk tenant's sitting roster into a `DirectoryRead` and watches for turnover signals. */
export async function readCivicClerkTenantRoster(
  ctx: RunContext,
  tenant: CivicClerkTenant,
  options?: CivicClerkPacerOptions & {
    readonly lookbackDays?: number;
    readonly maxMeetings?: number;
    readonly maxTurnoverMeetings?: number;
    readonly watchTurnover?: boolean;
    readonly unitOverride?: DirectoryUnit;
  },
): Promise<DirectoryRead> {
  const url = `https://${tenant.slug}.api.civicclerk.com/v1/Events`;
  try {
    const result = await extractCivicClerkSittingRoster(ctx, tenant, {
      ...options,
      directory: CIVICCLERK_ROSTERS_KEY,
    });
    if (!result.stopped && options?.watchTurnover !== false && result.meetings.length > 0) {
      const turnoverEvents = detectCivicClerkTurnoverFromMeetings({
        tenant,
        meetings: result.meetings.slice(0, options?.maxTurnoverMeetings ?? 5),
      });
      if (turnoverEvents.length > 0) {
        const kinds = [...new Set(turnoverEvents.map((e) => e.kind))].sort();
        ctx.log.info('civicclerk.turnover', {
          tenant: tenant.slug,
          state: tenant.state,
          events: turnoverEvents.length,
          kinds,
        });
      }
    }
    if (result.rows.length === 0) {
      if (result.stopped) {
        return {
          kind: 'refused',
          directory: CIVICCLERK_ROSTERS_KEY,
          url,
          status: result.stopStatus,
        };
      }
      return {
        kind: 'ok',
        directory: CIVICCLERK_ROSTERS_KEY,
        rows: [],
        counts: countsOf([], result.meetingsRead, result.droppedContact, 0),
        refused: [],
        failed: [],
        unreadLines: [],
      };
    }
    return {
      kind: 'ok',
      directory: CIVICCLERK_ROSTERS_KEY,
      rows: result.rows,
      counts: countsOf(result.rows, result.meetingsRead, result.droppedContact, 0),
      refused: result.stopped ? [url] : [],
      failed: [],
      unreadLines: [],
    };
  } catch {
    return {
      kind: 'fetch_error',
      directory: CIVICCLERK_ROSTERS_KEY,
      url,
    };
  }
}

export type CivicClerkStateUnit = {
  readonly source_key: string;
  readonly state: string;
  readonly name: string;
  readonly kind: DirectoryUnit['kind'];
};

function compactUnitSlugTokens(unit: CivicClerkStateUnit): readonly string[] {
  const st = unit.state.toLowerCase();
  const base = unit.name
    .toLowerCase()
    .replace(
      /\b(?:city|town|village|borough|township|charter\s+township|county|parish|municipality|of|the)\b/gu,
      ' ',
    )
    .replace(/[^a-z0-9]+/gu, '');
  if (base.length < 3) return [];
  const tokens = new Set<string>([`${base}${st}`]);
  if (unit.kind === 'county') {
    tokens.add(`${base}co${st}`);
    tokens.add(`${base}county${st}`);
  } else if (unit.kind === 'city') {
    tokens.add(`cityof${base}${st}`);
    tokens.add(`${base}city${st}`);
  } else if (unit.kind === 'township') {
    tokens.add(`${base}twp${st}`);
    tokens.add(`${base}township${st}`);
  }
  return [...tokens];
}

function toCivicClerkUnitKind(kind: DirectoryUnit['kind']): CivicClerkUnitKind {
  if (kind === 'county') return 'county';
  if (kind === 'township') return 'township';
  return 'municipal';
}

function defaultPrimaryBody(unit: CivicClerkStateUnit): string {
  if (unit.kind === 'county') return `${unit.name} Board`;
  if (unit.kind === 'township') return `${unit.name} Board`;
  return `${unit.name} Council`;
}

/**
 * Unambiguously matches net-new discovered CivicClerk slugs in `state` to Census-PID units whose
 * PID is not already covered by `data/civicclerk-tenants.json`. Only 1-to-1 exact normalized
 * `<place><st>` / `<county>co<st>` matches are accepted (zero guessing).
 */
export function matchDiscoveredCivicClerkPortalsToUnits(
  state: string,
  units: readonly CivicClerkStateUnit[],
  discoveredPortals: readonly DiscoveredCivicClerkPortal[],
  alreadyCoveredPids: ReadonlySet<string>,
): readonly { readonly tenant: CivicClerkTenant; readonly unit: CivicClerkStateUnit }[] {
  const byToken = new Map<string, CivicClerkStateUnit[]>();
  for (const unit of units) {
    if (unit.state !== state) continue;
    const pidMatch = /^census:(\d{6})$/u.exec(unit.source_key);
    if (pidMatch?.[1] === undefined || alreadyCoveredPids.has(pidMatch[1])) continue;
    for (const token of compactUnitSlugTokens(unit)) {
      const list = byToken.get(token) ?? [];
      list.push(unit);
      byToken.set(token, list);
    }
  }
  const matched: { readonly tenant: CivicClerkTenant; readonly unit: CivicClerkStateUnit }[] = [];
  const usedPids = new Set<string>(alreadyCoveredPids);
  for (const portal of discoveredPortals) {
    if (portal.state !== state) continue;
    const candidates = byToken.get(portal.slug);
    if (candidates === undefined || candidates.length !== 1) continue;
    const unit = candidates[0];
    if (unit === undefined) continue;
    const pid = unit.source_key.slice('census:'.length);
    if (usedPids.has(pid)) continue;
    usedPids.add(pid);
    matched.push({
      unit,
      tenant: {
        slug: portal.slug,
        jurisdiction: unit.name,
        state: unit.state,
        unitKind: toCivicClerkUnitKind(unit.kind),
        primaryBody: defaultPrimaryBody(unit),
        censusPid6: pid,
      },
    });
  }
  return matched;
}

export type CivicClerkMergeRow =
  | Pick<DirectoryRow, 'sourceUrl' | 'unit'>
  | { readonly source_url: string; readonly unit_name: string };

function civicClerkRowTenantKey(row: CivicClerkMergeRow): string {
  const url = 'sourceUrl' in row ? row.sourceUrl : row.source_url;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host !== '') return `host:${host}`;
  } catch {
    // Fall back to normalized unit name below.
  }
  const unitName = 'unit' in row ? row.unit.name : row.unit_name;
  return `unit:${words(unitName).toLowerCase()}`;
}

/**
 * Selects a deterministic daily rotating slice of up to `maxTenants` (default 25) from `tenants`,
 * advancing by `maxTenants` each UTC day and wrapping cleanly around `tenants.length`.
 */
export function selectCivicClerkRotatingSlice<T>(
  tenants: readonly T[],
  maxTenants: number = DEFAULT_CIVICCLERK_MAX_TENANTS,
  today: string = new Date().toISOString().slice(0, 10),
): readonly T[] {
  return selectRotatingSlice(tenants, maxTenants, today);
}

/**
 * Merges freshly fetched CivicClerk slice rows with previously stored rows: replaces only tenants
 * present in `freshRows` (or explicitly listed in `replacedTenantKeys`) and preserves all stored
 * rows for unvisited tenants so officeholders are never dropped across nightly slices.
 */
export function mergeCivicClerkRows<T extends CivicClerkMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedTenantKeys?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedTenantKeys ?? []);
  for (const row of freshRows) {
    replaced.add(civicClerkRowTenantKey(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(civicClerkRowTenantKey(row))) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

/**
 * Reads sitting rosters for verified CivicClerk tenants in `state` that match a unit in `units`
 * by exact Census PID (`census:<censusPid6>`), plus unambiguous 1-to-1 matches from net-new
 * discovered CivicClerk portals in `data/discovered/exa-vendor-mirrors-and-portals.json`.
 * Runs distinct tenant hosts concurrently via `runHostPool` (`maxInFlight: 8`) across a
 * deterministic daily rotating slice (`maxTenants`, default 25).
 */
export async function readCivicClerkStateRosters(
  ctx: RunContext,
  state: string,
  units: readonly CivicClerkStateUnit[],
  options?: CivicClerkPacerOptions & {
    readonly tenants?: readonly CivicClerkTenant[];
    readonly discoveredPortals?: readonly DiscoveredCivicClerkPortal[];
    readonly lookbackDays?: number;
    readonly maxMeetings?: number;
    readonly maxTenants?: number;
    readonly rotateByDay?: boolean;
    readonly maxInFlight?: number;
    readonly priorRows?: readonly DirectoryRow[];
  },
): Promise<DirectoryRead | null> {
  const byPid = new Map(units.map((u) => [u.source_key, u]));
  const tenants = options?.tenants ?? (await loadCivicClerkTenants());
  const pidMatched = tenants.filter(
    (tenant) => tenant.state === state && byPid.has(`census:${tenant.censusPid6}`),
  );
  const coveredPids = new Set(pidMatched.map((t) => t.censusPid6));
  const discoveredPortals =
    options?.discoveredPortals ??
    (options?.tenants !== undefined ? [] : await loadDiscoveredCivicClerkPortals());
  const extraMatched = matchDiscoveredCivicClerkPortalsToUnits(
    state,
    units,
    discoveredPortals,
    coveredPids,
  );
  const matched: readonly CivicClerkTenant[] = [
    ...pidMatched,
    ...extraMatched.map((m) => m.tenant),
  ].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  if (matched.length === 0) return null;

  const limit = options?.maxTenants ?? DEFAULT_CIVICCLERK_MAX_TENANTS;
  const slice =
    options?.rotateByDay === false
      ? matched.slice(0, Math.max(0, limit))
      : selectCivicClerkRotatingSlice(matched, limit, ctx.today);

  const tasks = slice.flatMap((tenant) => {
    const unit = byPid.get(`census:${tenant.censusPid6}`);
    return unit === undefined ? [] : [{ tenant, unit }];
  });
  if (tasks.length === 0) return null;

  const tenantReads = await runHostPool(tasks, {
    maxInFlight: options?.maxInFlight ?? DEFAULT_HOST_POOL_MAX_IN_FLIGHT,
    hostOf: ({ tenant }) => civicclerkHost(tenant.slug),
    run: ({ tenant, unit }) =>
      readCivicClerkTenantRoster(ctx, tenant, {
        ...options,
        unitOverride: {
          state: unit.state,
          name: unit.name,
          kind: unit.kind,
          county: null,
        },
      }),
  });

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const read of tenantReads) {
    if (read.kind === 'ok') {
      allRows.push(...read.rows);
      documents += read.counts.documents;
      droppedContact += read.counts.droppedContact;
      refused.push(...read.refused);
      failed.push(...read.failed);
    } else if (read.kind === 'refused') {
      refused.push(read.url);
    } else if (read.kind === 'fetch_error' || read.kind === 'format') {
      failed.push(read.url);
    }
  }

  const mergedRows =
    options?.priorRows !== undefined && options.priorRows.length > 0
      ? mergeCivicClerkRows(options.priorRows, allRows)
      : allRows;

  if (mergedRows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory: CIVICCLERK_ROSTERS_KEY,
        url: refused[0] ?? '',
        status: null,
      };
    }
    return null;
  }

  const cleaned = cleanRows(mergedRows);
  return {
    kind: 'ok',
    directory: CIVICCLERK_ROSTERS_KEY,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}

/**
 * Runs the CivicClerk turnover watch (resignations, vacancies, appointments, oaths of office, and
 * cancelled elections) for all verified tenants in `state` matching `units` by exact Census PID.
 */
export async function readCivicClerkStateTurnover(
  ctx: RunContext,
  state: string,
  units: readonly CivicClerkStateUnit[],
  options?: CivicClerkPacerOptions & {
    readonly tenants?: readonly CivicClerkTenant[];
    readonly lookbackDays?: number;
    readonly maxMeetings?: number;
    readonly maxInFlight?: number;
  },
): Promise<readonly CivicClerkTurnoverEvent[]> {
  const byPid = new Map(units.map((u) => [u.source_key, u]));
  const tenants = options?.tenants ?? (await loadCivicClerkTenants());
  const matched = tenants.filter(
    (tenant) => tenant.state === state && byPid.has(`census:${tenant.censusPid6}`),
  );
  const watches = await runHostPool(matched, {
    maxInFlight: options?.maxInFlight ?? DEFAULT_HOST_POOL_MAX_IN_FLIGHT,
    hostOf: (tenant) => civicclerkHost(tenant.slug),
    run: (tenant) => detectCivicClerkTurnoverEvents(ctx, tenant, options).catch(() => null),
  });
  const events: CivicClerkTurnoverEvent[] = [];
  for (const watch of watches) {
    if (watch !== null) {
      events.push(...watch.events);
    }
  }
  return events;
}
