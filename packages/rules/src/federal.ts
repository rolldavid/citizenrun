// Federal notices the run plan shows (PIPE-rules-api, D-330): the rule that bars a covered federal
// employee from running for a partisan political office, quoted from the statute.
import type { Citation } from './types.ts';

const USC_7323 = 'https://uscode.house.gov/us/usc/t5/s7323/';

export const federalNotices: { readonly hatchAct: Citation } = {
  hatchAct: {
    citation: '5 U.S.C. 7323(a)(3)',
    sourceUrl: USC_7323,
    quote:
      'run for the nomination or as a candidate for election to a partisan political office; or',
    // Pub. L. 103-94 § 12(a), set out as the "Effective Date; Savings Provision" note under
    // 5 U.S.C. 7321: the amendments take effect 120 days after Oct. 6, 1993.
    validFrom: '1994-02-03',
    validTo: null,
  },
};
