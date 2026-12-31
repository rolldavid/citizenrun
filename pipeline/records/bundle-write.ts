// PIPE-records-bundle step 5: the byte-stable files in the load order, a measure part or a body
// with all its files or, when it has no row, with none, so a part not listed always means emptied
// (PC12B-48); a local body's measures in its own `legistar:<client>` part; the committee scope
// parts of every scope that has committees; the local bodies' datasets and credits; the bundle's
// ATTRIBUTION.md; and the manifest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND, BUNDLE_SCHEMA_REVISION, BUNDLE_SCHEMA_VERSION } from '@citizenrun/shared';
import {
  KindManifestSchema,
  RECORDS_FILE_PART,
  RECORDS_FILES_R7,
  RECORDS_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type {
  BIssueFamily,
  KindManifest,
  RecordsBundleFileName,
  RecordsFileName,
} from '@citizenrun/shared/kinds';
import { CLAIM_RULE_VERSION } from '@citizenrun/shared/record';
import { AttributionSourceMissing, LICENCE_PARAGRAPH } from '../bundle/attribution.ts';
import type { SourcesFile } from '../bundle/attribution.ts';
import { encodeFile } from '../bundle/files.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { REGISTER_FILES } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import type { StageMeta } from '../lib/runner.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { byteOrder } from './bundle-assemble.ts';
import type { FinalRows } from './bundle-assemble.ts';
import type { ServiceRows } from './bundle-rows.ts';

/** One encoded file of the bundle: its name, part, path and bytes. */
export type EncodedFile = {
  name: RecordsBundleFileName;
  part: string;
  path: string;
  bytes: Uint8Array;
  sha256: string;
  rows: number;
};

/** `<name>.ndjson.gz`, or `<name>/<part>.ndjson.gz` with `:` in the part written `_`. */
export function filePath(name: string, part: string): string {
  return part === '' ? `${name}.ndjson.gz` : `${name}/${part.replaceAll(':', '_')}.ndjson.gz`;
}

const LOCAL_PREFIX = 'legistar:';

/**
 * The measure parts of the local bodies (12a 7.1: `legistar:<client>`), one per local body of
 * `bodies.yaml` in `sort` order, so a body that carried nothing still has its empty parts.
 */
export function localMeasureParts(bodies: readonly RecordsBodyEntry[]): string[] {
  return [...bodies]
    .filter((body) => body.tier === 'local' && body.key.startsWith(LOCAL_PREFIX))
    .sort((a, b) => a.sort - b.sort || byteOrder(a.key, b.key))
    .map((body) => body.key);
}

/** `legistar:<client>` of a measure key that starts `legistar:`; null for any other key. */
export function localMeasurePart(measureKey: string): string | null {
  if (!measureKey.startsWith(LOCAL_PREFIX)) return null;
  const end = measureKey.indexOf(':', LOCAL_PREFIX.length);
  return end === -1 ? null : measureKey.slice(0, end);
}

/**
 * Each row's part: a measure-part row's is its measure's scope (or the scope whose output carried
 * the measure), or for a measure key that starts `legistar:` its client's part when `localParts`
 * holds it; a body-part row's is its body (a member vote's, its roll call's body). `unknown`
 * lists the rows with no part, which stop the publish.
 */
export function rowParts(
  rows: FinalRows,
  measureOrigin: ReadonlyMap<string, string>,
  localParts: ReadonlySet<string> = new Set(),
): { partOf: (file: RecordsFileName, row: unknown) => string | null; unknown: string[] } {
  const measureScope = new Map(measureOrigin);
  for (const measure of rows.measures) measureScope.set(measure.source_key, measure.scope);
  const rollCallBody = new Map(rows.roll_calls.map((r) => [r.source_key, r.body_key]));
  const measurePart = (measureKey: string): string | null => {
    if (measureKey.startsWith(LOCAL_PREFIX)) {
      const part = localMeasurePart(measureKey);
      return part !== null && localParts.has(part) ? part : null;
    }
    return measureScope.get(measureKey) ?? null;
  };
  const partOf = (file: RecordsFileName, row: unknown): string | null => {
    const r = row as Record<string, unknown>;
    switch (file) {
      case 'measures':
        return typeof r.source_key === 'string' && r.source_key.startsWith(LOCAL_PREFIX)
          ? measurePart(r.source_key)
          : typeof r.scope === 'string'
            ? r.scope
            : null;
      case 'measure_versions':
      case 'measure_labels':
      case 'measure_sponsors':
        return measurePart(String(r.measure_key));
      case 'roll_calls':
      case 'record_body_members':
      case 'position_claims':
        return typeof r.body_key === 'string' ? r.body_key : null;
      case 'member_votes':
        return rollCallBody.get(String(r.roll_call_key)) ?? null;
      case 'record_bodies':
      case 'issue_families':
      case 'person_quotes':
      case 'label_changes':
      case 'override_resolutions':
      case 'record_report_resolutions':
        return '';
    }
  };
  const unknown: string[] = [];
  for (const file of RECORDS_FILES_R7) {
    if (RECORDS_FILE_PART[file] === 'none') continue;
    for (const row of rows[file] as readonly { source_key: string }[]) {
      if (partOf(file, row) === null) unknown.push(`${file} ${row.source_key}`);
    }
  }
  return { partOf, unknown };
}

/** The rows of `rows` by part, each row asked for its part once. */
function byPart<T>(rows: readonly T[], partOf: (row: T) => string | null): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const part = partOf(row);
    if (part === null) continue;
    const found = out.get(part);
    if (found === undefined) out.set(part, [row]);
    else found.push(row);
  }
  return out;
}

