// What the two notice-list commands share (PIPE-records-notice-list, PIPE-money-notice-list): the
// run id, the address splitter and the one writer of a notice run's contact file, which is the only
// code that writes under the private `notices-private/` prefix (INV-86, D-588). Nothing here logs
// an address, an email, a link, a person key or a committee id.
import { NoticeRunIdSchema, RecordNoticeContactRowSchema } from '@citizenrun/shared/kinds';
import type { RecordNoticeContactRow } from '@citizenrun/shared/kinds';
import { noticeListKey } from '../lib/bucket.ts';
import { encodeNdjsonGz, orderKeys } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';

export type NoticeContactRow = RecordNoticeContactRow;
export type NoticeKind = 'body_go_live' | 'committee_listed';
export type NoticeDelivery = NoticeContactRow['delivery'];

/** The schema's key order, so every line of a file has its keys in one order. */
const ROW_KEYS: readonly (keyof NoticeContactRow)[] = [
  'line',
  'addressee',
  'person_key',
  'entity_key',
  'issue_id',
  'delivery',
  'email',
  'web_form_url',
  'postal_address',
];

/** Why a notice-list command stopped. `code` is the log event and the command's message; no value. */
export type NoticeListErrorCode =
  | 'notice_list.unknown_body'
  | 'notice_list.unsupported_body'
  | 'notice_list.header_mismatch'
  | 'notice_list.dataset_missing'
  | 'notice_list.cm_format'
  | 'notice_list.money_bundle_invalid';

/** A notice-list command refused or failed before it wrote anything. `exitCode` is the command's. */
export class NoticeListError extends Error {
  override readonly name = 'NoticeListError';
  readonly code: NoticeListErrorCode;
  readonly exitCode: 1 | 2;

  constructor(code: NoticeListErrorCode) {
    super(code);
    this.code = code;
    this.exitCode =
      code === 'notice_list.unknown_body' || code === 'notice_list.unsupported_body' ? 2 : 1;
  }
}

/** `<UTC YYYYMMDD>T<HHMMSS>Z` of `now`, the run's start and its file name (NoticeRunIdSchema). */
export function noticeRunId(now: Date): string {
  const iso = now.toISOString(); // YYYY-MM-DDTHH:MM:SS.sssZ, always UTC
  const id = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
  return NoticeRunIdSchema.parse(id);
}

/**
 * The published address lines of one address cell: split on `;`, `\n` and `\r\n`, each part
 * trimmed with its inner whitespace runs collapsed to one space, empty parts dropped; null when
 * nothing is left.
 */
export function splitAddress(raw: string | null): string[] | null {
  if (raw === null) {
    return null;
  }
  const lines = raw
    .split(/;|\r\n|\n/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter((part) => part !== '');
  return lines.length === 0 ? null : lines;
}

function emptyCounts(): Record<NoticeDelivery, number> {
  return { email: 0, web_form: 0, post: 0, no_address: 0 };
}

/**
 * Numbers `rows` from 1 in the order given, parses each with RecordNoticeContactRowSchema (one
 * failure throws before any byte is stored), and puts the one gzip NDJSON object of the run at its
 * private key. Writes nothing else: no stage output, no `_meta.json`, no report. One
 * `notice_list.done` line with the kind, the run id, the body key or `committees` and the counts.
 */
export async function writeNoticeList(
  ctx: RunContext,
  kind: NoticeKind,
  runId: string,
  rows: readonly Omit<NoticeContactRow, 'line'>[],
  target: string = kind === 'committee_listed' ? 'committees' : 'body',
): Promise<{ key: string; counts: Record<NoticeDelivery, number> }> {
  const key = noticeListKey(kind, runId);
  const counts = emptyCounts();
  const lines: NoticeContactRow[] = [];
  rows.forEach((row, index) => {
    const parsed = RecordNoticeContactRowSchema.safeParse({ ...row, line: index + 1 });
    if (!parsed.success) {
      // The row's values never reach the message: only its line number.
      throw new RangeError(`notice contact row ${String(index + 1)} fails its schema`);
    }
    counts[parsed.data.delivery] += 1;
    lines.push(orderKeys(parsed.data, ROW_KEYS));
  });
  await ctx.bucket.putBytes(key, encodeNdjsonGz(lines), 'application/gzip');
  ctx.log.info('notice_list.done', {
    kind,
    runId,
    target,
    rows: lines.length,
    emailRows: counts.email,
    webFormRows: counts.web_form,
    postRows: counts.post,
    noAddressRows: counts.no_address,
  });
  return { key, counts };
}
