// Rotating-slice official county canvass PDF ingestion and zero-PII election review-lead emitter
// backed by committed verified discovery registries under `data/discovered/`:
// - `exa-county-elections-and-cancellations.json`:
//     * `canvass_filing` official PDFs -> bounded rotating county canvass PDF ingestion
//     * `off_ballot_cancel` & `special_election_vacancy` -> unverified review leads ONLY
// - `exa-vendor-mirrors-and-portals.json`:
//     * `mirror_revize_canvass` & `mirror_s3_canvass` official PDFs -> bounded rotating canvass PDFs
//
// Strict safety, accuracy, and privacy invariants:
// 1. ZERO paid discovery calls: reads only committed verified registries via the polite fetcher.
// 2. Deduplicated against existing curated county results sources (`county-local-vote-papers.json`,
//    `data/results/county-archive-manifest.yaml`, and any caller-supplied curated URL set).
// 3. Strictly enforces `official !== false`, `DISCOVERED_FORBIDDEN_HOSTS`, forbidden platforms,
//    HTTPS-only clean URLs, and unofficial/election-night rejection.
// 4. Bounded nightly/weekly rotating slice per state (`DEFAULT_MAX_DISCOVERED_CANVASS_PDFS_PER_STATE`)
//    plus a strict per-state wall-clock timeout budget so `s07-results` never stalls.
// 5. Strips inline personal contact data (emails, phones, street addresses, PO boxes, SSNs, DOBs,
//    voter IDs) immediately in memory before emitting any tally, result row, or review lead.
// 6. CRITICAL GUARD: `off_ballot_cancel` and `special_election_vacancy` entries ONLY emit
//    structured unverified review leads (`verified: false`, `auto_proof: false`,
//    `review_required: true`). They NEVER cancel elections, emit `no_vote` proofs, or mutate
//    officeholders automatically.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyTurnout } from '@citizenrun/rules';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema, looksPersonal } from '@citizenrun/shared';
import type { BResult, TurnoutClass } from '@citizenrun/shared';
import { z } from 'zod';
import { forbiddenPlatformOfUrl } from '../../crawl/registry-schema.ts';
import type { ParseContext } from '../../filings/types.ts';
import {
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredElectionNotices,
  loadDiscoveredElectionNoticesSync,
  loadDiscoveredMeetingPortals,
  loadDiscoveredMeetingPortalsSync,
  type DiscoveredElectionNotice,
  type DiscoveredMeetingPortal,
} from '../../lib/exa-discovered.ts';
import { loadHeldDiscoveriesSync, type HeldDiscoveriesIndex } from '../../lib/held-discoveries.ts';
import { dataDir } from '../../lib/paths.ts';
import { FetcherUnavailableError, type RunContext } from '../../lib/runner.ts';
import { toContestTermRow, type ContestTermRow } from '../../stages/shared/contest-terms.ts';
import { containsAnyPii, stripInlinePii } from '../audit-rosters/officer-page-extract.ts';
import { resolveContestMagnitude, resultSourceKey, tallyToResult } from './aggregate.ts';
import { resolveResultContests, type InventoryResolveContext } from './contest.ts';
import { parseContestTerm } from './contest-term.ts';
import {
  extractCanvassPdfLines,
  parseCountyCanvassLines,
  type CanvassCertificationCheck,
  type CanvassVendor,
} from './county-canvass-pdf.ts';
import { sortTallies } from './read.ts';
import type { ArchivedContest } from './index.ts';
import type { ContestTally, ResultsState } from './types.ts';
import { suspiciousWinnerReason } from './winner-guard.ts';

export const DEFAULT_MAX_DISCOVERED_CANVASS_PDFS_PER_STATE = 20;
export const DEFAULT_DISCOVERED_CANVASS_STATE_TIMEOUT_MS = 20_000;
export const DEFAULT_DISCOVERED_CANVASS_PER_PDF_TIMEOUT_MS = 8_000;
export const DISCOVERED_CANVASS_MAX_BYTES = 25_000_000;

export const DISCOVERED_CANVASS_BUCKETS = [
  'canvass_filing',
  'mirror_revize_canvass',
  'mirror_s3_canvass',
] as const;
export type DiscoveredCanvassOrigin = (typeof DISCOVERED_CANVASS_BUCKETS)[number];

export const UNVERIFIED_ELECTION_LEAD_BUCKETS = [
  'off_ballot_cancel',
  'special_election_vacancy',
] as const;
export type UnverifiedElectionLeadBucket = (typeof UNVERIFIED_ELECTION_LEAD_BUCKETS)[number];

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const UNOFFICIAL_URL_OR_LABEL_RE =
  /\b(?:unofficial|election[-_\s]?night|preliminary|not[-_\s]?certified|enight|draft[-_\s]?results?)\b/iu;

const NON_CANVASS_URL_NOISE_RE =
  /\b(?:sample[-_\s]?ballot|voter[-_\s]?guide|candidate[-_\s]?calendar|filing[-_\s]?packet|filing[-_\s]?guide|brochure)\b/iu;

const ISO_DATE_IN_TEXT_RE = /\b(20[12]\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u;
const SLASH_DATE_IN_TEXT_RE = /\b(0?[1-9]|1[0-2])[-/_](0?[1-9]|[12]\d|3[01])[-/_](20[12]\d)\b/u;
const MONTH_NAME_DATE_RE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20[12]\d)\b/iu;
const YEAR_HINT_RE = /\b(20[12]\d)\b/u;

const MONTH_INDEX: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