/** The bodies of `bodies`, in their order, that have a body file among `files`. */
export function bodiesWithFiles(
  files: readonly Pick<EncodedFile, 'name' | 'part'>[],
  bodies: readonly string[],
): string[] {
  const listed = new Set(
    files.filter((file) => RECORDS_FILE_PART[file.name] === 'body').map((file) => file.part),
  );
  return bodies.filter((body) => listed.has(body));
}

/**
 * The files of the bundle in the load order: unparted files once, each measure-part file once per
 * scope in `scopes`' order then once per local part in `localParts`' order, and each body-part
 * file once per body in `bodies`' order; then the committee files once per scope of
 * `service.committeeScopes` (scope parts, 12a 7.1) and the attendance file once per body (body
 * parts). A body or a measure part comes with all its files, or with none when no file has a row
 * of it: the loader empties a part that is not listed. With no row of any body the first body
 * keeps its empty files, because a bundle names at least one body. Each file is sorted by
 * `source_key`, keys in schema order, gzip level 9 with a fixed header (PIPE-bundle-writer step
 * 10), so an unchanged part keeps its SHA-256.
 */
export function encodeRecordsFiles(
  rows: FinalRows,
  i: {
    scopes: readonly string[];
    bodies: readonly string[];
    partOf: (file: RecordsFileName, row: unknown) => string | null;
    localParts?: readonly string[];
    /** The committee and attendance rows; none when absent. */
    service?: ServiceRows;
  },
): EncodedFile[] {
  const out: EncodedFile[] = [];
  const grouped = new Map<RecordsFileName, Map<string, unknown[]>>();
  const filled = { measure: new Set<string>(), body: new Set<string>() };
  for (const name of RECORDS_FILES_R7) {
    const kind = RECORDS_FILE_PART[name];
    if (kind !== 'measure' && kind !== 'body') continue;
    const parts = byPart(rows[name] as readonly unknown[], (row) => i.partOf(name, row));
    grouped.set(name, parts);
    for (const part of parts.keys()) filled[kind].add(part);
  }
  const attendance = byPart(i.service?.member_attendance ?? [], (row) => {
    const body = (row as { body_key?: unknown }).body_key;
    return typeof body === 'string' ? body : null;
  });
  for (const body of attendance.keys()) filled.body.add(body);
  const measureParts = [...i.scopes, ...(i.localParts ?? [])].filter((part) =>
    filled.measure.has(part),
  );
  const withRows = i.bodies.filter((body) => filled.body.has(body));
  const bodies = withRows.length > 0 ? withRows : i.bodies.slice(0, 1);
  for (const name of RECORDS_FILES_R7) {
    const kind = RECORDS_FILE_PART[name];
    const parts = kind === 'none' ? [''] : kind === 'measure' ? measureParts : bodies;
    for (const part of parts) {
      const selected =
        kind === 'none' ? (rows[name] as readonly unknown[]) : (grouped.get(name)?.get(part) ?? []);
      const encoded = encodeFile(selected, RECORDS_ROW_SCHEMAS[name], name);
      out.push({ name, part, path: filePath(name, part), ...encoded });
    }
  }
  for (const name of ['record_committees', 'committee_seats'] as const) {
    const all = i.service?.[name] ?? [];
    for (const scope of i.service?.committeeScopes ?? []) {
      const selected = all.filter((entry) => entry.scope === scope).map((entry) => entry.row);
      const encoded = encodeFile(selected, RECORDS_ROW_SCHEMAS[name], name);
      out.push({ name, part: scope, path: filePath(name, scope), ...encoded });
    }
  }
  for (const body of bodies) {
    const encoded = encodeFile(
      attendance.get(body) ?? [],
      RECORDS_ROW_SCHEMAS.member_attendance,
      'member_attendance',
    );
    out.push({
      name: 'member_attendance',
      part: body,
      path: filePath('member_attendance', body),
      ...encoded,
    });
  }
  return out;
}

