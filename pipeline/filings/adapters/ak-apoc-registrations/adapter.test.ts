import { join } from 'node:path';
import { AllowedFilingRowSchema, looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  AK_APOC_ALLOWED_COLUMNS,
  AK_APOC_REGISTRATIONS_SOURCE_ID,
  akApocRegistrations,
  parseAkApocRegistrations,
  stripApocRegistrationsCsv,
} from './adapter.ts';

const FIXTURE = join(import.meta.dirname, '__fixtures__', 'apoc-registrations-6cols.csv');

function makeContext(overrides: Partial<ParseContext> = {}): ParseContext {
  return {
    state: 'AK',
    today: '2026-12-27',
    checkedAt: '2026-12-27T04:50:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [
      {
        key: 'ak-cordova-city-governing-body|2027-03-02|general|',
        officeSlug: 'ak-cordova-city-governing-body',
        date: '2027-03-02',
        kind: 'general',
        party: null,
      },
      {
        key: 'ak-cordova-city-school-district-school-board|2027-03-02|general|',
        officeSlug: 'ak-cordova-city-school-district-school-board',
        date: '2027-03-02',
        kind: 'general',
        party: null,
      },
    ],
    tracks: [],
    officeholders: [],
    ...overrides,
  };
}

describe('Alaska APOC open campaign registrations adapter', () => {
  it('parses the real 6-column PII-free saved sample with committee_registered status and withholds blank offices and past years', async () => {
    const { bytes, meta } = await readSavedSample(FIXTURE);
    expect(meta.url).toContain('github.com/NickCrews/apoc-data/releases/download/');
    expect(meta.originalSha256).toBeDefined();

    // Fixture itself contains only the six allowed public headers and zero PII.
    const text = Buffer.from(bytes).toString('utf8');
    const [firstLine] = text.split('\n');
    expect(firstLine).toBe(AK_APOC_ALLOWED_COLUMNS.join(','));
    expect(looksPersonal(text)).toBe(false);

    const result = parseAkApocRegistrations(bytes, makeContext());
    expect(result.errors).toBe(0);
    // 7 rows for 2027 in the real APOC release: 5 with an office (4 Mayor + 1 School Board), 2 blank office withheld.
    // 8 rows for 2026 are withheld as past elections (today = 2026-12-27).
    expect(result.rows).toHaveLength(5);
    expect(result.counts).toEqual({ noOffice: 2, pastElection: 8 });
    expect(result.withheld).toBe(10);

    for (const item of result.rows) {
      expect(AllowedFilingRowSchema.parse(item.row)).toEqual(item.row);
      expect(item.row.status).toBe('committee_registered');
      expect(item.row.party).toBeNull();
      expect(item.row.jurisdiction_text).toBe('Anchorage, City and Borough');
    }

    const mayorCount = result.rows.filter(
      (r) => r.officeHint === 'ak-anchorage-municipality-mayor-of-anchorage',
    ).length;
    const schoolCount = result.rows.filter(
      (r) => r.officeHint === 'ak-anchorage-school-district',
    ).length;
    expect(mayorCount).toBe(4);
    expect(schoolCount).toBe(1);
  });

  it('strips bank names, home addresses, phones, and emails in memory before retention', () => {
    const rawWithPii = [
      'Report Year,Display Name,Election,Municipality,Office,Status,Bank Name,Address,Phone,Email',
      '2027,Jane Sample,Cordova Municipal Election,"Cordova, City of",City Council,Filed,First National Bank Alaska,123 Main St Cordova AK 99574,907-555-0100,jane@example.test',
      '2027,Alex Sample,Cordova Municipal Election,"Cordova, City of",School Board,Filed,Wells Fargo,456 Harbor Rd Cordova AK 99574,907-555-0199,alex@example.test',
    ].join('\n');

    const strippedBytes = stripApocRegistrationsCsv(Buffer.from(rawWithPii, 'utf8'));
    const strippedText = Buffer.from(strippedBytes).toString('utf8');

    expect(strippedText).not.toContain('First National Bank');
    expect(strippedText).not.toContain('Wells Fargo');
    expect(strippedText).not.toContain('123 Main St');
    expect(strippedText).not.toContain('907-555-0100');
    expect(strippedText).not.toContain('jane@example.test');
    expect(strippedText.split('\n')[0]).toBe(AK_APOC_ALLOWED_COLUMNS.join(','));

    // Cordova 2027 registrations resolve to the verified 2027-03-02 municipal election and Cordova slugs.
    const parsed = parseAkApocRegistrations(strippedBytes, makeContext());
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);
    expect(
      parsed.rows.map((r) => [r.row.name, r.officeHint, r.row.election_date, r.row.status]),
    ).toEqual([
      ['Jane Sample', 'ak-cordova-city-governing-body', '2027-03-02', 'committee_registered'],
      [
        'Alex Sample',
        'ak-cordova-city-school-district-school-board',
        '2027-03-02',
        'committee_registered',
      ],
    ]);
  });

  it('rejects malformed or missing-column input', () => {
    expect(akApocRegistrations.id).toBe(AK_APOC_REGISTRATIONS_SOURCE_ID);
    expect(akApocRegistrations.state).toBe('AK');
    expect(() => stripApocRegistrationsCsv(Buffer.from('<html>Error</html>'))).toThrow(
      FilingFormatError,
    );
    expect(() =>
      stripApocRegistrationsCsv(Buffer.from('Report Year,Display Name,Office\n2027,A,Mayor\n')),
    ).toThrow(FilingFormatError);
  });
});
