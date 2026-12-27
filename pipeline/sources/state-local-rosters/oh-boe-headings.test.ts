import { describe, expect, it } from 'vitest';
import { classifyOhioOfficeHeading } from './oh-boe-headings.ts';

/** `kind; unit; office; seat; whole body` of a heading, or why it has no office. */
function read(heading: string, county = 'Example', code: string | null = null): string | null {
  const office = classifyOhioOfficeHeading(heading, county, code);
  if (office === null || typeof office === 'string') return office;
  return [
    office.unit.kind ?? 'open',
    office.unit.name,
    office.officeTitle,
    office.seat ?? '-',
    office.wholeBody ? 'whole' : 'part',
  ].join('; ');
}

describe('Ohio board of elections office headings', () => {
  it.each([
    ['Member of Council (Sampleton)', 'city; Sampleton; Council Member; -; whole'],
    [
      'Member of Council (Sampleton Village)',
      'village; Sampleton; Village Council Member; -; whole',
    ],
    ['Member of Councll (Sampleton City)', 'city; Sampleton City; City Council Member; -; whole'],
    ['Member of Council Ward One (Sampleton)', 'city; Sampleton; Council Member; Ward 1; part'],
    [
      'Member of Council District Two (Sampleton)',
      'city; Sampleton; Council Member; District 2; part',
    ],
    [
      'CITY OF SAMPLETON - MEMBER OF COUNCIL (3RD WARD)',
      'city; Sampleton; City Council Member; Ward 3; part',
    ],
    ['Member of Council -at-Large (Sampleton)', 'city; Sampleton; Council Member; At Large; part'],
    ['Member of Council-At-Large 2 (Sampleton)', 'city; Sampleton; Council Member; At Large; part'],
    [
      'SAMPLE HTS VILLAGE - MEMBER OF COUNCIL',
      'village; Sample Heights; Village Council Member; -; whole',
    ],
    ['FOR MAYOR - VILLAGE OF SAMPLETON', 'village; Sampleton; Mayor; -; part'],
    ['Sampleton Mayor', 'city; Sampleton; Mayor; -; part'],
    ['SAMPLE CITY VILLAGE - MAYOR', 'village; Sample City; Mayor; -; part'],
    ['MAYOR (Sample Court House)', 'city; Sample Court House; Mayor; -; part'],
    ['President of Council (Sampleton)', 'city; Sampleton; President of Council; -; part'],
    ['Clerk - Treasurer - SAMPLETON VILLAGE', 'village; Sampleton; Clerk-Treasurer; -; part'],
    ['Sampleton Village Clerk/Treasurer', 'village; Sampleton; Clerk-Treasurer; -; part'],
    ['City Attorney-City of Sampleton', 'city; Sampleton; Director of Law; -; part'],
    ['TREASURER - CITY OF SAMPLETON', 'city; Sampleton; Treasurer; -; part'],
  ])('reads the municipality of %s', (heading, expected) => {
    expect(read(heading)).toBe(expected);
  });

  it.each([
    ['SAMPLE TOWNSHP TRUSTEE', 'township; Sample Township; Township Trustee; -; whole'],
    ['Township Trustee (Sample)', 'township; Sample Township; Township Trustee; -; whole'],
    ['SAMPLE TWP. TRUSTEES', 'township; Sample Township; Township Trustee; -; whole'],
    ['Trustee Sample Township', 'township; Sample Township; Township Trustee; -; whole'],
    [
      'TOWNSHIP TRUSTEE (SAMPLE) UTE 12-31-27',
      'township; Sample Township; Township Trustee; -; part',
    ],
    [
      'Fiscal Officer (Sample Township)',
      'township; Sample Township; Township Fiscal Officer; -; part',
    ],
    [
      'FOR TOWNSHIP FISCAL OFFICER - SAMPLE',
      'township; Sample Township; Township Fiscal Officer; -; part',
    ],
    ['SAMPLE FISCAL OFFICER', 'open; Sample; Fiscal Officer; -; part'],
  ])('reads the township of %s', (heading, expected) => {
    expect(read(heading)).toBe(expected);
  });

  it.each([
    ['SAMPLE LSD BOARD OF EDUCATION', 'Sample Local School District', 'whole'],
    ['SAMPLE CSD - MEMBER OF BOARD OF EDUCATION', 'Sample City School District', 'whole'],
    [
      'Member of Board of Education SAMPLE EVSD',
      'Sample Exempted Village School District',
      'whole',
    ],
    ['MEMBER OF BOARD OF EDUCATION (2) - SAMPLE CITY SCHOOLS', 'Sample City Schools', 'part'],
    [
      'Board of Education - Sample Heights LSD (3).',
      'Sample Heights Local School District',
      'part',
    ],
    ['Member of Board of Education (Sample-Test) UTE 12-31-27', 'Sample-Test', 'part'],
    ['SAMPLE LOCAL SCH BRD', 'Sample Local', 'whole'],
  ])('reads the school district of %s', (heading, unit, size) => {
    expect(read(heading)).toBe(`school_district; ${unit}; Member, Board of Education; -; ${size}`);
  });

  it('reads short forms and hidden codes only for the county that uses them', () => {
    expect(read('Member of Council-at-Large MOL', 'Lake')).toContain('Mentor-On-The-Lake');
    expect(read('ALSD Board of Education', 'Paulding')).toContain('Antwerp Local School District');
    expect(read('MEMBER OF BOARD OF EDUCATION -BKVL', 'Preble')).toContain('Brookville');
    expect(read('FOR MEMBER OF COUNCIL', 'Brown', '5ABVL')).toContain('village; Aberdeen');
    expect(read('MEMBER OF COUNCIL (2ND WARD)', 'Union', '14DW02')).toContain('Dublin');
    expect(read('MEMBER OF COUNCIL - FIRST WARD', 'Logan', '141WRD')).toBe(
      'city; Bellefontaine; City Council Member; Ward 1; part',
    );
    expect(read('TOWNSHIP TRUSTEE', 'Union', '6WATW')).toBe(
      'township; Washington Township; Township Trustee; -; whole',
    );
    expect(read('MEMBER OF BOARD OF EDUCATION', 'Union', '8TRLS')).toBe(
      'school_district; Triad Local School District; Member, Board of Education; -; whole',
    );
    // The code of another kind of place gives no office.
    expect(read('TOWNSHIP TRUSTEE', 'Union', '8TRLS')).toBeNull();
    expect(read('MEMBER OF COUNCIL', 'Union', '6WATW')).toBeNull();
    expect(read('MAYOR', 'Union', '8TRLS')).toBe('no_place');
    expect(read('TOWNSHIP FISCAL OFFICER', 'Union', '4DBCY')).toBe('no_place');
    expect(read('FOR MEMBER OF COUNCIL', 'Brown', '5ZZVL')).toBe('no_place');
    expect(read('FOR MEMBER OF COUNCIL', 'Union', '5ABVL')).toBe('no_place');
  });

  it('gives no office without a place, an elected post or an office of the app', () => {
    for (const heading of [
      'FOR MAYOR',
      'MEMBER OF COUNCIL',
      'TOWNSHIP TRUSTEES',
      'CITY LAW DIRECTOR',
      'Treasurer',
      'FOR MEMBER OF BOARD OF EDUCATION',
      'SAMPLETON - MEMBER OF COUNCIL - TESTVILLE',
    ]) {
      expect(read(heading), heading).toBe('no_place');
    }
    for (const heading of [
      'Clerk - SAMPLETON VILLAGE (APPOINTED POSITION)',
      'Fiscal Officer (Appointed) - SAMPLETON VILLAGE',
      'Sampleton Village Administrator',
      'DIRECTOR OF FINANCE - CITY OF SAMPLETON',
    ]) {
      expect(read(heading), heading).toBe('appointed_staff');
    }
    for (const heading of [
      'Member of Governing Board of Educational Service Center of Sample-Subdisrtict 3',
      'SAMPLE GOVERNING BRD',
      'MEMBER OF CHARTER REVIEW COMMISSION AT LARGE (3) - CITY OF SAMPLETON',
      'CLERK OF MUNICIPAL COURT (SAMPLETON)',
    ]) {
      expect(read(heading), heading).toBe('no_office');
    }
    for (const heading of [
      'President',
      'Representative To Congress (5th District)',
      'Member of State Central Committee, Woman (2nd District)',
      '5TH ST BRD OF EDUCATION',
    ]) {
      expect(read(heading), heading).toBe('non_local');
    }
    expect(read('SAMPLE HISTORICAL SOCIETY')).toBeNull();
    expect(read('')).toBeNull();
  });

  it('reads districts by their short words and without the note on the county they come from', () => {
    for (const heading of [
      'SAMPLE LOCAL SCHOOLS (2) (OVERLAP FROM TEST COUNTY)',
      'SAMPLE EXEMPTED VILLAGE SD (3)',
      'SAMPLE CITY SCHOOLS',
    ]) {
      expect(read(heading), heading).toMatch(
        /^school_district; Sample [A-Z][A-Za-z ]+; Member, Board of Education; -; /u,
      );
    }
    expect(read('SAMPLE TOWNSHIP TRUSTEES (OVERLAP FROM TEST)')).toContain('Sample Township');
  });

  it('reads county offices with and without the word county', () => {
    expect(read('TREASURER', 'Example', '004CO')).toBe(
      'county; Example County; Treasurer; -; part',
    );
    expect(read('TREASURER', 'Example', '4SMCY')).toBe('no_place');
    expect(read('U.S. SENATE')).toBe('non_local');
    expect(read('85TH STATE HOUSE OF REPRESENTATIVES')).toBe('non_local');
    expect(read('FOR COUNTY COMMISSIONER')).toBe(
      'county; Example County; County Commissioner; -; whole',
    );
    expect(read('Coroner')).toBe('county; Example County; Coroner; -; part');
    expect(read('Clerk of Court of Common Pleas')).toContain('county; Example County; Clerk of');
  });
});
