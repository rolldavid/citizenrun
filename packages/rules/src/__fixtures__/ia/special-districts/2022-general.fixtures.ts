// The general election of November 8, 2022: nomination papers for soil and water conservation
// district commissioners, agricultural extension council members and hospital trustees closed at 5
// p.m. on August 31, 2022 (the Wayne County Auditor's "Filing Deadline - County" row).
import type { RulesFixture } from '../../../types.ts';
import { EXTENSION_COUNCIL, HOSPITAL_TRUSTEES, SWCD_COMMISSIONERS } from './offices.ts';

/** The calendar's election-day row. */
export const ELECTION_2022 = 'Tuesday, November 8 Election Day Polls are open 7am - 8pm.';

/** The calendar's filing-deadline row for county and nonpartisan offices. */
export const FILING_2022 =
  "Wednesday, August 31 Filing Deadline - County Filing Deadline to file nomination papers for County Offices with the Auditor’s Office. Last day to file nomination papers for county offices with the Auditor. This includes NPPO candidates, candidates nominated by petition, candidate for non-partisan offices, such as Hospital Trustees, Soil and Water Commission and Ag Extension council and Democratic and Republican Parties’ nomination to fill ballot vacancies. The Auditor’s Office will be open until the deadline of 5PM";

const CONTEST = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Wayne County Auditor (county commissioner of elections): 2022 General Election',
    url: 'https://waynecountyelections.iowa.gov/elections/info/2022_general_election_2022_11_08/',
    retrievedOn: '2026-12-08',
    sha256: 'a96f65b69c2951cf6faef696d38b42da77a31b6e74880669bb05701da959bba9',
  },
  contests: [
    {
      id: 'ia-2022-contests-swcdCommissioners',
      office: SWCD_COMMISSIONERS,
      year: 2022,
      expect: [CONTEST],
      quote: ELECTION_2022,
    },
    {
      id: 'ia-2022-contests-extensionCouncil',
      office: EXTENSION_COUNCIL,
      year: 2022,
      expect: [CONTEST],
      quote: ELECTION_2022,
    },
    {
      id: 'ia-2022-contests-hospitalTrustees',
      office: HOSPITAL_TRUSTEES,
      year: 2022,
      expect: [CONTEST],
      quote: ELECTION_2022,
    },
  ],
  cases: [
    {
      id: 'ia-2022-general-swcdCommissioners',
      office: SWCD_COMMISSIONERS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2022-08-31', closesTime: '17:00' }],
      quote: FILING_2022,
    },
    {
      id: 'ia-2022-general-extensionCouncil',
      office: EXTENSION_COUNCIL,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2022-08-31' }],
      quote: FILING_2022,
    },
    {
      id: 'ia-2022-general-hospitalTrustees',
      office: HOSPITAL_TRUSTEES,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2022-08-31' }],
      quote: FILING_2022,
    },
  ],
};
