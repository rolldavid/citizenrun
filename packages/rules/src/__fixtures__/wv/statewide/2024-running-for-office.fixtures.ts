import type { RulesFixture } from '../../../types.ts';
import {
  AGRICULTURE,
  ATTORNEY_GENERAL,
  AUDITOR,
  DELEGATE,
  GOVERNOR,
  SECRETARY_OF_STATE,
  SENATOR,
  TREASURER,
  US_REPRESENTATIVE,
  US_SENATOR,
} from './offices.ts';

// The Secretary of State's 2024 Running for Office Guide (August 11, 2023), as the Putnam County
// Clerk publishes it: the certificate of announcement period, the deadline of a candidate of no
// party and the write-in deadline for the general.
const WINDOW_QUOTE =
  'For the 2024 election cycle, candidates must file a Certificate of Announcement during the following period: Monday, January 8, 2024, to midnight on Saturday, January 27, 2024.';
const NO_PARTY =
  'A candidate with no party organization must file his or her Certificate of Announcement, nominating certificates and filing fee with the appropriate office no later than August 1, 2024.';
const WRITE_IN = 'General Election write-in candidate deadline: September 17, 2024.';

// The primary of the second Tuesday in May and the general of 5 November 2024 (W. Va. Code
// § 3-5-1; W. Va. Const. art. IV, § 7), whose papers the guide gives.
const PRIMARY = { date: '2024-05-14', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

type Case = RulesFixture['cases'][number];

function primary(name: string, office: Case['office']): Case {
  return {
    id: `wv-2024-${name}-primary`,
    office,
    contest: PRIMARY,
    expect: [
      { track: 'party_primary', opensOn: '2024-01-08', closesOn: '2024-01-27', closesTime: null },
    ],
    quote: WINDOW_QUOTE,
  };
}

function noParty(name: string, office: Case['office']): Case {
  return {
    id: `wv-2024-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', closesOn: '2024-08-01', closesTime: null }],
    quote: NO_PARTY,
  };
}

function writeIn(name: string, office: Case['office']): Case {
  return {
    id: `wv-2024-${name}-write-in`,
    office,
    contest: GENERAL,
    expect: [{ track: 'write_in', closesOn: '2024-09-17', closesTime: null }],
    quote: WRITE_IN,
  };
}

const OFFICES: readonly (readonly [string, Case['office']])[] = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['treasurer', TREASURER],
  ['auditor', AUDITOR],
  ['agriculture', AGRICULTURE],
  ['senate', SENATOR],
  ['house', DELEGATE],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: '2024 Running for Office Guide',
    url: 'https://putnamcountywv.gov/county-clerk/wp-content/uploads/sites/3/2023/09/Running-for-Office.pdf',
    retrievedOn: '2026-12-07',
    sha256: '5c86d87b5155ffe21fc263eee4b532298317464c6b4e632c84628c522e03e352',
  },
  contests: [],
  cases: [
    ...OFFICES.map(([name, office]) => primary(name, office)),
    ...OFFICES.map(([name, office]) => noParty(name, office)),
    writeIn('senate', SENATOR),
    writeIn('house', DELEGATE),
  ],
};
