import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import { LA_RESULTS_HEADER, laResults, laWorkbookUrl } from './la.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/la');
const DATE = '2026-06-27';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function find(list: readonly ContestTally[], name: string, jurisdiction: string): ContestTally {
  const found = list.find((t) => t.contestName === name && t.jurisdictionText === jurisdiction);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

describe('la-results', () => {
  it('reads the saved file', async () => {
    const list = await laResults.parse(bytes('election-results-2026-06-27.xlsx'), DATE);
    // The by-precinct multi-parish sheet repeats its by-parish twin and is not read again.
    expect(list).toHaveLength(134);
    // Hand-checked against the Jackson sheet's Total Votes row; (NOPTY) is no party label.
    expect(find(list, 'Sheriff', 'Jackson')).toEqual({
      contestName: 'Sheriff',
      jurisdictionText: 'Jackson',
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: null,
      candidates: [
        { name: 'Brent Barnett', partyText: 'REP', votes: 3156, writeIn: false },
        { name: 'Israel Smith', partyText: null, votes: 1202, writeIn: false },
      ],
      writeInTotal: 0,
    });
  });

  it('a municipal office takes its municipality as the jurisdiction', async () => {
    const list = await laResults.parse(bytes('election-results-2026-06-27.xlsx'), DATE);
    const mayor = find(list, 'Mayor', 'City of Tallulah');
    expect(mayor.districtText).toBe('City of Tallulah');
    expect(mayor.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Gloria Owens Hayden', 708],
      ['Yvonne Lewis', 768],
    ]);
  });

  it('an unknown header fails', async () => {
    // A made-up workbook whose sheets open with other rows than the Secretary of State's.
    const workbook = await writeXlsx([
      {
        name: 'Multi-Parish(Parish)',
        rows: [
          [null, 'Fixture Results'],
          [null, 'Election Results'],
          [null, `Election Date: ${DATE}`],
        ],
      },
      { name: 'Multi-Parish(Precinct)', rows: [[null, 'Fixture Results']] },
    ]);
    await expect(laResults.parse(workbook, DATE)).rejects.toThrow(ResultsFormatError);
  });

  it('a workbook of another date fails', async () => {
    await expect(
      laResults.parse(bytes('election-results-2026-06-27.xlsx'), '2026-05-16'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a workbook in the plain form reads the same way', async () => {
    // Made-up rows in the layout of the saved file, written with shared strings and no prefixes.
    const workbook = await writeXlsx([
      {
        name: 'Multi-Parish(Parish)',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${DATE}`],
          [],
          ['District Judge -- Fixture Judicial District'],
          [null, 'Alex Fixture (DEM)', 'Blair Fixture (REP)'],
          ['Total Votes', 30, 20],
          ['Fixture', 30, 20],
        ],
      },
      {
        name: 'Multi-Parish(Precinct)',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${DATE}`],
        ],
      },
    ]);
    const [judge] = await laResults.parse(workbook, DATE);
    expect(judge).toMatchObject({
      contestName: 'District Judge',
      districtText: 'Fixture Judicial District',
      jurisdictionText: 'Fixture',
    });
    expect(judge?.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Alex Fixture', 'DEM', 30],
      ['Blair Fixture', 'REP', 20],
    ]);
  });

  it('malformed file', async () => {
    await expect(
      laResults.parse(bytes('election-results-2026-06-27-truncated.xlsx'), DATE),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('extracts closed-primary party from workbook qualifiers without altering open contests', async () => {
    const list = await laResults.parse(bytes('election-results-2026-06-27.xlsx'), DATE);
    const demSen = list.find(
      (t) => t.contestName === 'U. S. Senator' && t.districtText === 'Democratic Party',
    );
    const repSen = list.find(
      (t) => t.contestName === 'U. S. Senator' && t.districtText === 'Republican Party',
    );
    const repPsc = list.find(
      (t) => t.contestName === 'PSC' && t.districtText === 'District 1 - Republican Party',
    );
    expect(demSen?.partyText).toBe('DEM');
    expect(repSen?.partyText).toBe('REP');
    expect(repPsc?.partyText).toBe('REP');
    expect(find(list, 'Sheriff', 'Jackson').partyText).toBeNull();
  });

  it('strips seat-count notes from municipal qualifiers without adding the parish name and supports local-only parish runoff workbooks', async () => {
    const runoffDate = '2026-12-12';
    const workbook = await writeXlsx([
      {
        name: 'St. Tammany',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${runoffDate}`],
          [],
          ['Aldermen -- Town of Abita Springs (5 to be elected)'],
          [null, 'Alex Winner (REP)', 'Blair Runner (DEM)'],
          ['Total Votes', 420, 310],
          ['Precinct 1', 420, 310],
        ],
      },
    ]);
    const [contest] = await laResults.parse(workbook, runoffDate);
    expect(contest).toMatchObject({
      contestName: 'Aldermen',
      districtText: 'Town of Abita Springs',
      jurisdictionText: 'Town of Abita Springs',
      magnitude: 5,
    });
    expect(laResults.parserVersion).toBe(5);
  });

  it('the workbook URL is the one the results page builds', () => {
    expect(laWorkbookUrl(DATE)).toBe(
      'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20260627/Election+Results+(06-27-2026).xlsx',
    );
    expect(laResults.status).toBe('export');
  });

  it('reads parish-only local runoff workbooks (e.g. December 2026) and extracts vote-for magnitude', async () => {
    const runoffDate = '2026-12-12';
    const workbook = await writeXlsx([
      {
        name: 'Acadia',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${runoffDate}`],
          [],
          ['Aldermen (Vote for 2) -- Town of Iota'],
          [null, 'Alex Guide (REP)', 'Blair Guide (DEM)', 'Casey Guide (NOPTY)'],
          ['Total Votes', 410, 390, 200],
          ['Precinct 1', 410, 390, 200],
        ],
      },
    ]);
    const parsed = await laResults.parse(workbook, runoffDate);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      contestName: 'Aldermen (Vote for 2)',
      jurisdictionText: 'Town of Iota',
      magnitude: 2,
    });
  });

  it('strips "(N to be elected)" from municipal qualifiers (e.g. Abita Springs) and bumps parserVersion to 5', async () => {
    expect(laResults.parserVersion).toBe(5);
    const electionDate = '2026-11-03';
    const workbook = await writeXlsx([
      {
        name: 'St. Tammany',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${electionDate}`],
          [],
          ['Aldermen -- Town of Abita Springs (5 to be elected)'],
          [
            null,
            'Alice One (REP)',
            'Blair Two (REP)',
            'Casey Three (DEM)',
            'Devon Four (NOPTY)',
            'Ellis Five (REP)',
            'Frank Six (DEM)',
          ],
          ['Total Votes', 600, 580, 560, 540, 520, 200],
          ['Precinct 1', 600, 580, 560, 540, 520, 200],
        ],
      },
    ]);
    const parsed = await laResults.parse(workbook, electionDate);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      contestName: 'Aldermen',
      districtText: 'Town of Abita Springs',
      jurisdictionText: 'Town of Abita Springs',
      magnitude: 5,
    });
  });
});
