// The 2022 primary and general election filing dates of the county offices, superior court judges
// and justices of the peace among them, as Greenlee County's 2022 Election Dates publishes them on
// the county's own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_JUSTICE, GREENLEE_SUPERIOR_JUDGE } from './offices.ts';

const WINDOW = 'Candidate Nomination Petitions & Papers March 7, 2022 – April 4, 2022';
const WRITE_IN_PRIMARY =
  'Last Day to File Nomination Papers for Write-In Candidates June 23, 2022 Last Day to Register to Vote July 5, 2022';
const WRITE_IN_GENERAL =
  'Last Day to File Nomination Papers for Write-In Candidates September 29, 2022 Last Day to Register to Vote October 11, 2022';

const PRIMARY = { date: '2022-08-02', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, 2022 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2022-Election-Dates-1.pdf',
    retrievedOn: '2026-12-08',
    sha256: '10e40054710f3abe3c1674f837a59d0762fad4a134ff85b3288b417fbfaec0b3',
  },
  contests: [],
  cases: [
    {
      id: 'az-2022-primary-superior',
      office: GREENLEE_SUPERIOR_JUDGE,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    },
    {
      id: 'az-2022-primary-justice',
      office: GREENLEE_JUSTICE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    },
    {
      id: 'az-2022-primary-write-in',
      office: GREENLEE_JUSTICE,
      contest: PRIMARY,
      expect: [{ track: 'write_in', closesOn: '2022-06-23' }],
      quote: WRITE_IN_PRIMARY,
    },
    {
      id: 'az-2022-general-superior-independent',
      office: GREENLEE_SUPERIOR_JUDGE,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    },
    {
      id: 'az-2022-general-justice-independent',
      office: GREENLEE_JUSTICE,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2022-03-07', closesOn: '2022-04-04' }],
      quote: WINDOW,
    },
    {
      id: 'az-2022-general-write-in',
      office: GREENLEE_SUPERIOR_JUDGE,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-09-29' }],
      quote: WRITE_IN_GENERAL,
    },
  ],
};
