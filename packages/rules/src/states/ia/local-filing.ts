import type { RunPlanTemplate } from '../../run-plan.ts';

// 2026 Iowa Acts ch. 1073 (HF 2501), §§ 10, 13, 18, approved May 2.
// No special effective date, so § 3.7(1) puts these changes on July 1.
// https://www.legis.iowa.gov/docs/publications/iactc/91.2/CH1073.pdf
export const COMMISSIONER_FROM = '2026-07-01';

// Do not choose a filing county by population, mailing address or a boundary
// overlap. A merged area director still files with the board under § 260C.15.
export function withCommissioner(plan: RunPlanTemplate): RunPlanTemplate {
  return {
    ...plan,
    validFrom: COMMISSIONER_FROM,
    steps: plan.steps.map((step) =>
      step.id !== 'file_paperwork'
        ? step
        : {
            ...step,
            note: {
              quote:
                'However, the commissioner for the county having the greatest taxable base within the political subdivision shall serve as the controlling commissioner for the election. The controlling commissioner shall receive all nomination papers and public measures for the political subdivision.',
              sourceUrl: 'https://www.legis.iowa.gov/docs/code/47.2.pdf',
              ruleCitation:
                'Iowa Code § 47.2(2)(a), political subdivisions in more than one county',
            },
          },
    ),
  };
}
