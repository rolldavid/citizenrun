import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';
import {
  WA_RESULTS_COLUMNS,
  allCountiesCsvUrl,
  parseWaText,
  waExportPageUrl,
  waResults,
} from './wa.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/wa');

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function race(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no race ${name}`);
  return found;
}

describe('wa-results parse', () => {
  it('reads the saved file', async () => {
    const list = await waResults.parse(bytes('20250805_AllCounties.csv'), '2025-08-05');
    expect(list).toHaveLength(303);
    // Hand-checked against the file.
    const sheriff = race(list, 'Wahkiakum County Sheriff');
    expect(sheriff).toMatchObject({
      jurisdictionText: 'Wahkiakum',
      magnitude: null,
      writeInTotal: 4,
    });
    expect(sheriff.candidates.map((c) => [c.name, c.votes, c.writeIn])).toEqual([
      ['John Mason', 1454, false],
      ['Josh Grasseth', 259, false],
    ]);
    // A district in two counties: Adams's and Whitman's rows are one race.
    const levy = race(
      list,
      'LAMONT SCHOOL DISTRICT - 264 Replacement Educational Programs and Operation Levy',
    );
    expect(levy.jurisdictionText).toBeNull();
    expect(levy.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Levy No', 16],
      ['Levy Yes', 29],
    ]);
  });

  it('an aggregated write-in line is no candidate', async () => {
    const list = await waResults.parse(bytes('20250805_AllCounties.csv'), '2025-08-05');
    expect(list.some((t) => t.candidates.some((c) => c.name === 'WRITE-IN'))).toBe(false);
  });

  it('a party preference is read without its parentheses', async () => {
    const list = await waResults.parse(bytes('20250805_AllCounties.csv'), '2025-08-05');
    const labels = new Set(list.flatMap((t) => t.candidates.map((c) => c.partyText)));
    expect(labels).toContain('Prefers Democratic Party');
    expect(labels).toContain('States No Party Preference');
  });

  it('an unknown header fails', () => {
    const text = decodeText(bytes('20250805_AllCounties.csv')).replace('"Race"', '"Contest"');
    expect(() => parseWaText(text)).toThrow(ResultsFormatError);
  });

  it('malformed file', async () => {
    await expect(
      waResults.parse(bytes('20250805_AllCounties-truncated.csv'), '2025-08-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('the header is the saved file’s', () => {
    const [header] = decodeText(bytes('20250805_AllCounties.csv')).split(/\r?\n/);
    expect(header?.replaceAll('"', '').split(',')).toEqual(WA_RESULTS_COLUMNS);
  });
});

describe('wa-results export page', () => {
  it('finds the All Counties CSV link', () => {
    const page = waExportPageUrl('2025-08-05');
    expect(page).toBe('https://results.vote.wa.gov/results/20250805/export.html');
    expect(allCountiesCsvUrl(decodeText(bytes('export-20250805.html')), page)).toBe(
      'https://results.vote.wa.gov/results/20250805/export/20250805_AllCounties.csv',
    );
  });

  it('a page without the link gives none', () => {
    expect(
      allCountiesCsvUrl(
        '<html><body><p>Not found</p></body></html>',
        waExportPageUrl('2026-11-03'),
      ),
    ).toBeNull();
  });
});
