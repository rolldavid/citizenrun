import type { KindBundleStats, RecordsBundleFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { measurePartOf, partsOf, personMapCte } from './load-records-effective.ts';

// Step 7 of PIPE-records-loader, inside the load transaction: bodies and families, then each
// staged measure-part file, then each staged body-part file, then quotes, label changes, person
// documents and position summaries, then the deletions in foreign-key order. Each upsert writes every column its row schema carries, maps
// `_key` references back to ids by joins on source_key (offices by slug, people through the person
// map) and writes a row only when a value differs, so the same content twice writes nothing.
// Measures, bodies and families are retired, never deleted.

export type UpsertCounts = KindBundleStats['counts'];

export type RecordsUpsertContext = {
  readonly bundleId: string;
  readonly now: Date;
  /** Person key to resolved person id. */
  readonly persons: ReadonlyMap<string, string>;
  /** `<file>/<part>` of every staged file. */
  readonly stagedParts: ReadonlySet<string>;
  /** Rows staged per file. */
  readonly rows: Readonly<Partial<Record<RecordsBundleFileName, number>>>;
};

type Col = { readonly name: string; readonly value: SQL };
type Tally = { inserted: number; updated: number; retired: number };

const field = (column: string): SQL => sql`s.data ->> ${column}`;
const text = (name: string, column: string = name): Col => ({ name, value: field(column) });
const TYPES = {
  int: sql`int`,
  boolean: sql`boolean`,
  date: sql`date`,
  timestamptz: sql`timestamptz`,
} as const;
const cast =
  (type: keyof typeof TYPES) =>
  (name: string): Col => ({ name, value: sql`(${field(name)})::${TYPES[type]}` });
const int = cast('int');
const bool = cast('boolean');
const day = cast('date');
const instant = cast('timestamptz');
/** A jsonb column; JSON null is stored as SQL null. */
const json = (name: string): Col => ({
  name,
  value: sql`nullif(s.data -> ${name}, 'null'::jsonb)`,
});
/** A text[] column from a JSON array, in order. */
const textArray = (name: string): Col => ({
  name,
  value: sql`array(select t.v from jsonb_array_elements_text(s.data -> ${name}) with ordinality as t(v, i)
                    order by t.i)::text[]`,
});
const fixed = (name: string, value: SQL): Col => ({ name, value });
const ident = (name: string): SQL => sql`${sql.identifier(name)}`;
const join = (items: readonly SQL[]): SQL => sql.join([...items], sql`, `);
const idAndKey = [fixed('id', sql`s.id`), fixed('source_key', sql`s.source_key`)];

/** The staged rows of `file` in this bundle, aliased `s`, with the extra `where` of `also`. */
const fromStaged = (bundleId: string, file: RecordsBundleFileName, also: SQL = sql``): SQL =>
  sql`staging.money_records_rows s where s.bundle_id = ${bundleId}::uuid and s.file = ${file} ${also}`;

/** `not exists` a staged row of `file` whose source_key is `key`. */
const notStaged = (bundleId: string, file: RecordsBundleFileName, key: SQL): SQL =>
  sql`not exists (select 1 from staging.money_records_rows s
                  where s.bundle_id = ${bundleId}::uuid and s.file = ${file} and s.source_key = ${key})`;

const idOf = (table: string, keyField: string): SQL =>
  sql`(select t.id from ${ident(table)} t where t.source_key = s.data ->> ${keyField})`;
const PERSON = sql`(select pm.id from pm where pm.key = s.data ->> 'person_key')`;
const OFFICE = sql`(select o.id from offices o where o.slug = s.data ->> 'office_key')`;

type UpsertSpec = {
  readonly table: string;
  readonly conflict: readonly string[];
  readonly columns: readonly Col[];
  readonly from: SQL;
};

async function upsert(
  tx: Tx,
  c: RecordsUpsertContext,
  spec: UpsertSpec,
): Promise<{ inserted: number; updated: number }> {
  const table = ident(spec.table);
  const others = spec.columns.filter((col) => !spec.conflict.includes(col.name));
  const set = others.map((col) => sql`${ident(col.name)} = excluded.${ident(col.name)}`);
  const live = others.map((col) => sql`${table}.${ident(col.name)}`);
  const incoming = others.map((col) => sql`excluded.${ident(col.name)}`);
  const [row] = await tx.execute<{ inserted: number; updated: number }>(
    sql`with ${personMapCte(c.persons)}, up as (
          insert into ${table} (${join(spec.columns.map((col) => ident(col.name)))})
          select ${join(spec.columns.map((col) => col.value))}
          from ${spec.from}
          on conflict (${join(spec.conflict.map(ident))}) do update set ${join(set)}
          where row(${join(live)}) is distinct from row(${join(incoming)})
          returning (xmax = 0) as inserted
        )
        select count(*) filter (where inserted)::int as inserted,
               count(*) filter (where not inserted)::int as updated
        from up`,
    'objects',
  );
  return { inserted: row?.inserted ?? 0, updated: row?.updated ?? 0 };
}

async function countOf(tx: Tx, c: RecordsUpsertContext, statement: SQL): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(
    sql`with ${personMapCte(c.persons)}, gone as (${statement} returning 1)
        select count(*)::int as n from gone`,
    'objects',
  );
  return row?.n ?? 0;
}

