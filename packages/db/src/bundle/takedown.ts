import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { retireTakenDownContactPoints } from './contact-takedown.ts';
import { readEverythingNext } from './read-everything.ts';
import { ANY_FIRST_DAY, rowSuppressed } from './suppressions.ts';

// Takes the rows a whole-row suppression names out of the app (T-suppressions, D-1124): in the
// admin's decision itself, and in every load, revert and filings match, which find a row that came
// back or was written while the decision was made.

/**
 * SQL: true when a takedown names the past holder of a term (pastHolderKey: office and name), whatever
 * day the name was last listed. An office key and a name in a key have no `|`.
 */
export function pastHolderSuppressed(keyExpr: SQL): SQL {
  // index: suppressions_target_key
  return sql`exists (select 1 from suppressions x
                     where x.target_table = 'office_past_terms' and x.field = '*'
                       and x.target_key = split_part(${keyExpr}, '|', 1) || '|' || split_part(${keyExpr}, '|', 2))`;
}

/** How many rows of each table went. */
export type Takedowns = {
  people: number;
  candidacies: number;
  officeholders: number;
  contact_points: number;
  office_past_terms: number;
};

/**
 * Retires every live person, and deletes every candidacy and officeholder, that a `*` suppression
 * names, whatever created them, in the caller's transaction. A retired person keeps their
 * candidacies and seats, so that a filing of theirs is still known as theirs and does not make them
 * a second page; every public read leaves those out (`personTakenDown`). The mark on the person says
 * that the takedown alone retired them: once it is lifted, the next load or filing brings them back.
 * A person whose page is claimed stays, with their candidacies, until the claim is settled. A contact
 * point is retired wherever its value stands (contactTakedownKeys).
 */
export async function applyTakedowns(tx: Tx, input: { now: Date }): Promise<Takedowns> {
  const at = sql`${input.now.toISOString()}::timestamptz`;
  // index: suppressions_target_key; people_source_key_key
  const people = await tx.execute<{ id: string }>(
    sql`update people p set retired_at = ${at}, reverted_at = ${at}
        from suppressions x
        where x.target_table = 'people' and x.field = '*' and p.source_key = x.target_key
          and p.retired_at is null and p.claimed_by is null
        returning p.id`,
    'objects',
  );
  // index: suppressions_target_key; candidacies_filing_key_key; candidacy_filings_pkey; people_pkey
  const candidacies = await tx.execute<{ id: string }>(
    sql`select c.id from candidacies c join people p on p.id = c.person_id
        where p.claimed_by is null and c.id in (
          select k.id from suppressions x join candidacies k on k.filing_key = x.target_key
          where x.target_table = 'candidacies' and x.field = '*'
          union
          select f.candidacy_id from suppressions x
          join candidacy_filings f on f.filing_key = x.target_key
          where x.target_table = 'candidacies' and x.field = '*')
        order by c.id for update of c`,
    'objects',
  );
  if (candidacies.length > 0) {
    await deleteCandidacies(tx, sql`${sql.param(candidacies.map(({ id }) => id))}::uuid[]`, at);
  }
  // index: suppressions_target_key; officeholders_source_key_key; people_source_key_key,
  // officeholders_person
  const officeholders = await tx.execute<{ id: string }>(
    sql`delete from officeholders h where h.id in (${seatsTakenDown()}) returning h.id`,
    'objects',
  );
  // no index on the two parts of the key: takedowns are few; suppressions_target_key
  const pastTerms = await tx.execute<{ id: string }>(
    sql`delete from office_past_terms t
        where exists (select 1 from suppressions x
                      where x.target_table = 'office_past_terms' and x.field = '*')
          and ${pastHolderSuppressed(sql`t.source_key`)}
        returning t.id`,
    'objects',
  );
  const contactPoints = await retireTakenDownContactPoints(tx, at);
  return {
    people: people.length,
    candidacies: candidacies.length,
    officeholders: officeholders.length,
    contact_points: contactPoints,
    office_past_terms: pastTerms.length,
  };
}

/**
 * SQL: the ids of the seats a takedown names, by their key or by the office and the person whatever the
 * first day (ANY_FIRST_DAY).
 */
