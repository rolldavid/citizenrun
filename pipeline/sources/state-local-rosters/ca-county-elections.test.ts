import { describe, expect, it } from 'vitest';
import {
  CA_COUNTY_ELECTIONS,
  CA_COUNTY_ELECTIONS_URL,
  caCountyClerkTitle,
  parseCaCountyElectionsHtml,
} from './ca-county-elections.ts';

const FIFTY_COUNTIES = [
  'Alameda',
  'Alpine',
  'Amador',
  'Butte',
  'Calaveras',
  'Colusa',
  'Contra Costa',
  'Del Norte',
  'El Dorado',
  'Fresno',
  'Glenn',
  'Humboldt',
  'Imperial',
  'Inyo',
  'Kern',
  'Kings',
  'Lake',
  'Lassen',
  'Los Angeles',
  'Madera',
  'Marin',
  'Mariposa',
  'Mendocino',
  'Merced',
  'Modoc',
  'Mono',
  'Monterey',
  'Napa',
  'Nevada',
  'Orange',
  'Placer',
  'Plumas',
  'Riverside',
  'Sacramento',
  'San Benito',
  'San Bernardino',
  'San Diego',
  'San Francisco',
  'San Joaquin',
  'San Luis Obispo',
  'San Mateo',
  'Santa Barbara',
  'Santa Clara',
  'Santa Cruz',
  'Shasta',
  'Sierra',
  'Siskiyou',
  'Solano',
  'Sonoma',
  'Stanislaus',
];

function buildSampleHtml(): string {
  const sections = FIFTY_COUNTIES.map((county) => {
    if (county === 'Alpine') {
      return `
        <h2><a href="http://www.alpinecountyca.gov/index.aspx?NID=388">Alpine</a></h2>
        <p>Morgan L. Vance, County Clerk<br />
        99 Water Street<br />
        Markleeville, CA 96120<br />
        (530) 555-0101<br />
        E-Mail: <a href="mailto:clerk@alpinecountyca.gov">clerk@alpinecountyca.gov</a></p>
      `;
    }
    if (county === 'Alameda') {
      return `
        <h2><a href="https://acvote.alamedacountyca.gov/index">Alameda</a></h2>
        <p>Avery Chen, Registrar of Voters<br />
        1225 Fallon Street<br />
        (510) 555-0102</p>
      `;
    }
    if (county === 'Los Angeles') {
      return `
        <h2><a href="https://www.lavote.gov/home/voting-elections">Los Angeles</a></h2>
        <p>Jordan Rivera, Registrar - Recorder/County Clerk<br />
        12400 Imperial Hwy<br />
        (800) 555-0103</p>
      `;
    }
    if (county === 'Fresno') {
      return `
        <h2><a href="https://www.fresnocountyca.gov/Departments/County-ClerkRegistrar-of-Voters/Elections">Fresno</a></h2>
        <p>Taylor Brooks, County Clerk/Registrar of Voters<br />
        2221 Kern Street<br />
        (559) 555-0104</p>
      `;
    }
    const slug = county.toLowerCase().replace(/\s+/gu, '');
    return `
      <h2><a href="https://www.${slug}county.gov/elections">${county}</a></h2>
      <p>Casey Park, Registrar of Voters<br />
      100 Main Street<br />
      (555) 555-0199</p>
    `;
  });
  return `<html><body><main>${sections.join('\n')}</main></body></html>`;
}

describe('ca-county-elections', () => {
  it('maps canonical titles only for elected California county clerks', () => {
    expect(caCountyClerkTitle('Alpine County', 'County Clerk')).toBe('Alpine County Clerk');
    expect(caCountyClerkTitle('Fresno County', 'County Clerk')).toBe('Fresno County Clerk');
    expect(caCountyClerkTitle('Los Angeles County', 'County Clerk')).toBeNull();
    expect(caCountyClerkTitle('San Francisco County', 'County Clerk')).toBeNull();
    expect(caCountyClerkTitle('Alpine County', 'Registrar of Voters')).toBeNull();
  });

  it('extracts elected county clerks and county websites while skipping appointed registrars and PII', () => {
    const parsed = parseCaCountyElectionsHtml(buildSampleHtml(), {
      sourceUrl: CA_COUNTY_ELECTIONS_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(50);
    expect(parsed?.droppedContact).toBe(0);

    const alpine = parsed?.rows.find((r) => r.unit.name === 'Alpine County');
    expect(alpine).toMatchObject({
      directory: CA_COUNTY_ELECTIONS.key,
      officeTitle: 'County Clerk',
      holder: { full: 'Morgan L. Vance', first: 'Morgan', middle: 'L.', last: 'Vance' },
      officePage: 'https://www.alpinecountyca.gov/index.aspx?NID=388',
      unitSite: 'https://www.alpinecountyca.gov/',
    });
    expect(alpine?.quote).not.toContain('99 Water Street');
    expect(alpine?.quote).not.toContain('530');
    expect(alpine?.quote).not.toContain('mailto');

    const fresno = parsed?.rows.find((r) => r.unit.name === 'Fresno County');
    expect(fresno).toMatchObject({
      officeTitle: 'County Clerk',
      holder: { full: 'Taylor Brooks', first: 'Taylor', last: 'Brooks' },
      unitSite: 'https://www.fresnocountyca.gov/',
    });

    // Appointed Registrar of Voters and Los Angeles County clerk emit links only (no holder).
    const alameda = parsed?.rows.find((r) => r.unit.name === 'Alameda County');
    expect(alameda).toMatchObject({
      officeTitle: null,
      holder: null,
      officePage: 'https://acvote.alamedacountyca.gov/index',
      unitSite: null,
    });

    const la = parsed?.rows.find((r) => r.unit.name === 'Los Angeles County');
    expect(la).toMatchObject({
      officeTitle: null,
      holder: null,
      officePage: 'https://www.lavote.gov/home/voting-elections',
      unitSite: null,
    });
  });

  it('returns null when page contains fewer than 50 California counties', () => {
    expect(
      parseCaCountyElectionsHtml('<html><body><h2>Alpine</h2><p>Test</p></body></html>', {
        sourceUrl: CA_COUNTY_ELECTIONS_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
