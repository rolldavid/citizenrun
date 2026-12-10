// The contest map of Maryland's statewide list: federal, state and judicial offices. The executive
// offices sit on the state; the U.S. House on its congressional district (`tiger:cd:24NN`); the
// Senate and the House of Delegates on the district the district mapper gives (`tiger:sldu:24NNN`;
// `tiger:sldl:24NNN` or a lettered sub-district `tiger:sldl:24NNA`); the Supreme Court and the
// Appellate Court's circuit seats on their appellate judicial circuit's county union; a circuit
// court seat in the county the row names. The list names a circuit court contest by its judicial
// circuit, which spans several counties, while each county elects its own judges; the row's county
// is then the candidate's county of residence.
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ParseContext } from '../../types.ts';
import { resolveMdOffice } from '../md-sbe-common/contest.ts';
import type { MdOfficeRule } from '../md-sbe-common/contest.ts';

/** Over the office cell (the office text before its first comma, normalised); the first match wins. */
export const MD_STATEWIDE_RULES: readonly MdOfficeRule[] = [
  {
    id: 'governor',
    test: /^governor \/ lt\. governor$/u,
    officeTypeId: 'governor',
    title: null,
    place: 'state',
    seat: 'by_text',
  },
  {
    id: 'lieutenant-governor',
    test: /^lt\. governor$/u,
    officeTypeId: 'statewide-executive-other',
    title: /^lieutenant governor/u,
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
    id: 'us-house',
    test: /^representative in congress$/u,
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
    test: /^judge of the circuit court$/u,
    officeTypeId: 'trial-judge',
    title: /^judge of the circuit court for /u,
    place: 'county',
    seat: 'by_text',
  },
  {
    id: 'supreme-court-justice',
    test: /^justice supreme court of maryland$/u,
    officeTypeId: 'state-appellate-judge',
    title: /^justice of the supreme court of maryland/u,
    place: 'appellate',
    seat: 'by_text',
  },
  {
    id: 'appellate-court-judge-at-large',
    test: /^judge appellate court of maryland at large$/u,
    officeTypeId: 'state-appellate-judge',
    title: /^judge of the appellate court of maryland, at large$/u,
    place: 'state',
    seat: 'by_text',
  },
  {
    id: 'appellate-court-judge',
    test: /^judge appellate court of maryland$/u,
    officeTypeId: 'state-appellate-judge',
    title: /^judge of the appellate court of maryland/u,
    place: 'appellate',
    seat: 'by_text',
  },
];

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveMdOffice(MD_STATEWIDE_RULES, row, parse);
}
