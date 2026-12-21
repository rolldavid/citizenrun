import type { RunPlanTemplateStep } from '../../run-plan.ts';

// The optional petition replaces a fee, not the affidavit. Its base is the
// election district's total vote at the preceding general election where the
// office was on the ballot. Neither turnout for another election nor the sum of
// candidate votes establishes that base, so do not publish 500 as a minimum.
export const LOCAL_FEE_PETITION: NonNullable<RunPlanTemplateStep['note']> = {
  quote:
    '(d) for any other office which requires a filing fee as prescribed by law, municipal charter, or ordinance, the lesser of 500 signatures or five percent of the total number of votes cast in the municipality, ward, or other election district at the preceding general election at which that office was on the ballot.',
  sourceUrl: 'https://www.revisor.mn.gov/statutes/cite/204B.11',
  ruleCitation:
    'Minn. Stat. 204B.11, subd. 2(d) — optional petition in place of a filing fee, presented when filing the affidavit of candidacy',
};
