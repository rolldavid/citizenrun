import { describe, expect, it } from 'vitest';
import {
  NY_AUTHORITIES_SOURCE_PAGE,
  NY_PUBLIC_AUTHORITIES_WEBSITES,
  officialNyAuthorityUrl,
  parseNyAuthoritiesWebsites,
} from './ny-authorities-websites.ts';
import { cleanRows } from './types.ts';

const SAMPLE_JSON = JSON.stringify([
  {
    public_authority_name: 'Riverbend Housing Authority',
    public_authority_type: 'Local',
    website: { url: 'http://www.riverbendhousing.org' },
  },
  {
    public_authority_name: 'Northbridge Industrial Development Agency',
    public_authority_type: 'IDA',
    website: 'northbridgeida.org',
  },
  {
    public_authority_name: 'Pinecrest Local Development Corporation',
    public_authority_type: 'LDC',
    website: { url: 'https://pinecrestldc.org/' },
  },
  {
    public_authority_name: 'Empire State Development Corporation',
    public_authority_type: 'State',
    website: { url: 'https://esd.example.org' },
  },
  {
    public_authority_name: 'Social Only Authority',
    public_authority_type: 'Local',
    website: { url: 'https://www.facebook.com/socialonly' },
  },
  {
    public_authority_name: 'Riverbend Housing Authority',
    public_authority_type: 'Local',
    website: { url: 'https://www.riverbendhousing.org/duplicate' },
  },
]);

describe('ny-public-authorities-websites', () => {
  it('validates official authority URLs and blocks social/state-portal hosts', () => {
    expect(officialNyAuthorityUrl('http://www.riverbendhousing.org')).toBe(
      'https://www.riverbendhousing.org/',
    );
    expect(officialNyAuthorityUrl('northbridgeida.org')).toBe('https://northbridgeida.org/');
    expect(officialNyAuthorityUrl('https://www.facebook.com/authority')).toBeNull();
    expect(officialNyAuthorityUrl('https://www.ny.gov/agencies')).toBeNull();
    expect(officialNyAuthorityUrl('N/A')).toBeNull();
  });

  it('parses local, IDA, and LDC authorities, skips State and social links, and passes cleanRows', () => {
    const parsed = parseNyAuthoritiesWebsites(SAMPLE_JSON, {
      sourceUrl: NY_AUTHORITIES_SOURCE_PAGE,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toEqual(['Social Only Authority (Local)']);
    expect(parsed.rows.map((r) => [r.unit.name, r.unit.kind, r.unitSite])).toEqual([
      [
        'Northbridge Industrial Development Agency',
        'special_district',
        'https://northbridgeida.org/',
      ],
      ['Pinecrest Local Development Corporation', 'special_district', 'https://pinecrestldc.org/'],
      ['Riverbend Housing Authority', 'special_district', 'https://www.riverbendhousing.org/'],
    ]);
    expect(parsed.rows[0]?.directory).toBe(NY_PUBLIC_AUTHORITIES_WEBSITES.key);

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
  });

  it('rejects malformed JSON or invalid readOn dates', () => {
    expect(
      parseNyAuthoritiesWebsites('not-json', {
        sourceUrl: NY_AUTHORITIES_SOURCE_PAGE,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
    expect(
      parseNyAuthoritiesWebsites(SAMPLE_JSON, {
        sourceUrl: NY_AUTHORITIES_SOURCE_PAGE,
        readOn: 'bad-date',
      }),
    ).toBeNull();
  });
});
