// Missouri county election results (`mo-county-results`):
// 1. Validates and loads the unified Missouri county results registry
//    (`data/results/mo-county-results-2026.yaml`) covering all 68 authorities mirrored in
//    `openelections-sources-mo` (pinned commit SHA), direct SmartResults XML / BOE PDF portals,
//    and 13 direct county clerk sites.
// 2. Provides a self-verifying arithmetic parser (`parseScannedCountyResultText`) for scanned
//    county canvass PDFs: scanned contests are accepted ONLY when candidate votes plus write-ins
//    equal the printed total, no-candidate-filed contests (such as DeKalb County Prosecuting
//    Attorney in November 2026) are recorded cleanly without winners, and files without an
//    explicit official/certified banner remain unofficial.
// 3. Implements the Missouri `StateResultsSource` (`moCountyResults`) for direct county XML and
//    BOE official PDF portals (St. Charles, Jefferson, Franklin, and St. Louis County), keeping
//    election-night exports (such as Franklin County's 2026-11-03 XML) strictly uncertified.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { repoRoot } from '../../lib/paths.ts';
import { stripPiiFromTallies } from './county-archive-loader.ts';
import { parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import { liveVoterTurnoutSummaryUrl, parseMoLiveVoterTurnoutXml } from './mo-st-charles.ts';
import { cleanCell, decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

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

/** Loads and validates `data/results/mo-county-results-2026.yaml`. */
export async function loadMoCountyResultsRegistry(
  root: string = repoRoot(),
): Promise<readonly MoCountyResultEntry[]> {
  const path = join(root, MO_COUNTY_RESULTS_FILE);
  const raw = await readFile(path, 'utf8');
  return parseYamlWith(raw, MO_COUNTY_RESULTS_FILE, MoCountyResultsRegistrySchema);
}

// --- Direct County Targets -----------------------------------------------------------------------

export type MoDirectCountyTarget = {
  readonly id: string;
  readonly county: string;
  readonly electionDate: string;
  readonly kind: 'xml' | 'pdf';
  readonly url: string;
  readonly fileName: string;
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
  /^(?<name>[A-Za-z][^0-9()]{1,90}?)\s*\((?<party>REP|DEM|LIB|GRN|IND|CST|NP|NON|R|D|L|G|I)\)\s+([\d,]+)(?:\s+[\d.]+%)?$/iu;
const SCAN_CANDIDATE_WITH_PREFIX_PARTY_RE =
  /^(?<party>REP|DEM|LIB|GRN|IND|CST|NP|NON)\s+(?<name>[A-Za-z][^0-9]{1,90}?)\s+([\d,]+)(?:\s+[\d.]+%)?$/iu;
const SCAN_CANDIDATE_PLAIN_RE = /^(?<name>[A-Za-z][^0-9]{1,90}?)\s+([\d,]+)(?:\s+[\d.]+%)?$/u;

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
  candidates: { name: string; partyText: string | null; votes: number; writeIn: false }[];
  writeInTotal: number;
  printedTotalVotes: number | null;
  noCandidateFiled: boolean;
  hasBodyContent: boolean;
};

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

    const computedTotalVotes =
      contest.candidates.reduce((sum, c) => sum + c.votes, 0) + contest.writeInTotal;

    if (contest.printedTotalVotes === null) {
      withheld.push({
        contestName: contest.contestName,
        reason: 'withheld_no_total',
        printedTotalVotes: null,
        computedTotalVotes,
      });
      return;
    }

    if (computedTotalVotes !== contest.printedTotalVotes) {
      withheld.push({
        contestName: contest.contestName,
        reason: 'withheld_arithmetic_mismatch',
        printedTotalVotes: contest.printedTotalVotes,
        computedTotalVotes,
      });
      return;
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
      candidates: contest.candidates,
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
      if (current !== null && votes !== null) {
        current.writeInTotal += votes;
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
        flush();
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
      const rawVotes = match?.[match.length - 1] ?? '';
      const votes = parseWholeNumber(rawVotes);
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

// --- Direct County StateResultsSource Helpers ----------------------------------------------------

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

function targetForStored(
  stored: Pick<StoredExport, 'url' | 'objectKey'>,
): MoDirectCountyTarget | null {
  const byUrl = MO_DIRECT_COUNTY_TARGETS.find((t) => t.url === stored.url);
  if (byUrl !== undefined) return byUrl;
  const byKey = MO_DIRECT_COUNTY_TARGETS.find((t) => stored.objectKey.endsWith(t.fileName));
  return byKey ?? null;
}

function countyFromStored(stored: Pick<StoredExport, 'url' | 'objectKey'>): string | null {
  const direct = targetForStored(stored);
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

/**
 * Evaluates whether a direct Missouri county export (SmartResults XML or BOE PDF) is certified.
 * Election-night XMLs (such as Franklin County's 2026-11-03 export) and any unofficial/preliminary
 * files strictly return `false`.
 */
export async function isMoDirectExportCertified(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
  raw: Uint8Array,
): Promise<boolean> {
  const urlCheck = `${stored.url} ${stored.objectKey}`;
  if (SCAN_UNOFFICIAL_RE.test(urlCheck) || SCAN_PRELIMINARY_RE.test(urlCheck)) {
    return false;
  }

  if (isPdfBytes(raw)) {
    try {
      const parsed = await parseCountyCanvassPdf(raw, {
        sourceId: SOURCE_ID,
        jurisdictionText: countyFromStored(stored),
        requireExplicitCertification: true,
        requirePrintedTotal: true,
        skipBallotQuestions: true,
      });
      return parsed.certification.accepted && parsed.certification.certified;
    } catch {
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
    const county = countyFromStored(stored) ?? 'Missouri County';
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

/** Parses one stored direct Missouri county export (SmartResults XML or BOE Official PDF). */
export async function parseMoDirectCountyExport(
  stored: Pick<StoredExport, 'url' | 'objectKey' | 'date'>,
  raw: Uint8Array,
): Promise<readonly ContestTally[]> {
  const county = countyFromStored(stored);

  if (isPdfBytes(raw)) {
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: SOURCE_ID,
      jurisdictionText: county,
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

/** Missouri direct county results source (`mo-county-results`). */
export const moCountyResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MO',
  status: 'export',
  resolver: 'inventory',
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  expectedExportUrls(date: string): readonly string[] {
    return MO_DIRECT_COUNTY_TARGETS.filter((t) => t.electionDate === date).map((t) => t.url);
  },

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(MO_DIRECT_COUNTY_DATES);
  },

  async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
    const targets = MO_DIRECT_COUNTY_TARGETS.filter((t) => t.electionDate === date);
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
