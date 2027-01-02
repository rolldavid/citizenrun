// Stage `s13-records-local` (PIPE-records-legistar steps 2 to 5 and 7): every listed local client of
// the states asked, inside one request budget per run and one process for every state (the daily
// run, D-945: each client's head pass by change, then the month's discovery pass, then the
// backfills and texts with what is left); a cumulative
// snapshot of what each source published in the body's window; and per state the body's roll
// calls, linked member votes (through the state's alias table only), service rows, measures,
// versions with their tag documents, the selection, a person-match queue and a status row per body.
// A failing client turns its body `failed` with no derived rows (PC12B-52), never stale rows; the
// client state is written last. Logs carry counts, body keys and client slugs only.
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { storeText } from '../crawlers/text-store.ts';
import { appendAll } from '../lib/arrays.ts';
import { RECORDS_PREFIXES, bucketKeys, versionMapPrefix } from '../lib/bucket.ts';
import { aliasNameKey, loadRecordsFiles } from '../lib/data-files-records.ts';
import type {
  LoadedRecordsFiles,
  RecordsBodyEntry,
  RecordsFiles,
} from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { CHICAGO_ELMS_HOST } from '../sources/chicago-elms.ts';
import { MONTGOMERY_MD_HOST } from '../sources/montgomery-md-votes.ts';
import { CIVICCLERK_TENANTS, civicclerkHost } from '../sources/civicclerk.ts';
import { LEGISTAR_HOST } from '../sources/legistar.ts';
import { localOption } from '../sources/legistar-model.ts';
import { SOCRATA_SETS } from '../sources/socrata-votes.ts';
import { readRecordsRows, writeIngestReport, writeRecordsRows, writeRecordsState } from './io.ts';
import type { TagJob } from './label-queue.ts';
import { LOCAL_REFRESH_MAX_DAYS, LOCAL_RUN_REQUEST_BUDGET } from './local-constants.ts';
import { LOCAL_DISCOVERY_DAILY_MAX, continueMonthlyDiscovery } from './local-discover.ts';
import type { MonthlyDiscoveryResult } from './local-discover.ts';
import {
  EMPTY_SNAPSHOT,
  fetchSelectedTexts,
  runClientBackfill,
  runClientHead,
  withRequestBudget,
} from './local-client.ts';
import type {
  ClientInput,
  ClientRun,
  ClientSnapshot,
  ClientState,
  HostBudget,
  LegistarClientEntry,
} from './local-client.ts';
import { linkLocalVotes, proposeLocalMatches } from './local-people.ts';
import type { MemberVoteRow } from './local-people.ts';
import { buildLocalBodyRows } from './local-rows.ts';
import { readClientsState, writeClientsState } from './local-state.ts';
import type { LegistarClientsState } from './local-state.ts';
import { collectDirectLocalStateBodies, writeDirectVoteCursorState } from './direct-local-votes.ts';
import type { DirectLocalCollectOptions, DirectVoteCursorState } from './direct-local-votes.ts';
import { readPeopleFacts } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';
import {
  ODW_SORT_BASE,
  OdwBodyMetaSchema,
  defaultOdwClientSlug,
  isOdwBodyKey,
  readOdwBodies,
  readOpenDataWorksVotes,
  writeOdwBodies,
} from './open-data-works-votes.ts';
import type {
  OdwBodyLinkContext,
  OdwBodyMeta,
  OdwVotesPackState,
} from './open-data-works-votes.ts';
import { reviewedPriorOffice } from './prior-office.ts';
import {
  LocalBodyStatusRowSchema,
  LocalSourceItemRowSchema,
  LocalSourceMatterRowSchema,
  LocalSourceVoteRowSchema,
  PersonMatchProposalRowSchema,
  RECORDS_INGEST_FILES,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
  localItemIdOf,
  localMatterIdOf,
  localRollCallKey,
} from './rows.ts';
import type {
  LocalBodyStatusRow,
  LocalSourceItemRow,
  LocalSourceMatterRow,
  LocalSourceVoteRow,
  PersonMatchProposalRow,
  RecordsIngestReport,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
} from './rows.ts';
import type { RollCallRow, SelectionRow, VersionMapRow, VersionRow } from './types.ts';

export const LOCAL_STAGE = 's13-records-local';

/** One state's local output, as the stage wrote it (the snapshot files are read apart). */
export type LocalOutput = {
  readonly state: string;
  readonly finishedAt: string;
  readonly rollCalls: readonly RollCallRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly service: readonly RecordsMemberServiceRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly selection: readonly SelectionRow[];
  readonly bodyStatus: readonly LocalBodyStatusRow[];
  readonly personMatches: readonly PersonMatchProposalRow[];
};

/** A named state with no local body in `bodies.yaml` (`records.unknown_scope`, exit 2). */
export class LocalScopeError extends Error {
  override readonly name = 'LocalScopeError';
  readonly code = 'records.unknown_scope';

  constructor() {
    super('records.unknown_scope');
  }
}

export type LocalRunOptions = {
  readonly states: readonly string[] | 'all';
  /**
   * `--with-discovery` (PIPE-records-legistar step 7, D-945): after the head passes, the month's
   * Legistar discovery pass continues with at most `LOCAL_DISCOVERY_DAILY_MAX` of the run's requests.
   */
  readonly withDiscovery?: boolean;
  /** Tests only: the run's request budget per host; the command line never sets it. */
  readonly requestBudget?: number;
  /** Tests only: the discovery pass's most requests in the run; the command line never sets it. */
  readonly discoveryBudget?: number;
  /** Tests only: the records files; the repository's by default. */
  readonly files?: LoadedRecordsFiles;
  /**
   * Whether to collect Open Data Works local governing-body votes alongside direct clients.
   * Defaults to `true` for live runs (`opts.files === undefined`) and `false` for fixture runs
   * unless explicitly enabled.
   */
  readonly includeOdw?: boolean;
  /**
   * Whether to collect direct local roll-call feeds (Boston, Chicago, California counties/cities)
   * alongside Legistar/ODW bodies. Defaults to `true` for live runs (`opts.files === undefined`)
   * and `false` for fixture runs unless explicitly enabled.
   */
  readonly includeDirectLocal?: boolean;
  /** Optional reader overrides for direct local roll-call collectors (tests). */
  readonly directLocalOptions?: DirectLocalCollectOptions;
};

const OdwVotesStateSchema = z.strictObject({
  meetingsContentSha256: z.string().nullable(),
  directoryContentSha256: z.string().nullable(),
  lastBuildDate: z.string().nullable(),
});

function odwVotesStateKey(): string {
  return `${RECORDS_PREFIXES.state}odw-votes-state.json`;
}

async function readOdwVotesState(ctx: RunContext): Promise<OdwVotesPackState | null> {
  return ctx.bucket.getJson(odwVotesStateKey(), OdwVotesStateSchema);
}

async function writeOdwVotesState(ctx: RunContext, state: OdwVotesPackState): Promise<void> {
  await ctx.bucket.putJson(odwVotesStateKey(), state, OdwVotesStateSchema);
}

/** Elected local governing-body office types eligible for Open Data Works local vote linking. */
const ODW_GOVERNING_OFFICE_TYPES: readonly string[] = [
  'city-council',
  'mayor',
  'county-commission',
  'township-board',
];
const ODW_GOVERNING_OFFICE_SET = new Set<string>(ODW_GOVERNING_OFFICE_TYPES);

