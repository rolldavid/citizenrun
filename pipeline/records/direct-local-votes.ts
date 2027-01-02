// Direct local roll-call vote collectors wired into `s13-records-local`:
// - Boston City Council (`www.boston.gov`) for MA
// - Chicago City Clerk eLMS (`api.chicityclerkelms.chicago.gov`) for IL
// - California county boards of supervisors & city councils (`chrissoria/ca-county-boards`
//   and `chrissoria/ca-city-councils`) for CA
//
// Each collector enforces official-host verification, zero PII, non-blocking error isolation,
// bounded paging, and incremental cursor persistence under `pipeline-state/records/direct-votes/`.
// All row merging uses `appendAll` (never `push(...rows)`).
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { forbiddenPlatformOfUrl } from '../crawl/registry-schema.ts';
import { appendAll } from '../lib/arrays.ts';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { aliasNameKey } from '../lib/data-files-records.ts';
import type {
  LoadedRecordsFiles,
  RecordsAliasesFile,
  RecordsBodyEntry,
} from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  BOSTON_CLIENT_SLUG,
  BOSTON_HOST,
  BOSTON_ROLL_CALLS_URL,
  emptyBostonSnapshot,
  readBostonRollCalls,
} from '../sources/boston-roll-calls.ts';
import type {
  BostonRollCallsCursor,
  BostonRollCallsOptions,
  BostonRollCallsSnapshot,
} from '../sources/boston-roll-calls.ts';
import {
  CA_CITY_COUNCILS_DATASET,
  CA_COUNTY_BOARDS_DATASET,
  emptyCaVotesSnapshot,
  readCaLocalVotes,
} from '../sources/ca-local-votes.ts';
import type {
  CaDatasetKind,
  CaVotesCursor,
  CaVotesReadOptions,
  CaVotesSnapshot,
} from '../sources/ca-local-votes.ts';
import {
  CHICAGO_CLERK_HOST,
  CHICAGO_CLIENT_SLUG,
  emptyChicagoSnapshot,
  readChicagoClerkVotes,
} from '../sources/chicago-clerk.ts';
import type {
  ChicagoClerkCursor,
  ChicagoClerkReadOptions,
  ChicagoClerkSnapshot,
} from '../sources/chicago-clerk.ts';
import { isAttendanceOnly, localOption } from '../sources/legistar-model.ts';
import type { MemberOption } from '../sources/legistar-model.ts';
import { linkLocalVotes, proposeLocalMatches } from './local-people.ts';
import type { LocalVoteHolder, MemberVoteRow } from './local-people.ts';
import { cutAtSpace } from './local-rows.ts';
import { contestOf, yesRelationOf } from './motion-rules.ts';
import { cutChars } from './openstates-build.ts';
import type { PeopleFacts, StateSeatHolding } from './own-words-people.ts';
import {
  LocalBodyStatusRowSchema,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsRollCallRowSchema,
  localBodyKey,
  localMeasureKey,
  localRollCallKey,
} from './rows.ts';
import type {
  LocalBodyStatusRow,
  LocalSourceItemRow,
  LocalSourceVoteRow,
  PersonMatchProposalRow,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
  RecordsRollCallRow,
} from './rows.ts';

const DIRECT_SORT_BASE = 55_000;
const TITLE_MAX = 2000;
const IDENTIFIER_MAX = 80;
const MOTION_MAX = 1000;
const QUESTION_MAX = 300;
const RESULT_MAX = 200;
const ROLL_NUMBER_MAX = 40;
const MAX_CLIENT_SLUG_LEN = 71;
const DEFAULT_BOSTON_MAX_PAGES = 5;
const DEFAULT_CHICAGO_MAX_PAGES = 3;
const DEFAULT_CHICAGO_MAX_MATTERS = 100;
const DEFAULT_CA_MAX_PAGES = 10;
const REDACTED_MOTION_FALLBACK = 'Local council motion (details omitted)';

const GOVERNING_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'mayor',
  'county-commission',
  'township-board',
]);

const OFFICIAL_MEETING_HOST_RE =
  /(?:\.gov|\.us|\.legistar\.com|\.civicweb\.net|\.civicclerk\.com|\.primegov\.com|\.escribemeetings\.com|\.granicus\.com|\.iqm2\.com|\.novusagenda\.com|\.boarddocs\.com|\.municode\.com|\.org)$/iu;

