import { describe, expect, it } from 'vitest';
import { groupRegister } from '../../pay/group.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import type { ParsedListingRow } from '../census-gus.ts';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { PAY_REGISTER_ENTRIES } from './index.ts';
import {
  GA_DCA_COUNTY_SOURCE_ID,
  GA_DCA_COUNTY_URL,
  GA_DCA_MIN_ANNUAL_CENTS,
  GA_DCA_MUNICIPAL_SOURCE_ID,
  GA_DCA_MUNICIPAL_URL,
  GA_DCA_SURVEYS,
  GA_DCA_TITLE_MAP,
  GaDcaSurveyError,
  gaDcaPageLines,
  gaDcaProof,
  gaDcaRecords,
  gaDcaRegister,
  matchGaDcaHeading,
  matchGeorgiaCity,
  parseDollarCents,
  parseGaDcaSurveyText,
} from './ga-dca.ts';

function listingRow(
  pid6: string,
  unit_name: string,
  unit_type: string,
  fips_county: string,
): ParsedListingRow {
  return {
    tab: 'General Purpose',
    pid6,
    state: 'GA',
    unit_name,
    unit_type,
    title: null,
    city: null,
    zip: null,
    web_address: null,
    political_code_description: null,
    population: null,
    population_source_year: null,
    fips_state: '13',
    fips_county,
    fips_place: null,
    county_area_name: null,
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: null,
    parent_pid6: null,
    parent_unit_name: null,
  };
}

const GA_UNITS = buildUnitIndex(
  [
    listingRow('100001', 'Fulton County', '1 - COUNTY', '121'),
    listingRow('100002', 'DeKalb County', '1 - COUNTY', '089'),
    listingRow('100003', 'Cobb County', '1 - COUNTY', '067'),
    listingRow('100004', 'Chatham County', '1 - COUNTY', '051'),
    listingRow('200001', 'Atlanta city', '2 - MUNICIPAL', '121'),
    listingRow('200002', 'Savannah city', '2 - MUNICIPAL', '051'),
    listingRow('200003', 'Marietta city', '2 - MUNICIPAL', '067'),
    listingRow('200004', 'Decatur city', '2 - MUNICIPAL', '089'),
    // Ambiguous city name in two counties: must never guess.
    listingRow('200098', 'Midway city', '2 - MUNICIPAL', '121'),
    listingRow('200099', 'Midway city', '2 - MUNICIPAL', '051'),
  ],
  'GA',
);

const COUNTY_SPEC = GA_DCA_SURVEYS.find((s) => s.id === GA_DCA_COUNTY_SOURCE_ID);
const MUNI_SPEC = GA_DCA_SURVEYS.find((s) => s.id === GA_DCA_MUNICIPAL_SOURCE_ID);
if (COUNTY_SPEC === undefined || MUNI_SPEC === undefined) {
  throw new Error('missing GA DCA specs');
}

