// The November 5, 2024 General Election cases of the statewide family's offices, as the District of Columbia Board of
// Elections' calendar of important dates and deadlines states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import {
  COUNCIL_AT_LARGE,
  COUNCIL_WARD_B,
  DELEGATE,
  SHADOW_REPRESENTATIVE,
  SHADOW_SENATORS,
} from './offices.ts';

const HEADER = 'November 5, 2024 General Election Calendar of Important Dates and Deadlines';
const SIGNATURES =
  'Friday, June 14, 2024 Board determines signature requirements and makes nominating petitions available for the offices indicated below.';
const INDEPENDENT =
  '(The signature requirements for all partisan offices listed below, i.e., all offices other than the State Board of Education, apply only to independent and minor party candidates.)';
const LAST_DAY =
  'Wednesday, August 7, 2024 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy,';
const ELECTION = 'TUESDAY, NOVEMBER 5, 2024 – GENERAL ELECTION DAY';
const WRITE_IN =
  'Tuesday, November 12, 2024 Deadline (5:00 p.m.) for write-in candidate to file an Affirmation of Write-In Candidacy or Declaration of Candidacy with the Board to be eligible for nomination to office';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, November 5, 2024 General Election: Calendar of Important Dates and Deadlines',
    url: 'https://www.dcboe.org/getmedia/8463f8bd-b4c1-4698-994c-2a2f494ab1c2/2024-General-Calendar-08052024.pdf',
    retrievedOn: '2026-12-07',
    sha256: '7815e77c956c652a7c0ba9f1dfd489f0787b166692142e8f06ae5ba5783d49ab',
  },
  contests: [],
  cases: [
    {
      id: 'dc-statewide-2024-general-council-ward',
      office: COUNCIL_WARD_B,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-06-14',
          closesOn: '2024-08-07',
          closesTime: '17:00',
          petitionDue: '2024-08-07',
        },
        { track: 'write_in', closesOn: '2024-11-12', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Ward Member of the Council of the District of Columbia (Wards 2, 4, 7 & 8) … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2024-general-council-at-large',
      office: COUNCIL_AT_LARGE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-06-14',
          closesOn: '2024-08-07',
          closesTime: '17:00',
          petitionDue: '2024-08-07',
        },
        { track: 'write_in', closesOn: '2024-11-12', closesTime: '17:00' },
      ],
      quote: `${HEADER} … At-large Member of the Council of the District of Columbia … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2024-general-delegate',
      office: DELEGATE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-06-14',
          closesOn: '2024-08-07',
          closesTime: '17:00',
          petitionDue: '2024-08-07',
        },
        { track: 'write_in', closesOn: '2024-11-12', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Delegate to the United States House of Representatives … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2024-general-shadow-senators',
      office: SHADOW_SENATORS,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-06-14',
          closesOn: '2024-08-07',
          closesTime: '17:00',
          petitionDue: '2024-08-07',
        },
        { track: 'write_in', closesOn: '2024-11-12', closesTime: '17:00' },
      ],
      quote: `${HEADER} … United States Senator … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2024-general-shadow-representative',
      office: SHADOW_REPRESENTATIVE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2024-06-14',
          closesOn: '2024-08-07',
          closesTime: '17:00',
          petitionDue: '2024-08-07',
        },
        { track: 'write_in', closesOn: '2024-11-12', closesTime: '17:00' },
      ],
      quote: `${HEADER} … United States Representative … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
  ],
};
