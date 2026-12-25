// New Hampshire General Court daily roll-call parser (`nh-rollcalls`): reads the legislature's
// pipe-delimited bulk vote files (`RollCallSummary.txt`, `RollCallHistory.txt`, `legislators.txt`)
// published on `gc.nh.gov`, and falls back to individual HTML roll-call pages
// (`roll_calls/billstatus_rcdetails.aspx`) when those are supplied. Personal contact columns in
// `legislators.txt` (home addresses, phone numbers, emails) are never read or stored.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import {
  isoDay,
  measureId,
  namedMonthDate,
  sessionFor,
  squash,
  textLines,
  usDate,
} from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const NH_ROLLCALLS_PARSER_ID = 'nh-rollcalls';
export const NH_ROLLCALLS_HOST = 'gc.nh.gov';

export type NhBulkFile = 'RollCallSummary.txt' | 'RollCallHistory.txt' | 'legislators.txt';

/** URL of a New Hampshire General Court bulk roll-call or member table file. */
export function nhBulkFileUrl(file: NhBulkFile): string {
  return `https://${NH_ROLLCALLS_HOST}/dynamicdatafiles/${file}`;
}

/** URL of an individual New Hampshire roll-call detail page (fallback source). */
export function nhRollCallPageUrl(sessionYear: number, body: 'H' | 'S', voteSeq: number): string {
  return `https://${NH_ROLLCALLS_HOST}/bill_status/legacy/bs2016/Roll_Calls/billstatus_rcdetails.aspx?vs=${String(voteSeq)}&sy=${String(sessionYear)}&lb=${body}`;
}

export type NhLegislatorLookup = {
  readonly name: string;
  readonly chamber: 'H' | 'S';
  readonly district: string | null;
  readonly party: string | null;
};

export type NhSummaryRow = {
  readonly sessionYear: string;
  readonly chamber: 'H' | 'S';
  readonly voteSeq: string;
  readonly billIdentifier: string | null;
  readonly motionText: string;
  readonly yeas: number;
  readonly nays: number;
  readonly result: 'pass' | 'fail';
};

export type NhHistoryVote = {
  readonly sessionYear: string;
  readonly chamber: 'H' | 'S';
  readonly voteSeq: string;
  readonly memberId: string;
  readonly billIdentifier: string | null;
  readonly rawOption: string;
  readonly option: 'yes' | 'no' | 'other';
  readonly date: string | null;
};

const BODY_KEYS: Readonly<Record<'H' | 'S', string>> = {
  H: 'nh-house',
  S: 'nh-senate',
};

const VOTE_OPTIONS: Readonly<Record<string, 'yes' | 'no' | 'other'>> = {
  yea: 'yes',
  yeas: 'yes',
  yes: 'yes',
  nay: 'no',
  nays: 'no',
  no: 'no',
  'not voting': 'other',
  absent: 'other',
  excused: 'other',
  present: 'other',
  presiding: 'other',
  'not voting/excused': 'other',
  'conflict of interest': 'other',
};

function stripBom(text: string): string {
  return text.startsWith('\ufeff') ? text.slice(1) : text;
}

function parseNhDate(raw: string): string | null {
  const trimmed = squash(raw);
  if (trimmed === '') return null;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})\b/u.exec(trimmed);
  if (isoMatch !== null) {
    return isoDay(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }
  const datePart = trimmed.split(/\s+/u)[0] ?? '';
  return usDate(datePart) ?? namedMonthDate(trimmed);
}

function parseNhBill(raw: string): string | null {
  const clean = squash(raw);
  const match = /\b(HB|SB|HR|SR|CACR|HCR|SCR|HJR|SJR|CON)\s*0*(\d+)\b/iu.exec(clean);
  if (match === null) return null;
  return measureId(match[1] ?? '', match[2] ?? '');
}

function mapNhOption(raw: string): 'yes' | 'no' | 'other' {
  return VOTE_OPTIONS[squash(raw).toLowerCase()] ?? 'other';
}

function summaryResult(motion: string, yeas: number, nays: number): 'pass' | 'fail' {
  if (/\b(fail(?:ed|s)?|defeat(?:ed)?|reject(?:ed)?|lost|inexpedient)\b/iu.test(motion)) {
    return 'fail';
  }
  if (/\b(pass(?:ed|es)?|adopt(?:ed)?|ought to pass|carried)\b/iu.test(motion)) {
    return 'pass';
  }
  return yeas > nays ? 'pass' : 'fail';
}

/**
 * Parses `legislators.txt` in memory to map both `id` (`p[0]`) and `'e' + employeeNo` (`p[5]`) to
 * `{ name, chamber, district, party }`. Home addresses, phone numbers, and emails are discarded.
 */
