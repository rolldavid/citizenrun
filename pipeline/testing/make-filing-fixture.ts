// Cuts a candidate-list fixture from a local copy of an archived list (TC-17): the header and at
// most 20 data rows in file order, every listed contact column overwritten with a synthetic value,
// and a sidecar `<name>.meta.json` with the original's hash and the transformations. The `--in`
// copy is read from outside the repository and never written anywhere.
//
// pnpm --filter @citizenrun/pipeline exec tsx testing/make-filing-fixture.ts --in <local copy>
//   --out <fixture path> --url <source url> --rows <1-based data row numbers, at most 20>
//   --contact-columns <header names, comma-separated> [--fetched-at <ISO instant>]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'csv-parse/sync';
import { repoRoot } from '../lib/paths.ts';

/** The synthetic values of TC-17. */
export const FIXTURE_ADDRESS = '123 Fixture St, Testville, ZZ 00000';
export const FIXTURE_PHONE = '555-0100';
export const FIXTURE_EMAIL = 'fixture@example.test';
export const MAX_FIXTURE_ROWS = 20;

/** A cut the script refuses: the message names the problem, never a value of the list. */
export class FixtureCutError extends Error {
  override readonly name = 'FixtureCutError';
}

/** The synthetic value of a contact column: an email or phone column by its name, else the address. */
export function contactValue(column: string): string {
  if (/e-?mail/i.test(column)) {
    return FIXTURE_EMAIL;
  }
  if (/phone|tel|fax|cell/i.test(column)) {
    return FIXTURE_PHONE;
  }
  return FIXTURE_ADDRESS;
}

function quote(field: string): string {
  return /[",\r\n]/.test(field) || field !== field.trim()
    ? `"${field.replaceAll('"', '""')}"`
    : field;
}

/**
 * The cut file: the header and the listed data rows (1-based, in file order), each contact column of
 * the kept rows overwritten; fields quoted RFC 4180 style only where needed, the input's line end.
 */
export function cutFilingFixture(input: {
  body: string;
  rows: readonly number[];
  contactColumns: readonly string[];
}): { body: string; transformations: string[] } {
  if (input.rows.length === 0 || input.rows.length > MAX_FIXTURE_ROWS) {
    throw new FixtureCutError(`keep 1 to ${String(MAX_FIXTURE_ROWS)} rows`);
  }
  if (
    new Set(input.rows).size !== input.rows.length ||
    input.rows.some((n) => !Number.isInteger(n) || n < 1)
  ) {
    throw new FixtureCutError('row numbers are distinct whole numbers from 1');
  }
  const text = input.body.startsWith('﻿') ? input.body.slice(1) : input.body;
  let records: string[][];
  try {
    // A quote inside an unquoted field (a nickname) is kept as written.
    records = parse(text, { relax_column_count: false, relax_quotes: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FixtureCutError('the file is not a CSV the cutter reads');
  }
  const [header, ...data] = records;
  if (header === undefined) {
    throw new FixtureCutError('the file has no header');
  }
  const indexes = input.contactColumns.map((column) => {
    const index = header.indexOf(column);
    if (index === -1) {
      throw new FixtureCutError('a contact column is not in the header');
    }
    return index;
  });
  const wanted = [...input.rows].sort((a, b) => a - b);
  const kept = wanted.map((n) => {
    const record = data[n - 1];
    if (record === undefined) {
      throw new FixtureCutError(`the file has ${String(data.length)} data rows`);
    }
    const copy = [...record];
    for (const index of indexes) {
      copy[index] = contactValue(header[index] ?? '');
    }
    return copy;
  });
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = [header, ...kept].map((record) => record.map(quote).join(','));
  return {
    body: `${lines.join(eol)}${eol}`,
    transformations: [
      `kept the header line and data rows ${wanted.join(', ')} of ${String(data.length)}, in file order`,
      ...input.contactColumns.map(
        (column) => `column ${column} overwritten with ${contactValue(column)} in every kept row`,
      ),
    ],
  };
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.csv': 'text/csv',
  '.txt': 'text/plain',
};

/** True when `path` lies inside a `__fixtures__` folder. */
function insideFixtures(path: string): boolean {
  const parent = dirname(path);
  const real = existsSync(parent) ? realpathSync(parent) : parent;
  return real.split(sep).includes('__fixtures__');
}

/** The download time: `--fetched-at`, else the archiver sidecar beside the copy (`<name>.json`). */
function fetchedAtOf(input: string, given: string | undefined): string {
  if (given !== undefined) {
    return given;
  }
  const sidecar = join(dirname(input), `${basename(input, extname(input))}.json`);
  if (existsSync(sidecar)) {
    const value: unknown = JSON.parse(readFileSync(sidecar, 'utf8'));
    if (
      value !== null &&
      typeof value === 'object' &&
      'fetched_at' in value &&
      typeof value.fetched_at === 'string'
    ) {
      return value.fetched_at;
    }
  }
  throw new FixtureCutError('give --fetched-at, or keep the archived sidecar beside the copy');
}

function main(argv: readonly string[]): number {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      in: { type: 'string' },
      out: { type: 'string' },
      url: { type: 'string' },
      rows: { type: 'string' },
      'contact-columns': { type: 'string' },
      'fetched-at': { type: 'string' },
    },
    strict: true,
  });
  const { in: input, out, url, rows } = values;
  const contact = values['contact-columns'];
  if (
    input === undefined ||
    out === undefined ||
    url === undefined ||
    rows === undefined ||
    contact === undefined
  ) {
    throw new FixtureCutError('--in, --out, --url, --rows and --contact-columns are required');
  }
  const target = resolve(out);
  if (!insideFixtures(target)) {
    throw new FixtureCutError('--out must be inside a __fixtures__ folder');
  }
  const fromRoot = relative(realpathSync(repoRoot()), realpathSync(resolve(input)));
  if (!fromRoot.startsWith('..') && !isAbsolute(fromRoot)) {
    // The uncut list holds personal data and stays outside the repository.
    throw new FixtureCutError('--in must be a copy outside the repository');
  }
  const original = readFileSync(input);
  const cut = cutFilingFixture({
    body: original.toString('utf8'),
    rows: rows.split(',').map((n) => Number(n.trim())),
    contactColumns: contact
      .split(',')
      .map((column) => column.trim())
      .filter((column) => column !== ''),
  });
  const bytes = Buffer.from(cut.body, 'utf8');
  writeFileSync(target, bytes);
  const meta = {
    url,
    fetchedAt: fetchedAtOf(input, values['fetched-at']),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    contentType: CONTENT_TYPES[extname(target)] ?? 'application/octet-stream',
    originalSha256: createHash('sha256').update(original).digest('hex'),
    transformations: cut.transformations,
  };
  const metaPath = join(dirname(target), `${basename(target, extname(target))}.meta.json`);
  writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
  process.stdout.write(
    `wrote ${String(cut.transformations.length)} transformations to ${basename(metaPath)}\n`,
  );
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'failed'}\n`);
    process.exitCode = 2;
  }
}
