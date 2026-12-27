// Parser for the official Scott County, Missouri February 2, 2027 Publication Ballot PDF text
// covering the City of Sikeston municipal primary (Mayor and Councilman Ward 3).
// Trap: "Vote For TWO" in a Missouri municipal primary means the top two candidates advance to the
// general election, NOT two seats (each contest is one seat).
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const MO_SIKESTON_SOURCE_ID = 'mo-scott-sikeston-2027';
export const MO_SIKESTON_STATE = 'MO';
export const MO_SIKESTON_PRIMARY_DATE = '2027-02-02';
export const MO_SIKESTON_BALLOT_URL =
  'https://www.scottcountymo.com/cmsAdmin/uploads/2/february-2027-publication-ballot.pdf';

type ContestDef = {
  readonly officeText: string;
  readonly officeSlug: string;
  readonly districtText: string | null;
};

const CONTEST_HEADERS: readonly (readonly [RegExp, ContestDef])[] = [
  [
    /^FOR MAYOR$/iu,
    {
      officeText: 'Mayor',
      officeSlug: 'mo-sikeston-city-mayor',
      districtText: null,
    },
  ],
  [
    /^FOR COUNCILMAN WARD 3$/iu,
    {
      officeText: 'Councilman Ward 3',
      officeSlug: 'mo-sikeston-city-council-or-board-of-aldermen',
      districtText: 'Ward 3',
    },
  ],
];

const IGNORE_LINE_RE = /^(?:THREE YEAR TERM|TWO YEAR TERM|FOUR YEAR TERM|VOTE FOR\s+\w+)$/iu;

function toTitleCaseName(raw: string): string {
  return raw
    .trim()
    .split(/\s+/u)
    .map((token) => {
      if (/^(?:SR\.?|JR\.?|II|III|IV)$/iu.test(token)) {
        return /^(?:II|III|IV)$/iu.test(token)
          ? token.toUpperCase()
          : `${token.slice(0, 1).toUpperCase()}${token.slice(1).toLowerCase()}`;
      }
      if (/^[A-Z]\.$/u.test(token)) return token.toUpperCase();
      return token
        .split('-')
        .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`)
        .join('-');
    })
    .join(' ');
}

/**
 * Pure parser: extracts qualified primary candidates from the Scott County publication ballot text
 * for the City of Sikeston February 2, 2027 primary.
 */
export function parseSikestonPrimaryBallotText(text: string): ParseResult {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');

  if (!lines.some((line) => /CITY OF SIKESTON/iu.test(line))) {
    throw new FilingFormatError('ballot text does not name City of Sikeston');
  }
  if (!lines.some((line) => /FEBRUARY 2,\s*2027/iu.test(line))) {
    throw new FilingFormatError('ballot text does not name February 2, 2027');
  }

  let current: ContestDef | null = null;
  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();
  let errors = 0;

  for (const line of lines) {
    const matchedContest = CONTEST_HEADERS.find(([pattern]) => pattern.test(line));
    if (matchedContest !== undefined) {
      current = matchedContest[1];
      continue;
    }
    if (current === null) continue;
    if (IGNORE_LINE_RE.test(line)) continue;
    if (/^(?:FOR |CITY OF |COUNTY OF |NOTICE |SAMPLE BALLOT|PRIMARY ELECTION)/iu.test(line)) {
      current = null;
      continue;
    }

    const name = toTitleCaseName(line);
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'first_last'),
      office_text: current.officeText,
      district_text: current.districtText,
      jurisdiction_text: 'Sikeston',
      party: null,
      filed_on: null,
      status: 'qualified',
      election_date: MO_SIKESTON_PRIMARY_DATE,
      source_url: MO_SIKESTON_BALLOT_URL,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: MO_SIKESTON_STATE,
      source: MO_SIKESTON_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push({
      row,
      electionKind: 'primary',
      officeHint: current.officeSlug,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [],
    statusLabels: ['Qualified'],
  };
}
