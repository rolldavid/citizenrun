import {
  electionStandsAloneSql,
  endedTermSql,
  governmentEndedOnSql,
  holdsNowSql,
  namedPlaces,
  nameOffices,
  officeTodaySql,
  powerHitsForOffices,
  powerNames,
  powerOfficesOfBodies,
  raceStoodInSql,
  scorePowers,
  searchPeopleSql,
  searchUsersSql,
  termNotRunSql,
  titledOffices,
  withBoundedReads,
} from '@citizenrun/db';
import type { Db, NameOfficeRow } from '@citizenrun/db';
import {
  ApiError,
  beginsOfficeWord,
  isTitleText,
  keptPowers,
  mergeSearch,
  nameMatch,
  normalizeQuery,
  placesInQuery,
  roundHalfAwayFromZero,
  searchLogRow,
  stateOfPowers,
  synonymGroups,
} from '@citizenrun/shared';
import type {
  NameMatch,
  OfficeRef,
  PersonSearchItem,
  PersonSummary,
  SearchItem,
  SearchResult,
  SearchType,
  StateInQuery,
  UserSummary,
} from '@citizenrun/shared';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
import { loadOfficeSummaries, loadPersonSummaries } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import type { SearchRerankCache } from './rerank-cache.ts';
import { rerankBranchLists } from './rerank.ts';
import { insertSearchLog } from './search-log.ts';
import { issueSearchId } from './search-token.ts';
import type { SynonymMap } from './synonym-cache.ts';

// L-search: the endpoint steps of E-EXP-04 over the search logic and SQL of L-search-normalize to
// L-search-log-rules. Nothing here logs: not the query, not its normalized form, not a score
// (CTL-33).

export type SearchDeps = {
  db: Db;
  keyRing: KeyRing;
  ctx: CivicReadContext;
  synonyms: (now: Date) => Promise<SynonymMap>;
  /** The active re-rank model of this replica; without one every search keeps the rules order. */
  rerank: SearchRerankCache;
};

export type SearchInput = {
  /** Null for a visitor with no account: offices and people alone, and nothing logged (D-1088). */
  viewerId: string | null;
  q: string;
  type: SearchType;
  limit: number;
  now: Date;
};

// SearchResult.powers keeps three decimals.
const POWER_SCORE_DIGITS = 3;
// The shortest user prefix searched (CTL-42).
export const USER_PREFIX_MIN_CHARS = 2;

/** The user branch's prefix: the query lower-cased with one leading `@` removed. */
export function userPrefix(q: string): string {
  const lower = q.toLowerCase();
  return lower.startsWith('@') ? lower.slice(1) : lower;
}

/** The user accounts the user branch finds for the viewer, best first (L-search-name-sql, users). */
async function searchUserIds(db: Db, viewerId: string, prefix: string): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(searchUsersSql(viewerId, prefix), 'objects');
  return rows.map((row) => row.id);
}

/** The user item of each given id, from one loadUserSummaries call; a user it does not return is absent. */
async function userItems(
  deps: SearchDeps,
  input: SearchInput,
  ids: readonly string[],
): Promise<Map<string, SearchItem>> {
  const items = new Map<string, SearchItem>();
  if (ids.length === 0) {
    return items;
  }
  const users: Map<string, UserSummary> = await loadUserSummaries(deps.db, input.viewerId, ids, {
    media: deps.ctx.media,
    now: input.now,
  });
  for (const id of ids) {
    const user = users.get(id);
    if (user !== undefined) {
      items.set(id, { kind: 'user', user });
    }
  }
  return items;
}

/**
 * The people the person branch finds, best first (L-search-name-sql, people). A common surname is on
 * thousands of pages, which the bounded read asks for many at once.
 */
async function searchPeople(
  db: Db,
  normalized: string,
  now: Date,
): Promise<{ id: string; name: string }[]> {
  return withBoundedReads(db, (tx) =>
    tx.execute<{ id: string; name: string }>(searchPeopleSql(normalized, now), 'objects'),
  );
}

type NamedOffice = Pick<PersonSearchItem, 'office' | 'officeStatus'>;

