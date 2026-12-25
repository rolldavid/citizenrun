// Row-level holdback for bundle assembly: an invalid row never kills the whole country's edition.
// Invalid rows fall back to their valid pre-merge row when one exists, else are omitted together
// with their dependent rows in the same state. Exceeding the per-file threshold triggers state
// fallback instead of silently dropping large shares of data.
import {
  BCampaignLinkSchema,
  BCommitteeMembershipSchema,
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

type StateTable =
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
  | 'committee_memberships';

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
];

function rowKey(row: unknown): string {
  const key = (row as { source_key?: unknown } | null | undefined)?.source_key;
  return typeof key === 'string' && key !== '' && !looksPersonal(key) ? key : '(no key)';
}

/**
 * Validates every row of one state's assembled tables against its bundle schema.
 * For any invalid row, restores its valid pre-merge row when present; otherwise omits that single
 * row and cascades removal of dependent rows in the same state so referential integrity holds.
 */
export function holdInvalidStateRows(
  state: string,
  current: AssembledRows,
  preMerge: AssembledRows,
  preHeld: readonly HeldRow[] = [],
): {
  readonly rows: AssembledRows;
  readonly heldRows: HeldRow[];
  readonly exceededFiles: string[];
} {
  const heldRows: HeldRow[] = [...preHeld];
  const heldByFile = new Map<string, number>();
  const totalByFile = new Map<string, number>();
  for (const held of preHeld) {
    heldByFile.set(held.file, (heldByFile.get(held.file) ?? 0) + 1);
  }

  const next: AssembledRows = { ...current };
  const dropped = new Map<StateTable, Set<string>>();

  for (const [table, schema] of STATE_TABLE_SCHEMAS) {
    const list = (current[table] ?? []) as readonly KeyedRow[];
    totalByFile.set(table, list.length);
    let priorMap: Map<string, KeyedRow> | null = null;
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
      let set = dropped.get(table);
      if (set === undefined) {
        set = new Set();
        dropped.set(table, set);
      }
      set.add(key);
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

  const droppedElections = new Set<string>(dropped.get('elections') ?? []);
  if (droppedOffices.size > 0) {
    next.office_powers = next.office_powers.filter((p) => !droppedOffices.has(p.office_key));
    next.office_pay_years = next.office_pay_years.filter((p) => !droppedOffices.has(p.office_key));
    next.elections = next.elections.filter((e) => {
      if (droppedOffices.has(e.office_key)) {
        droppedElections.add(e.source_key);
        return false;
      }
      return true;
    });
    next.officeholders = next.officeholders.filter((h) => !droppedOffices.has(h.office_key));
    next.results = next.results.filter((r) => !droppedOffices.has(r.office_key));
    if (next.contact_points !== undefined) {
      next.contact_points = next.contact_points.filter(
        (c) => c.owner_kind !== 'office' || !droppedOffices.has(c.owner_key),
      );
    }
  }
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

  if (droppedElections.size > 0) {
    next.filing_tracks = next.filing_tracks.filter((t) => !droppedElections.has(t.election_key));
    next.results = next.results.map((r) =>
      r.election_key !== null && droppedElections.has(r.election_key)
        ? { ...r, election_key: null }
        : r,
    );
  }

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

  return { rows: next, heldRows, exceededFiles };
}
