// The contest map of South Carolina's statewide results (`sc-results`, PIPE-results-state rule 1,
// 8.4 rule 3). The State Election Commission's results name a contest as its candidate list names
// the office (`State House of Representatives, District 23`, `U.S. House of Representatives,
// District 1`, `Solicitor, Circuit 5`, `Governor and Lieutenant Governor`), so the South Carolina
// filing contest map places it on the same offices. A county's contest names its county before or
// after the office (`Greenville County School Board District 18`, `Board of Education District 5
// Anderson County`): the office is read without it, in that county; a contest whose votes all lie
// in one county is read in that county. A U.S. Senate contest on a date with no Senate election in
// the stage outputs (an archived general) is the seat of the class whose regular election falls in
// the date's year. The presidential ticket, a straight-party line and a ballot question name no
// office of the state and place nothing.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveListOffice } from '../../../filings/adapters/sc-ec/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** `<County> County <office>`. */
const COUNTY_BEFORE = /^(?<county>[A-Z][A-Za-z.' ]*?) County (?<office>\S.*)$/u;
/** `<office> <County> County`. */
const COUNTY_AFTER = /^(?<office>\S.*?),? (?<county>[A-Z][A-Za-z.' ]*?) County$/u;

const US_SENATE = /^u\.?s\.? senate$/u;

/**
 * The candidate list's row of a contest: the office without the county it names, and that county
 * (`Greenville County`) as the row's county, else the county that holds every vote of the contest.
 */
export function scListRow(row: AllowedFilingRow): AllowedFilingRow {
  const text = row.office_text.replace(/\s+/gu, ' ').trim();
  const named = COUNTY_BEFORE.exec(text) ?? COUNTY_AFTER.exec(text);
  const office = named?.groups?.['office'];
  const county = named?.groups?.['county'];
  if (office !== undefined && county !== undefined) {
    return { ...row, office_text: office, jurisdiction_text: `${county} County` };
  }
  const one = row.jurisdiction_text?.trim() ?? '';
  return {
    ...row,
    office_text: text,
    jurisdiction_text: one === '' ? null : `${one.replace(/ County$/u, '')} County`,
  };
}

/** The slug of the one office a contest places; null when it places none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const listed = scListRow(row);
  const placed = resolveListOffice(listed, parse);
  if (placed !== null || !US_SENATE.test(normaliseOfficeText(listed.office_text))) return placed;
  return senateSeatOfYear(row, parse);
}
