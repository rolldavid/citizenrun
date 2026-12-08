// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ma_county_state',
    trackSet: 'ma_county_party',
    termYears,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

// Norfolk County (25021).
export const NORFOLK_COMMISSIONER = countyOffice(
  'norfolk-county-commissioner',
  'county-commission',
  '25021',
  4,
);
export const NORFOLK_TREASURER = countyOffice(
  'norfolk-county-treasurer',
  'county-treasurer',
  '25021',
  6,
);
export const NORFOLK_REGISTER = countyOffice(
  'norfolk-register-of-deeds',
  'county-row-other',
  '25021',
  6,
);

/** One office of each partisan county office type of the fragment, in Norfolk County. */
export const NORFOLK_OFFICES: readonly FixtureOffice[] = [
  NORFOLK_COMMISSIONER,
  NORFOLK_TREASURER,
  NORFOLK_REGISTER,
];

// Barnstable County (25001) and Dukes County (25007): their papers take 500 and 25 signatures.
export const BARNSTABLE_COMMISSIONER = countyOffice(
  'barnstable-regional-commissioner',
  'county-commission',
  '25001',
  4,
);
export const DUKES_COMMISSIONER = countyOffice(
  'dukes-county-commissioner',
  'county-commission',
  '25007',
  2,
);

/** A Barnstable County assembly delegate: elected without party (the charter, s. 8-3). */
export const BOURNE_DELEGATE: FixtureOffice = {
  ...countyOffice('barnstable-assembly-delegate-bourne', 'county-commission', '25001', 2),
  trackSet: 'ma_county_assembly',
  partisan: false,
};
