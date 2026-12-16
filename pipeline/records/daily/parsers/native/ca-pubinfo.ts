// California's roll calls from the Legislative Counsel's bulk export (`ca-pubinfo`,
// DATA-records-daily, D-945). The export is a zip of tab-separated tables, its text fields in
// backticks and an absent value written NULL: pubinfo_<yyyy>.zip holds a session's whole database
// and pubinfo_daily_<day>.zip the rows changed that day. Three tables carry the roll calls:
// BILL_SUMMARY_VOTE_TBL (one row per roll call with its ayes, noes and abstentions and its
// result), BILL_DETAIL_VOTE_TBL (one row per member vote: AYE, NOE or ABS) and BILL_MOTION_TBL
// (the motion texts). The floor roll calls (location AFLOOR for the Assembly, SFLOOR for the
// Senate) are read; the committee roll calls are counted and left out.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, textLines } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const CA_PUBINFO_PARSER_ID = 'ca-pubinfo';
export const CA_PUBINFO_HOST = 'downloads.leginfo.legislature.ca.gov';

export type CaTable = 'BILL_SUMMARY_VOTE_TBL' | 'BILL_DETAIL_VOTE_TBL' | 'BILL_MOTION_TBL';

/** The export of a day (`Mon` to `Sat`) or of a session's first year (`2025`). */
export function pubinfoUrl(edition: string): string {
  const name = /^\d{4}$/u.test(edition) ? `pubinfo_${edition}` : `pubinfo_daily_${edition}`;
  return `https://${CA_PUBINFO_HOST}/${name}.zip`;
}

/** A table of an export, as the document a reader hands over: the zip's URL and the entry name. */
export function tableUrl(edition: string, table: CaTable): string {
  return `${pubinfoUrl(edition)}#${table}.dat`;
}

/** A bill's roll-call page on the Legislature's site. */
export function billVotesUrl(billId: string): string {
  return `https://leginfo.legislature.ca.gov/faces/billVotesClient.xhtml?bill_id=${encodeURIComponent(billId)}`;
}

/** One table row: the text fields without their backticks, NULL as null. */
export function tableRow(line: string): (string | null)[] {
  return line.split('\t').map((field) => {
    if (field === 'NULL') return null;
    const match = /^`([\s\S]*)`$/u.exec(field);
    return match === null ? field : (match[1] ?? '');
  });
}

function rows(body: string): (string | null)[][] {
  return textLines(body).map(tableRow);
}

const FLOOR: Readonly<Record<string, string>> = { AFLOOR: 'ca-house', SFLOOR: 'ca-senate' };

/** The bill id's session (`20272028`), special session digit and measure (`202720280HR1`). */
export function caBill(
  billId: string,
): { session: string; special: string; identifier: string } | null {
  const match = /^(\d{8})(\d)([A-Z]+)(\d+)$/u.exec(billId);
  if (match === null) return null;
  const identifier = measureId(match[3] ?? '', match[4] ?? '');
  if (identifier === null) return null;
  return { session: match[1] ?? '', special: match[2] ?? '', identifier };
}

/** The member vote codes: AYE yes, NOE no, ABS abstain (absent or not voting). */
const OPTIONS: Readonly<Record<string, string>> = { AYE: 'yes', NOE: 'no', ABS: 'abstain' };

/**
 * Parses an export's three roll-call tables to dump rows: each floor roll call of a known chamber
 * and session dated on or after `ctx.from`, its stated ayes, noes and abstentions beside the
 * member votes the detail table lists, and the linked member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const table = (name: CaTable): NativeDocument | undefined =>
    documents.find((doc) => doc.url.endsWith(`#${name}.dat`));
  const summary = table('BILL_SUMMARY_VOTE_TBL');
  const detail = table('BILL_DETAIL_VOTE_TBL');
  const motions = table('BILL_MOTION_TBL');
  if (summary === undefined || detail === undefined || motions === undefined) {
    throw new OwnSiteFormatError('the export needs its summary, detail and motion vote tables');
  }
  const motionText = new Map<string, string>();
  for (const row of rows(motions.body)) {
    if (row.length < 2) throw new OwnSiteFormatError('a motion row without its text');
    motionText.set(row[0] ?? '', squash(row[1] ?? ''));
  }
  // bill id, location, date and time, sequence, motion: the key of one roll call in both tables.
  const keyOf = (r: (string | null)[], at: readonly number[]): string =>
    at.map((i) => r[i] ?? '').join('|');
  const members = new Map<string, { name: string; code: string }[]>();
  for (const row of rows(detail.body)) {
    if (row.length < 7) throw new OwnSiteFormatError('a member vote row without its columns');
    const key = keyOf(row, [0, 1, 3, 4, 6]);
    const list = members.get(key) ?? [];
    list.push({ name: squash(row[2] ?? ''), code: row[5] ?? '' });
    members.set(key, list);
  }
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const row of rows(summary.body)) {
    if (row.length < 9) throw new OwnSiteFormatError('a roll-call row without its columns');
    const billId = row[0] ?? '';
    const location = row[1] ?? '';
    const bodyKey = FLOOR[location];
    if (bodyKey === undefined) {
      bump(counts, 'committee_skipped');
      continue;
    }
    const bill = caBill(billId);
    const date = (row[14] ?? row[2] ?? '').slice(0, 10);
    const stated = { AYE: Number(row[5]), NOE: Number(row[6]), ABS: Number(row[7]) };
    if (
      bill === null ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
      Object.values(stated).some((n) => !Number.isSafeInteger(n) || n < 0)
    ) {
      throw new OwnSiteFormatError('a roll call without its bill, date or tally');
    }
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const year = bill.session.slice(0, 4);
    const session = sessionFor(
      ctx.sessions,
      date,
      (s) => s.identifier.startsWith(year),
      bill.special === '0' ? bill.session : null,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }
    const listed: Record<string, number> = {};
    const votes = (members.get(keyOf(row, [0, 1, 2, 3, 4])) ?? []).map((member) => {
      listed[member.code] = (listed[member.code] ?? 0) + 1;
      return { option: OPTIONS[member.code] ?? 'other', name: member.name };
    });
    if (votes.length === 0) bump(counts, 'member_votes_missing');
    const motion = motionText.get(row[4] ?? '');
    if (motion === undefined) bump(counts, 'motion_unknown');
    const resultWord = (row[8] ?? '').replace(/[()]/gu, '').toUpperCase();
    parsed.push({
      key: `${CA_PUBINFO_PARSER_ID}|${billId}|${location}|${row[2] ?? ''}|${row[3] ?? ''}|${row[4] ?? ''}`,
      bodyKey,
      sessionId: session.id,
      motionText: motion ?? '',
      motionClassification: '{}',
      startDate: date,
      result: resultWord === 'PASS' ? 'pass' : 'fail',
      billIdentifier: bill.identifier,
      counts: [
        ['yes', stated.AYE],
        ['no', stated.NOE],
        ['abstain', stated.ABS],
      ],
      votes,
      tallies: [
        { option: 'yes', stated: stated.AYE, listed: listed['AYE'] ?? 0 },
        { option: 'no', stated: stated.NOE, listed: listed['NOE'] ?? 0 },
        { option: 'abstain', stated: stated.ABS, listed: listed['ABS'] ?? 0 },
        ...Object.entries(listed)
          .filter(([code]) => OPTIONS[code] === undefined)
          .map(([, n]) => ({ option: 'unknown', stated: 0, listed: n })),
      ],
      sourceUrl: billVotesUrl(billId),
      dedupeKey: null,
    });
  }
  return assembleRows(parsed, { ...ctx, url: summary.url }, counts);
}
