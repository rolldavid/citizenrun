// `pnpm pipeline office-coverage`: the office-coverage report of one pinned edition. Reads only
// immutable bundle versions, the edition's coverage report and, with a baseline, an earlier report
// of this command; writes only under reports/office-coverage/. Loads nothing, seeds nothing, moves
// no pointer and sends nothing to anyone. Stream each file once. Measure one state at a time.
// A missing or moved input makes the part it feeds incomplete.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  BCampaignLinkSchema,
  BElectionSchema,
  BFilingSchema,
  BFilingTrackSchema,
  BFinanceReportDeadlineSchema,
  BFormSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BUNDLE_SCHEMA_REVISION,
  BundleManifestSchema,
  BundlePointerSchema,
  FILE_FIRST_REVISION,
  subjectFilingKey,
} from '@citizenrun/shared';
import type { BundleFileName, BundleManifest } from '@citizenrun/shared';
import {
  BMoneyPersonCycleSchema,
  BRecordBodyMemberSchema,
  KindManifestSchema,
} from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { runPlanTemplate } from '@citizenrun/rules';
import { z } from 'zod';
import { CoverageStatsSchema } from '../../../bundle/coverage.ts';
import type { CoverageStats } from '../../../bundle/coverage.ts';
import { BucketJsonError, bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import { dataDir } from '../../../lib/paths.ts';
import { checkoutSha } from '../../../lib/run-record.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { loadOfficeTypeLevels } from '../../coverage-diff.ts';
import {
  CATALOG_ENTRIES,
  CATALOG_REVISION,
  REQUIREMENTS,
  buildManifest,
  classifyLeaves,
  manifestText,
  projectionLeaves,
} from '../catalog/index.ts';
import type { TemplateLookup } from './adapt.ts';
import { compareReports } from './compare.ts';
import { reportIdOf, reportKeys } from './keys.ts';
import { measureScope } from './measure.ts';
import type { ScopeRows } from './measure.ts';
import { StateIndex, partitionRows } from './partition.ts';
import type { StateRows } from './partition.ts';
import { InputIncomplete, manifestDigestNow, readManifest } from './reader.ts';
import type { ManifestFile, ReadManifest } from './reader.ts';
import {
  ComparisonSchema,
  EDITION_KINDS,
  HORIZON_DAYS,
  READER_VERSION,
  StateReportSchema,
  SummarySchema,
} from './schema.ts';
import type {
  Comparison,
  Edition,
  EditionKind,
  Incomplete,
  KindPin,
  Scope,
  StateReport,
  Summary,
} from './schema.ts';
/** How one kind of the edition is chosen. */
export type KindRequest =
  | { readonly from: 'version'; readonly version: string }
  | { readonly from: 'pointer' }
  | { readonly from: 'absent' };

export type OfficeCoverageOptions = {
  readonly kinds: Readonly<Record<EditionKind, KindRequest>>;
  readonly scope: Scope;
  /** The instant the report measures at; the newest pinned manifest's `created_at` by default. */
  readonly asOf?: string;
  /** An earlier report of this command to compare with. */
  readonly baseline?: string;
  /** A local folder the report's files are also written to. */
  readonly out?: string;
  /** The checkout's commit; read from git by default. */
  readonly appSha?: string | null;
  readonly dataDir?: string;
  readonly templateFor?: TemplateLookup;
};

export type OfficeCoverageResult = {
  readonly summary: Summary;
  readonly states: readonly StateReport[];
  readonly comparison: Comparison | null;
  /** Every key written, in write order. */
  readonly keys: readonly string[];
};

/** Pinned kinds that cannot be read together; nothing is written. */
export class EditionIncompatible extends Error {
  override readonly name = 'EditionIncompatible';
  readonly reasons: readonly string[];

  constructor(reasons: readonly string[]) {
    super(`the edition's kinds do not read together: ${reasons.join(', ')}`);
    this.reasons = reasons;
  }
}

/** Joins whose cells the pipeline cannot attest; they read unmeasured, never missing. */
export const UNSUPPORTED_JOINS: readonly string[] = [
  'record.pointer:api_coverage_gate',
  'funding.pointer:api_coverage_gate',
  'support.action:app_tool_gate',
  'candidacy:person',
  'run.documents:filing_method',
];

/** Measurements this reader does not make yet; their cells and figures stay unmeasured. */
export const DEFERRED: Summary['deferred'] = [
  { item: 'discovery.expected_universe' },
  { item: 'run.filing_method' },
  { item: 'records.label_queue' },
  { item: 'delay.observation_to_load' },
  { item: 'delay.publication_to_observation' },
  { item: 'visibility.api_and_screen' },
];

/** The full-bundle files the report reads, and whether each is required at every revision. */
const FULL_FILES: readonly BundleFileName[] = [
  'jurisdictions',
  'offices',
  'elections',
  'filing_tracks',
  'officeholders',
  'people',
  'forms',
  'finance_report_deadlines',
  'filings',
  'campaign_links',
];

type Pinned = {
  readonly full: ReadManifest<BundleManifest> | null;
  readonly filings: ReadManifest<BundleManifest> | null;
  readonly records: ReadManifest<KindManifest> | null;
  readonly money: ReadManifest<KindManifest> | null;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The SHA-256 of the catalog's projection manifest, which changes with any leaf or entry. */
export function catalogDigest(): string {
  return sha256(manifestText(buildManifest(classifyLeaves(projectionLeaves(), CATALOG_ENTRIES))));
}

function fullFiles(manifest: BundleManifest): ManifestFile[] {
  return manifest.files.map((file) => ({
    name: file.name,
    part: file.state ?? '',
    path: file.path,
    sha256: file.sha256,
    bytes: file.bytes,
    rows: file.rows,
  }));
}

function kindFiles(manifest: KindManifest): ManifestFile[] {
  return manifest.files.map((file) => ({
    name: file.name,
    part: file.part,
    path: file.path,
    sha256: file.sha256,
    bytes: file.bytes,
    rows: file.rows,
  }));
}

async function resolveFullKind(
  bucket: DataBucket,
  kind: 'full' | 'filings',
  request: KindRequest,
): Promise<{ read: ReadManifest<BundleManifest> | null; pin: KindPin }> {
  if (request.from === 'absent') {
    return { read: null, pin: { status: 'absent' } };
  }
  let version: string;
  if (request.from === 'pointer') {
    let pointer;
    try {
      pointer = await bucket.getJson(bucketKeys.pointer(kind), BundlePointerSchema);
    } catch (error) {
      if (error instanceof BucketJsonError) {
        return {
          read: null,
          pin: { status: 'missing', version: 'pointer', code: 'manifest_invalid' },
        };
      }
      throw error;
    }
    if (pointer === null || pointer.kind !== kind) {
      return {
        read: null,
        pin: { status: 'missing', version: 'pointer', code: 'manifest_missing' },
      };
    }
    version = pointer.version;
  } else {
    version = request.version;
  }
  try {
    const read = await readManifest(bucket, version, BundleManifestSchema, `${kind}:manifest`);
    if (read.manifest.kind !== kind) {
      return { read: null, pin: { status: 'missing', version, code: 'manifest_moved' } };
    }
    return { read, pin: pinOf(read, request.from === 'pointer' ? 'pointer' : 'version', []) };
  } catch (error) {
    if (error instanceof InputIncomplete) {
      return { read: null, pin: { status: 'missing', version, code: error.code } };
    }
    throw error;
  }
}

async function resolveKindBundle(
  bucket: DataBucket,
  kind: 'records' | 'money',
  request: KindRequest,
): Promise<{ read: ReadManifest<KindManifest> | null; pin: KindPin }> {
  if (request.from !== 'version') {
    // Kind bundles are read only at an explicit version.
    return { read: null, pin: { status: 'absent' } };
  }
  try {
    const read = await readManifest(
      bucket,
      request.version,
      KindManifestSchema,
      `${kind}:manifest`,
    );
    if (read.manifest.kind !== kind) {
      return {
        read: null,
        pin: { status: 'missing', version: request.version, code: 'manifest_moved' },
      };
    }
    return { read, pin: pinOf(read, 'version', []) };
  } catch (error) {
    if (error instanceof InputIncomplete) {
      return { read: null, pin: { status: 'missing', version: request.version, code: error.code } };
    }
    throw error;
  }
}

function pinOf(
  read: ReadManifest<BundleManifest | KindManifest>,
  from: 'version' | 'pointer',
  files: readonly ManifestFile[],
): KindPin {
  return {
    status: 'pinned',
    version: read.manifest.version,
    resolved_from: from,
    manifest_sha256: read.sha256,
    schema_revision: read.manifest.schema_revision,
    git_sha: read.manifest.git_sha,
    created_at: read.manifest.created_at,
    files: files.map((file) => ({
      name: file.name,
      part: file.part,
      sha256: file.sha256,
      bytes: file.bytes,
      rows: file.rows,
    })),
  };
}

/** The pin with the files the report reads from it, in manifest order. */
function withFiles(
  pin: KindPin,
  files: readonly ManifestFile[],
  names: readonly string[],
): KindPin {
  if (pin.status !== 'pinned') return pin;
  return {
    ...pin,
    files: files
      .filter((file) => names.includes(file.name))
      .map((file) => ({
        name: file.name,
        part: file.part,
        sha256: file.sha256,
        bytes: file.bytes,
        rows: file.rows,
      })),
  };
}

/** Why the pinned kinds cannot be read together. */
function incompatibilities(pinned: Pinned, asOf: string | undefined): string[] {
  const reasons: string[] = [];
  const all = [
    ['full', pinned.full],
    ['filings', pinned.filings],
    ['records', pinned.records],
    ['money', pinned.money],
  ] as const;
  for (const [kind, read] of all) {
    if (read === null) continue;
    if (read.manifest.schema_revision > BUNDLE_SCHEMA_REVISION) {
      reasons.push(`${kind}:revision_newer_than_reader`);
    }
    if (asOf !== undefined && read.manifest.created_at > asOf) {
      reasons.push(`${kind}:created_after_as_of`);
    }
  }
  if (
    pinned.full !== null &&
    pinned.filings !== null &&
    pinned.full.manifest.schema_revision !== pinned.filings.manifest.schema_revision
  ) {
    reasons.push('filings:revision_differs_from_full');
  }
  return reasons;
}

const ByState = z.looseObject({ state: z.string() });
const ByKey = z.looseObject({ source_key: z.string() });
const ByJurisdiction = z.looseObject({ jurisdiction_key: z.string() });
const ByOffice = z.looseObject({ office_key: z.string() });
const ByElection = z.looseObject({ election_key: z.string() });
const ByNullableOffice = z.looseObject({ office_key: z.string().nullable() });
const BySubject = z.looseObject({ subject_key: z.string() });

/** The files of `name`, or null when the manifest's revision predates the file; unlisted otherwise is incomplete. */
function filesOf(
  manifest: BundleManifest,
  files: readonly ManifestFile[],
  name: BundleFileName,
  kind: 'full' | 'filings',
): ManifestFile[] | null {
  const found = files.filter((file) => file.name === name);
  if (found.length > 0) return found;
  if (FILE_FIRST_REVISION[name] > manifest.schema_revision) return null;
  throw new InputIncomplete('file_unlisted', `${kind}:${name}`);
}

/** Partition each verified table once. Only one state's uncompressed rows are measured at a time. */
async function prepareScopes(
  bucket: DataBucket,
  pinned: Pinned,
  scope: Scope,
  failures: Map<string, InputIncomplete>,
): Promise<(state: string) => ScopeRows> {
  const full = pinned.full;
  if (full === null) throw new InputIncomplete('manifest_missing', 'full:manifest');
  const states = new StateIndex();
  for (const state of scope.states) {
    if (!full.manifest.states.includes(state)) {
      failures.set(state, new InputIncomplete('file_unlisted', 'full:state:' + state));
    } else {
      states.add(state, [state]);
    }
  }
  const files = fullFiles(full.manifest);
  const read = async <L, T>(
    name: BundleFileName,
    filter: z.ZodType<L>,
    route: (row: L) => readonly string[],
    schema: z.ZodType<T>,
    visit?: (row: T, states: readonly string[]) => void,
    retain = true,
  ): Promise<StateRows<T> | null> => {
    const listed = filesOf(full.manifest, files, name, 'full');
    if (listed === null) return null;
    return partitionRows(
      bucket,
      full.key,
      listed,
      'full:' + name,
      failures,
      filter,
      route,
      schema,
      visit,
      retain,
    );
  };
  const required = <T>(rows: StateRows<T> | null, name: string): StateRows<T> => {
    if (rows === null) throw new InputIncomplete('file_unlisted', 'full:' + name);
    return rows;
  };
  const places = new StateIndex();
  const slugs = new StateIndex();
  const electionKeys = new StateIndex();
  const personKeys = new StateIndex();
  const filingKeys = new StateIndex();
  const wanted = scope.jurisdictions === null ? null : new Set(scope.jurisdictions);
  const jurisdictions = required(
    await read(
      'jurisdictions',
      z.looseObject({ source_key: z.string(), state: z.string() }),
      (row) => (wanted !== null && !wanted.has(row.source_key) ? [] : states.lookup(row.state)),
      BJurisdictionSchema,
      (row, owners) => {
        places.add(row.source_key, owners);
      },
    ),
    'jurisdictions',
  );
  const offices = required(
    await read(
      'offices',
      ByJurisdiction,
      (row) => places.lookup(row.jurisdiction_key),
      BOfficeSchema,
      (row, owners) => {
        slugs.add(row.slug, owners);
      },
    ),
    'offices',
  );
  places.clear();
  const elections = required(
    await read(
      'elections',
      ByOffice,
      (row) => slugs.lookup(row.office_key),
      BElectionSchema,
      (row, owners) => {
        electionKeys.add(row.source_key, owners);
      },
    ),
    'elections',
  );
  const tracks = required(
    await read(
      'filing_tracks',
      ByElection,
      (row) => electionKeys.lookup(row.election_key),
      BFilingTrackSchema,
    ),
    'filing_tracks',
  );
  electionKeys.clear();
  const holders = required(
    await read(
      'officeholders',
      ByOffice,
      (row) => slugs.lookup(row.office_key),
      BOfficeholderSchema,
      (row, owners) => {
        personKeys.add(row.person_key, owners);
      },
    ),
    'officeholders',
  );

  // Only the key of a named holder is used. Never retain the names themselves.
  const names = new Map<string, Set<string>>();
  required(
    await read(
      'people',
      ByKey,
      (row) => personKeys.lookup(row.source_key),
      BPersonSchema,
      (row, owners) => {
        if (row.name.trim() === '') return;
        for (const state of owners) {
          const keys = names.get(state) ?? new Set<string>();
          keys.add(row.source_key);
          names.set(state, keys);
        }
      },
      false,
    ),
    'people',
  );
  personKeys.clear();
  const byState = (row: { state: string }) => states.lookup(row.state);
  const forms = await read('forms', ByState, byState, BFormSchema);
  const financeReports = await read(
    'finance_report_deadlines',
    ByState,
    byState,
    BFinanceReportDeadlineSchema,
  );

  const indexFiling = (row: { filing_key: string }, owners: readonly string[]) => {
    filingKeys.add(row.filing_key, owners);
  };
  const filingPin = pinned.filings;
  const filingSource = filingPin === null ? 'full' : 'filings';
  const readFilings = async () => {
    if (filingPin === null) return read('filings', ByState, byState, BFilingSchema, indexFiling);
    const listed = filesOf(filingPin.manifest, fullFiles(filingPin.manifest), 'filings', 'filings');
    if (listed === null) throw new InputIncomplete('file_unlisted', 'filings:filings');
    return partitionRows(
      bucket,
      filingPin.key,
      listed,
      'filings:filings',
      failures,
      ByState,
      byState,
      BFilingSchema,
      indexFiling,
    );
  };
  const filings = await readFilings();
  const campaignLinks = await read(
    'campaign_links',
    BySubject,
    (row) => filingKeys.lookup(subjectFilingKey(row.subject_key)),
    BCampaignLinkSchema,
  );
  filingKeys.clear();

  const kindRows = async <T>(
    kind: 'records' | 'money',
    name: 'record_body_members' | 'money_person_cycles',
    schema: z.ZodType<T>,
  ): Promise<StateRows<T> | null> => {
    const pin = pinned[kind];
    if (pin === null) return null;
    const listed = kindFiles(pin.manifest).filter((file) => file.name === name);
    const input = kind + ':' + name;
    if (listed.length === 0) throw new InputIncomplete('file_unlisted', input);
    return partitionRows(
      bucket,
      pin.key,
      listed,
      input,
      failures,
      ByNullableOffice,
      (row) => slugs.lookup(row.office_key),
      schema,
    );
  };
  const recordMembers = await kindRows('records', 'record_body_members', BRecordBodyMemberSchema);
  const moneyCycles = await kindRows('money', 'money_person_cycles', BMoneyPersonCycleSchema);
  slugs.clear();
  return (state) => {
    const inputs: Record<string, number> = {};
    const namedPeople = names.get(state) ?? new Set<string>();
    const take = <T>(rows: StateRows<T> | null) => rows?.take(state, inputs) ?? null;
    const primary = {
      jurisdictions: jurisdictions.take(state, inputs),
      offices: offices.take(state, inputs),
      elections: elections.take(state, inputs),
      tracks: tracks.take(state, inputs),
      holders: holders.take(state, inputs),
    };
    inputs['full:people'] = namedPeople.size;
    return {
      state,
      wholeState: scope.jurisdictions === null,
      ...primary,
      namedPeople,
      forms: take(forms),
      financeReports: take(financeReports),
      filings:
        filings === null ? null : { source: filingSource, rows: filings.take(state, inputs) },
      campaignLinks: take(campaignLinks),
      recordMembers: take(recordMembers),
      moneyCycles: take(moneyCycles),
      inputs,
    };
  };
}

/** The edition's existing coverage report: null when the manifest names none. */
async function readCoverage(
  bucket: DataBucket,
  full: ReadManifest<BundleManifest> | null,
): Promise<{ stats: CoverageStats | null; incomplete: Incomplete | null }> {
  if (full === null || full.manifest.coverage_path === null) {
    return { stats: null, incomplete: null };
  }
  try {
    const stats = await bucket.getJson(
      bucketKeys.coverage(full.manifest.version),
      CoverageStatsSchema,
    );
    return stats === null
      ? { stats: null, incomplete: { input: 'coverage_report', code: 'report_missing' } }
      : { stats, incomplete: null };
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return { stats: null, incomplete: { input: 'coverage_report', code: 'report_invalid' } };
    }
    throw error;
  }
}

/** An earlier report of this command: its summary and state files, or null when any is missing. */
async function readBaseline(
  bucket: DataBucket,
  reportId: string,
): Promise<{ summary: Summary; states: Map<string, StateReport> } | null> {
  try {
    const summary = await bucket.getJson(reportKeys.summary(reportId), SummarySchema);
    if (summary === null) return null;
    const states = new Map<string, StateReport>();
    for (const entry of summary.states) {
      const report = await bucket.getJson(
        reportKeys.state(reportId, entry.state),
        StateReportSchema,
      );
      if (report === null) return null;
      states.set(entry.state, report);
    }
    return { summary, states };
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

function newest(instants: readonly string[]): string | null {
  return [...instants].sort().at(-1) ?? null;
}

/** Measures the edition and writes the report; throws EditionIncompatible before writing anything. */
export async function runOfficeCoverageReport(
  ctx: RunContext,
  opts: OfficeCoverageOptions,
): Promise<OfficeCoverageResult> {
  const bucket = ctx.bucket;
  const full = await resolveFullKind(bucket, 'full', opts.kinds.full);
  const filings = await resolveFullKind(bucket, 'filings', opts.kinds.filings);
  const records = await resolveKindBundle(bucket, 'records', opts.kinds.records);
  const money = await resolveKindBundle(bucket, 'money', opts.kinds.money);
  const pinned: Pinned = {
    full: full.read,
    filings: filings.read,
    records: records.read,
    money: money.read,
  };
  const reasons = incompatibilities(pinned, opts.asOf);
  if (reasons.length > 0) {
    throw new EditionIncompatible(reasons);
  }

  const asOf =
    opts.asOf ??
    newest(
      [pinned.full, pinned.filings, pinned.records, pinned.money]
        .filter((read) => read !== null)
        .map((read) => read.manifest.created_at),
    ) ??
    ctx.now.toISOString();
  const states = [...new Set(opts.scope.states)].sort(byteOrder);
  const scope: Scope = {
    states,
    jurisdictions:
      opts.scope.jurisdictions === null
        ? null
        : [...new Set(opts.scope.jurisdictions)].sort(byteOrder),
  };
  const fullManifest = pinned.full?.manifest ?? null;
  const edition: Edition = {
    reader_version: READER_VERSION,
    catalog_revision: CATALOG_REVISION,
    catalog_sha256: catalogDigest(),
    requirements: REQUIREMENTS.map((item) => item.id),
    app_sha: opts.appSha === undefined ? checkoutSha() : opts.appSha,
    as_of: asOf,
    horizon_days: HORIZON_DAYS,
    scope,
    kinds: {
      full:
        pinned.full === null
          ? full.pin
          : withFiles(full.pin, fullFiles(pinned.full.manifest), FULL_FILES),
      filings:
        pinned.filings === null
          ? filings.pin
          : withFiles(filings.pin, fullFiles(pinned.filings.manifest), ['filings']),
      records:
        pinned.records === null
          ? records.pin
          : withFiles(records.pin, kindFiles(pinned.records.manifest), ['record_body_members']),
      money:
        pinned.money === null
          ? money.pin
          : withFiles(money.pin, kindFiles(pinned.money.manifest), ['money_person_cycles']),
    },
    boundary_vintage: fullManifest?.geometry_version ?? null,
    datasets: Object.fromEntries(
      Object.entries(fullManifest?.datasets ?? {})
        .sort(([a], [b]) => byteOrder(a, b))
        .map(([id, dataset]) => [id, dataset.edition]),
    ),
    review_versions: {
      records_rule: pinned.records?.manifest.rule_version ?? null,
      records_rubric: pinned.records?.manifest.rubric_version ?? null,
    },
  };
  const reportId = reportIdOf(edition);

  // Every requested kind that could not be read makes every state incomplete.
  const missingKinds: Incomplete[] = EDITION_KINDS.flatMap((kind) => {
    const pin = edition.kinds[kind];
    return pin.status === 'missing' ? [{ input: `${kind}:manifest`, code: pin.code }] : [];
  });
  const globalIncomplete: Incomplete[] = [...missingKinds];
  const coverage = await readCoverage(bucket, pinned.full);
  if (coverage.incomplete !== null) globalIncomplete.push(coverage.incomplete);

  const levels = await loadOfficeTypeLevels(opts.dataDir ?? dataDir());
  const templateFor = opts.templateFor ?? runPlanTemplate;
  const stateReports: StateReport[] = [];
  const failures = new Map<string, InputIncomplete>();
  let takeRows: ((state: string) => ScopeRows) | undefined;
  if (missingKinds.length === 0 && states.length > 0) {
    try {
      takeRows = await prepareScopes(bucket, pinned, scope, failures);
    } catch (error) {
      if (!(error instanceof InputIncomplete)) throw error;
      // Keep the earliest failed dependency for each state.
      for (const state of states) if (!failures.has(state)) failures.set(state, error);
    }
  }
  for (const state of states) {
    if (missingKinds.length > 0) {
      stateReports.push(incompleteState(reportId, state, missingKinds));
      continue;
    }
    try {
      const failure = failures.get(state);
      if (failure !== undefined) throw failure;
      if (!takeRows) throw new Error('office coverage read did not complete');
      const rows = takeRows(state);
      const measured = measureScope(rows, {
        asOf: new Date(asOf),
        horizonDays: HORIZON_DAYS,
        levels,
        templateFor,
        coverageOffices: coverage.stats?.states[state]?.offices.total ?? null,
      });
      const seats = Object.fromEntries(
        Object.entries(measured.seats).sort(([a], [b]) => byteOrder(a, b)),
      );
      stateReports.push({
        version: 1,
        report_id: reportId,
        state,
        status: 'complete',
        incomplete: [],
        ledger: measured.ledger,
        seats,
        gaps: measured.gaps,
      });
    } catch (error) {
      if (error instanceof InputIncomplete) {
        stateReports.push(
          incompleteState(reportId, state, [{ input: error.input, code: error.code }]),
        );
        continue;
      }
      throw error;
    }
  }

  // An immutable version cannot change under the read; if a manifest did, nothing read is counted.
  for (const kind of EDITION_KINDS) {
    const read = pinned[kind];
    if (read === null) continue;
    if ((await manifestDigestNow(bucket, read.key)) !== read.sha256) {
      globalIncomplete.push({ input: `${kind}:manifest`, code: 'manifest_changed' });
    }
  }
  const changed = globalIncomplete.filter((item) => item.code === 'manifest_changed');
  const finalStates =
    changed.length === 0
      ? stateReports
      : stateReports.map((report) => incompleteState(reportId, report.state, changed));

  const keys: string[] = [];
  const written: { key: string; value: unknown }[] = [];
  for (const report of finalStates) {
    const key = reportKeys.state(reportId, report.state);
    await bucket.putJson(key, report, StateReportSchema);
    keys.push(key);
    written.push({ key, value: report });
    ctx.log.info('office_coverage.state', {
      state: report.state,
      status: report.status,
      offices: report.ledger?.discovery.offices ?? null,
      opportunities: report.ledger?.run.opportunities.total ?? null,
      routesSupported: report.ledger?.run.routes.supported ?? null,
    });
  }

  let comparison: Comparison | null = null;
  if (opts.baseline !== undefined) {
    const baseline = await readBaseline(bucket, opts.baseline);
    if (baseline === null) {
      globalIncomplete.push({ input: 'baseline', code: 'report_missing' });
    } else {
      const summaryForCompare = summaryOf(reportId, edition, finalStates, globalIncomplete);
      comparison = compareReports(baseline, {
        summary: summaryForCompare,
        states: new Map(finalStates.map((report) => [report.state, report])),
      });
    }
  }

  const summary = summaryOf(reportId, edition, finalStates, globalIncomplete);
  if (comparison !== null) {
    const key = reportKeys.comparison(reportId, comparison.before);
    await bucket.putJson(key, comparison, ComparisonSchema);
    keys.push(key);
    written.push({ key, value: comparison });
  }
  const summaryKey = reportKeys.summary(reportId);
  await bucket.putJson(summaryKey, summary, SummarySchema);
  keys.push(summaryKey);
  written.push({ key: summaryKey, value: summary });

  if (opts.out !== undefined) {
    for (const item of written) {
      const path = join(opts.out, item.key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, `${JSON.stringify(item.value, null, 2)}\n`);
    }
  }
  ctx.log.info('office_coverage.done', {
    states: finalStates.length,
    incompleteStates: finalStates.filter((report) => report.status === 'incomplete').length,
    status: summary.status,
    dryRun: bucket.dryRun,
  });
  return { summary, states: finalStates, comparison, keys };
}

function incompleteState(
  reportId: string,
  state: string,
  incomplete: readonly Incomplete[],
): StateReport {
  return {
    version: 1,
    report_id: reportId,
    state,
    status: 'incomplete',
    incomplete: [...incomplete],
    ledger: null,
    seats: null,
    gaps: null,
  };
}

function summaryOf(
  reportId: string,
  edition: Edition,
  states: readonly StateReport[],
  incomplete: readonly Incomplete[],
): Summary {
  const status =
    incomplete.length === 0 && states.every((report) => report.status === 'complete')
      ? 'complete'
      : 'incomplete';
  return {
    version: 1,
    report_id: reportId,
    status,
    incomplete: [...incomplete],
    edition,
    states: states.map((report) => ({
      state: report.state,
      status: report.status,
      key: reportKeys.state(reportId, report.state),
    })),
    unsupported_joins: [...UNSUPPORTED_JOINS],
    deferred: DEFERRED.map((item) => ({ ...item })),
  };
}

/** The lines the command prints: the report, its edition's versions and each state's counts. */
export function officeCoverageLines(result: OfficeCoverageResult): string[] {
  const { summary } = result;
  const versions = EDITION_KINDS.map((kind) => {
    const pin = summary.edition.kinds[kind];
    return `${kind}=${pin.status === 'pinned' ? pin.version : pin.status}`;
  }).join(' ');
  const lines = [
    `office-coverage: ${summary.report_id} ${summary.status}`,
    `edition: ${versions} as_of=${summary.edition.as_of}`,
  ];
  for (const report of result.states) {
    const ledger = report.ledger;
    if (ledger === null) {
      lines.push(
        `${report.state} incomplete ${report.incomplete.map((item) => `${item.input}:${item.code}`).join(',')}`,
      );
      continue;
    }
    const { run } = ledger;
    const links = run.official_links;
    const detail = links
      ? ` official_links=${String(links.matched)} official_links_supported=${String(links.supported)} official_links_additional=${String(links.additional)}`
      : '';
    lines.push(
      `${report.state} offices=${String(ledger.discovery.offices)} opportunities=${String(run.opportunities.total)} supported=${String(run.opportunities.by_status.supported)} routes=${String(run.routes.applicable)} routes_supported=${String(run.routes.supported)} cross_track_only=${String(run.opportunities.cross_track_only)}${detail}`,
    );
  }
  for (const item of summary.incomplete) {
    lines.push(`incomplete: ${item.input} ${item.code}`);
  }
  if (result.comparison !== null) {
    lines.push(
      `compared with ${result.comparison.before}: ${result.comparison.comparable ? 'comparable' : `not comparable (${result.comparison.reasons.join(',')})`}`,
    );
  }
  lines.push(`report: ${reportKeys.summary(summary.report_id)}`);
  return lines;
}
