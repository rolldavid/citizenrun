import { LOADER_SCHEMA_REVISION, civicId } from '@citizenrun/shared';
import {
  MONEY_FILES_R6,
  MONEY_FILE_FIRST_REVISION,
  MONEY_KIND_FILES,
  MONEY_KIND_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type { CivicTable } from '@citizenrun/shared';
import type { KindManifest, MoneyKindFileName } from '@citizenrun/shared/kinds';
import {
  comparisonKey,
  entityLinkKey,
  filerKey,
  financeLinkKey,
  issueMoneyListKey,
  moneyRowKey,
  moneyScopeKey,
  parseEntityKey,
  parseGroupKey,
  parseLabelChangeKey,
  parseTopicLinkKey,
  personCycleKey,
  topicLinkKey,
} from '@citizenrun/shared/funding';
import type { EntityLinkType, MoneyRowKeyParts } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { BundleChecksumError } from './errors.ts';
import type { KindBundleReader } from './reader.ts';

// Steps 1 and 2 of PIPE-money-loader: the manifest checks, then every listed file staged into
// staging.money_records_rows. A failing line is recorded by file and line only: never its content,
// its key or the parser's message, because a `filing:` key holds a candidate's name as filed.

export const MONEY_STAGE_BATCH_ROWS = 1000; // PIPE-money-loader step 2
export const MONEY_FAILURES_KEPT = 20; // PIPE-money-loader-gates: at most 20 references
/** The schema revision whose money bundles may list entity_topic_links and issue_money_lists (D-958). */
export const MONEY_TOPICS_REVISION = 14;

/** The money files a manifest of `revision` may list, in load order. */
export function moneyFilesAt(revision: number): readonly MoneyKindFileName[] {
  if (revision < MONEY_TOPICS_REVISION) {
    return MONEY_FILES_R6;
  }
  return MONEY_KIND_FILES.filter((file) => (MONEY_FILE_FIRST_REVISION[file] ?? 0) <= revision);
}

/** A staged line a gate or a check names: `<file>:<line>`. */
export type GateFailure = { readonly file: MoneyKindFileName; readonly line: number };

/** The target types a money bundle's resolutions may name (B-override_resolutions). */
export const MONEY_TARGET_TYPES: readonly string[] = [
  'money_row',
  'topic_line',
  'funding_none',
  'entity_topic_link',
  'entity_link',
  'entity_platform',
  'finance_link',
];

/** The files whose rows take `civicId(<file>, source_key)` (F1); the others have no uuid. */
const CIVIC_FILES: Readonly<Partial<Record<MoneyKindFileName, CivicTable>>> = {
  entity_groups: 'entity_groups',
  donor_entities: 'donor_entities',
  entity_links: 'entity_links',
  money_scopes: 'money_scopes',
  money_filers: 'money_filers',
  finance_filer_links: 'finance_filer_links',
  money_receipts: 'money_receipts',
  money_person_cycles: 'money_person_cycles',
  money_comparisons: 'money_comparisons',
  entity_topic_links: 'entity_topic_links',
  issue_money_lists: 'issue_money_lists',
  state_lobbying_rows: 'state_lobbying_rows',
  money_category_breakdowns: 'money_category_breakdowns',
  money_win_benchmarks: 'money_win_benchmarks',
  money_spending_lines: 'money_spending_lines',
  money_spending_payees: 'money_spending_payees',
  money_reports: 'money_reports',
  money_seat_cycles: 'money_seat_cycles',
  label_changes: 'label_changes',
};

const CONTRIBUTION_CHANNELS = [
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
];
const SPENDING_CHANNELS = [
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
];

/** A manifest-level rejection: the gate and its detail. */
export type ManifestRejection = { readonly gate: string; readonly detail: string };

/**
 * The manifest checks of step 1 after the schema parse, in their order: kind, revision, the
 * money shape (no bodies, no rule version, every file a money file of the manifest's revision
 * with no part, once), the pipeline's own checks. Null when every check passes.
 */
export function checkMoneyManifest(manifest: KindManifest): ManifestRejection | null {
  if (manifest.kind !== 'money') {
    return { gate: 'schema_valid', detail: 'manifest kind' };
  }
  if (manifest.schema_revision > LOADER_SCHEMA_REVISION) {
    return {
      gate: 'schema_compatible',
      detail: `schema_revision ${String(manifest.schema_revision)} is above ${String(LOADER_SCHEMA_REVISION)}`,
    };
  }
  if (manifest.bodies.length > 0) {
    return { gate: 'schema_valid', detail: 'manifest bodies' };
  }
  if (manifest.rule_version !== null) {
    return { gate: 'schema_valid', detail: 'manifest rule_version' };
  }
  const allowed: readonly string[] = moneyFilesAt(manifest.schema_revision);
  const seen = new Set<string>();
  for (const file of manifest.files) {
    const known = allowed.includes(file.name);
    if (!known || file.part !== '' || seen.has(file.name)) {
      return { gate: 'schema_valid', detail: file.name };
    }
    seen.add(file.name);
  }
  const failed = manifest.checks.filter((check) => !check.passed).map((check) => check.name);
  if (failed.length > 0) {
    return { gate: 'pipeline_checks', detail: failed.join(', ').slice(0, 2000) };
  }
  return null;
}

export type MoneyStageReport = {
  /** Rows staged per file. */
  rows: Partial<Record<MoneyKindFileName, number>>;
  /** The files whose bytes or SHA-256 differ from the manifest. */
  checksumFailures: MoneyKindFileName[];
  /** The first MONEY_FAILURES_KEPT failing lines. */
  schemaFailures: GateFailure[];
  /** Every failing line. */
  schemaFailureTotal: number;
};

type Row = Record<string, unknown>;
type StagedRow = { line: number; id: string | null; sourceKey: string; data: string };

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN);
const strOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The money row key parts of a receipt, by its channel. */
function receiptKeyParts(row: Row): MoneyRowKeyParts {
  const channel = str(row.channel);
  if (CONTRIBUTION_CHANNELS.includes(channel)) {
    return {
      form: 'federal_contribution',
      cycle: num(row.cycle),
      recipientCommitteeId: str(row.recipient_committee_id),
      committeeId: str(row.committee_id),
      channel: channel as Extract<MoneyRowKeyParts, { form: 'federal_contribution' }>['channel'],
      jfcCommitteeId: strOrNull(row.via_committee_id),
    };
  }
  if (SPENDING_CHANNELS.includes(channel)) {
    return {
      form: 'federal_spending',
      cycle: num(row.cycle),
      candidateId: str(row.candidate_id),
      committeeId: str(row.committee_id),
      channel: channel as Extract<MoneyRowKeyParts, { form: 'federal_spending' }>['channel'],
      election: str(row.election) as Extract<
        MoneyRowKeyParts,
        { form: 'federal_spending' }
      >['election'],
    };
  }
  return {
    form: 'state',
    state: str(row.scope),
    cycle: num(row.cycle),
    stateFilerId: str(row.state_filer_id),
    entityKey: str(row.entity_key),
    channel: channel as 'state_direct' | 'state_ie',
    position: strOrNull(row.position) as 'support' | 'oppose' | null,
  };
}