const COUNTY_ARCHIVE_COPY_URL_RE = /^\s*county_copy_url:\s*['"]?(https:\/\/[^\s'"]+)['"]?\s*$/gmu;

const ORIGIN_PRIORITY: Readonly<Record<DiscoveredCanvassOrigin, number>> = {
  canvass_filing: 0,
  mirror_revize_canvass: 1,
  mirror_s3_canvass: 2,
};

export type DiscoveredCanvassPdfTarget = {
  readonly state: string;
  readonly origin: DiscoveredCanvassOrigin;
  readonly bucket: DiscoveredCanvassOrigin;
  readonly url: string;
  readonly host: string;
  readonly geoid: string | null;
  readonly countyName: string | null;
  readonly unitKey: string | null;
  readonly electionYearHint: number | null;
};

export type DiscoveredCanvassLoadOptions = {
  readonly state?: string;
  readonly discoveredDir?: string;
  readonly baseDataDir?: string;
  readonly excludedHosts?: ReadonlySet<string>;
  readonly curatedUrls?: ReadonlySet<string>;
  readonly electionNotices?: readonly DiscoveredElectionNotice[];
  readonly meetingPortals?: readonly DiscoveredMeetingPortal[];
  readonly heldIndex?: HeldDiscoveriesIndex;
};

export type DiscoveredCanvassSlice = {
  readonly slice: readonly DiscoveredCanvassPdfTarget[];
  readonly totalEligible: number;
  readonly sliceIndex: number;
  readonly totalSlices: number;
};

export type DiscoveredCanvassPdfFetchResult =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly finalUrl?: string }
  | { readonly ok: false; readonly reason: string };

export type DiscoveredCanvassPdfFetcher = (
  url: string,
  opts: { readonly state: string; readonly timeoutMs: number; readonly maxBytes: number },
) => Promise<DiscoveredCanvassPdfFetchResult>;

export type ParsedDiscoveredCanvassPdf = {
  readonly target: DiscoveredCanvassPdfTarget;
  readonly vendor: CanvassVendor;
  readonly certification: CanvassCertificationCheck;
  readonly electionDate: string | null;
  readonly certifiedStated: boolean;
  readonly tallies: readonly ContestTally[];
  readonly piiStrippedCount: number;
};

export type DiscoveredCanvassIngestionOutcome = {
  readonly state: string;
  readonly today: string;
  readonly totalEligible: number;
  readonly sliceIndex: number;
  readonly totalSlices: number;
  readonly attempted: number;
  readonly parsed: number;
  readonly talliesCount: number;
  readonly resolvedRows: readonly BResult[];
  readonly contestTerms: readonly ContestTermRow[];
  readonly entries: readonly ParsedDiscoveredCanvassPdf[];
  readonly timedOut: boolean;
  readonly fetcherUnavailable: boolean;
  readonly skippedUnofficial: number;
  readonly failed: number;
  readonly piiStrippedCount: number;
};

export const UnverifiedElectionReviewLeadSchema = z.strictObject({
  state: StateCodeSchema,
  county_geoid: z
    .string()
    .regex(/^\d{5}$/u, 'must be a 5-digit county FIPS GEOID')
    .nullable(),
  county_name: z.string().min(1).max(160).nullable(),
  url: SafeUrlSchema,
  host: z.string().min(3).max(253),
  bucket: z.enum(UNVERIFIED_ELECTION_LEAD_BUCKETS),
  is_pdf: z.boolean(),
  verified: z.literal(false),
  auto_proof: z.literal(false),
  review_required: z.literal(true),
  emitted_on: IsoDateSchema,
});
export type UnverifiedElectionReviewLead = z.infer<typeof UnverifiedElectionReviewLeadSchema>;

export const UnverifiedElectionReviewLeadsReportSchema = z.strictObject({
  version: z.literal(1),
  state: StateCodeSchema,
  emitted_on: IsoDateSchema,
  verified: z.literal(false),
  auto_proof: z.literal(false),
  counts: z.strictObject({
    off_ballot_cancel: z.int().min(0),
    special_election_vacancy: z.int().min(0),
    total: z.int().min(0),
  }),
  leads: z.array(UnverifiedElectionReviewLeadSchema).max(10_000),
});
export type UnverifiedElectionReviewLeadsReport = z.infer<
  typeof UnverifiedElectionReviewLeadsReportSchema
>;

function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, idx) => bytes[idx] === b);
}

