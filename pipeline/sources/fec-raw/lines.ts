// Lines and fields of a `.fec` file (PIPE-fec-reader rule 1). Lines end at '\n' only and fields are
// separated by ASCII 28; values may hold ASCII 29 and 30, U+0085, U+2028, form feeds and vertical
// tabs, so no other character ever splits a line or a field.
import { toCents, toIsoDate } from './amounts.ts';
import { amendmentOf, parseHdr } from './header.ts';
import { CLASSIFIER_FIELDS, CLASSIFIER_RECORD_TYPES, RECORD_TYPES } from './kept-fields.ts';
import type { FecLineType } from './kept-fields.ts';
import { fieldsFor } from './mapping.ts';
import type { FecMapping } from './mapping.ts';

export const FIELD_SEPARATOR = '\u001c';

/** UTF-8 (non-fatal); split on '\n' only; one trailing '\r' removed; empty lines skipped; `n` is the 1-based line number. */
export function splitLines(
  bytes: Uint8Array,
): readonly { readonly n: number; readonly text: string }[] {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const out: { n: number; text: string }[] = [];
  const raw = text.split('\n');
  for (let index = 0; index < raw.length; index += 1) {
    const line = raw[index] ?? '';
    const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (trimmed !== '') {
      out.push({ n: index + 1, text: trimmed });
    }
  }
  return out;
}

export function splitFields(line: string): readonly string[] {
  return line.split(FIELD_SEPARATOR);
}

const BY_RECORD_TYPE: ReadonlyMap<string, FecLineType> = new Map(
  (Object.entries(RECORD_TYPES) as [FecLineType, readonly string[]][]).flatMap(([type, codes]) =>
    codes.map((code) => [code, type] as const),
  ),
);

/** The line type of a line's record type, case-insensitive; `HDR` for the header; null for every other record. */
export function recordTypeOf(fields: readonly string[]): FecLineType | 'HDR' | null {
  const code = (fields[0] ?? '').trim().toUpperCase();
  if (code === 'HDR') {
    return 'HDR';
  }
  return BY_RECORD_TYPE.get(code) ?? null;
}

// ---------------------------------------------------------------------------------------------
// The classifier hook (PIPE-money-categories): a streamed scan of a filing's Schedule A receipts

/**
 * One Schedule A receipt as the classifier callback sees it, inside the line function. An
 * individual's name, ZIP code, employer and occupation exist only in this object, which the scan
 * drops when the callback returns; an organisation's row carries the giving committee's FEC id
 * and nothing it filed as text.
 */
export type ClassifierReceipt =
  | {
      readonly kind: 'individual';
      readonly recordType: string;
      readonly entityType: string | null;
      readonly memo: boolean;
      readonly amountCents: number;
      readonly date: string | null;
      readonly name: string;
      readonly zip: string | null;
      readonly employer: string | null;
      readonly occupation: string | null;
    }
  | {
      readonly kind: 'organisation';
      readonly recordType: string;
      readonly memo: boolean;
      readonly amountCents: number;
      readonly date: string | null;
      readonly committeeId: string | null;
    };

/** What a scan keeps of the filing: its header, never a row. */
export type ReceiptScanHeader = {
  readonly version: string;
  /** The form line's record type, upper case (`F3N`, `F3PA`, `F3XT`, ...). */
  readonly formType: string;
  readonly amendment: 'N' | 'A' | 'T';
  readonly amendsFileNumber: number | null;
  readonly coverageFrom: string | null;
  readonly coverageThrough: string | null;
};

export type ReceiptScan =
  | {
      readonly kind: 'ok';
      readonly header: ReceiptScanHeader;
      readonly counts: {
        readonly lines: number;
        readonly individual: number;
        readonly organisation: number;
      };
    }
  | {
      readonly kind: 'error';
      readonly reason:
        'version_unsupported' | 'mapping_missing' | 'malformed_line' | 'amount_format';
      readonly line: number | null;
    };

