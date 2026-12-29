// North Dakota's election night reporting site (`nd-enr-results`, PIPE-results-state): from 2026
// the Secretary of State's results are on resultsnd.sos.nd.gov, a script-rendered application, one
// election per `#election=<id>`. Once its cookie banner is declined, the visible control "Download
// Official Results of Full Election" ("Unofficial" before the canvass) in its menu offers the whole
// election as JSON, which the reader presses in the fetch layer's browser session (the source's
// register mode): the application's data calls are never read directly (08 section 7.1 rule 2).
// The file holds one entry per contest with its statewide totals and each county's; its
// `IsOfficial` flag is the certified label. A run with no browser asks for nothing and reads the
// exports a run with one stored. The elections before 2026 are on results.sos.nd.gov
// (`nd-results`, nd.ts).
import { createHash } from 'node:crypto';
import { BrowserExportError, openBrowserSession } from '../../lib/fetch/browser.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { FormBrowserSession } from '../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { choiceRole } from './aggregate.ts';
import type { HistorySource } from './history.ts';
import { ndArea, ndContestElectionLabel, ndElectionLabel } from './nd.ts';
import { ContestAccumulator, decodeText, sortTallies } from './read.ts';
import { ExportSidecarSchema, exportKey, storedFileName } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['nd-enr-results'] as const;

// The id is widened through `string` until ResultsSourceId names it, where the readers are registered.
const SOURCE_ID = SOURCE_IDS[0] as string as ResultsSourceId;
const SITE_HOST = 'resultsnd.sos.nd.gov';
/** The host the application's own scripts read its data from; only the browser session reaches it. */
const DATA_HOST = 'api.resultsnd.sos.nd.gov';

/** data/sources.yaml `certified_label` of `nd-enr-results`: the export's flag once the results are official. */
export const ND_ENR_CERTIFIED_LABEL = '"IsOfficial":true';

/**
 * The elections the site lists, by date, with the site's election id (data/sources.yaml
 * `nd-enr-results` notes).
 */
export const ND_ENR_ELECTIONS: Readonly<Record<string, string>> = Object.freeze({
  '2026-06-09': '346',
  '2026-11-03': '348',
});

/**
 * The site's cookie banner covers the page until it is answered; the reader declines its analytics
 * cookies, as a visitor may. It accepts no terms and signs in to nothing.
 */
export const ND_ENR_DECLINE_COOKIES = 'Decline';
/** The menu that holds the download controls, by its accessible name. */
export const ND_ENR_MENU = 'Menu';
/** The full-election download, whose visible text is "Download Official Results of Full Election" or "Download Unofficial …". */
export const ND_ENR_FULL_ELECTION = 'Results of Full Election';
/** The format control that starts the JSON download, by its accessible name. */
export const ND_ENR_JSON_CONTROL = 'Download as JSON';

/** The site's page of an election; null for a date with no recorded election. */
export function ndEnrPageUrl(date: string): string | null {
  if (!Object.hasOwn(ND_ENR_ELECTIONS, date)) return null;
  return `https://${SITE_HOST}/#election=${ND_ENR_ELECTIONS[date] ?? ''}`;
}

export type TallyEnrChoice = {
  readonly name: string;
  readonly partyId: string;
  readonly votes: number;
  readonly isWinner?: boolean;
};

export type TallyEnrContest = {
  readonly id: string;
  readonly name: string;
  readonly districtId: string;
  readonly choices: readonly TallyEnrChoice[];
  readonly counties: readonly string[];
};

export type TallyEnrExport = {
  readonly electionId: string;
  readonly isOfficial: boolean;
  readonly contests: readonly TallyEnrContest[];
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(sourceId: ResultsSourceId, value: unknown, what: string): string {
  if (typeof value !== 'string') {
    throw new ResultsFormatError(sourceId, `${what} is not text`);
  }
  return value.replace(/\s+/gu, ' ').trim();
}

/** A vote count: a whole number of at least 0; absent is 0 (the file leaves it off a choice with no votes). */
function votesOf(sourceId: ResultsSourceId, value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new ResultsFormatError(sourceId, 'a vote count is not a whole number');
  }
  return value;
}

/**
 * Parses one Tally election-night reporting JSON export (`ElectionData` + `ContestData`);
 * a body of another shape throws a `ResultsFormatError` tagged with `sourceId`.
 */
