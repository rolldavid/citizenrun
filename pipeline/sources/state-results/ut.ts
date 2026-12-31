// Utah's statewide and county-level official election results (`ut-ltgov-results`): the Office of
// the Lieutenant Governor's Enhanced Voting portal (`electionresults.utah.gov`). The jurisdiction
// endpoint lists each election with its date and public slug; each election's `/data` endpoint
// returns the statewide payload and `mediaExportPath`, which points to the full
// `/cdn/results/<mediaExportPath>` export containing all 29 counties' `localResults[]` (county,
// municipal, school board, and special district contests). Because the Enhanced Voting export lacks
// a reliable official-certification flag, official status is taken from the Lieutenant Governor's
// canvass certification pages on `vote.utah.gov`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { DATA_MAX_BYTES, parseEnhancedVotingData } from '../enhanced-voting.ts';
import { EXPORT_MAX_BYTES, ExportSidecarSchema, downloadExport } from './store.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
  parseVoteForInstruction,
  sortTallies,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ut-ltgov-results'] as const;

const SOURCE_ID = 'ut-ltgov-results';
const HOST_URL = 'https://electionresults.utah.gov';
const CLIENT = 'Utah';
const HISTORY_FROM = '2018-01-01';

export const UT_JURISDICTION_URL = `${HOST_URL}/results/public/api/jurisdictions/${CLIENT}`;

/** Default certified heading text on Utah statewide canvass pages (`vote.utah.gov`). */
export const UT_CERTIFIED_LABEL = 'Official Canvass';

/** Certified heading text on Utah municipal county-canvass certification pages (`vote.utah.gov`). */
export const UT_MUNICIPAL_CANVASS_LABEL = 'Canvass Certifications';

/** Verified state canvass certification pages on `vote.utah.gov`, keyed by election date. */
export const UT_CANVASS_PAGES: Readonly<Record<string, string>> = Object.freeze({
  '2025-11-04':
    'https://vote.utah.gov/county-canvass-certifications-and-results-2025-municipal-general-election/',
});

/** All 29 Utah counties, used to recognize signed county canvass links on state canvass pages. */
export const UT_COUNTIES: readonly string[] = Object.freeze([
  'Beaver',
  'Box Elder',
  'Cache',
  'Carbon',
  'Daggett',
  'Davis',
  'Duchesne',
  'Emery',
  'Garfield',
  'Grand',
  'Iron',
  'Juab',
  'Kane',
  'Millard',
  'Morgan',
  'Piute',
  'Rich',
  'Salt Lake',
  'San Juan',
  'Sanpete',
  'Sevier',
  'Summit',
  'Tooele',
  'Uintah',
  'Utah',
  'Wasatch',
  'Washington',
  'Wayne',
  'Weber',
]);

/** Returns the state canvass page URL for a Utah election date when one is recorded, else null. */
export function utCanvassPageUrl(date: string): string | null {
  return UT_CANVASS_PAGES[date] ?? null;
}

/**
 * Extracts the set of certified county names (`"<Name> County"`) that have a signed canvass PDF
 * link on a `vote.utah.gov` county canvass certification page.
 */