const partsParam = (c: RecordsUpsertContext, file: RecordsBundleFileName): SQL =>
  sql`${sql.param(partsOf(c.stagedParts, file))}::text[]`;

/** The upsert spec of each file loaded by an upsert. */
function specs(c: RecordsUpsertContext): Partial<Record<RecordsBundleFileName, UpsertSpec>> {
  const b = c.bundleId;
  return {
    record_bodies: {
      table: 'record_bodies',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('name'),
        text('tier'),
        text('scope'),
        text('state'),
        textArray('office_type_ids'),
        fixed(
          'jurisdiction_id',
          sql`(select j.id from jurisdictions j where j.source_key = s.data ->> 'jurisdiction_key')`,
        ),
        text('legistar_client'),
        text('coverage'),
        text('coverage_reason'),
        text('stage'),
        text('audit_status'),
        day('audited_on'),
        day('listed_on'),
        day('directed_on'),
        day('window_from'),
        day('as_of'),
        json('composition'),
        json('asymmetry'),
        json('motion_rules'),
        text('motion_rules_version'),
        text('minutes_url'),
        text('source_url'),
        textArray('official_hosts'),
        int('sort'),
        fixed('retired_at', sql`null::timestamptz`),
      ],
      from: fromStaged(b, 'record_bodies'),
    },
    issue_families: {
      table: 'issue_families',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('issue_id'),
        text('topic_name'),
        text('issue_topic_name'),
        text('effect_phrase'),
        text('reverse_phrase'),
        text('outcome_name'),
        text('topic_name_es'),
        text('issue_topic_name_es'),
        text('effect_phrase_es'),
        text('reverse_phrase_es'),
        text('outcome_name_es'),
        textArray('exclusions'),
        text('country'),
        int('sort'),
        text('version'),
        fixed('retired_at', sql`null::timestamptz`),
      ],
      from: fromStaged(b, 'issue_families'),
    },
    measures: {
      table: 'measures',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        text('slug'),
        text('scope'),
        fixed('body_id', idOf('record_bodies', 'body_key')),
        text('session'),
        text('identifier'),
        text('measure_type'),
        text('title'),
        text('source_url'),
        fixed('field_meta', sql`s.data -> 'field_meta'`),
        fixed('retired_at', sql`null::timestamptz`),
      ],
      from: fromStaged(b, 'measures'),
    },
    measure_versions: {
      table: 'measure_versions',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('measure_id', idOf('measures', 'measure_key')),
        text('version_code'),
        day('version_date'),
        text('text_basis'),
        text('text_sha256'),
        int('text_chars'),
        text('source_url'),
      ],
      from: fromStaged(b, 'measure_versions'),
    },
    measure_labels: {
      table: 'measure_labels',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('measure_version_id', idOf('measure_versions', 'version_key')),
        fixed('measure_id', idOf('measures', 'measure_key')),
        text('issue_id'),
        fixed('family_id', idOf('issue_families', 'family_id')),
        text('country'),
        text('yes_means'),
        text('clean'),
        text('clean_quote'),
        bool('binding'),
        text('quote'),
        text('quote_source'),
        text('method'),
        text('status'),
        text('rubric_version'),
        text('model'),
        day('audited_on'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'measure_labels'),
    },
    measure_sponsors: {
      table: 'measure_sponsors',
      conflict: ['measure_id', 'person_id'],
      columns: [
        fixed('measure_id', idOf('measures', 'measure_key')),
        fixed('person_id', PERSON),
        text('role'),
      ],
      from: fromStaged(b, 'measure_sponsors'),
    },
    roll_calls: {
      table: 'roll_calls',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('body_id', idOf('record_bodies', 'body_key')),
        fixed('measure_id', idOf('measures', 'measure_key')),
        fixed('measure_version_id', idOf('measure_versions', 'version_key')),
        day('vote_date'),
        text('session'),
        text('roll_number'),
        text('motion_text'),
        text('kind'),
        text('yes_relation'),
        text('fast_track_statute'),
        text('contest'),
        int('yes_count'),
        int('no_count'),
        int('present_count'),
        int('not_voting_count'),
        json('party_tallies'),
        text('result'),
        bool('passed'),
        text('not_counted_reason'),
        text('source_url'),
        instant('checked_at'),
        // A row of a revision before ROLL_CALL_SOURCE_REVISION carries neither field: structured, no quote.
        fixed('read_from', sql`coalesce(${field('read_from')}, 'structured')`),
        text('source_quote'),
        // Null for a row of a revision before VOTE_BASIS_REVISION, which reads as `named`.
        text('vote_basis'),
      ],
      from: fromStaged(b, 'roll_calls'),
    },
    member_votes: {
      table: 'member_votes',
      conflict: ['roll_call_id', 'person_id'],
      columns: [
        fixed('roll_call_id', idOf('roll_calls', 'roll_call_key')),
        fixed('person_id', PERSON),
        text('option'),
        text('vote_basis'),
      ],
      from: fromStaged(b, 'member_votes'),
    },
    record_body_members: {
      table: 'record_body_members',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('body_id', idOf('record_bodies', 'body_key')),
        fixed('person_id', PERSON),
        fixed('office_id', OFFICE),
        day('first_day'),
        day('last_day'),
        bool('is_current'),
        int('roll_calls_in_service'),
        int('roll_calls_linked'),
        bool('complete'),
        int('votes_cast'),
      ],
      from: fromStaged(b, 'record_body_members'),
    },
    label_changes: {
      table: 'label_changes',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('bundle_kind', sql`'records'`),
        text('subject_type'),
        text('subject_key'),
        fixed('measure_id', idOf('measures', 'measure_key')),
        fixed('entity_id', sql`null::uuid`),
        text('issue_id'),
        json('old_value'),
        json('new_value'),
        text('reason'),
        fixed(
          'report_id',
          sql`(select rr.id from record_reports rr where rr.id = (s.data ->> 'report_id')::uuid)`,
        ),
        day('changed_on'),
      ],
      from: fromStaged(b, 'label_changes'),
    },
    person_documents: {
      table: 'person_documents',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('person_id', PERSON),
        text('scope'),
        text('family'),
        text('kind'),
        text('publisher'),
        text('title'),
        text('quote'),
        int('report_year'),
        day('filed_on'),
        day('published_on'),
        text('disposition'),
        text('filing_type_code'),
        text('document_url'),
        text('source_url'),
        text('match_basis'),
        instant('checked_at'),
      ],
      from: fromStaged(b, 'person_documents'),
    },
    position_summaries: {
      table: 'position_summaries',
      conflict: ['id'],
      columns: [
        ...idAndKey,
        fixed('person_id', PERSON),
        text('issue_id'),
        text('input_hash'),
        int('tier'),
        text('model'),
        text('prompt_version'),
        instant('generated_at'),
        json('sentences'),
      ],
      from: fromStaged(b, 'position_summaries'),
    },
  };
}

