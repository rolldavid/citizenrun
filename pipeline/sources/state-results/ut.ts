// Utah's statewide and county-level official election results (`ut-ltgov-results`): the Office of
// the Lieutenant Governor's Enhanced Voting portal (`electionresults.utah.gov`). The jurisdiction
// endpoint lists each election with its date and public slug; each election's `/data` endpoint
// returns the official statewide payload, `isOfficialResults`, and `mediaExportPath`, which points
// to the full `/cdn/results/<mediaExportPath>` export containing all 29 counties' `localResults[]`
// (county, municipal, school board, and special district contests with candidate party labels).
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

export const SOURCE_IDS = ['ut-ltgov-results'] as const;

const SOURCE_ID = 'ut-ltgov-results';
const HOST_URL = 'https://electionresults.utah.gov';
const CLIENT = 'Utah';
const HISTORY_FROM = '2018-01-01';

export const UT_JURISDICTION_URL = `${HOST_URL}/results/public/api/jurisdictions/${CLIENT}`;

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
const PRIMARY_LABEL = /\bprimary\b/iu;
const YES_NO_CHOICE = /^(?:yes|no|for|against|approve|reject|retain|do not retain)$/iu;
const QUESTION_CONTEST_TYPE =
  /\b(?:question|measure|referendum|proposition|amendment|retention)\b/iu;
const REPEATED_STATE_LOCAL_TITLE = /^State\s+School\s+Board\b/iu;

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

function optionParty(option: z.infer<typeof ExportOptionSchema>): string | null {
  const raw = option.politicalParty ?? option.party?.abbreviation ?? null;
  if (raw === null) return null;
  const cleaned = cleanCell(raw);
  return cleaned === '' ? null : cleaned;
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
  let contestName = tally.contestName;
  let partyText = tally.partyText;
  if (partyText === null && isPrimary) {
    const match = UT_PRIMARY_PARTY_PREFIX.exec(contestName);
    if (match?.[1] !== undefined) {
      partyText = match[1];
      contestName = contestName.slice(match[0].length).trim();
    }
  }
  return {
    ...tally,
    contestName,
    partyText,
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

  return sortTallies([...statewideTallies, ...mergeUtMultiCountyTallies(localTallies)]);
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
  certifiedLabel: null,
  parserVersion: 2,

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

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      try {
        const json = JSON.parse(decodeText(raw)) as { election?: unknown };
        if (json.election === undefined) return false;
        return parseEnhancedVotingElection(
          Buffer.from(JSON.stringify(json.election), 'utf8'),
          SOURCE_ID,
        ).certified;
      } catch {
        return false;
      }
    });
  },
};