export function parseUtCanvassCounties(html: string): ReadonlySet<string> {
  const $ = load(html);
  const certified = new Set<string>();
  $('a[href]').each((_, anchor) => {
    const href = ($(anchor).attr('href') ?? '').trim();
    if (!/\.pdf(?:[?#].*)?$/iu.test(href)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const combined = `${text} ${decodeURIComponent(href).replace(/[_-]+/gu, ' ')}`;
    for (const county of UT_COUNTIES) {
      const escaped = county.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      if (
        new RegExp(`(?:^|[^A-Za-z])${escaped}(?:\\s+county)?(?:$|[^A-Za-z])`, 'iu').test(combined)
      ) {
        certified.add(`${county} County`);
      }
    }
  });
  return certified;
}

/** Cities spanning multiple Utah counties whose localResults tallies must be summed together. */
export const UT_MULTI_COUNTY_CITIES: ReadonlySet<string> = new Set([
  'park city',
  'bluffdale',
  'draper',
  'hooper',
  'santaquin',
  'south weber',
]);

const TextsSchema = z
  .array(z.object({ languageId: z.string().nullable(), text: z.string().nullable() }))
  .nullable();

const FlexibleTextSchema = z.union([z.string(), TextsSchema]).nullable().optional();

const JurisdictionSchema = z.object({
  elections: z
    .array(
      z.object({
        publicElectionId: z.string().min(1),
        electionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
        name: TextsSchema.optional(),
      }),
    )
    .nullable(),
});

const ExportOptionSchema = z.object({
  name: FlexibleTextSchema,
  voteCount: z.number().int().min(0).nullable().optional(),
  party: z.object({ abbreviation: z.string().nullable().optional() }).nullable().optional(),
  politicalParty: z.string().nullable().optional(),
  isWriteIn: z.boolean().nullable().optional(),
  isQualifiedWriteIn: z.boolean().nullable().optional(),
});

const ExportBallotItemSchema = z.object({
  id: z.union([z.string(), z.number()]).nullable().optional(),
  contestId: z.union([z.string(), z.number()]).nullable().optional(),
  name: FlexibleTextSchema,
  type: z.string().nullable().optional(),
  voteFor: z
    .union([z.number().int().min(0), z.string(), TextsSchema])
    .nullable()
    .optional(),
  contestType: z.string().nullable().optional(),
  partyName: z.string().nullable().optional(),
  ballotOptions: z.array(ExportOptionSchema).nullable().optional(),
  summaryResults: z
    .object({ ballotOptions: z.array(ExportOptionSchema).nullable().optional() })
    .nullable()
    .optional(),
});

const ExportResultsContainerSchema = z.union([
  z.array(ExportBallotItemSchema),
  z.object({
    ballotItems: z.array(ExportBallotItemSchema).nullable().optional(),
  }),
]);

const ExportLocalResultSchema = z.object({
  name: FlexibleTextSchema,
  countyName: z.string().nullable().optional(),
  localityName: z.string().nullable().optional(),
  ballotItems: z.array(ExportBallotItemSchema).nullable().optional(),
  results: ExportResultsContainerSchema.nullable().optional(),
});

const FullExportSchema = z.object({
  electionName: FlexibleTextSchema,
  election: z
    .object({
      name: FlexibleTextSchema,
      electionDate: z.string().nullable().optional(),
      isOfficialResults: z.boolean().nullable().optional(),
      isPrimary: z.boolean().nullable().optional(),
    })
    .nullable()
    .optional(),
  results: ExportResultsContainerSchema.nullable().optional(),
  ballotItems: z.array(ExportBallotItemSchema).nullable().optional(),
  localResults: z.array(ExportLocalResultSchema).nullable().optional(),
});

type ExportBallotItem = z.infer<typeof ExportBallotItemSchema>;

function extractExportItems(
  ballotItems: readonly ExportBallotItem[] | null | undefined,
  results: z.infer<typeof ExportResultsContainerSchema> | null | undefined,
): readonly ExportBallotItem[] {
  if (ballotItems !== null && ballotItems !== undefined) return ballotItems;
  if (results === null || results === undefined) return [];
  if (Array.isArray(results)) return results;
  return results.ballotItems ?? [];
}

export type UtElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
};

function englishText(texts: z.infer<typeof TextsSchema> | undefined): string {
  const list = (texts ?? []).filter((entry) => (entry.text ?? '').trim() !== '');
  const chosen = list.find((entry) => entry.languageId === 'en') ?? list[0];
  return chosen?.text?.trim().replace(/\s+/gu, ' ') ?? '';
}

function flexibleText(value: z.infer<typeof FlexibleTextSchema>): string {
  if (typeof value === 'string') return cleanCell(value);
  if (Array.isArray(value)) return englishText(value);
  return '';
}

/** Parses the Utah jurisdiction JSON into its listed elections. */
export function parseUtJurisdiction(raw: Uint8Array): readonly UtElection[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing is not JSON');
  }
  const parsed = JurisdictionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing has an unexpected shape');
  }
  return (parsed.data.elections ?? []).map((election) => ({
    id: election.publicElectionId,
    date: election.electionDate.slice(0, 10),
    name: englishText(election.name),
  }));
}

