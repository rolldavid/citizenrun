// The affidavit determines whether a write-in vote can count. Keep ordinary
// party declarations, independent petitions and their fees off this route.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type { Citation, IsoDate } from '../../types.ts';

const REVIEWED_FROM = '2026-12-20';
const AFFIDAVIT = {
  sourceUrl: 'https://www.ksrevisor.gov/statutes/chapters/ch25/025_030_0002.html',
  ruleCitation: 'K.S.A. 25-3002(b)(7)',
  quote:
    'A write-in vote for candidates for state offices elected on a statewide basis other than offices subject to paragraph (4), the state house of representatives, state senate, state board of education, district judges, district magistrate judges, district attorneys, any county officer or any city officer of a city of the first class shall not be counted unless the candidate has filed an affidavit of candidacy pursuant to K.S.A. 25-305, and amendments thereto.',
};

// Limited to the offices in paragraph (7). Joint tickets and Congress
// have separate rules in paragraphs (4) through (6).
export function affidavitPlan(on: IsoDate, deadline: Citation): RunPlanTemplate | null {
  if (
    on < REVIEWED_FROM ||
    on < deadline.validFrom ||
    (deadline.validTo !== null && on > deadline.validTo)
  )
    return null;
  const file = {
    sourceUrl: deadline.sourceUrl,
    ruleCitation: deadline.citation,
    quote: deadline.quote,
  };
  return {
    state: 'KS',
    validFrom: REVIEWED_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note:
        step.id === 'prepare_declaration' ? AFFIDAVIT : step.id === 'file_paperwork' ? file : null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}
