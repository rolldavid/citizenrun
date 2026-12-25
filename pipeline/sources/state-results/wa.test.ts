import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';
import {
  WA_JURISDICTION_URL,
  WA_RESULTS_COLUMNS,
  allCountiesCsvUrl,
  parseWaEnhancedData,
  parseWaJurisdiction,
  parseWaText,
  waElectionDataUrl,
  waExportPageUrl,
  waResults,
} from './wa.ts';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';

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

describe('wa-results Enhanced Voting (2026+)', () => {
  const jurisdictionJson = JSON.stringify({
    elections: [
      {
        publicElectionId: '20261103',
        electionDate: '2026-11-03T00:00:00Z',
        name: [{ languageId: 'en', text: '2026 General' }],
      },
      {
        publicElectionId: '20260804',
        electionDate: '2026-08-04T00:00:00Z',
        name: [{ languageId: 'en', text: '2026 Primary' }],
      },
    ],
  });

  const dataJson = (official: boolean) =>
    JSON.stringify({
      jurisdiction: { name: [{ languageId: 'en', text: 'Washington' }] },
      election: {
        name: [{ languageId: 'en', text: '2026 General' }],
        electionDate: '2026-11-03T00:00:00Z',
        isOfficialResults: official,
        isPrimary: false,
      },
      ballotItems: [
        {
          name: [{ languageId: 'en', text: 'Congressional District 1 - U.S. Representative' }],
          voteFor: [{ languageId: 'en', text: 'Vote For 1' }],
          contestType: 'Candidate',
          summaryResults: {
            ballotOptions: [
              {
                name: [{ languageId: 'en', text: 'Fixture Candidate A' }],
                voteCount: 1500,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: [{ languageId: 'en', text: 'Fixture Candidate B' }],
                voteCount: 1200,
                party: { abbreviation: 'REP' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
      ],
    });

  it('lists 2026+ dates, downloads Enhanced Voting JSON, parses tallies, and verifies official flag', async () => {
    const enc = new TextEncoder();
    const { ctx, fetcher } = tableContext({
      [WA_JURISDICTION_URL]: enc.encode(jurisdictionJson),
      [waElectionDataUrl('20261103')]: enc.encode(dataJson(true)),
    });
    expect(parseWaJurisdiction(enc.encode(jurisdictionJson))).toHaveLength(2);
    expect(await waResults.listDates(ctx)).toEqual(['2026-08-04', '2026-11-03']);
    const stored = await waResults.fetchDate(ctx, '2026-11-03', null);
    expect(stored?.url).toBe(waElectionDataUrl('20261103'));
    expect(fetcher.calls.map((c) => c.url)).toEqual([
      WA_JURISDICTION_URL,
      waElectionDataUrl('20261103'),
    ]);
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    const tallies = parseWaEnhancedData(raw ?? new Uint8Array());
    expect(tallies).toHaveLength(1);
    expect(tallies[0]).toMatchObject({
      contestName: 'Congressional District 1 - U.S. Representative',
      electionLabel: '2026 General',
      magnitude: 1,
    });
    if (stored === null || raw === null) throw new Error('expected stored export');
    expect(await waResults.certifiedStored?.(stored, raw)).toBe(true);
    expect(await waResults.certifiedStored?.(stored, enc.encode(dataJson(false)))).toBe(false);
    expect(await waResults.certifiedStored?.(stored, bytes('20250805_AllCounties.csv'))).toBe(
      false,
    );
  });
});
