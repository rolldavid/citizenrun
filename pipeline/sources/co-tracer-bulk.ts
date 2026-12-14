// Colorado TRACER's yearly campaign finance files, `{YEAR}_{Contribution|Expenditure|Loan}Data.csv.zip`.
// The host's terms forbid automated collection, so the pipeline never requests it (D-989): these
// files arrive only as the owner's saves, stored as dataset editions by the owner-saves loader
// (D-990 dating). This module reads such a save as untrusted bytes: it lists the ZIP from its
// central directory without extracting it, requires the one CSV entry the name promises, and checks
// that CSV's header. Nothing in a ZIP is ever written to disk or opened by a program. The files list
// transactions for the itemised money stages; they never become a balance (D-324).
import { constants, inflateRawSync } from 'node:zlib';
import { parse as parseCsv } from 'csv-parse/sync';
import { bucketKeys } from '../lib/bucket.ts';
import { checkUntrusted, hasVoterFileColumn, listZip } from '../lib/fetch/untrusted.ts';
import type { ZipEntry } from '../lib/fetch/untrusted.ts';
import type { RunContext } from '../lib/runner.ts';
import { readEditionRecord } from './dataset.ts';

export const CO_TRACER_STATE = 'CO';
export const CO_TRACER_KINDS = ['Contribution', 'Expenditure', 'Loan'] as const;
export type CoTracerKind = (typeof CO_TRACER_KINDS)[number];

/**
 * The automation switch. False while TRACER's terms refuse automated collection (D-989). When the
 * Secretary of State grants the Authorization Request for Automated Data Collection, a register
 * change turns it on and the collect recipe downloads the files it reads today from saves.
 */
export const CO_TRACER_AUTOMATION_GRANTED = false;

/** The folder TRACER publishes the files in; cited, never requested while the switch is off. */
export const CO_TRACER_BULK_BASE =
  'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/';

/**
 * Each kind's header, as the files of 2023 to 2026 the owner saved on 2026-12-06 begin. A save with
 * another header is refused: the layout has changed.
 */
export const CO_TRACER_HEADERS: Readonly<Record<CoTracerKind, readonly string[]>> = {
  Contribution: [
    'CO_ID',
    'ContributionAmount',
    'ContributionDate',
    'LastName',
    'FirstName',
    'MI',
    'Suffix',
    'Address1',
    'Address2',
    'City',
    'State',
    'Zip',
    'Explanation',
    'RecordID',
    'FiledDate',
    'ContributionType',
    'ReceiptType',
    'ContributorType',
    'Electioneering',
    'CommitteeType',
    'CommitteeName',
    'CandidateName',
    'Employer',
    'Occupation',
    'Amended',
    'Amendment',
    'AmendedRecordID',
    'Jurisdiction',
    'OccupationComments',
  ],
  Expenditure: [
    'CO_ID',
    'ExpenditureAmount',
    'ExpenditureDate',
    'LastName',
    'FirstName',
    'MI',
    'Suffix',
    'Address1',
    'Address2',
    'City',
    'State',
    'Zip',
    'Explanation',
    'RecordID',
    'FiledDate',
    'ExpenditureType',
    'PaymentType',
    'DisbursementType',
    'Electioneering',
    'CommitteeType',
    'CommitteeName',
    'CandidateName',
    'Employer',
    'Occupation',
    'Amended',
    'Amendment',
    'AmendedRecordID',
    'Jurisdiction',
  ],
  Loan: [
    'CO_ID',
    'PaymentAmount',
    'PaymentDate',
    'Name',
    'Address1',
    'Address2',
    'City',
    'State',
    'Zip',
    'Description',
    'RecordID',
    'FiledDate',
    'Type',
    'LoanSourceType',
    'LoanAmount',
    'LoanDate',
    'CommitteeType',
    'CommitteeName',
    'CandidateName',
    'InterestRate',
    'InterestPayment',
    'Amended',
    'Amendment',
    'AmendedRecordID',
    'Jurisdiction',
    'LoanBalance',
  ],
};

const FILE_NAME = /^(20\d{2})_(Contribution|Expenditure|Loan)Data\.csv\.zip$/u;

/** The file name TRACER gives a year and kind. */
export function coTracerFileName(year: number, kind: CoTracerKind): string {
  return `${String(year)}_${kind}Data.csv.zip`;
}

/** The year and kind a file name names, or null for any other name. */
export function parseCoTracerFileName(
  name: string,
): { readonly year: number; readonly kind: CoTracerKind } | null {
  const match = FILE_NAME.exec(name);
  if (match?.[1] === undefined || match[2] === undefined) {
    return null;
  }
  return { year: Number(match[1]), kind: match[2] as CoTracerKind };
}

/** The file's own address on TRACER, which a save cites. */
export function coTracerFileUrl(year: number, kind: CoTracerKind): string {
  return `${CO_TRACER_BULK_BASE}${coTracerFileName(year, kind)}`;
}

