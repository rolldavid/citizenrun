/**
 * A hand-written page for the client's tests and the fixture recorder. Every name in it is a
 * visible fixture; it describes no real place.
 */
import { EXTRACTION_FIELDS, type ExtractionPage } from '../extraction.ts';

export const SYNTHETIC_SALARY_SENTENCE =
  'Each member of the Fixture County Board of Supervisors receives an annual salary of $52,941.00.';

export const SYNTHETIC_PAGE_TEXT = [
  'Fixture County Board of Supervisors',
  'Compensation',
  SYNTHETIC_SALARY_SENTENCE,
  'The board meets on the first Tuesday of each month.',
].join('\n');

export const SYNTHETIC_PAGE = {
  url: 'https://fixture-county.example.test/board/compensation',
  state: 'ZZ',
  retrievedOn: '2026-11-20',
  content: { kind: 'text', text: SYNTHETIC_PAGE_TEXT },
  refs: [{ ref: 'o1', kind: 'office', label: 'Supervisor, Fixture County, 5 seats' }],
  fields: EXTRACTION_FIELDS,
} as const satisfies ExtractionPage;
