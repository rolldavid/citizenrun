// The county clerks' published Type A notices the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1). The Elections Commission's host answered
// a challenge, so its calendars come from the county clerks' published copies of its notices.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

const RUSK = 'https://ruskcounty.org/vertical/Sites/%7B0E3C6206-148D-4975-AF41-4ECFC3FF0AF0%7D/uploads/';
const ONEIDA = 'https://www.oneidacountywi.gov/wp-content/uploads/';

export const RUSK_SPRING_2022: FixtureSource = {
  title: 'Rusk County Clerk, Notice of Spring Election, April 5, 2022 (Type A notice)',
  url: `${RUSK}Type_A_spring_2022.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '3a758371912f0a0ea86bd32b1c2dbecd21cc86a6d1805b55d9f5cec71b785331',
};

export const RUSK_SPRING_2024: FixtureSource = {
  title:
    'Rusk County Clerk, Notice of Presidential Preference Vote and Spring Election, April 2, 2024 (Type A notice)',
  url: `${RUSK}Type_A_Notice_of_Election_Spring_2024.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '35d59e2c0be5cdfa9d5b528d8f10a24c99ad1a38e246c45e031d095a1605225c',
};

export const ONEIDA_SPRING_2026: FixtureSource = {
  title: 'Oneida County Clerk, Notice of Spring Election, April 7, 2026 (Type A notice)',
  url: `${ONEIDA}Type-A-Notice_Spring-2026.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '48c174dbacaa5f4816682163d1d23671faf73f8eb3118e527d3678106b3dab82',
};

export const RUSK_FALL_2022: FixtureSource = {
  title:
    'Rusk County Clerk, Notice of Partisan Primary and General Election, August 9 and November 8, 2022 (Type A notice)',
  url: `${RUSK}Type_A_fall_2022_1.pdf`,
  retrievedOn: '2026-12-14',
  sha256: 'e93c4d4bd0e182bade9d0f1fa73f42a81c67ed11a0b46e2c2e90cdcde4c75172',
};

export const ONEIDA_FALL_2024: FixtureSource = {
  title:
    'Oneida County Clerk, Notice of Partisan Primary and General Election, August 13 and November 5, 2024 (Type A notice)',
  url: `${ONEIDA}Type-A-fall-2024_Final.pdf`,
  retrievedOn: '2026-12-14',
  sha256: 'd7c77e3b2c8b6dd3b0287500d26a5e3e81ad4b1c4d1a8ea653d10f557f0c07de',
};

export const ONEIDA_FALL_2026: FixtureSource = {
  title:
    'Oneida County Clerk, Notice of Partisan Primary and General Election, August 11 and November 3, 2026 (Type A notice)',
  url: `${ONEIDA}Type-A-Notice-Fall-2026_Final.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '95444923f5de623fdc19bdaa6b17ee2ba685ca6038161ecd47ac4abf14a391d9',
};

/** The spring election, the year's only contest of a spring office. */
export function springYear(election: string): readonly ContestRef[] {
  return [{ date: election, kind: 'general', party: null }];
}

/** A primary per party on the partisan primary day, then the general election. */
export function partisanYear(
  primary: string,
  general: string,
  parties: readonly string[],
): readonly ContestRef[] {
  return [
    ...parties.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}
