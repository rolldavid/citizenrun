// PIPE-records-committees: `records-committees --scope <US|ST[,ST...]|all>`, stage
// `s13-records-committees`. Scope US reads congress-legislators' two committee files with the House
// Clerk's and the Senate's cross-checks; a state scope reads the state's committee files of the
// openstates/people tarball; `all` runs US, then every state the tarball has a committee folder
// for. Each scope writes its committee and seat rows, its conflict and unlinked queues and its
// counts, `_meta.json` last; a scope whose source cannot be read keeps its last good output
// (blocking check `committees_source`). People come from the newest published full bundle; no
// database is read (rule 11). Logs carry counts and scope codes only.
import { parseBodyKey } from '@citizenrun/shared/record';
import { z } from 'zod';
import type { RecordsBodyEntry, RecordsAliasesFile } from '../lib/data-files-records.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { notePolls } from '../lib/freshness.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  CLERK_MEMBERS_URL,
  COMMITTEES_URL,
  CongressCommitteesFormatError,
  MEMBERSHIP_URL,
  loadCongressCommittees,
} from '../sources/congress-committees.ts';
import type { CongressCommitteesLoad, SourceId } from '../sources/congress-committees.ts';
import {
  DatasetRecordMissingError,
  DatasetUnavailableError,
  datasetEntry,
} from '../sources/dataset.ts';
import type { DatasetUse } from '../sources/dataset.ts';
import {
  OPENSTATES_PEOPLE_DATASET,
  OPENSTATES_PEOPLE_TARBALL,
  TarFormatError,
  loadExecutives,
} from '../sources/openstates-executive.ts';
import {
  CONGRESS_FOLDER,
  loadStateCommittees,
  repositoryCommitUrl,
} from '../sources/openstates-committees.ts';
import type { StateCommittee } from '../sources/openstates-committees.ts';
import { COMMITTEE_CONFLICT_KINDS, buildCongressCommittees } from './committees-congress.ts';
import type { ConflictEntry } from './committees-congress.ts';
import {
  OPENSTATES_CHAMBER_OF_BODY,
  STATE_COMMITTEE_SOURCE_ID,
  buildStateCommittees,
  chamberMembersKey,
} from './committees-states.ts';
import type { UnlinkedEntry } from './committees-states.ts';
import { readPeopleFacts } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';

export const COMMITTEES_STAGE = 's13-records-committees' as const;
export const COMMITTEES_FILE = 'committees';
export const SEATS_FILE = 'seats';
export const CONFLICTS_FILE = 'conflicts.json';
export const UNLINKED_FILE = 'unlinked.json';
export const COMMITTEES_REPORT_FILE = 'report-committees.json';

/** The check whose failure keeps the scope's last good output. */
export const COMMITTEES_SOURCE_CHECK = 'committees_source';
/** A committee or seat row the bundle's checks would refuse: the scope keeps its last output. */
export const COMMITTEES_ROWS_CHECK = 'committees_rows';

/** The data/sources.yaml URL of each Congress committee source (`url`). */
export const CONGRESS_SOURCE_URLS: Readonly<Record<SourceId, string>> = Object.freeze({
  'congress-committees': COMMITTEES_URL,
  'congress-committee-membership': MEMBERSHIP_URL,
  'house-clerk-members': CLERK_MEMBERS_URL,
  'senate-committee-membership':
    'https://www.senate.gov/general/committee_membership/committee_memberships_<code>.xml',
});

/** The state committee files of one run, with the dataset entry of the tarball they came from. */
export type StateCommitteesRead = {
  readonly commit: string;
  readonly committees: readonly StateCommittee[];
  readonly refused: number;
  /** The tarball's dataset entry for `_meta.json`; null when the run cache has no record of it. */
  readonly dataset: DatasetUse | null;
};

