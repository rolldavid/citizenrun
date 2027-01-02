// Shared-platform roster collection helpers for CivicPlus `/m/directory`, OnBoardGOV boards,
// and PrimeGov / eScribe public meeting portals. Scoped cleanly to a single state's units and
// skipped cleanly when the directory key is already fresh in stored outcomes.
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
  readPlatformRoster,
} from '../../sources/primegov-escribe.ts';
import type { MeetingPlatform } from '../../sources/primegov-escribe.ts';
import { unitHosts } from '../../sources/state-local-rosters/official-site.ts';
import type { UnitRecord } from '../../sources/state-local-rosters/official-site.ts';
import { cleanRows, countsOf } from '../../sources/state-local-rosters/types.ts';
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

export type SharedSystemDirectoryOptions = {
  /** Optional known non-mayor governing-body seat count per unit key (`census:<PID6>`). */
  readonly seatCountByUnit?: ReadonlyMap<string, number>;
};

/**
 * Reads shared-platform directories (CivicPlus, OnBoardGOV, PrimeGov/eScribe) for `state`
 * scoped strictly to units present in `units` and respecting `skip`.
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
  const hosts = unitHosts(units);

  if (!skip.has(CIVICPLUS_DIRECTORY_KEY)) {
    const entries = await loadCivicPlusDirectories().catch(() => []);
    const matched = entries.filter(
      (entry) => entry.state === state && bySourceKey.has(`census:${entry.censusPid6}`),
    );
    const reads: DirectoryRead[] = [];
    for (const entry of matched) {
      const unitKey = `census:${entry.censusPid6}`;
      const unit = bySourceKey.get(unitKey);
      if (unit === undefined) continue;
      if (civicPlusUnitMismatchReason({ host: entry.host, unit: unit.name }) !== null) {
        continue;
      }
      const seatCount = options.seatCountByUnit?.get(unitKey) ?? null;
      try {
        const read = await readCivicPlusDirectory(ctx, {
          host: entry.host,
          unit: toDirectoryUnit(unit),
          ...(seatCount !== null && seatCount > 0 ? { seatCount } : {}),
        });
        if (read.kind === 'deferred') break;
        reads.push(read);
      } catch {
        reads.push({ kind: 'failed', directory: CIVICPLUS_DIRECTORY_KEY });
      }
    }
    const aggregated = aggregateReads(CIVICPLUS_DIRECTORY_KEY, reads);
    if (aggregated !== null) out.push(aggregated);
  }

  if (!skip.has(MUNIBIT_DIRECTORY_KEY)) {
    const sites = await loadMuniBitSites().catch(() => []);
    const matched = sites.filter(
      (entry) => entry.state === state && bySourceKey.has(`census:${entry.censusPid6}`),
    );
    const reads: DirectoryRead[] = [];
    for (const entry of matched) {
      const unit = bySourceKey.get(`census:${entry.censusPid6}`);
      if (unit === undefined) continue;
      try {
        const read = await readMuniBitSite(ctx, {
          boardPageUrl: entry.boardPageUrl,
          unit: {
            state: unit.state,
            kind: entry.kind,
            name: unit.name,
            county: entry.county,
          },
          allowedCategories: entry.allowedCategories,
        });
        if (read.kind === 'deferred') break;
        reads.push(read);
      } catch {
        reads.push({ kind: 'failed', directory: MUNIBIT_DIRECTORY_KEY });
      }
    }
    const aggregated = aggregateReads(MUNIBIT_DIRECTORY_KEY, reads);
    if (aggregated !== null) out.push(aggregated);
  }

  if (!skip.has(ONBOARDGOV_KEY)) {
    const tenants = await loadOnBoardGovTenants().catch(() => []);
    const reads: DirectoryRead[] = [];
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
      try {
        const read = await readOnBoardGovTenant(ctx, {
          host: tenant.host,
          unit: toDirectoryUnit(matchedUnit),
        });
        if (read.kind === 'deferred') break;
        reads.push(read);
      } catch {
        reads.push({ kind: 'failed', directory: ONBOARDGOV_KEY });
      }
    }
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
        try {
          const read = await readPlatformRoster(ctx, {
            platform: client.platform,
            client: client.client,
            unit: toDirectoryUnit(unit),
          });
          if (read.kind === 'deferred') break;
          readsByPlatform[client.platform].push(read);
        } catch {
          readsByPlatform[client.platform].push({ kind: 'failed', directory: client.platform });
        }
      }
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