/**
 * The dataset of a kind (`co-tracer-contribution`, `co-tracer-expenditure`, `co-tracer-loan`), whose
 * edition is the year: an owner-saves seed takes an edition of digits only, and one save per edition.
 */
export function coTracerDataset(kind: CoTracerKind): string {
  return `co-tracer-${kind.toLowerCase()}`;
}

/** Why a save was refused. */
export type CoTracerRefusal =
  | 'bad_name'
  | 'not_zip'
  | 'zip_unreadable'
  | 'zip_entries'
  | 'zip_ratio'
  | 'voter_file'
  | 'too_large'
  | 'unexpected_entries'
  | 'entry_unreadable'
  | 'header_changed';

export type CoTracerRead =
  | {
      readonly ok: true;
      readonly year: number;
      readonly kind: CoTracerKind;
      /** The entry names, as listed. */
      readonly entries: readonly string[];
      readonly header: readonly string[];
    }
  | { readonly ok: false; readonly reason: CoTracerRefusal; readonly entries: readonly string[] };

/** The first compressed bytes of an entry, inflated as far as they go; null when unreadable. */
function entryHead(bytes: Uint8Array, entry: ZipEntry, maxCompressed: number): string | null {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localOffset;
  if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== 0x04034b50) {
    return null;
  }
  const start = at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28);
  const data = buffer.subarray(
    start,
    Math.min(buffer.length, start + Math.min(entry.compressedBytes, maxCompressed)),
  );
  try {
    if (entry.method === 0) {
      return data.toString('utf8');
    }
    if (entry.method === 8) {
      return inflateRawSync(data, {
        finishFlush: constants.Z_SYNC_FLUSH,
        maxOutputLength: 1_000_000,
      }).toString('utf8');
    }
  } catch {
    return null;
  }
  return null;
}

function headerOf(text: string): readonly string[] | null {
  const line = text.replace(/^\uFEFF/u, '').split(/\r?\n/u, 1)[0] ?? '';
  if (line.trim() === '') {
    return null;
  }
  try {
    const records: string[][] = parseCsv(line, { relax_quotes: true });
    const first = records[0];
    return first === undefined ? null : first.map((cell) => cell.trim());
  } catch {
    return null;
  }
}

/**
 * Reads a saved file as untrusted bytes. Its name must be TRACER's; the ZIP passes the untrusted
 * checks (entry count, expansion, no voter-file table), is listed without extraction, and holds
 * exactly the one CSV its name promises, whose header is the kind's.
 */
export function readCoTracerZip(bytes: Uint8Array, name: string): CoTracerRead {
  const named = parseCoTracerFileName(name);
  const listing = listZip(bytes);
  const entries = listing?.list.map((entry) => entry.name) ?? [];
  if (named === null) {
    return { ok: false, reason: 'bad_name', entries };
  }
  const verdict = checkUntrusted(bytes, 'zip');
  if (verdict.action === 'refuse') {
    return { ok: false, reason: verdict.reason, entries };
  }
  if (verdict.sniffed !== 'zip' || listing === null) {
    return { ok: false, reason: 'not_zip', entries };
  }
  const csvName = name.replace(/\.zip$/u, '');
  const [only] = listing.list;
  if (listing.list.length !== 1 || only?.name !== csvName) {
    return { ok: false, reason: 'unexpected_entries', entries };
  }
  const head = entryHead(bytes, only, 65_536);
  const header = head === null ? null : headerOf(head);
  if (header === null) {
    return { ok: false, reason: 'entry_unreadable', entries };
  }
  if (hasVoterFileColumn(header)) {
    return { ok: false, reason: 'voter_file', entries };
  }
  const expected = CO_TRACER_HEADERS[named.kind];
  if (header.length !== expected.length || header.some((cell, i) => cell !== expected[i])) {
    return { ok: false, reason: 'header_changed', entries };
  }
  return { ok: true, year: named.year, kind: named.kind, entries, header };
}

/**
 * Checks the stored edition of a year and kind (an owner's save the loader stored): the file its
 * record lists, read through `readCoTracerZip`. Null when no edition is stored.
 */
export async function verifyCoTracerEdition(
  run: RunContext,
  year: number,
  kind: CoTracerKind,
): Promise<CoTracerRead | null> {
  const dataset = coTracerDataset(kind);
  const edition = String(year);
  const record = await readEditionRecord(run, dataset, edition);
  const file = record?.files.find((entry) => parseCoTracerFileName(entry.name) !== null);
  if (file === undefined) {
    return null;
  }
  const bytes = await run.bucket.getBytes(bucketKeys.dataset(dataset, edition, file.name));
  if (bytes === null) {
    return null;
  }
  const read = readCoTracerZip(bytes, file.name);
  if (!read.ok) {
    run.log.warn('co_tracer.refused', { year, kind, reason: read.reason });
  }
  return read;
}
