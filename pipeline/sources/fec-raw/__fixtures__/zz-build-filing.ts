// Made-up `.fec` filings for the reader's tests: every name starts with "Fixture", every address
// state is ZZ, and every committee and candidate id is a fixture id that no committee holds.
import { FIELD_SEPARATOR } from '../lines.ts';
import { fieldsFor } from '../mapping.ts';
import type { FecMapping } from '../mapping.ts';

export const FIXTURE_FILER = 'C99999901';
export const FIXTURE_RECIPIENT = 'C99999902';

/** One line of `recordType` in `version`, with `values` set by the mapping's field names. */
export function fecLine(
  mapping: FecMapping,
  recordType: string,
  values: Readonly<Record<string, string>>,
  version = '8.5',
): string {
  const names = fieldsFor(mapping, recordType, version);
  if (names === null) {
    throw new Error(`the mapping has no ${recordType} in ${version}`);
  }
  for (const key of Object.keys(values)) {
    if (!names.includes(key)) {
      throw new Error(`the mapping has no field ${key} on ${recordType}`);
    }
  }
  return names
    .map((name, at) => (at === 0 ? recordType : (values[name] ?? '')))
    .join(FIELD_SEPARATOR);
}

/** The HDR line: `HDR`, `FEC`, the version, a software name and version, the report id. */
export function hdrLine(version = '8.5', reportId = ''): string {
  return ['HDR', 'FEC', version, 'Fixture Software', '1.0', reportId, '', ''].join(FIELD_SEPARATOR);
}

/** An F3XN form line with the given column A summary values (empty when not given). */
export function f3xLine(
  mapping: FecMapping,
  summary: Readonly<Record<string, string>> = {},
  version = '8.5',
): string {
  return fecLine(
    mapping,
    'F3XN',
    {
      filer_committee_id_number: FIXTURE_FILER,
      committee_name: 'Fixture Committee PAC',
      report_code: 'M10',
      coverage_from_date: '20260901',
      coverage_through_date: '20260930',
      ...summary,
    },
    version,
  );
}

/** An SB23 row to the fixture recipient. */
export function sb23Line(
  mapping: FecMapping,
  values: Readonly<Record<string, string>>,
  version = '8.5',
): string {
  return fecLine(
    mapping,
    'SB23',
    {
      filer_committee_id_number: FIXTURE_FILER,
      entity_type: 'CCM',
      payee_organization_name: 'Fixture Recipient Committee',
      expenditure_date: '20260915',
      beneficiary_committee_fec_id: FIXTURE_RECIPIENT,
      beneficiary_committee_name: 'Fixture Recipient Committee',
      election_code: 'G2026',
      ...values,
    },
    version,
  );
}

/** The bytes of a filing of these lines, each ended by '\n'. */
export function filingBytes(lines: readonly string[]): Uint8Array {
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}