/** The filer id of a finance link: the committee id, the candidate id, or `<scope>:<state filer id>`. */
function linkFilerId(row: Row): string {
  switch (str(row.filer_kind)) {
    case 'fec_committee':
      return str(row.fec_committee_id);
    case 'fec_candidate':
      return str(row.fec_candidate_id);
    default:
      return `${str(row.scope)}:${str(row.state_filer_id)}`;
  }
}

/** True when the row's source_key is the key L-money-keys builds from its fields; a builder that throws is a mismatch. */
export function moneyRowKeyMatches(file: MoneyKindFileName, row: Row): boolean {
  const key = str(row.source_key);
  try {
    switch (file) {
      case 'entity_groups':
        return parseGroupKey(key) !== null;
      case 'donor_entities':
        return parseEntityKey(key) !== null;
      case 'entity_links': {
        const to = strOrNull(row.to_entity_key) ?? `fec:${str(row.to_committee_id)}`;
        return (
          key ===
          entityLinkKey({
            fromEntityKey: str(row.from_entity_key),
            linkType: str(row.link_type) as EntityLinkType,
            toKey: to,
            cycle: typeof row.cycle === 'number' ? row.cycle : null,
          })
        );
      }
      case 'money_scopes':
        return key === moneyScopeKey(str(row.scope));
      case 'money_filers':
        return key === filerKey(str(row.entity_key), num(row.cycle));
      case 'finance_filer_links':
        return (
          key ===
          financeLinkKey({
            personKey: str(row.person_key),
            filerId: linkFilerId(row),
            cycle: num(row.cycle),
          })
        );
      case 'money_receipts':
        return key === moneyRowKey(receiptKeyParts(row));
      case 'money_person_cycles':
        return (
          key ===
          personCycleKey({
            personKey: str(row.person_key),
            scope: str(row.scope),
            cycle: num(row.cycle),
          })
        );
      case 'money_comparisons':
        return (
          key ===
          comparisonKey({
            entityKey: str(row.entity_key),
            cycle: num(row.cycle),
            channel: str(row.channel),
            campaignGroup: str(row.campaign_group),
          })
        );
      case 'entity_topic_links':
        return key === topicLinkKey({ entityKey: str(row.entity_key), issueId: str(row.issue_id) });
      case 'issue_money_lists':
        return key === issueMoneyListKey(str(row.issue_id));
      case 'label_changes': {
        const parsed = parseLabelChangeKey(key);
        return (
          parsed !== null &&
          parsed.subjectType === row.subject_type &&
          parsed.subjectKey === row.subject_key &&
          parsed.changedOn === row.changed_on &&
          (row.subject_type !== 'entity_topic_link' ||
            parseTopicLinkKey(parsed.subjectKey) !== null)
        );
      }
      case 'donor_entity_names':
      case 'money_filings':
      case 'state_lobbying_rows':
      case 'donor_categories':
      case 'override_resolutions':
      case 'record_report_resolutions':
        // Their row schemas already tie source_key to the row's own fields; a donor category is
        // keyed by its code.
        return true;
      case 'money_category_breakdowns':
        // money_gate_16 names a key that is not categoryBreakdownKey of the row's fields.
        return true;
      case 'money_win_benchmarks':
        // The row schema ties source_key to winBenchmarkKey of the row's fields (D-943).
        return true;
      case 'money_spending_lines':
      case 'money_spending_payees':
        // The row schemas tie source_key to spendingLineKey, and a payee's key to its line's.
        return true;
      case 'money_reports':
      case 'money_seat_cycles':
        // The row schemas tie source_key to moneyReportKey and seatCycleKey of the row's fields.
        return true;
    }
  } catch {
    return false;
  }
}

