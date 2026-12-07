// The Department of State's published election calendars the counties family's fixtures reproduce,
// each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of a county office
// in a municipal year: the Democratic and Republican municipal primaries and the municipal election.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2021: FixtureSource = {
  title: 'Pennsylvania Department of State, 2021 Election Calendar',
  url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2021-Election-Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'a0807a818185d0b6ae602bb7f50c1053ed7502dbb154aaf72396324e053afe59',
};

export const CALENDAR_2023: FixtureSource = {
  title: 'Pennsylvania Department of State, 2023 Municipal Election Calendar',
  url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2023%20Municipal%20Election%20Calendar%20FINAL.pdf',
  retrievedOn: '2026-12-07',
  sha256: '985900febee420b56944418e6673d14ff51526b8fc3bff3624984d50bcf86947',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Pennsylvania Department of State, 2024 Pennsylvania Election Calendar',
  url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2024/2024%20Pennsylvania%20Election%20Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'ce87482551d72dd7f42be2e744acfde23125146208c0c5f59d55b14b71c8c106',
};

export const CALENDAR_2025: FixtureSource = {
  title: 'Pennsylvania Department of State, 2025 Municipal Election Calendar',
  url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '96d4feb191cffc4fd363c312b967413ae671e329b9eb95f7852c17be532ae0bd',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Pennsylvania Department of State, 2026 General Election Calendar',
  url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2026/2026-general-election-calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '338f1b949be336251ec9ebd5c9aace1d57a68fecb78185121ba2172d6e9b8b25',
};

/** The two municipal primaries of the day and the municipal election. */
export function municipalYear(primary: string, election: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: election, kind: 'general', party: null },
  ];
}

export const DAYS_2021 =
  'MUNICIPAL PRIMARY May 18 MUNICIPAL ELECTION November 2';
export const PETITIONS_2021 =
  'First day to circulate and file nomination petitions February 16 Last day to circulate and file nomination petitions March 9 First day to circulate and file nomination papers March 10 Last day to file objections to nomination petitions March 16 Last day for withdrawal by candidates who filed nomination petitions March 24';
export const PAPERS_2021 =
  'First day to circulate and file nomination papers March 10 Last day to circulate and file nomination papers August 2';

export const DAYS_2023 =
  'MUNICIPAL PRIMARY ........................................................................................ May 16 MUNICIPAL ELECTION .............................................................................. November 7';
export const PETITIONS_2023 =
  'First day to circulate and file nomination petitions......................................... February 14 Last day to circulate and file nomination petitions............................................... March 7 First day to circulate and file nomination papers ................................................. March 8 Last day to file objections to nomination petitions ..............................................March 14 Last day for withdrawal by candidates who filed nomination petitions ...............March 22';
export const PAPERS_2023 =
  'First day to circulate and file nomination papers ................................................. March 8 Last day to circulate and file nomination papers ................................................ August 1';

export const DAYS_2025 =
  'Tuesday, May 20, 2025 Municipal Primary Tuesday, November 4, 2025 Municipal Election';
export const PETITIONS_2025 =
  'First day to circulate and file nomination petitions ........................................................ February 18 Last day to circulate and file nomination petitions ........................................................... March 11 First day to circulate and file nomination papers.............................................................. March 12 Last day to file objections to nomination petitions......................................................... March 18 Ballot lottery ........................................................................................................................March 19 Last day for withdrawal by candidates who filed nomination petitions ......................... March 26';
export const PAPERS_2025 =
  'First day to circulate and file nomination papers.............................................................. March 12 Last day to circulate and file nomination papers ............................................................. August 1';

export const DAYS_2024 =
  'GENERAL PRIMARY April 23 GENERAL ELECTION November 5';

export const DAYS_2026 =
  'Tuesday, May 19, 2026 General Primary Tuesday, November 3, 2026 General Election';
