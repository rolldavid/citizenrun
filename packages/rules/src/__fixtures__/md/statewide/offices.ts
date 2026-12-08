// The fixture offices of Maryland's statewide family: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];

const STATE_OFFICER = {
  jurisdictionKind: 'state',
  schedule: 'md_gubernatorial',
  trackSet: 'md_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
} as const;

/** The Governor: elected with the Lieutenant Governor in 1926 and every fourth year. */
export const GOVERNOR: Office = { ...STATE_OFFICER, templateKey: 'governor', officeTypeId: 'governor' };
export const LIEUTENANT_GOVERNOR: Office = {
  ...STATE_OFFICER,
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
};
export const COMPTROLLER: Office = {
  ...STATE_OFFICER,
  templateKey: 'comptroller',
  officeTypeId: 'state-treasurer',
};
export const ATTORNEY_GENERAL: Office = {
  ...STATE_OFFICER,
  templateKey: 'attorney-general',
  officeTypeId: 'attorney-general',
};
export const SENATOR: Office = {
  ...STATE_OFFICER,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
};
export const DELEGATE: Office = {
  ...STATE_OFFICER,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
};

/** A U.S. Representative from Maryland: every even year. */
export const US_REPRESENTATIVE: Office = {
  jurisdictionKind: 'state',
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  schedule: 'md_federal',
  trackSet: 'md_partisan',
  partisan: true,
  staggerGroup: null,
  termYears: 2,
};

/** A U.S. Senator from Maryland; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  jurisdictionKind: 'state',
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  schedule: 'md_federal',
  trackSet: 'md_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 6,
};

/** The offices up at a gubernatorial election, by a short name for case ids. */
export const STATE_OFFICES: readonly (readonly [string, Office])[] = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['comptroller', COMPTROLLER],
  ['attorney-general', ATTORNEY_GENERAL],
  ['senate', SENATOR],
  ['house', DELEGATE],
  ['us-house', US_REPRESENTATIVE],
];

/** A party's certificate of candidacy for each office, as one calendar publishes it. */
export function primaryCases(
  year: number,
  contestDate: string,
  offices: readonly (readonly [string, Office])[],
  expect: Case['expect'][number],
  quote: string,
): Case[] {
  return offices.map(([name, office]) => ({
    id: `md-${String(year)}-${name}-primary`,
    office,
    contest: { date: contestDate, kind: 'primary', party: 'democratic' },
    expect: [expect],
    quote,
  }));
}

/** One general-election paper for each office, as one calendar publishes it. */
export function generalCases(
  year: number,
  contestDate: string,
  offices: readonly (readonly [string, Office])[],
  suffix: string,
  expect: Case['expect'][number],
  quote: string,
): Case[] {
  return offices.map(([name, office]) => ({
    id: `md-${String(year)}-${name}-${suffix}`,
    office,
    contest: { date: contestDate, kind: 'general', party: null },
    expect: [expect],
    quote,
  }));
}