export function parseNhLegislators(body: string): Map<string, NhLegislatorLookup> {
  const out = new Map<string, NhLegislatorLookup>();
  for (const rawLine of textLines(stripBom(body))) {
    const parts = rawLine.split('|').map((part) => squash(part));
    if (parts.length < 6) continue;
    const id = parts[0] ?? '';
    const last = parts[1] ?? '';
    const first = parts[2] ?? '';
    const chamberRaw = (parts[4] ?? '').toUpperCase();
    const employeeNo = parts[5] ?? '';
    if (id === '' || last === '' || first === '' || /^LEGISLATOR/iu.test(id)) continue;
    const chamber: 'H' | 'S' = chamberRaw.startsWith('S') ? 'S' : 'H';
    let district: string | null = null;
    let party: string | null = null;
    for (const field of parts.slice(6)) {
      if (field === '' || field.includes('@') || /\d{3}[-.)\s]\d{3}/.test(field)) continue;
      if (party === null && /^(?:R|D|I|U|Republican|Democratic|Independent)$/iu.test(field)) {
        party = field;
        continue;
      }
      if (
        district === null &&
        (/^[A-Za-z]+(?:\s+[A-Za-z]+)?\s+\d{1,3}$/u.test(field) || /^\d{1,2}$/u.test(field))
      ) {
        district = field;
      }
    }
    const entry: NhLegislatorLookup = {
      name: squash(`${first} ${last}`),
      chamber,
      district,
      party,
    };
    out.set(id, entry);
    if (employeeNo !== '') {
      out.set(`e${employeeNo}`, entry);
    }
  }
  return out;
}

/**
 * Parses `RollCallSummary.txt` (`sessionYear|body|voteSeq|bill|motion|yeas|nays|...|result`).
 */
export function parseNhRollCallSummary(body: string): Map<string, NhSummaryRow> {
  const out = new Map<string, NhSummaryRow>();
  for (const rawLine of textLines(stripBom(body))) {
    const parts = rawLine.split('|').map((part) => squash(part));
    if (parts.length < 9) continue;
    const sessionYear = parts[0] ?? '';
    const chamberRaw = (parts[1] ?? '').toUpperCase();
    const voteSeq = parts[2] ?? '';
    if (
      !/^\d{4}$/u.test(sessionYear) ||
      (chamberRaw !== 'H' && chamberRaw !== 'S') ||
      voteSeq === ''
    ) {
      continue;
    }
    const yeas = Number(parts[5] ?? '');
    const nays = Number(parts[6] ?? '');
    if (!Number.isInteger(yeas) || !Number.isInteger(nays) || yeas < 0 || nays < 0) continue;
    const billIdentifier = parseNhBill(parts[3] ?? '');
    const motionText = parts[4] || parts[8] || 'Roll call vote';
    const key = `${sessionYear}|${chamberRaw}|${voteSeq}`;
    out.set(key, {
      sessionYear,
      chamber: chamberRaw,
      voteSeq,
      billIdentifier,
      motionText,
      yeas,
      nays,
      result: summaryResult(parts[7] || motionText, yeas, nays),
    });
  }
  return out;
}

/**
 * Parses `RollCallHistory.txt` (`sessionYear|body|voteSeq|...|memberId|bill|vote|voteDate`).
 */
export function parseNhRollCallHistory(body: string): NhHistoryVote[] {
  const out: NhHistoryVote[] = [];
  for (const rawLine of textLines(stripBom(body))) {
    const parts = rawLine.split('|').map((part) => squash(part));
    if (parts.length < 8) continue;
    const sessionYear = parts[0] ?? '';
    const chamberRaw = (parts[1] ?? '').toUpperCase();
    const voteSeq = parts[2] ?? '';
    const memberId = parts[4] ?? '';
    if (
      !/^\d{4}$/u.test(sessionYear) ||
      (chamberRaw !== 'H' && chamberRaw !== 'S') ||
      voteSeq === '' ||
      memberId === ''
    ) {
      continue;
    }
    const rawOption = parts[6] ?? '';
    out.push({
      sessionYear,
      chamber: chamberRaw,
      voteSeq,
      memberId,
      billIdentifier: parseNhBill(parts[5] ?? ''),
      rawOption,
      option: mapNhOption(rawOption),
      date: parseNhDate(parts[7] ?? ''),
    });
  }
  return out;
}

type NhPageParsed = {
  readonly sessionYear: string;
  readonly chamber: 'H' | 'S';
  readonly voteSeq: string;
  readonly date: string;
  readonly billIdentifier: string | null;
  readonly motionText: string;
  readonly yeas: number;
  readonly nays: number;
  readonly votes: readonly { readonly option: 'yes' | 'no' | 'other'; readonly name: string }[];
};

