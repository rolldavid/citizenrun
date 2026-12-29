import { LICENCE_WORDS, feedOpen, posts, users, visiblePost } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { LANDING_OFFICES_MAX, LANDING_STRIP_MAX, localDateTimeIn } from '@citizenrun/shared';
import type { LandingHighlights, LandingStripItem, OfficeSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Deps } from '../../deps.ts';
import { createLastGood } from '../../lib/last-good.ts';
import type { LastGood } from '../../lib/last-good.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { isDatabaseBusy } from '../../lib/sql-state.ts';
import { civicReadContextOf, loadCandidacyViews, loadOfficeSummaries } from '../civic/loaders.ts';
import { loadPostViews, postViewContextOf } from '../posts/post-view.ts';
import { degradedReadsOf } from '../usage/degraded-reads.ts';
import { mixedCandidatePage } from './candidate-stream.ts';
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
/** The same while nothing was read yet, as after a start: the page has nothing to show until then. */
export const LANDING_FIRST_RETRY_MS = 5_000;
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

type Pick = { id: string; state: string; officeTypeId: string };

/**
 * `with` parts for the paid offices whose filing deadline is in `range`, as `open_seats`. The deadline
 * and the pay are read as ids from an index each, so only the few offices in both are read themselves.
 */
function openSeats(range: SQL, kinds: SQL): SQL {
  return sql`with due as materialized (
      select o.id from state_rules s join offices o on o.state = s.state
      where o.retired_at is null and o.next_filing_deadline is not null and ${range}
    ), paid as materialized (
      select o.id from state_rules s join offices o on o.state = s.state
      where o.retired_at is null and o.pay_annual_cents > 0
    ), open_seats as (
      select o.id, o.state, o.office_type_id, o.next_filing_deadline
      from due join paid using (id) join offices o using (id)
      where not o.placeholder and o.retention_only is not true and ${kinds}
        and (o.eligibility is null or o.eligibility::text !~* ${LICENCE_WORDS})
    )`;
}

/** The offices of the next deadlines, at most two a state, soonest first. */
async function nearDeadline(deps: Deps, now: Date): Promise<Pick[]> {
  const today = localDateTimeIn(TODAY_ZONE, now).date;
  const range = sql`o.next_filing_deadline
    between ${today}::date + ${LANDING_DEADLINE_MIN_DAYS}::int
        and ${today}::date + ${LANDING_DEADLINE_MAX_DAYS}::int`;
  const kinds = sql`o.office_type_id = any(${sql.param([...LANDING_OFFICE_TYPES])}::text[])`;
  // index: offices_state_deadline, offices_state_pay, offices_pkey
  return deps.db.execute<Pick>(
    sql`${openSeats(range, kinds)}
        select t.id, t.state::text as state, t.office_type_id as "officeTypeId"
        from (
          select f.*, row_number() over (partition by f.state
                                         order by f.next_filing_deadline, f.id) as nth
          from open_seats f
        ) t
        where t.nth <= ${PER_STATE}
        order by t.next_filing_deadline, t.id`,
    'objects',
  );
}

/**
 * The one office shown while nothing closes soon: of the deadlines still ahead, the first that is far
 * enough off to act on, of a kind anyone can run for where there is one. Only the closing day is read:
 * filing may not be open yet, and what the card says of it is decided there (officeFilingStanding).
 */