const NO_OFFICE: NamedOffice = { office: null, officeStatus: null };

/**
 * For each person, the OfficeRef they are named by, as their page names them: of the race they stand
 * in now (the next one), else of a current seat (`until` null, and the person still named as its
 * holder, D-1111; one still in term first, D-1114, then one whose last day has not passed, then by
 * `since`, then id), else of their newest candidacy (latest election date, then candidacy id); a
 * person with none is absent. With it, whether they hold that office today, also when they run for it
 * again, or run for it: neither for a race that is over, a term that has run out, with the mark or
 * without it, and a retired office.
 * One statement for every person of the page.
 */
async function personOffices(
  db: Db,
  personIds: readonly string[],
  now: Date,
): Promise<Map<string, NamedOffice>> {
  const found = new Map<string, NamedOffice>();
  const today = officeTodaySql(sql`hj.timezone`, now);
  const { shown, inTerm } = endedTermSql('oh', today);
  if (personIds.length === 0) {
    return found;
  }
  // index: candidacies_person_election_key (person prefix), elections_pkey; officeholders_person;
  // offices_pkey; jurisdictions_pkey
  const rows = await db.execute<
    OfficeRef & { personId: string; officeStatus: NamedOffice['officeStatus'] }
  >(
    sql`select pe.id as "personId", o.id, o.slug, o.title, o.state::text as state,
               j.name as "jurisdictionName",
               to_char(o.retired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "retiredAt",
               case when o.retired_at is not null then null
                    when chosen.tier < 2 and exists (
                      select from officeholders hh
                      where hh.person_id = pe.id and hh.office_id = o.id
                        and ${holdsNowSql('hh', 'o', 'j', now)}
                    ) then 'holds'
                    when chosen.tier = 0 then 'runs' end as "officeStatus"
        from unnest(${sql.param([...personIds])}::uuid[]) as pe(id)
        join lateral (
          select pick.office_id, pick.tier
          from (
            (select e.office_id, 0 as tier
             from candidacies c
             join elections e on e.id = c.election_id
             where c.person_id = pe.id and ${electionStandsAloneSql('e')}
               and ${raceStoodInSql('c', 'e', now)}
             order by e.election_date, c.id
             limit 1)
            union all
            (select oh.office_id, 1 as tier
             from officeholders oh
             join offices ho on ho.id = oh.office_id
             join jurisdictions hj on hj.id = ho.jurisdiction_id
             where oh.person_id = pe.id and oh.until is null and ${shown}
               and (${governmentEndedOnSql('hj', today)}) is null
             order by ${inTerm} desc, ${termNotRunSql('oh', today)} desc, oh.since asc nulls last, oh.id
             limit 1)
            union all
            (select e.office_id, 2 as tier
             from candidacies c
             join elections e on e.id = c.election_id
             where c.person_id = pe.id and ${electionStandsAloneSql('e')}
             order by e.election_date desc, c.id
             limit 1)
          ) pick
          order by pick.tier
          limit 1
        ) chosen on true
        join offices o on o.id = chosen.office_id
        join jurisdictions j on j.id = o.jurisdiction_id`,
    'objects',
  );
  for (const { personId, officeStatus, ...office } of rows) {
    found.set(personId, { office, officeStatus });
  }
  return found;
}

/** The person item of each given id, from one loadPersonSummaries call and one office read. */
async function personItems(
  deps: SearchDeps,
  input: SearchInput,
  ids: readonly string[],
): Promise<Map<string, SearchItem>> {
  const items = new Map<string, SearchItem>();
  if (ids.length === 0) {
    return items;
  }
  const people: Map<string, PersonSummary> = await loadPersonSummaries(deps.db, {
    ids,
    viewerId: input.viewerId,
    now: input.now,
    ctx: deps.ctx,
  });
  const offices = await personOffices(deps.db, ids, input.now);
  for (const id of ids) {
    const person = people.get(id);
    if (person !== undefined) {
      items.set(id, { kind: 'person', person, ...(offices.get(id) ?? NO_OFFICE) });
    }
  }
  return items;
}

