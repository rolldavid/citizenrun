import {
  STATE_CODES,
  TOTALS_CHECK_REVISION,
  looksLikePersonName,
  looksPersonal,
} from '@citizenrun/shared';
import {
  BDonorCategorySchema,
  BMoneyCategoryBreakdownSchema,
  BMoneySpendingLineSchema,
  BMoneySpendingPayeeSchema,
  BMoneyWinBenchmarkSchema,
  BStateLobbyingRowSchema,
  GIFT_DONOR_FLOOR,
  PLACE_DONOR_FLOOR,
  PLACE_GIFT_FLOOR,
  WIN_BENCHMARK_SAMPLE_FLOOR,
  categoryBreakdownKey,
  winBenchmarkMedianCents,
} from '@citizenrun/shared/kinds';
import type { BMoneyCategoryBreakdown } from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyKindFileName } from '@citizenrun/shared/kinds';
import {
  ROW_FLOOR_CENTS,
  agreementOf,
  medianCents,
  moneyAgreement,
  spendingAgreement,
} from '@citizenrun/shared/funding';
import { FEC_HOSTS, hostAllowed } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { MONEY_GATE_LIMIT_MS, inCheck, makeSet, withGateLimit } from './money-gate-sets.ts';
import { MONEY_FAILURES_KEPT, MONEY_TOPICS_REVISION, failureDetail } from './load-money-stage.ts';
import type { GateFailure } from './load-money-stage.ts';
import {
  LINK_FILER,
  OWN_CAMPAIGN_LINK,
  OWN_FILER_ID,
  RECEIPT_FILERS,
  firstFailures,
  personArrays,
  staged,
} from './load-money-resolve.ts';

export type { GateFailure } from './load-money-stage.ts';

// Steps 4 and 5 of PIPE-money-loader: the gates of PIPE-money-loader-gates over the staged rows
// (`s.data ->> '<column>'`, cast where compared), each an exported function. Money arithmetic
// is in numeric so `* 1000` and `* 10000` cannot overflow. A detail names `<file>:<line>` and
// counts, never a value or a key; the platform_totals clauses of money_gate_07 and money_gate_09
// also name the person cycle's key and the entry's entity key, never an amount or a count.

export type MoneyGateResult = {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string | null;
  readonly failures: readonly GateFailure[];
};
export type MoneyGateContext = {
  readonly db: Db | Tx;
  readonly bundleId: string;
  readonly manifest: KindManifest;
  readonly now: Date;
  /** Person key to resolved person id. */
  readonly persons: ReadonlyMap<string, string>;
};

/** The gates of step 4, in the order they run and are recorded; money_gate_08 is checked by `personal_data` at load. */
export const MONEY_GATE_ORDER: readonly string[] = [
  'money_gate_01',
  'money_gate_02',
  'money_gate_03',
  'money_gate_04',
  'money_gate_05',
  'money_gate_06',
  'money_gate_07',
  'money_gate_09',
  'money_gate_10',
  'money_gate_11',
  'money_gate_12',
  'money_gate_13',
  'money_gate_15',
  'money_gate_16',
  'money_gate_17',
  'money_gate_18',
  'personal_data',
];

/** Staged rows read in Node are read in pages of this many lines. */
export const MONEY_GATE_PAGE_ROWS = 5000;
/** The largest single expenditure a row may hold: $50 million (money_receipts_max_single_check). */
const MAX_SINGLE_CENTS = 5_000_000_000;

const CONTRIBUTION_CHANNELS = [
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
];
const SPENDING_CHANNELS = [
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
];
const STATE_CHANNELS = ['state_direct', 'state_ie'];

function result(name: string, found: { failures: GateFailure[]; total: number }): MoneyGateResult {
  return found.total === 0
    ? { name, passed: true, detail: null, failures: [] }
    : {
        name,
        passed: false,
        detail: failureDetail(found.total, found.failures),
        failures: found.failures.slice(0, MONEY_FAILURES_KEPT),
      };
}

async function sqlGate(c: MoneyGateContext, name: string, query: SQL): Promise<MoneyGateResult> {
  return result(name, await firstFailures(c.db, query));
}

/** The longest detail a bundle's stats may hold for one gate. */
const DETAIL_MAX = 2000;

/**
 * A gate whose `query` lines (`file`, `line`) are listed as `<file>:<line>` and whose `keyed`
 * lines (`file`, `line`, `ref`) also carry their keys, `<file>:<line> [<ref>; ...]`; a line of
 * both is listed once. At most MONEY_FAILURES_KEPT lines, and never an amount or a count.
 */
async function keyedGate(
  c: MoneyGateContext,
  name: string,
  query: SQL,
  keyed: SQL,
): Promise<MoneyGateResult> {
  const found = await c.db.execute<{
    file: MoneyKindFileName;
    line: number;
    refs: string | null;
    total: number;
  }>(
    sql`select f.file, f.line, f.refs, count(*) over ()::int as total
        from (select q.file, q.line, string_agg(q.ref, '; ' order by q.ref) as refs
              from (select x.file, x.line, null::text as ref from (${query}) x
                    union all
                    select y.file, y.line, y.ref from (${keyed}) y) q
              group by q.file, q.line) f
        order by f.file, f.line
        limit ${MONEY_FAILURES_KEPT}`,
    'objects',
  );
  const total = found[0]?.total ?? 0;
  if (total === 0) {
    return { name, passed: true, detail: null, failures: [] };
  }
  let detail = `${String(total)} failing rows: `;
  found.forEach((row, index) => {
    const ref = `${row.file}:${String(row.line)}${row.refs === null ? '' : ` [${row.refs}]`}`;
    const next = `${index === 0 ? '' : ', '}${ref}`;
    if (detail.length + next.length <= DETAIL_MAX) {
      detail += next;
    }
  });
  return {
    name,
    passed: false,
    detail,
    failures: found.map((row) => ({ file: row.file, line: row.line })),
  };
}

/** `('a', 'b')` as a text[] parameter for `= any(...)`. */
const list = (values: readonly string[]): SQL => sql`${sql.param([...values])}::text[]`;

const rows = (c: MoneyGateContext, file: MoneyKindFileName): SQL => staged(c.bundleId, file);

/** The staged lines of a file, one page after `after`, in line order. */
async function pageOf<T extends Record<string, unknown>>(
  c: MoneyGateContext,
  file: MoneyKindFileName,
  columns: SQL,
  after: number,
): Promise<(T & { line: number })[]> {
  // index: money_records_rows pkey
  return c.db.execute<T & { line: number }>(
    sql`select s.line, ${columns} from staging.money_records_rows s
        where s.bundle_id = ${c.bundleId}::uuid and s.file = ${file} and s.part = ''
          and s.line > ${after}
        order by s.line
        limit ${MONEY_GATE_PAGE_ROWS}`,
    'objects',
  );
}

