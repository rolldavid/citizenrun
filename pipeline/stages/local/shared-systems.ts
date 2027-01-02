// Shared-platform roster collection helpers for CivicPlus `/m/directory`, OnBoardGOV boards,
// and PrimeGov / eScribe public meeting portals. Scoped cleanly to a single state's units and
// skipped cleanly when the directory key is already fresh in stored outcomes.
import { DEFAULT_HOST_POOL_MAX_IN_FLIGHT, hostKeyOfUrl, runHostPool } from '../../lib/host-pool.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  BOARDBOOK_KEY,
  DEFAULT_BOARDBOOK_MAX_BOARDS,
  KEYSTONE_AGENDA_KEY,
  readBoardBookStateRosters,
  readKeystonePaSchoolBoards,
} from '../../sources/boardbook.ts';
import {
  CIVICWEB_ESCRIBE_MEETINGS_KEY,
  readCivicWebEscribeMeetings,
} from '../../sources/civicweb-escribe-meetings.ts';
import type { CivicWebEscribeTarget } from '../../sources/civicweb-escribe-meetings.ts';
import {
  ASSOCIATION_RECIPES_KEY,
  loadAssociationRosterRecipes,
  readAssociationRecipeRoster,
} from '../../sources/state-local-rosters/association-recipes.ts';
import {
  TX_TAX_RATE_HEARING_VOTES_KEY,
  readTxTaxRateHearingVotes,
} from '../../sources/state-local-rosters/tx-tax-rate-hearing-votes.ts';
import type { TxTaxRateHearingTarget } from '../../sources/state-local-rosters/tx-tax-rate-hearing-votes.ts';
import {
  CIVICPLUS_DIRECTORY_KEY,
  civicPlusUnitMismatchReason,
  loadCivicPlusDirectories,
  readCivicPlusDirectory,
} from '../../sources/civicplus-directory.ts';
import {
  CIVICCLERK_ROSTERS_KEY,
  DEFAULT_CIVICCLERK_MAX_TENANTS,
  readCivicClerkStateRosters,
} from '../../sources/state-local-rosters/civicclerk-rosters.ts';
import {
  DEFAULT_CIVICWEB_MAX_PORTALS,
  ICOMPASS_CIVICWEB_KEY,
  readCivicWebStateRosters,
} from '../../sources/icompass-civicweb.ts';
import {
  MUNIBIT_DIRECTORY_KEY,
  loadMuniBitSites,
  readMuniBitSite,
} from '../../sources/munibit-directory.ts';
import {
  ONBOARDGOV_KEY,
  loadOnBoardGovTenants,
  readOnBoardGovTenant,
} from '../../sources/onboardgov.ts';
import {
  loadPlatformClients,
  platformClientsOfBody,
  platformHost,
  readPlatformRoster,
} from '../../sources/primegov-escribe.ts';
import type { MeetingPlatform } from '../../sources/primegov-escribe.ts';
import { unitHosts } from '../../sources/state-local-rosters/official-site.ts';
import type { UnitRecord } from '../../sources/state-local-rosters/official-site.ts';
import {
  cleanRows,
  countsOf,
  selectRotatingSlice,
  words,
} from '../../sources/state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectoryUnit,
  DirectoryUnitKind,
} from '../../sources/state-local-rosters/types.ts';
import { loadStateBodies } from './bodies.ts';

function toDirectoryKind(kind: UnitRecord['kind']): DirectoryUnitKind | null {
  switch (kind) {
    case 'county':
    case 'city':
    case 'township':
    case 'school_district':
    case 'special_district':
      return kind;
    case 'coop':
    case 'nation':
    case 'party':
    case 'state':
      return null;
  }
}

function toDirectoryUnit(unit: UnitRecord): DirectoryUnit {
  return {
    state: unit.state,
    kind: toDirectoryKind(unit.kind),
    name: unit.name,
    county: null,
  };
}

