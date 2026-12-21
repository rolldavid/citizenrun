// A made-up Form 3 filing with SB17 operating expenditures, for the own-spending reader's tests:
// every payee name starts with "Fixture", every address state is ZZ, every ZIP code is a fixture
// value, and the committee id is a fixture id no committee holds.
import type { FecMapping } from '../mapping.ts';
import { fecLine, filingBytes, hdrLine } from './zz-build-filing.ts';

export const FIXTURE_CAMPAIGN = 'C99999903';

/** An F3N form line for the fixture campaign with line 17 set (column A). */
export function f3Line(
  mapping: FecMapping,
  values: Readonly<Record<string, string>> = {},
  form = 'F3N',
): string {
  return fecLine(mapping, form, {
    filer_committee_id_number: FIXTURE_CAMPAIGN,
    committee_name: 'Fixture for Congress',
    report_code: 'Q3',
    coverage_from_date: '20260701',
    coverage_through_date: '20260930',
    ...values,
  });
}

/** An SB17 operating expenditure of the fixture campaign. */
export function sb17Line(mapping: FecMapping, values: Readonly<Record<string, string>>): string {
  return fecLine(mapping, 'SB17', {
    filer_committee_id_number: FIXTURE_CAMPAIGN,
    expenditure_date: '20260815',
    payee_city: 'Testville',
    payee_state: 'ZZ',
    payee_street_1: '123 Fixture St',
    ...values,
  });
}

/**
 * The fixture filing: two coded payments to Fixture Media LLC, one uncoded payment to Fixture
 * Printing Co with the purpose text FIXTURE YARD SIGNS, a memo line, a payment to an individual with
 * first and last names filed under an ORG code, five payments to individuals of distinct ZIP codes,
 * and a refund under the advertising code. Line 17 is the sum of the non-memo lines.
 */
export function form3Filing(mapping: FecMapping, amends: number | null = null): Uint8Array {
  const lines = [
    sb17Line(mapping, {
      entity_type: 'ORG',
      payee_organization_name: 'Fixture  Media   LLC',
      expenditure_amount: '1200.00',
      category_code: '004',
      expenditure_purpose_descrip: 'FIXTURE DIGITAL ADS',
      expenditure_date: '20260801',
    }),
    sb17Line(mapping, {
      entity_type: 'ORG',
      payee_organization_name: 'Fixture Media LLC',
      expenditure_amount: '300.00',
      category_code: '004',
      expenditure_purpose_descrip: 'FIXTURE DIGITAL ADS',
      expenditure_date: '20260901',
    }),
    sb17Line(mapping, {
      entity_type: 'ORG',
      payee_organization_name: 'Fixture Media LLC',
      expenditure_amount: '-100.00',
      category_code: '004',
      expenditure_purpose_descrip: 'FIXTURE REFUND OF ADS',
      expenditure_date: '20260902',
    }),
    sb17Line(mapping, {
      entity_type: 'ORG',
      payee_organization_name: 'Fixture Printing Co',
      expenditure_amount: '450.50',
      expenditure_purpose_descrip: 'Fixture yard-signs',
    }),
    sb17Line(mapping, {
      entity_type: 'ORG',
      payee_organization_name: 'Fixture Card Services',
      expenditure_amount: '999.00',
      memo_code: 'X',
      memo_text_description: 'FIXTURE MEMO TEXT',
      expenditure_purpose_descrip: 'FIXTURE MEMO PURPOSE',
    }),
    sb17Line(mapping, {
      entity_type: 'ORG',
      payee_last_name: 'Fixture',
      payee_first_name: 'Person',
      payee_zip_code: '00010',
      expenditure_amount: '75.00',
      category_code: '001',
      expenditure_purpose_descrip: 'FIXTURE STIPEND',
    }),
    ...[1, 2, 3, 4, 5].map((n) =>
      sb17Line(mapping, {
        entity_type: 'IND',
        payee_last_name: 'Fixture',
        payee_first_name: `Staffer ${String(n)}`,
        payee_zip_code: `0000${String(n)}`,
        expenditure_amount: '1000.00',
        category_code: '001',
        expenditure_purpose_descrip: 'FIXTURE PAYROLL',
      }),
    ),
  ];
  // 1200 + 300 - 100 + 450.50 + 75 + 5 x 1000 = 6,925.50 (the memo line is not counted).
  return filingBytes([
    hdrLine('8.5', amends === null ? '' : `FEC-${String(amends)}`),
    f3Line(mapping, { col_a_operating_expenditures: '6925.50' }),
    ...lines,
  ]);
}
