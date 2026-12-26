import {
  BGeometrySchema,
  civicId,
  filingRowLooksPersonal,
  filingsReadCheck,
  looksPersonal,
} from '@citizenrun/shared';
import type { BFiling, BGeometry, BundleManifest } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import {
  BundleChecksumError,
  BundleGeometryManifestError,
  BundleManifestTooLargeError,
  BundleObjectMissingError,
} from './errors.ts';
import { checkCompatibility } from './gates.ts';
import { geometryManifestRelPath, geometryManifestRelPathOf, joinRelative } from './paths.ts';
import type { BundleReader } from './reader.ts';
import {
  CIVIC_ID_TABLE,
  DEFERRED_FILES,
  DEFERRED_ROW_SCHEMAS,
  FULL_FILES,
  MATCH_FILES,
  ROW_SCHEMAS,
  SIDE_FILES,
  SIDE_ROW_ID_FIELD,
  SIDE_ROW_SCHEMAS,
  isSideFile,
} from './tables.ts';
import type { DeferredFile, FullFile, SideFile } from './tables.ts';

// Staging (PIPE-loader): every validated line into staging.bundle_rows with its civic
// id, changed geometry into staging.district_geometry. A failing line is recorded by file and line
// only: never its content, never the parser's message (CTL-30).

export const STAGE_BATCH_ROWS = 1000; // PIPE-loader
export const GEOMETRY_BATCH_HEX_CHARS = 64_000_000; // a geometry batch also closes at this many WKB hex characters
export const SCHEMA_FAILURES_KEPT = 20; // PIPE-loader
const REPORT_ENTRIES_KEPT = 20; // PIPE-loader-gates: at most 20 entries per list

export type LineRef = { file: string; line: number }; // line is 1-based

export type StageReport = {
  rows: Partial<Record<StagedFile, number>>;
  deferred: Partial<Record<DeferredFile, number>>; // valid lines of each deferred file (D-958), never staged
  checksumFailures: string[]; // bundle-relative file paths
  schemaFailures: LineRef[]; // at most SCHEMA_FAILURES_KEPT
  personalData: (LineRef & { field: string })[]; // at most 20
  /** Every contact_points line that is no row of the file: left out and counted, never a reason to reject (D-1125). */
  contactPoints: { line: number; problem: string }[];
  duplicateKeys: LineRef[]; // the second and later rows of a file with the same source_key, at most 20
};

export type StagedFile = FullFile | 'zip_centroids' | SideFile;
type StagedRow = { line: number; id: string | null; sourceKey: string; data: string };

/** The scanned name fields of each file (PIPE-loader-gates `personal_data`, D-084). */
const PERSONAL_FIELDS: Partial<Record<StagedFile, readonly string[]>> = {
  people: ['name', 'first_name', 'middle_name', 'last_name', 'suffix'],
  person_aliases: ['alias'],
  officeholders: ['seat_label'],
};

/** The files whose every string, nested ones included, is scanned (D-084, D-945). */
const ALL_STRING_FILES: ReadonlySet<StagedFile> = new Set([
  'finance_report_deadlines',
  'campaign_links',
  'legislative_committees',
  'committee_memberships',
  'office_pay_years', // a register's quote is scanned whole (D-084)
]);

/** True when any string in `value`, at any depth, matches a personal-data pattern. */
function anyStringPersonal(value: unknown): boolean {
  if (typeof value === 'string') {
    return looksPersonal(value);
  }
  if (Array.isArray(value)) {
    return (value as unknown[]).some(anyStringPersonal);
  }
  return isRecord(value) && Object.values(value).some(anyStringPersonal);
}

/** The name field of each entry of a result's candidates (PIPE-loader-gates `personal_data`). */
const CANDIDATE_NAME_FIELD = 'candidates.name';

/** A report with nothing in it. */
export function emptyStageReport(): StageReport {
  return {
    rows: {},
    deferred: {},
    checksumFailures: [],
    schemaFailures: [],
    personalData: [],
    contactPoints: [],
    duplicateKeys: [],
  };
}

