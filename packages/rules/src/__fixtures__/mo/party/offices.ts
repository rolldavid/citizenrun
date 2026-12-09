// The Missouri party offices the party family's fixtures run the rules on, with every OfficeRef key
// the part reads, and the county election authorities' notices the fixtures reproduce.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];
export type FixtureSource = RulesFixture['source'];

function committee(countyGeoid: string): FixtureOffice {
  return {
    templateKey: 'county-committee-member',
    officeTypeId: 'party-precinct-committee',
    jurisdictionKind: 'party',
    schedule: 'mo_party_committee',
    trackSet: 'mo_party_committee',
    termYears: null,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Carroll County's committeemen and committeewomen (29033). */
export const CARROLL_COMMITTEE: FixtureOffice = committee('29033');

/** Scott County's committeemen and committeewomen (29201). */
export const SCOTT_COMMITTEE: FixtureOffice = committee('29201');

export const NOTICE_2022: FixtureSource = {
  title:
    'Carroll County Clerk, Notice of Offices for Which Candidates are to be Nominated at the August 2, 2022 Primary Election',
  url: 'https://www.carrollcountymo.gov/wp-content/uploads/2022/07/Notice-of-Offices-2022.pdf',
  retrievedOn: '2026-12-07',
  sha256: '5d9aa1b1b32b41013f11fff4df31512a74374a04ab499904b6b64b58b59c03d3',
};

export const NOTICE_2024: FixtureSource = {
  title:
    'Scott County Clerk, Candidate Filing Information: Political Party Committeepersons, August 6, 2024 Primary Election',
  url: 'https://www.scottcountymo.com/cmsAdmin/uploads/2/candidate-filing-info-committees-august-2024.pdf',
  retrievedOn: '2026-12-07',
  sha256: '162c0057518fd8b99a6b20f663e121c72cb8ae947681f164eab11aeb913c26e9',
};

export const NOTICE_2026: FixtureSource = {
  title:
    'Scott County Clerk, Candidate Filing Information: Political Party Committeepersons, August 4, 2026 Primary Election',
  url: 'https://www.scottcountymo.com/cmsAdmin/uploads/2/august-2026-candidate-filing-info-committees.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'a3aff76f8e21f758f40838a8b863513927d26e16f3709e9726bb57fa473fdfb7',
};