function addTally(counts: Map<string, Tally>, table: string, add: Partial<Tally>): void {
  const tally = counts.get(table) ?? { inserted: 0, updated: 0, retired: 0 };
  tally.inserted += add.inserted ?? 0;
  tally.updated += add.updated ?? 0;
  tally.retired += add.retired ?? 0;
  counts.set(table, tally);
}

/** Retires live rows of `table` not staged: every unretired row, or those of the staged parts `partFilter` names. */
async function retireMissing(
  tx: Tx,
  c: RecordsUpsertContext,
  table: 'record_bodies' | 'issue_families' | 'measures',
  partFilter: SQL = sql`true`,
): Promise<number> {
  return countOf(
    tx,
    c,
    sql`update ${ident(table)} m set retired_at = ${c.now.toISOString()}::timestamptz
        where m.retired_at is null and ${partFilter} and ${notStaged(c.bundleId, table, sql`m.source_key`)}`,
  );
}

/** The person quotes of T-person_quotes in four statements, so two current quotes never meet (D-585). */
async function loadQuotes(tx: Tx, c: RecordsUpsertContext): Promise<Tally> {
  const b = c.bundleId;
  const staged = sql`staging.money_records_rows s
    where s.bundle_id = ${b}::uuid and s.file = 'person_quotes'`;
  const replacedId = sql`(select r.id from staging.money_records_rows r
                          where r.bundle_id = ${b}::uuid and r.file = 'person_quotes'
                            and r.source_key = s.data ->> 'replaced_by_key')`;
  const replacedFirst = await countOf(
    tx,
    c,
    sql`update person_quotes q set replaced_by = ${replacedId}
        from ${staged} and s.source_key = q.source_key
          and s.data ->> 'replaced_by_key' is not null and q.replaced_by is null`,
  );
  const deleted = await countOf(
    tx,
    c,
    sql`delete from person_quotes q where ${notStaged(b, 'person_quotes', sql`q.source_key`)}`,
  );
  const columns = sql`person_id = (select pm.id from pm where pm.key = s.data ->> 'person_key'),
    issue_id = s.data ->> 'issue_id',
    roll_call_id = (select t.id from roll_calls t where t.source_key = s.data ->> 'roll_call_key'),
    quote = s.data ->> 'quote',
    source_kind = s.data ->> 'source_kind',
    source_url = s.data ->> 'source_url',
    page_date = (s.data ->> 'page_date')::date,
    checked_at = (s.data ->> 'checked_at')::timestamptz,
    replaced_by = ${replacedId}`;
  const updated = await countOf(
    tx,
    c,
    sql`update person_quotes q set ${columns}
        from ${staged} and s.source_key = q.source_key
          and row(q.person_id, q.issue_id, q.roll_call_id, q.quote, q.source_kind, q.source_url,
                  q.page_date, q.checked_at, q.replaced_by)
              is distinct from
              row((select pm.id from pm where pm.key = s.data ->> 'person_key'), s.data ->> 'issue_id',
                  (select t.id from roll_calls t where t.source_key = s.data ->> 'roll_call_key'),
                  s.data ->> 'quote', s.data ->> 'source_kind', s.data ->> 'source_url',
                  (s.data ->> 'page_date')::date, (s.data ->> 'checked_at')::timestamptz, ${replacedId})`,
  );
  const [inserted] = await tx.execute<{ n: number }>(
    sql`with ${personMapCte(c.persons)}, up as (
          insert into person_quotes (id, source_key, person_id, issue_id, roll_call_id, quote, source_kind,
                                     source_url, page_date, checked_at, replaced_by)
          select s.id, s.source_key, (select pm.id from pm where pm.key = s.data ->> 'person_key'),
                 s.data ->> 'issue_id',
                 (select t.id from roll_calls t where t.source_key = s.data ->> 'roll_call_key'),
                 s.data ->> 'quote', s.data ->> 'source_kind', s.data ->> 'source_url',
                 (s.data ->> 'page_date')::date, (s.data ->> 'checked_at')::timestamptz, ${replacedId}
          from ${staged}
            and not exists (select 1 from person_quotes q where q.source_key = s.source_key)
          order by s.data ->> 'replaced_by_key' nulls last, s.line
          returning 1
        )
        select count(*)::int as n from up`,
    'objects',
  );
  return { inserted: inserted?.n ?? 0, updated: replacedFirst + updated, retired: deleted };
}

