import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  WA_WAPA_PROSECUTORS_URL,
  parseWaWapaProsecutorsJson,
  waWapaProsecutorTitle,
} from './wa-wapa-prosecutors.ts';

const SAMPLE_GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        name: 'Adams',
        county_prosecutor: 'Alice A. Example',
        county_phone: '(555) 010-0001',
        county_address: '100 Main St',
        county_email: 'alice@example.invalid',
        county_website: 'https://www.co.adams.wa.us/departments/prosecuting_attorney/',
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Asotin County',
        county_prosecutor: 'Robert B. Sample',
        county_phone: '(555) 010-0002',
        county_email: 'bob@example.invalid',
        county_website: 'https://www.asotincountywa.gov/264/Prosecuting-Attorney',
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Benton',
        county_prosecutor: 'Vacant',
        county_website: 'https://facebook.com/benton',
      },
    },
  ],
});

describe('parseWaWapaProsecutorsJson', () => {
  it('extracts sitting Washington county prosecutors and official origins without contact PII', () => {
    const parsed = parseWaWapaProsecutorsJson(SAMPLE_GEOJSON, {
      sourceUrl: WA_WAPA_PROSECUTORS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.unread).toEqual(['Benton County | Vacant']);
    expect(parsed?.rows.map((r) => [r.unit.name, r.holder?.full, r.unitSite])).toEqual([
      ['Adams County', 'Alice A. Example', 'https://www.co.adams.wa.us/'],
      ['Asotin County', 'Robert B. Sample', 'https://www.asotincountywa.gov/'],
    ]);
    expect(waWapaProsecutorTitle('Adams County', 'Prosecuting Attorney')).toBe(
      'Adams County Prosecuting Attorney',
    );
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