/** Lines of staged receipts whose source_url is off the money host list of L-record-source-hosts. */
async function receiptsOffHosts(c: MoneyGateContext): Promise<number[]> {
  const scopes = await c.db.execute<{ scope: string; hosts: string[] | null }>(
    sql`select s.data ->> 'scope' as scope, s.data -> 'official_hosts' as hosts
        from ${rows(c, 'money_scopes')} s`,
    'objects',
  );
  const hostsOf = new Map(scopes.map((scope) => [scope.scope, scope.hosts ?? []]));
  const off: number[] = [];
  let after = 0;
  for (;;) {
    const page = await pageOf<{ scope: string; url: string }>(
      c,
      'money_receipts',
      sql`s.data ->> 'scope' as scope, s.data ->> 'source_url' as url`,
      after,
    );
    for (const row of page) {
      const allowed = row.scope === 'federal' ? FEC_HOSTS : (hostsOf.get(row.scope) ?? []);
      if (!hostAllowed(row.url, allowed)) {
        off.push(row.line);
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      return off;
    }
    after = last.line;
  }
}

/** money_gate_01: every receipt resolves its entity, its filer, a link of its period and each file number; its link is on an allowed host and its name-match flag agrees with its link. An itemisation threshold needs its scope's itemisation_rule_url. */
export async function moneyGate01(c: MoneyGateContext): Promise<MoneyGateResult> {
  const offHosts = await receiptsOffHosts(c);
  return inCheck(c.db, async (tx) => {
    // The filer a receipt names is of one kind by its channel; any other channel has none.
    await makeSet(
      tx,
      'gate_receipts',
      sql`select r.line, r.data ->> 'scope' as scope, (r.data ->> 'cycle')::int as cycle,
                 r.data ->> 'entity_key' as entity_key, k.kind,
                 case k.kind when 'committee' then r.data ->> 'recipient_committee_id'
                             when 'candidate' then r.data ->> 'candidate_id'
                             when 'state' then r.data ->> 'state_filer_id' end as filer,
                 (r.data ->> 'matched_by_name')::boolean as matched_by_name,
                 r.data ->> 'source_files' is not null as has_files
          from ${rows(c, 'money_receipts')} r
          cross join lateral (
            select case when r.data ->> 'channel' = any(${list(CONTRIBUTION_CHANNELS)}) then 'committee'
                        when r.data ->> 'channel' = any(${list(SPENDING_CHANNELS)}) then 'candidate'
                        when r.data ->> 'channel' = any(${list(STATE_CHANNELS)}) then 'state' end as kind) k`,
    );
    await makeSet(
      tx,
      'gate_links',
      sql`select distinct k.kind, l.data ->> 'scope' as scope, (l.data ->> 'cycle')::int as cycle,
                 k.filer, l.data ->> 'method' = 'name_match' as by_name
          from ${rows(c, 'finance_filer_links')} l
          cross join lateral (values
            ('committee', case when l.data ->> 'filer_kind' = 'fec_committee'
                                and l.data ->> 'fec_designation' in ('P', 'A', 'D', 'J')
                               then l.data ->> 'fec_committee_id' end),
            ('candidate', case when l.data ->> 'filer_kind' = 'fec_candidate'
                               then l.data ->> 'fec_candidate_id' end),
            ('state', l.data ->> 'state_filer_id')) as k(kind, filer)
          where k.filer is not null`,
    );
    const query = sql`
      select 'money_receipts' as file, r.line from gate_receipts r
      where not exists (select 1 from ${rows(c, 'donor_entities')} e where e.source_key = r.entity_key)
      union all
      -- money_gate_01 (money_receipts_small_group_check): a state row has no money_filers row.
      select 'money_receipts', r.line from gate_receipts r
      where r.kind is distinct from 'state'
        and not exists (select 1 from ${rows(c, 'money_filers')} f
                        where f.data ->> 'entity_key' = r.entity_key
                          and (f.data ->> 'cycle')::int = r.cycle)
      union all
      -- money_gate_01 (money_receipts_small_group_check): a state row carries source_files null.
      select 'money_receipts', r.line from gate_receipts r
      where r.kind = 'state' and r.has_files
      union all
      select 'money_receipts', r.line from gate_receipts r
      where not exists (select 1 from gate_links l
                        where l.kind = r.kind and l.scope = r.scope and l.cycle = r.cycle
                          and l.filer = r.filer)
      union all
      select 'money_receipts', r.line from gate_receipts r
      join gate_links l on l.kind = r.kind and l.scope = r.scope and l.cycle = r.cycle and l.filer = r.filer
      where r.kind = 'state' and r.matched_by_name <> l.by_name
      union all
      select 'money_receipts', n.line
      from (select r.line, jsonb_array_elements_text(r.data -> 'source_files') as file_number
            from ${rows(c, 'money_receipts')} r
            where jsonb_typeof(r.data -> 'source_files') = 'array') n
      where not exists (select 1 from ${rows(c, 'money_filings')} m where m.source_key = n.file_number)
      union all
      select 'money_receipts', h.line from unnest(${sql.param(offHosts)}::int[]) as h(line)
      union all
      select 'money_person_cycles', p.line from ${rows(c, 'money_person_cycles')} p
      where p.data ->> 'itemisation_threshold_cents' is not null
        and not exists (select 1 from ${rows(c, 'money_scopes')} sc
                        where sc.data ->> 'scope' = p.data ->> 'scope'
                          and sc.data ->> 'itemisation_rule_url' is not null)`;
    return sqlGate({ ...c, db: tx }, 'money_gate_01', query);
  });
}

/** money_gate_02: a receipt's giver's status for its channel is neither unreconciled nor held, and equals the row's filer_status; a state row is complete. */
export async function moneyGate02(c: MoneyGateContext): Promise<MoneyGateResult> {
  // money_gate_02 (money_receipts_small_group_check): a state row is joined to no filer and is complete.
  const query = sql`
    select 'money_receipts' as file, r.line
    from ${rows(c, 'money_receipts')} r
    join ${rows(c, 'money_filers')} f
      on f.data ->> 'entity_key' = r.data ->> 'entity_key'
     and (f.data ->> 'cycle')::int = (r.data ->> 'cycle')::int
    cross join lateral (
      select case
        when r.data ->> 'channel' = any(${list(CONTRIBUTION_CHANNELS)}) then f.data ->> 'line23_status'
        when r.data ->> 'channel' = any(${list(SPENDING_CHANNELS)}) then f.data ->> 'spend_status'
      end as status) st
    where r.data ->> 'channel' <> all(${list(STATE_CHANNELS)})
      and (st.status in ('unreconciled', 'held')
           or (r.data ->> 'filer_status') is distinct from st.status)
    union all
    select 'money_receipts', r.line from ${rows(c, 'money_receipts')} r
    where r.data ->> 'channel' = any(${list(STATE_CHANNELS)})
      and (r.data ->> 'filer_status') is distinct from 'complete'`;
  return sqlGate(c, 'money_gate_02', query);
}

/** The staged person cycles' `platform_totals` entries, `e`, beside their person cycle `p`. */
const PLATFORM_ENTRIES = (c: MoneyGateContext): SQL => sql`
  ${rows(c, 'money_person_cycles')} p
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(p.data -> 'platform_totals') = 'array'
         then p.data -> 'platform_totals' else '[]'::jsonb end) as e`;

/** A staged whole number of cents, or null; a value that is not one never equals a stored result. */
function centsOf(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : Number.NaN;
}

/**
 * The staged state person cycles whose `totals_agreement` is not what L-money-agreement gives for
 * their `total_receipts_cents` and `second_source_cents` (D-944): each line with its source key.
 * Before TOTALS_CHECK_REVISION a bundle carries no totals check, and none is required.
 */
async function totalsCheckFailures(
  c: MoneyGateContext,
): Promise<{ lines: number[]; keys: string[] }> {
  const lines: number[] = [];
  const keys: string[] = [];
  if (c.manifest.schema_revision < TOTALS_CHECK_REVISION) {
    return { lines, keys };
  }
  let after = 0;
  for (;;) {
    const page = await pageOf<{
      key: string;
      scope: string;
      stored: string | null;
      rows: string | null;
      second: string | null;
    }>(
      c,
      'money_person_cycles',
      sql`s.source_key as key, s.data ->> 'scope' as scope, s.data ->> 'totals_agreement' as stored,
          s.data ->> 'total_receipts_cents' as rows, s.data ->> 'second_source_cents' as second`,
      after,
    );
    for (const row of page) {
      if (row.scope === 'federal') {
        continue;
      }
      const rowsCents = centsOf(row.rows);
      const secondCents = centsOf(row.second);
      const expected =
        Number.isNaN(rowsCents) || Number.isNaN(secondCents)
          ? null
          : moneyAgreement(rowsCents, secondCents);
      if (row.stored === null || row.stored !== expected) {
        lines.push(row.line);
        keys.push(row.key);
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      return { lines, keys };
    }
    after = last.line;
  }
}

/**
 * money_gate_03: a reconciled filer's raw filings equal their line 23 (or within its recorded
 * tolerance); a complete filer's itemised totals are within 0.1% of its summary; a state person
 * cycle's totals check is the one L-money-agreement gives (D-944), named by its source key and
 * never by an amount.
 */
export async function moneyGate03(c: MoneyGateContext): Promise<MoneyGateResult> {
  const num = (column: string): SQL => sql`(f.data ->> ${column})::numeric`;
  const query = sql`
    select 'money_filers' as file, f.line from ${rows(c, 'money_filers')} f
    where (f.data ->> 'line23_status' = 'reconciled' and exists (
             select 1 from jsonb_array_elements(
                             case when jsonb_typeof(f.data -> 'raw_filings') = 'array'
                                  then f.data -> 'raw_filings' else '[]'::jsonb end) as e(filing)
             cross join lateral (
               select (e.filing ->> 'rows_cents')::numeric as rows_cents,
                      (e.filing ->> 'line23_cents')::numeric as line23_cents,
                      (e.filing ->> 'rows')::numeric as rows) x
             where (${num('tolerance_bp')} is null and x.rows_cents <> x.line23_cents)
                or (${num('tolerance_bp')} is not null
                    and abs(x.rows_cents - x.line23_cents) * 10000 > ${num('tolerance_bp')} * abs(x.line23_cents))
                or (x.rows = 0 and x.line23_cents <> 0)))
       or (f.data ->> 'line23_status' = 'complete'
           and (${num('line23_summary_cents')} is null or ${num('line23_itemised_cents')} is null
                or abs(${num('line23_itemised_cents')} - ${num('line23_summary_cents')}) * 1000
                   > ${num('line23_summary_cents')}))
       or (f.data ->> 'spend_status' = 'complete'
           and (${num('ie_summary_cents')} is null or ${num('ie_itemised_cents')} is null
                or abs(${num('ie_itemised_cents')} - ${num('ie_summary_cents')}) * 1000
                   > ${num('ie_summary_cents')}))`;
  const totals = await totalsCheckFailures(c);
  const keyed = sql`
    select 'money_person_cycles' as file, t.line, t.ref
    from unnest(${sql.param(totals.lines)}::int[], ${sql.param(totals.keys)}::text[]) as t(line, ref)`;
  return keyedGate(c, 'money_gate_03', query, keyed);
}

/** money_gate_04: the provenance of earmarked, direct and via_jfc rows. */
export async function moneyGate04(c: MoneyGateContext): Promise<MoneyGateResult> {
  const query = sql`
    select 'money_receipts' as file, r.line from ${rows(c, 'money_receipts')} r
    where (r.data ->> 'channel' = 'earmarked_through'
           and (r.data ->> 'built_from' <> 'raw_filing' or not (r.data ->> 'earmark_text')::boolean))
       or (r.data ->> 'channel' = 'direct'
           and ((r.data ->> 'earmark_text')::boolean
                or exists (select 1 from ${rows(c, 'donor_entities')} e
                           where e.source_key = r.data ->> 'entity_key'
                             and e.data ->> 'fec_designation' = 'J')))
       or (r.data ->> 'channel' = 'via_jfc'
           and ((r.data ->> 'earmark_text')::boolean
                or r.data ->> 'jfc_own_cents' is null
                or (r.data ->> 'jfc_own_cents')::numeric <= 0))`;
  return sqlGate(c, 'money_gate_04', query);
}

/** money_gate_05: no two receipts of one row key, no notice dated within a spender's periodic reports, no single expenditure over $50 million. */
export async function moneyGate05(c: MoneyGateContext): Promise<MoneyGateResult> {
  const query = sql`
    select 'money_receipts' as file, r.line
    from (select r.line,
                 count(*) over (partition by r.data ->> 'scope', (r.data ->> 'cycle')::int,
                                  r.data ->> 'recipient_committee_id', r.data ->> 'candidate_id',
                                  r.data ->> 'state_filer_id', r.data ->> 'entity_key', r.data ->> 'channel',
                                  r.data ->> 'election', r.data ->> 'via_committee_id', r.data ->> 'position') as same_row,
                 count(*) over (partition by r.source_key) as same_key
          from ${rows(c, 'money_receipts')} r) r
    where r.same_row > 1 or r.same_key > 1
    union all
    select 'money_receipts', r.line from ${rows(c, 'money_receipts')} r
    join ${rows(c, 'money_filers')} f
      on f.data ->> 'entity_key' = r.data ->> 'entity_key'
     and (f.data ->> 'cycle')::int = (r.data ->> 'cycle')::int
    where r.data ->> 'channel' in ('ie_support', 'ie_oppose')
      and (r.data ->> 'notice_cents')::numeric > 0
      and r.data ->> 'notices_from' is not null and f.data ->> 'ie_periodic_through' is not null
      and (r.data ->> 'notices_from')::date <= (f.data ->> 'ie_periodic_through')::date
    union all
    select 'money_receipts', r.line from ${rows(c, 'money_receipts')} r
    where (r.data ->> 'max_single_cents')::numeric > ${MAX_SINGLE_CENTS}`;
  return sqlGate(c, 'money_gate_05', query);
}

/** money_gate_06: a row that is not a small group nets its parts, and a refund names its source. */
export async function moneyGate06(c: MoneyGateContext): Promise<MoneyGateResult> {
  const num = (column: string): SQL => sql`(r.data ->> ${column})::numeric`;
  const query = sql`
    select 'money_receipts' as file, r.line from ${rows(c, 'money_receipts')} r
    where (not (r.data ->> 'small_group')::boolean
           and ${num('amount_net_cents')} is distinct from
               ${num('gross_cents')} - ${num('voids_cents')} - ${num('refunds_cents')})
       or (${num('refunds_cents')} > 0 and r.data ->> 'refund_source' is null)`;
  return sqlGate(c, 'money_gate_06', query);
}

/** The gift figures of a staged person cycle, set together or all null (D-1117). */
const GIFT_FIGURES = sql`num_nonnulls(p.data ->> 'gift_donor_count', p.data ->> 'gift_count',
  p.data ->> 'gift_cents', p.data ->> 'gift_median_cents', p.data ->> 'gift_through')`;

/**
 * Whether the place shares of a staged person cycle rest on enough gifts and people, and so does what is
 * left of its gift figures without them: the gifts of givers with no state on file. Null, so not true,
 * when a figure it needs is missing.
 */
const PLACE_FITS = sql`(
  (p.data ->> 'place_min_donors')::numeric >= ${PLACE_DONOR_FLOOR}::int
  and (p.data ->> 'place_gift_count')::numeric >= ${PLACE_GIFT_FLOOR}::int
  and (p.data ->> 'place_min_donors')::numeric <= (p.data ->> 'gift_donor_count')::numeric
  and case when p.data ->> 'gift_count' = p.data ->> 'place_gift_count'
        then p.data ->> 'gift_cents' = p.data ->> 'place_base_cents'
        else (p.data ->> 'gift_count')::numeric - (p.data ->> 'place_gift_count')::numeric
               >= (p.data ->> 'place_min_donors')::numeric
             and (p.data ->> 'gift_cents')::numeric > (p.data ->> 'place_base_cents')::numeric end)`;

/** money_gate_07: nothing rests on fewer than five individuals, a person cycle's gift figures, place shares and the difference of the two included, and a small group links only to the committee's FEC page. */
export async function moneyGate07(c: MoneyGateContext): Promise<MoneyGateResult> {
  const query = sql`
    select 'money_receipts' as file, r.line from ${rows(c, 'money_receipts')} r
    where ((r.data ->> 'small_group')::boolean
           and (r.data ->> 'amount_net_cents' is not null or r.data ->> 'gross_cents' is not null
                or r.data ->> 'voids_cents' is not null or r.data ->> 'refunds_cents' is not null
                or r.data ->> 'count' is not null or r.data ->> 'source_files' is not null
                or (r.data ->> 'source_url') is distinct from
                   'https://www.fec.gov/data/committee/' || (r.data ->> 'committee_id') || '/?cycle=' || (r.data ->> 'cycle')))
       or (r.data ->> 'channel' = 'earmarked_through' and not (r.data ->> 'small_group')::boolean
           and (r.data ->> 'count')::numeric < 5)
    union all
    select 'money_person_cycles', p.line from ${rows(c, 'money_person_cycles')} p
    where (p.data ->> 'form3l_lobbyist_count')::numeric < 5
       or (p.data ->> 'form3l_lobbyist_cents' is not null
           and coalesce((p.data ->> 'form3l_lobbyist_count')::numeric, 0) < 5)
       or ${GIFT_FIGURES} not in (0, 5)
       or (p.data ->> 'gift_donor_count')::numeric < ${GIFT_DONOR_FLOOR}::int
       or (p.data ->> 'gift_count')::numeric < (p.data ->> 'gift_donor_count')::numeric
       or (p.data ->> 'gift_cents')::numeric <= 0
       or (p.data ->> 'gift_median_cents')::numeric <= 0
       or (num_nonnulls(p.data ->> 'place_base_cents', p.data ->> 'home_state_cents',
                        p.data ->> 'home_district_cents', p.data ->> 'district_unsure_cents',
                        p.data ->> 'place_gift_count', p.data ->> 'place_min_donors') > 0
           and ${PLACE_FITS} is not true)
    union all
    select 'money_filers', f.line from ${rows(c, 'money_filers')} f
    where (f.data ->> 'receipts_individual_contributors')::numeric < 5
       or (f.data ->> 'receipts_individuals_cents' is not null
           and coalesce((f.data ->> 'receipts_individual_contributors')::numeric, 0) < 5)`;
  // money_gate_07 (platform_totals): a platform total resting on fewer than five contributions.
  const platforms = sql`
    select 'money_person_cycles' as file, p.line, p.source_key || ' ' || (e ->> 'entity_key') as ref
    from ${PLATFORM_ENTRIES(c)}
    where (e ->> 'contribution_count')::int < 5`;
  return keyedGate(c, 'money_gate_07', query, platforms);
}

/** money_gate_09: no named row's giver is a payment platform, and every platform total names a staged platform. */
export async function moneyGate09(c: MoneyGateContext): Promise<MoneyGateResult> {
  const query = sql`
    select 'money_receipts' as file, r.line from ${rows(c, 'money_receipts')} r
    join ${rows(c, 'donor_entities')} e on e.source_key = r.data ->> 'entity_key'
    where (e.data ->> 'is_platform')::boolean`;
  // money_gate_09 (platform_totals): an entry whose entity is not a staged platform.
  const platforms = sql`
    select 'money_person_cycles' as file, p.line, p.source_key || ' ' || (e ->> 'entity_key') as ref
    from ${PLATFORM_ENTRIES(c)}
    where not exists (select 1 from ${rows(c, 'donor_entities')} d
                      where d.source_key = e ->> 'entity_key'
                        and (d.data ->> 'is_platform')::boolean is true)`;
  return keyedGate(c, 'money_gate_09', query, platforms);
}

/** The detail of a passed money_gate_10 whose bundle lists no topic links, by the manifest's revision. */
function noTopicLinksDetail(c: MoneyGateContext): string {
  return c.manifest.schema_revision >= MONEY_TOPICS_REVISION
    ? 'no entity_topic_links file'
    : 'no entity_topic_links file at revision 6';
}

/** The detail of money_gate_10 when a listed `name` link's identity check is not in the manifest. */
export const IDENTITY_NOT_CARRIED = 'identity check not carried';

/** The committee types and designations never listed on a topic: party (X, Y, Z), candidate (H, S, P), leadership PAC (D). */
const NEVER_LISTED_TYPES = ['X', 'Y', 'Z', 'H', 'S', 'P'];

/**
 * money_gate_10 (rule P): a listed topic link has its basis and review date, a quoted basis its
 * quote, URL, date read and saved copy, a connected organisation's statement its Form 1 name and
 * source, and its committee is no party, candidate or leadership committee and no platform. The
 * identity clause is the pipeline's: a listed `name` link needs the manifest's own
 * passed `money_gate_10` check; no identity term is decided here.
 */
export async function moneyGate10(c: MoneyGateContext): Promise<MoneyGateResult> {
  if (!c.manifest.files.some((file) => file.name === 'entity_topic_links')) {
    return { name: 'money_gate_10', passed: true, detail: noTopicLinksDetail(c), failures: [] };
  }
  const field = (column: string): SQL => sql`l.data ->> ${column}`;
  const query = sql`
    select 'entity_topic_links' as file, l.line from ${rows(c, 'entity_topic_links')} l
    left join ${rows(c, 'donor_entities')} e on e.source_key = l.data ->> 'entity_key'
    where l.data ->> 'status' = 'listed'
      and (${field('basis')} is null or ${field('reviewed_on')} is null
           or (${field('basis')} in ('own_statement', 'connected_org_statement')
               and (${field('quote')} is null or ${field('quote_url')} is null
                    or ${field('quote_read_on')} is null or ${field('saved_copy_sha256')} is null))
           or (${field('basis')} = 'connected_org_statement'
               and (${field('connected_org_name')} is null or ${field('connected_org_source')} is null))
           or e.data ->> 'fec_committee_type' = any(${list(NEVER_LISTED_TYPES)})
           or e.data ->> 'fec_designation' = 'D'
           or coalesce((e.data ->> 'is_platform')::boolean, false))`;
  const found = result('money_gate_10', await firstFailures(c.db, query));
  const [named] = await c.db.execute<{ n: number }>(
    sql`select count(*)::int as n from ${rows(c, 'entity_topic_links')} l
        where l.data ->> 'status' = 'listed' and l.data ->> 'basis' = 'name'`,
    'objects',
  );
  const carried = c.manifest.checks.some((check) => check.name === 'money_gate_10' && check.passed);
  if ((named?.n ?? 0) === 0 || carried) {
    return found;
  }
  const detail =
    found.detail === null ? IDENTITY_NOT_CARRIED : `${IDENTITY_NOT_CARRIED}; ${found.detail}`;
  return { name: 'money_gate_10', passed: false, detail, failures: found.failures };
}

/**
 * money_gate_11 (every topic or none, INV-78): a scope with its topic lines live needs every issue
 * of `issues` to have an approved list with an empty queue, and a state scope needs its topics
 * matched and the federal scope live (the staged row, else the live one). A bundle with no
 * issue_money_lists file has no list, so a live scope fails.
 */
export async function moneyGate11(c: MoneyGateContext): Promise<MoneyGateResult> {
  // index: issues pkey, money_scopes_source_key_key
  const query = sql`
    select 'money_scopes' as file, s.line from ${rows(c, 'money_scopes')} s
    where (s.data ->> 'topic_lines_live')::boolean
      and (exists (select 1 from ${rows(c, 'issue_money_lists')} l
                   where (l.data ->> 'queued_count')::int > 0 or l.data ->> 'approved_on' is null)
           or (select count(distinct l.data ->> 'issue_id') from ${rows(c, 'issue_money_lists')} l
               where exists (select 1 from issues i where i.id = l.data ->> 'issue_id'))
              < (select count(*) from issues)
           or (s.data ->> 'scope' <> 'federal'
               and (s.data ->> 'topics_matched_on' is null
                    or not coalesce(
                      (select (f.data ->> 'topic_lines_live')::boolean from ${rows(c, 'money_scopes')} f
                       where f.data ->> 'scope' = 'federal'),
                      (select m.topic_lines_live from money_scopes m where m.source_key = 'federal'),
                      false))))`;
  return sqlGate(c, 'money_gate_11', query);
}

/** money_gate_12: every person with rows has a person cycle, a covered federal cycle has a campaign link, and a race is covered for all or none; an unregistered candidate and one with a known reason for no report hold no race back. */
export async function moneyGate12(c: MoneyGateContext): Promise<MoneyGateResult> {
  const { keys, ids } = personArrays(c.persons);
  const people = sql`unnest(${keys}::text[], ${ids}::uuid[]) as pm(key, id)`;
  return inCheck(c.db, async (tx) => {
    await makeSet(
      tx,
      'gate_cycles',
      sql`select p.line, pm.id as person_id, p.data ->> 'scope' as scope,
                 (p.data ->> 'cycle')::int as cycle, p.data ->> 'coverage' as coverage
          from ${rows(c, 'money_person_cycles')} p
          join ${people} on pm.key = p.data ->> 'person_key'`,
    );
    await makeSet(
      tx,
      'gate_links',
      sql`select pm.id as person_id, l.data ->> 'scope' as scope, (l.data ->> 'cycle')::int as cycle,
                 l.data ->> 'fec_designation' as designation, ${LINK_FILER} as filer
          from ${rows(c, 'finance_filer_links')} l
          join ${people} on pm.key = l.data ->> 'person_key'`,
    );
    // The filers of a person with no person cycle of the link's scope and cycle: none in a good bundle.
    await makeSet(
      tx,
      'gate_unplaced',
      sql`select distinct l.scope, l.cycle, l.filer,
                 l.designation in ('P', 'A', 'D', 'J') as own_committee
          from gate_links l
          where l.filer is not null
            and not exists (select 1 from gate_cycles p
                            where p.person_id = l.person_id and p.scope = l.scope and p.cycle = l.cycle)`,
    );
    const query = sql`
      select 'money_receipts' as file, r.line from ${rows(c, 'money_receipts')} r
      ${RECEIPT_FILERS}
      join gate_unplaced l
        on l.filer = k.filer and l.scope = r.data ->> 'scope' and l.cycle = (r.data ->> 'cycle')::int
       and (r.data ->> 'recipient_committee_id' is null or l.own_committee)
      union all
      select 'money_person_cycles', p.line from gate_cycles p
      where p.scope = 'federal' and p.coverage = 'covered'
        and not exists (
          select 1 from gate_links l
          where l.person_id = p.person_id and l.scope = 'federal' and l.cycle = p.cycle
            and l.designation in ('P', 'A'))
      union all
      select 'money_person_cycles', p.line from ${rows(c, 'money_person_cycles')} p
      where p.data ->> 'election_key' in (
        select q.data ->> 'election_key' from ${rows(c, 'money_person_cycles')} q
        group by 1
        having bool_or(q.data ->> 'coverage' = 'covered')
           and bool_or(q.data ->> 'coverage' not in ('covered', 'no_registration', 'no_report')))`;
    return sqlGate({ ...c, db: tx }, 'money_gate_12', query);
  });
}

const sameNumber = (stored: number | null, computed: number | null): boolean => stored === computed;

/**
 * The sets money_gate_13 joins: the staged comparisons (`gate_comparisons`), and what each recipient
 * committee got from an entity in a cycle over a channel (`gate_given`), summed over the receipts
 * that count: not a small group, at least ROW_FLOOR_CENTS.
 */
async function comparisonSets(tx: Tx, c: MoneyGateContext): Promise<void> {
  await makeSet(
    tx,
    'gate_comparisons',
    sql`select c.line, c.data ->> 'entity_key' as entity_key, (c.data ->> 'cycle')::int as cycle,
               c.data ->> 'channel' as channel, c.data ->> 'campaign_group' as campaign_group,
               (c.data ->> 'campaigns_count')::int as campaigns_count,
               c.data ->> 'median_cents' as median_cents,
               (c.data ->> 'officeholders_house')::int as officeholders_house,
               (c.data ->> 'officeholders_senate')::int as officeholders_senate,
               (c.data ->> 'spender_total_cents')::numeric as spender_total_cents,
               (c.data ->> 'spender_candidate_count')::int as spender_candidate_count
        from ${rows(c, 'money_comparisons')} c`,
  );
  await makeSet(
    tx,
    'gate_given',
    sql`select r.entity_key, r.cycle, r.channel, r.committee, sum(r.amount) as amount
        from (select r.data ->> 'entity_key' as entity_key, (r.data ->> 'cycle')::int as cycle,
                     r.data ->> 'channel' as channel,
                     r.data ->> 'recipient_committee_id' as committee,
                     (r.data ->> 'amount_net_cents')::numeric as amount
              from ${rows(c, 'money_receipts')} r
              where not (r.data ->> 'small_group')::boolean
                and (r.data ->> 'amount_net_cents')::numeric >= ${ROW_FLOOR_CENTS}
                and r.data ->> 'recipient_committee_id' is not null) r
        group by r.entity_key, r.cycle, r.channel, r.committee`,
  );
}

/** The lines of the comparisons with a campaign group whose count or median is not the recomputed one. */
async function campaignComparisonFailures(tx: Tx, c: MoneyGateContext): Promise<number[]> {
  await makeSet(
    tx,
    'gate_campaigns',
    sql`select distinct l.data ->> 'campaign_group' as campaign_group,
               l.data ->> 'fec_committee_id' as committee, (l.data ->> 'cycle')::int as cycle
        from ${rows(c, 'finance_filer_links')} l
        where l.data ->> 'filer_kind' = 'fec_committee' and l.data ->> 'link_kind' = 'campaign'`,
  );
  const groups = await tx.execute<{
    line: number;
    campaigns_count: number | null;
    median_cents: string | null;
    amounts: string[];
  }>(
    sql`select c.line, c.campaigns_count, c.median_cents, coalesce(a.amounts, '{}') as amounts
        from gate_comparisons c
        left join (
          select g.entity_key, g.cycle, g.channel, l.campaign_group,
                 array_agg(g.amount::text order by g.amount) as amounts
          from gate_given g
          join gate_campaigns l on l.committee = g.committee and l.cycle = g.cycle
          group by g.entity_key, g.cycle, g.channel, l.campaign_group) a
          on a.entity_key = c.entity_key and a.cycle = c.cycle and a.channel = c.channel
         and a.campaign_group = c.campaign_group
        where c.campaign_group <> 'all'
        order by c.line`,
    'objects',
  );
  const failing: number[] = [];
  for (const group of groups) {
    const amounts = group.amounts.map(Number);
    const median = group.median_cents === null ? null : Number(group.median_cents);
    if (
      !sameNumber(group.campaigns_count, amounts.length) ||
      !sameNumber(median, medianCents(amounts))
    ) {
      failing.push(group.line);
    }
  }
  return failing;
}

/** money_gate_13: every comparison equals its recomputation from the bundle's receipts and the live officeholders. */
export async function moneyGate13(c: MoneyGateContext): Promise<MoneyGateResult> {
  return inCheck(c.db, async (tx) => {
    await comparisonSets(tx, c);
    const failing = await campaignComparisonFailures(tx, c);
    const { keys, ids } = personArrays(c.persons);
    await makeSet(
      tx,
      'gate_links',
      sql`select distinct l.data ->> 'fec_committee_id' as committee, (l.data ->> 'cycle')::int as cycle,
                 l.data ->> 'person_key' as person_key
          from ${rows(c, 'finance_filer_links')} l
          where l.data ->> 'filer_kind' = 'fec_committee' and l.data ->> 'fec_designation' in ('P', 'A')`,
    );
    // The members of Congress in office a committee's money of a cycle reaches, each chamber once.
    // index: officeholders_office (the join), offices pkey
    await makeSet(
      tx,
      'gate_members',
      sql`select distinct l.committee, l.cycle, oh.person_id, o.office_type_id
          from gate_links l
          join unnest(${keys}::text[], ${ids}::uuid[]) as pm(key, id) on pm.key = l.person_key
          join officeholders oh on oh.person_id = pm.id and oh.until is null
          join offices o on o.id = oh.office_id and o.retired_at is null
            and o.office_type_id in ('us-house', 'us-senate')`,
    );
    const reach = sql`
      select 'money_comparisons' as file, c.line
      from gate_comparisons c
      left join (
        select g.entity_key, g.cycle, g.channel,
               count(distinct m.person_id) filter (where m.office_type_id = 'us-house')::int as house,
               count(distinct m.person_id) filter (where m.office_type_id = 'us-senate')::int as senate
        from gate_given g
        join gate_members m on m.committee = g.committee and m.cycle = g.cycle
        group by g.entity_key, g.cycle, g.channel) n
        on n.entity_key = c.entity_key and n.cycle = c.cycle and n.channel = c.channel
      left join (
        select f.data ->> 'entity_key' as entity_key, (f.data ->> 'cycle')::int as cycle,
               (f.data ->> 'ie_summary_cents')::numeric as ie_summary_cents,
               (f.data ->> 'ie_candidate_count')::int as ie_candidate_count
        from ${rows(c, 'money_filers')} f) f
        on f.entity_key = c.entity_key and f.cycle = c.cycle
      where c.campaign_group = 'all'
        and (c.officeholders_house is distinct from coalesce(n.house, 0)
             or c.officeholders_senate is distinct from coalesce(n.senate, 0)
             or (c.channel in ('ie_support', 'ie_oppose')
                 and (c.spender_total_cents is distinct from f.ie_summary_cents
                      or c.spender_candidate_count is distinct from f.ie_candidate_count)))
      union all
      select 'money_comparisons', g.line from unnest(${sql.param(failing)}::int[]) as g(line)`;
    return sqlGate({ ...c, db: tx }, 'money_gate_13', reach);
  });
}

/** Every string value of a JSON value, at any depth; object keys are not values. */
function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') {
    yield value;
  } else if (Array.isArray(value)) {
    for (const item of value) {
      yield* strings(item);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) {
      yield* strings(item);
    }
  }
}