function odwDefaultBodyName(
  jurisdictionName: string | null,
  jurisdictionKind: string | null,
  fallbackSlug: string,
): string {
  const base = (jurisdictionName ?? '').trim();
  if (base === '') return fallbackSlug;
  const kind = (jurisdictionKind ?? '').toLowerCase();
  if (kind === 'county') return `${base} County Board`;
  if (kind === 'township') return `${base} Township Board`;
  return `${base} Council`;
}

/**
 * Carries forward previously committed dynamic Open Data Works bodies for `states` when the ODW
 * pack is unchanged or temporarily unreachable so existing local votes are never dropped.
 */
async function carryPreviousOdwBodies(
  ctx: RunContext,
  states: readonly string[],
  previousByState: ReadonlyMap<string, Previous>,
  directOkBodyKeys: ReadonlySet<string>,
): Promise<{
  readonly byState: ReadonlyMap<string, BodyResult[]>;
  readonly odwBodiesByState: ReadonlyMap<string, readonly OdwBodyMeta[]>;
}> {
  const byState = new Map<string, BodyResult[]>();
  const odwBodiesByState = new Map<string, readonly OdwBodyMeta[]>();
  for (const state of states) {
    const prev = previousByState.get(state);
    const metaFile = await readOdwBodies(ctx.bucket, state);
    if (prev?.output === null || prev === undefined || metaFile === null) continue;
    const keptMetas: OdwBodyMeta[] = [];
    const results: BodyResult[] = [];
    for (const meta of metaFile.bodies) {
      if (directOkBodyKeys.has(meta.key)) continue;
      const prior = previousRows(prev.output, meta.key);
      if (prior.rollCalls.length === 0) continue;
      const slug = meta.key.slice('legistar:'.length);
      const entry: RecordsBodyEntry = {
        key: meta.key,
        name: meta.name,
        tier: 'local',
        scope: meta.state,
        state: meta.state,
        office_type_ids: [...meta.office_type_ids],
        jurisdiction: meta.jurisdiction_key,
        legistar_client: slug,
        source: 'legistar',
        screen: null,
        clerk_contact_url: null,
        coverage: 'votes',
        coverage_reason: null,
        stage_target: 'listed',
        window_from: meta.window_from,
        minutes_url: null,
        official_hosts: [...meta.official_hosts],
        sort: meta.sort,
      };
      const priorStatus =
        prev.output.bodyStatus.find((row) => row.body_key === meta.key) ??
        statusRow(entry, slug, null, { status: 'ok' }, {}, []);
      results.push({
        body: entry,
        status: priorStatus,
        rows: prior,
        snapshot: previousSnapshot(prev, slug),
        stateObjects: null,
        clientState: null,
        counts: priorStatus.counts,
      });
      keptMetas.push(meta);
    }
    if (results.length > 0) {
      byState.set(state, results);
      odwBodiesByState.set(state, keptMetas);
    }
  }
  return { byState, odwBodiesByState };
}

/**
 * Collects Open Data Works local governing-body votes for the requested states across both
 * `bodies.yaml` local bodies and all local councils & county boards present in our full edition
 * (`people.stateSeatHoldings`), returning extra `BodyResult` entries per state for bodies not
 * already covered by an OK direct client. Never fails the run when Open Data Works is unreachable
 * or unchanged (carrying forward previous ODW bodies on unchanged/failed reads).
 */
