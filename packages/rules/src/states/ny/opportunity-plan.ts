// In the municipal and county families only an Article 6 primary petition
// generates write_in. The applicant's selected line does not identify which
// party's voters petition. Keep voter eligibility and instructions visible
// even without a numerical threshold (which hides collect_signatures).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { IsoDate } from '../../types.ts';
import { OPPORTUNITY_DUE, OPPORTUNITY_SIGNING } from './local-petitions.ts';

type Note = NonNullable<RunPlanTemplateStep['note']>;
const REQUEST: Note = {
  sourceUrl: 'https://www.nysenate.gov/legislation/laws/ELN/6-164',
  ruleCitation:
    'N.Y. Election Law § 6-164 (primary only). Confirm the party and its nomination method. Eligible party voters petition for a write-in opportunity. They need not name a candidate.',
  quote:
    'Enrolled members of a party entitled to vote in the nomination of a candidate for public office or the election of a candidate for party position in a primary election of such party, and equal in number to at least the number of signers required to designate a candidate for such office or position may file with the officer or board with whom or which are filed designating petitions for such office or position a petition requesting an opportunity to write in the name of a candidate or candidates enrolled in such party, who need not be specified, for such office or position.',
};
const PAPERS: Note = {
  sourceUrl: 'https://www.nysenate.gov/legislation/laws/ELN/6-166',
  ruleCitation:
    'N.Y. Election Law § 6-166(2)–(3). Use the opportunity to ballot petition. Check the witness or authentication requirements and the separate acceptance filing for the committee to receive notices.',
  quote: 'Each sheet of such petition shall be signed in ink',
};

// Review date for instructions under §§ 6-164, 6-166 and 6-158(4).
// The special 2026 designating window does not change subdivision (4).
const REVIEWED_FROM = '2026-12-20';

export function opportunityPlan(on: IsoDate, townMethod?: Note): RunPlanTemplate | null {
  if (on < REVIEWED_FROM) return null;
  const notes: Partial<Record<RunPlanTemplateStep['id'], Note>> = {
    check_eligibility: REQUEST,
    prepare_declaration: PAPERS,
    collect_signatures: {
      sourceUrl: OPPORTUNITY_SIGNING.sourceUrl,
      ruleCitation: OPPORTUNITY_SIGNING.citation,
      quote: OPPORTUNITY_SIGNING.quote,
    },
    file_paperwork: {
      sourceUrl: OPPORTUNITY_DUE.sourceUrl,
      ruleCitation: OPPORTUNITY_DUE.citation,
      quote: OPPORTUNITY_DUE.quote,
    },
  };
  if (townMethod) notes.choose_ballot_line = townMethod;
  return {
    state: 'NY',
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