/** Empties both staging tables, every bundle's rows. */
export async function clearStaging(db: Db): Promise<void> {
  await db.execute(sql`delete from staging.bundle_rows`);
  await db.execute(sql`delete from staging.district_geometry`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The parsed row of one line, or null when the line is not JSON or fails its strict schema. */
function parseLine(
  schema: (typeof ROW_SCHEMAS)[keyof typeof ROW_SCHEMAS],
  text: string,
): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success || !isRecord(parsed.data) || typeof parsed.data.source_key !== 'string') {
    return null;
  }
  return parsed.data;
}

/** True for a line that is one JSON object, whatever its fields are. */
function isJsonObject(text: string): boolean {
  try {
    return isRecord(JSON.parse(text));
  } catch {
    return false;
  }
}

function recordSchemaFailure(report: StageReport, ref: LineRef): void {
  if (report.schemaFailures.length < SCHEMA_FAILURES_KEPT) {
    report.schemaFailures.push(ref);
  }
}

/** Every string of a filings row, `raw` included, by D-084's patterns; the detail names `raw.<field>` or the top-level field. */
function scanFiling(report: StageReport, line: number, row: Record<string, unknown>): void {
  // The row passed BFilingSchema in parseLine.
  if (!filingRowLooksPersonal(row as BFiling)) {
    return;
  }
  const fields: string[] = [];
  for (const [field, value] of Object.entries(row)) {
    if (field === 'raw' && isRecord(value)) {
      for (const [inner, innerValue] of Object.entries(value)) {
        if (anyStringPersonal(innerValue)) {
          fields.push(`raw.${inner}`);
        }
      }
    } else if (anyStringPersonal(value)) {
      fields.push(field);
    }
  }
  for (const field of fields.length === 0 ? ['raw'] : fields) {
    if (report.personalData.length < REPORT_ENTRIES_KEPT) {
      report.personalData.push({ file: 'filings', line, field });
    }
  }
}

function scanPersonal(
  report: StageReport,
  file: StagedFile,
  line: number,
  row: Record<string, unknown>,
): void {
  if (file === 'filings') {
    scanFiling(report, line, row);
    return;
  }
  if (ALL_STRING_FILES.has(file)) {
    for (const [field, value] of Object.entries(row)) {
      if (anyStringPersonal(value) && report.personalData.length < REPORT_ENTRIES_KEPT) {
        report.personalData.push({ file, line, field });
      }
    }
    return;
  }
  for (const field of PERSONAL_FIELDS[file] ?? []) {
    const value = row[field];
    if (
      typeof value === 'string' &&
      looksPersonal(value) &&
      report.personalData.length < REPORT_ENTRIES_KEPT
    ) {
      report.personalData.push({ file, line, field });
    }
  }
  if ((file === 'results' || file === 'elector_contests') && Array.isArray(row.candidates)) {
    for (const candidate of row.candidates as unknown[]) {
      const name = isRecord(candidate) ? candidate.name : undefined;
      if (
        typeof name === 'string' &&
        looksPersonal(name) &&
        report.personalData.length < REPORT_ENTRIES_KEPT
      ) {
        report.personalData.push({ file, line, field: CANDIDATE_NAME_FIELD });
      }
    }
  }
}

