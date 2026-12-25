import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tableContext } from '../__fixtures__/state-results-1/zz-fetcher.fixtures.ts';
import {
  CA_ELECTIONS_URL,
  CA_RESULTS_COLUMNS,
  SOURCE,
  SOURCE_IDS,
  caCandidatesFileUrl,
  caRows,
  caStatementPages,
  dateOfLabel,
  parseCaRows,
} from './ca.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-1/ca');

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function contest(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

const GENERAL = 'csv-all-candidates-2024-11-05-cut.xlsx';
const PRIMARY = 'csv-all-candidates-updated-2024-03-05-cut.xlsx';
const RECALL = 'csv-candidates-2021-09-14-cut.csv';
const GENERAL_PAGE =
  'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/general-election-nov-5-2024/statement-vote';
const GENERAL_FILE =
  'https://elections.cdn.sos.ca.gov/sov/2024-general/sov/csv-all-candidates.xlsx';

describe('ca-sos-results source', () => {
  it('is an export resolved through the inventory, certified by its Statement of Vote', () => {
    expect(SOURCE_IDS).toEqual(['ca-sos-results']);
    expect(SOURCE).toMatchObject({
      id: 'ca-sos-results',
      state: 'CA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Statement of Vote',
    });
  });
});

describe('ca-sos-results parse', () => {
  it('a general election workbook sums each contest over its counties', async () => {
    const list = await SOURCE.parse(bytes(GENERAL), '2024-11-05');
    expect(list).toHaveLength(13);
    // Hand-checked against the file: Alpine's and Sacramento's rows.
    const president = contest(list, 'President');
    expect(president).toMatchObject({
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: 'November 5, 2024, General Election',
      magnitude: null,
      writeInTotal: 0,
    });
    expect(president.candidates.find((c) => c.name === 'Kamala D. Harris')).toEqual({
      name: 'Kamala D. Harris',
      partyText: 'Democratic',
      votes: 479 + 381_564,
      writeIn: false,
    });
    // A write-in flag of Y is a named write-in candidate, with no party.
    expect(president.candidates.find((c) => c.name === 'Peter Sonski')).toEqual({
      name: 'Peter Sonski',
      partyText: null,
      votes: 121,
      writeIn: true,
    });
    // A contest whose rows name one county carries it.
    const assembly = contest(list, 'State Assembly Member District 1');
    expect(assembly.jurisdictionText).toBe('Alpine');
    expect(assembly.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Heather Hadwick', 'Republican', 307],
      ['Tenessa Audette', 'Republican', 151],
    ]);
  });

  it('a primary workbook marks only a party’s own contest with its party', async () => {
    const list = await SOURCE.parse(bytes(PRIMARY), '2024-03-05');
    const democratic = contest(list, 'President Democratic');
    expect(democratic.partyText).toBe('Democratic');
    expect(democratic.electionLabel).toBe('March 5, 2024, Presidential Primary Election');
    expect(democratic.candidates.find((c) => c.name === 'Joseph R Biden Jr')?.votes).toBe(1498);
    // The party's name is not in the contest's name: no party is read into it.
    expect(contest(list, 'President P and F').partyText).toBeNull();
    // A top-two primary contest is no party's.
    const assembly = contest(list, 'State Assembly Member District 1');
    expect(assembly.partyText).toBeNull();
    expect(assembly.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Heather Hadwick', 104],
      ['Mark Mezzano', 61],
      ['Melissa Hunt', 16],
      ['Tenessa Audette', 45],
    ]);
  });

  it('a CSV candidates file reads vote totals written with thousands separators', async () => {
    const list = await SOURCE.parse(bytes(RECALL), '2021-09-14');
    expect(list.map((t) => t.contestName)).toEqual([
      'Governor',
      'Shall Gavin Newsom Be Recalled (Removed) From the Office of Governor?',
    ]);
    const governor = contest(list, 'Governor');
    expect(governor.electionLabel).toBe('California Gubernatorial Recall Election');
    // Alameda's "68,410" and Alpine's 157.
    expect(governor.candidates.find((c) => c.name === 'Larry A. Elder')?.votes).toBe(68_567);
    expect(governor.candidates.find((c) => c.name === 'Kevin Paffrath')?.votes).toBe(47_568);
  });

  it('a legacy binary workbook is a format error', async () => {
    await expect(
      SOURCE.parse(bytes('csv-candidates-2018-11-06-head.xls'), '2018-11-06'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('a file of another election date is refused', async () => {
    await expect(SOURCE.parse(bytes(GENERAL), '2024-03-05')).rejects.toThrow(ResultsFormatError);
  });

  it('an unknown header is refused', () => {
    const rows = caRows(bytes(RECALL));
    const [header = [], ...body] = rows;
    expect(header).toEqual(CA_RESULTS_COLUMNS);
    const renamed = [header.map((cell) => (cell === 'Vote Total' ? 'Votes' : cell)), ...body];
    expect(() => parseCaRows(renamed, '2021-09-14')).toThrow(ResultsFormatError);
  });

  it('reads whole-number scientific notation vote totals and rejects fractional ones', () => {
    const baseRow = [
      '11/03/2026',
      'November 3, 2026, General Election',
      '19',
      'Los Angeles',
      '1',
      'Governor',
      '101',
      'Alex Rivera',
      'N',
      'N',
      '1',
      'Democratic',
      '2.280413e6',
    ];
    const tallies = parseCaRows(
      [
        CA_RESULTS_COLUMNS,
        baseRow,
        [...baseRow.slice(0, 6), '102', 'Jordan Lee', 'N', 'N', '2', 'Republican', '1.5E+6'],
      ],
      '2026-11-03',
    );
    const gov = contest(tallies, 'Governor');
    expect(gov.candidates.find((c) => c.name === 'Alex Rivera')?.votes).toBe(2_280_413);
    expect(gov.candidates.find((c) => c.name === 'Jordan Lee')?.votes).toBe(1_500_000);

    const fractionalRow = [...baseRow.slice(0, 12), '2.280413e3'];
    expect(() => parseCaRows([CA_RESULTS_COLUMNS, fractionalRow], '2026-11-03')).toThrow(
      ResultsFormatError,
    );
  });

  it('a truncated workbook is refused', async () => {
    await expect(SOURCE.parse(bytes(GENERAL).subarray(0, 2000), '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
  });
});

describe('ca-sos-results pages', () => {
  it('reads an election date from a link’s text', () => {
    expect(dateOfLabel('General Election - November 5, 2024')).toBe('2024-11-05');
    expect(dateOfLabel('Statewide Special Election - Nov 4, 2025')).toBe('2025-11-04');
    expect(dateOfLabel('General Election - November 1994')).toBeNull();
    expect(dateOfLabel('Prior Elections')).toBeNull();
  });

  it('lists every Statement of Vote page by its date', () => {
    const pages = caStatementPages(
      decodeText(bytes('statewide-election-results.html')),
      CA_ELECTIONS_URL,
    );
    expect(pages.get('2024-11-05')).toBe(GENERAL_PAGE);
    expect(pages.get('2024-03-05')).toBe(
      'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/pres-prim-march-2024/statement-vote',
    );
    expect(pages.get('2021-09-14')).toBe(
      'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/2021-ca-gov-recall/statement-vote',
    );
    for (const date of ['2018-06-05', '2018-11-06', '2020-03-03', '2022-06-07', '2025-11-04']) {
      expect(pages.has(date)).toBe(true);
    }
  });

  it('finds the candidates file and never a ballot measure or presidential file', () => {
    expect(
      caCandidatesFileUrl(decodeText(bytes('statement-vote-2024-11-05.html')), GENERAL_PAGE),
    ).toBe(GENERAL_FILE);
    expect(
      caCandidatesFileUrl(
        decodeText(bytes('statement-vote-2020-03-03.html')),
        'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/presidential-primary-election-march-3-2020/statement-vote',
      ),
    ).toBe(
      'https://elections.cdn.sos.ca.gov/sov/2020-primary/sov/csv-voter-nominated-candidates.xls',
    );
    expect(caCandidatesFileUrl('<p>No files yet</p>', GENERAL_PAGE)).toBeNull();
  });
});

describe('ca-sos-results fetch', () => {
  const bodies = {
    [CA_ELECTIONS_URL]: bytes('statewide-election-results.html'),
    [GENERAL_PAGE]: bytes('statement-vote-2024-11-05.html'),
    [GENERAL_FILE]: bytes(GENERAL),
  };

  it('lists the dates of the elections page with one request', async () => {
    const { ctx, fetcher } = tableContext(bodies);
    const dates = await SOURCE.listDates(ctx);
    expect(dates).toContain('2024-11-05');
    expect(dates).toContain('2018-06-05');
    expect(fetcher.calls.map((c) => c.url)).toEqual([CA_ELECTIONS_URL]);
  });

  it('a listing the host does not answer gives no dates', async () => {
    const { ctx } = tableContext({});
    expect(await SOURCE.listDates(ctx)).toBeNull();
  });

  it('downloads a date’s candidates file into the export store', async () => {
    const { ctx, fetcher } = tableContext(bodies);
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({ date: '2024-11-05', url: GENERAL_FILE });
    expect(stored?.objectKey).toMatch(
      /^datasets\/ca-sos-results-20241105\/.+csv-all-candidates\.xlsx$/u,
    );
    expect(fetcher.calls.map((c) => [c.url, c.class, c.state])).toEqual([
      [CA_ELECTIONS_URL, 'adapter', 'CA'],
      [GENERAL_PAGE, 'adapter', 'CA'],
      [GENERAL_FILE, 'adapter', 'CA'],
    ]);
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    expect(raw).not.toBeNull();
    expect(await SOURCE.parse(raw ?? new Uint8Array(), '2024-11-05')).toHaveLength(13);
  });

  it('a date with no Statement of Vote fetches nothing more', async () => {
    const { ctx, fetcher } = tableContext(bodies);
    expect(await SOURCE.fetchDate(ctx, '2024-04-02', null)).toBeNull();
    expect(fetcher.calls).toHaveLength(1);
  });
});