function parentHostCandidates(host: string): string[] {
  const clean = host
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '');
  const out = [clean];
  if (clean.startsWith('boards.')) {
    out.push(clean.slice('boards.'.length));
  }
  const parts = clean.split('.');
  if (parts.length > 2) {
    const parent = parts.slice(1).join('.');
    out.push(parent);
    if (parent.endsWith('.org')) {
      out.push(`${parent.slice(0, -4)}.gov`);
    }
  }
  return out;
}

function aggregateReads(directory: string, reads: readonly DirectoryRead[]): DirectoryRead | null {
  if (reads.length === 0) return null;
  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const read of reads) {
    if (read.kind === 'ok') {
      allRows.push(...read.rows);
      documents += read.counts.documents;
      droppedContact += read.counts.droppedContact;
      unreadLines.push(...read.unreadLines);
      refused.push(...read.refused);
      failed.push(...read.failed);
    } else if (read.kind === 'refused') {
      refused.push(read.url);
    } else if (read.kind === 'fetch_error' || read.kind === 'format') {
      failed.push(read.url);
    }
  }

  if (allRows.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: refused[0] ?? '', status: null };
    }
    return null;
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedContact + cleaned.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines,
  };
}

/** Default nightly rotating slice of OnBoardGOV tenants per state. */
export const DEFAULT_ONBOARDGOV_MAX_TENANTS = 20;

export type OnBoardGovMergeRow =
  | Pick<DirectoryRow, 'sourceUrl' | 'unit'>
  | { readonly source_url: string; readonly unit_name: string };

function onBoardGovRowHostKey(row: OnBoardGovMergeRow): string {
  const url = 'sourceUrl' in row ? row.sourceUrl : row.source_url;
  const host = hostKeyOfUrl(url, '');
  if (host !== '') return `host:${host}`;
  const unitName = 'unit' in row ? row.unit.name : row.unit_name;
  return `unit:${words(unitName).toLowerCase()}`;
}

/**
 * Selects a deterministic daily rotating slice of up to `maxTenants` (default 20) OnBoardGOV
 * tenants, advancing each UTC day and wrapping cleanly around `tenants.length`.
 */
export function selectOnBoardGovRotatingSlice<T>(
  tenants: readonly T[],
  maxTenants: number = DEFAULT_ONBOARDGOV_MAX_TENANTS,
  today: string = new Date().toISOString().slice(0, 10),
): readonly T[] {
  return selectRotatingSlice(tenants, maxTenants, today);
}

/**
 * Merges freshly fetched OnBoardGOV slice rows into previously stored rows: replaces only tenants
 * present in `freshRows` (or `replacedHosts`) and preserves all stored rows for unvisited tenants.
 */
