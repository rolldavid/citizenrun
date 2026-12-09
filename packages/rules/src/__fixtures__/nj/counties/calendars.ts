// The Division of Elections' published election timelines the counties family's fixtures reproduce,
// each downloaded once and hashed (PIPE-rules-fixtures rule 1), with the lines that state the dates.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const PRIMARY_2023: FixtureSource = {
  title: 'New Jersey Division of Elections, 2023 Primary Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-primary-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: '208f1d62e260b86df074ad065da2508a14dc9b459b17c5fa3de3ea796e0a770c',
};

export const PRIMARY_PETITION_2023 =
  'March 27 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
export const PRIMARY_DAY_2023 =
  'June 6 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const GENERAL_2023: FixtureSource = {
  title: 'New Jersey Division of Elections, 2023 General Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-general-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: '8feb97f059b3129cf8cb6119381d5a490c00558060dc4878d61ea961260530c0',
};

export const INDEPENDENT_2023 =
  'June 6 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9';
export const DECLINE_2023 =
  'August 18 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16';
export const GENERAL_DAY_2023 =
  'November 7 General Election (Tuesday after first Monday in November) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';

export const PRIMARY_2024: FixtureSource = {
  title: 'New Jersey Division of Elections, 2024 Primary Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-primary-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: '48b1141b95ed904979cdfbf9480d172d85f3e998c40f03cc77854bebd4fe3273',
};

export const PRIMARY_PETITION_2024 =
  'March 25 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
export const PRIMARY_DAY_2024 =
  'June 4 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const GENERAL_2024: FixtureSource = {
  title: 'New Jersey Division of Elections, 2024 General Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-general-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'fa5057ff0dfd2adb95b23274f55228d6f1a1a6a740a578b9d0930046abb0087e',
};

export const INDEPENDENT_2024 =
  'June 4 – 4 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9';
export const DECLINE_2024 =
  'August 16 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16';
export const GENERAL_DAY_2024 =
  'November 5 General Election (Tuesday after first Monday in November) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';

export const PRIMARY_2025: FixtureSource = {
  title: 'New Jersey Division of Elections, June 10, 2025 Primary Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-primary-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: '53c8856ad5b12f5f1918d72d8271c8cee6bc9373fb69a8fc727ab4bb5807f74b',
};

export const PRIMARY_PETITION_2025 =
  'March 24 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. 71 days before the original election date of June 3, 2025 pursuant to P.L. 2024,c.107) N.J.S.A. 19:23-14';
export const PRIMARY_DAY_2025 =
  'June 10 Primary Election Day N.J.S.A. 19:2-1, N.J.S.A. 19:23-40, as amended by P.L. 2024,c.107';

export const GENERAL_2025: FixtureSource = {
  title: 'New Jersey Division of Elections, 2025 General Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-general-election-0821.pdf',
  retrievedOn: '2026-12-08',
  sha256: '5509ddcd5e8f67df35268d5fb3e30ff9ef181add7da4e316f224e8729f98197f',
};

export const INDEPENDENT_2025 =
  'June 10 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9';
export const DECLINE_2025 =
  'August 15 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16';
export const GENERAL_DAY_2025 =
  'November 4 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3, N.J.S.A. 19:15-2';

export const PRIMARY_2026: FixtureSource = {
  title: 'New Jersey Division of Elections, 2026 Primary Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-primary-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: '677ae5d1a6e41ccdc8abbe19faa8fd72404ad94f0d659e0c886a0d172404faed',
};

export const PRIMARY_PETITION_2026 =
  'March 23 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
export const PRIMARY_DAY_2026 =
  'June 2 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const GENERAL_2026: FixtureSource = {
  title: 'New Jersey Division of Elections, 2026 General Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-general-election-0109.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'b63ccdd0513d42129da33a8c1c0cddfe4563c85dd820c81cc1579edfa4404a60',
};

export const INDEPENDENT_2026 =
  'June 2 by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9';
export const DECLINE_2026 =
  'August 14 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16';
export const GENERAL_DAY_2026 =
  'November 3 from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3; N.J.S.A. 19:15-2';

export const PRIMARY_2027: FixtureSource = {
  title: 'New Jersey Division of Elections, 2027 Primary Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-primary-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: '37394f510ff1c5a36122dadd325ac5609f08b61f71db46361a07cf58a0ad71fd',
};

export const PRIMARY_PETITION_2027 =
  'March 29 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
export const PRIMARY_DAY_2027 =
  'June 8 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const GENERAL_2027: FixtureSource = {
  title: 'New Jersey Division of Elections, 2027 General Election Timeline',
  url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-general-election.pdf',
  retrievedOn: '2026-12-08',
  sha256: '12b01431e9d41739c8fffba6495c261ade35ba262bc1f760e9fa8bff65c10574',
};

export const INDEPENDENT_2027 =
  'June 8 – by 4:00 p.m. Nomination Petition Filing Deadline for Independent Candidates for General Election (before 4:00 p.m. of the day of the primary election) N.J.S.A. 19:13-9';
export const DECLINE_2027 =
  'August 13 Deadline for Independent Candidates to Decline Nomination for General Election (81 days before election) N.J.S.A. 19:13-16';
export const GENERAL_DAY_2027 =
  'November 2 – from 6:00 a.m. to 8:00 p.m. General Election (Tuesday after first Monday in November from 6:00 a.m. to 8:00 p.m.) N.J.S.A. 19:2-3; N.J.S.A. 19:15-2';

/** The parties whose June primaries the county clerks hold. */
export const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The two parties' primaries of the day and the November election. */
export function electionYear(primary: string, election: string): readonly ContestRef[] {
  return [
    ...PRIMARY_PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: election, kind: 'general', party: null },
  ];
}