/** What the stage reads, each replaceable in a test; `defaultCommitteesDeps` gives the real ones. */
export type CommitteesDeps = {
  readonly loadCongress: (ctx: RunContext) => Promise<CongressCommitteesLoad>;
  /** Every state committee file of the tarball (all folders but Congress's), read once per run. */
  readonly loadStates: (ctx: RunContext) => Promise<StateCommitteesRead>;
  readonly people: (ctx: RunContext) => Promise<PeopleFacts>;
  /** The record bodies (data/records/bodies.yaml), for each state chamber's current members. */
  readonly bodies: () => readonly RecordsBodyEntry[];
  /** The reviewed alias files (DATA-records-aliases) by upper-case state code. */
  readonly aliases: () => ReadonlyMap<string, RecordsAliasesFile>;
  /** A dataset's entry for `_meta.json`, or null when the run did not record it. */
  readonly datasetUse: (ctx: RunContext, dataset: string, edition: string) => DatasetUse | null;
};

// ---- The output files' schemas -----------------------------------------------------------------

const Count = z.int().min(0);
const ScopeCode = z.string().regex(/^(US|[A-Z]{2})$/);
const CommitteeKey = z.string().min(1).max(200);
const PersonKey = z.string().min(1).max(600);

const ConflictEntrySchema = z.strictObject({
  committee_key: CommitteeKey,
  person_key: PersonKey,
  kind: z.enum(COMMITTEE_CONFLICT_KINDS),
  field: z.enum(['seat', 'role']),
  source: z.enum(['house-clerk-members', 'senate-committee-membership']),
  congress_legislators: z.string().max(200).nullable(),
  other: z.string().max(200).nullable(),
});

export const CommitteeConflictsSchema = z.strictObject({
  scope: ScopeCode,
  entries: z.array(ConflictEntrySchema),
});
export type CommitteeConflicts = z.infer<typeof CommitteeConflictsSchema>;

const UnlinkedEntrySchema = z.strictObject({
  state: ScopeCode,
  committee_key: CommitteeKey,
  name: z.string().min(1).max(200),
});

export const CommitteeUnlinkedSchema = z.strictObject({
  scope: ScopeCode,
  entries: z.array(UnlinkedEntrySchema),
});
export type CommitteeUnlinked = z.infer<typeof CommitteeUnlinkedSchema>;

/** `report-committees.json`: counts only (A4). */
export const CommitteesReportSchema = z.strictObject({
  scope: ScopeCode,
  committees: Count,
  subcommittees: Count,
  seats: Count,
  /** Seats linked by the source's own person id (bioguide or Open States id). */
  linked: Count,
  /** Seats linked by a reviewed alias. */
  alias_linked: Count,
  /** Member names left without a seat: no person id and no usable alias. */
  unlinked: Count,
  /** Members whose person is not in the full bundle. */
  people_missing: Count,
  /** Seats two sources list with no disagreement. */
  agreed: Count,
  conflicts: Count,
  conflicts_by_kind: z.record(z.string(), Count),
  /** Hosts that refused the fetcher this run (OI-local-fetches). */
  refused_hosts: z.array(z.string().max(100)),
  /** Source files the reader refused. */
  files_refused: Count,
  /** The readers' further counts by name. */
  detail: z.record(z.string(), Count),
});
export type CommitteesReport = z.infer<typeof CommitteesReportSchema>;

// ---- Row checks --------------------------------------------------------------------------------

const COMMITTEE_KEY =
  /^(congress-committee:[A-Z]{4}([0-9]{2})?|openstates:ocd-organization\/[0-9a-f-]{36})$/;

type CommitteeRow = {
  readonly source_key: string;
  readonly scope: string;
  readonly parent_key: string | null;
  readonly classification: 'committee' | 'subcommittee';
  readonly name: string;
  readonly url: string | null;
  readonly source_url: string;
};

/**
 * The checks of T-record_committees a row of this stage could break, or null when it keeps
 * them: the key's form, the scope, a parent exactly for a subcommittee, the name's length, and
 * https links.
 */