/** The `/data` JSON URL for a Utah Enhanced Voting election slug. */
export function utElectionDataUrl(publicElectionId: string): string {
  return `${HOST_URL}/results/public/api/elections/${CLIENT}/${encodeURIComponent(publicElectionId)}/data`;
}

/**
 * The full CDN export JSON URL for a Utah Enhanced Voting election. Preserves the exact case of
 * `mediaExportPath` (Utah uses both `utah/export-...` and `Utah/export-...` paths).
 */
export function utElectionExportUrl(mediaExportPathOrId: string): string {
  const cleaned = mediaExportPathOrId.trim().replace(/^\/+/u, '');
  if (cleaned.includes('/')) {
    return `${HOST_URL}/cdn/results/${cleaned}`;
  }
  return `${HOST_URL}/cdn/results/${CLIENT}/export-${encodeURIComponent(cleaned)}.json`;
}

/** Extracts a safe relative `mediaExportPath` from a Utah `/data` payload, or null if absent. */
export function extractUtMediaExportPath(raw: Uint8Array): string | null {
  try {
    const json = JSON.parse(decodeText(raw)) as {
      mediaExportPath?: unknown;
      jurisdiction?: { mediaExportPath?: unknown };
      election?: { mediaExportPath?: unknown };
    };
    const candidate =
      json.jurisdiction?.mediaExportPath ?? json.election?.mediaExportPath ?? json.mediaExportPath;
    if (typeof candidate !== 'string') return null;
    const trimmed = candidate.trim().replace(/^\/+/u, '');
    if (trimmed === '' || trimmed.includes('..') || /^https?:/iu.test(trimmed)) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Picks the main election when multiple elections share a date (for example, skipping a
 * single-race recount entry beside the full primary election).
 */
export function selectUtElection(
  elections: readonly UtElection[],
  date: string,
): UtElection | null {
  const onDate = elections.filter((election) => election.date === date);
  if (onDate.length === 0) return null;
  if (onDate.length === 1) return onDate[0] ?? null;
  const nonRecount = onDate.filter((election) => !/\brecount\b/iu.test(election.name));
  const pool = nonRecount.length > 0 ? nonRecount : onDate;
  return [...pool].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}

/** Leading party prefix Utah writes on partisan primary contests (`Republican For US Senate`). */
const UT_PRIMARY_PARTY_PREFIX =
  /^(Republican|Democratic|Libertarian|Constitution|Green|United Utah|Independent American)\s+For\s+/iu;
/** Leading `NONPARTISAN` prefix/word Utah writes on some contest titles (meaning no party, never changing office partianship). */
const UT_NONPARTISAN_TITLE_PREFIX = /^non[- ]?partisan(?:\s+for|\s*[-–—:]|\s)+/iu;
/** Party cell values that mean no party in Utah's state export (not an office-level nonpartisan classification). */
const UT_NONPARTISAN_PARTY_LABEL = /^non[- ]?partisan$/iu;
const PRIMARY_LABEL = /\bprimary\b/iu;
const YES_NO_CHOICE = /^(?:yes|no|for|against|approve|reject|retain|do not retain)$/iu;
const QUESTION_CONTEST_TYPE = /\b(?:question|measure|referendum|proposition|amendment)\b/iu;
const BALLOT_MEASURE_TITLE =
  /\b(?:amendment|proposition|prop\.?\s*\d|measure|referendum|question|bond|tax|levy|charter|incorporat\w*|annex\w*|recall|initiative|ordinance|resolution|local\s+option|opinion\s+question)\b/iu;
const NON_JUDICIAL_OFFICE_TITLE =
  /\b(?:attorney|commission(?:er)?|council|mayor|sheriff|clerk|auditor|recorder|treasurer|assessor|surveyor|governor|senat(?:or|e)|representative|congress|house|school\s+board|board\s+of\s+education|trustee|director|supervisor|constable|executive|controller)\b/iu;
const EXPLICIT_RETENTION_TITLE =
  /^(?:(?:shall\s+)?(?:justice\s+court\s+)?(?:judge|justice|honorable|hon\.?)\s+(.+?)(?:\s+be\s+retained\b.*)?|retention\s+of\s+(?:(?:justice\s+court\s+)?(?:judge|justice)\s+)?(.+?)|retain\s+(?:(?:justice\s+court\s+)?(?:judge|justice)\s+)?(.+?)|(?:justice\s+court\s+)?(?:judge|justice)\s*[-–—:]\s*(.+?))$/iu;
const PERSON_NAME_TOKEN = /^[A-Z][A-Za-z'.-]+$/u;
const PERSON_SUFFIX_TOKEN = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/u;
const REPEATED_STATE_LOCAL_TITLE = /^State\s+School\s+Board\b/iu;
/** Non-first ranked-choice voting rank columns published beside 1st Choice in Utah exports. */
const UT_RCV_SECONDARY_CHOICE =
  /\b(?:(?:2nd|3rd|[4-9]th|\d{2,}th)\s+choice|choice\s+(?:[2-9]|\d{2,})|rank\s+(?:[2-9]|\d{2,}))\b/iu;
/** First-choice ranked-choice voting marker on raw single-rank ballot items. */
const UT_RCV_FIRST_CHOICE =
  /(?:\s*[-–—:,]?\s*(?:1st\s+choice|first\s+choice|choice\s+1|rank\s+1))\s*$/iu;
/** Explicit final-round ranked-choice voting marker. */
const UT_RCV_FINAL_ROUND = /(?:\s*[-–—:,]?\s*final\s+round(?:\s+results?)?)\s*$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeUtCountyName(raw: string): string | null {
  const cleaned = cleanCell(raw);
  if (cleaned === '') return null;
  return /\bcounty$/iu.test(cleaned) ? cleaned : `${cleaned} County`;
}

function parseExportMagnitude(
  voteFor: z.infer<typeof ExportBallotItemSchema>['voteFor'],
  contestName: string,
): number | null {
  if (typeof voteFor === 'number') {
    if (voteFor >= 1 && voteFor <= 500) return voteFor;
    return parseSeatCountFromTitle(contestName);
  }
  const text = flexibleText(voteFor);
  return parseVoteForInstruction(text === '' ? null : text) ?? parseSeatCountFromTitle(contestName);
}

function isYesNoOnly(options: readonly z.infer<typeof ExportOptionSchema>[]): boolean {
  const named = options.map((opt) => flexibleText(opt.name)).filter((n) => n !== '');
  return named.length > 0 && named.every((n) => YES_NO_CHOICE.test(n));
}

function cleanUtPartyText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = cleanCell(raw);
  if (cleaned === '' || UT_NONPARTISAN_PARTY_LABEL.test(cleaned)) return null;
  return cleaned;
}

function stripNonpartisanContestPrefix(title: string): string {
  const stripped = title.replace(UT_NONPARTISAN_TITLE_PREFIX, '').trim();
  return stripped === '' ? title : stripped;
}

function isLikelyPersonName(text: string): boolean {
  const cleaned = cleanCell(text)
    .replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V)$/iu, ' $1')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || /\d/u.test(cleaned)) return false;
  if (BALLOT_MEASURE_TITLE.test(cleaned) || NON_JUDICIAL_OFFICE_TITLE.test(cleaned)) return false;
  const tokens = cleaned.split(' ').filter(Boolean);
  if (tokens.length < 2 || tokens.length > 5) return false;
  return tokens.every((token, index) =>
    index === tokens.length - 1
      ? PERSON_NAME_TOKEN.test(token) || PERSON_SUFFIX_TOKEN.test(token)
      : PERSON_NAME_TOKEN.test(token),
  );
}

