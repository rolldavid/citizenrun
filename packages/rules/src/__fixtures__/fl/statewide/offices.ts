// The fixture offices of Florida's statewide family and the helpers that write one case per office:
// only the keys the part reads. The Senate offices carry their district's group of the fragment's
// `district_groups` (A the odd districts, B the even districts).
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Contests = RulesFixture['contests'][number]['expect'];
export type Named = readonly (readonly [string, Office])[];

const PARTISAN = {
  jurisdictionKind: 'state',
  partisan: true,
  population: null,
} as const;
const CABINET = {
  ...PARTISAN,
  schedule: 'fl_cabinet',
  trackSet: 'fl_state',
  staggerGroup: 'A',
  termYears: 4,
} as const;
const FEDERAL = { ...PARTISAN, schedule: 'fl_biennial', trackSet: 'fl_federal' } as const;

function named(name: string, office: Office): readonly [string, Office] {
  return [name, office];
}

export const OFFICE = {
  GOVERNOR: named('governor', { ...CABINET, templateKey: 'governor', officeTypeId: 'governor' }),
  LIEUTENANT_GOVERNOR: named('lieutenant-governor', {
    ...CABINET,
    templateKey: 'lieutenant-governor',
    officeTypeId: 'statewide-executive-other',
  }),
  ATTORNEY_GENERAL: named('attorney-general', {
    ...CABINET,
    templateKey: 'attorney-general',
    officeTypeId: 'attorney-general',
  }),
  CHIEF_FINANCIAL_OFFICER: named('chief-financial-officer', {
    ...CABINET,
    templateKey: 'chief-financial-officer',
    officeTypeId: 'state-treasurer',
  }),
  COMMISSIONER_OF_AGRICULTURE: named('commissioner-of-agriculture', {
    ...CABINET,
    templateKey: 'commissioner-of-agriculture',
    officeTypeId: 'statewide-executive-other',
  }),
  /** Senate District 1, an odd district: elected in years that are multiples of four. */
  SENATOR_ODD: named('senate-1', {
    ...PARTISAN,
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    schedule: 'fl_senate',
    trackSet: 'fl_state',
    staggerGroup: 'A',
    termYears: 4,
  }),
  /** Senate District 2, an even district: elected in the other even years. */
  SENATOR_EVEN: named('senate-2', {
    ...PARTISAN,
    templateKey: 'state-senate',
    officeTypeId: 'state-senate',
    schedule: 'fl_senate',
    trackSet: 'fl_state',
    staggerGroup: 'B',
    termYears: 4,
  }),
  /** House District 1: every even year. */
  REPRESENTATIVE: named('house-1', {
    ...PARTISAN,
    templateKey: 'state-house',
    officeTypeId: 'state-house',
    schedule: 'fl_house',
    trackSet: 'fl_state',
    staggerGroup: 'A',
    termYears: 2,
  }),
  US_REPRESENTATIVE: named('us-house', {
    ...FEDERAL,
    templateKey: 'us-house',
    officeTypeId: 'us-house',
    staggerGroup: null,
    termYears: 2,
  }),
  US_SENATOR: named('us-senate', {
    ...FEDERAL,
    templateKey: 'us-senate',
    officeTypeId: 'us-senate',
    staggerGroup: 'A',
    termYears: 6,
  }),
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
    id: `fl-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

/** An even year's contests in date order: each major party's primary, then the general. */
export function cycle(primary: string, general: string): Contests {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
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
    id: `fl-${String(year)}-${name}-contests`,
    office,
    year,
    expect,
    quote,
  }));
}
