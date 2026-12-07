// The November 3, 2026 General Election cases of the statewide family's offices, as the District of Columbia Board of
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

const HEADER = 'November 3, 2026 General Election Calendar of Important Dates and Deadlines';
const SIGNATURES =
  'Friday, June 12, 2026 Board determines signature requirements and makes nominating petitions available for the offices indicated below.';
const INDEPENDENT =
  '(The signature requirements for all partisan offices listed below, i.e., all offices other than the State Board of Education, apply only to independent and minor party candidates.)';
const LAST_DAY =
  'Wednesday, August 5, 2026 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy,';
const ELECTION =
  'TUESDAY, NOVEMBER 3, 2026 – GENERAL ELECTION DAY';
const WRITE_IN =
  'Tuesday, November 10, 2026 Deadline (5:00 p.m.) for write-in candidate to file an Affirmation of Write-In Candidacy or Declaration of Candidacy with the Board to be eligible for nomination to office';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title: 'District of Columbia Board of Elections, November 3, 2026 General Election: Calendar of Important Dates and Deadlines (Rev. 10/1/2026)',
    url: 'https://dcboe.org/getContentAsset/4d04f4a1-fb2a-4f8a-809f-d3f708f232df/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2026-General-Election-Calendar-Version-09292026.pdf?language=en',
    retrievedOn: '2026-12-07',
    sha256: '71503d08cdae36fb8343daaaae3e8831be9d861df29469417ae863ee61505d08',
  },
  contests: [],
  cases: [
    {
      id: 'dc-statewide-2026-general-council-ward',
      office: COUNCIL_WARD_A,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Ward Member of the Council of the District of Columbia (Wards 1, 3, 5 & 6) … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-general-council-at-large',
      office: COUNCIL_AT_LARGE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … At-large Member of the Council of the District of Columbia … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-general-council-chair',
      office: COUNCIL_CHAIR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Chairman of the Council of the District of Columbia … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-general-mayor',
      office: MAYOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Mayor of the District of Columbia … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-general-attorney-general',
      office: ATTORNEY_GENERAL,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Attorney General … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-general-delegate',
      office: DELEGATE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … Delegate to the United States House of Representatives … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-general-shadow-senators',
      office: SHADOW_SENATORS,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … United States Senator … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
    {
      id: 'dc-statewide-2026-general-shadow-representative',
      office: SHADOW_REPRESENTATIVE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', petitionOpens: '2026-06-12', closesOn: '2026-08-05', closesTime: '17:00', petitionDue: '2026-08-05' },
        { track: 'write_in', closesOn: '2026-11-10', closesTime: '17:00' },
      ],
      quote: `${HEADER} … United States Representative … ${SIGNATURES} ${INDEPENDENT} … ${LAST_DAY} … ${ELECTION} … ${WRITE_IN}`,
    },
  ],
};
