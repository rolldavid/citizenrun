// The New York State Board of Elections' political calendars of 2024 and 2026, which several
// families' fixtures reproduce (PIPE-rules-fixtures rule 1). The board's host refuses automated
// requests; each file was saved from the Internet Archive's capture of the board's own link, whose
// archived bytes are identical to the board's file (the capture's digest), and hashed. Each quote
// is the calendar's text as its two-column layout reads, pieces joined by " … ".
import type { RulesFixture } from '../../types.ts';

type FixtureSource = RulesFixture['source'];

export const STATE_BOARD_2024: FixtureSource = {
  title: 'New York State Board of Elections, 2024 Political Calendar (revised 03/05/2024)',
  url: 'https://elections.ny.gov/system/files/documents/2024/03/2024-political-calendar-quad-fold-final-draftv3.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'db69051a1fc6047b3504bb2cfbb6643e1a77fb5aec2179fee6c0d72e23de7710',
};

export const STATE_BOARD_2026: FixtureSource = {
  title: 'New York State Board of Elections, 2026 Political Calendar (revised 12/09/2025)',
  url: 'https://elections.ny.gov/system/files/documents/2025/12/2026-political-calendar-quad-fold-12.9.2025-final.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'e17054fbcce79eecf8e3515d5d6ca9daea07843e79ca8f8a8c41b646c26bc582',
};

/** 2024: the elections, the petitions for the primary and the independent petitions. */
export const SB_2024 = {
  elections: 'Primary Election General Election June 25, 2024 November 5, 2024',
  primary: 'June 25 Primary Election §8-100(1)(a)',
  general: 'Nov 5 General Election. §8-100(1)(c)',
  designating:
    'Feb 27 – Dates for circulating petitions. §6-134(4) Apr 4** Apr 1-4 Dates for filing designating petitions.§6-158(1) Apr 8 Last day to authorize designations. §6-120(3) Apr 8 Last day to accept or decline designations. §6-158(2)',
  congress:
    'Pursuant to Chapter 93 of the Laws of 2024, the first day to circulate designating petitions for Member of Congress (House of Representatives) or any party position elected by Congressional District is Thursday, February 29, 2024.',
  otb: 'Mar 19 First day for signing OTB petitions. §6-164 April 11 Last day to file regular OTB petitions.',
  independent:
    'April First day for signing nominating petitions.§6- 16 138(4) May 21-28 Dates for filing independent nominating petitions. §6-158(9) May 31 Last day to accept or decline a nomination. §6-158(11)',
  conventions: 'Aug 8– Dates for holding Judicial conventions.',
} as const;

/** 2026, likewise; the designating petitions follow the one-time period of 2026. */
export const SB_2026 = {
  elections: 'Primary Election General Election June 23, 2026 November 3, 2026',
  primary: 'June 23 Primary Election. §8-100(1)(a)',
  general: 'Nov 3 General Election. §8-100(1)(c)',
  designating:
    'Feb 24 Dates for circulating designating petitions. - Apr 2 §6-134(4) Mar 30 - Apr 6 Dates for filing designating petitions. §6-158(1)',
  declined: 'Apr Last day to accept or decline designations. 10 §6-158(2)',
  otb: 'Mar 21 First day for signing OTB petitions. §6-164 Apr 9 Last day to file OTB petitions. §6-158(4)',
  independent:
    'Apr First day for signing independent nominating 14 petitions. §6-138(4) May Dates for filing independent nominating 19 - 26 petitions. §6-158(9) May Last day to accept or decline a nomination. 29 §6-158(11)',
  conventions: '6 - 12 Dates for holding Judicial conventions. §6-158(5)',
} as const;
