import type { Citation, Computed, FeeRule, IsoDate } from '../../types.ts';

// The Secretary of State expressly covers city, school and county nomination papers.
// Use this guidance from the day checked, without backdating it to earlier filings.
const NO_FEE: Citation = {
  citation: 'Iowa Secretary of State, Candidate FAQ, filing nomination papers',
  sourceUrl: 'https://sos.iowa.gov/iowans/candidate-faq',
  quote: 'There are no candidate filing fees in Iowa.',
  validFrom: '2026-12-20',
  validTo: null,
};

export function localNominationFee(opens: IsoDate): Computed<FeeRule> | null {
  return opens >= NO_FEE.validFrom ? { value: { kind: 'none' }, citation: NO_FEE } : null;
}
