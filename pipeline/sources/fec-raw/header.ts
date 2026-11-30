// The HDR line and the form line of a `.fec` filing (PIPE-fec-reader rules 2 and 6).
import { fieldsFor } from './mapping.ts';
import type { FecMapping } from './mapping.ts';

/** The format versions the reader accepts (the versions fecfile and FastFEC map). */
export const ACCEPTED_VERSIONS = ['8.1', '8.2', '8.3', '8.4', '8.5'] as const;

export type FilingHeader = {
  readonly fileNumber: number;
  readonly version: string;
  readonly form: 'F3XN' | 'F3XA' | 'F3XT' | 'F1N' | 'F1A' | 'F3L' | 'other';
  readonly amendment: 'N' | 'A' | 'T';
  readonly reportType: string | null;
  readonly coverageFrom: string | null;
  readonly coverageThrough: string | null;
  readonly amendsFileNumber: number | null;
};

const AMENDED_REPORT = /^FEC-([1-9]\d{0,9})$/i;

/**
 * The HDR line: `HDR`, `FEC`, the format version, then the fields the mapping names. The version
 * must be one of ACCEPTED_VERSIONS; the report id of an amendment names the filing it amends as
 * `FEC-<n>`.
 */
export function parseHdr(
  fields: readonly string[],
  mapping: FecMapping,
):
  | { version: string; amendsFileNumber: number | null }
  | { error: 'version_unsupported' | 'malformed_line' } {
  if ((fields[0] ?? '').trim().toUpperCase() !== 'HDR' || fields.length < 3) {
    return { error: 'malformed_line' };
  }
  if ((fields[1] ?? '').trim().toUpperCase() !== 'FEC') {
    return { error: 'malformed_line' };
  }
  const version = (fields[2] ?? '').trim();
  if (!(ACCEPTED_VERSIONS as readonly string[]).includes(version)) {
    return { error: 'version_unsupported' };
  }
  const names = fieldsFor(mapping, 'HDR', version) ?? [];
  const at = names.indexOf('report_id');
  const reportId = at < 0 ? '' : (fields[at] ?? '').trim();
  const amended = AMENDED_REPORT.exec(reportId);
  return { version, amendsFileNumber: amended?.[1] === undefined ? null : Number(amended[1]) };
}

/** The form of a form line's record type: F3LN and F3LA are `F3L`; any form this reader does not read is `other`. */
export function formOf(recordType: string): FilingHeader['form'] {
  const code = recordType.trim().toUpperCase();
  switch (code) {
    case 'F3XN':
    case 'F3XA':
    case 'F3XT':
    case 'F1N':
    case 'F1A':
      return code;
    case 'F3LN':
    case 'F3LA':
      return 'F3L';
    default:
      return 'other';
  }
}

/** The amendment indicator is the last letter of the form code; a code without one is an original. */
export function amendmentOf(recordType: string): FilingHeader['amendment'] {
  const last = recordType.trim().toUpperCase().slice(-1);
  return last === 'A' || last === 'T' ? last : 'N';
}
