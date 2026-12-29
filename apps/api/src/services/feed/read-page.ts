import { posts, users, visiblePost, visibleUser } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  FEED_CONSTANTS,
  OfficeTypeSchema,
  encodeFeedCursor,
  officeItemKey,
  reasonLabelKey,
  soleRunOf,
} from '@citizenrun/shared';
import type {
  CandidacyView,
  ElectionView,
  FeedItem,
  FeedPage,
  FeedReasonView,
  FeedSnapshotItem,
  OfficeSummary,
  OfficeType,
  PersonSummary,
  PostView,
  RepostEntry,
  ResultView,
  SuggestionView,
  UserSummary,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  loadCandidacyViews,
  loadElectionViews,
  loadOfficeSummaries,
  loadPersonSummaries,
  loadResultViews,
} from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { loadPostViews } from '../posts/post-view.ts';
import type { PostViewCtx } from '../posts/post-view.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import type { FeedDeps, FeedSnapshotRow } from './build-snapshot.ts';
import { loadFeaturedOffices } from './featured-person.ts';
import type { FeaturedOffice } from './featured-person.ts';
import { filedCounts, storyCountKey, storySeatsUp } from './read-page-facts.ts';
import type { StoryRef } from './read-page-facts.ts';
import { newestStageResults } from './sources/stage-result.ts';
import { buildSuggestionViews } from './suggestion-views.ts';
import type { SuggestionTargetRef } from './suggestion-views.ts';

// L-feed-page (D-532): reads one page of a stored snapshot. What the viewer hid and which posts they
// may see is read for the whole window. The other facts are read, with one call per loader and per
// fact, for the shortest stretch that can fill the page, and once more for the rest of the window
// when that stretch did not, so the number of statements does not grow with the page. An item that
// may no longer show is dropped here. Nothing is logged: no key, cursor, position or arm leaves
// this file.

const REPOSTS_SHOWN = 3; // FeedItem repost: reposts holds at most 3
const WINDOW_FACTOR = 3; // at most 3 * limit items consumed per call
const AT = '@';

type ReasonParams = FeedReasonView['params'];

/** What a page is read with; `record` is made before the transaction opens. */
export type FeedReadContext = CivicReadContext & Pick<PostViewCtx, 'record'>;

/** What decides about most items, read for the whole window at once. */
type Visibility = {
  hidden: ReadonlySet<string>;
  /** The posts that pass visiblePost(viewer). */
  posts: ReadonlySet<string>;
};

/** Everything a stretch of the window needs, read before it is walked. */
type Hydrated = {
  hidden: ReadonlySet<string>;
  posts: ReadonlyMap<string, PostView>;
  offices: ReadonlyMap<string, OfficeSummary>;
  /** The run-against offices of the window, each with the holder its card names. */
  featured: ReadonlyMap<string, FeaturedOffice>;
  people: ReadonlyMap<string, PersonSummary>;
  elections: ReadonlyMap<string, ElectionView>;
  results: ReadonlyMap<string, ResultView>;
  candidacies: ReadonlyMap<string, CandidacyView>;
  lastResultIds: ReadonlyMap<string, string>;
  reportedCandidacies: ReadonlySet<string>;
  filed: ReadonlyMap<string, number | null>;
  stories: ReadonlyMap<string, number | null>;
  officeTypes: ReadonlyMap<string, OfficeType>;
  suggestions: ReadonlyMap<string, SuggestionView>;
  userNames: ReadonlyMap<string, UserSummary>;
  officeTitles: ReadonlyMap<string, string>;
  districtNames: ReadonlyMap<string, string>;
  issueNames: ReadonlyMap<string, string>;
};

/** The ids a stretch of the window names, gathered in one pass. */
type WindowIds = {
  keys: Set<string>;
  postIds: Set<string>;
  officeIds: Set<string>;
  personIds: Set<string>;
  runAgainstOfficeIds: Set<string>;
  electionIds: Set<string>;
  resultIds: Set<string>;
  candidacyIds: Set<string>;
  stories: StoryRef[];
  officeTypeIds: Set<string>;
  targets: SuggestionTargetRef[];
  reasonUserIds: Set<string>;
  reasonOfficeIds: Set<string>;
  reasonDistrictIds: Set<string>;
  reasonIssueIds: Set<string>;
};

