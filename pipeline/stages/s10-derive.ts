// Stage 10a (PIPE-derived, D-945: with every bundle): facts derived from sourced rows by stated
// rules (D-942 O-A): holders from certified results, "not running" from complete candidate lists,
// "term-limited" from role histories, and stated vacancies. It reads stage outputs and the files
// earlier stages stored; it makes no request and never reads the app database.
import { join } from 'node:path';
import {
  BElectionSchema,
  BFilingTrackSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BResultSchema,
  RefIdSchema,
} from '@citizenrun/shared';
import type {
  BElection,
  BFilingTrack,
  BOffice,
  BOfficeholder,
  BPerson,
  BResult,
} from '@citizenrun/shared';
import { z } from 'zod';
import { OfficialPartyRowSchema } from '../sources/state-local-rosters/party-table.ts';
import { readStateFilings } from '../bundle/filings-inputs.ts';
import type { StateFilings } from '../bundle/filings-inputs.ts';
import { S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import { FILING_ADAPTERS } from '../filings/adapters/index.ts';
import { FILINGS_STAGE } from '../filings/state-files.ts';
import { writeConflicts } from '../lib/conflicts.ts';
import { loadVerifiedHolderChanges, loadWinnerHolds } from '../lib/data-files.ts';
import type { VerifiedHolderChangeEntry, WinnerHoldEntry } from '../lib/data-files.ts';
import { FactSchema, factKey } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { dataDir } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { StageId, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { CONGRESS_DATASET } from '../sources/congress.ts';
import { OPENSTATES_PEOPLE_DATASET } from '../sources/openstates-executive.ts';
import { readTemplateOutput } from '../templates/output.ts';
import { priorYearEndPeriod, readHolderBaseline } from './derive/baseline.ts';
import type { HoldersInput } from './derive/holders.ts';
import type { OfficeGeo } from './derive/promoted-vacancies.ts';
import { legistarClientOf, loadHistories, termHistory } from './derive/histories.ts';
import { notRunning } from './derive/not-running.ts';
import type { CoverageLevel, FilingSourceView } from './derive/not-running.ts';
import {
  DERIVE_CHECK,
  DERIVE_COUNTS,
  DERIVE_STAGE,
  DerivedFactSchema,
  PromotedReviewRowSchema,
  S10_DERIVE_FILES,
  byteOrder,
  bump,
  emptyCounts,
  isCurrentHolder,
} from './derive/output.ts';
import type { Counts, DerivedFact } from './derive/output.ts';
import { deriveHoldersWithOpenSeats } from './derive/open-seats.ts';
import { seatVotesOf, termLimited, winsByName, wonByAnother } from './derive/term-limited.ts';
import { vacancies, vacancyClient, vacancyQuote } from './derive/vacancies.ts';
import {
  mergeVerifiedHolderPlacements,
  prepareVerifiedHolderChanges,
} from './derive/holder-changes.ts';
import { applyWinnerHolds } from './derive/winner-holds.ts';
import {
  buildJurisdictionMatchMap,
  loadUncontestedWinnersForState,
} from './derive/unopposed-holders.ts';
import type { UncontestedLoaderContext } from './derive/unopposed-holders.ts';
import { mergeUnifiedWinnersIntoResults } from './derive/winner-writer.ts';
import type { UnifiedWinnerInput } from './derive/winner-writer.ts';
import { resolveTermStarts } from './shared/term-starts.ts';
import type { TermStartTemplate } from './shared/term-starts.ts';
export { resolveTermStarts };
export type { TermStartTemplate };
import { VacancyRowSchema } from './local/holders.ts';
import {
  LaterVoteRowSchema,
  ListDayRowSchema,
  ListedNameSchema,
  OLDER_THAN_VOTE,
  REPLACED,
  TERM_OVER,
} from './local/later-vote-rows.ts';
import { S09_LOCAL_FILES } from './s09-local.ts';
import { stateElections } from './shared/elections-io.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { loadSeatVotes } from './shared/seat-votes.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';
import type { RunContext } from '../lib/runner.ts';

/** A registered filings source, as far as the not-running rule reads it. */
export type DeriveFilingAdapter = {
  readonly id: string;
  readonly state: string;
  readonly coversLocalOffices: boolean;
};

export type S10Deps = {
  readonly filingAdapters: readonly DeriveFilingAdapter[];
  /** `data/office-types.yaml`: each office type's level. */
  readonly officeLevels: () => Promise<ReadonlyMap<string, string>>;
  /** Optional verified off-ballot / uncontested winners (for example NY § 6-160 party winners or AZ cancellation resolutions) merged before `deriveHolders`. */
  readonly uncontestedWinners?: (
    ctx: RunContext,
    state: string,
    context?: UncontestedLoaderContext,
  ) => Promise<readonly UnifiedWinnerInput[]>;
  /** Optional verified person-level winner holds (`data/winner-holds.yaml`) filtered out before `deriveHolders`. */
  readonly winnerHolds?: () => Promise<readonly WinnerHoldEntry[]>;
  /** Optional verified appointments, special winners, and vacancies (`data/verified-holder-changes.yaml`). */
  readonly verifiedHolderChanges?: () => Promise<readonly VerifiedHolderChangeEntry[]>;
};

const NATION = 'US';
/** A result whose dataset the results output does not name. */
const RESULTS_DATASET = 'results';

const OfficeTypeLevelSchema = z.looseObject({ id: RefIdSchema, level: z.string().min(1).max(20) });

/** The level of every office type of `data/office-types.yaml`. */
export async function loadOfficeLevels(): Promise<ReadonlyMap<string, string>> {
  const rows = await readYamlFile(
    join(dataDir(), 'office-types.yaml'),
    z.array(OfficeTypeLevelSchema),
  );
  return new Map(rows.map((row) => [row.id, row.level]));
}

/** The level a list must cover for the office: federal, state, else local. */
function coverageLevel(level: string | undefined): CoverageLevel {
  return level === 'federal' || level === 'state' ? level : 'local';
}

function hostOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The dataset of the results output a result was read from: the one with its URL, else its host. */
function datasetOf(meta: StageMeta | null): (result: BResult) => string {
  const entries = Object.entries(meta?.datasets ?? {}).sort(([a], [b]) => byteOrder(a, b));
  return (result) => {
    const exact = entries.find(([, entry]) => entry.source_url === result.source_url);
    const host = hostOf(result.source_url);
    const sameHost =
      host === null ? undefined : entries.find(([, entry]) => hostOf(entry.source_url) === host);
    return (exact ?? sameHost)?.[0].slice(0, 60) ?? RESULTS_DATASET;
  };
}

/**
 * The registered filings sources of the state (the national ones included), each with its newest
 * full snapshot and whether a failure is newer; carried snapshots of unregistered sources cover no
 * level but their rows still name candidates.
 */
function filingSources(
  state: string,
  filings: StateFilings,
  nationFailures: StateFilings['failures'],
  adapters: readonly DeriveFilingAdapter[],
): FilingSourceView[] {
  const failures = [...filings.failures, ...nationFailures];
  const views: FilingSourceView[] = [];
  const registered = adapters.filter(
    (adapter) => adapter.state === state || adapter.state === NATION,
  );
  for (const adapter of registered) {
    const carried = filings.sources.find((source) => source.snapshot.source === adapter.id);
    const newestFailure = failures
      .filter((failure) => failure.source === adapter.id)
      .map((failure) => failure.attempted_at)
      .sort()
      .at(-1);
    const full =
      carried !== undefined &&
      (newestFailure === undefined || newestFailure <= carried.snapshot.fetched_at);
    const covers = new Set<CoverageLevel>(
      adapter.state === NATION
        ? ['federal']
        : ['federal', 'state', ...(adapter.coversLocalOffices ? (['local'] as const) : [])],
    );
    views.push({
      id: adapter.id,
      covers,
      full,
      rowErrors: carried?.snapshot.parse_errors ?? 0,
      url: carried?.snapshot.url ?? null,
      fetchedAt: carried?.snapshot.fetched_at ?? null,
      rows: carried?.rows ?? [],
    });
  }
  for (const carried of filings.sources) {
    if (registered.some((adapter) => adapter.id === carried.snapshot.source)) continue;
    views.push({
      id: carried.snapshot.source,
      covers: new Set(),
      full: true,
      rowErrors: carried.snapshot.parse_errors,
      url: carried.snapshot.url,
      fetchedAt: carried.snapshot.fetched_at,
      rows: carried.rows,
    });
  }
  return views;
}

function sortFacts(facts: readonly DerivedFact[]): DerivedFact[] {
  return [...facts].sort((a, b) => byteOrder(factKey(a), factKey(b)));
}

const OPENSTATES_STALE_CHECKS: ReadonlySet<string> = new Set([
  'openstates_csv_freshness',
  `holder_dates:${OPENSTATES_PEOPLE_DATASET}`,
]);

/** True when a verified roster covers all but at most 10% (or 1 seat) of the body's offices. */
function isCompleteCoverage(total: number, covered: number): boolean {
  if (total === 0 || covered === 0) return false;
  return total - covered <= Math.max(1, Math.floor(total * 0.1));
}

/**
 * Offices covered by a verified complete current roster read for the state:
 * - Congressional seats only when `congress-legislators` is present in `knownDatasets` and current
 *   `bioguide:` holders cover all but at most 10% (or 1 seat) of the state's congressional seats
 * - State legislative chambers only when `openstates-people` is present in `knownDatasets` without
 *   a failed OpenStates freshness/archive check and current `openstates:` holders cover all but at
 *   most 10% (or 1 seat) of the chamber's offices
 * - Any office explicitly marked complete by its reader via `explicitFullRosterOffices`
 *
 * Multi-district local bodies are never inferred from sibling seats having a sourced holder.
 */
export function resolveFullRosterOffices(input: {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly sourced: readonly BOfficeholder[];
  readonly knownDatasets: Readonly<Record<string, unknown>> | null;
  readonly knownChecks?: readonly { readonly name: string; readonly passed: boolean }[] | null;
  readonly explicitFullRosterOffices?: ReadonlySet<string>;
}): ReadonlySet<string> {
  const out = new Set<string>(input.explicitFullRosterOffices ?? []);

  if (input.knownDatasets?.[CONGRESS_DATASET] !== undefined) {
    const congressOffices = input.offices.filter(
      (o) => o.office_type_id === 'us-house' || o.office_type_id === 'us-senate',
    );
    const congressCurrentSlugs = new Set(
      input.sourced
        .filter((h) => isCurrentHolder(h, input.today) && h.person_key.startsWith('bioguide:'))
        .map((h) => h.office_key),
    );
    const covered = congressOffices.filter((o) => congressCurrentSlugs.has(o.slug)).length;
    if (isCompleteCoverage(congressOffices.length, covered)) {
      for (const office of congressOffices) out.add(office.slug);
    }
  }

  const openStatesCheckFailed =
    input.knownChecks?.some((check) => !check.passed && OPENSTATES_STALE_CHECKS.has(check.name)) ??
    false;
  if (input.knownDatasets?.[OPENSTATES_PEOPLE_DATASET] !== undefined && !openStatesCheckFailed) {
    const openStatesCurrentSlugs = new Set(
      input.sourced
        .filter((h) => isCurrentHolder(h, input.today) && h.person_key.startsWith('openstates:'))
        .map((h) => h.office_key),
    );
    for (const chamber of ['state-senate', 'state-house'] as const) {
      const chamberOffices = input.offices.filter((o) => o.office_type_id === chamber);
      const covered = chamberOffices.filter((o) => openStatesCurrentSlugs.has(o.slug)).length;
      if (isCompleteCoverage(chamberOffices.length, covered)) {
        for (const office of chamberOffices) out.add(office.slug);
      }
    }
  }

  return out;
}

/** Stage 10a with the filings sources and office levels `deps` gives. */
export function makeS10Derive(deps: S10Deps): StageModule {
  return {
    id: DERIVE_STAGE,
    milestone: 11,
    blockingChecks: [],
    async states(ctx) {
      const states = new Set([
        ...(await listStageStates(ctx, 's02-known')),
        ...(await listStageStates(ctx, 's04-expand')),
      ]);
      states.delete(NATION);
      return [...states].sort();
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const counts: Counts = emptyCounts();
      const absent = new Set<string>();
      const rows = async <T>(
        stage: StageId,
        file: string,
        schema: z.ZodType<T>,
      ): Promise<readonly T[]> => {
        const found = await loadStageRows(ctx, stage, state, file, schema);
        if (found === null) {
          absent.add(stage);
          return [];
        }
        return found;
      };

      const offices: BOffice[] = [
        ...(await rows('s02-known', 'offices', BOfficeSchema)),
        ...(await rows('s02-coops', 'offices', BOfficeSchema)),
        ...(await rows('s04-expand', 'offices', BOfficeSchema)),
      ];
      const officeRefs: OfficeRefRow[] = [
        ...((await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
          []),
        ...((await loadStageRows(ctx, 's02-coops', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
          []),
        ...((await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
          []),
      ];
      const templateOutput = await readTemplateOutput(ctx, state);
      const termStarts = resolveTermStarts(offices, officeRefs, templateOutput?.template ?? null);
      const sourced: BOfficeholder[] = [];
      const people = new Map<string, BPerson>();
      for (const stage of ['s02-known', 's02-coops', 's09-people', 's09-local'] as const) {
        appendAll(sourced, await rows(stage, 'officeholders', BOfficeholderSchema));
        for (const person of await rows(stage, 'people', BPersonSchema)) {
          people.set(person.source_key, person);
        }
      }
      const elections: BElection[] = stateElections(
        await rows('s02-known', 'elections', BElectionSchema),
        await rows('s04-expand', 'elections', BElectionSchema),
      ).elections;
      const tracks: readonly BFilingTrack[] = await rows(
        's05-deadlines',
        'filing_tracks',
        BFilingTrackSchema,
      );
      const results = await rows('s07-results', 'results', BResultSchema);
      const resultsMeta = await readStageMeta(ctx.bucket, 's07-results', state);
      const knownMeta = await readStageMeta(ctx.bucket, 's02-known', state);
      const officialPartyRows =
        (await loadStageRows(
          ctx,
          's09-local',
          state,
          'official_party_table',
          OfficialPartyRowSchema,
        )) ?? [];
      const jurisdictions =
        (await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema)) ?? [];
      const jurisdictionByKey = new Map(jurisdictions.map((j) => [j.source_key, j]));
      const officeRefBySlug = new Map(officeRefs.map((ref) => [ref.slug, ref]));
      const officeGeo = new Map<string, OfficeGeo>();
      for (const office of offices) {
        const ref = officeRefBySlug.get(office.slug);
        const j = jurisdictionByKey.get(office.jurisdiction_key);
        const parentKey = j?.parent_key ?? null;
        const countyFromKey = /^county:(\d{5})$/.exec(office.jurisdiction_key)?.[1] ?? null;
        const countyFromParent =
          parentKey !== null ? (/^county:(\d{5})$/.exec(parentKey)?.[1] ?? null) : null;
        officeGeo.set(office.slug, {
          state,
          jurisdictionKey: office.jurisdiction_key,
          jurisdictionKind: ref?.jurisdiction_kind ?? j?.kind ?? null,
          countyGeoid: ref?.county_geoid ?? countyFromKey ?? countyFromParent,
          parentJurisdictionKey: parentKey,
        });
      }
      const jurisdictionMatchMap = buildJurisdictionMatchMap(jurisdictions, officeRefs);
      const jurisdictionNames = new Map<string, string>();
      const jurisdictionCounties = new Map<string, string>();
      for (const [key, info] of jurisdictionMatchMap) {
        jurisdictionNames.set(key, info.name);
        if (info.county !== undefined && info.county !== null && info.county !== '') {
          jurisdictionCounties.set(key, info.county);
        }
      }
      const uncontestedInputs =
        deps.uncontestedWinners === undefined
          ? []
          : await deps.uncontestedWinners(ctx, state, {
              offices,
              officeRefs,
              jurisdictions,
              sourced,
              people,
            });
      const mergedWinners = mergeUnifiedWinnersIntoResults({
        state,
        offices,
        results,
        winners: uncontestedInputs,
        checkedAt: ctx.now.toISOString(),
        ...(jurisdictionNames.size > 0 ? { jurisdictionNames } : {}),
        ...(jurisdictionCounties.size > 0 ? { jurisdictionCounties } : {}),
      });
      if (mergedWinners.added.length > 0) {
        bump(counts, 'uncontested_winners_merged', mergedWinners.added.length);
      }
      if (mergedWinners.skipped.length > 0) {
        bump(counts, 'uncontested_winners_skipped', mergedWinners.skipped.length);
      }
      const extractFacts: readonly Fact[] = await rows(
        's06-extract',
        S06_EXTRACT_FILES.facts,
        FactSchema,
      );
      const stated = await rows('s09-local', S09_LOCAL_FILES.vacancies, VacancyRowSchema);
      const fullRosterOffices = resolveFullRosterOffices({
        today: ctx.today,
        offices,
        sourced,
        knownDatasets: knownMeta?.datasets ?? null,
        knownChecks: knownMeta?.checks ?? null,
      });
      const jurisdictionInfo = new Map<
        string,
        { readonly county: string | null; readonly place: string | null }
      >();
      if (officialPartyRows.length > 0) {
        const byKey = new Map(jurisdictions.map((j) => [j.source_key, j]));
        for (const j of jurisdictions) {
          if (j.kind === 'county') {
            jurisdictionInfo.set(j.source_key, { county: j.name, place: null });
          } else {
            const parent = j.parent_key === null ? undefined : byKey.get(j.parent_key);
            jurisdictionInfo.set(j.source_key, {
              county: parent?.kind === 'county' ? parent.name : null,
              place: j.name,
            });
          }
        }
      }

      const filingsMeta = await readStageMeta(ctx.bucket, FILINGS_STAGE, state);
      if (filingsMeta === null) absent.add(FILINGS_STAGE);
      const filings = await readStateFilings(ctx, state);
      const nationFailures = (await readStateFilings(ctx, NATION)).failures;
      const levels = await deps.officeLevels();

      // The Idaho primary elects the precinct officer outright. A missing
      // source stage cannot prove the absence of a replacement or vacancy.
      const idaho =
        state === 'ID' &&
        !['s04-expand', 's06-extract', 's07-results', 's09-local', 's09-people'].some((s) =>
          absent.has(s),
        )
          ? {
              elections,
              blocked: new Set([
                ...stated.map((row) => row.office_key),
                ...extractFacts
                  .filter(
                    (f) =>
                      f.table === 'offices' && f.field === 'vacant_seats_up_next' && f.value !== 0,
                  )
                  .map((f) => f.key),
              ]),
            }
          : undefined;

      const winnerHoldEntries = deps.winnerHolds === undefined ? [] : await deps.winnerHolds();
      const heldWinners = applyWinnerHolds({
        state,
        today: ctx.today,
        offices,
        results: mergedWinners.results,
        holds: winnerHoldEntries,
      });
      if (heldWinners.heldCount > 0) {
        bump(counts, 'winner_holds_applied', heldWinners.heldCount);
      }

      const verifiedChangeEntries =
        deps.verifiedHolderChanges === undefined ? [] : await deps.verifiedHolderChanges();
      const preparedChanges = prepareVerifiedHolderChanges({
        state,
        today: ctx.today,
        offices,
        officeRefs,
        sourced,
        changes: verifiedChangeEntries,
      });
      if (preparedChanges.vacancyCount > 0) {
        bump(counts, 'verified_vacancies_applied', preparedChanges.vacancyCount);
      }

      const baselinePeriod = priorYearEndPeriod(ctx.today);
      const baselineHolderNames = await readHolderBaseline(ctx, baselinePeriod, state);
      if (baselineHolderNames === null) {
        ctx.log.warn('derive.baseline_missing', { state, period: baselinePeriod });
      }

      // The holders of lists that stage 9b found to be of the new term, and the offices whose list is
      // older than the last vote.
      const listDays =
        (await loadStageRows(
          ctx,
          's09-local',
          state,
          S09_LOCAL_FILES.listDays,
          ListDayRowSchema,
        )) ?? [];
      const laterVotes =
        (await loadStageRows(
          ctx,
          's09-local',
          state,
          S09_LOCAL_FILES.laterVotes,
          LaterVoteRowSchema,
        )) ?? [];
      // The names stage 9b holds back: of officers whom others replaced, and of officers whose term
      // is only over, who are often the older winners themselves.
      const replacedOffices = new Set<string>();
      const endedNames = new Map<string, string[]>();
      for (const row of (await loadStageRows(
        ctx,
        's09-local',
        state,
        S09_LOCAL_FILES.listedHolders,
        ListedNameSchema,
      )) ?? []) {
        if (row.office_key === null) continue;
        if (row.reason === REPLACED || row.reason === OLDER_THAN_VOTE) {
          replacedOffices.add(row.office_key);
        } else if (row.reason === TERM_OVER) {
          const names = endedNames.get(row.office_key) ?? [];
          names.push(row.name);
          endedNames.set(row.office_key, names);
        }
      }

      // Step 1: derived holders.
      const holdersInput: HoldersInput = {
        ...(idaho ? { idaho } : {}),
        today: ctx.today,
        state,
        elections,
        offices,
        termStarts,
        results: heldWinners.results,
        resultsCheckedAt: resultsMeta?.finished_at ?? ctx.now.toISOString(),
        datasetOf: datasetOf(resultsMeta),
        holders: preparedChanges.sourced,
        people,
        ...(preparedChanges.vacantOffices.size > 0
          ? { vacantOffices: preparedChanges.vacantOffices }
          : {}),
        fullRosterOffices,
        ...(replacedOffices.size > 0 ? { replacedOffices } : {}),
        ...(endedNames.size > 0 ? { endedNames } : {}),
        officeGeo,
        ...(baselineHolderNames !== null && baselineHolderNames.size > 0
          ? { baselineHolderNames, baselinePeriod }
          : {}),
        ...(officialPartyRows.length > 0 ? { officialPartyRows, jurisdictionInfo } : {}),
        ...(listDays.length > 0
          ? {
              turnoverEvidence: new Map(
                listDays.map((row) => [row.holder_key, { printedDate: row.listed_on }]),
              ),
            }
          : {}),
      };
      const holders = deriveHoldersWithOpenSeats(holdersInput, laterVotes);
      const mergedChanges = mergeVerifiedHolderPlacements({
        today: ctx.today,
        placements: preparedChanges.activePlacements,
        sourced: preparedChanges.sourced,
        sourcedPeople: people,
        derivedPeople: holders.people,
        derivedAliases: holders.aliases,
        derivedHolders: holders.officeholders,
      });
      if (mergedChanges.appliedCount > 0) {
        bump(counts, 'verified_holder_changes_applied', mergedChanges.appliedCount);
      }

      // Exclude sourced holders vacated by winning a different incompatible office from
      // downstream not-running and term-limited evaluations.
      const vacatedSourcedKeys = new Set(holders.untilFacts.map((fact) => fact.key));
      const activeSourced =
        vacatedSourcedKeys.size === 0
          ? preparedChanges.sourced
          : preparedChanges.sourced.filter((holder) => !vacatedSourcedKeys.has(holder.source_key));

      // Step 2: not running, over every current holder.
      const allPeople = new Map(people);
      for (const person of mergedChanges.people) allPeople.set(person.source_key, person);
      const unflagged = new Map(
        filings.facts
          .filter((fact) => fact.table === 'officeholders' && fact.field === 'not_running')
          .map(({ key, evidence }) => [
            key,
            { url: evidence.source_url, checkedAt: evidence.checked_at },
          ]),
      );
      const running = notRunning({
        today: ctx.today,
        offices,
        levelOf: (office) => coverageLevel(levels.get(office.office_type_id)),
        elections,
        tracks,
        holders: [...activeSourced, ...mergedChanges.officeholders],
        people: allPeople,
        sources: filingSources(state, filings, nationFailures, deps.filingAdapters),
        unflagged,
      });

      // Step 3: term-limited, from the histories the holders' keys name.
      const clients = activeSourced
        .map((holder) => legistarClientOf(holder.person_key))
        .filter((client): client is string => client !== null);
      const vacancyClients = stated
        .map((row) => vacancyClient(row))
        .filter((client): client is string => client !== null);
      const histories = await loadHistories(ctx, state, [...clients, ...vacancyClients]);
      for (const name of histories.absent) absent.add(name);
      const choiceDays = new Map<string, Set<string>>();
      for (const held of [...elections, ...results]) {
        if (held.kind !== 'general') continue;
        const days = choiceDays.get(held.office_key) ?? new Set();
        choiceDays.set(held.office_key, days.add(held.election_date));
      }
      const winsOf = winsByName(
        mergedWinners.results,
        offices.filter((office) => coverageLevel(levels.get(office.office_type_id)) !== 'local'),
      );
      const lostBy = wonByAnother(
        seatVotesOf(await loadSeatVotes(ctx, state), mergedWinners.results, offices),
      );
      const limited = termLimited(
        {
          today: ctx.today,
          offices,
          choiceDays: (office) => [...(choiceDays.get(office.slug) ?? [])],
          termStarts,
          holders: activeSourced,
          state,
          history: (holder, asked) =>
            termHistory(
              { personKey: holder.person_key, today: ctx.today, ...asked },
              histories.sources,
            ),
          wins: (holder) => winsOf(people.get(holder.person_key)),
          wonByAnother: (holder) => lostBy(people.get(holder.person_key)),
        },
        ctx.now,
      );

      // Step 4: stated vacancies.
      const vacant = vacancies({
        offices,
        legistar: stated.map((row) => ({
          row,
          quote: vacancyQuote(row, histories.sources.legistar, ctx.today),
        })),
        stage6: extractFacts,
      });

      for (const step of [holders.counts, running.counts, limited.counts, vacant.counts]) {
        for (const [name, value] of Object.entries(step)) bump(counts, name, value);
      }
      for (const name of [...absent].sort()) counts[`input_absent:${name}`] = 1;
      const facts = sortFacts([
        ...holders.partyFacts,
        ...holders.termEndFacts,
        ...holders.untilFacts,
        ...running.facts,
        ...limited.facts,
        ...vacant.facts,
      ]).map((fact) => DerivedFactSchema.parse(fact));

      if (!opts.dryRun) {
        await writeConflicts(ctx, DERIVE_STAGE, state, holders.conflicts);
      }
      const extra = Object.keys(counts)
        .filter((name) => !(DERIVE_COUNTS as readonly string[]).includes(name))
        .sort();
      const detail = [...DERIVE_COUNTS, ...extra]
        .map((name) => `${name}=${String(counts[name] ?? 0)}`)
        .join(' ')
        .slice(0, 2000);
      ctx.log.info('derive.state', { state, ...counts });
      const files = [
        await opts.out.writeRows(S10_DERIVE_FILES.people, mergedChanges.people),
        await opts.out.writeRows(S10_DERIVE_FILES.personAliases, mergedChanges.aliases),
        await opts.out.writeRows(S10_DERIVE_FILES.officeholders, mergedChanges.officeholders),
        await opts.out.writeRows(S10_DERIVE_FILES.elects, holders.elects),
        await opts.out.writeRows(S10_DERIVE_FILES.facts, facts),
        await opts.out.writeRows(
          S10_DERIVE_FILES.supersededSourced,
          preparedChanges.supersededSourcedKeys.map((holder_key) => ({ holder_key })),
        ),
        await opts.out.writeRows(
          S10_DERIVE_FILES.promotedReview,
          holders.promotedReview.map((item) =>
            PromotedReviewRowSchema.parse({
              old_office_key: item.oldOfficeKey,
              old_office_type_id: item.oldOfficeTypeId,
              new_office_key: item.newOfficeKey,
              new_office_type_id: item.newOfficeTypeId,
              old_holder_key: item.oldHolderKey,
              old_person_key: item.oldPersonKey,
              new_person_key: item.newPersonKey,
              person_name: item.personName,
              effective_date: item.effectiveDate,
              reason: item.reason,
              source_url: item.sourceUrl,
              checked_at: item.checkedAt,
            }),
          ),
        ),
      ];
      return {
        files,
        checks: [{ name: DERIVE_CHECK, passed: true, detail }],
        datasets: {},
      };
    },
  };
}

/** Stage 10a with the registered filings adapters, office types, winner holds, and uncontested winners supplier. */
export const s10Derive: StageModule = makeS10Derive({
  filingAdapters: FILING_ADAPTERS,
  officeLevels: loadOfficeLevels,
  uncontestedWinners: loadUncontestedWinnersForState,
  winnerHolds: loadWinnerHolds,
  verifiedHolderChanges: loadVerifiedHolderChanges,
});