export function committeeRowProblem(row: CommitteeRow): string | null {
  if (!COMMITTEE_KEY.test(row.source_key)) return 'record_committees_source_key_check';
  if (!/^(US|[A-Z]{2})$/.test(row.scope)) return 'record_committees_scope_check';
  if ((row.classification === 'subcommittee') !== (row.parent_key !== null)) {
    return 'record_committees_parent_check';
  }
  if (row.name.length < 1 || row.name.length > 300) return 'name';
  if (row.url !== null && !row.url.startsWith('https://')) return 'record_committees_url_check';
  if (!row.source_url.startsWith('https://')) return 'record_committees_source_url_check';
  return null;
}

// ---- The scopes --------------------------------------------------------------------------------

type ScopeBuild = {
  committees: readonly CommitteeRow[];
  seats: readonly { readonly source_key: string }[];
  conflicts: readonly ConflictEntry[];
  unlinked: readonly UnlinkedEntry[];
  report: CommitteesReport;
  datasets: StageResult['datasets'];
  /** The source ids this scope read, polled after its output commits (D-945). */
  polled: readonly string[];
};

function sourceFailure(error: unknown): string | null {
  if (
    error instanceof DatasetUnavailableError ||
    error instanceof CongressCommitteesFormatError ||
    error instanceof TarFormatError
  ) {
    return error.name;
  }
  return null;
}

function buildUs(
  ctx: RunContext,
  deps: CommitteesDeps,
  load: CongressCommitteesLoad,
  people: PeopleFacts,
): ScopeBuild {
  const built = buildCongressCommittees({
    committees: load.committees,
    seats: load.seats,
    clerk: load.clerk,
    senate: load.senate,
    people: people.known,
    now: ctx.now.toISOString(),
    sourceUrls: CONGRESS_SOURCE_URLS,
  });
  if (built.houseSeatsHeld !== null) {
    ctx.log.warn('committees.house_seats_held', {
      scope: 'US',
      reason: built.houseSeatsHeld.reason,
      expectedCongress: built.houseSeatsHeld.expectedCongress,
      fileCongress: built.houseSeatsHeld.fileCongress,
      houseSeats: 0,
      heldSeats: built.houseSeatsHeld.heldSeats,
    });
  }
  const datasets: Record<string, DatasetUse> = {};
  for (const [id, edition] of Object.entries(load.editions)) {
    const use = deps.datasetUse(ctx, id, edition);
    if (use !== null) datasets[id] = use;
  }
  const r = built.report;
  const conflicts = Object.values(r.conflicts).reduce((sum, n) => sum + n, 0);
  const refused = [
    ...('refused' in load.clerk ? [load.clerk.refused] : []),
    ...('refused' in load.senate ? [load.senate.refused] : []),
  ];
  return {
    committees: built.committees,
    seats: built.seats,
    conflicts: built.conflicts,
    unlinked: [],
    report: {
      scope: 'US',
      committees: r.committees,
      subcommittees: r.subcommittees,
      seats: r.seats,
      linked: r.seats,
      alias_linked: 0,
      unlinked: 0,
      people_missing: r.people_missing,
      agreed: r.agreed,
      conflicts,
      conflicts_by_kind: { ...r.conflicts },
      refused_hosts: refused,
      files_refused: 0,
      detail: {
        committee_missing: r.committee_missing,
        duplicate_seats: r.duplicate_seats,
        clerk_unknown_codes: r.clerk.unknown_codes,
        senate_lists: r.senate.lists,
        senate_missing_files: r.senate.missing_files,
        senate_unmatched: r.senate.unmatched,
      },
    },
    datasets,
    polled: Object.keys(load.editions).sort(),
  };
}

/** Current members' person keys of each of the state's chambers, in Open States' chamber terms. */
export function stateChamberMembers(
  state: string,
  bodies: readonly RecordsBodyEntry[],
  people: PeopleFacts,
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const body of bodies) {
    if (body.tier !== 'state' || body.scope !== state) continue;
    const parsed = parseBodyKey(body.key);
    const chamber = parsed === null ? undefined : OPENSTATES_CHAMBER_OF_BODY[parsed.chamber];
    if (chamber === undefined) continue;
    const key = chamberMembersKey(state, chamber);
    const set = out.get(key) ?? new Set<string>();
    for (const person of people
      .currentOffices({
        officeTypeIds: body.office_type_ids,
        state: body.state,
      })
      .keys()) {
      set.add(person);
    }
    out.set(key, set);
  }
  return out;
}