/** The greatest family version, compared as year, then the number after the dot; null with none. */
export function greatestRubricVersion(families: readonly BIssueFamily[]): string | null {
  let best: { year: number; n: number; text: string } | null = null;
  for (const family of families) {
    const [year, n] = family.version.split('.').map(Number);
    if (year === undefined || n === undefined) continue;
    if (best === null || year > best.year || (year === best.year && n > best.n)) {
      best = { year, n, text: family.version };
    }
  }
  return best?.text ?? null;
}

/** The union of the stage outputs' datasets; the later download date wins when an id repeats. */
export function unionDatasets(
  metas: readonly Pick<StageMeta, 'datasets'>[],
): KindManifest['datasets'] {
  const out: KindManifest['datasets'] = {};
  for (const meta of metas) {
    for (const [id, dataset] of Object.entries(meta.datasets)) {
      const before = out[id];
      if (before === undefined || dataset.downloaded_on > before.downloaded_on) {
        out[id] = {
          edition: dataset.edition,
          downloaded_on: dataset.downloaded_on,
          source_url: dataset.source_url,
        };
      }
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => byteOrder(a, b)));
}

/** The datasets of two lists, the later download date winning when an id repeats; sorted by id. */
export function mergeDatasets(
  a: KindManifest['datasets'],
  b: KindManifest['datasets'],
): KindManifest['datasets'] {
  const out: KindManifest['datasets'] = { ...a };
  for (const [id, dataset] of Object.entries(b)) {
    const before = out[id];
    if (before === undefined || dataset.downloaded_on > before.downloaded_on) out[id] = dataset;
  }
  return Object.fromEntries(Object.entries(out).sort(([x], [y]) => byteOrder(x, y)));
}

