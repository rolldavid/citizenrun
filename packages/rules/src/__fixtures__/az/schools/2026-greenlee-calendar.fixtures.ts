// Greenlee County's 2026 Election Dates: the July 21 primary (16-201 as Laws 2026, ch. 1 amended
// it) and the November 3 general, at which the Superintendent of Public Instruction was elected,
// with the nomination paper window, which opens on Monday, February 23, after the 150th day
// (Saturday, February 21), and the write-in windows.
import type { RulesFixture } from '../../../types.ts';
import { STATE_SUPERINTENDENT } from './offices.ts';

const WINDOW = 'Candidate Nomination Petitions & Papers February 23, 2026 – March 23, 2026';
const PRIMARY_DAY = 'PRIMARY ELECTION DAY July 21, 2026';
const GENERAL_DAY = 'GENERAL ELECTION DAY November 3, 2026';
const PRIMARY = { date: '2026-07-21', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const primary = (party: string) => ({ date: '2026-07-21', kind: 'primary', party }) as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County Elections, 2026 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2026-Election-Dates.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'f9321c46b38de1ec2d467da80b22a8c79128793a5dc61c7e76032c2e30682d04',
  },
  contests: [
    {
      // The parties are those whose primary ballots the county's official canvass counts.
      id: 'az-2026-state-superintendent',
      office: STATE_SUPERINTENDENT,
      year: 2026,
      expect: [
        primary('republican'),
        primary('democratic'),
        primary('libertarian'),
        primary('green'),
        primary('no_labels'),
        GENERAL,
      ],
      quote: `${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
  ],
  cases: [
    {
      id: 'az-2026-state-superintendent-primary',
      office: STATE_SUPERINTENDENT,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-02-23',
          closesOn: '2026-03-23',
          closesTime: '17:00',
        },
        { track: 'write_in', opensOn: '2026-02-23', closesOn: '2026-05-22' },
      ],
      quote: `${WINDOW} … Nomination Papers for Write-In Candidates February 23, 2026 – May 22, 2026 … ${PRIMARY_DAY}`,
    },
    {
      id: 'az-2026-state-superintendent-general',
      office: STATE_SUPERINTENDENT,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-02-23',
          closesOn: '2026-03-23',
          closesTime: '17:00',
        },
        { track: 'write_in', opensOn: '2026-06-08', closesOn: '2026-09-04' },
      ],
      quote: `${WINDOW} … Nomination Papers for Write-In Candidates June 8, 2026 - September 4, 2026 … ${GENERAL_DAY}`,
    },
  ],
};
