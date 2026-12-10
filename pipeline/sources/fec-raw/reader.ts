// The raw `.fec` filing reader (PIPE-fec-reader). Pure: no I/O, no clock. It keeps only the fields
// of rule 4; every individual's name, address, employer, occupation and every memo and purpose text
// is read inside this module, used for the earmark and recipient-name tests, and dropped (INV-75).
import { isEarmarkText } from '@citizenrun/shared/funding';
import { tightKey } from '../../extract/grounding.ts';
import { toCents, toIsoDate } from './amounts.ts';
import { amendmentOf, formOf, parseHdr } from './header.ts';
import type { FilingHeader } from './header.ts';
import { KEPT_FIELDS, SUMMARY_FIELDS } from './kept-fields.ts';
import type { FecLineType } from './kept-fields.ts';
import { recordTypeOf, splitFields, splitLines } from './lines.ts';
import { fieldsFor } from './mapping.ts';
import type { FecMapping } from './mapping.ts';
import { selfTest } from './selftest.ts';

export type { FecLineType } from './kept-fields.ts';
export type { FilingHeader } from './header.ts';

export type ReadOptions = {
  readonly fileNumber: number;
  readonly lines: readonly FecLineType[];
  /** Committee id → that committee's name as filed, for the SA11AI recipient-name test. */
  readonly recipientNames?: ReadonlyMap<string, string>;
};

export type FecRow =
  | {
      readonly type: 'SB23';
      readonly memo: boolean;
      readonly cents: number;
      readonly date: string | null;
      readonly recipientCommitteeId: string | null;
      readonly recipientCandidateId: string | null;
      readonly electionCode: string | null;
      readonly earmarkText: boolean;
      readonly transactionId: string | null;
      readonly backReferenceId: string | null;
    }
  | {
      readonly type: 'SA11AI';
      readonly memo: boolean;
      readonly cents: number;
      readonly date: string | null;
      readonly earmarkText: boolean;
      readonly namesRecipient: string | null;
    }
  | {
      readonly type: 'SA16';
      readonly memo: boolean;
      readonly cents: number;
      readonly date: string | null;
      readonly refundingCommitteeId: string | null;
    }
  | {
      readonly type: 'SE';
      readonly memo: boolean;
      readonly cents: number;
      readonly date: string | null;
      readonly disseminationDate: string | null;
      readonly candidateId: string | null;
      readonly supportOppose: 'S' | 'O' | null;
      readonly electionCode: string | null;
      readonly transactionId: string | null;
    }
  | {
      readonly type: 'SA3L';
      readonly memo: boolean;
      readonly cents: number;
      readonly bundlerEntityType: string | null;
      readonly bundlerCommitteeId: string | null;
      readonly periodFrom: string | null;
      readonly periodThrough: string | null;
    }
  | {
      readonly type: 'F1';
      readonly committeeId: string;
      readonly designation: string | null;
      readonly committeeType: string | null;
      readonly connectedOrgName: string | null;
      readonly connectedOrgRelationship: ConnectedOrgRelationship | null;
      readonly sponsorCandidateId: string | null;
      /** The sponsor candidate's FEC id of a leadership PAC (its Form 1 marks it one); null otherwise. Never a name. */
      readonly leadershipSponsorCandidateId: string | null;
    };

/** The four boxes of Form 1 line 6, in the bundle's vocabulary. */
export type ConnectedOrgRelationship =
  | 'connected_organization'
  | 'affiliated_committee'
  | 'joint_fundraising_representative'
  | 'leadership_pac_sponsor';

const RELATIONSHIP_CODES: Readonly<Record<string, ConnectedOrgRelationship>> = {
  ORG: 'connected_organization',
  CONNECTED: 'connected_organization',
  AFF: 'affiliated_committee',
  AFFILIATED: 'affiliated_committee',
  JFR: 'joint_fundraising_representative',
  LPS: 'leadership_pac_sponsor',
};

/** A Form 1 line 6 relationship code as one of the four values; any other code is null, never guessed. */
export function relationshipOf(code: string | null): ConnectedOrgRelationship | null {
  return code === null ? null : (RELATIONSHIP_CODES[code.trim().toUpperCase()] ?? null);
}

