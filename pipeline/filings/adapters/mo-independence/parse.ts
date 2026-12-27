// Parser for the official Jackson County Board of Election Commissioners Notice of Special Primary
// Election (February 2, 2027) for City of Independence Councilmember, District 1 (Unexpired).
// Never requests or reads any voter file in the same upload directory.
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const MO_INDEPENDENCE_SOURCE_ID = 'mo-jackson-independence-2027';
export const MO_INDEPENDENCE_STATE = 'MO';
export const MO_INDEPENDENCE_PRIMARY_DATE = '2027-02-02';
export const MO_INDEPENDENCE_NOTICE_URL =
  'https://jcebmo.org/wp-content/uploads/02.02.27-Notice-of-Election-fixed.pdf';
export const MO_INDEPENDENCE_OFFICE_SLUG = 'mo-independence-city-council-district-1';

const CONTEST_HEADER_RE = /^COUNCILMEMBER\s*-\s*DISTRICT\s+1\s*\(UNEXPIRED\)$/iu;
const STOP_LINE_RE = /^IN\s+WITNESS\s+WHEREOF\b/iu;
const IGNORE_LINE_RE = /^\(VOTE\s+FOR\s+\w+\)$/iu;

function normalizeQuotes(raw: string): string {
  return raw.replace(/[\u201C\u201D]/gu, '"').replace(/[\u2018\u2019]/gu, "'");
}

function toTitleCaseName(raw: string): string {
  return normalizeQuotes(raw)
    .trim()
    .split(/\s+/u)
    .map((token) => {
      if (/^"[A-Z]{2,4}"$/u.test(token)) return token;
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
 * Pure parser: extracts the certified candidate names from the Jackson County Board of Election
 * Commissioners February 2, 2027 Special Primary Election notice for Independence, District 1.
 */
export function parseIndependencePrimaryNoticeText(text: string): ParseResult {
  const lines = text
    .split(/\r?\n/u)
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .filter((line) => line !== '');

  if (!lines.some((line) => /CITY OF INDEPENDENCE/iu.test(line))) {
    throw new FilingFormatError('notice text does not name City of Independence');
  }
  if (!lines.some((line) => /FEBRUARY 2,\s*2027/iu.test(line))) {
    throw new FilingFormatError('notice text does not name February 2, 2027');
  }

  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();
  let inContest = false;

  for (const line of lines) {
    if (CONTEST_HEADER_RE.test(line)) {
      inContest = true;
      continue;
    }
    if (!inContest) continue;
    if (STOP_LINE_RE.test(line)) break;
    if (IGNORE_LINE_RE.test(line)) continue;
    if (looksPersonal(line)) continue;

    const name = toTitleCaseName(line);
    if (!/[A-Za-z]/u.test(name)) continue;

    const key = filingKey({
      state: MO_INDEPENDENCE_STATE,
      source: MO_INDEPENDENCE_SOURCE_ID,
      electionDate: MO_INDEPENDENCE_PRIMARY_DATE,
      officeText: 'Councilmember - District 1 (Unexpired)',
      rawName: name,
    });
    if (seen.has(key)) continue;
    seen.add(key);

    const parts = nameParts(name, 'first_last');
    const row: AllowedFilingRow = {
      name,
      first_name: parts.first_name,
      middle_name: parts.middle_name,
      last_name: parts.last_name,
      suffix: parts.suffix,
      office_text: 'Councilmember - District 1 (Unexpired)',
      district_text: 'District 1',
      jurisdiction_text: 'Independence',
      party: null,
      status: 'qualified',
      filed_on: null,
      election_date: MO_INDEPENDENCE_PRIMARY_DATE,
      source_url: MO_INDEPENDENCE_NOTICE_URL,
    };
    rows.push({
      row,
      officeHint: MO_INDEPENDENCE_OFFICE_SLUG,
      electionKind: 'special',
      facts: [],
    });
  }

  if (rows.length === 0) {
    throw new FilingFormatError('no Independence District 1 candidates found in notice text');
  }

  return { rows, errors: 0, partyLabels: [], statusLabels: ['qualified'] };
}
