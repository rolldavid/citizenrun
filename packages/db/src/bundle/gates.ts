import { posix } from 'node:path';
import {
  BUNDLE_SCHEMA_VERSION,
  SHRINK_MIN_PERCENT,
  SHRINK_RETIRING,
  SHRINK_ALL_ROWS,
  SHRINK_WARNS_ONLY,
  resultsShortEntry,
  RESULTS_SHORT_MIN_ROWS,
  FILE_FIRST_REVISION,
  LOADER_SCHEMA_REVISION,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { assetPresence } from './asset-presence.ts';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { assetFormatOk } from './assets.ts';
import type { MediaAssetWriter } from './assets.ts';
import { BundleChecksumError, BundlePathError } from './errors.ts';
import { assetShaFromPath, resolveRelative } from './paths.ts';
import type { BundleReader } from './reader.ts';
import type { StageReport } from './stage.ts';
import type { GateResult } from './stats.ts';
import { isDeferredFile, isFullFile, isSideFile } from './tables.ts';
import type { FullFile, SideFile } from './tables.ts';

// The sanity gates of PIPE-loader-gates (CTL-30). Every statement binds the bundle id
// and never builds SQL from a bundle value; table names come from the constants below.

export {
  GATE_ORDER,
  SHRINK_MIN_PERCENT,
  SHRINK_RETIRING,
  SHRINK_ALL_ROWS,
} from '@citizenrun/shared';

const DETAIL_ENTRIES = 20; // PIPE-loader-gates
const DETAIL_MAX_CHARS = 2000; // T-data_bundles

export type AssetRef = {
  kind: 'photo' | 'form';
  sha256: string;
  path: string;
  bytes: number;
  mediaKey: string;
  present: boolean;
};

function passed(name: string): GateResult {
  return { name, passed: true, detail: null };
}

function failed(name: string, detail: string): GateResult {
  return { name, passed: false, detail: detail.slice(0, DETAIL_MAX_CHARS) };
}

/** At most 20 entries joined by ', ', cut to 2,000 characters. */
function joinDetail(entries: readonly string[]): string {
  return entries.slice(0, DETAIL_ENTRIES).join(', ').slice(0, DETAIL_MAX_CHARS);
}

function gate(name: string, entries: readonly string[]): GateResult {
  return entries.length === 0 ? passed(name) : failed(name, joinDetail(entries));
}

/** Bundle compatibility (B-manifest): the version, the revision, the kind, the files and the paths of a manifest. */
export function checkCompatibility(
  manifest: BundleManifest,
  kind: 'full' | 'filings' | 'geometry',
): GateResult {
  const name = 'schema_compatible';
  // Read as a number: a manifest built for another version still reaches this check.
  const schemaVersion: number = manifest.schema_version;
  if (schemaVersion !== BUNDLE_SCHEMA_VERSION) {
    return failed(name, `schema_version ${String(schemaVersion)} not supported`);
  }
  if (manifest.schema_revision > LOADER_SCHEMA_REVISION) {
    return failed(
      name,
      `schema_revision ${String(manifest.schema_revision)} above ${String(LOADER_SCHEMA_REVISION)}`,
    );
  }
  if (manifest.kind !== kind) {
    return failed(name, `kind ${manifest.kind}`);
  }
  for (const file of manifest.files) {
    // A file of a later revision than the manifest declares is never staged; a file the loader
    // stages before its own revision (forms, field_report_resolutions) is accepted at the loader's
    // revision. A deferred file (D-958) is accepted from its own revision on, checked and counted but
    // not loaded.
    // A filings bundle carries the filings file only (B-filings-bundle).
    const allowed =
      kind === 'full'
        ? ((isFullFile(file.name) || isSideFile(file.name)) &&
            Math.min(FILE_FIRST_REVISION[file.name], LOADER_SCHEMA_REVISION) <=
              manifest.schema_revision) ||
          (isDeferredFile(file.name) && FILE_FIRST_REVISION[file.name] <= manifest.schema_revision)
        : kind === 'filings'
          ? file.name === 'filings' &&
            Math.min(FILE_FIRST_REVISION.filings, LOADER_SCHEMA_REVISION) <=
              manifest.schema_revision
          : file.name === 'geometry' || file.name === 'zip_centroids';
    if (!allowed) {
      return failed(name, `file ${file.name} not supported`);
    }
  }
  // Paths are checked as the bucket resolves them: against bundles/<version>/.
  const base = `bundles/${manifest.version}/manifest.json`;
  const paths: [string, string][] = [
    ...manifest.files.map((file): [string, string] => [file.name, file.path]),
    ...manifest.assets.map((asset): [string, string] => [asset.kind, asset.path]),
  ];
  for (const [label, path] of paths) {
    try {
      resolveRelative(base, path);
    } catch (error) {
      if (error instanceof BundlePathError) {
        return failed(name, `path of ${label} leaves the bundle`);
      }
      throw error;
    }
  }
  return passed(name);
}

/** Every check of the manifest passed (D-310, D-311); the detail names the failed checks, never their detail text. */
export function checkPipelineChecks(manifest: BundleManifest): GateResult {
  return gate(
    'pipeline_checks',
    manifest.checks.filter((check) => !check.passed).map((check) => check.name),
  );
}

/** checksums, then schema_valid, from the staging report. */
export function stagingGates(report: StageReport): GateResult[] {
  return [
    gate('checksums', report.checksumFailures),
    gate(
      'schema_valid',
      report.schemaFailures.map((ref) => `${ref.file}:${String(ref.line)}`),
    ),
  ];
}

/** personal_data, from the staging report (D-084). */
export function personalDataGate(report: StageReport): GateResult {
  return gate(
    'personal_data',
    report.personalData.map((ref) => `${ref.file}:${String(ref.line)} ${ref.field}`),
  );
}

type Line = { line: number };

async function lines(db: Db, query: SQL): Promise<number[]> {
  const rows = await db.execute<Line>(query, 'objects');
  return rows.map((row) => row.line);
}

async function count(db: Db, query: SQL): Promise<number> {
  const [row] = await db.execute<{ n: number }>(query, 'objects');
  return row?.n ?? 0;
}

type ShrinkTable = (typeof SHRINK_RETIRING)[number] | (typeof SHRINK_ALL_ROWS)[number];

function liveCountQuery(table: ShrinkTable): SQL {
  const name = sql.identifier(table);
  if (table === 'people') {
    // A person a filing or an admin created is in no bundle (T-people).
    return sql`select count(*)::int as n from ${name}
               where retired_at is null and origin ->> 'created_by' = 'bundle'`;
  }
  if ((SHRINK_RETIRING as readonly string[]).includes(table)) {
    return sql`select count(*)::int as n from ${name} where retired_at is null`;
  }
  return sql`select count(*)::int as n from ${name}`;
}

/**
 * shrink:results: the states whose results the file is short of, as a warning in the detail. A load
 * never removes a result (T-results), so the edition is taken. Both sides count the results of live
 * offices alone: those of an office that is gone stay in the table and are in no file.
 */
async function resultsShortGate(db: Db, bundleId: string): Promise<GateResult> {
  // index: bundle_rows_key; offices_source_key_key
  const states = await db.execute<{ state: string; staged: number; live: number }>(
    sql`with live as (
          select j.state, count(*)::int as n
          from results r
          join offices o on o.id = r.office_id and o.retired_at is null
          join jurisdictions j on j.id = o.jurisdiction_id
          group by j.state
        ), staged as (
          select j.state, count(*)::int as n
          from staging.bundle_rows r
          join offices o on o.source_key = r.data ->> 'office_key' and o.retired_at is null
          join jurisdictions j on j.id = o.jurisdiction_id
          where r.bundle_id = ${bundleId}::uuid and r.file = 'results'
          group by j.state
        )
        select live.state, coalesce(staged.n, 0) as staged, live.n as live
        from live left join staged on staged.state = live.state
        where live.n - coalesce(staged.n, 0) > ${RESULTS_SHORT_MIN_ROWS}
          and coalesce(staged.n, 0) * 100 < live.n * ${SHRINK_MIN_PERCENT}
        order by live.state`,
    'objects',
  );
  // Every state is named: there are fewer of them than fill the detail.
  const short = states.map(({ state, staged, live }) => resultsShortEntry(state, staged, live));
  return {
    name: 'shrink:results',
    passed: true,
    detail: short.length === 0 ? null : `warning: ${short.join(', ')}`.slice(0, DETAIL_MAX_CHARS),
  };
}

async function shrinkGates(
  db: Db,
  bundleId: string,
  files: readonly string[],
): Promise<GateResult[]> {
  const results: GateResult[] = [];
  for (const table of [...SHRINK_RETIRING, ...SHRINK_ALL_ROWS]) {
    if (!files.includes(table)) {
      continue; // an absent file leaves its table untouched
    }
    if (SHRINK_WARNS_ONLY.has(table)) {
      results.push(await resultsShortGate(db, bundleId));
      continue;
    }
    // index: bundle_rows_key
    const staged = await count(
      db,
      sql`select count(*)::int as n from staging.bundle_rows where bundle_id = ${bundleId}::uuid and file = ${table}`,
    );
    const live = await count(db, liveCountQuery(table));
    if (live === 0) {
      continue;
    }
    const name = `shrink:${table}`;
    results.push(
      staged * 100 >= live * SHRINK_MIN_PERCENT
        ? passed(name)
        : failed(name, `rows ${String(staged)} of live ${String(live)}`),
    );
  }
  return results;
}

/** A key field of a staged file and the file its key names (PIPE-loader-gates). */
type Reference = { file: FullFile | SideFile; field: string; target: FullFile; nullable: boolean };

const REFERENCES: readonly Reference[] = [
  { file: 'jurisdictions', field: 'parent_key', target: 'jurisdictions', nullable: true },
  { file: 'jurisdictions', field: 'successor_key', target: 'jurisdictions', nullable: true },
  { file: 'districts', field: 'jurisdiction_key', target: 'jurisdictions', nullable: false },
  { file: 'district_registrations', field: 'district_key', target: 'districts', nullable: false },
  { file: 'district_fallbacks', field: 'district_key', target: 'districts', nullable: false },
  { file: 'district_fallbacks', field: 'via_district_key', target: 'districts', nullable: false },
  { file: 'offices', field: 'district_key', target: 'districts', nullable: false },
  { file: 'offices', field: 'jurisdiction_key', target: 'jurisdictions', nullable: false },
  { file: 'office_powers', field: 'office_key', target: 'offices', nullable: false },
  { file: 'elections', field: 'office_key', target: 'offices', nullable: false },
  { file: 'officeholders', field: 'office_key', target: 'offices', nullable: false },
  { file: 'filing_tracks', field: 'election_key', target: 'elections', nullable: false },
  { file: 'person_aliases', field: 'person_key', target: 'people', nullable: false },
  { file: 'officeholders', field: 'person_key', target: 'people', nullable: false },
  { file: 'results', field: 'office_key', target: 'offices', nullable: false },
  { file: 'results', field: 'election_key', target: 'elections', nullable: true },
  { file: 'forms', field: 'jurisdiction_key', target: 'jurisdictions', nullable: true },
  { file: 'elector_contests', field: 'office_key', target: 'offices', nullable: false },
  { file: 'elector_contests', field: 'election_key', target: 'elections', nullable: true },
  {
    file: 'legislative_committees',
    field: 'parent_key',
    target: 'legislative_committees',
    nullable: true,
  },
  {
    file: 'committee_memberships',
    field: 'committee_key',
    target: 'legislative_committees',
    nullable: false,
  },
  { file: 'committee_memberships', field: 'person_key', target: 'people', nullable: false },
  { file: 'office_pay_years', field: 'office_key', target: 'offices', nullable: false },
  // A resolution names an office of this bundle (PIPE-loader-field-reports).
  { file: 'field_report_resolutions', field: 'office_key', target: 'offices', nullable: false },
];

/** The live tables a reference can resolve against when its target file is absent. */
const LIVE_TARGETS = {
  jurisdictions: 'jurisdictions',
  districts: 'districts',
  offices: 'offices',
  elections: 'elections',
  people: 'people',
  legislative_committees: 'legislative_committees',
} as const;

function liveTarget(target: FullFile): (typeof LIVE_TARGETS)[keyof typeof LIVE_TARGETS] {
  if (!(target in LIVE_TARGETS)) {
    throw new RangeError('No live table for this reference target.');
  }
  return LIVE_TARGETS[target as keyof typeof LIVE_TARGETS];
}

/** The files left out as unchanged, and the load's Pacific/Pago_Pago day (D-1135). */
type LeftOut = { readonly names: ReadonlySet<string>; readonly today: string };

/**
 * Whether the live row `t` is one the unchanged file has: a file's rows are live, but for the offices
 * of a government that has ended, which a load retires while the file still has them (D-1111).
 */
function inUnchangedFile(target: FullFile, today: string): SQL {
  return target === 'offices'
    ? sql`and (t.retired_at is null
               or exists (select 1 from jurisdictions j
                          where j.id = t.jurisdiction_id and j.ended_on <= ${today}::date))`
    : sql`and t.retired_at is null`;
}

function unresolvedQuery(
  bundleId: string,
  ref: Reference,
  targetStaged: boolean,
  limit: number,
  leftOut: LeftOut,
): SQL {
  const known = leftOut.names.has(ref.target) ? inUnchangedFile(ref.target, leftOut.today) : sql``;
  const notNull = ref.nullable ? sql`and r.data ->> ${ref.field} is not null` : sql``;
  const resolves = targetStaged
    ? // index: bundle_rows_key
      sql`select 1 from staging.bundle_rows t
          where t.bundle_id = ${bundleId}::uuid and t.file = ${ref.target}
            and t.source_key = r.data ->> ${ref.field}`
    : // index: <table>_source_key_key
      sql`select 1 from ${sql.identifier(liveTarget(ref.target))} t
          where t.source_key = r.data ->> ${ref.field} ${known}`;
  // index: bundle_rows_key
  return sql`select r.line from staging.bundle_rows r
             where r.bundle_id = ${bundleId}::uuid and r.file = ${ref.file} ${notNull}
               and not exists (${resolves})
             order by r.line
             limit ${limit}`;
}

/** Fallback rows whose district is exact, or whose via district is not (T-district_fallbacks). */
function fallbackQualityQuery(
  bundleId: string,
  field: 'district_key' | 'via_district_key',
  districtsStaged: boolean,
  limit: number,
): SQL {
  const wrong = field === 'district_key' ? sql`= 'exact'` : sql`<> 'exact'`;
  const target = districtsStaged
    ? // index: bundle_rows_key
      sql`select 1 from staging.bundle_rows t
          where t.bundle_id = ${bundleId}::uuid and t.file = 'districts'
            and t.source_key = r.data ->> ${field} and t.data ->> 'geometry_quality' ${wrong}`
    : // index: districts_source_key_key
      sql`select 1 from districts t where t.source_key = r.data ->> ${field} and t.geometry_quality ${wrong}`;
  // index: bundle_rows_key
  return sql`select r.line from staging.bundle_rows r
             where r.bundle_id = ${bundleId}::uuid and r.file = 'district_fallbacks'
               and exists (${target})
             order by r.line
             limit ${limit}`;
}

/**
 * Campaign links whose subject_key names a person that is neither staged nor live (D-945). A
 * `filing:` key never fails here: one not yet in candidacy_filings is skipped and counted by the upsert.
 */
function campaignSubjectQuery(bundleId: string, peopleStaged: boolean, limit: number): SQL {
  const staged = peopleStaged
    ? // index: bundle_rows_key
      sql`and not exists (select 1 from staging.bundle_rows t
                          where t.bundle_id = ${bundleId}::uuid and t.file = 'people'
                            and t.source_key = r.data ->> 'subject_key')`
    : sql``;
  // index: bundle_rows_key; people_source_key_key
  return sql`select r.line from staging.bundle_rows r
             where r.bundle_id = ${bundleId}::uuid and r.file = 'campaign_links'
               and not starts_with(r.data ->> 'subject_key', 'filing:')
               ${staged}
               and not exists (select 1 from people p where p.source_key = r.data ->> 'subject_key')
             order by r.line
             limit ${limit}`;
}

async function referencesGate(
  db: Db,
  bundleId: string,
  files: readonly string[],
  report: StageReport,
  leftOut: LeftOut,
): Promise<GateResult> {
  const entries: string[] = [];
  for (const ref of REFERENCES) {
    if (entries.length >= DETAIL_ENTRIES || !files.includes(ref.file)) {
      continue;
    }
    const found = await lines(
      db,
      unresolvedQuery(
        bundleId,
        ref,
        files.includes(ref.target),
        DETAIL_ENTRIES - entries.length,
        leftOut,
      ),
    );
    entries.push(...found.map((line) => `${ref.file}:${String(line)} ${ref.field}`));
  }
  if (files.includes('district_fallbacks')) {
    for (const field of ['district_key', 'via_district_key'] as const) {
      if (entries.length >= DETAIL_ENTRIES) {
        break;
      }
      const found = await lines(
        db,
        fallbackQualityQuery(
          bundleId,
          field,
          files.includes('districts'),
          DETAIL_ENTRIES - entries.length,
        ),
      );
      entries.push(...found.map((line) => `district_fallbacks:${String(line)} ${field}`));
    }
  }
  if (files.includes('campaign_links') && entries.length < DETAIL_ENTRIES) {
    const found = await lines(
      db,
      campaignSubjectQuery(bundleId, files.includes('people'), DETAIL_ENTRIES - entries.length),
    );
    entries.push(...found.map((line) => `campaign_links:${String(line)} subject_key`));
  }
  entries.push(
    ...report.duplicateKeys.map((ref) => `${ref.file}:${String(ref.line)} duplicate key`),
  );
  return gate('references', entries);
}

async function referenceIdsGate(
  db: Db,
  bundleId: string,
  files: readonly string[],
): Promise<GateResult> {
  const entries: string[] = [];
  if (files.includes('offices')) {
    // index: bundle_rows_key; office_types_pkey
    const found = await lines(
      db,
      sql`select r.line from staging.bundle_rows r
          where r.bundle_id = ${bundleId}::uuid and r.file = 'offices'
            and not exists (select 1 from office_types t where t.id = r.data ->> 'office_type_id')
          order by r.line
          limit ${DETAIL_ENTRIES}`,
    );
    entries.push(...found.map((line) => `offices:${String(line)} office_type_id`));
  }
  if (files.includes('office_powers') && entries.length < DETAIL_ENTRIES) {
    // index: bundle_rows_key; powers_pkey
    const found = await lines(
      db,
      sql`select r.line from staging.bundle_rows r
          where r.bundle_id = ${bundleId}::uuid and r.file = 'office_powers'
            and not exists (select 1 from powers t where t.id = r.data ->> 'power_id')
          order by r.line
          limit ${DETAIL_ENTRIES - entries.length}`,
    );
    entries.push(...found.map((line) => `office_powers:${String(line)} power_id`));
  }
  if (files.includes('power_phrases') && entries.length < DETAIL_ENTRIES) {
    // A phrases row whose power id does not exist rejects the bundle (T-powers).
    // index: bundle_rows_key; powers_pkey
    const found = await lines(
      db,
      sql`select r.line from staging.bundle_rows r
          where r.bundle_id = ${bundleId}::uuid and r.file = 'power_phrases'
            and not exists (select 1 from powers t where t.id = r.data ->> 'power_id')
          order by r.line
          limit ${DETAIL_ENTRIES - entries.length}`,
    );
    entries.push(...found.map((line) => `power_phrases:${String(line)} power_id`));
  }
  if (files.includes('forms') && entries.length < DETAIL_ENTRIES) {
    // index: bundle_rows_key; office_types_pkey
    const found = await lines(
      db,
      sql`select r.line from staging.bundle_rows r
          where r.bundle_id = ${bundleId}::uuid and r.file = 'forms'
            and r.data ->> 'office_type_id' is not null
            and not exists (select 1 from office_types t where t.id = r.data ->> 'office_type_id')
          order by r.line
          limit ${DETAIL_ENTRIES - entries.length}`,
    );
    entries.push(...found.map((line) => `forms:${String(line)} office_type_id`));
  }
  return gate('reference_ids', entries);
}

async function deadlinesGate(
  db: Db,
  bundleId: string,
  files: readonly string[],
): Promise<GateResult> {
  if (!files.includes('filing_tracks')) {
    return passed('deadlines_before_elections');
  }
  // ISO dates (YYYY-MM-DD, the row schema's form) order as text exactly as they order as dates, and
  // a text comparison cannot fail on a malformed day. A null makes the comparison null: no failure.
  const election = files.includes('elections')
    ? // index: bundle_rows_key
      sql`select e.data ->> 'election_date' as election_date from staging.bundle_rows e
          where e.bundle_id = ${bundleId}::uuid and e.file = 'elections'
            and e.source_key = t.data ->> 'election_key'
          limit 1`
    : // index: elections_source_key_key
      sql`select e.election_date::text as election_date from elections e
          where e.source_key = t.data ->> 'election_key'`;
  // index: bundle_rows_key
  const found = await lines(
    db,
    sql`select t.line from staging.bundle_rows t
        cross join lateral (${election}) e
        where t.bundle_id = ${bundleId}::uuid and t.file = 'filing_tracks'
          and ((t.data ->> 'closes_on') > e.election_date
            or (t.data ->> 'opens_on') > (t.data ->> 'closes_on')
            or (t.data ->> 'petition_due') > e.election_date)
        order by t.line
        limit ${DETAIL_ENTRIES}`,
  );
  return gate(
    'deadlines_before_elections',
    found.map((line) => `filing_tracks:${String(line)}`),
  );
}

/** shrink:<table> entries, references, reference_ids and deadlines_before_elections, in that order. */
export async function sqlGates(
  db: Db,
  bundleId: string,
  files: readonly string[],
  report: StageReport = {
    rows: {},
    deferred: {},
    checksumFailures: [],
    schemaFailures: [],
    personalData: [],
    contactPoints: [],
    leftOut: {},
    refusedRows: {},
    duplicateKeys: [],
  },
  kind: 'full' | 'filings' = 'full',
  leftOut: LeftOut = { names: new Set(), today: '' },
): Promise<GateResult[]> {
  if (kind === 'filings') {
    // A filings bundle runs no shrink gate and has no reference ids or tracks; its rows'
    // only key-like field, office_hint, may name an unknown office (PIPE-loader-gates).
    return [await referencesGate(db, bundleId, files, report, leftOut)];
  }
  return [
    ...(await shrinkGates(db, bundleId, files)),
    await referencesGate(db, bundleId, files, report, leftOut),
    await referenceIdsGate(db, bundleId, files),
    await deadlinesGate(db, bundleId, files),
  ];
}

/** geometry (D-208, B-geometry): exact districts have both shapes, staged or loaded with the same hash; no other has any; hashes agree. */
export async function geometryGate(db: Db, bundleId: string): Promise<GateResult> {
  const entries: string[] = [];
  // index: bundle_rows_key; district_geometry_pkey; districts_source_key_key; district_parts_district
  const exactMissing = await lines(
    db,
    sql`select d.line from staging.bundle_rows d
        where d.bundle_id = ${bundleId}::uuid and d.file = 'districts'
          and d.data ->> 'geometry_quality' = 'exact'
          and not exists (select 1 from staging.district_geometry g
                          where g.bundle_id = d.bundle_id and g.source_key = d.source_key
                            and g.lookup_geom is not null and g.display_geom is not null
                            and g.geom_hash = d.data ->> 'geom_hash')
          and not exists (select 1 from districts l
                          where l.source_key = d.source_key and l.geom is not null
                            and l.geom_hash = d.data ->> 'geom_hash'
                            and exists (select 1 from district_parts p where p.district_id = l.id))
        order by d.line
        limit ${DETAIL_ENTRIES}`,
  );
  entries.push(...exactMissing.map((line) => `districts:${String(line)} a`));
  // index: bundle_rows_key; district_geometry_pkey
  const approximateWithShape = await lines(
    db,
    sql`select d.line from staging.bundle_rows d
        join staging.district_geometry g on g.bundle_id = d.bundle_id and g.source_key = d.source_key
        where d.bundle_id = ${bundleId}::uuid and d.file = 'districts'
          and d.data ->> 'geometry_quality' <> 'exact'
          and (g.lookup_geom is not null or g.display_geom is not null)
        order by d.line
        limit ${DETAIL_ENTRIES}`,
  );
  entries.push(...approximateWithShape.map((line) => `districts:${String(line)} b`));
  // index: district_geometry_pkey; bundle_rows_key
  const hashDiffers = await lines(
    db,
    sql`select d.line from staging.district_geometry g
        join staging.bundle_rows d on d.bundle_id = g.bundle_id and d.file = 'districts' and d.source_key = g.source_key
        where g.bundle_id = ${bundleId}::uuid and g.geom_hash <> d.data ->> 'geom_hash'
        order by d.line
        limit ${DETAIL_ENTRIES}`,
  );
  entries.push(...hashDiffers.map((line) => `districts:${String(line)} c`));
  return gate('geometry', entries);
}

/**
 * assets (PIPE-loader-assets): every asset a staged row references is listed in the
 * manifest; every listed asset not yet in the media store is read, its hash and format checked and,
 * for a photo, decoded and re-encoded (the result is discarded: nothing is written here).
 */
export async function assetsGate(
  db: Db,
  reader: BundleReader,
  manifest: BundleManifest,
  bundleId: string,
  media: MediaAssetWriter,
): Promise<{ gate: GateResult; assets: AssetRef[] }> {
  const entries: string[] = [];
  // index: bundle_rows_key
  const referenced = await db.execute<{ line: number; asset: string | null }>(
    sql`select r.line, r.data -> 'photo' ->> 'asset' as asset from staging.bundle_rows r
        where r.bundle_id = ${bundleId}::uuid and r.file = 'people'
          and jsonb_typeof(r.data -> 'photo') = 'object'
        order by r.line`,
    'objects',
  );
  const listed = new Map(
    manifest.assets
      .filter((asset) => asset.kind === 'photo')
      .map((asset) => [posix.normalize(asset.path), asset] as const),
  );
  const used = new Map<string, (typeof manifest.assets)[number]>();
  for (const row of referenced) {
    const asset = row.asset === null ? undefined : listed.get(posix.normalize(row.asset));
    if (asset === undefined) {
      entries.push(`people:${String(row.line)} asset not listed`);
      continue;
    }
    used.set(asset.sha256, asset);
  }
  // A form's asset is a listed PDF whose hash is the row's (PIPE-loader-gates `assets`).
  // index: bundle_rows_key
  const forms = await db.execute<{ line: number; asset: string; sha256: string }>(
    sql`select r.line, r.data ->> 'asset' as asset, r.data ->> 'sha256' as sha256
        from staging.bundle_rows r
        where r.bundle_id = ${bundleId}::uuid and r.file = 'forms'
        order by r.line`,
    'objects',
  );
  const listedForms = new Map(
    manifest.assets
      .filter((asset) => asset.kind === 'form' && asset.content_type === 'application/pdf')
      .map((asset) => [posix.normalize(asset.path), asset] as const),
  );
  for (const row of forms) {
    const asset = listedForms.get(posix.normalize(row.asset));
    if (asset?.sha256 !== row.sha256) {
      entries.push(`forms:${String(row.line)} asset not listed`);
      continue;
    }
    used.set(asset.sha256, asset);
  }
  const assets: AssetRef[] = [];
  for await (const { asset, mediaKey, present } of assetPresence(used.values(), media.store)) {
    assets.push({
      kind: asset.kind,
      sha256: asset.sha256,
      path: asset.path,
      bytes: asset.bytes,
      mediaKey,
      present,
    });
    // The file's name is its content hash: a path that names another hash, or another kind, fails.
    const named = assetShaFromPath(asset.path);
    if (named?.kind !== asset.kind || named.sha256 !== asset.sha256) {
      entries.push(`${asset.kind} ${asset.sha256}`);
      continue;
    }
    if (present) {
      continue; // verified when it was first written; its name is its content hash
    }
    if (!(await assetReadable(reader, asset, media))) {
      entries.push(`${asset.kind} ${asset.sha256}`);
    }
  }
  return { gate: gate('assets', entries), assets };
}

async function assetReadable(
  reader: BundleReader,
  asset: BundleManifest['assets'][number],
  media: MediaAssetWriter,
): Promise<boolean> {
  let bytes: Uint8Array;
  try {
    bytes = await reader.bytes(asset.path, { sha256: asset.sha256, bytes: asset.bytes });
  } catch (error) {
    if (error instanceof BundleChecksumError) {
      return false;
    }
    throw error;
  }
  if (!assetFormatOk(asset.kind, bytes)) {
    return false;
  }
  if (asset.kind === 'photo') {
    try {
      await media.reencodePhoto(bytes);
    } catch {
      // An undecodable photo rejects the bundle before anything is written.
      return false;
    }
  }
  return true;
}
