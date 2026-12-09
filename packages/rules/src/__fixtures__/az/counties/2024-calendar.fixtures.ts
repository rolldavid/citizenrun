// The July 30, 2024 primary (Laws 2024, ch. 1, § 20) and November 5, 2024 general elections, as
// Yavapai County Elections' 2024 page publishes the candidates' filing days and the write-in
// deadlines (PIPE-rules-fixtures). The county officers and supervisors were elected in 2024. March
// 2, 2024, the 150th day before the primary, was a Saturday; the first filing day was Monday the 4th.
import type { RulesFixture } from '../../../types.ts';
import { YAVAPAI_2024 } from './calendars.ts';
import { MARICOPA_QUADRENNIAL } from './offices.ts';

const PRIMARY = { date: '2024-07-30', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const WINDOW =
  'First Day for Candidates to File - March 4, 2024 Last Day for Candidates to File - April 1, 2024';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: YAVAPAI_2024,
  contests: [],
  cases: [
    ...MARICOPA_QUADRENNIAL.map((office) => ({
      id: `az-2024-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [
        { track: 'party_primary', opensOn: '2024-03-04', closesOn: '2024-04-01' } as const,
      ],
      quote: WINDOW,
    })),
    ...MARICOPA_QUADRENNIAL.map((office) => ({
      id: `az-2024-general-${office.templateKey}-independent`,
      office,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2024-03-04', closesOn: '2024-04-01' } as const],
      quote: WINDOW,
    })),
    ...MARICOPA_QUADRENNIAL.map((office) => ({
      id: `az-2024-primary-${office.templateKey}-write-in`,
      office,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2024-06-20' } as const],
      quote: 'Last Day for Write-in Candidates to File - June 20, 2024',
    })),
    ...MARICOPA_QUADRENNIAL.map((office) => ({
      id: `az-2024-general-${office.templateKey}-write-in`,
      office,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-09-26' } as const],
      quote: 'Last Day for Write-in Candidates to File - September 26, 2024',
    })),
  ],
};
