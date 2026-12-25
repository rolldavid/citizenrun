import { electionStandsSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE } from '@citizenrun/shared';
import type { ElectionKind, FinanceReportView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { FINANCE_REPORT_COLUMNS, toFinanceReportView } from '../civic/loaders.ts';
import type { CivicReadContext, FinanceReportDbRow } from '../civic/loaders.ts';

// RunPlan.financeReports: the reports a candidate of the plan's office files for the selected
// election, and the calendar reports due before that election's next general. Read from stored
// rows only; nothing is fetched (rule 11) and nothing is written.

/** The selected election of a plan: its date and kind. */
export type FinanceReportElection = { electionDate: string; kind: ElectionKind };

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
): Promise<FinanceReportView[]> {
  const { election } = input;
  if (election === null) {
    return [];
  }
  // index: offices_pkey, office_types_pkey, jurisdictions_pkey, elections_contest_key,
  // finance_report_deadlines_state_due
  const rows = await db.execute<FinanceReportDbRow>(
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
        select ${FINANCE_REPORT_COLUMNS}
        from o
        join finance_report_deadlines f
          on f.state = o.state and f.level = o.level
        where f.retired_at is null
          and (f.office_type_ids is null or o.office_type_id = any(f.office_type_ids))
          and f.due_on >= o.today
          and ((f.election_date = ${election.electionDate}::date
                and f.election_kind = ${election.kind})
               or (f.election_date is null and f.due_on < o.bound))
        order by f.due_on, f.name`,
    'objects',
  );
  return rows.map((row) => toFinanceReportView(row, input.ctx));
}