export function readTallyEnrJson(raw: Uint8Array, sourceId: ResultsSourceId): TallyEnrExport {
  let body: unknown;
  try {
    body = JSON.parse(decodeText(raw));
  } catch {
    throw new ResultsFormatError(sourceId, 'the export is not JSON');
  }
  if (!isRecord(body) || !isRecord(body['ElectionData']) || !Array.isArray(body['ContestData'])) {
    throw new ResultsFormatError(sourceId, 'the export has a shape the reader does not know');
  }
  const election = body['ElectionData'];
  const isOfficial = election['IsOfficial'] === true;
  const contests = body['ContestData'].map((entry: unknown): TallyEnrContest => {
    if (!isRecord(entry) || !Array.isArray(entry['Choices']) || !isRecord(entry['Locations'])) {
      throw new ResultsFormatError(sourceId, 'a contest has a shape the reader does not know');
    }
    const choices = entry['Choices'].map((choice: unknown): TallyEnrChoice => {
      if (!isRecord(choice)) {
        throw new ResultsFormatError(sourceId, 'a choice has a shape the reader does not know');
      }
      const rawWinner = choice['IsWinner'];
      return {
        name: text(sourceId, choice['Name'], 'a choice name'),
        partyId: text(sourceId, choice['PartyID'] ?? '', 'a party code'),
        votes: votesOf(sourceId, choice['TotalVotes']),
        ...(typeof rawWinner === 'boolean' ? { isWinner: rawWinner } : {}),
      };
    });
    const counties = Object.values(entry['Locations']).map((location: unknown) =>
      isRecord(location) ? text(sourceId, location['LocationName'] ?? '', 'a location name') : '',
    );
    return {
      id: text(sourceId, entry['ContestID'], 'a contest id'),
      name: text(sourceId, entry['ContestName'], 'a contest name'),
      districtId: text(sourceId, entry['DistrictID'] ?? '', 'a district id'),
      choices,
      counties: counties.filter((county) => county !== ''),
    };
  });
  return {
    electionId: text(sourceId, election['ElectionID'], 'the election id'),
    isOfficial,
    contests,
  };
}

/** The election id, official flag, and contests of a North Dakota export; a body of another shape is a ResultsFormatError. */
export function readNdEnrJson(raw: Uint8Array): TallyEnrExport {
  return readTallyEnrJson(raw, SOURCE_ID);
}

/**
 * A contest's name and area as the older export wrote them (`nd-results`): the name ends with its
 * area, which the file also gives as the contest's district. A legislative district's area is its
 * number (`09`, written `District 09` after the name); any other area (a county, a county's
 * `District 5`, `16 - Foster`, a judicial district, a city) is written as is.
 */
export function ndEnrNameAndArea(
  name: string,
  districtId: string,
): { readonly contestName: string; readonly area: string } {
  if (districtId === '') return { contestName: name, area: '' };
  if (/^\d{1,3}[a-z]?$/iu.test(districtId)) {
    const suffix = ` District ${districtId}`;
    return name.endsWith(suffix)
      ? { contestName: name.slice(0, -suffix.length), area: `District ${districtId}` }
      : { contestName: name, area: `District ${districtId}` };
  }
  const suffix = ` ${districtId}`;
  return name.endsWith(suffix)
    ? { contestName: name.slice(0, -suffix.length), area: districtId }
    : { contestName: name, area: districtId };
}

/**
 * The parties the site lists for its elections, by code, with the name a primary's party contest
 * carries after its own name (`Representative in Congress Republican`), read on 2026-12-16.
 */
export const ND_ENR_PARTY_NAMES: Readonly<Record<string, string>> = Object.freeze({
  ADP: 'American Delta',
  CON: 'Constitution',
  DEM: 'Democratic-NPL',
  GRE: 'Green',
  IND: 'independent nomination',
  LIB: 'Libertarian',
  OTH: 'Other',
  REP: 'Republican',
});

/** The party of a primary's party contest, from its id (`20042REP`); null for any other contest. */
export function ndEnrContestParty(contestId: string): string | null {
  return /^\d+([A-Z]{2,4})$/u.exec(contestId)?.[1] ?? null;
}

/** A contest's name less its party's name, for a party contest whose name ends with it. */
function withoutPartyName(name: string, party: string | null): string {
  const partyName = party === null ? undefined : ND_ENR_PARTY_NAMES[party];
  const suffix = partyName === undefined ? null : ` ${partyName}`;
  return suffix !== null && name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}

/**
 * The tallies of one export: each entry is a contest, or a county's part of one (a city in two
 * counties is an entry per county), its choices already totals. The parts of one name, area and
 * party with the same candidates are one contest, summed; parts with other candidates stay apart.
 * The write-in line holds every write-in vote; the file's named write-ins are a breakdown of it
 * and are not counted again. A county's commissioner district (`District 5`) is the county's, as
 * the older export wrote it (`Benson - District 1`); a legislative district is no county's. In a
 * primary each party's contest is an entry of its own, its party in its id.
 */
