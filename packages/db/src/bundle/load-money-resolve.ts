import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import type { MoneyKindFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { MONEY_FAILURES_KEPT } from './load-money-stage.ts';
import { inCheck, makeSet } from './money-gate-sets.ts';
import type { GateFailure, ReferenceFailureSummary } from './load-money-stage.ts';

// Step 3 of PIPE-money-loader (F9): person keys resolved through people or candidacy_filings and
// followed along merged_into; rows resting only on a pending `filing:` key skipped and counted;
// every other key a staged row names checked by an anti-join over staging.

/** The longest merged_into chain a person key may follow before it fails `references`. */
export const MONEY_MERGE_CHAIN_MAX = 20;

export type PersonResolution = {
  /** Person key to the surviving person's id. */
  readonly resolved: ReadonlyMap<string, string>;
  /** `filing:` keys with no candidacy_filings row yet. */
  readonly pending: ReadonlySet<string>;
  /** Every other key that does not resolve, or whose merge chain is too long. */
  readonly unknown: ReadonlySet<string>;
};

/** Resolves person keys by F9: `filing:<filing key>` through candidacy_filings to its candidacy's person, any other key through people.source_key, then along merged_into. */
export async function resolvePersonKeys(
  db: Db | Tx,
  keys: readonly string[],
): Promise<PersonResolution> {
  const resolved = new Map<string, string>();
  const pending = new Set<string>();
  const unknown = new Set<string>();
  if (keys.length === 0) {
    return { resolved, pending, unknown };
  }
  // index: people_source_key_key, candidacy_filings pkey, people pkey (the chain)
  const rows = await db.execute<{
    key: string;
    is_filing: boolean;
    filing_known: boolean;
    person_id: string | null;
    too_long: boolean;
  }>(
    sql`with recursive k as (
          select distinct unnest(${sql.param([...keys])}::text[]) as key
        ),
        direct as (
          select k.key,
                 k.key like 'filing:%' as is_filing,
                 f.filing_key is not null as filing_known,
                 coalesce(p.id, c.person_id) as person_id
          from k
          left join people p on k.key not like 'filing:%' and p.source_key = k.key
          left join candidacy_filings f on k.key like 'filing:%' and f.filing_key = substr(k.key, 8)
          left join candidacies c on c.id = f.candidacy_id
        ),
        chain as (
          select d.key, d.person_id, 0 as hops from direct d where d.person_id is not null
          union all
          select ch.key, p.merged_into, ch.hops + 1
          from chain ch
          join people p on p.id = ch.person_id
          where p.merged_into is not null and ch.hops <= ${MONEY_MERGE_CHAIN_MAX}
        ),
        last as (
          select distinct on (key) key, person_id, hops from chain order by key, hops desc
        )
        select d.key, d.is_filing, d.filing_known, l.person_id,
               coalesce(l.hops > ${MONEY_MERGE_CHAIN_MAX}, false) as too_long
        from direct d
        left join last l on l.key = d.key`,
    'objects',
  );
  for (const row of rows) {
    if (row.person_id !== null && !row.too_long) {
      resolved.set(row.key, row.person_id);
    } else if (row.is_filing && !row.filing_known) {
      pending.add(row.key);
    } else {
      unknown.add(row.key);
    }
  }
  return { resolved, pending, unknown };
}

/** The staged rows of one file of this bundle, as `alias(line, source_key, data)`. */
export function staged(bundleId: string, file: MoneyKindFileName): SQL {
  return sql`(select s.line, s.source_key, s.data from staging.money_records_rows s
              where s.bundle_id = ${bundleId}::uuid and s.file = ${file} and s.part = '')`;
}

/** The files whose rows may name a person key, and are skipped while it is pending (F9). */
const PERSON_KEY_FILES = sql`('finance_filer_links', 'money_person_cycles', 'state_lobbying_rows',
                              'money_category_breakdowns', 'money_seat_cycles')`;

/** The distinct person keys the staged rows of PERSON_KEY_FILES name. */
export async function stagedPersonKeys(db: Db | Tx, bundleId: string): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(
    sql`select distinct s.data ->> 'person_key' as key from staging.money_records_rows s
        where s.bundle_id = ${bundleId}::uuid
          and s.file in ${PERSON_KEY_FILES}
          and s.data ->> 'person_key' is not null
        order by 1`,
    'objects',
  );
  return rows.map((row) => row.key);
}