/**
 * Recognizes Utah retention votes whose Yes/No ballot item uses a judge or person's name as its
 * contest title (for example, Salt Lake justice court retention contests typed as `Candidate`).
 * Returns the candidate name when it is a retention vote, or `null` for ballot measures and
 * non-judicial elected offices (such as an elected county attorney Yes/No contest).
 */
export function extractUtRetentionCandidate(contestName: string): string | null {
  const cleaned = cleanCell(contestName).replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || BALLOT_MEASURE_TITLE.test(cleaned)) return null;
  if (NON_JUDICIAL_OFFICE_TITLE.test(cleaned)) return null;
  const explicit = EXPLICIT_RETENTION_TITLE.exec(cleaned);
  if (explicit !== null) {
    const candidate = (explicit[1] ?? explicit[2] ?? explicit[3] ?? explicit[4] ?? '')
      .replace(/\s*\([^)]*\)\s*$/u, '')
      .replace(/\s*[-–—]\s*.*$/u, '')
      .trim();
    if (isLikelyPersonName(candidate)) return candidate;
  }
  return isLikelyPersonName(cleaned) ? cleaned : null;
}

function optionParty(option: z.infer<typeof ExportOptionSchema>): string | null {
  return cleanUtPartyText(option.politicalParty ?? option.party?.abbreviation ?? null);
}

