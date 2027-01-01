import { LOADER_SCHEMA_REVISION, POSITION_SUMMARIES_REVISION, civicId } from '@citizenrun/shared';
import type { CivicTable } from '@citizenrun/shared';
import {
  EXECUTIVE_LABELS_REVISION,
  KindBundleStatsSchema,
  MeasurePartSchema,
  RECORDS_FILES_R18,
  RECORDS_FILES_R19,
  RECORDS_FILES_R25,
  RECORDS_FILES_R29,
  RECORDS_FILE_PART,
  RECORDS_ROW_SCHEMAS,
  RECORDS_SERVICE_REVISION,
  RecordScopeSchema,
} from '@citizenrun/shared/kinds';
import type { KindManifest, RecordsLoadFileName } from '@citizenrun/shared/kinds';
import { parseLabelChangeKey } from '@citizenrun/shared/funding';
import {
  attendanceKey,
  bodyMemberKey,
  claimKey,
  committeeSeatKey,
  executiveActionLabelKey,
  measureLabelKey,
  measureSlug,
  measureSponsorKey,
  measureVersionKey,
  memberVoteKey,
  parseBodyKey,
  parseCommitteeKey,
  parseExecutiveActionKey,
  parseFamilyKey,
  parseMeasureKey,
  parseMeasureLabelKey,
  parsePersonQuoteKey,
  parseRollCallKey,
  personQuoteKey,
} from '@citizenrun/shared/record';
import type { ClaimKind } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { BundleChecksumError } from './errors.ts';
import { executiveActionKeyMatches } from './load-records-executive.ts';
import { measurePartOf } from './load-records-effective.ts';
import { localRecordsKeyMatches } from './load-records-local.ts';
import type { KindBundleReader } from './reader.ts';

// Steps 1 to 3 of PIPE-records-loader: the manifest checks, the choice of parts against the last
// loaded records bundle, and every chosen file staged into staging.money_records_rows with its
// part. A failing line is recorded by file, part and line only: never its content, its key or the
// parser's message, because a `filing:` key holds a candidate's name as filed.

export const RECORDS_STAGE_BATCH_ROWS = 1000; // PIPE-records-loader step 3
export const RECORDS_FAILURES_KEPT = 20; // PIPE-records-loader-gates: at most 20 references

/** A staged line a gate or a check names. */
export type RecordsGateFailure = {
  readonly file: RecordsLoadFileName;
  readonly part: string;
  readonly line: number;
};

/** The record target types a records bundle's resolutions may name (7.7). */
export const RECORD_TARGET_TYPES: readonly string[] = [
  'member_vote',
  'measure_label',
  'claim',
  'person_quote',
  'person_document',
];

/** The files whose rows take `civicId(<file>, source_key)` (F1); the other four have no uuid. */
const CIVIC_FILES: Readonly<Partial<Record<RecordsLoadFileName, CivicTable>>> = {
  record_bodies: 'record_bodies',
  issue_families: 'issue_families',
  measures: 'measures',
  measure_versions: 'measure_versions',
  measure_labels: 'measure_labels',
  roll_calls: 'roll_calls',
  record_body_members: 'record_body_members',
  position_claims: 'position_claims',
  person_quotes: 'person_quotes',
  label_changes: 'label_changes',
  person_documents: 'person_documents',
  executive_actions: 'executive_actions',
  record_committees: 'record_committees',
  executive_action_labels: 'executive_action_labels',
  position_summaries: 'position_summaries',
};

/**
 * The files a records bundle of `revision` may carry: from RECORDS_SERVICE_REVISION, the committee
 * and attendance files too, from EXECUTIVE_LABELS_REVISION the executive action labels, and from
 * POSITION_SUMMARIES_REVISION the position summaries.
 */
export function recordsFilesOf(revision: number): readonly RecordsLoadFileName[] {
  if (revision >= POSITION_SUMMARIES_REVISION) {
    return RECORDS_FILES_R29;
  }
  if (revision >= EXECUTIVE_LABELS_REVISION) {
    return RECORDS_FILES_R25;
  }
  return revision >= RECORDS_SERVICE_REVISION ? RECORDS_FILES_R19 : RECORDS_FILES_R18;
}

