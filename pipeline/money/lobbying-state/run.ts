// PIPE-money-lobbying-state, stage `s07-lobbying-state`, scope `<ST>`: one state's employer-years
// and official records become `state_lobbying_rows`. An employer is named only through a reviewed
// entry of `data/funding/states/<ST>/lobbying.yaml` (R1); an official is linked only through a
// reviewed match whose filed role agrees with an office the person held that year (R3). The rows
// are money-side only (INV-77): nothing here reads a vote, and no record reads these rows. No name
// is logged; an official's filed name never leaves memory.
import { IsoDateSchema } from '@citizenrun/shared';
import { lobbyingLinkOf } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { StageOutputMismatchError, StageOutputMissingError } from '../../lib/runner.ts';
import type {
  RunContext,
  StageId,
  StageModule,
  StageOptions,
  StageResult,
} from '../../lib/runner.ts';
import { NdjsonLineError } from '../../lib/ndjson.ts';
import { readStageRows } from '../inputs.ts';
import { normalisePacName } from '../lobbying.ts';
import { STATE_LOBBYING_ADAPTERS, lobbyingAdapterFor } from './adapters.ts';
import { writeStateEditions } from './editions.ts';
import { loadLobbyingReview } from './review.ts';
import type { LobbyingEmployerEntry, LobbyingOfficialEntry, LobbyingReview } from './review.ts';
import {
  EMPLOYER_SPELLINGS_MAX,
  StateLobbyingRowSchema,
  isLobbyRecordId,
  lobbySourceKey,
  personalFields,
  plainAmountCents,
} from './rows.ts';
import type { StateLobbyingRow } from './rows.ts';
import { LobbyDatasetError } from './types.ts';
import type {
  LobbyCrossCheck,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
  StateLobbyingAdapterEntry,
} from './types.ts';

export const STATE_LOBBYING_STAGE = 's07-lobbying-state';
export const STATE_LOBBYING_ROWS_FILE = 'state_lobbying_rows';
export const STATE_LOBBYING_REPORT_FILE = 'report.json';
export const STATE_LOBBYING_CONFLICTS_FILE = 'report-lobbying-conflicts.json';
/** A failed dataset or an unparsable row keeps the state's last good output. */
export const STATE_LOBBYING_BLOCKING_CHECKS: readonly string[] = ['dataset', 'rows'];
/** Two totals agree when they differ by at most this many cents (D-944). */
export const CROSS_CHECK_TOLERANCE_CENTS = 100;

export type LobbyingRefusal = 'no_adapter' | 'no_reviewed_lobbying_table';

const S02_KNOWN: StageId = 's02-known';
const S09_PEOPLE: StageId = 's09-people';
const LEGISLATIVE_OFFICE_TYPES: ReadonlySet<string> = new Set(['state-house', 'state-senate']);
const LEGISLATIVE_ROLE = /\b(legislator|senator|representative)\b/i;

const byteOrder = (a: string, b: string): number =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

/** The first lobbying year every state's run reads: a fixed floor, not a rolling window (D-1024). */
export const LOBBYING_FIRST_YEAR = 2018;

/** Every calendar year from LOBBYING_FIRST_YEAR to the current one, ascending. */
export function lobbyingYears(today: string): number[] {
  const year = Number(today.slice(0, 4));
  const years: number[] = [];
  for (let y = LOBBYING_FIRST_YEAR; y <= year; y += 1) years.push(y);
  return years;
}

// ---- The people of the state ------------------------------------------------------------------

/** One office a person of the state held, from the stage 2 and stage 9 outputs. */
export type StateOfficeTerm = {
  readonly personKey: string;
  readonly name: string | null;
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly since: string | null;
  readonly until: string | null;
};

export type StatePeople = {
  readonly terms: readonly StateOfficeTerm[];
  /** The stage files that were missing or did not match their `_meta.json`. */
  readonly missing: readonly string[];
};

const PersonRowSchema = z.looseObject({ source_key: z.string().min(1), name: z.string() });
const HolderRowSchema = z.looseObject({
  person_key: z.string().min(1),
  office_key: z.string().min(1),
  since: IsoDateSchema.nullish(),
  until: IsoDateSchema.nullish(),
});
const OfficeRowSchema = z.looseObject({
  source_key: z.string().min(1),
  office_type_id: z.string().min(1),
  jurisdiction_key: z.string().min(1),
});

