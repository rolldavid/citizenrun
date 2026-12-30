// Vermont Secretary of State open results feed (`vt-sos-open-results`), publishing per-election
// JSON shards at `static.electionresults.vermont.gov/elections/`.
//
// The election index (`elections/<guid>.json`) names the versioned shard paths for federal (`-f-`),
// statewide (`-s-`), state senate (`-sn-`), state house (`-h-`), county (`-cty-`), and town (`-t-`)
// contests. Summary rows labelled `County Wide`, `District Wide`, or `STATE WIDE` are dropped
// before summing town rows so votes are never double-counted. Ballot questions are skipped. For
// town justice of the peace contests, only towns with explicit winner marks produce winning
// candidates; contested towns without a result produce no candidates.
import { createHash } from 'node:crypto';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, fetchPage, parseJsonPayload, sortTallies } from './read.ts';
import { ExportSidecarSchema, exportKey, storedFileName } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';
import { extractVtBallotJusticeSeatCounts } from './vt-justice-seats.ts';

export const SOURCE_ID: ResultsSourceId = 'vt-sos-open-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

export const VT_OPEN_RESULTS_ORIGIN = 'https://static.electionresults.vermont.gov';
export const VT_OPEN_RESULTS_ELECTIONS_URL = `${VT_OPEN_RESULTS_ORIGIN}/elections/elections.json`;
export const VT_OPEN_RESULTS_2026_GENERAL_GUID = '68d61e96-1d28-4210-8c1d-8e90512ae105';
export const VT_OPEN_RESULTS_2026_GENERAL_URL = `${VT_OPEN_RESULTS_ORIGIN}/elections/${VT_OPEN_RESULTS_2026_GENERAL_GUID}.json`;

/** Vermont's ten incorporated cities as they appear in the open results feed. */
export const VT_CITY_NAMES: ReadonlySet<string> = new Set([
  'BARRE CITY',
  'BURLINGTON',
  'ESSEX JUNCTION CITY',
  'ESSEX JUNCTION',
  'MONTPELIER',
  'NEWPORT CITY',
  'RUTLAND CITY',
  'SAINT ALBANS CITY',
  'ST. ALBANS CITY',
  'SOUTH BURLINGTON',
  'VERGENNES',
  'WINOOSKI',
]);

export type VtOpenElectionEntry = {
  readonly electionGuid: string;
  readonly electionName: string;
  readonly electionDate: string;
  readonly electionTypeCode: string;
  readonly electionCategoryCode: string;
  readonly isOfficial: boolean;
  readonly isStateWideElection: boolean;
  readonly isGeneralElection: boolean;
};

export type VtOpenCandidateRow = {
  readonly cid?: number | null;
  readonly cn?: string | null;
  readonly vc?: number | null;
  readonly isWriteIn?: boolean | null;
  readonly isWinner?: boolean | null;
  readonly pn?: string | null;
};

export type VtOpenTownSlice = {
  readonly tn?: string | null;
  readonly ctyn?: string | null;
  readonly vf?: number | null;
  readonly io?: boolean | null;
  readonly rc?: readonly VtOpenCandidateRow[] | null;
  readonly wc?: readonly VtOpenCandidateRow[] | null;
};

export type VtOpenContestRow = {
  readonly oid?: number | null;
  readonly on?: string | null;
  readonly vf?: number | null;
  readonly otc?: string | null;
  readonly ctyn?: string | null;
  readonly dn?: string | null;
  readonly tn?: string | null;
  readonly bq?: unknown;
  readonly cs?: readonly VtOpenTownSlice[] | null;
};

