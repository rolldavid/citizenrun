// The two declarations of intent are governed by different statutes. County
// and party filings count back from the primary, local nonpartisan filings
// from the election itself. Neither imports an ordinary nomination packet.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, IsoDate } from '../../types.ts';

const REVIEWED_FROM = '2026-12-20';
type Note = NonNullable<RunPlanTemplateStep['note']>;
const COUNTY = 'https://legislature.idaho.gov/statutesrules/idstat/title34/t34ch7/sect34-702a/';
const LOCAL = 'https://legislature.idaho.gov/statutesrules/idstat/Title34/T34CH14/SECT34-1407/';

function plan(
  on: IsoDate,
  prepare: Note,
  file: Note,
  eligibility?: Citation,
): RunPlanTemplate | null {
  if (on < REVIEWED_FROM) return null;
  const notes: Partial<Record<RunPlanTemplateStep['id'], Note>> = {
    prepare_declaration: prepare,
    file_paperwork: file,
  };
  if (eligibility)
    notes.check_eligibility = {
      quote: eligibility.quote,
      ruleCitation: eligibility.citation,
      sourceUrl: eligibility.sourceUrl,
    };
  return {
    state: 'ID',
    validFrom: REVIEWED_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: notes[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export function countyIntentPlan(on: IsoDate, eligibility?: Citation): RunPlanTemplate | null {
  return plan(
    on,
    {
      sourceUrl: COUNTY,
      ruleCitation: 'Idaho Code § 34-702A(1)',
      quote:
        'No write-in vote for any office in a primary, special, or general election shall be counted unless a completed declaration of intent form has been filed indicating that the person desires the office and is legally qualified to assume the duties of said office if elected.',
    },
    {
      sourceUrl: COUNTY,
      ruleCitation: 'Idaho Code § 34-702A(3)',
      quote:
        'The declaration of intent for write-in candidates for county office, single countywide highway district office pursuant to section 40-1404A, Idaho Code, or party precinct committeeman office shall be filed with the county clerk no later than 5:00 p.m. on the ninth Friday before the primary election.',
    },
    eligibility,
  );
}

export function subdivisionIntentPlan(on: IsoDate): RunPlanTemplate | null {
  const source = { sourceUrl: LOCAL, ruleCitation: 'Idaho Code § 34-1407(1)' };
  return plan(
    on,
    {
      ...source,
      quote:
        'No write-in candidate for any nonpartisan elective office shall be counted unless a declaration of intent has been filed indicating that the person desires the office and is legally qualified to assume the duties of the office.',
    },
    {
      ...source,
      quote:
        'The declaration of intent shall be filed with the clerk of the political subdivision by no later than 5:00 p.m. on the ninth Friday before the date of the election.',
    },
  );
}
