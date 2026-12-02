// Write-in declarations for the February 23, 2027 consolidated primary: 61 days before it, Thursday 24 December 2026.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, casesFor } from './offices.ts';

const WRITE_IN =
  'CONSOLIDATED PRIMARY ELECTION FEBRUARY 23, 2027 … THURSDAY, DECEMBER 24, 2026 WRITE-IN CANDIDATES Last day an individual may file a notarized Declaration of Intent to be a write-in candidate with the proper election authority or authorities.';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'State of Illinois 2027 Election & Campaign Finance Calendar (DeKalb County Clerk copy)',
    url: 'https://dekalbcountyclerkil.gov/wp-content/uploads/2026/07/2027electionandcampaignfinancecalendar_639195504742981966.pdf',
    retrievedOn: '2026-12-02',
    sha256: 'cda30c295f639b88cc1ded4908a02135550cd6f785ceb9dee3474e84204de612',
  },
  contests: [],
  cases: [
    ...casesFor(
      'il-2027-consolidated-primary-write-in',
      MUNICIPAL_PARTISAN_OFFICES,
      { date: '2027-02-23', kind: 'primary', party: 'democratic' },
      [{ track: 'write_in', closesOn: '2026-12-24' }],
      WRITE_IN,
    ),
  ],
};
