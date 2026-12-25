import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../lib/zip.fixtures.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { DatasetUnavailableError } from './dataset.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import {
  SOURCE_IDS,
  WEBALL_COLUMNS,
  WEBALL_FIELDS,
  WeballFormatError,
  dollarsToCents,
  loadWeball,
  fecDate,
  fecIdsToBioguide,
  parseWeballFullLine,
  parseWeballLine,
  parseWeballText,
  weballCycles,
  weballFile,
} from './fec.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');
const FEC_FIXTURES = join(import.meta.dirname, '__fixtures__', 'fec');

async function sample(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return new TextDecoder('utf-8').decode(bytes);
}

describe('the FEC all-candidates file', () => {
  it('the saved excerpt parses three rows with the columns of the description', async () => {
    const rows = parseWeballText(await sample('weball26-excerpt.txt'), 2026);
    expect(rows).toEqual([
      {
        candId: 'H2NC02287',
        ici: 'I',
        party: 'DEM',
        cohCopText: '825817.73',
        cohCopCents: 82581773,
        officeState: 'NC',
        officeDistrict: '01',
        coverageEndText: '10/14/2026',
        coverageEnd: '2026-10-14',
        cycle: 2026,
      },
      {
        candId: 'H2NC02238',
        ici: 'C',
        party: 'DEM',
        cohCopText: '4894.23',
        cohCopCents: 489423,
        officeState: 'NC',
        officeDistrict: '01',
        coverageEndText: '09/30/2026',
        coverageEnd: '2026-09-30',
        cycle: 2026,
      },
      {
        candId: 'H0NC03248',
        ici: 'O',
        party: 'DEM',
        cohCopText: '0',
        cohCopCents: 0,
        officeState: 'NC',
        officeDistrict: '03',
        coverageEndText: '09/30/2026',
        coverageEnd: '2026-09-30',
        cycle: 2026,
      },
    ]);
    // The candidate's name (column 2) is dropped at parse.
    const [line] = (await sample('weball26-excerpt.txt')).split('\n');
    const name = (line ?? '').split('|')[1] ?? '';
    expect(name.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(name);
  });

  it('CAND_PTY_AFFILIATION is column 5 of the description and is read as printed', async () => {
    expect(WEBALL_COLUMNS[4]).toBe('CAND_PTY_AFFILIATION');
    const [line] = (await sample('weball26-excerpt.txt')).split('\n');
    expect(parseWeballLine(line ?? '', 1, 2026).party).toBe('DEM');
  });

  it('a blank party field gives null and other codes are kept as printed', async () => {
    const text = await readFile(join(FEC_FIXTURES, 'zz-weball.fixtures.txt'), 'utf8');
    const rows = parseWeballText(text, 2026);
    expect(rows.map((row) => [row.candId, row.party])).toEqual([
      ['H0ZZ01001', 'DEM'],
      ['H0ZZ02002', null],
      ['S0ZZ00003', 'LIB'],
      ['H0ZZ03004', 'UNK'],
    ]);
    // The name column is never kept.
    expect(JSON.stringify(rows)).not.toContain('FIXTURE');
    const padded = (text.split('\n')[0] ?? '').replace('|DEM|', '| DEM |');
    expect(parseWeballLine(padded, 1, 2026).party).toBe('DEM');
    expect(parseWeballLine(padded.replace('| DEM |', '|  |'), 1, 2026).party).toBeNull();
  });

  it('a 29-field line fails the file', async () => {
    const text = await sample('weball26-29-fields.txt');
    expect(text.split('\n')[0]?.split('|')).toHaveLength(WEBALL_FIELDS - 1);
    const good = (await sample('weball26-excerpt.txt')).split('\n')[0] ?? '';
    let caught: unknown = null;
    try {
      parseWeballText(`${good}\n${text}`, 2026);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WeballFormatError);
    expect(caught).toMatchObject({ lineNumber: 2, fieldCount: 29 });
    expect(() => parseWeballLine(text.trim(), 7, 2026)).toThrow(WeballFormatError);
  });

  it('a trailing carriage return and empty lines are not fields or rows', async () => {
    const lines = (await sample('weball26-excerpt.txt')).split('\n').filter((line) => line !== '');
    const rows = parseWeballText(`${lines.join('\r\n')}\r\n\n`, 2024);
    expect(rows.map((row) => row.candId)).toEqual(['H2NC02287', 'H2NC02238', 'H0NC03248']);
    expect(rows.every((row) => row.cycle === 2024)).toBe(true);
  });

  it('dollarsToCents is exact', () => {
    expect(dollarsToCents('1234.56')).toBe(123456);
    expect(dollarsToCents('0.1')).toBe(10);
    expect(dollarsToCents('-5.00')).toBe(-500);
    expect(dollarsToCents('12')).toBe(1200);
    expect(dollarsToCents('')).toBeNull();
    expect(dollarsToCents('1.234')).toBeNull();
    // Values floating point gets wrong.
    expect(dollarsToCents('1.005')).toBeNull();
    expect(dollarsToCents('0.29')).toBe(29);
    expect(dollarsToCents('4.35')).toBe(435);
    expect(dollarsToCents('825817.73')).toBe(82581773);
    expect(dollarsToCents('345,456.34')).toBeNull();
    expect(dollarsToCents('-0.00')).toBe(0);
  });

  it('fecDate converts MM/DD/YYYY and refuses other forms', () => {
    expect(fecDate('10/14/2026')).toBe('2026-10-14');
    expect(fecDate('02/29/2024')).toBe('2024-02-29');
    expect(fecDate('02/29/2026')).toBeNull();
    expect(fecDate('13/01/2026')).toBeNull();
    expect(fecDate('2026-10-14')).toBeNull();
    expect(fecDate('1/4/2026')).toBeNull();
    expect(fecDate('')).toBeNull();
  });

  it('weballCycles gives 2026 and 2024 on 2026-11-16 and 2028 and 2026 on 2027-01-15', () => {
    expect(weballCycles('2026-11-16')).toEqual([2026, 2024]);
    expect(weballCycles('2027-01-15')).toEqual([2028, 2026]);
    expect(weballFile(2026)).toEqual({
      file: 'weball26.zip',
      url: 'https://www.fec.gov/files/bulk-downloads/2026/weball26.zip',
    });
    expect(weballFile(2100).file).toBe('weball00.zip');
  });

  it('fec_ids map CAND_IDs to bioguide ids and leave out an id listed twice', async () => {
    const saved = await sample('legislators-fec-excerpt.csv');
    const { map, conflicts } = fecIdsToBioguide(saved);
    expect([...map.entries()].sort()).toEqual([
      ['H2NC02287', 'D000230'],
      ['H2WA01054', 'C000127'],
      ['S6MN00267', 'K000367'],
      ['S8WA00194', 'C000127'],
    ]);
    expect(conflicts).toBe(0);
    // A fixture row that lists an id another member already has.
    const doubled = fecIdsToBioguide(`${saved}Z999999,"H2NC02287,H9ZZ00001"\n`);
    expect(doubled.map.has('H2NC02287')).toBe(false);
    expect(doubled.map.get('H9ZZ00001')).toBe('Z999999');
    expect(doubled.conflicts).toBe(1);
  });

  it('a legislators file without fec_ids is refused', () => {
    expect(() => fecIdsToBioguide('bioguide_id,full_name\nZ999999,Fixture Member\n')).toThrow(
      /fec_ids/,
    );
  });

  it('loadWeball reads both cycle files once per run, each dataset entry naming its file', async () => {
    const excerpt = await sample('weball26-excerpt.txt');
    const lines = excerpt.split('\n').filter((line) => line !== '');
    const zips: Record<string, Buffer> = {
      'https://www.fec.gov/files/bulk-downloads/2026/weball26.zip': storedZip([
        { name: 'weball26.txt', data: Buffer.from(excerpt) },
      ]),
      'https://www.fec.gov/files/bulk-downloads/2024/weball24.zip': storedZip([
        { name: 'weball24.txt', data: Buffer.from(`${lines[0] ?? ''}\r\n`) },
      ]),
    };
    const { ctx, fetcher } = scriptedRun((url) => {
      const body = zips[url];
      return body === undefined
        ? undefined
        : { kind: 'body', contentType: 'application/zip', body };
    });
    const first = await loadWeball(ctx);
    expect(first.rows.map((row) => [row.candId, row.cycle])).toEqual([
      ['H2NC02287', 2026],
      ['H2NC02238', 2026],
      ['H0NC03248', 2026],
      ['H2NC02287', 2024],
    ]);
    expect(first.datasets).toEqual({
      'fec-weball:2026': {
        edition: '2026-11-26',
        downloaded_on: '2026-11-26',
        source_url: 'https://www.fec.gov/files/bulk-downloads/2026/weball26.zip',
      },
      'fec-weball:2024': {
        edition: '2026-11-26',
        downloaded_on: '2026-11-26',
        source_url: 'https://www.fec.gov/files/bulk-downloads/2024/weball24.zip',
      },
    });
    expect(fetcher.requests.map((request) => [request.mode, request.url])).toEqual([
      ['download', 'https://www.fec.gov/files/bulk-downloads/2026/weball26.zip'],
      ['download', 'https://www.fec.gov/files/bulk-downloads/2024/weball24.zip'],
    ]);
    expect(await loadWeball(ctx)).toBe(first);
    expect(fetcher.requests).toHaveLength(2);
  });

  it('falls back to the previous cycle when the upcoming cycle file returns 404, and still fails when the previous cycle or a non-404 error fails', async () => {
    const excerpt = await sample('weball26-excerpt.txt');
    const zip26 = storedZip([{ name: 'weball26.txt', data: Buffer.from(excerpt) }]);
    const jan2027 = new Date('2027-01-02T12:00:00.000Z');

    // 2028 returns 404 (not posted yet), 2026 succeeds -> falls back cleanly to 2026.
    const { ctx: okCtx, fetcher: okFetcher } = scriptedRun((url) => {
      if (url.endsWith('weball26.zip')) {
        return { kind: 'body', contentType: 'application/zip', body: zip26 };
      }
      return { kind: 'error', status: 404, reason: 'http_status' };
    }, jan2027);
    const loaded = await loadWeball(okCtx);
    expect(okFetcher.requests.map((r) => r.url)).toEqual([
      'https://www.fec.gov/files/bulk-downloads/2028/weball28.zip',
      'https://www.fec.gov/files/bulk-downloads/2026/weball26.zip',
    ]);
    expect(loaded.rows.map((row) => [row.candId, row.cycle])).toEqual([
      ['H2NC02287', 2026],
      ['H2NC02238', 2026],
      ['H0NC03248', 2026],
    ]);
    expect(Object.keys(loaded.datasets)).toEqual(['fec-weball:2026']);

    // Hard stop when the previous (2026) cycle file is also missing.
    const { ctx: bothMissingCtx } = scriptedRun(
      () => ({ kind: 'error', status: 404, reason: 'http_status' }),
      jan2027,
    );
    await expect(loadWeball(bothMissingCtx)).rejects.toBeInstanceOf(DatasetUnavailableError);

    // Hard stop when the upcoming cycle returns a non-404 server error.
    const { ctx: serverErrorCtx } = scriptedRun((url) => {
      if (url.endsWith('weball26.zip')) {
        return { kind: 'body', contentType: 'application/zip', body: zip26 };
      }
      return { kind: 'error', status: 503, reason: 'http_status' };
    }, jan2027);
    await expect(loadWeball(serverErrorCtx)).rejects.toBeInstanceOf(DatasetUnavailableError);
  });

  it('a short line in either cycle file rejects the load', async () => {
    const short = await sample('weball26-29-fields.txt');
    const { ctx } = scriptedRun((url) =>
      url.endsWith('.zip')
        ? {
            kind: 'body',
            contentType: 'application/zip',
            body: storedZip([
              {
                name: url.endsWith('26.zip') ? 'weball26.txt' : 'weball24.txt',
                data: Buffer.from(short),
              },
            ]),
          }
        : undefined,
    );
    await expect(loadWeball(ctx)).rejects.toBeInstanceOf(WeballFormatError);
  });

  it('names its dataset', () => {
    expect(SOURCE_IDS).toEqual(['fec-weball']);
  });

  it('a full line gives every column', async () => {
    const [line] = (await sample('weball26-excerpt.txt')).split('\n');
    const parsed = parseWeballFullLine(line ?? '');
    if (!parsed.ok) {
      throw new Error('the fixture line was refused');
    }
    expect(Object.keys(parsed.row)).toEqual([...WEBALL_COLUMNS]);
    expect(parsed.row.CAND_ID).toBe('H2NC02287');
    expect(parsed.row.CAND_NAME).toBe('DAVIS, DON');
    expect(parsed.row.CAND_PTY_AFFILIATION).toBe('DEM');
    expect(parsed.row.CAND_OFFICE_ST).toBe('NC');
    expect(parsed.row.CAND_OFFICE_DISTRICT).toBe('01');
    expect(parsed.row.COH_COP).toBe('825817.73');
    expect(parsed.row.CVG_END_DT).toBe('10/14/2026');
    expect(parsed.row.CMTE_REFUNDS).toBe('15000');
  });

  it('29 fields is refused', async () => {
    const text = await sample('weball26-29-fields.txt');
    expect(parseWeballFullLine(text.split('\n')[0] ?? '')).toEqual({ ok: false, fields: 29 });
  });

  it('the full column list names the positions the cash step reads', () => {
    expect(WEBALL_COLUMNS).toHaveLength(WEBALL_FIELDS);
    expect(WEBALL_COLUMNS[0]).toBe('CAND_ID');
    expect(WEBALL_COLUMNS[2]).toBe('CAND_ICI');
    expect(WEBALL_COLUMNS[10]).toBe('COH_COP');
    expect(WEBALL_COLUMNS[18]).toBe('CAND_OFFICE_ST');
    expect(WEBALL_COLUMNS[19]).toBe('CAND_OFFICE_DISTRICT');
    expect(WEBALL_COLUMNS[27]).toBe('CVG_END_DT');
  });
});