async function insertRows(
  db: Db,
  bundleId: string,
  file: StagedFile,
  rows: readonly StagedRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await db.execute(
    sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
        select ${bundleId}::uuid, ${file}, l.line, l.id, l.source_key, l.data
        from unnest(${sql.param(rows.map((row) => row.line))}::int[],
                    ${sql.param(rows.map((row) => row.id))}::uuid[],
                    ${sql.param(rows.map((row) => row.sourceKey))}::text[],
                    ${sql.param(rows.map((row) => row.data))}::jsonb[])
          as l(line, id, source_key, data)`,
  );
}

async function recordDuplicates(
  db: Db,
  bundleId: string,
  file: StagedFile,
  report: StageReport,
): Promise<void> {
  const room = REPORT_ENTRIES_KEPT - report.duplicateKeys.length;
  if (room <= 0) {
    return;
  }
  // A new bundle's rows have no planner statistics yet; without them this check plans as a nested
  // loop over the whole file and runs for many minutes on a national bundle.
  await db.execute(sql`analyze staging.bundle_rows`);
  // index: bundle_rows_key
  const rows = await db.execute<{ line: number }>(
    sql`select line from staging.bundle_rows b
        where bundle_id = ${bundleId}::uuid and file = ${file}
          and exists (select 1 from staging.bundle_rows a
                      where a.bundle_id = b.bundle_id and a.file = b.file
                        and a.source_key = b.source_key and a.line < b.line)
        order by line
        limit ${room}`,
    'objects',
  );
  for (const row of rows) {
    report.duplicateKeys.push({ file, line: row.line });
  }
}

/** Stages one gzip NDJSON file of rows into staging.bundle_rows; a checksum failure is recorded and staging goes on. */
async function stageRows(
  db: Db,
  reader: BundleReader,
  bundleId: string,
  file: StagedFile,
  entry: { path: string; sha256: string; bytes: number },
  report: StageReport,
): Promise<void> {
  const schema = isSideFile(file) ? SIDE_ROW_SCHEMAS[file] : ROW_SCHEMAS[file];
  const table = isSideFile(file) ? null : CIVIC_ID_TABLE[file];
  const idField = isSideFile(file) ? SIDE_ROW_ID_FIELD[file] : null;
  let batch: StagedRow[] = [];
  let line = 0;
  let staged = 0;
  try {
    for await (const text of reader.lines(entry.path, entry)) {
      line += 1;
      const row = parseLine(schema, text);
      if (row === null) {
        if (file === 'contact_points' && isJsonObject(text)) {
          report.contactPoints.push({ line, problem: 'row_not_valid' });
          staged += 1;
        } else {
          recordSchemaFailure(report, { file, line });
        }
        continue;
      }
      scanPersonal(report, file, line, row);
      const sourceKey = String(row.source_key);
      batch.push({
        line,
        id:
          idField !== null
            ? String(row[idField])
            : table === null
              ? null
              : civicId(table, sourceKey),
        sourceKey,
        data: JSON.stringify(row),
      });
      staged += 1;
      if (batch.length >= STAGE_BATCH_ROWS) {
        await insertRows(db, bundleId, file, batch);
        batch = [];
      }
    }
    await insertRows(db, bundleId, file, batch);
  } catch (error) {
    if (!(error instanceof BundleChecksumError)) {
      throw error;
    }
    report.checksumFailures.push(entry.path);
  }
  report.rows[file] = (report.rows[file] ?? 0) + staged;
  if (file !== 'contact_points') {
    // The second row of a contact point is refused, not a reason to reject (refuseContactPoints).
    await recordDuplicates(db, bundleId, file, report);
  }
}

/** Checks every line of a deferred file (D-958) against its row schema and counts the valid ones; nothing is staged. */
async function checkDeferredRows(
  reader: BundleReader,
  file: DeferredFile,
  entry: { path: string; sha256: string; bytes: number },
  report: StageReport,
): Promise<void> {
  const schema = DEFERRED_ROW_SCHEMAS[file];
  if (schema === undefined) {
    return;
  }
  let line = 0;
  let valid = 0;
  try {
    for await (const text of reader.lines(entry.path, entry)) {
      line += 1;
      if (parseLine(schema, text) === null) {
        recordSchemaFailure(report, { file, line });
        continue;
      }
      valid += 1;
    }
  } catch (error) {
    if (!(error instanceof BundleChecksumError)) {
      throw error;
    }
    report.checksumFailures.push(entry.path);
  }
  report.deferred[file] = (report.deferred[file] ?? 0) + valid;
}

/**
 * PIPE-loader step 2: one staged row per entry of the manifest's filing_sources,
 * `file` 'filing_sources', `line` its index, `id` null, `source_key` `<source>|<state>`, `data` the
 * entry with `complete`, whether the manifest's checks say that its read proves who is not on the list
 * (filingsReadCheck), so J-filings.match reads from staging which sources are `full`. Returns the rows
 * staged.
 */
export async function stageFilingSources(
  db: Db,
  bundleId: string,
  manifest: BundleManifest,
): Promise<number> {
  const passed = new Set(
    manifest.checks.filter((check) => check.passed).map((check) => check.name),
  );
  const entries = manifest.filing_sources.map((entry) => ({
    ...entry,
    complete: passed.has(filingsReadCheck(entry.source, entry.state)),
  }));
  for (let start = 0; start < entries.length; start += STAGE_BATCH_ROWS) {
    const batch = entries.slice(start, start + STAGE_BATCH_ROWS);
    await db.execute(
      sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
          select ${bundleId}::uuid, 'filing_sources', l.line, null, l.source_key, l.data
          from unnest(${sql.param(batch.map((_, index) => start + index))}::int[],
                      ${sql.param(batch.map((entry) => `${entry.source}|${entry.state}`))}::text[],
                      ${sql.param(batch.map((entry) => JSON.stringify(entry)))}::jsonb[])
            as l(line, source_key, data)`,
    );
  }
  return entries.length;
}

