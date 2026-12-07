// The June 16, 2026 Primary Election cases of the statewide family's offices, as the District of Columbia Board of
// Elections' calendar of important dates and deadlines states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  COUNCIL_AT_LARGE,
  COUNCIL_CHAIR,
  COUNCIL_WARD_A,
  DELEGATE,
  MAYOR,
  SHADOW_REPRESENTATIVE,
  SHADOW_SENATORS,
} from './offices.ts';

const HEADER = 'June 16, 2026 Primary Election Calendar of Important Dates and Deadlines';
const PARTIES =
  'The eligible parties are the Democrat, Republican, and DC Statehood Green parties.';
const SIGNATURES =
  'Friday, January 23, 2026 Board determines signature requirements and makes nominating petitions available for the offices indicated below.';
const FIRST_DAY =
  'Monday, February 23, 2026 First day any nominating petition may be filed with the Board';
const LAST_DAY =
  'Wednesday, March 18, 2026 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy,';
const ELECTION =
  'TUESDAY, JUNE 16, 2026 – PRIMARY ELECTION DAY';
const WRITE_IN =
  'Monday, June 22, 2026 Deadline (5:00 p.m.) for write-in candidate to file an Affirmation of Write-In Candidacy or Declaration of Candidacy with the Board to be eligible for nomination to office';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title: 'District of Columbia Board of Elections, June 16, 2026 Primary Election: Calendar of Important Dates and Deadlines (Rev. 5/15/2026)',
    url: 'https://dcboe.org/getmedia/3a7e75bc-4a1b-4aa6-9fc3-f30163beb2b5/2026-Primary-Election-Calendar-Version-01262026.pdf',
    retrievedOn: '2026-12-07',
    sha256: '99f0dadd8422ce934d09f724a2b37c341ef0e3a415689a9a815163c38ccb2540',
  },
  contests: [],
  cases: [
    {
      id: 'dc-statewide-2026-primary-council-ward',
      office: COUNCIL_WARD_A,
      contest: { date: '2026-06-16', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Ward Member of the Council of the District of Columbia (Wards 1, 3, 5 & 6) … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-primary-council-at-large',
      office: COUNCIL_AT_LARGE,
      contest: { date: '2026-06-16', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … At-large Member of the Council of the District of Columbia … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-primary-council-chair',
      office: COUNCIL_CHAIR,
      contest: { date: '2026-06-16', kind: 'primary', party: 'd_c_statehood_green' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Chairman of the Council of the District of Columbia … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-primary-mayor',
      office: MAYOR,
      contest: { date: '2026-06-16', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Mayor of the District of Columbia … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-primary-attorney-general',
      office: ATTORNEY_GENERAL,
      contest: { date: '2026-06-16', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Attorney General … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-primary-delegate',
      office: DELEGATE,
      contest: { date: '2026-06-16', kind: 'primary', party: 'd_c_statehood_green' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Delegate to the United States House of Representatives … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-primary-shadow-senators',
      office: SHADOW_SENATORS,
      contest: { date: '2026-06-16', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … United States Senator … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-primary-shadow-representative',
      office: SHADOW_REPRESENTATIVE,
      contest: { date: '2026-06-16', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', petitionOpens: '2026-01-23', closesOn: '2026-03-18', closesTime: '17:00', petitionDue: '2026-03-18' },
        { track: 'write_in', closesOn: '2026-06-22', closesTime: '17:00' },
      ],
      quote: `${HEADER} … United States Representative … ${PARTIES} … ${SIGNATURES} … ${FIRST_DAY} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
  ],
};