export type VtOpenResultsBundle = {
  readonly electionDetails: {
    readonly electionGuid: string;
    readonly electionName: string;
    readonly electionDate: string;
    readonly isOfficial: boolean;
    readonly electionType?: string | null;
    readonly isGeneralElection?: boolean | null;
  };
  readonly federal?: {
    readonly d?: readonly { readonly o?: readonly VtOpenContestRow[] }[];
  } | null;
  readonly stateWide?: {
    readonly d?: readonly { readonly o?: readonly VtOpenContestRow[] }[];
  } | null;
  readonly senate?: { readonly d?: readonly { readonly o?: readonly VtOpenContestRow[] }[] } | null;
  readonly house?: { readonly d?: readonly { readonly o?: readonly VtOpenContestRow[] }[] } | null;
  readonly county?: {
    readonly d?: readonly { readonly co?: readonly VtOpenContestRow[] }[];
  } | null;
  readonly town?: { readonly d?: readonly { readonly o?: readonly VtOpenContestRow[] }[] } | null;
};

const SUMMARY_TOWN_RE = /^(?:county|district|state)\s+wide$/iu;
const AGGREGATE_WRITE_IN_RE =
  /^(?:other\s+write-?ins?|write-?ins?|scattering|total\s+write-?ins?)$/iu;

