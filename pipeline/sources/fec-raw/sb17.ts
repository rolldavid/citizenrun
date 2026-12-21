// The operating expenditures of a Form 3 filing (Schedule B line 17, record type SB17; D-942 O-O),
// read with PIPE-fec-reader's rules: lines split on '\n' only, fields on ASCII 28, the format version
// from the HDR line, field positions from fecfile's mapping, amounts parsed exactly. Each line's
// payee name, ZIP code and purpose text exist only in the object handed to `onLine`, inside the
// line's own iteration; nothing of a row is returned, only the header, counts and the self-test.
import { toCents, toIsoDate } from './amounts.ts';
import { amendmentOf, parseHdr } from './header.ts';
import { splitFields, splitLines } from './lines.ts';
import { fieldsFor } from './mapping.ts';
import type { FecMapping } from './mapping.ts';

/** The record type of a Form 3 operating expenditure. */
export const SB17_RECORD_TYPE = 'SB17';

/** The forms whose SB17 lines are operating expenditures: Form 3, original, amended or termination. */
const FORM3 = /^F3[NAT]$/;

/** Mapping field names the scan reads (PIPE-fec-reader rule 4, with the payee test of D-949). */
export const SB17_FIELDS = {
  memoCode: 'memo_code',
  amount: 'expenditure_amount',
  date: 'expenditure_date',
  category: 'category_code',
  purpose: 'expenditure_purpose_descrip',
  entityType: 'entity_type',
  organisationName: 'payee_organization_name',
  lastName: 'payee_last_name',
  firstName: 'payee_first_name',
  middleName: 'payee_middle_name',
  zip: 'payee_zip_code',
} as const;

/** The Form 3 summary field of line 17, this period (column A). */
export const LINE17_FIELD = 'col_a_operating_expenditures';

/** One operating expenditure as `onLine` sees it; its texts are never kept by the scan. */
export type OperatingExpenditureLine = {
  readonly memo: boolean;
  readonly amountCents: number;
  readonly date: string | null;
  readonly category: string | null;
  readonly purposeText: string | null;
  readonly entityType: string | null;
  readonly organisationName: string | null;
  /** The payee's last, first and middle names joined, when any is filed; else null. */
  readonly personName: string | null;
  readonly zip: string | null;
};

export type Sb17Header = {
  readonly version: string;
  readonly formType: string;
  readonly amendment: 'N' | 'A' | 'T';
  readonly reportType: string | null;
  readonly coverageFrom: string | null;
  readonly coverageThrough: string | null;
  readonly amendsFileNumber: number | null;
};

export type Sb17Scan =
  | {
      readonly kind: 'ok';
      readonly header: Sb17Header;
      readonly rows: number;
      /**
       * Line 17 of the summary against the non-memo rows, to the cent; the line's figure and the
       * difference are null when the filing leaves line 17 blank, never read as zero.
       */
      readonly selfTest: {
        readonly summaryCents: number | null;
        readonly rowsCents: number;
        readonly differenceCents: number | null;
      };
    }
  | {
      readonly kind: 'error';
      readonly reason:
        | 'version_unsupported'
        | 'mapping_missing'
        | 'malformed_line'
        | 'amount_format'
        | 'not_form3';
      readonly line: number | null;
    };

type ScanError = Extract<Sb17Scan, { kind: 'error' }>;

class Stop extends Error {
  readonly reason: ScanError['reason'];
  readonly line: number | null;

  constructor(reason: ScanError['reason'], line: number | null) {
    super(reason);
    this.reason = reason;
    this.line = line;
  }
}

function cell(fields: readonly string[], at: number): string | null {
  const value = (fields[at] ?? '').trim();
  return value === '' ? null : value;
}

function positions(names: readonly string[], n: number): Record<keyof typeof SB17_FIELDS, number> {
  const out = {} as Record<keyof typeof SB17_FIELDS, number>;
  for (const [key, name] of Object.entries(SB17_FIELDS) as [keyof typeof SB17_FIELDS, string][]) {
    const at = names.indexOf(name);
    if (at < 0) {
      throw new Stop('mapping_missing', n);
    }
    out[key] = at;
  }
  return out;
}

function amount(raw: string, n: number): number {
  const cents = toCents(raw.trim());
  if (!cents.ok) {
    throw new Stop('amount_format', n);
  }
  return cents.cents;
}

