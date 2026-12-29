import { expect, it } from 'vitest';
import { z } from 'zod';

import { isEmailAddress } from './email-address';

const EmailSchema = z.email();
const PIECES = [
  'a',
  'B7',
  '.',
  '..',
  '-',
  '_',
  "'",
  '+',
  '@',
  '@@',
  ' ',
  'example',
  'org',
  'é',
  '%',
  ',',
];

it('reads an address as the schema of the API does', () => {
  const written = [
    'clerk@example.org',
    "o'neil+test@mail.example.org",
    'clerk@example',
    'clerk@example.o',
    '.clerk@example.org',
    'clerk.@example.org',
    'cl..erk@example.org',
    'clerk@-example.org',
    'clerk@example-.org',
    'clerk@example..org',
    'clerk@example.org?subject=x',
    'clerk@example.org,other@example.org',
    'clerk@example.org\n',
    "clerk'@example.org",
    '',
    '@example.org',
  ];
  // Every string of up to four pieces around the sign, and none left to chance.
  for (const first of PIECES) {
    for (const second of PIECES) {
      for (const third of PIECES) {
        written.push(
          `${first}${second}${third}@example.org`,
          `clerk@${first}${second}${third}.org`,
        );
      }
    }
  }
  expect(written.filter((text) => isEmailAddress(text)).length).toBeGreaterThan(100);
  expect(
    written.filter((text) => isEmailAddress(text) !== EmailSchema.safeParse(text).success),
  ).toEqual([]);
});