function isStateScopedLocalItem(item: z.infer<typeof ExportBallotItemSchema>): boolean {
  const idText = String(item.id ?? item.contestId ?? '').trim();
  if (/^state/iu.test(idText)) return true;
  if (item.type && /^state/iu.test(item.type.trim())) return true;
  return false;
}

function splitCityFromContest(contestName: string): string | null {
  const lower = contestName.toLowerCase();
  for (const city of UT_MULTI_COUNTY_CITIES) {
    const escaped = city.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    if (new RegExp(`(?:^|\\b)${escaped}\\b`, 'iu').test(lower)) {
      return city
        .split(' ')
        .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
        .join(' ');
    }
  }
  return null;
}

function normalizeTally(tally: ContestTally, isPrimary: boolean): ContestTally {
  let contestName = stripNonpartisanContestPrefix(tally.contestName);
  let partyText = cleanUtPartyText(tally.partyText);
  if (partyText === null && isPrimary) {
    const match = UT_PRIMARY_PARTY_PREFIX.exec(contestName);
    if (match?.[1] !== undefined) {
      partyText = match[1];
      contestName = contestName.slice(match[0].length).trim();
    }
  }
  const candidates = tally.candidates.map((candidate) => ({
    ...candidate,
    partyText: cleanUtPartyText(candidate.partyText),
  }));
  return {
    ...tally,
    contestName,
    partyText,
    candidates,
  };
}

