// The 2020 primary from the Secretary of State's 2020 Primary Election Candidate Information Guide
// (version 1.2, 30 January 2020), as the Santa Fe County Clerk posts it: the election days, the
// filing days of NMSA 1978, § 1-8-26(A) and (B) and the write-in filing day of § 1-8-36.1(C).
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { REPRESENTATIVE, SENATOR, US_REPRESENTATIVE } from './offices.ts';

const PRIMARY = { date: '2020-06-02', kind: 'primary' } as const;
const GENERAL: ContestRef = { date: '2020-11-03', kind: 'general', party: null };
/** The three major political parties the guide names, and the general election. */
const PARTISAN: readonly ContestRef[] = [
  { ...PRIMARY, party: 'democratic' },
  { ...PRIMARY, party: 'libertarian' },
  { ...PRIMARY, party: 'republican' },
  GENERAL,
];
const DAYS = 'June 2, 2020 - Primary Election Day';
const PREPRIMARY = 'February 4, 2020 – FILING DAY FOR PREPRIMARY CONVENTION DESIGNATION';
const OTHER =
  'March 10, 2020 - FILING DAY FOR ALL OTHER OFFICES (non-preprimary designation candidates)';
const WRITE_IN = 'March 17, 2020 - FILING DAY FOR WRITE-IN CANDIDATES';

const LEGISLATORS = [
  ['house', REPRESENTATIVE],
  ['senate', SENATOR],
] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title:
      'Secretary of State 2020 Primary Election Candidate Information Guide (Santa Fe County Clerk copy)',
    url: 'https://www.santafecountynm.gov/media/files/2020%20Candidate%20Information%20Guide_Jan30th.pdf',
    retrievedOn: '2026-12-07',
    sha256: '96cd04f7fcfa908dd14248f1c5e59272b1f24e936ef8c3050e767e2f30fa834e',
  },
  contests: [
    {
      id: 'nm-2020-house-contests',
      office: REPRESENTATIVE,
      year: 2020,
      expect: PARTISAN,
      quote: DAYS,
    },
    { id: 'nm-2020-senate-contests', office: SENATOR, year: 2020, expect: PARTISAN, quote: DAYS },
  ],
  cases: [
    {
      id: 'nm-2020-primary-us-house-filing-day',
      office: US_REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2020-02-04',
          closesOn: '2020-02-04',
          closesTime: '17:00',
          petitionDue: '2020-02-04',
        },
      ],
      quote: PREPRIMARY,
    },
    {
      id: 'nm-2020-primary-us-house-write-in',
      office: US_REPRESENTATIVE,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2020-03-17', closesTime: '17:00' }],
      quote: WRITE_IN,
    },
    ...LEGISLATORS.flatMap(([name, office]) => [
      {
        id: `nm-2020-primary-${name}-filing-day`,
        office,
        contest: { ...PRIMARY, party: 'republican' },
        expect: [
          {
            track: 'party_primary',
            opensOn: '2020-03-10',
            closesOn: '2020-03-10',
            closesTime: '17:00',
            petitionDue: '2020-03-10',
          },
        ],
        quote: OTHER,
      } as const,
      {
        id: `nm-2020-primary-${name}-write-in`,
        office,
        contest: { ...PRIMARY, party: 'democratic' },
        expect: [{ track: 'write_in', closesOn: '2020-03-17', closesTime: '17:00' }],
        quote: WRITE_IN,
      } as const,
    ]),
  ],
};