/** The claims of the staged claim parts: the flat columns, then each evidence list expanded. */
async function insertClaims(
  tx: Tx,
  c: RecordsUpsertContext,
): Promise<{ claims: number; evidence: number }> {
  const b = c.bundleId;
  const [claims] = await tx.execute<{ n: number }>(
    sql`with ${personMapCte(c.persons)}, up as (
          insert into position_claims (id, source_key, person_id, body_id, office_id, issue_id, family_id, kind,
                                       advances_for, advances_of, reverses_for, reverses_of,
                                       advances_passed, reverses_passed, k_side, m_counted, not_voting,
                                       fast_track, category, window_from, window_to, rule_version, rubric_version)
          select s.id, s.source_key, ${PERSON}, ${idOf('record_bodies', 'body_key')}, ${OFFICE},
                 s.data ->> 'issue_id', ${idOf('issue_families', 'family_id')}, s.data ->> 'kind',
                 (s.data -> 'advances' ->> 'for')::int, (s.data -> 'advances' ->> 'of')::int,
                 (s.data -> 'reverses' ->> 'for')::int, (s.data -> 'reverses' ->> 'of')::int,
                 (s.data -> 'advances' ->> 'passed')::int, (s.data -> 'reverses' ->> 'passed')::int,
                 (s.data ->> 'k_side')::int, (s.data ->> 'm_counted')::int, (s.data ->> 'not_voting')::int,
                 (s.data ->> 'fast_track')::int, s.data ->> 'category',
                 (s.data -> 'window' ->> 'from')::date, (s.data -> 'window' ->> 'to')::date,
                 s.data ->> 'rule_version', s.data ->> 'rubric_version'
          from ${fromStaged(b, 'position_claims')}
          returning 1
        )
        select count(*)::int as n from up`,
    'objects',
  );
  const [evidence] = await tx.execute<{ n: number }>(
    sql`with ${personMapCte(c.persons)}, up as (
          insert into position_claim_evidence (claim_id, ordinal, type, roll_call_id, person_id, measure_id,
                                               measure_label_id, money_receipt_id, person_quote_id, vote,
                                               yes_means, counted)
          select s.id, e.i, e.v ->> 'type',
                 case when e.v ->> 'type' = 'roll_call'
                      then (select t.id from roll_calls t where t.source_key = e.v ->> 'key') end,
                 case when e.v ->> 'type' = 'roll_call' then ${PERSON} end,
                 case when e.v ->> 'type' = 'measure'
                      then (select t.id from measures t where t.source_key = e.v ->> 'key') end,
                 case when e.v ->> 'type' in ('roll_call', 'measure')
                      then (select t.id from measure_labels t where t.source_key = e.v ->> 'label') end,
                 case when e.v ->> 'type' = 'money'
                      then (select t.id from money_receipts t where t.source_key = e.v ->> 'key') end,
                 case when e.v ->> 'type' = 'quote'
                      then (select t.id from person_quotes t where t.source_key = e.v ->> 'key') end,
                 case when e.v ->> 'type' = 'roll_call' then e.v ->> 'vote' end,
                 e.v ->> 'yes_means', (e.v ->> 'counted')::boolean
          from staging.money_records_rows s
          cross join lateral jsonb_array_elements(s.data -> 'evidence') with ordinality as e(v, i)
          where s.bundle_id = ${b}::uuid and s.file = 'position_claims'
          returning 1
        )
        select count(*)::int as n from up`,
    'objects',
  );
  return { claims: claims?.n ?? 0, evidence: evidence?.n ?? 0 };
}