const DirectVoteCursorStateSchema = z.strictObject({
  boston: z
    .strictObject({
      newestVoteDate: z.string().nullable(),
      knownRollCallKeys: z.array(z.string()).max(50_000),
      csvSha256: z.string().nullable(),
      contentSha256: z.string(),
    })
    .optional(),
  chicago: z
    .strictObject({
      newestMatterId: z.string().nullable(),
      newestIntroductionDate: z.string().nullable(),
      knownMatterIds: z.array(z.string()).max(50_000),
      contentSha256: z.string(),
    })
    .optional(),
  caCountyBoards: z
    .strictObject({
      lastModified: z.string().nullable(),
      commitSha: z.string().nullable(),
      offset: z.number().int().min(0),
      newestVoteDate: z.string().nullable(),
      contentSha256: z.string(),
    })
    .optional(),
  caCityCouncils: z
    .strictObject({
      lastModified: z.string().nullable(),
      commitSha: z.string().nullable(),
      offset: z.number().int().min(0),
      newestVoteDate: z.string().nullable(),
      contentSha256: z.string(),
    })
    .optional(),
});
export type DirectVoteCursorState = z.infer<typeof DirectVoteCursorStateSchema>;

export function directVoteCursorStateKey(): string {
  return `${RECORDS_PREFIXES.state}direct-votes-state.json`;
}

export async function readDirectVoteCursorState(
  bucket: DataBucket,
): Promise<DirectVoteCursorState> {
  return (await bucket.getJson(directVoteCursorStateKey(), DirectVoteCursorStateSchema)) ?? {};
}

export async function writeDirectVoteCursorState(
  bucket: DataBucket,
  state: DirectVoteCursorState,
): Promise<void> {
  await bucket.putJson(directVoteCursorStateKey(), state, DirectVoteCursorStateSchema);
}

export type DirectLocalBodyOutput = {
  readonly body: RecordsBodyEntry;
  readonly status: LocalBodyStatusRow;
  readonly rollCalls: readonly RecordsRollCallRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly service: readonly RecordsMemberServiceRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly personMatches: readonly PersonMatchProposalRow[];
  readonly sourceItems: readonly LocalSourceItemRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly counts: Readonly<Record<string, number>>;
};

