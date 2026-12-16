// The State Election Board's publications the courts family's fixtures reproduce, each downloaded
// once and hashed (PIPE-rules-fixtures rule 1), and the builders of their contests and cases.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import type { FixtureOffice } from './offices.ts';

export type FixtureSource = RulesFixture['source'];
type FixtureContest = RulesFixture['contests'][number];
type FixtureCase = RulesFixture['cases'][number];

const ARCHIVES = 'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives';

export const PACKET_2022_DISTRICT_JUDGE: FixtureSource = {
  title:
    'Oklahoma State Election Board, 2022 State, Legislative, Judicial, and District Attorney Candidate Filing Packet (District Judge)',
  url: `${ARCHIVES}/2022-candidate-filing-archives/2022-candidate-filing-packets/district-judge-2022.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '9ab1d7f93e60f40b832cfda96a122d99f241b475beb2df327f9204179171cdaf',
};

export const PACKET_2022_ASSOCIATE_JUDGE: FixtureSource = {
  title:
    'Oklahoma State Election Board, 2022 State, Legislative, Judicial, and District Attorney Candidate Filing Packet (Associate District Judge)',
  url: `${ARCHIVES}/2022-candidate-filing-archives/2022-candidate-filing-packets/associate-district-judge-2022.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '5464d739a65ac95bd7fc4a4b95657a51e4464b77efa74182f196f2052d156e39',
};

export const PACKET_2024_STATE_SENATOR: FixtureSource = {
  title: 'Oklahoma State Election Board, 2024 State Senator Candidate Filing Packet',
  url: `${ARCHIVES}/2024-candidate-filing-archives/2024-candidate-filing-packets/2024-state-senator-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: 'd3d9b6e5b264f2e270bcff150a7f85cb0478203efccf8b12908217805a6ac3c4',
};

export const PACKET_2026_DISTRICT_JUDGE: FixtureSource = {
  title: 'Oklahoma State Election Board, 2026 District Judge Candidate Filing Packet',
  url: `${ARCHIVES}/candidate-filing-packets/2026-candidate-filing-packets/2026-district-judge-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '0150e158a513973babce7a5965b2a8a9b1d646e2bac7ca97bc32a2cd97f91f28',
};

export const PACKET_2026_ASSOCIATE_JUDGE: FixtureSource = {
  title: 'Oklahoma State Election Board, 2026 Associate District Judge Candidate Filing Packet',
  url: `${ARCHIVES}/candidate-filing-packets/2026-candidate-filing-packets/2026-associate-district-judge-filing-packet.pdf`,
  retrievedOn: '2026-12-14',
  sha256: '712d2fcb039c16c6c539a28bbc5b99d6c88d035118be067a479bf9d0ae25653e',
};

/** The nonpartisan primary and the general election of a district court year. */
export function districtCourtYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}

/** A seat's retention question on the general election day. */
export function retentionContest(
  id: string,
  office: FixtureOffice,
  general: string,
  quote: string,
): FixtureContest {
  return {
    id,
    office,
    year: Number(general.slice(0, 4)),
    expect: [{ date: general, kind: 'retention', party: null }],
    quote,
  };
}

/** The dates a publication gives for one district court filing period. */
export type PublishedPeriod = {
  readonly primary: string;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly withdrawal: string;
  /** The 5 p.m. close, given only where the publication states the hour. */
  readonly closesTime: '17:00' | null;
};

/** The nonpartisan filer's case on the primary: the period, its close and the withdrawal day. */
export function filerCase(
  id: string,
  office: FixtureOffice,
  published: PublishedPeriod,
  quote: string,
): FixtureCase {
  return {
    id,
    office,
    contest: { date: published.primary, kind: 'primary', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: published.opensOn,
        closesOn: published.closesOn,
        ...(published.closesTime === null ? {} : { closesTime: published.closesTime }),
        withdrawalDeadline: published.withdrawal,
      },
    ],
    quote,
  };
}
