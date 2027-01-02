// PIPE-results-state: the official results of the states' results sources as B-results rows,
// mapped to offices through each state's filing contest map or the contest inventory, certified only
// after the state's certification date (an archived election as amendment A1 reads it), and asked
// for on election night only where the host's terms allow it (D-945). A run asks for the due window;
// history mode (`--from <year>`) also asks for every archived election from that year on.
import {
  addDays,
  classifyTurnout,
  novemberElectionDay,
  rulesFor,
  toDayNumber,
} from '@citizenrun/rules';
import { BResultSchema, STATE_CODES, TurnoutClassSchema } from '@citizenrun/shared';
import type { ElectionKind, StateCode } from '@citizenrun/shared';
import type { BResult, TurnoutClass } from '@citizenrun/shared';
import { z } from 'zod';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { BucketJsonError } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import { electionNightAllowed } from '../../lib/fetch/hours.ts';
import { NdjsonLineError } from '../../lib/ndjson.ts';
import {
  FetcherUnavailableError,
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { loadTimezoneRegister, zoneForState } from '../../lib/timezones.ts';
import { concurrentTopOffice, emptyDateOffices } from '../../stages/s07-results-map.ts';
import type { DateOffices } from '../../stages/s07-results-map.ts';
import { toContestTermRow } from '../../stages/shared/contest-terms.ts';
import type { ContestTermRow } from '../../stages/shared/contest-terms.ts';
import { parseContestTerm } from './contest-term.ts';
import { SOURCE as akDoeResults } from './ak.ts';
import { akCountyResults } from './ak-county-results.ts';
import { SOURCE as alSosResults } from './al.ts';
import { SOURCE as arResults } from './ar.ts';
import { asEoResults } from './as-eo.ts';
import { SOURCE as azSosResults } from './az.ts';
import { azEnhancedCountyResults } from './az-enhanced-county.ts';
import {
  arkansasWinnerThreshold,
  resolveContestMagnitude,
  resultSourceKey,
  tallyToResult,
  tallyTotalVotes,
} from './aggregate.ts';
import type { StaggerScheduleGroup } from './aggregate.ts';
import { CA_NONPARTISAN_COUNTY_OFFICE_TYPES } from './ca-county.ts';
import { caCountyFilesSource } from './ca-county-files.ts';
import { SOURCE as caCityArchive, SCHOOL_SOURCE as caSchoolArchive } from './ca-ceda.ts';
import { SOURCE as caSosResults } from './ca.ts';
import { civeraArchivesSource, njGloucesterCiveraResults } from './civera-archives.ts';
import { claritySource, enhancedVotingSource } from './clarity.ts';
import { SOURCE as coSosResults } from './co.ts';
import { coColoradoSpringsResults } from './co-colorado-springs.ts';
import { isCountyScopedSource, resolveResultContests, siteCountyFips } from './contest.ts';
import { COUNTY_ARCHIVE_STATES, countyArchiveOfficialSource } from './county-archive-loader.ts';
import {
  COUNTY_LOCAL_VOTE_PAPER_STATES,
  countyLocalVotePapersSource,
} from './county-local-vote-papers.ts';
import type { InventoryResolveContext, ResolvedResultContest } from './contest.ts';
import { parseIdRetainMagistrateTitle } from './contest-maps/id.ts';
import { SOURCE as ctCtemsResults } from './ct-ctems.ts';
import { SOURCE as ctSotsResults } from './ct.ts';
import { SOURCE as dcBoeResults } from './dc.ts';
import { SOURCE as deSosResults } from './de.ts';
import {
  DUE_DAYS,
  dueElectionDates,
  historyElectionDates,
  initialBackfillDates,
  isElectionNight,
  localDateTime,
} from './due.ts';
import { aggregateCrossSourceMultiCounty, aggregateMultiCountyContests } from './multi-county.ts';
import type { PendingMultiCountyGroup } from './multi-county.ts';
import {
  normalizeWinnerKey,
  normalizeWinnerScope,
  repeatedScopedWinners,
  suspiciousWinnerReason,
} from './winner-guard.ts';
import { expandJointGovernorTallies } from './ticket-split.ts';
import { SOURCE as flDosResults } from './fl.ts';
import { SOURCE as gaSosResults } from './ga.ts';
import { guGecResults } from './gu-gec.ts';
import { SOURCE as hiOeResults } from './hi.ts';
import { CLARITY_SOURCE as iaClarityResults, SOURCE as iaSosResults } from './ia.ts';
import { SOURCE as idResults } from './id.ts';
import { ilCountyPdfResults } from './il-county-pdfs.ts';
import { ilElectionStatsResults } from './il-electionstats.ts';
import { ilKaneResults } from './il-kane.ts';
import { ilLibertyTxtResults } from './il-liberty-txt.ts';
import { ilPlatinumResults, ilRegionalEnrResults } from './il-regional-enr.ts';
import { SOURCE as ilSbeResults } from './il.ts';
import { SOURCE as inResults } from './in.ts';
import { SOURCE as ksLocalResults } from './ks-local-2023-2025.ts';
import { SOURCE as ksSosResults } from './ks.ts';
import { ksOpenElectionsCountyResults } from './openelections-county-officers.ts';
import {
  SOURCE as kySbeResults,
  UNOFFICIAL_SOURCE as kyWkytResults,
  shouldHoldUnofficialKyContest,
} from './ky.ts';
import { laResults } from './la.ts';
import { SOURCE as maSosResults } from './ma.ts';
import { maTownResults } from './ma-town-results.ts';
import { MD_SOURCES } from './md.ts';
import { mdMunicipalResults } from './md-municipal.ts';
import { SOURCE as meSosResults } from './me.ts';
import { SOURCE as miSosResults } from './mi.ts';
import { miCountyPdfResults, miMarquetteArchiveResults } from './mi-county-pdfs.ts';
import { SOURCE as mnSosResults } from './mn.ts';
import { SOURCE as moSosResults } from './mo.ts';
import { moCountyResults } from './mo-county-results.ts';
import { mpCecResults } from './mp-cec.ts';
import { SOURCE as msSosResults } from './ms.ts';
import { MT_SOURCES } from './mt.ts';
import { ncEnrs } from './nc.ts';
import { ndEnrResults } from './nd-enr.ts';
import { ndResults } from './nd.ts';
import { SOURCE as neCanvassBookResults } from './ne-canvass-book.ts';
import { SOURCE as neSosResults } from './ne.ts';
import { neCountyResults } from './ne-county-results.ts';
import { SOURCE as nhSosResults } from './nh.ts';
import { SOURCE as njDosResults } from './nj.ts';
import { njCountyPdfResults } from './nj-county-pdfs.ts';
import { SOURCE as nmSosResults } from './nm.ts';
import { SOURCE as nvSosResults } from './nv.ts';
import { nvClarkCountyResults } from './clark-county-nv.ts';
import { SOURCE as nySboeResults } from './ny.ts';
import { nyDutchessResults } from './ny-dutchess.ts';
import { nyGreeneResults } from './ny-greene.ts';
import { nyMonroeVillagesResults } from './ny-monroe-villages.ts';
import {
  nyOswegoResults,
  nySchoharieResults,
  nySenecaResults,
} from './ny-oswego-schoharie-seneca.ts';
import { nyOtsegoResults } from './ny-otsego.ts';
import { nyWestchesterCanvassResults } from './ny-westchester-canvass.ts';
import { nycSource } from './nyc.ts';
import { SOURCE as ohSosResults } from './oh.ts';
import { ohCountyResults } from './oh-county-results.ts';
import { ohCountyCanvassResults } from './oh-county-canvass.ts';
import { SOURCE as okSosResults } from './ok.ts';
import { SOURCE as orSosResults } from './or.ts';
import { orCountyResults } from './or-county.ts';
import { SOURCE as paDosResults } from './pa.ts';
import { paCountySchoolPdfResults } from './pa-county-schools.ts';
import { prCeeResults } from './pr-cee.ts';
import { SOURCE as riBoeResults } from './ri.ts';
import { scResults } from './sc.ts';
import { SD_SOURCES } from './sd.ts';
import {
  exportsByDate,
  listReadableExports,
  readDateTallies,
  readListing,
  verifiedAtOf,
  writeListing,
} from './store.ts';
import type { ReadExport } from './store.ts';
import { countyTableSource } from './table-adapter.ts';
import { SOURCE as tnSosResults } from './tn.ts';
import { tnCountyCanvassResults } from './tn-county-canvass.ts';
import { tnRutherfordResults } from './tn-rutherford.ts';
import { SOURCE as txSosResults } from './tx.ts';
import { SOURCE as txMay2026DistrictResults } from './tx-may-2026-districts.ts';
import { SOURCE as txSosUnopposedResults } from './tx-sos-unopposed.ts';
import { SOURCE as txTlcResults } from './tx-tlc.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ResultsState, StateResultsSource, StoredExport } from './types.ts';
import { SOURCE as utLtgovResults } from './ut.ts';
import { vaResults } from './va.ts';
import { SOURCE as vtSosResults } from './vt.ts';
import { vtOpenResults } from './vt-open-results.ts';
import { waResults } from './wa.ts';
import { SOURCE as wiWecResults } from './wi.ts';
import { wiCountyCanvassResults } from './wi-county-canvass.ts';
import { wiDaneCountyResults } from './dane-county-wi.ts';
import { SOURCE as wvSosResults } from './wv.ts';
import { SOURCE as wySosResults } from './wy.ts';
import { wyCountyResults } from './wy-county-results.ts';
import { wyNovemberCanvass } from './wy-november-canvass.ts';
import { canReadStored, fromOwnerSave, reviewedFor } from './verified-saves.ts';
import { appendAll } from '../../lib/arrays.ts';

export type { ContestTally, ResultsState, StateResultsSource, StoredExport } from './types.ts';
export { ResultsFetchError, ResultsFormatError } from './types.ts';
export { isStateExportRow, mergeResultRows } from './merge.ts';
export {
  ParkedFailuresFileSchema,
  ParkedParserFailureSchema,
  clearParkedFailure,
  evaluateParserParking,
  parkParserFailure,
  parkingSlotKey,
  parserFailureKey,
  readParkedFailures,
  shouldCheckNewReleaseOnHost,
  writeParkedFailures,
} from './parser-parking.ts';
export type {
  ParkedFailuresFile,
  ParkedParserFailure,
  ParserParkingDecision,
} from './parser-parking.ts';
export { reconcileResultsRoutes } from './route-audit.ts';
export type {
  JurisdictionResultsRouteAudit,
  ResultsRouteAuditSummary,
  ResultsRouteDisposition,
  TerritoryResultsRouteAudit,
} from './route-audit.ts';
export {
  parseClarityJsonPartyPrecincts,
  parseClarityXmlPartyPrecincts,
  parseCountySummaryHtmlPartyPrecincts,
  parseEnhancedVotingPartyPrecincts,
  parseEssCountyCsvPartyPrecincts,
  parsePartyPrecinctFromTallies,
} from './party-precinct-shared.ts';
export {
  extractTxContestedStateRaces,
  parseAzSchoolContestTerm,
  reconcileAzSchoolCanvassWithCopy,
  reconcileTxContestedCountyCanvass,
  txCandidateNamesMatch,
} from './tx-az-2024-county-canvass.ts';

export type { InventoryResolveContext } from './contest.ts';

/** The states whose county Clarity sites data/clarity-elections.yaml lists (`clarity-enr`). */
export const CLARITY_COUNTY_STATES = [
  'IA',
  'IL',
  'MI',
  'NJ',
  'PA',
  'TX',
] as const satisfies readonly StateCode[];

/** The states whose Enhanced Voting sites data/clarity-elections.yaml lists (`enhanced-voting`). */
export const ENHANCED_VOTING_STATES = [
  'CA',
  'FL',
  'ID',
  'IL',
  'MI',
  'NY',
  'OH',
  'TN',
  'WA',
] as const satisfies readonly StateCode[];

export { COUNTY_ARCHIVE_STATES } from './county-archive-loader.ts';

/** The states with county results adapters under data/results/table-adapters/ (`<st>-county-results`). */
export const COUNTY_TABLE_STATES = ['CA'] as const satisfies readonly StateCode[];

/** The states with public county ElectionStats / Civera archives (`civera-archives`). */
export const CIVERA_ARCHIVE_STATES = ['CA'] as const satisfies readonly StateCode[];

/** Each state's statewide sources: its official export or the reason none is read. */
const STATEWIDE: Readonly<Partial<Record<StateCode, readonly StateResultsSource[]>>> = {
  AK: [akDoeResults, akCountyResults],
  AL: [alSosResults],
  AR: [arResults],
  AS: [asEoResults],
  AZ: [azSosResults, azEnhancedCountyResults],
  CA: [caSosResults, caCityArchive, caSchoolArchive],
  CO: [coSosResults, coColoradoSpringsResults],
  CT: [ctSotsResults, ctCtemsResults],
  DC: [dcBoeResults],
  DE: [deSosResults],
  FL: [flDosResults],
  GA: [gaSosResults],
  GU: [guGecResults],
  HI: [hiOeResults],
  IA: [iaSosResults, iaClarityResults],
  ID: [idResults],
  IL: [
    ilSbeResults,
    ilRegionalEnrResults,
    ilElectionStatsResults,
    ilLibertyTxtResults,
    ilCountyPdfResults,
    ilPlatinumResults,
    ilKaneResults,
  ],
  IN: [inResults],
  KS: [ksSosResults, ksLocalResults, ksOpenElectionsCountyResults],
  KY: [kySbeResults, kyWkytResults],
  LA: [laResults],
  MA: [maSosResults, maTownResults],
  MD: [...MD_SOURCES, mdMunicipalResults],
  ME: [meSosResults],
  MI: [miSosResults, miCountyPdfResults, miMarquetteArchiveResults],
  MN: [mnSosResults],
  MO: [moSosResults, moCountyResults],
  MP: [mpCecResults],
  MS: [msSosResults],
  MT: MT_SOURCES,
  NC: [ncEnrs],
  ND: [ndResults, ndEnrResults],
  NE: [neSosResults, neCanvassBookResults, neCountyResults],
  NH: [nhSosResults],
  NJ: [njDosResults, njCountyPdfResults, njGloucesterCiveraResults],
  NM: [nmSosResults],
  NV: [nvSosResults, nvClarkCountyResults],
  NY: [
    nySboeResults,
    nycSource,
    nyOtsegoResults,
    nyGreeneResults,
    nyOswegoResults,
    nySchoharieResults,
    nySenecaResults,
    nyDutchessResults,
    nyWestchesterCanvassResults,
    nyMonroeVillagesResults,
  ],
  OH: [ohSosResults, ohCountyResults, ohCountyCanvassResults],
  OK: [okSosResults],
  OR: [orSosResults, orCountyResults],
  PA: [paDosResults, paCountySchoolPdfResults],
  PR: [prCeeResults],
  RI: [riBoeResults],
  SC: [scResults],
  SD: SD_SOURCES,
  TN: [tnSosResults, tnRutherfordResults, tnCountyCanvassResults],
  TX: [txSosResults, txTlcResults, txSosUnopposedResults, txMay2026DistrictResults],
  UT: [utLtgovResults],
  VA: [vaResults],
  VT: [vtSosResults, vtOpenResults],
  WA: [waResults],
  WI: [wiWecResults, wiDaneCountyResults, wiCountyCanvassResults],
  WV: [wvSosResults],
  WY: [wySosResults, wyCountyResults, wyNovemberCanvass],
};

function listed<T extends StateCode>(states: readonly T[], state: StateCode): state is T {
  return (states as readonly StateCode[]).includes(state);
}

/** The November general election of `today`'s year when the year is even, else null. */
function generalOf(today: string): string | null {
  const year = Number(today.slice(0, 4));
  return year % 2 === 0 ? novemberElectionDay(year) : null;
}

/**
 * A statewide source of a state with no rules module, whose elections stage 4 cannot list: it also
 * lists the year's November general, so the general is due from the morning after and, with no
 * certification date known, for 45 days (PIPE-results-state rules 3 and 8).
 */
export function withGeneralDate(source: StateResultsSource): StateResultsSource {
  if (rulesFor(source.state) !== null) return source;
  return {
    ...source,
    async listDates(ctx: RunContext): Promise<readonly string[] | null> {
      const own = await source.listDates(ctx);
      const general = generalOf(ctx.today);
      return general === null ? own : [...new Set([...(own ?? []), general])].sort();
    },
  };
}

/**
 * The source as registered: a listing that needs a request is not read by a run with no fetcher
 * (the results plan), which then knows the state's dates from its elections alone.
 */
function registered(source: StateResultsSource): StateResultsSource {
  return {
    ...source,
    async listDates(ctx: RunContext): Promise<readonly string[] | null> {
      try {
        return await source.listDates(ctx);
      } catch (error) {
        if (error instanceof FetcherUnavailableError) return null;
        throw error;
      }
    },
  };
}

/** A state's statewide sources, then its county adapters, county Clarity sites, Enhanced Voting sites, and public county archives. */
function sourcesOf(state: StateCode): readonly StateResultsSource[] {
  const list: StateResultsSource[] = (STATEWIDE[state] ?? []).map(withGeneralDate);
  if (listed(COUNTY_TABLE_STATES, state))
    list.push({ ...countyTableSource(state), severalPerDate: true });
  if (listed(COUNTY_LOCAL_VOTE_PAPER_STATES, state)) list.push(countyLocalVotePapersSource(state));
  if (listed(CLARITY_COUNTY_STATES, state)) list.push(claritySource(state, 'county'));
  if (listed(ENHANCED_VOTING_STATES, state)) list.push(enhancedVotingSource(state));
  if (listed(CIVERA_ARCHIVE_STATES, state)) list.push(civeraArchivesSource(state));
  if (state === 'CA') list.push(caCountyFilesSource());
  if (listed(COUNTY_ARCHIVE_STATES, state)) list.push(countyArchiveOfficialSource(state));
  return Object.freeze(list.map(registered));
}

/** Each state's results sources, run in list order: statewide sources first, then county ones. */
export const STATE_RESULTS_SOURCES: Readonly<
  Partial<Record<StateCode, readonly StateResultsSource[]>>
> = Object.freeze(
  Object.fromEntries(
    STATE_CODES.flatMap((state) => {
      const list = sourcesOf(state);
      return list.length === 0 ? [] : [[state, list] as const];
    }),
  ),
);

/** The states with a results source. */
export const RESULTS_STATES: readonly ResultsState[] = STATE_CODES.filter(
  (code) => (STATE_RESULTS_SOURCES[code]?.length ?? 0) > 0,
);

/**
 * An election older than PIPE-expand's window (today - 400 days, PIPE-expand step 8) is archived:
 * no stage 4 election and no certification row stand for it, so amendment A1 decides its rows.
 */
export const ARCHIVED_AFTER_DAYS = 400;

/** The contest an archived row is of, as the rules module's certification date reads it. */
export type ArchivedContest = {
  readonly officeSlug: string;
  readonly date: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
};

/** True when `date` is older than PIPE-expand's window on `today`. */
export function isArchivedDate(date: string, today: string): boolean {
  return date < addDays(today, -ARCHIVED_AFTER_DAYS);
}

type Check = { readonly name: string; readonly passed: boolean; readonly detail: string };
type Coverage = {
  readonly status: 'loaded' | 'robots' | 'none';
  readonly dates: number;
  readonly contests: number;
  readonly mapped: number;
  readonly unmapped: number;
  readonly skipped: number;
};

export type StateResultsOutcome = {
  readonly rows: readonly BResult[];
  readonly datasets: Readonly<
    Record<string, { edition: string; downloaded_on: string; source_url: string }>
  >;
  /** `results_export:<ST>`: the state's one source, or every source of the state summed. */
  readonly check: Check;
  /** One `results_export:<ST>:<source id>` check per source, in list order. */
  readonly checks?: readonly Check[];
  /** One `results_export:<ST>:<YYYY>` check per year read, its counts as YearCounts JSON. */
  readonly yearChecks?: readonly Check[];
  /** One `results_export:<ST>:<YYYY-MM-DD>` check per vote day read, its counts as YearCounts JSON. */
  readonly voteDayChecks?: readonly Check[];
  readonly coverage: Coverage;
  /** Export rows withheld by the suspicious-winner guard in this run. */
  readonly refusedByGuard?: number;
  /** Source keys of export rows withheld by the suspicious-winner guard in this run. */
  readonly refusedByGuardKeys?: readonly string[];
  /** Explicit term metadata parsed from ballot titles, keyed by `BResult.source_key`. */
  readonly contestTerms?: readonly ContestTermRow[];
};

/** A source's election-night reading (data/sources.yaml `election_night_reads`, D-945): its poll-closing hour, or null. */
let electionNightReads: Promise<ReadonlyMap<string, string>> | null = null;
/** Primary host of each source from data/sources.yaml, for structured fetch diagnostics. */
let sourcePrimaryHosts: Promise<ReadonlyMap<string, string>> | null = null;

async function pollsCloseOf(source: StateResultsSource): Promise<string | null> {
  electionNightReads ??= loadSources().then(
    (entries) =>
      new Map(
        entries.flatMap((entry) =>
          entry.results_host && entry.election_night_reads && entry.polls_close_local !== undefined
            ? [[entry.id, entry.polls_close_local] as const]
            : [],
        ),
      ),
  );
  return (await electionNightReads).get(source.id) ?? null;
}

async function primaryHostOf(source: StateResultsSource): Promise<string | null> {
  sourcePrimaryHosts ??= loadSources().then(
    (entries) =>
      new Map(
        entries.flatMap((entry) => {
          const host = entry.hosts?.[0];
          if (host !== undefined && host !== '') return [[entry.id, host] as const];
          try {
            return [[entry.id, new URL(entry.url).hostname.toLowerCase()] as const];
          } catch {
            return [];
          }
        }),
      ),
  );
  return (await sourcePrimaryHosts).get(source.id) ?? null;
}

/** A listing older than this is read again. */
const LISTING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** The zone of a state with no data/timezones.yaml entry. */
const FALLBACK_ZONE = 'America/New_York';

let zones: Promise<ReadonlyMap<string, string | null>> | null = null;

async function stateZone(state: ResultsState): Promise<string> {
  zones ??= loadTimezoneRegister().then(
    (register) => new Map(RESULTS_STATES.map((st) => [st, zoneForState(register, st)])),
  );
  return (await zones).get(state) ?? FALLBACK_ZONE;
}

const OfficeSeatsFields = z.object({
  slug: z.string(),
  seats_up_next: z.int().nullable(),
  seats_known: z.boolean().optional(),
  seat_count_known: z.boolean().optional(),
});
const OfficeRefScheduleFields = z.object({
  slug: z.string(),
  stagger: z
    .array(
      z.object({
        seats: z.int().min(1),
        every: z.int().min(1),
        first: z.int(),
      }),
    )
    .optional(),
  seat_count_known: z.boolean().optional(),
});
const ElectionClassFields = z.object({ source_key: z.string(), turnout_class: TurnoutClassSchema });

/** Rows of one stage file of the state, or none when its output is absent or incomplete. */
async function stageRows<T>(
  ctx: RunContext,
  stage: 's02-known' | 's04-expand',
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  try {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    if (meta === null || !meta.files.some((file) => file.name === name)) return [];
    const rows: T[] = [];
    for await (const row of readStageRows(ctx.bucket, stage, state, name, schema)) {
      rows.push(row);
    }
    return rows;
  } catch (error) {
    if (
      error instanceof BucketJsonError ||
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      ctx.log.warn('results_export.expand_incomplete', { state, file: name });
      return [];
    }
    throw error;
  }
}

/** The offices' seats up next, stagger groups, seat-count certainty, and elections' turnout classes. */
async function expandFacts(
  ctx: RunContext,
  state: string,
): Promise<{
  readonly seatsUpNext: ReadonlyMap<string, number | null>;
  readonly stagger: ReadonlyMap<string, readonly StaggerScheduleGroup[]>;
  readonly seatCountKnown: ReadonlyMap<string, boolean>;
  readonly turnout: ReadonlyMap<string, TurnoutClass>;
}> {
  const offices = await stageRows(ctx, 's04-expand', state, 'offices', OfficeSeatsFields);
  const elections = await stageRows(ctx, 's04-expand', state, 'elections', ElectionClassFields);
  const refs = [
    ...(await stageRows(ctx, 's02-known', state, 'office_refs', OfficeRefScheduleFields)),
    ...(await stageRows(ctx, 's04-expand', state, 'office_refs', OfficeRefScheduleFields)),
  ];
  const stagger = new Map<string, readonly StaggerScheduleGroup[]>();
  const seatCountKnown = new Map<string, boolean>();
  for (const row of offices) {
    if (row.seats_known === false || row.seat_count_known === false) {
      seatCountKnown.set(row.slug, false);
    }
  }
  for (const ref of refs) {
    if (ref.stagger !== undefined && ref.stagger.length > 0) {
      stagger.set(ref.slug, ref.stagger);
    }
    if (ref.seat_count_known === false) {
      seatCountKnown.set(ref.slug, false);
    }
  }
  return {
    seatsUpNext: new Map(offices.map((row) => [row.slug, row.seats_up_next])),
    stagger,
    seatCountKnown,
    turnout: new Map(elections.map((row) => [row.source_key, row.turnout_class])),
  };
}

const NOT_STATEWIDE: ReadonlySet<string> = new Set([
  'state-senate',
  'state-house',
  'state-appellate-judge',
  'us-senate',
  'us-house',
  'governor',
]);

/** Marks what one mapped office says about its date's ballot (PIPE-turnout-class's union). */
function noteOffice(seen: DateOffices, office: ContestOffice | undefined, state: string): void {
  if (office === undefined) return;
  if (office.officeTypeId === 'governor') seen.governor = true;
  else if (office.officeTypeId === 'us-senate' || office.officeTypeId === 'us-house')
    seen.federal = true;
  else if (office.officeTypeId === 'state-senate' || office.officeTypeId === 'state-house')
    seen.legislature = true;
  else if (office.jurisdictionKey === `state:${state}` && !NOT_STATEWIDE.has(office.officeTypeId)) {
    seen.statewide = true;
  }
}

function isPresidentialDate(date: string): boolean {
  const year = Number(date.slice(0, 4));
  return year % 4 === 0 && novemberElectionDay(year) === date;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Latest known statutory certification date among the state's elections on `date`, or undefined. */
function latestCertificationDate(
  date: string,
  parse: Pick<ParseContext, 'elections'>,
  certification: ReadonlyMap<string, string>,
): string | undefined {
  return parse.elections
    .filter((election) => election.date === date)
    .map((election) => certification.get(election.key))
    .filter((certifiedOn): certifiedOn is string => certifiedOn !== undefined)
    .sort()
    .at(-1);
}

/** Days after a known certification date to keep polling when no post-certification copy is stored yet. */
const POST_CERT_POLL_GRACE_DAYS = 60;

/**
 * True while a stored, due date should be asked again: until today is after the date's latest
 * known certification date AND a stored copy has been fetched or verified strictly after that date.
 * With no certification date known, stays true while the date is due.
 */
export function stillUncertified(
  date: string,
  today: string,
  parse: Pick<ParseContext, 'elections'>,
  certification: ReadonlyMap<string, string>,
  stored?: Pick<StoredExport, 'fetchedAt' | 'verifiedAt'> | null,
): boolean {
  const latest = latestCertificationDate(date, parse, certification);
  if (latest === undefined || today <= latest) return true;
  if (stored === undefined || stored === null) return true;
  return verifiedAtOf(stored).slice(0, 10) <= latest;
}

/**
 * Dates older than `DUE_DAYS` whose latest known certification date has not yet been satisfied by
 * a post-certification stored copy: stays due through certification day and up to
 * `POST_CERT_POLL_GRACE_DAYS` after it until one copy is fetched or verified after `latest`.
 */
export function dueUntilCertified(input: {
  readonly electionDates: readonly string[];
  readonly localToday: string;
  readonly parse: Pick<ParseContext, 'elections'>;
  readonly certification: ReadonlyMap<string, string>;
  readonly storedByDate?: ReadonlyMap<string, Pick<StoredExport, 'fetchedAt' | 'verifiedAt'>>;
}): readonly string[] {
  const today = toDayNumber(input.localToday);
  const out = new Set<string>();
  for (const date of input.electionDates) {
    if (today - toDayNumber(date) <= DUE_DAYS) continue;
    const latest = latestCertificationDate(date, input.parse, input.certification);
    if (latest === undefined) continue;
    if (input.localToday <= latest) {
      out.add(date);
      continue;
    }
    if (input.localToday > addDays(latest, POST_CERT_POLL_GRACE_DAYS)) continue;
    const stored = input.storedByDate?.get(date) ?? null;
    if (stored === null || verifiedAtOf(stored).slice(0, 10) <= latest) {
      out.add(date);
    }
  }
  return [...out].sort();
}

type Unplaced = {
  empty: number;
  writeInOnly: number;
  unresolved: number;
  magnitude: number;
  turnout: number;
  sharedKey: number;
};
type Counts = {
  unplaced: Unplaced;
  contests: number;
  mapped: number;
  unmapped: number;
  tooMany: number;
  tie: number;
  refusedByGuard: number;
  refusedByGuardKeys: Set<string>;
};

/** One year's counts of a state's results exports (A1, history mode). */
export type YearCounts = {
  readonly contests: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly skipped: number;
  readonly certified: number;
  readonly archived_uncertified: number;
};

type YearTally = { contests: number; skipped: number };

function bumpYear(years: Map<string, YearTally>, date: string, field: keyof YearTally): void {
  const year = date.slice(0, 4);
  const known = years.get(year) ?? { contests: 0, skipped: 0 };
  known[field] += 1;
  years.set(year, known);
}

function bumpVoteDay(voteDays: Map<string, YearTally>, date: string, field: keyof YearTally): void {
  const known = voteDays.get(date) ?? { contests: 0, skipped: 0 };
  known[field] += 1;
  voteDays.set(date, known);
}

/**
 * States where missing statutory certification dates are left empty on purpose and must never be
 * borrowed from another contest on the same ballot.
 */
export const NO_BORROW_CERTIFICATION_STATES: ReadonlySet<string> = new Set([
  'AK',
  'AR',
  'CO',
  'CT',
  'ID',
]);

/** Latest statutory certification date among all contests on the same election `date`, or null. */
export function latestBallotCertificationDate(
  date: string,
  certification: ReadonlyMap<string, string>,
  kind?: ResolvedResultContest['kind'],
): string | null {
  const needle = kind === undefined ? `|${date}|` : `|${date}|${kind}|`;
  let latest: string | null = null;
  for (const [key, certifiedOn] of certification.entries()) {
    if (!key.includes(needle)) continue;
    if (
      kind === undefined &&
      (key.includes(`|${date}|primary|`) || key.includes(`|${date}|primary_runoff|`))
    ) {
      continue;
    }
    if (latest === null || certifiedOn > latest) {
      latest = certifiedOn;
    }
  }
  return latest;
}

/**
 * Latest statutory certification date that `archivedCertification` computes for any other office
 * of the same election `date` and `kind` on this ballot, or null when none has one.
 * Primaries (`primary`, `primary_runoff`) never borrow from this fallback.
 */
export function latestArchivedBallotCertificationDate(
  date: string,
  kind: ResolvedResultContest['kind'],
  contests: readonly Pick<ResolvedResultContest, 'officeSlug' | 'kind' | 'party'>[],
  archivedCertification: ((contest: ArchivedContest) => string | null) | null,
): string | null {
  if (archivedCertification === null) return null;
  if (kind === 'primary' || kind === 'primary_runoff') return null;
  let latest: string | null = null;
  const seenSlugs = new Set<string>();
  for (const contest of contests) {
    if (contest.kind !== kind) continue;
    if (seenSlugs.has(contest.officeSlug)) continue;
    seenSlugs.add(contest.officeSlug);
    const ruled = archivedCertification({
      officeSlug: contest.officeSlug,
      date,
      kind: contest.kind,
      party: contest.party,
    });
    if (ruled !== null && (latest === null || ruled > latest)) {
      latest = ruled;
    }
  }
  return latest;
}

function laterIsoDate(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a >= b ? a : b;
}

/**
 * Whether a result row is certified:
 * 1. When a stage-4 statutory certification date is known (`certifiedOn`), require both
 *    `today > certifiedOn` and that the export was fetched/verified strictly after `certifiedOn`.
 * 2. When no direct stage-4 certification date is recorded, accept an export whose source
 *    explicitly marks it official/certified (`certifiedStated`) provided it was fetched more than
 *    two days after election day.
 * 3. Otherwise, consult the state rules module (`archivedCertification`) immediately — not only
 *    after the election is archived — and require both `today` and the fetch/verification date to
 *    be strictly past that statutory day.
 * 4. When no statutory date is returned for the office, except in `NO_BORROW_CERTIFICATION_STATES`
 *    where missing dates stay empty on purpose (and never for primaries), fall back to the latest
 *    statutory certification date of the same ballot date and kind — from stage-4 certifications
 *    or from `archivedCertification` on other offices in the same export.
 */
export function certifiedOf(input: {
  readonly today: string;
  readonly contest: ResolvedResultContest;
  readonly date: string;
  readonly fetchedAt: string;
  readonly verifiedAt?: string | null;
  readonly certifiedStated: boolean;
  readonly certification: ReadonlyMap<string, string>;
  readonly archivedCertification: ((contest: ArchivedContest) => string | null) | null;
  readonly state?: string | null;
  readonly sameBallotCertifiedOn?: string | null | (() => string | null);
  readonly sameBallotContests?: readonly Pick<
    ResolvedResultContest,
    'officeSlug' | 'kind' | 'party'
  >[];
}): boolean {
  const { contest, today } = input;
  const effectiveAt =
    input.verifiedAt !== undefined &&
    input.verifiedAt !== null &&
    input.verifiedAt > input.fetchedAt
      ? input.verifiedAt
      : input.fetchedAt;
  const fetchedDate = effectiveAt.slice(0, 10);
  const certifiedOn =
    contest.electionKey === null
      ? contest.kind === 'special'
        ? input.certification.get(resultSourceKey(contest.officeSlug, input.date, 'general', null))
        : undefined
      : input.certification.get(contest.electionKey);
  if (certifiedOn !== undefined) {
    return today > certifiedOn && fetchedDate > certifiedOn;
  }
  if (input.certifiedStated && fetchedDate > addDays(input.date, 2)) {
    return true;
  }
  const directRuled =
    input.archivedCertification?.({
      officeSlug: contest.officeSlug,
      date: input.date,
      kind: contest.kind,
      party: contest.party,
    }) ?? null;
  const year = Number(input.date.slice(0, 4));
  const sameDayGeneral =
    directRuled === null &&
    contest.kind === 'special' &&
    year % 2 === 0 &&
    input.date === novemberElectionDay(year)
      ? (input.archivedCertification?.({
          officeSlug: contest.officeSlug,
          date: input.date,
          kind: 'general',
          party: null,
        }) ?? null)
      : null;
  const ruled = directRuled ?? sameDayGeneral;
  if (ruled !== null) {
    return today > ruled && fetchedDate > ruled;
  }
  const stateCode = (input.state ?? contest.officeSlug.slice(0, 2)).toUpperCase();
  if (NO_BORROW_CERTIFICATION_STATES.has(stateCode)) {
    return false;
  }
  if (contest.kind === 'primary' || contest.kind === 'primary_runoff') {
    return false;
  }
  const stage4SameBallot =
    input.sameBallotCertifiedOn !== undefined
      ? typeof input.sameBallotCertifiedOn === 'function'
        ? input.sameBallotCertifiedOn()
        : input.sameBallotCertifiedOn
      : latestBallotCertificationDate(input.date, input.certification, contest.kind);
  const archivedSameBallot =
    input.sameBallotContests !== undefined
      ? latestArchivedBallotCertificationDate(
          input.date,
          contest.kind,
          input.sameBallotContests,
          input.archivedCertification,
        )
      : null;
  const sameBallot = laterIsoDate(stage4SameBallot, archivedSameBallot);
  return sameBallot !== null && today > sameBallot && fetchedDate > sameBallot;
}

export { isCountyScopedSource } from './contest.ts';

const RETENTION_YES_LABELS: ReadonlySet<string> = new Set(['YES', 'FOR', 'RETAIN']);
const RETENTION_NO_LABELS: ReadonlySet<string> = new Set(['NO', 'AGAINST', 'NOT RETAIN']);

/**
 * Classifies a tally whose non-write-in choices are exclusively Yes/No, For/Against, or
 * Retain/Not Retain labels so it never produces a candidate winner named "YES" or "NO".
 */
function classifyYesNoTally(tally: Pick<ReadExport['tallies'][number], 'candidates'>): {
  readonly yesVotes: number;
  readonly noVotes: number;
  readonly hasYes: boolean;
  readonly hasNo: boolean;
} | null {
  const choices = tally.candidates.filter((c) => !c.writeIn);
  if (choices.length === 0) return null;
  let yesVotes = 0;
  let noVotes = 0;
  let hasYes = false;
  let hasNo = false;
  for (const choice of choices) {
    const label = choice.name.trim().replace(/\s+/gu, ' ').toUpperCase();
    if (RETENTION_YES_LABELS.has(label)) {
      yesVotes += choice.votes;
      hasYes = true;
    } else if (RETENTION_NO_LABELS.has(label)) {
      noVotes += choice.votes;
      hasNo = true;
    } else {
      return null;
    }
  }
  return { yesVotes, noVotes, hasYes, hasNo };
}

type PendingCountySlice = {
  readonly stored: StoredExport;
  readonly item: ReadExport;
  readonly tally: ReadExport['tallies'][number];
  readonly contest: ResolvedResultContest;
  readonly certified: boolean;
  readonly allowOfficeSizeFallback: boolean;
  readonly top: ReturnType<typeof concurrentTopOffice>;
};

function allowsOfficeSizeFallback(
  source: Pick<StateResultsSource, 'allowOfficeSizeFallback'>,
  tally: ReadExport['tallies'][number],
): boolean {
  if (typeof source.allowOfficeSizeFallback === 'function') {
    return source.allowOfficeSizeFallback(tally);
  }
  return source.allowOfficeSizeFallback === true;
}

// Count the resolved contests before ties, unknown magnitudes and turnout checks.
// Otherwise one half of a split return could be published as a complete result.
export function repeatedResults(date: string, rows: readonly { contest: ResolvedResultContest }[]) {
  const seen = new Set<string>(),
    repeated = new Set<string>();
  const key = (r: ResolvedResultContest) =>
    resultSourceKey(
      r.officeSlug,
      date,
      r.kind,
      r.kind === 'primary' || r.kind === 'primary_runoff' ? r.party : null,
      r.seatKey,
    );
  for (const { contest } of rows) {
    const k = key(contest);
    if (seen.has(k)) repeated.add(k);
    seen.add(k);
  }
  return (contest: ResolvedResultContest) => repeated.has(key(contest));
}

/**
 * When multiple contests on the same office and election date share a key and print different
 * term lengths (e.g. `(4 Year Term)` beside `(2 Year Term)`), marks the strictly shorter term(s)
 * with `short-term` so the regular and short-term contests do not collide. A bare 2- or 3-year
 * term standing alone is never marked short because many local boards use 2- or 3-year full terms.
 */
export function disambiguateComparativeShortTerms(
  date: string,
  entries: {
    readonly tally: Pick<ReadExport['tallies'][number], 'contestName'>;
    contest: ResolvedResultContest;
  }[],
): void {
  const byKey = new Map<string, typeof entries>();
  for (const entry of entries) {
    const party =
      entry.contest.kind === 'primary' || entry.contest.kind === 'primary_runoff'
        ? entry.contest.party
        : null;
    const k = resultSourceKey(
      entry.contest.officeSlug,
      date,
      entry.contest.kind,
      party,
      entry.contest.seatKey,
    );
    const list = byKey.get(k) ?? [];
    list.push(entry);
    byKey.set(k, list);
  }
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const parsed = group.map((entry) => ({
      entry,
      term: parseContestTerm(entry.tally.contestName, { electionDate: date }),
    }));
    let maxYears = 0;
    for (const { term } of parsed) {
      if (term?.years !== null && term?.years !== undefined && term.years > maxYears) {
        maxYears = term.years;
      }
    }
    if (maxYears <= 0) continue;
    for (const { entry, term } of parsed) {
      if (term?.years !== null && term?.years !== undefined && term.years < maxYears) {
        const prev = entry.contest.seatKey ?? null;
        const nextSeatKey =
          prev !== null && prev !== ''
            ? prev.endsWith('short-term')
              ? prev
              : `${prev}-short-term`
            : 'short-term';
        entry.contest = { ...entry.contest, seatKey: nextSeatKey };
      }
    }
  }
}

/** Maps normalized multi-county city names to their expected county names from the unit inventory. */
function expectedCountiesByCityOf(
  inventory: InventoryResolveContext | null,
): ReadonlyMap<string, readonly string[]> | undefined {
  if (inventory === null || inventory.units.length === 0) return undefined;
  const countyNameByFips = new Map<string, string>();
  for (const unit of inventory.units) {
    if (unit.kind === 'county' && unit.countyGeoids.length === 1 && unit.countyGeoids[0]) {
      countyNameByFips.set(unit.countyGeoids[0], unit.name.replace(/\s+County$/iu, '').trim());
    }
  }
  const byCity = new Map<string, readonly string[]>();
  for (const unit of inventory.units) {
    if (unit.kind !== 'city' || unit.countyGeoids.length < 2) continue;
    const names = unit.countyGeoids
      .map((geoid) => countyNameByFips.get(geoid))
      .filter((name): name is string => name !== undefined && name !== '');
    if (names.length >= 2) {
      const cityKey = unit.name
        .toLowerCase()
        .replace(/^(?:the\s+)?city\s+of\s+/u, '')
        .replace(/\s+city$/u, '')
        .replace(/\s+/gu, ' ')
        .trim();
      if (cityKey !== '') {
        byCity.set(cityKey, [...new Set(names)].sort());
      }
    }
  }
  return byCity.size === 0 ? undefined : byCity;
}

function isMnExportFile(stored: StoredExport, fileName: string): boolean {
  const target = fileName.toLowerCase();
  const keyBase = (stored.objectKey.split('/').at(-1) ?? '').toLowerCase();
  const urlBase = ((stored.url.split('?')[0] ?? '').split('/').at(-1) ?? '').toLowerCase();
  return keyBase.endsWith(target) || urlBase.endsWith(target);
}

const IN_COMMISSIONER_SHORT_TERM = /\b(?:unexpired|short|partial|vacancy|remainder)\b/iu;
const IN_COMMISSIONER_DISTRICT = /\b(?:district|dist\.?)\s*0*(\d{1,2})\b/iu;
const IN_COMMISSIONER_BARE_NUM = /^0*(\d{1,2})$/u;
const MN_TOWN_SUPERVISOR_SEAT = /\btown(?:ship)?\s+supervisor\s+seat\s+([a-e]|[1-5])\b/iu;

function indianaCommissionerDistrict(
  tally: Pick<ReadExport['tallies'][number], 'contestName' | 'districtText'>,
): string | null {
  if (IN_COMMISSIONER_SHORT_TERM.test(tally.contestName)) return null;
  const fromDistrict = tally.districtText?.trim() ?? '';
  if (fromDistrict !== '') {
    const bare = IN_COMMISSIONER_BARE_NUM.exec(fromDistrict)?.[1];
    if (bare !== undefined) return bare;
    const labeled = IN_COMMISSIONER_DISTRICT.exec(fromDistrict)?.[1];
    if (labeled !== undefined) return labeled;
  }
  return IN_COMMISSIONER_DISTRICT.exec(tally.contestName)?.[1] ?? null;
}

/**
 * Extracts the distinct seat label (`A`..`E` or `1`..`5`) from a Minnesota township supervisor
 * contest title (`Town Supervisor Seat A (...)`, `Special Election for Town Supervisor Seat 2`).
 */
function mnTownSupervisorSeat(
  tally: Pick<ReadExport['tallies'][number], 'contestName'>,
): string | null {
  const match = MN_TOWN_SUPERVISOR_SEAT.exec(tally.contestName);
  return match?.[1] === undefined ? null : match[1].toUpperCase();
}

function mergeDistinctDistrictRows(rows: readonly BResult[]): BResult | null {
  const first = rows[0];
  if (first === undefined) return null;
  const candidates = rows
    .flatMap((row) => row.candidates ?? [])
    .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
  if (candidates.length === 0 || candidates.length > 50) return null;
  const totals = rows.map((row) => row.total_votes);
  const totalVotes = totals.every((v): v is number => v !== null)
    ? totals.reduce((sum, v) => sum + v, 0)
    : null;
  const winnerVotesList = rows.map((row) => row.winner_votes);
  const winnerVotes = winnerVotesList.every((v): v is number => v !== null)
    ? Math.min(...winnerVotesList)
    : null;
  return BResultSchema.parse({
    ...first,
    total_votes: totalVotes,
    winner_votes: winnerVotes,
    margin_votes: null,
    contested: rows.some((row) => row.contested === true),
    candidates,
    certified: rows.every((row) => row.certified),
  });
}

/** Rows of one election date's exports (one per county site of a several-per-date source). */
function rowsOfDate(input: {
  readonly ctx: RunContext;
  readonly state: ResultsState;
  readonly source: StateResultsSource;
  readonly date: string;
  readonly exports: readonly ReadExport[];
  readonly parse: ParseContext;
  readonly certification: ReadonlyMap<string, string>;
  readonly archivedCertification: ((contest: ArchivedContest) => string | null) | null;
  readonly facts: Awaited<ReturnType<typeof expandFacts>>;
  readonly offices: ReadonlyMap<string, ContestOffice>;
  readonly inventory: InventoryResolveContext | null;
  readonly counts: Counts;
  readonly years: Map<string, YearTally>;
  readonly voteDays: Map<string, YearTally>;
  readonly pendingMultiCounty?: PendingMultiCountyGroup<PendingCountySlice>[];
}): { readonly rows: BResult[]; readonly contestTerms: ContestTermRow[] } {
  if (input.source.inventoryOnly) return { rows: [], contestTerms: [] };
  const { ctx, state, date, parse, counts } = input;
  // Minnesota's even-year `allracesbycounty.txt` already includes every county race; reading a
  // stored `cntyRaces.txt` alongside it would duplicate every county contest and drop both copies.
  const hasMnAllRaces =
    input.source.id === 'mn-sos-results' &&
    input.exports.some((item) => isMnExportFile(item.stored, 'allracesbycounty.txt'));
  const filteredExports = hasMnAllRaces
    ? input.exports.filter((item) => !isMnExportFile(item.stored, 'cntyRaces.txt'))
    : input.exports;
  const expectedCountiesByCity = expectedCountiesByCityOf(input.inventory);
  const dateExports =
    input.source.aggregateDateExports === undefined
      ? filteredExports
      : input.source.aggregateDateExports(
          filteredExports,
          expectedCountiesByCity === undefined
            ? { log: ctx.log }
            : { log: ctx.log, expectedCountiesByCity },
        );
  const resolved: {
    stored: StoredExport;
    item: ReadExport;
    tally: ReadExport['tallies'][number];
    contest: ResolvedResultContest;
    ballotContestKey: string | null;
  }[] = [];
  const seen = emptyDateOffices();
  seen.president = isPresidentialDate(date);
  const unplacedMnMayors: { readonly contestName: string; readonly unitCode: string | null }[] = [];
  for (const item of dateExports) {
    const expanded = expandJointGovernorTallies(item.tallies);
    if (expanded.refused > 0) {
      counts.contests += expanded.refused;
      counts.unplaced.unresolved += expanded.refused;
      counts.unmapped += expanded.refused;
      ctx.log.warn('results_export.unsplit_ticket', {
        state,
        source: input.source.id,
        refused: expanded.refused,
      });
    }
    for (const tally of expanded.tallies) {
      const contests = resolveResultContests(
        state,
        tally,
        date,
        item.stored.url,
        parse,
        input.source,
        input.inventory,
      );
      if (contests.length === 0) {
        counts.contests += 1;
        bumpYear(input.years, date, 'contests');
        bumpVoteDay(input.voteDays, date, 'contests');
        if (!tally.candidates.length && !tally.writeInTotal) counts.unplaced.empty++;
        else if (tally.candidates.every((c) => c.writeIn)) counts.unplaced.writeInOnly++;
        else counts.unplaced.unresolved++;
        counts.unmapped += 1;
        if (
          state === 'MN' &&
          input.source.id === 'mn-sos-results' &&
          /\bmayor\b/iu.test(tally.contestName)
        ) {
          unplacedMnMayors.push({
            contestName: tally.contestName,
            unitCode: tally.unitCode ?? null,
          });
        }
        continue;
      }
      const ballotContestKey =
        contests.length > 1 ? `${item.stored.objectKey}|${tally.contestName}` : null;
      for (const contest of contests) {
        counts.contests += 1;
        bumpYear(input.years, date, 'contests');
        bumpVoteDay(input.voteDays, date, 'contests');
        resolved.push({ stored: item.stored, item, tally, contest, ballotContestKey });
        noteOffice(seen, input.offices.get(contest.officeSlug), state);
      }
    }
  }
  disambiguateComparativeShortTerms(date, resolved);
  if (unplacedMnMayors.length > 0) {
    ctx.log.info('results_export.mn_unplaced_mayors', {
      state,
      source: input.source.id,
      date,
      count: unplacedMnMayors.length,
      contests: unplacedMnMayors,
    });
  }
  const top = concurrentTopOffice(seen);
  const countyScoped = isCountyScopedSource(input.source);
  const unitCountyGeoids = new Map<string, readonly string[]>(
    (input.inventory?.units ?? []).map((u) => [u.key, u.countyGeoids]),
  );

  const resolvedContests = resolved.map((entry) => entry.contest);
  const sameBallotByKind = new Map<ResolvedResultContest['kind'], string | null>();
  const sameBallotFor = (kind: ResolvedResultContest['kind']): string | null => {
    if (kind === 'primary' || kind === 'primary_runoff') return null;
    const cached = sameBallotByKind.get(kind);
    if (cached !== undefined) return cached;
    const fromStage4 = latestBallotCertificationDate(date, input.certification, kind);
    const fromArchived = latestArchivedBallotCertificationDate(
      date,
      kind,
      resolvedContests,
      input.archivedCertification,
    );
    const latest = laterIsoDate(fromStage4, fromArchived);
    sameBallotByKind.set(kind, latest);
    return latest;
  };
  const canCertifyItem = (item: ReadExport, contest: ResolvedResultContest): boolean =>
    input.source.unofficial !== true &&
    input.source.uncertifiedCopy !== true &&
    (!fromOwnerSave(item.stored) || reviewedFor(input.source, date, item.stored)) &&
    certifiedOf({
      today: ctx.today,
      contest,
      date,
      fetchedAt: item.stored.fetchedAt,
      verifiedAt: item.stored.verifiedAt ?? null,
      certifiedStated: item.certifiedStated,
      certification: input.certification,
      archivedCertification: input.archivedCertification,
      state,
      sameBallotCertifiedOn: () => sameBallotFor(contest.kind),
    });

  const scopedResolved: typeof resolved = [];
  for (const entry of resolved) {
    const office = input.offices.get(entry.contest.officeSlug);
    const expectedCounties =
      countyScoped && office !== undefined
        ? unitCountyGeoids.get(office.jurisdictionKey)
        : undefined;
    if (countyScoped && expectedCounties !== undefined && expectedCounties.length > 0) {
      const base = entry.item.stored.objectKey.split('/').at(-1) ?? '';
      const fipsFromKey = /^(\d{5})-/u.exec(base)?.[1] ?? null;
      const reportingFips =
        fipsFromKey ?? siteCountyFips(entry.tally.jurisdictionText, input.inventory?.units ?? []);
      if (reportingFips !== null && !expectedCounties.includes(reportingFips)) {
        counts.unplaced.unresolved += 1;
        counts.unmapped += 1;
        continue;
      }
    }
    scopedResolved.push(entry);
  }
  const partition = aggregateMultiCountyContests({
    source: input.source,
    date,
    entries: scopedResolved,
    offices: input.offices,
    units: input.inventory?.units ?? [],
  });
  if (partition.withheldCount > 0) {
    counts.unplaced.sharedKey += partition.withheldCount;
    counts.unmapped += partition.withheldCount;
  }
  if (input.pendingMultiCounty !== undefined) {
    for (const group of partition.pending) {
      input.pendingMultiCounty.push({
        date: group.date,
        sourceKey: group.sourceKey,
        expectedCounties: group.expectedCounties,
        entries: group.entries.map((e) => ({
          stored: e.stored,
          item: e.item,
          tally: e.tally,
          contest: e.contest,
          certified: canCertifyItem(e.item, e.contest),
          allowOfficeSizeFallback: allowsOfficeSizeFallback(input.source, e.tally),
          top,
        })),
      });
    }
  }

  const builtWithFile: {
    readonly fileKey: string;
    readonly scopeKey: string;
    readonly contestKey: string;
    readonly row: BResult;
    readonly contestTerm: ContestTermRow | null;
  }[] = [];

  const unitBenchmarkKey = (
    jurisdictionKey: string,
    contest: Pick<ResolvedResultContest, 'kind' | 'party'>,
  ): string =>
    `${jurisdictionKey}|${contest.kind}|${
      contest.kind === 'primary' || contest.kind === 'primary_runoff' ? (contest.party ?? '') : ''
    }`;

  // Busiest known single-seat contest per unit on this ballot, used as the 1.1x vote benchmark
  // when a local board contest carries no seat count in its export or title.
  const unitSingleSeatMaxVotes = new Map<string, number>();
  const noteSingleSeatBenchmark = (
    tally: ReadExport['tallies'][number],
    contest: ResolvedResultContest,
  ): void => {
    if (classifyYesNoTally(tally) !== null) return;
    const office = input.offices.get(contest.officeSlug);
    if (office === undefined) return;
    const baseMagnitude = resolveContestMagnitude({
      tally,
      seatsUpNext: input.facts.seatsUpNext.get(contest.officeSlug),
      officeSeats: office.seats,
      seatKey: contest.seatKey,
      electionDate: date,
      stagger: input.facts.stagger.get(contest.officeSlug),
      seatCountKnown: input.facts.seatCountKnown.get(contest.officeSlug),
      officePlaceholder: office.placeholder,
    });
    if (baseMagnitude !== 1) return;
    const votes = tallyTotalVotes(tally);
    if (votes <= 0) return;
    const key = unitBenchmarkKey(office.jurisdictionKey, contest);
    const prev = unitSingleSeatMaxVotes.get(key) ?? 0;
    if (votes > prev) {
      unitSingleSeatMaxVotes.set(key, votes);
    }
  };

  const repeated = repeatedResults(date, partition.ordinary);
  for (const { tally, contest } of partition.ordinary) {
    if (!repeated(contest)) {
      noteSingleSeatBenchmark(tally, contest);
    }
  }
  for (const group of partition.combined) {
    noteSingleSeatBenchmark(group.tally, group.contest);
  }

  const emitRow = (
    fileKey: string,
    tally: ReadExport['tallies'][number],
    contest: ResolvedResultContest,
    certified: boolean,
    sourceUrl: string,
    ballotContestKey: string | null = null,
  ): void => {
    const office = input.offices.get(contest.officeSlug);
    const unitCounties =
      office === undefined ? undefined : unitCountyGeoids.get(office.jurisdictionKey);
    const scopeKey =
      unitCounties !== undefined && unitCounties.length === 1 && unitCounties[0] !== undefined
        ? `county:${unitCounties[0]}`
        : (office?.jurisdictionKey ?? tally.jurisdictionText ?? fileKey);
    const magnitude = resolveContestMagnitude({
      tally,
      seatsUpNext: input.facts.seatsUpNext.get(contest.officeSlug),
      officeSeats: office?.seats,
      seatKey: contest.seatKey,
      electionDate: date,
      stagger: input.facts.stagger.get(contest.officeSlug),
      seatCountKnown: input.facts.seatCountKnown.get(contest.officeSlug),
      officePlaceholder: office?.placeholder,
      contestTotalVotes: tallyTotalVotes(tally),
      unitSingleSeatMaxVotes:
        office === undefined
          ? null
          : (unitSingleSeatMaxVotes.get(unitBenchmarkKey(office.jurisdictionKey, contest)) ?? null),
      allowOfficeSizeFallback: allowsOfficeSizeFallback(input.source, tally),
      state,
      ...(office?.officeTypeId === undefined ? {} : { officeTypeId: office.officeTypeId }),
      kind: contest.kind,
    });
    let turnoutClass: TurnoutClass | null =
      contest.electionKey === null ? null : (input.facts.turnout.get(contest.electionKey) ?? null);
    if (turnoutClass === null) {
      try {
        turnoutClass = classifyTurnout({
          date,
          state,
          kind: contest.kind,
          party: contest.party,
          concurrentTopOffice: top,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    if (turnoutClass === null) {
      counts.unplaced.turnout++;
      counts.unmapped += 1;
      return;
    }
    const yesNo = classifyYesNoTally(tally);
    if (yesNo !== null) {
      const judgeName =
        tally.retentionCandidate?.trim() ||
        (state === 'ID' ? (parseIdRetainMagistrateTitle(tally.contestName) ?? '') : '');
      if (yesNo.hasYes && yesNo.hasNo && (judgeName !== '' || contest.kind === 'retention')) {
        const retentionKey = resultSourceKey(
          contest.officeSlug,
          date,
          'retention',
          null,
          contest.seatKey,
        );
        const retentionElectionKey =
          parse.elections.find((e) => e.key === retentionKey)?.key ??
          (contest.kind === 'retention' ? contest.electionKey : null);
        const yesNoTotal = yesNo.yesVotes + yesNo.noVotes;
        const row = BResultSchema.parse({
          source_key: retentionKey,
          office_key: contest.officeSlug,
          election_key: retentionElectionKey,
          election_date: date,
          kind: 'retention',
          party: null,
          turnout_class: turnoutClass,
          total_votes: yesNoTotal + tally.writeInTotal,
          winner_votes: null,
          margin_votes: null,
          contested: null,
          yes_votes: yesNo.yesVotes,
          no_votes: yesNo.noVotes,
          retained: yesNoTotal === 0 ? null : yesNo.yesVotes > yesNo.noVotes,
          candidates:
            judgeName !== ''
              ? [{ name: judgeName, party: null, votes: yesNo.yesVotes, winner: false }]
              : null,
          certified,
          source_url: sourceUrl,
          checked_at: ctx.now.toISOString(),
        });
        counts.mapped += 1;
        builtWithFile.push({
          fileKey,
          scopeKey,
          contestKey: ballotContestKey ?? tally.jointContestKey ?? row.office_key,
          row,
          contestTerm: null,
        });
        return;
      }
      counts.unplaced.unresolved += 1;
      counts.unmapped += 1;
      return;
    }
    counts.mapped += 1;
    const effectiveTally =
      input.source.unofficial === true &&
      tally.holdWinner !== true &&
      magnitude !== null &&
      shouldHoldUnofficialKyContest({
        candidates: tally.candidates,
        magnitude,
        reportingPct: null,
      })
        ? { ...tally, holdWinner: true }
        : tally;
    const requireMajority =
      state === 'CA' &&
      contest.kind === 'primary' &&
      contest.party === null &&
      office !== undefined &&
      office.jurisdictionKey !== 'state:CA' &&
      CA_NONPARTISAN_COUNTY_OFFICE_TYPES.has(office.officeTypeId);
    const built = tallyToResult({
      tally: effectiveTally,
      officeSlug: contest.officeSlug,
      officeTypeId: office?.officeTypeId ?? null,
      electionDate: date,
      kind: contest.kind,
      party: contest.party,
      seatKey: contest.seatKey,
      magnitude,
      officeSeats:
        input.facts.seatCountKnown.get(contest.officeSlug) === false ? null : office?.seats,
      electionKey: contest.electionKey,
      turnoutClass,
      certified,
      sourceUrl,
      checkedAt: ctx.now.toISOString(),
      winnerThreshold: arkansasWinnerThreshold(state, date, contest.kind, office?.officeTypeId),
      requireMajority,
    });
    if ('skipped' in built) {
      if (built.skipped === 'tie') counts.tie += 1;
      else if (built.skipped === 'too_many_candidates') counts.tooMany += 1;
      else {
        counts.mapped -= 1;
        counts.unplaced.unresolved += 1;
        counts.unmapped += 1;
      }
      bumpYear(input.years, date, 'skipped');
      bumpVoteDay(input.voteDays, date, 'skipped');
      return;
    }
    const parsedTerm = parseContestTerm(tally.contestName, { electionDate: date });
    builtWithFile.push({
      fileKey,
      scopeKey,
      contestKey: ballotContestKey ?? tally.jointContestKey ?? built.office_key,
      row: built,
      contestTerm: parsedTerm === null ? null : toContestTermRow(built.source_key, parsedTerm),
    });
  };

  // Multi-county shared districts on county-scoped sources: emit only contests where every
  // participating county reported and was summed across all counties.
  for (const group of partition.combined) {
    const [first] = group.entries;
    if (first === undefined) continue;
    const allCertified = group.entries.every((e) => canCertifyItem(e.item, e.contest));
    emitRow('__cross_county__', group.tally, group.contest, allCertified, first.item.stored.url);
  }

  const keyOfContest = (contest: ResolvedResultContest): string =>
    resultSourceKey(
      contest.officeSlug,
      date,
      contest.kind,
      contest.kind === 'primary' || contest.kind === 'primary_runoff' ? contest.party : null,
      contest.seatKey,
    );

  // Indiana counties elect staggered districts of one whole-board Board of Commissioners
  // (`county-executive`), and Minnesota November townships elect individual lettered/numbered
  // supervisor seats (`Seat A`..`Seat E`, `Seat 1`..`Seat 5`) of one whole-board Board of
  // Supervisors (`township-board`) on the same day. When one export carries distinct seat/district
  // contests for that board, evaluate each seat independently and combine their winners onto one row.
  const combinedBoardKeys = new Set<string>();
  const combinedBoardGroups: (typeof partition.ordinary)[number][][] = [];
  if (state === 'IN' || state === 'MN') {
    const byKey = new Map<string, (typeof partition.ordinary)[number][]>();
    for (const entry of partition.ordinary) {
      const k = keyOfContest(entry.contest);
      const list = byKey.get(k) ?? [];
      list.push(entry);
      byKey.set(k, list);
    }
    for (const [k, list] of byKey) {
      const maxSeats = state === 'MN' ? 5 : 3;
      if (list.length < 2 || list.length > maxSeats) continue;
      const first = list[0];
      if (first === undefined) continue;
      if (state === 'IN' && first.contest.kind === 'special') continue;
      const office = input.offices.get(first.contest.officeSlug);
      const expectedType = state === 'MN' ? 'township-board' : 'county-executive';
      if (office === undefined || office.officeTypeId !== expectedType) continue;
      if (list.some((entry) => entry.item.stored.objectKey !== first.item.stored.objectKey)) {
        continue;
      }
      const labels =
        state === 'MN'
          ? list.map((entry) => mnTownSupervisorSeat(entry.tally))
          : list.map((entry) => indianaCommissionerDistrict(entry.tally));
      if (
        labels.some((label) => label === null) ||
        new Set(labels).size !== list.length ||
        (office.seats !== null && office.seats >= 1 && list.length > office.seats)
      ) {
        continue;
      }
      combinedBoardKeys.add(k);
      combinedBoardGroups.push(list);
    }
  }

  for (const group of combinedBoardGroups) {
    const first = group[0];
    if (first === undefined) continue;
    const office = input.offices.get(first.contest.officeSlug);
    const unitCounties =
      office === undefined ? undefined : unitCountyGeoids.get(office.jurisdictionKey);
    const scopeKey =
      unitCounties !== undefined && unitCounties.length === 1 && unitCounties[0] !== undefined
        ? `county:${unitCounties[0]}`
        : (office?.jurisdictionKey ?? first.tally.jurisdictionText ?? first.item.stored.objectKey);
    let turnoutClass: TurnoutClass | null =
      first.contest.electionKey === null
        ? null
        : (input.facts.turnout.get(first.contest.electionKey) ?? null);
    if (turnoutClass === null) {
      try {
        turnoutClass = classifyTurnout({
          date,
          state,
          kind: first.contest.kind,
          party: first.contest.party,
          concurrentTopOffice: top,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    if (turnoutClass === null) {
      counts.unplaced.turnout += group.length;
      counts.unmapped += group.length;
      continue;
    }
    const subRows: BResult[] = [];
    for (const entry of group) {
      counts.mapped += 1;
      const built = tallyToResult({
        tally: entry.tally,
        officeSlug: entry.contest.officeSlug,
        officeTypeId: office?.officeTypeId ?? null,
        electionDate: date,
        kind: entry.contest.kind,
        party: entry.contest.party,
        magnitude: entry.tally.magnitude ?? 1,
        officeSeats: 1,
        electionKey: entry.contest.electionKey,
        turnoutClass,
        certified: canCertifyItem(entry.item, entry.contest),
        sourceUrl: entry.item.stored.url,
        checkedAt: ctx.now.toISOString(),
        winnerThreshold: arkansasWinnerThreshold(
          state,
          date,
          entry.contest.kind,
          office?.officeTypeId,
        ),
      });
      if ('skipped' in built) {
        if (built.skipped === 'tie') counts.tie += 1;
        else if (built.skipped === 'too_many_candidates') counts.tooMany += 1;
        else {
          counts.mapped -= 1;
          counts.unplaced.unresolved += 1;
          counts.unmapped += 1;
        }
        bumpYear(input.years, date, 'skipped');
        bumpVoteDay(input.voteDays, date, 'skipped');
        continue;
      }
      subRows.push(built);
    }
    const merged = mergeDistinctDistrictRows(subRows);
    if (merged !== null) {
      builtWithFile.push({
        fileKey: first.item.stored.objectKey,
        scopeKey,
        contestKey: merged.office_key,
        row: merged,
        contestTerm: null,
      });
    }
  }

  for (const { item, tally, contest, ballotContestKey } of partition.ordinary) {
    if (combinedBoardKeys.has(keyOfContest(contest))) {
      continue;
    }
    if (repeated(contest)) {
      counts.unplaced.sharedKey++;
      counts.unmapped++;
      continue;
    }
    emitRow(
      item.stored.objectKey,
      tally,
      contest,
      canCertifyItem(item, contest),
      item.stored.url,
      ballotContestKey,
    );
  }

  // Shared winner guard per stored export file: refuse any winner with a digit, `#`, `precinct`,
  // page furniture, or winning three or more distinct offices within the same county/jurisdiction scope.
  const byFile = new Map<
    string,
    {
      readonly row: BResult;
      readonly scopeKey: string;
      readonly contestKey: string;
      readonly winners: readonly string[];
      readonly contestTerm: ContestTermRow | null;
    }[]
  >();
  for (const { fileKey, scopeKey, contestKey, row, contestTerm } of builtWithFile) {
    const winners = (row.candidates ?? []).filter((c) => c.winner).map((c) => c.name);
    let list = byFile.get(fileKey);
    if (list === undefined) {
      list = [];
      byFile.set(fileKey, list);
    }
    list.push({ row, scopeKey, contestKey, winners, contestTerm });
  }
  const rows: BResult[] = [];
  const keptContestTerms: ContestTermRow[] = [];
  let refusedSuspicious = 0;
  const refusedDetails = new Map<string, { reason: string; label: string; count: number }>();
  for (const entries of byFile.values()) {
    const repeatedByScope = repeatedScopedWinners(
      entries.map((entry) => ({
        contestKey: entry.contestKey,
        scopeKey: entry.scopeKey,
        winners: entry.winners,
      })),
    );
    for (const { row, scopeKey, winners, contestTerm } of entries) {
      const repeatedInScope = repeatedByScope.get(normalizeWinnerScope(scopeKey));
      const badEntries: { readonly reason: string; readonly label: string }[] = [];
      for (const name of winners) {
        const suspicious = suspiciousWinnerReason(name);
        if (suspicious !== null) {
          badEntries.push({ reason: suspicious, label: name });
        } else if (repeatedInScope?.has(normalizeWinnerKey(name)) === true) {
          badEntries.push({ reason: 'repeated_winner', label: name });
        }
      }
      if (badEntries.length > 0) {
        refusedSuspicious += 1;
        counts.refusedByGuard += 1;
        counts.refusedByGuardKeys.add(row.source_key);
        counts.mapped -= 1;
        counts.unplaced.unresolved += 1;
        counts.unmapped += 1;
        for (const entry of badEntries) {
          const key = `${entry.reason}|${entry.label}`;
          const existing = refusedDetails.get(key);
          if (existing !== undefined) {
            existing.count += 1;
          } else if (refusedDetails.size < 25) {
            refusedDetails.set(key, { reason: entry.reason, label: entry.label, count: 1 });
          }
        }
        continue;
      }
      rows.push(row);
      if (contestTerm !== null) keptContestTerms.push(contestTerm);
    }
  }
  if (refusedSuspicious > 0) {
    ctx.log.warn('results_export.suspicious_winner', {
      state,
      source: input.source.id,
      refused: refusedSuspicious,
      reasons: [...refusedDetails.values()],
    });
  }
  return { rows, contestTerms: keptContestTerms };
}

/**
 * Rows that share a source key cannot be told apart (an unexpired term beside the regular seat, or
 * one office's contest in several county sites' exports, each with that county's votes only): none
 * of them is kept.
 */
function dropSharedKeys(rows: readonly BResult[], counts: Counts): BResult[] {
  const byKey = new Map<string, BResult[]>();
  for (const row of rows) {
    const list = byKey.get(row.source_key) ?? [];
    list.push(row);
    byKey.set(row.source_key, list);
  }
  const kept: BResult[] = [];
  for (const list of byKey.values()) {
    const [only] = list;
    if (list.length === 1 && only !== undefined) {
      kept.push(only);
    } else {
      counts.unplaced.sharedKey += list.length;
      counts.mapped -= list.length;
      counts.unmapped += list.length;
    }
  }
  return kept.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

type SourceRun = {
  readonly source: StateResultsSource;
  readonly rows: readonly BResult[];
  readonly contestTerms: readonly ContestTermRow[];
  readonly datasets: StateResultsOutcome['datasets'];
  readonly failures: number;
  readonly status: 'loaded' | 'robots' | 'terms' | 'none';
  readonly dates: number;
  readonly counts: Counts;
  readonly years: ReadonlyMap<string, YearTally>;
  readonly voteDays: ReadonlyMap<string, YearTally>;
  readonly pendingMultiCounty: readonly PendingMultiCountyGroup<PendingCountySlice>[];
};

type StateInput = {
  readonly parseContext: ParseContext; // loadParseContext(ctx, state, ctx.today)
  readonly certificationByElectionKey: ReadonlyMap<string, string>; // from stage-out/s05-deadlines/<ST>/certification.ndjson.gz
  /** The contest inventory's rules, units and offices, for a source whose resolver is `inventory`. */
  readonly inventory?: InventoryResolveContext;
  /**
   * History mode (`--from <year>`): every archived election from 1 January of the year on is asked
   * for, besides the due window. Absent: the due window is asked for. Either way every stored
   * export is read, so a history run's rows are never fewer than a scheduled run's.
   */
  readonly history?: { readonly fromYear: number };
  /**
   * Amendment A1: the certification date the rules module gives an archived contest, or null when
   * the module serves no rule for that year, office or contest.
   */
  readonly archivedCertification?: (contest: ArchivedContest) => string | null;
  /** The state's sources in list order; the registered ones unless a test gives others. */
  readonly sources?: readonly StateResultsSource[];
};

/** The newest stored export of each date. */
function newestByDate(stored: readonly StoredExport[]): Map<string, StoredExport> {
  const newest = new Map<string, StoredExport>();
  for (const item of stored) {
    const known = newest.get(item.date);
    if (
      known === undefined ||
      item.fetchedAt > known.fetchedAt ||
      (item.fetchedAt === known.fetchedAt && item.objectKey < known.objectKey)
    ) {
      newest.set(item.date, item);
    }
  }
  return newest;
}

function isRequestError(error: unknown): error is ResultsFetchError | ResultsFormatError {
  return error instanceof ResultsFetchError || error instanceof ResultsFormatError;
}

/** One source of the state: its requests (none on election night) and every stored date's rows. */
async function runSource(
  ctx: RunContext,
  state: ResultsState,
  source: StateResultsSource,
  input: StateInput,
  shared: {
    readonly zone: string;
    readonly facts: Awaited<ReturnType<typeof expandFacts>>;
    readonly offices: ReadonlyMap<string, ContestOffice>;
  },
): Promise<SourceRun> {
  const started = Date.now();
  const counts: Counts = {
    unplaced: { empty: 0, writeInOnly: 0, unresolved: 0, magnitude: 0, turnout: 0, sharedKey: 0 },
    contests: 0,
    mapped: 0,
    unmapped: 0,
    tooMany: 0,
    tie: 0,
    refusedByGuard: 0,
    refusedByGuardKeys: new Set<string>(),
  };
  const years = new Map<string, YearTally>();
  const voteDays = new Map<string, YearTally>();
  const pendingMultiCounty: PendingMultiCountyGroup<PendingCountySlice>[] = [];
  const done = (
    status: SourceRun['status'],
    rows: readonly BResult[],
    contestTerms: readonly ContestTermRow[],
    dates: number,
    failures: number,
    datasets: StateResultsOutcome['datasets'],
    fetched: number,
  ): SourceRun => {
    ctx.log.info('results_export.done', {
      state,
      source: source.id,
      history: input.history === undefined ? null : input.history.fromYear,
      dates,
      fetched,
      contests: counts.contests,
      mapped: counts.mapped,
      unmapped: counts.unmapped,
      skipped: counts.tooMany + counts.tie,
      durationMs: Date.now() - started,
    });
    if (counts.contests >= 50 && counts.mapped * 5 < counts.contests) {
      ctx.log.warn('results_export.low_placement', {
        state,
        source: source.id,
        contests: counts.contests,
        mapped: counts.mapped,
        unmapped: counts.unmapped,
        placement_percent: Number(((counts.mapped / counts.contests) * 100).toFixed(1)),
      });
    }
    return {
      source,
      rows,
      contestTerms,
      datasets,
      failures,
      status,
      dates,
      counts,
      years,
      voteDays,
      pendingMultiCounty,
    };
  };

  // A terms-only reader can use a reviewed manual copy without contacting the host.
  if (source.status !== 'export' && !canReadStored(source)) {
    return done(source.status, [], [], 0, 0, {}, 0);
  }

  const { zone } = shared;
  const parse = input.parseContext;
  const localToday = localDateTime(ctx.now, zone).date;
  const existing = await listReadableExports(ctx, source);
  let stored = newestByDate(existing);
  // An interrupted collection or a source upgrading to an official file URL can hold an earlier
  // copy while still lacking expected export URLs for the day. Keep valid files and fetch gaps.
  const partial = new Set<string>();
  if (source.expectedExportUrls !== undefined) {
    for (const [day, files] of exportsByDate(existing)) {
      const saved = new Set(files.map((file) => file.url));
      if (source.expectedExportUrls(day).some((url) => !saved.has(url))) partial.add(day);
    }
  }
  if (source.severalPerDate === true && source.expectedSitePrefixes !== undefined) {
    for (const [day, files] of exportsByDate(existing)) {
      const expected = await source.expectedSitePrefixes(day);
      if (expected.some((prefix) => !files.some((file) => file.url.startsWith(prefix)))) {
        partial.add(day);
      }
    }
  }
  let failures = 0;
  // A host the fetcher refuses (a forbidden or link-only host, D-331) is the source's refusal, as a
  // source that ships as `terms` is: no further request, its stored exports still read, and the
  // state's other sources run on.
  let refused = source.status !== 'export';
  const logRefusal = (error: ForbiddenHostError): void => {
    ctx.log.warn('results_export.refused', { state, source: source.id, host: error.host });
  };
  // A source that lists its elections (the sites of data/clarity-elections.yaml, an archive's
  // index) adds them to the state's own; North Carolina's listing is read below.
  let ownList: readonly string[] | null = null;
  if (state !== 'NC' && !refused) {
    try {
      ownList = await source.listDates(ctx);
    } catch (error) {
      if (error instanceof ForbiddenHostError) {
        refused = true;
        logRefusal(error);
      } else {
        if (!isRequestError(error)) throw error;
        failures += 1;
        ctx.log.warn('results_export.listing_failed', {
          state,
          source: source.id,
          error: error.name,
        });
      }
    }
  }
  const stateDates = [
    ...new Set([...parse.elections.map((election) => election.date), ...(ownList ?? [])]),
  ].sort();
  const knownDates = new Set([...stateDates.filter((date) => date < localToday), ...stored.keys()]);
  let fetched = 0;

  // No request on election night (D-331), except to a host whose terms allow reading live returns,
  // from the state's poll-closing hour (D-945).
  const nightDates = [...knownDates, ...stateDates];
  const pollsClose = await pollsCloseOf(source);
  const primaryHost = await primaryHostOf(source);
  const night = isElectionNight({ electionDates: nightDates, now: ctx.now, zone });
  const readsTonight =
    pollsClose !== null &&
    electionNightAllowed({
      electionDates: nightDates,
      now: ctx.now.getTime(),
      zone,
      pollsCloseLocal: pollsClose,
    });
  if (night && !readsTonight && !refused) {
    ctx.log.info('results_export.election_night', { state, source: source.id });
  } else if (!refused) {
    // Elections still uncertified stay due past 60 days (up to 120 days) so November results are
    // not dropped in January before a post-certification copy is stored or verified.
    const uncertifiedDates = new Set<string>(
      stateDates.filter((date) => {
        const prev = stored.get(date) ?? null;
        if (prev !== null && fromOwnerSave(prev)) return false;
        return stillUncertified(date, localToday, parse, input.certificationByElectionKey, prev);
      }),
    );
    const due = [
      ...new Set([
        ...dueElectionDates({
          electionDates: stateDates,
          now: ctx.now,
          zone,
          electionNight: pollsClose !== null,
          pollsCloseLocal: pollsClose,
          uncertifiedDates,
        }),
        ...dueUntilCertified({
          electionDates: stateDates,
          localToday,
          parse,
          certification: input.certificationByElectionKey,
          storedByDate: stored,
        }),
        ...(source.backfillListedDates === true
          ? initialBackfillDates({
              listedDates: ownList ?? [],
              now: ctx.now,
              zone,
              storedDates: new Set(stored.keys()),
              ...(source.backfillLimit !== undefined ? { limit: source.backfillLimit } : {}),
            })
          : []),
      ]),
    ].sort();
    let archived: readonly string[] = stateDates;
    if (state === 'NC') {
      const listing = await readListing(ctx, state);
      let dates = listing?.dates ?? [];
      if (
        listing === null ||
        ctx.now.getTime() - Date.parse(listing.listed_at) > LISTING_MAX_AGE_MS
      ) {
        try {
          const listedNow = await source.listDates(ctx);
          if (listedNow !== null) {
            await writeListing(ctx, state, listedNow);
            dates = listedNow;
          }
        } catch (error) {
          if (error instanceof ForbiddenHostError) {
            refused = true;
            logRefusal(error);
          } else {
            if (!isRequestError(error)) throw error;
            failures += 1;
            ctx.log.warn('results_export.listing_failed', {
              state,
              source: source.id,
              error: error.name,
            });
          }
        }
      }
      archived = [...stateDates, ...dates];
    }
    // History mode only: every archived election from the year given that is not stored yet.
    const backfill =
      input.history === undefined
        ? []
        : historyElectionDates({
            electionDates: archived,
            now: ctx.now,
            zone,
            fromYear: input.history.fromYear,
          }).filter((date) => !stored.has(date));
    const dueSet = new Set(due);
    // Due dates and back-filled history, ascending, one at a time.
    for (const date of [...new Set([...due, ...backfill, ...partial])].sort()) {
      if (refused) break;
      const previous = stored.get(date) ?? null;
      if (
        previous !== null &&
        !partial.has(date) &&
        (fromOwnerSave(previous) ||
          !dueSet.has(date) ||
          !stillUncertified(date, ctx.today, parse, input.certificationByElectionKey, previous))
      ) {
        continue;
      }
      try {
        const result = await source.fetchDate(ctx, date, previous);
        if (result !== null) {
          stored.set(date, result);
          fetched += 1;
        } else if (
          previous === null &&
          !(source.id === 'nd-results' && ctx.env.PIPELINE_BROWSER !== true)
        ) {
          ctx.log.info('results_export.not_posted', {
            state,
            source: source.id,
            election_date: date,
            reason: 'not_posted',
            host: primaryHost,
          });
        }
      } catch (error) {
        if (error instanceof FetcherUnavailableError) {
          break;
        }
        if (error instanceof ForbiddenHostError) {
          refused = true;
          logRefusal(error);
          continue;
        }
        if (!isRequestError(error)) throw error;
        const reason = error instanceof ResultsFetchError ? error.reason : error.message;
        const host = (error instanceof ResultsFetchError ? error.host : null) ?? primaryHost;
        if (error instanceof ResultsFetchError && error.reason === 'needs_browser') {
          ctx.log.warn('results_export.no_browser', {
            state,
            source: source.id,
            election_date: date,
            reason: 'no_browser',
            host,
          });
          continue;
        }
        failures += 1;
        ctx.log.warn('results_export.fetch_failed', {
          state,
          source: source.id,
          election_date: date,
          error: error.name,
          reason,
          host,
        });
      }
    }
  }

  // Every stored export to rows, date by date. History mode reads the older ones too: its year
  // bounds what is asked for, never what the output holds, so it adds to the output and never
  // narrows it.
  const exports = await listReadableExports(ctx, source);
  stored = newestByDate(exports);
  const all: BResult[] = [];
  const allTerms = new Map<string, ContestTermRow>();
  let read = 0;
  for (const [date, list] of exportsByDate(exports)) {
    const outcome = await readDateTallies(
      ctx,
      source,
      date,
      source.severalPerDate === true ? list : list.slice(-1),
      true,
      !refused && !(night && !readsTonight),
    );
    for (const problem of outcome.failed) {
      failures += 1;
      const file = problem.stored.objectKey.split('/').at(-1) ?? problem.stored.objectKey;
      const countyFips = /^(\d{5})(?:[-_.]|$)/u.exec(file)?.[1] ?? null;
      ctx.log.warn('results_export.parse_failed', {
        state,
        source: source.id,
        date,
        file,
        ...(countyFips === null ? {} : { county_fips: countyFips }),
        error: problem.error.name,
        detail: problem.error.message,
      });
    }
    if (outcome.read.length === 0) continue;
    read += 1;
    const dayResult = rowsOfDate({
      ctx,
      state,
      source,
      date,
      exports: outcome.read,
      parse,
      certification: input.certificationByElectionKey,
      archivedCertification: input.archivedCertification ?? null,
      facts: shared.facts,
      offices: shared.offices,
      inventory: input.inventory ?? null,
      counts,
      years,
      voteDays,
      pendingMultiCounty,
    });
    appendAll(all, dayResult.rows);
    for (const term of dayResult.contestTerms) {
      allTerms.set(term.result_key, term);
    }
  }
  const rows = dropSharedKeys(all, counts);
  const keptKeys = new Set(rows.map((r) => r.source_key));
  const contestTerms = [...allTerms.values()]
    .filter((term) => keptKeys.has(term.result_key))
    .sort((a, b) => byteOrder(a.result_key, b.result_key));

  const newest = [...stored.values()].sort((a, b) => byteOrder(b.date, a.date))[0];
  const datasets =
    newest === undefined
      ? {}
      : {
          [source.id]: {
            edition: newest.date,
            downloaded_on: newest.fetchedAt.slice(0, 10),
            source_url: newest.url,
          },
        };
  return done(
    read > 0 ? 'loaded' : refused ? 'terms' : 'none',
    rows,
    contestTerms,
    read,
    failures,
    datasets,
    fetched,
  );
}

/** The check detail of one source, or of several summed (their ids joined by `,`). */
function checkOf(
  name: string,
  runs: readonly SourceRun[],
  reasons?: Unplaced,
): { check: Check; coverage: Coverage } {
  const sum = (pick: (run: SourceRun) => number): number =>
    runs.reduce((total, run) => total + pick(run), 0);
  // A host refused by its robots file or its terms made no request: the coverage report's `robots`.
  const status: Coverage['status'] = runs.some((run) => run.status === 'loaded')
    ? 'loaded'
    : runs.some((run) => run.status === 'none')
      ? 'none'
      : 'robots';
  const dates = sum((run) => run.dates);
  const contests = sum((run) => run.counts.contests);
  const mapped = sum((run) => run.counts.mapped);
  const unmapped = sum((run) => run.counts.unmapped);
  const tooMany = sum((run) => run.counts.tooMany);
  const tie = sum((run) => run.counts.tie);
  return {
    check: {
      name,
      passed: runs.every((run) => run.failures === 0),
      detail: JSON.stringify({
        source: runs.map((run) => run.source.id).join(','),
        status,
        dates,
        contests,
        mapped,
        unmapped,
        skipped: { too_many_candidates: tooMany, tie },
        ...(reasons ? { reasons } : {}),
      }),
    },
    coverage: { status, dates, contests, mapped, unmapped, skipped: tooMany + tie },
  };
}

/**
 * Each year's counts over the state's sources: contests read, placed (a row kept), unplaced (no
 * office, no seat count or turnout class, or a key another contest also gave), skipped (a tie or
 * too many candidates), certified, and archived rows not certified (A1's `archived_uncertified`).
 */
export function yearCounts(
  runs: readonly { readonly years: ReadonlyMap<string, { contests: number; skipped: number }> }[],
  rows: readonly BResult[],
  today: string,
): ReadonlyMap<string, YearCounts> {
  const tallies = new Map<string, { contests: number; skipped: number }>();
  for (const run of runs) {
    for (const [year, tally] of run.years) {
      const known = tallies.get(year) ?? { contests: 0, skipped: 0 };
      known.contests += tally.contests;
      known.skipped += tally.skipped;
      tallies.set(year, known);
    }
  }
  const kept = new Map<string, { placed: number; certified: number; archived: number }>();
  for (const row of rows) {
    const year = row.election_date.slice(0, 4);
    const known = kept.get(year) ?? { placed: 0, certified: 0, archived: 0 };
    known.placed += 1;
    if (row.certified) known.certified += 1;
    else if (isArchivedDate(row.election_date, today)) known.archived += 1;
    kept.set(year, known);
  }
  const out = new Map<string, YearCounts>();
  for (const year of [...new Set([...tallies.keys(), ...kept.keys()])].sort()) {
    const tally = tallies.get(year) ?? { contests: 0, skipped: 0 };
    const row = kept.get(year) ?? { placed: 0, certified: 0, archived: 0 };
    out.set(year, {
      contests: tally.contests,
      placed: row.placed,
      unplaced: Math.max(0, tally.contests - row.placed - tally.skipped),
      skipped: tally.skipped,
      certified: row.certified,
      archived_uncertified: row.archived,
    });
  }
  return out;
}

/**
 * Each vote day's (`YYYY-MM-DD`) counts over the state's sources so an earlier election in the
 * same calendar year (such as a spring election) never hides an empty November election.
 */
export function voteDayCounts(
  runs: readonly {
    readonly voteDays: ReadonlyMap<string, { contests: number; skipped: number }>;
  }[],
  rows: readonly BResult[],
  today: string,
): ReadonlyMap<string, YearCounts> {
  const tallies = new Map<string, { contests: number; skipped: number }>();
  for (const run of runs) {
    for (const [date, tally] of run.voteDays) {
      const known = tallies.get(date) ?? { contests: 0, skipped: 0 };
      known.contests += tally.contests;
      known.skipped += tally.skipped;
      tallies.set(date, known);
    }
  }
  const kept = new Map<string, { placed: number; certified: number; archived: number }>();
  for (const row of rows) {
    const date = row.election_date;
    const known = kept.get(date) ?? { placed: 0, certified: 0, archived: 0 };
    known.placed += 1;
    if (row.certified) known.certified += 1;
    else if (isArchivedDate(row.election_date, today)) known.archived += 1;
    kept.set(date, known);
  }
  const out = new Map<string, YearCounts>();
  for (const date of [...new Set([...tallies.keys(), ...kept.keys()])].sort()) {
    const tally = tallies.get(date) ?? { contests: 0, skipped: 0 };
    const row = kept.get(date) ?? { placed: 0, certified: 0, archived: 0 };
    out.set(date, {
      contests: tally.contests,
      placed: row.placed,
      unplaced: Math.max(0, tally.contests - row.placed - tally.skipped),
      skipped: tally.skipped,
      certified: row.certified,
      archived_uncertified: row.archived,
    });
  }
  return out;
}

/**
 * Runs every source of the state in list order (PIPE-results-state). A key two sources both give
 * keeps the row of the source listed first.
 */
export async function runStateResults(
  ctx: RunContext,
  state: ResultsState,
  input: StateInput,
): Promise<StateResultsOutcome> {
  const sources = input.sources ?? STATE_RESULTS_SOURCES[state] ?? [];
  const live = sources.some(canReadStored);
  const shared = {
    zone: live ? await stateZone(state) : FALLBACK_ZONE,
    facts: live
      ? await expandFacts(ctx, state)
      : {
          seatsUpNext: new Map<string, number | null>(),
          stagger: new Map<string, readonly StaggerScheduleGroup[]>(),
          seatCountKnown: new Map<string, boolean>(),
          turnout: new Map<string, TurnoutClass>(),
        },
    offices: new Map(input.parseContext.offices.map((office) => [office.slug, office])),
  };
  const runs: SourceRun[] = [];
  for (const source of sources) {
    runs.push(await runSource(ctx, state, source, input, shared));
  }
  const rows = new Map<string, BResult>();
  const contestTerms = new Map<string, ContestTermRow>();
  const datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }> =
    {};
  for (const run of runs) {
    const termsByKey = new Map(run.contestTerms.map((term) => [term.result_key, term] as const));
    for (const row of run.rows) {
      const existing = rows.get(row.source_key);
      if (
        existing === undefined ||
        (existing.total_votes === null &&
          row.total_votes !== null &&
          (row.certified || !existing.certified))
      ) {
        rows.set(row.source_key, row);
        const term = termsByKey.get(row.source_key);
        if (term !== undefined) contestTerms.set(row.source_key, term);
        else contestTerms.delete(row.source_key);
      }
    }
    Object.assign(datasets, run.datasets);
  }
  const crossSourcePending = runs.flatMap((run) => run.pendingMultiCounty);
  if (crossSourcePending.length >= 2) {
    const joined = aggregateCrossSourceMultiCounty({
      groups: crossSourcePending,
      units: input.inventory?.units ?? [],
    });
    for (const group of joined.combined) {
      if (rows.has(group.sourceKey)) continue;
      const [first] = group.entries;
      if (first === undefined) continue;
      const office = shared.offices.get(group.contest.officeSlug);
      const magnitude = resolveContestMagnitude({
        tally: group.tally,
        seatsUpNext: shared.facts.seatsUpNext.get(group.contest.officeSlug),
        officeSeats: office?.seats,
        seatKey: group.contest.seatKey,
        allowOfficeSizeFallback: group.entries.some((e) => e.allowOfficeSizeFallback),
      });
      let turnoutClass: TurnoutClass | null =
        group.contest.electionKey === null
          ? null
          : (shared.facts.turnout.get(group.contest.electionKey) ?? null);
      if (turnoutClass === null) {
        try {
          turnoutClass = classifyTurnout({
            date: group.date,
            state,
            kind: group.contest.kind,
            party: group.contest.party,
            concurrentTopOffice: first.top,
          });
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
        }
      }
      if (turnoutClass === null) continue;
      const built = tallyToResult({
        tally: group.tally,
        officeSlug: group.contest.officeSlug,
        electionDate: group.date,
        kind: group.contest.kind,
        party: group.contest.party,
        seatKey: group.contest.seatKey,
        magnitude,
        officeSeats: office?.seats,
        electionKey: group.contest.electionKey,
        turnoutClass,
        certified: group.entries.every((e) => e.certified),
        sourceUrl: first.stored.url,
        checkedAt: ctx.now.toISOString(),
      });
      if ('skipped' in built) continue;
      const winners = (built.candidates ?? []).filter((c) => c.winner).map((c) => c.name);
      if (winners.some((name) => suspiciousWinnerReason(name) !== null)) continue;
      rows.set(built.source_key, built);
      const parsedTerm = parseContestTerm(group.tally.contestName, { electionDate: group.date });
      if (parsedTerm !== null) {
        contestTerms.set(built.source_key, toContestTermRow(built.source_key, parsedTerm));
      }
    }
  }
  const sorted = [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const sortedContestTerms = [...contestTerms.values()].sort((a, b) =>
    byteOrder(a.result_key, b.result_key),
  );
  const years = yearCounts(runs, sorted, ctx.today);
  for (const [year, counts] of years) {
    ctx.log.info('results_export.year', { state, year, ...counts });
  }
  const voteDays = voteDayCounts(runs, sorted, ctx.today);
  for (const [election_date, counts] of voteDays) {
    ctx.log.info('results_export.vote_day', { state, election_date, ...counts });
  }
  const total = checkOf(`results_export:${state}`, runs);
  const refusedByGuard = runs.reduce((sum, run) => sum + run.counts.refusedByGuard, 0);
  const refusedByGuardKeys = [
    ...new Set(
      runs.flatMap((run) => [...run.counts.refusedByGuardKeys]).filter((key) => !rows.has(key)),
    ),
  ].sort(byteOrder);
  return {
    rows: sorted,
    datasets,
    check: total.check,
    checks: runs.map(
      (run) =>
        checkOf(`results_export:${state}:${run.source.id}`, [run], run.counts.unplaced).check,
    ),
    yearChecks: [...years].map(([year, counts]) => ({
      name: `results_export:${state}:${year}`,
      passed: true,
      detail: JSON.stringify(counts),
    })),
    voteDayChecks: [...voteDays].map(([electionDate, counts]) => ({
      name: `results_export:${state}:${electionDate}`,
      passed: true,
      detail: JSON.stringify(counts),
    })),
    coverage: total.coverage,
    refusedByGuard,
    refusedByGuardKeys,
    ...(sortedContestTerms.length > 0 ? { contestTerms: sortedContestTerms } : {}),
  };
}

export {
  LOCAL_MATCH_WARN_THRESHOLD,
  TOP_UNMATCHED_LIMIT,
  auditCanvassParseResult,
  auditResultFileAccounting,
  computeStateLocalMatchReport,
  extractPrintedVoteForContests,
  isExcludedFromLocalMatchRate,
  normalizeContestAccountingTitle,
  selectNightlyCanaryFiles,
} from './contest-accounting.ts';
export type {
  AuditResultFileInput,
  LocalMatchContestInput,
  PrintedContestsScan,
  PrintedVoteForContest,
  ResultCanaryCandidate,
  ResultFileAccounting,
  ResultFileRepairQueueEntry,
  StateLocalMatchReport,
  UnmatchedLocalTitleSummary,
} from './contest-accounting.ts';
