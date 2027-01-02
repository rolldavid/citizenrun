// Missouri county election results (`mo-county-results`):
// 1. Validates and loads the unified Missouri county results registry
//    (`data/results/mo-county-results-2026.yaml`) covering authorities mirrored in
//    `openelections-sources-mo` (pinned commit SHA), direct SmartResults XML / BOE PDF portals,
//    and direct county clerk sites. The county is always the publisher; any volunteer folder is
//    only the mirror/host.
// 2. Wires the registry into `moCountyResults` alongside its 6 direct county URLs, deduplicating
//    authorities by preferring direct county exports over archive mirrors and honoring explicit
//    `hold_reason` markers (such as Laclede County's corrupt scan text).
// 3. Routes `pdf_scan` entries (and image-only PDFs) through free local OCR (`pdftoppm` +
//    `tesseract`) and the self-verifying arithmetic parser (`parseScannedCountyResultText`):
//    scanned contests are accepted ONLY when candidate votes plus write-ins equal the printed
//    total, no-candidate-filed contests are recorded cleanly without winners, and files without
//    an explicit official/certified banner remain unofficial.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { repoRoot } from '../../lib/paths.ts';
import { stripPiiFromTallies } from './county-archive-loader.ts';
import {
  CrossCountyContestAggregator,
  extractCanvassPdfLines,
  parseCountyCanvassLines,
} from './county-canvass-pdf.ts';
import { liveVoterTurnoutSummaryUrl, parseMoLiveVoterTurnoutXml } from './mo-st-charles.ts';
import { OcrScanTracker, OcrToolUnavailableError, isMissingBinaryError } from './oh-county-ocr.ts';
import type { OcrExecFileFn, OcrScanStats } from './oh-county-ocr.ts';
import { cleanCell, decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const execFileAsync = promisify(execFile);

const SOURCE_ID = 'mo-county-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const MO_COUNTY_RESULTS_FILE = 'data/results/mo-county-results-2026.yaml';
export const MO_ARCHIVE_COMMIT_SHA = '55a323f8e48b48584e6d94995e319c9cc561c38a';
const MAX_DIRECT_BYTES = 25_000_000;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/u;

// --- Registry Schema & Loader --------------------------------------------------------------------

export const MoCountyResultKindSchema = z.enum(['pdf_text', 'pdf_scan', 'csv', 'xml', 'json']);
export type MoCountyResultKind = z.infer<typeof MoCountyResultKindSchema>;

export const MoCountyResultStatusSchema = z.enum(['official', 'unofficial', 'needs_header_check']);
export type MoCountyResultStatus = z.infer<typeof MoCountyResultStatusSchema>;

export const MoCountyResultChannelSchema = z.enum([
  'archive_mirror',
  'direct_county_xml',
  'direct_county_pdf',
  'direct_county_site',
]);
export type MoCountyResultChannel = z.infer<typeof MoCountyResultChannelSchema>;

export const MoCountyResultScopeSchema = z.enum(['full_county', 'partial_authority']);
export type MoCountyResultScope = z.infer<typeof MoCountyResultScopeSchema>;

export const MoCountyResultLayoutSchema = z.enum([
  'standard',
  'two_column_total_above',
  'precinct_columns_no_total',
  'sovc_precinct_matrix',
]);
export type MoCountyResultLayout = z.infer<typeof MoCountyResultLayoutSchema>;

export const MoCountyResultEntrySchema = z
  .object({
    authority: z.string().min(1),
    unit_key: z
      .string()
      .regex(/^census:\d+$/u)
      .nullable(),
    county_fips: z
      .string()
      .regex(/^29\d{3}$/u)
      .nullable(),
    url: z.url().startsWith('https://'),
    kind: MoCountyResultKindSchema,
    status: MoCountyResultStatusSchema,
    election_date: IsoDateSchema,
    as_of: IsoDateSchema,
    source_channel: MoCountyResultChannelSchema,
    commit_sha: z.string().regex(COMMIT_SHA_RE).nullable(),
    scope: MoCountyResultScopeSchema,
    columns: z.array(z.number().nonnegative()).min(2).optional(),
    layout: MoCountyResultLayoutSchema.optional(),
    hold_reason: z.string().min(1).optional(),
    notes: z.string().min(1),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.source_channel === 'archive_mirror') {
      if (entry.commit_sha === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['commit_sha'],
          message: 'archive_mirror entries must pin a 40-hex commit_sha',
        });
      } else if (!entry.url.includes(`/${entry.commit_sha}/`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['url'],
          message: 'archive_mirror URL must include its pinned commit_sha',
        });
      }
    }
  });

export type MoCountyResultEntry = z.infer<typeof MoCountyResultEntrySchema>;

const MoCountyResultsRegistrySchema = z.array(MoCountyResultEntrySchema).min(1);

let cachedRegistry: readonly MoCountyResultEntry[] | null = null;
let cachedRegistryRoot: string | null = null;

/** Loads and validates `data/results/mo-county-results-2026.yaml`. */
export async function loadMoCountyResultsRegistry(
  root: string = repoRoot(),
): Promise<readonly MoCountyResultEntry[]> {
  const path = join(root, MO_COUNTY_RESULTS_FILE);
  const raw = await readFile(path, 'utf8');
  const parsed = parseYamlWith(raw, MO_COUNTY_RESULTS_FILE, MoCountyResultsRegistrySchema);
  cachedRegistry = parsed;
  cachedRegistryRoot = root;
  return parsed;
}