async function collectOdwStateBodies(
  ctx: RunContext,
  files: LoadedRecordsFiles,
  people: PeopleFacts,
  states: readonly string[],
  directOkBodyKeys: ReadonlySet<string>,
  previousByState: ReadonlyMap<string, Previous>,
): Promise<{
  readonly byState: ReadonlyMap<string, BodyResult[]>;
  readonly nextState: OdwVotesPackState | null;
  readonly odwBodiesByState: ReadonlyMap<string, readonly OdwBodyMeta[]>;
}> {
  const stateSet = new Set(states);
  const bodiesByGov = new Map<string, OdwBodyLinkContext>();
  const bodyEntryByGov = new Map<string, RecordsBodyEntry>();
  const dynamicGovMeta = new Map<
    string,
    {
      readonly state: string;
      readonly jurisdictionKey: string;
      readonly officeTypeIds: readonly string[];
      readonly holders: readonly { person: string; office: string; name: string | null }[];
      readonly bodyName: string;
    }
  >();

  // 1. Seed any `bodies.yaml` local bodies in the requested states.
  for (const body of localBodies(files)) {
    if (body.state === null || !stateSet.has(body.state)) continue;
    if (body.jurisdiction === null || !body.jurisdiction.startsWith('census:')) continue;
    const pid6 = body.jurisdiction.slice('census:'.length);
    if (!/^\d{6}$/u.test(pid6)) continue;
    const holders = people.currentOffices({
      officeTypeIds: body.office_type_ids,
      state: body.state,
      jurisdiction: body.jurisdiction,
    });
    const allowed = new Set(holders.keys());
    for (const link of reviewedPriorOffice(files.priorOffice)) {
      if (link.body === body.key) allowed.add(link.person);
    }
    const aliases = files.aliases.get(body.state) ?? null;
    bodiesByGov.set(pid6, {
      governmentId: pid6,
      clientSlug: body.legistar_client ?? defaultOdwClientSlug(pid6),
      state: body.state,
      bodyName: body.name,
      aliases,
      allowed,
      holders: [...holders.entries()].map(([person, office]) => ({
        person,
        name: people.nameOf(person),
        lastName: people.lastNameOf(person),
        since: people.currentSince(person, office),
      })),
    });
    bodyEntryByGov.set(pid6, body);
  }

  // 2. Discover all other local councils & county boards present in our full edition for `states`.
  for (const state of states) {
    const seatHoldings = people.stateSeatHoldings?.(state) ?? [];
    if (seatHoldings.length === 0) continue;
    const byPid6 = new Map<
      string,
      {
        jurisdictionKey: string;
        jurisdictionName: string | null;
        jurisdictionKind: string | null;
        officeTypes: Set<string>;
        holdersByPerson: Map<
          string,
          { person: string; office: string; name: string | null; since: string | null }
        >;
      }
    >();
    for (const holding of seatHoldings) {
      if (holding.until !== null) continue;
      if (!ODW_GOVERNING_OFFICE_SET.has(holding.officeTypeId)) continue;
      if (!holding.jurisdictionKey.startsWith('census:')) continue;
      const pid6 = holding.jurisdictionKey.slice('census:'.length);
      if (!/^\d{6}$/u.test(pid6) || bodiesByGov.has(pid6)) continue;
      let group = byPid6.get(pid6);
      if (group === undefined) {
        group = {
          jurisdictionKey: holding.jurisdictionKey,
          jurisdictionName: holding.jurisdictionName,
          jurisdictionKind: holding.jurisdictionKind,
          officeTypes: new Set(),
          holdersByPerson: new Map(),
        };
        byPid6.set(pid6, group);
      }
      group.officeTypes.add(holding.officeTypeId);
      if (!group.holdersByPerson.has(holding.personKey)) {
        group.holdersByPerson.set(holding.personKey, {
          person: holding.personKey,
          office: holding.officeKey,
          name: people.nameOf(holding.personKey),
          since: holding.since,
        });
      }
    }
    const aliases = files.aliases.get(state) ?? null;
    for (const [pid6, group] of byPid6) {
      const slug = defaultOdwClientSlug(pid6, {
        governmentId: pid6,
        state,
        govType: group.jurisdictionKind ?? 'municipal',
        rawName: group.jurisdictionName ?? pid6,
        unitName: group.jurisdictionName ?? pid6,
        unitKind: null,
        isActive: true,
        websiteUrl: null,
      });
      const bodyName = odwDefaultBodyName(group.jurisdictionName, group.jurisdictionKind, slug);
      const officeTypeIds = ODW_GOVERNING_OFFICE_TYPES.filter((t) => group.officeTypes.has(t));
      const holderList = [...group.holdersByPerson.values()];
      bodiesByGov.set(pid6, {
        governmentId: pid6,
        clientSlug: slug,
        state,
        bodyName,
        aliases,
        allowed: new Set(holderList.map((h) => h.person)),
        holders: holderList.map((h) => ({
          person: h.person,
          name: h.name,
          lastName: people.lastNameOf(h.person),
          since: h.since,
        })),
      });
      dynamicGovMeta.set(pid6, {
        state,
        jurisdictionKey: group.jurisdictionKey,
        officeTypeIds: officeTypeIds.length > 0 ? officeTypeIds : ['city-council'],
        holders: holderList.map((h) => ({ person: h.person, office: h.office, name: h.name })),
        bodyName,
      });
    }
  }

  const previousState = await readOdwVotesState(ctx);
  let read;
  try {
    read = await readOpenDataWorksVotes(ctx, { previousState, bodies: bodiesByGov });
  } catch (error) {
    ctx.log.warn('records_local.odw_error', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    const carried = await carryPreviousOdwBodies(ctx, states, previousByState, directOkBodyKeys);
    return { ...carried, nextState: null };
  }

  if (read.kind === 'unchanged') {
    ctx.log.info('records_local.odw_unchanged', { build_date: read.buildDate });
    const carried = await carryPreviousOdwBodies(ctx, states, previousByState, directOkBodyKeys);
    return { ...carried, nextState: null };
  }
  if (read.kind !== 'ok') {
    ctx.log.warn('records_local.odw_skipped', { kind: read.kind });
    const carried = await carryPreviousOdwBodies(ctx, states, previousByState, directOkBodyKeys);
    return { ...carried, nextState: null };
  }

  const byState = new Map<string, BodyResult[]>();
  const odwBodiesByState = new Map<string, OdwBodyMeta[]>();
  const sortIndexByState = new Map<string, number>();

  for (const [govId, output] of read.result.byGovernment) {
    if (directOkBodyKeys.has(output.bodyKey)) continue;
    // Open only for bodies that exist in our full edition or `bodies.yaml` and carry official meeting hosts.
    const configured = bodyEntryByGov.get(govId);
    const dynamic = dynamicGovMeta.get(govId);
    if (configured === undefined && dynamic === undefined) continue;
    if (output.officialHosts.length === 0 || output.rollCalls.length === 0) continue;

    const derivedState = configured?.state ?? dynamic?.state ?? output.state;
    if (derivedState === null || !stateSet.has(derivedState)) continue;

    const slug = output.bodyKey.slice('legistar:'.length);
    const sortIndex = sortIndexByState.get(derivedState) ?? 0;
    sortIndexByState.set(derivedState, sortIndex + 1);
    const sort = Math.min(ODW_SORT_BASE + sortIndex, 100_000);

    const bodyEntry: RecordsBodyEntry = configured ?? {
      key: output.bodyKey,
      name: output.bodyName,
      tier: 'local',
      scope: derivedState,
      state: derivedState,
      office_type_ids: [...(dynamic?.officeTypeIds ?? ['city-council'])],
      jurisdiction: dynamic?.jurisdictionKey ?? `census:${govId}`,
      legistar_client: slug,
      source: 'legistar',
      screen: null,
      clerk_contact_url: null,
      coverage: 'votes',
      coverage_reason: null,
      stage_target: 'listed',
      window_from: '2020-01-01',
      minutes_url: null,
      official_hosts: [...output.officialHosts],
      sort,
    };

    const unlinked = new Map<string, { personId: string | null; votes: number }>();
    for (const vote of output.sourceVotes) {
      if (localOption(vote.value) === null) continue;
      const name = aliasNameKey(vote.person_name);
      if (output.linkedNames.has(name)) continue;
      const had = unlinked.get(name) ?? { personId: null, votes: 0 };
      unlinked.set(name, { personId: had.personId ?? vote.person_id, votes: had.votes + 1 });
    }
    const personMatches = proposeLocalMatches({
      bodyKey: output.bodyKey,
      unlinked: [...unlinked.entries()].map(([name, entry]) => ({
        name,
        personId: entry.personId,
        votes: entry.votes,
        service: { from: null, to: null },
      })),
      holders:
        dynamic?.holders ??
        [
          ...people
            .currentOffices({
              officeTypeIds: bodyEntry.office_type_ids,
              state: bodyEntry.state,
              jurisdiction: bodyEntry.jurisdiction,
            })
            .entries(),
        ].map(([person, office]) => ({ person, office, name: people.nameOf(person) })),
    });

    const result: BodyResult = {
      body: bodyEntry,
      status: statusRow(bodyEntry, slug, null, { status: 'ok' }, output.counts, []),
      rows: {
        rollCalls: output.rollCalls,
        memberVotes: output.memberVotes,
        service: output.service,
        measures: output.measures,
        versions: [],
        selection: [],
        personMatches,
      },
      snapshot: { items: [], votes: output.sourceVotes, matters: [] },
      stateObjects: null,
      clientState: null,
      counts: output.counts,
    };
    const list = byState.get(derivedState) ?? [];
    list.push(result);
    byState.set(derivedState, list);

    if (configured === undefined && isOdwBodyKey(output.bodyKey)) {
      const metas = odwBodiesByState.get(derivedState) ?? [];
      metas.push(
        OdwBodyMetaSchema.parse({
          key: output.bodyKey,
          government_id: govId,
          name: bodyEntry.name,
          state: derivedState,
          office_type_ids: bodyEntry.office_type_ids,
          jurisdiction_key: bodyEntry.jurisdiction,
          official_hosts: output.officialHosts,
          window_from: bodyEntry.window_from ?? '2020-01-01',
          retrieved_on: ctx.today,
          sort,
        }),
      );
      odwBodiesByState.set(derivedState, metas);
    }
  }

  ctx.log.info('records_local.odw_merged', {
    build_date: read.buildDate,
    governments: read.result.byGovernment.size,
    roll_calls: read.result.rollCalls.length,
    measures: read.result.measures.length,
    member_votes: read.result.memberVotes.length,
  });

  return { byState, nextState: read.state, odwBodiesByState };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function addCounts(into: Record<string, number>, from: Readonly<Record<string, number>>): void {
  for (const [key, value] of Object.entries(from)) bump(into, key, value);
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The local bodies of `bodies.yaml` in `sort` order. */
function localBodies(files: RecordsFiles): RecordsBodyEntry[] {
  return (files.bodies ?? [])
    .filter((body) => body.tier === 'local' && body.state !== null)
    .sort((a, b) => a.sort - b.sort || byteOrder(a.key, b.key));
}

/**
 * The distinct states planned for `records-local --plan`: every state with a local body in
 * `bodies.yaml` in body `sort` order, followed by every state-tier scope in `bodies.yaml` in
 * `sort` order so multi-state local packs (such as Open Data Works) run nationwide.
 */
export function localPlanStates(files: RecordsFiles): string[] {
  const states: string[] = [];
  for (const body of localBodies(files)) {
    if (body.state !== null && !states.includes(body.state)) states.push(body.state);
  }
  const stateBodies = (files.bodies ?? [])
    .filter((body) => body.tier === 'state' && body.state !== null)
    .sort((a, b) => a.sort - b.sort || byteOrder(a.key, b.key));
  for (const body of stateBodies) {
    if (body.state !== null && !states.includes(body.state)) states.push(body.state);
  }
  return states;
}

// --- the state objects of a local body ---
// `versionMapKey` and `selectionKey` take a chamber key only, and a records state key holds
// neither `:` nor `_`, so a local body's objects are named `legistar-<client>` (the body key with
// `:` as `-`; a client slug is kebab-case, so the name is one body's only).

function bodyObjectName(bodyKey: string): string {
  return bodyKey.replace(/^legistar:/, 'legistar-');
}

/** `pipeline-state/records/version-map/legistar-<client>.ndjson.gz`. */
export function localVersionMapKey(bodyKey: string): string {
  return `${versionMapPrefix()}${bodyObjectName(bodyKey)}.ndjson.gz`;
}

/** `pipeline-state/records/selection/legistar-<client>.ndjson.gz`. */
export function localSelectionKey(bodyKey: string): string {
  return `${RECORDS_PREFIXES.state}selection/${bodyObjectName(bodyKey)}.ndjson.gz`;
}

// --- the previous output ---

type Previous = {
  readonly output: LocalOutput | null;
  readonly items: readonly LocalSourceItemRow[];
  readonly votes: readonly LocalSourceVoteRow[];
  readonly matters: readonly LocalSourceMatterRow[];
};

async function rowsOf<T>(
  ctx: RunContext,
  state: string,
  file: (typeof RECORDS_INGEST_FILES)[keyof typeof RECORDS_INGEST_FILES],
  schema: Parameters<typeof readRecordsRows<T>>[4],
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readRecordsRows(ctx, LOCAL_STAGE, state, file, schema)) out.push(row);
  return out;
}

async function readPrevious(ctx: RunContext, state: string): Promise<Previous> {
  const meta = await readStageMeta(ctx.bucket, LOCAL_STAGE, state);
  if (meta === null) {
    return { output: null, items: [], votes: [], matters: [] };
  }
  const f = RECORDS_INGEST_FILES;
  const output: LocalOutput = {
    state,
    finishedAt: meta.finished_at,
    rollCalls: await rowsOf(ctx, state, f.rollCalls, RecordsRollCallRowSchema),
    memberVotes: await rowsOf(ctx, state, f.memberVotes, RecordsMemberVoteRowSchema),
    service: await rowsOf(ctx, state, f.members, RecordsMemberServiceRowSchema),
    measures: await rowsOf(ctx, state, f.measures, RecordsMeasureRowSchema),
    versions: await rowsOf(ctx, state, f.versions, RecordsVersionRowSchema),
    selection: await rowsOf(ctx, state, f.selection, SelectionRowSchema),
    bodyStatus: await rowsOf(ctx, state, f.bodyStatus, LocalBodyStatusRowSchema),
    personMatches: await rowsOf(ctx, state, f.personMatches, PersonMatchProposalRowSchema),
  };
  return {
    output,
    items: await rowsOf(ctx, state, f.sourceItems, LocalSourceItemRowSchema),
    votes: await rowsOf(ctx, state, f.sourceVotes, LocalSourceVoteRowSchema),
    matters: await rowsOf(ctx, state, f.sourceMatters, LocalSourceMatterRowSchema),
  };
}

/** The newest complete local output of `state`; null when there is none. */
export async function readLocalOutput(ctx: RunContext, state: string): Promise<LocalOutput | null> {
  return (await readPrevious(ctx, state)).output;
}

// --- one body's rows ---

type BodyRows = {
  readonly rollCalls: readonly RollCallRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly service: readonly RecordsMemberServiceRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly selection: readonly SelectionRow[];
  readonly personMatches: readonly PersonMatchProposalRow[];
};

const NO_ROWS: BodyRows = Object.freeze({
  rollCalls: [],
  memberVotes: [],
  service: [],
  measures: [],
  versions: [],
  selection: [],
  personMatches: [],
});

/** A previous output's rows of one body, unchanged. */
function previousRows(output: LocalOutput | null, bodyKey: string): BodyRows {
  if (output === null) return NO_ROWS;
  const prefix = `${bodyKey}:`;
  return {
    rollCalls: output.rollCalls.filter((row) => row.body_key === bodyKey),
    memberVotes: output.memberVotes.filter((row) => row.roll_call_key.startsWith(prefix)),
    service: output.service.filter((row) => row.body_key === bodyKey),
    measures: output.measures.filter((row) => row.body_key === bodyKey),
    versions: output.versions.filter((row) => row.measure_key.startsWith(prefix)),
    selection: output.selection.filter((row) => row.body_key === bodyKey),
    personMatches: output.personMatches.filter((row) => row.body_key === bodyKey),
  };
}

/** A previous output's snapshot of one client. */
function previousSnapshot(previous: Previous | undefined, client: string): ClientSnapshot {
  if (previous === undefined) return EMPTY_SNAPSHOT;
  const items = previous.items.filter((row) => row.client === client);
  const votes = previous.votes.filter((row) => row.client === client);
  const matters = previous.matters.filter((row) => row.client === client);
  return items.length === 0 && votes.length === 0 && matters.length === 0
    ? EMPTY_SNAPSHOT
    : { items, votes, matters };
}

type BodyResult = {
  readonly body: RecordsBodyEntry;
  readonly status: LocalBodyStatusRow;
  readonly rows: BodyRows;
  readonly snapshot: ClientSnapshot;
  /** The body's version map and selection to write after the output; null to leave them as they are. */
  readonly stateObjects: {
    readonly versionMap: readonly VersionMapRow[];
    readonly selection: readonly SelectionRow[];
  } | null;
  /** The client's state entry to write; null when the client was not run. */
  readonly clientState: ClientState | null;
  readonly counts: Readonly<Record<string, number>>;
};

function statusRow(
  body: RecordsBodyEntry,
  client: string,
  state: ClientState | null,
  status:
    | { readonly status: 'ok' }
    | { readonly status: 'failed'; readonly reason: NonNullable<LocalBodyStatusRow['reason']> },
  counts: Readonly<Record<string, number>>,
  unknownValues: readonly string[],
): LocalBodyStatusRow {
  return LocalBodyStatusRowSchema.parse({
    body_key: body.key,
    client,
    source: body.source,
    status: status.status,
    reason: status.status === 'ok' ? null : status.reason,
    main_body_id: state?.main_body_id ?? null,
    last_event_on: state?.last_event_on ?? null,
    processed_on: state?.processed_on ?? null,
    backfill_before: state?.backfill_before ?? null,
    backfill_done: state?.backfill_done ?? false,
    counts,
    unknown_values: [...unknownValues],
  });
}

/** Reads each matter text of the snapshot from the text cache, by its SHA-256. */
async function cachedTexts(
  ctx: RunContext,
  snapshot: ClientSnapshot,
  counts: Record<string, number>,
): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  for (const matter of snapshot.matters) {
    const sha = matter.full_text_sha256;
    if (sha === null || texts.has(sha)) continue;
    const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(sha));
    if (bytes === null) {
      bump(counts, 'text_cache_missing');
      continue;
    }
    texts.set(sha, gunzipSync(bytes).toString('utf8'));
  }
  return texts;
}

