import { electionStandsSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import type { ElectionKind, RunFinanceReportView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { FINANCE_REPORT_COLUMNS, toFinanceReportView } from '../civic/loaders.ts';
import type { CivicReadContext, FinanceReportDbRow } from '../civic/loaders.ts';

// RunPlan.financeReports: the reports a candidate of the plan's office files for the selected
// election, and the calendar reports due before that election's next general. Read from stored
// rows only; nothing is fetched (rule 11) and nothing is written.

/** The selected election of a plan: its date and kind. */
export type FinanceReportElection = { electionDate: string; kind: ElectionKind };

/** A report of a run plan, and the ISO instant a row of its rule last gave way; null when none did. */
export type RunFinanceReport = { view: RunFinanceReportView; changedAt: string | null };

type RunReportDbRow = FinanceReportDbRow & {
  ruleId: string;
  electionKind: string | null;
  /** The year of the election, or of the end of a calendar report's period. */
  year: number;
  changedAt: string | null;
};

/**
 * The name of a report within its plan: its rule, and the election's kind and year or the year of
 * the period. The due date is no part of it, so a moved date keeps the key. A rule due twice for
 * one election or year numbers the later ones.
 */
function reportKeys(rows: readonly RunReportDbRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = [row.ruleId, row.electionKind, String(row.year)]
      .filter((part) => part !== null)
      .join('-');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}-${String(n)}`;
  });
}

/**
 * The report deadlines of a run plan: the live rows of the office's state, its type's level and its
 * type (or every type), due on or after today in the office's zone, that are either reports of the
 * selected election (same date and kind) or calendar reports due before the office's first general
 * on or after the selected election (the selected election's own date when no general is known);
 * by due date, then name, with no limit. No election selected gives [].
 */
export async function loadRunPlanFinanceReports(
  db: Db | Tx,
  input: {
    officeId: string;
    election: FinanceReportElection | null;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<RunFinanceReport[]> {
  const { election } = input;
  if (election === null) {
    return [];
  }
  // index: offices_pkey, office_types_pkey, jurisdictions_pkey, elections_contest_key,
  // finance_report_deadlines_state_due
  // A moved due date is a new row beside the retired one, so the retirement is the change.
  const rows = await db.execute<RunReportDbRow>(
    sql`with o as (
          select o.id, o.state::text as state, o.office_type_id, ot.level,
                 (${input.now.toISOString()}::timestamptz
                    at time zone coalesce(j.timezone, ${FALLBACK_TIME_ZONE}))::date as today,
                 coalesce((select min(e.election_date)
                           from elections e
                           where e.office_id = o.id
                             and e.retired_at is null
                             and e.kind = 'general'
                             and ${electionStandsSql('e', 'j')}
                             and e.election_date >= ${election.electionDate}::date),
                          ${election.electionDate}::date) as bound
          from offices o
          join office_types ot on ot.id = o.office_type_id
          join jurisdictions j on j.id = o.jurisdiction_id
          where o.id = ${input.officeId}::uuid
        )
        select ${FINANCE_REPORT_COLUMNS},
               f.rule_id as "ruleId",
               f.election_kind as "electionKind",
               extract(year from coalesce(f.election_date, f.period_end, f.due_on))::int as year,
               to_char((
                 select max(was.retired_at)
                 from finance_report_deadlines was
                 where was.state = f.state and was.level = f.level and was.rule_id = f.rule_id
               ) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "changedAt"
        from o
        join finance_report_deadlines f
          on f.state = o.state and f.level = o.level
        where f.retired_at is null
          and (f.office_type_ids is null or o.office_type_id = any(f.office_type_ids))
          and f.due_on >= o.today
          and ((f.election_date = ${election.electionDate}::date
                and f.election_kind = ${election.kind})
               or (f.election_date is null and f.due_on < o.bound))
        order by f.due_on, f.name, f.rule_id`,
    'objects',
  );
  const keys = reportKeys(rows);
  return rows.map((row, i) => ({
    view: { ...toFinanceReportView(row, input.ctx), key: keys[i] ?? row.ruleId },
    changedAt: row.changedAt,
  }));
}
