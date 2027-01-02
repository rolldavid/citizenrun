import { ruleTester, testable } from '../rule-tester.ts';
import { noWeakHolderFallback } from './no-weak-holder-fallback.ts';

const READER = 'pipeline/sources/state-local-rosters/sample-reader.ts';
const AUDIT = 'pipeline/sources/audit-rosters/sample-afr.ts';
const TEST_FILE = 'pipeline/sources/state-local-rosters/sample-reader.test.ts';

ruleTester().run('no-weak-holder-fallback', testable(noWeakHolderFallback), {
  valid: [
    {
      filename: READER,
      code: 'declare const cleanHolderWithNameFallback: (s: string) => unknown;\ndeclare const text: string;\nexport const holder = cleanHolderWithNameFallback(text);',
    },
    {
      filename: READER,
      code: 'declare const cleanHolder: (s: string) => unknown;\ndeclare const text: string;\nexport const holder = cleanHolder(text);',
    },
    {
      filename: READER,
      code: 'declare const holderName: (s: string) => unknown;\ndeclare const text: string;\nexport const holder = holderName(text);',
    },
    {
      filename: TEST_FILE,
      code: 'declare const cleanHolder: (s: string) => unknown;\ndeclare const holderName: (s: string) => unknown;\ndeclare const text: string;\nexport const holder = cleanHolder(text) ?? holderName(text);',
    },
  ],
  invalid: [
    {
      filename: READER,
      code: 'declare const cleanHolder: (s: string) => unknown;\ndeclare const holderName: (s: string) => unknown;\ndeclare const text: string;\nexport const holder = cleanHolder(text) ?? holderName(text);',
      errors: [{ messageId: 'weakFallback' }],
    },
    {
      filename: READER,
      code: 'declare const cleanHolder: (s: string) => unknown;\ndeclare const holderName: (s: string) => unknown;\ndeclare const normalizeCase: (s: string) => string;\ndeclare const text: string;\nexport const holder = cleanHolder(text) ?? holderName(normalizeCase(text));',
      errors: [{ messageId: 'weakFallback' }],
    },
    {
      filename: READER,
      code: 'declare const cleanHolder: (s: string) => unknown;\ndeclare const holderName: (s: string) => unknown;\ndeclare const text: string;\nexport const ok = cleanHolder(text) !== null || holderName(text) !== null;',
      errors: [{ messageId: 'weakFallback' }],
    },
    {
      filename: AUDIT,
      code: 'declare const cleanHolder: (s: string) => unknown;\ndeclare const holderName: (s: string) => unknown;\ndeclare const candidate: string;\nexport const parsed = holderName(candidate) ?? cleanHolder(candidate);',
      errors: [{ messageId: 'weakFallback' }],
    },
  ],
});