function buildState(
  ctx: RunContext,
  deps: CommitteesDeps,
  state: string,
  read: StateCommitteesRead,
  people: PeopleFacts,
): ScopeBuild {
  const built = buildStateCommittees({
    committees: read.committees.filter((c) => c.state === state),
    people: people.known,
    aliases: deps.aliases(),
    currentChamberMembers: stateChamberMembers(state, deps.bodies(), people),
    tarballUrl: OPENSTATES_PEOPLE_TARBALL,
    commitUrl: repositoryCommitUrl(read.commit),
    now: ctx.now.toISOString(),
  });
  const counts = built.report.by_state[state];
  const r = counts ?? built.report;
  return {
    committees: built.committees,
    seats: built.seats,
    conflicts: [],
    unlinked: built.unlinked,
    report: {
      scope: state,
      committees: r.committees,
      subcommittees: r.subcommittees,
      seats: r.seats,
      linked: r.linked,
      alias_linked: r.alias_linked,
      unlinked: r.unlinked,
      people_missing: r.people_missing,
      agreed: 0,
      conflicts: 0,
      conflicts_by_kind: {},
      refused_hosts: [],
      files_refused: read.refused,
      detail: {
        alias_outside_chamber: r.alias_outside_chamber,
        parent_missing: r.parent_missing,
        duplicate_members: r.duplicate_members,
        rows_refused: r.rows_refused,
      },
    },
    datasets: read.dataset === null ? {} : { [OPENSTATES_PEOPLE_DATASET]: read.dataset },
    polled: [STATE_COMMITTEE_SOURCE_ID],
  };
}

function failed(name: string, detail: string): StageResult {
  return {
    files: [],
    checks: [{ name, passed: false, detail: detail.slice(0, 2000) }],
    datasets: {},
  };
}

/** The states with at least one committee file, in code order; the Congress folder is never one. */
export function committeeStates(read: Pick<StateCommitteesRead, 'committees'>): string[] {
  return [...new Set(read.committees.map((c) => c.state))]
    .filter((state) => state !== CONGRESS_FOLDER.toUpperCase() && /^[A-Z]{2}$/.test(state))
    .sort();
}

/** The source ids each scope of a run polled, kept until its output commits (afterCommit). */
const pendingPolls = new WeakMap<RunContext, Map<string, readonly string[]>>();