/** Service rows keyed by person: each linked name's rows re-keyed, one span per person. */
function serviceByPerson(
  bodyKey: string,
  service: readonly RecordsMemberServiceRow[],
  linkedNames: ReadonlyMap<string, string>,
): RecordsMemberServiceRow[] {
  const byPerson = new Map<string, RecordsMemberServiceRow>();
  for (const row of service) {
    const person = linkedNames.get(row.person_key);
    if (person === undefined) continue;
    const had = byPerson.get(person);
    if (had === undefined) {
      byPerson.set(person, { ...row, body_key: bodyKey, person_key: person });
      continue;
    }
    const last =
      had.last_day === null || row.last_day === null
        ? null
        : had.last_day > row.last_day
          ? had.last_day
          : row.last_day;
    byPerson.set(person, {
      ...had,
      first_day: row.first_day < had.first_day ? row.first_day : had.first_day,
      last_day: last,
    });
  }
  return [...byPerson.values()]
    .map((row) => RecordsMemberServiceRowSchema.parse(row))
    .sort((a, b) => byteOrder(a.person_key, b.person_key));
}

/** Step 5: the derived rows of a body whose head pass completed in this run. */
async function deriveBody(
  ctx: RunContext,
  files: LoadedRecordsFiles,
  people: PeopleFacts,
  body: RecordsBodyEntry,
  client: LegistarClientEntry,
  run: ClientRun,
): Promise<BodyResult> {
  const counts: Record<string, number> = {};
  addCounts(counts, run.counts);
  // (a) the matter texts from the text cache
  const texts = await cachedTexts(ctx, run.snapshot, counts);
  // (b) the derived rows
  const rows = buildLocalBodyRows({
    body,
    client,
    snapshot: run.snapshot,
    salience: files.localSalience ?? [],
    officeRecords: run.officeRecords,
    texts,
    checkedAt: ctx.now.toISOString(),
  });
  addCounts(counts, rows.counts);
  // (c) each tag document to the text cache, before the output's `_meta.json`
  for (const doc of rows.tagDocuments) {
    await storeText(ctx.bucket, doc.text);
  }
  // (d) who the body allows: its current holders and its reviewed earlier-office persons
  const holders = people.currentOffices({
    officeTypeIds: body.office_type_ids,
    state: body.state,
    jurisdiction: body.jurisdiction,
  });
  const allowed = new Set(holders.keys());
  for (const link of reviewedPriorOffice(files.priorOffice)) {
    if (link.body === body.key) allowed.add(link.person);
  }
  // (e) member votes through the state's alias table or unique current holder name match
  const slug = client.client;
  const kept = new Set(rows.rollCalls.map((row) => row.source_key));
  const rollCallDate = new Map(rows.rollCalls.map((row) => [row.source_key, row.vote_date]));
  const rollCallKeyOf = (itemId: string): string | null => {
    const key = localRollCallKey(slug, itemId);
    return kept.has(key) ? key : null;
  };
  const voteDateOf = (itemId: string): string | null => {
    const key = localRollCallKey(slug, itemId);
    return rollCallDate.get(key) ?? null;
  };
  const aliases = body.state === null ? null : (files.aliases.get(body.state) ?? null);
  const bodyHolders = [...holders.entries()].map(([person, office]) => ({
    person,
    name: people.nameOf(person),
    lastName: people.lastNameOf(person),
    since: people.currentSince(person, office),
  }));
  const linked = linkLocalVotes({
    bodyKey: body.key,
    votes: run.snapshot.votes,
    rollCallKeyOf,
    aliases,
    allowed,
    holders: bodyHolders,
    voteDateOf,
    today: ctx.today,
  });
  addCounts(counts, linked.counts);
  // (f) service re-keyed from source name to person
  const service = serviceByPerson(body.key, rows.service, linked.linkedNames);
  // (g) the person-match queue of every unlinked name
  const unlinked = new Map<string, { personId: string | null; votes: number }>();
  for (const vote of run.snapshot.votes) {
    if (rollCallKeyOf(vote.item_id) === null || localOption(vote.value) === null) continue;
    const name = aliasNameKey(vote.person_name);
    if (linked.linkedNames.has(name)) continue;
    const had = unlinked.get(name) ?? { personId: null, votes: 0 };
    unlinked.set(name, { personId: had.personId ?? vote.person_id, votes: had.votes + 1 });
  }
  const serviceOf = new Map(rows.service.map((row) => [row.person_key, row]));
  const personMatches = proposeLocalMatches({
    bodyKey: body.key,
    unlinked: [...unlinked.entries()].map(([name, entry]) => {
      const span = serviceOf.get(name);
      return {
        name,
        personId: entry.personId,
        votes: entry.votes,
        service: { from: span?.first_day ?? null, to: span?.last_day ?? null },
      };
    }),
    holders: [...holders.entries()].map(([person, office]) => ({
      person,
      office,
      name: people.nameOf(person),
    })),
  });
  return {
    body,
    status: statusRow(body, slug, run.state, { status: 'ok' }, counts, rows.unknownValues),
    rows: {
      rollCalls: rows.rollCalls,
      memberVotes: linked.memberVotes,
      service,
      measures: rows.measures,
      versions: rows.versions,
      selection: rows.selection,
      personMatches,
    },
    snapshot: run.snapshot,
    stateObjects: { versionMap: rows.versionMap, selection: rows.selection },
    clientState: run.state,
    counts,
  };
}

