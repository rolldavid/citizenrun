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

/** The header fields `readFilingHeader` reads; the caller knows the file number it asked for. */
export type FilingHeaderFields = Omit<FilingHeader, 'fileNumber'>;

const SEPARATOR = '\u001c';
const YYYYMMDD = /^(\d{4})(\d{2})(\d{2})$/;

/** The first `count` lines, split on '\n' only with one trailing '\r' removed, empty lines skipped. */
function firstLines(bytes: Uint8Array, count: number): string[] {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const out: string[] = [];
  let start = 0;
  while (out.length < count && start < bytes.length) {
    let end = bytes.indexOf(0x0a, start);
    if (end < 0) {
      end = bytes.length;
    }
    const text = decoder.decode(bytes.subarray(start, end));
    const line = text.endsWith('\r') ? text.slice(0, -1) : text;
    if (line !== '') {
      out.push(line);
    }
    start = end + 1;
  }
  return out;
}

/** `YYYY-MM-DD`, null for an empty field, undefined for a value that is not a real date. */
function headerDate(value: string | undefined): string | null | undefined {
  const text = (value ?? '').trim();
  if (text === '') {
    return null;
  }
  const match = YYYYMMDD.exec(text);
  if (match === null) {
    return undefined;
  }
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? undefined : iso;
}

/**
 * Reads only the HDR line and the form's first line (PIPE-fec-reader rule 6): the form, the
 * amendment indicator, the report code, the coverage dates and the file number amended. No line
 * after the form line is decoded, so no row of the filing is read.
 */
export function readFilingHeader(
  bytes: Uint8Array,
  mapping: FecMapping,
): FilingHeaderFields | { error: 'version_unsupported' | 'malformed_line' } {
  const [hdrText, formText] = firstLines(bytes, 2);
  if (hdrText === undefined || formText === undefined) {
    return { error: 'malformed_line' };
  }
  const hdr = parseHdr(hdrText.split(SEPARATOR), mapping);
  if ('error' in hdr) {
    return hdr;
  }
  const fields = formText.split(SEPARATOR);
  const formCode = (fields[0] ?? '').trim();
  const names = fieldsFor(mapping, formCode, hdr.version) ?? [];
  const value = (name: string): string | undefined => {
    const at = names.indexOf(name);
    return at < 0 ? undefined : fields[at];
  };
  const coverageFrom = headerDate(value('coverage_from_date'));
  const coverageThrough = headerDate(value('coverage_through_date'));
  if (coverageFrom === undefined || coverageThrough === undefined) {
    return { error: 'malformed_line' };
  }
  const reportCode = (value('report_code') ?? '').trim();
  return {
    version: hdr.version,
    form: formOf(formCode),
    amendment: amendmentOf(formCode),
    reportType: reportCode === '' ? null : reportCode,
    coverageFrom,
    coverageThrough,
    amendsFileNumber: hdr.amendsFileNumber,
  };
}

// The transaction reader's 'other' means it has no schedule decoder. A
// candidate committee report still has an exact, mapped form on line two.
// Preserve that record type for citations without admitting new transactions.
export const CANDIDATE_REPORT = /^F3P?[NAT]$/u;
export function readReportHeader(bytes: Uint8Array, mapping: FecMapping, committeeId: string) {
  const header = readFilingHeader(bytes, mapping);
  if ('error' in header || header.form !== 'other') return header;
  const fields = firstLines(bytes, 2)[1]?.split(SEPARATOR) ?? [];
  const form = fields[0]?.trim().toUpperCase();
  if (!form || !CANDIDATE_REPORT.test(form)) return header;
  const names = fieldsFor(mapping, form, header.version);
  if (
    !names ||
    names[0] !== 'form_type' ||
    fields[names.indexOf('filer_committee_id_number')]?.trim().toUpperCase() !== committeeId ||
    !names.includes('report_code') ||
    !names.includes('coverage_from_date') ||
    !names.includes('coverage_through_date')
  )
    return { error: 'malformed_line' as const };
  return { ...header, form };
}