async function stageRowsOrMissing<T>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  file: string,
  schema: z.ZodType<T>,
  missing: string[],
): Promise<T[]> {
  const rows: T[] = [];
  try {
    for await (const row of readStageRows(ctx, stage, state, file, schema)) {
      rows.push(row);
    }
  } catch (error) {
    if (
      error instanceof StageOutputMissingError ||
      error instanceof StageOutputMismatchError ||
      error instanceof NdjsonLineError
    ) {
      ctx.log.warn('money_lobbying.input_missing', { stage, state, file });
      missing.push(`${stage}/${file}`);
      return [];
    }
    throw error;
  }
  return rows;
}

/** The offices of the state held by each person, with names, from stage 2's and stage 9's outputs. */
export async function loadStatePeople(ctx: RunContext, state: string): Promise<StatePeople> {
  const missing: string[] = [];
  const read = <T>(stage: StageId, file: string, schema: z.ZodType<T>) =>
    stageRowsOrMissing(ctx, stage, state, file, schema, missing);
  const offices = new Map<string, z.infer<typeof OfficeRowSchema>>();
  for (const row of await read(S02_KNOWN, 'offices', OfficeRowSchema)) {
    if (row.jurisdiction_key === `state:${state}`) offices.set(row.source_key, row);
  }
  const names = new Map<string, string>();
  for (const row of [
    ...(await read(S02_KNOWN, 'people', PersonRowSchema)),
    ...(await read(S09_PEOPLE, 'people', PersonRowSchema)),
  ]) {
    names.set(row.source_key, row.name);
  }
  const terms = new Map<string, StateOfficeTerm>();
  for (const row of [
    ...(await read(S02_KNOWN, 'officeholders', HolderRowSchema)),
    ...(await read(S09_PEOPLE, 'officeholders', HolderRowSchema)),
  ]) {
    const office = offices.get(row.office_key);
    if (office === undefined) continue;
    const since = row.since ?? null;
    const key = `${row.person_key}|${row.office_key}|${since ?? ''}`;
    terms.set(key, {
      personKey: row.person_key,
      name: names.get(row.person_key) ?? null,
      officeKey: row.office_key,
      officeTypeId: office.office_type_id,
      since,
      until: row.until ?? null,
    });
  }
  return {
    terms: [...terms.values()].sort(
      (a, b) => byteOrder(a.personKey, b.personKey) || byteOrder(a.officeKey, b.officeKey),
    ),
    missing,
  };
}

/** True when the person held a state legislative office of the state during `year`. */
export function heldLegislativeOffice(
  people: StatePeople,
  personKey: string,
  year: number,
): boolean {
  const first = `${String(year)}-01-01`;
  const last = `${String(year)}-12-31`;
  return people.terms.some(
    (term) =>
      term.personKey === personKey &&
      LEGISLATIVE_OFFICE_TYPES.has(term.officeTypeId) &&
      (term.since === null || term.since <= last) &&
      (term.until === null || term.until >= first),
  );
}

// ---- Matching ---------------------------------------------------------------------------------

/** An official's filed name for the exact match of R3: NFKD, upper case, whitespace collapsed. */
export function officialNameKey(name: string): string {
  return name.normalize('NFKD').toUpperCase().replace(/\s+/g, ' ').trim();
}