/**
 * The filer a staged finance link `l` names, as `<filer kind>:<filer id>`, null when it names none: a
 * receipt of the link's scope and cycle that names the same filer is the link's (T-money_receipts).
 */
export const LINK_FILER = sql`
  (l.data ->> 'filer_kind') || ':' || case l.data ->> 'filer_kind'
    when 'fec_committee' then l.data ->> 'fec_committee_id'
    when 'fec_candidate' then l.data ->> 'fec_candidate_id'
    when 'state_filer' then l.data ->> 'state_filer_id' end`;

/** The filers a staged receipt `r` names, `k.filer` in the form of LINK_FILER: one row for each. */
export const RECEIPT_FILERS = sql`
  cross join lateral (values
    ('fec_committee:' || (r.data ->> 'recipient_committee_id')),
    ('fec_candidate:' || (r.data ->> 'candidate_id')),
    ('state_filer:' || (r.data ->> 'state_filer_id'))) as k(filer)`;

/**
 * Whether a staged finance link `l` is of a person's own campaign, which money_gate_18 asks of each
 * spending line and report: a federal `P` or `A` committee link of kind campaign, or a state filer link.
 */
export const OWN_CAMPAIGN_LINK = sql`(
  (l.data ->> 'filer_kind' = 'fec_committee' and l.data ->> 'scope' = 'federal'
     and l.data ->> 'link_kind' = 'campaign' and l.data ->> 'fec_designation' in ('P', 'A'))
  or (l.data ->> 'filer_kind' = 'state_filer' and l.data ->> 'scope' <> 'federal'))`;

/** The filer's own id in a staged finance link, spending line or report. */
export const OWN_FILER_ID = (row: SQL): SQL =>
  sql`coalesce(${row}.data ->> 'fec_committee_id', ${row}.data ->> 'state_filer_id')`;

/**
 * Deletes from staging the rows of PERSON_KEY_FILES whose person key is pending; every staged receipt
 * that has a matching staged link and whose matching links are all pending; and every spending line,
 * with its payees, and every report whose filer has an own-campaign link in the period, all of them
 * pending. A row with no such link stays, for the gates to refuse. A win benchmark goes with a staged
 * person cycle of a pending winner, and a comparison when its count is right only with the campaigns of
 * pending links in it: any other stays, for money_gate_13. All sets are read before the first delete.
 * Returns how many rows were skipped.
 */
