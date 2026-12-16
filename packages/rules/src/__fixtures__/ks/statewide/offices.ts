// The fixture offices of Kansas's statewide family: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Named = readonly (readonly [string, Office])[];

const PARTISAN = { jurisdictionKind: 'state', trackSet: 'ks_partisan', partisan: true } as const;
const QUADRENNIAL = { ...PARTISAN, schedule: 'ks_quadrennial', staggerGroup: 'A', termYears: 4 } as const;

export const GOVERNOR: Office = { ...QUADRENNIAL, templateKey: 'governor', officeTypeId: 'governor' };
export const LIEUTENANT_GOVERNOR: Office = {
  ...QUADRENNIAL,
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
};
export const SECRETARY_OF_STATE: Office = {
  ...QUADRENNIAL,
  templateKey: 'secretary-of-state',
  officeTypeId: 'secretary-of-state',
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
export const INSURANCE: Office = {
  ...QUADRENNIAL,
  templateKey: 'commissioner-of-insurance',
  officeTypeId: 'insurance-commissioner',
};

const LEGISLATURE = { ...PARTISAN, schedule: 'ks_legislature' } as const;

/** A senator: every senator is elected together, 2024 and every fourth year (group A). */
export const SENATOR: Office = {
  ...LEGISLATURE,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  staggerGroup: 'A',
  termYears: 4,
};
export const REPRESENTATIVE: Office = {
  ...LEGISLATURE,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  staggerGroup: 'A',
  termYears: 2,
};

const BIENNIAL = { ...PARTISAN, schedule: 'ks_biennial' } as const;

export const US_REPRESENTATIVE: Office = {
  ...BIENNIAL,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  staggerGroup: null,
  termYears: 2,
};
/** A U.S. Senator from Kansas; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  ...BIENNIAL,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  staggerGroup: 'A',
  termYears: 6,
};

/** The executive officers, up together every fourth year (2022, 2026), by a short name. */
export const EXECUTIVES: Named = [
  ['governor', GOVERNOR],
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['treasurer', TREASURER],
  ['insurance', INSURANCE],
];

/** The offices of 2020: the Senate, the House and Congress (a U.S. Senate seat of class 2). */
export const YEAR_2020: Named = [
  ['senate', SENATOR],
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];
/** The 2022 offices whose deadline stayed June 1: the executive officers and the U.S. Senate seat. */
export const YEAR_2022_JUNE_FIRST: Named = [...EXECUTIVES, ['us-senate', US_SENATOR]];
/** The 2022 offices reapportioned after May 10, whose deadline was June 10. */
export const YEAR_2022_JUNE_TENTH: Named = [
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
];
/** Every partisan office of 2022 (no Senate election). */
export const YEAR_2022: Named = [...YEAR_2022_JUNE_FIRST, ...YEAR_2022_JUNE_TENTH];
/** The offices of 2024: the Senate, the House and the U.S. House (no U.S. Senate seat). */
export const YEAR_2024: Named = [
  ['senate', SENATOR],
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
];
/** The offices of 2026: the executive officers, the House and Congress (no regular Senate election). */
export const YEAR_2026: Named = [
  ...EXECUTIVES,
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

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
    id: `ks-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

type Contests = RulesFixture['contests'][number]['expect'];

/** An even year's contests in date order: each primary party's primary, then the general. */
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
    id: `ks-${String(year)}-${name}-contests`,
    office,
    year,
    expect,
    quote,
  }));
}

const RETRIEVED = '2026-12-15';
const RELEASES = 'https://sos.ks.gov/media/press-releases';

/** The Secretary of State's release of 28 May 2020, the filing deadline reminder. */
export const SOURCE_2020_FILING: RulesFixture['source'] = {
  title: 'Kansas Secretary of State, press release of 28 May 2020: Schwab Issues Filing Deadline Reminder',
  url: `${RELEASES}/2020/05-28-20-schwab-issues-filing-deadline-reminder.html`,
  retrievedOn: RETRIEVED,
  sha256: '972f7370f9994e68c12aad9d74f0303c5832c94f78fdad2645d9229ad96dd4b0',
};
/** The Secretary of State's guide "How to Become a Candidate", 2022 edition. */
export const SOURCE_2022_GUIDE: RulesFixture['source'] = {
  title: 'Kansas Secretary of State, How to Become a Candidate (2022)',
  url: 'https://sos.ks.gov/Pubs/Elections/Become-Candidate.pdf',
  retrievedOn: RETRIEVED,
  sha256: '79b9e3ec41dec22811701b599fd73ce9a5c3ef7f5e263b5acdd8a4c7a160804a',
};
/** The Secretary of State's release of 7 June 2022 on the redistricted offices' deadline. */
export const SOURCE_2022_REDISTRICTED: RulesFixture['source'] = {
  title: 'Kansas Secretary of State, press release of 7 June 2022: Schwab Issues Filing Deadline Reminder',
  url: `${RELEASES}/2022/06-07-22-schwab-issues-filing-deadline-reminder.html`,
  retrievedOn: RETRIEVED,
  sha256: 'f657e4c36ee65c4124911322a3adac48b1243a571960d0e54a22debdbb185bd0',
};
/** The Secretary of State's release of 30 May 2024, the filing deadline reminder. */
export const SOURCE_2024_FILING: RulesFixture['source'] = {
  title: 'Kansas Secretary of State, press release of 30 May 2024: Schwab Issues Filing Deadline Reminder',
  url: `${RELEASES}/2024/05-30-24-schwab-issues-filing-deadline-reminder.html`,
  retrievedOn: RETRIEVED,
  sha256: '631ec7d1cad41ec9f842aa64ee98c81dd406e4deae83b0e623d81607e1948ebf',
};
/** The Secretary of State's release of 29 August 2024 on the primary's certification. */
export const SOURCE_2024_CANVASS: RulesFixture['source'] = {
  title:
    'Kansas Secretary of State, press release of 29 August 2024: State Board of Canvassers Certify Kansas Primary Election Results',
  url: `${RELEASES}/2024/08-29-24-state-board-of-canvassers-certify-kansas-primary-election-results.html`,
  retrievedOn: RETRIEVED,
  sha256: '136e52b1e941018af5411184eb6dd1b43f714790386461c26007809f0e5468f2',
};
/** The Secretary of State's release of 30 August 2024 on an independent petition filed by the deadline. */
export const SOURCE_2024_INDEPENDENT: RulesFixture['source'] = {
  title:
    'Kansas Secretary of State, press release of 30 August 2024: Secretary of State Scott Schwab Confirms Robert F. Kennedy Jr. Petition Has Been Approved',
  url: `${RELEASES}/2024/08-30-24-secretary-of-state-scott-schwab-confirms-robert-f-kennedy-jr-petition-has-been-approved.html`,
  retrievedOn: RETRIEVED,
  sha256: '06b2536fcf0b9989d301a3bdd6768173f95653e07035371019cac57c0a5dc8f1',
};
/** The Secretary of State's Candidate Information page, with the 2026 filing deadlines. */
export const SOURCE_2026_CANDIDATES: RulesFixture['source'] = {
  title: 'Kansas Secretary of State, Elections, Candidate Information (2026)',
  url: 'https://sos.ks.gov/elections/candidate-information.html',
  retrievedOn: RETRIEVED,
  sha256: '19938cd6a2f044ae1aa0f8baa2e97e18b4ebcbb9b5b4b50ee53a5e857f04ea35',
};
/** The Secretary of State's release of 1 September 2026 on the primary's certification. */
export const SOURCE_2026_CANVASS: RulesFixture['source'] = {
  title:
    'Kansas Secretary of State, press release of 1 September 2026: State Board of Canvassers Certify 2026 Primary Election Results',
  url: `${RELEASES}/2026/09-01-26-state-board-of-canvassers-certify-2026-primary-election-results.html`,
  retrievedOn: RETRIEVED,
  sha256: 'f29781dbde3f783fae560f5ea5d26a1486e0844cd391dc6d3e2036f3f846dcd9',
};
