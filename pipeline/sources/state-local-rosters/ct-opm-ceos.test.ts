import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_OPM_CEOS,
  CT_OPM_CEOS_URL,
  ctOpmCeoOfficeTitle,
  electedCtCeoTitle,
  parseCtCeoUnit,
  parseCtOpmCeos,
  parseOpmStampDate,
  readCtOpmCeos,
} from './ct-opm-ceos.ts';
import type { PdfItem } from './va.ts';

function rotatedPage(
  rows: readonly (readonly [string, string, string, string, string])[],
): PdfItem[] {
  const item = (str: string, x: number, y: number): PdfItem => ({ str, x, y, width: 10 });
  const items: PdfItem[] = [
    item('Chief Executive Officer List', 34, 332),
    item('10/7/2026', 34, 700),
    item('MUNICIPALITY', 71, 47),
    item('NAME', 71, 181),
    item('TITLE', 71, 334),
    item('PHONE', 71, 482),
    item('E-MAIL ADDRESS', 71, 624),
  ];
  let rowX = 94;
  for (const [muni, name, title, phone, email] of rows) {
    items.push(
      item(muni, rowX, 27),
      item(name, rowX, 136),
      item(title, rowX, 255),
      item(phone, rowX, 439),
      item(email, rowX, 560),
    );
    rowX += 18;
  }
  return items;
}

describe('ct-opm-ceos', () => {
  it('parses OPM date stamps and rejects invalid calendar dates', () => {
    expect(parseOpmStampDate('10/7/2026')).toBe('2026-10-07');
    expect(parseOpmStampDate('2/30/2026')).toBeNull();
    expect(parseOpmStampDate('not a date')).toBeNull();
  });

  it('keeps only elected CEO titles and rejects managers and acting roles', () => {
    expect(electedCtCeoTitle('First Selectman')).toBe('First Selectman');
    expect(electedCtCeoTitle('First Selectwoman')).toBe('First Selectman');
    expect(electedCtCeoTitle('First Selectperson')).toBe('First Selectman');
    expect(electedCtCeoTitle('Mayor')).toBe('Mayor');
    expect(electedCtCeoTitle('Warden')).toBe('Warden');
    expect(electedCtCeoTitle('Town Manager')).toBeNull();
    expect(electedCtCeoTitle('Town Administrator')).toBeNull();
    expect(electedCtCeoTitle('Acting Warden')).toBeNull();
    expect(electedCtCeoTitle('Interim Town Manager')).toBeNull();
    expect(electedCtCeoTitle('Chief of Staff')).toBeNull();
  });

  it('maps consolidated cities, boroughs and towns to exact units and template titles', () => {
    expect(parseCtCeoUnit('Andover', 'First Selectman')).toEqual({
      state: 'CT',
      name: 'Andover',
      kind: 'town',
      county: null,
    });
    expect(parseCtCeoUnit('Hartford', 'Mayor')).toEqual({
      state: 'CT',
      name: 'Hartford',
      kind: 'city',
      county: null,
    });
    expect(parseCtCeoUnit('City of Groton', 'Mayor')).toEqual({
      state: 'CT',
      name: 'Groton',
      kind: 'city',
      county: null,
    });
    expect(parseCtCeoUnit('Bantam Borough', 'Warden')).toEqual({
      state: 'CT',
      name: 'Bantam',
      kind: 'borough',
      county: null,
    });

    expect(ctOpmCeoOfficeTitle('Andover', 'First Selectman')).toBe('First selectman, Andover town');
    expect(ctOpmCeoOfficeTitle('Hartford', 'Mayor')).toBe('Mayor, Hartford city');
    expect(ctOpmCeoOfficeTitle('Berlin', 'Mayor')).toBeNull();
    expect(ctOpmCeoOfficeTitle('Bantam', 'Warden')).toBeNull();
  });

  it('parses sitting elected officials, excludes managers/vacant/typos and drops all contact PII', () => {
    const page = rotatedPage([
      ['Andover', 'Avery Mercer', 'First Selectman', '(555) 100-2000', 'amercer@example.gov'],
      ['Andover', 'Morgan Hale', 'Town Administrator', '(555) 100-2001', 'mhale@example.gov'],
      ['Ashford', 'Jordan Vance', 'First Selectwoman', '(555) 100-2002', 'jvance@example.gov'],
      ['Hartford', 'Quinn Caldwell, Jr.', 'Mayor', '(555) 100-2003', 'qcaldwell@example.gov'],
      ['City of Groton', 'Taylor Brooks', 'Mayor', '(555) 100-2004', 'tbrooks@example.gov'],
      ['Bantam Borough', 'Casey Rowan', 'Warden', '(555) 100-2005', 'crowan@example.gov'],
      ['Fenwick Borough', 'Riley Stone', 'Acting Warden', '(555) 100-2006', 'rstone@example.gov'],
      ['Milford', 'Jamie S,ith', 'Mayor', '(555) 100-2007', 'jsmith@example.gov'],
      ['Berlin', 'Vacant', 'Mayor', '(555) 100-2008', 'mayor@example.gov'],
    ]);

    const parsed = parseCtOpmCeos([page], { sourceUrl: CT_OPM_CEOS_URL, readOn: '2026-12-22' });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(5);
    expect(parsed?.unread).toEqual(['Milford | Mayor | Jamie S,ith']);

    const andover = parsed?.rows[0];
    expect(andover).toMatchObject({
      directory: CT_OPM_CEOS.key,
      unit: { state: 'CT', name: 'Andover', kind: 'town', county: null },
      officeTitle: 'First Selectman',
      selection: 'elected',
      asOf: '2026-10-07',
      holder: { full: 'Avery Mercer', first: 'Avery', middle: null, last: 'Mercer' },
    });
    expect(andover?.quote).not.toMatch(/555|@/u);

    expect(parsed?.rows[2]?.holder).toMatchObject({
      full: 'Quinn Caldwell, Jr.',
      first: 'Quinn',
      last: 'Caldwell',
      suffix: 'jr',
    });
  });

  it('reads through the fetcher with zero droppedContact', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [CT_OPM_CEOS_URL]: {
        body: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        contentType: 'application/pdf',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-22T12:00:00.000Z') });

    const page = rotatedPage([
      ['Bethany', 'Devon Ellis', 'First Selectman', '(555) 200-3000', 'dellis@example.gov'],
    ]);
    const result = await readCtOpmCeos(ctx, { pdfItems: () => Promise.resolve([page]) });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts).toEqual({
      documents: 1,
      rows: 1,
      holders: 1,
      droppedContact: 0,
      unread: 0,
    });
  });
});