function scan(
  bytes: Uint8Array,
  mapping: FecMapping,
  onLine: (line: OperatingExpenditureLine) => void,
): Extract<Sb17Scan, { kind: 'ok' }> {
  const lines = splitLines(bytes);
  const hdrLine = lines[0];
  if (hdrLine === undefined) {
    throw new Stop('malformed_line', 1);
  }
  const hdr = parseHdr(splitFields(hdrLine.text), mapping);
  if ('error' in hdr) {
    throw new Stop(hdr.error, hdrLine.n);
  }
  const formLine = lines[1];
  if (formLine === undefined) {
    throw new Stop('malformed_line', null);
  }
  const formFields = splitFields(formLine.text);
  const formType = (formFields[0] ?? '').trim().toUpperCase();
  if (!FORM3.test(formType)) {
    throw new Stop('not_form3', formLine.n);
  }
  const formNames = fieldsFor(mapping, formType, hdr.version);
  if (formNames === null) {
    throw new Stop('mapping_missing', formLine.n);
  }
  const formValue = (name: string): string => {
    const at = formNames.indexOf(name);
    if (at < 0) {
      throw new Stop('mapping_missing', formLine.n);
    }
    return formFields[at] ?? '';
  };
  const date = (raw: string, n: number): string | null => {
    const value = raw.trim();
    if (value === '') return null;
    const iso = toIsoDate(value);
    if (iso === null) {
      throw new Stop('malformed_line', n);
    }
    return iso;
  };
  const reportType = formValue('report_code').trim();
  const header: Sb17Header = {
    version: hdr.version,
    formType,
    amendment: amendmentOf(formType),
    reportType: reportType === '' ? null : reportType,
    coverageFrom: date(formValue('coverage_from_date'), formLine.n),
    coverageThrough: date(formValue('coverage_through_date'), formLine.n),
    amendsFileNumber: hdr.amendsFileNumber,
  };
  const line17 = formValue(LINE17_FIELD).trim();
  const summaryCents = line17 === '' ? null : amount(line17, formLine.n);
  let at: Record<keyof typeof SB17_FIELDS, number> | null = null;
  let rows = 0;
  let rowsCents = 0;
  for (const line of lines.slice(2)) {
    const fields = splitFields(line.text);
    if ((fields[0] ?? '').trim().toUpperCase() !== SB17_RECORD_TYPE) {
      continue;
    }
    if (at === null) {
      const names = fieldsFor(mapping, SB17_RECORD_TYPE, hdr.version);
      if (names === null) {
        throw new Stop('mapping_missing', line.n);
      }
      at = positions(names, line.n);
    }
    const memo = (cell(fields, at.memoCode) ?? '').toUpperCase() === 'X';
    const cents = amount(fields[at.amount] ?? '', line.n);
    const parts = [
      cell(fields, at.lastName),
      cell(fields, at.firstName),
      cell(fields, at.middleName),
    ].filter((part): part is string => part !== null);
    rows += 1;
    if (!memo) {
      rowsCents += cents;
    }
    onLine({
      memo,
      amountCents: cents,
      date: date(fields[at.date] ?? '', line.n),
      category: cell(fields, at.category),
      purposeText: cell(fields, at.purpose),
      entityType: cell(fields, at.entityType)?.toUpperCase() ?? null,
      organisationName: cell(fields, at.organisationName),
      personName: parts.length === 0 ? null : parts.join(' '),
      zip: cell(fields, at.zip),
    });
  }
  return {
    kind: 'ok',
    header,
    rows,
    selfTest: {
      summaryCents,
      rowsCents,
      differenceCents: summaryCents === null ? null : rowsCents - summaryCents,
    },
  };
}

/**
 * Scans a Form 3 filing's SB17 lines, handing each to `onLine` (PIPE-fec-reader, D-942 O-O). A
 * filing of another form is `not_form3`; a version outside 8.1 to 8.5, a form or line the mapping
 * lacks, a malformed line or an amount with more than two decimals stops the scan with its reason.
 */
export function scanOperatingExpenditures(
  bytes: Uint8Array,
  mapping: FecMapping,
  onLine: (line: OperatingExpenditureLine) => void,
): Sb17Scan {
  try {
    return scan(bytes, mapping, onLine);
  } catch (error) {
    if (error instanceof Stop) {
      return { kind: 'error', reason: error.reason, line: error.line };
    }
    throw error;
  }
}