export type F3XSummary = {
  readonly line23Cents: number;
  readonly line24Cents: number;
  readonly line11aiCents: number;
  readonly line16Cents: number;
};

export type SelfTest = {
  readonly line: '23' | '24' | '11ai' | '16';
  readonly summaryCents: number;
  readonly rowsCents: number;
  readonly differenceCents: number;
};

export type FilingRead =
  | {
      readonly kind: 'ok';
      readonly header: FilingHeader;
      readonly rows: readonly FecRow[];
      readonly checks: readonly SelfTest[];
    }
  | {
      readonly kind: 'error';
      readonly reason:
        | 'version_unsupported'
        | 'mapping_missing'
        | 'reader_no_rows'
        | 'malformed_line'
        | 'amount_format';
      readonly line: number | null;
    };

type ReadError = Extract<FilingRead, { kind: 'error' }>;

/** Thrown inside the reader only, to stop at the first bad line. */
class LineError extends Error {
  readonly reason: ReadError['reason'];
  readonly line: number | null;

  constructor(reason: ReadError['reason'], line: number | null) {
    super(reason);
    this.reason = reason;
    this.line = line;
  }
}

const F3X_FORMS: ReadonlySet<FilingHeader['form']> = new Set(['F3XN', 'F3XA', 'F3XT']);

/** An FEC committee id as filed: `C` and eight digits. Any other bundler id reads as null. */
const COMMITTEE_ID = /^C\d{8}$/;

/** One line's fields, read by the mapping's names. */
class LineFields {
  readonly #fields: readonly string[];
  readonly #names: readonly string[];
  readonly #n: number;

  constructor(fields: readonly string[], names: readonly string[], n: number) {
    this.#fields = fields;
    this.#names = names;
    this.#n = n;
  }