export type DirectLocalCollectOptions = {
  readonly boston?: BostonRollCallsOptions;
  readonly chicago?: ChicagoClerkReadOptions;
  readonly caCountyBoards?: Partial<Omit<CaVotesReadOptions, 'kind' | 'clientSlug'>>;
  readonly caCityCouncils?: Partial<Omit<CaVotesReadOptions, 'kind' | 'clientSlug'>>;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function cleanPlaceName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(?:city|county|town|village|borough|municipality)\s+of\s+/gu, '')
    .replace(/\s+(?:city|county|town|village|borough)$/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function slugifyJurisdiction(prefix: string, name: string): string {
  const clean = cleanPlaceName(name)
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  const raw = `${prefix}-${clean || 'local'}`;
  return raw.slice(0, MAX_CLIENT_SLUG_LEN).replace(/-+$/u, '');
}

/** True when `url` is a valid HTTPS URL on an allowed official or municipal meeting host. */
export function isOfficialLocalVoteUrl(
  url: string | null | undefined,
  requiredHosts?: readonly string[],
): url is string {
  if (url === null || url === undefined || url.trim() === '') return false;
  if (!SafeUrlSchema.safeParse(url).success) return false;
  if (forbiddenPlatformOfUrl(url) !== null) return false;
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    host = parsed.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (requiredHosts !== undefined && requiredHosts.length > 0) {
    return requiredHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  }
  return OFFICIAL_MEETING_HOST_RE.test(host);
}

type UnitHoldersGroup = {
  readonly jurisdictionKey: string;
  readonly jurisdictionName: string;
  readonly jurisdictionKind: string | null;
  readonly officeTypeIds: readonly string[];
  readonly holders: readonly (LocalVoteHolder & { readonly office: string })[];
  readonly allowed: ReadonlySet<string>;
};

function groupStateUnits(people: PeopleFacts, state: string): readonly UnitHoldersGroup[] {
  const holdings: readonly StateSeatHolding[] = people.stateSeatHoldings?.(state) ?? [];
  const byKey = new Map<
    string,
    {
      jurisdictionKey: string;
      jurisdictionName: string;
      jurisdictionKind: string | null;
      officeTypes: Set<string>;
      holdersByPerson: Map<string, LocalVoteHolder & { readonly office: string }>;
    }
  >();

  for (const holding of holdings) {
    if (holding.until !== null) continue;
    if (!GOVERNING_OFFICE_TYPES.has(holding.officeTypeId)) continue;
    if (!holding.jurisdictionKey.startsWith('census:')) continue;
    let group = byKey.get(holding.jurisdictionKey);
    if (group === undefined) {
      group = {
        jurisdictionKey: holding.jurisdictionKey,
        jurisdictionName: holding.jurisdictionName ?? holding.jurisdictionKey,
        jurisdictionKind: holding.jurisdictionKind,
        officeTypes: new Set(),
        holdersByPerson: new Map(),
      };
      byKey.set(holding.jurisdictionKey, group);
    }
    group.officeTypes.add(holding.officeTypeId);
    if (!group.holdersByPerson.has(holding.personKey)) {
      group.holdersByPerson.set(holding.personKey, {
        person: holding.personKey,
        office: holding.officeKey,
        name: people.nameOf(holding.personKey),
        lastName: people.lastNameOf(holding.personKey),
        since: holding.since,
      });
    }
  }

  return [...byKey.values()].map((g) => {
    const holders = [...g.holdersByPerson.values()];
    return {
      jurisdictionKey: g.jurisdictionKey,
      jurisdictionName: g.jurisdictionName,
      jurisdictionKind: g.jurisdictionKind,
      officeTypeIds: [...g.officeTypes].sort(),
      holders,
      allowed: new Set(holders.map((h) => h.person)),
    };
  });
}

function findUnitByPlace(
  groups: readonly UnitHoldersGroup[],
  placeName: string,
  expectedKind: 'city' | 'county',
): UnitHoldersGroup | null {
  const target = cleanPlaceName(placeName);
  if (target === '') return null;
  const matches = groups.filter((g) => {
    const kind = (g.jurisdictionKind ?? '').toLowerCase();
    if (expectedKind === 'county' && kind !== 'county') return false;
    if (expectedKind === 'city' && kind === 'county') return false;
    return cleanPlaceName(g.jurisdictionName) === target;
  });
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

function buildDirectBodyOutput(input: {
  readonly state: string;
  readonly clientSlug: string;
  readonly bodyName: string;
  readonly jurisdictionKey: string;
  readonly officeTypeIds: readonly string[];
  readonly officialHosts: readonly string[];
  readonly fallbackSourceUrl: string | null;
  readonly requiredHosts?: readonly string[];
  readonly items: readonly LocalSourceItemRow[];
  readonly votes: readonly LocalSourceVoteRow[];
  readonly aliases: RecordsAliasesFile | null;
  readonly holders: readonly (LocalVoteHolder & { readonly office: string })[];
  readonly allowed: ReadonlySet<string>;
  readonly checkedAt: string;
  readonly today: string;
  readonly sort: number;
}): DirectLocalBodyOutput | null {
  const bodyKey = localBodyKey(input.clientSlug);
  const counts: Record<string, number> = {};
  const votesByItem = new Map<string, LocalSourceVoteRow[]>();
  for (const vote of input.votes) {
    const list = votesByItem.get(vote.item_id);
    if (list === undefined) {
      votesByItem.set(vote.item_id, [vote]);
    } else {
      list.push(vote);
    }
  }

  const rollCalls: RecordsRollCallRow[] = [];
  const measuresByKey = new Map<string, RecordsMeasureRow>();
  const keptSourceItems: LocalSourceItemRow[] = [];
  const keptSourceVotes: LocalSourceVoteRow[] = [];
  const discoveredHosts = new Set<string>(input.officialHosts);

  for (const item of input.items) {
    const itemVotes = votesByItem.get(item.item_id) ?? [];
    if (itemVotes.length < 2) {
      bump(counts, 'dropped_too_few_votes');
      continue;
    }

    const candidateUrl = item.event_url ?? input.fallbackSourceUrl;
    if (!isOfficialLocalVoteUrl(candidateUrl, input.requiredHosts)) {
      bump(counts, 'dropped_non_official_url');
      continue;
    }
    discoveredHosts.add(new URL(candidateUrl).hostname.toLowerCase());

    const options: MemberOption[] = [];
    for (const v of itemVotes) {
      const opt = localOption(v.value);
      if (opt !== null) options.push(opt);
    }
    if (options.length < 2 || isAttendanceOnly(options)) {
      bump(counts, 'dropped_attendance_or_unknown');
      continue;
    }

    const yesCount = options.filter((o) => o === 'yes').length;
    const noCount = options.filter((o) => o === 'no').length;
    const presentCount = options.filter((o) => o === 'present').length;
    const notVotingCount = options.filter(
      (o) => o === 'not_voting' || o === 'absent' || o === 'excused' || o === 'abstain',
    ).length;

    const rawAction = item.action_name ?? 'Roll Call Vote';
    const safeAction = looksPersonal(rawAction) ? REDACTED_MOTION_FALLBACK : rawAction;
    const rawTitle = item.matter_title;
    const safeTitle =
      rawTitle !== null && !looksPersonal(rawTitle) ? cutAtSpace(rawTitle, TITLE_MAX).text : null;
    const rawResult = item.result_text;
    const safeResult =
      rawResult !== null && !looksPersonal(rawResult)
        ? cutAtSpace(rawResult, RESULT_MAX).text
        : item.passed === true
          ? 'Passed'
          : item.passed === false
            ? 'Failed'
            : 'Recorded';

    const session = item.event_date.slice(0, 4);
    const matterId = item.matter_id ?? item.item_id;
    const measureKey = localMeasureKey(input.clientSlug, matterId);
    const rollCallKey = localRollCallKey(input.clientSlug, item.item_id);

    const motionText = cutAtSpace(safeAction, MOTION_MAX).text;
    const question = cutAtSpace(safeAction, QUESTION_MAX).text;
    const rollNumber = cutChars(item.agenda_number ?? item.item_id, ROLL_NUMBER_MAX);
    const kind = 'unknown' as const;

    rollCalls.push(
      RecordsRollCallRowSchema.parse({
        source_key: rollCallKey,
        body_key: bodyKey,
        session,
        roll_number: rollNumber,
        vote_date: item.event_date,
        motion_text: motionText,
        question,
        procedure: [],
        measure_key: measureKey,
        measure_type: 'local_matter',
        measure_title: safeTitle,
        yes_count: yesCount,
        no_count: noCount,
        present_count: presentCount,
        not_voting_count: notVotingCount,
        party_tallies: null,
        tally_only: false,
        result: safeResult,
        passed: item.passed,
        source_url: candidateUrl,
        cross_check: 'socrata',
        checked_at: input.checkedAt,
        kind,
        yes_relation: yesRelationOf(kind),
        fast_track_statute: null,
        rule_id: null,
        contest: contestOf(yesCount, noCount),
        version_key: null,
        not_counted_reason: null,
        vote_basis: 'named',
      }),
    );

    if (!measuresByKey.has(measureKey)) {
      const identifier = cutChars(
        item.matter_file ?? item.agenda_number ?? item.item_id,
        IDENTIFIER_MAX,
      );
      measuresByKey.set(
        measureKey,
        RecordsMeasureRowSchema.parse({
          source_key: measureKey,
          scope: input.state,
          body_key: bodyKey,
          session,
          identifier,
          measure_type: 'local_matter',
          title: safeTitle ?? motionText,
          source_url: candidateUrl,
          policy_area: null,
          subjects: [],
          summary_source: null,
          summary_sha256: null,
          checked_at: input.checkedAt,
        }),
      );
    }

    keptSourceItems.push(item);
    appendAll(keptSourceVotes, itemVotes);
  }

  if (rollCalls.length === 0) return null;

  const keptRcKeys = new Set(rollCalls.map((rc) => rc.source_key));
  const voteDateByRc = new Map(rollCalls.map((rc) => [rc.source_key, rc.vote_date]));
  const rollCallKeyOf = (itemId: string): string | null => {
    const key = localRollCallKey(input.clientSlug, itemId);
    return keptRcKeys.has(key) ? key : null;
  };
  const voteDateOf = (itemId: string): string | null => {
    const key = localRollCallKey(input.clientSlug, itemId);
    return voteDateByRc.get(key) ?? null;
  };

  const linked = linkLocalVotes({
    bodyKey,
    votes: keptSourceVotes,
    rollCallKeyOf,
    aliases: input.aliases,
    allowed: input.allowed,
    holders: input.holders,
    voteDateOf,
    today: input.today,
  });
  for (const [k, v] of Object.entries(linked.counts)) bump(counts, k, v);

  const serviceByPerson = new Map<string, { firstDay: string; lastDay: string }>();
  for (const mv of linked.memberVotes) {
    const voteDate = voteDateByRc.get(mv.roll_call_key);
    if (voteDate === undefined) continue;
    const prev = serviceByPerson.get(mv.person_key);
    if (prev === undefined) {
      serviceByPerson.set(mv.person_key, { firstDay: voteDate, lastDay: voteDate });
    } else {
      if (voteDate < prev.firstDay) prev.firstDay = voteDate;
      if (voteDate > prev.lastDay) prev.lastDay = voteDate;
    }
  }
  const service = [...serviceByPerson.entries()]
    .map(([personKey, span]) =>
      RecordsMemberServiceRowSchema.parse({
        body_key: bodyKey,
        person_key: personKey,
        first_day: span.firstDay,
        last_day: span.lastDay,
        basis: 'linked_roll_calls',
      }),
    )
    .sort((a, b) => byteOrder(a.person_key, b.person_key));

  const unlinked = new Map<string, { personId: string | null; votes: number }>();
  for (const vote of keptSourceVotes) {
    if (rollCallKeyOf(vote.item_id) === null || localOption(vote.value) === null) continue;
    const name = aliasNameKey(vote.person_name);
    if (linked.linkedNames.has(name)) continue;
    const had = unlinked.get(name) ?? { personId: null, votes: 0 };
    unlinked.set(name, { personId: had.personId ?? vote.person_id, votes: had.votes + 1 });
  }
  const personMatches = proposeLocalMatches({
    bodyKey,
    unlinked: [...unlinked.entries()].map(([name, entry]) => ({
      name,
      personId: entry.personId,
      votes: entry.votes,
      service: { from: null, to: null },
    })),
    holders: input.holders.map((h) => ({
      person: h.person,
      office: h.office,
      name: h.name,
    })),
  });

  const sortedHosts = [...discoveredHosts].sort();
  if (sortedHosts.length === 0) return null;

  const body: RecordsBodyEntry = {
    key: bodyKey,
    name: input.bodyName,
    tier: 'local',
    scope: input.state,
    state: input.state,
    office_type_ids: input.officeTypeIds.length > 0 ? [...input.officeTypeIds] : ['city-council'],
    jurisdiction: input.jurisdictionKey,
    legistar_client: input.clientSlug,
    source: 'socrata',
    screen: null,
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: '2018-01-01',
    minutes_url: null,
    official_hosts: sortedHosts,
    sort: input.sort,
  };

  const status = LocalBodyStatusRowSchema.parse({
    body_key: bodyKey,
    client: input.clientSlug,
    source: 'socrata',
    status: 'ok',
    reason: null,
    main_body_id: null,
    last_event_on:
      rollCalls
        .map((r) => r.vote_date)
        .sort()
        .at(-1) ?? null,
    processed_on: input.today,
    backfill_before: null,
    backfill_done: true,
    counts,
    unknown_values: [],
  });

  return {
    body,
    status,
    rollCalls: rollCalls.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    memberVotes: linked.memberVotes,
    service,
    measures: [...measuresByKey.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    personMatches,
    sourceItems: keptSourceItems,
    sourceVotes: keptSourceVotes,
    counts,
  };
}

function restoreBostonSnapshot(cursor: DirectVoteCursorState['boston']): BostonRollCallsSnapshot {
  const empty = emptyBostonSnapshot();
  if (cursor === undefined) return empty;
  const restoredCursor: BostonRollCallsCursor = {
    newestVoteDate: cursor.newestVoteDate,
    knownRollCallKeys: cursor.knownRollCallKeys,
    csvSha256: cursor.csvSha256,
  };
  return { ...empty, contentSha256: cursor.contentSha256, cursor: restoredCursor };
}

function restoreChicagoSnapshot(cursor: DirectVoteCursorState['chicago']): ChicagoClerkSnapshot {
  const empty = emptyChicagoSnapshot();
  if (cursor === undefined) return empty;
  const restoredCursor: ChicagoClerkCursor = {
    newestMatterId: cursor.newestMatterId,
    newestIntroductionDate: cursor.newestIntroductionDate,
    knownMatterIds: cursor.knownMatterIds,
  };
  return { ...empty, contentSha256: cursor.contentSha256, cursor: restoredCursor };
}

function restoreCaSnapshot(
  dataset: string,
  cursor: DirectVoteCursorState['caCountyBoards'],
): CaVotesSnapshot {
  const empty = emptyCaVotesSnapshot(dataset);
  if (cursor === undefined) return empty;
  const restoredCursor: CaVotesCursor = {
    lastModified: cursor.lastModified,
    commitSha: cursor.commitSha,
    offset: cursor.offset,
    newestVoteDate: cursor.newestVoteDate,
  };
  return { ...empty, contentSha256: cursor.contentSha256, cursor: restoredCursor };
}

/**
 * Collects direct local roll-call votes for MA (Boston City Council), IL (Chicago City Clerk),
 * and CA (California county boards of supervisors & city councils) for states included in
 * `states`, skipping any body already covered in `coveredBodyKeys`.
 */
export async function collectDirectLocalStateBodies(
  ctx: RunContext,
  files: LoadedRecordsFiles,
  people: PeopleFacts,
  states: readonly string[],
  coveredBodyKeys: ReadonlySet<string>,
  options: DirectLocalCollectOptions = {},
): Promise<{
  readonly byState: ReadonlyMap<string, DirectLocalBodyOutput[]>;
  readonly nextCursorState: DirectVoteCursorState | null;
}> {
  const stateSet = new Set(states);
  const wantMa = stateSet.has('MA');
  const wantIl = stateSet.has('IL');
  const wantCa = stateSet.has('CA');
  if (!wantMa && !wantIl && !wantCa) {
    return { byState: new Map(), nextCursorState: null };
  }

  const prevCursorState = await readDirectVoteCursorState(ctx.bucket).catch(
    (): DirectVoteCursorState => ({}),
  );
  let nextCursorState: DirectVoteCursorState = { ...prevCursorState };
  let cursorChanged = false;
  const byState = new Map<string, DirectLocalBodyOutput[]>();
  const checkedAt = ctx.now.toISOString();

  const pushStateBody = (state: string, output: DirectLocalBodyOutput): void => {
    const list = byState.get(state);
    if (list === undefined) {
      byState.set(state, [output]);
    } else {
      list.push(output);
    }
  };

  // 1. Massachusetts: Boston City Council roll calls (`www.boston.gov`).
  const bostonBodyKey = localBodyKey(BOSTON_CLIENT_SLUG);
  if (wantMa && !coveredBodyKeys.has(bostonBodyKey)) {
    const maUnits = groupStateUnits(people, 'MA');
    const bostonUnit = findUnitByPlace(maUnits, 'Boston', 'city');
    if (bostonUnit !== null) {
      try {
        const prev = restoreBostonSnapshot(prevCursorState.boston);
        const read = await readBostonRollCalls(
          ctx,
          {
            clientSlug: BOSTON_CLIENT_SLUG,
            maxPages: DEFAULT_BOSTON_MAX_PAGES,
            ...options.boston,
          },
          prev,
        );
        if (read.kind === 'ok') {
          const built = buildDirectBodyOutput({
            state: 'MA',
            clientSlug: BOSTON_CLIENT_SLUG,
            bodyName: 'Boston City Council',
            jurisdictionKey: bostonUnit.jurisdictionKey,
            officeTypeIds: bostonUnit.officeTypeIds,
            officialHosts: [BOSTON_HOST],
            fallbackSourceUrl: BOSTON_ROLL_CALLS_URL,
            requiredHosts: [BOSTON_HOST],
            items: read.snapshot.sourceItems,
            votes: read.snapshot.sourceVotes,
            aliases: files.aliases.get('MA') ?? null,
            holders: bostonUnit.holders,
            allowed: bostonUnit.allowed,
            checkedAt,
            today: ctx.today,
            sort: DIRECT_SORT_BASE,
          });
          if (built !== null) {
            pushStateBody('MA', built);
            nextCursorState = {
              ...nextCursorState,
              boston: {
                newestVoteDate: read.snapshot.cursor.newestVoteDate,
                knownRollCallKeys: [...read.snapshot.cursor.knownRollCallKeys],
                csvSha256: read.snapshot.cursor.csvSha256,
                contentSha256: read.snapshot.contentSha256,
              },
            };
            cursorChanged = true;
          }
        } else if (read.kind === 'failed' || read.kind === 'refused') {
          ctx.log.warn('records_local.boston_skipped', { kind: read.kind, reason: read.reason });
        }
      } catch (error) {
        ctx.log.warn('records_local.boston_error', {
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
  }

  // 2. Illinois: Chicago City Clerk eLMS (`api.chicityclerkelms.chicago.gov`).
  const chicagoBodyKey = localBodyKey(CHICAGO_CLIENT_SLUG);
  if (wantIl && !coveredBodyKeys.has(chicagoBodyKey)) {
    const ilUnits = groupStateUnits(people, 'IL');
    const chicagoUnit = findUnitByPlace(ilUnits, 'Chicago', 'city');
    if (chicagoUnit !== null) {
      try {
        const prev = restoreChicagoSnapshot(prevCursorState.chicago);
        const read = await readChicagoClerkVotes(
          ctx,
          {
            clientSlug: CHICAGO_CLIENT_SLUG,
            maxPages: DEFAULT_CHICAGO_MAX_PAGES,
            maxMatters: DEFAULT_CHICAGO_MAX_MATTERS,
            ...options.chicago,
          },
          prev,
        );
        if (read.kind === 'ok') {
          const built = buildDirectBodyOutput({
            state: 'IL',
            clientSlug: CHICAGO_CLIENT_SLUG,
            bodyName: 'Chicago City Council',
            jurisdictionKey: chicagoUnit.jurisdictionKey,
            officeTypeIds: chicagoUnit.officeTypeIds,
            officialHosts: [CHICAGO_CLERK_HOST],
            fallbackSourceUrl: null,
            requiredHosts: [CHICAGO_CLERK_HOST],
            items: read.snapshot.sourceItems,
            votes: read.snapshot.sourceVotes,
            aliases: files.aliases.get('IL') ?? null,
            holders: chicagoUnit.holders,
            allowed: chicagoUnit.allowed,
            checkedAt,
            today: ctx.today,
            sort: DIRECT_SORT_BASE + 1,
          });
          if (built !== null) {
            pushStateBody('IL', built);
            nextCursorState = {
              ...nextCursorState,
              chicago: {
                newestMatterId: read.snapshot.cursor.newestMatterId,
                newestIntroductionDate: read.snapshot.cursor.newestIntroductionDate,
                knownMatterIds: [...read.snapshot.cursor.knownMatterIds],
                contentSha256: read.snapshot.contentSha256,
              },
            };
            cursorChanged = true;
          }
        } else if (read.kind === 'failed' || read.kind === 'refused') {
          ctx.log.warn('records_local.chicago_skipped', { kind: read.kind, reason: read.reason });
        }
      } catch (error) {
        ctx.log.warn('records_local.chicago_error', {
          error: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
  }

  // 3. California: county boards of supervisors & city councils (`ca-local-votes`).
  if (wantCa) {
    const caUnits = groupStateUnits(people, 'CA');
    if (caUnits.length > 0) {
      const caAliases = files.aliases.get('CA') ?? null;
      let caSort = DIRECT_SORT_BASE + 10;
      const caSpecs: readonly {
        readonly kind: CaDatasetKind;
        readonly dataset: string;
        readonly slugPrefix: string;
        readonly unitKind: 'county' | 'city';
        readonly stateField: 'caCountyBoards' | 'caCityCouncils';
        readonly extraOpts: Partial<Omit<CaVotesReadOptions, 'kind' | 'clientSlug'>> | undefined;
      }[] = [
        {
          kind: 'county-boards',
          dataset: CA_COUNTY_BOARDS_DATASET,
          slugPrefix: 'ca-county',
          unitKind: 'county',
          stateField: 'caCountyBoards',
          extraOpts: options.caCountyBoards,
        },
        {
          kind: 'city-councils',
          dataset: CA_CITY_COUNCILS_DATASET,
          slugPrefix: 'ca-city',
          unitKind: 'city',
          stateField: 'caCityCouncils',
          extraOpts: options.caCityCouncils,
        },
      ];

      for (const spec of caSpecs) {
        try {
          const datasetName = spec.extraOpts?.dataset ?? spec.dataset;
          const prev = restoreCaSnapshot(datasetName, prevCursorState[spec.stateField]);
          const read = await readCaLocalVotes(
            ctx,
            {
              kind: spec.kind,
              clientSlug: spec.slugPrefix,
              maxPages: DEFAULT_CA_MAX_PAGES,
              ...spec.extraOpts,
            },
            prev,
          );
          if (read.kind === 'ok') {
            // Group source items and votes per matched jurisdiction.
            const recordsByJurisdiction = new Map<
              string,
              { jurisdiction: string; bodyName: string; itemIds: Set<string> }
            >();
            const itemByKey = new Map<string, LocalSourceItemRow>();
            for (const item of read.snapshot.sourceItems) {
              itemByKey.set(item.item_id, item);
            }
            const votesByItemId = new Map<string, LocalSourceVoteRow[]>();
            for (const vote of read.snapshot.sourceVotes) {
              const list = votesByItemId.get(vote.item_id);
              if (list === undefined) votesByItemId.set(vote.item_id, [vote]);
              else list.push(vote);
            }
            // Match each item to its jurisdiction via `records` meetingDate + itemKey alignment.
            for (let i = 0; i < read.snapshot.records.length; i += 1) {
              const rec = read.snapshot.records[i];
              const vote = read.snapshot.sourceVotes[i];
              if (rec === undefined || vote === undefined) continue;
              const jKey = cleanPlaceName(rec.jurisdiction);
              if (jKey === '') continue;
              let entry = recordsByJurisdiction.get(jKey);
              if (entry === undefined) {
                entry = {
                  jurisdiction: rec.jurisdiction,
                  bodyName: rec.bodyName,
                  itemIds: new Set(),
                };
                recordsByJurisdiction.set(jKey, entry);
              }
              entry.itemIds.add(vote.item_id);
            }

            for (const [, entry] of [...recordsByJurisdiction.entries()].sort((a, b) =>
              byteOrder(a[0], b[0]),
            )) {
              const unit = findUnitByPlace(caUnits, entry.jurisdiction, spec.unitKind);
              if (unit === null) continue;
              const clientSlug = slugifyJurisdiction(spec.slugPrefix, unit.jurisdictionName);
              const bodyKey = localBodyKey(clientSlug);
              if (coveredBodyKeys.has(bodyKey)) continue;

              const items: LocalSourceItemRow[] = [];
              const votes: LocalSourceVoteRow[] = [];
              for (const itemId of entry.itemIds) {
                const item = itemByKey.get(itemId);
                if (item === undefined) continue;
                items.push({ ...item, client: clientSlug });
                const itemVotes = votesByItemId.get(itemId) ?? [];
                for (const v of itemVotes) {
                  votes.push({ ...v, client: clientSlug });
                }
              }

              const built = buildDirectBodyOutput({
                state: 'CA',
                clientSlug,
                bodyName: `${unit.jurisdictionName} ${entry.bodyName}`.trim(),
                jurisdictionKey: unit.jurisdictionKey,
                officeTypeIds: unit.officeTypeIds,
                officialHosts: [],
                fallbackSourceUrl: null,
                items,
                votes,
                aliases: caAliases,
                holders: unit.holders,
                allowed: unit.allowed,
                checkedAt,
                today: ctx.today,
                sort: caSort,
              });
              if (built !== null) {
                caSort += 1;
                pushStateBody('CA', built);
              }
            }

            nextCursorState = {
              ...nextCursorState,
              [spec.stateField]: {
                lastModified: read.snapshot.cursor.lastModified,
                commitSha: read.snapshot.cursor.commitSha,
                offset: read.snapshot.cursor.offset,
                newestVoteDate: read.snapshot.cursor.newestVoteDate,
                contentSha256: read.snapshot.contentSha256,
              },
            };
            cursorChanged = true;
          } else if (read.kind === 'failed' || read.kind === 'refused') {
            ctx.log.warn('records_local.ca_votes_skipped', {
              kind: read.kind,
              dataset: spec.kind,
              reason: read.reason,
            });
          }
        } catch (error) {
          ctx.log.warn('records_local.ca_votes_error', {
            dataset: spec.kind,
            error: error instanceof Error ? error.name : 'unknown',
          });
        }
      }
    }
  }

  return {
    byState,
    nextCursorState: cursorChanged ? nextCursorState : null,
  };
}