/** `personal_data`: no string of any staged row matches the personal-data patterns (money_gate_08 at load). */
export async function personalDataGate(c: MoneyGateContext): Promise<MoneyGateResult> {
  const failures: GateFailure[] = [];
  let total = 0;
  let after: { file: string; line: number } = { file: '', line: 0 };
  for (;;) {
    // index: money_records_rows pkey
    const page = await c.db.execute<{ file: MoneyKindFileName; line: number; data: unknown }>(
      sql`select s.file, s.line, s.data from staging.money_records_rows s
          where s.bundle_id = ${c.bundleId}::uuid and s.part = ''
            and (s.file, s.line) > (${after.file}, ${after.line})
          order by s.file, s.line
          limit ${MONEY_GATE_PAGE_ROWS}`,
      'objects',
    );
    for (const row of page) {
      for (const text of strings(row.data)) {
        if (looksPersonal(text)) {
          total += 1;
          if (failures.length < MONEY_FAILURES_KEPT) {
            failures.push({ file: row.file, line: row.line });
          }
          break;
        }
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      break;
    }
    after = { file: last.file, line: last.line };
  }
  return result('personal_data', { failures, total });
}

/** The clause of money_gate_15 a staged state lobbying row fails first, or null. */
function lobbyingClause(
  data: unknown,
  persons: ReadonlyMap<string, string>,
  missingEntities: ReadonlySet<string>,
): string | null {
  const parsed = BStateLobbyingRowSchema.safeParse(data);
  if (!parsed.success) {
    return 'row does not parse';
  }
  const row = parsed.data;
  if (!(STATE_CODES as readonly string[]).includes(row.scope)) {
    return 'scope is not a state code';
  }
  if ((row.kind === 'employer_year') !== (row.person_key === null)) {
    return 'person_key set for an employer year or missing on an official row';
  }
  if (row.person_key !== null && !persons.has(row.person_key)) {
    return 'person_key does not resolve';
  }
  if (row.entity_key !== null && missingEntities.has(row.entity_key)) {
    return 'entity_key names no donor_entities row of the bundle';
  }
  for (const text of strings(row)) {
    if (looksPersonal(text)) {
      return 'a string field looks personal';
    }
  }
  return null;
}

/**
 * money_gate_15 `state_lobbying`: every staged state lobbying row parses; its source_key is
 * unique; person_key is set exactly on the official kinds and resolves (F9); entity_key, when set,
 * names a staged donor entity; scope is a state code; no string field looks personal. The detail
 * names the first failing source_key (a lobby: key holds no name) and its clause.
 */
export async function moneyGate15(c: MoneyGateContext): Promise<MoneyGateResult> {
  const missing = await c.db.execute<{ key: string }>(
    sql`select distinct x.data ->> 'entity_key' as key from ${rows(c, 'state_lobbying_rows')} x
        where x.data ->> 'entity_key' is not null
          and not exists (select 1 from ${rows(c, 'donor_entities')} e
                          where e.source_key = x.data ->> 'entity_key')`,
    'objects',
  );
  const missingEntities = new Set(missing.map((row) => row.key));
  const seen = new Set<string>();
  const failures: GateFailure[] = [];
  let total = 0;
  let first: string | null = null;
  let after = 0;
  for (;;) {
    const page = await pageOf<{ source_key: string; data: unknown }>(
      c,
      'state_lobbying_rows',
      sql`s.source_key, s.data`,
      after,
    );
    for (const row of page) {
      const clause = seen.has(row.source_key)
        ? 'source_key is not unique'
        : lobbyingClause(row.data, c.persons, missingEntities);
      seen.add(row.source_key);
      if (clause === null) {
        continue;
      }
      total += 1;
      first ??= `${row.source_key}: ${clause}`;
      if (failures.length < MONEY_FAILURES_KEPT) {
        failures.push({ file: 'state_lobbying_rows', line: row.line });
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      break;
    }
    after = last.line;
  }
  if (total === 0) {
    return { name: 'money_gate_15', passed: true, detail: null, failures: [] };
  }
  return {
    name: 'money_gate_15',
    passed: false,
    detail: `${failureDetail(total, failures)}; first ${first ?? ''}`.slice(0, 2000),
    failures,
  };
}

/** The staged donor scheme money_gate_16 reads: each code's sort and kind, and the one scheme version. */
type StagedScheme = {
  readonly categories: ReadonlyMap<string, { readonly sort: number; readonly kind: string }>;
  /** The scheme version every staged category states, or null when they differ or none is staged. */
  readonly version: string | null;
};

/** The clause of money_gate_16 a staged category breakdown fails first, or null. */
function breakdownClause(
  data: unknown,
  sourceKey: string,
  scheme: StagedScheme,
  persons: ReadonlyMap<string, string>,
  missingEntities: ReadonlySet<string>,
): string | null {
  const parsed = BMoneyCategoryBreakdownSchema.safeParse(data);
  if (!parsed.success) {
    return 'row does not parse';
  }
  const row: BMoneyCategoryBreakdown = parsed.data;
  const subjectKey = row.subject_kind === 'person' ? row.person_key : row.entity_key;
  let key: string | null;
  try {
    key = categoryBreakdownKey(
      row.scope,
      row.cycle,
      row.subject_kind,
      subjectKey ?? '',
      row.givers,
    );
  } catch {
    key = null;
  }
  if (key !== sourceKey) {
    return 'source_key is not categoryBreakdownKey of the row';
  }
  if (row.person_key !== null && !persons.has(row.person_key)) {
    return 'person_key does not resolve';
  }
  if (row.entity_key !== null && missingEntities.has(row.entity_key)) {
    return 'entity_key names no donor_entities row of the bundle';
  }
  let previous = Number.NEGATIVE_INFINITY;
  for (const line of row.lines) {
    const category = scheme.categories.get(line.code);
    if (category === undefined) {
      return 'a line code is not a staged donor category';
    }
    if (category.sort <= previous) {
      return 'lines are not in sort order, each code once';
    }
    previous = category.sort;
    if (row.givers === 'committees' && category.kind === 'status') {
      return 'a committees row has a status code';
    }
  }
  if (row.withheld === null) {
    const sum =
      row.lines.reduce((total, line) => total + line.cents, 0) +
      (row.smaller_cents ?? 0) +
      (row.not_classified_cents ?? 0);
    if (sum !== row.base_cents) {
      return 'lines, smaller and not classified do not sum to base_cents';
    }
  }
  if (row.agreement !== agreementOf(row.base_cents, row.second_source_cents)) {
    return 'agreement is not what base_cents and second_source_cents give';
  }
  if (scheme.version === null || row.scheme_version !== scheme.version) {
    return 'scheme_version is not the one version of the staged donor categories';
  }
  for (const text of strings(row)) {
    if (looksPersonal(text)) {
      return 'a string field looks personal';
    }
  }
  return null;
}

/** The staged donor categories, each failing line recorded with its clause. */
async function stagedScheme(
  c: MoneyGateContext,
  fail: (file: MoneyKindFileName, line: number, clause: string) => void,
): Promise<StagedScheme> {
  const found = await c.db.execute<{ line: number; data: unknown }>(
    sql`select s.line, s.data from ${rows(c, 'donor_categories')} s order by s.line`,
    'objects',
  );
  const categories = new Map<string, { sort: number; kind: string }>();
  const sorts = new Set<number>();
  const versions = new Set<string>();
  for (const row of found) {
    const parsed = BDonorCategorySchema.safeParse(row.data);
    if (!parsed.success) {
      fail('donor_categories', row.line, 'row does not parse');
      continue;
    }
    const category = parsed.data;
    if (sorts.has(category.sort)) {
      fail('donor_categories', row.line, 'sort is not unique');
    } else if (versions.size > 0 && !versions.has(category.scheme_version)) {
      fail('donor_categories', row.line, 'scheme_version differs from the first category');
    } else if ([...strings(category)].some((text) => looksPersonal(text))) {
      fail('donor_categories', row.line, 'a string field looks personal');
    }
    sorts.add(category.sort);
    versions.add(category.scheme_version);
    categories.set(category.code, { sort: category.sort, kind: category.kind });
  }
  const [only] = versions;
  return { categories, version: versions.size === 1 && only !== undefined ? only : null };
}

/**
 * money_gate_16 `category_breakdowns` (D-946): every staged donor category and category breakdown
 * parses; a breakdown's source_key is unique and is categoryBreakdownKey of its fields; person_key
 * resolves (F9) and entity_key names a staged donor entity; every line code is a staged donor
 * category, in sort order, once; a breakdown that is not withheld sums exactly to base_cents; a
 * committees row has no status code; agreement is agreementOf(base_cents, second_source_cents);
 * the staged categories state one scheme version, and every breakdown states it; no string field
 * looks personal. The five rule itself is enforced in the pipeline, where the counts are. The
 * detail names lines and the first clause, never a key: a `filing:` person key holds a name.
 */
export async function moneyGate16(c: MoneyGateContext): Promise<MoneyGateResult> {
  const failures: GateFailure[] = [];
  const found: { total: number; first: string | null } = { total: 0, first: null };
  const fail = (file: MoneyKindFileName, line: number, clause: string): void => {
    found.total += 1;
    found.first ??= `${file}:${String(line)} ${clause}`;
    if (failures.length < MONEY_FAILURES_KEPT) {
      failures.push({ file, line });
    }
  };
  const scheme = await stagedScheme(c, fail);
  const missing = await c.db.execute<{ key: string }>(
    sql`select distinct x.data ->> 'entity_key' as key from ${rows(c, 'money_category_breakdowns')} x
        where x.data ->> 'entity_key' is not null
          and not exists (select 1 from ${rows(c, 'donor_entities')} e
                          where e.source_key = x.data ->> 'entity_key')`,
    'objects',
  );
  const missingEntities = new Set(missing.map((row) => row.key));
  const seen = new Set<string>();
  let after = 0;
  for (;;) {
    const page = await pageOf<{ source_key: string; data: unknown }>(
      c,
      'money_category_breakdowns',
      sql`s.source_key, s.data`,
      after,
    );
    for (const row of page) {
      const clause = seen.has(row.source_key)
        ? 'source_key is not unique'
        : breakdownClause(row.data, row.source_key, scheme, c.persons, missingEntities);
      seen.add(row.source_key);
      if (clause !== null) {
        fail('money_category_breakdowns', row.line, clause);
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      break;
    }
    after = last.line;
  }
  if (found.total === 0) {
    return { name: 'money_gate_16', passed: true, detail: null, failures: [] };
  }
  return {
    name: 'money_gate_16',
    passed: false,
    detail: `${failureDetail(found.total, failures)}; first ${found.first ?? ''}`.slice(
      0,
      DETAIL_MAX,
    ),
    failures,
  };
}

/** A staged person cycle a benchmark's winner names: what money_gate_17 reads of it. */
type WinnerCycle = {
  scope: string;
  cycle: number;
  coverage: string;
  total: string | null;
  spent: string | null;
};

/** The clause of money_gate_17 a staged win benchmark fails first, or null. */
function benchmarkClause(data: unknown, cycles: ReadonlyMap<string, WinnerCycle>): string | null {
  const raw = (typeof data === 'object' && data !== null ? data : {}) as {
    sample?: unknown;
    median_receipts_cents?: unknown;
  };
  if (typeof raw.sample === 'number' && raw.sample < WIN_BENCHMARK_SAMPLE_FLOOR) {
    if (raw.median_receipts_cents !== null) {
      return 'a median with a sample under five';
    }
  } else if (typeof raw.sample === 'number' && raw.median_receipts_cents === null) {
    return 'no median with a sample of five or more';
  }
  const parsed = BMoneyWinBenchmarkSchema.safeParse(data);
  if (!parsed.success) {
    return 'row does not parse';
  }
  const row = parsed.data;
  const totals: number[] = [];
  const spent: number[] = [];
  for (const key of row.winner_person_cycles) {
    const cycle = cycles.get(key);
    if (cycle === undefined) {
      return 'a winner is no staged person cycle';
    }
    if (
      cycle.coverage !== 'covered' ||
      cycle.total === null ||
      cycle.scope !== row.scope ||
      !row.cycles.includes(cycle.cycle)
    ) {
      return 'a winner is not a covered total of its scope and cycles';
    }
    totals.push(Number(cycle.total));
    if (cycle.spent !== null) {
      spent.push(Number(cycle.spent));
    }
  }
  if (row.median_receipts_cents !== winBenchmarkMedianCents(totals)) {
    return 'the median does not recompute';
  }
  const spentSample = row.spent_sample ?? null;
  if (
    spentSample !== null &&
    (spentSample !== spent.length ||
      (row.median_spent_cents ?? null) !== winBenchmarkMedianCents(spent))
  ) {
    return 'the spending median does not recompute';
  }
  return null;
}

/**
 * money_gate_17 `win_benchmarks` (D-943): every staged win benchmark parses; its median is null
 * exactly when its sample is under five; every winner it names is a staged person cycle, covered,
 * with a total, in its scope and cycles; and its median equals the arithmetic of medianCents
 * (12c 4.15) over those totals. A spending sample is the number of those winners with a spending
 * total, and its median the same arithmetic over them. The detail names lines and the first clause, never a key.
 */
export async function moneyGate17(c: MoneyGateContext): Promise<MoneyGateResult> {
  const named = await c.db.execute<{
    key: string;
    scope: string;
    cycle: number;
    coverage: string;
    total: string | null;
    spent: string | null;
  }>(
    sql`select p.source_key as key, p.data ->> 'scope' as scope, (p.data ->> 'cycle')::int as cycle,
               p.data ->> 'coverage' as coverage, p.data ->> 'total_receipts_cents' as total,
               p.data ->> 'total_spent_cents' as spent
        from ${rows(c, 'money_person_cycles')} p
        where p.source_key in (
          select jsonb_array_elements_text(w.data -> 'winner_person_cycles')
          from ${rows(c, 'money_win_benchmarks')} w)`,
    'objects',
  );
  const cycles = new Map<string, WinnerCycle>(
    named.map((row) => [
      row.key,
      {
        scope: row.scope,
        cycle: row.cycle,
        coverage: row.coverage,
        total: row.total,
        spent: row.spent,
      },
    ]),
  );
  const failures: GateFailure[] = [];
  let total = 0;
  let first: string | null = null;
  let after = 0;
  for (;;) {
    const page = await pageOf<{ data: unknown }>(c, 'money_win_benchmarks', sql`s.data`, after);
    for (const row of page) {
      const clause = benchmarkClause(row.data, cycles);
      if (clause === null) {
        continue;
      }
      total += 1;
      first ??= `money_win_benchmarks:${String(row.line)} ${clause}`;
      if (failures.length < MONEY_FAILURES_KEPT) {
        failures.push({ file: 'money_win_benchmarks', line: row.line });
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      break;
    }
    after = last.line;
  }
  if (total === 0) {
    return { name: 'money_gate_17', passed: true, detail: null, failures: [] };
  }
  return {
    name: 'money_gate_17',
    passed: false,
    detail: `${failureDetail(total, failures)}; first ${first ?? ''}`.slice(0, DETAIL_MAX),
    failures,
  };
}

/** `<scope>|<cycle>|<filer id>`: a spending filer's period. */
const spendFiler = (scope: string, cycle: number, filerId: string): string =>
  `${scope}|${String(cycle)}|${filerId}`;

/**
 * The staged own-campaign links money_gate_18 resolves a spending line through: a federal `P` or
 * `A` committee link of kind campaign, or a state filer link, each by its scope, period and filer,
 * kept only when its person key resolves to a person.
 */
async function stagedOwnFilers(c: MoneyGateContext): Promise<Set<string>> {
  const links = await c.db.execute<{
    scope: string;
    cycle: number;
    filer: string | null;
    person: string;
  }>(
    sql`select l.data ->> 'scope' as scope, (l.data ->> 'cycle')::int as cycle,
               ${OWN_FILER_ID(sql`l`)} as filer,
               l.data ->> 'person_key' as person
        from ${rows(c, 'finance_filer_links')} l
        where ${OWN_CAMPAIGN_LINK}`,
    'objects',
  );
  const out = new Set<string>();
  for (const link of links) {
    if (link.filer !== null && c.persons.has(link.person)) {
      out.add(spendFiler(link.scope, link.cycle, link.filer));
    }
  }
  return out;
}

/** The money hosts of a scope: the FEC's for `federal`, else the staged scope's (or its state's) official hosts. */
async function stagedScopeHosts(
  c: MoneyGateContext,
): Promise<(scope: string) => readonly string[]> {
  const scopes = await c.db.execute<{ scope: string; hosts: string[] | null }>(
    sql`select s.data ->> 'scope' as scope, s.data -> 'official_hosts' as hosts
        from ${rows(c, 'money_scopes')} s`,
    'objects',
  );
  const hostsOf = new Map(scopes.map((scope) => [scope.scope, scope.hosts ?? []]));
  return (scope) =>
    scope === 'federal' ? FEC_HOSTS : (hostsOf.get(scope) ?? hostsOf.get(scope.slice(0, 2)) ?? []);
}

type SpendFailure = {
  readonly file: MoneyKindFileName;
  readonly line: number;
  readonly ref: string;
};

/**
 * money_gate_18 `own_spending` (D-942 O-O): every staged spending line resolves a staged finance
 * link of its scope, period and filer (a `P` or `A` campaign committee link for a federal line, the
 * state filer link for a state line) and through it a person; its `filer_itemised_cents` is the sum
 * of its filer's staged lines in the period; its `totals_agreement` is what the spending rule of
 * L-money-agreement gives for its figures; its `source_url` is on the scope's money hosts. Every
 * staged payee names a staged line with a name that holds no personal data and has no person's
 * `LAST, FIRST` shape (D-1060 item 2), and a line's payees sum to no more than its amount. Every
 * staged report resolves such a link too, and the `source_url` of a report and of a seat's campaign
 * is on the scope's money hosts. Each
 * failure names the line's source key and its clause, never an amount.
 */
export async function moneyGate18(c: MoneyGateContext): Promise<MoneyGateResult> {
  const own = await stagedOwnFilers(c);
  const hostsOf = await stagedScopeHosts(c);
  const failures: SpendFailure[] = [];
  const fail = (file: MoneyKindFileName, line: number, ref: string): void => {
    failures.push({ file, line, ref });
  };
  // Per filer period: the sum of its lines and each line's stated total.
  const filers = new Map<
    string,
    { sum: number; stated: { line: number; key: string; cents: number }[] }
  >();
  const amounts = new Map<string, { line: number; cents: number }>();
  let after = 0;
  for (;;) {
    const page = await pageOf<{ data: unknown }>(c, 'money_spending_lines', sql`s.data`, after);
    for (const row of page) {
      const parsed = BMoneySpendingLineSchema.safeParse(row.data);
      if (!parsed.success) {
        fail('money_spending_lines', row.line, 'row does not parse');
        continue;
      }
      const l = parsed.data;
      const filerId = l.fec_committee_id ?? l.state_filer_id ?? '';
      const key = spendFiler(l.scope, l.cycle, filerId);
      if (!own.has(key)) {
        fail(
          'money_spending_lines',
          row.line,
          `${l.source_key}: no own campaign link of its filer and period`,
        );
      }
      if (l.totals_agreement !== spendingAgreement(l.filer_itemised_cents, l.second_source_cents)) {
        fail(
          'money_spending_lines',
          row.line,
          `${l.source_key}: totals_agreement is not the spending rule's`,
        );
      }
      if (!hostAllowed(l.source_url, hostsOf(l.scope))) {
        fail(
          'money_spending_lines',
          row.line,
          `${l.source_key}: source_url is off the money hosts`,
        );
      }
      const filer = filers.get(key) ?? { sum: 0, stated: [] };
      filer.sum += l.amount_cents;
      filer.stated.push({ line: row.line, key: l.source_key, cents: l.filer_itemised_cents });
      filers.set(key, filer);
      amounts.set(l.source_key, { line: row.line, cents: l.amount_cents });
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      break;
    }
    after = last.line;
  }
  for (const filer of filers.values()) {
    for (const stated of filer.stated) {
      if (stated.cents !== filer.sum) {
        fail(
          'money_spending_lines',
          stated.line,
          `${stated.key}: filer_itemised_cents is not the sum of its filer's lines`,
        );
      }
    }
  }
  const payeeSums = new Map<string, number>();
  after = 0;
  for (;;) {
    const page = await pageOf<{ data: unknown }>(c, 'money_spending_payees', sql`s.data`, after);
    for (const row of page) {
      const parsed = BMoneySpendingPayeeSchema.safeParse(row.data);
      if (!parsed.success) {
        fail('money_spending_payees', row.line, 'row does not parse');
        continue;
      }
      const p = parsed.data;
      if (looksPersonal(p.payee_name) || looksLikePersonName(p.payee_name)) {
        fail('money_spending_payees', row.line, `${p.source_key}: a payee name that is personal`);
      }
      if (!amounts.has(p.line_source_key)) {
        fail('money_spending_payees', row.line, `${p.line_source_key}: a payee of no staged line`);
        continue;
      }
      payeeSums.set(p.line_source_key, (payeeSums.get(p.line_source_key) ?? 0) + p.amount_cents);
    }
    const last = page.at(-1);
    if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
      break;
    }
    after = last.line;
  }
  for (const file of ['money_reports', 'money_seat_cycles'] as const) {
    after = 0;
    for (;;) {
      const page = await pageOf<{
        key: string;
        scope: string;
        cycle: number;
        filer: string | null;
        url: string;
      }>(
        c,
        file,
        sql`s.source_key as key, s.data ->> 'scope' as scope, (s.data ->> 'cycle')::int as cycle,
            coalesce(s.data ->> 'fec_committee_id', s.data ->> 'state_filer_id') as filer,
            s.data ->> 'source_url' as url`,
        after,
      );
      for (const row of page) {
        // A past campaign of a seat may have no link: its person need not be in the data.
        if (
          file === 'money_reports' &&
          !own.has(spendFiler(row.scope, row.cycle, row.filer ?? ''))
        ) {
          fail(file, row.line, `${row.key}: no own campaign link of its filer and period`);
        }
        if (!hostAllowed(row.url, hostsOf(row.scope))) {
          fail(file, row.line, `${row.key}: source_url is off the money hosts`);
        }
      }
      const last = page.at(-1);
      if (last === undefined || page.length < MONEY_GATE_PAGE_ROWS) {
        break;
      }
      after = last.line;
    }
  }
  for (const [key, sum] of payeeSums) {
    const line = amounts.get(key);
    if (line !== undefined && sum > line.cents) {
      fail('money_spending_lines', line.line, `${key}: its payees sum above its amount`);
    }
  }
  if (failures.length === 0) {
    return { name: 'money_gate_18', passed: true, detail: null, failures: [] };
  }
  const listed = [...failures].sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
  );
  const kept = listed.slice(0, MONEY_FAILURES_KEPT).map((f) => ({ file: f.file, line: f.line }));
  let detail = failureDetail(failures.length, kept);
  for (const f of listed) {
    const next = `; ${f.ref}`;
    if (detail.length + next.length > DETAIL_MAX) {
      break;
    }
    detail += next;
  }
  return { name: 'money_gate_18', passed: false, detail, failures: kept };
}

const GATES: Readonly<Record<string, (c: MoneyGateContext) => Promise<MoneyGateResult>>> = {
  money_gate_01: moneyGate01,
  money_gate_02: moneyGate02,
  money_gate_03: moneyGate03,
  money_gate_04: moneyGate04,
  money_gate_05: moneyGate05,
  money_gate_06: moneyGate06,
  money_gate_07: moneyGate07,
  money_gate_09: moneyGate09,
  money_gate_10: moneyGate10,
  money_gate_11: moneyGate11,
  money_gate_12: moneyGate12,
  money_gate_13: moneyGate13,
  money_gate_15: moneyGate15,
  money_gate_16: moneyGate16,
  money_gate_17: moneyGate17,
  money_gate_18: moneyGate18,
  personal_data: personalDataGate,
};

/**
 * Runs every gate of MONEY_GATE_ORDER, all of them, in order, each statement of a gate for at most
 * `limitMs`; a gate that reaches it throws a MoneyGateTimeoutError. `onResult` gets each result as its
 * gate ends, so the ones before such a gate are not lost.
 */
export async function runMoneyGates(
  c: MoneyGateContext,
  limitMs: number = MONEY_GATE_LIMIT_MS,
  onResult: (result: MoneyGateResult) => void = () => undefined,
): Promise<MoneyGateResult[]> {
  const results: MoneyGateResult[] = [];
  for (const name of MONEY_GATE_ORDER) {
    const gate = GATES[name];
    if (gate !== undefined) {
      const result = await withGateLimit(c.db, name, limitMs, (tx) => gate({ ...c, db: tx }));
      results.push(result);
      onResult(result);
    }
  }
  return results;
}

/**
 * money_gate_14, a hold: for each staged scope and each of its cycles below current_cycle, the
 * staged receipts of that scope and cycle are fewer than 95% of the live ones (none live: no hold).
 */
export async function moneyGate14(
  c: MoneyGateContext,
): Promise<{ readonly holds: readonly string[] }> {
  // index: money_receipts_row_key (scope, cycle prefix)
  const found = await c.db.execute<{ scope: string; cycle: number; staged: number; live: number }>(
    sql`with staged as (
          select r.data ->> 'scope' as scope, (r.data ->> 'cycle')::int as cycle, count(*) as n
          from ${rows(c, 'money_receipts')} r
          group by 1, 2)
        select sc.data ->> 'scope' as scope, cy.cycle, coalesce(st.n, 0)::int as staged,
               (select count(*) from money_receipts m
                where m.scope = sc.data ->> 'scope' and m.cycle = cy.cycle)::int as live
        from ${rows(c, 'money_scopes')} sc
        cross join lateral (
          select v::int as cycle from jsonb_array_elements_text(sc.data -> 'cycles') as t(v)) cy
        left join staged st on st.scope = sc.data ->> 'scope' and st.cycle = cy.cycle
        where cy.cycle < (sc.data ->> 'current_cycle')::int
        order by 1, 2`,
    'objects',
  );
  const holds = found
    .filter((row) => row.live > 0 && row.staged * 100 < row.live * 95)
    .map((row) => `money_gate_14:${row.scope}:${String(row.cycle)}`);
  return { holds };
}