export function seatsTakenDown(): SQL {
  const wide = sql`(x.target_table = 'officeholders' and x.field = '*'
                    and right(x.target_key, ${ANY_FIRST_DAY.length}::int) = ${ANY_FIRST_DAY}::text)`;
  return sql`select t.id from suppressions x join officeholders t on t.source_key = x.target_key
             where x.target_table = 'officeholders' and x.field = '*'
             union
             select t.id from suppressions x
             join offices o on o.source_key = split_part(x.target_key, '|', 1)
             join officeholders t on t.office_id = o.id
             where ${wide} and starts_with(t.source_key, rtrim(x.target_key, '*'))`;
}

/**
 * What a decision that suppresses whole rows does at once, after its suppressions are written: takes
 * the rows down, or changes nothing and returns `claimed` when a person among them, or whose
 * candidacy it is, has a claimed page.
 */
export async function takeDown(
  tx: Tx,
  input: {
    table: 'people' | 'candidacies' | 'officeholders' | 'contact_points' | 'office_past_terms';
    keys: readonly string[];
    now: Date;
  },
): Promise<'claimed' | Takedowns> {
  const keys = sql`${sql.param([...input.keys])}::text[]`;
  if (input.table === 'people' || input.table === 'candidacies') {
    const which =
      input.table === 'people'
        ? sql`p.source_key = any(${keys})`
        : sql`p.id in (select c.person_id from candidacies c where c.filing_key = any(${keys}))`;
    // index: people_source_key_key; candidacies_filing_key_key; people_pkey
    const named = await tx.execute<{ claimed: boolean }>(
      sql`select p.claimed_by is not null as claimed from people p where ${which}
          order by p.id for update of p`,
      'objects',
    );
    if (named.some(({ claimed }) => claimed)) {
      return 'claimed';
    }
  }
  return applyTakedowns(tx, { now: input.now });
}

/** One suppression a lift took away: what is needed to write it again, and no value it kept out. */
export type LiftedSuppression = { table: string; key: string; field: string; reason: string };

/** A suppression that stays when its request's takedown is lifted, and whose it is from then on. */
export type KeptSuppression = {
  table: string;
  key: string;
  field: string;
  /** The other request that keeps it out; null when an admin does. */
  requestId: string | null;
  reason: string;
};

/** How long a decision or a lift waits for a lock (T-suppressions). */
const LOCK_WAIT = '5s';

/**
 * Takes the lock under which takedowns are decided and lifted, one at a time, and then, for a lift,
 * the people and offices the request's suppressions name, which a decision and an admin's edit also
 * lock before they write a suppression. Take it before any other row. From here to its end the
 * transaction waits for no lock longer than LOCK_WAIT: a data load can hold a row for minutes, and
 * every decision would wait behind this one. Postgres then answers 55P03, for the caller to pass on.
 */
