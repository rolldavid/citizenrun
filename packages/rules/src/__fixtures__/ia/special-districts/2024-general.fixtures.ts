// The general election of November 5, 2024: nomination papers for soil and water conservation
// district commissioners, agricultural extension council members and hospital trustees closed at 5
// p.m. on August 28, 2024 (the Wayne County Auditor's "Filing Deadline - County" row).
import type { RulesFixture } from '../../../types.ts';
import { EXTENSION_COUNCIL, HOSPITAL_TRUSTEES, SWCD_COMMISSIONERS } from './offices.ts';

/** The calendar's election-day row. */
export const ELECTION_2024 = 'Tuesday, November 5 Election Day Polls are open 7am - 8pm.';

/** The calendar's filing-deadline row for county and nonpartisan offices. */
export const FILING_2024 =
  "Wednesday, August 28 Auditor's Office is open until 5PM. Filing Deadline - County Last day to file nomination papers for County Offices with the County Auditor. This includes NPPO candidates, candidates nominated by petition, candidate for non-partisan offices, such as Hospital Trustees, Soil and Water Commission and Ag Extension Council and Republican, Democratic, Libertarian Parties’ nomination to fill ballot vacancies. The Auditor’s Office will be open until the deadline of 5PM";

const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Wayne County Auditor (county commissioner of elections): 2024 General Election',
    url: 'https://waynecountyelections.iowa.gov/elections/info/2024_general_election_2024_11_05/',
    retrievedOn: '2026-12-08',
    sha256: 'e2c0d8e6063902cf2fa6b936eb85f6448832d3586c5bc9865c1213021cacaa7d',
  },
  contests: [
    {
      id: 'ia-2024-contests-swcdCommissioners',
      office: SWCD_COMMISSIONERS,
      year: 2024,
      expect: [CONTEST],
      quote: ELECTION_2024,
    },
    {
      id: 'ia-2024-contests-extensionCouncil',
      office: EXTENSION_COUNCIL,
      year: 2024,
      expect: [CONTEST],
      quote: ELECTION_2024,
    },
    {
      id: 'ia-2024-contests-hospitalTrustees',
      office: HOSPITAL_TRUSTEES,
      year: 2024,
      expect: [CONTEST],
      quote: ELECTION_2024,
    },
  ],
  cases: [
    {
      id: 'ia-2024-general-swcdCommissioners',
      office: SWCD_COMMISSIONERS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2024-08-28', closesTime: '17:00' }],
      quote: FILING_2024,
    },
    {
      id: 'ia-2024-general-extensionCouncil',
      office: EXTENSION_COUNCIL,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2024-08-28' }],
      quote: FILING_2024,
    },
    {
      id: 'ia-2024-general-hospitalTrustees',
      office: HOSPITAL_TRUSTEES,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2024-08-28' }],
      quote: FILING_2024,
    },
  ],
};
