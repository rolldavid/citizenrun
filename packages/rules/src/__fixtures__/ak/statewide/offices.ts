// The fixture offices of Alaska's statewide family: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Named = readonly (readonly [string, Office])[];

const TOP_FOUR = { jurisdictionKind: 'state', trackSet: 'ak_top_four', partisan: true } as const;
const GUBERNATORIAL = {
  ...TOP_FOUR,
  schedule: 'ak_gubernatorial',
  staggerGroup: 'A',
  termYears: 4,
} as const;

export const GOVERNOR: Office = { ...GUBERNATORIAL, templateKey: 'governor', officeTypeId: 'governor' };
export const LIEUTENANT_GOVERNOR: Office = {
  ...GUBERNATORIAL,
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
};

const LEGISLATURE = { ...TOP_FOUR, schedule: 'ak_legislature' } as const;

/** A senator of group A: districts B, D, F, H, J, L, N, P, R and T, elected in 2024 and every fourth year. */
export const SENATOR_GROUP_A: Office = {
  ...LEGISLATURE,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  staggerGroup: 'A',
  termYears: 4,
};
/** A senator of group B: districts A, C, E, G, I, K, M, O, Q and S, the other half. */
export const SENATOR_GROUP_B: Office = { ...SENATOR_GROUP_A, staggerGroup: 'B' };
export const REPRESENTATIVE: Office = {
  ...LEGISLATURE,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  staggerGroup: 'A',
  termYears: 2,
};

const FEDERAL = { ...TOP_FOUR, schedule: 'ak_federal' } as const;

export const US_REPRESENTATIVE: Office = {
  ...FEDERAL,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  staggerGroup: null,
  termYears: 2,
};
/** A U.S. Senator from Alaska; its class gives its years (stage 2). */
export const US_SENATOR: Office = {
  ...FEDERAL,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  staggerGroup: 'A',
  termYears: 6,
};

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
    id: `ak-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

type Contests = RulesFixture['contests'][number]['expect'];

/** An even year's contests in date order: the top-four primary, with no party, then the general. */
export function cycle(primary: string, general: string): Contests {
  return [
    { date: primary, kind: 'primary', party: null },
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
    id: `ak-${String(year)}-${name}-contests`,
    office,
    year,
    expect,
    quote,
  }));
}

const RETRIEVED = '2026-12-15';
const FORMS = 'https://www.elections.alaska.gov/doc/forms';

/** The Division of Elections' 2022 candidate packet for State Senator or Representative. */
export const SOURCE_2022_LEGISLATURE: RulesFixture['source'] = {
  title:
    'Alaska Division of Elections, Filing for Office: State Senator or Representative, Candidate Packet, 2022 (B05P-S, Rev. 12/02/2021)',
  url: `${FORMS}/Updated/B05PS.pdf`,
  retrievedOn: RETRIEVED,
  sha256: '9c58eec8ee1444242e8f2f156ba4afa9f679ff8134715cc63eb1d53706727575',
};
/** The Division of Elections' list of the offices up for election in 2024. */
export const SOURCE_2024_OFFICES: RulesFixture['source'] = {
  title: 'Alaska Division of Elections, Offices Up for Election in 2024 (H03, Rev. 12/21/2022)',
  url: `${FORMS}/H03.pdf`,
  retrievedOn: RETRIEVED,
  sha256: '2dc5d1a9b98759239ab5440d05ab42931dd3e2269d9a3af24276ec79b3b25a33',
};
/** The Division of Elections' notice of 30 May 2024 on the Saturday filing deadline. */
export const SOURCE_2024_NOTICE: RulesFixture['source'] = {
  title: 'Alaska Division of Elections, Notice of Candidacy Filing Deadline (30 May 2024)',
  url: 'https://www.elections.alaska.gov/notice-of-candidacy-filing-deadline/',
  retrievedOn: RETRIEVED,
  sha256: '784f268987ed23cacb2edefcbe6c5a2f9602ad147c9eba57caa301c64ad53615',
};
/** The Division of Elections' 2026 candidate packet for State Senator or Representative. */
export const SOURCE_2026_LEGISLATURE: RulesFixture['source'] = {
  title:
    'Alaska Division of Elections, Filing for Office: State Senator or Representative, Candidate Packet, 2026 (B05P-S, Rev. 05/07/2025)',
  url: `${FORMS}/Updated/B05P-S.pdf`,
  retrievedOn: RETRIEVED,
  sha256: '3449a704b83a405a1cc99d920755deeeed7f15f6fa515a32aa3da542afb6dcf6',
};
/** The Division of Elections' 2026 candidate packet for Governor and Lieutenant Governor. */
export const SOURCE_2026_GOVERNOR: RulesFixture['source'] = {
  title:
    'Alaska Division of Elections, Filing for Office: Governor and Lieutenant Governor, Candidate Packet, 2026 (B05P-G, Rev. 05/07/2025)',
  url: `${FORMS}/Updated/B05P-G.pdf`,
  retrievedOn: RETRIEVED,
  sha256: 'd9a74be26e719994348be7de504abe51f65a227b52803ce0c713aaeaed2b6f8f',
};
/** The Division of Elections' 2026 candidate packet for U.S. Senator or Representative. */
export const SOURCE_2026_CONGRESS: RulesFixture['source'] = {
  title:
    'Alaska Division of Elections, Filing for Office: U.S. Senator or Representative, Candidate Packet, 2026 (B05P-F, Rev. 05/07/2025)',
  url: `${FORMS}/Updated/B05P-F.pdf`,
  retrievedOn: RETRIEVED,
  sha256: 'cb7aa51c8f5f3fbbc62edeb7acfc1e6bf61bb605b45ac4b29f67544f9f480353',
};