async function laterDeadline(deps: Deps, now: Date): Promise<Pick[]> {
  const today = localDateTimeIn(TODAY_ZONE, now).date;
  const open = sql`f.office_type_id = any(${sql.param([...LANDING_OFFICE_TYPES])}::text[])`;
  const inTime = sql`f.next_filing_deadline >= ${today}::date + ${LANDING_DEADLINE_MIN_DAYS}::int`;
  const kinds = sql`o.office_type_id <> all(${sql.param([...LANDING_NEVER_TYPES])}::text[])`;
  // index: offices_state_deadline, offices_state_pay, offices_pkey
  return deps.db.execute<Pick>(
    sql`${openSeats(sql`o.next_filing_deadline > ${today}::date`, kinds)}
        select f.id, f.state::text as state, f.office_type_id as "officeTypeId"
        from open_seats f
        order by (${inTime}) desc, (${open}) desc, f.next_filing_deadline, f.id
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
  const found = feedOpen()
    ? await postStreamPage(deps.db, null, NO_HOME, nation, null, LANDING_STRIP_MAX, now)
    : [];
  const candidates = await mixedCandidatePage(
    deps.db,
    { ...nation, excludeViewerDistricts: false, excludeStates: [] },
    null,
    LANDING_STRIP_MAX,
    localDateTimeIn(TODAY_ZONE, now).date,
  );
  return {
    posts: found.map((row) => row.id),
    candidates: candidates.rows
      .slice(0, LANDING_STRIP_MAX)
      .map(({ id, officeId }) => ({ id, officeId })),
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

/**
 * What was read, and the instant (epoch ms) from which it is read again. `known` is false when no read
 * has worked yet: `value` is then empty for want of an answer, and is never kept as one.
 */
type KeptValue<T> = { value: T; known: boolean; staleAt: number };
type Kept<T> = {
  get(now: Date): Promise<KeptValue<T>>;
  /** Keeps a value read elsewhere, as if it had been read here at `now`. */
  put(value: T, now: Date): void;
};

/**
 * Keeps one read for `keepMs`; two requests that miss together share it. A read that fails answers
 * the last value and is tried again after a minute; before a first one that worked, `empty`, and
 * again after a few seconds.
 */
function kept<T>(
  deps: Deps,
  part: 'offices' | 'strip',
  keepMs: number,
  empty: T,
  read: (now: Date) => Promise<T>,
): Kept<T> {
  let last: { value: T } | null = null;
  let entry: { staleAt: number; answer: Promise<KeptValue<T>> } | null = null;
  const readAt = async (now: Date): Promise<KeptValue<T>> => {
    try {
      const value = await read(now);
      last = { value };
      return { value, known: true, staleAt: now.getTime() + keepMs };
    } catch (error) {
      landingFailed(deps, part, error, now);
      // Counted from the failure: the read itself may have taken as long as the wait.
      const failedAt = deps.clock.now().getTime();
      return last === null
        ? { value: empty, known: false, staleAt: failedAt + LANDING_FIRST_RETRY_MS }
        : { value: last.value, known: true, staleAt: failedAt + LANDING_IDS_RETRY_MS };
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
    put(value, now) {
      last = { value };
      const staleAt = now.getTime() + keepMs;
      entry = { staleAt, answer: Promise.resolve({ value, known: true, staleAt }) };
    },
  };
}

/** The ids of the offices the page shows now. */
async function chosenOffices(deps: Deps, now: Date): Promise<string[]> {
  const soon = await nearDeadline(deps, now);
  return soon.length === 0
    ? (await laterDeadline(deps, now)).map((row) => row.id)
    : variedPicks(soon, LANDING_OFFICES_MAX);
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
      offices: kept(deps, 'offices', LANDING_OFFICES_KEEP_MS, [], (now) =>
        chosenOffices(deps, now),
      ),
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
 * chosen again; `known` is false while none could be read yet. `GET /v1/landing` and the page the
 * server writes both show these.
 */
export function landingOfficeIds(deps: Deps, now: Date): Promise<KeptValue<string[]>> {
  return sourceOf(deps).offices.get(now);
}

/** The strip's posts and candidates that are public now, asked again for each answer. */
async function stripItems(deps: Deps, strip: StripIds, now: Date): Promise<LandingStripItem[]> {
  const ctx = civicReadContextOf(deps);
  const viewerId = null;
  const publicPosts = feedOpen() ? await stillPublicPosts(deps.db, strip.posts) : new Set<string>();
  const postIds = strip.posts.filter((id) => publicPosts.has(id));
  const views = await loadPostViews(deps.db, viewerId, postIds, await postViewContextOf(deps, now));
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

async function officesOf(deps: Deps, ids: readonly string[], now: Date): Promise<OfficeSummary[]> {
  const found = await loadOfficeSummaries(deps.db, {
    ids,
    viewerId: null,
    now,
    ctx: civicReadContextOf(deps),
  });
  return ids.flatMap((id) => {
    const office = found.get(id);
    return office === undefined ? [] : [office];
  });
}

/**
 * Reads the page's offices and strip over `own`'s connection and keeps them for `deps`, for the first
 * visits after a start. A part that fails rejects and is not kept.
 */
export async function fillLanding(deps: Deps, own: Deps, now: Date): Promise<void> {
  const { offices, strip, shownOffices } = sourceOf(deps);
  const officeIds = await chosenOffices(own, now);
  offices.put(officeIds, now);
  await shownOffices.get('offices', now, () => officesOf(own, officeIds, now));
  const ids = await stripIds(own, now);
  strip.put(ids, now);
  // Nothing of it is kept: what is public is asked for each answer.
  await stripItems(own, ids, now);
}

/** E-EXP-07: the same for every caller, signed in or not; nothing in it depends on who asks. */
export async function landingHighlights(deps: Deps, now: Date): Promise<LandingHighlights> {
  const { value: officeIds, known } = await landingOfficeIds(deps, now);
  // An empty list for want of an answer is shown once and never kept as the last good one.
  const offices = known
    ? await sourceOf(deps).shownOffices.get('offices', now, () => officesOf(deps, officeIds, now))
    : [];
  try {
    const { value: strip } = await sourceOf(deps).strip.get(now);
    return { offices, strip: await stripItems(deps, strip, now) };
  } catch (error) {
    if (!isDatabaseBusy(error)) {
      throw error;
    }
    landingFailed(deps, 'strip', error, now);
    return { offices, strip: [] };
  }
}