export async function lockTakedowns(tx: Tx, requestId?: string): Promise<void> {
  await tx.execute(sql`select set_config('lock_timeout', ${LOCK_WAIT}, true)`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('takedowns', 0))`);
  if (requestId === undefined) {
    return;
  }
  for (const table of ['people', 'offices'] as const) {
    // no index on request_id: takedowns are few and a lift is rare; people_source_key_key,
    // offices_source_key_key
    await tx.execute(
      sql`select t.id from ${sql.identifier(table)} t
          where t.source_key in (
            select x.target_key from suppressions x
            where x.request_id = ${requestId}::uuid and x.target_table = ${table})
          order by t.id for update of t`,
    );
  }
}

/**
 * Lifts the takedown a removal request made (T-suppressions): deletes the suppressions that name the
 * request and returns them, none when there is nothing to lift. One in `kept` stays in force, under
 * the request or the admin that also keeps it out. A person whom that takedown alone retired is back
 * at once when a candidacy or a seat of theirs is left, unless another suppression names them; one
 * with neither has no page to show, and returns with the next load or filing that brings one. What a
 * takedown deleted (a candidacy, a seat, a contact point, a photo, a website, where to file) returns
 * with the next load or filing that has it, for which the next load reads every file.
 */
export async function liftTakedown(
  tx: Tx,
  input: { requestId: string; kept?: readonly KeptSuppression[] },
): Promise<LiftedSuppression[]> {
  await lockTakedowns(tx, input.requestId);
  for (const kept of input.kept ?? []) {
    // `created_at` stays: it is when the person was retired.
    // index: suppressions_target_key
    await tx.execute(
      sql`update suppressions set request_id = ${kept.requestId}::uuid, reason = ${kept.reason}
          where target_table = ${kept.table} and field = ${kept.field}
            and request_id = ${input.requestId}::uuid
            and (target_key = ${kept.key} or ${copiedFrom(kept)})`,
    );
  }
  // no index: takedowns are few and a lift is rare
  const lifted = await tx.execute<{
    target_table: string;
    target_key: string;
    field: string;
    reason: string;
    created_at: string;
  }>(
    sql`delete from suppressions where request_id = ${input.requestId}::uuid
        returning target_table, target_key, field, reason, created_at::text as created_at`,
    'objects',
  );
  for (const row of lifted) {
    if (row.target_table === 'people' && row.field === '*') {
      // One retired before the takedown was retired for another reason, and stays so.
      // index: people_source_key_key; suppressions_target_key; candidacies_person_election_key;
      // officeholders_person
      await tx.execute(
        sql`update people p set retired_at = null
            where p.source_key = ${row.target_key} and p.merged_into is null
              and p.retired_at = p.reverted_at and p.retired_at >= ${row.created_at}::timestamptz
              and not ${rowSuppressed('people', sql`p.source_key`)}
              and (exists (select 1 from candidacies c where c.person_id = p.id)
                   or exists (select 1 from officeholders h where h.person_id = p.id))`,
      );
    } else if (row.target_table === 'people' || row.target_table === 'offices') {
      // index: people_source_key_key; offices_source_key_key
      await tx.execute(
        sql`update ${sql.identifier(row.target_table)} t set overrides = t.overrides - ${row.field}::text
            where t.source_key = ${row.target_key}
              and t.overrides -> ${row.field}::text -> 'suppressed' = 'true'::jsonb`,
      );
    }
  }
  if (lifted.length > 0) {
    await readEverythingNext(tx);
  }
  return lifted
    .map(({ target_table: table, target_key: key, field, reason }) => ({
      table,
      key,
      field,
      reason,
    }))
    .sort((a, b) => (`${a.table} ${a.field} ${a.key}` < `${b.table} ${b.field} ${b.key}` ? -1 : 1));
}

/**
 * SQL: true when the suppression at hand is the one a parting wrote for the other of two people, from
 * `kept` (person.parted_kept_down): the other request asked for both.
 */
function copiedFrom({ table, key }: KeptSuppression): SQL {
  if (table !== 'people' && table !== 'officeholders') {
    return sql`false`;
  }
  const [office, person] =
    table === 'people'
      ? [null, sql`${key}::text`]
      : [sql`split_part(${key}::text, '|', 1)`, seatPerson(sql`${key}::text`)];
  const [ofRow, sameOffice] =
    office === null
      ? [sql`target_key`, sql`true`]
      : [seatPerson(sql`target_key`), sql`split_part(target_key, '|', 1) = ${office}`];
  // index: people_source_key_key; no index: the lines of the audit log for partings are few
  return sql`(${sameOffice} and ${ofRow} in (
    select b.source_key from people a
    join admin_actions l on l.action = 'person.parted_kept_down'
                         and a.id::text in (l.target ->> 'id', l.target ->> 'other_id')
    join people b on b.id::text in (l.target ->> 'id', l.target ->> 'other_id') and b.id <> a.id
    where a.source_key = ${person}))`;
}

/** SQL: the person's key in the key of a seat, `<office key>|<person key>|<first day>`. */
export function seatPerson(key: SQL): SQL {
  return sql`regexp_replace(${key}, '^[^|]*[|](.*)[|][^|]*$', ${'\\1'})`;
}

/** Deletes candidacies with their filings; a declaration and a campaign link only lose the link. */
async function deleteCandidacies(tx: Tx, ids: SQL, at: SQL): Promise<void> {
  // index: declarations_candidacy
  await tx.execute(
    sql`update declarations set candidacy_id = null where candidacy_id = any(${ids})`,
  );
  // A link of one candidacy is not one of the person's own, so it goes until a load names it again.
  // Read whole: its candidacy index leaves the retired links out, and one of those holds the row too.
  await tx.execute(
    sql`update campaign_links set candidacy_id = null, retired_at = coalesce(retired_at, ${at})
        where candidacy_id = any(${ids})`,
  );
  // index: candidacies_pkey
  await tx.execute(sql`delete from candidacies where id = any(${ids})`);
}