function roleTextKey(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * R3's second fact: a role naming a legislator, a senator or a representative agrees with a state
 * legislative office held that year; any other role agrees only when the reviewed entry's
 * `role_text` equals it.
 */
export function roleAgrees(input: {
  readonly roleText: string | null;
  readonly entry: LobbyingOfficialEntry;
  readonly people: StatePeople;
  readonly year: number;
}): boolean {
  const { roleText, entry } = input;
  if (roleText === null) {
    return false;
  }
  if (
    LEGISLATIVE_ROLE.test(roleText) &&
    heldLegislativeOffice(input.people, entry.person_key, input.year)
  ) {
    return true;
  }
  return entry.role_text !== null && roleTextKey(entry.role_text) === roleTextKey(roleText);
}

type EmployerMatch =
  | { readonly kind: 'reviewed'; readonly entry: LobbyingEmployerEntry; readonly spelling: string }
  | { readonly kind: 'not_organisation' | 'unreviewed_employer' };

/** R1: a filed spelling normalised as PIPE-money-lobbying normalises, against the reviewed list. */
export function employerMatcher(review: LobbyingReview): (filed: string) => EmployerMatch {
  const spellings = new Map<string, { entry: LobbyingEmployerEntry; spelling: string }[]>();
  for (const entry of review.employers) {
    for (const spelling of entry.spellings) {
      const key = normalisePacName(spelling);
      if (key !== '') spellings.set(key, [...(spellings.get(key) ?? []), { entry, spelling }]);
    }
  }
  const fold = (s: string): string => s.replace(/\s+/g, ' ').trim().toUpperCase();
  const notOrganisation = new Set(review.not_organisation.map((s) => normalisePacName(s)));
  return (filed) => {
    const key = normalisePacName(filed);
    if (key !== '' && notOrganisation.has(key)) return { kind: 'not_organisation' };
    const listed = key === '' ? [] : (spellings.get(key) ?? []);
    // The reviewed spelling the filed one repeats, else the first of the same normalised key.
    const found = listed.find((s) => fold(s.spelling) === fold(filed)) ?? listed[0];
    return found === undefined
      ? { kind: 'unreviewed_employer' }
      : { kind: 'reviewed', entry: found.entry, spelling: found.spelling };
  };
}

// ---- The rows ---------------------------------------------------------------------------------

export type LobbyConflict = {
  readonly source_key: string;
  readonly total_cents: number;
  readonly cross_check_cents: number;
};

export type BuiltLobbyingRows = {
  readonly rows: StateLobbyingRow[];
  readonly conflicts: LobbyConflict[];
  readonly dropped: ReadonlyMap<string, number>;
};

function sumOrNull(values: readonly (number | null)[]): number | null {
  return values.every((value) => value === null)
    ? null
    : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

/** The run's rows from what the adapter read (pure; steps 2 to 6). */
export function buildStateLobbyingRows(input: {
  readonly state: string;
  readonly review: LobbyingReview;
  readonly people: StatePeople;
  readonly keyDatasets: StateLobbyingAdapter['keyDatasets'];
  readonly employerYears: readonly LobbyEmployerYear[];
  readonly officials: readonly LobbyOfficialRecord[];
  /** Null when the adapter has no second source. */
  readonly crossChecks: readonly LobbyCrossCheck[] | null;
  readonly checkedAt: string;
}): BuiltLobbyingRows {
  const { state, review } = input;
  const dropped = new Map<string, number>();
  const drop = (reason: string): void => {
    dropped.set(reason, (dropped.get(reason) ?? 0) + 1);
  };
  const matchEmployer = employerMatcher(review);
  const rows: StateLobbyingRow[] = [];
  const conflicts: LobbyConflict[] = [];

  // Step 2: employer-years, one row per reviewed entry and year.
  const groups = new Map<
    string,
    {
      entry: LobbyingEmployerEntry;
      year: number;
      parts: LobbyEmployerYear[];
      spellings: Set<string>;
    }
  >();
  for (const part of input.employerYears) {
    const match = matchEmployer(part.employerNameAsFiled);
    if (match.kind !== 'reviewed') {
      drop(match.kind);
      continue;
    }
    const key = `${match.entry.key}|${String(part.year)}`;
    const group = groups.get(key) ?? {
      entry: match.entry,
      year: part.year,
      parts: [],
      spellings: new Set<string>(),
    };
    group.parts.push(part);
    group.spellings.add(match.spelling);
    groups.set(key, group);
  }
  const second = new Map<string, number>();
  for (const check of input.crossChecks ?? []) {
    const key = `${check.employerId}|${String(check.year)}`;
    second.set(key, (second.get(key) ?? 0) + check.totalCents);
  }
  for (const group of groups.values()) {
    const parts = [...group.parts].sort((a, b) => byteOrder(a.employerId, b.employerId));
    const primary = parts[0];
    if (primary === undefined) continue;
    const recordId = `${primary.employerId}-${String(group.year)}`;
    if (!isLobbyRecordId(recordId)) {
      drop('bad_record_id');
      continue;
    }
    const compensation = sumOrNull(parts.map((p) => p.compensationCents));
    const expenses = sumOrNull(parts.map((p) => p.expensesCents));
    const sourceKey = lobbySourceKey({
      state,
      dataset: input.keyDatasets.employerYears,
      recordId,
    });
    // Step 3: the second source's total for the same employer ids and year.
    const ids = [...new Set(parts.map((p) => p.employerId))];
    const figures = ids.map((id) => second.get(`${id}|${String(group.year)}`));
    let crossCheck: StateLobbyingRow['cross_check'] = 'single_source';
    let crossCheckCents: number | null = null;
    if (
      input.crossChecks !== null &&
      (compensation !== null || expenses !== null) &&
      figures.every((figure) => figure !== undefined)
    ) {
      const total = (compensation ?? 0) + (expenses ?? 0);
      crossCheckCents = figures.reduce<number>((sum, figure) => sum + figure, 0);
      crossCheck =
        Math.abs(total - crossCheckCents) <= CROSS_CHECK_TOLERANCE_CENTS ? 'agrees' : 'conflict';
      if (crossCheck === 'conflict') {
        conflicts.push({
          source_key: sourceKey,
          total_cents: total,
          cross_check_cents: crossCheckCents,
        });
      }
    }
    rows.push({
      source_key: sourceKey,
      scope: state,
      kind: 'employer_year',
      year: group.year,
      period_from: null,
      period_to: null,
      employer_display_name: group.entry.display_name,
      employer_names_as_filed: [...group.spellings]
        .sort(byteOrder)
        .slice(0, EMPLOYER_SPELLINGS_MAX),
      entity_key: group.entry.entity,
      person_key: null,
      official_role_text: null,
      compensation_cents: compensation,
      expenses_cents: expenses,
      amount_cents: null,
      amount_text: null,
      benefit_kind: null,
      cross_check: crossCheck,
      cross_check_cents: crossCheckCents,
      source_url: primary.sourceUrl,
      checked_at: input.checkedAt,
    });
  }

  // Step 4: official records, through one reviewed entry and an agreeing role.
  const byName = new Map<string, Set<number>>();
  review.officials.forEach((entry, i) => {
    for (const name of entry.filed_names) {
      const key = officialNameKey(name);
      const set = byName.get(key) ?? new Set<number>();
      set.add(i);
      byName.set(key, set);
    }
  });
  for (const record of input.officials) {
    const employer = matchEmployer(record.employerNameAsFiled);
    if (employer.kind !== 'reviewed') {
      drop(employer.kind);
      continue;
    }
    const matched = [...(byName.get(officialNameKey(record.officialNameAsFiled)) ?? [])];
    const entry = matched.length === 1 ? review.officials[matched[0] ?? -1] : undefined;
    if (entry === undefined) {
      drop('official_unmatched');
      continue;
    }
    if (
      !roleAgrees({ roleText: record.roleText, entry, people: input.people, year: record.year })
    ) {
      drop('official_role_disagrees');
      continue;
    }
    if (!isLobbyRecordId(record.recordId)) {
      drop('bad_record_id');
      continue;
    }
    rows.push({
      source_key: lobbySourceKey({
        state,
        dataset: input.keyDatasets.officialRecords,
        recordId: record.recordId,
      }),
      scope: state,
      kind: record.kind,
      year: record.year,
      period_from: null,
      period_to: null,
      employer_display_name: employer.entry.display_name,
      employer_names_as_filed: [employer.spelling],
      entity_key: employer.entry.entity,
      person_key: entry.person_key,
      official_role_text: record.roleText,
      compensation_cents: null,
      expenses_cents: null,
      // Step 5: a plain dollar figure fills amount_cents; words leave it null.
      amount_cents: plainAmountCents(record.amountText),
      amount_text: record.amountText,
      benefit_kind: record.benefitKind,
      cross_check: 'single_source',
      cross_check_cents: null,
      source_url: record.sourceUrl,
      checked_at: input.checkedAt,
    });
  }

  // One row per key; a row with a personal-looking string is never written.
  const seen = new Set<string>();
  const kept: StateLobbyingRow[] = [];
  for (const row of rows.sort((a, b) => byteOrder(a.source_key, b.source_key))) {
    if (seen.has(row.source_key)) {
      drop('duplicate_record');
      continue;
    }
    seen.add(row.source_key);
    if (personalFields(row).length > 0) {
      drop('looks_personal');
      continue;
    }
    kept.push(row);
  }
  const keptKeys = new Set(kept.map((row) => row.source_key));
  return {
    rows: kept,
    conflicts: conflicts
      .filter((conflict) => keptKeys.has(conflict.source_key))
      .sort((a, b) => byteOrder(a.source_key, b.source_key)),
    dropped,
  };
}

// ---- The report files -------------------------------------------------------------------------

const Count = z.int().min(0);
const DroppedSchema = z.array(z.strictObject({ reason: z.string().min(1).max(80), count: Count }));

export const StateLobbyingReportSchema = z.strictObject({
  version: z.literal(1),
  state: z.string().regex(/^[A-Z]{2}$/),
  adapter: z.string().min(1).max(60),
  years: z.array(z.int()),
  datasets: z.array(z.string().min(1).max(100)),
  requests: Count,
  rows_read: Count,
  rows: z.strictObject({
    employer_year: Count,
    official_employment: Count,
    official_benefit: Count,
  }),
  /** Rows written whose link is on no list of the state's official hosts: stored, never sent. */
  rows_not_sendable: Count,
  dropped: DroppedSchema,
  conflicts: Count,
  people_input: z.enum(['read', 'missing']),
});
export type StateLobbyingReport = z.infer<typeof StateLobbyingReportSchema>;

export const StateLobbyingConflictsSchema = z.strictObject({
  version: z.literal(1),
  state: z.string().regex(/^[A-Z]{2}$/),
  conflicts: z.array(
    z.strictObject({
      source_key: z.string().min(1).max(200),
      total_cents: z.int(),
      cross_check_cents: Count,
    }),
  ),
});
export type StateLobbyingConflicts = z.infer<typeof StateLobbyingConflictsSchema>;

function droppedList(
  ...sources: Iterable<readonly [string, number]>[]
): { reason: string; count: number }[] {
  const all = new Map<string, number>();
  for (const source of sources) {
    for (const [reason, count] of source) all.set(reason, (all.get(reason) ?? 0) + count);
  }
  return [...all]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => byteOrder(a.reason, b.reason));
}

// ---- The run ----------------------------------------------------------------------------------

export type StateLobbyingDeps = {
  readonly adapters: readonly StateLobbyingAdapterEntry[];
  /** The state's reviewed table, or null when the file is missing. */
  readonly review: (state: string) => LobbyingReview | null;
  readonly people: (ctx: RunContext, state: string) => Promise<StatePeople>;
};

export function defaultStateLobbyingDeps(): StateLobbyingDeps {
  return {
    adapters: STATE_LOBBYING_ADAPTERS,
    review: (state) => loadLobbyingReview(state),
    people: loadStatePeople,
  };
}

/** Step 1: the state's adapter and reviewed table, or why the state is refused. */
export function lobbyingPrecondition(
  state: string,
  deps: Pick<StateLobbyingDeps, 'adapters' | 'review'>,
):
  | { readonly entry: StateLobbyingAdapterEntry; readonly review: LobbyingReview }
  | { readonly refused: LobbyingRefusal } {
  const entry = lobbyingAdapterFor(state, deps.adapters);
  if (entry === null) {
    return { refused: 'no_adapter' };
  }
  const review = deps.review(state);
  if (review === null || review.reviewed_on === null) {
    return { refused: 'no_reviewed_lobbying_table' };
  }
  return { entry, review };
}

/** Every state with a registered adapter and a reviewed table, ascending. */
export function lobbyingStates(deps: Pick<StateLobbyingDeps, 'adapters' | 'review'>): string[] {
  return deps.adapters
    .map((entry) => entry.state)
    .filter((state) => !('refused' in lobbyingPrecondition(state, deps)))
    .sort(byteOrder);
}

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

export type StateLobbyingRunResult = StageResult & {
  /** The editions read, by dataset id, for a run that wrote its output; absent otherwise. */
  readonly editions?: Readonly<Record<string, string>>;
};

/**
 * One state's run (steps 1 to 7). A refused state makes no request, writes nothing and is
 * skipped; a failed dataset writes nothing and fails the blocking `dataset:<id>` check, so the
 * runner keeps the state's last good output. The rows, `report.json` and the conflicts file are
 * written through the runner's writer, which writes `_meta.json` last.
 */
export async function runStateLobbying(
  ctx: RunContext,
  state: string,
  opts: Pick<StageOptions, 'out'>,
  deps: StateLobbyingDeps = defaultStateLobbyingDeps(),
): Promise<StateLobbyingRunResult> {
  const pre = lobbyingPrecondition(state, deps);
  if ('refused' in pre) {
    ctx.log.info('money_lobbying.refused', { state, reason: pre.refused });
    return { skipped: true, files: [], checks: [], datasets: {} };
  }
  const adapter = pre.entry.create();
  const years = lobbyingYears(ctx.today);
  let employerYears: LobbyEmployerYear[];
  let crossChecks: LobbyCrossCheck[] | null;
  let officials: LobbyOfficialRecord[];
  try {
    employerYears = await collect(adapter.employerYears(ctx, years));
    crossChecks =
      adapter.crossCheck === undefined ? null : await collect(adapter.crossCheck(ctx, years));
    officials = await collect(adapter.officialRecords(ctx, years));
  } catch (error) {
    if (!(error instanceof LobbyDatasetError)) throw error;
    ctx.log.warn('money_lobbying.dataset_failed', {
      state,
      dataset: error.dataset,
      reason: error.reason,
    });
    return {
      files: [],
      checks: [{ name: `dataset:${error.dataset}`, passed: false, detail: error.reason }],
      datasets: adapter.report().datasets,
    };
  }
  const people = await deps.people(ctx, state);
  const built = buildStateLobbyingRows({
    state,
    review: pre.review,
    people,
    keyDatasets: adapter.keyDatasets,
    employerYears,
    officials,
    crossChecks,
    checkedAt: ctx.now.toISOString(),
  });
  const failed = built.rows.find((row) => !StateLobbyingRowSchema.safeParse(row).success);
  if (failed !== undefined) {
    return {
      files: [],
      checks: [{ name: 'rows', passed: false, detail: `row ${failed.source_key} does not parse` }],
      datasets: adapter.report().datasets,
    };
  }
  const report = adapter.report();
  const written = [await opts.out.writeRows(STATE_LOBBYING_ROWS_FILE, built.rows)];
  if (opts.out.writeJson === undefined) {
    throw new TypeError('the stage writer cannot write JSON files');
  }
  const count = (kind: StateLobbyingRow['kind']): number =>
    built.rows.filter((row) => row.kind === kind).length;
  written.push(
    await opts.out.writeJson<StateLobbyingReport>(
      STATE_LOBBYING_REPORT_FILE,
      {
        version: 1,
        state,
        adapter: adapter.id,
        years,
        datasets: [...adapter.datasets],
        requests: report.requests,
        rows_read: report.rowsRead,
        rows: {
          employer_year: count('employer_year'),
          official_employment: count('official_employment'),
          official_benefit: count('official_benefit'),
        },
        rows_not_sendable: built.rows.filter(
          (row) => lobbyingLinkOf(state, row.source_url) === null,
        ).length,
        dropped: droppedList(
          report.rowsDropped.map((d) => [d.reason, d.count] as const),
          built.dropped,
        ),
        conflicts: built.conflicts.length,
        people_input: people.missing.length === 0 ? 'read' : 'missing',
      },
      StateLobbyingReportSchema,
    ),
    await opts.out.writeJson<StateLobbyingConflicts>(
      STATE_LOBBYING_CONFLICTS_FILE,
      { version: 1, state, conflicts: built.conflicts },
      StateLobbyingConflictsSchema,
    ),
  );
  const editions: Record<string, string> = {};
  for (const [dataset, entry] of Object.entries(report.datasets)) {
    editions[dataset] = entry.edition;
  }
  return {
    files: written,
    checks: [
      ...adapter.datasets.map((dataset) => ({
        name: `dataset:${dataset}`,
        passed: true,
        detail: report.datasets[dataset]?.edition ?? 'not read',
      })),
      { name: 'rows', passed: true, detail: `${String(built.rows.length)} rows` },
      {
        name: 'people_input',
        passed: people.missing.length === 0,
        detail: people.missing.length === 0 ? 'read' : `missing ${people.missing.join(', ')}`,
      },
    ],
    datasets: report.datasets,
    editions,
  };
}

/**
 * The stage's parts for the runner (`s07-lobbying-state`; the command adds the id): the run, the
 * states of `--state all`, the blocking checks, and, once `_meta.json` is written, the editions
 * the run read (step 5), so they are never newer than the output they describe.
 */
export function makeStateLobbyingStage(
  deps: StateLobbyingDeps = defaultStateLobbyingDeps(),
): Omit<StageModule, 'id' | 'milestone'> {
  const pending = new Map<string, Readonly<Record<string, string>>>();
  return {
    blockingChecks: STATE_LOBBYING_BLOCKING_CHECKS,
    states: () => Promise.resolve(lobbyingStates(deps)),
    async run(ctx, state, opts) {
      const result = await runStateLobbying(ctx, state, opts, deps);
      if (result.editions !== undefined) pending.set(`${ctx.runId}|${state}`, result.editions);
      return result;
    },
    async afterCommit(ctx, state) {
      const key = `${ctx.runId}|${state}`;
      const editions = pending.get(key);
      pending.delete(key);
      if (editions !== undefined) await writeStateEditions(ctx, state, editions);
    },
  };
}
