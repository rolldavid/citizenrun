// The fixture offices of Georgia's statewide family: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];

const EXECUTIVE = {
  jurisdictionKind: 'state',
  schedule: 'ga_gubernatorial',
  trackSet: 'ga_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
} as const;

/** The Governor and the executive officers elected with the Governor every fourth year. */
export const GOVERNOR: Office = { ...EXECUTIVE, templateKey: 'governor', officeTypeId: 'governor' };
export const LIEUTENANT_GOVERNOR: Office = {
  ...EXECUTIVE,
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
};
export const SECRETARY_OF_STATE: Office = {
  ...EXECUTIVE,
  templateKey: 'secretary-of-state',
  officeTypeId: 'secretary-of-state',
};
export const ATTORNEY_GENERAL: Office = {
  ...EXECUTIVE,
  templateKey: 'attorney-general',
  officeTypeId: 'attorney-general',
};
export const AGRICULTURE: Office = {
  ...EXECUTIVE,
  templateKey: 'commissioner-of-agriculture',
  officeTypeId: 'statewide-executive-other',
};
export const INSURANCE: Office = {
  ...EXECUTIVE,
  templateKey: 'commissioner-of-insurance',
  officeTypeId: 'insurance-commissioner',
};
export const LABOR: Office = {
  ...EXECUTIVE,
  templateKey: 'commissioner-of-labor',
  officeTypeId: 'labor-commissioner',
};

const COMMISSION = {
  jurisdictionKind: 'state',
  officeTypeId: 'utility-commission',
  schedule: 'ga_psc',
  trackSet: 'ga_partisan',
  partisan: true,
  staggerGroup: null,
  termYears: 6,
} as const;

/** The Public Service Commission seats elected in 2026 (§ 46-2-1.1(b)(3), (5)). */
export const PSC_3: Office = { ...COMMISSION, templateKey: 'public-service-commission-district-3' };
export const PSC_5: Office = { ...COMMISSION, templateKey: 'public-service-commission-district-5' };

const BIENNIAL = {
  jurisdictionKind: 'state',
  schedule: 'ga_biennial',
  trackSet: 'ga_partisan',
  partisan: true,
} as const;

export const SENATOR: Office = {
  ...BIENNIAL,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  staggerGroup: 'A',
  termYears: 2,
};
export const REPRESENTATIVE: Office = {
  ...BIENNIAL,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  staggerGroup: 'A',
  termYears: 2,
};
/** A U.S. Representative from Georgia: every even year. */
export const US_REPRESENTATIVE: Office = {
  ...BIENNIAL,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  staggerGroup: null,
  termYears: 2,
};
/** A U.S. Senator from Georgia; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  ...BIENNIAL,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  staggerGroup: 'A',
  termYears: 6,
};

/** The executive offices up at a gubernatorial election, by a short name for case ids. */
export const EXECUTIVE_OFFICES: readonly (readonly [string, Office])[] = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['agriculture', AGRICULTURE],
  ['insurance', INSURANCE],
  ['labor', LABOR],
];

/** The offices up at every even-year election. */
export const BIENNIAL_OFFICES: readonly (readonly [string, Office])[] = [
  ['senate', SENATOR],
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
];

/** One paper of each office for one contest, as one calendar publishes it. */
export function cases(
  year: number,
  contest: Case['contest'],
  offices: readonly (readonly [string, Office])[],
  suffix: string,
  expect: Case['expect'][number],
  quote: string,
): Case[] {
  return offices.map(([name, office]) => ({
    id: `ga-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

type Contests = RulesFixture['contests'][number]['expect'];

/** An even year's contests in date order: each party's primary and runoff, the general and its runoff. */
export function cycle(
  primary: string,
  primaryRunoff: string,
  general: string,
  generalRunoff: string,
): Contests {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: primaryRunoff, kind: 'primary_runoff', party: 'democratic' },
    { date: primaryRunoff, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
    { date: generalRunoff, kind: 'general_runoff', party: null },
  ];
}
