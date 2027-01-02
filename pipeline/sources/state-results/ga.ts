// Georgia's statewide and county-level official election results (`ga-sos-results`): the Secretary
// of State's Enhanced Voting portal (`results.sos.ga.gov`). The jurisdiction endpoint lists every
// statewide election with its date and public slug; each election's `/data` endpoint returns the
// official statewide JSON payload, `isOfficialResults`, and `mediaExportPath`, which points to the
// full `/cdn/results/Georgia/export-<election>.json` export containing all 159 counties'
// `localResults[]` (including uncontested county, municipal, school, and court contests).
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  DATA_MAX_BYTES,
  parseEnhancedVotingData,
  parseEnhancedVotingElection,
} from '../enhanced-voting.ts';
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

export const SOURCE_IDS = ['ga-sos-results'] as const;

const SOURCE_ID = 'ga-sos-results';
const HOST_URL = 'https://results.sos.ga.gov';
const CLIENT = 'Georgia';
const HISTORY_FROM = '2018-01-01';

export const GA_JURISDICTION_URL = `${HOST_URL}/results/public/api/jurisdictions/${CLIENT}`;
export const GA_ACCG_MAY_2026_URL = 'https://ers.accg.org/export.php?type=results&election_id=3';
export const GA_ACCG_JUNE_2026_RUNOFF_URL =
  'https://ers.accg.org/export.php?type=results&election_id=4';
export const GA_ACCG_JUNE_2026_RUNOFF_DATE = '2026-06-16';
export const GA_OPENELECTIONS_MAY_2024_URL =
  'https://raw.githubusercontent.com/openelections/openelections-sources-ga/master/2024/export-2024MayGenPri.json';
export const GA_OPENELECTIONS_JUN_2024_RUNOFF_URL =
  'https://raw.githubusercontent.com/openelections/openelections-sources-ga/master/2024/export-2024JunPriRunoff.json';
export const GA_OPENELECTIONS_NOV_2025_URL =
  'https://raw.githubusercontent.com/openelections/openelections-sources-ga/master/2025/export-MunicipalGeneralSpecialElectionPSC11042025.json';
export const GA_OPENELECTIONS_NOV_2025_DATE = '2025-11-04';
export const GA_UNOPPOSED_PRIMARY_PROVENANCE = 'won the primary, no candidate of the other party';

