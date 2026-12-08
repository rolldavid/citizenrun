// The county boards of elections' published calendars the counties family's fixtures reproduce,
// each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of a county
// office in a year it is elected: the four parties' June primaries and the November election.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const ERIE_2023: FixtureSource = {
  title: 'Erie County Board of Elections, 2023 State and Local Political Calendar',
  url: 'https://elections.erie.gov/pdfs/2023%20Political%20Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '0ef95895c27b976a3b5b6617d315e471dc4723ed24ccb9cb3b72eed48c8abb10',
};

export const DAYS_2023 =
  'Primary Election- June 27 General Election- November 7';
export const DESIG_2023 =
  'Feb 28 First day for signing designating petitions. §6-134(4) Apr 3-6 Dates for filing designating petitions. §6-158(1) Apr 10 Last day to authorize designations. §6-120(3) Apr 10 Last day to accept or decline a designation. §6-158(2)';
export const OTB_2023 =
  'Mar 21 First day for signing OTB petitions. §6-164 Apr 13 Last day to file OTB petitions. §6-158(4)';
export const INDEP_2023 =
  'Apr 18 First day for signing independent nominating petitions. §6-138(4) May 23-30 Dates for filing independent nominating petitions. §6-158(9) June 2 Last day to accept or decline a nomination. §6-158(11)';

export const ERIE_2024: FixtureSource = {
  title: 'Erie County Board of Elections, 2024 State and Local Political Calendar',
  url: 'https://elections.erie.gov/pdfs/2024%20Political%20Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'df82bd812664d2e4e2c97e917b871c2fa2dab61def6fea079265fb20c2ed7f31',
};

export const DAYS_2024 =
  'Primary Election- June 25 General Election- November 5';
export const DESIG_2024 =
  'Feb 27 First day for signing designating petitions. §6-134(4) Apr 1-4 Dates for filing designating petitions. §6-158(1) Apr 8 Last day to authorize designations. §6-120(3) Apr 8 Last day to accept or decline a designation. §6-158(2)';
export const OTB_2024 =
  'Mar 19 First day for signing OTB petitions. §6-164 Apr 11 Last day to file OTB petitions. §6-158(4)';
export const INDEP_2024 =
  'Apr 16 First day for signing independent nominating petitions. §6-138(4) May 21-28 Dates for filing independent nominating petitions. §6-158(9) May 31 Last day to accept or decline a nomination. §6-158(11)';

export const ERIE_2025: FixtureSource = {
  title: 'Erie County Board of Elections, 2025 State and Local Political Calendar',
  url: 'https://elections.erie.gov/pdfs/2025%20Political%20Calendarnew.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'bd32ab6cec07d6252ab46c46a89d950121d252898cd71eccac4a624288add59a',
};

export const DAYS_2025 =
  'Primary Election- June 24 General Election- November 4';
export const DESIG_2025 =
  'Feb 25 First day for signing designating petitions. §6-134(4) Mar 31 - Apr 3 Dates for filing designating petitions. §6-158(1) Apr 7 Last day to authorize designations. §6-120(3) Apr 7 Last day to accept or decline a designation. §6-158(2)';
export const OTB_2025 =
  'Mar 18 First day for signing OTB petitions. §6-164 Apr 10 Last day to file OTB petitions. §6-158(4)';
export const INDEP_2025 =
  'Apr 15 First day for signing independent nominating petitions. §6-138(4) May 20-27 Dates for filing independent nominating petitions. §6-158(9) May 30 Last day to accept or decline a nomination. §6-158(11)';

export const ERIE_2026: FixtureSource = {
  title: 'Erie County Board of Elections, 2026 State and Local Political Calendar',
  url: 'https://elections.erie.gov/pdfs/2026%20Political%20Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'c228b43cfaf7eace877c335f2721c0f2aaaf0137544d2e8db4376e1d89c1de65',
};

export const DAYS_2026 =
  'Primary Election- June 23 General Election- November 3';
export const DESIG_2026 =
  'Feb 24 First day for signing designating petitions. §6-134(4) Mar 30 - Apr 6 Dates for filing designating petitions. §6-158(1) Apr 10 Last day to authorize designations. §6-120(3) Apr 10 Last day to accept or decline a designation. §6-158(2)';
export const OTB_2026 =
  'Mar 21 First day for signing OTB petitions. §6-164 Apr 9 Last day to file OTB petitions. §6-158(4)';
export const INDEP_2026 =
  'Apr 14 First day for signing independent nominating petitions. §6-138(4) May 19-26 Dates for filing independent nominating petitions. §6-158(9) May 29 Last day to accept or decline a nomination. §6-158(11)';

export const TOMPKINS_2026: FixtureSource = {
  title: 'Tompkins County Board of Elections, 2026 Political Calendar',
  url: 'https://www.tompkinscountyny.gov/files/assets/county/v/3/board-of-elections/documents/calendars/2026-calendars/2026-tri-fold-political-calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '063a4ee32b25fb85e8fa69e72660006edc14132f0a58dc091eaf411189bf9f19',
};

export const TOMPKINS_DAYS_2026 =
  'PRIMARY ELECTION JUNE 23, 2026 6 A.M. TO 9 P.M. GENERAL ELECTION NOVEMBER 3, 2026';
export const TOMPKINS_DESIG_2026 =
  'Feb 24 - April 2 6-134 (4) Dates for circulating designating petitions. March 30 – April 6 6-158 (1) Dates for filing designating petitions. April 2 is the last day for signing. April 10 6-120 (3) Last day to authorize designations. April 10 6-158 (2) Last day to accept or decline a designation.';
export const TOMPKINS_OTB_2026 =
  'Mar 21 6-164 First day for signing Opportunity to Ballot (OTB) Petitions. April 9 6-158 (4) Last day to file Opportunity to Ballot (OTB) Petitions.';
export const TOMPKINS_INDEP_2026 =
  'April 14 6-138 (4) First day for signing nominating petitions. May 19-26 6-158 (9) Dates for filing independent nominating petitions. May 29 6-158 (11) Last day to accept or decline an independent nomination.';
export const TOMPKINS_OFFICES_2026 =
  'COUNTY: Sheriff - 4 Year Term County Clerk - 4 Year Term';

/** The parties whose June primaries the county boards hold. */
export const PRIMARY_PARTIES = ['democratic', 'republican', 'conservative', 'working_families'] as const;

/** The four parties' primaries of the day and the November election. */
export function electionYear(primary: string, election: string): readonly ContestRef[] {
  return [
    ...PRIMARY_PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: election, kind: 'general', party: null },
  ];
}
