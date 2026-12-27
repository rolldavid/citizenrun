import { civicId, personSlug } from '@citizenrun/shared';
import type { AllowedFilingRow, Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { ChangeRecorder } from './match-changes.ts';
import { rowSuppressed } from './suppressions.ts';

// The writes a resolved filing makes (T-candidacy_filings rules 2 and 3, T-people, T-person_aliases),
// shared by the match core and the filing decision core. Field suppressions (D-354) write null into
// a nullable column; one naming a not-null column is ignored and logged.

/** A filing row as the writes need it: its key, its adapter and the allow-listed row. */
export type FilingFacts = { filingKey: string; source: string; raw: AllowedFilingRow };

type Column = string;

// The columns each insert below writes, by whether they may be null.
const CANDIDACY_NULLABLE: ReadonlySet<Column> = new Set([
  'party',
  'filed_on',
  'first_name',
  'middle_name',
  'last_name',
  'suffix',
  'source_url',
  'match_confidence',
]);
const CANDIDACY_NOT_NULL: ReadonlySet<Column> = new Set([
  'id',
  'filing_key',
  'source',
  'person_id',
  'election_id',
  'status',
  'status_history',
  'raw_name',
]);
const PEOPLE_NULLABLE: ReadonlySet<Column> = new Set([
  'first_name',
  'middle_name',
  'last_name',
  'suffix',
  'party',
  'origin',
]);
const PEOPLE_NOT_NULL: ReadonlySet<Column> = new Set(['id', 'source_key', 'slug', 'name']);

/** The nullable columns a field suppression of the row names; a not-null one is logged and ignored. */
async function suppressedColumns(
  tx: Db | Tx,
  table: 'candidacies' | 'people',
  targetKey: string,
  log: Logger | undefined,
): Promise<ReadonlySet<Column>> {
  // index: suppressions_target_key
  const rows = await tx.execute<{ field: string }>(
    sql`select field from suppressions
        where target_table = ${table} and target_key = ${targetKey} and field <> '*'`,
    'objects',
  );
  const nullable = table === 'candidacies' ? CANDIDACY_NULLABLE : PEOPLE_NULLABLE;
  const notNull = table === 'candidacies' ? CANDIDACY_NOT_NULL : PEOPLE_NOT_NULL;
  const out = new Set<Column>();
  for (const { field } of rows) {
    if (nullable.has(field)) {
      out.add(field);
    } else if (notNull.has(field)) {
      log?.warn('suppression.not_nullable', { table, field });
    }
  }
  return out;
}

function unless<T>(suppressed: ReadonlySet<Column>, column: Column, value: T): T | null {
  return suppressed.has(column) ? null : value;
}

/** Whom a filing may name; or why nobody: a takedown keeps them out, or nothing says why they are retired. */
export type NamedPerson =
  { readonly id: string } | { readonly id: null; readonly why: 'takedown' | 'unknown' };

/**
 * The end of a person's merged_into chain, when that person is live and no takedown names them; one
 * a revert or a takedown retired, and nothing else did, is made live again first (T-people
 * `reverted_at`). `anyReason` brings the person back also from an unknown reason: an admin's
 * decision that names them. A merged person is never made live, and the person they were merged into
 * only by that mark.
 */
export async function livePersonFor(
  tx: Db | Tx,
  personId: string,
  record: ChangeRecorder | null,
  anyReason = false,
): Promise<NamedPerson> {
  let id = personId;
  const seen = new Set<string>();
  for (;;) {
    // index: people_pkey; suppressions_target_key
    const [person] = await tx.execute<{
      merged_into: string | null;
      retired: boolean;
      taken_down: boolean;
    }>(
      sql`select p.merged_into, p.retired_at is not null as retired,
                 ${rowSuppressed('people', sql`p.source_key`)} as taken_down
          from people p where p.id = ${id}::uuid`,
      'objects',
    );
    if (person === undefined || seen.has(id)) {
      return { id: null, why: 'unknown' };
    }
    if (person.merged_into === null) {
      if (person.taken_down) {
        return { id: null, why: 'takedown' };
      }
      return !person.retired || (await revive(tx, id, record, anyReason && id === personId))
        ? { id }
        : { id: null, why: 'unknown' };
    }
    seen.add(id);
    id = person.merged_into;
  }
}

const MOVES_MAX = 20;

/**
 * livePersonFor of the person who has the candidacy `civicId('candidacies', filingKey)` after every
 * merge and split an admin made (T-person_merges), starting from `personId`, who had it first. A
 * revert deletes the candidacy and leaves those decisions, and a filing matched again has to respect
 * them. Moves that never end name nobody.
 */
export async function personAfterMoves(
  tx: Db | Tx,
  personId: string,
  filingKey: string,
  record: ChangeRecorder | null,
): Promise<NamedPerson> {
  const id = await holderAfterMoves(tx, personId, filingKey);
  return id === null ? { id: null, why: 'unknown' } : livePersonFor(tx, id, record);
}

/** The person the moves of personAfterMoves lead to; null when they never end. */
async function holderAfterMoves(
  tx: Db | Tx,
  personId: string,
  filingKey: string,
): Promise<string | null> {
  const candidacyId = civicId('candidacies', filingKey);
  let id = personId;
  let after = sql`true`;
  for (let moves = 0; moves < MOVES_MAX; moves += 1) {
    // index: person_merges_from
    const [move] = await tx.execute<{ id: string; to: string }>(
      sql`select m.id, m.to_person_id as "to" from person_merges m
          where m.from_person_id = ${id}::uuid and ${after}
            and (m.kind = 'merge' or m.moved -> 'candidacy_ids' ? ${candidacyId}::text)
          order by m.created_at, m.id
          limit 1`,
      'objects',
    );
    if (move === undefined) {
      return id;
    }
    id = move.to;
    // The instant is compared in the database, which keeps more digits of it than a Date.
    after = sql`(m.created_at, m.id) > (select d.created_at, d.id from person_merges d
                                        where d.id = ${move.id}::uuid)`;
  }
  return null;
}

/**
 * What the takedowns make of a filing never matched, by the person its own key made: `out` when they,
 * or whoever has their filing now, stay out; `moved` when they do and the filing is someone else's by
 * an admin's split; else null. Writes nothing.
 */
export async function ownPersonKeptOut(
  tx: Db | Tx,
  filingKey: string,
): Promise<'out' | 'moved' | null> {
  const sourceKey = `filing:${filingKey}`;
  const ownId = civicId('people', sourceKey);
  // index: people_pkey; suppressions_target_key
  const [own] = await tx.execute<{ made: boolean; suppressed: boolean }>(
    sql`select exists (select 1 from people p where p.id = ${ownId}::uuid) as made,
               ${rowSuppressed('people', sql`${sourceKey}::text`)} as suppressed`,
    'objects',
  );
  const suppressed = own?.suppressed === true;
  if (own?.made !== true) {
    return suppressed ? 'out' : null;
  }
  const holder = await holderAfterMoves(tx, ownId, filingKey);
  if (holder === null) {
    return null;
  }
  // index: people_pkey; suppressions_target_key
  const [end] = await tx.execute<{ taken_down: boolean }>(
    sql`with recursive chain (id, depth) as (
          select ${holder}::uuid, 0
          union all
          select p.merged_into, c.depth + 1 from chain c join people p on p.id = c.id
          where p.merged_into is not null and c.depth < ${MOVES_MAX}
        )
        select ${rowSuppressed('people', sql`p.source_key`)} as taken_down
        from chain c join people p on p.id = c.id where p.merged_into is null`,
    'objects',
  );
  if (end?.taken_down === true) {
    return 'out';
  }
  return suppressed ? 'moved' : null;
}

/** Makes live again the people of these candidacies whom only a lifted takedown still keeps retired. */
export async function reviveNamed(
  tx: Db | Tx,
  candidacyIds: readonly string[],
  record: ChangeRecorder | null,
): Promise<void> {
  // index: candidacies_pkey; people_pkey
  const people = await tx.execute<{ id: string }>(
    sql`select distinct p.id from candidacies c join people p on p.id = c.person_id
        where c.id = any(${sql.param([...candidacyIds])}::uuid[]) and p.reverted_at = p.retired_at
        order by p.id`,
    'objects',
  );
  for (const { id } of people) {
    await revive(tx, id, record, false);
  }
}

async function revive(
  tx: Db | Tx,
  id: string,
  record: ChangeRecorder | null,
  anyReason: boolean,
): Promise<boolean> {
  const reason = anyReason ? sql`true` : sql`p.reverted_at = p.retired_at`;
  // index: people_pkey; suppressions_target_key
  const [revived] = await tx.execute<{ retired_at: string }>(
    sql`with prior as (
          select p.id, to_jsonb(p.retired_at) #>> '{}' as retired_at from people p
          where p.id = ${id}::uuid and p.retired_at is not null and p.merged_into is null
            and ${reason} and not ${rowSuppressed('people', sql`p.source_key`)}
          for update)
        update people t set retired_at = null from prior where t.id = prior.id
        returning prior.retired_at`,
    'objects',
  );
  if (revived === undefined) {
    return false;
  }
  await record?.({
    table: 'people',
    rowKey: { id },
    op: 'update',
    before: { retired_at: revived.retired_at },
  });
  return true;
}

/**
 * Inserts the person `filing:<key>` (PC-01) with `slug = personSlug(name, source_key)` and the
 * given origin, recording the insert. When that person already exists, returns personAfterMoves of
 * them for a filing, and the person themselves for an admin who asks to create them again.
 */
export async function insertFilingPerson(
  tx: Db | Tx,
  input: {
    filingKey: string;
    name: string;
    first: string | null;
    middle: string | null;
    last: string | null;
    suffix: string | null;
    party: string | null;
    createdBy: 'filing' | 'admin';
    record: ChangeRecorder | null;
    log?: Logger;
  },
): Promise<NamedPerson> {
  const sourceKey = `filing:${input.filingKey}`;
  const id = civicId('people', sourceKey);
  const suppressed = await suppressedColumns(tx, 'people', sourceKey, input.log);
  const origin = { created_by: input.createdBy, key: input.filingKey, datasets: [] };
  const originJson = suppressed.has('origin') ? null : JSON.stringify(origin);
  const inserted = await tx.execute<{ id: string }>(
    sql`insert into people (id, source_key, slug, name, first_name, middle_name, last_name, suffix,
                            party, origin)
        values (${id}::uuid, ${sourceKey}, ${personSlug(input.name, sourceKey)}, ${input.name},
                ${unless(suppressed, 'first_name', input.first)},
                ${unless(suppressed, 'middle_name', input.middle)},
                ${unless(suppressed, 'last_name', input.last)},
                ${unless(suppressed, 'suffix', input.suffix)},
                ${unless(suppressed, 'party', input.party)}, ${originJson}::jsonb)
        on conflict (id) do nothing
        returning id`,
    'objects',
  );
  if (inserted.length > 0) {
    await input.record?.({ table: 'people', rowKey: { id }, op: 'insert', before: null });
    return { id };
  }
  return input.createdBy === 'admin'
    ? livePersonFor(tx, id, input.record, true)
    : personAfterMoves(tx, id, input.filingKey, input.record);
}

/**
 * Rules 2 and 3 of T-candidacy_filings: attaches the filing to the person's candidacy for the
 * election and party when one exists, else inserts the candidacy (`civicId('candidacies', key)`)
 * and its first filing row. Records every insert.
 */
export async function attachFiling(
  tx: Db | Tx,
  input: {
    filing: FilingFacts;
    personId: string;
    electionId: string;
    matchConfidence: number | null;
    /** When the filing was seen: the time its list was read, or now. */
    seenAt: Date;
    today: string;
    record: ChangeRecorder | null;
    log?: Logger;
  },
): Promise<{ candidacyId: string; created: boolean }> {
  const { filing, record } = input;
  const raw = filing.raw;
  // index: candidacies_person_election_key
  const [existing] = await tx.execute<{ id: string }>(
    sql`select id from candidacies
        where person_id = ${input.personId}::uuid and election_id = ${input.electionId}::uuid
          and party is not distinct from ${raw.party}::text`,
    'objects',
  );
  let candidacyId: string;
  let created: boolean;
  if (existing === undefined) {
    candidacyId = civicId('candidacies', filing.filingKey);
    created = true;
    const s = await suppressedColumns(tx, 'candidacies', filing.filingKey, input.log);
    const history = [
      { status: raw.status, on: raw.filed_on ?? input.today, source_url: raw.source_url },
    ];
    const confidence = unless(s, 'match_confidence', input.matchConfidence);
    await tx.execute(
      sql`insert into candidacies (id, filing_key, source, person_id, election_id, party, status,
                                   status_history, filed_on, raw_name, first_name, middle_name,
                                   last_name, suffix, source_url, match_confidence)
          values (${candidacyId}::uuid, ${filing.filingKey}, ${filing.source},
                  ${input.personId}::uuid, ${input.electionId}::uuid,
                  ${unless(s, 'party', raw.party)}, ${raw.status}, ${JSON.stringify(history)}::jsonb,
                  ${unless(s, 'filed_on', raw.filed_on)}::date, ${raw.name},
                  ${unless(s, 'first_name', raw.first_name)}, ${unless(s, 'middle_name', raw.middle_name)},
                  ${unless(s, 'last_name', raw.last_name)}, ${unless(s, 'suffix', raw.suffix)},
                  ${unless(s, 'source_url', raw.source_url)},
                  ${confidence === null ? null : String(confidence)}::numeric)`,
    );
    await record?.({
      table: 'candidacies',
      rowKey: { id: candidacyId },
      op: 'insert',
      before: null,
    });
  } else {
    candidacyId = existing.id;
    created = false;
  }
  await tx.execute(
    sql`insert into candidacy_filings (filing_key, candidacy_id, source, status, source_url, last_seen_at)
        values (${filing.filingKey}, ${candidacyId}::uuid, ${filing.source}, ${raw.status},
                ${raw.source_url}, ${input.seenAt.toISOString()}::timestamptz)`,
  );
  await record?.({
    table: 'candidacy_filings',
    rowKey: { filing_key: filing.filingKey },
    op: 'insert',
    before: null,
  });
  return { candidacyId, created };
}

/** Adds each alias to the person (`on conflict do nothing`), recording the rows inserted. */
export async function insertAliases(
  tx: Db | Tx,
  personId: string,
  aliases: readonly string[],
  record: ChangeRecorder | null,
): Promise<void> {
  for (const alias of new Set(aliases)) {
    // index: person_aliases primary key
    const inserted = await tx.execute<{ alias: string }>(
      sql`insert into person_aliases (person_id, alias) values (${personId}::uuid, ${alias})
          on conflict (person_id, alias) do nothing
          returning alias`,
      'objects',
    );
    if (inserted.length > 0) {
      await record?.({
        table: 'person_aliases',
        rowKey: { person_id: personId, alias },
        op: 'insert',
        before: null,
      });
    }
  }
}