/**
 * Fallback parser for individual `gc.nh.gov` roll-call detail pages
 * (`billstatus_rcdetails.aspx?vs=...&sy=...&lb=H|S`).
 */
export function parseNhRollCallPage(body: string, url: string): NhPageParsed {
  const $ = load(body);
  const nodes: string[] = [];
  $('*').each((_, el) => {
    if ($(el).children().length > 0) return;
    const text = squash($(el).text());
    if (text !== '') nodes.push(text);
  });

  const valueAfter = (label: string): string | null => {
    const idx = nodes.findIndex((n) => n.toLowerCase() === label.toLowerCase());
    return idx >= 0 ? (nodes[idx + 1] ?? null) : null;
  };

  const voteDateRaw = valueAfter('Vote Date');
  const date = voteDateRaw === null ? null : parseNhDate(voteDateRaw);
  const yeasRaw = valueAfter('Yeas');
  const naysRaw = valueAfter('Nays');
  const yeas = yeasRaw === null ? Number.NaN : Number(yeasRaw);
  const nays = naysRaw === null ? Number.NaN : Number(naysRaw);
  if (date === null || !Number.isInteger(yeas) || !Number.isInteger(nays)) {
    throw new OwnSiteFormatError('not a New Hampshire roll-call detail page');
  }

  let chamber: 'H' | 'S' = /[?&]lb=S\b/iu.test(url) ? 'S' : 'H';
  const syMatch = /[?&]sy=(\d{4})\b/iu.exec(url);
  const vsMatch = /[?&]vs=(\d+)\b/iu.exec(url);
  if (nodes.some((n) => /\bSenate Roll Call\b/iu.test(n))) chamber = 'S';
  const sessionYear = syMatch?.[1] ?? date.slice(0, 4);
  const voteSeq = vsMatch?.[1] ?? `${date}-${String(yeas)}-${String(nays)}`;

  let billIdentifier: string | null = null;
  for (const node of nodes) {
    const found = parseNhBill(node);
    if (found !== null) {
      billIdentifier = found;
      break;
    }
  }
  const motionText = valueAfter('Question') ?? valueAfter('Motion') ?? 'Roll call vote';

  const startIdx = nodes.findIndex((n) => /^\d+\s+members\b/iu.test(n));
  const votes: { option: 'yes' | 'no' | 'other'; name: string }[] = [];
  if (startIdx >= 0) {
    for (let q = startIdx + 1; q < nodes.length; q += 1) {
      const candidate = nodes[q] ?? '';
      if (!/^[^,]+,\s*[^,]+$/u.test(candidate) || candidate.length >= 50) continue;
      for (let look = q + 1; look <= Math.min(q + 5, nodes.length - 1); look += 1) {
        const optionWord = (nodes[look] ?? '').toLowerCase();
        const mapped = VOTE_OPTIONS[optionWord];
        if (mapped !== undefined) {
          votes.push({ name: candidate, option: mapped });
          break;
        }
      }
    }
  }

  return {
    sessionYear,
    chamber,
    voteSeq,
    date,
    billIdentifier,
    motionText,
    yeas,
    nays,
    votes,
  };
}

function bulkKind(url: string): 'summary' | 'history' | 'legislators' | 'page' | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const lower = pathname.toLowerCase();
  if (lower.endsWith('/rollcallsummary.txt')) return 'summary';
  if (lower.endsWith('/rollcallhistory.txt')) return 'history';
  if (lower.endsWith('/legislators.txt')) return 'legislators';
  if (lower.includes('roll_calls') || lower.includes('rcdetails')) return 'page';
  return null;
}