/** True when a `cs` row is an aggregate summary row (`County Wide`, `District Wide`, `STATE WIDE`). */
export function isVtSummaryRow(townName: string | null | undefined): boolean {
  if (townName === null || townName === undefined) return false;
  return SUMMARY_TOWN_RE.test(townName.replace(/\s+/gu, ' ').trim());
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Converts an all-caps feed string into clean title case while preserving punctuation and suffixes. */
export function vtTitleCase(raw: string): string {
  const collapsed = raw.replace(/\s+/gu, ' ').trim();
  if (collapsed === '') return '';
  return collapsed
    .toLowerCase()
    .replace(
      /(^|[\s\-/'("])([a-z])/gu,
      (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
    )
    .replace(/\bOf\b/gu, 'of')
    .replace(/\bThe\b/gu, 'the')
    .replace(/\bTo\b/gu, 'to')
    .replace(/\bIn\b/gu, 'in')
    .replace(/\b(Ii|Iii|Iv|Jr|Sr)\b/gu, (token) => {
      const upper = token.toUpperCase();
      if (upper === 'II' || upper === 'III' || upper === 'IV') return upper;
      return `${upper[0] ?? ''}${upper.slice(1).toLowerCase()}`;
    })
    .replace(/^Of\b/u, 'Of')
    .replace(/^The\b/u, 'The');
}

/** Canonical Vermont municipality name and kind (`city` vs `township`) from a feed town label. */
export function canonicalVtMunicipality(rawTown: string): {
  readonly name: string;
  readonly kind: 'city' | 'township';
  readonly label: string;
} {
  const upper = rawTown.replace(/\s+/gu, ' ').trim().toUpperCase();
  const isCity = VT_CITY_NAMES.has(upper);
  const stNormalized = vtTitleCase(upper).replace(/^Saint\s+/u, 'St. ');
  const stripped = stNormalized.replace(/\s+(?:City|Town)$/u, '').trim();
  const kind: 'city' | 'township' = isCity ? 'city' : 'township';
  const name = `${stripped} ${isCity ? 'city' : 'town'}`;
  const label = isCity
    ? /\bCity$/u.test(stNormalized)
      ? stNormalized
      : stripped
    : /\bTown$/u.test(stNormalized)
      ? stNormalized
      : stripped;
  return { name, kind, label };
}

/** Normalizes a Vermont county contest name from the feed to the canonical title. */
export function canonicalVtCountyOffice(rawOffice: string): string | null {
  const upper = rawOffice.replace(/\s+/gu, ' ').trim().toUpperCase();
  switch (upper) {
    case 'SHERIFF':
      return 'Sheriff';
    case "STATE'S ATTORNEY":
    case 'STATES ATTORNEY':
      return "State's Attorney";
    case 'HIGH BAILIFF':
      return 'High Bailiff';
    case 'ASSISTANT JUDGE':
    case 'ASSISTANT JUDGES':
      return 'Assistant Judge';
    case 'PROBATE JUDGE':
    case 'JUDGE OF PROBATE':
      return 'Probate Judge';
    default:
      return null;
  }
}

/** Normalizes a Vermont legislative district name from the feed (trims trailing underscore). */
export function canonicalVtDistrict(rawDistrict: string | null | undefined): string | null {
  if (rawDistrict === null || rawDistrict === undefined) return null;
  const cleaned = rawDistrict.replace(/_+$/u, '').replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return null;
  return vtTitleCase(cleaned);
}

/** Normalizes a party label from the open results feed; returns null for blank or missing labels. */
export function canonicalVtParty(rawParty: string | null | undefined): string | null {
  if (rawParty === null || rawParty === undefined) return null;
  const cleaned = rawParty.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return null;
  return vtTitleCase(cleaned);
}

function electionDateOf(raw: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
  return match?.[1] ?? null;
}

/** Parses `elections/elections.json` into statewide election entries. */
export function parseVtOpenElectionsList(raw: Uint8Array): readonly VtOpenElectionEntry[] {
  const parsed = parseJsonPayload(SOURCE_ID, raw);
  if (!Array.isArray(parsed)) {
    throw new ResultsFormatError(SOURCE_ID, 'elections.json is not an array');
  }
  const entries: VtOpenElectionEntry[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) continue;
    const guid = typeof item['electionGuid'] === 'string' ? item['electionGuid'].trim() : '';
    const date =
      typeof item['electionDate'] === 'string' ? electionDateOf(item['electionDate']) : null;
    if (guid === '' || date === null) continue;
    entries.push({
      electionGuid: guid,
      electionName: typeof item['electionName'] === 'string' ? item['electionName'].trim() : '',
      electionDate: date,
      electionTypeCode:
        typeof item['electionTypeCode'] === 'string' ? item['electionTypeCode'].trim() : '',
      electionCategoryCode:
        typeof item['electionCategoryCode'] === 'string' ? item['electionCategoryCode'].trim() : '',
      isOfficial: item['isOfficial'] === true,
      isStateWideElection: item['isStateWideElection'] === true,
      isGeneralElection: item['isGeneralElection'] === true,
    });
  }
  return entries;
}

function normalizedShardUrl(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null;
  const cleaned = rawPath.replaceAll('\\', '/').replace(/^\/+/u, '').trim();
  if (cleaned === '' || !/^elections\/[A-Za-z0-9._/-]+\.json$/u.test(cleaned)) return null;
  return `${VT_OPEN_RESULTS_ORIGIN}/${cleaned}`;
}

function extractShardPath(index: Readonly<Record<string, unknown>>, key: string): string | null {
  const section = index[key];
  if (!isRecord(section) || section['isEnable'] !== true) return null;
  return normalizedShardUrl(section['path']);
}

function voteCountOf(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  return 0;
}

function candidateNameOf(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return raw.replace(/\s+/gu, ' ').trim();
}

function electionLabelOf(bundle: VtOpenResultsBundle): string | null {
  const type = bundle.electionDetails.electionType?.trim();
  if (type) return `${vtTitleCase(type)} Election`;
  if (bundle.electionDetails.isGeneralElection === true) return 'General Election';
  const name = bundle.electionDetails.electionName.trim();
  return name === '' ? null : vtTitleCase(name);
}

/**
 * Sums non-summary town slices (`cs`) for one Vermont open results contest.
 * Drops every `County Wide`, `District Wide`, and `STATE WIDE` row before adding votes.
 */
function sumContestSlices(
  contestName: string,
  slices: readonly VtOpenTownSlice[],
  opts: {
    readonly districtText: string | null;
    readonly jurisdictionText: string | null;
    readonly partyText: string | null;
    readonly electionLabel: string | null;
    readonly magnitude: number | null;
    readonly preserveWinnerFlag: boolean;
  },
): ContestTally {
  const acc = new ContestAccumulator(contestName, {
    districtText: opts.districtText,
    partyText: opts.partyText,
    electionLabel: opts.electionLabel,
  });
  const winnerByName = new Set<string>();
  let hasAnyVotes = false;
  let hasWinnerMetadata = false;

  for (const slice of slices) {
    if (isVtSummaryRow(slice.tn)) continue;
    const rows = [...(slice.rc ?? []), ...(slice.wc ?? [])];
    for (const row of rows) {
      const rawName = candidateNameOf(row.cn);
      const votes = voteCountOf(row.vc);
      if (rawName === '') continue;
      const isAggregateWriteIn = AGGREGATE_WRITE_IN_RE.test(rawName);
      if (isAggregateWriteIn) {
        if (votes > 0) {
          hasAnyVotes = true;
          acc.add({
            choice: 'Write-in',
            namedWriteIn: null,
            partyText: null,
            votes,
            place: null,
            magnitude: opts.magnitude,
          });
        }
        continue;
      }
      const displayName = vtTitleCase(rawName);
      const isNamedWriteIn = row.isWriteIn === true;
      if (typeof row.isWinner === 'boolean') hasWinnerMetadata = true;
      if (votes > 0 || row.isWinner === true) hasAnyVotes = true;
      if (row.isWinner === true) {
        winnerByName.add(displayName.toUpperCase());
      }
      acc.add({
        choice: isNamedWriteIn ? 'Write-in' : displayName,
        namedWriteIn: isNamedWriteIn ? displayName : null,
        partyText: canonicalVtParty(row.pn),
        votes,
        place: null,
        magnitude: opts.magnitude,
      });
    }
  }

  const base = acc.tally(SOURCE_ID, opts.jurisdictionText);
  if (!hasAnyVotes && base.candidates.length === 0 && opts.magnitude !== null) {
    return { ...base, magnitude: opts.magnitude };
  }
  const withMagnitude =
    opts.magnitude !== null && base.magnitude === null
      ? { ...base, magnitude: opts.magnitude }
      : base;
  if (!hasWinnerMetadata && !opts.preserveWinnerFlag) {
    return withMagnitude;
  }
  const certifiedWinners = withMagnitude.candidates
    .filter((candidate) => winnerByName.has(candidate.name.toUpperCase()))
    .map((candidate) => candidate.name);
  const candidates = opts.preserveWinnerFlag
    ? withMagnitude.candidates.map((candidate) => ({
        ...candidate,
        isWinner: winnerByName.has(candidate.name.toUpperCase()),
      }))
    : withMagnitude.candidates;
  if (certifiedWinners.length > 0) {
    return {
      ...withMagnitude,
      candidates,
      certifiedWinners,
    };
  }
  if (hasWinnerMetadata && withMagnitude.candidates.length > 0) {
    return {
      ...withMagnitude,
      candidates,
      certifiedWinners: [],
      holdWinner: true,
    };
  }
  return {
    ...withMagnitude,
    candidates,
  };
}

/**
 * Parses a stored Vermont open results bundle JSON into `ContestTally[]`.
 * - Drops `County Wide`, `District Wide`, and `STATE WIDE` summary rows before summing.
 * - Skips ballot questions.
 * - Emits town justice of the peace tallies ONLY when explicit winner marks exist; towns without
 *   winner marks (including contested towns without a result) emit zero candidates.
 */
export function parseVtOpenResultsBundle(raw: Uint8Array): readonly ContestTally[] {
  const parsed = parseJsonPayload(SOURCE_ID, raw);
  if (!isRecord(parsed) || !isRecord(parsed['electionDetails'])) {
    throw new ResultsFormatError(SOURCE_ID, 'bundle missing electionDetails');
  }
  const bundle = parsed as unknown as VtOpenResultsBundle;
  const label = electionLabelOf(bundle);
  const tallies: ContestTally[] = [];

  // 1. Federal and statewide offices
  for (const section of [bundle.federal, bundle.stateWide]) {
    for (const group of section?.d ?? []) {
      for (const contest of group.o ?? []) {
        const officeRaw = candidateNameOf(contest.on);
        if (officeRaw === '' || contest.bq != null) continue;
        const magnitude =
          typeof contest.vf === 'number' && Number.isInteger(contest.vf) && contest.vf > 0
            ? contest.vf
            : null;
        tallies.push(
          sumContestSlices(vtTitleCase(officeRaw), contest.cs ?? [], {
            districtText: null,
            jurisdictionText: null,
            partyText: null,
            electionLabel: label,
            magnitude,
            preserveWinnerFlag: false,
          }),
        );
      }
    }
  }

  // 2. Legislative offices (State Senate, State House)
  for (const section of [bundle.senate, bundle.house]) {
    for (const group of section?.d ?? []) {
      for (const contest of group.o ?? []) {
        const officeRaw = candidateNameOf(contest.on);
        const district = canonicalVtDistrict(contest.dn);
        if (officeRaw === '' || district === null || contest.bq != null) continue;
        const magnitude =
          typeof contest.vf === 'number' && Number.isInteger(contest.vf) && contest.vf > 0
            ? contest.vf
            : null;
        tallies.push(
          sumContestSlices(vtTitleCase(officeRaw), contest.cs ?? [], {
            districtText: district,
            jurisdictionText: null,
            partyText: null,
            electionLabel: label,
            magnitude,
            preserveWinnerFlag: false,
          }),
        );
      }
    }
  }

  // 3. County offices: drop County Wide / District Wide summary rows and sum town rows by votes.
  for (const group of bundle.county?.d ?? []) {
    for (const contest of group.co ?? []) {
      const office = canonicalVtCountyOffice(candidateNameOf(contest.on));
      const countyRaw = candidateNameOf(contest.ctyn);
      if (office === null || countyRaw === '') continue;
      const county = vtTitleCase(countyRaw);
      const magnitude =
        typeof contest.vf === 'number' && Number.isInteger(contest.vf) && contest.vf > 0
          ? contest.vf
          : null;
      tallies.push(
        sumContestSlices(office, contest.cs ?? [], {
          districtText: county,
          jurisdictionText: county,
          partyText: null,
          electionLabel: label,
          magnitude,
          preserveWinnerFlag: false,
        }),
      );
    }
  }

  // 4. Town Justice of the Peace contests: skip ballot questions and empty contested towns.
  //    Honor explicit state winner marks (`isWinner === true`); if a town reports candidates with
  //    explicit winner-mark metadata where 0 candidates are marked winner, hold winners so low-vote
  //    unmarked write-ins never get crowned. Validate town `vf` seat counts through
  //    `extractVtBallotJusticeSeatCounts`.
  const townJpContests = (bundle.town?.d ?? []).flatMap((group) =>
    (group.o ?? []).filter(
      (contest) =>
        contest.bq == null && /^JUSTICE OF THE PEACE\b/iu.test(candidateNameOf(contest.on)),
    ),
  );
  const validatedJpSeats =
    bundle.town != null && townJpContests.length > 0
      ? extractVtBallotJusticeSeatCounts(bundle.town, {
          expectedTowns: townJpContests.length,
        })
      : null;
  const jpSeatByTown = new Map<string, number>();
  if (validatedJpSeats?.ok === true) {
    for (const entry of validatedJpSeats.accepted) {
      jpSeatByTown.set(entry.name.toLowerCase(), entry.seats);
    }
  }
  for (const contest of townJpContests) {
    const townRaw = candidateNameOf(contest.tn);
    if (townRaw === '') continue;
    const slices = contest.cs ?? [];
    const hasCandidateRows = slices.some(
      (slice) =>
        !isVtSummaryRow(slice.tn) &&
        [...(slice.rc ?? []), ...(slice.wc ?? [])].some((row) => {
          const name = candidateNameOf(row.cn);
          return name !== '' && !AGGREGATE_WRITE_IN_RE.test(name);
        }),
    );
    if (!hasCandidateRows) continue;
    const municipality = canonicalVtMunicipality(townRaw);
    const validatedSeats = jpSeatByTown.get(municipality.name.toLowerCase());
    const magnitude =
      validatedSeats ??
      (typeof contest.vf === 'number' && Number.isInteger(contest.vf) && contest.vf > 0
        ? contest.vf
        : null);
    tallies.push(
      sumContestSlices('Justice of the Peace', slices, {
        districtText: municipality.name,
        jurisdictionText: municipality.name,
        partyText: null,
        electionLabel: label,
        magnitude,
        preserveWinnerFlag: true,
      }),
    );
  }

  return sortTallies(tallies);
}

/** True when a stored Vermont open results bundle explicitly marks `electionDetails.isOfficial: true`. */
export function isVtOpenResultsOfficial(raw: Uint8Array): boolean {
  try {
    const parsed = parseJsonPayload(SOURCE_ID, raw);
    if (!isRecord(parsed) || !isRecord(parsed['electionDetails'])) return false;
    return parsed['electionDetails']['isOfficial'] === true;
  } catch {
    return false;
  }
}

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export const vtOpenResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'VT',
  status: 'export',
  certifiedLabel: '"isOfficial":true',
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(
      ctx,
      { id: SOURCE_ID, state: 'VT' },
      VT_OPEN_RESULTS_ELECTIONS_URL,
    );
    if (page === null) return null;
    const entries = parseVtOpenElectionsList(page.bytes);
    const dates = new Set(
      entries
        .filter((e) => e.isStateWideElection && e.electionCategoryCode === 'S')
        .map((e) => e.electionDate),
    );
    return [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const listPage = await fetchPage(
      ctx,
      { id: SOURCE_ID, state: 'VT' },
      VT_OPEN_RESULTS_ELECTIONS_URL,
    );
    if (listPage === null) return null;
    const entries = parseVtOpenElectionsList(listPage.bytes);
    const match = entries.find(
      (e) => e.isStateWideElection && e.electionCategoryCode === 'S' && e.electionDate === date,
    );
    if (match === undefined) return null;

    const indexUrl = `${VT_OPEN_RESULTS_ORIGIN}/elections/${match.electionGuid}.json`;
    const indexPage = await fetchPage(ctx, { id: SOURCE_ID, state: 'VT' }, indexUrl);
    if (indexPage === null) return null;
    const indexParsed = parseJsonPayload(SOURCE_ID, indexPage.bytes);
    if (!isRecord(indexParsed) || !isRecord(indexParsed['electionDetails'])) {
      throw new ResultsFormatError(SOURCE_ID, 'election index missing electionDetails');
    }

    const fetchShard = async (key: string): Promise<unknown> => {
      const shardUrl = extractShardPath(indexParsed, key);
      if (shardUrl === null) return null;
      const shardPage = await fetchPage(ctx, { id: SOURCE_ID, state: 'VT' }, shardUrl);
      if (shardPage === null) {
        throw new ResultsFetchError(SOURCE_ID, `missing_shard:${key}`);
      }
      return parseJsonPayload(SOURCE_ID, shardPage.bytes);
    };

    const [federal, stateWide, senate, house, county, town] = await Promise.all([
      fetchShard('federal'),
      fetchShard('stateWide'),
      fetchShard('senate'),
      fetchShard('house'),
      fetchShard('county'),
      fetchShard('town'),
    ]);

    const bundle = {
      electionDetails: indexParsed['electionDetails'],
      federal,
      stateWide,
      senate,
      house,
      county,
      town,
    };
    const bytes = new TextEncoder().encode(JSON.stringify(bundle));
    const sha256 = sha256Of(bytes);
    if (previous !== null && previous.sha256 === sha256 && previous.url === indexUrl) return null;

    const key = exportKey(
      vtOpenResults,
      date,
      ctx.today,
      storedFileName(`vt-open-results-${date}.json`),
    );
    const written = await ctx.bucket.putBytes(key, bytes, 'application/json');
    const fetchedAt = ctx.now.toISOString();
    await ctx.bucket.putJson(
      `${key}.json`,
      {
        url: indexUrl,
        fetched_at: fetchedAt,
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    return {
      date,
      objectKey: key,
      url: indexUrl,
      sha256: written.sha256,
      etag: null,
      lastModified: null,
      fetchedAt,
    };
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseVtOpenResultsBundle(raw));
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve(isVtOpenResultsOfficial(raw));
  },
};

export const SOURCE: StateResultsSource = vtOpenResults;