export async function skipPendingRows(
  db: Db | Tx,
  bundleId: string,
  pending: ReadonlySet<string>,
): Promise<number> {
  if (pending.size === 0) {
    return 0;
  }
  const keys = sql.param([...pending]);
  return inCheck(db, async (tx) => {
    const skip = async (file: MoneyKindFileName, set: string): Promise<number> => {
      const [row] = await tx.execute<{ n: number }>(
        sql`with gone as (
              delete from staging.money_records_rows r
              using ${sql.identifier(set)} x
              where r.bundle_id = ${bundleId}::uuid and r.file = ${file} and r.part = ''
                and r.line = x.line
              returning 1
            )
            select count(*)::int as n from gone`,
        'objects',
      );
      return row?.n ?? 0;
    };
    // `kept`: a link of the filer names a person who is not pending.
    await makeSet(
      tx,
      'skip_filers',
      sql`select l.data ->> 'scope' as scope, (l.data ->> 'cycle')::int as cycle, ${LINK_FILER} as filer,
                 coalesce(bool_or((l.data ->> 'person_key') <> all(${keys}::text[])), false) as kept
          from ${staged(bundleId, 'finance_filer_links')} l
          group by 1, 2, 3`,
    );
    await makeSet(
      tx,
      'skip_receipts',
      sql`select r.line from ${staged(bundleId, 'money_receipts')} r
          ${RECEIPT_FILERS}
          join skip_filers f
            on f.filer = k.filer and f.scope = r.data ->> 'scope' and f.cycle = (r.data ->> 'cycle')::int
          group by r.line
          having not bool_or(f.kept)`,
    );
    await makeSet(
      tx,
      'skip_own_filers',
      sql`select l.data ->> 'scope' as scope, (l.data ->> 'cycle')::int as cycle,
                 ${OWN_FILER_ID(sql`l`)} as filer
          from ${staged(bundleId, 'finance_filer_links')} l
          where ${OWN_CAMPAIGN_LINK}
          group by 1, 2, 3
          having not coalesce(bool_or((l.data ->> 'person_key') <> all(${keys}::text[])), false)`,
    );
    const ofOwnFilers = (file: 'money_spending_lines' | 'money_reports'): SQL =>
      sql`select r.line, r.source_key from ${staged(bundleId, file)} r
          join skip_own_filers f
            on f.filer = ${OWN_FILER_ID(sql`r`)} and f.scope = r.data ->> 'scope'
               and f.cycle = (r.data ->> 'cycle')::int`;
    await makeSet(tx, 'skip_spending', ofOwnFilers('money_spending_lines'));
    await makeSet(tx, 'skip_reports', ofOwnFilers('money_reports'));
    await makeSet(
      tx,
      'skip_payees',
      sql`select p.line from ${staged(bundleId, 'money_spending_payees')} p
          join skip_spending l on l.source_key = p.data ->> 'line_source_key'`,
    );
    await makeSet(
      tx,
      'skip_benchmarks',
      sql`select distinct b.line from ${staged(bundleId, 'money_win_benchmarks')} b
          cross join lateral jsonb_array_elements_text(b.data -> 'winner_person_cycles') as w(key)
          join ${staged(bundleId, 'money_person_cycles')} p on p.source_key = w.key
          where (p.data ->> 'person_key') = any(${keys}::text[])`,
    );
    await makeSet(
      tx,
      'skip_campaigns',
      sql`select l.data ->> 'campaign_group' as campaign_group, l.data ->> 'fec_committee_id' as committee,
                 (l.data ->> 'cycle')::int as cycle, (l.data ->> 'person_key') <> all(${keys}::text[]) as kept
          from ${staged(bundleId, 'finance_filer_links')} l
          where l.data ->> 'filer_kind' = 'fec_committee' and l.data ->> 'link_kind' = 'campaign'`,
    );
    await makeSet(
      tx,
      'skip_comparisons',
      sql`select c.line from ${staged(bundleId, 'money_comparisons')} c
          join (select r.data ->> 'entity_key' as entity_key, l.cycle, r.data ->> 'channel' as channel,
                       l.campaign_group, count(distinct l.committee) as campaigns
                from ${staged(bundleId, 'money_receipts')} r
                join skip_campaigns l
                  on l.committee = r.data ->> 'recipient_committee_id' and l.cycle = (r.data ->> 'cycle')::int
                where not (r.data ->> 'small_group')::boolean
                  and (r.data ->> 'amount_net_cents')::numeric >= ${ROW_FLOOR_CENTS}
                group by 1, 2, 3, 4
                having count(distinct l.committee) > count(distinct l.committee) filter (where l.kept)) x
            on x.entity_key = c.data ->> 'entity_key' and x.cycle = (c.data ->> 'cycle')::int
               and x.channel = c.data ->> 'channel' and x.campaign_group = c.data ->> 'campaign_group'
               and x.campaigns = (c.data ->> 'campaigns_count')::int`,
    );
    const campaigns =
      (await skip('money_receipts', 'skip_receipts')) +
      (await skip('money_spending_payees', 'skip_payees')) +
      (await skip('money_spending_lines', 'skip_spending')) +
      (await skip('money_reports', 'skip_reports')) +
      (await skip('money_win_benchmarks', 'skip_benchmarks')) +
      (await skip('money_comparisons', 'skip_comparisons'));
    const [people] = await tx.execute<{ n: number }>(
      sql`with gone as (
            delete from staging.money_records_rows s
            where s.bundle_id = ${bundleId}::uuid
              and s.file in ${PERSON_KEY_FILES}
              and (s.data ->> 'person_key') = any(${keys}::text[])
            returning 1
          )
          select count(*)::int as n from gone`,
      'objects',
    );
    return campaigns + (people?.n ?? 0);
  });
}

