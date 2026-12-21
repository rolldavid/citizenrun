import type { AnswerFiledSurveyBody } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';

// E-RUN-06: the anonymous "Did you file using the app?" tally. Nothing ties an answer to a
// user: no user id is written, nothing is logged and no job carries it (INV-21). The service does
// not check that the user filed or was approved, because that would link the answer (PB-34).

/** The first day of `now`'s UTC month, as `YYYY-MM-DD`. */
function monthOf(now: Date): string {
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${String(now.getUTCFullYear())}-${month}-01`;
}

/** E-RUN-06: adds one to this month's tally of the answer. */
export async function answerFiledSurvey(
  deps: Deps,
  input: { body: AnswerFiledSurveyBody; now: Date },
): Promise<void> {
  // index: survey_counts_pkey
  await deps.db.execute(
    sql`insert into survey_counts (month, question, answer, n)
        values (${monthOf(input.now)}::date, 'filed_using_app', ${input.body.answer}, 1)
        on conflict (month, question, answer) do update set n = survey_counts.n + 1`,
  );
}
