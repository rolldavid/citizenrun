// CivicClerk multi-tenant sitting roster reader (`civicclerk-rosters`): extracts distinct voting
// and roll-call members across the 482 PID-mapped CivicClerk tenants in
// `data/civicclerk-tenants.json` using the public OData API
// (`https://<tenant>.api.civicclerk.com/v1/`).
//
// Enforces polite per-host pacing (1 req/2s/host), immediate stop-on-challenge/403/429 per host,
// and zero-PII output through `cleanRows`.
import type { RunContext } from '../../lib/runner.ts';
import {
  detectCivicClerkTurnoverEvents,
  extractCivicClerkSittingRoster,
  loadCivicClerkTenants,
} from '../civicclerk.ts';
import type {
  CivicClerkPacerOptions,
  CivicClerkTenant,
  CivicClerkTurnoverEvent,
} from '../civicclerk.ts';
import { cleanRows, countsOf } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['civicclerk-rosters'] as const;

export const CIVICCLERK_ROSTERS_KEY = 'civicclerk-rosters';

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
    if (!result.stopped && options?.watchTurnover !== false) {
      const turnover = await detectCivicClerkTurnoverEvents(ctx, tenant, {
        ...options,
        maxMeetings: options?.maxTurnoverMeetings ?? 5,
      }).catch(() => null);
      if (turnover !== null && turnover.events.length > 0) {
        const kinds = [...new Set(turnover.events.map((e) => e.kind))].sort();
        ctx.log.info('civicclerk.turnover', {
          tenant: tenant.slug,
          state: tenant.state,
          events: turnover.events.length,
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

/**
 * Reads sitting rosters for all verified CivicClerk tenants in `state` that match a unit in
 * `units` by exact Census PID (`census:<censusPid6>`).
 */
export async function readCivicClerkStateRosters(
  ctx: RunContext,
  state: string,
  units: readonly CivicClerkStateUnit[],
  options?: CivicClerkPacerOptions & {
    readonly tenants?: readonly CivicClerkTenant[];
    readonly lookbackDays?: number;
    readonly maxMeetings?: number;
  },
): Promise<DirectoryRead | null> {
  const byPid = new Map(units.map((u) => [u.source_key, u]));
  const tenants = options?.tenants ?? (await loadCivicClerkTenants());
  const matched = tenants.filter(
    (tenant) => tenant.state === state && byPid.has(`census:${tenant.censusPid6}`),
  );
  if (matched.length === 0) return null;

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const tenant of matched) {
    const unit = byPid.get(`census:${tenant.censusPid6}`);
    if (unit === undefined) continue;
    const read = await readCivicClerkTenantRoster(ctx, tenant, {
      ...options,
      unitOverride: {
        state: unit.state,
        name: unit.name,
        kind: unit.kind,
        county: null,
      },
    });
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

  if (allRows.length === 0) {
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

  const cleaned = cleanRows(allRows);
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
  },
): Promise<readonly CivicClerkTurnoverEvent[]> {
  const byPid = new Map(units.map((u) => [u.source_key, u]));
  const tenants = options?.tenants ?? (await loadCivicClerkTenants());
  const matched = tenants.filter(
    (tenant) => tenant.state === state && byPid.has(`census:${tenant.censusPid6}`),
  );
  const events: CivicClerkTurnoverEvent[] = [];
  for (const tenant of matched) {
    const watch = await detectCivicClerkTurnoverEvents(ctx, tenant, options).catch(() => null);
    if (watch !== null) {
      events.push(...watch.events);
    }
  }
  return events;
}