/** A person map as two parallel arrays, for `unnest(keys, ids) as pm(key, id)`. */
export function personArrays(persons: ReadonlyMap<string, string>): { keys: SQL; ids: SQL } {
  const entries = [...persons.entries()];
  return {
    keys: sql`${sql.param(entries.map(([key]) => key))}`,
    ids: sql`${sql.param(entries.map(([, id]) => id))}`,
  };
}

/** The first MONEY_FAILURES_KEPT `(file, line)` pairs a query yields, in file and line order, and the total. */
export async function firstFailures(
  db: Db | Tx,
  query: SQL,
): Promise<{ failures: GateFailure[]; total: number }> {
  const rows = await db.execute<{ file: MoneyKindFileName; line: number; total: number }>(
    sql`select f.file, f.line, count(*) over ()::int as total
        from (select distinct q.file, q.line from (${query}) q) f
        order by f.file, f.line
        limit ${MONEY_FAILURES_KEPT}`,
    'objects',
  );
  return {
    failures: rows.map((row) => ({ file: row.file, line: row.line })),
    total: rows[0]?.total ?? 0,
  };
}

/**
 * The `references` check of step 3 over the staged rows: every entity, group, office, election,
 * office type and issue a row names resolves, every person key resolves (unknown keys fail), and no two
 * staged person cycles resolve to one person, scope and cycle. Returns the first line references,
 * total failing row count, and aggregate counts by file and by scope/key namespace (never a person
 * key or name).
 */
