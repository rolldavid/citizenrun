import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  IA_ECDB_FINANCE_COLUMNS,
  IA_ECDB_FINANCE_PAGE,
  IA_ECDB_FINANCE_SOURCE_ID,
  IA_ECDB_FORBIDDEN_COLUMNS,
  createIaEcdbFinance,
  parseIaEcdbFinance,
  stripIaEcdbCommittees,
} from './adapter.ts';

const PARSE_CTX: ParseContext = {
  state: 'IA',
  today: '2026-12-30',
  checkedAt: '2026-12-30T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

const FULL_CSV = [
  [...IA_ECDB_FINANCE_COLUMNS, ...IA_ECDB_FORBIDDEN_COLUMNS].join(','),
  [
    '2701',
    'State House',
    'Rivera for Iowa House',
    'Alex Rivera',
    'State Representative',
    '42',
    'Democratic',
    'Polk',
    '2028',
    '2028-11-07',
    'Chair Sample',
    '123 Fixture Ave',
    'Des Moines IA 50309',
    '555-0100',
    'chair@example.test',
    'Treasurer Sample',
    '456 Sample Blvd',
    'Des Moines IA 50309',
    '555-0101',
    'treas@example.test',
    '',
    '',
    '',
    'Contact Sample',
    '100 Example Ln',
    'Des Moines IA 50309',
    '555-0102',
    '200 Sample St',
    'Des Moines IA 50309',
    '555-0103',
    'alex@example.test',
  ].join(','),
  [
    '2702',
    'County',
    'Chen for Supervisor',
    'Jordan Chen',
    'County Supervisor',
    '2',
    'Republican',
    'Story',
    '2028',
    '',
    ...IA_ECDB_FORBIDDEN_COLUMNS.map(() => ''),
  ].join(','),
  // Committee type implies office when office_sought is blank.
  [
    '2703',
    'State Senate',
    'Patel for Senate',
    'Morgan Patel',
    '',
    '17',
    'Independent',
    '',
    '2028',
    '',
    ...IA_ECDB_FORBIDDEN_COLUMNS.map(() => ''),
  ].join(','),
  // Non-candidate PAC is withheld.
  [
    '9001',
    'State PAC',
    'Fixture Civic PAC',
    '',
    '',
    '',
    '',
    '',
    '2028',
    '',
    ...IA_ECDB_FORBIDDEN_COLUMNS.map(() => ''),
  ].join(','),
  // Past election is withheld.
  [
    '2601',
    'Governor',
    'Brooks for Governor',
    'Dana Brooks',
    'Governor',
    'Statewide',
    'Democratic',
    '',
    '2026',
    '2026-11-03',
    ...IA_ECDB_FORBIDDEN_COLUMNS.map(() => ''),
  ].join(','),
].join('\n');

describe('the Iowa ECDB finance registrations adapter', () => {
  it('strips all 21 contact/PII columns in memory and parses upcoming candidate registrations', async () => {
    const stripped = await stripIaEcdbCommittees(new TextEncoder().encode(FULL_CSV));
    const strippedText = Buffer.from(stripped).toString('utf8');

    for (const forbidden of [
      '123 Fixture Ave',
      '456 Sample Blvd',
      '100 Example Ln',
      '200 Sample St',
      'chair@example.test',
      'treas@example.test',
      'alex@example.test',
      '555-0100',
      '555-0103',
      'candidate_email',
      'candidate_address',
      'treasurer_phone',
    ]) {
      expect(strippedText).not.toContain(forbidden);
    }

    const result = parseIaEcdbFinance(stripped, PARSE_CTX);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(3);
    expect(result.counts).toEqual({
      notCandidate: 1,
      noOffice: 0,
      pastElection: 1,
    });
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('committee_registered');
      expect(filing.row.source_url).toBe(IA_ECDB_FINANCE_PAGE);
    }
    expectNoPersonalData(result.rows);

    const byName = new Map(result.rows.map((item) => [item.row.name, item]));
    expect(byName.get('Alex Rivera')?.row).toMatchObject({
      party: 'democratic',
      district_text: 'District 42',
      jurisdiction_text: 'Polk',
      election_date: '2028-11-07',
    });
    expect(byName.get('Jordan Chen')?.row).toMatchObject({
      party: 'republican',
      district_text: 'District 2',
      jurisdiction_text: 'Story',
      election_date: '2028-11-07',
    });
    expect(byName.get('Morgan Patel')?.row).toMatchObject({
      office_text: 'State Senator, District 17',
      district_text: 'District 17',
      party: 'independent',
    });
  });

  it('rejects personal data embedded in candidate fields and rejects HTML error bodies', () => {
    const poisoned = [
      IA_ECDB_FINANCE_COLUMNS.join(','),
      '2799,State House,Bad Committee,person@example.test,State Representative,5,Democratic,Polk,2028,2028-11-07',
    ].join('\n');
    const result = parseIaEcdbFinance(new TextEncoder().encode(poisoned), PARSE_CTX);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toBe(1);

    expect(() =>
      parseIaEcdbFinance(new TextEncoder().encode('<html>blocked</html>'), PARSE_CTX),
    ).toThrow(FilingFormatError);
  });

  it('fetches via form session, stores only the stripped CSV, and returns null when unchanged', async () => {
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-30T12:00:00.000Z' });
    const adapter = createIaEcdbFinance({
      openSession: () =>
        Promise.resolve({
          exportAfterForm: () =>
            Promise.resolve({
              bytes: new TextEncoder().encode(FULL_CSV),
              status: 200,
              finalUrl: IA_ECDB_FINANCE_PAGE,
              contentType: 'text/csv',
            }),
          close: () => Promise.resolve(),
        } as never),
    });

    const first = await adapter.fetch({ run, parse: PARSE_CTX, previous: null });
    expect(first).not.toBeNull();
    expect(adapter.id).toBe(IA_ECDB_FINANCE_SOURCE_ID);

    const stored = await bucket.getBytes(first?.bodyKey ?? '');
    expect(stored).not.toBeNull();
    expect(Buffer.from(stored ?? new Uint8Array()).toString('utf8')).not.toContain(
      'alex@example.test',
    );

    const second = await adapter.fetch({
      run,
      parse: PARSE_CTX,
      previous: first === null ? null : { ...first, rawKey: first.bodyKey },
    });
    expect(second).toBeNull();
  });
});
