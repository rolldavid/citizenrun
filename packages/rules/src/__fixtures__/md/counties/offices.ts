// The county offices on md_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads: Montgomery County (24031) for the offices every county elects,
// Calvert County (24009) for an elected treasurer and Cecil County (24015) for its presidential cycle.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  schedule = 'md_county_gubernatorial',
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule,
    trackSet: 'md_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const COUNCIL = countyOffice('montgomery-council', 'county-commission', '24031');
export const EXECUTIVE = countyOffice('montgomery-county-executive', 'county-executive', '24031');
export const SHERIFF = countyOffice('county-sheriff', 'sheriff', '24031');
export const STATES_ATTORNEY = countyOffice('county-states-attorney', 'district-attorney', '24031');
export const CLERK = countyOffice('county-clerk-of-circuit-court', 'county-row-other', '24031');
export const TREASURER = countyOffice('calvert-county-treasurer', 'county-treasurer', '24009');
export const CECIL_EXECUTIVE = countyOffice(
  'cecil-county-executive',
  'county-executive',
  '24015',
  'md_county_cecil_presidential',
);

/** One office of each office type of the fragment on the gubernatorial cycle. */
export const GUBERNATORIAL_OFFICES: readonly FixtureOffice[] = [
  COUNCIL,
  EXECUTIVE,
  SHERIFF,
  STATES_ATTORNEY,
  CLERK,
  TREASURER,
];

/** The Democratic and Republican primaries of the day and the general election. */
export function electedYear(primary: string, general: string) {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ] as const;
}