/**
 * Parses New Hampshire General Court daily roll calls into Open States dump row shapes.
 * Accepts either the three pipe-delimited bulk files (`RollCallSummary.txt`, `RollCallHistory.txt`,
 * `legislators.txt`) or individual HTML roll-call detail pages.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  let summaryDoc: NativeDocument | undefined;
  let historyDoc: NativeDocument | undefined;
  let legislatorsDoc: NativeDocument | undefined;
  const pageDocs: NativeDocument[] = [];

  for (const doc of documents) {
    const kind = bulkKind(doc.url);
    if (kind === 'summary') summaryDoc = doc;
    else if (kind === 'history') historyDoc = doc;
    else if (kind === 'legislators') legislatorsDoc = doc;
    else if (kind === 'page') pageDocs.push(doc);
  }

  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];

  if (summaryDoc !== undefined || historyDoc !== undefined || legislatorsDoc !== undefined) {
    if (summaryDoc === undefined || historyDoc === undefined || legislatorsDoc === undefined) {
      throw new OwnSiteFormatError(
        'New Hampshire bulk roll calls need RollCallSummary.txt, RollCallHistory.txt and legislators.txt',
      );
    }
    const legislators = parseNhLegislators(legislatorsDoc.body);
    const summaries = parseNhRollCallSummary(summaryDoc.body);
    const history = parseNhRollCallHistory(historyDoc.body);
    if (summaries.size === 0 || history.length === 0) {
      throw new OwnSiteFormatError('New Hampshire roll-call files contain no readable votes');
    }

    const grouped = new Map<string, NhHistoryVote[]>();
    for (const vote of history) {
      const key = `${vote.sessionYear}|${vote.chamber}|${vote.voteSeq}`;
      const list = grouped.get(key) ?? [];
      list.push(vote);
      grouped.set(key, list);
    }

    for (const [key, votes] of grouped.entries()) {
      const summary = summaries.get(key);
      if (summary === undefined) {
        bump(counts, 'summary_missing');
        continue;
      }
      const date = votes.find((v) => v.date !== null)?.date ?? null;
      if (date === null) {
        throw new OwnSiteFormatError(`New Hampshire roll call ${key} has no vote date`);
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      const bodyKey = BODY_KEYS[summary.chamber];
      if (ctx.chambers[bodyKey] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const found = sessionFor(
        ctx.sessions,
        date,
        (s) =>
          s.identifier.includes(summary.sessionYear) || s.identifier.startsWith(date.slice(0, 4)),
        summary.sessionYear,
      );
      if (found === null) {
        bump(counts, 'session_unknown');
        continue;
      }

      const listed = { yes: 0, no: 0, other: 0 };
      const memberVotes: { option: string; name: string; hint?: NameResolveHint }[] = [];
      for (const vote of votes) {
        listed[vote.option] += 1;
        const leg = legislators.get(vote.memberId) ?? legislators.get(`e${vote.memberId}`);
        if (leg === undefined) bump(counts, 'member_code_unknown');
        const hint: NameResolveHint | undefined =
          leg === undefined ? undefined : { district: leg.district, party: leg.party };
        memberVotes.push({
          option: vote.option,
          name: leg?.name ?? '',
          ...(hint === undefined ? {} : { hint }),
        });
      }

      const billIdentifier =
        votes.find((v) => v.billIdentifier !== null)?.billIdentifier ?? summary.billIdentifier;

      parsed.push({
        key: `${NH_ROLLCALLS_PARSER_ID}|${summary.sessionYear}|${summary.chamber}|${summary.voteSeq}`,
        bodyKey,
        sessionId: found.id,
        motionText: summary.motionText,
        motionClassification: '{}',
        startDate: date,
        result: summary.result,
        billIdentifier,
        counts: [
          ['yes', summary.yeas],
          ['no', summary.nays],
          ['other', listed.other],
        ],
        votes: memberVotes,
        tallies: [
          { option: 'yes', stated: summary.yeas, listed: listed.yes },
          { option: 'no', stated: summary.nays, listed: listed.no },
        ],
        sourceUrl: historyDoc.url,
        dedupeKey: null,
      });
    }

    return assembleRows(parsed, { ...ctx, url: historyDoc.url }, counts);
  }

  if (pageDocs.length === 0) {
    throw new OwnSiteFormatError('no New Hampshire roll-call documents supplied');
  }

  for (const doc of pageDocs) {
    const page = parseNhRollCallPage(doc.body, doc.url);
    if (ctx.from !== undefined && page.date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    const bodyKey = BODY_KEYS[page.chamber];
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const found = sessionFor(
      ctx.sessions,
      page.date,
      (s) =>
        s.identifier.includes(page.sessionYear) || s.identifier.startsWith(page.date.slice(0, 4)),
      page.sessionYear,
    );
    if (found === null) {
      bump(counts, 'session_unknown');
      continue;
    }
    const listed = { yes: 0, no: 0, other: 0 };
    for (const v of page.votes) listed[v.option] += 1;
    parsed.push({
      key: `${NH_ROLLCALLS_PARSER_ID}|${page.sessionYear}|${page.chamber}|${page.voteSeq}`,
      bodyKey,
      sessionId: found.id,
      motionText: page.motionText,
      motionClassification: '{}',
      startDate: page.date,
      result: summaryResult(page.motionText, page.yeas, page.nays),
      billIdentifier: page.billIdentifier,
      counts: [
        ['yes', page.yeas],
        ['no', page.nays],
        ['other', listed.other],
      ],
      votes: page.votes,
      tallies: [
        { option: 'yes', stated: page.yeas, listed: listed.yes },
        { option: 'no', stated: page.nays, listed: listed.no },
      ],
      sourceUrl: doc.url,
      dedupeKey: null,
    });
  }

  return assembleRows(parsed, { ...ctx, url: pageDocs[0]?.url ?? '' }, counts);
}