/** Cities that span multiple Georgia counties whose localResults tallies must be summed together. */
export const GA_MULTI_COUNTY_CITIES: ReadonlySet<string> = new Set([
  'atlanta',
  'austell',
  'baldwin',
  'braselton',
  'buford',
  'college park',
  'fort oglethorpe',
  'grayson',
  'harlem',
  'hoschton',
  'loganville',
  'palmetto',
  'perry',
  'royston',
  'social circle',
  'villa rica',
  'waycross',
  'west point',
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
  name: FlexibleTextSchema,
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

export type GaElection = {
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

/** Parses the Georgia jurisdiction JSON into its listed elections. */
export function parseGaJurisdiction(raw: Uint8Array): readonly GaElection[] {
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

/** The `/data` JSON URL for a Georgia Enhanced Voting election slug. */
export function gaElectionDataUrl(publicElectionId: string): string {
  return `${HOST_URL}/results/public/api/elections/${CLIENT}/${encodeURIComponent(publicElectionId)}/data`;
}

/**
 * The full CDN export JSON URL for a Georgia Enhanced Voting election. Accepts either a
 * `mediaExportPath` from `/data` (such as `Georgia/export-2024NovGen.json`) or a bare election id.
 */
export function gaElectionExportUrl(mediaExportPathOrId: string): string {
  const cleaned = mediaExportPathOrId.trim().replace(/^\/+/u, '');
  if (cleaned.includes('/')) {
    return `${HOST_URL}/cdn/results/${cleaned}`;
  }
  return `${HOST_URL}/cdn/results/${CLIENT}/export-${encodeURIComponent(cleaned)}.json`;
}

/** Extracts a safe relative `mediaExportPath` from a Georgia `/data` payload, or null if absent. */
export function extractGaMediaExportPath(raw: Uint8Array): string | null {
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
 * Picks the primary statewide election when multiple elections share a date: skips recount-only
 * entries when a regular election exists on that date, and prefers general/primary/presidential
 * elections over single-district special elections.
 */
export function selectGaElection(
  elections: readonly GaElection[],
  date: string,
): GaElection | null {
  const onDate = elections.filter((election) => election.date === date);
  if (onDate.length === 0) return null;
  if (onDate.length === 1) return onDate[0] ?? null;
  const nonRecount = onDate.filter((election) => !/\brecount\b/iu.test(election.name));
  const pool = nonRecount.length > 0 ? nonRecount : onDate;
  const score = (election: GaElection): number => {
    const name = election.name;
    if (/\bgeneral\s+election\b/iu.test(name) && !/\brunoff\b/iu.test(name)) return 4;
    if (/\bgeneral\s+primary\b/iu.test(name) && !/\brunoff\b/iu.test(name)) return 3;
    if (/\bpresidential\s+preference\s+primary\b/iu.test(name)) return 3;
    if (/\bgeneral\b|\bprimary\b/iu.test(name)) return 2;
    return 1;
  };
  return (
    [...pool].sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ??
    null
  );
}

/** Trailing party suffix Georgia appends to partisan primary contest titles (`... - Rep`, `... - Dem`). */
const GA_PRIMARY_PARTY_SUFFIX =
  /(?:\s+-\s+(Rep|Dem|Republican|Democratic|Lib|Libertarian)|\s*\((Rep|Dem|Republican|Democratic|R|D|L)\))$/iu;
const PRIMARY_LABEL = /\bprimary\b/iu;
const INCUMBENT_TAG = /\s*\(I\)$/u;
const YES_NO_CHOICE = /^(?:yes|no|for|against|approve|reject|retain|do not retain)$/iu;
const QUESTION_CONTEST_TYPE = /\b(?:question|measure|referendum|proposition|amendment)\b/iu;
const ACCG_NON_FINAL = /^(?:no|n|false|0|unofficial|partial)$/iu;
const ACCG_NONPARTISAN_PARTY = /^(?:np|nonpartisan|non-partisan|none|n\/a|-)$/iu;
const UNEXPIRED_TITLE_MARKER = /\((?:s|special)\)|\b(?:unexpired|special(?:\s+election)?)\b/iu;

function normalizeCandidateName(name: string): string {
  return cleanCell(name)
    .replace(/""/gu, '"')
    .replace(INCUMBENT_TAG, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeGaCountyName(raw: string): string | null {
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

function optionParty(option: z.infer<typeof ExportOptionSchema>): string | null {
  const raw = option.politicalParty ?? option.party?.abbreviation ?? null;
  if (raw === null) return null;
  const cleaned = cleanCell(raw);
  return cleaned === '' ? null : cleaned;
}

function splitCityFromContest(contestName: string): string | null {
  const lower = contestName.toLowerCase();
  for (const city of GA_MULTI_COUNTY_CITIES) {
    const escaped = city.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    if (new RegExp(`(?:^|\\bcity\\s+of\\s+|\\b)${escaped}\\b`, 'iu').test(lower)) {
      return city
        .split(' ')
        .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
        .join(' ');
    }
  }
  return null;
}

function normalizeTally(tally: ContestTally, isPrimary: boolean): ContestTally {
  let contestName = tally.contestName;
  let partyText = tally.partyText;
  if (partyText === null && isPrimary) {
    const match = GA_PRIMARY_PARTY_SUFFIX.exec(contestName);
    const matchedParty = match?.[1] ?? match?.[2];
    if (match !== null && matchedParty !== undefined) {
      partyText = matchedParty;
      contestName = contestName.slice(0, match.index).trim();
    }
  }
  return {
    ...tally,
    contestName,
    partyText,
    candidates: tally.candidates
      .map((candidate) => ({
        ...candidate,
        name: normalizeCandidateName(candidate.name),
      }))
      .sort((a, b) => byteOrder(a.name, b.name)),
  };
}

function parseExportItem(
  item: z.infer<typeof ExportBallotItemSchema>,
  jurisdictionText: string | null,
  electionLabel: string | null,
  isPrimary: boolean,
): ContestTally | null {
  const contestName = flexibleText(item.name);
  if (contestName === '') return null;
  if (item.contestType && QUESTION_CONTEST_TYPE.test(item.contestType)) return null;
  const options = item.ballotOptions ?? item.summaryResults?.ballotOptions ?? [];
  if (options.length === 0 || isYesNoOnly(options)) return null;

  const accumulator = new ContestAccumulator(contestName, {
    districtText: null,
    partyText: cleanCell(item.partyName ?? undefined) || null,
    electionLabel,
  });
  const magnitude = parseExportMagnitude(item.voteFor, contestName);
  let added = 0;

  for (const option of options) {
    if (option.voteCount === null || option.voteCount === undefined) continue;
    const rawName = flexibleText(option.name);
    const qualified = option.isQualifiedWriteIn === true;
    const isUnnamedWriteIn = option.isWriteIn === true && !qualified;
    accumulator.add({
      choice: isUnnamedWriteIn ? 'Write-in' : rawName,
      namedWriteIn: qualified ? rawName : null,
      partyText: optionParty(option),
      votes: option.voteCount,
      place: null,
      magnitude,
    });
    added += 1;
  }
  if (added === 0) return null;
  return normalizeTally(accumulator.tally(SOURCE_ID, jurisdictionText), isPrimary);
}

function normalizedSplitContestKey(contestName: string, splitCity: string): string {
  const escaped = splitCity.toLowerCase().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return contestName
    .toLowerCase()
    .replace(/\b(?:city|town)\s+of\s+/gu, '')
    .replace(new RegExp(`\\b${escaped}\\b`, 'gu'), ' ')
    .replace(/\bcity\s+council\b/gu, 'council')
    .replace(/\bcouncil\s+member\b/gu, 'council')
    .replace(/\bdist\b/gu, 'district')
    .replace(/[-–—,()]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Sums multi-county split-city local tallies (for example Atlanta across Fulton and DeKalb,
 * College Park across Fulton and Clayton, Palmetto across Fulton and Coweta, Austell across Cobb
 * and Douglas, Baldwin across Banks and Habersham, Villa Rica across Carroll and Douglas) into
 * one combined tally before winners are derived.
 */
export function mergeGaMultiCountyTallies(tallies: readonly ContestTally[]): ContestTally[] {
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
      normalizedSplitContestKey(tally.contestName, splitCity),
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
 * Parses one Georgia Enhanced Voting `/data` JSON payload OR full `/cdn/results/Georgia/export-*.json`
 * payload (including `localResults[]` across all 159 counties) into tallies. Strips trailing
 * incumbent `(I)` tags and doubled quotation marks from candidate names, drops Yes/No ballot
 * questions, aggregates multi-county split-city contests, and preserves candidate party labels.
 */
export function parseGaData(raw: Uint8Array): readonly ContestTally[] {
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

  // Preserve exact legacy `/data` behavior when no `localResults` array is present.
  if (!hasLocalResults) {
    const parsed = parseEnhancedVotingData(raw, 'statewide', SOURCE_ID);
    const isPrimary = parsed.name !== null && PRIMARY_LABEL.test(parsed.name);
    const tallies = parsed.tallies.map((tally) => normalizeTally(tally, isPrimary));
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
    const countyName = normalizeGaCountyName(
      flexibleText(local.name) || local.countyName || local.localityName || '',
    );
    if (countyName === null) continue;
    const items = extractExportItems(local.ballotItems, local.results);
    for (const item of items) {
      const tally = parseExportItem(item, countyName, electionLabel, isPrimary);
      if (tally === null) continue;
      const statewideKey = `${tally.contestName.toLowerCase()}|${(tally.partyText ?? '').toLowerCase()}`;
      if (statewideNames.has(statewideKey)) continue;
      localTallies.push(tally);
    }
  }

  if (statewideTallies.length === 0 && localTallies.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the full export contains no candidate contests');
  }

  return sortTallies([...statewideTallies, ...mergeGaMultiCountyTallies(localTallies)]);
}

function canonicalGaParty(raw: string | null | undefined): string | null {
  const cleaned = cleanCell(raw ?? undefined);
  if (cleaned === '' || ACCG_NONPARTISAN_PARTY.test(cleaned)) return null;
  const lower = cleaned.toLowerCase();
  if (lower === 'r' || lower === 'rep' || lower === 'republican') return 'republican';
  if (lower === 'd' || lower === 'dem' || lower === 'democrat' || lower === 'democratic') {
    return 'democratic';
  }
  if (lower === 'l' || lower === 'lib' || lower === 'libertarian') return 'libertarian';
  return lower;
}

function readCsvField(row: Readonly<Record<string, string>>, keys: readonly string[]): string {
  for (const [k, v] of Object.entries(row)) {
    const norm = k
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '_');
    if (keys.includes(norm)) return cleanCell(v);
  }
  return '';
}

function parseWholeVotes(raw: string): number | null {
  const cleaned = raw.replace(/,/gu, '').trim();
  if (cleaned === '' || !/^\d+$/u.test(cleaned)) return null;
  const parsed = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Parses an ACCG county election results CSV export (May 2026 general primary / nonpartisan
 * election and June 2026 runoff) into normalized `ContestTally` rows. Skips rows marked
 * non-final by default, preserves nonpartisan (`partyText: null`) and partisan primary tallies,
 * and drops ballot questions.
 */
export function parseGaAccgCsv(
  raw: Uint8Array,
  options?: {
    readonly electionLabel?: string;
    readonly includeNonFinal?: boolean;
  },
): readonly ContestTally[] {
  const text = decodeText(raw);
  let records: Record<string, string>[];
  try {
    records = parseCsv<Record<string, string>>(text, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the ACCG results export is not valid CSV');
  }

  const electionLabel = options?.electionLabel ?? 'May 2026 General Primary / Nonpartisan Election';
  const includeNonFinal = options?.includeNonFinal === true;
  const buckets = new Map<
    string,
    {
      readonly county: string | null;
      readonly contestName: string;
      readonly partyText: string | null;
      readonly accumulator: ContestAccumulator;
      readonly choices: string[];
    }
  >();

  for (const record of records) {
    const finalCell = readCsvField(record, ['final', 'is_final', 'certified']);
    if (!includeNonFinal && finalCell !== '' && ACCG_NON_FINAL.test(finalCell)) {
      continue;
    }
    const rawRace = readCsvField(record, ['race', 'contest', 'office', 'office_name', 'title']);
    const rawCandidate = readCsvField(record, ['candidate', 'name', 'candidate_name', 'choice']);
    const votes = parseWholeVotes(readCsvField(record, ['votes', 'vote_count', 'total_votes']));
    if (rawRace === '' || rawCandidate === '' || votes === null) continue;
    if (QUESTION_CONTEST_TYPE.test(rawRace)) continue;

    const rawCounty = readCsvField(record, ['county', 'county_name', 'jurisdiction']);
    const county = normalizeGaCountyName(rawCounty);
    const rawPartyCol = readCsvField(record, ['party', 'political_party']);
    let contestName = rawRace;
    let partyText = canonicalGaParty(rawPartyCol);
    const suffixMatch = GA_PRIMARY_PARTY_SUFFIX.exec(contestName);
    const suffixParty = suffixMatch?.[1] ?? suffixMatch?.[2];
    if (suffixMatch !== null && suffixParty !== undefined) {
      if (partyText === null) partyText = canonicalGaParty(suffixParty);
      contestName = contestName.slice(0, suffixMatch.index).trim();
    }

    const key = [
      (county ?? '').toLowerCase(),
      contestName.toLowerCase(),
      (partyText ?? '').toLowerCase(),
    ].join('|');
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        county,
        contestName,
        partyText,
        accumulator: new ContestAccumulator(contestName, {
          districtText: null,
          partyText,
          electionLabel,
        }),
        choices: [],
      };
      buckets.set(key, bucket);
    }
    bucket.choices.push(rawCandidate);
    bucket.accumulator.add({
      choice: rawCandidate,
      namedWriteIn: null,
      partyText,
      votes,
      place: null,
      magnitude: parseSeatCountFromTitle(contestName) ?? 1,
    });
  }

  const tallies: ContestTally[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.choices.length > 0 && bucket.choices.every((c) => YES_NO_CHOICE.test(c))) continue;
    const tally = bucket.accumulator.tally(SOURCE_ID, bucket.county);
    tallies.push(normalizeTally(tally, bucket.partyText !== null));
  }
  return sortTallies(tallies);
}

function strictMajorityWinner(
  tally: ContestTally,
): { readonly name: string; readonly votes: number; readonly totalVotes: number } | null {
  if ((tally.magnitude ?? 1) !== 1 || tally.candidates.length === 0) return null;
  const totalVotes =
    tally.candidates.reduce((sum, c) => sum + c.votes, 0) + Math.max(0, tally.writeInTotal);
  if (totalVotes <= 0) return null;
  const sorted = [...tally.candidates].sort((a, b) => b.votes - a.votes);
  const top = sorted[0];
  if (top === undefined) return null;
  const second = sorted[1];
  if (second !== undefined && second.votes === top.votes) return null;
  if (top.votes * 2 <= totalVotes) return null;
  return { name: top.name, votes: top.votes, totalVotes };
}

/**
 * True when a Georgia May nonpartisan single-seat contest failed to produce a strict majority
 * (>50%) winner and therefore requires a June runoff under O.C.G.A. § 21-2-501(a)(1).
 */
export function requiresGaNonpartisanMayRunoff(tally: ContestTally): boolean {
  if (tally.partyText !== null || (tally.magnitude ?? 1) !== 1) return false;
  return strictMajorityWinner(tally) === null;
}

export type GaUnopposedPrimaryWinner = {
  readonly jurisdictionText: string | null;
  readonly contestName: string;
  readonly party: 'democratic' | 'republican';
  readonly winnerName: string;
  readonly winnerVotes: number;
  readonly totalVotes: number;
  readonly decidedIn: 'primary' | 'primary_runoff';
  readonly isUnexpired: boolean;
  readonly provenance: string;
  readonly caveat: string;
};

function gaSeatKey(jurisdictionText: string | null, contestName: string): string {
  return `${(jurisdictionText ?? '').trim().toLowerCase()}|${contestName.trim().toLowerCase()}`;
}

/**
 * Identifies Georgia partisan primary winners who face no candidate from the opposite major party
 * (using the May primary tallies and optional June primary runoff tallies). Contests where both
 * major parties fielded candidates, contests already superseded by a November general tally, and
 * primaries without a strict majority (>50%) and without a decided runoff are excluded.
 */
export function extractGaUnopposedPrimaryWinners(input: {
  readonly primaryTallies: readonly ContestTally[];
  readonly runoffTallies?: readonly ContestTally[];
  readonly generalTallies?: readonly ContestTally[];
}): readonly GaUnopposedPrimaryWinner[] {
  const generalSeats = new Set(
    (input.generalTallies ?? []).map((t) => gaSeatKey(t.jurisdictionText, t.contestName)),
  );
  const runoffBySeatAndParty = new Map<string, ContestTally>();
  for (const runoff of input.runoffTallies ?? []) {
    const party = canonicalGaParty(runoff.partyText);
    if (party === null) continue;
    runoffBySeatAndParty.set(
      `${gaSeatKey(runoff.jurisdictionText, runoff.contestName)}|${party}`,
      runoff,
    );
  }

  const bySeat = new Map<string, { readonly party: string; readonly tally: ContestTally }[]>();
  for (const tally of input.primaryTallies) {
    const party = canonicalGaParty(tally.partyText);
    if (party === null || tally.candidates.length === 0) continue;
    const key = gaSeatKey(tally.jurisdictionText, tally.contestName);
    const list = bySeat.get(key) ?? [];
    list.push({ party, tally });
    bySeat.set(key, list);
  }

  const out: GaUnopposedPrimaryWinner[] = [];
  for (const [seatKey, entries] of bySeat.entries()) {
    if (generalSeats.has(seatKey)) continue;
    const distinctParties = new Set(entries.map((e) => e.party));
    if (distinctParties.size !== 1) continue;
    const sole = entries[0];
    if (sole === undefined) continue;
    if (sole.party !== 'democratic' && sole.party !== 'republican') continue;

    const runoff = runoffBySeatAndParty.get(`${seatKey}|${sole.party}`);
    const decidedTally = runoff ?? sole.tally;
    const decidedIn = runoff !== undefined ? 'primary_runoff' : 'primary';
    const winner = strictMajorityWinner(decidedTally);
    if (winner === null) continue;

    out.push({
      jurisdictionText: sole.tally.jurisdictionText,
      contestName: sole.tally.contestName,
      party: sole.party,
      winnerName: winner.name,
      winnerVotes: winner.votes,
      totalVotes: winner.totalVotes,
      decidedIn,
      isUnexpired: UNEXPIRED_TITLE_MARKER.test(sole.tally.contestName),
      provenance: GA_UNOPPOSED_PRIMARY_PROVENANCE,
      caveat:
        'An independent or write-in candidate can still qualify for the November general election.',
    });
  }

  return out.sort(
    (a, b) =>
      byteOrder(a.jurisdictionText ?? '', b.jurisdictionText ?? '') ||
      byteOrder(a.contestName, b.contestName),
  );
}

/**
 * Canonical Georgia Superior Court judicial circuit display names (51 circuits, matching
 * `data/templates/ga/courts.yaml`). Keys are lowercase normalized circuit names.
 */
export const GA_SUPERIOR_CIRCUITS: Readonly<Record<string, string>> = Object.freeze({
  alapaha: 'Alapaha',
  alcovy: 'Alcovy',
  appalachian: 'Appalachian',
  atlanta: 'Atlanta',
  atlantic: 'Atlantic',
  augusta: 'Augusta',
  'bell-forsyth': 'Bell-Forsyth',
  'blue ridge': 'Blue Ridge',
  brunswick: 'Brunswick',
  chattahoochee: 'Chattahoochee',
  cherokee: 'Cherokee',
  clayton: 'Clayton',
  cobb: 'Cobb',
  columbia: 'Columbia',
  conasauga: 'Conasauga',
  cordele: 'Cordele',
  coweta: 'Coweta',
  dekalb: 'DeKalb',
  dougherty: 'Dougherty',
  douglas: 'Douglas',
  dublin: 'Dublin',
  eastern: 'Eastern',
  enotah: 'Enotah',
  flint: 'Flint',
  griffin: 'Griffin',
  gwinnett: 'Gwinnett',
  houston: 'Houston',
  'lookout mountain': 'Lookout Mountain',
  macon: 'Macon',
  middle: 'Middle',
  mountain: 'Mountain',
  northeastern: 'Northeastern',
  northern: 'Northern',
  ocmulgee: 'Ocmulgee',
  oconee: 'Oconee',
  ogeechee: 'Ogeechee',
  pataula: 'Pataula',
  paulding: 'Paulding',
  piedmont: 'Piedmont',
  rockdale: 'Rockdale',
  rome: 'Rome',
  'south georgia': 'South Georgia',
  southern: 'Southern',
  southwestern: 'Southwestern',
  tallapoosa: 'Tallapoosa',
  tifton: 'Tifton',
  toombs: 'Toombs',
  towaliga: 'Towaliga',
  waycross: 'Waycross',
  'west georgia': 'West Georgia',
  western: 'Western',
});

const GA_SUPERIOR_CIRCUIT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  chattachoochee: 'chattahoochee',
  ogechee: 'ogeechee',
  'stone mountain': 'dekalb',
});

export type ParsedGaSuperiorCourtTitle = {
  readonly circuitKey: string;
  readonly circuitName: string;
  readonly officeTitle: string;
  readonly seatTag: string;
  readonly normalizedSeatKey: string;
};

/**
 * Parses a Georgia Superior Court Judge contest title (from SOS Enhanced Voting JSON or ACCG CSV)
 * into its canonical judicial circuit and seat tag. Handles misspellings (`Chattachoochee`,
 * `Ogechee`, `Circut`), aliases (`Stone Mountain` -> `DeKalb`), bilingual Spanish tails
 * (`/ Para Juez...`), and parenthetical seat tags (`(Mason)`, `(Beyers)`, `(Mincey III)` ->
 * normalized seat key `mincey` so duplicate county printings merge cleanly). Returns `null` for
 * `Clerk of Superior Court` and all non-Superior-Court contests.
 */
export function parseGaSuperiorCourtTitle(rawTitle: string): ParsedGaSuperiorCourtTitle | null {
  const cleaned = cleanCell(rawTitle);
  if (cleaned === '' || /\bclerk\b/iu.test(cleaned)) return null;
  if (!/\bsuperior\s+court\b/iu.test(cleaned)) return null;

  // Extract trailing parenthetical seat tag before or after any Spanish translation suffix.
  let base = cleaned;
  let seatTag = '';
  const tailParen = /\(([^()]+)\)\s*$/u.exec(base);
  if (tailParen?.[1] !== undefined) {
    seatTag = cleanCell(tailParen[1]);
    base = base.slice(0, tailParen.index).trim();
  }
  base = base.replace(/\s*\/\s*para\s+juez.*$/iu, '').trim();
  if (seatTag === '') {
    const preSlashParen = /\(([^()]+)\)\s*$/u.exec(base);
    if (preSlashParen?.[1] !== undefined) {
      seatTag = cleanCell(preSlashParen[1]);
      base = base.slice(0, preSlashParen.index).trim();
    }
  }

  const match =
    /^(?:judge\s*(?:-|–|—|,)?\s*)?(?:of\s+the\s+)?superior\s+court(?:\s+judge)?\s*(?:-|–|—|,)?\s*(.+?)(?:\s+judicial)?(?:\s+circu?i?t)?$/iu.exec(
      base,
    );
  if (match?.[1] === undefined) return null;
  const rawCircuit = match[1]
    .replace(/\s+judicial$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
  const circuitKey = GA_SUPERIOR_CIRCUIT_ALIASES[rawCircuit] ?? rawCircuit;
  const circuitName = GA_SUPERIOR_CIRCUITS[circuitKey];
  if (circuitName === undefined) return null;

  // Normalize seat tag so county-level Roman numeral variants (`Mincey III` vs `Mincey`,
  // `Raymond III` vs `Raymond`, `Cox, Jr.` vs `Cox`) collapse to one seat key per judge.
  const normalizedSeatKey = seatTag
    .toLowerCase()
    .replace(/,?\s+\b(?:jr|sr|ii|iii|iv)\.?\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

  return {
    circuitKey,
    circuitName,
    officeTitle: `Judge of the Superior Court, ${circuitName} Judicial Circuit`,
    seatTag: seatTag || 'At Large',
    normalizedSeatKey: normalizedSeatKey || 'at-large',
  };
}

export type GaSuperiorCourtWinner = {
  readonly circuitKey: string;
  readonly circuitName: string;
  readonly officeTitle: string;
  readonly seatTag: string;
  readonly winnerName: string;
  readonly winnerVotes: number;
  readonly totalVotes: number;
  readonly electionYear: number;
  readonly electionDate: string;
  readonly decidedIn: 'nonpartisan_general' | 'nonpartisan_runoff';
  readonly termStart: string;
  readonly termEnd: string;
  readonly sourceKind: 'openelections_2024' | 'accg_2026';
};

function aggregateSuperiorTallies(
  tallies: readonly ContestTally[],
): Map<string, { readonly parsed: ParsedGaSuperiorCourtTitle; readonly tally: ContestTally }> {
  const bySeat = new Map<
    string,
    {
      readonly parsed: ParsedGaSuperiorCourtTitle;
      readonly candidates: Map<string, { readonly name: string; votes: number }>;
      writeInTotal: number;
      readonly sample: ContestTally;
    }
  >();

  for (const tally of tallies) {
    const parsed = parseGaSuperiorCourtTitle(tally.contestName);
    if (parsed === null) continue;
    // Prefer statewide tally when present (`jurisdictionText === null`); aggregate county rows
    // (such as ACCG exports) across counties of a multi-county circuit.
    const key = `${parsed.circuitKey}|${parsed.normalizedSeatKey}`;
    let bucket = bySeat.get(key);
    if (bucket === undefined) {
      bucket = {
        parsed,
        candidates: new Map(),
        writeInTotal: 0,
        sample: tally,
      };
      bySeat.set(key, bucket);
    } else if (bucket.sample.jurisdictionText === null && tally.jurisdictionText !== null) {
      // Never double-count local county copies on top of an already-summed statewide tally.
      continue;
    }
    bucket.writeInTotal += tally.writeInTotal;
    for (const candidate of tally.candidates) {
      const cleanName = normalizeCandidateName(candidate.name).replace(/''/gu, '"');
      const cKey = cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, ' ')
        .trim();
      const existing = bucket.candidates.get(cKey);
      if (existing === undefined) {
        bucket.candidates.set(cKey, { name: cleanName, votes: candidate.votes });
      } else {
        existing.votes += candidate.votes;
      }
    }
  }

  const result = new Map<
    string,
    { readonly parsed: ParsedGaSuperiorCourtTitle; readonly tally: ContestTally }
  >();
  for (const [key, bucket] of bySeat.entries()) {
    result.set(key, {
      parsed: bucket.parsed,
      tally: {
        ...bucket.sample,
        jurisdictionText: null,
        magnitude: 1,
        writeInTotal: bucket.writeInTotal,
        candidates: [...bucket.candidates.values()]
          .map((c) => ({
            name: c.name,
            partyText: null,
            votes: c.votes,
            writeIn: false,
          }))
          .sort((a, b) => byteOrder(a.name, b.name)),
      },
    });
  }
  return result;
}

export type ParsedGaStateCourtTitle = {
  readonly countyName: string;
  readonly officeTitle: string;
  readonly seatTag: string;
  readonly normalizedSeatKey: string;
};

/**
 * Parses a Georgia State Court Judge contest title (from ACCG May/June 2026 CSV exports)
 * into its canonical county name and seat tag. Explicitly rejects Solicitor / Solicitor-General
 * and Clerk contests so only elected State Court judges are returned.
 */
export function parseGaStateCourtTitle(
  rawTitle: string,
  jurisdictionText: string | null = null,
): ParsedGaStateCourtTitle | null {
  const cleaned = cleanCell(rawTitle);
  if (cleaned === '') return null;
  if (/\b(?:solicitor(?:\s*-?\s*general)?|clerk|magistrate|probate|superior)\b/iu.test(cleaned)) {
    return null;
  }
  if (!/\bstate\s+court\b/iu.test(cleaned)) return null;

  let base = cleaned;
  let seatTag = '';
  const tailParen = /\(([^()]+)\)\s*$/u.exec(base);
  if (tailParen?.[1] !== undefined) {
    seatTag = cleanCell(tailParen[1]);
    base = base.slice(0, tailParen.index).trim();
  }
  base = base.replace(/\s*\/\s*para\s+juez.*$/iu, '').trim();
  if (seatTag === '') {
    const postMatch = /\b(?:division|div\.?|post|seat)\s+([A-Z0-9-]+)\b/iu.exec(base);
    if (postMatch?.[1] !== undefined) {
      seatTag = `Division ${postMatch[1].toUpperCase()}`;
    }
  }

  let countyRaw = '';
  const ofCounty =
    /\bstate\s+court(?:\s+judge)?\s*(?:of\s+|[-–—]\s*)?([A-Za-z][A-Za-z .'-]+?)\s+county\b/iu.exec(
      base,
    );
  const leadingCounty =
    /^([A-Za-z][A-Za-z .'-]+?)\s+county\s+(?:judge\s+of\s+the\s+)?state\s+court\b/iu.exec(base);
  if (ofCounty?.[1] !== undefined) {
    countyRaw = cleanCell(ofCounty[1]);
  } else if (leadingCounty?.[1] !== undefined) {
    countyRaw = cleanCell(leadingCounty[1]);
  } else if (jurisdictionText !== null && jurisdictionText.trim() !== '') {
    countyRaw = cleanCell(jurisdictionText).replace(/\s+county$/iu, '');
  }
  if (countyRaw === '') return null;

  const countyName = countyRaw
    .replace(/\s+county$/iu, '')
    .split(/\s+/u)
    .map((w) =>
      w.toLowerCase() === 'dekalb'
        ? 'DeKalb'
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
    )
    .join(' ');

  const normalizedSeatKey = seatTag
    .toLowerCase()
    .replace(/,?\s+\b(?:jr|sr|ii|iii|iv)\.?\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

  return {
    countyName,
    officeTitle: `Judge of the State Court of ${countyName} County`,
    seatTag: seatTag || 'At Large',
    normalizedSeatKey: normalizedSeatKey || 'at-large',
  };
}

export type GaStateCourtWinner = {
  readonly countyName: string;
  readonly officeTitle: string;
  readonly seatTag: string;
  readonly winnerName: string;
  readonly winnerVotes: number;
  readonly totalVotes: number;
  readonly electionYear: number;
  readonly electionDate: string;
  readonly decidedIn: 'nonpartisan_general' | 'nonpartisan_runoff';
  readonly termStart: string;
  readonly termEnd: string;
};

/**
 * Extracts incoming Georgia State Court Judges elected in May 2026 (plus June 2026 runoffs)
 * from the ACCG export (`ers.accg.org`). Explicitly ignores solicitors and clerks; terms begin
 * on January 1, 2027 (O.C.G.A. § 15-7-20).
 */
export function extractGaStateCourtJudges(input: {
  readonly may2026Tallies?: readonly ContestTally[];
  readonly jun2026RunoffTallies?: readonly ContestTally[];
}): readonly GaStateCourtWinner[] {
  const aggregate = (tallies: readonly ContestTally[]) => {
    const bySeat = new Map<
      string,
      {
        readonly parsed: ParsedGaStateCourtTitle;
        readonly candidates: Map<string, { readonly name: string; votes: number }>;
        writeInTotal: number;
        readonly sample: ContestTally;
      }
    >();
    for (const tally of tallies) {
      const parsed = parseGaStateCourtTitle(tally.contestName, tally.jurisdictionText);
      if (parsed === null) continue;
      const key = `${parsed.countyName.toLowerCase()}|${parsed.normalizedSeatKey}`;
      let bucket = bySeat.get(key);
      if (bucket === undefined) {
        bucket = { parsed, candidates: new Map(), writeInTotal: 0, sample: tally };
        bySeat.set(key, bucket);
      }
      bucket.writeInTotal += tally.writeInTotal;
      for (const candidate of tally.candidates) {
        const cleanName = normalizeCandidateName(candidate.name).replace(/''/gu, '"');
        const cKey = cleanName
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, ' ')
          .trim();
        const existing = bucket.candidates.get(cKey);
        if (existing === undefined) {
          bucket.candidates.set(cKey, { name: cleanName, votes: candidate.votes });
        } else {
          existing.votes += candidate.votes;
        }
      }
    }
    const out = new Map<
      string,
      { readonly parsed: ParsedGaStateCourtTitle; readonly tally: ContestTally }
    >();
    for (const [key, bucket] of bySeat.entries()) {
      out.set(key, {
        parsed: bucket.parsed,
        tally: {
          ...bucket.sample,
          magnitude: 1,
          writeInTotal: bucket.writeInTotal,
          candidates: [...bucket.candidates.values()]
            .map((c) => ({ name: c.name, partyText: null, votes: c.votes, writeIn: false }))
            .sort((a, b) => byteOrder(a.name, b.name)),
        },
      });
    }
    return out;
  };

  const primaryBySeat = aggregate(input.may2026Tallies ?? []);
  const runoffBySeat = aggregate(input.jun2026RunoffTallies ?? []);
  const winners: GaStateCourtWinner[] = [];

  for (const [seatKey, { parsed, tally }] of primaryBySeat.entries()) {
    const runoff = runoffBySeat.get(seatKey);
    let winner = strictMajorityWinner(tally);
    let decidedIn: 'nonpartisan_general' | 'nonpartisan_runoff' = 'nonpartisan_general';
    let electionDate = '2026-05-19';
    if (winner === null && runoff !== undefined) {
      winner = strictMajorityWinner(runoff.tally);
      decidedIn = 'nonpartisan_runoff';
      electionDate = '2026-06-16';
    }
    if (winner === null) continue;
    winners.push({
      countyName: parsed.countyName,
      officeTitle: parsed.officeTitle,
      seatTag: parsed.seatTag,
      winnerName: winner.name,
      winnerVotes: winner.votes,
      totalVotes: winner.totalVotes,
      electionYear: 2026,
      electionDate,
      decidedIn,
      termStart: '2027-01-01',
      termEnd: '2030-12-31',
    });
  }

  return winners.sort(
    (a, b) => byteOrder(a.countyName, b.countyName) || byteOrder(a.winnerName, b.winnerName),
  );
}

/**
 * Extracts sitting and incoming Georgia Superior Court Judges across all 51 judicial circuits
 * from the May 2024 state nonpartisan general + June 2024 runoff exports (OpenElections public
 * copy) and the May 2026 ACCG export (+ optional June 2026 runoff).
 *
 * Always selects the winner by votes (never the parenthetical seat name in the contest title),
 * resolves the four May 2024 plurality contests via the June 2024 runoff, merges multi-county
 * ACCG circuit rows and Roman numeral seat-tag variants (`Mincey III`/`Mincey`), and lets newer
 * 2026 winners supersede matching 2024 seat tags.
 */
export function extractGaSuperiorCourtJudges(input: {
  readonly may2024Tallies?: readonly ContestTally[];
  readonly jun2024RunoffTallies?: readonly ContestTally[];
  readonly may2026Tallies?: readonly ContestTally[];
  readonly jun2026RunoffTallies?: readonly ContestTally[];
}): readonly GaSuperiorCourtWinner[] {
  const winners = new Map<string, GaSuperiorCourtWinner>();

  const applyCycle = (
    primaryTallies: readonly ContestTally[] | undefined,
    runoffTallies: readonly ContestTally[] | undefined,
    cycle: {
      readonly year: number;
      readonly mainDate: string;
      readonly runoffDate: string;
      readonly sourceKind: 'openelections_2024' | 'accg_2026';
    },
  ): void => {
    if (primaryTallies === undefined || primaryTallies.length === 0) return;
    const primaryBySeat = aggregateSuperiorTallies(primaryTallies);
    const runoffBySeat = aggregateSuperiorTallies(runoffTallies ?? []);

    for (const [seatKey, { parsed, tally }] of primaryBySeat.entries()) {
      const runoff = runoffBySeat.get(seatKey);
      let winner = strictMajorityWinner(tally);
      let decidedIn: 'nonpartisan_general' | 'nonpartisan_runoff' = 'nonpartisan_general';
      let electionDate = cycle.mainDate;
      if (winner === null && runoff !== undefined) {
        winner = strictMajorityWinner(runoff.tally);
        decidedIn = 'nonpartisan_runoff';
        electionDate = cycle.runoffDate;
      }
      if (winner === null) continue;

      winners.set(`${String(cycle.year)}|${seatKey}`, {
        circuitKey: parsed.circuitKey,
        circuitName: parsed.circuitName,
        officeTitle: parsed.officeTitle,
        seatTag: parsed.seatTag,
        winnerName: winner.name,
        winnerVotes: winner.votes,
        totalVotes: winner.totalVotes,
        electionYear: cycle.year,
        electionDate,
        decidedIn,
        termStart: `${String(cycle.year + 1)}-01-01`,
        termEnd: `${String(cycle.year + 4)}-12-31`,
        sourceKind: cycle.sourceKind,
      });
    }
  };

  applyCycle(input.may2024Tallies, input.jun2024RunoffTallies, {
    year: 2024,
    mainDate: '2024-05-21',
    runoffDate: '2024-06-18',
    sourceKind: 'openelections_2024',
  });
  applyCycle(input.may2026Tallies, input.jun2026RunoffTallies, {
    year: 2026,
    mainDate: '2026-05-19',
    runoffDate: '2026-06-16',
    sourceKind: 'accg_2026',
  });

  return [...winners.values()].sort(
    (a, b) =>
      byteOrder(a.circuitKey, b.circuitKey) ||
      byteOrder(a.winnerName, b.winnerName) ||
      a.electionYear - b.electionYear,
  );
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly GaElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly GaElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, GA_JURISDICTION_URL).then((page) =>
      page === null ? null : parseGaJurisdiction(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'GA',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  backfillListedDates: true,
  parserVersion: 3,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    let elections: readonly GaElection[] | null = null;
    try {
      elections = await runElections(ctx);
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
    }
    const dates = new Set<string>([GA_OPENELECTIONS_NOV_2025_DATE]);
    if (elections !== null) {
      for (const election of elections) {
        if (election.date >= HISTORY_FROM) dates.add(election.date);
      }
    }
    return [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const fetchAccgJuneFallback = async (): Promise<StoredExport | null> => {
      if (date !== GA_ACCG_JUNE_2026_RUNOFF_DATE) return null;
      try {
        return await downloadExport(ctx, SOURCE, {
          date,
          url: GA_ACCG_JUNE_2026_RUNOFF_URL,
          fileName: `accg-${date}.csv`,
          previous,
          maxBytes: EXPORT_MAX_BYTES,
        });
      } catch {
        return null;
      }
    };

    const fetchNov2025Archive = async (): Promise<StoredExport | null> => {
      if (date !== GA_OPENELECTIONS_NOV_2025_DATE) return null;
      try {
        return await downloadExport(ctx, SOURCE, {
          date,
          url: GA_OPENELECTIONS_NOV_2025_URL,
          fileName: 'export-MunicipalGeneralSpecialElectionPSC11042025.json',
          previous,
          maxBytes: EXPORT_MAX_BYTES,
        });
      } catch {
        return null;
      }
    };

    let elections: readonly GaElection[] | null = null;
    try {
      elections = await runElections(ctx);
    } catch (error) {
      if (error instanceof ResultsFetchError) {
        const archived = (await fetchNov2025Archive()) ?? (await fetchAccgJuneFallback());
        if (archived !== null) return archived;
      }
      throw error;
    }
    if (elections === null) {
      const archived = (await fetchNov2025Archive()) ?? (await fetchAccgJuneFallback());
      if (archived !== null) return archived;
      throw new ResultsFetchError(SOURCE_ID, 'jurisdiction_not_found');
    }
    const election = selectGaElection(elections, date);
    if (election === null) {
      return (await fetchNov2025Archive()) ?? (await fetchAccgJuneFallback());
    }

    let dataExport: StoredExport | null = null;
    try {
      dataExport = await downloadExport(ctx, SOURCE, {
        date,
        url: gaElectionDataUrl(election.id),
        fileName: `${election.id}.json`,
        previous,
        maxBytes: DATA_MAX_BYTES,
      });
    } catch (error) {
      if (error instanceof ResultsFetchError) {
        const archived = (await fetchNov2025Archive()) ?? (await fetchAccgJuneFallback());
        if (archived !== null) return archived;
      }
      throw error;
    }
    if (dataExport === null) {
      return (await fetchNov2025Archive()) ?? (await fetchAccgJuneFallback());
    }

    const dataBytes = await ctx.bucket.getBytes(dataExport.objectKey);
    if (dataBytes === null) return dataExport;
    const mediaExportPath = extractGaMediaExportPath(dataBytes);
    if (mediaExportPath === null) {
      return (await fetchAccgJuneFallback()) ?? dataExport;
    }

    const exportUrl = gaElectionExportUrl(mediaExportPath);
    const fullExport = await downloadExport(ctx, SOURCE, {
      date,
      url: exportUrl,
      fileName: `export-${election.id}.json`,
      previous,
      maxBytes: EXPORT_MAX_BYTES,
    });
    if (fullExport === null) return (await fetchAccgJuneFallback()) ?? dataExport;

    const fullBytes = await ctx.bucket.getBytes(fullExport.objectKey);
    if (fullBytes === null) return dataExport;

    // Attach official status and election metadata from `/data` onto the full CDN export
    // so `certifiedStored()` and `parseGaData()` preserve official certification state.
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

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => {
      const head = decodeText(raw).trimStart();
      if (head.startsWith('{') || head.startsWith('[')) {
        return parseGaData(raw);
      }
      if (/^"?county"?\s*,/iu.test(head)) {
        return parseGaAccgCsv(raw, {
          electionLabel:
            date === GA_ACCG_JUNE_2026_RUNOFF_DATE
              ? 'June 16, 2026 General Primary Runoff'
              : 'May 2026 General Primary / Nonpartisan Election',
        });
      }
      return parseGaData(raw);
    });
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      const head = decodeText(raw).trimStart();
      if (/^"?county"?\s*,/iu.test(head)) {
        return parseGaAccgCsv(raw).length > 0;
      }
      try {
        const json = JSON.parse(head) as { election?: unknown; electionName?: unknown };
        if (json.election !== undefined) {
          return parseEnhancedVotingElection(
            Buffer.from(JSON.stringify(json.election), 'utf8'),
            SOURCE_ID,
          ).certified;
        }
        if (stored.url === GA_OPENELECTIONS_NOV_2025_URL) {
          const title = typeof json.electionName === 'string' ? json.electionName : '';
          if (/\b(?:unofficial|preliminary|incomplete|draft)\b/iu.test(title)) {
            return false;
          }
          return parseGaData(raw).length > 0;
        }
        return false;
      } catch {
        return false;
      }
    });
  },
};
