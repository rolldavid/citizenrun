// Rockdale County's 2024 qualifying information: the clerk of superior court, tax commissioner and
// coroner among the partisan offices whose candidates qualified with the county party from 9:00 a.m.
// March 4 to noon March 8, 2024; independent candidates filing their notice of candidacy in the same
// week and their nomination petitions from June 24 to noon July 9; and the write-in notice for a
// partisan office by September 3, 2024.
import type { RulesFixture } from '../../../types.ts';
import { ROCKDALE_2024 } from './calendars.ts';
import { ROCKDALE_CLERK, ROCKDALE_CORONER, ROCKDALE_TAX_COMMISSIONER } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const PARTY =
  'The Qualifying Period is 9:00 a.m., March 4, 2024 and ending Noon, March 8, 2024. PARTISAN OFFICES County Commission Chairman and County Commissioner Post 1 Chief Magistrate Judge and Judge of Probate Court Clerk of Superior Court; Tax Commissioner; Sheriff and Coroner';
const INDEPENDENT =
  'FILE NOTICE OF CANDIDACY (§21-2-132): Any person desiring to run as an INDEPENDENT or POLITICAL BODY CANDIDATE may file their Notice of Candidacy from 9 a.m., March 4, 2024 thru Noon, March 8, 2024 (candidates for a federal or state office must file with the Secretary of State Office). AND FILE NOMINATION PETITION (§21-2-170): Any person desiring to run as an INDEPENDENT or POLITICAL BODY CANDIDATE may file their Nomination Petition from 9 a.m., June 24, 2024 thru Noon, July 9, 2024.';
const WRITE_IN = 'FOR PARTISAN OFFICES - Jan. 1, 2024 – Sept. 3, 2024';

function cases(office: FixtureOffice, name: string): RulesFixture['cases'] {
  return [
    {
      id: `ga-2024-primary-rockdale-${name}`,
      office,
      contest: { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-03-04',
          closesOn: '2024-03-08',
          closesTime: '12:00',
        },
      ],
      quote: PARTY,
    },
    {
      id: `ga-2024-general-rockdale-${name}-independent`,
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
  source: ROCKDALE_2024,
  contests: [],
  cases: [
    ...cases(ROCKDALE_TAX_COMMISSIONER, 'tax-commissioner'),
    ...cases(ROCKDALE_CLERK, 'clerk-of-superior-court'),
    ...cases(ROCKDALE_CORONER, 'coroner'),
    {
      id: 'ga-2024-general-rockdale-coroner-write-in',
      office: ROCKDALE_CORONER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-09-03' }],
      quote: WRITE_IN,
    },
  ],
};
