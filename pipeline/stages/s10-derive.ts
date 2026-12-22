// Stage 10a (PIPE-derived, D-945: with every bundle): facts derived from sourced rows by stated
// rules (D-942 O-A): holders from certified results, "not running" from complete candidate lists,
// "term-limited" from role histories, and stated vacancies. It reads stage outputs and the files
// earlier stages stored; it makes no request and never reads the app database.
import { join } from 'node:path';
import {
  BElectionSchema,
  BFilingTrackSchema,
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
import { readStateFilings } from '../bundle/filings-inputs.ts';
import type { StateFilings } from '../bundle/filings-inputs.ts';
import { S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import { FILING_ADAPTERS } from '../filings/adapters/index.ts';
import { FILINGS_STAGE } from '../filings/state-files.ts';
import { writeConflicts } from '../lib/conflicts.ts';
import { FactSchema, factKey } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { dataDir } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { StageId, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { deriveHolders } from './derive/holders.ts';
import { legistarClientOf, loadHistories, termHistory } from './derive/histories.ts';
import { notRunning } from './derive/not-running.ts';
import type { CoverageLevel, FilingSourceView } from './derive/not-running.ts';
import {
  DERIVE_CHECK,
  DERIVE_COUNTS,
  DERIVE_STAGE,
  DerivedFactSchema,
  S10_DERIVE_FILES,
  byteOrder,
  bump,
  emptyCounts,
} from './derive/output.ts';
import type { Counts, DerivedFact } from './derive/output.ts';
import { termLimited } from './derive/term-limited.ts';
import { vacancies, vacancyClient, vacancyQuote } from './derive/vacancies.ts';
import { VacancyRowSchema } from './local/holders.ts';
import { S09_LOCAL_FILES } from './s09-local.ts';
import { stateElections } from './shared/elections-io.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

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
      const extractFacts: readonly Fact[] = await rows(
        's06-extract',
        S06_EXTRACT_FILES.facts,
        FactSchema,
      );
      const stated = await rows('s09-local', S09_LOCAL_FILES.vacancies, VacancyRowSchema);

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

      // Step 1: derived holders.
      const holders = deriveHolders({
        ...(idaho ? { idaho } : {}),
        today: ctx.today,
        offices,
        results,
        resultsCheckedAt: resultsMeta?.finished_at ?? ctx.now.toISOString(),
        datasetOf: datasetOf(resultsMeta),
        holders: sourced,
        people,
      });

      // Step 2: not running, over every current holder.
      const allPeople = new Map(people);
      for (const person of holders.people) allPeople.set(person.source_key, person);
      const stage8 = new Set(
        filings.facts
          .filter((fact) => fact.table === 'officeholders' && fact.field === 'not_running')
          .map((fact) => fact.key),
      );
      const running = notRunning({
        today: ctx.today,
        offices,
        levelOf: (office) => coverageLevel(levels.get(office.office_type_id)),
        elections,
        tracks,
        holders: [...sourced, ...holders.officeholders],
        people: allPeople,
        sources: filingSources(state, filings, nationFailures, deps.filingAdapters),
        stage8,
      });

      // Step 3: term-limited, from the histories the holders' keys name.
      const clients = sourced
        .map((holder) => legistarClientOf(holder.person_key))
        .filter((client): client is string => client !== null);
      const vacancyClients = stated
        .map((row) => vacancyClient(row))
        .filter((client): client is string => client !== null);
      const histories = await loadHistories(ctx, state, [...clients, ...vacancyClients]);
      for (const name of histories.absent) absent.add(name);
      const limited = termLimited(
        {
          today: ctx.today,
          offices,
          holders: sourced,
          history: (holder, termYears) =>
            termHistory(
              { personKey: holder.person_key, termYears, today: ctx.today },
              histories.sources,
            ),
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
      const facts = sortFacts([...running.facts, ...limited.facts, ...vacant.facts]).map((fact) =>
        DerivedFactSchema.parse(fact),
      );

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
        await opts.out.writeRows(S10_DERIVE_FILES.people, holders.people),
        await opts.out.writeRows(S10_DERIVE_FILES.personAliases, holders.aliases),
        await opts.out.writeRows(S10_DERIVE_FILES.officeholders, holders.officeholders),
        await opts.out.writeRows(S10_DERIVE_FILES.facts, facts),
      ];
      return {
        files,
        checks: [{ name: DERIVE_CHECK, passed: true, detail }],
        datasets: {},
      };
    },
  };
}

/** Stage 10a with the registered filings adapters and the repository's office types. */
export const s10Derive: StageModule = makeS10Derive({
  filingAdapters: FILING_ADAPTERS,
  officeLevels: loadOfficeLevels,
});
