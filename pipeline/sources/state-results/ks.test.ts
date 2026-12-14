import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import { KS_RESULTS_URL, SOURCE, SOURCE_IDS, ksPrimaryDay, ksTotalsFiles } from './ks.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-1/ks');
const GENERAL =
  'https://sos.ks.gov/elections/24elec/2024-General-Election-Official-Vote-Totals.pdf';
const PRIMARY = 'https://sos.ks.gov/elections/24elec/2024-Primary-Official-Vote-Totals.pdf';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function contests(list: readonly ContestTally[], name: string): ContestTally[] {
  return list.filter((t) => t.contestName === name);
}

function votes(tally: ContestTally | undefined): [string, string | null, number][] {
  return (tally?.candidates ?? []).map((c) => [c.name, c.partyText, c.votes]);
}

/** A one-page PDF in the layout of the Official Vote Totals: a title, the header, then lines. */
async function layoutPdf(
  title: string,
  lines: readonly (readonly string[])[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  const at = [110, 146, 399, 450];
  page.drawText(title, { x: 233, y: 721, size: 9, font });
  ['Race', 'Candidate', 'Votes', 'Percent'].forEach((text, i) => {
    page.drawText(text, { x: at[i] ?? 0, y: 674, size: 9, font });
  });
  lines.forEach((cells, row) => {
    const y = 656 - row * 16;
    if (cells.length === 1) {
      page.drawText(cells[0] ?? '', { x: 110, y, size: 9, font });
      return;
    }
    cells.forEach((text, i) => {
      page.drawText(text, { x: at[i + 1] ?? 0, y, size: 9, font });
    });
  });
  return doc.save();
}

describe('ks-sos-results source', () => {
  it('is an export resolved through the inventory, certified by its title', () => {
    expect(SOURCE_IDS).toEqual(['ks-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'ks-sos-results',
      state: 'KS',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Official Vote Totals',
    });
  });
});

describe('ks-sos-results parse', () => {
  it('a general election’s totals, hand-checked against the PDF', async () => {
    const list = await SOURCE.parse(
      bytes('2024-General-Election-Official-Vote-Totals.pdf'),
      '2024-11-05',
    );
    expect(list).toHaveLength(355);
    const [president] = contests(list, 'President / Vice President');
    expect(president).toMatchObject({
      partyText: null,
      jurisdictionText: null,
      electionLabel: '2024 General Election',
      magnitude: null,
    });
    expect(votes(president)).toEqual([
      ['Chase Oliver / Mike ter Maat', 'L', 7_614],
      ['Donald J. Trump / JD Vance', 'R', 758_802],
      ['Kamala D. Harris / Tim Walz', 'D', 544_853],
      ['Robert F. Kennedy Jr./ Nicole Shanahan', 'i', 16_322],
    ]);
    // A retention race: its choices are YES and NO.
    expect(votes(contests(list, 'District Court Judge 8-2')[0])).toEqual([
      ['NO', null, 5_050],
      ['YES', null, 17_688],
    ]);
    // The first page's last race, at the page's foot.
    expect(votes(contests(list, 'Kansas Senate 7')[0])).toEqual([
      ['Dave Dannov', 'R', 16_085],
      ['Ethan Corson', 'D', 29_014],
    ]);
  });

  it('a primary’s race is one contest per party', async () => {
    const list = await SOURCE.parse(bytes('2024-Primary-Official-Vote-Totals.pdf'), '2024-08-06');
    const house = contests(list, 'United States House of Representatives 2');
    expect(house.map((t) => t.partyText)).toEqual(['D', 'R']);
    expect(house[0]?.electionLabel).toBe('2024 Primary Election');
    expect(votes(house[0])).toEqual([
      ['Matt Kleinmann', 'D', 12_670],
      ['Nancy Boyda', 'D', 13_571],
    ]);
    expect(votes(house[1])).toEqual([
      ['Chad Young', 'R', 3_412],
      ['Derek Schmidt', 'R', 34_971],
      ['Jeff Kahrs', 'R', 11_634],
      ['Michael A. Ogle', 'R', 2_858],
      ['Shawn Tiffany', 'R', 13_013],
    ]);
  });

  it('a file whose title names another election is refused', async () => {
    await expect(
      SOURCE.parse(bytes('2024-General-Election-Official-Vote-Totals.pdf'), '2020-11-03'),
    ).rejects.toThrow(ResultsFormatError);
    await expect(
      SOURCE.parse(bytes('2024-Primary-Official-Vote-Totals.pdf'), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a date that is neither the primary nor the general is refused', async () => {
    await expect(
      SOURCE.parse(bytes('2024-General-Election-Official-Vote-Totals.pdf'), '2024-03-19'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('bytes that are not a PDF are refused', async () => {
    await expect(
      SOURCE.parse(new Uint8Array(Buffer.from('Race,Votes\n', 'utf8')), '2024-11-05'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a line of another shape, or a retention race naming two judges, is refused', async () => {
    const title = '2024 General Election';
    const good = await layoutPdf(title, [['Fixture Race 1'], ['R-Fixture One', '10', '100.00%']]);
    expect(votes((await SOURCE.parse(good, '2024-11-05'))[0])).toEqual([['Fixture One', 'R', 10]]);
    const stray = await layoutPdf(title, [['Fixture Race 1'], ['Fixture One', 'ten']]);
    await expect(SOURCE.parse(stray, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    const twoJudges = await layoutPdf(title, [
      ['Fixture Judge 1'],
      ['Fixture One - "YES"', '10', '50.00%'],
      ['Fixture Two - "NO"', '10', '50.00%'],
    ]);
    await expect(SOURCE.parse(twoJudges, '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });
});

describe('ks-sos-results page', () => {
  it('lists each primary and general file by its date, never the presidential primary', () => {
    const files = ksTotalsFiles(decodeText(bytes('election-results.html')), KS_RESULTS_URL);
    expect(files.get('2024-11-05')).toBe(GENERAL);
    expect(files.get('2024-08-06')).toBe(PRIMARY);
    expect(files.get('2018-11-06')).toBe(
      'https://sos.ks.gov/elections/18elec/2018_General_Election_Official_Votes_Cast.pdf',
    );
    expect(files.has('2024-03-19')).toBe(false);
    expect([...files.values()].some((url) => /Presidential/u.test(url))).toBe(false);
  });

  it('the primary is the first Tuesday of August', () => {
    expect(ksPrimaryDay(2024)).toBe('2024-08-06');
    expect(ksPrimaryDay(2022)).toBe('2022-08-02');
    expect(ksPrimaryDay(2026)).toBe('2026-08-04');
  });
});

describe('ks-sos-results fetch', () => {
  const bodies = {
    [KS_RESULTS_URL]: bytes('election-results.html'),
    [GENERAL]: bytes('2024-General-Election-Official-Vote-Totals.pdf'),
  };

  it('downloads a date’s file found on the results page', async () => {
    const { ctx, fetcher } = tableContext(bodies);
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({ date: '2024-11-05', url: GENERAL });
    expect(fetcher.calls.map((c) => [c.url, c.class, c.state])).toEqual([
      [KS_RESULTS_URL, 'adapter', 'KS'],
      [GENERAL, 'adapter', 'KS'],
    ]);
  });

  it('lists the page’s dates, and a date it lacks fetches nothing more', async () => {
    const { ctx, fetcher } = tableContext(bodies);
    expect(await SOURCE.listDates(ctx)).toContain('2022-08-02');
    expect(await SOURCE.fetchDate(ctx, '2025-11-04', null)).toBeNull();
    expect(fetcher.calls.map((c) => c.url)).toEqual([KS_RESULTS_URL, KS_RESULTS_URL]);
  });
});
