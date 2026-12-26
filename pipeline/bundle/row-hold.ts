// Row-level holdback for bundle assembly: an invalid row never kills the whole country's edition.
// Invalid rows fall back to their valid pre-merge row when one exists, else are omitted together
// with their dependent rows in the same state. Exceeding the per-file threshold triggers state
// fallback instead of silently dropping large shares of data.
import {
  BCampaignLinkSchema,
  BCommitteeMembershipSchema,
  BContactPointSchema,
  BDistrictFallbackSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BFilingTrackSchema,
  BFinanceReportDeadlineSchema,
  BFormSchema,
  BJurisdictionSchema,
  BLegislativeCommitteeSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BResultSchema,
  looksPersonal,
} from '@citizenrun/shared';
import type { z } from 'zod';
import type { AssembledRows } from './assemble.ts';

/** Maximum held rows allowed for one file in one state before checking the share limit. */
export const ROW_HOLD_MAX_COUNT = 20;

/** Maximum share of rows held for one file in one state once ROW_HOLD_MAX_COUNT is exceeded. */
export const ROW_HOLD_MAX_RATIO = 0.005;

/** Structured, PII-free record of a row held back or reverted during bundle assembly. */
export type HeldRow = {
  readonly file: string;
  readonly state: string;
  readonly source_key: string;
  readonly rule: string;
};

/** True when a file in one state exceeds both the absolute count and share limits for held rows. */
export function exceedsRowHoldThreshold(held: number, total: number): boolean {
  return held > ROW_HOLD_MAX_COUNT && (total === 0 || held / total > ROW_HOLD_MAX_RATIO);
}

/** Extracts a short, PII-free rule description from a Zod validation failure. */
export function schemaRule(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return 'schema_invalid';
  const path = issue.path.map(String).join('.');
  const code = issue.code;
  const raw = issue.message.replace(/[\r\n\t]+/gu, ' ').trim();
  if (raw === '' || looksPersonal(raw)) {
    return path === '' ? code : `${path}:${code}`;
  }
  const combined = path === '' ? raw : `${path}: ${raw}`;
  return combined.length > 160 ? combined.slice(0, 160) : combined;
}

type KeyedRow = { readonly source_key: string };

export type StateTable =
  | 'jurisdictions'
  | 'districts'
  | 'district_fallbacks'
  | 'district_registrations'
  | 'offices'
  | 'office_powers'
  | 'office_pay_years'
  | 'elections'
  | 'filing_tracks'
  | 'people'
  | 'person_aliases'
  | 'officeholders'
  | 'results'
  | 'forms'
  | 'finance_report_deadlines'
  | 'campaign_links'
  | 'legislative_committees'
  | 'committee_memberships'
  | 'contact_points';

const STATE_TABLE_SCHEMAS: readonly (readonly [StateTable, z.ZodType])[] = [
  ['jurisdictions', BJurisdictionSchema],
  ['districts', BDistrictSchema],
  ['district_fallbacks', BDistrictFallbackSchema],
  ['district_registrations', BDistrictRegistrationSchema],
  ['offices', BOfficeSchema],
  ['office_powers', BOfficePowerSchema],
  ['office_pay_years', BOfficePayYearSchema],
  ['elections', BElectionSchema],
  ['filing_tracks', BFilingTrackSchema],
  ['people', BPersonSchema],
  ['person_aliases', BPersonAliasSchema],
  ['officeholders', BOfficeholderSchema],
  ['results', BResultSchema],
  ['forms', BFormSchema],
  ['finance_report_deadlines', BFinanceReportDeadlineSchema],
  ['campaign_links', BCampaignLinkSchema],
  ['legislative_committees', BLegislativeCommitteeSchema],
  ['committee_memberships', BCommitteeMembershipSchema],
  ['contact_points', BContactPointSchema],
];

function rowKey(row: unknown): string {
  const key = (row as { source_key?: unknown } | null | undefined)?.source_key;
  return typeof key === 'string' && key !== '' && !looksPersonal(key) ? key : '(no key)';
}

/** True when any string value in `value` matches `looksPersonal` (excluding URL fields). */
function valueHasPersonalData(value: unknown, fieldName = ''): boolean {
  if (typeof value === 'string') {
    if (
      fieldName === 'source_url' ||
      fieldName === 'website' ||
      fieldName === 'url' ||
      fieldName === 'value'
    ) {
      return false;
    }
    return looksPersonal(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => valueHasPersonalData(item, fieldName));
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (valueHasPersonalData(nested, key)) return true;
    }
  }
  return false;
}

/** True when an accepted-edition officeholder row has already reached its term end. */
function isExpiredAcceptedHolder(row: unknown, today: string | undefined): boolean {
  if (today === undefined) return false;
  const termEnd = (row as { term_end?: unknown } | null | undefined)?.term_end;
  return typeof termEnd === 'string' && termEnd !== '' && termEnd < today;
}