// --- the run ---

type Work = {
  readonly body: RecordsBodyEntry;
  readonly client: LegistarClientEntry | null;
  readonly input: ClientInput | null;
  run: ClientRun | null;
};

/** The host each client's reader requests, for the run's requests per host. */
function hostOf(body: RecordsBodyEntry, slug: string): string | null {
  switch (body.source) {
    case 'legistar':
      return LEGISTAR_HOST;
    case 'civicclerk': {
      const tenant = Object.hasOwn(CIVICCLERK_TENANTS, slug) ? CIVICCLERK_TENANTS[slug] : undefined;
      return tenant === undefined ? null : civicclerkHost(tenant);
    }
    case 'socrata': {
      const set = Object.hasOwn(SOCRATA_SETS, slug) ? SOCRATA_SETS[slug] : undefined;
      return set === undefined ? null : new URL(set.resourceUrl).host;
    }
    case 'chicago-elms':
      return CHICAGO_ELMS_HOST;
    case 'montgomery-md-votes':
      return MONTGOMERY_MD_HOST;
    case 'voteview':
    case 'openstates':
    case 'none':
      return null;
  }
}

/** The matters to read texts for: those the body's rows select on the current snapshot, newest vote first. */
function selectedMatters(
  ctx: RunContext,
  files: LoadedRecordsFiles,
  work: Work,
  run: ClientRun,
): { matterId: string; version: string | null }[] {
  if (work.client === null) return [];
  const rows = buildLocalBodyRows({
    body: work.body,
    client: work.client,
    snapshot: run.snapshot,
    salience: files.localSalience ?? [],
    officeRecords: run.officeRecords,
    texts: new Map(),
    checkedAt: ctx.now.toISOString(),
  });
  const selected = new Set(
    rows.selection.filter((row) => row.selected).map((row) => row.measure_key),
  );
  const versionOf = new Map(run.snapshot.items.map((item) => [item.item_id, item.matter_version]));
  const seen = new Set<string>();
  const out: { matterId: string; version: string | null }[] = [];
  const newestFirst = [...rows.rollCalls].sort(
    (a, b) => byteOrder(b.vote_date, a.vote_date) || byteOrder(b.source_key, a.source_key),
  );
  for (const rollCall of newestFirst) {
    if (rollCall.measure_key === null || !selected.has(rollCall.measure_key)) continue;
    const matterId = localMatterIdOf(rollCall.measure_key);
    const itemId = localItemIdOf(rollCall.source_key);
    if (matterId === null || itemId === null) continue;
    const version = versionOf.get(itemId) ?? null;
    const key = `${matterId}\u0000${version ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ matterId, version });
  }
  return out;
}

/** Step 4 and 5: one body's result from its run, or from the previous output when it is kept. */
async function bodyResult(
  ctx: RunContext,
  files: LoadedRecordsFiles,
  people: PeopleFacts,
  previous: Previous | undefined,
  work: Work,
): Promise<BodyResult> {
  const { body } = work;
  const slug = body.legistar_client ?? '';
  const prior = previousRows(previous?.output ?? null, body.key);
  if (body.coverage !== 'votes') {
    // Not fetched; PIPE-records-bodies keeps its coverage.
    return {
      body,
      status: statusRow(body, slug, null, { status: 'ok' }, {}, []),
      rows: NO_ROWS,
      snapshot: previousSnapshot(previous, slug),
      stateObjects: null,
      clientState: null,
      counts: {},
    };
  }
  const run = work.run;
  if (work.client === null || run === null) {
    const counts = { client_missing: 1 };
    return {
      body,
      status: statusRow(
        body,
        slug,
        null,
        { status: 'failed', reason: 'adapter_error' },
        counts,
        [],
      ),
      rows: NO_ROWS,
      snapshot: previousSnapshot(previous, slug),
      stateObjects: { versionMap: [], selection: [] },
      clientState: null,
      counts,
    };
  }
  const hasPreviousData =
    prior.rollCalls.length > 0 ||
    prior.memberVotes.length > 0 ||
    prior.service.length > 0 ||
    prior.measures.length > 0;
  const kept = previous?.output?.bodyStatus.find((row) => row.body_key === body.key);
  const carryPrevious = (reason: NonNullable<LocalBodyStatusRow['reason']>): BodyResult => {
    ctx.log.warn('records_local.carried_on_failure', {
      bodyKey: body.key,
      client: slug,
      reason,
      rollCalls: prior.rollCalls.length,
    });
    return {
      body,
      status: kept ?? statusRow(body, slug, run.state, { status: 'ok' }, run.counts, []),
      rows: prior,
      snapshot: run.snapshot,
      stateObjects: null,
      clientState: run.state,
      counts: { ...run.counts, carried_on_failure: 1 },
    };
  };
  const failed = (reason: NonNullable<LocalBodyStatusRow['reason']>): BodyResult => ({
    body,
    status: statusRow(body, slug, run.state, { status: 'failed', reason }, run.counts, []),
    rows: NO_ROWS,
    // The snapshot stays in the output, so a recovered client needs no new backfill.
    snapshot: run.snapshot,
    stateObjects: { versionMap: [], selection: [] },
    clientState: run.state,
    counts: run.counts,
  });
  if (run.status === 'failed') {
    const reason = run.reason ?? 'adapter_error';
    if (hasPreviousData && kept?.status === 'ok') return carryPrevious(reason);
    return failed(reason);
  }
  if (!run.headCompleted) {
    const processed = run.state.processed_on;
    if (processed === null) {
      return failed('not_refreshed');
    }
    if (processed < addDays(ctx.today, -LOCAL_REFRESH_MAX_DAYS)) {
      if (hasPreviousData && kept?.status === 'ok') return carryPrevious('not_refreshed');
      return failed('not_refreshed');
    }
    // Refreshed recently enough: the previous status and rows are kept unchanged.
    return {
      body,
      status: kept ?? statusRow(body, slug, run.state, { status: 'ok' }, run.counts, []),
      rows: prior,
      snapshot: run.snapshot,
      stateObjects: null,
      clientState: run.state,
      counts: run.counts,
    };
  }
  return deriveBody(ctx, files, people, body, work.client, run);
}

function sortBy<T>(rows: T[], key: (row: T) => string): T[] {
  return rows.sort((a, b) => byteOrder(key(a), key(b)));
}

type StateResult = {
  readonly state: string;
  readonly bodies: readonly BodyResult[];
};

/** The stage's `stage.done` counts of one state. */
function stateCounts(result: StateResult): Record<string, number> {
  const counts: Record<string, number> = {
    clients: 0,
    ok: 0,
    failed: 0,
    items: 0,
    roll_calls: 0,
    selected: 0,
    texts_fetched: 0,
    names_linked: 0,
    names_unlinked: 0,
  };
  for (const entry of result.bodies) {
    if (entry.body.coverage === 'votes') bump(counts, 'clients');
    bump(counts, entry.status.status === 'ok' ? 'ok' : 'failed');
    bump(counts, 'items', entry.snapshot.items.length);
    bump(counts, 'roll_calls', entry.rows.rollCalls.length);
    bump(counts, 'selected', entry.rows.selection.filter((row) => row.selected).length);
    bump(counts, 'texts_fetched', entry.counts['texts_fetched'] ?? 0);
    bump(counts, 'names_linked', entry.counts['names_linked'] ?? 0);
    bump(counts, 'names_unlinked', entry.counts['names_unlinked'] ?? 0);
  }
  return counts;
}

/** Hosts of the source links written, for the report. */
function sourceHosts(result: StateResult): string[] {
  const hosts = new Set<string>();
  const add = (url: string | null): void => {
    if (url !== null) hosts.add(new URL(url).hostname.toLowerCase());
  };
  for (const entry of result.bodies) {
    for (const row of entry.rows.rollCalls) add(row.source_url);
    for (const row of entry.rows.measures) add(row.source_url);
    for (const row of entry.rows.versions) add(row.source_url);
  }
  return [...hosts].sort(byteOrder).slice(0, 50);
}

/** The files of one state's output, in the order they are written. */
const WRITTEN_FILES = [
  RECORDS_INGEST_FILES.sourceItems,
  RECORDS_INGEST_FILES.sourceVotes,
  RECORDS_INGEST_FILES.sourceMatters,
  RECORDS_INGEST_FILES.rollCalls,
  RECORDS_INGEST_FILES.memberVotes,
  RECORDS_INGEST_FILES.members,
  RECORDS_INGEST_FILES.measures,
  RECORDS_INGEST_FILES.versions,
  RECORDS_INGEST_FILES.selection,
  RECORDS_INGEST_FILES.bodyStatus,
  RECORDS_INGEST_FILES.personMatches,
] as const;

/** Writes one state's files (step 6), `_meta.json` by the runner last. */
function localModule(
  results: ReadonlyMap<string, StateResult>,
  run: { readonly budgetExhausted: 0 | 1; readonly requests: Readonly<Record<string, number>> },
): StageModule {
  return {
    id: LOCAL_STAGE,
    milestone: 16,
    // A client's failure is not a failed check: the state's output is written with that body
    // failed, so no last good output carries stale rows (PIPE-records-legistar step 5).
    blockingChecks: [],
    states: () => Promise.resolve([...results.keys()]),
    async run(ctx, state, opts): Promise<StageResult> {
      const result = results.get(state);
      if (result === undefined) {
        return { files: [], checks: [], datasets: {}, skipped: true };
      }
      const all = <T>(pick: (entry: BodyResult) => readonly T[]): T[] =>
        result.bodies.flatMap((entry) => [...pick(entry)]);
      const f = RECORDS_INGEST_FILES;
      const out = opts.out;
      const files = [
        await writeRecordsRows(
          out,
          f.sourceItems,
          LocalSourceItemRowSchema,
          sortBy(
            all((e) => e.snapshot.items),
            (r) => `${r.client}\u0000${r.event_date}\u0000${r.item_id.padStart(15, '0')}`,
          ),
        ),
        await writeRecordsRows(
          out,
          f.sourceVotes,
          LocalSourceVoteRowSchema,
          sortBy(
            all((e) => e.snapshot.votes),
            (r) =>
              `${r.client}\u0000${r.item_id.padStart(15, '0')}\u0000${r.person_name}\u0000${r.person_id ?? ''}`,
          ),
        ),
        await writeRecordsRows(
          out,
          f.sourceMatters,
          LocalSourceMatterRowSchema,
          sortBy(
            all((e) => e.snapshot.matters),
            (r) => `${r.client}\u0000${r.matter_id.padStart(15, '0')}\u0000${r.version ?? ''}`,
          ),
        ),
        await writeRecordsRows(
          out,
          f.rollCalls,
          RecordsRollCallRowSchema,
          sortBy(
            all((e) => e.rows.rollCalls),
            (r) => r.source_key,
          ),
        ),
        await writeRecordsRows(
          out,
          f.memberVotes,
          RecordsMemberVoteRowSchema,
          sortBy(
            all((e) => e.rows.memberVotes),
            (r) => r.source_key,
          ),
        ),
        await writeRecordsRows(
          out,
          f.members,
          RecordsMemberServiceRowSchema,
          sortBy(
            all((e) => e.rows.service),
            (r) => `${r.body_key}\u0000${r.person_key}`,
          ),
        ),
        await writeRecordsRows(
          out,
          f.measures,
          RecordsMeasureRowSchema,
          sortBy(
            all((e) => e.rows.measures),
            (r) => r.source_key,
          ),
        ),
        await writeRecordsRows(
          out,
          f.versions,
          RecordsVersionRowSchema,
          sortBy(
            all((e) => e.rows.versions),
            (r) => r.source_key,
          ),
        ),
        await writeRecordsRows(
          out,
          f.selection,
          SelectionRowSchema,
          sortBy(
            all((e) => e.rows.selection),
            (r) => `${r.body_key}\u0000${r.measure_key}`,
          ),
        ),
        await writeRecordsRows(
          out,
          f.bodyStatus,
          LocalBodyStatusRowSchema,
          sortBy(
            result.bodies.map((e) => e.status),
            (r) => r.body_key,
          ),
        ),
        await writeRecordsRows(
          out,
          f.personMatches,
          PersonMatchProposalRowSchema,
          sortBy(
            all((e) => e.rows.personMatches),
            (r) => `${r.body_key}\u0000${r.source_name}`,
          ),
        ),
      ];
      const counts = stateCounts(result);
      const linked = counts['names_linked'] ?? 0;
      const unlinked = counts['names_unlinked'] ?? 0;
      const report: RecordsIngestReport = {
        stage: LOCAL_STAGE,
        scope: state,
        run_id: ctx.runId.slice(0, 80),
        transport: 'fetch',
        counts: { ...counts, budget_exhausted: run.budgetExhausted },
        rates: linked + unlinked === 0 ? {} : { names_linked_share: linked / (linked + unlinked) },
        source_hosts: sourceHosts(result),
        fallbacks: [],
        senate_lis: null,
      };
      await writeIngestReport(out, report);
      ctx.log.info('stage.done', {
        stage: LOCAL_STAGE,
        state,
        ...counts,
        requests: run.requests,
        budget_exhausted: run.budgetExhausted,
      });
      return {
        files: files.map((file, i) => ({
          name: WRITTEN_FILES[i] ?? '',
          rows: file.rows,
          sha256: file.sha256,
        })),
        checks: [],
        datasets: {},
      };
    },
    async afterCommit(ctx, state) {
      const result = results.get(state);
      if (result === undefined) return;
      for (const entry of result.bodies) {
        if (entry.stateObjects === null) continue;
        await writeRecordsState(
          ctx,
          localVersionMapKey(entry.body.key),
          entry.stateObjects.versionMap,
          VersionMapRowSchema,
        );
        await writeRecordsState(
          ctx,
          localSelectionKey(entry.body.key),
          entry.stateObjects.selection,
          SelectionRowSchema,
        );
      }
    },
  };
}

/**
 * The month's discovery pass inside the run's budget (D-945): at most `LOCAL_DISCOVERY_DAILY_MAX`
 * of the requests left on the Legistar host; the opener only when the run has not requested the
 * host yet. A failure of the pass is logged and never fails the run's votes.
 */
async function runDiscoveryShare(
  ctx: RunContext,
  files: LoadedRecordsFiles,
  budget: HostBudget,
  perHost: number,
  most: number,
): Promise<MonthlyDiscoveryResult | null> {
  const left = budget.remaining(LEGISTAR_HOST);
  try {
    return await continueMonthlyDiscovery(ctx, {
      files,
      budget: Math.min(most, left),
      openHost: left === perHost,
    });
  } catch (error) {
    ctx.log.error('local_discover.failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return null;
  }
}

/**
 * Stage `s13-records-local` for `opts.states` (`all`: every state with a local body): inputs, the
 * bodies in `sort` order, every client's head pass, then (with `withDiscovery`) the month's
 * discovery pass, then the backfills, then the selected matters' texts inside one request budget
 * per host; each body's status and derived rows; per state the
 * output (`_meta.json` last), then its version maps and selections; last the client state, for
 * the clients of the states whose output was committed. Throws LocalScopeError for a named state
 * with no local body, the people reader's FullBundleMissingError with no published full bundle,
 * and DataFileError for an invalid data file, each before any request. A state whose output fails
 * to write keeps its last good output and fails its check.
 */
export async function runRecordsLocal(
  ctx: RunContext,
  opts: LocalRunOptions,
): Promise<StageResult> {
  // 1. Inputs.
  const files = opts.files ?? loadRecordsFiles(repoRoot());
  const planStates = localPlanStates(files);
  const states = opts.states === 'all' ? planStates : [...new Set(opts.states)];
  if (states.some((state) => !planStates.includes(state))) {
    throw new LocalScopeError();
  }
  const people = await readPeopleFacts(ctx);
  const clientsState = await readClientsState(ctx);
  const previous = new Map<string, Previous>();
  for (const state of states) previous.set(state, await readPrevious(ctx, state));

  // 2. Bodies, in sort order.
  const clientOf = new Map((files.legistarClients ?? []).map((entry) => [entry.client, entry]));
  const works: Work[] = localBodies(files)
    .filter((body) => body.state !== null && states.includes(body.state))
    .map((body) => {
      const slug = body.legistar_client ?? '';
      const client = body.coverage === 'votes' ? (clientOf.get(slug) ?? null) : null;
      const input: ClientInput | null =
        client === null
          ? null
          : {
              client,
              body,
              previous: previousSnapshot(previous.get(body.state ?? ''), slug),
              state: clientsState.clients[slug] ?? null,
            };
      return { body, client, input, run: null };
    });

  // 3. Fetch: head passes, then the month's discovery, then backfills, then texts, inside one
  // budget for the run.
  const perHost = opts.requestBudget ?? LOCAL_RUN_REQUEST_BUDGET;
  const budgeted = withRequestBudget(ctx, perHost);
  for (const work of works) {
    if (work.input !== null) work.run = await runClientHead(budgeted.ctx, work.input);
  }
  if (opts.withDiscovery === true) {
    await runDiscoveryShare(
      budgeted.ctx,
      files,
      budgeted.budget,
      perHost,
      opts.discoveryBudget ?? LOCAL_DISCOVERY_DAILY_MAX,
    );
  }
  const backfillOrder = works
    .filter((work) => work.input !== null && work.run?.headCompleted === true)
    .sort((a, b) => {
      const ab = a.run?.state.backfill_before ?? null;
      const bb = b.run?.state.backfill_before ?? null;
      if (ab === null && bb !== null) return -1;
      if (ab !== null && bb === null) return 1;
      return byteOrder(bb ?? '', ab ?? '') || a.body.sort - b.body.sort;
    });
  for (const work of backfillOrder) {
    if (work.input !== null && work.run !== null) {
      work.run = await runClientBackfill(budgeted.ctx, work.input, work.run);
    }
  }
  for (const work of works) {
    const run = work.run;
    if (work.input === null || run === null || !run.headCompleted || run.status !== 'ok') continue;
    const matters = selectedMatters(ctx, files, work, run);
    if (matters.length > 0) {
      work.run = await fetchSelectedTexts(budgeted.ctx, work.input, run, matters);
    }
  }
  const budgetExhausted: 0 | 1 = works.some(
    (work) => (work.run?.counts['budget_exhausted'] ?? 0) > 0,
  )
    ? 1
    : 0;
  const requests = requestsByHost(works, budgeted.budget, perHost);

  // 4 and 5. Status and derived rows, per state in body order.
  const results = new Map<string, StateResult>();
  const directOkBodyKeys = new Set<string>();
  for (const state of states) {
    const bodies: BodyResult[] = [];
    for (const work of works.filter((entry) => entry.body.state === state)) {
      const res = await bodyResult(ctx, files, people, previous.get(state), work);
      if (res.status.status === 'ok') directOkBodyKeys.add(res.body.key);
      bodies.push(res);
    }
    results.set(state, { state, bodies });
  }

  // 5b. Open Data Works local governing-body votes pack for uncovered bodies in the requested states.
  const includeOdw = opts.includeOdw ?? opts.files === undefined;
  let nextOdwState: OdwVotesPackState | null = null;
  let odwBodiesByState: ReadonlyMap<string, readonly OdwBodyMeta[]> = new Map();
  if (includeOdw) {
    const odw = await collectOdwStateBodies(ctx, files, people, states, directOkBodyKeys, previous);
    nextOdwState = odw.nextState;
    odwBodiesByState = odw.odwBodiesByState;
    for (const [state, extraBodies] of odw.byState) {
      const existing = results.get(state);
      if (existing !== undefined && extraBodies.length > 0) {
        const mergedBodies = [...existing.bodies];
        appendAll(mergedBodies, extraBodies);
        for (const extra of extraBodies) directOkBodyKeys.add(extra.body.key);
        results.set(state, { state, bodies: mergedBodies });
      }
    }
  }

  // 5c. Direct local roll-call collectors (Boston, Chicago, California counties & cities).
  const includeDirectLocal = opts.includeDirectLocal ?? opts.files === undefined;
  let nextDirectCursorState: DirectVoteCursorState | null = null;
  if (includeDirectLocal) {
    const direct = await collectDirectLocalStateBodies(
      ctx,
      files,
      people,
      states,
      directOkBodyKeys,
      opts.directLocalOptions,
    );
    nextDirectCursorState = direct.nextCursorState;
    for (const [state, extraOutputs] of direct.byState) {
      const existing = results.get(state);
      if (existing === undefined || extraOutputs.length === 0) continue;
      const mergedBodies = [...existing.bodies];
      appendAll(
        mergedBodies,
        extraOutputs.map((entry): BodyResult => ({
          body: entry.body,
          status: entry.status,
          rows: {
            rollCalls: entry.rollCalls,
            memberVotes: entry.memberVotes,
            service: entry.service,
            measures: entry.measures,
            versions: [],
            selection: [],
            personMatches: entry.personMatches,
          },
          snapshot: {
            items: entry.sourceItems,
            votes: entry.sourceVotes,
            matters: [],
          },
          stateObjects: null,
          clientState: null,
          counts: entry.counts,
        })),
      );
      results.set(state, { state, bodies: mergedBodies });
    }
  }

  // 6. Write each state's output, then its version maps and selections; last the client state.
  const { summaries } = await runStage(
    localModule(results, { budgetExhausted, requests }),
    ctx,
    states,
    {
      dryRun: ctx.bucket.dryRun,
    },
  );
  const committed = new Set(
    summaries.filter((summary) => summary.status === 'done').map((summary) => summary.state),
  );
  if (committed.size > 0) {
    const next: LegistarClientsState = { version: 1, clients: { ...clientsState.clients } };
    for (const state of committed) {
      for (const entry of results.get(state)?.bodies ?? []) {
        const slug = entry.body.legistar_client;
        if (slug !== null && entry.clientState !== null) next.clients[slug] = entry.clientState;
      }
      if (!ctx.bucket.dryRun) {
        const metas = odwBodiesByState.get(state);
        if (metas !== undefined && metas.length > 0) {
          await writeOdwBodies(ctx.bucket, state, ctx.today, metas);
        }
      }
    }
    await writeClientsState(ctx, next);
    if (nextOdwState !== null && !ctx.bucket.dryRun) {
      await writeOdwVotesState(ctx, nextOdwState);
    }
    if (nextDirectCursorState !== null && !ctx.bucket.dryRun) {
      await writeDirectVoteCursorState(ctx.bucket, nextDirectCursorState);
    }
  }
  return {
    files: summaries.flatMap((summary) => summary.files),
    checks: summaries.map((summary) => ({
      name: `local_output:${summary.state}`,
      passed: summary.status !== 'failed',
      detail: summary.status,
    })),
    datasets: {},
  };
}

/** The run's requests to each host its clients use: the budget less what remains. */
function requestsByHost(
  works: readonly Work[],
  budget: HostBudget,
  perHost: number,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const work of works) {
    if (work.input === null) continue;
    const host = hostOf(work.body, work.input.client.client);
    if (host !== null) out[host] = perHost - budget.remaining(host);
  }
  return out;
}

/**
 * The tag jobs of one body of an output: each version of a selected measure whose tag document is
 * set, with the latest vote date of a roll call tied to it, sorted by version key.
 */
export function localTagJobs(output: LocalOutput, bodyKey: string): TagJob[] {
  const prefix = `${bodyKey}:`;
  const selected = new Set(
    output.selection
      .filter((row) => row.body_key === bodyKey && row.selected)
      .map((row) => row.measure_key),
  );
  const lastVote = new Map<string, string>();
  for (const row of output.rollCalls) {
    if (row.body_key !== bodyKey || row.version_key === null) continue;
    const had = lastVote.get(row.version_key);
    if (had === undefined || row.vote_date > had) lastVote.set(row.version_key, row.vote_date);
  }
  return output.versions
    .filter(
      (row) =>
        row.measure_key.startsWith(prefix) &&
        selected.has(row.measure_key) &&
        row.text_sha256 !== null &&
        row.text_chars !== null,
    )
    .map((row) => ({
      body: bodyKey,
      versionKey: row.source_key,
      textSha256: row.text_sha256 ?? '',
      textChars: row.text_chars ?? 0,
      lastVoteOn: lastVote.get(row.source_key) ?? null,
    }))
    .sort((a, b) => byteOrder(a.versionKey, b.versionKey));
}