  /** The raw value of a mapping field: `mapping_missing` when the mapping lacks it, `malformed_line` when the line is too short. */
  raw(name: string): string {
    const at = this.#names.indexOf(name);
    if (at < 0) {
      throw new LineError('mapping_missing', this.#n);
    }
    const value = this.#fields[at];
    if (value === undefined) {
      throw new LineError('malformed_line', this.#n);
    }
    return value;
  }

  text(name: string): string | null {
    const value = this.raw(name).trim();
    return value === '' ? null : value;
  }

  amount(name: string, emptyIsZero: boolean): number {
    const value = this.raw(name).trim();
    if (value === '' && emptyIsZero) {
      return 0;
    }
    const cents = toCents(value);
    if (!cents.ok) {
      throw new LineError('amount_format', this.#n);
    }
    return cents.cents;
  }

  date(name: string): string | null {
    const value = this.raw(name).trim();
    if (value === '') {
      return null;
    }
    const iso = toIsoDate(value);
    if (iso === null) {
      throw new LineError('malformed_line', this.#n);
    }
    return iso;
  }

  memo(name: string): boolean {
    return this.raw(name).trim().toUpperCase() === 'X';
  }
}

function namesFor(
  mapping: FecMapping,
  recordType: string,
  version: string,
  n: number,
): readonly string[] {
  const names = fieldsFor(mapping, recordType.trim(), version);
  if (names === null) {
    throw new LineError('mapping_missing', n);
  }
  return names;
}

function supportOppose(value: string | null): 'S' | 'O' | null {
  const code = value?.toUpperCase() ?? null;
  return code === 'S' || code === 'O' ? code : null;
}

/** True when the memo's tight key holds the committee id as a whole word. */
function namesId(memo: string, id: string): boolean {
  const lower = id.toLowerCase();
  let at = memo.indexOf(lower);
  while (at >= 0) {
    const before = memo[at - 1] ?? ' ';
    const after = memo[at + lower.length] ?? ' ';
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) {
      return true;
    }
    at = memo.indexOf(lower, at + 1);
  }
  return false;
}

/**
 * The committee the memo names: by its name as filed, the name's tight key inside the memo's tight
 * key (PIPE-grounding rule 2), or by its FEC id; null when it names none.
 */
function recipientNamed(
  memoText: string,
  recipients: readonly { id: string; key: string }[],
): string | null {
  if (recipients.length === 0 || memoText.trim() === '') {
    return null;
  }
  const memo = tightKey(memoText);
  return (
    recipients.find(
      (recipient) =>
        (recipient.key !== '' && memo.includes(recipient.key)) || namesId(memo, recipient.id),
    )?.id ?? null
  );
}

function readRow(
  type: Exclude<FecLineType, 'F3X'>,
  line: LineFields,
  header: FilingHeader,
  recipients: readonly { id: string; key: string }[],
): FecRow {
  const kept = KEPT_FIELDS[type];
  const name = (key: string): string => kept[key] ?? '';
  switch (type) {
    case 'SB23':
      return {
        type,
        memo: line.memo(name('memoCode')),
        cents: line.amount(name('amount'), false),
        date: line.date(name('date')),
        recipientCommitteeId: line.text(name('recipientCommitteeId')),
        recipientCandidateId: line.text(name('recipientCandidateId')),
        electionCode: line.text(name('electionCode')),
        earmarkText: isEarmarkText(line.raw(name('memoText')), line.raw(name('purposeText'))),
        transactionId: line.text(name('transactionId')),
        backReferenceId: line.text(name('backReferenceId')),
      };
    case 'SA11AI': {
      const memoText = line.raw(name('memoText'));
      return {
        type,
        memo: line.memo(name('memoCode')),
        cents: line.amount(name('amount'), false),
        date: line.date(name('date')),
        earmarkText: isEarmarkText(memoText, line.raw(name('purposeText'))),
        namesRecipient: recipientNamed(memoText, recipients),
      };
    }
    case 'SA16':
      return {
        type,
        memo: line.memo(name('memoCode')),
        cents: line.amount(name('amount'), false),
        date: line.date(name('date')),
        refundingCommitteeId: line.text(name('refundingCommitteeId')),
      };
    case 'SE':
      return {
        type,
        memo: line.memo(name('memoCode')),
        cents: line.amount(name('amount'), false),
        date: line.date(name('date')),
        disseminationDate: line.date(name('disseminationDate')),
        candidateId: line.text(name('candidateId')),
        supportOppose: supportOppose(line.text(name('supportOppose'))),
        electionCode: line.text(name('electionCode')),
        transactionId: line.text(name('transactionId')),
      };
    case 'SA3L': {
      // A bundled contribution's period is the Form 3L report's own coverage. The amount is the
      // row's amount for that period, never its semi-annual aggregate. Every name, address,
      // employer and occupation of the row, the bundler committee's name as filed included, is
      // left unread (PIPE-fec-reader).
      const isForm3l = header.form === 'F3L';
      const bundler = line.text(name('bundlerCommitteeId'));
      return {
        type,
        memo: line.memo(name('memoCode')),
        cents: line.amount(name('amount'), false),
        bundlerEntityType: line.text(name('bundlerEntityType')),
        bundlerCommitteeId: bundler !== null && COMMITTEE_ID.test(bundler) ? bundler : null,
        periodFrom: isForm3l ? header.coverageFrom : null,
        periodThrough: isForm3l ? header.coverageThrough : null,
      };
    }
    case 'F1': {
      const committeeId = line.text(name('committeeId'));
      if (committeeId === null) {
        throw new LineError('malformed_line', null);
      }
      const leadership = line.text(name('leadershipPac')) !== null;
      const sponsor = leadership ? line.text(name('sponsorCandidateId')) : null;
      return {
        type,
        committeeId,
        // Form 1 carries no designation field; the designation comes from the committee master.
        designation: null,
        committeeType: line.text(name('committeeType')),
        connectedOrgName: line.text(name('connectedOrgName')),
        connectedOrgRelationship: relationshipOf(line.text(name('connectedOrgRelationship'))),
        sponsorCandidateId: sponsor,
        leadershipSponsorCandidateId: sponsor,
      };
    }
  }
}

function read(bytes: Uint8Array, mapping: FecMapping, opts: ReadOptions): FilingRead {
  const lines = splitLines(bytes);
  const hdrLine = lines[0];
  if (hdrLine === undefined) {
    return { kind: 'error', reason: 'malformed_line', line: 1 };
  }
  const hdrFields = splitFields(hdrLine.text);
  if (recordTypeOf(hdrFields) !== 'HDR') {
    return { kind: 'error', reason: 'malformed_line', line: hdrLine.n };
  }
  const hdr = parseHdr(hdrFields, mapping);
  if ('error' in hdr) {
    return { kind: 'error', reason: hdr.error, line: hdrLine.n };
  }
  const formLine = lines[1];
  if (formLine === undefined) {
    return { kind: 'error', reason: 'malformed_line', line: null };
  }
  const formFields = splitFields(formLine.text);
  const formCode = (formFields[0] ?? '').trim();
  const form = formOf(formCode);
  const formNames = fieldsFor(mapping, formCode, hdr.version);
  if (formNames === null && form !== 'other') {
    return { kind: 'error', reason: 'mapping_missing', line: formLine.n };
  }
  const formRead = new LineFields(formFields, formNames ?? [], formLine.n);
  const has = (field: string): boolean => (formNames ?? []).includes(field);
  const header: FilingHeader = {
    fileNumber: opts.fileNumber,
    version: hdr.version,
    form,
    amendment: amendmentOf(formCode),
    reportType: has(SUMMARY_FIELDS.reportType) ? formRead.text(SUMMARY_FIELDS.reportType) : null,
    coverageFrom: has(SUMMARY_FIELDS.coverageFrom)
      ? formRead.date(SUMMARY_FIELDS.coverageFrom)
      : null,
    coverageThrough: has(SUMMARY_FIELDS.coverageThrough)
      ? formRead.date(SUMMARY_FIELDS.coverageThrough)
      : null,
    amendsFileNumber: hdr.amendsFileNumber,
  };
  const isF3x = F3X_FORMS.has(form);
  const summary: F3XSummary | null = isF3x
    ? {
        // An unused summary line is left empty and reads as 0.
        line23Cents: formRead.amount(SUMMARY_FIELDS.line23, true),
        line24Cents: formRead.amount(SUMMARY_FIELDS.line24, true),
        line11aiCents: formRead.amount(SUMMARY_FIELDS.line11ai, true),
        line16Cents: formRead.amount(SUMMARY_FIELDS.line16, true),
      }
    : null;

  const recipients = [...(opts.recipientNames ?? new Map<string, string>())]
    .map(([id, name]) => ({ id, key: tightKey(name) }))
    .filter((recipient) => recipient.key !== '' || recipient.id.trim() !== '');
  const rows: FecRow[] = [];
  for (const line of lines.slice(1)) {
    const fields = splitFields(line.text);
    const type = recordTypeOf(fields);
    if (type === null || type === 'HDR' || type === 'F3X') {
      continue;
    }
    if (type !== 'F1' && !opts.lines.includes(type)) {
      continue;
    }
    const names = namesFor(mapping, fields[0] ?? '', hdr.version, line.n);
    try {
      const row = readRow(type, new LineFields(fields, names, line.n), header, recipients);
      // A memo SA3L line is never counted (PIPE-fec-reader), so it is not returned.
      if (row.type === 'SA3L' && row.memo) {
        continue;
      }
      rows.push(row);
    } catch (error) {
      if (error instanceof LineError && error.line === null) {
        throw new LineError(error.reason, line.n);
      }
      throw error;
    }
  }

  if (summary === null) {
    return { kind: 'ok', header, rows, checks: [] };
  }
  const tested = selfTest(summary, rows, opts.lines);
  if (tested.noRows !== null) {
    // A non-zero summary line with no rows is a pipeline error, never a filer status.
    return { kind: 'error', reason: 'reader_no_rows', line: null };
  }
  return { kind: 'ok', header, rows, checks: tested.checks };
}

/** Reads one filing (PIPE-fec-reader): header, the rows of `opts.lines` and the self-test's checks. */
export function readFiling(bytes: Uint8Array, mapping: FecMapping, opts: ReadOptions): FilingRead {
  try {
    return read(bytes, mapping, opts);
  } catch (error) {
    if (error instanceof LineError) {
      return { kind: 'error', reason: error.reason, line: error.line };
    }
    throw error;
  }
}