const filesOfPart = (
  files: readonly RecordsLoadFileName[],
  part: 'body' | 'measure' | 'scope',
): RecordsLoadFileName[] => files.filter((file) => RECORDS_FILE_PART[file] === part);
const MEASURE_FILES = filesOfPart(RECORDS_FILES_R25, 'measure');
/** The scope files that come together in a part: a scope's committees and their seats. The executive actions' scope parts stand alone. */
const COMMITTEE_SCOPE_FILES: readonly RecordsLoadFileName[] = [
  'record_committees',
  'committee_seats',
];

/** A manifest-level rejection: the gate and its detail. */
export type ManifestRejection = { readonly gate: string; readonly detail: string };

/** `<file>/<part>`, the key of one listed file in stats.files and stats.parts_loaded. */
export function fileKey(file: string, part: string): string {
  return `${file}/${part}`;
}

/** How a failing line is named in a detail: `<file>/<part>:<line>`, or `<file>:<line>` with no part. */
export function failureRef(failure: RecordsGateFailure): string {
  const where = failure.part === '' ? failure.file : `${failure.file}/${failure.part}`;
  return `${where}:${String(failure.line)}`;
}

/** `<n> failing rows: <ref>, ...` with at most RECORDS_FAILURES_KEPT references. */
export function recordsFailureDetail(
  total: number,
  failures: readonly RecordsGateFailure[],
): string {
  const refs = failures.slice(0, RECORDS_FAILURES_KEPT).map(failureRef);
  return `${String(total)} failing rows: ${refs.join(', ')}`;
}

function isRecordsFile(
  files: readonly RecordsLoadFileName[],
  name: string,
): name is RecordsLoadFileName {
  return (files as readonly string[]).includes(name);
}

/**
 * The manifest checks of step 1 after the schema parse, in their order: kind, revision, bodies and
 * rule version, every file a records file of the manifest's revision with the part its kind takes
 * and listed once, the two unparted files every bundle carries, the document publishers and texts
 * beside a person_documents file, every body, measure and scope part complete, then the
 * pipeline's own checks. Null when every check passes.
 */
export function checkRecordsManifest(manifest: KindManifest): ManifestRejection | null {
  if (manifest.kind !== 'records') {
    return { gate: 'schema_valid', detail: 'manifest kind' };
  }
  if (manifest.schema_revision > LOADER_SCHEMA_REVISION) {
    return {
      gate: 'schema_compatible',
      detail: `schema_revision ${String(manifest.schema_revision)} is above ${String(LOADER_SCHEMA_REVISION)}`,
    };
  }
  if (manifest.bodies.length === 0) {
    return { gate: 'schema_valid', detail: 'manifest bodies' };
  }
  if (manifest.rule_version === null) {
    return { gate: 'schema_valid', detail: 'manifest rule_version' };
  }
  const files = recordsFilesOf(manifest.schema_revision);
  const bodies = new Set(manifest.bodies);
  const seen = new Set<string>();
  const measureParts = new Set<string>();
  const scopeParts = new Set<string>();
  for (const file of manifest.files) {
    const name = file.name;
    const key = fileKey(name, file.part);
    if (!isRecordsFile(files, name) || seen.has(key)) {
      return { gate: 'schema_valid', detail: key };
    }
    const kind = RECORDS_FILE_PART[name];
    const partOk =
      kind === 'none'
        ? file.part === ''
        : kind === 'measure'
          ? MeasurePartSchema.safeParse(file.part).success
          : kind === 'scope'
            ? RecordScopeSchema.safeParse(file.part).success
            : bodies.has(file.part);
    if (!partOk) {
      return { gate: 'schema_valid', detail: key };
    }
    if (kind === 'measure') {
      measureParts.add(file.part);
    } else if (COMMITTEE_SCOPE_FILES.includes(name)) {
      scopeParts.add(file.part);
    }
    seen.add(key);
  }
  for (const name of ['record_bodies', 'issue_families'] as const) {
    if (!seen.has(fileKey(name, ''))) {
      return { gate: 'schema_valid', detail: fileKey(name, '') };
    }
  }
  // A person_documents file needs the publishers' hosts and the quotes' texts (records_gate_11).
  if (seen.has(fileKey('person_documents', ''))) {
    if (manifest.document_publishers === undefined) {
      return { gate: 'schema_valid', detail: 'manifest document_publishers' };
    }
    if (manifest.document_texts === undefined) {
      return { gate: 'schema_valid', detail: 'manifest document_texts' };
    }
  }
  const bodyFiles = filesOfPart(files, 'body');
  for (const body of manifest.bodies) {
    const missing = bodyFiles.find((name) => !seen.has(fileKey(name, body)));
    if (missing !== undefined) {
      return { gate: 'schema_valid', detail: fileKey(missing, body) };
    }
  }
  for (const part of [...measureParts].sort()) {
    const missing = MEASURE_FILES.find((name) => !seen.has(fileKey(name, part)));
    if (missing !== undefined) {
      return { gate: 'schema_valid', detail: fileKey(missing, part) };
    }
  }
  // A scope's executive action labels come with its actions (T-executive_action_labels).
  const labels = manifest.files
    .filter((file) => file.name === 'executive_action_labels')
    .map((file) => file.part)
    .sort();
  for (const part of labels) {
    if (!seen.has(fileKey('executive_actions', part))) {
      return { gate: 'schema_valid', detail: fileKey('executive_actions', part) };
    }
  }
  // A scope's committees and seats come together: a scope with no part keeps its rows.
  const scopeFiles = COMMITTEE_SCOPE_FILES.filter((name) => files.includes(name));
  for (const part of [...scopeParts].sort()) {
    const missing = scopeFiles.find((name) => !seen.has(fileKey(name, part)));
    if (missing !== undefined) {
      return { gate: 'schema_valid', detail: fileKey(missing, part) };
    }
  }
  const failed = manifest.checks.filter((check) => !check.passed).map((check) => check.name);
  if (failed.length > 0) {
    return { gate: 'pipeline_checks', detail: failed.join(', ').slice(0, 2000) };
  }
  return null;
}

