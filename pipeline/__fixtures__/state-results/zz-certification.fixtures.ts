// Certification rows for the state results tests: copied unchanged from the NC and VA s05-deadlines
// outputs (certification.ndjson.gz) read on 2026-12-04, for the elections the saved exports' mapped
// contests belong to.
import type { CertificationRow } from '../../stages/deadlines/certification.ts';

export const certificationFixtureRows: readonly CertificationRow[] = [
  {
    election_key: 'nc-charlotte-city-council-at-large|2025-11-04|general|',
    date: '2025-11-14',
    citation: 'N.C.G.S. § 163-182.5(b)',
    source_url:
      'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_163/GS_163-182.5.html',
    quote:
      '(b) Canvassing by County Board of Elections. - The county board of elections shall meet at 11:00 A.M. on the tenth day after every election to complete the canvass of votes cast and to authenticate the count in every ballot item in the county by determining that the votes have been counted and tabulated correctly.',
  },
  {
    election_key: 'nc-charlotte-city-mayor-of-charlotte|2025-11-04|general|',
    date: '2025-11-14',
    citation: 'N.C.G.S. § 163-182.5(b)',
    source_url:
      'https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_163/GS_163-182.5.html',
    quote:
      '(b) Canvassing by County Board of Elections. - The county board of elections shall meet at 11:00 A.M. on the tenth day after every election to complete the canvass of votes cast and to authenticate the count in every ballot item in the county by determining that the votes have been counted and tabulated correctly.',
  },
  {
    election_key: 'va-virginia-governor|2025-11-04|general|',
    date: '2025-12-01',
    citation: 'Va. Code § 24.2-679',
    source_url:
      'https://www.elections.virginia.gov/media/electionadministration/electionlaw/2022-Changes-to-Virginia-Election-Laws_UPDATED-FINAL.pdf',
    quote:
      'The bills also extend the certification of the November election by the State Board from the third Monday in November to the first Monday in December.',
  },
];

/** The rows as the map runStateResults takes: election key to certification date. */
export function certificationMap(
  rows: readonly CertificationRow[] = certificationFixtureRows,
): ReadonlyMap<string, string> {
  return new Map(rows.map((row) => [row.election_key, row.date]));
}