function parseExportItem(
  item: z.infer<typeof ExportBallotItemSchema>,
  jurisdictionText: string | null,
  electionLabel: string | null,
  isPrimary: boolean,
): ContestTally | null {
  const rawContestName = flexibleText(item.name);
  if (rawContestName === '') return null;
  if (UT_RCV_SECONDARY_CHOICE.test(rawContestName)) return null;
  const isRcvFirstChoice = UT_RCV_FIRST_CHOICE.test(rawContestName);
  const isRcvFinalRound = UT_RCV_FINAL_ROUND.test(rawContestName);
  const cleanedRcv = rawContestName
    .replace(UT_RCV_FIRST_CHOICE, '')
    .replace(UT_RCV_FINAL_ROUND, '')
    .trim();
  const contestName = stripNonpartisanContestPrefix(
    cleanedRcv === '' ? rawContestName : cleanedRcv,
  );
  if (item.contestType && QUESTION_CONTEST_TYPE.test(item.contestType)) return null;
  const options = item.ballotOptions ?? item.summaryResults?.ballotOptions ?? [];
  if (options.length === 0) return null;

  const yesNo = isYesNoOnly(options);
  let retentionCandidate: string | null = null;
  if (yesNo) {
    retentionCandidate = extractUtRetentionCandidate(contestName);
    if (retentionCandidate === null) return null;
  }

  const accumulator = new ContestAccumulator(contestName, {
    districtText: null,
    partyText: cleanUtPartyText(item.partyName),
    electionLabel,
  });
  const magnitude = yesNo ? null : parseExportMagnitude(item.voteFor, contestName);
  let added = 0;

  for (const option of options) {
    if (option.voteCount === null || option.voteCount === undefined) continue;
    const rawName = flexibleText(option.name);
    const qualified = option.isQualifiedWriteIn === true;
    const isUnnamedWriteIn = option.isWriteIn === true && !qualified;
    accumulator.add({
      choice: isUnnamedWriteIn ? 'Write-in' : rawName,
      namedWriteIn: qualified ? rawName : null,
      partyText: yesNo ? null : optionParty(option),
      votes: option.voteCount,
      place: null,
      magnitude,
    });
    added += 1;
  }
  if (added === 0) return null;
  const normalized = normalizeTally(accumulator.tally(SOURCE_ID, jurisdictionText), isPrimary);
  let holdWinner = false;
  if (isRcvFirstChoice && !isRcvFinalRound && !yesNo) {
    const seats = normalized.magnitude ?? 1;
    const totalVotes =
      normalized.candidates.reduce((sum, c) => sum + c.votes, 0) + normalized.writeInTotal;
    const topVotes = normalized.candidates.reduce((max, c) => Math.max(max, c.votes), 0);
    // In ranked-choice voting, only a single-seat first-round strict majority is final without
    // later elimination rounds; multi-seat STV and non-majority single-seat races hold winners.
    if (seats !== 1 || totalVotes <= 0 || topVotes * 2 <= totalVotes) {
      holdWinner = true;
    }
  }
  return {
    ...normalized,
    ...(retentionCandidate !== null ? { retentionCandidate } : {}),
    ...(holdWinner ? { holdWinner: true } : {}),
  };
}

/**
 * When a county publishes both a raw first-choice RCV tally (`holdWinner: true`) and a final-round
 * tally for the same contest, drops the raw first-choice duplicate so the final round wins.
 */
function preferUtRcvFinalRound(tallies: readonly ContestTally[]): ContestTally[] {
  const finalKeys = new Set<string>();
  const keyOf = (t: ContestTally): string =>
    [
      (t.jurisdictionText ?? '').toLowerCase(),
      t.contestName.toLowerCase(),
      (t.partyText ?? '').toLowerCase(),
    ].join('|');
  for (const tally of tallies) {
    if (tally.holdWinner !== true) {
      finalKeys.add(keyOf(tally));
    }
  }
  return tallies.filter((tally) => tally.holdWinner !== true || !finalKeys.has(keyOf(tally)));
}

/**
 * Sums multi-county split-city tallies (such as Park City across Summit and Wasatch counties)
 * into a single combined tally so winners reflect the complete municipal vote.
 */
export function mergeUtMultiCountyTallies(tallies: readonly ContestTally[]): ContestTally[] {
  const splitBuckets = new Map<
    string,
    {
      readonly city: string;
      readonly counties: Set<string>;
      readonly entries: ContestTally[];
    }
  >();
  const passthrough: ContestTally[] = [];

  for (const tally of tallies) {
    const splitCity =
      tally.jurisdictionText !== null ? splitCityFromContest(tally.contestName) : null;
    if (splitCity === null) {
      passthrough.push(tally);
      continue;
    }
    const key = [
      splitCity.toLowerCase(),
      tally.contestName.toLowerCase(),
      (tally.partyText ?? '').toLowerCase(),
    ].join('|');
    const existing = splitBuckets.get(key);
    if (existing === undefined) {
      splitBuckets.set(key, {
        city: splitCity,
        counties: new Set([tally.jurisdictionText ?? '']),
        entries: [tally],
      });
    } else {
      existing.counties.add(tally.jurisdictionText ?? '');
      existing.entries.push(tally);
    }
  }

  for (const bucket of splitBuckets.values()) {
    if (bucket.counties.size < 2) {
      passthrough.push(...bucket.entries);
      continue;
    }
    const first = bucket.entries[0];
    if (first === undefined) continue;
    const byCandidate = new Map<
      string,
      {
        readonly name: string;
        partyText: string | null;
        votes: number;
        readonly writeIn: boolean;
      }
    >();
    let writeInTotal = 0;
    let magnitude = first.magnitude;

    for (const entry of bucket.entries) {
      writeInTotal += entry.writeInTotal;
      if (magnitude === null && entry.magnitude !== null) magnitude = entry.magnitude;
      for (const candidate of entry.candidates) {
        const cKey = `${candidate.name.toLowerCase()}|${candidate.writeIn ? 'w' : 'c'}`;
        const existing = byCandidate.get(cKey);
        if (existing === undefined) {
          byCandidate.set(cKey, {
            name: candidate.name,
            partyText: candidate.partyText,
            votes: candidate.votes,
            writeIn: candidate.writeIn,
          });
        } else {
          existing.votes += candidate.votes;
          if (existing.partyText === null && candidate.partyText !== null) {
            existing.partyText = candidate.partyText;
          }
        }
      }
    }

    passthrough.push({
      contestName: first.contestName,
      jurisdictionText: bucket.city,
      districtText: first.districtText,
      partyText: first.partyText,
      electionLabel: first.electionLabel,
      magnitude,
      candidates: [...byCandidate.values()].sort((a, b) => byteOrder(a.name, b.name)),
      writeInTotal,
    });
  }

  return passthrough;
}