function emptyIds(): WindowIds {
  return {
    keys: new Set(),
    postIds: new Set(),
    officeIds: new Set(),
    personIds: new Set(),
    runAgainstOfficeIds: new Set(),
    electionIds: new Set(),
    resultIds: new Set(),
    candidacyIds: new Set(),
    stories: [],
    officeTypeIds: new Set(),
    targets: [],
    reasonUserIds: new Set(),
    reasonOfficeIds: new Set(),
    reasonDistrictIds: new Set(),
    reasonIssueIds: new Set(),
  };
}

function targetKey(targetType: string, targetId: string): string {
  return `${targetType}:${targetId}`;
}

/** The id a suggestion view names. */
function viewTargetId(view: SuggestionView): string {
  switch (view.targetType) {
    case 'user':
      return view.user.id;
    case 'person':
      return view.person.id;
    case 'office':
      return view.office.id;
  }
}

/** The office the reason label of an item names: its reason_ref office, or a deadline card's office. */
function reasonOfficeId(item: FeedSnapshotItem): string | null {
  if (item.reason_ref?.type === 'office') {
    return item.reason_ref.id;
  }
  return item.type === 'deadline' ? item.ref.office_id : null;
}

/** Adds the ids one stored item names to the sets. */
function collect(item: FeedSnapshotItem, ids: WindowIds): void {
  ids.keys.add(item.key);
  switch (item.type) {
    case 'post':
    case 'office_share':
      ids.postIds.add(item.ref.post_id);
      break;
    case 'repost':
      ids.postIds.add(item.ref.post_id);
      for (const id of item.ref.repost_ids) {
        ids.postIds.add(id);
      }
      break;
    case 'run_against':
      ids.officeIds.add(item.ref.office_id);
      ids.runAgainstOfficeIds.add(item.ref.office_id);
      if (item.ref.person_id !== null) {
        ids.personIds.add(item.ref.person_id);
      }
      break;
    case 'sleeper_win':
    case 'results':
      ids.officeIds.add(item.ref.office_id);
      ids.resultIds.add(item.ref.result_id);
      break;
    case 'deadline':
      ids.officeIds.add(item.ref.office_id);
      ids.electionIds.add(item.ref.election_id);
      break;
    case 'new_filing':
      ids.officeIds.add(item.ref.office_id);
      ids.candidacyIds.add(item.ref.candidacy_id);
      break;
    case 'issue_spotlight':
    case 'paid_offices':
      for (const id of item.ref.office_ids) {
        ids.officeIds.add(id);
        ids.keys.add(officeItemKey(id));
      }
      break;
    case 'nationwide_story':
      for (const id of item.ref.office_ids) {
        ids.officeIds.add(id);
        ids.keys.add(officeItemKey(id));
      }
      ids.officeTypeIds.add(item.ref.office_type_id);
      ids.stories.push({
        officeTypeId: item.ref.office_type_id,
        electionYear: item.ref.election_year,
        states: item.ref.states,
      });
      break;
    case 'suggested_follows':
      for (const target of item.ref.targets) {
        ids.targets.push({ targetType: target.type, targetId: target.id });
        if (target.type === 'person') {
          ids.personIds.add(target.id);
        }
      }
      break;
    case 'set_location':
    case 'confirm_districts':
      break;
  }
  switch (reasonLabelKey(item.reason, item.type, item.reason_ref)) {
    case 'feed:why.followUser':
      if (item.reason_ref !== null) {
        ids.reasonUserIds.add(item.reason_ref.id);
      }
      break;
    case 'feed:why.followPerson':
      if (item.reason_ref !== null) {
        ids.personIds.add(item.reason_ref.id);
      }
      break;
    case 'feed:why.followOffice':
    case 'feed:why.deadline': {
      const officeId = reasonOfficeId(item);
      if (officeId !== null) {
        ids.reasonOfficeIds.add(officeId);
      }
      break;
    }
    case 'feed:why.district':
      if (item.reason_ref !== null) {
        ids.reasonDistrictIds.add(item.reason_ref.id);
      }
      break;
    case 'feed:why.issue':
      if (item.reason_ref !== null) {
        ids.reasonIssueIds.add(item.reason_ref.id);
      }
      break;
    case 'feed:why.state':
    case 'feed:why.explore':
    case 'feed:why.suggestions':
    case 'feed:why.setLocation':
    case 'feed:why.popular':
      break;
  }
}