/** One manifest file chosen for staging. */
export type ChosenFile = {
  readonly name: RecordsLoadFileName;
  readonly part: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
};

export type RecordsPartChoice = {
  /** The files to stage, in the load order of the manifest's revision and then by part. */
  readonly files: readonly ChosenFile[];
  /** `<file>/<part>` of every staged file. */
  readonly stagedParts: ReadonlySet<string>;
  /** The bodies with at least one body file staged. */
  readonly loadedBodies: ReadonlySet<string>;
  /** The measure parts with at least one measure file staged. */
  readonly loadedMeasureParts: ReadonlySet<string>;
};

/**
 * Step 2: the stats.files of the records bundle loaded last (by loaded_at, so the bundle a reload
 * undo made current is the reference; D-587). A parted file whose SHA-256 equals the one loaded is
 * skipped; every unparted file is staged. A body or measure part that has live rows and that the
 * manifest does not list is emptied: it counts as staged with no row and has no file to read.
 */
export async function chooseRecordsParts(
  db: Db,
  manifest: KindManifest,
): Promise<RecordsPartChoice> {
  const [last] = await db.execute<{ stats: unknown }>(
    sql`select stats from data_bundles
        where kind = 'records' and status = 'loaded'
        order by loaded_at desc, id desc
        limit 1`,
    'objects',
  );
  const previous =
    last === undefined ? null : (KindBundleStatsSchema.safeParse(last.stats).data?.files ?? null);
  const files: ChosenFile[] = [];
  const stagedParts = new Set<string>();
  const loadedBodies = new Set<string>();
  const loadedMeasureParts = new Set<string>();
  for (const name of recordsFilesOf(manifest.schema_revision)) {
    const entries = manifest.files
      .filter((file) => file.name === name)
      .sort((a, b) => (a.part < b.part ? -1 : a.part > b.part ? 1 : 0));
    for (const entry of entries) {
      const kind = RECORDS_FILE_PART[name];
      // A scope's labels are replaced after its actions, so a staged actions part stages them too.
      const withActions =
        name === 'executive_action_labels' &&
        stagedParts.has(fileKey('executive_actions', entry.part));
      if (
        kind !== 'none' &&
        !withActions &&
        previous?.[fileKey(name, entry.part)] === entry.sha256
      ) {
        continue;
      }
      files.push({
        name,
        part: entry.part,
        path: entry.path,
        sha256: entry.sha256,
        bytes: entry.bytes,
      });
      stagedParts.add(fileKey(name, entry.part));
      if (kind === 'body') {
        loadedBodies.add(entry.part);
      } else if (kind === 'measure') {
        loadedMeasureParts.add(entry.part);
      }
    }
  }
  const listed = new Set(manifest.files.map((file) => fileKey(file.name, file.part)));
  for (const { name, part } of await liveRecordsParts(db)) {
    const key = fileKey(name, part);
    if (listed.has(key) || !recordsFilesOf(manifest.schema_revision).includes(name)) {
      continue;
    }
    stagedParts.add(key);
    (RECORDS_FILE_PART[name] === 'body' ? loadedBodies : loadedMeasureParts).add(part);
  }
  return { files, stagedParts, loadedBodies, loadedMeasureParts };
}

