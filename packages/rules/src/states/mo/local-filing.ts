// Current declaration steps for Missouri local public offices. RSMo 115.306.2(2)
// excepts county and city party committees. A tax affidavit is not the local
// declaration itself or a fee, and its copy rule names the declaration in 115.349.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, IsoDate } from '../../types.ts';

export const LOCAL_FILING_FROM = '2026-08-28';
const SECTION = 'https://revisor.mo.gov/main/OneSection.aspx?section=';
type Note = NonNullable<RunPlanTemplateStep['note']>;

const AFFIDAVIT: Note = {
  quote:
    'Each potential candidate for election to a public office, except candidates for a county or city committee of a political party, shall file an affidavit with the department of revenue and include a copy of the affidavit with the declaration of candidacy required under section 115.349.',
  sourceUrl: SECTION + '115.306',
  ruleCitation: 'RSMo 115.306.2(2), Missouri Department of Revenue Form 5120',
};

const LOCAL_NOTICE: Note = {
  quote:
    'The political subdivision or special district calling an election shall, before the sixteenth Tuesday, prior to any election at which offices are to be filled, notify the general public of the opening filing date, the office or offices to be filled, the proper place for filing and the closing filing date of the election.',
  sourceUrl: SECTION + '115.127',
  ruleCitation: 'RSMo 115.127.5',
};

/** Point to the required notice. Only a verified local source can fill in its location. */
export function localDeclarationPlan(plan: RunPlanTemplate, on: IsoDate): RunPlanTemplate {
  if (on < LOCAL_FILING_FROM) return plan;
  return {
    ...plan,
    validFrom: plan.validFrom > LOCAL_FILING_FROM ? plan.validFrom : LOCAL_FILING_FROM,
    steps: plan.steps.map((step) => {
      if (step.note !== null) return step;
      if (step.id === 'prepare_declaration') return { ...step, note: AFFIDAVIT };
      if (step.id === 'file_paperwork') return { ...step, note: LOCAL_NOTICE };
      return step;
    }),
  };
}

/** Intent goes to the election authority, not necessarily the ordinary filing officer. */
export function localWriteInPlan(intent: Citation): RunPlanTemplate {
  return {
    state: 'MO',
    validFrom: LOCAL_FILING_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const base = { ...step, formKinds: [...step.formKinds] };
      if (step.id === 'check_eligibility') {
        return {
          ...base,
          note: {
            quote:
              'No person who filed as a party or independent candidate for nomination or election to an office may, without withdrawing as provided by law, file as a write-in candidate for election to the same office for the same term.',
            sourceUrl: intent.sourceUrl,
            ruleCitation: intent.citation,
          },
        };
      }
      if (step.id === 'file_paperwork') {
        return {
          ...base,
          note: { quote: intent.quote, sourceUrl: intent.sourceUrl, ruleCitation: intent.citation },
        };
      }
      return base;
    }),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}
