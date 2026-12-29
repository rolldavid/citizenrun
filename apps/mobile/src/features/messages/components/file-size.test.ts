import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { expect, it } from 'vitest';

import { fileSizeText } from './file-size';

const t = createI18n().t as unknown as TFunction;

it('writes a size in kilobytes, and from a million bytes on in megabytes', () => {
  expect([1, 900, 2_345, 999_400].map((bytes) => fileSizeText(bytes, 'en', t))).toEqual([
    '1 KB',
    '1 KB',
    '2 KB',
    '999 KB',
  ]);
  expect([999_600, 1_250_000, 24_960_000].map((bytes) => fileSizeText(bytes, 'en', t))).toEqual([
    '1 MB',
    '1.3 MB',
    '25 MB',
  ]);
});