/** Synchronous cached loader for `data/results/mo-county-results-2026.yaml`. */
export function loadMoCountyResultsRegistrySync(
  root: string = repoRoot(),
): readonly MoCountyResultEntry[] {
  if (cachedRegistry !== null && cachedRegistryRoot === root) {
    return cachedRegistry;
  }
  const path = join(root, MO_COUNTY_RESULTS_FILE);
  const raw = readFileSync(path, 'utf8');
  const parsed = parseYamlWith(raw, MO_COUNTY_RESULTS_FILE, MoCountyResultsRegistrySchema);
  cachedRegistry = parsed;
  cachedRegistryRoot = root;
  return parsed;
}

// --- Direct County Targets & Registry Target Resolution ------------------------------------------

export type MoDirectCountyTarget = {
  readonly id: string;
  readonly county: string;
  readonly electionDate: string;
  readonly kind: 'xml' | 'pdf' | 'pdf_scan';
  readonly url: string;
  readonly fileName: string;
  readonly columns?: readonly number[] | undefined;
  readonly layout?: MoCountyResultLayout | undefined;
  readonly status?: MoCountyResultStatus | undefined;
  readonly holdReason?: string | undefined;
};

/** Direct official county result files (SmartResults XML and St. Louis County BOE Official PDF). */
export const MO_DIRECT_COUNTY_TARGETS: readonly MoDirectCountyTarget[] = Object.freeze([
  {
    id: 'st-charles-2026',
    county: 'St. Charles County',
    electionDate: '2026-11-03',
    kind: 'xml',
    url: liveVoterTurnoutSummaryUrl('stcharlesmoenr', 33),
    fileName: 'mo-st-charles-2026-summary.xml',
  },
  {
    id: 'jefferson-2026',
    county: 'Jefferson County',
    electionDate: '2026-11-03',
    kind: 'xml',
    url: liveVoterTurnoutSummaryUrl('jeffersonmoenr', 27),
    fileName: 'mo-jefferson-2026-summary.xml',
  },
  {
    id: 'franklin-2026',
    county: 'Franklin County',
    electionDate: '2026-11-03',
    kind: 'xml',
    url: liveVoterTurnoutSummaryUrl('franklinmoenr', 16),
    fileName: 'mo-franklin-2026-summary.xml',
  },
  {
    id: 'st-louis-county-2026',
    county: 'St. Louis County',
    electionDate: '2026-11-03',
    kind: 'pdf',
    url: 'https://extcontent.stlouisco.com/BOE/eResults/el261103/Results.pdf',
    fileName: 'mo-st-louis-county-2026-results.pdf',
  },
  {
    id: 'st-charles-2024',
    county: 'St. Charles County',
    electionDate: '2024-11-05',
    kind: 'xml',
    url: liveVoterTurnoutSummaryUrl('stcharlesmoenr', 29),
    fileName: 'mo-st-charles-2024-summary.xml',
  },
  {
    id: 'jefferson-2024',
    county: 'Jefferson County',
    electionDate: '2024-11-05',
    kind: 'xml',
    url: liveVoterTurnoutSummaryUrl('jeffersonmoenr', 21),
    fileName: 'mo-jefferson-2024-summary.xml',
  },
]);

export const MO_DIRECT_COUNTY_DATES: readonly string[] = Object.freeze(
  [...new Set(MO_DIRECT_COUNTY_TARGETS.map((t) => t.electionDate))].sort(),
);

const CHANNEL_PRIORITY: Readonly<Record<MoCountyResultChannel, number>> = Object.freeze({
  direct_county_xml: 4,
  direct_county_pdf: 3,
  archive_mirror: 2,
  direct_county_site: 1,
});

function slugifyAuthority(authority: string): string {
  return authority
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '');
}