/** The manifest, parsed with KindManifestSchema; its `bodies` are those of `bodies` that have files. */
export function recordsManifest(i: {
  version: string;
  createdAt: string;
  gitSha: string;
  scopes: readonly string[];
  bodies: readonly string[];
  families: readonly BIssueFamily[];
  files: readonly EncodedFile[];
  datasets: KindManifest['datasets'];
  checks: readonly { name: string; passed: boolean; detail: string }[];
  /** With a person_documents file: each publisher's hosts and the texts its quotes ground in. */
  documents?: {
    publishers: Record<string, string[]>;
    texts: NonNullable<KindManifest['document_texts']>;
  };
}): KindManifest {
  return KindManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'records',
    version: i.version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: i.createdAt,
    git_sha: i.gitSha,
    scopes: [...i.scopes],
    bodies: bodiesWithFiles(i.files, i.bodies),
    rule_version: CLAIM_RULE_VERSION,
    rubric_version: greatestRubricVersion(i.families),
    files: i.files.map((file) => ({
      name: file.name,
      part: file.part,
      path: file.path,
      sha256: file.sha256,
      bytes: file.bytes.byteLength,
      rows: file.rows,
    })),
    datasets: i.datasets,
    checks: i.checks.map((check) => ({ ...check })),
    reports_path: `reports/records/${i.version}/`,
    attribution_path: `bundles/${i.version}/ATTRIBUTION.md`,
    ...(i.documents === undefined
      ? {}
      : { document_publishers: i.documents.publishers, document_texts: i.documents.texts }),
  });
}

/** data/sources.yaml, read once per bundle. */
export function readSourcesFile(): SourcesFile {
  const file = REGISTER_FILES.sources.file;
  return parseYamlWith(
    readFileSync(join(dataDir(), file), 'utf8'),
    file,
    REGISTER_FILES.sources.schema,
  );
}

export const RECORDS_CREDITS = [
  'Open States',
  'Lewis, Poole, Rosenthal, Boche, Rudkin and Sonnet (2026), Voteview: Congressional Roll-Call Votes Database',
  'GovInfo, U.S. Government Publishing Office',
] as const;

export const QUOTED_PERSONS_SENTENCE =
  'Quoted words of persons are outside the data licence and remain theirs.';

/** The dataset id of a manifest key: `<id>`, `<id>@<edition>` or `<id>:<part>`. */
function datasetId(key: string): string {
  const at = key.search(/[@:]/);
  return at === -1 ? key : key.slice(0, at);
}

/**
 * The records bundle's ATTRIBUTION.md (B-attribution; CTL-115): the CC BY 4.0 line, one line per
 * dataset of the manifest with its publisher, edition and licence (or, with none, its basis), the
 * required credits, then `localCredits` (one line per local body that carried a roll call, in
 * body order), and the sentence that quoted words of persons are outside the data licence. Throws
 * AttributionSourceMissing for a dataset with no entry in data/sources.yaml.
 */
export function renderRecordsAttribution(
  manifest: Pick<KindManifest, 'version' | 'created_at' | 'datasets'>,
  sources: SourcesFile,
  localCredits: readonly string[] = [],
): string {
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  const lines: string[] = [];
  for (const key of Object.keys(manifest.datasets).sort(byteOrder)) {
    const entry = byId.get(datasetId(key));
    const used = manifest.datasets[key];
    if (entry === undefined || entry.forbidden || entry.link_only === true) {
      throw new AttributionSourceMissing(datasetId(key));
    }
    if (used === undefined) continue;
    const part = key === entry.id ? '' : ` (${key.slice(entry.id.length + 1)})`;
    lines.push(
      `- ${entry.attribution ?? entry.publisher}. ${entry.name}${part}, edition ${used.edition}, ` +
        `downloaded ${used.downloaded_on}. Licence: ${entry.licence_spdx ?? 'no licence stated'}. ` +
        (entry.licence_spdx === null ? `Basis: ${entry.basis} ` : '') +
        `Source: ${used.source_url}`,
    );
  }
  return [
    '# Data attribution',
    '',
    `${BRAND.displayName} records bundle ${manifest.version}, built ${manifest.created_at.slice(0, 10)}.`,
    '',
    LICENCE_PARAGRAPH,
    '',
    '## Datasets',
    '',
    ...(lines.length === 0 ? ['None in this bundle.'] : lines),
    '',
    '## Credits',
    '',
    ...RECORDS_CREDITS.map((credit) => `- ${credit}`),
    ...localCredits.map((credit) => `- ${credit}`),
    '',
    QUOTED_PERSONS_SENTENCE,
    '',
  ].join('\n');
}