/** The kind check: an override resolution of a money bundle names a money target type, and a label change of it is never a measure label. */
function kindMatches(file: MoneyKindFileName, row: Row): boolean {
  if (file === 'override_resolutions') {
    return MONEY_TARGET_TYPES.includes(str(row.target_type));
  }
  return file !== 'label_changes' || row.subject_type !== 'measure_label';
}

/** The staging key of a parsed row: its source_key, or a donor category's code (T-donor_categories). */
function stagingKey(file: MoneyKindFileName, row: Row): unknown {
  return file === 'donor_categories' ? row.code : row.source_key;
}

/** The parsed row of one line, or null when the line is not JSON, fails its strict schema or its key. */
function parseMoneyLine(file: MoneyKindFileName, text: string): Row | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = MONEY_KIND_ROW_SCHEMAS[file].safeParse(value);
  if (!parsed.success || !isRow(parsed.data) || typeof stagingKey(file, parsed.data) !== 'string') {
    return null;
  }
  const row = parsed.data;
  return moneyRowKeyMatches(file, row) && kindMatches(file, row) ? row : null;
}

/** Deletes the staged rows of every other money bundle and this bundle's own leftovers; never staging.bundle_rows. */
export async function clearMoneyStaging(db: Db, bundleId: string): Promise<void> {
  await db.execute(
    sql`delete from staging.money_records_rows where kind = 'money' and bundle_id <> ${bundleId}::uuid`,
  );
  await deleteBundleStaging(db, bundleId);
}

/** Deletes this bundle's staged rows. */
export async function deleteBundleStaging(db: Db, bundleId: string): Promise<void> {
  // index: money_records_rows pkey (bundle_id prefix)
  await db.execute(sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`);
}

async function insertRows(
  db: Db,
  bundleId: string,
  file: MoneyKindFileName,
  rows: readonly StagedRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.execute(
    sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
        select ${bundleId}::uuid, 'money', ${file}, '', l.line, l.id, l.source_key, l.data
        from unnest(${sql.param(rows.map((row) => row.line))}::int[],
                    ${sql.param(rows.map((row) => row.id))}::uuid[],
                    ${sql.param(rows.map((row) => row.sourceKey))}::text[],
                    ${sql.param(rows.map((row) => row.data))}::jsonb[])
          as l(line, id, source_key, data)`,
  );
}

function recordFailure(report: MoneyStageReport, file: MoneyKindFileName, line: number): void {
  report.schemaFailureTotal += 1;
  if (report.schemaFailures.length < MONEY_FAILURES_KEPT) {
    report.schemaFailures.push({ file, line });
  }
}

/**
 * Stages one file. A failing line is recorded and the file keeps streaming, so its checksum is
 * still verified; a second row with a key already staged in the file is a failure too, except in
 * money_receipts and money_category_breakdowns, where money_gate_05's duplicate rule and
 * money_gate_16 name it.
 */