function isDirectDownloadableFileUrl(url: string, kind: MoCountyResultKind): boolean {
  if (kind === 'xml') return /\.xml(?:[?#]|$)/iu.test(url);
  if (kind === 'pdf_text') return /\.pdf(?:[?#]|$)/iu.test(url);
  if (kind === 'pdf_scan') {
    return (
      /\.pdf(?:[?#]|$)/iu.test(url) ||
      /^https:\/\/nebula\.wsimg\.com\//iu.test(url) ||
      /\/download\/[^/]+\/?$/iu.test(url)
    );
  }
  return false;
}

/**
 * Resolves deduplicated fetchable targets from the Missouri county results registry alongside
 * `MO_DIRECT_COUNTY_TARGETS`, preferring direct county exports over archive mirrors and skipping
 * entries carrying an explicit `hold_reason` or non-downloadable landing-page URLs.
 */
export function resolveMoCountyTargets(
  entries: readonly MoCountyResultEntry[],
  date?: string,
): readonly MoDirectCountyTarget[] {
  const byAuthorityDate = new Map<
    string,
    { readonly priority: number; readonly target: MoDirectCountyTarget }
  >();

  for (const direct of MO_DIRECT_COUNTY_TARGETS) {
    if (date !== undefined && direct.electionDate !== date) continue;
    const key = `${direct.county.toLowerCase()}|${direct.electionDate}`;
    byAuthorityDate.set(key, { priority: 10, target: direct });
  }

  for (const entry of entries) {
    if (date !== undefined && entry.election_date !== date) continue;
    if (entry.hold_reason !== undefined) continue;
    if (entry.kind !== 'pdf_text' && entry.kind !== 'pdf_scan' && entry.kind !== 'xml') continue;
    if (!isDirectDownloadableFileUrl(entry.url, entry.kind)) continue;

    const key = `${entry.authority.toLowerCase()}|${entry.election_date}`;
    const priority = CHANNEL_PRIORITY[entry.source_channel];
    const existing = byAuthorityDate.get(key);
    if (existing !== undefined && existing.priority >= priority) continue;

    const ext = entry.kind === 'xml' ? 'xml' : 'pdf';
    const slug = slugifyAuthority(entry.authority);
    const target: MoDirectCountyTarget = {
      id: `${slug}-${entry.election_date.slice(0, 4)}`,
      county: entry.authority,
      electionDate: entry.election_date,
      kind: entry.kind === 'xml' ? 'xml' : entry.kind === 'pdf_scan' ? 'pdf_scan' : 'pdf',
      url: entry.url,
      fileName: `mo-${slug}-${entry.election_date.slice(0, 4)}.${ext}`,
      columns: entry.columns,
      layout: entry.layout,
      status: entry.status,
    };
    byAuthorityDate.set(key, { priority, target });
  }

  return [...byAuthorityDate.values()]
    .map((v) => v.target)
    .sort((a, b) =>
      a.electionDate !== b.electionDate
        ? a.electionDate < b.electionDate
          ? -1
          : 1
        : a.county < b.county
          ? -1
          : a.county > b.county
            ? 1
            : 0,
    );
}

/** Summarizes active vs held coverage across registry PDF entries for a given election date. */
export function summarizeMoRegistryCoverage(
  entries: readonly MoCountyResultEntry[],
  electionDate = '2026-11-03',
): {
  readonly activePdfText: readonly string[];
  readonly activePdfScan: readonly string[];
  readonly activeXml: readonly string[];
  readonly heldWithReason: ReadonlyArray<{ readonly authority: string; readonly reason: string }>;
  readonly unclassified: readonly string[];
} {
  const activePdfText: string[] = [];
  const activePdfScan: string[] = [];
  const activeXml: string[] = [];
  const heldWithReason: { readonly authority: string; readonly reason: string }[] = [];
  const unclassified: string[] = [];

  for (const entry of entries) {
    if (entry.election_date !== electionDate) continue;
    if (entry.hold_reason !== undefined) {
      heldWithReason.push({ authority: entry.authority, reason: entry.hold_reason });
      continue;
    }
    switch (entry.kind) {
      case 'pdf_text':
        activePdfText.push(entry.authority);
        break;
      case 'pdf_scan':
        activePdfScan.push(entry.authority);
        break;
      case 'xml':
        activeXml.push(entry.authority);
        break;
      case 'csv':
      case 'json':
        break;
    }
  }
  return { activePdfText, activePdfScan, activeXml, heldWithReason, unclassified };
}

// --- Free Local OCR Helper for Scanned County Canvass PDFs ---------------------------------------

export type MoScanOcrFn = (bytes: Uint8Array) => Promise<string | null>;

export class MoPdfOcrUnavailableError extends OcrToolUnavailableError {
  override readonly name = 'MoPdfOcrUnavailableError';
}

export type MoScanOcrOptions = {
  readonly execFile?: OcrExecFileFn;
  readonly tracker?: OcrScanTracker;
};

const moOcrScanTracker = new OcrScanTracker();

export function getMoOcrScanStats(): OcrScanStats {
  return moOcrScanTracker.stats();
}

export function resetMoOcrScanStats(): void {
  moOcrScanTracker.reset();
}

/**
 * Runs local free OCR (`pdftoppm` + `tesseract`) on a scanned Missouri county results PDF.
 * Fails loudly with `MoPdfOcrUnavailableError` when `pdftoppm` or `tesseract` is missing on PATH,
 * and never silently masks OCR tool errors as an empty paper.
 */
export async function ocrScannedMoCountyPdf(
  bytes: Uint8Array,
  opts: MoScanOcrOptions = {},
): Promise<string | null> {
  if (bytes.length === 0) return null;
  const tracker = opts.tracker ?? moOcrScanTracker;
  const runExec: OcrExecFileFn =
    opts.execFile ?? ((file, args, options) => execFileAsync(file, [...args], options));
  const workDir = await mkdtemp(join(tmpdir(), 'mo-county-scan-ocr-'));
  try {
    const pdfPath = join(workDir, 'canvass.pdf');
    const prefix = join(workDir, 'page');
    await writeFile(pdfPath, bytes);
    try {
      await runExec('pdftoppm', ['-png', '-r', '200', pdfPath, prefix], {
        timeout: 60_000,
      });
    } catch (error) {
      if (isMissingBinaryError(error)) {
        throw new MoPdfOcrUnavailableError('pdftoppm', 'pdftoppm is not installed on PATH');
      }
      throw error;
    }
    const files = (await readdir(workDir))
      .filter((f) => f.startsWith('page-') && f.endsWith('.png'))
      .sort();
    if (files.length === 0) {
      tracker.record(false);
      return null;
    }

    const pages: string[] = [];
    for (const file of files) {
      const fullPath = join(workDir, file);
      try {
        const { stdout } = await runExec('tesseract', [fullPath, 'stdout', '--psm', '6'], {
          timeout: 45_000,
          maxBuffer: 8_000_000,
        });
        if (stdout.trim() !== '') pages.push(stdout);
      } catch (error) {
        if (isMissingBinaryError(error)) {
          throw new MoPdfOcrUnavailableError('tesseract', 'tesseract is not installed on PATH');
        }
        throw error;
      }
    }
    const text = pages.length > 0 ? pages.join('\n') : null;
    tracker.record(text !== null);
    return text;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

// --- Scanned County Results Parser (Arithmetic-Verified) -----------------------------------------

export type ScannedCertificationReason =
  | 'certified_official'
  | 'rejected_unofficial'
  | 'rejected_preliminary'
  | 'rejected_election_night'
  | 'unmarked_unofficial';

export type WithheldScannedContest = {
  readonly contestName: string;
  readonly reason: 'withheld_arithmetic_mismatch' | 'withheld_no_total';
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
};

export type ScannedCountyParseResult = {
  readonly county: string;
  readonly electionDate: string;
  readonly certified: boolean;
  readonly status: 'official' | 'unofficial';
  readonly certificationReason: ScannedCertificationReason;
  readonly tallies: readonly ContestTally[];
  readonly withheld: readonly WithheldScannedContest[];
  readonly noCandidateContests: readonly string[];
  readonly skippedNonOfficeContests: number;
  readonly droppedContact: number;
};

const SCAN_UNOFFICIAL_RE = /\b(?:unofficial|not\s+official|draft|test\s+deck)\b/iu;
const SCAN_PRELIMINARY_RE = /\bpreliminary\b/iu;
const SCAN_ELECTION_NIGHT_RE = /\belection\s+night\b/iu;
const SCAN_OFFICIAL_RE = /\b(?:official|certified|canvass(?:ed)?)\b/iu;

const SCAN_SKIP_CONTEST_RE =
  /\b(?:amendment|proposition|question|bond|tax\s+levy|levy|ballot\s+issue|constitutional|retention|shall\s+judge|retain\b|committeeman|committeewoman|committee\s+member)\b/iu;

const SCAN_TOTAL_RE =
  /^(?:total\s+votes(?:\s+cast)?|cast\s+votes|total\s+cast\s+votes|total)\s*[:.]?\s*([\d,]+)(?:\s+[\d.]+%)?$/iu;
const SCAN_WRITE_IN_RE =
  /^(?:total\s+)?write[\s-]*in(?:\s+(?:votes?|totals?))?\s*[:.]?\s*([\d,]+)(?:\s+[\d.]+%)?$/iu;
const SCAN_NO_CANDIDATE_RE =
  /^(?:no\s+candidate(?:s)?\s+filed|no\s+filing|none\s+filed|no\s+candidate(?:s)?)$/iu;
const SCAN_VOTE_FOR_RE = /^vote\s+for\s+(?:not\s+more\s+than\s+)?(\d{1,2})\b/iu;
const SCAN_NOISE_LINE_RE =
  /^(?:page\s+\d+(?:\s+of\s+\d+)?|registered\s+voters\b|ballots?\s+cast\b|precincts?\s+reporting\b|voter\s+turnout\b|overvotes?\b|undervotes?\b|run\s+date\b|run\s+time\b|summary\s+results\s+report\b|cumulative\s+results\s+report\b|general\s+election\b|november\s+\d{1,2},?\s+\d{4}\b)/iu;

const SCAN_CANDIDATE_WITH_SUFFIX_PARTY_RE =
  /^(?<name>[A-Za-z][^0-9()]{1,90}?)\s*\((?<party>REP|DEM|LIB|GRN|IND|CST|NP|NON|R|D|L|G|I)\)\s+(?<votes>[\d,]+)(?:\s+(?<pct>[\d.]+)%)?$/iu;
const SCAN_CANDIDATE_WITH_PREFIX_PARTY_RE =
  /^(?<party>REP|DEM|LIB|GRN|IND|CST|NP|NON)\s+(?<name>[A-Za-z][^0-9]{1,90}?)\s+(?<votes>[\d,]+)(?:\s+(?<pct>[\d.]+)%)?$/iu;
const SCAN_CANDIDATE_PLAIN_RE =
  /^(?<name>[A-Za-z][^0-9]{1,90}?)\s+(?<votes>[\d,]+)(?:\s+(?<pct>[\d.]+)%)?$/u;

function parseWholeNumber(raw: string): number | null {
  const digits = raw.replaceAll(',', '').trim();
  if (!/^\d{1,9}$/u.test(digits)) return null;
  return Number(digits);
}

function evaluateScanCertification(
  text: string,
  fileHint?: string,
): {
  readonly certified: boolean;
  readonly status: 'official' | 'unofficial';
  readonly reason: ScannedCertificationReason;
} {
  const sample = `${fileHint ?? ''}\n${text.slice(0, 1500)}`;
  if (SCAN_UNOFFICIAL_RE.test(sample)) {
    return { certified: false, status: 'unofficial', reason: 'rejected_unofficial' };
  }
  if (SCAN_PRELIMINARY_RE.test(sample)) {
    return { certified: false, status: 'unofficial', reason: 'rejected_preliminary' };
  }
  const hasOfficial = SCAN_OFFICIAL_RE.test(sample);
  if (SCAN_ELECTION_NIGHT_RE.test(sample) && !hasOfficial) {
    return { certified: false, status: 'unofficial', reason: 'rejected_election_night' };
  }
  if (hasOfficial) {
    return { certified: true, status: 'official', reason: 'certified_official' };
  }
  return { certified: false, status: 'unofficial', reason: 'unmarked_unofficial' };
}

type PendingScanContest = {
  contestName: string;
  magnitude: number | null;
  candidates: {
    name: string;
    partyText: string | null;
    votes: number;
    printedPct: number | null;
    writeIn: false;
  }[];
  writeInTotal: number;
  writeInPct: number | null;
  printedTotalVotes: number | null;
  noCandidateFiled: boolean;
  hasBodyContent: boolean;
};

function scanSharesAgree(contest: PendingScanContest, computedTotalVotes: number): boolean {
  if (computedTotalVotes <= 0 || contest.candidates.length === 0) return false;
  if (!contest.candidates.every((c) => c.printedPct !== null)) return false;
  if (contest.writeInTotal > 0 && contest.writeInPct === null) return false;
  let pctSum = 0;
  for (const cand of contest.candidates) {
    if (cand.printedPct === null) return false;
    pctSum += cand.printedPct;
    const expectedPct = (cand.votes / computedTotalVotes) * 100;
    if (Math.abs(expectedPct - cand.printedPct) > 0.15) return false;
  }
  if (contest.writeInTotal > 0 && contest.writeInPct !== null) {
    pctSum += contest.writeInPct;
    const expectedWi = (contest.writeInTotal / computedTotalVotes) * 100;
    if (Math.abs(expectedWi - contest.writeInPct) > 0.15) return false;
  }
  return pctSum >= 99.5 && pctSum <= 100.5;
}

/**
 * Parses OCR/text extracted from a scanned Missouri county results report.
 * - Accepts a contest ONLY when `sum(candidateVotes) + writeInTotal === printedTotalVotes`.
 * - Withholds contests with arithmetic mismatches or missing printed totals.
 * - Handles no-candidate-filed contests cleanly (zero winners, never treated as a parse failure).
 * - Skips retention questions, ballot measures/amendments, and party committee races.
 * - Marks the output `unofficial` unless the report carries an explicit official/certified banner
 *   with no `unofficial`/`preliminary` marker.
 */
export function parseScannedCountyResultText(
  text: string,
  opts: {
    readonly county: string;
    readonly electionDate: string;
    readonly fileHint?: string;
  },
): ScannedCountyParseResult {
  const cert = evaluateScanCertification(text, opts.fileHint);
  const rawLines = text
    .split(/\r?\n/u)
    .map((line) => cleanCell(line))
    .filter((line) => line !== '');

  const tallies: ContestTally[] = [];
  const withheld: WithheldScannedContest[] = [];
  const noCandidateContests: string[] = [];
  let skippedNonOfficeContests = 0;
  let droppedContact = 0;

  let current: PendingScanContest | null = null;

  const flush = (): void => {
    if (current === null) return;
    const contest = current;
    current = null;

    if (looksPersonal(contest.contestName)) {
      droppedContact += 1;
      return;
    }
    if (SCAN_SKIP_CONTEST_RE.test(contest.contestName)) {
      skippedNonOfficeContests += 1;
      return;
    }

    if (contest.noCandidateFiled && contest.candidates.length === 0) {
      if (
        contest.printedTotalVotes === null ||
        contest.printedTotalVotes === contest.writeInTotal
      ) {
        noCandidateContests.push(contest.contestName);
        return;
      }
    }

    if (!contest.hasBodyContent && contest.candidates.length === 0) {
      return;
    }

    const namedCandidateVotes = contest.candidates.reduce((sum, c) => sum + c.votes, 0);
    const computedTotalVotes = namedCandidateVotes + contest.writeInTotal;
    const topBallotVotes = Math.max(0, ...contest.candidates.map((c) => c.votes));

    if (contest.printedTotalVotes === null) {
      if (!scanSharesAgree(contest, computedTotalVotes)) {
        withheld.push({
          contestName: contest.contestName,
          reason: 'withheld_no_total',
          printedTotalVotes: null,
          computedTotalVotes,
        });
        return;
      }
    } else {
      const writeInApart =
        contest.candidates.length > 0 &&
        contest.writeInTotal > 0 &&
        contest.writeInTotal < topBallotVotes &&
        namedCandidateVotes === contest.printedTotalVotes;
      if (computedTotalVotes !== contest.printedTotalVotes && !writeInApart) {
        withheld.push({
          contestName: contest.contestName,
          reason: 'withheld_arithmetic_mismatch',
          printedTotalVotes: contest.printedTotalVotes,
          computedTotalVotes,
        });
        return;
      }
    }

    if (contest.candidates.length === 0 && contest.writeInTotal === 0) {
      noCandidateContests.push(contest.contestName);
      return;
    }

    tallies.push({
      contestName: contest.contestName,
      jurisdictionText: opts.county,
      districtText: null,
      partyText: null,
      electionLabel: cert.certified
        ? `${opts.electionDate.slice(0, 4)} General Election Official Results`
        : `${opts.electionDate.slice(0, 4)} General Election (unofficial scan)`,
      magnitude: contest.magnitude,
      candidates: contest.candidates.map(({ name, partyText, votes, writeIn }) => ({
        name,
        partyText,
        votes,
        writeIn,
      })),
      writeInTotal: contest.writeInTotal,
    });
  };

  for (const line of rawLines) {
    if (SCAN_NOISE_LINE_RE.test(line)) continue;
    if (
      /^(?:official|unofficial|certified|preliminary)\b.*(?:results|canvass|summary)/iu.test(line)
    ) {
      continue;
    }
    if (
      line.toLowerCase() === opts.county.toLowerCase() ||
      line.toLowerCase() === `${opts.county.toLowerCase()}, missouri` ||
      line.toLowerCase() === `${opts.county.toLowerCase()}, mo`
    ) {
      continue;
    }

    const voteForMatch = SCAN_VOTE_FOR_RE.exec(line);
    if (voteForMatch !== null) {
      if (current !== null) {
        const mag = Number(voteForMatch[1]);
        if (Number.isInteger(mag) && mag > 0) current.magnitude = mag;
      }
      continue;
    }

    if (SCAN_NO_CANDIDATE_RE.test(line)) {
      if (current !== null) {
        current.noCandidateFiled = true;
        current.hasBodyContent = true;
      }
      continue;
    }

    const writeInMatch = SCAN_WRITE_IN_RE.exec(line);
    if (writeInMatch !== null) {
      const votes = parseWholeNumber(writeInMatch[1] ?? '');
      const pctMatch = /(\d{1,3}(?:\.\d+)?)%$/u.exec(line);
      const pctVal = pctMatch?.[1] !== undefined ? Number(pctMatch[1]) : null;
      if (current !== null && votes !== null) {
        current.writeInTotal += votes;
        if (pctVal !== null && Number.isFinite(pctVal)) {
          current.writeInPct = (current.writeInPct ?? 0) + pctVal;
        }
        current.hasBodyContent = true;
      }
      continue;
    }

    const totalMatch = SCAN_TOTAL_RE.exec(line);
    if (totalMatch !== null) {
      const total = parseWholeNumber(totalMatch[1] ?? '');
      if (current !== null && total !== null) {
        current.printedTotalVotes = total;
        current.hasBodyContent = true;
        // Rule T: only close on Total Votes when candidates have already been read.
        if (current.candidates.length > 0 || current.noCandidateFiled) {
          flush();
        }
      }
      continue;
    }

    const candSuffix = SCAN_CANDIDATE_WITH_SUFFIX_PARTY_RE.exec(line);
    const candPrefix = candSuffix === null ? SCAN_CANDIDATE_WITH_PREFIX_PARTY_RE.exec(line) : null;
    const candPlain =
      candSuffix === null && candPrefix === null ? SCAN_CANDIDATE_PLAIN_RE.exec(line) : null;

    if (current !== null && (candSuffix !== null || candPrefix !== null || candPlain !== null)) {
      const match = candSuffix ?? candPrefix ?? candPlain;
      const rawName = cleanCell(match?.groups?.['name'] ?? '');
      const rawParty = match?.groups?.['party'] ?? null;
      const rawVotes = match?.groups?.['votes'] ?? '';
      const rawPct = match?.groups?.['pct'];
      const votes = parseWholeNumber(rawVotes);
      const parsedPct = rawPct !== undefined ? Number(rawPct) : null;
      if (votes !== null && rawName !== '') {
        if (/^(?:yes|no|for|against)$/iu.test(rawName)) {
          current.hasBodyContent = true;
          continue;
        }
        if (looksPersonal(rawName)) {
          droppedContact += 1;
          current.hasBodyContent = true;
          continue;
        }
        current.candidates.push({
          name: rawName,
          partyText: rawParty === null ? null : rawParty.toUpperCase(),
          votes,
          printedPct: parsedPct !== null && Number.isFinite(parsedPct) ? parsedPct : null,
          writeIn: false,
        });
        current.hasBodyContent = true;
        continue;
      }
    }

    // Any remaining text line begins a new contest heading.
    if (current !== null) flush();
    current = {
      contestName: line,
      magnitude: null,
      candidates: [],
      writeInTotal: 0,
      writeInPct: null,
      printedTotalVotes: null,
      noCandidateFiled: false,
      hasBodyContent: false,
    };
  }

  flush();

  return {
    county: opts.county,
    electionDate: opts.electionDate,
    certified: cert.certified,
    status: cert.status,
    certificationReason: cert.reason,
    tallies: sortTallies(tallies),
    withheld,
    noCandidateContests,
    skippedNonOfficeContests,
    droppedContact,
  };
}

// --- Direct & Registry StateResultsSource Helpers ------------------------------------------------

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

function registryEntriesSafe(): readonly MoCountyResultEntry[] {
  try {
    return loadMoCountyResultsRegistrySync();
  } catch {
    return [];
  }
}

function targetForStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
  entries: readonly MoCountyResultEntry[] = registryEntriesSafe(),
): MoDirectCountyTarget | null {
  const byDirectUrl = MO_DIRECT_COUNTY_TARGETS.find((t) => t.url === stored.url);
  if (byDirectUrl !== undefined) return byDirectUrl;
  const byDirectKey = MO_DIRECT_COUNTY_TARGETS.find((t) => stored.objectKey.endsWith(t.fileName));
  if (byDirectKey !== undefined) return byDirectKey;

  const entryByUrl = entries.find((e) => e.url === stored.url);
  if (entryByUrl !== undefined) {
    const slug = slugifyAuthority(entryByUrl.authority);
    const ext = entryByUrl.kind === 'xml' ? 'xml' : 'pdf';
    return {
      id: `${slug}-${entryByUrl.election_date.slice(0, 4)}`,
      county: entryByUrl.authority,
      electionDate: entryByUrl.election_date,
      kind: entryByUrl.kind === 'xml' ? 'xml' : entryByUrl.kind === 'pdf_scan' ? 'pdf_scan' : 'pdf',
      url: entryByUrl.url,
      fileName: `mo-${slug}-${entryByUrl.election_date.slice(0, 4)}.${ext}`,
      columns: entryByUrl.columns,
      layout: entryByUrl.layout,
      status: entryByUrl.status,
      holdReason: entryByUrl.hold_reason,
    };
  }

  const resolved = resolveMoCountyTargets(entries);
  const byResolvedKey = resolved.find((t) => stored.objectKey.endsWith(t.fileName));
  return byResolvedKey ?? null;
}

function countyFromStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
  entries?: readonly MoCountyResultEntry[],
): string | null {
  const direct = targetForStored(stored, entries);
  if (direct !== null) return direct.county;
  const lowered = `${stored.url} ${stored.objectKey}`.toLowerCase();
  if (lowered.includes('stcharles')) return 'St. Charles County';
  if (lowered.includes('jefferson')) return 'Jefferson County';
  if (lowered.includes('franklin')) return 'Franklin County';
  if (lowered.includes('stlouisco') || lowered.includes('st-louis-county')) {
    return 'St. Louis County';
  }
  return null;
}

export type MoParseExportOptions = {
  readonly ocrPdf?: MoScanOcrFn | undefined;
  readonly entries?: readonly MoCountyResultEntry[] | undefined;
  readonly columns?: readonly number[] | undefined;
};

/**
 * Evaluates whether a Missouri county export (SmartResults XML, text PDF, or OCR-verified scan
 * PDF) is certified. Election-night XMLs (such as Franklin County's 2026-11-03 export), held
 * entries, and any unofficial/preliminary files strictly return `false`.
 */
export async function isMoDirectExportCertified(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
  raw: Uint8Array,
  options?: MoParseExportOptions,
): Promise<boolean> {
  const urlCheck = `${stored.url} ${stored.objectKey}`;
  if (SCAN_UNOFFICIAL_RE.test(urlCheck) || SCAN_PRELIMINARY_RE.test(urlCheck)) {
    return false;
  }

  const target = targetForStored(stored, options?.entries);
  if (target?.holdReason !== undefined || target?.status === 'unofficial') {
    return false;
  }

  if (isPdfBytes(raw) || target?.kind === 'pdf_scan') {
    const county =
      target?.county ?? countyFromStored(stored, options?.entries) ?? 'Missouri County';
    const columns = options?.columns ?? target?.columns;
    const ocrPdf = options?.ocrPdf ?? ocrScannedMoCountyPdf;

    if (target?.kind === 'pdf_scan') {
      const ocrText = await ocrPdf(raw);
      if (ocrText === null || ocrText.trim() === '') return false;
      const scanned = parseScannedCountyResultText(ocrText, {
        county,
        electionDate: stored.date,
        fileHint: `${stored.url} ${stored.objectKey}`,
      });
      return scanned.certified && scanned.tallies.length > 0;
    }

    try {
      const lines = await extractCanvassPdfLines(raw, {
        sourceId: SOURCE_ID,
        columns,
      });
      if (lines.length === 0) {
        const ocrText = await ocrPdf(raw);
        if (ocrText === null || ocrText.trim() === '') return false;
        const scanned = parseScannedCountyResultText(ocrText, {
          county,
          electionDate: stored.date,
          fileHint: `${stored.url} ${stored.objectKey}`,
        });
        return scanned.certified && scanned.tallies.length > 0;
      }
      const parsed = parseCountyCanvassLines(lines, {
        sourceId: SOURCE_ID,
        jurisdictionText: county,
        columns,
        requireExplicitCertification: true,
        requirePrintedTotal: true,
        skipBallotQuestions: true,
      });
      return parsed.certification.accepted && parsed.certification.certified;
    } catch (error) {
      if (error instanceof OcrToolUnavailableError) throw error;
      return false;
    }
  }

  try {
    const text = decodeText(raw);
    if (
      SCAN_UNOFFICIAL_RE.test(text.slice(0, 2000)) ||
      SCAN_PRELIMINARY_RE.test(text.slice(0, 2000))
    ) {
      return false;
    }
    const county = countyFromStored(stored, options?.entries) ?? 'Missouri County';
    const parsed = parseMoLiveVoterTurnoutXml(raw, {
      county,
      electionDate: stored.date,
    });
    if (parsed.isElectionNight) return false;
    if (parsed.generatedDate === null) return false;
    const genDay = /^\d{4}-\d{2}-\d{2}/u.test(parsed.generatedDate)
      ? parsed.generatedDate.slice(0, 10)
      : null;
    if (genDay === null || genDay <= stored.date) return false;
    const hasExplicitOfficial =
      /\bofficial\b/iu.test(text.slice(0, 2000)) ||
      /\bofficial\b/iu.test(parsed.electionName ?? '');
    if (hasExplicitOfficial) return true;
    // Missouri local verification boards must certify by the second Tuesday after the election
    // (14 days, RSMo § 115.507); never certify a day-after election-night file without "Official".
    const daysAfterElection = Math.round(
      (Date.parse(`${genDay}T00:00:00Z`) - Date.parse(`${stored.date}T00:00:00Z`)) / 86_400_000,
    );
    return daysAfterElection >= 14;
  } catch {
    return false;
  }
}

/**
 * Parses one stored Missouri county export (SmartResults XML, text PDF, or scanned PDF via OCR
 * and arithmetic-verified `parseScannedCountyResultText`). Held entries return empty tallies.
 */
export async function parseMoDirectCountyExport(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
  raw: Uint8Array,
  options?: MoParseExportOptions,
): Promise<readonly ContestTally[]> {
  const target = targetForStored(stored, options?.entries);
  if (target?.holdReason !== undefined) {
    return [];
  }
  const county = target?.county ?? countyFromStored(stored, options?.entries);
  const columns = options?.columns ?? target?.columns;
  const ocrPdf = options?.ocrPdf ?? ocrScannedMoCountyPdf;

  if (target?.kind === 'pdf_scan') {
    const ocrText = await ocrPdf(raw);
    if (ocrText === null || ocrText.trim() === '') return [];
    const scanned = parseScannedCountyResultText(ocrText, {
      county: county ?? 'Missouri County',
      electionDate: stored.date,
      fileHint: `${stored.url} ${stored.objectKey}`,
    });
    return stripPiiFromTallies(scanned.tallies).tallies;
  }

  if (isPdfBytes(raw)) {
    const lines = await extractCanvassPdfLines(raw, {
      sourceId: SOURCE_ID,
      columns,
    });
    if (lines.length === 0) {
      // Image-only PDF with no embedded text layer: route through OCR + sum verification.
      const ocrText = await ocrPdf(raw);
      if (ocrText === null || ocrText.trim() === '') return [];
      const scanned = parseScannedCountyResultText(ocrText, {
        county: county ?? 'Missouri County',
        electionDate: stored.date,
        fileHint: `${stored.url} ${stored.objectKey}`,
      });
      return stripPiiFromTallies(scanned.tallies).tallies;
    }
    const parsed = parseCountyCanvassLines(lines, {
      sourceId: SOURCE_ID,
      jurisdictionText: county,
      columns,
      requireExplicitCertification: false,
      requirePrintedTotal: true,
      skipBallotQuestions: true,
    });
    if (!parsed.certification.accepted) {
      throw new ResultsFormatError(
        SOURCE_ID,
        `Missouri county PDF rejected (${parsed.certification.reason})`,
      );
    }
    return stripPiiFromTallies(parsed.tallies).tallies;
  }

  const parsed = parseMoLiveVoterTurnoutXml(raw, {
    county: county ?? 'Missouri County',
    electionDate: stored.date,
  });
  const tallies = parsed.tallies.map((t) => ({
    ...t,
    jurisdictionText: county ?? t.jurisdictionText,
    electionLabel: parsed.isElectionNight
      ? `${parsed.electionName ?? `${stored.date.slice(0, 4)} General Election`} (unofficial election night)`
      : (t.electionLabel ?? parsed.electionName),
  }));
  return stripPiiFromTallies(tallies).tallies;
}

/**
 * Combines verified tallies from Jackson County's two election boards (Jackson County Election
 * Board and Kansas City Election Board) for countywide contests while passing single-board
 * district contests through cleanly under Jackson County.
 */
export function combineJacksonCountyBoardTallies(input: {
  readonly electionDate: string;
  readonly jcebTallies: readonly ContestTally[];
  readonly kcTallies: readonly ContestTally[];
}): readonly ContestTally[] {
  const normKey = (name: string): string =>
    cleanCell(name)
      .toLowerCase()
      .replace(/^for\s+/u, '')
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();

  const jcebByKey = new Map<string, ContestTally>();
  for (const tally of input.jcebTallies) {
    jcebByKey.set(normKey(tally.contestName), tally);
  }
  const kcByKey = new Map<string, ContestTally>();
  for (const tally of input.kcTallies) {
    kcByKey.set(normKey(tally.contestName), tally);
  }

  const allKeys = [...new Set([...jcebByKey.keys(), ...kcByKey.keys()])].sort();
  const aggregator = new CrossCountyContestAggregator();
  const singleBoard: ContestTally[] = [];

  for (const key of allKeys) {
    const jceb = jcebByKey.get(key);
    const kc = kcByKey.get(key);
    if (jceb !== undefined && kc !== undefined) {
      aggregator.register({
        contestKey: key,
        electionDate: input.electionDate,
        expectedCounties: ['Jackson County Election Board', 'Kansas City Election Board'],
        canonicalContestName: jceb.contestName,
        districtText: jceb.districtText ?? kc.districtText,
      });
      aggregator.addCountyTally({
        electionDate: input.electionDate,
        contestKey: key,
        county: 'Jackson County Election Board',
        tally: jceb,
      });
      aggregator.addCountyTally({
        electionDate: input.electionDate,
        contestKey: key,
        county: 'Kansas City Election Board',
        tally: kc,
      });
    } else if (jceb !== undefined) {
      singleBoard.push({ ...jceb, jurisdictionText: 'Jackson County' });
    } else if (kc !== undefined) {
      singleBoard.push({ ...kc, jurisdictionText: 'Jackson County' });
    }
  }

  const combined = aggregator
    .completedTallies()
    .map((tally) => ({ ...tally, jurisdictionText: 'Jackson County' }));
  return sortTallies([...combined, ...singleBoard]);
}

/** Missouri direct & registry county results source (`mo-county-results`). */
export const moCountyResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MO',
  status: 'export',
  resolver: 'inventory',
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 2,

  expectedExportUrls(date: string): readonly string[] {
    return resolveMoCountyTargets(registryEntriesSafe(), date).map((t) => t.url);
  },

  async listDates(): Promise<readonly string[] | null> {
    const entries = await loadMoCountyResultsRegistry();
    const targets = resolveMoCountyTargets(entries);
    return [...new Set([...MO_DIRECT_COUNTY_DATES, ...targets.map((t) => t.electionDate)])].sort();
  },

  async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
    const entries = await loadMoCountyResultsRegistry();
    const targets = resolveMoCountyTargets(entries, date);
    if (targets.length === 0) return null;

    let lastStored: StoredExport | null = null;
    for (const target of targets) {
      try {
        const stored = await downloadExport(ctx, moCountyResults, {
          date,
          url: target.url,
          fileName: target.fileName,
          previous: null,
          maxBytes: MAX_DIRECT_BYTES,
        });
        if (stored !== null) lastStored = stored;
      } catch (err) {
        ctx.log.warn('mo_county_results.fetch_failed', {
          target: target.id,
          date,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return lastStored;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseMoDirectCountyExport(
      { url: '', objectKey: isPdfBytes(raw) ? 'results.pdf' : 'summary.xml', date },
      raw,
    );
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    return parseMoDirectCountyExport(stored, raw);
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return isMoDirectExportCertified(stored, raw);
  },
};
