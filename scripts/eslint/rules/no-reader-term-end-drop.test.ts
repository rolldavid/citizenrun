import { ruleTester, testable } from '../rule-tester.ts';
import { noReaderTermEndDrop } from './no-reader-term-end-drop.ts';

const READER = 'pipeline/sources/state-local-rosters/sample-reader.ts';
const PARTY_READER = 'pipeline/sources/state-local-rosters/oh-committee.ts';
const TEST_FILE = 'pipeline/sources/state-local-rosters/sample-reader.test.ts';
const OTHER_DIR = 'pipeline/stages/s09-local.ts';

ruleTester().run('no-reader-term-end-drop', testable(noReaderTermEndDrop), {
  valid: [
    {
      filename: READER,
      code: 'declare const isTermEndBeyondReaderFloor: (a: string | null, b: string) => boolean;\ndeclare const termEnd: string | null;\ndeclare const readOn: string;\nexport const drop = isTermEndBeyondReaderFloor(termEnd, readOn);',
    },
    {
      filename: READER,
      code: 'declare const termStart: string;\ndeclare const readOn: string;\nexport const future = termStart > readOn;',
    },
    {
      filename: READER,
      code: 'declare const termEnd: string;\ndeclare const termStart: string;\nexport const reversed = termEnd < termStart;',
    },
    {
      filename: PARTY_READER,
      code: 'declare const termEnd: string;\ndeclare const day: string;\nexport const expired = termEnd <= day;',
    },
    {
      filename: TEST_FILE,
      code: 'declare const termEnd: string;\ndeclare const readOn: string;\nexport const expired = termEnd < readOn;',
    },
    {
      filename: OTHER_DIR,
      code: 'declare const termEnd: string;\ndeclare const today: string;\nexport const expired = termEnd < today;',
    },
  ],
  invalid: [
    {
      filename: READER,
      code: 'declare const termEnd: string;\ndeclare const source: { readOn: string };\nexport const drop = termEnd < source.readOn;',
      errors: [{ messageId: 'directComparison' }],
    },
    {
      filename: READER,
      code: 'declare const termEnd: string;\ndeclare const source: { readOn: string };\nexport const drop = termEnd < source.readOn.slice(0, 4);',
      errors: [{ messageId: 'directComparison' }],
    },
    {
      filename: READER,
      code: 'declare const termEnd: string;\ndeclare const readOn: string;\nexport const drop = Number(termEnd) < Number(readOn.slice(0, 4));',
      errors: [{ messageId: 'directComparison' }],
    },
    {
      filename: READER,
      code: 'declare const block: { termEnd: string };\ndeclare const opts: { today: string };\nexport const ok = block.termEnd >= opts.today;',
      errors: [{ messageId: 'directComparison' }],
    },
    {
      filename: READER,
      code: 'declare const activeThrough: string;\ndeclare const readOn: string;\nexport const drop = activeThrough < readOn;',
      errors: [{ messageId: 'directComparison' }],
    },
    {
      filename: READER,
      code: 'declare const readMonth: string;\ndeclare const termEnd: string;\nexport const drop = termEnd < readMonth;',
      errors: [{ messageId: 'directComparison' }],
    },
  ],
});
