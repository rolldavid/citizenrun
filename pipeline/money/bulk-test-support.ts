// Test support of the bulk readers: the saved excerpts under pipeline/sources/fec/__fixtures__/,
// read through their sidecars, and the checks every reader test shares. Imported by tests only.
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { STREET_ADDRESS } from '@citizenrun/shared';
import { loadSources } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { readSavedSample } from '../testing/saved-sample.ts';

export const FEC_FIXTURES = join(repoRoot(), 'pipeline', 'sources', 'fec', '__fixtures__');

/** A saved excerpt's text; its sidecar's hash is checked. A `zz-` made-up file has no sidecar. */
export async function fixtureText(name: string): Promise<string> {
  if (name.startsWith('zz-')) {
    const { readFile } = await import('node:fs/promises');
    return readFile(join(FEC_FIXTURES, name), 'utf8');
  }
  return Buffer.from((await readSavedSample(join(FEC_FIXTURES, name))).bytes).toString('utf8');
}

/** The lines of a text as an async source, the shape the pipe readers take. */
export function linesOf(text: string): AsyncIterable<string> {
  return Readable.from(text.split('\n'), { objectMode: true }) as AsyncIterable<string>;
}

/** A text as a stream, the shape `csvRecords` takes. */
export function bodyOf(text: string): Readable {
  return Readable.from([Buffer.from(text, 'utf8')]);
}

export async function collect<T>(rows: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of rows) {
    out.push(row);
  }
  return out;
}

/** The verified field list of a dataset in data/sources.yaml. */
export async function fieldsOf(dataset: string): Promise<string[]> {
  const entry = (await loadSources()).find((candidate) => candidate.id === dataset);
  if (entry?.fields === undefined) {
    throw new Error(`no field list for ${dataset}`);
  }
  return [...entry.fields];
}

/** Every string value of the rows that matches the street-address pattern. */
export function streetAddressesIn(rows: readonly Readonly<Record<string, unknown>>[]): string[] {
  return rows
    .flatMap((row) => Object.values(row))
    .filter((value): value is string => typeof value === 'string' && STREET_ADDRESS.test(value));
}

/** A pipe-delimited text with the last field of its first data line removed. */
export function withShortFirstLine(text: string): string {
  const [first = '', ...rest] = text.split('\n');
  return [first.split('|').slice(0, -1).join('|'), ...rest].join('\n');
}

/** A CSV text whose header names `column` as `renamed`. */
export function withRenamedColumn(text: string, column: string, renamed: string): string {
  const [header = '', ...rest] = text.split('\n');
  const names = header
    .split(',')
    .map((name) => (name.replaceAll('"', '') === column ? renamed : name));
  return [names.join(','), ...rest].join('\n');
}
