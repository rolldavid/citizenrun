// The 2026 primary and general election filing dates of the county offices, superior court judges
// and justices of the peace among them, as Greenlee County's 2026 Election Dates publishes them on
// the county's own host (PIPE-rules-fixtures). Greenlee's superior court judge and its two justices
// of the peace were on the 2026 ballot (the county's Offices up for 2026 Elections).
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_JUSTICE, GREENLEE_SUPERIOR_JUDGE } from './offices.ts';

const WINDOW = 'Candidate Nomination Petitions & Papers February 23, 2026 – March 23, 2026';
const WRITE_IN_PRIMARY = 'Nomination Papers for Write-In Candidates February 23, 2026 – May 22, 2026';
const WRITE_IN_GENERAL = 'Nomination Papers for Write-In Candidates June 8, 2026 - September 4, 2026';

const PRIMARY = { date: '2026-07-21', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, 2026 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2026-Election-Dates.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'f9321c46b38de1ec2d467da80b22a8c79128793a5dc61c7e76032c2e30682d04',
  },
  contests: [],
  cases: [
    {
      id: 'az-2026-primary-superior',
      office: GREENLEE_SUPERIOR_JUDGE,
      contest: PRIMARY,
      expect: [{ track: 'party_primary', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    },
    {
      id: 'az-2026-primary-justice',
      office: GREENLEE_JUSTICE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    },
    {
      id: 'az-2026-primary-write-in',
      office: GREENLEE_JUSTICE,
      contest: PRIMARY,
      expect: [{ track: 'write_in', opensOn: '2026-02-23', closesOn: '2026-05-22' }],
      quote: WRITE_IN_PRIMARY,
    },
    {
      id: 'az-2026-general-superior-independent',
      office: GREENLEE_SUPERIOR_JUDGE,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    },
    {
      id: 'az-2026-general-justice-independent',
      office: GREENLEE_JUSTICE,
      contest: GENERAL,
      expect: [{ track: 'independent', opensOn: '2026-02-23', closesOn: '2026-03-23' }],
      quote: WINDOW,
    },
    {
      id: 'az-2026-general-write-in',
      office: GREENLEE_SUPERIOR_JUDGE,
      contest: GENERAL,
      expect: [{ track: 'write_in', opensOn: '2026-06-08', closesOn: '2026-09-04' }],
      quote: WRITE_IN_GENERAL,
    },
  ],
};