export type HoldInvalidStateOptions = {
  /** Optional last accepted full-edition rows used when the pre-merge row is also invalid. */
  readonly acceptedRows?: Partial<AssembledRows> | null;
  /** Today's ISO date (`YYYY-MM-DD`), preventing restoration of expired officeholders. */
  readonly today?: string;
};

export type DroppedRowRef = {
  readonly file: StateTable;
  readonly source_key: string;
};

/** Drops the rows that name one of `offices` from `rows`; gives the keys of the elections dropped. */
function dropOfficeRows(rows: AssembledRows, offices: ReadonlySet<string>): Set<string> {
  const elections = new Set<string>();
  if (offices.size === 0) return elections;
  rows.office_powers = rows.office_powers.filter((p) => !offices.has(p.office_key));
  rows.office_pay_years = rows.office_pay_years.filter((p) => !offices.has(p.office_key));
  rows.elections = rows.elections.filter((e) => {
    if (offices.has(e.office_key)) {
      elections.add(e.source_key);
      return false;
    }
    return true;
  });
  rows.officeholders = rows.officeholders.filter((h) => !offices.has(h.office_key));
  rows.results = rows.results.filter((r) => !offices.has(r.office_key));
  if (rows.contact_points !== undefined) {
    rows.contact_points = rows.contact_points.filter(
      (c) => c.owner_kind !== 'office' || !offices.has(c.owner_key),
    );
  }
  return elections;
}

/** Drops the filing tracks of `elections` from `rows`; a result keeps its row without the election. */
function dropElectionRows(rows: AssembledRows, elections: ReadonlySet<string>): void {
  if (elections.size === 0) return;
  rows.filing_tracks = rows.filing_tracks.filter((t) => !elections.has(t.election_key));
  rows.results = rows.results.map((r) =>
    r.election_key !== null && elections.has(r.election_key) ? { ...r, election_key: null } : r,
  );
}

/** The rows without the given offices and every row that depends on them; their people stay. */
export function withoutOffices(rows: AssembledRows, offices: ReadonlySet<string>): AssembledRows {
  const next: AssembledRows = {
    ...rows,
    offices: rows.offices.filter((o) => !offices.has(o.source_key)),
  };
  dropElectionRows(next, dropOfficeRows(next, offices));
  return next;
}

/**
 * Validates every row of one state's assembled tables against its bundle schema.
 * For any invalid row, restores its valid pre-merge row when present, else its valid non-expired
 * row from the last accepted edition when supplied; otherwise omits that single row and cascades
 * removal of dependent rows in the same state so referential integrity holds.
 */
