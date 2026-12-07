import { describe, expect, it } from 'vitest';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { txFinanceParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  TX_FINANCE_CONTEST_RULES,
  officeText,
  officeTitle,
  ordinal,
  resolveOffice,
  titleOf,
} from './contest-map.ts';

/** A registration row of the fixture index's form for an office code, district, place and county. */
function row(code: string, district = '', place = '', county = ''): AllowedFilingRow {
  const title = officeTitle(code, '');
  if (title === null) {
    throw new Error('the code names no office');
  }
  return {
    name: 'Fixture, Person',
    first_name: 'Person',
    middle_name: null,
    last_name: 'Fixture',
    suffix: null,
    office_text: officeText(title, district, place, county),
    district_text: district === '' ? null : `District ${district}`,
    jurisdiction_text: county === '' ? 'Texas' : county,
    party: null,
    filed_on: '2026-01-01',
    status: 'committee_registered',
    election_date: '2026-11-03',
    source_url: 'https://www.ethics.texas.gov/data-reports/campaign-finance/search/',
  };
}

describe('the Texas finance-registration contest map', () => {
  it('every rule has a fixture case', () => {
    expect(TX_FINANCE_CONTEST_RULES.map((rule) => rule.id)).toEqual([
      'district-judge',
      'texas-office-rules',
    ]);
  });

  it('district-judge: the judicial district by its number', () => {
    expect(resolveOffice(row('JUDGEDIST', '133'), txFinanceParseContext)).toBe(
      'tx-texas-district-judge-133rd-judicial-district',
    );
    expect(resolveOffice(row('JUDGEDIST', '13'), txFinanceParseContext)).toBe(
      'tx-texas-district-judge-13th-judicial-district',
    );
    expect(resolveOffice(row('JUDGEDIST', '3'), txFinanceParseContext)).toBe(
      'tx-texas-district-judge-3rd-judicial-district',
    );
    // A district the context does not hold places nothing.
    expect(resolveOffice(row('JUDGEDIST', '999'), txFinanceParseContext)).toBeNull();
    expect(resolveOffice(row('JUDGEDIST'), txFinanceParseContext)).toBeNull();
  });

  it('texas-office-rules: the statewide offices by title', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['GOVERNOR', 'tx-texas-governor'],
      ['LTGOVERNOR', 'tx-texas-lieutenant-governor'],
      ['ATTYGEN', 'tx-texas-attorney-general'],
      ['COMPTROLLER', 'tx-texas-comptroller-of-public-accounts'],
      ['LANDCOMM', 'tx-texas-commissioner-of-the-general-land-office'],
    ];
    for (const [code, slug] of cases) {
      expect(resolveOffice(row(code), txFinanceParseContext)).toBe(slug);
    }
  });

  it('an office the rules do not place keeps a null hint', () => {
    expect(resolveOffice(row('STATESEN', '4'), txFinanceParseContext)).toBeNull();
    expect(resolveOffice(row('JUSTICE_SC', '', '7'), txFinanceParseContext)).toBeNull();
    expect(resolveOffice(row('PARTYCHAIRCO', '', '', 'Harris'), txFinanceParseContext)).toBeNull();
  });

  it('writes and reads back the office text', () => {
    expect(officeText('District Judge', '133', '', '')).toBe('District Judge, District 133');
    expect(officeText('Supreme Court Justice', '', '7', '')).toBe('Supreme Court Justice, Place 7');
    expect(officeText('District Attorney', '31', '', 'Chambers, Liberty')).toBe(
      'District Attorney, District 31 (Chambers, Liberty)',
    );
    expect(titleOf('District Attorney, District 31 (Chambers, Liberty)')).toBe('District Attorney');
    expect(titleOf('Court of Appeals, Justice, District 5, Place 12')).toBe(
      'Court of Appeals, Justice',
    );
    expect(officeTitle('NONE', '')).toBeNull();
    expect(officeTitle('', 'Fixture Office')).toBeNull();
    expect(officeTitle('OTHER', 'Fixture Office')).toBe('Fixture Office');
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111, 133].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '101st',
      '111th',
      '133rd',
    ]);
  });
});
