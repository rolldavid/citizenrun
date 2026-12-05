// The Secretary of State's election calendars the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of each even year's
// county offices. The parties are those the Secretary of State lists as recognized on each
// primary's day; the dates are the calendar's.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title: 'South Dakota Secretary of State, 2022 South Dakota Election Calendar',
  url: 'https://sdsos.gov/elections-voting/assets/Archive/2022%20Assets/2022ElectionCALENDAR.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'd86053df06894dc95bf343ea178996b4380a5a6ef7616f1a5e571595a9ef44f5',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'South Dakota Secretary of State, 2024 South Dakota Election Calendar (updated 9/06/2024)',
  url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
  retrievedOn: '2026-12-04',
  sha256: 'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
};

export const CALENDAR_2026: FixtureSource = {
  title:
    'South Dakota Secretary of State, 2026 South Dakota Election Calendar (updated November 5, 2025)',
  url: 'https://sdsos.gov/elections-voting/assets/2026%20Documents/2026ElectionCALENDAR.pdf',
  retrievedOn: '2026-12-04',
  sha256: '510b3f5d082bec7256b50dc8ba32d496550743fc55e1ae37dc8e28a0e0873cc8',
};

/** Democratic, Libertarian and Republican: the recognized parties of the 2022 and 2026 primaries. */
export const PARTIES: readonly string[] = ['democratic', 'libertarian', 'republican'];
/** No Labels was a recognized party from 3 August 2023 to 21 June 2024. */
export const PARTIES_2024: readonly string[] = [
  'democratic',
  'libertarian',
  'no_labels',
  'republican',
];

/** Each recognized party's primary of the day, in key order, and the general election. */
export function electedYear(
  primary: string,
  general: string,
  parties: readonly string[],
): readonly ContestRef[] {
  return [
    ...parties.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}