/**
 * Parses one Utah Enhanced Voting `/data` JSON payload OR full `/cdn/results/<mediaExportPath>`
 * export payload (including `localResults[]` across all 29 counties) into tallies. Extracts
 * leading party prefixes on primary elections, drops Yes/No judicial retention questions, skips
 * repeated statewide contests inside county `localResults[]`, sums split cities, and preserves
 * trimmed candidate party labels.
 */
export function parseUtData(raw: Uint8Array): readonly ContestTally[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the answer is not JSON');
  }

  const hasLocalResults =
    typeof json === 'object' &&
    json !== null &&
    Array.isArray((json as { localResults?: unknown }).localResults);

  if (!hasLocalResults) {
    const parsed = parseEnhancedVotingData(raw, 'statewide', SOURCE_ID);
    const isPrimary = parsed.name !== null && PRIMARY_LABEL.test(parsed.name);
    const tallies: ContestTally[] = [];
    for (const rawTally of parsed.tallies) {
      const normalized = normalizeTally(rawTally, isPrimary);
      const yesNo =
        normalized.candidates.length > 0 &&
        normalized.candidates.every((candidate) => YES_NO_CHOICE.test(candidate.name));
      if (yesNo) {
        const retentionCandidate = extractUtRetentionCandidate(normalized.contestName);
        if (retentionCandidate === null) continue;
        tallies.push({ ...normalized, magnitude: null, retentionCandidate });
      } else {
        tallies.push(normalized);
      }
    }
    return sortTallies(tallies);
  }

  const parsedExport = FullExportSchema.safeParse(json);
  if (!parsedExport.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the full export JSON has an unexpected shape');
  }

  const data = parsedExport.data;
  const electionLabel =
    flexibleText(data.election?.name) || flexibleText(data.electionName) || null;
  const isPrimary =
    data.election?.isPrimary === true ||
    (electionLabel !== null && PRIMARY_LABEL.test(electionLabel));

  const statewideTallies: ContestTally[] = [];
  const statewideNames = new Set<string>();
  const statewideItems = extractExportItems(data.ballotItems, data.results);

  for (const item of statewideItems) {
    const tally = parseExportItem(item, null, electionLabel, isPrimary);
    if (tally === null) continue;
    statewideTallies.push(tally);
    statewideNames.add(
      `${tally.contestName.toLowerCase()}|${(tally.partyText ?? '').toLowerCase()}`,
    );
  }

  const localTallies: ContestTally[] = [];
  for (const local of data.localResults ?? []) {
    const countyName = normalizeUtCountyName(
      flexibleText(local.name) || local.countyName || local.localityName || '',
    );
    if (countyName === null) continue;
    const items = extractExportItems(local.ballotItems, local.results);
    for (const item of items) {
      if (isStateScopedLocalItem(item)) continue;
      const tally = parseExportItem(item, countyName, electionLabel, isPrimary);
      if (tally === null) continue;
      if (REPEATED_STATE_LOCAL_TITLE.test(tally.contestName)) continue;
      const statewideKey = `${tally.contestName.toLowerCase()}|${(tally.partyText ?? '').toLowerCase()}`;
      if (statewideNames.has(statewideKey)) continue;
      localTallies.push(tally);
    }
  }

  if (statewideTallies.length === 0 && localTallies.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the full export contains no candidate contests');
  }

  return sortTallies([
    ...statewideTallies,
    ...mergeUtMultiCountyTallies(preferUtRcvFinalRound(localTallies)),
  ]);
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly UtElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly UtElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, UT_JURISDICTION_URL).then((page) =>
      page === null ? null : parseUtJurisdiction(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'UT',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: UT_CERTIFIED_LABEL,
  parserVersion: 4,
  backfillListedDates: true,

  certifiedLabelFor(stored: StoredExport): string {
    const url = utCanvassPageUrl(stored.date);
    if (url !== null && url.includes('/county-canvass-certifications-')) {
      return UT_MUNICIPAL_CANVASS_LABEL;
    }
    return UT_CERTIFIED_LABEL;
  },

  certifiedLabelUrl(stored: StoredExport): string | null {
    return utCanvassPageUrl(stored.date);
  },

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((election) => election.date))]
      .filter((date) => date >= HISTORY_FROM)
      .sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) {
      throw new ResultsFetchError(SOURCE_ID, 'jurisdiction_not_found');
    }
    const election = selectUtElection(elections, date);
    if (election === null) return null;

    const dataExport = await downloadExport(ctx, SOURCE, {
      date,
      url: utElectionDataUrl(election.id),
      fileName: `${election.id}.json`,
      previous,
      maxBytes: DATA_MAX_BYTES,
    });
    if (dataExport === null) return null;

    const dataBytes = await ctx.bucket.getBytes(dataExport.objectKey);
    if (dataBytes === null) return dataExport;
    const mediaExportPath = extractUtMediaExportPath(dataBytes);
    if (mediaExportPath === null) return dataExport;

    const exportUrl = utElectionExportUrl(mediaExportPath);
    const fullExport = await downloadExport(ctx, SOURCE, {
      date,
      url: exportUrl,
      fileName: `export-${election.id}.json`,
      previous,
      maxBytes: EXPORT_MAX_BYTES,
    });
    if (fullExport === null) return dataExport;

    const fullBytes = await ctx.bucket.getBytes(fullExport.objectKey);
    if (fullBytes === null) return dataExport;

    try {
      const dataJson = JSON.parse(decodeText(dataBytes)) as {
        jurisdiction?: unknown;
        election?: unknown;
        ballotItems?: unknown;
      };
      const exportJson = JSON.parse(decodeText(fullBytes)) as Record<string, unknown>;
      const merged = {
        ...exportJson,
        ...(dataJson.jurisdiction !== undefined ? { jurisdiction: dataJson.jurisdiction } : {}),
        ...(dataJson.election !== undefined ? { election: dataJson.election } : {}),
        ...(exportJson['ballotItems'] === undefined &&
        exportJson['results'] === undefined &&
        dataJson.ballotItems !== undefined
          ? { ballotItems: dataJson.ballotItems }
          : {}),
      };
      const mergedBytes = Buffer.from(JSON.stringify(merged), 'utf8');
      const written = await ctx.bucket.putBytes(
        fullExport.objectKey,
        mergedBytes,
        'application/json',
      );
      await ctx.bucket.putJson(
        `${fullExport.objectKey}.json`,
        {
          url: fullExport.url,
          fetched_at: fullExport.fetchedAt,
          sha256: written.sha256,
          etag: fullExport.etag,
          last_modified: fullExport.lastModified,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
      return {
        ...fullExport,
        sha256: written.sha256,
      };
    } catch {
      return dataExport;
    }
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseUtData(raw));
  },
};
