// The State Board of Elections' published election calendars which the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), the contests of a county
// office in an election year (each party's primary and the general election) and the calendar lines
// every year shares.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title: 'State Board of Elections, 2022 Kentucky Election Calendar (Final Revision)',
  url: 'https://elect.ky.gov/Resources/Documents/2022%20Election%20Calendar%20(Final%20Revision).pdf',
  retrievedOn: '2026-12-14',
  sha256: 'deb714015fe75f7c422cdc0a098c08b2444d8941342762a42b045a71a57aad57',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'State Board of Elections, 2024 Kentucky Election Calendar (Final Revision) June 2024',
  url: 'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar%20(Final%20Revision)%20June%202024.pdf',
  retrievedOn: '2026-12-14',
  sha256: '7dd7d9585c273cd570bdd773a838aa8d31f2f3e799c9bc3751a36223f2b3e0bd',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'State Board of Elections, 2026 Kentucky Election Calendar, Final Version 10/6/2025',
  url: 'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar%20Final%20Version%2010_6_2025.pdf',
  retrievedOn: '2026-12-14',
  sha256: '432176ac6ded760f208596e34e360d173bbcd67e74ecdba33ee0e1155165b5ac',
};

/** Each party's primary and the general election, in date order. */
export function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** The calendars' first entry: the day signatures and filings may begin, as each year words it. */
export function openingLine(date: string, ballotYear: number): string {
  return `${date} Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in ${String(ballotYear)} (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot). KRS 118.125(2) KRS 118.165`;
}

/** The statement-of-candidacy deadline as the 2024 and 2026 calendars word it. */
export function statementLine(weekday: string): string {
  return `${weekday} 4/1 4:00 PM** Last day for independent, political organization and political group candidates, except candidates for federal office and candidates for mayor or legislative body in cities of the home rule class participating in partisan elections, to file a statement-of-candidacy form with the same office at which nomination papers are filed (not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought). **If the office in which the statement-of-candidacy form is to be filed is closed on April 1, the form may be filed on the next business day. KRS 118.367(1)`;
}

/** The petition deadline, the first Tuesday after the first Monday in June. */
export function petitionLine(date: string): string {
  return `Tuesday ${date} 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought. KRS 118.365`;
}

/** The primary and general election days. */
export function electionDaysLine(primary: string, general: string): string {
  return `Tuesday ${primary} Primary Election Day (first Tuesday after third Monday in May) ... Tuesday ${general} General Election Day (first Tuesday after first Monday in November).`;
}