export function holdInvalidStateRows(
  state: string,
  current: AssembledRows,
  preMerge: AssembledRows,
  preHeld: readonly HeldRow[] = [],
  options: HoldInvalidStateOptions = {},
): {
  readonly rows: AssembledRows;
  readonly heldRows: HeldRow[];
  readonly exceededFiles: string[];
  readonly droppedKeys: readonly DroppedRowRef[];
} {
  const heldRows: HeldRow[] = [...preHeld];
  const heldByFile = new Map<string, number>();
  const totalByFile = new Map<string, number>();
  for (const held of preHeld) {
    heldByFile.set(held.file, (heldByFile.get(held.file) ?? 0) + 1);
  }

  const next: AssembledRows = { ...current };
  const dropped = new Map<StateTable, Set<string>>();
  const droppedKeys: DroppedRowRef[] = [];

  for (const [table, schema] of STATE_TABLE_SCHEMAS) {
    const list = (current[table] ?? []) as readonly KeyedRow[];
    totalByFile.set(table, list.length);
    let priorMap: Map<string, KeyedRow> | null = null;
    let acceptedMap: Map<string, KeyedRow> | null = null;
    let changed = false;
    const kept: KeyedRow[] = [];

    for (const row of list) {
      const parsed = schema.safeParse(row);
      if (parsed.success) {
        kept.push(parsed.data as KeyedRow);
        continue;
      }
      changed = true;
      const key = rowKey(row);
      heldRows.push({
        file: table,
        state,
        source_key: key,
        rule: schemaRule(parsed.error),
      });
      heldByFile.set(table, (heldByFile.get(table) ?? 0) + 1);

      if (priorMap === null) {
        const preList = (preMerge[table] ?? []) as readonly KeyedRow[];
        priorMap = new Map(preList.map((item) => [item.source_key, item]));
      }
      const prior = priorMap.get(key);
      if (prior !== undefined) {
        const priorParsed = schema.safeParse(prior);
        if (priorParsed.success) {
          kept.push(priorParsed.data as KeyedRow);
          continue;
        }
      }
      if (options.acceptedRows != null) {
        if (acceptedMap === null) {
          const accList = (options.acceptedRows[table] ?? []) as readonly KeyedRow[];
          acceptedMap = new Map(accList.map((item) => [item.source_key, item]));
        }
        const accepted = acceptedMap.get(key);
        if (
          accepted !== undefined &&
          (table !== 'officeholders' || !isExpiredAcceptedHolder(accepted, options.today)) &&
          !valueHasPersonalData(accepted)
        ) {
          const acceptedParsed = schema.safeParse(accepted);
          if (acceptedParsed.success) {
            kept.push(acceptedParsed.data as KeyedRow);
            continue;
          }
        }
      }
      let set = dropped.get(table);
      if (set === undefined) {
        set = new Set();
        dropped.set(table, set);
      }
      set.add(key);
      droppedKeys.push({ file: table, source_key: key });
    }

    if (changed) {
      (next as Record<string, unknown>)[table] = kept;
    }
  }

  // Cascade omitted parent rows within this state so referential integrity holds.
  const droppedJurisdictions = dropped.get('jurisdictions') ?? new Set<string>();
  const droppedDistricts = new Set<string>(dropped.get('districts') ?? []);
  if (droppedJurisdictions.size > 0) {
    next.districts = next.districts.filter((d) => {
      if (droppedJurisdictions.has(d.jurisdiction_key)) {
        droppedDistricts.add(d.source_key);
        return false;
      }
      return true;
    });
  }
  if (droppedDistricts.size > 0) {
    next.district_fallbacks = next.district_fallbacks.filter(
      (f) => !droppedDistricts.has(f.district_key),
    );
    next.district_registrations = (next.district_registrations ?? []).filter(
      (r) => !droppedDistricts.has(r.district_key),
    );
  }

  const droppedOffices = new Set<string>(dropped.get('offices') ?? []);
  if (droppedJurisdictions.size > 0 || droppedDistricts.size > 0) {
    next.offices = next.offices.filter((o) => {
      if (droppedJurisdictions.has(o.jurisdiction_key) || droppedDistricts.has(o.district_key)) {
        droppedOffices.add(o.source_key);
        return false;
      }
      return true;
    });
  }

  const droppedElections = dropOfficeRows(next, droppedOffices);
  for (const key of dropped.get('elections') ?? []) droppedElections.add(key);
  if (droppedJurisdictions.size > 0 && next.contact_points !== undefined) {
    next.contact_points = next.contact_points.filter((c) => {
      if (c.owner_kind === 'unit') return !droppedJurisdictions.has(c.owner_key);
      if (c.owner_kind === 'body') {
        const sep = c.owner_key.indexOf('|');
        const unitKey = sep === -1 ? '' : c.owner_key.slice(0, sep);
        return !droppedJurisdictions.has(unitKey);
      }
      return true;
    });
  }

  dropElectionRows(next, droppedElections);

  const droppedPeople = dropped.get('people') ?? new Set<string>();
  const droppedCommittees = dropped.get('legislative_committees') ?? new Set<string>();
  if (droppedPeople.size > 0) {
    next.person_aliases = next.person_aliases.filter((a) => !droppedPeople.has(a.person_key));
    next.officeholders = next.officeholders.filter((h) => !droppedPeople.has(h.person_key));
    next.campaign_links = (next.campaign_links ?? []).filter(
      (l) => !droppedPeople.has(l.subject_key),
    );
  }
  if (droppedPeople.size > 0 || droppedCommittees.size > 0) {
    next.committee_memberships = (next.committee_memberships ?? []).filter(
      (m) => !droppedPeople.has(m.person_key) && !droppedCommittees.has(m.committee_key),
    );
  }

  const exceededFiles: string[] = [];
  for (const [file, held] of [...heldByFile.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const total = totalByFile.get(file) ?? 0;
    if (exceedsRowHoldThreshold(held, total)) {
      exceededFiles.push(file);
    }
  }

  return { rows: next, heldRows, exceededFiles, droppedKeys };
}

/**
 * Validates rows of a bundle table before serialization, holding back any schema-invalid row
 * (restoring its last accepted copy when supplied and clean) instead of throwing across the
 * whole edition.
 */
export function filterValidBundleRows<T>(
  file: string,
  rows: readonly T[],
  schema: z.ZodType<T>,
  opts: {
    readonly state?: string;
    readonly accepted?: readonly T[];
  } = {},
): {
  readonly rows: T[];
  readonly heldRows: HeldRow[];
} {
  let acceptedMap: Map<string, T> | null = null;
  const kept: T[] = [];
  const heldRows: HeldRow[] = [];
  const state = opts.state ?? 'US';

  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (parsed.success) {
      kept.push(parsed.data);
      continue;
    }
    const key = rowKey(row);
    heldRows.push({
      file,
      state,
      source_key: key,
      rule: schemaRule(parsed.error),
    });
    if (opts.accepted !== undefined) {
      if (acceptedMap === null) {
        acceptedMap = new Map(opts.accepted.map((item) => [rowKey(item), item]));
      }
      const prior = acceptedMap.get(key);
      if (prior !== undefined && !valueHasPersonalData(prior)) {
        const priorParsed = schema.safeParse(prior);
        if (priorParsed.success) {
          kept.push(priorParsed.data);
        }
      }
    }
  }
  return { rows: kept, heldRows };
}
