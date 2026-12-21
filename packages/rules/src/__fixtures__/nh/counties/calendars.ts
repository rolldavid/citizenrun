// The Secretary of State's political calendars the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1). The Secretary of State's host refuses
// automated requests, so each was read from the web.archive.org capture of the Secretary of State's
// own file or page (D-955), whose capture time the title names; the hash is that capture's.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title:
    'New Hampshire Secretary of State, 2022-2023 Political Calendar (web.archive.org capture 20220930163803)',
  url: 'https://www.sos.nh.gov/sites/g/files/ehbemt561/files/documents/2022-07/polcal2022-2023-for-silvertech.pdf',
  retrievedOn: '2026-12-16',
  sha256: 'd3d018e637137fd6d7b6d0afe6acd0b6b441098067aaa571f2b62f8fbb9b661e',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'New Hampshire Secretary of State, 2024-2025 Political Calendar (web.archive.org capture 20231209140239)',
  url: 'https://www.sos.nh.gov/elections/2024-2025-political-calendar',
  retrievedOn: '2026-12-16',
  sha256: '496e671c6d9a1ba1aa526ce87cf32acde97dcf04b903ed215046f66a5639f55b',
};

export const CALENDAR_2026: FixtureSource = {
  title:
    'New Hampshire Secretary of State, 2026-2027 Political Calendar (web.archive.org capture 20260216142253)',
  url: 'https://www.sos.nh.gov/sites/g/files/ehbemt561/files/inline-documents/sonh/political-calendar-2026-2027-tops-pages-of-calendar-landscape_0.pdf',
  retrievedOn: '2026-12-16',
  sha256: '04dc2e3e727918700badc18814c362665f2c405c4cc207c4c82368a80c88aad8',
};

/** The Democratic and Republican primaries of the day and the general election. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}