/** The items of the given ids in order; an id the loader left out has no item. */
function inOrder(ids: readonly string[], items: ReadonlyMap<string, SearchItem>): SearchItem[] {
  return ids.flatMap((id) => {
    const item = items.get(id);
    return item === undefined ? [] : [item];
  });
}

/**
 * The power branch: every power's score, the kept ones and the offices that hold them. The powers are
 * those of the text without the place and the state it names; the offices are then of that place
 * first, or of that state and no other. `titledIds`: when the text may be a title, those whose title it is.
 */
async function powerBranch(
  db: Db,
  synonyms: SynonymMap,
  query: { raw: string; normalized: string; asked: StateInQuery | null },
  viewerId: string | null,
) {
  const { normalized, asked } = query;
  const places = placesInQuery({ ...query, found: await namedPlaces(db, normalized) });
  const states = [...new Set(places?.places.map((place) => place.state))];
  const text = places?.rest ?? asked?.rest ?? normalized;
  const scores = await scorePowers(db, synonymGroups(text, synonyms), text);
  const kept = keptPowers(scores);
  const keptIds = kept.map((row) => row.powerId);
  const found = await powerOfficesOfBodies(db, {
    keptPowerIds: keptIds,
    viewerId,
    state: asked?.state ?? null,
    places: places === null ? null : { ids: places.places.map((place) => place.id), states },
  });
  const powerIds = found.map((row) => row.officeId);
  const elsewhere = found.some((row) => row.elsewhere === true);
  return {
    // The best of every power, so a best under the keep threshold still decides powerFirst.
    bestPowerScore: scores[0]?.score ?? null,
    kept,
    keptIds,
    powerIds,
    officeBodies: new Map(found.map((row) => [row.officeId, row.body])),
    powersElsewhere: elsewhere,
    titledIds: isTitleText(text) && !elsewhere ? await titledOffices(db, powerIds, text) : [],
    // The states of the places the text names; none when it names no place, or nothing decided there.
    placeStates: kept.length === 0 ? [] : states,
  };
}

/**
 * The offices that hold the text and the people it names. The last typed word may still be on its
 * way, for an office as for a person, but only while no office holds every word (`officeHoldsAll`:
 * one of a power does); and it begins no name where it begins what an office is called.
 */
function whoIsNamed(input: {
  normalized: string;
  offices: readonly NameOfficeRow[];
  people: readonly { id: string; name: string }[];
  officeHoldsAll: boolean;
  synonyms: SynonymMap;
}): {
  wholeOffices: ReadonlySet<string>;
  matched: (...matches: readonly NameMatch[]) => ReadonlySet<string>;
} {
  const { normalized, offices, people, synonyms } = input;
  const holding = offices.filter((row) => row.holds);
  const held = input.officeHoldsAll || holding.length > 0;
  const whole = held
    ? holding
    : offices.filter((row) => nameMatch(row.name, normalized) === 'begun');
  const names = offices.map((row) => row.name);
  const asksForOffices = held || beginsOfficeWord(normalized, names, synonyms);
  const matches = people.map(({ id, name }) => {
    const match = nameMatch(name, normalized);
    return { id, match: match === 'begun' && asksForOffices ? null : match };
  });
  return {
    wholeOffices: new Set(whole.map((row) => row.officeId)),
    matched: (...wanted) =>
      new Set(
        matches.flatMap(({ id, match }) => (match !== null && wanted.includes(match) ? [id] : [])),
      ),
  };
}

/** The answer to a query with nothing left. */
function emptyResult(): SearchResult {
  return { searchId: null, intent: 'name', powers: [], items: [] };
}

