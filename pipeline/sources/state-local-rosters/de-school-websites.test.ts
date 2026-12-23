import { describe, expect, it } from 'vitest';
import {
  DE_SCHOOL_WEBSITES,
  normalizeDeSchoolDistrictName,
  officialDeSchoolUrl,
  parseDeSchoolWebsites,
} from './de-school-websites.ts';
import { cleanRows } from './types.ts';

const REGULAR_JSON = JSON.stringify([
  {
    name: 'Meadowbrook Consolidated School District',
    shortname: 'MEADOWBROOK',
    dist_id: '10',
    dist_url: 'https://www.meadowbrookschools.org/home',
  },
  {
    shortname: 'CEDAR RIDGE',
    dist_id: '15',
    dist_url: 'http://www.cedarridge.k12.de.us',
  },
  {
    shortname: 'BAD LINK',
    dist_id: '99',
    dist_url: 'https://www.facebook.com/badlink',
  },
]);

const VOTECH_JSON = JSON.stringify([
  {
    shortname: 'NCC VOTECH',
    dist_id: '38',
    dist_url: 'http://www.nccvotech.example.edu',
  },
  {
    shortname: 'SUSSEX TECH',
    dist_id: '40',
    dist_url: 'https://www.sussextech.example.edu/',
  },
]);

describe('de-doe-school-websites', () => {
  it('normalizes district names and root official URLs', () => {
    expect(normalizeDeSchoolDistrictName(undefined, 'NCC VOTECH')).toBe(
      'New Castle County Vocational-Technical School District',
    );
    expect(normalizeDeSchoolDistrictName(undefined, 'CEDAR RIDGE')).toBe(
      'Cedar Ridge School District',
    );
    expect(officialDeSchoolUrl('http://www.cedarridge.k12.de.us/about')).toBe(
      'https://www.cedarridge.k12.de.us/',
    );
    expect(officialDeSchoolUrl('https://www.delaware.gov/schools')).toBeNull();
  });

  it('combines regular and VoTech datasets cleanly with zero contact drops', () => {
    const parsed = parseDeSchoolWebsites(REGULAR_JSON, VOTECH_JSON, '2026-12-22');
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows).toHaveLength(4);
    expect(parsed.unread).toEqual(['Bad Link School District']);
    expect(parsed.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Cedar Ridge School District', 'https://www.cedarridge.k12.de.us/'],
      ['Meadowbrook Consolidated School District', 'https://www.meadowbrookschools.org/'],
      [
        'New Castle County Vocational-Technical School District',
        'https://www.nccvotech.example.edu/',
      ],
      ['Sussex Technical School District', 'https://www.sussextech.example.edu/'],
    ]);
    expect(parsed.rows[0]?.directory).toBe(DE_SCHOOL_WEBSITES.key);

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(4);
  });

  it('returns null on malformed JSON or invalid date', () => {
    expect(parseDeSchoolWebsites('{bad', null, '2026-12-22')).toBeNull();
    expect(parseDeSchoolWebsites(REGULAR_JSON, null, '2026/12/22')).toBeNull();
  });
});