describe('ga-dca: headings, currency and 2-up layout parsing', () => {
  it('recognizes municipal and county headings and flags Mayor Pro Tem for exclusion', () => {
    expect(matchGaDcaHeading('Mayor')).toEqual({ kind: 'position', position: 'Mayor' });
    expect(matchGaDcaHeading('City Council Member')).toEqual({
      kind: 'position',
      position: 'City Council Member',
    });
    expect(matchGaDcaHeading('Mayor Pro Tem')).toEqual({ kind: 'skip_mayor_pro_tem' });
    expect(matchGaDcaHeading('Sheriff')).toEqual({ kind: 'position', position: 'Sheriff' });
    expect(matchGaDcaHeading('Clerk of Superior Court')).toEqual({
      kind: 'position',
      position: 'Clerk of Superior Court',
    });
    expect(matchGaDcaHeading('Tax Commissioner')).toEqual({
      kind: 'position',
      position: 'Tax Commissioner',
    });
    expect(matchGaDcaHeading('Judge of Probate Court')).toEqual({
      kind: 'position',
      position: 'Judge of Probate Court',
    });
    expect(matchGaDcaHeading('Atlanta $40,000 Yrly')).toBeNull();
  });

  it('parses dollar strings into cents cleanly', () => {
    expect(parseDollarCents('$12,345')).toBe(1_234_500);
    expect(parseDollarCents('12,345.50')).toBe(1_234_550);
    expect(parseDollarCents('$300')).toBe(GA_DCA_MIN_ANNUAL_CENTS);
    expect(parseDollarCents('n/a')).toBeNull();
  });

  it('reconstructs ordered lines from 2-up (three columns repeated twice per page) PDF coordinates', () => {
    const items = [
      // Page header and section heading
      { str: 'Mayor', x: 250, y: 740 },
      // Left 3-column block (row 1 and row 2)
      { str: 'Atlanta', x: 40, y: 700 },
      { str: '$188,270', x: 180, y: 700 },
      { str: 'Yrly', x: 245, y: 700 },
      { str: 'Decatur', x: 40, y: 685 },
      { str: '$12,000', x: 180, y: 685 },
      { str: 'Yrly', x: 245, y: 685 },
      // Right 3-column block (row 1 and row 2)
      { str: 'Marietta', x: 320, y: 700 },
      { str: '$28,000', x: 460, y: 700 },
      { str: 'Yrly', x: 525, y: 700 },
      { str: 'Savannah', x: 320, y: 685 },
      { str: '$75,000', x: 460, y: 685 },
      { str: 'Yrly', x: 525, y: 685 },
    ];
    const lines = gaDcaPageLines(items, 300);
    expect(lines).toEqual([
      'Mayor',
      'Atlanta $188,270 Yrly',
      'Decatur $12,000 Yrly',
      'Marietta $28,000 Yrly',
      'Savannah $75,000 Yrly',
    ]);
  });

  it('keeps each office heading in its own column on multi-office 2-up pages so Chair pay never becomes Commissioner pay', () => {
    const multiOfficeItems = [
      // Left column starts with County Commission Chairman, then transitions to County Commissioner
      { str: 'County Commission Chairman', x: 40, y: 740 },
      { str: 'Fulton', x: 40, y: 710 },
      { str: '$55,000', x: 180, y: 710 },
      { str: 'Yrly', x: 245, y: 710 },
      { str: 'DeKalb', x: 40, y: 690 },
      { str: '$48,000', x: 180, y: 690 },
      { str: 'Yrly', x: 245, y: 690 },
      // Mid-left heading transition to County Commissioner
      { str: 'County Commissioner', x: 40, y: 650 },
      { str: 'Fulton', x: 40, y: 620 },
      { str: '$32,000', x: 180, y: 620 },
      { str: 'Yrly', x: 245, y: 620 },
      // Right column continues County Commissioner, then transitions to Coroner
      { str: 'DeKalb', x: 320, y: 710 },
      { str: '$29,000', x: 460, y: 710 },
      { str: 'Yrly', x: 525, y: 710 },
      { str: 'Coroner', x: 320, y: 650 },
      { str: 'Chatham', x: 320, y: 620 },
      { str: '$78,000', x: 460, y: 620 },
      { str: 'Yrly', x: 525, y: 620 },
    ];

    const lines = gaDcaPageLines(multiOfficeItems, 300);
    expect(lines).toEqual([
      'County Commission Chairman',
      'Fulton $55,000 Yrly',
      'DeKalb $48,000 Yrly',
      'County Commissioner',
      'Fulton $32,000 Yrly',
      'DeKalb $29,000 Yrly',
      'Coroner',
      'Chatham $78,000 Yrly',
    ]);

    const parsed = parseGaDcaSurveyText(lines.join('\n'), 'county');
    expect(parsed.entries).toEqual([
      {
        jurisdiction: 'Fulton',
        kind: 'county',
        position: 'County Commission Chairman',
        annualCents: 5_500_000,
        year: 2022,
      },
      {
        jurisdiction: 'DeKalb',
        kind: 'county',
        position: 'County Commission Chairman',
        annualCents: 4_800_000,
        year: 2022,
      },
      {
        jurisdiction: 'Fulton',
        kind: 'county',
        position: 'County Commissioner',
        annualCents: 3_200_000,
        year: 2022,
      },
      {
        jurisdiction: 'DeKalb',
        kind: 'county',
        position: 'County Commissioner',
        annualCents: 2_900_000,
        year: 2022,
      },
      {
        jurisdiction: 'Chatham',
        kind: 'county',
        position: 'Coroner',
        annualCents: 7_800_000,
        year: 2022,
      },
    ]);
  });

  it('keeps a centered heading whole when its tokens straddle midX', () => {
    const centeredItems = [
      { str: 'County Commission', x: 240, y: 740 },
      { str: 'Chairman', x: 315, y: 740 },
      { str: 'Cobb', x: 40, y: 700 },
      { str: '$120,000', x: 180, y: 700 },
      { str: 'Yrly', x: 245, y: 700 },
      { str: 'Chatham', x: 320, y: 700 },
      { str: '$95,000', x: 460, y: 700 },
      { str: 'Yrly', x: 525, y: 700 },
    ];
    const lines = gaDcaPageLines(centeredItems, 300);
    expect(lines).toEqual([
      'County Commission Chairman',
      'Cobb $120,000 Yrly',
      'Chatham $95,000 Yrly',
    ]);
  });

  it('parses both 2-up horizontal lines and filters non-annual, <$300 yearly, and Mayor Pro Tem rows', () => {
    const sampleMunicipalText = [
      '2022 Municipal Elected Officials Salary Survey',
      'Georgia Department of Community Affairs',
      'Mayor',
      'Municipality   Salary   Unit      Municipality   Salary   Unit',
      'Atlanta   $188,270   Yrly         Savannah   $75,000   Yrly',
      'Marietta   $28,000   Annual       Decatur   $150   Yrly',
      'Smalltown   $75   /Occur.         Othertown   $22.50   Hrly',
      'Mayor Pro Tem',
      'Atlanta   $72,000   Yrly          Savannah   $36,000   Yrly',
      'City Council Member',
      'Atlanta   $72,360   Yrly          Savannah   $30,000   Yrly',
      'Marietta   $15,000   Yrly         Decatur   $9,600   Yrly',
      'Midway   $2,400   Yrly',
    ].join('\n');

    const parsed = parseGaDcaSurveyText(sampleMunicipalText, 'municipal');
    expect(parsed.skippedMayorProTem).toBe(2);
    expect(parsed.skippedNonAnnual).toBe(2);
    expect(parsed.skippedBelowMin).toBe(1);
    expect(parsed.entries).toEqual([
      {
        jurisdiction: 'Atlanta',
        kind: 'city',
        position: 'Mayor',
        annualCents: 18_827_000,
        year: 2022,
      },
      {
        jurisdiction: 'Savannah',
        kind: 'city',
        position: 'Mayor',
        annualCents: 7_500_000,
        year: 2022,
      },
      {
        jurisdiction: 'Marietta',
        kind: 'city',
        position: 'Mayor',
        annualCents: 2_800_000,
        year: 2022,
      },
      {
        jurisdiction: 'Atlanta',
        kind: 'city',
        position: 'City Council Member',
        annualCents: 7_236_000,
        year: 2022,
      },
      {
        jurisdiction: 'Savannah',
        kind: 'city',
        position: 'City Council Member',
        annualCents: 3_000_000,
        year: 2022,
      },
      {
        jurisdiction: 'Marietta',
        kind: 'city',
        position: 'City Council Member',
        annualCents: 1_500_000,
        year: 2022,
      },
      {
        jurisdiction: 'Decatur',
        kind: 'city',
        position: 'City Council Member',
        annualCents: 960_000,
        year: 2022,
      },
      {
        jurisdiction: 'Midway',
        kind: 'city',
        position: 'City Council Member',
        annualCents: 240_000,
        year: 2022,
      },
    ]);

    // Ambiguous city (Midway exists in two counties) is never guessed during unit join.
    expect(matchGeorgiaCity(GA_UNITS, 'Midway')).toBeNull();
    expect(matchGeorgiaCity(GA_UNITS, 'Atlanta')?.key).toBe('census:200001');

    const records = gaDcaRecords(sampleMunicipalText, GA_UNITS, MUNI_SPEC);
    expect(records).toHaveLength(7);
    expect(records.every((r) => r.year === 2022 && r.source_url === GA_DCA_MUNICIPAL_URL)).toBe(
      true,
    );
    expect(records.some((r) => r.position.toLowerCase().includes('pro tem'))).toBe(false);
    // Strictly PII-free: no name field on any record.
    for (const rec of records) {
      expect('name' in rec).toBe(false);
      expect(rec.rate).toMatchObject({ kind: 'salary', period: 'year' });
      expect(rec.paid_cents).toBeNull();
    }
  });

  it('parses county officers, groups into PayRegisterRows, and formats dated historical quotes', async () => {
    const sampleCountyText = [
      '2022 County Elected Officials Salary Survey',
      'Sheriff',
      'Fulton   $178,500   Yrly          DeKalb   $165,000   Yrly',
      'Cobb   $158,000   Yrly            Chatham   $142,000   Yrly',
      'Tax Commissioner',
      'Fulton   $155,000   Yrly          Cobb   $144,000   Yrly',
      'Coroner',
      'Fulton   $250   Yrly              Chatham   $78,000   Yrly',
      'Cobb   $125   /Occur.',
    ].join('\n');

    const register = gaDcaRegister(COUNTY_SPEC, () => Promise.resolve(sampleCountyText));
    const ctx = filingsRunContext({
      bucket: createMemoryBucket(),
      now: new Date('2026-12-24T12:00:00.000Z'),
    });
    const edition = await register.fetch(ctx);
    expect(edition).toEqual({
      edition: '2022',
      downloaded_on: '2026-12-24',
      source_url: GA_DCA_COUNTY_URL,
    });

    const records = [];
    for await (const rec of register.rows(ctx, 'GA', GA_UNITS)) {
      records.push(rec);
    }
    expect(records).toHaveLength(7);

    const matched = records.map((rec) => {
      if (!('pid6' in rec.unit)) throw new Error('expected pid6 unit');
      return {
        year: rec.year,
        position: rec.position,
        ...(rec.annual_observed === undefined ? {} : { annual_observed: rec.annual_observed }),
        rate: rec.rate,
        paid_cents: rec.paid_cents,
        health_cents: rec.health_cents,
        retirement_cents: rec.retirement_cents,
        source_url: rec.source_url,
        jurisdiction_key: `census:${rec.unit.pid6}`,
      };
    });

    const grouped = groupRegister(matched, GA_DCA_TITLE_MAP, new Map(), {
      register: GA_DCA_COUNTY_SOURCE_ID,
      checkedAt: '2026-12-24T12:00:00.000Z',
    });
    expect(grouped.counts[`positions_unmapped:${GA_DCA_COUNTY_SOURCE_ID}`]).toBe(0);
    expect(grouped.rows).toHaveLength(7);

    const fultonSheriff = grouped.rows.find(
      (r) => r.jurisdiction_key === 'census:100001' && r.office_type_id === 'sheriff',
    );
    expect(fultonSheriff).toBeDefined();
    if (fultonSheriff === undefined) throw new Error('missing row');
    const proved = gaDcaProof(fultonSheriff, GA_UNITS);
    expect(proved.quote).toBe(
      'Georgia Department of Community Affairs, 2022 County Elected Officials Salary Survey (historical), Fulton County, Sheriff: reported annual salary $178,500',
    );
  });

  it('rejects non-GA unit indices cleanly', () => {
    const flUnits = buildUnitIndex([], 'FL');
    expect(() => gaDcaRecords('Mayor\nAtlanta $100,000 Yrly', flUnits, MUNI_SPEC)).toThrow(
      GaDcaSurveyError,
    );
  });

  it('registers both Georgia DCA surveys in PAY_REGISTER_ENTRIES', () => {
    const registeredIds = PAY_REGISTER_ENTRIES.map((entry) => entry.register.id);
    expect(registeredIds).toContain(GA_DCA_COUNTY_SOURCE_ID);
    expect(registeredIds).toContain(GA_DCA_MUNICIPAL_SOURCE_ID);
  });
});
