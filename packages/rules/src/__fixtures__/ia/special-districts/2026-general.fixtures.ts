// The general election of November 3, 2026: nomination papers for soil and water conservation
// district commissioners, agricultural extension council members and hospital trustees closed at 5
// p.m. on August 26, 2026 (the Wayne County Auditor's "Filing Deadline - County" row).
import type { RulesFixture } from '../../../types.ts';
import { EXTENSION_COUNCIL, HOSPITAL_TRUSTEES, SWCD_COMMISSIONERS } from './offices.ts';

/** The calendar's election-day row. */
export const ELECTION_2026 = 'Tuesday, November 3 Election Day Polls are open 7am - 8pm.';

/** The calendar's filing-deadline row for county and nonpartisan offices. */
export const FILING_2026 =
  "Wednesday, August 26 Filing Deadline - County Filing Deadline to file nomination papers for County Offices with the Auditor’s Office. Last day to file nomination papers for county offices with the Auditor. This includes NPPO candidates, candidates nominated by petition, candidate for non-partisan offices, such as Hospital Trustees, Soil and Water Commission and Ag Extension council and Democratic and Republican Parties’ nomination to fill ballot vacancies. The Auditor’s Office will be open until the deadline of 5PM";

const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Wayne County Auditor (county commissioner of elections): 2026 General Election',
    url: 'https://waynecountyelections.iowa.gov/elections/info/2026_general_election_2026_11_03/',
    retrievedOn: '2026-12-08',
    sha256: '37e3e45fdeba5061a04c2e0bd5e0bfd614027c7f0e79ed4d1fecc409c9026c3d',
  },
  contests: [
    {
      id: 'ia-2026-contests-swcdCommissioners',
      office: SWCD_COMMISSIONERS,
      year: 2026,
      expect: [CONTEST],
      quote: ELECTION_2026,
    },
    {
      id: 'ia-2026-contests-extensionCouncil',
      office: EXTENSION_COUNCIL,
      year: 2026,
      expect: [CONTEST],
      quote: ELECTION_2026,
    },
    {
      id: 'ia-2026-contests-hospitalTrustees',
      office: HOSPITAL_TRUSTEES,
      year: 2026,
      expect: [CONTEST],
      quote: ELECTION_2026,
    },
  ],
  cases: [
    {
      id: 'ia-2026-general-swcdCommissioners',
      office: SWCD_COMMISSIONERS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2026-08-26', closesTime: '17:00' }],
      quote: FILING_2026,
    },
    {
      id: 'ia-2026-general-extensionCouncil',
      office: EXTENSION_COUNCIL,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2026-08-26' }],
      quote: FILING_2026,
    },
    {
      id: 'ia-2026-general-hospitalTrustees',
      office: HOSPITAL_TRUSTEES,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', opensOn: null, closesOn: '2026-08-26' }],
      quote: FILING_2026,
    },
  ],
};