/**
 * Step 7: every staged file into its table, in the loader's file order, with the retirements and the
 * deletions after the inserts that replace them. A delete a foreign key refuses throws, and the
 * caller rolls the transaction back.
 */
export async function applyRecordsUpsert(tx: Tx, c: RecordsUpsertContext): Promise<UpsertCounts> {
  const b = c.bundleId;
  const spec = specs(c);
  const tallies = new Map<string, Tally>();
  const staged = (file: RecordsBundleFileName): boolean => partsOf(c.stagedParts, file).length > 0;
  const up = async (file: RecordsBundleFileName): Promise<void> => {
    const s = spec[file];
    if (s !== undefined && staged(file)) {
      addTally(tallies, s.table, await upsert(tx, c, s));
    }
  };

  // 1. Bodies and families, then the retirement of those the files no longer have.
  for (const table of ['record_bodies', 'issue_families'] as const) {
    if (staged(table)) {
      await up(table);
      addTally(tallies, table, { retired: await retireMissing(tx, c, table) });
    }
  }

  // 2. The staged measure-part files.
  if (staged('measures')) {
    await up('measures');
    addTally(tallies, 'measures', {
      retired: await retireMissing(
        tx,
        c,
        'measures',
        sql`${measurePartOf('m')} = any(${partsParam(c, 'measures')})`,
      ),
    });
  }
  await up('measure_versions');
  await up('measure_labels');
  if (staged('measure_sponsors')) {
    await up('measure_sponsors');
    addTally(tallies, 'measure_sponsors', {
      retired: await countOf(
        tx,
        c,
        sql`delete from measure_sponsors ms using measures m
            where m.id = ms.measure_id and ${measurePartOf('m')} = any(${partsParam(c, 'measure_sponsors')})
              and not exists (select 1 from staging.money_records_rows s
                              join pm on pm.key = s.data ->> 'person_key'
                              where s.bundle_id = ${b}::uuid and s.file = 'measure_sponsors'
                                and s.data ->> 'measure_key' = m.source_key and pm.id = ms.person_id)`,
      ),
    });
  }

  // 3. The staged body-part files: claims of a staged claim part go first (their evidence cascades).
  if (staged('position_claims')) {
    addTally(tallies, 'position_claims', {
      retired: await countOf(
        tx,
        c,
        sql`delete from position_claims pc using record_bodies rb
            where rb.id = pc.body_id and rb.source_key = any(${partsParam(c, 'position_claims')})`,
      ),
    });
  }
  await up('roll_calls');
  await up('member_votes');
  await up('record_body_members');
  if (staged('position_claims')) {
    const inserted = await insertClaims(tx, c);
    addTally(tallies, 'position_claims', { inserted: inserted.claims });
    addTally(tallies, 'position_claim_evidence', { inserted: inserted.evidence });
  }

  // 4 and 5. Quotes, then the change log, which is never deleted.
  if (staged('person_quotes')) {
    const quotes = await loadQuotes(tx, c);
    addTally(tallies, 'person_quotes', quotes);
  }
  await up('label_changes');

  // The person documents (T-person_documents), only when the bundle lists their file: upserted by
  // id, then every row the file no longer has deleted. A lower revision leaves the table alone.
  if (staged('person_documents')) {
    await up('person_documents');
    addTally(tallies, 'person_documents', {
      retired: await countOf(
        tx,
        c,
        sql`delete from person_documents d
            where ${notStaged(b, 'person_documents', sql`d.source_key`)}`,
      ),
    });
  }

  // The position summaries (T-position_summaries, D-943): the rows the file no longer has are
  // deleted first, so a pair whose key changed never meets its old row, then the file is upserted
  // by id. A bundle that lists no position_summaries file leaves no summary: none was built
  // against its records.
  addTally(tallies, 'position_summaries', {
    retired: await countOf(
      tx,
      c,
      staged('position_summaries')
        ? sql`delete from position_summaries p
              where ${notStaged(b, 'position_summaries', sql`p.source_key`)}`
        : sql`delete from position_summaries p`,
    ),
  });
  await up('position_summaries');

  // 6. Deletions, in foreign-key order.
  if (staged('member_votes')) {
    addTally(tallies, 'member_votes', {
      retired: await countOf(
        tx,
        c,
        sql`delete from member_votes mv using roll_calls r, record_bodies rb
            where r.id = mv.roll_call_id and rb.id = r.body_id
              and rb.source_key = any(${partsParam(c, 'member_votes')})
              and not exists (select 1 from staging.money_records_rows s
                              join pm on pm.key = s.data ->> 'person_key'
                              where s.bundle_id = ${b}::uuid and s.file = 'member_votes'
                                and s.part = rb.source_key
                                and s.data ->> 'roll_call_key' = r.source_key and pm.id = mv.person_id)`,
      ),
    });
  }
  if (staged('roll_calls')) {
    addTally(tallies, 'roll_calls', {
      retired: await countOf(
        tx,
        c,
        sql`delete from roll_calls r using record_bodies rb
            where rb.id = r.body_id and rb.source_key = any(${partsParam(c, 'roll_calls')})
              and ${notStaged(b, 'roll_calls', sql`r.source_key`)}`,
      ),
    });
  }
  for (const table of ['measure_labels', 'measure_versions'] as const) {
    if (staged(table)) {
      addTally(tallies, table, {
        retired: await countOf(
          tx,
          c,
          sql`delete from ${ident(table)} x using measures m
              where m.id = x.measure_id and ${measurePartOf('m')} = any(${partsParam(c, table)})
                and ${notStaged(b, table, sql`x.source_key`)}`,
        ),
      });
    }
  }
  if (staged('record_body_members')) {
    addTally(tallies, 'record_body_members', {
      retired: await countOf(
        tx,
        c,
        sql`delete from record_body_members bm using record_bodies rb
            where rb.id = bm.body_id and rb.source_key = any(${partsParam(c, 'record_body_members')})
              and ${notStaged(b, 'record_body_members', sql`bm.source_key`)}`,
      ),
    });
  }

  const counts: UpsertCounts = {};
  const tables = [
    'record_bodies',
    'issue_families',
    'measures',
    'measure_versions',
    'measure_labels',
    'measure_sponsors',
    'roll_calls',
    'member_votes',
    'record_body_members',
    'position_claims',
    'person_quotes',
    'label_changes',
    'person_documents',
    'position_summaries',
  ] as const;
  for (const table of tables) {
    const tally = tallies.get(table) ?? { inserted: 0, updated: 0, retired: 0 };
    counts[table] = { rows: c.rows[table] ?? 0, ...tally };
  }
  const evidence = tallies.get('position_claim_evidence') ?? {
    inserted: 0,
    updated: 0,
    retired: 0,
  };
  counts.position_claim_evidence = { rows: evidence.inserted, ...evidence };
  return counts;
}
