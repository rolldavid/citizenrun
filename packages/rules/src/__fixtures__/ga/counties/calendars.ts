// The county boards of elections' published qualifying information and the Secretary of State's
// election calendars as counties republish them, which the counties family's fixtures reproduce,
// each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of a county office
// in an election year: each party's general primary and its runoff, the November election and its
// runoff.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const FULTON_2022: FixtureSource = {
  title: 'Fulton County Board of Registration and Elections, 2022 Qualifying Information',
  url: 'https://www.fultoncountyga.gov/-/media/Departments/Registration-and-Elections/Candidate-Information/2022-Qualifying-Info-Packet.ashx',
  retrievedOn: '2026-12-08',
  sha256: 'e23cce8863c32be4c96769783793c6bff75a1bb03fa87391aa63bb8ce408f079',
};

export const CLAYTON_2024: FixtureSource = {
  title: 'Clayton County Board of Elections & Registration, 2024 Qualifying Information Guide',
  url: 'https://www.claytoncountyga.gov/wp-content/uploads/2024/01/QUALIFYING-INFORMATION-2024.pdf',
  retrievedOn: '2026-12-08',
  sha256: '6be028f429334b3e973a899f9778238b0415cdc5b4ad76df647246551a3415ce',
};

export const ROCKDALE_2024: FixtureSource = {
  title: 'Rockdale County Board of Elections, 2024 qualifying information',
  url: 'https://rockdalecountyga.gov/wp-content/uploads/2024/01/ROCKDALE-QUALIFYING-INFORMATION-2024-rev-12_7_23.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'f07a394919f445587236418aeb91e8b484ea87ddf10b3c6f3181bd181a566048',
};

export const STATE_CALENDAR_2024: FixtureSource = {
  title:
    'Secretary of State, Elections Division, 2024 Election Calendar, as published by Decatur County',
  url: 'https://www.decaturcountyga.gov/wp-content/uploads/2023/12/2024-Georgia-State-Elections-Calendar.pdf',
  retrievedOn: '2026-12-08',
  sha256: '2e70903e499a48016612013ebf7d79319a083f71bfa3a3fe5263521f1a8a7f05',
};

export const COBB_2026: FixtureSource = {
  title: 'Cobb County Board of Elections and Registration, qualifying notice of February 6, 2026',
  url: 'https://assets.cobbcounty.gov/files/2026-02/Qualifying%20Notice_Final.pdf',
  retrievedOn: '2026-12-08',
  sha256: '23b86cbd97534c7af2a12f940aa0fcda62ea5c59e251f8a89e665187d16dab50',
};

export const STATE_CALENDAR_2026: FixtureSource = {
  title:
    'Secretary of State, Elections Division, 2026 Election Calendar and Highlights, as published by Decatur County',
  url: 'https://www.decaturcountyga.gov/wp-content/uploads/2025/12/2026-Elections-Calendar_0.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'c5b550110fa655f83e72df61898735914668a5b6ac285ec4caf93af1606aaac3',
};

/** Each party's general primary and runoff, the November election and its runoff, in date order. */
export function electedYear(
  primary: string,
  primaryRunoff: string,
  november: string,
  novemberRunoff: string,
): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: primaryRunoff, kind: 'primary_runoff', party: 'democratic' },
    { date: primaryRunoff, kind: 'primary_runoff', party: 'republican' },
    { date: november, kind: 'general', party: null },
    { date: novemberRunoff, kind: 'general_runoff', party: null },
  ];
}
