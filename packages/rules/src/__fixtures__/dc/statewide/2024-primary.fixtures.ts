// The June 4, 2024 Primary Election cases of the statewide family's offices, as the District of Columbia Board of
// Elections' calendar of important dates and deadlines states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  COUNCIL_AT_LARGE,
  COUNCIL_WARD_B,
  DELEGATE,
  SHADOW_REPRESENTATIVE,
  SHADOW_SENATORS,
} from './offices.ts';

const HEADER = 'June 4, 2024 Primary Election Calendar of Important Dates and Deadlines';
const PARTIES =
  'The eligible parties are the Democrat, Republican, and DC Statehood Green parties.';
const SIGNATURES =
  'Friday, January 12, 2024 Board determines signature requirements and makes nominating petitions available for the offices indicated below.';
const FIRST_DAY =
  'Monday, February 12, 2024 First day any nominating petition may be filed with the Board';
const LAST_DAY =
  'Wednesday, March 6, 2024 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy,';
const ELECTION =
  'TUESDAY, JUNE 4, 2024 – PRIMARY ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title: 'District of Columbia Board of Elections, June 4, 2024 Primary Election: Calendar of Important Dates and Deadlines',
    url: 'https://dcboe.org/getmedia/1b647b15-d689-43c9-9a95-7995c969b7ab/2024-Primary-Calendar07172023.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'bfcd651398eb30b51ab26587b833865122db45dd7bad3dd43003c55aa831a280',
  },
  contests: [],
  cases: [
    {
      id: 'dc-statewide-2024-primary-council-ward',
      office: COUNCIL_WARD_B,
      contest: { date: '2024-06-04', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2024-02-12', petitionOpens: '2024-01-12', closesOn: '2024-03-06', closesTime: '17:00', petitionDue: '2024-03-06' },
      ],
      quote: `${HEADER} … Ward Member of the Council of the District of Columbia (Wards 2, 4, 7 & 8) … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION}`,
    },
    {
      id: 'dc-statewide-2024-primary-council-at-large',
      office: COUNCIL_AT_LARGE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2024-02-12', petitionOpens: '2024-01-12', closesOn: '2024-03-06', closesTime: '17:00', petitionDue: '2024-03-06' },
      ],
      quote: `${HEADER} … At-large Member of the Council of the District of Columbia … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION}`,
    },
    {
      id: 'dc-statewide-2024-primary-delegate',
      office: DELEGATE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'd_c_statehood_green' },
      expect: [
        { track: 'party_primary', opensOn: '2024-02-12', petitionOpens: '2024-01-12', closesOn: '2024-03-06', closesTime: '17:00', petitionDue: '2024-03-06' },
      ],
      quote: `${HEADER} … Delegate to the United States House of Representatives … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION}`,
    },
    {
      id: 'dc-statewide-2024-primary-shadow-senators',
      office: SHADOW_SENATORS,
      contest: { date: '2024-06-04', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2024-02-12', petitionOpens: '2024-01-12', closesOn: '2024-03-06', closesTime: '17:00', petitionDue: '2024-03-06' },
      ],
      quote: `${HEADER} … United States Senator … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION}`,
    },
    {
      id: 'dc-statewide-2024-primary-shadow-representative',
      office: SHADOW_REPRESENTATIVE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2024-02-12', petitionOpens: '2024-01-12', closesOn: '2024-03-06', closesTime: '17:00', petitionDue: '2024-03-06' },
      ],
      quote: `${HEADER} … United States Representative … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION}`,
    },
  ],
};
