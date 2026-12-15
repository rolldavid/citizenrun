// The Kansas party offices the party family's fixtures run the rules on, with every OfficeRef key the
// part reads, and the county election officers' published election information the fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];
export type FixtureSource = RulesFixture['source'];

function committee(countyGeoid: string): FixtureOffice {
  return {
    templateKey: 'precinct-committee-member',
    officeTypeId: 'party-precinct-committee',
    jurisdictionKind: 'party',
    schedule: 'ks_party_precinct',
    trackSet: 'ks_party_precinct',
    termYears: null,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Labette County's precinct committeemen and committeewomen (20099). */
export const LABETTE_COMMITTEE: FixtureOffice = committee('20099');

/** Douglas County's precinct committeemen and committeewomen (20045). */
export const DOUGLAS_COMMITTEE: FixtureOffice = committee('20045');

/** Saline County's precinct committeemen and committeewomen (20169). */
export const SALINE_COMMITTEE: FixtureOffice = committee('20169');

export const LABETTE_2020: FixtureSource = {
  title: 'Office of the Kansas Secretary of State, 2020 Election Information, Labette County',
  url: 'https://www.labettecounty.com/documents/260/2020_LabetteCo_ElectionInfoSheet__003_.pdf',
  retrievedOn: '2026-12-15',
  sha256: '413d41a380022f35dfd56c3e2aec046ca01ba9ee6a4b78a6cac4ce35deaafa8c',
};

export const DOUGLAS_2024: FixtureSource = {
  title: 'Douglas County, 2024 Candidate Information, Precinct Committee: Filing Requirements',
  url: 'https://www.dgcoks.gov/sites/default/files/2024-01/2024%20Candidate%20Filing%20Information-%20PCT%20Committee.pdf',
  retrievedOn: '2026-12-15',
  sha256: '043cac5a9710516fe28fce5145d81ee720f27f291fa97be1eb09c9c8fd7fcf4d',
};

export const SALINE_2026: FixtureSource = {
  title: 'Office of the Saline County Clerk/Election Officer, 2026 Election Information',
  url: 'https://www.salinecountyks.gov/media/Election%20Office/Election%20Filing%20Information%202026.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'deb8cefaf1488959b9172cd7c2e171da0981eba00c11b6b874934852583c56f8',
};
