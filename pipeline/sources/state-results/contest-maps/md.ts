// The contest map of Maryland's results data files (PIPE-results-state rule 1, 8.4 rule 3): one
// rule per office family over the file's Office Name, placed by the shared Maryland reading of the
// candidate lists' maps (on the state, on a TIGER district through the district mapper, in a county
// or its school system, in a municipality). The file writes a district as its bare code (`01A`,
// `003`, `A`), read here as `District 1A`, `District 3`, `District A`; a circuit court's district
// (`Kent County Circuit Court 02`) names no seat, so its county alone places it. A contest no rule
// places, or that several offices fit, gets null and is reported unplaced.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { mdOfficeCell, resolveMdOffice } from '../../../filings/adapters/md-sbe-common/contest.ts';
import type { MdOfficeRule } from '../../../filings/adapters/md-sbe-common/contest.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** Over the office cell (the Office Name, normalised); the first match wins. */
export const MD_RESULTS_RULES: readonly MdOfficeRule[] = [
  {
    id: 'governor',
    test: /^governor(?: ?\/ ?(?:lt\.?|lieutenant) governor)?$/u,
    officeTypeId: 'governor',
    title: null,
    place: 'state',
    seat: 'by_text',
  },
  {
    id: 'comptroller',
    test: /^comptroller$/u,
    officeTypeId: 'state-treasurer',
    title: /^comptroller/u,
    place: 'state',
    seat: 'by_text',
  },
  {
    id: 'attorney-general',
    test: /^attorney general$/u,
    officeTypeId: 'attorney-general',
    title: null,
    place: 'state',
    seat: 'by_text',
  },
  {
    id: 'us-senate',
    test: /^(?:u\.? ?s\.?|united states) senator$/u,
    officeTypeId: 'us-senate',
    title: null,
    place: 'state',
    seat: 'by_text',
  },
  {
    id: 'us-house',
    test: /^u\.s\. congress$/u,
    officeTypeId: 'us-house',
    title: null,
    place: 'cd',
    seat: 'by_text',
  },
  {
    id: 'state-senate',
    test: /^state senator$/u,
    officeTypeId: 'state-senate',
    title: null,
    place: 'sldu',
    seat: 'by_text',
  },
  {
    id: 'state-house',
    test: /^house of delegates$/u,
    officeTypeId: 'state-house',
    title: null,
    place: 'sldl',
    seat: 'by_text',
  },
  {
    id: 'circuit-court-judge',
    test: /^judge(?: of the)? circuit court$/u,
    officeTypeId: 'trial-judge',
    title: /^judge of the circuit court for /u,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'orphans-court-judge',
    test: /^judge(?: of the)? orphans' court$/u,
    officeTypeId: 'trial-judge',
    title: /^judge of the orphans' court/u,
    place: 'county',
    seat: 'by_text',
  },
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
    test: /^county council at[- ]large$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'at_large',
  },
  {
    id: 'county-council-president',
    test: /^(?:pres(?:ident)?(?: of the)? county council|county council president)$/u,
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
    test: /^county commissioners? at[- ]large$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'at_large',
  },
  {
    id: 'county-commissioner-president',
    test: /^(?:pres(?:ident)?(?: of the)? county commiss(?:ion|ioners?)|county commissioners? president)$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'president',
  },
  {
    id: 'county-commissioner',
    test: /^(?:board of )?county commissioners?$/u,
    officeTypeId: 'county-commission',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'board-of-education-at-large',
    test: /^board of (?:ed|education) at[- ]large$/u,
    officeTypeId: 'school-board',
    title: null,
    place: 'county',
    seat: 'at_large',
  },
  {
    id: 'board-of-education',
    test: /^board of (?:education|school commissioners)$/u,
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
    test: /^clerk(?: of the)? circuit court$/u,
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
  {
    id: 'baltimore-mayor',
    test: /^mayor$/u,
    officeTypeId: 'mayor',
    title: null,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'baltimore-council-president',
    test: /^(?:pres(?:ident)? city council|city council president)$/u,
    officeTypeId: 'city-council',
    title: /city council president$/u,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'baltimore-council',
    test: /^city council(?: member)?$/u,
    officeTypeId: 'city-council',
    title: /city council member/u,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'baltimore-comptroller',
    test: /^city comptroller$/u,
    officeTypeId: 'city-officer',
    title: /comptroller$/u,
    place: 'county',
    seat: 'by_text',
  },
];

/** The file's district code as a district text: `01A` is `District 1A`, `003` `District 3`, `A` `District A`; other text as written. */
export function mdResultDistrictText(code: string | null): string | null {
  if (code === null) return null;
  const text = code.trim();
  const numbered = /^0*(\d{1,2}[a-z]?)$/iu.exec(text);
  if (numbered !== null) return `District ${(numbered[1] ?? '').toUpperCase()}`;
  if (/^[a-z]$/iu.test(text)) return `District ${text.toUpperCase()}`;
  return text === '' ? null : text;
}

/** `Mayor of Cumberland` and `Cumberland Council`: a municipality's office, as the shared reading names it for a city and for a town. */
function municipalTexts(officeText: string): readonly string[] {
  const cell = mdOfficeCell(officeText);
  const mayor = /^mayor of (.+)$/u.exec(cell);
  if (mayor !== null) {
    const place = mayor[1] ?? '';
    return [`mayor - city of ${place}`, `mayor - town of ${place}`];
  }
  const council = /^(?!county\b|pres\b|city\b)(.+) council$/u.exec(cell);
  if (council !== null) {
    const place = council[1] ?? '';
    return [`council - city of ${place}`, `council - town of ${place}`];
  }
  return [officeText];
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const district = mdResultDistrictText(row.district_text);
  for (const officeText of municipalTexts(row.office_text)) {
    const slug = resolveMdOffice(
      MD_RESULTS_RULES,
      { ...row, office_text: officeText, district_text: district },
      parse,
    );
    if (slug !== null) return slug;
  }
  if (/^(?:u\.? ?s\.?|united states) senator$/u.test(normaliseOfficeText(row.office_text))) {
    return senateSeatOfYear(row, parse);
  }
  return null;
}