const vp = alias(posts, 'vp');
const vau = alias(users, 'vau');
const vru = alias(users, 'vru');

/** The ids of the window's posts that still pass visiblePost(viewer). */
async function visiblePostIds(
  tx: Tx,
  viewerId: string,
  ids: ReadonlySet<string>,
): Promise<Set<string>> {
  if (ids.size === 0) {
    return new Set();
  }
  // index: posts_pkey; users_pkey
  const rows = await tx.execute<{ id: string }>(
    sql`select ${vp.id} as id
        from ${posts} ${vp}
        join ${users} ${vau} on ${vau.id} = ${vp.authorId}
        where ${vp.id} = any(${sql.param([...ids])}::uuid[]) and ${visiblePost(viewerId, vp, vau)}`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * The ids of the reason users the viewer may still see (visibleUser: active, no block either way).
 * A reason names a user only through a current row that passes the rule (INV-31); any other is
 * left out, and its reason resolves with no name.
 */
async function visibleReasonUserIds(
  tx: Tx,
  viewerId: string,
  ids: ReadonlySet<string>,
): Promise<string[]> {
  if (ids.size === 0) {
    return [];
  }
  // index: users_pkey; blocks primary key both ways
  const rows = await tx.execute<{ id: string }>(
    sql`select ${vru.id} as id
        from ${users} ${vru}
        where ${vru.id} = any(${sql.param([...ids])}::uuid[]) and ${visibleUser(viewerId, vru)}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

async function hiddenKeys(
  tx: Tx,
  viewerId: string,
  keys: ReadonlySet<string>,
): Promise<Set<string>> {
  if (keys.size === 0) {
    return new Set();
  }
  // index: feed_hides primary key
  const rows = await tx.execute<{ item_key: string }>(
    sql`select item_key from feed_hides
        where user_id = ${viewerId}::uuid and item_key = any(${sql.param([...keys])}::text[])`,
    'objects',
  );
  return new Set(rows.map((row) => row.item_key));
}

async function openReportedCandidacies(tx: Tx, ids: ReadonlySet<string>): Promise<Set<string>> {
  if (ids.size === 0) {
    return new Set();
  }
  // index: reports_target
  const rows = await tx.execute<{ target_id: string }>(
    sql`select distinct target_id from reports
        where target_type = 'candidacy' and status = 'open'
          and target_id = any(${sql.param([...ids])}::uuid[])`,
    'objects',
  );
  return new Set(rows.map((row) => row.target_id));
}

async function loadOfficeTypes(tx: Tx, ids: ReadonlySet<string>): Promise<Map<string, OfficeType>> {
  const found = new Map<string, OfficeType>();
  if (ids.size === 0) {
    return found;
  }
  // index: office_types primary key
  const rows = await tx.execute(
    sql`select id, name, level, illustration, electorate from office_types
        where id = any(${sql.param([...ids])}::text[])`,
    'objects',
  );
  for (const row of rows) {
    const type = OfficeTypeSchema.parse(row);
    found.set(type.id, type);
  }
  return found;
}

/** `id -> name` (or title) of the rows of one table; the table and column are fixed by the caller. */
async function namesOf(
  tx: Tx,
  query: (ids: string[]) => SQL,
  ids: ReadonlySet<string>,
): Promise<Map<string, string>> {
  if (ids.size === 0) {
    return new Map();
  }
  const rows = await tx.execute<{ id: string; name: string }>(query([...ids]), 'objects');
  return new Map(rows.map((row) => [row.id, row.name]));
}

function idsOf(items: readonly FeedSnapshotItem[]): WindowIds {
  const ids = emptyIds();
  for (const item of items) {
    collect(item, ids);
  }
  return ids;
}

/** False for an item that toFeedItem drops for what is hidden or for its posts, whatever else is read. */
function mayShow(item: FeedSnapshotItem, visibility: Visibility): boolean {
  if (visibility.hidden.has(item.key)) {
    return false;
  }
  if (item.type === 'post' || item.type === 'office_share') {
    return visibility.posts.has(item.ref.post_id);
  }
  return (
    item.type !== 'repost' ||
    (visibility.posts.has(item.ref.post_id) &&
      item.ref.repost_ids.some((id) => visibility.posts.has(id)))
  );
}

/** How many items from the start of the window hold `limit` that may show; all of it when fewer do. */
function firstStretch(
  window: readonly FeedSnapshotItem[],
  limit: number,
  visibility: Visibility,
): number {
  let found = 0;
  for (const [index, item] of window.entries()) {
    found += mayShow(item, visibility) ? 1 : 0;
    if (found === limit) {
      return index + 1;
    }
  }
  return window.length;
}

/** Reads every other fact a stretch needs, a fixed number of statements whatever its size. */
async function hydrate(
  tx: Tx,
  viewerId: string,
  ids: WindowIds,
  visibility: Visibility,
  now: Date,
  civic: FeedReadContext,
): Promise<Hydrated> {
  const { hidden } = visibility;
  const visibleIds = [...ids.postIds].filter((id) => visibility.posts.has(id));
  const postViews = await loadPostViews(tx, viewerId, visibleIds, {
    media: civic.media,
    now,
    log: civic.log,
    record: civic.record,
  });
  const officeViews =
    ids.officeIds.size === 0
      ? new Map<string, OfficeSummary>()
      : await loadOfficeSummaries(tx, { ids: [...ids.officeIds], viewerId, now, ctx: civic });
  // The holder is read again with the office, never taken from the stored item: a snapshot outlives
  // the day a holder's term ends, and the day the seat stops naming them (D-1111).
  const featured = await loadFeaturedOffices(tx, {
    offices: [...ids.runAgainstOfficeIds].flatMap((id) => officeViews.get(id) ?? []),
    viewerId,
    now,
    ctx: civic,
  });
  const people =
    ids.personIds.size === 0
      ? new Map<string, PersonSummary>()
      : await loadPersonSummaries(tx, { ids: [...ids.personIds], viewerId, now, ctx: civic });
  const stage = await newestStageResults(tx, [...ids.runAgainstOfficeIds]);
  const lastResultIds = new Map([...stage].map(([officeId, row]) => [officeId, row.resultId]));
  const results = await loadResultViews(tx, {
    ids: [...ids.resultIds, ...lastResultIds.values()],
    log: civic.log,
  });
  const elections = await loadElectionViews(tx, { ids: [...ids.electionIds], now, ctx: civic });
  const candidacies = await loadCandidacyViews(tx, {
    ids: [...ids.candidacyIds],
    viewerId,
    now,
    ctx: civic,
  });
  const reportedCandidacies = await openReportedCandidacies(tx, ids.candidacyIds);
  const filed = await filedCounts(tx, [...ids.candidacyIds]);
  const stories = await storySeatsUp(tx, ids.stories);
  const officeTypes = await loadOfficeTypes(tx, ids.officeTypeIds);
  const suggestionViews = await buildSuggestionViews(tx, viewerId, ids.targets, now, civic);
  const suggestions = new Map(
    suggestionViews.map((view) => [targetKey(view.targetType, viewTargetId(view)), view]),
  );
  const reasonUserIds = await visibleReasonUserIds(tx, viewerId, ids.reasonUserIds);
  const userNames = await loadUserSummaries(tx, viewerId, reasonUserIds, {
    media: civic.media,
    now,
  });
  // index: offices_pkey
  const officeTitles = await namesOf(
    tx,
    (list) => sql`select id, title as name from offices where id = any(${sql.param(list)}::uuid[])`,
    ids.reasonOfficeIds,
  );
  // index: districts_pkey
  const districtNames = await namesOf(
    tx,
    (list) => sql`select id, name from districts where id = any(${sql.param(list)}::uuid[])`,
    ids.reasonDistrictIds,
  );
  // index: issues_pkey
  const issueNames = await namesOf(
    tx,
    (list) => sql`select id, name from issues where id = any(${sql.param(list)}::text[])`,
    ids.reasonIssueIds,
  );
  return {
    hidden,
    posts: postViews,
    offices: officeViews,
    featured,
    people,
    elections,
    results,
    candidacies,
    lastResultIds,
    reportedCandidacies,
    filed,
    stories,
    officeTypes,
    suggestions,
    userNames,
    officeTitles,
    districtNames,
    issueNames,
  };
}

/** The reason view of one item: its label key, and only the param that label uses. */
function reasonView(item: FeedSnapshotItem, facts: Hydrated): FeedReasonView {
  const labelKey = reasonLabelKey(item.reason, item.type, item.reason_ref);
  const params: ReasonParams = { name: null, office: null, place: null, state: null, issue: null };
  const refId = item.reason_ref?.id ?? null;
  switch (labelKey) {
    case 'feed:why.followUser': {
      const user = refId === null ? undefined : facts.userNames.get(refId);
      params.name = user === undefined ? null : (user.name ?? AT + user.handle);
      break;
    }
    case 'feed:why.followPerson':
      params.name = refId === null ? null : (facts.people.get(refId)?.name ?? null);
      break;
    case 'feed:why.followOffice':
    case 'feed:why.deadline': {
      const officeId = reasonOfficeId(item);
      params.office = officeId === null ? null : (facts.officeTitles.get(officeId) ?? null);
      break;
    }
    case 'feed:why.district':
      params.place = refId === null ? null : (facts.districtNames.get(refId) ?? null);
      break;
    case 'feed:why.state':
      params.state = refId;
      break;
    case 'feed:why.issue':
      params.issue = refId === null ? null : (facts.issueNames.get(refId) ?? null);
      break;
    case 'feed:why.explore':
    case 'feed:why.suggestions':
    case 'feed:why.setLocation':
    case 'feed:why.popular':
      break;
  }
  return { code: item.reason, labelKey, params };
}

/** A current, non-retired office, or null. */
function liveOffice(facts: Hydrated, officeId: string): OfficeSummary | null {
  const office = facts.offices.get(officeId);
  return office === undefined || office.retiredAt !== null ? null : office;
}

/** A carousel's members in stored order, minus retired offices and members hidden one by one. */
function carouselOffices(facts: Hydrated, officeIds: readonly string[]): OfficeSummary[] {
  const kept: OfficeSummary[] = [];
  for (const id of officeIds) {
    const office = liveOffice(facts, id);
    if (office !== null && !facts.hidden.has(officeItemKey(id))) {
      kept.push(office);
    }
  }
  return kept;
}

type Common = Pick<FeedItem, 'id' | 'key' | 'position' | 'snapshotId' | 'reason' | 'explore'>;

/** The FeedItem of one stored item, or null when it may no longer show. */
function toFeedItem(item: FeedSnapshotItem, common: Common, facts: Hydrated): FeedItem | null {
  if (facts.hidden.has(item.key)) {
    return null;
  }
  const minOffices = FEED_CONSTANTS.carouselMinOffices;
  switch (item.type) {
    case 'post':
    case 'office_share': {
      const post = facts.posts.get(item.ref.post_id);
      // A share whose thing left the record leaves the feeds, its author's too.
      if (post === undefined || post.shared?.state === 'gone') {
        return null;
      }
      return { ...common, type: post.kind === 'share' ? 'share' : item.type, post };
    }
    case 'repost': {
      const original = facts.posts.get(item.ref.post_id);
      if (original === undefined) {
        return null;
      }
      const visible = item.ref.repost_ids.flatMap((id) => {
        const view = facts.posts.get(id);
        return view === undefined ? [] : [view];
      });
      if (visible.length === 0) {
        return null;
      }
      const reposts: RepostEntry[] = visible.slice(0, REPOSTS_SHOWN).map((view) => ({
        id: view.id,
        author: view.author,
        note: view.caption,
        createdAt: view.createdAt,
      }));
      return { ...common, type: 'repost', original, reposts, repostCount: visible.length };
    }
    case 'run_against': {
      const office = liveOffice(facts, item.ref.office_id);
      if (office === null) {
        return null;
      }
      if (item.ref.person_id !== null) {
        const person = facts.people.get(item.ref.person_id);
        if (person === undefined || person.retiredAt !== null) {
          return null;
        }
      }
      const resultId = facts.lastResultIds.get(item.ref.office_id);
      const lastResult = resultId === undefined ? null : (facts.results.get(resultId) ?? null);
      const shown = facts.featured.get(office.id) ?? {
        office,
        featuredPerson: office.featuredOfficeholder,
      };
      return { ...common, type: 'run_against', ...shown, lastResult };
    }
    case 'sleeper_win': {
      const office = liveOffice(facts, item.ref.office_id);
      const result = facts.results.get(item.ref.result_id);
      if (office === null || result === undefined) {
        return null;
      }
      // The row may have changed since: a race of which nothing can be said has no card.
      if (item.ref.sleeper === 'uncontested' && soleRunOf(result) === null) {
        return null;
      }
      return { ...common, type: 'sleeper_win', office, sleeper: item.ref.sleeper, result };
    }
    case 'results': {
      const office = liveOffice(facts, item.ref.office_id);
      const result = facts.results.get(item.ref.result_id);
      if (office === null || result === undefined) {
        return null;
      }
      return { ...common, type: 'results', office, result };
    }
    case 'deadline': {
      const office = liveOffice(facts, item.ref.office_id);
      const election = facts.elections.get(item.ref.election_id);
      if (office === null || election === undefined) {
        return null;
      }
      return {
        ...common,
        type: 'deadline',
        office,
        election,
        trigger: item.ref.trigger,
        pinned: item.ref.pinned,
      };
    }
    case 'new_filing': {
      const office = liveOffice(facts, item.ref.office_id);
      const candidacy = facts.candidacies.get(item.ref.candidacy_id);
      if (
        office === null ||
        candidacy === undefined ||
        facts.reportedCandidacies.has(item.ref.candidacy_id)
      ) {
        return null;
      }
      const filedCount = facts.filed.get(item.ref.candidacy_id) ?? null;
      return { ...common, type: 'new_filing', office, candidacy, filedCount };
    }
    case 'issue_spotlight': {
      const offices = carouselOffices(facts, item.ref.office_ids);
      if (offices.length < minOffices) {
        return null;
      }
      return {
        ...common,
        type: 'issue_spotlight',
        issueId: item.ref.issue_id,
        scope: item.ref.scope,
        offices,
      };
    }
    case 'paid_offices': {
      const offices = carouselOffices(facts, item.ref.office_ids);
      if (offices.length < minOffices) {
        return null;
      }
      return {
        ...common,
        type: 'paid_offices',
        scope: item.ref.scope,
        thresholdCents: FEED_CONSTANTS.sources.paidMinAnnualCents,
        offices,
      };
    }
    case 'nationwide_story': {
      const offices = carouselOffices(facts, item.ref.office_ids);
      const officeType = facts.officeTypes.get(item.ref.office_type_id);
      if (offices.length < minOffices || officeType === undefined) {
        return null;
      }
      return {
        ...common,
        type: 'nationwide_story',
        officeType,
        electionYear: item.ref.election_year,
        states: [...item.ref.states],
        offices,
        seatsUp:
          facts.stories.get(storyCountKey(item.ref.office_type_id, item.ref.election_year)) ?? null,
        // That no filing is on file proves nothing: how many seats nobody filed for is not known.
        unfiledSeats: null,
      };
    }
    case 'suggested_follows': {
      const suggestions = item.ref.targets.flatMap((target) => {
        const view = facts.suggestions.get(targetKey(target.type, target.id));
        return view === undefined ? [] : [view];
      });
      return suggestions.length === 0
        ? null
        : { ...common, type: 'suggested_follows', suggestions };
    }
    case 'set_location':
    case 'confirm_districts':
      return { ...common, type: item.type };
  }
}

/**
 * One page of a stored snapshot from `offset` (L-feed-page): at most `limit` items, consuming at
 * most three times `limit` stored items. Writes the page's feature rows when the snapshot logs
 * features and `feed_features_on` is on.
 */
export async function readFeedPage(
  tx: Tx,
  viewer: { id: string },
  snapshot: FeedSnapshotRow,
  offset: number,
  limit: number,
  now: Date,
  deps: FeedDeps,
  civic: FeedReadContext,
): Promise<FeedPage> {
  // 1. Window.
  const window = snapshot.items.slice(offset, offset + WINDOW_FACTOR * limit);

  // 2. What decides about most of its items.
  const named = idsOf(window);
  const visibility: Visibility = {
    hidden: await hiddenKeys(tx, viewer.id, named.keys),
    posts: await visiblePostIds(tx, viewer.id, named.postIds),
  };
  const split = firstStretch(window, limit, visibility);

  // 3. Read and walk in order the stretch that can fill the page, then the rest when it did not.
  const items: FeedItem[] = [];
  const returned: FeedSnapshotItem[] = [];
  let consumed = 0;
  for (const stretch of [window.slice(0, split), window.slice(split)]) {
    if (items.length >= limit || stretch.length === 0) {
      break;
    }
    const ids = idsOf(stretch.filter((item) => mayShow(item, visibility)));
    const facts = await hydrate(tx, viewer.id, ids, visibility, now, civic);
    for (const item of stretch) {
      if (items.length >= limit) {
        break;
      }
      const position = offset + consumed;
      consumed += 1;
      const built = toFeedItem(
        item,
        {
          id: `${snapshot.id}:${String(position)}`,
          key: item.key,
          position,
          snapshotId: snapshot.id,
          reason: reasonView(item, facts),
          explore: item.explore,
        },
        facts,
      );
      if (built !== null) {
        items.push(built);
        returned.push(item);
      }
    }
  }

  // 4. The next cursor; at the end of the snapshot the next request builds a continuation.
  const nextCursor = encodeFeedCursor({ s: snapshot.id, o: offset + consumed });

  // 5. Feature rows for the items actually returned (D-402).
  const logged = returned.flatMap((item) =>
    item.features === null ? [] : [{ key: item.key, features: item.features }],
  );
  if (snapshot.logFeatures && logged.length > 0 && (await deps.isFlagOn('feed_features_on'))) {
    // created_at is the snapshot's, so a second fetch of the page writes nothing. A snapshot
    // sampled before the viewer turned personalize off logs nothing more (L-feed-log-features):
    // consent is read now, and the share lock waits for a PATCH /me that holds the row.
    await tx.execute(
      sql`insert into feed_features (snapshot_id, item_key, user_id, arm, model_version, features, created_at)
          select fs.id, v.key, fs.user_id, fs.arm, fs.model_version, v.features, fs.created_at
          from feed_snapshots fs
          join users u on u.id = fs.user_id
          cross join jsonb_to_recordset(${JSON.stringify(logged)}::jsonb) as v(key text, features jsonb)
          where fs.id = ${snapshot.id}::uuid
            and u.personalize
          for share of u
          on conflict do nothing`,
    );
  }

  // 6. The page.
  return {
    items,
    nextCursor,
    snapshotId: snapshot.id,
    snapshotCreatedAt: snapshot.createdAt.toISOString(),
    endOfFeed: false,
  };
}
