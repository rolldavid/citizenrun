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
import { NATION_KEY, NATION_STATE } from '../stages/national.ts';
import type { AssembledRows } from './assemble.ts';
import {
  PERSONAL_DATA_RULE,
  QUOTE_CUT,
  addCut,
  addCuts,
  withoutPersonalData,
} from './row-repair.ts';
import type { RowCuts } from './row-repair.ts';
import { NO_SUCH_DAY_RULE, withRealValues } from './row-values.ts';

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

/** The keys of the rows left out, by table. */
export type DroppedKeys = ReadonlyMap<StateTable, ReadonlySet<string>>;

/** What stands for a person whose row is left out, so that the seats stay, or accepted fallback rows. */
export type HoldOptions = {
  /** The rows another scope leaves to this one, by key (the nation's, of a person it shares). */
  readonly otherPeople?: ReadonlyMap<string, KeyedRow>;
  /** The people another state has a row of its own of: their seats wait for `settleScopes`. */
  readonly shared?: ReadonlySet<string>;
  /** Optional last accepted full-edition rows used when the pre-merge row is also invalid. */
  readonly acceptedRows?: Partial<AssembledRows> | null;
  /** Today's ISO date (`YYYY-MM-DD`), preventing restoration of expired officeholders. */
  readonly today?: string;
};

export type HoldInvalidStateOptions = HoldOptions;

export type DroppedRowRef = {
  readonly file: StateTable;
  readonly source_key: string;
};

/** How many rows each file has: what is asked of the rows before, which are then not kept. */
export type RowCounts = Readonly<
  Partial<Record<StateTable, { readonly length: number } | undefined>>
>;

/** One scope of an edition, a state or the nation: how much it had, its rows, and what was left out. */
export type HeldScope = {
  readonly state: string;
  readonly before: RowCounts;
  readonly rows: AssembledRows;
  /** The keys of all that is gone. */
  readonly dropped: DroppedKeys;
  /** How many rows of each file were left out themselves; the others went with one. */
  readonly left: ReadonlyMap<string, number>;
  /** The keys of the rows that stay without a value they had, a quote aside: they count as gone ones. */
  readonly cleared?: DroppedKeys;
  /** True when the unit of the state or the nation, or its own district, was left out. */
  readonly ownUnitLeft: boolean;
};

/** The days that say a holder left or a unit is no more. */
const ENDING_DAYS: Partial<Record<StateTable, readonly string[]>> = {
  jurisdictions: ['ended_on'],
  officeholders: ['until', 'term_ended_on'],
};

/** True when `row` states an end that `prior` does not know: `prior` in its place would undo it. */
function reopens(table: StateTable, row: unknown, prior: KeyedRow): boolean {
  const day = (of: unknown, field: string) => (of as Record<string, unknown>)[field] ?? null;
  return (ENDING_DAYS[table] ?? []).some(
    (field) => day(row, field) !== null && day(prior, field) === null,
  );
}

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

/** The files whose rows may go with a row left out. */
const LOSS_TABLES = STATE_TABLE_SCHEMAS.map(([table]) => table);

/** The number of rows of each file, without the rows. */
export function rowCounts(rows: AssembledRows): RowCounts {
  return Object.fromEntries(
    LOSS_TABLES.map((table) => [table, { length: rows[table]?.length ?? 0 }]),
  );
}