export function parseNdEnrJson(raw: Uint8Array, date: string): readonly ContestTally[] {
  const label = ndElectionLabel(date);
  const { isOfficial, contests } = readNdEnrJson(raw);
  const byKey = new Map<
    string,
    { contest: ContestAccumulator; jurisdiction: string | null; writeInWon: boolean }[]
  >();
  for (const entry of contests) {
    const party = ndEnrContestParty(entry.id);
    const { contestName, area } = ndEnrNameAndArea(
      withoutPartyName(entry.name, party),
      entry.districtId,
    );
    const atLargeArea = /^at[- ]large$/iu.test(area.trim());
    const parsed = atLargeArea ? { districtText: null, jurisdictionText: null } : ndArea(area);
    const [county] = entry.counties;
    const countyDistrict = /^district \d/iu.test(entry.districtId);
    const singleCountyFallback =
      entry.counties.length === 1 &&
      (countyDistrict ||
        (parsed.districtText === null && (entry.districtId === '' || atLargeArea)));
    const jurisdiction =
      parsed.jurisdictionText ?? (singleCountyFallback ? (county ?? null) : null);
    const contestLabel = ndContestElectionLabel(date, contestName, party);
    const contest = new ContestAccumulator(contestName, {
      districtText: parsed.districtText,
      partyText: label === 'Primary' ? party : null,
      electionLabel: contestLabel,
    });
    let writeInWon = false;
    for (const choice of entry.choices) {
      if (choice.isWinner === true && choiceRole(choice.name) === 'aggregate_writein') {
        writeInWon = true;
      }
      contest.add({
        choice: choice.name,
        namedWriteIn: null,
        partyText: choice.partyId || null,
        votes: choice.votes,
        place: null,
        magnitude: null,
        ...(choice.isWinner !== undefined ? { isWinner: choice.isWinner } : {}),
      });
    }
    const key = [contestName, area, jurisdiction ?? '', party ?? ''].join('\u0000');
    const parts = byKey.get(key) ?? [];
    const same = parts.find((part) => part.contest.signature() === contest.signature());
    if (same === undefined) parts.push({ contest, jurisdiction, writeInWon });
    else {
      same.contest.absorb(contest);
      same.writeInWon = same.writeInWon || writeInWon;
    }
    byKey.set(key, parts);
  }
  return sortTallies(
    [...byKey.values()].flat().map(({ contest, jurisdiction, writeInWon }) => {
      const tally = contest.tally(SOURCE_ID, jurisdiction);
      if (!isOfficial || writeInWon || tally.magnitude !== null) return tally;
      const officialWinners = tally.candidates.filter(
        (candidate) => !candidate.writeIn && candidate.isWinner === true,
      ).length;
      return officialWinners >= 1 ? { ...tally, magnitude: officialWinners } : tally;
    }),
  );
}

/** A browser session for one export: the form steps and its close. */
export type NdEnrSession = Pick<FormBrowserSession, 'exportAfterChoices' | 'close'>;

/**
 * What the reader's fetch needs from outside: whether the run has a browser, and a browser session
 * of the fetch layer that reaches the site's two hosts only. Its route decision records robots.txt
 * and refuses nothing for it (D-982); a challenge stops the host.
 */
export type NdEnrDeps = {
  readonly hasBrowser: (ctx: RunContext) => boolean;
  readonly openSession: (ctx: RunContext) => Promise<NdEnrSession>;
};

/** The run's fetcher when it is the pipeline's (it is for every command that fetches), else null. */
function pipelineFetcher(fetcher: Fetcher): PipelineFetcher | null {
  const candidate = fetcher as Partial<PipelineFetcher>;
  return typeof candidate.robotsFor === 'function' &&
    typeof candidate.acquireHostSlot === 'function' &&
    typeof candidate.isForbidden === 'function'
    ? (fetcher as PipelineFetcher)
    : null;
}

/** Builds live browser-session dependencies restricted to the site's allowed hosts. */
export function createTallyEnrLiveDeps(
  sourceId: ResultsSourceId,
  hosts: readonly string[],
): NdEnrDeps {
  return {
    hasBrowser: (ctx) => ctx.env.PIPELINE_BROWSER === true,
    async openSession(ctx) {
      const fetcher = pipelineFetcher(ctx.fetcher);
      if (fetcher === null) {
        throw new ResultsFetchError(sourceId, 'no_pipeline_fetcher');
      }
      return openBrowserSession(fetcher, ctx.log, { hosts: [...hosts] });
    },
  };
}

