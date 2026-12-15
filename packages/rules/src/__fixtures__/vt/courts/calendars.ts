// The publications the courts family's fixtures reproduce, each downloaded once and hashed
// (PIPE-rules-fixtures rule 1). The 2022 and 2024 elections calendars are no longer on the Secretary
// of State's site: each was read from the web.archive.org capture of the Secretary of State's own
// file (D-955), whose capture time the title names.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title:
    'Vermont Secretary of State, Elections Division, 2022 elections calendar (web.archive.org capture 20220523173053)',
  url: 'https://outside.vermont.gov/dept/sos/Elections%20Division/town%20clerks%20and%20local%20elections/election%20procedure/2022%20Calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '0163a2baa5c555ca909377507d69a352ffb69efade5f2596e697b4720194ae29',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Vermont Secretary of State, Elections Division, 2024 Elections Calendar (web.archive.org capture 20240711100758)',
  url: 'https://outside.vermont.gov/dept/sos/Elections%20Division/town%20clerks%20and%20local%20elections/election%20procedure/Elections-Calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '962e69d6975958eba941775e6802cf64a4fee9803f7d3984ef80358059786f09',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Vermont Secretary of State, Elections Division, 2026 Elections Calendar (v1.2, July 1, 2026)',
  url: 'https://outside.vermont.gov/dept/sos/Elections_Division/town_clerks_local_elections/election_procedure/elections_calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '7711628d297bc2a379be267507f9a5e4983cb93ee7d5291c4a360d507c059dce',
};

export const PRIMARY_FORMS_2026: FixtureSource = {
  title:
    'Vermont Secretary of State, Major Party Petition Forms and Instructions: Statewide, General Assembly and County Candidates, Vermont Primary Election August 11, 2026',
  url: 'https://outside.vermont.gov/dept/sos/Elections_Division/election_info_resources/candidates/2026_august_primary_major_party_petition_consent_financial_disclosure_statewide_general_assembly.pdf',
  retrievedOn: '2026-12-15',
  sha256: '3306849711f6e11baac17fdffb8263e6ad08e1607d2b5c2d02a6151f96134360',
};

export const INDEPENDENT_FORMS_2026: FixtureSource = {
  title:
    'Vermont Secretary of State, Independent Petition Forms and Instructions: Statewide, General Assembly and County Candidates, Vermont General Election November 3, 2026',
  url: 'https://outside.vermont.gov/dept/sos/Elections_Division/election_info_resources/candidates/2026_general_election_independent_petition_consent_financial_disclosure_statewide_general_assembly.pdf',
  retrievedOn: '2026-12-15',
  sha256: '4a88c79890e1b34ec9d10a55040973ef8e46eebe8f5b11e4fd74652d2da8e9a4',
};

export const NOMINATIONS_CHAPTER: FixtureSource = {
  title: 'Vermont Statutes Online, Title 17, Chapter 49: Nominations (Vermont General Assembly)',
  url: 'https://legislature.vermont.gov/statutes/fullchapter/17/049',
  retrievedOn: '2026-12-15',
  sha256: 'e0881ca251acc1cc74d8aac9284ff56d75f635c68dd1cb22d5c509213d11c601',
};

/** The three major parties' primaries of the day and the general election. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'progressive' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** A justice of the peace's year: the general election only (17 V.S.A. § 2351). */
export function generalOnly(general: string): readonly ContestRef[] {
  return [{ date: general, kind: 'general', party: null }];
}
