// The fixture offices of Alabama's statewide family: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];

const QUADRENNIAL = {
  jurisdictionKind: 'state',
  schedule: 'al_quadrennial',
  trackSet: 'al_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
} as const;

export const GOVERNOR: Office = { ...QUADRENNIAL, templateKey: 'governor', officeTypeId: 'governor' };
export const LIEUTENANT_GOVERNOR: Office = {
  ...QUADRENNIAL,
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
};
export const ATTORNEY_GENERAL: Office = {
  ...QUADRENNIAL,
  templateKey: 'attorney-general',
  officeTypeId: 'attorney-general',
};
export const SECRETARY_OF_STATE: Office = {
  ...QUADRENNIAL,
  templateKey: 'secretary-of-state',
  officeTypeId: 'secretary-of-state',
};
export const TREASURER: Office = {
  ...QUADRENNIAL,
  templateKey: 'state-treasurer',
  officeTypeId: 'state-treasurer',
};
export const AUDITOR: Office = {
  ...QUADRENNIAL,
  templateKey: 'state-auditor',
  officeTypeId: 'statewide-executive-other',
};
export const AGRICULTURE: Office = {
  ...QUADRENNIAL,
  templateKey: 'commissioner-of-agriculture-and-industries',
  officeTypeId: 'statewide-executive-other',
};
export const SENATOR: Office = {
  ...QUADRENNIAL,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
};
export const REPRESENTATIVE: Office = {
  ...QUADRENNIAL,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
};

const COMMISSION = {
  jurisdictionKind: 'state',
  officeTypeId: 'utility-commission',
  schedule: 'al_psc',
  trackSet: 'al_partisan',
  partisan: true,
  staggerGroup: null,
} as const;

export const PSC_PRESIDENT: Office = {
  ...COMMISSION,
  templateKey: 'public-service-commission-president',
  termYears: 4,
};
export const PSC_PLACE_1: Office = {
  ...COMMISSION,
  templateKey: 'public-service-commission-place-1',
  termYears: 4,
};
export const PSC_PLACE_2: Office = {
  ...COMMISSION,
  templateKey: 'public-service-commission-place-2',
  termYears: 4,
};

const BIENNIAL = {
  jurisdictionKind: 'state',
  schedule: 'al_biennial',
  trackSet: 'al_partisan',
  partisan: true,
} as const;

/** A U.S. Representative from Alabama: every even year. */
export const US_REPRESENTATIVE: Office = {
  ...BIENNIAL,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  staggerGroup: null,
  termYears: 2,
};
/** A U.S. Senator from Alabama; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  ...BIENNIAL,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  staggerGroup: 'A',
  termYears: 6,
};

/** The executive officers and the Legislature, up together every fourth year, by a short name. */
export const QUADRENNIAL_OFFICES: readonly (readonly [string, Office])[] = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['attorney-general', ATTORNEY_GENERAL],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['treasurer', TREASURER],
  ['auditor', AUDITOR],
  ['agriculture', AGRICULTURE],
  ['senate', SENATOR],
  ['house', REPRESENTATIVE],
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
    id: `al-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

type Contests = RulesFixture['contests'][number]['expect'];

/** An even year's contests in date order: each party's primary and runoff, then the general. */
export function cycle(primary: string, runoff: string, general: string): Contests {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: runoff, kind: 'primary_runoff', party: 'democratic' },
    { date: runoff, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** The Secretary of State's Administrative Calendars of the statewide elections. */
export const SOURCE_2022: RulesFixture['source'] = {
  title: 'Administrative Calendar, 2022 Statewide Election (revised 6/3/2022)',
  url: 'https://www.sos.alabama.gov/sites/default/files/Admin%20Calendar%20-2022%20-%2020220603.pdf',
  retrievedOn: '2026-12-10',
  sha256: '012331a62624d8525ee5f3ce3e6287063faaa48edff6e120de71abafae46ff36',
};
export const SOURCE_2024: RulesFixture['source'] = {
  title: 'Administrative Calendar, 2024 Statewide Election (revised 06/28/2023)',
  url: 'https://www.sos.alabama.gov/sites/default/files/election-2024/2024AdminCalendar.pdf',
  retrievedOn: '2026-12-10',
  sha256: '10cf706ccc57ca4abdcce618610d2f8be9533b738428d3e65764fe8d30e70dad',
};
export const SOURCE_2026: RulesFixture['source'] = {
  title: 'Administrative Calendar, 2026 Statewide Election (revised 12/29/2025)',
  url: 'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf',
  retrievedOn: '2026-12-10',
  sha256: 'd76a84de83afdeb3046273fa615f3c3ccef9ba0445c56cc921df0b3f22cff3fa',
};