/** The body and measure parts with a live row, per file; a retired measure is none. */
async function liveRecordsParts(
  db: Db,
): Promise<{ readonly name: RecordsLoadFileName; readonly part: string }[]> {
  const body = (name: RecordsLoadFileName) => sql`
    select ${name}::text as name, b.source_key as part from record_bodies b
    where exists (select 1 from ${sql.identifier(name)} x where x.body_id = b.id)`;
  const measure = (name: RecordsLoadFileName) => sql`
    select distinct ${name}::text, ${measurePartOf('m')} from ${sql.identifier(name)} x
    join measures m on m.id = x.measure_id`;
  // index: roll_calls_body, member_votes_roll_call, record_body_members_body, position_claims_body
  return db.execute<{ name: RecordsLoadFileName; part: string }>(
    sql`${body('roll_calls')}
        union all
        select 'member_votes', b.source_key from record_bodies b
        where exists (select 1 from roll_calls r join member_votes v on v.roll_call_id = r.id
                      where r.body_id = b.id)
        union all ${body('record_body_members')}
        union all ${body('position_claims')}
        union all ${body('member_attendance')}
        union all select distinct 'measures', ${measurePartOf('m')} from measures m
                  where m.retired_at is null
        union all ${measure('measure_versions')}
        union all ${measure('measure_labels')}
        union all ${measure('measure_sponsors')}`,
    'objects',
  );
}

export type RecordsStageReport = {
  /** `<file>/<part>` of every file whose bytes or SHA-256 differ from the manifest. */
  checksumFailures: string[];
  /** The first RECORDS_FAILURES_KEPT failing lines. */
  schemaFailures: RecordsGateFailure[];
  /** Every failing line. */
  schemaFailureTotal: number;
};

type Row = Record<string, unknown>;
type StagedRow = { line: number; id: string | null; sourceKey: string; data: string };

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const strOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when an evidence entry's key and label parse with the parsers of its type. */
function evidenceKeysParse(entry: unknown): boolean {
  if (!isRow(entry)) {
    return false;
  }
  const key = str(entry.key);
  switch (entry.type) {
    case 'roll_call':
      return parseRollCallKey(key) !== null && parseMeasureLabelKey(str(entry.label)) !== null;
    case 'measure':
      return parseMeasureKey(key) !== null && parseMeasureLabelKey(str(entry.label)) !== null;
    case 'money':
      return key !== '';
    case 'quote':
      return parsePersonQuoteKey(key) !== null;
    default:
      return false;
  }
}

/** The key of a row: `source_key`, or `key` for an executive action (B-executive_actions). */
function rowKeyOf(file: RecordsLoadFileName, row: Row): unknown {
  return file === 'executive_actions' ? row.key : row.source_key;
}

/**
 * True when the row's source_key is the key L-record-keys builds from its fields; a builder that
 * throws is a mismatch. A key with a local body, matter or event item in it is read by its local
 * form, which the L-record-keys parsers do not read.
 */
