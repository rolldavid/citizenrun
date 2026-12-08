// Clayton County's 2024 qualifying information guide: the sheriff among the partisan offices whose
// candidates qualified with the county party from 9:00 a.m. March 4 to noon March 8, 2024;
// independent candidates for county office filing their notice in the same week and their
// nomination petitions from June 24 to noon July 9; and the write-in notice by September 3, 2024.
import type { RulesFixture } from '../../../types.ts';
import { CLAYTON_2024 } from './calendars.ts';
import { CLAYTON_SHERIFF } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const PARTY =
  'candidates seeking nomination for the following offices shall file their Declaration of Candidacy and Affidavit with the appropriate county political party (Clayton County Democratic or Republican Party), beginning 9:00am on March 4, 2024 and ending at Noon on March 8, 2024.';
const PARTISAN_OFFICES =
  'PARTISAN OFFICES SOUGHT Judge, Probate Court Clerk of Superior Court Sheriff Tax Commissioner Chief Magistrate Judge Solicitor General';
const INDEPENDENT =
  'An Independent or Political Body Candidate for County Office: 1. Must file a Notice of Candidacy beginning 9:00am on March 4, 2024 and ending at Noon on March 8, 2024. 2. Pay the required qualifying fee (Cashier’s Check or Money Order) or file a Pauper’s affidavit. If filing a pauper’s affidavit, candidate must also file a qualifying petition at the time of qualifying. 3. Must file a Nomination Petition between 9:00 AM June 24, 2024 and Noon July 9, 2024';
const WRITE_IN =
  'Deadline for Write In Candidate to File and Publish Notice of Intent: September 3, 2024';

function cases(office: FixtureOffice, name: string): RulesFixture['cases'] {
  return [
    {
      id: `ga-2024-primary-clayton-${name}`,
      office,
      contest: { date: '2024-05-21', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-03-04',
          closesOn: '2024-03-08',
          closesTime: '12:00',
        },
      ],
      quote: `${PARTY} ${PARTISAN_OFFICES}`,
    },
    {
      id: `ga-2024-general-clayton-${name}-independent`,
      office,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2024-03-04',
          closesOn: '2024-03-08',
          closesTime: '12:00',
          petitionOpens: '2024-06-24',
          petitionDue: '2024-07-09',
        },
      ],
      quote: INDEPENDENT,
    },
  ];
}

export const fixture: RulesFixture = {
  state: 'GA',
  source: CLAYTON_2024,
  contests: [],
  cases: [
    ...cases(CLAYTON_SHERIFF, 'sheriff'),
    {
      id: 'ga-2024-general-clayton-sheriff-write-in',
      office: CLAYTON_SHERIFF,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-09-03' }],
      quote: WRITE_IN,
    },
  ],
};
