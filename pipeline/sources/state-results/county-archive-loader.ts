// Shared 11-state loader for official county election result files held in public archives
// (`openelections-sources-<st>` across AZ, CA, CO, KS, MI, MO, NE, NJ, NY, OR, TX).
//
// Provenance and safety invariants:
// 1. The county is always the publisher (archive repositories are recorded only as mirrors).
// 2. Official/certified gate: a file is accepted ONLY when its filename or page/header text
//    explicitly states `official`, `certified`, or `canvass`, AND is unconditionally rejected if
//    its path, filename, or header text mentions `unofficial` or `preliminary`.
// 3. Pinned commits and explicit single files only: never crawls unpinned branches (`master`/
//    `main`/`HEAD`) or wildcard paths; every fetch resolves against a 40-hex commit SHA and an
//    explicit manifest entry mapped to a county unit key (`census:<id>`) or county FIPS.
// 4. Optional byte-size and SHA-256 verification against a known county copy refuses any mismatch.
// 5. Zero PII: strips personal contact/address fields before returning tallies or records.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { fetchBody } from '../state-local-rosters/types.ts';
import { extractCanvassPdfLines, parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import { parseOpenElectionsCountyTallies } from './openelections-county-officers.ts';
import { decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['county-archive-official'] as const;
export const COUNTY_ARCHIVE_SOURCE_ID: ResultsSourceId = SOURCE_IDS[0];

/** All 11 states served by the shared public-archive county official-file loader. */
export const COUNTY_ARCHIVE_STATES = [
  'AZ',
  'CA',
  'CO',
  'KS',
  'MI',
  'MO',
  'NE',
  'NJ',
  'NY',
  'OR',
  'TX',
] as const;

export type CountyArchiveState = (typeof COUNTY_ARCHIVE_STATES)[number];

/** Immediate Dec 31 – Jan 1 deadline states whose county terms start on January 1. */
export const COUNTY_ARCHIVE_PRIORITY_STATES: readonly CountyArchiveState[] = [
  'AZ',
  'MO',
  'NJ',
  'TX',
] as const;

export const COUNTY_ARCHIVE_MANIFEST_FILE = 'results/county-archive-manifest.yaml';

const MAX_ARCHIVE_FILE_BYTES = 50_000_000;
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/iu;
const ARCHIVE_REPO_RE = /^openelections-sources-[a-z]{2}$/u;
const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com';
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const ARCHIVE_STATE_SET: ReadonlySet<string> = new Set(COUNTY_ARCHIVE_STATES);

export const CountyArchiveNameHintSchema = z.enum([
  'official',
  'needs_header_check',
  'unofficial_blocked',
]);
export type CountyArchiveNameHint = z.infer<typeof CountyArchiveNameHintSchema>;

export const CountyArchiveFormatSchema = z.enum([
  'pdf',
  'csv',
  'xlsx',
  'xls',
  'xml',
  'txt',
  'html',
  'json',
  'docx',
  'zip',
  'folder',
]);
export type CountyArchiveFormat = z.infer<typeof CountyArchiveFormatSchema>;

export const CountyArchiveManifestEntrySchema = z.strictObject({
  state: z.enum(COUNTY_ARCHIVE_STATES),
  county: z.string().min(1).max(120),
  unit_key: z.string().regex(/^census:\d+$/u),
  county_fips: z
    .string()
    .regex(/^\d{5}$/u)
    .nullable()
    .optional(),
  repo: z.string().regex(ARCHIVE_REPO_RE),
  election_date: IsoDateSchema,
  election_dir: z.string().regex(/^\d{4}\/(?:general|primary|special)$/u),
  entry_kind: z.enum(['file', 'folder']),
  format: CountyArchiveFormatSchema,
  archive_path: z
    .string()
    .min(1)
    .max(400)
    .refine(
      (p) => !p.startsWith('/') && !p.endsWith('/') && !p.includes('..') && !/[*?\\]/u.test(p),
      'archive_path must be a safe relative path without wildcards',
    ),
  name_hint: CountyArchiveNameHintSchema,
  commit_sha: z.string().regex(COMMIT_SHA_RE).nullable(),
  county_copy_url: SafeUrlSchema.nullable().optional(),
  expected_bytes: z.int().positive().nullable().optional(),
  expected_sha256: z.string().regex(SHA256_HEX_RE).nullable().optional(),
});

export type CountyArchiveManifestEntry = z.infer<typeof CountyArchiveManifestEntrySchema>;

const CountyArchiveManifestSchema = z.array(CountyArchiveManifestEntrySchema);

let cachedManifest: Promise<readonly CountyArchiveManifestEntry[]> | null = null;

/** Loads and validates `data/results/county-archive-manifest.yaml` (cached per process). */
export async function loadCountyArchiveManifest(
  manifestPath?: string,
): Promise<readonly CountyArchiveManifestEntry[]> {
  if (manifestPath !== undefined) {
    const raw = await readFile(manifestPath, 'utf8');
    return parseYamlWith(raw, manifestPath, CountyArchiveManifestSchema);
  }
  cachedManifest ??= readFile(join(dataDir(), COUNTY_ARCHIVE_MANIFEST_FILE), 'utf8').then((raw) =>
    parseYamlWith(raw, COUNTY_ARCHIVE_MANIFEST_FILE, CountyArchiveManifestSchema),
  );
  return cachedManifest;
}

/** Filters manifest entries for one of the 11 target states (optionally by election date). */
export function entriesForState(
  manifest: readonly CountyArchiveManifestEntry[],
  state: CountyArchiveState,
  electionDate?: string,
): readonly CountyArchiveManifestEntry[] {
  return manifest.filter(
    (entry) =>
      entry.state === state && (electionDate === undefined || entry.election_date === electionDate),
  );
}

// --- Official / Certified / Canvass Gate ---------------------------------------------------------

/** Normalizes filename and path separators (`_`, `-`, `.`, `/`, `\`) so word boundaries match tokens like `_unofficial_`. */
function normalizeGateText(raw: string): string {
  return raw
    .replace(/[_./\\-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

const UNOFFICIAL_RE =
  /(?:^|[^a-z])(?:unofficial|un\s+official|semi\s+official|not\s+official|incomplete\s+results?|test\s+deck|sample\s+ballot)(?:$|[^a-z])/iu;
const PRELIMINARY_RE =
  /(?:^|[^a-z])(?:preliminary|provisional\s+results?|draft\s+results?|unverified)(?:$|[^a-z])/iu;
const OFFICIAL_CERTIFIED_CANVASS_RE =
  /(?:^|[^a-z])(?:official|certified|certification|recanvass(?:ed)?|canvass(?:ed|er)?)(?:$|[^a-z]|(?=\d|ge\d))/iu;

export type ArchiveGateReason =
  | 'accepted_official'
  | 'rejected_unofficial'
  | 'rejected_preliminary'
  | 'rejected_manifest_blocked'
  | 'missing_official_marker';

export type ArchiveOfficialGateResult = {
  readonly accepted: boolean;
  readonly certified: boolean;
  readonly reason: ArchiveGateReason;
  readonly matchedIn: 'header' | 'filename' | 'both' | null;
};

/**
 * Enforces the official/certified/canvass gate across path, filename, and page/header text:
 * - Unconditionally rejects any file whose path, filename, or header mentions `unofficial` or
 *   `preliminary` (even when another part of the filename or header says `official` or `canvass`).
 * - Accepts ONLY when the filename/path or page/header text explicitly says `official`,
 *   `certified`, or `canvass`.
 */
export function evaluateArchiveOfficialGate(input: {
  readonly archivePath: string;
  readonly fileName?: string | null | undefined;
  readonly pageOrHeaderText?: string | null | undefined;
  readonly manifestHint?: CountyArchiveNameHint | undefined;
}): ArchiveOfficialGateResult {
  const pathText = normalizeGateText([input.archivePath, input.fileName ?? ''].join(' '));
  const headerSample = normalizeGateText((input.pageOrHeaderText ?? '').slice(0, 8000));

  if (UNOFFICIAL_RE.test(pathText) || UNOFFICIAL_RE.test(headerSample)) {
    return {
      accepted: false,
      certified: false,
      reason: 'rejected_unofficial',
      matchedIn: null,
    };
  }
  if (PRELIMINARY_RE.test(pathText) || PRELIMINARY_RE.test(headerSample)) {
    return {
      accepted: false,
      certified: false,
      reason: 'rejected_preliminary',
      matchedIn: null,
    };
  }
  if (input.manifestHint === 'unofficial_blocked') {
    return {
      accepted: false,
      certified: false,
      reason: 'rejected_manifest_blocked',
      matchedIn: null,
    };
  }

  const inHeader = headerSample !== '' && OFFICIAL_CERTIFIED_CANVASS_RE.test(headerSample);
  const inFilename = pathText !== '' && OFFICIAL_CERTIFIED_CANVASS_RE.test(pathText);

  if (inHeader || inFilename) {
    return {
      accepted: true,
      certified: true,
      reason: 'accepted_official',
      matchedIn: inHeader && inFilename ? 'both' : inHeader ? 'header' : 'filename',
    };
  }

  return {
    accepted: false,
    certified: false,
    reason: 'missing_official_marker',
    matchedIn: null,
  };
}

export type FolderSelectionResult = {
  readonly accepted: readonly string[];
  readonly needsHeaderCheck: readonly string[];
  readonly rejected: readonly { readonly path: string; readonly reason: ArchiveGateReason }[];
};

/**
 * Classifies explicit file paths inside a pinned county folder (such as Ford County, Kansas, which
 * holds official and unofficial files side by side). Unofficial and preliminary files are always
 * placed in `rejected`; unmarked files stay in `needsHeaderCheck` until their page headers are read.
 */
export function selectOfficialFilesFromFolder(
  folderPath: string,
  filePaths: readonly string[],
  headerTextByPath?: ReadonlyMap<string, string>,
): FolderSelectionResult {
  const prefix = folderPath.replace(/\/+$/u, '');
  const accepted: string[] = [];
  const needsHeaderCheck: string[] = [];
  const rejected: { readonly path: string; readonly reason: ArchiveGateReason }[] = [];

  for (const rawPath of filePaths) {
    const cleaned = rawPath.trim().replace(/^\/+/u, '');
    if (
      cleaned === '' ||
      cleaned.endsWith('/') ||
      cleaned.includes('..') ||
      /[*?\\]/u.test(cleaned)
    ) {
      rejected.push({ path: rawPath, reason: 'missing_official_marker' });
      continue;
    }
    const fullPath =
      cleaned === prefix || cleaned.startsWith(`${prefix}/`) ? cleaned : `${prefix}/${cleaned}`;
    const header = headerTextByPath?.get(rawPath) ?? headerTextByPath?.get(fullPath);
    const gate = evaluateArchiveOfficialGate({
      archivePath: fullPath,
      pageOrHeaderText: header,
    });
    if (gate.accepted) {
      accepted.push(fullPath);
    } else if (
      gate.reason === 'missing_official_marker' &&
      (header === undefined || header.trim() === '')
    ) {
      needsHeaderCheck.push(fullPath);
    } else {
      rejected.push({ path: fullPath, reason: gate.reason });
    }
  }

  return {
    accepted: accepted.sort(),
    needsHeaderCheck: needsHeaderCheck.sort(),
    rejected: rejected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  };
}

// --- Pinned Commit URL Builder -------------------------------------------------------------------

/**
 * Builds a pinned `raw.githubusercontent.com` URL for one explicit county archive file at a fixed
 * 40-hex commit SHA. Returns null for unpinned refs (`master`, `main`, `HEAD`), wildcard patterns,
 * directory paths, traversal attempts, or unknown repositories.
 */
export function pinnedCountyArchiveUrl(input: {
  readonly repo: string;
  readonly commitSha: string | null | undefined;
  readonly filePath: string;
}): string | null {
  if (!ARCHIVE_REPO_RE.test(input.repo)) return null;
  if (
    input.commitSha === null ||
    input.commitSha === undefined ||
    !COMMIT_SHA_RE.test(input.commitSha)
  ) {
    return null;
  }
  const cleaned = input.filePath.trim();
  if (
    cleaned === '' ||
    cleaned.startsWith('/') ||
    cleaned.endsWith('/') ||
    cleaned.includes('..') ||
    /[*?\\]/u.test(cleaned)
  ) {
    return null;
  }
  const baseName = cleaned.split('/').at(-1) ?? '';
  // Require a concrete single file with an extension (never a directory path).
  if (!/\.[A-Za-z0-9]{2,5}$/u.test(baseName)) return null;

  const encoded = cleaned.split('/').map(encodeURIComponent).join('/');
  return `${GITHUB_RAW_BASE}/openelections/${input.repo}/${input.commitSha}/${encoded}`;
}

// --- Byte-Size & Checksum Verification Against County Copy ---------------------------------------

export type CountyCopyReference = {
  readonly countyCopyUrl?: string | null | undefined;
  readonly expectedBytes?: number | null | undefined;
  readonly expectedSha256?: string | null | undefined;
};

export type CountyCopyVerificationStatus =
  | 'sha256_and_size_matched'
  | 'size_matched'
  | 'sha256_matched'
  | 'no_reference_copy'
  | 'size_mismatch'
  | 'sha256_mismatch';

export type CountyCopyVerification = {
  readonly matched: boolean;
  readonly status: CountyCopyVerificationStatus;
  readonly actualBytes: number;
  readonly actualSha256: string;
  readonly expectedBytes: number | null;
  readonly expectedSha256: string | null;
  readonly countyCopyUrl: string | null;
};

/**
 * Verifies an archive copy's byte length and/or SHA-256 checksum against a known county copy when
 * reference metadata is provided. Refuses any file whose byte length or SHA-256 disagrees.
 */
export function verifyCountyCopyMatch(
  bytes: Uint8Array,
  reference?: CountyCopyReference | null,
): CountyCopyVerification {
  const actualBytes = bytes.byteLength;
  const actualSha256 = createHash('sha256').update(bytes).digest('hex');
  const expectedBytes = reference?.expectedBytes ?? null;
  const expectedSha256 =
    reference?.expectedSha256 !== undefined && reference.expectedSha256 !== null
      ? reference.expectedSha256.toLowerCase()
      : null;
  const countyCopyUrl = reference?.countyCopyUrl ?? null;

  if (expectedBytes !== null && actualBytes !== expectedBytes) {
    return {
      matched: false,
      status: 'size_mismatch',
      actualBytes,
      actualSha256,
      expectedBytes,
      expectedSha256,
      countyCopyUrl,
    };
  }
  if (expectedSha256 !== null && actualSha256 !== expectedSha256) {
    return {
      matched: false,
      status: 'sha256_mismatch',
      actualBytes,
      actualSha256,
      expectedBytes,
      expectedSha256,
      countyCopyUrl,
    };
  }
  const status: CountyCopyVerificationStatus =
    expectedBytes !== null && expectedSha256 !== null
      ? 'sha256_and_size_matched'
      : expectedSha256 !== null
        ? 'sha256_matched'
        : expectedBytes !== null
          ? 'size_matched'
          : 'no_reference_copy';
  return {
    matched: true,
    status,
    actualBytes,
    actualSha256,
    expectedBytes,
    expectedSha256,
    countyCopyUrl,
  };
}

// --- Zero-PII Guard ------------------------------------------------------------------------------

/** Strips any candidate or contest carrying personal contact details (email, phone, street address). */
export function stripPiiFromTallies(tallies: readonly ContestTally[]): {
  readonly tallies: readonly ContestTally[];
  readonly strippedCount: number;
} {
  let strippedCount = 0;
  const cleaned: ContestTally[] = [];

  for (const tally of tallies) {
    if (
      looksPersonal(tally.contestName) ||
      (tally.jurisdictionText !== null && looksPersonal(tally.jurisdictionText)) ||
      (tally.districtText !== null && looksPersonal(tally.districtText))
    ) {
      strippedCount += 1;
      continue;
    }
    const candidates = tally.candidates.filter((cand) => {
      if (looksPersonal(cand.name)) {
        strippedCount += 1;
        return false;
      }
      return true;
    });
    if (candidates.length === 0 && tally.writeInTotal === 0) continue;
    cleaned.push({ ...tally, candidates });
  }

  return { tallies: sortTallies(cleaned), strippedCount };
}

// --- Parsing & Provenance-Preserving Reader ------------------------------------------------------

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

async function extractHeaderText(raw: Uint8Array, formatHint: string): Promise<string> {
  if (isPdfBytes(raw) || formatHint === 'pdf') {
    const lines = await extractCanvassPdfLines(raw, { sourceId: COUNTY_ARCHIVE_SOURCE_ID });
    return lines.slice(0, 60).join('\n');
  }
  return decodeText(raw).slice(0, 8000);
}

export type CountyArchiveRecord = {
  readonly state: CountyArchiveState;
  /** The county is ALWAYS the publisher; never misattributed to a third-party archive. */
  readonly publisher: string;
  readonly publisherRole: 'county';
  readonly unitKey: string;
  readonly countyFips: string | null;
  readonly electionDate: string;
  readonly archiveMirror: string;
  readonly archiveUrl: string;
  readonly commitSha: string;
  readonly gate: ArchiveOfficialGateResult;
  readonly copyVerification: CountyCopyVerification;
  readonly tallies: readonly ContestTally[];
  readonly strippedPiiCount: number;
};

export type CountyArchiveReadResult =
  | {
      readonly kind: 'ok';
      readonly record: CountyArchiveRecord;
    }
  | {
      readonly kind: 'rejected';
      readonly reason:
        | ArchiveGateReason
        | 'unpinned_commit_sha'
        | 'invalid_file_path'
        | 'size_mismatch'
        | 'sha256_mismatch'
        | 'fetch_error'
        | 'parse_error';
      readonly detail: string;
      readonly publisher: string;
      readonly unitKey: string;
    };

/**
 * Fetches, verifies, gates, and parses one pinned official county file from a public archive.
 * Preserves the county as the publisher, refuses unpinned refs / unofficial or preliminary files /
 * mismatched county copies, and strips all PII before returning.
 */
export async function readCountyArchiveFile(
  ctx: RunContext,
  entry: CountyArchiveManifestEntry,
  opts?: {
    readonly commitSha?: string | null | undefined;
    /** Explicit single file path inside `entry.archive_path` when `entry.entry_kind === 'folder'`. */
    readonly explicitFilePath?: string | undefined;
    readonly copyReference?: CountyCopyReference | undefined;
  },
): Promise<CountyArchiveReadResult> {
  const commitSha = opts?.commitSha ?? entry.commit_sha;
  if (commitSha === null || !COMMIT_SHA_RE.test(commitSha)) {
    return {
      kind: 'rejected',
      reason: 'unpinned_commit_sha',
      detail: 'Archive reads require a pinned 40-hex commit SHA',
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  const targetPath =
    entry.entry_kind === 'folder'
      ? (opts?.explicitFilePath ?? '')
      : (opts?.explicitFilePath ?? entry.archive_path);
  if (
    entry.entry_kind === 'folder' &&
    (targetPath === '' || !targetPath.startsWith(`${entry.archive_path}/`))
  ) {
    return {
      kind: 'rejected',
      reason: 'invalid_file_path',
      detail: 'Folder entries require an explicit single file path inside the county folder',
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  const archiveUrl = pinnedCountyArchiveUrl({
    repo: entry.repo,
    commitSha,
    filePath: targetPath,
  });
  if (archiveUrl === null) {
    return {
      kind: 'rejected',
      reason: 'invalid_file_path',
      detail: 'Target path is not a valid single explicit archive file',
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  // Pre-flight gate on path/filename BEFORE any network request so unofficial/preliminary files
  // are never even downloaded.
  const preflight = evaluateArchiveOfficialGate({
    archivePath: targetPath,
    manifestHint: entry.name_hint,
  });
  if (
    preflight.reason === 'rejected_unofficial' ||
    preflight.reason === 'rejected_preliminary' ||
    preflight.reason === 'rejected_manifest_blocked'
  ) {
    return {
      kind: 'rejected',
      reason: preflight.reason,
      detail: `Pre-flight official gate rejected ${targetPath}`,
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  const fetched = await fetchBody(ctx, archiveUrl, {
    class: 'dataset',
    maxBytes: MAX_ARCHIVE_FILE_BYTES,
    state: entry.state,
  });
  if (fetched.kind !== 'ok') {
    return {
      kind: 'rejected',
      reason: 'fetch_error',
      detail: `fetch_${fetched.kind}`,
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  const copyReference: CountyCopyReference = {
    countyCopyUrl: opts?.copyReference?.countyCopyUrl ?? entry.county_copy_url ?? null,
    expectedBytes: opts?.copyReference?.expectedBytes ?? entry.expected_bytes ?? null,
    expectedSha256: opts?.copyReference?.expectedSha256 ?? entry.expected_sha256 ?? null,
  };
  const copyVerification = verifyCountyCopyMatch(fetched.bytes, copyReference);
  if (!copyVerification.matched) {
    return {
      kind: 'rejected',
      reason: copyVerification.status === 'size_mismatch' ? 'size_mismatch' : 'sha256_mismatch',
      detail: `County copy verification failed (${copyVerification.status})`,
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  const ext = (targetPath.split('.').at(-1) ?? '').toLowerCase();
  let headerText: string;
  try {
    headerText = await extractHeaderText(fetched.bytes, ext);
  } catch (err) {
    return {
      kind: 'rejected',
      reason: 'parse_error',
      detail: err instanceof Error ? err.message : 'Unable to extract file header',
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  const gate = evaluateArchiveOfficialGate({
    archivePath: targetPath,
    pageOrHeaderText: headerText,
    manifestHint: entry.name_hint,
  });
  if (!gate.accepted) {
    return {
      kind: 'rejected',
      reason: gate.reason,
      detail: `Official/certified/canvass gate rejected ${targetPath} (${gate.reason})`,
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  let rawTallies: readonly ContestTally[];
  try {
    rawTallies = await parseOfficialCountyBytes(fetched.bytes, {
      state: entry.state,
      county: entry.county,
      electionDate: entry.election_date,
      filePath: targetPath,
      sumFusionLines: entry.state === 'NY',
    });
  } catch (err) {
    return {
      kind: 'rejected',
      reason: 'parse_error',
      detail: err instanceof Error ? err.message : 'County file could not be parsed',
      publisher: entry.county,
      unitKey: entry.unit_key,
    };
  }

  const { tallies, strippedCount } = stripPiiFromTallies(rawTallies);
  return {
    kind: 'ok',
    record: {
      state: entry.state,
      publisher: entry.county,
      publisherRole: 'county',
      unitKey: entry.unit_key,
      countyFips: entry.county_fips ?? null,
      electionDate: entry.election_date,
      archiveMirror: `openelections/${entry.repo}`,
      archiveUrl: fetched.finalUrl,
      commitSha,
      gate,
      copyVerification,
      tallies,
      strippedPiiCount: strippedCount,
    },
  };
}

/** Parses verified official county file bytes (PDF canvass or CSV) into `ContestTally[]`. */
async function parseOfficialCountyBytes(
  raw: Uint8Array,
  opts: {
    readonly state: CountyArchiveState;
    readonly county: string | null;
    readonly electionDate: string;
    readonly filePath: string;
    readonly sumFusionLines: boolean;
  },
): Promise<readonly ContestTally[]> {
  const ext = (opts.filePath.split('.').at(-1) ?? '').toLowerCase();
  if (isPdfBytes(raw) || ext === 'pdf') {
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: COUNTY_ARCHIVE_SOURCE_ID,
      jurisdictionText: opts.county,
      requireExplicitCertification: true,
      requirePrintedTotal: true,
    });
    if (!parsed.certification.accepted) {
      throw new ResultsFormatError(
        COUNTY_ARCHIVE_SOURCE_ID,
        `PDF canvass rejected by certification guard (${parsed.certification.reason})`,
      );
    }
    return parsed.tallies;
  }
  if (ext === 'csv' || ext === 'txt') {
    const csvBody = decodeText(raw)
      .split(/\r?\n/u)
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');
    return parseOpenElectionsCountyTallies(csvBody, {
      state: opts.state,
      electionDate: opts.electionDate,
      defaultCounty: opts.county,
      sumFusionLines: opts.sumFusionLines,
      provenance: 'primary_county',
    });
  }
  throw new ResultsFormatError(
    COUNTY_ARCHIVE_SOURCE_ID,
    `Unsupported county archive file format: ${ext || 'unknown'}`,
  );
}

// --- StateResultsSource Factory ------------------------------------------------------------------

function countyFromStoredExport(
  stored: StoredExport,
  manifest: readonly CountyArchiveManifestEntry[],
  state: CountyArchiveState,
): string | null {
  for (const entry of manifest) {
    if (entry.state !== state) continue;
    const slug = entry.unit_key.replace(/[^a-z0-9]/giu, '-');
    if (stored.objectKey.includes(slug)) return entry.county;
    const base = entry.archive_path.split('/').at(-1) ?? '';
    if (base !== '' && decodeURIComponent(stored.url).includes(base)) return entry.county;
  }
  return null;
}

/**
 * Returns the `StateResultsSource` for one of the 11 states backed by `county-archive-manifest.yaml`.
 * Every stored export represents one county's official file (`severalPerDate: true`, `countyScoped: true`).
 */
export function countyArchiveOfficialSource(state: CountyArchiveState): StateResultsSource {
  if (!ARCHIVE_STATE_SET.has(state)) {
    throw new RangeError(`Unsupported county archive state: ${state}`);
  }
  const source: StateResultsSource = {
    id: COUNTY_ARCHIVE_SOURCE_ID,
    state,
    status: 'export',
    resolver: 'inventory',
    certifiedLabel: null,
    severalPerDate: true,
    countyScoped: true,
    parserVersion: 1,

    async listDates(): Promise<readonly string[] | null> {
      const manifest = await loadCountyArchiveManifest();
      const dates = [
        ...new Set(entriesForState(manifest, state).map((entry) => entry.election_date)),
      ].sort();
      return dates.length === 0 ? null : dates;
    },

    async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
      const manifest = await loadCountyArchiveManifest();
      const candidates = entriesForState(manifest, state, date).filter(
        (entry) => entry.entry_kind === 'file' && entry.commit_sha !== null,
      );
      let lastStored: StoredExport | null = null;

      for (const entry of candidates) {
        const preflight = evaluateArchiveOfficialGate({
          archivePath: entry.archive_path,
          manifestHint: entry.name_hint,
        });
        if (
          preflight.reason === 'rejected_unofficial' ||
          preflight.reason === 'rejected_preliminary' ||
          preflight.reason === 'rejected_manifest_blocked'
        ) {
          continue;
        }
        const url = pinnedCountyArchiveUrl({
          repo: entry.repo,
          commitSha: entry.commit_sha,
          filePath: entry.archive_path,
        });
        if (url === null) continue;
        const unitSlug = entry.unit_key.replace(/[^a-z0-9]/giu, '-');
        const baseName = entry.archive_path.split('/').at(-1) ?? 'results.pdf';
        const downloaded = await downloadExport(ctx, source, {
          date,
          url,
          fileName: `${unitSlug}-${baseName}`,
          previous: null,
          maxBytes: MAX_ARCHIVE_FILE_BYTES,
        });
        if (downloaded === null) continue;
        if (
          (entry.expected_bytes !== undefined && entry.expected_bytes !== null) ||
          (entry.expected_sha256 !== undefined && entry.expected_sha256 !== null)
        ) {
          const savedBytes = await ctx.bucket.getBytes(downloaded.objectKey);
          if (savedBytes !== null) {
            const check = verifyCountyCopyMatch(savedBytes, {
              countyCopyUrl: entry.county_copy_url ?? null,
              expectedBytes: entry.expected_bytes ?? null,
              expectedSha256: entry.expected_sha256 ?? null,
            });
            if (!check.matched) {
              ctx.log.warn('county_archive.copy_mismatch', {
                state,
                unitKey: entry.unit_key,
                status: check.status,
              });
              continue;
            }
          }
        }
        lastStored = downloaded;
      }

      return lastStored;
    },

    async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      const ext = isPdfBytes(raw) ? 'pdf' : 'csv';
      const header = await extractHeaderText(raw, ext);
      const gate = evaluateArchiveOfficialGate({
        archivePath: `results.${ext}`,
        pageOrHeaderText: header,
      });
      if (!gate.accepted) {
        throw new ResultsFormatError(
          COUNTY_ARCHIVE_SOURCE_ID,
          `Archive file failed official/certified/canvass gate (${gate.reason})`,
        );
      }
      const parsed = await parseOfficialCountyBytes(raw, {
        state,
        county: null,
        electionDate: date,
        filePath: `results.${ext}`,
        sumFusionLines: state === 'NY',
      });
      return stripPiiFromTallies(parsed).tallies;
    },

    async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
      const manifest = await loadCountyArchiveManifest();
      const county = countyFromStoredExport(stored, manifest, state);
      const ext = isPdfBytes(raw)
        ? 'pdf'
        : (stored.objectKey.split('.').at(-1)?.toLowerCase() ?? 'csv');
      const header = await extractHeaderText(raw, ext);
      const gate = evaluateArchiveOfficialGate({
        archivePath: decodeURIComponent(stored.url),
        fileName: stored.objectKey.split('/').at(-1),
        pageOrHeaderText: header,
      });
      if (!gate.accepted) {
        throw new ResultsFormatError(
          COUNTY_ARCHIVE_SOURCE_ID,
          `Archive file failed official/certified/canvass gate (${gate.reason})`,
        );
      }
      const parsed = await parseOfficialCountyBytes(raw, {
        state,
        county,
        electionDate: stored.date,
        filePath: stored.objectKey,
        sumFusionLines: state === 'NY',
      });
      return stripPiiFromTallies(parsed).tallies;
    },

    async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
      try {
        const ext = isPdfBytes(raw)
          ? 'pdf'
          : (stored.objectKey.split('.').at(-1)?.toLowerCase() ?? 'csv');
        const header = await extractHeaderText(raw, ext);
        const gate = evaluateArchiveOfficialGate({
          archivePath: decodeURIComponent(stored.url),
          fileName: stored.objectKey.split('/').at(-1),
          pageOrHeaderText: header,
        });
        return gate.accepted && gate.certified;
      } catch {
        return false;
      }
    },
  };
  return source;
}
