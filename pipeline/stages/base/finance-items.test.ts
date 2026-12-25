import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { listZip, openZipEntry, toTempFile } from '../../lib/zip.ts';
import { readItemLines, sumUnitFile } from '../../sources/gov-finance.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  FINANCE_MANUAL_URL,
  GOV_FINANCE_FUNCTIONS,
  GOV_FINANCE_ITEMS,
  TOTAL_EXPENDITURE_CITATION,
  UnknownFinanceItemError,
  financeFunctionCode,
  financeGroup,
  isFunctionExpenditureCode,
} from './finance-items.ts';

const FIXTURE = join(
  import.meta.dirname,
  '..',
  '..',
  'sources',
  '__fixtures__',
  'gov-finance',
  '2022-individual-unit-file-de.zip',
);

/** The item codes of the saved cut of the 2022 data file. */
async function fixtureCodes(): Promise<string[]> {
  const { bytes } = await readSavedSample(FIXTURE);
  const temp = await toTempFile(Readable.from([Buffer.from(bytes)]), '.zip');
  try {
    const [data] = (await listZip(temp.path)).filter((entry) => entry.name.includes('FinEstDAT'));
    if (data === undefined) throw new Error('the fixture holds the data file');
    const codes: string[] = [];
    for await (const line of readItemLines(await openZipEntry(temp.path, data.name))) {
      codes.push(line.item);
    }
    return codes;
  } finally {
    await temp.remove();
  }
}

describe('the finance item codes', () => {
  it('every code of the saved 2022 cut is classified', async () => {
    const codes = await fixtureCodes();
    expect(codes.length).toBe(55);
    for (const code of codes) {
      expect(Object.hasOwn(GOV_FINANCE_ITEMS, code), code).toBe(true);
    }
  });

  it('the table holds the 211 codes of the 2022 file, each placed by its object letter', () => {
    const entries = Object.entries(GOV_FINANCE_ITEMS);
    expect(entries).toHaveLength(211);
    const groups = { direct_expenditure: 0, intergovernmental_expenditure: 0, other: 0 };
    for (const [code, { group, manual }] of entries) {
      groups[group] += 1;
      expect(manual.length).toBeGreaterThan(0);
      const object = code[0] ?? '';
      if (/^[EFGIJK]\d\d$/.test(code)) {
        expect(group, code).toBe('direct_expenditure');
      } else if (/^[LMQS]\d\d$/.test(code)) {
        expect(group, code).toBe('intergovernmental_expenditure');
      } else if (object === 'Y') {
        // Section 5.3.4: only the insurance trusts' benefit payments are expenditure.
        expect(group, code).toBe(
          ['Y05', 'Y06', 'Y14', 'Y53'].includes(code) ? 'direct_expenditure' : 'other',
        );
      } else {
        expect(group, code).toBe('other');
      }
    }
    expect(groups).toEqual({
      direct_expenditure: 86,
      intergovernmental_expenditure: 29,
      other: 96,
    });
    // In the data, not in the documentation's list: placed by their object letter.
    expect(GOV_FINANCE_ITEMS['E27']?.group).toBe('direct_expenditure');
    expect(GOV_FINANCE_ITEMS['F27']?.group).toBe('direct_expenditure');
    expect(GOV_FINANCE_ITEMS['M27']?.group).toBe('intergovernmental_expenditure');
    // Debt, taxes and charges are not expenditure.
    expect(GOV_FINANCE_ITEMS['29U']?.group).toBe('other');
    expect(GOV_FINANCE_ITEMS['T01']?.group).toBe('other');
    expect(GOV_FINANCE_ITEMS['A80']?.group).toBe('other');
  });

  it('an unknown code is refused', async () => {
    expect(() => financeGroup('Z99')).toThrow(UnknownFinanceItemError);
    expect(() => financeGroup('constructor')).toThrow(UnknownFinanceItemError);
    expect(financeGroup('E12')).toBe('direct_expenditure');
    // The reader lists it and sums nothing for it.
    const lines = ['105001101855Z99        10002022R', '105001101855E12         2002022R', ''];
    const sums = await sumUnitFile(readItemLines(Readable.from([lines.join('\r\n')])), null);
    expect(sums.unknownCodes).toEqual(['Z99']);
    expect(sums.units.get('10')?.get('101855')?.directThousands).toBe(200);
  });

  it('the computed total cites the manual', () => {
    expect(TOTAL_EXPENDITURE_CITATION).toBe(
      'Government Finance and Employment Classification Manual (2006), section 5.2.2 and Chart 5.A',
    );
    expect(FINANCE_MANUAL_URL).toMatch(
      /^https:\/\/www2\.census\.gov\/govs\/pubs\/classification\//,
    );
  });

  it('extracts 2-digit function codes and classifies E, F and G expenditure items', () => {
    expect(financeFunctionCode('E62')).toBe('62');
    expect(financeFunctionCode('F24')).toBe('24');
    expect(financeFunctionCode('G44')).toBe('44');
    expect(financeFunctionCode('M62')).toBe('62');
    expect(financeFunctionCode('19U')).toBeNull();
    expect(financeFunctionCode('64V')).toBeNull();
    expect(financeFunctionCode('E6')).toBeNull();

    expect(isFunctionExpenditureCode('E62')).toBe(true);
    expect(isFunctionExpenditureCode('F80')).toBe(true);
    expect(isFunctionExpenditureCode('G91')).toBe(true);
    expect(isFunctionExpenditureCode('M62')).toBe(false);
    expect(isFunctionExpenditureCode('I89')).toBe(false);
    expect(isFunctionExpenditureCode('T01')).toBe(false);
    expect(isFunctionExpenditureCode('E89')).toBe(false);
    expect(isFunctionExpenditureCode('19U')).toBe(false);

    expect(GOV_FINANCE_FUNCTIONS['62']?.label).toBe('police protection');
    expect(GOV_FINANCE_FUNCTIONS['25']?.label).toBe('courts and legal');
    expect(Object.keys(GOV_FINANCE_FUNCTIONS).length).toBeGreaterThanOrEqual(24);
  });
});
