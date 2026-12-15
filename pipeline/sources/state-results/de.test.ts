import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  DE_ARCHIVE_URL,
  DE_COLUMNS,
  SOURCE,
  SOURCE_IDS,
  deElections,
  deResults,
  parseDeText,
} from './de.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/de');

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(
  list: readonly ContestTally[],
  name: string,
  party: string | null = null,
): ContestTally {
  const found = list.find((t) => t.contestName === name && t.partyText === party);
  if (found === undefined) throw new Error(`no contest ${name} ${party ?? ''}`);
  return found;
}

function votes(t: ContestTally): [string, string | null, number][] {
  return t.candidates.map((c) => [c.name, c.partyText, c.votes]);
}

describe('de-sos-results parse', () => {
  it('reads a general: an office per contest, county and city offices with their place', async () => {
    const { bytes } = await sample('GE2024.csv');
    const list = await deResults.parse(bytes, '2024-11-05');
    // Hand-checked against the file.
    const mayor = find(list, 'City of Wilmington Mayor');
    expect(mayor).toMatchObject({
      jurisdictionText: 'Wilmington',
      districtText: null,
      electionLabel: '2024 General Election',
      magnitude: null,
      writeInTotal: 0,
    });
    expect(votes(mayor)).toEqual([['JOHN C. CARNEY JR.', 'Democratic Party', 24191]]);
    expect(votes(find(list, 'City of Wilmington City Council Member At-Large'))).toEqual([
      ['ALEXANDER HACKETT', 'Democratic Party', 20871],
      ['JAMES SPADOLA', 'Republican Party', 6802],
      ['LATISHA "TISH" BRACY', 'Democratic Party', 20709],
      ['MARIA D. CABRERA', 'Democratic Party', 19850],
      ['SHAWN DOTTERY', 'Republican Party', 3874],
    ]);
    const sussex = find(list, 'Sussex County Council District 3');
    expect(sussex.jurisdictionText).toBe('Sussex');
    expect(votes(sussex)).toEqual([
      ['JANE GRUENEBAUM', 'Democratic Party', 20617],
      ['MARK SCHAEFFER', 'Republican Party', 17062],
    ]);
    expect(find(list, 'Kent County Levy Court District 1').jurisdictionText).toBe('Kent');
    // A state office has no one place.
    expect(find(list, 'Governor').jurisdictionText).toBeNull();
  });

  it('reads a primary: each party’s contest of an office on its own', async () => {
    const { bytes } = await sample('PR2020.csv');
    const list = await deResults.parse(bytes, '2020-09-15');
    const senateD = find(list, 'U.S. Senator', 'Democratic');
    expect(senateD).toMatchObject({
      jurisdictionText: null,
      electionLabel: '2020 State Primary Election',
    });
    expect(votes(senateD)).toEqual([
      ['CHRISTOPHER A. COONS', 'Democratic', 87332],
      ['JESSICA SCARANE', 'Democratic', 32547],
    ]);
    expect(votes(find(list, 'U.S. Senator', 'Republican'))).toEqual([
      ['JAMES "JIM" DEMARTINO', 'Republican', 23266],
      ['LAUREN WITZKE', 'Republican', 30702],
    ]);
    const mayor = find(list, 'Wilmington City Mayor', 'Democratic');
    expect(mayor.jurisdictionText).toBe('Wilmington');
    expect(votes(mayor)).toEqual([
      ['JUSTEN WRIGHT', 'Democratic', 3076],
      ['MICHAEL S. PURZYCKI', 'Democratic', 6136],
      ['VELDA JONES-POTTER', 'Democratic', 5096],
    ]);
  });

  it('a presidential primary is a primary, read on the date it was held', async () => {
    const { bytes } = await sample('PP2020.csv');
    // The file's rows keep the date first set (April 28); the archive's is July 7.
    const list = await deResults.parse(bytes, '2020-07-07');
    expect(list.map((t) => [t.contestName, t.partyText, t.candidates.length])).toEqual([
      ['President', 'Democratic', 3],
      ['President', 'Republican', 2],
    ]);
  });

  it('a file holding earlier elections is read for the date’s rows only', async () => {
    const { bytes } = await sample('PR2026.csv');
    const primary = await deResults.parse(bytes, '2026-09-15');
    expect(primary.map((t) => [t.contestName, t.partyText, t.electionLabel])).toEqual([
      ['State Representative District 3', 'Democratic Party', '2026 Primary Election'],
      ['State Representative District 32', 'Democratic Party', '2026 Primary Election'],
    ]);
    expect(primary[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['BRANDEN FLETCHER-DOMINGUEZ', 875],
      ['JOSUE O. ORTEGA', 330],
      ['LADONNA GRAHAM', 152],
      ['YOLANDA M. MCCOY', 669],
    ]);
    // A school board election of May: each district a contest of its election.
    const board = await deResults.parse(bytes, '2023-05-09');
    expect(
      board.map((t) => [
        t.contestName,
        t.electionLabel,
        t.partyText,
        t.candidates.map((c) => [c.name, c.votes]),
      ]),
    ).toEqual([
      [
        'District A',
        'Red Clay Consolidated School Board Election',
        null,
        [
          ['AJE ENGLISH-WYNN', 2616],
          ['JOHN SHULLI', 1973],
        ],
      ],
      [
        'District D',
        'Red Clay Consolidated School Board Election',
        null,
        [
          ['CARLUCCI COELHO', 1925],
          ['JOSE MATTHEWS', 2741],
        ],
      ],
    ]);
    // A date the file does not hold, in a file of several dates, has no rows.
    await expect(deResults.parse(bytes, '2020-07-07')).resolves.toEqual([]);
  });

  it('an unknown header or a broken file fails', async () => {
    const text = decodeText((await sample('PP2020.csv')).bytes);
    const date = '2020-07-07';
    expect(() => parseDeText(text.replace('"office"', '"contest"'), date)).toThrow(
      ResultsFormatError,
    );
    expect(() => parseDeText(`${text}"President","A\n`, date)).toThrow(ResultsFormatError);
    expect(text.split('\n')[0]?.replaceAll('"', '').split(',')).toEqual(DE_COLUMNS);
  });
});