/**
 * Stages every FULL_FILES file the manifest lists, in that order, then its SIDE_FILES and its
 * filing sources; a file it does not list is skipped and its table left untouched. Then checks each
 * deferred file the manifest lists (D-958).
 */
export async function stageFullFiles(
  db: Db,
  reader: BundleReader,
  manifest: BundleManifest,
  bundleId: string,
): Promise<StageReport> {
  const report = emptyStageReport();
  for (const file of [...FULL_FILES, ...SIDE_FILES]) {
    const entry = manifest.files.find((candidate) => candidate.name === file);
    if (entry !== undefined) {
      await stageRows(db, reader, bundleId, file, entry, report);
    }
  }
  await stageFilingSources(db, bundleId, manifest);
  for (const file of DEFERRED_FILES) {
    const entry = manifest.files.find((candidate) => candidate.name === file);
    if (entry !== undefined) {
      await checkDeferredRows(reader, file, entry, report);
    }
  }
  return report;
}

/** The bundle's files no longer match the manifest it was loaded from: restaging cannot succeed (a permanent failure). */
export class BundleRestageError extends Error {
  override readonly name = 'BundleRestageError';
}

/** The files the bundle's load left out because the live edition had the same (D-1135). */
export async function skippedFilesOf(db: Db, bundleId: string): Promise<ReadonlySet<string>> {
  // index: data_bundles_pkey
  const [row] = await db.execute<{ files: string[] | null }>(
    sql`select stats -> 'skipped_files' as files from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return new Set(row?.files ?? []);
}

/** Deletes the bundle's staged rows of the files J-filings.match reads (MATCH_FILES). */
export async function clearMatchStaging(db: Db, bundleId: string): Promise<void> {
  // index: bundle_rows pkey (bundle_id, file prefix)
  await db.execute(
    sql`delete from staging.bundle_rows
        where bundle_id = ${bundleId}::uuid and file in ${[...MATCH_FILES]}`,
  );
}

/**
 * Stages the bundle's `filings`, `results` and `filing_sources` rows again, as step 2 stages them,
 * after a crash emptied the unlogged staging table (J-filings.match step 3). Rows of other bundles
 * stay. A file the load left out as unchanged stays out (D-1135). A manifest that no longer reads, a
 * checksum, a schema or a personal-data failure clears what it staged and throws BundleRestageError.
 */
export async function restageForMatch(
  db: Db,
  reader: BundleReader,
  manifestPath: string,
  bundleId: string,
): Promise<void> {
  let manifest: BundleManifest;
  try {
    manifest = await reader.readManifest(manifestPath);
  } catch (error) {
    if (isUnreadableManifest(error)) {
      throw new BundleRestageError('The bundle manifest no longer reads.');
    }
    throw error;
  }
  await clearMatchStaging(db, bundleId);
  const skipped = await skippedFilesOf(db, bundleId);
  const report = emptyStageReport();
  for (const file of FULL_FILES) {
    if ((file !== 'results' && file !== 'filings') || skipped.has(file)) {
      continue;
    }
    const entry = manifest.files.find((candidate) => candidate.name === file);
    if (entry !== undefined) {
      await stageRows(db, reader, bundleId, file, entry, report);
    }
  }
  await stageFilingSources(db, bundleId, manifest);
  if (
    report.checksumFailures.length > 0 ||
    report.schemaFailures.length > 0 ||
    report.personalData.length > 0
  ) {
    await clearMatchStaging(db, bundleId);
    throw new BundleRestageError('The bundle files no longer match their manifest.');
  }
}

type GeometryRow = BGeometry & { line: number };

/** A float8[] literal of an outline box, or null. */
function bboxLiteral(bbox: BGeometry['outline_bbox']): string | null {
  return bbox === null ? null : `{${bbox.map((value) => String(value)).join(',')}}`;
}

async function insertGeometry(
  db: Db,
  bundleId: string,
  rows: readonly GeometryRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  // unnest flattens a two-dimensional array into its elements, so each outline_bbox travels as the
  // text of a one-dimensional float8[] (null for none) and is cast per row.
  await db.execute(
    sql`insert into staging.district_geometry (bundle_id, source_key, lookup_geom, display_geom, label_point, outline_svg, outline_bbox, geom_hash)
        select ${bundleId}::uuid, g.source_key,
               case when g.lookup_wkb is null then null else st_multi(st_setsrid(st_geomfromwkb(decode(g.lookup_wkb, 'hex')), 4326)) end,
               case when g.display_wkb is null then null else st_multi(st_setsrid(st_geomfromwkb(decode(g.display_wkb, 'hex')), 4326)) end,
               case when g.lng is null then null else st_setsrid(st_makepoint(g.lng, g.lat), 4326) end,
               g.outline_svg, g.outline_bbox::float8[], g.geom_hash
        from unnest(${sql.param(rows.map((row) => row.source_key))}::text[],
                    ${sql.param(rows.map((row) => row.lookup_wkb))}::text[],
                    ${sql.param(rows.map((row) => row.display_wkb))}::text[],
                    ${sql.param(rows.map((row) => row.label_point?.[0] ?? null))}::float8[],
                    ${sql.param(rows.map((row) => row.label_point?.[1] ?? null))}::float8[],
                    ${sql.param(rows.map((row) => row.outline_svg))}::text[],
                    ${sql.param(rows.map((row) => bboxLiteral(row.outline_bbox)))}::text[],
                    ${sql.param(rows.map((row) => row.geom_hash))}::text[])
          as g(source_key, lookup_wkb, display_wkb, lng, lat, outline_svg, outline_bbox, geom_hash)`,
  );
}

/** Stages one geometry state file into staging.district_geometry. */
async function stageGeometryFile(
  db: Db,
  reader: BundleReader,
  bundleId: string,
  state: string,
  entry: { path: string; sha256: string; bytes: number },
  seen: Set<string>,
  report: StageReport,
): Promise<void> {
  const file = `geometry/${state}`;
  let batch: GeometryRow[] = [];
  let hexChars = 0;
  let line = 0;
  try {
    for await (const text of reader.lines(entry.path, entry)) {
      line += 1;
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        recordSchemaFailure(report, { file, line });
        continue;
      }
      const parsed = BGeometrySchema.safeParse(value);
      if (!parsed.success) {
        recordSchemaFailure(report, { file, line });
        continue;
      }
      const row = parsed.data;
      if (seen.has(row.source_key)) {
        if (report.duplicateKeys.length < REPORT_ENTRIES_KEPT) {
          report.duplicateKeys.push({ file, line });
        }
        continue;
      }
      seen.add(row.source_key);
      batch.push({ ...row, line });
      hexChars += (row.lookup_wkb?.length ?? 0) + (row.display_wkb?.length ?? 0);
      if (batch.length >= STAGE_BATCH_ROWS || hexChars >= GEOMETRY_BATCH_HEX_CHARS) {
        await insertGeometry(db, bundleId, batch);
        batch = [];
        hexChars = 0;
      }
    }
    await insertGeometry(db, bundleId, batch);
  } catch (error) {
    if (!(error instanceof BundleChecksumError)) {
      throw error;
    }
    report.checksumFailures.push(entry.path);
  }
}

function isUnreadableManifest(error: unknown): boolean {
  return (
    error instanceof SyntaxError ||
    error instanceof BundleManifestTooLargeError ||
    error instanceof BundleObjectMissingError ||
    (error instanceof Error && error.name === 'ZodError')
  );
}

async function readPreviousGeometry(
  reader: BundleReader,
  previousGeometryVersion: string,
): Promise<BundleManifest | null> {
  try {
    return await reader.readManifest(geometryManifestRelPathOf(previousGeometryVersion));
  } catch {
    // Unreadable: every state file is staged.
    return null;
  }
}

/**
 * Stages the geometry of a full manifest when its geometry_version differs from the last loaded
 * one (PIPE-loader): each state file whose sha256 differs from the previous geometry
 * manifest's, and always the zip_centroids file. Throws BundleGeometryManifestError when the
 * geometry manifest cannot be read or is not compatible (gate schema_compatible).
 */
export async function stageGeometry(
  db: Db,
  reader: BundleReader,
  input: { bundleId: string; manifest: BundleManifest; previousGeometryVersion: string | null },
  report: StageReport,
): Promise<{ staged: boolean; states: string[] }> {
  const { bundleId, manifest, previousGeometryVersion } = input;
  const relPath = geometryManifestRelPath(manifest);
  if (relPath === null || manifest.geometry_version === previousGeometryVersion) {
    return { staged: false, states: [] };
  }
  let geometry: BundleManifest;
  try {
    geometry = await reader.readManifest(relPath);
  } catch (error) {
    if (isUnreadableManifest(error)) {
      throw new BundleGeometryManifestError({
        name: 'schema_compatible',
        passed: false,
        detail: 'geometry manifest invalid',
      });
    }
    throw error;
  }
  const compatible = checkCompatibility(geometry, 'geometry');
  if (!compatible.passed) {
    throw new BundleGeometryManifestError(compatible);
  }
  if (geometry.version !== manifest.geometry_version) {
    throw new BundleGeometryManifestError({
      name: 'schema_compatible',
      passed: false,
      detail: 'geometry version differs from geometry_version',
    });
  }
  const previous =
    previousGeometryVersion === null
      ? null
      : await readPreviousGeometry(reader, previousGeometryVersion);
  const previousSha = new Map<string, string>();
  for (const file of previous?.files ?? []) {
    if (file.name === 'geometry' && file.state !== null) {
      previousSha.set(file.state, file.sha256);
    }
  }
  const seen = new Set<string>();
  const states: string[] = [];
  for (const file of geometry.files) {
    if (
      file.name !== 'geometry' ||
      file.state === null ||
      previousSha.get(file.state) === file.sha256
    ) {
      continue;
    }
    states.push(file.state);
    await stageGeometryFile(
      db,
      reader,
      bundleId,
      file.state,
      { ...file, path: joinRelative(relPath, file.path) },
      seen,
      report,
    );
  }
  for (const file of geometry.files) {
    if (file.name === 'zip_centroids') {
      await stageRows(
        db,
        reader,
        bundleId,
        'zip_centroids',
        { ...file, path: joinRelative(relPath, file.path) },
        report,
      );
    }
  }
  return { staged: true, states };
}