async function stageMoneyFile(
  db: Db,
  reader: KindBundleReader,
  bundleId: string,
  file: MoneyKindFileName,
  entry: { path: string; sha256: string; bytes: number },
  report: MoneyStageReport,
): Promise<void> {
  const table = CIVIC_FILES[file] ?? null;
  const keys =
    file === 'money_receipts' || file === 'money_category_breakdowns' ? null : new Set<string>();
  let batch: StagedRow[] = [];
  let line = 0;
  let staged = 0;
  try {
    for await (const text of reader.lines(entry.path, entry)) {
      line += 1;
      const row = parseMoneyLine(file, text);
      if (row === null) {
        recordFailure(report, file, line);
        continue;
      }
      const sourceKey = str(stagingKey(file, row));
      if (keys !== null) {
        if (keys.has(sourceKey)) {
          recordFailure(report, file, line);
          continue;
        }
        keys.add(sourceKey);
      }
      batch.push({
        line,
        id: table === null ? null : civicId(table, sourceKey),
        sourceKey,
        data: JSON.stringify(row),
      });
      staged += 1;
      if (batch.length >= MONEY_STAGE_BATCH_ROWS) {
        await insertRows(db, bundleId, file, batch);
        batch = [];
      }
    }
    await insertRows(db, bundleId, file, batch);
  } catch (error) {
    if (!(error instanceof BundleChecksumError)) {
      throw error;
    }
    report.checksumFailures.push(file);
  }
  report.rows[file] = staged;
}

/** Stages every money file the manifest lists, in MONEY_KIND_FILES order; a file it does not list leaves its table untouched. */
export async function stageMoneyFiles(
  db: Db,
  reader: KindBundleReader,
  manifest: KindManifest,
  bundleId: string,
): Promise<MoneyStageReport> {
  await clearMoneyStaging(db, bundleId);
  const report: MoneyStageReport = {
    rows: {},
    checksumFailures: [],
    schemaFailures: [],
    schemaFailureTotal: 0,
  };
  for (const file of MONEY_KIND_FILES) {
    const entry = manifest.files.find((candidate) => candidate.name === file);
    if (entry !== undefined) {
      await stageMoneyFile(db, reader, bundleId, file, entry, report);
    }
  }
  // Freshly staged rows have no planner statistics; the joins of the gates need them.
  await db.execute(sql`analyze staging.money_records_rows`);
  return report;
}

const MONEY_DETAIL_MAX = 2000;
const SAFE_SCOPE = /^(?:federal|[A-Z]{2}(?:-[A-Z0-9]{2,8})?)$/;
const SAFE_NAMESPACE = /^[a-z0-9_-]{1,30}$/i;

export type ReferenceFailureSummary = {
  readonly byFile: readonly { readonly file: MoneyKindFileName; readonly count: number }[];
  readonly byScopeNamespace: readonly {
    readonly scope: string;
    readonly namespace: string;
    readonly count: number;
  }[];
};

function safeScope(scope: string): string {
  return SAFE_SCOPE.test(scope) ? scope : 'unknown';
}

function safeNamespace(namespace: string): string {
  return SAFE_NAMESPACE.test(namespace) ? namespace : 'other';
}

/**
 * `<n> failing rows: <file>:<line>, ...` with at most MONEY_FAILURES_KEPT references, or with
 * optional per-file and per-scope/namespace counts before the line references (counts, scopes,
 * and key namespaces only — never a person key or name).
 */
export function failureDetail(
  total: number,
  failures: readonly GateFailure[],
  summary?: ReferenceFailureSummary,
): string {
  const refs = failures
    .slice(0, MONEY_FAILURES_KEPT)
    .map((failure) => `${failure.file}:${String(failure.line)}`)
    .join(', ');
  if (
    summary === undefined ||
    (summary.byFile.length === 0 && summary.byScopeNamespace.length === 0)
  ) {
    return `${String(total)} failing rows: ${refs}`.slice(0, MONEY_DETAIL_MAX);
  }
  const parts: string[] = [];
  if (summary.byFile.length > 0) {
    parts.push(summary.byFile.map((entry) => `${entry.file}=${String(entry.count)}`).join(' '));
  }
  if (summary.byScopeNamespace.length > 0) {
    parts.push(
      summary.byScopeNamespace
        .map(
          (entry) =>
            `${safeScope(entry.scope)}/${safeNamespace(entry.namespace)}=${String(entry.count)}`,
        )
        .join(' '),
    );
  }
  parts.push(refs);
  return `${String(total)} failing rows: ${parts.join(' | ')}`.slice(0, MONEY_DETAIL_MAX);
}