type ScanError = Extract<ReceiptScan, { kind: 'error' }>;

class ScanStop extends Error {
  readonly reason: ScanError['reason'];
  readonly line: number | null;

  constructor(reason: ScanError['reason'], line: number | null) {
    super(reason);
    this.reason = reason;
    this.line = line;
  }
}

const INDIVIDUAL_TYPES: ReadonlySet<string> = new Set(CLASSIFIER_RECORD_TYPES.individual);
const ORGANISATION_TYPES: ReadonlySet<string> = new Set(CLASSIFIER_RECORD_TYPES.organisation);
const COMMITTEE_ID = /^C\d{8}$/;
const NEWLINE = 0x0a;

/** The positions of the classifier's fields in one record type's field list. */
type Positions = { readonly [K in keyof typeof CLASSIFIER_FIELDS]: number };

function positionsOf(names: readonly string[], n: number): Positions {
  const out: Record<string, number> = {};
  for (const [key, name] of Object.entries(CLASSIFIER_FIELDS)) {
    const at = names.indexOf(name);
    if (at < 0) {
      throw new ScanStop('mapping_missing', n);
    }
    out[key] = at;
  }
  return out as Positions;
}

function cellAt(fields: readonly string[], at: number): string | null {
  const value = (fields[at] ?? '').trim();
  return value === '' ? null : value;
}

/** The individual's name as one string, organisation name first when the row has one. */
function nameOf(fields: readonly string[], at: Positions): string {
  const org = cellAt(fields, at.organisationName);
  if (org !== null) {
    return org;
  }
  return [cellAt(fields, at.lastName), cellAt(fields, at.firstName), cellAt(fields, at.middleName)]
    .filter((part): part is string => part !== null)
    .join(' ');
}

/** The scan's state across lines: the header once read, and each record type's positions. */
class ReceiptScanner {
  readonly #mapping: FecMapping;
  readonly #onReceipt: (receipt: ClassifierReceipt) => void;
  readonly #positions = new Map<string, Positions>();
  #version: string | null = null;
  #amendsFileNumber: number | null = null;
  #header: ReceiptScanHeader | null = null;
  #lines = 0;
  #individual = 0;
  #organisation = 0;

  constructor(mapping: FecMapping, onReceipt: (receipt: ClassifierReceipt) => void) {
    this.#mapping = mapping;
    this.#onReceipt = onReceipt;
  }

  line(bytes: Uint8Array, n: number): void {
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const text = decoded.endsWith('\r') ? decoded.slice(0, -1) : decoded;
    if (text === '') {
      return;
    }
    this.#lines += 1;
    const fields = splitFields(text);
    if (this.#version === null) {
      this.#hdr(fields, n);
    } else if (this.#header === null) {
      this.#form(fields, this.#version);
    } else {
      this.#row(fields, this.#version, n);
    }
  }

  result(): ReceiptScan {
    if (this.#header === null) {
      throw new ScanStop('malformed_line', null);
    }
    return {
      kind: 'ok',
      header: this.#header,
      counts: {
        lines: this.#lines,
        individual: this.#individual,
        organisation: this.#organisation,
      },
    };
  }

  #hdr(fields: readonly string[], n: number): void {
    if (recordTypeOf(fields) !== 'HDR') {
      throw new ScanStop('malformed_line', n);
    }
    const hdr = parseHdr(fields, this.#mapping);
    if ('error' in hdr) {
      throw new ScanStop(hdr.error, n);
    }
    this.#version = hdr.version;
    this.#amendsFileNumber = hdr.amendsFileNumber;
  }