export const ND_ENR_LIVE_DEPS: NdEnrDeps = createTallyEnrLiveDeps(SOURCE_ID, [
  SITE_HOST,
  DATA_HOST,
]);

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The export pressed in the session; a refusal or a failed press is a ResultsFetchError. */
async function pressExport(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id' | 'state'>,
  deps: NdEnrDeps,
  pageUrl: string,
  presses: readonly string[],
): Promise<Uint8Array> {
  let session: NdEnrSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    if (error instanceof ResultsFetchError || error instanceof ForbiddenHostError) throw error;
    throw new ResultsFetchError(source.id, 'browser_unavailable');
  }
  try {
    const result = await session.exportAfterChoices({
      pageUrl,
      state: source.state,
      choices: [],
      presses,
      buttonText: ND_ENR_JSON_CONTROL,
    });
    return result.bytes;
  } catch (error) {
    if (error instanceof BrowserExportError) {
      throw new ResultsFetchError(source.id, `${error.result}:${error.reason}`);
    }
    throw error;
  } finally {
    await session.close();
  }
}

/**
 * Fetches one Tally ENR full-election JSON export inside a browser session, verifies that the
 * downloaded payload belongs to `input.electionId`, and stores it if changed. Returns null when
 * the run has no browser or when the bytes match `input.previous`.
 */
export async function fetchTallyEnrExport(
  ctx: RunContext,
  source: Pick<StateResultsSource, 'id' | 'state'>,
  deps: NdEnrDeps,
  input: {
    readonly date: string;
    readonly electionId: string;
    readonly pageUrl: string;
    readonly previous: StoredExport | null;
    readonly presses?: readonly string[];
  },
): Promise<StoredExport | null> {
  if (!deps.hasBrowser(ctx)) return null;
  const presses = input.presses ?? [ND_ENR_DECLINE_COOKIES, ND_ENR_MENU, ND_ENR_FULL_ELECTION];
  const bytes = await pressExport(ctx, source, deps, input.pageUrl, presses);
  // The site shows its default election for an id it does not know: the file must be the one asked for.
  let electionId: string;
  try {
    electionId = readTallyEnrJson(bytes, source.id).electionId;
  } catch (error) {
    if (error instanceof ResultsFormatError) {
      throw new ResultsFetchError(source.id, 'not_an_export');
    }
    throw error;
  }
  if (electionId !== input.electionId) {
    throw new ResultsFetchError(source.id, 'election_not_on_page');
  }
  const sha256 = sha256Of(bytes);
  // A download has no validators: an unchanged answer is not stored again.
  if (
    input.previous !== null &&
    input.previous.sha256 === sha256 &&
    input.previous.url === input.pageUrl
  ) {
    return null;
  }
  const key = exportKey(
    source,
    input.date,
    ctx.today,
    storedFileName(`full-election-${input.date}.json`),
  );
  const written = await ctx.bucket.putBytes(key, bytes, 'application/json');
  const fetchedAt = ctx.now.toISOString();
  await ctx.bucket.putJson(
    `${key}.json`,
    {
      url: input.pageUrl,
      fetched_at: fetchedAt,
      sha256: written.sha256,
      etag: null,
      last_modified: null,
      bytes: written.bytes,
    },
    ExportSidecarSchema,
  );
  return {
    date: input.date,
    objectKey: key,
    url: input.pageUrl,
    sha256: written.sha256,
    etag: null,
    lastModified: null,
    fetchedAt,
  };
}

/** The North Dakota site reader with its own browser session dependency. */
export function createNdEnrResults(deps: NdEnrDeps): HistorySource {
  const source: HistorySource = {
    id: SOURCE_ID,
    state: 'ND',
    status: 'export',
    certifiedLabel: ND_ENR_CERTIFIED_LABEL,
    backfillListedDates: true,
    // 3: classify June city, park, school, municipal judge, and Southwest Water contests as General.
    parserVersion: 3,

    listDates(): Promise<readonly string[] | null> {
      // The elections recorded from the site's election list: no request.
      return Promise.resolve(Object.keys(ND_ENR_ELECTIONS).sort());
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const pageUrl = ndEnrPageUrl(date);
      const electionId = ND_ENR_ELECTIONS[date];
      if (pageUrl === null || electionId === undefined) return null;
      return fetchTallyEnrExport(ctx, source, deps, { date, electionId, pageUrl, previous });
    },

    parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() => parseNdEnrJson(raw, date));
    },
  };
  return source;
}

export const ndEnrResults: HistorySource = createNdEnrResults(ND_ENR_LIVE_DEPS);