export async function checkReferences(
  db: Db | Tx,
  bundleId: string,
  persons: PersonResolution,
): Promise<{ failures: GateFailure[]; total: number; summary: ReferenceFailureSummary }> {
  const b = bundleId;
  const entityStaged = (column: string): SQL =>
    sql`exists (select 1 from ${staged(b, 'donor_entities')} e where e.source_key = x.data ->> ${column})`;
  // The change log is permanent, so it keeps the rows of a donor that has left the bundle. Such a
  // subject's log ends with the label removed, or with a platform flag that is false. The last day
  // each subject ended on is found once: looked up in the log for every row, it took minutes.
  const labelEnds = sql`
    select l.data ->> 'subject_type' as subject_type, l.data ->> 'subject_key' as subject_key,
           max(l.data ->> 'changed_on') as last_on
    from ${staged(b, 'label_changes')} l
    where l.data ->> 'new_value' is null
       or l.data -> 'new_value' = '{"is_platform": false}'::jsonb
    group by 1, 2`;
  const { keys, ids } = personArrays(persons.resolved);
  const unknown = sql.param([...persons.unknown]);
  const personNamespace = sql`
    case
      when position(':' in coalesce(x.data ->> 'person_key', '')) > 1
      then split_part(x.data ->> 'person_key', ':', 1)
      else 'other'
    end`;
  const query = sql`
    select 'donor_entities' as file, x.line, null::text as scope, null::text as namespace
      from ${staged(b, 'donor_entities')} x
      where x.data ->> 'group_key' is not null
        and not exists (select 1 from ${staged(b, 'entity_groups')} g where g.source_key = x.data ->> 'group_key')
    union all
    select 'donor_entity_names', x.line, null::text, null::text
      from ${staged(b, 'donor_entity_names')} x
      where not ${entityStaged('entity_key')}
    union all
    select 'entity_links', x.line, null::text, null::text
      from ${staged(b, 'entity_links')} x
      where not ${entityStaged('from_entity_key')}
         or (x.data ->> 'to_entity_key' is not null and not ${entityStaged('to_entity_key')})
    union all
    select 'money_filers', x.line, null::text, null::text
      from ${staged(b, 'money_filers')} x where not ${entityStaged('entity_key')}
    union all
    select 'money_receipts', x.line, nullif(x.data ->> 'scope', ''), 'entity'
      from ${staged(b, 'money_receipts')} x where not ${entityStaged('entity_key')}
    union all
    select 'money_comparisons', x.line, nullif(x.data ->> 'scope', ''), 'entity'
      from ${staged(b, 'money_comparisons')} x where not ${entityStaged('entity_key')}
    union all
    select 'entity_topic_links', x.line, null::text, null::text
      from ${staged(b, 'entity_topic_links')} x
      where not ${entityStaged('entity_key')}
         or not exists (select 1 from issues i where i.id = x.data ->> 'issue_id')
    union all
    select 'issue_money_lists', x.line, null::text, null::text
      from ${staged(b, 'issue_money_lists')} x
      where not exists (select 1 from issues i where i.id = x.data ->> 'issue_id')
    union all
    select 'label_changes', x.line, null::text, null::text
      from ${staged(b, 'label_changes')} x
      left join (${labelEnds}) ended
        on ended.subject_type = x.data ->> 'subject_type'
       and ended.subject_key = x.data ->> 'subject_key'
      where (x.data ->> 'entity_key' is not null and not ${entityStaged('entity_key')}
             and not coalesce(ended.last_on >= x.data ->> 'changed_on', false))
         or (x.data ->> 'issue_id' is not null
             and not exists (select 1 from issues i where i.id = x.data ->> 'issue_id'))
    union all
    select 'money_win_benchmarks', x.line, nullif(x.data ->> 'scope', ''), 'office_type'
      from ${staged(b, 'money_win_benchmarks')} x
      where not exists (select 1 from office_types t where t.id = x.data ->> 'office_type_id')
    union all
    select 'money_seat_cycles', x.line, nullif(x.data ->> 'scope', ''), 'office'
      from ${staged(b, 'money_seat_cycles')} x
      where not exists (select 1 from offices o where o.source_key = x.data ->> 'office_key')
    union all
    select 'money_person_cycles', x.line, nullif(x.data ->> 'scope', ''),
      case
        when x.data ->> 'office_key' is not null
         and not exists (select 1 from offices o where o.source_key = x.data ->> 'office_key')
        then 'office'
        else 'election'
      end
      from ${staged(b, 'money_person_cycles')} x
      where (x.data ->> 'office_key' is not null
             and not exists (select 1 from offices o where o.source_key = x.data ->> 'office_key'))
         or (x.data ->> 'election_key' is not null
             and not exists (select 1 from elections e where e.source_key = x.data ->> 'election_key'))
    union all
    select x.file, x.line, nullif(x.data ->> 'scope', ''), ${personNamespace}
      from staging.money_records_rows x
      where x.bundle_id = ${b}::uuid
        and x.file in ('finance_filer_links', 'money_person_cycles', 'money_seat_cycles')
        and (x.data ->> 'person_key') = any(${unknown}::text[])
    union all
    select 'money_person_cycles', x.line, nullif(x.data ->> 'scope', ''), 'merged_person'
      from ${staged(b, 'money_person_cycles')} x
      join unnest(${keys}::text[], ${ids}::uuid[]) as pm(key, id) on pm.key = x.data ->> 'person_key'
      where exists (
        select 1 from ${staged(b, 'money_person_cycles')} y
        join unnest(${keys}::text[], ${ids}::uuid[]) as py(key, id) on py.key = y.data ->> 'person_key'
        where py.id = pm.id and y.line <> x.line
          and y.data ->> 'scope' = x.data ->> 'scope'
          and (y.data ->> 'cycle')::int = (x.data ->> 'cycle')::int)`;
  const found = await firstFailures(db, query);
  if (found.total === 0) {
    return { ...found, summary: { byFile: [], byScopeNamespace: [] } };
  }
  const deduped = sql`
    select distinct on (q.file, q.line) q.file, q.line, q.scope, q.namespace
    from (${query}) q
    order by q.file, q.line, q.scope nulls last, q.namespace nulls last`;
  const byFileRows = await db.execute<{ file: MoneyKindFileName; n: number }>(
    sql`select d.file, count(*)::int as n
        from (${deduped}) d
        group by d.file
        order by n desc, d.file asc`,
    'objects',
  );
  const byScopeRows = await db.execute<{ scope: string; namespace: string; n: number }>(
    sql`select d.scope, d.namespace, count(*)::int as n
        from (${deduped}) d
        where d.scope is not null and d.namespace is not null
        group by d.scope, d.namespace
        order by n desc, d.scope asc, d.namespace asc`,
    'objects',
  );
  return {
    ...found,
    summary: {
      byFile: byFileRows.map((row) => ({ file: row.file, count: row.n })),
      byScopeNamespace: byScopeRows.map((row) => ({
        scope: row.scope,
        namespace: row.namespace,
        count: row.n,
      })),
    },
  };
}
