import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  AUDITOR_OF_PUBLIC_ACCOUNTS,
  COMMISSIONER_DISTRICT_2,
  GOVERNOR,
  MEMBER_EVEN_DISTRICT,
  SECRETARY_OF_STATE,
  STATE_TREASURER,
} from './offices.ts';

const PRIMARY = { date: '2026-05-12', kind: 'primary' } as const;
// 15 February 2026 was a Sunday and 16 February President's Day; 1 March 2026 was a Sunday.
const INCUMBENTS =
  '17-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606 February 15';
const OTHERS =
  '2-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606 March 1';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2026 election cycle. §32-606 January 5';
const WRITE_IN =
  '1-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615 No later than the 2nd Friday prior to the election';

const PARTISAN = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['state-treasurer', STATE_TREASURER],
  ['auditor', AUDITOR_OF_PUBLIC_ACCOUNTS],
  ['commissioner', COMMISSIONER_DISTRICT_2],
] as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: '2026 Official Election Calendar, State of Nebraska',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
  },
  contests: [
    {
      id: 'ne-2026-legislature-even-contests',
      office: MEMBER_EVEN_DISTRICT,
      year: 2026,
      expect: [
        { ...PRIMARY, party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: 'Primary Election: May 12, 2026 General Election: November 3, 2026',
    },
  ],
  cases: [
    ...PARTISAN.flatMap(([name, office]) => [
      {
        id: `ne-2026-primary-${name}-opens`,
        office,
        contest: { ...PRIMARY, party: 'republican' },
        expect: [
          { track: 'incumbent', opensOn: '2026-01-05' },
          { track: 'party_primary', opensOn: '2026-01-05' },
        ],
        quote: OPENS,
      } as const,
      {
        id: `ne-2026-primary-${name}-incumbent`,
        office,
        contest: { ...PRIMARY, party: 'republican' },
        expect: [{ track: 'incumbent', closesOn: '2026-02-17', closesTime: '17:00' }],
        quote: INCUMBENTS,
      } as const,
      {
        id: `ne-2026-primary-${name}-others`,
        office,
        contest: { ...PRIMARY, party: 'democratic' },
        expect: [{ track: 'party_primary', closesOn: '2026-03-02', closesTime: '17:00' }],
        quote: OTHERS,
      } as const,
      {
        id: `ne-2026-primary-${name}-write-in`,
        office,
        contest: { ...PRIMARY, party: 'libertarian' },
        expect: [{ track: 'write_in', closesOn: '2026-05-01' }],
        quote: WRITE_IN,
      } as const,
    ]),
    {
      id: 'ne-2026-primary-legislature-incumbent',
      office: MEMBER_EVEN_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'incumbent', opensOn: '2026-01-05', closesOn: '2026-02-17' }],
      quote: INCUMBENTS,
    },
    {
      id: 'ne-2026-primary-legislature-others',
      office: MEMBER_EVEN_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2026-01-05', closesOn: '2026-03-02' }],
      quote: OTHERS,
    },
    {
      id: 'ne-2026-primary-legislature-write-in',
      office: MEMBER_EVEN_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'write_in', closesOn: '2026-05-01' }],
      quote: WRITE_IN,
    },
  ],
};
