// Filing a declaration of intent is distinct from filing a nominating petition or affidavit
// of identity. Each family supplies its own in-force citation, including the separate delegate rule.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type { Citation } from '../../types.ts';

function note(citation: Citation) {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

export function writeInPlan(declaration: Citation, eligibility?: Citation): RunPlanTemplate {
  return {
    state: 'MI',
    validFrom: declaration.validFrom,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const base = { ...step, formKinds: [...step.formKinds] };
      if (step.id === 'check_eligibility' && eligibility !== undefined) {
        return { ...base, note: note(eligibility) };
      }
      if (step.id === 'prepare_declaration') {
        return { ...base, note: note(declaration) };
      }
      if (step.id === 'file_paperwork') {
        return {
          ...base,
          note: {
            quote:
              "Clerks shall maintain a supply of declaration of intent to be a write-in candidate forms in the clerk's office",
            sourceUrl: declaration.sourceUrl,
            ruleCitation: 'MCL 168.737a(4)',
          },
        };
      }
      return base;
    }),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}
