// The fixture offices of Oklahoma's statewide family: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];

const PARTISAN = { jurisdictionKind: 'state', trackSet: 'ok_partisan', partisan: true } as const;
const QUADRENNIAL = { ...PARTISAN, schedule: 'ok_quadrennial', staggerGroup: 'A', termYears: 4 } as const;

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
export const TREASURER: Office = {
  ...QUADRENNIAL,
  templateKey: 'state-treasurer',
  officeTypeId: 'state-treasurer',
};
export const AUDITOR: Office = {
  ...QUADRENNIAL,
  templateKey: 'state-auditor-and-inspector',
  officeTypeId: 'statewide-executive-other',
};
export const LABOR: Office = {
  ...QUADRENNIAL,
  templateKey: 'commissioner-of-labor',
  officeTypeId: 'labor-commissioner',
};
export const INSURANCE: Office = {
  ...QUADRENNIAL,
  templateKey: 'insurance-commissioner',
  officeTypeId: 'insurance-commissioner',
};

/** The Corporation Commission: one office, one seat of three up at each even year's election. */
export const CORPORATION_COMMISSION: Office = {
  ...PARTISAN,
  templateKey: 'corporation-commission',
  officeTypeId: 'utility-commission',
  schedule: 'ok_corporation_commission',
  staggerGroup: null,
  termYears: 6,
};

const LEGISLATURE = { ...PARTISAN, schedule: 'ok_legislature' } as const;

/** A senator of an even-numbered district (group A: 2022, 2026). */
export const SENATOR_EVEN: Office = {
  ...LEGISLATURE,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  staggerGroup: 'A',
  termYears: 4,
};
/** A senator of an odd-numbered district (group B: 2024, 2028). */
export const SENATOR_ODD: Office = { ...SENATOR_EVEN, staggerGroup: 'B' };
export const REPRESENTATIVE: Office = {
  ...LEGISLATURE,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  staggerGroup: 'A',
  termYears: 2,
};

const BIENNIAL = { ...PARTISAN, schedule: 'ok_biennial' } as const;

export const US_REPRESENTATIVE: Office = {
  ...BIENNIAL,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  staggerGroup: null,
  termYears: 2,
};
/** A U.S. Senator from Oklahoma; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  ...BIENNIAL,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  staggerGroup: 'A',
  termYears: 6,
};

/** The executive officers, up together every fourth year, by a short name. */
export const EXECUTIVES: readonly (readonly [string, Office])[] = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['attorney-general', ATTORNEY_GENERAL],
  ['treasurer', TREASURER],
  ['auditor', AUDITOR],
  ['labor', LABOR],
  ['insurance', INSURANCE],
];

/** The offices of a gubernatorial year (2022, 2026): the senators of the even-numbered districts. */
export const GUBERNATORIAL_YEAR: readonly (readonly [string, Office])[] = [
  ...EXECUTIVES,
  ['corporation-commission', CORPORATION_COMMISSION],
  ['senate', SENATOR_EVEN],
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

/** The offices of 2024: the senators of the odd-numbered districts. */
export const PRESIDENTIAL_YEAR: readonly (readonly [string, Office])[] = [
  ['corporation-commission', CORPORATION_COMMISSION],
  ['senate', SENATOR_ODD],
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

/** One paper of each office for one contest, as one publication gives it. */
export function cases(
  year: number,
  contest: Case['contest'],
  offices: readonly (readonly [string, Office])[],
  suffix: string,
  expect: Case['expect'][number],
  quote: string,
): Case[] {
  return offices.map(([name, office]) => ({
    id: `ok-${String(year)}-${name}-${suffix}`,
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
    { date: primary, kind: 'primary', party: 'libertarian' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: runoff, kind: 'primary_runoff', party: 'democratic' },
    { date: runoff, kind: 'primary_runoff', party: 'libertarian' },
    { date: runoff, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** One contest list per office of a year, all from one publication. */
export function contestsOf(
  year: number,
  offices: readonly (readonly [string, Office])[],
  expect: Contests,
  quote: string,
): RulesFixture['contests'][number][] {
  return offices.map(([name, office]) => ({
    id: `ok-${String(year)}-${name}-contests`,
    office,
    year,
    expect,
    quote,
  }));
}

/** The State Election Board's 2022 filing packet for state, legislative, judicial and district attorney candidates. */
export const SOURCE_2022: RulesFixture['source'] = {
  title:
    '2022 State of Oklahoma State, Legislative, Judicial, and District Attorney Candidate Filing Packet (Governor, Lieutenant Governor, Attorney General, State Treasurer, Superintendent of Public Instruction)',
  url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2022-candidate-filing-archives/2022-candidate-filing-packets/state-multi-2022.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'ae86435cdf8096a84fb206febdaa2f4f2cbee52610e7a2b288a5b4c04cd90b0a',
};
/** The State Election Board's 2024 Candidate Filing Archives page. */
export const SOURCE_2024: RulesFixture['source'] = {
  title: 'State Election Board, 2024 Candidate Filing Archives',
  url: 'https://oklahoma.gov/elections/candidates/candidate-filing-archives/2024-candidate-filing-archives.html',
  retrievedOn: '2026-12-14',
  sha256: 'bc53c945c7f02064d9c502b2f3303de1b42389e50e267596404b55789e8e1fae',
};
/** The State Election Board's 2024 candidate list book. */
export const SOURCE_2024_LIST_BOOK: RulesFixture['source'] = {
  title: 'State Election Board, Candidates for Elective Office 2024',
  url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2024-candidate-filing-archives/2024listbook.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'eba491b81467f80f4c435791a493b63556425faafa8e3734d5317aa64a06d3af',
};
/** The State Election Board's 2026 Candidate Filing Archives page. */
export const SOURCE_2026: RulesFixture['source'] = {
  title: 'State Election Board, 2026 Candidate Filing Archives',
  url: 'https://oklahoma.gov/elections/candidates/candidate-filing-archives/2026-candidate-filing-archives1.html',
  retrievedOn: '2026-12-14',
  sha256: '83deb59277a01283d2e99e2ac519605dbcd8b24defe7cf2b47b5ccc9501b3d0f',
};
/** The State Election Board's 2026 candidate list book. */
export const SOURCE_2026_LIST_BOOK: RulesFixture['source'] = {
  title: 'State Election Board, Candidates for Elective Office 2026',
  url: 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/2026-candidate-filing-archives/2026-candidate-list-book.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'c5e56857e341527dba9535d13be7c109ccadebe575f5f71f2000d3467c8ff5fe',
};