/** True for the unit of the state or the nation itself, and for the district that is all of it. */
function isOwnUnit(state: string, table: StateTable, row: unknown): boolean {
  const { kind, source_key: key } = row as { kind?: unknown; source_key?: unknown };
  if (table === 'jurisdictions') {
    const own = state === NATION_STATE ? NATION_KEY : `state:${state}`;
    return kind === 'state' || kind === 'nation' || key === own;
  }
  return (
    table === 'districts' &&
    (key === NATION_KEY || (typeof key === 'string' && key.startsWith('tiger:state:')))
  );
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
 * The values of a unit that an empty one says nothing false of, those that go together in one group.
 * Not among them: `ended_on` (a dissolved unit would be live), `census_active`, and the `timezone`, in
 * whose place another one would be read.
 */
const CLEARABLE = [
  ['population'],
  ['website'],
  ['budget_cents', 'budget_year'],
  ['label_lng', 'label_lat'],
  ['government_employees_fte', 'government_employees_year'],
  ['successor_key'],
  ['county_gov_site'],
] as const;

/** The groups a rule over two values may be about: it names no field. */
const CLEARABLE_TOGETHER = CLEARABLE.filter(
  ([first]) => first === 'successor_key' || first === 'government_employees_fte',
);

/** `row` with the fields of `group` empty and without their proofs. */
function withoutGroup(row: unknown, group: readonly string[]): Record<string, unknown> {
  const from = row as Record<string, unknown>;
  const meta = Object.entries((from['field_meta'] ?? {}) as Record<string, unknown>);
  return {
    ...from,
    ...Object.fromEntries(group.filter((name) => name in from).map((name) => [name, null])),
    field_meta: Object.fromEntries(meta.filter(([name]) => !group.includes(name))),
  };
}

/**
 * The unit without the values its schema refuses, and their names, where that says nothing false; else
 * null.
 */
function withoutWrongValues(
  row: unknown,
): { readonly row: KeyedRow; readonly fields: readonly string[] } | null {
  let next = row;
  const fields: string[] = [];
  for (;;) {
    const parsed = BJurisdictionSchema.safeParse(next);
    if (parsed.success) return { row: parsed.data, fields };
    const { issues } = parsed.error;
    const wrong = new Set(issues.map(({ path }) => (path[0] === 'field_meta' ? path[1] : path[0])));
    const group =
      CLEARABLE.find((names) => names.some((name) => wrong.has(name))) ??
      // The first of them that leaves fewer rules broken: a sound value is not cleared for another.
      CLEARABLE_TOGETHER.find((names) => {
        const without = BJurisdictionSchema.safeParse(withoutGroup(next, names));
        return without.success || without.error.issues.length < issues.length;
      });
    if (group === undefined) return null;
    const without = withoutGroup(next, group);
    // Clearing it did not help: something else is wrong with it.
    if (JSON.stringify(without) === JSON.stringify(next)) return null;
    next = without;
    fields.push(...group);
  }
}

const NO_KEY = '(no key)';

function rowKey(row: unknown): string {
  const key = (row as { source_key?: unknown } | null | undefined)?.source_key;
  return typeof key === 'string' && key !== '' ? key : NO_KEY;
}

/** One row as it may be written, or the rule that refuses it. */
type ReadRow =
  | {
      readonly row: KeyedRow;
      readonly cut: boolean;
      readonly rule: null;
      /** What was taken out of it, a quote aside: a proof without one says the same of the value. */
      readonly cleared: readonly string[];
    }
  | { readonly row: null; readonly rule: string };

function readRow(table: StateTable, schema: z.ZodType, row: unknown, all: RowCuts): ReadRow {
  const cuts: RowCuts = new Map();
  const parsed = schema.safeParse(row);
  if (!parsed.success) return { row: null, rule: schemaRule(parsed.error) };
  const read = parsed.data as KeyedRow;
  const real = withRealValues(table, read, cuts);
  if (real === null) return { row: null, rule: NO_SUCH_DAY_RULE };
  const scanned = withoutPersonalData(table, real, cuts);
  addCuts(all, cuts);
  // What was taken out may leave a row its schema refuses.
  return scanned === null || (scanned !== read && !schema.safeParse(scanned).success)
    ? { row: null, rule: PERSONAL_DATA_RULE }
    : {
        row: scanned,
        cut: scanned !== read,
        rule: null,
        cleared: [...cuts.keys()]
          .map((name) => name.slice(table.length + 1))
          .filter((what) => what !== QUOTE_CUT),
      };
}

/**
 * Validates every row of one state's assembled tables against its bundle schema, puts its days and
 * addresses right, and scans it for personal data as the loader will (`cuts` counts what was taken
 * out, per file).
 * For any invalid row, restores its valid pre-merge row when present, or for a person the row another
 * scope has of the same person (`options`), or for a unit the row without the wrong value, or else its
 * valid non-expired row from the last accepted edition when supplied; otherwise omits that single row
 * and cascades removal of dependent rows in the same state so referential integrity holds. What went
 * with it, here and in another scope, is for `settleScopes`.
 */
export function holdInvalidStateRows(
  state: string,
  current: AssembledRows,
  preMerge: AssembledRows,
  preHeld: readonly HeldRow[] = [],
  { otherPeople, shared, acceptedRows, today }: HoldOptions = {},
): {
  readonly rows: AssembledRows;
  readonly heldRows: HeldRow[];
  /** The rows that stay without a value they had, and why: the key and the rule, never the value. */
  readonly clearedRows: HeldRow[];
  readonly exceededFiles: string[];
  readonly cuts: RowCuts;
  readonly droppedKeys: readonly DroppedRowRef[];
} & Pick<HeldScope, 'dropped' | 'left' | 'ownUnitLeft'> &
  Required<Pick<HeldScope, 'cleared'>> {
  const cuts: RowCuts = new Map();
  const heldRows: HeldRow[] = [...preHeld];
  const heldByFile = new Map<string, number>();
  const totalByFile = new Map<string, number>();
  for (const held of preHeld) {
    heldByFile.set(held.file, (heldByFile.get(held.file) ?? 0) + 1);
  }

  const next: AssembledRows = { ...current };
  const dropped = new Map<StateTable, Set<string>>();
  const droppedKeys: DroppedRowRef[] = [];
  const undated = new Set<unknown>();
  const left = new Map<string, number>();
  let ownUnitLeft = false;
  const cleared = new Map<StateTable, Set<string>>();
  const clearedRows: HeldRow[] = [];
  const noteCleared = (table: StateTable, row: KeyedRow, rules: readonly string[]) => {
    if (rules.length === 0) return;
    const { source_key: key } = row;
    cleared.set(table, (cleared.get(table) ?? new Set<string>()).add(key));
    clearedRows.push({
      file: table,
      state,
      source_key: looksPersonal(key) ? NO_KEY : key,
      rule: rules.join('; '),
    });
  };

  for (const [table, schema] of STATE_TABLE_SCHEMAS) {
    const list = (current[table] ?? []) as readonly KeyedRow[];
    totalByFile.set(table, list.length);
    let priorMap: Map<string, KeyedRow> | null = null;
    let acceptedMap: Map<string, KeyedRow> | null = null;
    // Allocate the replacement array lazily so valid tables never retain a full Zod-cloned copy.
    let kept: KeyedRow[] | null = null;

    for (let i = 0; i < list.length; i += 1) {
      const row = list[i];
      if (row === undefined) continue;
      const read = readRow(table, schema, row, cuts);
      if (read.row !== null && !read.cut) {
        if (kept !== null) kept.push(row);
        continue;
      }
      // The rows before it as they are: no row that is right is ever copied.
      if (kept === null) kept = list.slice(0, i);
      if (read.row !== null) {
        kept.push(read.row);
        noteCleared(table, read.row, read.cleared);
        continue;
      }
      const key = rowKey(row);
      if (priorMap === null) {
        const preList = (preMerge[table] ?? []) as readonly KeyedRow[];
        priorMap = new Map(preList.map((item) => [item.source_key, item]));
      }
      const restored = [priorMap.get(key), table === 'people' ? otherPeople?.get(key) : undefined]
        .filter((prior) => prior !== undefined && !reopens(table, row, prior))
        .map((prior) => readRow(table, schema, prior, cuts))
        .find((prior) => prior.row !== null);
      const without =
        restored === undefined && table === 'jurisdictions' ? withoutWrongValues(row) : null;
      const sound = without === null ? null : readRow(table, schema, without.row, cuts);
      if (without !== null && sound !== null && sound.row !== null) {
        addCut(cuts, table, 'wrong value');
        kept.push(sound.row);
        noteCleared(table, sound.row, [
          `without ${without.fields.join(', ')}: ${read.rule}`,
          ...sound.cleared,
        ]);
        continue;
      }
      if (read.rule === PERSONAL_DATA_RULE) addCut(cuts, table, 'row with personal data');
      if (read.rule === NO_SUCH_DAY_RULE) addCut(cuts, table, 'row whose day does not exist');
      heldRows.push({
        file: table,
        state,
        source_key: looksPersonal(key) ? NO_KEY : key,
        rule: read.rule,
      });
      heldByFile.set(table, (heldByFile.get(table) ?? 0) + 1);
      if (restored !== undefined) {
        kept.push(restored.row);
        noteCleared(table, restored.row, restored.cleared);
        continue;
      }
      if (acceptedRows != null) {
        if (acceptedMap === null) {
          const accList = (acceptedRows[table] ?? []) as readonly KeyedRow[];
          acceptedMap = new Map(accList.map((item) => [item.source_key, item]));
        }
        const accepted = acceptedMap.get(key);
        if (
          accepted !== undefined &&
          !reopens(table, row, accepted) &&
          (table !== 'officeholders' || !isExpiredAcceptedHolder(accepted, today)) &&
          !valueHasPersonalData(accepted)
        ) {
          const acceptedRead = readRow(table, schema, accepted, cuts);
          if (acceptedRead.row !== null) {
            kept.push(acceptedRead.row);
            noteCleared(table, acceptedRead.row, acceptedRead.cleared);
            continue;
          }
        }
      }
      left.set(table, (left.get(table) ?? 0) + 1);
      ownUnitLeft ||= isOwnUnit(state, table, row);
      if (table === 'filing_tracks') undated.add((row as { election_key?: unknown }).election_key);
      let set = dropped.get(table);
      if (set === undefined) {
        set = new Set();
        dropped.set(table, set);
      }
      set.add(key);
      droppedKeys.push({ file: table, source_key: key });
    }

    if (kept !== null) {
      (next as Record<string, unknown>)[table] = kept;
    }
  }

  // An election's deadline is the earliest of its tracks: with one of them gone, a later one would
  // stand for it, so none is known.
  if (undated.size > 0) {
    next.filing_tracks = next.filing_tracks.filter((track) => !undated.has(track.election_key));
  }

  const exceededFiles: string[] = [];
  for (const [file, held] of [...heldByFile.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const total = totalByFile.get(file) ?? 0;
    if (exceedsRowHoldThreshold(held, total)) {
      exceededFiles.push(file);
    }
  }

  // The seats of a person another state has a row of stay until it is known whether that one does.
  const people = dropped.get('people') ?? new Set<string>();
  const waiting = new Set([...people].filter((key) => shared?.has(key) === true));
  const now = new Map<StateTable, ReadonlySet<string>>(dropped);
  now.set('people', new Set([...people].filter((key) => !waiting.has(key))));
  const settled = withoutDependents(next, now);
  return {
    rows: settled.rows,
    dropped: new Map<StateTable, ReadonlySet<string>>([...settled.dropped, ['people', people]]),
    heldRows,
    clearedRows,
    exceededFiles,
    cuts,
    left,
    cleared,
    ownUnitLeft,
    droppedKeys,
  };
}

/** `rows` without what refers to a row left out, and the keys of all that is gone. */
function withoutDependents(
  rows: AssembledRows,
  dropped: DroppedKeys,
): { readonly rows: AssembledRows; readonly dropped: DroppedKeys } {
  const next: AssembledRows = { ...rows };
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
    next.jurisdictions = next.jurisdictions.map((j) => {
      const withoutParent =
        j.parent_key !== null && droppedJurisdictions.has(j.parent_key)
          ? { ...j, parent_key: null }
          : j;
      if (j.successor_key == null || !droppedJurisdictions.has(j.successor_key)) {
        return withoutParent;
      }
      const fieldMeta = Object.entries(j.field_meta).filter(([field]) => field !== 'successor_key');
      return { ...withoutParent, successor_key: null, field_meta: Object.fromEntries(fieldMeta) };
    });
    // A form of no unit is a form of the whole state, so a form of a dropped unit goes with it.
    next.forms = next.forms.filter(
      (f) => f.jurisdiction_key === null || !droppedJurisdictions.has(f.jurisdiction_key),
    );
  }
  if (droppedDistricts.size > 0) {
    next.district_fallbacks = next.district_fallbacks.filter(
      (f) => !droppedDistricts.has(f.district_key) && !droppedDistricts.has(f.via_district_key),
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
  if (droppedCommittees.size > 0) {
    next.legislative_committees = (next.legislative_committees ?? []).map((c) =>
      c.parent_key !== null && droppedCommittees.has(c.parent_key) ? { ...c, parent_key: null } : c,
    );
  }
  if (droppedPeople.size > 0 || droppedCommittees.size > 0) {
    next.committee_memberships = (next.committee_memberships ?? []).filter(
      (m) => !droppedPeople.has(m.person_key) && !droppedCommittees.has(m.committee_key),
    );
  }

  return {
    rows: next,
    dropped: new Map<StateTable, ReadonlySet<string>>([
      ...dropped,
      ['districts', droppedDistricts],
      ['offices', droppedOffices],
      ['elections', droppedElections],
    ]),
  };
}

/** Tables whose dropped keys can cascade to dependent rows in `withoutDependents`. */
const CASCADING_TABLES: ReadonlySet<StateTable> = new Set<StateTable>([
  'jurisdictions',
  'districts',
  'offices',
  'elections',
  'people',
  'legislative_committees',
]);

/**
 * The scopes of an edition (its states and the nation) without what any of them still says about a row
 * another one left out: a holder of a national office whose person was a state's row, say. A key that
 * is still in one of the scopes is not gone.
 */
export function settleDropped(
  scopes: readonly AssembledRows[],
  left: readonly DroppedKeys[],
): AssembledRows[] {
  const gone = new Map<StateTable, Set<string>>();
  const add = (dropped: DroppedKeys) => {
    for (const [table, keys] of dropped) {
      if (!CASCADING_TABLES.has(table) || keys.size === 0) continue;
      let existing = gone.get(table);
      if (existing === undefined) {
        existing = new Set(keys);
        gone.set(table, existing);
      } else {
        for (const key of keys) existing.add(key);
      }
    }
  };
  const count = () => {
    let total = 0;
    for (const keys of gone.values()) total += keys.size;
    return total;
  };
  left.forEach(add);
  if (count() === 0) return [...scopes];
  for (const [table, keys] of gone) {
    for (const rows of scopes) {
      for (const row of (rows[table] ?? []) as readonly KeyedRow[]) keys.delete(row.source_key);
    }
  }
  let settled = [...scopes];
  for (let known = 0; count() > known;) {
    known = count();
    const next = settled.map((rows) => withoutDependents(rows, gone));
    settled = next.map(({ rows }) => rows);
    next.forEach(({ dropped }) => {
      add(dropped);
    });
  }
  return settled;
}

/** How many rows of each file `after` lacks of `before`. */
function lostRows(before: RowCounts, after: RowCounts): Map<keyof RowCounts, number> {
  const lost = new Map<keyof RowCounts, number>();
  for (const table of LOSS_TABLES) {
    const count = (before[table]?.length ?? 0) - (after[table]?.length ?? 0);
    if (count > 0) lost.set(table, count);
  }
  return lost;
}

/** The counts of the rows that went with a row left out: all that is gone but the `left` ones. */
export function goneWith(
  before: RowCounts,
  after: RowCounts,
  left: ReadonlyMap<string, number> = new Map(),
): RowCuts {
  const cuts: RowCuts = new Map();
  for (const [table, count] of lostRows(before, after)) {
    const others = count - (left.get(table) ?? 0);
    if (others > 0) addCut(cuts, table, 'row gone with another', others);
  }
  return cuts;
}

/** The files of which `after` lacks more rows, or values of rows, of the scope than it may lose. */
function filesOverLimit({ before, cleared }: HeldScope, after: AssembledRows): (keyof RowCounts)[] {
  const lost = lostRows(before, after);
  for (const [table, keys] of cleared ?? []) {
    const rows = (after[table] ?? []) as readonly KeyedRow[];
    const count = rows.filter((row) => keys.has(row.source_key)).length;
    if (count > 0) lost.set(table, (lost.get(table) ?? 0) + count);
  }
  return [...lost]
    .filter(([table, count]) => exceedsRowHoldThreshold(count, before[table]?.length ?? 0))
    .map(([table]) => table)
    .sort();
}

/**
 * The scopes of an edition without what refers to a row left out in any of them, and the scopes that
 * lose too much by it: the unit of the state or the nation or its own district, or more rows of a file
 * than the limit, those that went with another and those that lost a value counted too. A failed scope (`failed`, those of before)
 * has its rows as they were, for the ones of its last good edition take their place, and nothing it left
 * out is followed into the others.
 */
export function settleScopes(
  scopes: readonly HeldScope[],
  failed: ReadonlySet<string> = new Set(),
): {
  readonly rows: AssembledRows[];
  readonly failures: readonly { readonly state: string; readonly reason: string }[];
  readonly cuts: RowCuts;
} {
  const out = new Set(failed);
  const failures: { state: string; reason: string }[] = [];
  type Over = { readonly scope: HeldScope; readonly at: number; readonly file: keyof RowCounts };
  const fail = (scope: HeldScope, reasons: readonly string[]) => {
    for (const reason of reasons) failures.push({ state: scope.state, reason });
    if (reasons.length > 0) out.add(scope.state);
  };
  for (const scope of scopes) {
    if (out.has(scope.state)) continue;
    fail(
      scope,
      scope.ownUnitLeft
        ? [`own_unit_left_out:${scope.state}`]
        : filesOverLimit(scope, scope.rows).map(
            (file) => `rows_held_exceeded:${file}:${scope.state}`,
          ),
    );
  }
  const own = scopes.map((scope) => scope.rows);
  for (;;) {
    const standing = scopes.filter((scope) => !out.has(scope.state));
    const settle = (of: readonly HeldScope[]): { rows: AssembledRows[]; over: Over[] } => {
      const rows = settleDropped(
        own,
        of.map((scope) => scope.dropped),
      );
      const over = scopes.flatMap((scope, at) =>
        out.has(scope.state)
          ? []
          : filesOverLimit(scope, rows[at] ?? scope.rows).map((file) => ({
              scope,
              at,
              file,
            })),
      );
      return { rows, over };
    };
    const reasonOf = ({ scope, file }: Over) => `rows_held_exceeded:${file}:${scope.state}`;
    const { rows, over } = settle(standing);
    if (over.length > 0) {
      // Whose row it was that took too many of another scope with it. Each is tried alone, one after
      // the other: only the files are kept, never the rows of an attempt.
      const each = standing.map((scope) => {
        const alone = settle([scope]);
        const took = over.filter(
          ({ at, file }) =>
            (lostRows(own[at] ?? scope.rows, alone.rows[at] ?? scope.rows).get(file) ?? 0) > 0,
        );
        return { scope, alone: alone.over, took };
      });
      // When no one of them did it alone: those that took any of them, and no other scope.
      const together = each.every(({ alone }) => alone.length === 0);
      const blamed = each.map(({ scope, alone, took }) => ({
        scope,
        files: together ? took : alone,
      }));
      const known = out.size;
      for (const { scope, files } of blamed) fail(scope, files.map(reasonOf));
      // Should none be found, the scopes that lost the rows fail themselves, so that this ends.
      if (out.size === known) for (const each of over) fail(each.scope, [reasonOf(each)]);
      continue;
    }
    const cuts: RowCuts = new Map();
    const settled = scopes.map((scope, at) => {
      if (out.has(scope.state)) return scope.rows;
      const after = rows[at] ?? scope.rows;
      addCuts(cuts, goneWith(scope.before, after, scope.left));
      return after;
    });
    return { rows: settled, failures, cuts };
  }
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
      source_key: looksPersonal(key) ? NO_KEY : key,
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