  #form(fields: readonly string[], version: string): void {
    const formType = (fields[0] ?? '').trim().toUpperCase();
    const names = fieldsFor(this.#mapping, formType, version) ?? [];
    const date = (name: string): string | null => {
      const at = names.indexOf(name);
      return at < 0 ? null : toIsoDate((fields[at] ?? '').trim());
    };
    this.#header = {
      version,
      formType,
      amendment: amendmentOf(formType),
      amendsFileNumber: this.#amendsFileNumber,
      coverageFrom: date('coverage_from_date'),
      coverageThrough: date('coverage_through_date'),
    };
  }

  #row(fields: readonly string[], version: string, n: number): void {
    const recordType = (fields[0] ?? '').trim().toUpperCase();
    const individual = INDIVIDUAL_TYPES.has(recordType);
    if (!individual && !ORGANISATION_TYPES.has(recordType)) {
      return;
    }
    let at = this.#positions.get(recordType);
    if (at === undefined) {
      const names = fieldsFor(this.#mapping, recordType, version);
      if (names === null) {
        throw new ScanStop('mapping_missing', n);
      }
      at = positionsOf(names, n);
      this.#positions.set(recordType, at);
    }
    const cents = toCents((fields[at.amount] ?? '').trim());
    if (!cents.ok) {
      throw new ScanStop('amount_format', n);
    }
    const memo = (cellAt(fields, at.memoCode) ?? '').toUpperCase() === 'X';
    const date = toIsoDate((fields[at.date] ?? '').trim());
    if (individual) {
      this.#individual += 1;
      this.#onReceipt({
        kind: 'individual',
        recordType,
        entityType: cellAt(fields, at.entityType)?.toUpperCase() ?? null,
        memo,
        amountCents: cents.cents,
        date,
        name: nameOf(fields, at),
        zip: cellAt(fields, at.zip),
        employer: cellAt(fields, at.employer),
        occupation: cellAt(fields, at.occupation),
      });
      return;
    }
    this.#organisation += 1;
    const committee = cellAt(fields, at.donorCommitteeId)?.toUpperCase() ?? null;
    this.#onReceipt({
      kind: 'organisation',
      recordType,
      memo,
      amountCents: cents.cents,
      date,
      committeeId: committee !== null && COMMITTEE_ID.test(committee) ? committee : null,
    });
  }
}

/**
 * Scans a filing's bytes line by line, as they arrive, and hands each Schedule A receipt of
 * CLASSIFIER_RECORD_TYPES to `onReceipt` inside the line function (PIPE-money-categories). Lines
 * split on '\n' only, as rule 1 says; a line is decoded on its own, so a filing of any size is
 * never held as one string. Nothing of a row is returned: only the header and counts of lines.
 */
export async function scanReceiptLines(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  mapping: FecMapping,
  onReceipt: (receipt: ClassifierReceipt) => void,
): Promise<ReceiptScan> {
  const scanner = new ReceiptScanner(mapping, onReceipt);
  let carry: Uint8Array | null = null;
  let n = 0;
  try {
    for await (const chunk of chunks) {
      let start = 0;
      for (;;) {
        const end = chunk.indexOf(NEWLINE, start);
        if (end < 0) {
          const rest = chunk.subarray(start);
          carry = carry === null ? Uint8Array.from(rest) : Buffer.concat([carry, rest]);
          break;
        }
        const piece = chunk.subarray(start, end);
        n += 1;
        scanner.line(carry === null ? piece : Buffer.concat([carry, piece]), n);
        carry = null;
        start = end + 1;
      }
    }
    if (carry !== null && carry.length > 0) {
      scanner.line(carry, n + 1);
    }
    return scanner.result();
  } catch (error) {
    if (error instanceof ScanStop) {
      return { kind: 'error', reason: error.reason, line: error.line };
    }
    throw error;
  }
}

/** A filing's bytes as an iterable of views of at most `size` bytes, with no copy. */
export function* chunksOf(bytes: Uint8Array, size = 1 << 20): Iterable<Uint8Array> {
  for (let start = 0; start < bytes.length; start += size) {
    yield bytes.subarray(start, Math.min(bytes.length, start + size));
  }
}