describe('de-sos-results archive and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['de-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'de-sos-results',
      state: 'DE',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 1,
    });
  });

  it('lists the elections whose report has a CSV beside it', async () => {
    const elections = deElections(decodeText((await sample('election_archive.html')).bytes));
    expect(elections).toContainEqual({
      date: '2024-11-05',
      csvUrl: 'https://elections.delaware.gov/reports/GE2024.csv',
    });
    // The presidential primary's date is the archive's, not the file's.
    expect(elections).toContainEqual({
      date: '2020-07-07',
      csvUrl: 'https://elections.delaware.gov/reports/PP2020.csv',
    });
    expect(elections).toContainEqual({
      date: '2026-11-03',
      csvUrl: 'https://elections.delaware.gov/results/enr/GE2026.csv',
    });
    // 2018 and the special elections have HTML pages and PDF reports only.
    expect(elections.map((e) => e.date)).not.toContain('2018-11-06');
    expect(elections.map((e) => e.date)).not.toContain('2025-08-05');
  });

  it('lists the dates and downloads a date’s CSV', async () => {
    const archive = await sample('election_archive.html');
    const general = await sample('GE2024.csv');
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === DE_ARCHIVE_URL)
        return { kind: 'body', contentType: 'text/html', body: archive.bytes };
      if (url === general.url)
        return { kind: 'body', contentType: 'text/csv', body: general.bytes };
      return undefined;
    });
    expect(await deResults.listDates(ctx)).toEqual([
      '2020-07-07',
      '2020-09-15',
      '2020-11-03',
      '2022-09-13',
      '2022-11-08',
      '2024-09-10',
      '2024-11-05',
      '2026-09-15',
      '2026-11-03',
    ]);
    expect(await deResults.fetchDate(ctx, '2024-11-05', null)).toMatchObject({
      date: '2024-11-05',
      url: general.url,
    });
    // The 2026 general's CSV is not published yet.
    expect(await deResults.fetchDate(ctx, '2026-11-03', null)).toBeNull();
    expect(await deResults.fetchDate(ctx, '2018-11-06', null)).toBeNull();
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', DE_ARCHIVE_URL],
      ['download', general.url],
      ['download', 'https://elections.delaware.gov/results/enr/GE2026.csv'],
    ]);
  });
});