export function recordsRowKeyMatches(file: RecordsLoadFileName, row: Row): boolean {
  if (localRecordsKeyMatches(file, row)) {
    return true;
  }
  const key = str(rowKeyOf(file, row));
  try {
    switch (file) {
      case 'record_bodies':
        return parseBodyKey(key) !== null;
      case 'issue_families':
        return parseFamilyKey(key) !== null;
      case 'measures':
        return (
          parseMeasureKey(key) !== null &&
          row.slug === measureSlug(str(row.scope), str(row.session), str(row.identifier), key)
        );
      case 'measure_versions':
        return key === measureVersionKey(str(row.measure_key), str(row.version_code));
      case 'measure_labels':
        return (
          key ===
          measureLabelKey({
            versionKey: str(row.version_key),
            issueId: str(row.issue_id),
            familyId: strOrNull(row.family_id),
          })
        );
      case 'measure_sponsors':
        return (
          key ===
          measureSponsorKey({ measureKey: str(row.measure_key), personKey: str(row.person_key) })
        );
      case 'roll_calls':
        return parseRollCallKey(key) !== null;
      case 'member_votes':
        return (
          key ===
          memberVoteKey({ rollCallKey: str(row.roll_call_key), personKey: str(row.person_key) })
        );
      case 'record_body_members':
        return (
          key === bodyMemberKey({ bodyKey: str(row.body_key), personKey: str(row.person_key) })
        );
      case 'position_claims':
        return (
          key ===
            claimKey({
              personKey: str(row.person_key),
              bodyKey: str(row.body_key),
              familyId: str(row.family_id),
              kind: str(row.kind) as ClaimKind,
            }) &&
          Array.isArray(row.evidence) &&
          row.evidence.every(evidenceKeysParse)
        );
      case 'person_quotes':
        return (
          key ===
          personQuoteKey({
            personKey: str(row.person_key),
            issueId: str(row.issue_id),
            quote: str(row.quote),
          })
        );
      case 'label_changes': {
        const parsed = parseLabelChangeKey(key);
        return (
          parsed !== null &&
          parsed.subjectType === row.subject_type &&
          parsed.subjectKey === row.subject_key &&
          parsed.changedOn === row.changed_on
        );
      }
      case 'record_committees':
        return (
          parseCommitteeKey(key) !== null &&
          (row.parent_key === null || parseCommitteeKey(str(row.parent_key)) !== null)
        );
      case 'committee_seats':
        return key === committeeSeatKey(str(row.committee_key), str(row.person_key));
      case 'member_attendance':
        return key === attendanceKey(str(row.body_key), str(row.person_key), str(row.period_key));
      case 'override_resolutions':
      case 'record_report_resolutions':
      case 'person_documents':
      case 'position_summaries':
        // Their row schemas already tie source_key to the row's own fields.
        return true;
      case 'executive_actions':
        return executiveActionKeyMatches(row);
      case 'executive_action_labels':
        return (
          key ===
          executiveActionLabelKey(str(row.action_key), str(row.issue_id), strOrNull(row.family_id))
        );
    }
  } catch {
    return false;
  }
}

/** The part check: a body file's rows name its body; a measure's, an executive action's or a committee's scope (or a local client's key) is its part. */
function partMatches(file: RecordsLoadFileName, part: string, row: Row): boolean {
  switch (file) {
    case 'roll_calls':
    case 'record_body_members':
    case 'position_claims':
    case 'member_attendance':
      return row.body_key === part;
    case 'record_committees':
      return row.scope === part;
    case 'measures':
      return part.startsWith('legistar:')
        ? str(row.source_key).startsWith(`${part}:`)
        : row.scope === part;
    case 'executive_actions':
      return row.scope === part;
    case 'executive_action_labels':
      return parseExecutiveActionKey(str(row.action_key))?.scope === part;
    case 'record_bodies':
    case 'issue_families':
    case 'measure_versions':
    case 'measure_labels':
    case 'measure_sponsors':
    case 'member_votes':
    case 'person_quotes':
    case 'label_changes':
    case 'override_resolutions':
    case 'record_report_resolutions':
    case 'person_documents':
    case 'committee_seats':
    case 'position_summaries':
      // No body key or scope of their own: a member vote's body is its roll call's, a seat's
      // scope its committee's (records_gate_13).
      return true;
  }
}

/** The kind check: a records bundle carries measure-label changes and the resolutions of record targets. */
function kindMatches(file: RecordsLoadFileName, row: Row): boolean {
  if (file === 'label_changes') {
    return row.subject_type === 'measure_label';
  }
  if (file === 'override_resolutions') {
    return RECORD_TARGET_TYPES.includes(str(row.target_type));
  }
  return true;
}

/** The parsed row of one line, or null when the line is not JSON or fails its strict schema, key, part or kind. */
function parseRecordsLine(file: RecordsLoadFileName, part: string, text: string): Row | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = RECORDS_ROW_SCHEMAS[file].safeParse(value);
  if (!parsed.success || !isRow(parsed.data) || typeof rowKeyOf(file, parsed.data) !== 'string') {
    return null;
  }
  const row = parsed.data;
  return recordsRowKeyMatches(file, row) && partMatches(file, part, row) && kindMatches(file, row)
    ? row
    : null;
}

/** Deletes this bundle's staged rows. */
export async function deleteRecordsStaging(db: Db, bundleId: string): Promise<void> {
  // index: money_records_rows pkey (bundle_id prefix)
  await db.execute(sql`delete from staging.money_records_rows where bundle_id = ${bundleId}::uuid`);
}

/** Deletes the staged rows of every other records bundle and this bundle's own leftovers; never another kind's rows or staging.bundle_rows. */
export async function clearRecordsStaging(db: Db, bundleId: string): Promise<void> {
  await db.execute(
    sql`delete from staging.money_records_rows where kind = 'records' and bundle_id <> ${bundleId}::uuid`,
  );
  await deleteRecordsStaging(db, bundleId);
}

