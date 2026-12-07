// The county offices on wv_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads, in Monongalia County (54061).
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(templateKey: string, officeTypeId: string, termYears: number): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'wv_county_partisan',
    trackSet: 'wv_county_partisan',
    termYears,
    staggerGroup: 'A',
    countyGeoid: '54061',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const COMMISSION = countyOffice('county-commission', 'county-commission', 6);
export const SHERIFF = countyOffice('sheriff', 'sheriff', 4);
export const SURVEYOR = countyOffice('surveyor', 'county-row-other', 4);

/** One office of each office type of the fragment, the surveyor's fee rule among them. */
export const COUNTY_OFFICES: readonly FixtureOffice[] = [
  COMMISSION,
  countyOffice('county-clerk', 'county-clerk', 6),
  countyOffice('circuit-clerk', 'county-row-other', 6),
  SHERIFF,
  countyOffice('prosecuting-attorney', 'district-attorney', 4),
  countyOffice('assessor', 'county-assessor', 4),
  SURVEYOR,
];

/** The Democratic and Republican primaries of the day and the general election. */
export function electedYear(primary: string, general: string) {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ] as const;
}
