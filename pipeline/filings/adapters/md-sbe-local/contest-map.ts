// The contest map of Maryland's local list: the county offices of the 23 counties and Baltimore
// City, and the municipal offices on the State's ballot. Every county office is placed in the county
// the row names (the county the contest cell names, or for a district contest the candidate's
// county of residence): the district seat the district text names (`Councilmanic District 2`:
// the office titled `…, District 2`), the at-large seat, the president, or the whole office. A board
// of education is the office of the county's school system (the jurisdiction whose parent is the
// county). A municipal office is placed in the city or town its office cell names.
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ParseContext } from '../../types.ts';
import { resolveMdOffice } from '../md-sbe-common/contest.ts';
import type { MdOfficeRule } from '../md-sbe-common/contest.ts';

/** Over the office cell (the office text before its first comma, normalised); the first match wins. */
export const MD_LOCAL_RULES: readonly MdOfficeRule[] = [
  {
    id: 'county-executive',
    test: /^county executive$/u,
    officeTypeId: 'county-executive',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'county-council-at-large',
    test: /^county council at large$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'at_large',
  },
  {
    id: 'county-council-president',
    test: /^president of the county council$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'president',
  },
  {
    id: 'county-council',
    test: /^county council$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'county-commissioner-at-large',
    test: /^county commissioner at large$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'at_large',
  },
  {
    id: 'county-commissioner-president',
    test: /^county commissioner president$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'president',
  },
  {
    id: 'county-commissioner',
    test: /^county commissioner$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'board-of-education-at-large',
    test: /^board of education at large$/u,
    officeTypeId: 'school-board',
    title: null,
    place: 'county',
    seat: 'at_large',
  },
  {
    id: 'board-of-education',
    test: /^board of education$/u,
    officeTypeId: 'school-board',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'sheriff',
    test: /^sheriff$/u,
    officeTypeId: 'sheriff',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'states-attorney',
    test: /^state's attorney$/u,
    officeTypeId: 'district-attorney',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'clerk-of-the-circuit-court',
    test: /^clerk of the circuit court$/u,
    officeTypeId: 'county-row-other',
    title: /^clerk of the circuit court/u,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'register-of-wills',
    test: /^register of wills$/u,
    officeTypeId: 'county-row-other',
    title: /^register of wills/u,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'orphans-court-judge',
    test: /^judge of the orphans' court$/u,
    officeTypeId: 'trial-judge',
    title: /^judge of the orphans' court/u,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'county-treasurer',
    test: /^treasurer$/u,
    officeTypeId: 'county-treasurer',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'municipal-mayor',
    test: /^mayor - (?:city|town) of /u,
    officeTypeId: 'mayor',
    title: null,
    place: 'municipality',
    seat: 'by_text',
  },
  {
    id: 'municipal-council',
    test: /^council - (?:city|town) of /u,
    officeTypeId: 'city-council',
    title: null,
    place: 'municipality',
    seat: 'by_text',
  },
];

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveMdOffice(MD_LOCAL_RULES, row, parse);
}