async function insertRows(
  db: Db,
  bundleId: string,
  file: RecordsLoadFileName,
  part: string,
  rows: readonly StagedRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.execute(
    sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
        select ${bundleId}::uuid, 'records', ${file}, ${part}, l.line, l.id, l.source_key, l.data
        from unnest(${sql.param(rows.map((row) => row.line))}::int[],
                    ${sql.param(rows.map((row) => row.id))}::uuid[],
                    ${sql.param(rows.map((row) => row.sourceKey))}::text[],
                    ${sql.param(rows.map((row) => row.data))}::jsonb[])
          as l(line, id, source_key, data)`,
  );
}

function recordFailure(report: RecordsStageReport, failure: RecordsGateFailure): void {
  report.schemaFailureTotal += 1;
  if (report.schemaFailures.length < RECORDS_FAILURES_KEPT) {
    report.schemaFailures.push(failure);
  }
}

/** Stages one file part, streaming it; a failing line is recorded and the file keeps streaming, so its checksum is still verified. */
async function stageRecordsFile(
  db: Db,
  reader: KindBundleReader,
  bundleId: string,
  entry: ChosenFile,
  report: RecordsStageReport,
): Promise<void> {
  const { name: file, part } = entry;
  const table = CIVIC_FILES[file] ?? null;
  let batch: StagedRow[] = [];
  let line = 0;
  try {
    for await (const text of reader.lines(entry.path, entry)) {
      line += 1;
      const row = parseRecordsLine(file, part, text);
      if (row === null) {
        recordFailure(report, { file, part, line });
        continue;
      }
      const sourceKey = str(rowKeyOf(file, row));
      batch.push({
        line,
        id: table === null ? null : civicId(table, sourceKey),
        sourceKey,
        data: JSON.stringify(row),
      });
      if (batch.length >= RECORDS_STAGE_BATCH_ROWS) {
        await insertRows(db, bundleId, file, part, batch);
        batch = [];
      }
    }
    await insertRows(db, bundleId, file, part, batch);
  } catch (error) {
    if (!(error instanceof BundleChecksumError)) {
      throw error;
    }
    report.checksumFailures.push(fileKey(file, part));
  }
}

/**
 * The second and later rows of one file whose key a row of the same file already has, in any part:
 * one key is one row, so the upsert can never touch a row twice.
 */
async function duplicateKeys(db: Db, bundleId: string): Promise<RecordsGateFailure[]> {
  // index: money_records_rows_key
  return db.execute<{ file: RecordsLoadFileName; part: string; line: number }>(
    sql`select d.file, d.part, d.line
        from (select s.file, s.part, s.line,
                     row_number() over (partition by s.file, s.source_key order by s.part, s.line) as n
              from staging.money_records_rows s
              where s.bundle_id = ${bundleId}::uuid) d
        where d.n > 1
        order by d.file, d.part, d.line`,
    'objects',
  );
}

/** Stages every chosen file, in load order; a file the manifest does not list is not staged. */
export async function stageRecordsFiles(
  db: Db,
  reader: KindBundleReader,
  choice: RecordsPartChoice,
  bundleId: string,
): Promise<RecordsStageReport> {
  await clearRecordsStaging(db, bundleId);
  const report: RecordsStageReport = {
    checksumFailures: [],
    schemaFailures: [],
    schemaFailureTotal: 0,
  };
  for (const entry of choice.files) {
    await stageRecordsFile(db, reader, bundleId, entry, report);
  }
  for (const failure of await duplicateKeys(db, bundleId)) {
    recordFailure(report, failure);
  }
  // Freshly staged rows have no planner statistics; the joins of the gates need them.
  await db.execute(sql`analyze staging.money_records_rows`);
  return report;
}

/** The staged rows of each file of this bundle, after pending rows were skipped. */
export async function stagedRowCounts(
  db: Db,
  bundleId: string,
): Promise<Partial<Record<RecordsLoadFileName, number>>> {
  const rows = await db.execute<{ file: RecordsLoadFileName; n: number }>(
    sql`select s.file, count(*)::int as n from staging.money_records_rows s
        where s.bundle_id = ${bundleId}::uuid
        group by s.file`,
    'objects',
  );
  const counts: Partial<Record<RecordsLoadFileName, number>> = {};
  for (const row of rows) {
    counts[row.file] = row.n;
  }
  return counts;
}
