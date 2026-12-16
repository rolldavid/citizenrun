// The fixture offices of North Dakota's statewide family and the helpers that write one case per
// office: only the keys the part reads. The legislative offices carry their district's group of
// the fragment's `district_groups` (A odd districts, B even districts, C subdistricts 4A and 4B)
// and the district's 2020 population from the TIGER layer, which no case of this folder reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Contests = RulesFixture['contests'][number]['expect'];
export type Named = readonly (readonly [string, Office])[];

const PARTISAN = {
  jurisdictionKind: 'state',
  trackSet: 'nd_partisan',
  partisan: true,
  population: null,
} as const;
const PRESIDENTIAL = {
  ...PARTISAN,
  schedule: 'nd_executive_presidential',
  staggerGroup: 'A',
  termYears: 4,
} as const;
const MIDTERM = {
  ...PARTISAN,
  schedule: 'nd_executive_midterm',
  staggerGroup: 'A',
  termYears: 4,
} as const;

function named(name: string, office: Office): readonly [string, Office] {
  return [name, office];
}

function legislator(
  name: string,
  officeTypeId: 'state-senate' | 'state-house',
  staggerGroup: 'A' | 'B' | 'C',
  population: number,
): readonly [string, Office] {
  return named(name, {
    ...PARTISAN,
    templateKey: officeTypeId,
    officeTypeId,
    schedule: officeTypeId === 'state-senate' ? 'nd_senate' : 'nd_house',
    staggerGroup,
    termYears: 4,
    population,
  });
}

export const OFFICE = {
  GOVERNOR: named('governor', {
    ...PRESIDENTIAL,
    templateKey: 'governor',
    officeTypeId: 'governor',
  }),
  LIEUTENANT_GOVERNOR: named('lieutenant-governor', {
    ...PRESIDENTIAL,
    templateKey: 'lieutenant-governor',
    officeTypeId: 'statewide-executive-other',
  }),
  STATE_AUDITOR: named('state-auditor', {
    ...PRESIDENTIAL,
    templateKey: 'state-auditor',
    officeTypeId: 'statewide-executive-other',
  }),
  STATE_TREASURER: named('state-treasurer', {
    ...PRESIDENTIAL,
    templateKey: 'state-treasurer',
    officeTypeId: 'state-treasurer',
  }),
  INSURANCE_COMMISSIONER: named('insurance-commissioner', {
    ...PRESIDENTIAL,
    templateKey: 'insurance-commissioner',
    officeTypeId: 'insurance-commissioner',
  }),
  SECRETARY_OF_STATE: named('secretary-of-state', {
    ...MIDTERM,
    templateKey: 'secretary-of-state',
    officeTypeId: 'secretary-of-state',
  }),
  ATTORNEY_GENERAL: named('attorney-general', {
    ...MIDTERM,
    templateKey: 'attorney-general',
    officeTypeId: 'attorney-general',
  }),
  TAX_COMMISSIONER: named('tax-commissioner', {
    ...MIDTERM,
    templateKey: 'tax-commissioner',
    officeTypeId: 'statewide-executive-other',
  }),
  AGRICULTURE_COMMISSIONER: named('agriculture-commissioner', {
    ...MIDTERM,
    templateKey: 'agriculture-commissioner',
    officeTypeId: 'statewide-executive-other',
  }),
  PSC: named('public-service-commission', {
    ...PARTISAN,
    templateKey: 'public-service-commission',
    officeTypeId: 'utility-commission',
    schedule: 'nd_psc',
    staggerGroup: null,
    termYears: 6,
  }),
  US_REPRESENTATIVE: named('us-house', {
    ...PARTISAN,
    templateKey: 'us-house',
    officeTypeId: 'us-house',
    schedule: 'nd_biennial',
    staggerGroup: null,
    termYears: 2,
  }),
  US_SENATOR: named('us-senate', {
    ...PARTISAN,
    templateKey: 'us-senate',
    officeTypeId: 'us-senate',
    schedule: 'nd_biennial',
    staggerGroup: 'A',
    termYears: 6,
  }),
  /** Senate District 1, an odd district. */
  SENATOR_ODD: legislator('senate-1', 'state-senate', 'A', 15_976),
  /** Senate District 2, an even district. */
  SENATOR_EVEN: legislator('senate-2', 'state-senate', 'B', 16_467),
  /** House District 1, an odd district of two members. */
  REPRESENTATIVE_ODD: legislator('house-1', 'state-house', 'A', 15_976),
  /** House District 2, an even district of two members. */
  REPRESENTATIVE_EVEN: legislator('house-2', 'state-house', 'B', 16_467),
  /** House subdistrict 4A, of one member, elected with the even districts. */
  REPRESENTATIVE_4A: legislator('house-4a', 'state-house', 'C', 8_350),
} as const;

/** One paper of each office for one contest, as one publication gives it. */
export function cases(
  year: number,
  contest: Case['contest'],
  offices: Named,
  suffix: string,
  expect: Case['expect'][number],
  quote: string,
): Case[] {
  return offices.map(([name, office]) => ({
    id: `nd-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

/** An even year's contests in date order: each party's June primary, then the general. */
export function cycle(primary: string, general: string): Contests {
  return [
    { date: primary, kind: 'primary', party: 'democratic_nonpartisan_league' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** One contest list per office of a year, all from one publication. */
export function contestsOf(
  year: number,
  offices: Named,
  expect: Contests,
  quote: string,
): RulesFixture['contests'][number][] {
  return offices.map(([name, office]) => ({
    id: `nd-${String(year)}-${name}-contests`,
    office,
    year,
    expect,
    quote,
  }));
}
