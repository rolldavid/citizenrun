import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';

// Step 8 of PIPE-records-loader: the five statements of the receipts rule (12a 5.1), run on the
// live tables inside the load transaction after the upserts, for the bodies the load touched.
// Each must return no row; the first that does names the gate the bundle is rejected with.

/** The body ids a statement is run for, bound as the statement's `$1`. */
const ids = (bodyIds: readonly string[]): SQL => sql`${sql.param([...bodyIds])}::uuid[]`;

/** records_gate_02 and records_gate_06: a claim's numbers equal its evidence, and no claim mixes money with votes. */
export function claimNumbersStatement(bodyIds: readonly string[]): SQL {
  return sql`select c.source_key
from position_claims c
cross join lateral (
  select
    count(*) filter (where e.counted) as counted,
    count(*) filter (where e.counted and e.yes_means = 'advances') as adv_of,
    count(*) filter (where e.counted and e.yes_means = 'advances' and (e.type = 'measure' or e.vote = 'yes')) as adv_for,
    count(*) filter (where e.counted and e.yes_means = 'reverses') as rev_of,
    count(*) filter (where e.counted and e.yes_means = 'reverses' and (e.type = 'measure' or e.vote = 'yes')) as rev_for,
    count(*) filter (where not e.counted and e.type = 'roll_call') as absences,
    count(*) filter (where e.type = 'money') as money_rows,
    count(*) filter (where e.type = 'roll_call') as vote_rows
  from position_claim_evidence e
  where e.claim_id = c.id
) x
where c.body_id = any (${ids(bodyIds)})
  and (x.counted <> c.m_counted or x.adv_of <> c.advances_of or x.adv_for <> c.advances_for
    or x.rev_of <> c.reverses_of or x.rev_for <> c.reverses_for or x.absences <> c.not_voting
    or (x.money_rows > 0 and x.vote_rows > 0))`;
}

/** records_gate_04: every counted vote rests on an audited, clean, binding label with a direction, made from whole text or an official abstract and tied to the version that was voted on. */
export function countedVoteLabelStatement(bodyIds: readonly string[]): SQL {
  return sql`select c.source_key, e.ordinal
from position_claim_evidence e
join position_claims c on c.id = e.claim_id
join roll_calls r on r.id = e.roll_call_id
join measure_labels l on l.id = e.measure_label_id
join measure_versions v on v.id = l.measure_version_id
where c.body_id = any (${ids(bodyIds)}) and e.counted and e.type = 'roll_call'
  and (l.status <> 'audited' or l.clean is distinct from 'clean' or l.binding is not true
    or v.text_basis not in ('whole', 'abstract')
    or r.measure_version_id is distinct from l.measure_version_id
    or r.not_counted_reason is not null
    or l.yes_means is distinct from e.yes_means or l.family_id <> c.family_id)`;
}

/** records_gate_05: no count for a member who fails the completeness check. */
export function completeMemberStatement(bodyIds: readonly string[]): SQL {
  return sql`select c.source_key
from position_claims c
left join record_body_members m on m.body_id = c.body_id and m.person_id = c.person_id
where c.body_id = any (${ids(bodyIds)}) and c.kind in ('votes', 'prior_office_votes') and c.m_counted > 0
  and m.complete is not true`;
}

/** records_gate_07: claims only for a body at stage directed, never for a local body. */
export function directedBodyStatement(bodyIds: readonly string[]): SQL {
  return sql`select c.source_key
from position_claims c
join record_bodies b on b.id = c.body_id
where c.body_id = any (${ids(bodyIds)}) and (b.stage <> 'directed' or b.tier = 'local')`;
}

/** records_gate_08: no title-only label behind any row of a person's claim. */
export function titleOnlyStatement(bodyIds: readonly string[]): SQL {
  return sql`select c.source_key, e.ordinal
from position_claim_evidence e
join position_claims c on c.id = e.claim_id
join measure_labels l on l.id = e.measure_label_id
join measure_versions v on v.id = l.measure_version_id
where c.body_id = any (${ids(bodyIds)}) and (l.method = 'title_only' or v.text_basis = 'title')`;
}

/** The five statements in 12a's order, each with the gate it rejects with. */
export const RECORDS_ASSERTIONS: readonly {
  readonly gate: string;
  readonly statement: (bodyIds: readonly string[]) => SQL;
}[] = [
  { gate: 'records_gate_02', statement: claimNumbersStatement },
  { gate: 'records_gate_04', statement: countedVoteLabelStatement },
  { gate: 'records_gate_05', statement: completeMemberStatement },
  { gate: 'records_gate_07', statement: directedBodyStatement },
  { gate: 'records_gate_08', statement: titleOnlyStatement },
];

/** Runs the five statements in order for `bodyIds`; the first that returns a row gives its gate and row count, else null. */
export async function runRecordsAssertions(
  tx: Tx,
  bodyIds: readonly string[],
): Promise<{ gate: string; rows: number } | null> {
  if (bodyIds.length === 0) {
    return null;
  }
  for (const { gate, statement } of RECORDS_ASSERTIONS) {
    const [row] = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from (${statement(bodyIds)}) q`,
      'objects',
    );
    const rows = row?.n ?? 0;
    if (rows > 0) {
      return { gate, rows };
    }
  }
  return null;
}
