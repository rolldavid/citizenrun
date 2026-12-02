// Write-in declarations for the February 28, 2023 consolidated primary: 61 days before it, a Thursday.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, casesFor } from './offices.ts';

const WRITE_IN =
  'Tuesday, February 28, 2023 – Consolidated Primary Election … Thursday, December 29: Last day to file a notarized Declaration of Intent to be a Write–in Candidate';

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
    ...casesFor(
      'il-2023-consolidated-primary-write-in',
      MUNICIPAL_PARTISAN_OFFICES,
      { date: '2023-02-28', kind: 'primary', party: 'democratic' },
      [{ track: 'write_in', closesOn: '2022-12-29' }],
      WRITE_IN,
    ),
  ],
};
