import type { RunPlanTemplate } from '../../run-plan.ts';
import type { Citation } from '../../types.ts';

// PIPE-rules-api carries the statutory ceiling as fixed. S05 withholds that scalar
// without an exact count of voters who voted for the office at its last election.
export const DISTRICT_SIGNATURES: Citation = {
  citation: 'RSMo 115.321.4',
  sourceUrl: 'https://revisor.mo.gov/main/OneSection.aspx?section=115.321',
  quote:
    'If the independent candidate is to be nominated for a district or county office, the petition shall be signed by the number of registered voters in the district or county which is equal to at least two percent of the total number of voters who voted at the last election for candidates for the office being sought or is equal to ten thousand voters, whichever is less.',
  validFrom: '1993-08-28',
  validTo: null,
};

// The independent petition must be filed with the declaration, not on the
// primary declaration calendar. Section 115.327 has applied since 2012-08-28.
const declaration = {
  ruleCitation: 'RSMo 115.327',
  sourceUrl: 'https://revisor.mo.gov/main/OneSection.aspx?section=115.327',
  quote:
    'When submitted for filing, each petition for the nomination of an independent candidate or for the formation of a new political party shall be accompanied by a declaration of candidacy for each candidate to be nominated by the petition or by the party, respectively.',
};

export function independentPlan(base: RunPlanTemplate, signatures: Citation): RunPlanTemplate {
  return {
    ...base,
    steps: base.steps.map((step) => {
      if (step.id === 'prepare_declaration') return { ...step, note: declaration };
      // A null numeric threshold hides collect_signatures. Keep the full clause on
      // a visible step. The track still gives the filing authority and its proof.
      if (step.id === 'file_paperwork')
        return {
          ...step,
          note: {
            quote: signatures.quote,
            sourceUrl: signatures.sourceUrl,
            ruleCitation: signatures.citation,
          },
        };
      return step;
    }),
  };
}
