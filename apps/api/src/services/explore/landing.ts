import { posts, users, visiblePost } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { LANDING_OFFICES_MAX, LANDING_STRIP_MAX, localDateTimeIn } from '@citizenrun/shared';
import type { LandingHighlights, LandingStripItem, OfficeSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import { createLastGood } from '../../lib/last-good.ts';
import type { LastGood } from '../../lib/last-good.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { isDatabaseBusy } from '../../lib/sql-state.ts';
import { civicReadContextOf, loadCandidacyViews, loadOfficeSummaries } from '../civic/loaders.ts';
import { loadPostViews } from '../posts/post-view.ts';
import { degradedReadsOf } from '../usage/degraded-reads.ts';
import { candidateStreamPage } from './candidate-stream.ts';
import { NO_HOME } from './home-districts.ts';
import { officeToKeep } from './kept-office.ts';
import { postStreamPage } from './post-stream.ts';

// E-EXP-07 (D-1088): a few offices whose filing closes soon, and a strip of public posts, filled up
// with candidates who are running. Only ids are kept between requests: what is public is asked again
// for each answer, so a post that is held or removed, an author who is suspended or a candidacy that
// is reported is gone from the next one. While the database is too busy to say so, the strip is empty
// and the offices are the last ones read.

export const LANDING_OFFICES_KEEP_MS = 3_600_000;
export const LANDING_STRIP_KEEP_MS = 300_000;
/** How long after a failed read the ids are read again. */
export const LANDING_IDS_RETRY_MS = 60_000;
export const LANDING_DEADLINE_MIN_DAYS = 7;
export const LANDING_DEADLINE_MAX_DAYS = 120;

const PER_STATE = 2;
const TODAY_ZONE = 'Pacific/Pago_Pago';

/**
 * Seats a voter can hold with no professional licence: councils, boards, mayors and legislatures. The
 * data has no such fact, so nothing says it on a card; this only chooses which offices are shown.
 */
export const LANDING_OFFICE_TYPES = [
  'city-council',
  'community-college-board',
  'county-commission',
  'fire-district-board',
  'hospital-district-board',
  'mayor',
  'public-power-board',
  'school-board',
  'soil-water-conservation-board',
  'state-education-board',
  'state-house',
  'state-senate',
  'township-board',
  'transit-board',
  'university-regent',
  'water-district-board',
] as const;

/** Kinds of office few visitors could run for: they need a law degree, or no filing fills them. */
const LANDING_NEVER_TYPES = [
  'attorney-general',
  'district-attorney',
  'party-committee',
  'party-precinct-committee',
  'state-appellate-judge',
  'trial-judge',
  'us-president',
  'us-vice-president',
] as const;

/** A stored requirement that names a licence, a bar admission or a certificate leaves the office out. */
const LICENCE_WORDS =
  '(licen[sc]|attorney|lawyer|admitted to (the )?(practice|bar)|state bar|certifi)';

type Pick = { id: string; state: string; officeTypeId: string };

/** The offices of the next deadlines, at most two a state, soonest first. */
async function nearDeadline(deps: Deps, now: Date): Promise<Pick[]> {
  const today = localDateTimeIn(TODAY_ZONE, now).date;
  // index: offices_state_deadline
  return deps.db.execute<Pick>(
    sql`select t.id, t.state::text as state, t.office_type_id as "officeTypeId"
        from state_rules s
        cross join lateral (
          select o.id, o.state, o.office_type_id, o.next_filing_deadline
          from offices o
          where o.state = s.state and o.retired_at is null and o.next_filing_deadline is not null
            and o.next_filing_deadline
                between ${today}::date + ${LANDING_DEADLINE_MIN_DAYS}::int
                    and ${today}::date + ${LANDING_DEADLINE_MAX_DAYS}::int
            and not o.placeholder and o.retention_only is not true
            and o.pay_annual_cents > 0
            and o.office_type_id = any(${sql.param([...LANDING_OFFICE_TYPES])}::text[])
            and (o.eligibility is null or o.eligibility::text !~* ${LICENCE_WORDS})
          order by o.next_filing_deadline, o.id
          limit ${PER_STATE}
        ) t
        order by t.next_filing_deadline, t.id`,
    'objects',
  );
}

/**
 * The one office shown while nothing closes soon: of the deadlines still ahead, the first that leaves
 * time to file, of a kind anyone can run for where there is one.
 */
async function laterDeadline(deps: Deps, now: Date): Promise<Pick[]> {
  const today = localDateTimeIn(TODAY_ZONE, now).date;
  const open = sql`o.office_type_id = any(${sql.param([...LANDING_OFFICE_TYPES])}::text[])`;
  const inTime = sql`o.next_filing_deadline >= ${today}::date + ${LANDING_DEADLINE_MIN_DAYS}::int`;
  // index: offices_state_deadline
  return deps.db.execute<Pick>(
    sql`select o.id, o.state::text as state, o.office_type_id as "officeTypeId"
        from offices o
        where o.state in (select s.state from state_rules s) and o.retired_at is null
          and o.next_filing_deadline > ${today}::date
          and not o.placeholder and o.retention_only is not true
          and o.pay_annual_cents > 0
          and o.office_type_id <> all(${sql.param([...LANDING_NEVER_TYPES])}::text[])
          and (o.eligibility is null or o.eligibility::text !~* ${LICENCE_WORDS})
        order by (${inTime}) desc, (${open}) desc, o.next_filing_deadline, o.id
        limit 1`,
    'objects',
  );
}

/** At most `max` of the rows, in order: first one of each state and type, then one of each state, then any. */
export function variedPicks(rows: readonly Pick[], max: number): string[] {
  const chosen = new Map<string, Pick>();
  const tests: ((row: Pick) => boolean)[] = [
    (row) =>
      [...chosen.values()].every(
        (other) => other.state !== row.state && other.officeTypeId !== row.officeTypeId,
      ),
    (row) => [...chosen.values()].every((other) => other.state !== row.state),
    () => true,
  ];
  for (const test of tests) {
    for (const row of rows) {
      if (chosen.size < max && !chosen.has(row.id) && test(row)) {
        chosen.set(row.id, row);
      }
    }
  }
  return rows.filter((row) => chosen.has(row.id)).map((row) => row.id);
}

type StripIds = { posts: string[]; candidates: { id: string; officeId: string }[] };

async function stripIds(deps: Deps, now: Date): Promise<StripIds> {
  const nation = { scope: 'nation' as const, state: null, issueIds: [] };
  const found = await postStreamPage(deps.db, null, NO_HOME, nation, null, LANDING_STRIP_MAX, now);
  const candidates = await candidateStreamPage(
    deps.db,
    NO_HOME,
    { ...nation, excludeViewerDistricts: false, excludeStates: [] },
    null,
    LANDING_STRIP_MAX,
    localDateTimeIn(TODAY_ZONE, now).date,
  );
  return {
    posts: found.map((row) => row.id),
    candidates: candidates.map(({ id, officeId }) => ({ id, officeId })),
  };
}

const keptPost = alias(posts, 'p');
const keptAuthor = alias(users, 'au');

/** The ids among `ids` of posts a visitor may still see. */
async function stillPublicPosts(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  // index: posts_pkey, users_pkey
  const rows = await db.execute<{ id: string }>(
    sql`select ${keptPost.id} as id from ${posts} ${keptPost}
        join ${users} ${keptAuthor} on ${keptAuthor.id} = ${keptPost.authorId}
        where ${keptPost.id} = any(${sql.param([...ids])}::uuid[])
          and ${visiblePost(null, keptPost, keptAuthor)}`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}

/** The ids among `ids` of candidacies the candidate stream would still offer. */
async function stillRunning(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  // index: candidacies_pkey, people_pkey, reports_target
  const rows = await db.execute<{ id: string }>(
    sql`select c.id from candidacies c
        join people p on p.id = c.person_id
        where c.id = any(${sql.param([...ids])}::uuid[])
          and c.status not in ('withdrawn', 'disqualified', 'won', 'lost')
          and p.retired_at is null and p.merged_into is null and not p.roster_only
          and not exists (select 1 from reports r where r.target_type = 'candidacy'
                          and r.target_id = c.id and r.status = 'open')`,
    'objects',
  );
  return new Set(rows.map((row) => row.id));
}

function landingFailed(deps: Deps, part: 'offices' | 'strip', error: unknown, now: Date): void {
  deps.logger.warn('explore.landing_failed', { part, errorClass: errorClassOf(error) });
  degradedReadsOf(deps).note('landing_failed', now);
}

/** What was read, and the instant (epoch ms) from which it is read again. */
type KeptValue<T> = { value: T; staleAt: number };
type Kept<T> = { get(now: Date): Promise<KeptValue<T>> };

/**
 * Keeps one read for `keepMs`; two requests that miss together share it. A read that fails answers
 * the last value (or `empty`) and is tried again after a minute.
 */
function kept<T>(
  deps: Deps,
  part: 'offices' | 'strip',
  keepMs: number,
  empty: T,
  read: (now: Date) => Promise<T>,
): Kept<T> {
  let last = empty;
  let entry: { staleAt: number; answer: Promise<KeptValue<T>> } | null = null;
  const readAt = async (now: Date): Promise<KeptValue<T>> => {
    try {
      last = await read(now);
      return { value: last, staleAt: now.getTime() + keepMs };
    } catch (error) {
      landingFailed(deps, part, error, now);
      return { value: last, staleAt: now.getTime() + LANDING_IDS_RETRY_MS };
    }
  };
  return {
    get(now) {
      if (entry === null || now.getTime() >= entry.staleAt) {
        const made = { staleAt: now.getTime() + keepMs, answer: readAt(now) };
        void made.answer.then(({ staleAt }) => {
          made.staleAt = staleAt;
        });
        entry = made;
      }
      return entry.answer;
    },
  };
}

type Source = {
  offices: Kept<string[]>;
  strip: Kept<StripIds>;
  shownOffices: LastGood<OfficeSummary[]>;
};

// One source per deps object, so each app, and each test app, keeps its own ids.
const sources = new WeakMap<Deps, Source>();

function sourceOf(deps: Deps): Source {
  let source = sources.get(deps);
  if (source === undefined) {
    source = {
      offices: kept(deps, 'offices', LANDING_OFFICES_KEEP_MS, [], async (now) => {
        const soon = await nearDeadline(deps, now);
        return soon.length === 0
          ? (await laterDeadline(deps, now)).map((row) => row.id)
          : variedPicks(soon, LANDING_OFFICES_MAX);
      }),
      strip: kept(deps, 'strip', LANDING_STRIP_KEEP_MS, { posts: [], candidates: [] }, (now) =>
        stripIds(deps, now),
      ),
      shownOffices: createLastGood(
        deps,
        'explore.landing',
        (offices) => offices.map(officeToKeep),
        (now) => {
          degradedReadsOf(deps).note('last_good', now);
        },
      ),
    };
    sources.set(deps, source);
  }
  return source;
}

/**
 * The ids of the landing page's offices, the soonest deadline first, and the instant from which they are
 * chosen again. `GET /v1/landing` and the page the server writes both show these.
 */
export function landingOfficeIds(deps: Deps, now: Date): Promise<KeptValue<string[]>> {
  return sourceOf(deps).offices.get(now);
}

/** The strip's posts and candidates that are public now, asked again for each answer. */
async function stripItems(deps: Deps, now: Date): Promise<LandingStripItem[]> {
  const { value: strip } = await sourceOf(deps).strip.get(now);
  const ctx = civicReadContextOf(deps);
  const viewerId = null;
  const publicPosts = await stillPublicPosts(deps.db, strip.posts);
  const postIds = strip.posts.filter((id) => publicPosts.has(id));
  const views = await loadPostViews(deps.db, viewerId, postIds, { ...ctx, now });
  const shownPosts = postIds.flatMap((id): LandingStripItem[] => {
    const post = views.get(id);
    return post === undefined ? [] : [{ kind: 'post', post }];
  });
  // Candidates fill the places the posts leave.
  const running = await stillRunning(
    deps.db,
    strip.candidates.map((row) => row.id),
  );
  const wanted = strip.candidates
    .filter((row) => running.has(row.id))
    .slice(0, LANDING_STRIP_MAX - shownPosts.length);
  const candidacies = await loadCandidacyViews(deps.db, {
    ids: wanted.map((row) => row.id),
    viewerId,
    now,
    ctx,
  });
  const offices = await loadOfficeSummaries(deps.db, {
    ids: [...new Set(wanted.map((row) => row.officeId))],
    viewerId,
    now,
    ctx,
  });
  return [
    ...shownPosts,
    ...wanted.flatMap((row): LandingStripItem[] => {
      const candidacy = candidacies.get(row.id);
      const office = offices.get(row.officeId);
      return candidacy === undefined || office === undefined
        ? []
        : [{ kind: 'candidate', candidacy, office }];
    }),
  ];
}

/** E-EXP-07: the same for every caller, signed in or not; nothing in it depends on who asks. */
export async function landingHighlights(deps: Deps, now: Date): Promise<LandingHighlights> {
  const { value: officeIds } = await landingOfficeIds(deps, now);
  const offices = await sourceOf(deps).shownOffices.get('offices', now, async () => {
    const found = await loadOfficeSummaries(deps.db, {
      ids: officeIds,
      viewerId: null,
      now,
      ctx: civicReadContextOf(deps),
    });
    return officeIds.flatMap((id) => {
      const office = found.get(id);
      return office === undefined ? [] : [office];
    });
  });
  try {
    return { offices, strip: await stripItems(deps, now) };
  } catch (error) {
    if (!isDatabaseBusy(error)) {
      throw error;
    }
    landingFailed(deps, 'strip', error, now);
    return { offices, strip: [] };
  }
}
