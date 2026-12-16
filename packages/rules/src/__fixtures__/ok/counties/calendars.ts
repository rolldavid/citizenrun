// The State Election Board's candidate filing packets which the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the builders of a
// partisan office's contests and filing cases in an election year.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import type { FixtureOffice } from './offices.ts';

export type FixtureSource = RulesFixture['source'];
type FixtureCase = RulesFixture['cases'][number];

const PACKETS = 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives';

export const PACKET_2022_COUNTY: FixtureSource = {
  title:
    'Oklahoma State Election Board, 2022 County Candidate Filing Packet (County Assessor, County Treasurer, Court Clerk, County Clerk)',
  url: `${PACKETS}/2022-candidate-filing-archives/2022-candidate-filing-packets/county-multi-2022.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '8cd450b11704c6ea68b4891ee3488af06b0552b4dfc25eaec3c2d1a3d49c30f2',
};

export const PACKET_2022_COMMISSIONER: FixtureSource = {
  title: 'Oklahoma State Election Board, 2022 County Candidate Filing Packet (County Commissioner)',
  url: `${PACKETS}/2022-candidate-filing-archives/2022-candidate-filing-packets/county-commissioner-2022.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '6e641c29f7f4ce6d6d73edd962aeb0b5118dbeb40df71bc64a0ce8f818347bc6',
};

export const PACKET_2022_DISTRICT_ATTORNEY: FixtureSource = {
  title:
    'Oklahoma State Election Board, 2022 State, Legislative, Judicial, and District Attorney Candidate Filing Packet (District Attorney)',
  url: `${PACKETS}/2022-candidate-filing-archives/2022-candidate-filing-packets/2022-filing-packets/district-attorney-2022.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '5732dec107f5ffbb3ff61b5758bfafbc2b29eb88ce5b5f82744720f5da24154c',
};

export const PACKET_2024_CLERKS: FixtureSource = {
  title: 'Oklahoma State Election Board, 2024 Court Clerk and County Clerk Filing Packet',
  url: `${PACKETS}/2024-candidate-filing-archives/2024-candidate-filing-packets/2024-county-court-clerk-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '78c44f4014d105a32bdcc43098919ffc3a53e3fc84988e3658f556f366cb3484',
};

export const PACKET_2024_COMMISSIONER: FixtureSource = {
  title: 'Oklahoma State Election Board, 2024 County Commissioner Candidate Filing Packet',
  url: `${PACKETS}/2024-candidate-filing-archives/2024-candidate-filing-packets/2024-county-commissioner-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '90ef8bf96384b934b6c71f461089e6dd331c5be48956e7f25bf4dfbd9e182b08',
};

export const PACKET_2024_SHERIFF: FixtureSource = {
  title: 'Oklahoma State Election Board, 2024 County Sheriff Candidate Filing Packet',
  url: `${PACKETS}/2024-candidate-filing-archives/2024-candidate-filing-packets/2024-county-sheriff-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '199d26206f34cb6655ce6100292b7e793d941556be51567a46f47a56fd69d1c7',
};

export const PACKET_2026_COUNTY: FixtureSource = {
  title:
    'Oklahoma State Election Board, 2026 County Officer Candidate Filing Packet (County Assessor, County Treasurer, Court Clerk, County Clerk)',
  url: `${PACKETS}/candidate-filing-packets/2026-candidate-filing-packets/2026-county-officers-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: 'd83bca974514a5c80ffb46da59858cc818c9064e38cb818bf855646b2eea7313',
};

export const PACKET_2026_DISTRICT_ATTORNEY: FixtureSource = {
  title: 'Oklahoma State Election Board, 2026 District Attorney Candidate Filing Packet',
  url: `${PACKETS}/candidate-filing-packets/2026-candidate-filing-packets/2026-district-attorney-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '5e63f093ed6635aaa6b7ff0baf3e057cc1b7f0996a8f7cf42eb0819cc4752c95',
};

const PARTIES = ['democratic', 'libertarian', 'republican'] as const;

/** Each recognized party's primary and runoff primary, then the general election, in date order. */
export function electedYear(
  primary: string,
  runoff: string,
  general: string,
): readonly ContestRef[] {
  return [
    ...PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    ...PARTIES.map((party): ContestRef => ({ date: runoff, kind: 'primary_runoff', party })),
    { date: general, kind: 'general', party: null },
  ];
}

/** The dates a packet publishes for one year: the filing period and both withdrawal deadlines. */
export type PublishedYear = {
  readonly year: number;
  readonly primary: string;
  readonly runoff: string;
  readonly general: string;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly primaryWithdrawal: string;
  readonly generalWithdrawal: string;
};

/**
 * The party-primary case on the Republican primary and the independent case on the general, each
 * with the period's dates, its 5 p.m. close and its withdrawal deadline.
 */
export function filerCases(
  prefix: string,
  office: FixtureOffice,
  published: PublishedYear,
  quotes: { readonly primary: string; readonly general: string },
): readonly FixtureCase[] {
  const period = {
    opensOn: published.opensOn,
    closesOn: published.closesOn,
    closesTime: '17:00',
  } as const;
  return [
    {
      id: `${prefix}-primary`,
      office,
      contest: { date: published.primary, kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', ...period, withdrawalDeadline: published.primaryWithdrawal },
      ],
      quote: quotes.primary,
    },
    {
      id: `${prefix}-general-independent`,
      office,
      contest: { date: published.general, kind: 'general', party: null },
      expect: [
        { track: 'independent', ...period, withdrawalDeadline: published.generalWithdrawal },
      ],
      quote: quotes.general,
    },
  ];
}