/** The stage over `deps`; `defaultCommitteesDeps` gives the real readers. */
export function createRecordsCommitteesStage(deps: CommitteesDeps): StageModule {
  const states = new WeakMap<RunContext, Promise<StateCommitteesRead>>();
  const statesOf = (ctx: RunContext): Promise<StateCommitteesRead> => {
    let pending = states.get(ctx);
    if (pending === undefined) {
      pending = deps.loadStates(ctx);
      states.set(ctx, pending);
      pending.catch(() => states.delete(ctx));
    }
    return pending;
  };
  return {
    id: COMMITTEES_STAGE,
    milestone: 15,
    blockingChecks: [COMMITTEES_SOURCE_CHECK, COMMITTEES_ROWS_CHECK],
    async states(ctx) {
      return ['US', ...committeeStates(await statesOf(ctx))];
    },
    async run(ctx: RunContext, scope: string, opts: StageOptions): Promise<StageResult> {
      const people = await deps.people(ctx);
      let built: ScopeBuild;
      try {
        built =
          scope === 'US'
            ? buildUs(ctx, deps, await deps.loadCongress(ctx), people)
            : buildState(ctx, deps, scope, await statesOf(ctx), people);
      } catch (error) {
        const reason = sourceFailure(error);
        if (reason === null) throw error;
        ctx.log.warn('committees.source_failed', { scope, reason });
        return failed(COMMITTEES_SOURCE_CHECK, `source not read: ${reason}`);
      }
      const problems = built.committees.flatMap((row) => {
        const problem = committeeRowProblem(row);
        return problem === null ? [] : [`${row.source_key} ${problem}`];
      });
      if (problems.length > 0) {
        return failed(
          COMMITTEES_ROWS_CHECK,
          `failed ${String(problems.length)}: ${problems.slice(0, 20).join(', ')}`,
        );
      }
      const files = [
        await opts.out.writeRows(COMMITTEES_FILE, built.committees),
        await opts.out.writeRows(SEATS_FILE, built.seats),
      ];
      if (opts.out.writeJson !== undefined) {
        files.push(
          await opts.out.writeJson(
            CONFLICTS_FILE,
            { scope, entries: [...built.conflicts] },
            CommitteeConflictsSchema,
          ),
          await opts.out.writeJson(
            UNLINKED_FILE,
            { scope, entries: [...built.unlinked] },
            CommitteeUnlinkedSchema,
          ),
          await opts.out.writeJson(COMMITTEES_REPORT_FILE, built.report, CommitteesReportSchema),
        );
      }
      const keep = pendingPolls.get(ctx) ?? new Map<string, readonly string[]>();
      keep.set(scope, built.polled);
      pendingPolls.set(ctx, keep);
      ctx.log.info('committees.scope', {
        scope,
        committees: built.report.committees,
        subcommittees: built.report.subcommittees,
        seats: built.report.seats,
        agreed: built.report.agreed,
        conflicts: built.report.conflicts,
        unlinked: built.report.unlinked,
        peopleMissing: built.report.people_missing,
        refusedHosts: built.report.refused_hosts,
      });
      return {
        files,
        checks: [
          {
            name: COMMITTEES_SOURCE_CHECK,
            passed: true,
            detail:
              built.report.refused_hosts.length === 0
                ? 'every source answered'
                : `refused: ${built.report.refused_hosts.join(', ')}`,
          },
        ],
        datasets: built.datasets,
      };
    },
    async afterCommit(ctx: RunContext, scope: string): Promise<void> {
      await notePolls(ctx, pendingPolls.get(ctx)?.get(scope) ?? []);
    },
  };
}

// ---- The real dependencies ---------------------------------------------------------------------

function tolerantDatasetUse(ctx: RunContext, dataset: string, edition: string): DatasetUse | null {
  try {
    return datasetEntry(ctx, dataset, edition);
  } catch (error) {
    if (error instanceof DatasetRecordMissingError) return null;
    throw error;
  }
}

/** Every state folder's committee files of the people tarball, with the tarball's dataset entry. */
async function readAllStates(ctx: RunContext): Promise<StateCommitteesRead> {
  const executives = await loadExecutives(ctx);
  const read = await loadStateCommittees(
    ctx,
    PIPELINE_STATES.map((state) => state.code),
  );
  return {
    ...read,
    dataset: tolerantDatasetUse(ctx, OPENSTATES_PEOPLE_DATASET, executives.edition),
  };
}

/** The real readers: the fetcher's Congress files and tarball, the full bundle and data/. */
export function defaultCommitteesDeps(): CommitteesDeps {
  let files: ReturnType<typeof loadRecordsFiles> | null = null;
  const recordsFiles = (): ReturnType<typeof loadRecordsFiles> => {
    files ??= loadRecordsFiles(repoRoot());
    return files;
  };
  const people = new WeakMap<RunContext, Promise<PeopleFacts>>();
  return {
    loadCongress: loadCongressCommittees,
    loadStates: readAllStates,
    people(ctx) {
      let pending = people.get(ctx);
      if (pending === undefined) {
        pending = readPeopleFacts(ctx);
        people.set(ctx, pending);
      }
      return pending;
    },
    bodies: () => recordsFiles().bodies ?? [],
    aliases: () => recordsFiles().aliases,
    datasetUse: tolerantDatasetUse,
  };
}

/** The stage with the real readers. */
export function committeesStage(): StageModule {
  return createRecordsCommitteesStage(defaultCommitteesDeps());
}