/** E-EXP-04: L-search-normalize to L-search-merge in order, the office items, the log row and the searchId. */
export async function runSearch(deps: SearchDeps, input: SearchInput): Promise<SearchResult> {
  const { db } = deps;
  const { viewerId } = input;
  if (input.type === 'user' && viewerId === null) {
    // A visitor is never shown a personal account.
    throw new ApiError('unauthenticated');
  }
  // The user branch runs for `user` and `all` on a prefix of at least two characters (CTL-42):
  // shorter is refused for `user` and skips the branch for `all`.
  const prefix = input.type === 'user' || input.type === 'all' ? userPrefix(input.q) : null;
  const searchUsers = prefix !== null && Array.from(prefix).length >= USER_PREFIX_MIN_CHARS;
  if (input.type === 'user' && !searchUsers) {
    throw new ApiError('invalid_request', { fields: { q: 'too_short' } });
  }
  const normalized = normalizeQuery(input.q);
  if (normalized === null) {
    return emptyResult();
  }
  if (input.type === 'person') {
    // Only the person branch: no power or office statement, and nothing logged (people are not
    // office hits).
    const { hits } = mergeSearch({
      type: 'person',
      normalized,
      bestPowerScore: null,
      powerOffices: [],
      nameOffices: [],
      people: (await searchPeople(db, normalized, input.now)).map((row) => row.id),
      users: [],
    });
    const ids = hits.map((hit) => hit.id).slice(0, input.limit);
    return {
      searchId: null,
      intent: 'name',
      powers: [],
      items: inOrder(ids, await personItems(deps, input, ids)),
    };
  }
  if (input.type === 'user') {
    // Only the user branch: no power or office statement, and nothing logged.
    const { hits } = mergeSearch({
      type: 'user',
      normalized,
      bestPowerScore: null,
      powerOffices: [],
      nameOffices: [],
      people: [],
      users: searchUsers && viewerId !== null ? await searchUserIds(db, viewerId, prefix) : [],
    });
    const ids = hits.map((hit) => hit.id).slice(0, input.limit);
    return {
      searchId: null,
      intent: 'name',
      powers: [],
      items: inOrder(ids, await userItems(deps, input, ids)),
    };
  }
  const synonyms = await deps.synonyms(input.now);
  const asked = stateOfPowers(input.q, normalized);
  const text = asked?.rest ?? normalized;
  // No branch reads what another found, so they run side by side: a search waits for the slowest
  // one, not for their sum.
  const [
    {
      bestPowerScore,
      kept,
      keptIds,
      powerIds,
      officeBodies,
      titledIds,
      placeStates,
      powersElsewhere,
    },
    nameRows,
    people,
    userIds,
  ] = await Promise.all([
    powerBranch(db, synonyms, { raw: input.q, normalized, asked }, viewerId),
    nameOffices(db, normalized),
    input.type === 'all' ? searchPeople(db, normalized, input.now) : [],
    searchUsers && viewerId !== null ? searchUserIds(db, viewerId, prefix) : [],
  ]);
  const nameIds = nameRows.map((row) => row.officeId);
  const exactOffices = new Set(nameRows.flatMap((row) => (row.exact ? [row.officeId] : [])));
  const guessedOffices = new Set(nameRows.flatMap((row) => (row.guessed ? [row.officeId] : [])));
  const placedOffices = new Set(nameRows.flatMap((row) => (row.placed ? [row.officeId] : [])));
  const titled = new Set([
    ...titledIds,
    ...(isTitleText(text) ? nameRows.flatMap((row) => (row.titled ? [row.officeId] : [])) : []),
  ]);
  const { wholeOffices, matched } = whoIsNamed({
    normalized,
    offices: nameRows,
    people,
    officeHoldsAll: titled.size > 0,
    synonyms,
  });
  const isOfState = (row: (typeof nameRows)[number]): boolean =>
    placeStates.length === 0 ? row.inState : placeStates.includes(row.state);
  const ofState =
    asked === null && placeStates.length === 0
      ? {}
      : { stateOffices: new Set(nameRows.filter(isOfState).map((row) => row.officeId)) };
  // L-search step 4: the order inside each office branch, and whether this search is logged.
  const ranked = await rerankBranchLists(
    { db, rerank: deps.rerank },
    {
      viewerId: input.viewerId,
      normalized,
      type: input.type,
      limit: input.limit,
      bestPowerScore,
      kept,
      lists: { powerOffices: powerIds, nameOffices: nameIds },
      exactOffices,
      guessedOffices,
      placedOffices,
      titledOffices: titled,
      ...ofState,
      powersElsewhere,
      officeBodies,
      now: input.now,
    },
  );
  const { hits, powerFirst } = mergeSearch({
    type: input.type,
    normalized,
    bestPowerScore,
    powerOffices: ranked.powerOffices,
    nameOffices: ranked.nameOffices,
    exactOffices,
    guessedOffices,
    placedOffices,
    titledOffices: titled,
    ...ofState,
    powersElsewhere,
    officeBodies,
    wholeOffices,
    namedPeople: matched('whole', 'words', 'begun', 'within'),
    wholePeople: matched('whole'),
    withinPeople: matched('within'),
    begunPeople: matched('begun'),
    people: people.map((row) => row.id),
    users: userIds,
  });
  const officeHits = hits.filter((hit) => hit.type === 'office').slice(0, input.limit);
  const summaries = await loadOfficeSummaries(db, {
    ids: officeHits.map((hit) => hit.id),
    viewerId: input.viewerId,
    now: input.now,
    ctx: deps.ctx,
  });
  const shown = officeHits.flatMap((hit) => {
    const office = summaries.get(hit.id);
    return office === undefined ? [] : [{ hit, office }];
  });
  const shownIds = shown.map(({ hit }) => hit.id);

  // SearchResult.powerId: the kept power the office holds that comes first in kept's order (score
  // descending, then power id). Called whenever a power is kept, so the statements do not depend
  // on the page.
  const keptRank = new Map(keptIds.map((id, index) => [id, index]));
  const firstKeptPower = new Map<string, string>();
  if (kept.length > 0) {
    for (const row of await powerHitsForOffices(db, shownIds, keptIds)) {
      const current = firstKeptPower.get(row.officeId);
      const rank = keptRank.get(row.powerId) ?? Number.POSITIVE_INFINITY;
      const currentRank =
        current === undefined
          ? Number.POSITIVE_INFINITY
          : (keptRank.get(current) ?? Number.POSITIVE_INFINITY);
      if (rank < currentRank) {
        firstKeptPower.set(row.officeId, row.powerId);
      }
    }
  }
  const officeItems = new Map<string, SearchItem>(
    shown.map(({ hit, office }) => [
      hit.id,
      {
        kind: 'office',
        office,
        via: hit.branch,
        powerId: hit.branch === 'power' ? (firstKeptPower.get(hit.id) ?? null) : null,
      },
    ]),
  );
  // People and users keep L-search-merge's places among the offices; neither is ever logged.
  const peopleItems = await personItems(
    deps,
    input,
    hits.filter((hit) => hit.type === 'person').map((hit) => hit.id),
  );
  const accountItems = await userItems(
    deps,
    input,
    hits.filter((hit) => hit.type === 'user').map((hit) => hit.id),
  );
  const items = hits.flatMap((hit): SearchItem[] => {
    const byType =
      hit.type === 'office' ? officeItems : hit.type === 'person' ? peopleItems : accountItems;
    const item = byType.get(hit.id);
    return item === undefined ? [] : [item];
  });

  // L-search step 3: the row holds the offices shown, in order, after the limit and the loader. A
  // re-ranked search writes none, so every row is in rules order. A visitor's search writes none.
  const row =
    ranked.log && viewerId !== null ? searchLogRow(input.q, normalized, kept, shownIds) : null;
  const searchId =
    row === null ? null : issueSearchId(deps.keyRing, await insertSearchLog(db, row), input.now);

  let powers: SearchResult['powers'] = [];
  if (powerFirst && kept.length > 0) {
    const names = new Map((await powerNames(db, keptIds)).map((power) => [power.id, power.name]));
    // Every kept power is a powers row, so each has its name.
    powers = kept.flatMap((power) => {
      const name = names.get(power.powerId);
      return name === undefined
        ? []
        : [
            {
              powerId: power.powerId,
              name,
              score: roundHalfAwayFromZero(power.score, POWER_SCORE_DIGITS),
            },
          ];
    });
  }
  return { searchId, intent: powerFirst ? 'power' : 'name', powers, items };
}