export function mergeOnBoardGovRows<T extends OnBoardGovMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedHosts?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedHosts ?? []);
  for (const row of freshRows) {
    replaced.add(onBoardGovRowHostKey(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(onBoardGovRowHostKey(row))) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

export type SharedSystemDirectoryOptions = {
  /** Optional known non-mayor governing-body seat count per unit key (`census:<PID6>`). */
  readonly seatCountByUnit?: ReadonlyMap<string, number>;
  /** Max distinct hosts polled concurrently (default 8). */
  readonly maxInFlight?: number;
  /** Max OnBoardGOV tenants read per run (rotating slice, default 20). */
  readonly maxOnBoardGovTenants?: number;
  /** Max CivicClerk tenants read per run (rotating slice, default 25). */
  readonly maxCivicClerkTenants?: number;
  /** When false, disables daily rotation for OnBoardGOV (tests). Defaults to true. */
  readonly rotateByDay?: boolean;
};

/**
 * Matches OnBoardGOV tenants with current elected seats to `units` (by explicit unitKey or
 * parent host) in deterministic lowercase-host order.
 */
export function matchOnBoardGovTenantsToUnits<
  T extends {
    readonly host: string;
    readonly electedSeatsCurrent: number;
    readonly unitKey?: string | undefined;
  },
>(
  tenants: readonly T[],
  units: readonly UnitRecord[],
): readonly { readonly tenant: T; readonly unit: UnitRecord }[] {
  const bySourceKey = new Map(units.map((u) => [u.source_key, u]));
  const hosts = unitHosts(units);
  const matched: { readonly tenant: T; readonly unit: UnitRecord }[] = [];
  for (const tenant of tenants) {
    if (tenant.electedSeatsCurrent <= 0) continue;
    let matchedUnit: UnitRecord | null =
      tenant.unitKey !== undefined ? (bySourceKey.get(tenant.unitKey) ?? null) : null;
    if (matchedUnit === null) {
      for (const candidate of parentHostCandidates(tenant.host)) {
        const found = hosts.get(candidate) ?? null;
        if (found !== null) {
          matchedUnit = found;
          break;
        }
      }
    }
    if (matchedUnit === null) continue;
    matched.push({ tenant, unit: matchedUnit });
  }
  return matched.sort((a, b) => {
    const ha = a.tenant.host.toLowerCase();
    const hb = b.tenant.host.toLowerCase();
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });
}

/**
 * Reads shared-platform directories (CivicPlus, MuniBit, OnBoardGOV, CivicClerk, BoardBook,
 * Keystone Agenda, association recipes, and PrimeGov/eScribe) for `state` scoped strictly to
 * units present in `units` and respecting `skip`. Runs multi-host platforms through `runHostPool`
 * (`maxInFlight: 8`, serializing per hostname).
 */
export async function readSharedSystemDirectories(
  ctx: RunContext,
  state: string,
  units: readonly UnitRecord[],
  skip: ReadonlySet<string>,
  options: SharedSystemDirectoryOptions = {},
): Promise<DirectoryRead[]> {
  if (units.length === 0) return [];
  const out: DirectoryRead[] = [];
  const bySourceKey = new Map(units.map((u) => [u.source_key, u]));
  const maxInFlight = options.maxInFlight ?? DEFAULT_HOST_POOL_MAX_IN_FLIGHT;

  if (!skip.has(CIVICPLUS_DIRECTORY_KEY)) {
    const entries = await loadCivicPlusDirectories().catch(() => []);
    const tasks = entries.flatMap((entry) => {
      if (entry.state !== state) return [];
      const unitKey = `census:${entry.censusPid6}`;
      const unit = bySourceKey.get(unitKey);
      if (unit === undefined) return [];
      if (civicPlusUnitMismatchReason({ host: entry.host, unit: unit.name }) !== null) {
        return [];
      }
      return [{ entry, unit, seatCount: options.seatCountByUnit?.get(unitKey) ?? null }];
    });
    const rawReads = await runHostPool(tasks, {
      maxInFlight,
      hostOf: ({ entry }) => entry.host.trim().toLowerCase(),
      run: async ({ entry, unit, seatCount }): Promise<DirectoryRead> => {
        try {
          return await readCivicPlusDirectory(ctx, {
            host: entry.host,
            unit: toDirectoryUnit(unit),
            ...(seatCount !== null && seatCount > 0 ? { seatCount } : {}),
          });
        } catch {
          return { kind: 'failed', directory: CIVICPLUS_DIRECTORY_KEY };
        }
      },
    });
    const reads = rawReads.filter((read) => read.kind !== 'deferred');
    const aggregated = aggregateReads(CIVICPLUS_DIRECTORY_KEY, reads);
    if (aggregated !== null) out.push(aggregated);
  }

  if (!skip.has(MUNIBIT_DIRECTORY_KEY)) {
    const sites = await loadMuniBitSites().catch(() => []);
    const tasks = sites.flatMap((entry) => {
      if (entry.state !== state) return [];
      const unit = bySourceKey.get(`census:${entry.censusPid6}`);
      return unit === undefined ? [] : [{ entry, unit }];
    });
    const rawReads = await runHostPool(tasks, {
      maxInFlight,
      hostOf: ({ entry }) => hostKeyOfUrl(entry.boardPageUrl, entry.censusPid6),
      run: async ({ entry, unit }): Promise<DirectoryRead> => {
        try {
          return await readMuniBitSite(ctx, {
            boardPageUrl: entry.boardPageUrl,
            unit: {
              state: unit.state,
              kind: entry.kind,
              name: unit.name,
              county: entry.county,
            },
            allowedCategories: entry.allowedCategories,
          });
        } catch {
          return { kind: 'failed', directory: MUNIBIT_DIRECTORY_KEY };
        }
      },
    });
    const reads = rawReads.filter((read) => read.kind !== 'deferred');
    const aggregated = aggregateReads(MUNIBIT_DIRECTORY_KEY, reads);
    if (aggregated !== null) out.push(aggregated);
  }

  if (!skip.has(ONBOARDGOV_KEY)) {
    const tenants = await loadOnBoardGovTenants().catch(() => []);
    const matched = matchOnBoardGovTenantsToUnits(tenants, units);
    const limit = options.maxOnBoardGovTenants ?? DEFAULT_ONBOARDGOV_MAX_TENANTS;
    const slice =
      options.rotateByDay === false
        ? matched.slice(0, Math.max(0, limit))
        : selectOnBoardGovRotatingSlice(matched, limit, ctx.today);
    const rawReads = await runHostPool(slice, {
      maxInFlight,
      hostOf: ({ tenant }) => tenant.host.trim().toLowerCase(),
      run: async ({ tenant, unit }): Promise<DirectoryRead> => {
        try {
          return await readOnBoardGovTenant(ctx, {
            host: tenant.host,
            unit: toDirectoryUnit(unit),
          });
        } catch {
          return { kind: 'failed', directory: ONBOARDGOV_KEY };
        }
      },
    });
    const reads = rawReads.filter((read) => read.kind !== 'deferred');
    const aggregated = aggregateReads(ONBOARDGOV_KEY, reads);
    if (aggregated !== null) out.push(aggregated);
  }

  if (!skip.has(CIVICCLERK_ROSTERS_KEY)) {
    const civicClerkRead = await readCivicClerkStateRosters(
      ctx,
      state,
      units.map((u) => ({
        source_key: u.source_key,
        state: u.state,
        name: u.name,
        kind: toDirectoryKind(u.kind),
      })),
      {
        maxTenants: options.maxCivicClerkTenants ?? DEFAULT_CIVICCLERK_MAX_TENANTS,
        maxInFlight,
      },
    ).catch(() => null);
    if (civicClerkRead !== null) out.push(civicClerkRead);
  }

  if (!skip.has(ICOMPASS_CIVICWEB_KEY)) {
    const civicWebRead = await readCivicWebStateRosters(
      ctx,
      state,
      units.map((u) => ({
        source_key: u.source_key,
        state: u.state,
        name: u.name,
        kind: toDirectoryKind(u.kind),
        website: u.website,
      })),
      { maxPortals: DEFAULT_CIVICWEB_MAX_PORTALS },
    ).catch(() => null);
    if (civicWebRead !== null) out.push(civicWebRead);
  }

  if (!skip.has(BOARDBOOK_KEY)) {
    const boardBookRead = await readBoardBookStateRosters(
      ctx,
      state,
      units.map((u) => ({
        source_key: u.source_key,
        state: u.state,
        name: u.name,
      })),
      { maxBoards: DEFAULT_BOARDBOOK_MAX_BOARDS },
    ).catch(() => null);
    if (boardBookRead !== null) out.push(boardBookRead);
  }

  if (state === 'PA' && !skip.has(KEYSTONE_AGENDA_KEY)) {
    const keystoneRead = await readKeystonePaSchoolBoards(
      ctx,
      units.map((u) => ({
        source_key: u.source_key,
        state: u.state,
        name: u.name,
      })),
      { maxBoards: DEFAULT_BOARDBOOK_MAX_BOARDS },
    ).catch(() => null);
    if (keystoneRead !== null) out.push(keystoneRead);
  }

  if (!skip.has(ASSOCIATION_RECIPES_KEY)) {
    const catalog = await loadAssociationRosterRecipes().catch(() => null);
    if (catalog !== null) {
      const stateRecipes = catalog.recipes.filter(
        (r) => r.state === state && r.confidence !== 'signal_only',
      );
      const reads: DirectoryRead[] = [];
      for (const recipe of stateRecipes) {
        try {
          const read = await readAssociationRecipeRoster(ctx, recipe.id);
          if (read.kind === 'deferred') break;
          reads.push(read);
        } catch {
          reads.push({ kind: 'failed', directory: ASSOCIATION_RECIPES_KEY });
        }
      }
      const aggregated = aggregateReads(ASSOCIATION_RECIPES_KEY, reads);
      if (aggregated !== null) out.push(aggregated);
    }
  }

  if (!skip.has('primegov') || !skip.has('escribe')) {
    const [bodies, known] = await Promise.all([
      loadStateBodies(ctx, state).catch(() => []),
      loadPlatformClients().catch(() => ({ primegov: [] as string[], escribe: [] as string[] })),
    ]);
    const knownByPlatform: Record<MeetingPlatform, ReadonlySet<string>> = {
      primegov: new Set(known.primegov),
      escribe: new Set(known.escribe),
    };
    const readsByPlatform: Record<MeetingPlatform, DirectoryRead[]> = {
      primegov: [],
      escribe: [],
    };
    const tasks: {
      readonly platform: MeetingPlatform;
      readonly client: string;
      readonly unit: UnitRecord;
    }[] = [];
    const seen = new Set<string>();
    for (const body of bodies) {
      const unit = bySourceKey.get(body.unit_key);
      if (unit === undefined) continue;
      for (const client of platformClientsOfBody(body)) {
        if (skip.has(client.platform)) continue;
        if (!knownByPlatform[client.platform].has(client.client)) continue;
        const dedupeKey = `${client.platform}:${client.client}:${body.unit_key}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        tasks.push({ platform: client.platform, client: client.client, unit });
      }
    }
    const platformResults = await runHostPool(tasks, {
      maxInFlight,
      hostOf: (task) => {
        try {
          return platformHost(task.platform, task.client);
        } catch {
          return `${task.platform}:${task.client}`;
        }
      },
      run: async (task) => {
        try {
          const read = await readPlatformRoster(ctx, {
            platform: task.platform,
            client: task.client,
            unit: toDirectoryUnit(task.unit),
          });
          return { platform: task.platform, read };
        } catch {
          return {
            platform: task.platform,
            read: { kind: 'failed' as const, directory: task.platform },
          };
        }
      },
    });
    for (const { platform, read } of platformResults) {
      if (read.kind === 'deferred') continue;
      readsByPlatform[platform].push(read);
    }
    for (const platform of ['primegov', 'escribe'] as const) {
      const aggregated = aggregateReads(platform, readsByPlatform[platform]);
      if (aggregated !== null) out.push(aggregated);
    }
  }

  return out;
}

export {
  CIVICWEB_ESCRIBE_MEETINGS_KEY,
  ICOMPASS_CIVICWEB_KEY,
  KEYSTONE_AGENDA_KEY,
  TX_TAX_RATE_HEARING_VOTES_KEY,
};

/** Reads CivicWeb, Diligent Community, and eScribe calendars and minutes for matched bodies. */
export async function readCivicWebEscribeStateMeetings(
  ctx: RunContext,
  targets: readonly CivicWebEscribeTarget[],
) {
  if (targets.length === 0) return [];
  return readCivicWebEscribeMeetings(ctx, targets);
}

/** Reads Texas water district proposed tax-rate hearing notice votes by name. */
export async function readTxDistrictTaxRateHearingVotes(
  ctx: RunContext,
  targets: readonly TxTaxRateHearingTarget[],
) {
  if (targets.length === 0) return null;
  return readTxTaxRateHearingVotes(ctx, targets);
}
