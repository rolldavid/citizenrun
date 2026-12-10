// Test support of the Form 3L stage: the made-up filings, links and earmarked rows under
// pipeline/money/__fixtures__/form3l/, read as the stage reads them. Imported by tests only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BFinanceFilerLinkSchema, BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { repoRoot } from '../lib/paths.ts';
import { readFilingHeader } from '../sources/fec-raw/header.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { readFiling } from '../sources/fec-raw/reader.ts';
import { form3lCacheLineOf } from './form3l.ts';
import type { Form3lFiling } from './form3l.ts';
import { cycleOfDate } from './period.ts';
import type { BFinanceFilerLink, BMoneyReceipt } from './types.ts';

export const FORM3L_FIXTURES = join(repoRoot(), 'pipeline', 'money', '__fixtures__', 'form3l');
export const RAW_FIXTURES = join(repoRoot(), 'pipeline', 'sources', 'fec-raw', '__fixtures__');

export const RECIPIENT = 'C99999101';
export const LEADERSHIP_PAC = 'C99999102';
export const PERSON = 'bioguide:Z000001';
export const READ_AT = '2026-12-04T12:00:00.000Z';

export const mapping = loadFecMapping(repoRoot());

/** The bytes of a fixture file of the Form 3L folder, or of the raw-filing folder. */
export function fixtureBytes(name: string, dir = FORM3L_FIXTURES): Uint8Array {
  return new Uint8Array(readFileSync(join(dir, name)));
}

/** A Form 3L file read as the stage reads it, with the file number the test gives it. */
export function filingOf(
  name: string,
  fileNumber: number,
  opts: { recipient?: string; dir?: string } = {},
): Form3lFiling {
  const bytes = fixtureBytes(name, opts.dir);
  const header = readFilingHeader(bytes, mapping);
  if ('error' in header) throw new Error(`header of ${name}: ${header.error}`);
  const read = readFiling(bytes, mapping, { fileNumber, lines: ['SA3L'] });
  if (read.kind !== 'ok') throw new Error(`read of ${name}: ${read.reason}`);
  const line = form3lCacheLineOf(fileNumber, header, read.rows, READ_AT);
  if (line === null) throw new Error(`no coverage in ${name}`);
  return {
    ...line,
    recipientCommitteeId: opts.recipient ?? RECIPIENT,
    cycle: cycleOfDate(line.coverage_through),
  };
}

export function fixtureLinks(): BFinanceFilerLink[] {
  return z
    .array(BFinanceFilerLinkSchema)
    .parse(JSON.parse(readFileSync(join(FORM3L_FIXTURES, 'zz-links.json'), 'utf8')) as unknown);
}

export function fixtureEarmarked(): BMoneyReceipt[] {
  return z
    .array(BMoneyReceiptSchema)
    .parse(JSON.parse(readFileSync(join(FORM3L_FIXTURES, 'zz-earmarked.json'), 'utf8')) as unknown);
}

/** The file numbers the tests give the made-up filings. */
export const FILE_NUMBERS = {
  'zz-four-lobbyists.fec': 1_000_001,
  'zz-five-lobbyists.fec': 1_000_002,
  'zz-three-lobbyists-q1.fec': 1_000_003,
  'zz-three-lobbyists-q2.fec': 1_000_004,
  'zz-semiannual-and-quarterly-semiannual.fec': 1_000_005,
  'zz-semiannual-and-quarterly-quarterly.fec': 1_000_006,
  'zz-semiannual-and-quarterly-overlap-a.fec': 1_000_007,
  'zz-semiannual-and-quarterly-overlap-b.fec': 1_000_008,
  'zz-amendment-original.fec': 1_000_009,
  'zz-amendment-amended.fec': 1_000_010,
  'zz-form3l-two-spellings.fec': 1_000_011,
  'zz-form3l-two-spellings-q2.fec': 1_000_012,
  'zz-leadership-pac.fec': 1_000_013,
} as const;

export type Form3lFixtureName = keyof typeof FILE_NUMBERS;

/** A made-up filing of the folder by name, with its file number. */
export function made(name: Form3lFixtureName, recipient?: string): Form3lFiling {
  return filingOf(name, FILE_NUMBERS[name], recipient === undefined ? {} : { recipient });
}
