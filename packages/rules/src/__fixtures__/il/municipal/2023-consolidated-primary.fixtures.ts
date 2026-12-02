// The February 28, 2023 consolidated primary: nonpartisan municipal papers 99 to 92 days before it,
// before P.A. 103-600, and the write-in declaration 61 days before it.
import type { RulesFixture } from '../../../types.ts';
import { chicagoCases } from './offices.ts';

const FILING =
  'Tuesday, February 28, 2023 – Consolidated Primary Election … Monday, November 21 – Monday, November 28: Petition filing period for established political party candidates & nonpartisan candidates (municipalities)';
const WRITE_IN =
  'Tuesday, February 28, 2023 – Consolidated Primary Election … Thursday, December 29: Last day to file a notarized Declaration of Intent to be a Write–in Candidate';

const CONTEST = { date: '2023-02-28', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title:
      'Cook County Clerk: Tuesday, February 28, 2023 – Consolidated Primary Election, Important Dates',
    url: 'https://www.cookcountyclerkil.gov/sites/default/files/pdfs/Important%20Dates%20February%2028%202023%20Consolidated%20Primary%20Election.pdf',
    retrievedOn: '2026-12-02',
    sha256: '9601622f96770a7a057f08e8d09afb3bb58e051bd9ac96f4b9ce9814384a4677',
  },
  contests: [],
  cases: [
    ...chicagoCases(
      'il-2023-muni-nonpartisan',
      CONTEST,
      [{ track: 'nonpartisan', opensOn: '2022-11-21', closesOn: '2022-11-28' }],
      FILING,
    ),
    ...chicagoCases(
      'il-2023-muni-write-in',
      CONTEST,
      [{ track: 'write_in', closesOn: '2022-12-29' }],
      WRITE_IN,
    ),
  ],
};
