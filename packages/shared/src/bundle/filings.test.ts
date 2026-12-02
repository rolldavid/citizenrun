import { describe, expect, it } from 'vitest';
import {
  AllowedFilingRowSchema,
  BFilingSchema,
  CandidacyStatusFromFilingSchema,
  filingRowLooksPersonal,
} from './filings.ts';
import type { BFiling } from './filings.ts';

// TEST-bundle-schema, the filings file (B-filings): one fixture row of the fixture state ZZ.

const KEY = 'ZZ|zz-fixture|2028-03-07|fixture county commissioner district 1|Fixture Person';

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: 'Fixture Person',
    first_name: 'Fixture',
    middle_name: null,
    last_name: 'Person',
    suffix: null,
    office_text: 'Fixture County Commissioner District 1',
    district_text: 'District 1',
    jurisdiction_text: 'Fixture County',
    party: 'nonpartisan',
    filed_on: '2027-12-04',
    status: 'filed',
    election_date: '2028-03-07',
    source_url: 'https://example.test/fixture-candidate-list.csv',
    ...overrides,
  };
}

function row(
  overrides: Record<string, unknown> = {},
  rawOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    source_key: KEY,
    filing_key: KEY,
    source: 'zz-fixture',
    state: 'ZZ',
    election_kind: 'primary',
    office_hint: 'zz-fixture-county-commissioner-district-1',
    raw: raw(rawOverrides),
    ...overrides,
  };
}

function parsed(
  overrides: Record<string, unknown> = {},
  rawOverrides: Record<string, unknown> = {},
): BFiling {
  return BFilingSchema.parse(row(overrides, rawOverrides));
}

describe('BFilingSchema', () => {
  it('accepts a valid filings row', () => {
    expect(BFilingSchema.safeParse(row()).success).toBe(true);
    expect(BFilingSchema.safeParse(row({ office_hint: null })).success).toBe(true);
    expect(AllowedFilingRowSchema.safeParse(raw()).success).toBe(true);
    const nulls = {
      first_name: null,
      last_name: null,
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
    };
    expect(BFilingSchema.safeParse(row({}, nulls)).success).toBe(true);
  });

  it('strict rows', () => {
    expect(BFilingSchema.safeParse(row({ email: 'x' })).success).toBe(false);
    expect(
      BFilingSchema.safeParse(row({}, { street_address: '123 Fixture St, Testville, ZZ 00000' }))
        .success,
    ).toBe(false);
    expect(BFilingSchema.safeParse(row({}, { phone: '919-555-0100' })).success).toBe(false);
  });

  it('rejects a missing key instead of treating it as null', () => {
    const r = raw();
    delete r.suffix;
    expect(BFilingSchema.safeParse(row({ raw: r })).success).toBe(false);
  });

  it('won and lost never come from a filing', () => {
    expect(BFilingSchema.safeParse(row({}, { status: 'won' })).success).toBe(false);
    expect(BFilingSchema.safeParse(row({}, { status: 'lost' })).success).toBe(false);
    const statuses = [
      'committee_registered',
      'filed',
      'qualified',
      'on_ballot',
      'advanced',
      'withdrawn',
      'disqualified',
    ];
    expect(CandidacyStatusFromFilingSchema.options).toEqual(statuses);
    for (const status of statuses) {
      expect(BFilingSchema.safeParse(row({}, { status })).success, status).toBe(true);
    }
  });

  it('links are https only', () => {
    for (const url of ['http://example.test/x', 'javascript:alert(1)', 'data:text/html,x']) {
      expect(BFilingSchema.safeParse(row({}, { source_url: url })).success, url).toBe(false);
    }
  });

  it('keys agree', () => {
    const other = 'ZZ|zz-fixture|2028-03-07|fixture county commissioner district 2|Fixture Person';
    expect(BFilingSchema.safeParse(row({ source_key: other })).success).toBe(false);
  });

  it('office hint is a slug', () => {
    expect(BFilingSchema.safeParse(row({ office_hint: 'Fixture County' })).success).toBe(false);
  });

  it('control characters and lengths', () => {
    expect(BFilingSchema.safeParse(row({}, { name: 'Fixture\u0007Person' })).success).toBe(false);
    expect(BFilingSchema.safeParse(row({}, { name: 'F'.repeat(200) })).success).toBe(true);
    expect(BFilingSchema.safeParse(row({}, { name: 'F'.repeat(201) })).success).toBe(false);
    expect(BFilingSchema.safeParse(row({}, { office_text: 'F'.repeat(300) })).success).toBe(true);
    expect(BFilingSchema.safeParse(row({}, { office_text: 'F'.repeat(301) })).success).toBe(false);
  });
});

describe('filingRowLooksPersonal', () => {
  it('is false for the clean fixture row', () => {
    expect(filingRowLooksPersonal(parsed())).toBe(false);
  });

  it('no personal contact fields', () => {
    expect(
      filingRowLooksPersonal(parsed({}, { office_text: '123 Fixture St, Testville, ZZ 00000' })),
    ).toBe(true);
    expect(filingRowLooksPersonal(parsed({}, { name: 'Fixture Person 919-555-0100' }))).toBe(true);
    expect(filingRowLooksPersonal(parsed({}, { district_text: 'fixture@example.test' }))).toBe(
      true,
    );
  });

  it('scans the fields outside raw too', () => {
    const key =
      'ZZ|zz-fixture|2028-03-07|fixture county commissioner district 1|fixture@example.test';
    expect(filingRowLooksPersonal(parsed({ source_key: key, filing_key: key }))).toBe(true);
  });
});
