// ENRS adds a parenthesized party to board primary labels. The filing map
// deliberately treats trailing notes as ambiguous, including unexpired terms.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { ncDistrictText, resolveOffice } from '../../../filings/adapters/nc-sbe/contest-map.ts';
import type { ParseContext } from '../../../filings/types.ts';
import type { ResolvedResultContest } from '../contest.ts';
import type { ContestTally } from '../types.ts';

// Regular statewide primary files in the reviewed ENRS archive. A second
// primary or a municipal ballot can print the very same party marker.
const primaryDates = new Set([
  '2010-05-04',
  '2012-05-08',
  '2014-05-06',
  '2016-03-15',
  '2018-05-08',
  '2020-03-03',
  '2022-05-17',
  '2024-03-05',
  '2026-03-03',
]);

export function resolveNcBoardPrimary(
  tally: ContestTally,
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedResultContest | null {
  const date = row.election_date;
  const magnitude = tally.magnitude;
  const match = /^([^()]+) \((DEM|REP)\)$/u.exec(row.office_text);
  if (!match) return null;
  const title = match[1];
  if (
    !title ||
    parse.state !== 'NC' ||
    !date ||
    !primaryDates.has(date) ||
    date > parse.today ||
    tally.electionLabel !== null ||
    tally.partyText !== match[2] ||
    row.party !== (tally.partyText === 'DEM' ? 'democratic' : 'republican') ||
    /\b(?:runoff|second primary|unexpired|special|partial)\b/iu.test(title) ||
    row.district_text !== ncDistrictText(title) ||
    magnitude === null ||
    !Number.isSafeInteger(magnitude) ||
    magnitude < 1
  )
    return null;

  const slug = resolveOffice({ ...row, office_text: title }, parse);
  if (!slug) return null;
  const office = parse.offices.find((o) => o.slug === slug);
  if (
    !office ||
    office.placeholder ||
    (office.officeTypeId !== 'county-commission' &&
      office.officeTypeId !== 'school-board' &&
      office.officeTypeId !== 'city-council') ||
    office.seats === null ||
    magnitude > office.seats
  )
    return null;

  const elections = parse.elections.filter((e) => e.officeSlug === slug && e.date === date);
  const exact = elections.filter((e) => e.party === row.party);
  if (
    elections.length &&
    (elections.some((e) => e.kind !== 'primary' || !e.party) || exact.length !== 1)
  )
    return null;
  return {
    officeSlug: slug,
    kind: 'primary',
    party: row.party,
    electionKey: exact[0]?.key ?? null,
  };
}