/** Normalizes an HTTPS URL to a canonical deduplication key (lowercase host, no fragment or trailing slash). */
export function canonicalizeDiscoveredUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      return null;
    }
    parsed.hash = '';
    const host = parsed.hostname.toLowerCase().replace(/\.+$/u, '');
    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/u, '') : parsed.pathname;
    return `https://${host}${parsed.port !== '' ? `:${parsed.port}` : ''}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function sanitizeLabel(raw: string | undefined | null): string | null {
  if (raw === undefined || raw === null) return null;
  const { cleaned } = stripInlinePii(raw);
  const collapsed = cleaned.replace(/\s+/gu, ' ').trim();
  if (collapsed === '' || looksPersonal(collapsed) || containsAnyPii(collapsed)) return null;
  return collapsed.slice(0, 160);
}

function yearHintFromUrl(url: string): number | null {
  const match = YEAR_HINT_RE.exec(url);
  if (match?.[1] === undefined) return null;
  const year = Number(match[1]);
  return year >= 2016 && year <= 2035 ? year : null;
}

/**
 * Collects canonicalized URLs from existing curated county results registries
 * (`data/discovered/county-local-vote-papers.json` and `data/results/county-archive-manifest.yaml`)
 * so discovered canvass PDFs never duplicate or re-ingest curated county sources.
 */
export function collectCuratedCountyResultsUrlsSync(
  opts: {
    readonly baseDataDir?: string;
    readonly heldIndex?: HeldDiscoveriesIndex;
    readonly extraUrls?: ReadonlySet<string>;
  } = {},
): ReadonlySet<string> {
  const urls = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (raw === undefined || raw === null || raw === '') return;
    const key = canonicalizeDiscoveredUrl(raw);
    if (key !== null) urls.add(key);
  };

  const held = opts.heldIndex ?? loadHeldDiscoveriesSync(opts.baseDataDir);
  for (const paper of held.countyPapers.county_papers) {
    add(paper.url);
  }

  const manifestPath = join(
    opts.baseDataDir ?? dataDir(),
    'results',
    'county-archive-manifest.yaml',
  );
  if (existsSync(manifestPath)) {
    const raw = readFileSync(manifestPath, 'utf8');
    COUNTY_ARCHIVE_COPY_URL_RE.lastIndex = 0;
    let match: RegExpExecArray | null = COUNTY_ARCHIVE_COPY_URL_RE.exec(raw);
    while (match !== null) {
      add(match[1]);
      match = COUNTY_ARCHIVE_COPY_URL_RE.exec(raw);
    }
  }

  if (opts.extraUrls !== undefined) {
    for (const raw of opts.extraUrls) add(raw);
  }
  return urls;
}

function filterAndBuildCanvassTargets(
  electionNotices: readonly DiscoveredElectionNotice[],
  meetingPortals: readonly DiscoveredMeetingPortal[],
  opts: Omit<DiscoveredCanvassLoadOptions, 'discoveredDir' | 'electionNotices' | 'meetingPortals'>,
): readonly DiscoveredCanvassPdfTarget[] {
  const targetState = opts.state?.trim().toUpperCase();
  const excludedHosts = new Set(
    [...(opts.excludedHosts ?? [])].map((h) => h.trim().toLowerCase().replace(/\.+$/u, '')),
  );
  const curated = collectCuratedCountyResultsUrlsSync({
    ...(opts.baseDataDir !== undefined ? { baseDataDir: opts.baseDataDir } : {}),
    ...(opts.heldIndex !== undefined ? { heldIndex: opts.heldIndex } : {}),
    ...(opts.curatedUrls !== undefined ? { extraUrls: opts.curatedUrls } : {}),
  });

  const seenUrls = new Set<string>();
  const targets: DiscoveredCanvassPdfTarget[] = [];

  const acceptCandidate = (input: {
    readonly state: string;
    readonly origin: DiscoveredCanvassOrigin;
    readonly url: string;
    readonly host: string;
    readonly official?: boolean | undefined;
    readonly geoid?: string | undefined;
    readonly name?: string | undefined;
    readonly unitKey?: string | undefined;
    readonly unitKeyStatus?: 'resolved' | 'blocked' | undefined;
  }): void => {
    const upperState = input.state.trim().toUpperCase();
    if (targetState !== undefined && upperState !== targetState) return;
    if (!isOfficialDiscoveredEntry({ host: input.host, official: input.official })) return;
    const lowerHost = input.host.trim().toLowerCase().replace(/\.+$/u, '');
    if (
      excludedHosts.has(lowerHost) ||
      isForbiddenDiscoveredHost(lowerHost) ||
      forbiddenPlatformOfUrl(input.url) !== null
    ) {
      return;
    }
    const canonical = canonicalizeDiscoveredUrl(input.url);
    if (canonical === null) return;
    if (looksPersonal(input.url) || containsAnyPii(input.url)) return;
    if (UNOFFICIAL_URL_OR_LABEL_RE.test(input.url)) return;
    if (curated.has(canonical) || seenUrls.has(canonical)) return;
    seenUrls.add(canonical);

    const safeUnitKey =
      input.unitKeyStatus === 'blocked'
        ? null
        : input.unitKey !== undefined && /^census:\d{6}$/u.test(input.unitKey)
          ? input.unitKey
          : null;

    targets.push({
      state: upperState,
      origin: input.origin,
      bucket: input.origin,
      url: input.url,
      host: lowerHost,
      geoid: input.geoid ?? null,
      countyName: sanitizeLabel(input.name),
      unitKey: safeUnitKey,
      electionYearHint: yearHintFromUrl(input.url),
    });
  };

  for (const row of electionNotices) {
    if (row.bucket !== 'canvass_filing' || !row.isPdf) continue;
    acceptCandidate({
      state: row.state,
      origin: 'canvass_filing',
      url: row.url,
      host: row.host,
      official: row.official,
      geoid: row.geoid,
      name: row.name,
      unitKey: row.unitKey,
      unitKeyStatus: row.unitKeyStatus,
    });
  }

  for (const row of meetingPortals) {
    if (
      (row.bucket !== 'mirror_revize_canvass' && row.bucket !== 'mirror_s3_canvass') ||
      !row.isPdf ||
      !row.crawlable ||
      row.state === null
    ) {
      continue;
    }
    acceptCandidate({
      state: row.state,
      origin: row.bucket,
      url: row.url,
      host: row.host,
      official: row.official,
    });
  }

  // Deterministic ordering: prefer canvass/results URLs over non-canvass PDFs, prefer direct
  // county `canvass_filing` with GEOID first, then Revize mirrors, then S3 mirrors, then URL order.
  targets.sort((a, b) => {
    const aNoise = NON_CANVASS_URL_NOISE_RE.test(a.url) ? 1 : 0;
    const bNoise = NON_CANVASS_URL_NOISE_RE.test(b.url) ? 1 : 0;
    if (aNoise !== bNoise) return aNoise - bNoise;
    const aOrigin = ORIGIN_PRIORITY[a.origin];
    const bOrigin = ORIGIN_PRIORITY[b.origin];
    if (aOrigin !== bOrigin) return aOrigin - bOrigin;
    const aGeoid = a.geoid !== null ? 0 : 1;
    const bGeoid = b.geoid !== null ? 0 : 1;
    if (aGeoid !== bGeoid) return aGeoid - bGeoid;
    return a.state < b.state
      ? -1
      : a.state > b.state
        ? 1
        : a.url < b.url
          ? -1
          : a.url > b.url
            ? 1
            : 0;
  });

  return targets;
}

/**
 * Synchronously loads verified official canvass PDFs from `exa-county-elections-and-cancellations.json`
 * (`canvass_filing`) plus `exa-vendor-mirrors-and-portals.json` (`mirror_revize_canvass`,
 * `mirror_s3_canvass`), deduplicated against existing curated county results sources.
 */
export function loadDiscoveredCanvassPdfsSync(
  opts: DiscoveredCanvassLoadOptions = {},
): readonly DiscoveredCanvassPdfTarget[] {
  const notices = opts.electionNotices ?? loadDiscoveredElectionNoticesSync(opts.discoveredDir);
  const portals = opts.meetingPortals ?? loadDiscoveredMeetingPortalsSync(opts.discoveredDir);
  return filterAndBuildCanvassTargets(notices, portals, opts);
}

/** Async variant of `loadDiscoveredCanvassPdfsSync`. */
export async function loadDiscoveredCanvassPdfs(
  opts: DiscoveredCanvassLoadOptions = {},
): Promise<readonly DiscoveredCanvassPdfTarget[]> {
  const [notices, portals] = await Promise.all([
    opts.electionNotices !== undefined
      ? Promise.resolve(opts.electionNotices)
      : loadDiscoveredElectionNotices(opts.discoveredDir),
    opts.meetingPortals !== undefined
      ? Promise.resolve(opts.meetingPortals)
      : loadDiscoveredMeetingPortals(opts.discoveredDir),
  ]);
  return filterAndBuildCanvassTargets(notices, portals, opts);
}

function rotationSlotForDate(today: string, cadence: 'nightly' | 'weekly'): number {
  const parsed = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return 0;
  const days = Math.floor(parsed / 86_400_000);
  return cadence === 'weekly' ? Math.floor(days / 7) : days;
}

/**
 * Selects a bounded, deterministic rotating slice of discovered canvass PDFs for a given date
 * (`nightly` or `weekly` cadence), ensuring every target is visited across consecutive cycles
 * while bounding per-state work to `maxPerState` (default 20).
 */
export function selectRotatingDiscoveredCanvassSlice(
  targets: readonly DiscoveredCanvassPdfTarget[],
  opts: {
    readonly today: string;
    readonly maxPerState?: number;
    readonly cadence?: 'nightly' | 'weekly';
  },
): DiscoveredCanvassSlice {
  const maxPerState = Math.max(
    1,
    Math.floor(opts.maxPerState ?? DEFAULT_MAX_DISCOVERED_CANVASS_PDFS_PER_STATE),
  );
  const totalEligible = targets.length;
  if (totalEligible === 0) {
    return { slice: [], totalEligible: 0, sliceIndex: 0, totalSlices: 0 };
  }
  if (totalEligible <= maxPerState) {
    return { slice: [...targets], totalEligible, sliceIndex: 0, totalSlices: 1 };
  }
  const totalSlices = Math.ceil(totalEligible / maxPerState);
  const slot = rotationSlotForDate(opts.today, opts.cadence ?? 'nightly');
  const sliceIndex = ((slot % totalSlices) + totalSlices) % totalSlices;
  const start = sliceIndex * maxPerState;
  return {
    slice: targets.slice(start, start + maxPerState),
    totalEligible,
    sliceIndex,
    totalSlices,
  };
}

/**
 * Strips any inline PII (emails, phones, street addresses, PO boxes, SSNs, DOBs, voter IDs)
 * from a parsed `ContestTally`. Returns null if the contest title itself becomes empty or
 * retains personal contact data.
 */
export function stripCanvassTallyPii(
  tally: ContestTally,
): { readonly tally: ContestTally; readonly stripped: number } | null {
  let stripped = 0;

  const scrub = (value: string | null | undefined): string | null => {
    if (value === undefined || value === null) return null;
    const res = stripInlinePii(value);
    stripped += res.stripped;
    const trimmed = res.cleaned.replace(/\s+/gu, ' ').trim();
    if (trimmed === '' || looksPersonal(trimmed) || containsAnyPii(trimmed)) {
      if (trimmed !== '') stripped += 1;
      return null;
    }
    return trimmed;
  };

  const contestName = scrub(tally.contestName);
  if (contestName === null) return null;

  const candidates: ContestTally['candidates'][number][] = [];
  for (const cand of tally.candidates) {
    const cleanedName = scrub(cand.name);
    if (cleanedName === null) continue;
    const cleanedParty = scrub(cand.partyText);
    candidates.push({
      ...cand,
      name: cleanedName,
      partyText: cleanedParty,
    });
  }

  return {
    tally: {
      ...tally,
      contestName,
      jurisdictionText: scrub(tally.jurisdictionText),
      districtText: scrub(tally.districtText),
      partyText: scrub(tally.partyText),
      electionLabel: scrub(tally.electionLabel),
      ...(tally.contestGroupText !== undefined
        ? { contestGroupText: scrub(tally.contestGroupText) }
        : {}),
      candidates,
    },
    stripped,
  };
}

function normalizeIsoDateParts(year: string, month: string, day: string): string | null {
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  if (!IsoDateSchema.safeParse(iso).success) return null;
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) return null;
  return iso;
}

/**
 * Infers an explicit `YYYY-MM-DD` election date from a canvass PDF's header label or URL.
 * Rejects future dates relative to `today` so upcoming calendar/schedule PDFs are never treated
 * as completed election results.
 */
export function inferCanvassElectionDateHint(
  url: string,
  electionLabel: string | null,
  today: string,
): string | null {
  const sources = [electionLabel ?? '', decodeSafeUrl(url)];
  for (const text of sources) {
    if (text === '') continue;
    const isoMatch = ISO_DATE_IN_TEXT_RE.exec(text);
    if (isoMatch?.[1] !== undefined && isoMatch[2] !== undefined && isoMatch[3] !== undefined) {
      const candidate = normalizeIsoDateParts(isoMatch[1], isoMatch[2], isoMatch[3]);
      if (candidate !== null && candidate <= today) return candidate;
    }
    const monthMatch = MONTH_NAME_DATE_RE.exec(text);
    if (
      monthMatch?.[1] !== undefined &&
      monthMatch[2] !== undefined &&
      monthMatch[3] !== undefined
    ) {
      const monthNum = MONTH_INDEX[monthMatch[1].toLowerCase()];
      if (monthNum !== undefined) {
        const candidate = normalizeIsoDateParts(monthMatch[3], monthNum, monthMatch[2]);
        if (candidate !== null && candidate <= today) return candidate;
      }
    }
    const slashMatch = SLASH_DATE_IN_TEXT_RE.exec(text);
    if (
      slashMatch?.[1] !== undefined &&
      slashMatch[2] !== undefined &&
      slashMatch[3] !== undefined
    ) {
      const candidate = normalizeIsoDateParts(slashMatch[3], slashMatch[1], slashMatch[2]);
      if (candidate !== null && candidate <= today) return candidate;
    }
  }
  return null;
}

function decodeSafeUrl(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/**
 * Parses a fetched official discovered county canvass PDF (or extracted lines for testing) using
 * the shared `county-canvass-pdf` parser, enforcing the unofficial/election-night guard and
 * immediate PII stripping.
 */
export async function parseDiscoveredCanvassPdf(input: {
  readonly target: DiscoveredCanvassPdfTarget;
  readonly bytes?: Uint8Array;
  readonly lines?: readonly string[];
  readonly today: string;
}): Promise<ParsedDiscoveredCanvassPdf> {
  if (UNOFFICIAL_URL_OR_LABEL_RE.test(input.target.url)) {
    throw new Error(`unofficial discovered canvass URL refused: ${input.target.url}`);
  }
  const jurisdictionText = input.target.countyName;
  const parseOpts = {
    state: input.target.state,
    sourceId: 'county-canvass-pdf',
    jurisdictionText,
    allowUnofficialForSecondProof: false,
  } as const;

  let rawLines: readonly string[];
  if (input.lines !== undefined) {
    rawLines = input.lines;
  } else {
    const bytes = input.bytes;
    if (bytes === undefined || !isPdfBytes(bytes)) {
      throw new Error(`expected PDF bytes for ${input.target.url}`);
    }
    rawLines = await extractCanvassPdfLines(bytes, {
      sourceId: parseOpts.sourceId,
    });
  }

  let piiStrippedCount = 0;
  const scrubbedLines: string[] = [];
  for (const line of rawLines) {
    const { cleaned, stripped } = stripInlinePii(line);
    piiStrippedCount += stripped;
    const collapsed = cleaned.replace(/\s+/gu, ' ').trim();
    if (collapsed !== '') scrubbedLines.push(collapsed);
  }
  const parsed = parseCountyCanvassLines(scrubbedLines, parseOpts);

  if (
    !parsed.certification.accepted ||
    (parsed.electionLabel !== null && UNOFFICIAL_URL_OR_LABEL_RE.test(parsed.electionLabel))
  ) {
    throw new Error(`unofficial canvass rejected: ${parsed.certification.reason}`);
  }

  const cleanedTallies: ContestTally[] = [];
  for (const tally of parsed.tallies) {
    const scrubbed = stripCanvassTallyPii(tally);
    if (scrubbed === null) {
      piiStrippedCount += 1;
      continue;
    }
    piiStrippedCount += scrubbed.stripped;
    cleanedTallies.push(scrubbed.tally);
  }

  const electionDate = inferCanvassElectionDateHint(
    input.target.url,
    parsed.electionLabel,
    input.today,
  );

  return {
    target: input.target,
    vendor: parsed.vendor,
    certification: parsed.certification,
    electionDate,
    certifiedStated: parsed.certification.certified,
    tallies: sortTallies(cleanedTallies),
    piiStrippedCount,
  };
}

/**
 * Resolves parsed discovered county canvass tallies into `BResult` rows and `ContestTermRow`
 * metadata via the shared contest resolver without overwriting any existing curated or statewide
 * `source_key`.
 */
export function resolveDiscoveredCanvassTalliesToResults(input: {
  readonly state: ResultsState;
  readonly entries: readonly ParsedDiscoveredCanvassPdf[];
  readonly parseContext: ParseContext;
  readonly inventory: InventoryResolveContext;
  readonly certificationByElectionKey?: ReadonlyMap<string, string>;
  readonly archivedCertification?: ((contest: ArchivedContest) => string | null) | null;
  readonly existingSourceKeys?: ReadonlySet<string>;
  readonly today: string;
  readonly checkedAt: string;
}): {
  readonly rows: readonly BResult[];
  readonly contestTerms: readonly ContestTermRow[];
} {
  const existingKeys = input.existingSourceKeys ?? new Set<string>();
  const officeBySlug = new Map(input.parseContext.offices.map((o) => [o.slug, o] as const));
  const rowsByKey = new Map<string, BResult>();
  const termsByKey = new Map<string, ContestTermRow>();
  const sourceDescriptor = {
    id: 'county-local-vote-papers' as const,
    resolver: 'inventory' as const,
    severalPerDate: true,
    countyScoped: true,
  };

  for (const entry of input.entries) {
    const electionDate = entry.electionDate;
    if (electionDate === null || electionDate > input.today) continue;

    for (const tally of entry.tallies) {
      const resolved = resolveResultContests(
        input.state,
        tally,
        electionDate,
        entry.target.url,
        input.parseContext,
        sourceDescriptor,
        input.inventory,
      );
      for (const contest of resolved) {
        const party =
          contest.kind === 'primary' || contest.kind === 'primary_runoff' ? contest.party : null;
        const sourceKey = resultSourceKey(
          contest.officeSlug,
          electionDate,
          contest.kind,
          party,
          contest.seatKey,
        );
        if (existingKeys.has(sourceKey) || rowsByKey.has(sourceKey)) continue;

        const office = officeBySlug.get(contest.officeSlug);
        const magnitude = resolveContestMagnitude({
          tally,
          seatsUpNext: null,
          officeSeats: office?.seats,
          seatKey: contest.seatKey,
        });
        let turnoutClass: TurnoutClass | null = null;
        try {
          turnoutClass = classifyTurnout({
            date: electionDate,
            state: input.state,
            kind: contest.kind,
            party: contest.party,
            concurrentTopOffice: null,
          });
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
        }
        if (turnoutClass === null) continue;

        const certDate =
          contest.electionKey !== null
            ? (input.certificationByElectionKey?.get(contest.electionKey) ?? null)
            : (input.archivedCertification?.({
                officeSlug: contest.officeSlug,
                date: electionDate,
                kind: contest.kind,
                party: contest.party,
              }) ?? null);
        const certified =
          certDate !== null
            ? input.today > certDate
            : entry.certifiedStated && electionDate < input.today;

        const built = tallyToResult({
          tally,
          officeSlug: contest.officeSlug,
          officeTypeId: office?.officeTypeId,
          electionDate,
          kind: contest.kind,
          party: contest.party,
          seatKey: contest.seatKey,
          magnitude,
          officeSeats: office?.seats,
          electionKey: contest.electionKey,
          turnoutClass,
          certified,
          sourceUrl: entry.target.url,
          checkedAt: input.checkedAt,
        });
        if ('skipped' in built) continue;
        const winners = (built.candidates ?? []).filter((c) => c.winner).map((c) => c.name);
        if (winners.some((name) => suspiciousWinnerReason(name) !== null)) continue;

        rowsByKey.set(built.source_key, built);
        const parsedTerm = parseContestTerm(tally.contestName, { electionDate });
        if (parsedTerm !== null) {
          termsByKey.set(built.source_key, toContestTermRow(built.source_key, parsedTerm));
        }
      }
    }
  }

  return {
    rows: [...rowsByKey.values()].sort((a, b) =>
      a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0,
    ),
    contestTerms: [...termsByKey.values()].sort((a, b) =>
      a.result_key < b.result_key ? -1 : a.result_key > b.result_key ? 1 : 0,
    ),
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | 'timeout'> {
  if (timeoutMs <= 0) return 'timeout';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => {
          resolve('timeout');
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function defaultPdfFetcher(ctx: RunContext): DiscoveredCanvassPdfFetcher {
  return async (url, opts) => {
    const res = await ctx.fetcher.fetch({
      url,
      class: 'adapter',
      state: opts.state,
      maxBytes: opts.maxBytes,
      headersTimeoutMs: opts.timeoutMs,
      expectedKind: 'pdf',
    });
    if (res.kind !== 'ok') {
      return { ok: false, reason: res.kind };
    }
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      return { ok: false, reason: 'missing_cache_bytes' };
    }
    return { ok: true, bytes, finalUrl: res.finalUrl };
  };
}

/**
 * Runs a bounded rotating slice of verified official discovered county canvass PDFs for `state`
 * under a strict per-state timeout budget, strips PII, parses contests with `county-canvass-pdf`,
 * and optionally resolves contests into non-colliding `BResult` rows for `s07-results`.
 */
export async function ingestDiscoveredCountyCanvassesForState(
  ctx: RunContext,
  state: ResultsState,
  opts: {
    readonly maxPerState?: number;
    readonly cadence?: 'nightly' | 'weekly';
    readonly timeoutMs?: number;
    readonly perPdfTimeoutMs?: number;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly curatedUrls?: ReadonlySet<string>;
    readonly targets?: readonly DiscoveredCanvassPdfTarget[];
    readonly fetchPdf?: DiscoveredCanvassPdfFetcher;
    readonly parsePdf?: typeof parseDiscoveredCanvassPdf;
    readonly parseContext?: ParseContext;
    readonly inventory?: InventoryResolveContext;
    readonly certificationByElectionKey?: ReadonlyMap<string, string>;
    readonly archivedCertification?: ((contest: ArchivedContest) => string | null) | null;
    readonly existingSourceKeys?: ReadonlySet<string>;
    readonly nowMs?: () => number;
  } = {},
): Promise<DiscoveredCanvassIngestionOutcome> {
  const upperState = state.toUpperCase() as ResultsState;
  const allTargets =
    opts.targets ??
    loadDiscoveredCanvassPdfsSync({
      state: upperState,
      ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
      ...(opts.curatedUrls !== undefined ? { curatedUrls: opts.curatedUrls } : {}),
    });
  const selected = selectRotatingDiscoveredCanvassSlice(allTargets, {
    today: ctx.today,
    ...(opts.maxPerState !== undefined ? { maxPerState: opts.maxPerState } : {}),
    ...(opts.cadence !== undefined ? { cadence: opts.cadence } : {}),
  });

  const nowMs = opts.nowMs ?? (() => Date.now());
  const stateTimeoutMs = Math.max(1, opts.timeoutMs ?? DEFAULT_DISCOVERED_CANVASS_STATE_TIMEOUT_MS);
  const perPdfCapMs = Math.max(
    1,
    opts.perPdfTimeoutMs ?? DEFAULT_DISCOVERED_CANVASS_PER_PDF_TIMEOUT_MS,
  );
  const deadlineMs = nowMs() + stateTimeoutMs;
  const fetchPdf = opts.fetchPdf ?? defaultPdfFetcher(ctx);
  const parsePdf = opts.parsePdf ?? parseDiscoveredCanvassPdf;

  const entries: ParsedDiscoveredCanvassPdf[] = [];
  let attempted = 0;
  let parsedCount = 0;
  let talliesCount = 0;
  let timedOut = false;
  let fetcherUnavailable = false;
  let skippedUnofficial = 0;
  let failed = 0;
  let piiStrippedCount = 0;

  for (const target of selected.slice) {
    const remainingMs = deadlineMs - nowMs();
    if (remainingMs <= 0) {
      timedOut = true;
      break;
    }
    attempted += 1;
    const stepTimeoutMs = Math.min(perPdfCapMs, remainingMs);

    try {
      const fetched = await withTimeout(
        fetchPdf(target.url, {
          state: upperState,
          timeoutMs: stepTimeoutMs,
          maxBytes: DISCOVERED_CANVASS_MAX_BYTES,
        }),
        stepTimeoutMs,
      );
      if (fetched === 'timeout') {
        timedOut = true;
        break;
      }
      if (!fetched.ok) {
        failed += 1;
        continue;
      }
      if (fetched.finalUrl !== undefined && UNOFFICIAL_URL_OR_LABEL_RE.test(fetched.finalUrl)) {
        skippedUnofficial += 1;
        continue;
      }
      const remainingAfterFetch = deadlineMs - nowMs();
      if (remainingAfterFetch <= 0) {
        timedOut = true;
        break;
      }
      const parsed = await withTimeout(
        parsePdf({
          target,
          bytes: fetched.bytes,
          today: ctx.today,
        }),
        Math.min(perPdfCapMs, remainingAfterFetch),
      );
      if (parsed === 'timeout') {
        timedOut = true;
        break;
      }
      parsedCount += 1;
      talliesCount += parsed.tallies.length;
      piiStrippedCount += parsed.piiStrippedCount;
      if (parsed.tallies.length > 0) {
        entries.push(parsed);
      }
    } catch (error) {
      if (error instanceof FetcherUnavailableError) {
        fetcherUnavailable = true;
        break;
      }
      const msg = error instanceof Error ? error.message : String(error);
      if (/unofficial|election[-_\s]?night|preliminary/iu.test(msg)) {
        skippedUnofficial += 1;
      } else {
        failed += 1;
      }
    }
  }

  let resolvedRows: readonly BResult[] = [];
  let contestTerms: readonly ContestTermRow[] = [];
  if (entries.length > 0 && opts.parseContext !== undefined && opts.inventory !== undefined) {
    const resolved = resolveDiscoveredCanvassTalliesToResults({
      state: upperState,
      entries,
      parseContext: opts.parseContext,
      inventory: opts.inventory,
      ...(opts.certificationByElectionKey !== undefined
        ? { certificationByElectionKey: opts.certificationByElectionKey }
        : {}),
      ...(opts.archivedCertification !== undefined
        ? { archivedCertification: opts.archivedCertification }
        : {}),
      ...(opts.existingSourceKeys !== undefined
        ? { existingSourceKeys: opts.existingSourceKeys }
        : {}),
      today: ctx.today,
      checkedAt: ctx.now.toISOString(),
    });
    resolvedRows = resolved.rows;
    contestTerms = resolved.contestTerms;
  }

  ctx.log.info('discovered_county_canvasses.ingested', {
    state: upperState,
    total_eligible: selected.totalEligible,
    slice_index: selected.sliceIndex,
    total_slices: selected.totalSlices,
    attempted,
    parsed: parsedCount,
    tallies: talliesCount,
    resolved_rows: resolvedRows.length,
    timed_out: timedOut,
    fetcher_unavailable: fetcherUnavailable,
    skipped_unofficial: skippedUnofficial,
    failed,
    pii_stripped: piiStrippedCount,
  });

  return {
    state: upperState,
    today: ctx.today,
    totalEligible: selected.totalEligible,
    sliceIndex: selected.sliceIndex,
    totalSlices: selected.totalSlices,
    attempted,
    parsed: parsedCount,
    talliesCount,
    resolvedRows,
    contestTerms,
    entries,
    timedOut,
    fetcherUnavailable,
    skippedUnofficial,
    failed,
    piiStrippedCount,
  };
}

// ---------------------------------------------------------------------------------------------
// Zero-PII Unverified Election Review Leads (`off_ballot_cancel` & `special_election_vacancy`)
//
// CRITICAL GUARD: These discovered URLs are NEVER automatic legal proof of a cancelled election
// or vacancy and NEVER mutate officeholders or emit `no_vote` results. They route strictly to
// an unverified review queue (`verified: false`, `auto_proof: false`, `review_required: true`).

/** Bucket object key where per-state unverified election review leads are persisted. */
export function unverifiedElectionLeadsKey(state: string): string {
  return `pipeline-state/results/${state.trim().toUpperCase()}/discovered-election-leads.json`;
}

/**
 * Collects zero-PII unverified review leads for `off_ballot_cancel` and `special_election_vacancy`
 * from `data/discovered/exa-county-elections-and-cancellations.json`.
 */
export function collectUnverifiedElectionReviewLeads(opts: {
  readonly state?: string;
  readonly today: string;
  readonly discoveredDir?: string;
  readonly excludedHosts?: ReadonlySet<string>;
  readonly electionNotices?: readonly DiscoveredElectionNotice[];
}): readonly UnverifiedElectionReviewLead[] {
  const targetState = opts.state?.trim().toUpperCase();
  const excludedHosts = new Set(
    [...(opts.excludedHosts ?? [])].map((h) => h.trim().toLowerCase().replace(/\.+$/u, '')),
  );
  const notices = opts.electionNotices ?? loadDiscoveredElectionNoticesSync(opts.discoveredDir);
  const seenUrls = new Set<string>();
  const leads: UnverifiedElectionReviewLead[] = [];

  for (const row of notices) {
    if (row.bucket !== 'off_ballot_cancel' && row.bucket !== 'special_election_vacancy') {
      continue;
    }
    if (targetState !== undefined && row.state !== targetState) continue;
    if (!isOfficialDiscoveredEntry(row)) continue;
    const lowerHost = row.host.trim().toLowerCase().replace(/\.+$/u, '');
    if (
      excludedHosts.has(lowerHost) ||
      isForbiddenDiscoveredHost(lowerHost) ||
      forbiddenPlatformOfUrl(row.url) !== null
    ) {
      continue;
    }
    const canonical = canonicalizeDiscoveredUrl(row.url);
    if (canonical === null || seenUrls.has(canonical)) continue;
    if (looksPersonal(row.url) || containsAnyPii(row.url)) continue;
    seenUrls.add(canonical);

    const parsed = UnverifiedElectionReviewLeadSchema.safeParse({
      state: row.state,
      county_geoid: row.geoid ?? null,
      county_name: sanitizeLabel(row.name),
      url: row.url,
      host: lowerHost,
      bucket: row.bucket,
      is_pdf: row.isPdf,
      verified: false,
      auto_proof: false,
      review_required: true,
      emitted_on: opts.today,
    });
    if (parsed.success) {
      leads.push(parsed.data);
    }
  }

  leads.sort((a, b) =>
    a.state < b.state
      ? -1
      : a.state > b.state
        ? 1
        : a.bucket < b.bucket
          ? -1
          : a.bucket > b.bucket
            ? 1
            : (a.county_geoid ?? '') < (b.county_geoid ?? '')
              ? -1
              : (a.county_geoid ?? '') > (b.county_geoid ?? '')
                ? 1
                : a.url < b.url
                  ? -1
                  : a.url > b.url
                    ? 1
                    : 0,
  );

  return leads;
}

/**
 * Emits structured zero-PII unverified review leads for `off_ballot_cancel` and
 * `special_election_vacancy` in `state` by logging a summary and persisting a schema-validated
 * review queue artifact to the pipeline bucket. Never mutates officeholders or cancels elections.
 */
export async function emitUnverifiedElectionReviewLeads(
  ctx: RunContext,
  state: string,
  opts: {
    readonly discoveredDir?: string;
    readonly excludedHosts?: ReadonlySet<string>;
    readonly electionNotices?: readonly DiscoveredElectionNotice[];
    readonly persist?: boolean;
  } = {},
): Promise<UnverifiedElectionReviewLeadsReport> {
  const upperState = state.trim().toUpperCase();
  const leads = collectUnverifiedElectionReviewLeads({
    state: upperState,
    today: ctx.today,
    ...(opts.discoveredDir !== undefined ? { discoveredDir: opts.discoveredDir } : {}),
    ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
    ...(opts.electionNotices !== undefined ? { electionNotices: opts.electionNotices } : {}),
  });

  let cancelCount = 0;
  let vacancyCount = 0;
  for (const lead of leads) {
    if (lead.bucket === 'off_ballot_cancel') cancelCount += 1;
    else vacancyCount += 1;
  }

  const report = UnverifiedElectionReviewLeadsReportSchema.parse({
    version: 1,
    state: upperState,
    emitted_on: ctx.today,
    verified: false,
    auto_proof: false,
    counts: {
      off_ballot_cancel: cancelCount,
      special_election_vacancy: vacancyCount,
      total: leads.length,
    },
    leads,
  });

  if (leads.length > 0 && opts.persist !== false) {
    await ctx.bucket.putJson(
      unverifiedElectionLeadsKey(upperState),
      report,
      UnverifiedElectionReviewLeadsReportSchema,
    );
  }

  if (leads.length > 0) {
    ctx.log.info('discovered_election_leads.emitted', {
      state: upperState,
      off_ballot_cancel: cancelCount,
      special_election_vacancy: vacancyCount,
      total: leads.length,
      verified: false,
      auto_proof: false,
      persisted: opts.persist !== false,
    });
  }

  return report;
}
