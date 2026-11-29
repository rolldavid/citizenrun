import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  SOURCE_IDS,
  WEBALL_FIELDS,
  WeballFormatError,
  dollarsToCents,
  fecDate,
  fecIdsToBioguide,
  parseWeballLine,
  parseWeballText,
  weballCycles,
  weballFile,
} from './fec.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');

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

  it('names its dataset', () => {
    expect(SOURCE_IDS).toEqual(['fec-weball']);
  });
});
