// The Massachusetts party office the party family's fixtures run the rules on, with every OfficeRef
// key the part reads, and the calendars the fixtures reproduce. The Secretary of the Commonwealth's
// own host refuses automated requests, so each calendar is the copy a town clerk or the Office of
// Campaign and Political Finance publishes.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];
export type FixtureSource = RulesFixture['source'];

/** Middlesex County's ward and town committee members (Middlesex has no county government). */
export const WARD_TOWN_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'ward-town-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'ma_party_presidential_primary',
  trackSet: 'ma_party_ward_town_committee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '25017',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

export const CALENDAR_2016: FixtureSource = {
  title:
    'Secretary of the Commonwealth, Election 2016 Ward and Town Committees (updated 5/1/15), as the Town of East Longmeadow publishes it',
  url: 'https://www.eastlongmeadowma.gov/DocumentCenter/View/2576',
  retrievedOn: '2026-12-07',
  sha256: 'bc2a6ad3524eea33bd99df4fd43476f82c97f550500dc0ce62149d62fb7f93e2',
};

export const CALENDAR_2020: FixtureSource = {
  title:
    'Secretary of the Commonwealth, Election 2020 Ward and Town Committees (updated 1/10/19), as the Office of Campaign and Political Finance publishes it',
  url: 'https://ocpf2.blob.core.windows.net/website-content/Ward_and_Town_Committee_brochure_2020.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'f6f80b7dee87594066bed84f0ac5cc432f86c29251b9c116254156826984f1e9',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Secretary of the Commonwealth, How to Run for Ward or Town Committee (2024 presidential primary), as the Town of Charlton publishes it',
  url: 'https://townofcharlton.net/DocumentCenter/View/4312/How-to-Run-for-Town-Committee-PDF?bidId=',
  retrievedOn: '2026-12-07',
  sha256: 'f856ff2a5ee1a8975696dcc0b249d455cd40822f2432a69685f5c5ab734267aa',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Town of Uxbridge, Town Clerk, 2026 Election/Town Meeting Calendar',
  url: 'https://www.uxbridge-ma.gov/DocumentCenter/View/5382/2026-Election-Calendar',
  retrievedOn: '2026-12-07',
  sha256: '088b4dad6292384264058cf56ba7041321ba407d149d9eda16e8608dada1810c',
};
