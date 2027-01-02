// Massachusetts General Court roll-call PDF parser (`ma-journals`): reads the House and Senate
// journal index pages (`https://malegislature.gov/Journal/House` & `/Journal/Senate`) and parses
// House daily RollCalls PDFs (`/Journal/House/<gc>/RollCalls/hj<mmddyyyy>_RollCalls.pdf`) and
// Senate daily Journal PDFs (`/Journal/Senate/<gc>/<id>/sj<mmddyyyy>_*.pdf`), handed over as
// `pdfItemLines` text, with stated vs listed tally verification.
import { load } from 'cheerio';
import { appendAll } from '../../../../lib/arrays.ts';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, namedMonthDate, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const MA_JOURNALS_PARSER_ID = 'ma-journals';
export const MA_JOURNALS_HOST = 'malegislature.gov';

const MA_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'malegislature.gov',
  'www.malegislature.gov',
]);

export const MA_HOUSE_JOURNAL_URL = `https://${MA_JOURNALS_HOST}/Journal/House`;
export const MA_SENATE_JOURNAL_URL = `https://${MA_JOURNALS_HOST}/Journal/Senate`;

export type MaJournalPdfLink = {
  readonly url: string;
  readonly chamber: 'house' | 'senate';
  readonly date: string | null;
};

function isOfficialMaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && MA_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function dateFromMaFilename(pathname: string): string | null {
  const m = /(?:hj|sj)(\d{2})(\d{2})(\d{4})/iu.exec(pathname);
  if (m === null) return null;
  return isoDay(Number(m[3]), Number(m[1]), Number(m[2]));
}

/** Extracts official House RollCalls PDF links from `/Journal/House` (or a month subpage). */
export function parseMaHouseRollCallLinks(
  html: string,
  baseUrl: string,
  from?: string,
): MaJournalPdfLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: MaJournalPdfLink[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = ($(el).attr('href') ?? '').trim();
      let resolved: URL;
      try {
        resolved = new URL(href, baseUrl);
      } catch {
        return;
      }
      if (!isOfficialMaUrl(resolved.href)) return;
      if (!/\/Journal\/House\/\d+\/RollCalls\/[^/]+\.pdf$/iu.test(resolved.pathname)) return;
      const date = dateFromMaFilename(resolved.pathname);
      if (from !== undefined && date !== null && date < from) return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push({ url: resolved.href, chamber: 'house', date });
    });
  return out;
}

/** Extracts official Senate daily Journal PDF links from `/Journal/Senate` (or a month subpage). */
export function parseMaSenateJournalLinks(
  html: string,
  baseUrl: string,
  from?: string,
): MaJournalPdfLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: MaJournalPdfLink[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = ($(el).attr('href') ?? '').trim();
      let resolved: URL;
      try {
        resolved = new URL(href, baseUrl);
      } catch {
        return;
      }
      if (!isOfficialMaUrl(resolved.href)) return;
      if (!/\/Journal\/Senate\/\d+\/\d+\/sj\d{8}[^/]*\.pdf$/iu.test(resolved.pathname)) return;
      const date = dateFromMaFilename(resolved.pathname);
      if (from !== undefined && date !== null && date < from) return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push({ url: resolved.href, chamber: 'senate', date });
    });
  return out;
}

const MA_HOUSE_TALLY_RE = /^No\.\s*(\d+)\s+(\d+)\s+YEAS\s+(\d+)\s+NAYS\s+(\d+)\s+N\/V$/iu;
const MA_HOUSE_DATE_RE = /\b(\d{1,2}\/\d{1,2}\/\d{4})\b/u;
const MA_HOUSE_BILL_RE = /^([HS])\.?\s*0*(\d+)\b/iu;
const MA_HOUSE_CODE_RE = /^(Y|N|X|P)$/u;

function maOptionForCode(code: string): string | null {
  switch (code.toUpperCase()) {
    case 'Y':
      return 'yes';
    case 'N':
      return 'no';
    case 'X':
      return 'not voting';
    case 'P':
      return 'other';
    default:
      return null;
  }
}

function maSessionForDate(ctx: NativeContext, date: string, url: string) {
  const gcMatch = /\/Journal\/(?:House|Senate)\/(\d{3})\//iu.exec(url);
  const gcNum = gcMatch?.[1] !== undefined ? `${gcMatch[1]}th` : null;
  const year = Number(date.slice(0, 4));
  const fallbackGc = `${String(Math.floor((year - 1637) / 2))}th`;
  return sessionFor(
    ctx.sessions,
    date,
    (s) => gcNum === null || s.identifier === gcNum,
    gcNum ?? fallbackGc,
  );
}

/**
 * Parses one Massachusetts House RollCalls PDF (may contain multiple roll calls separated by
 * `MASSACHUSETTS HOUSE OF REPRESENTATIVES` page headers).
 */
function parseMaHousePdf(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall[] {
  const bodyKey = 'ma-house';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return [];
  }

  const lines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f');

  // Split into individual roll-call blocks wherever `MASSACHUSETTS HOUSE OF REPRESENTATIVES` appears.
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^MASSACHUSETTS\s+HOUSE\s+OF\s+REPRESENTATIVES$/iu.test(squash(lines[i] ?? ''))) {
      starts.push(i);
    }
  }
  if (starts.length === 0) {
    throw new OwnSiteFormatError('ma-journals House PDF missing chamber header');
  }

  const out: ParsedRollCall[] = [];
  for (let b = 0; b < starts.length; b += 1) {
    const start = starts[b] ?? 0;
    const end = starts[b + 1] ?? lines.length;
    const block = lines.slice(start, end);

    let billIdentifier: string | null = null;
    let motionText = '';
    let date: string | null = null;
    let rollNo = '';
    let statedYes: number | null = null;
    let statedNo: number | null = null;
    let statedNv = 0;
    let tallyIdx = -1;

    for (let i = 1; i < Math.min(block.length, 8); i += 1) {
      const flat = squash(block[i] ?? '');
      const tm = MA_HOUSE_TALLY_RE.exec(flat);
      if (tm !== null) {
        rollNo = tm[1] ?? '';
        statedYes = Number(tm[2]);
        statedNo = Number(tm[3]);
        statedNv = Number(tm[4]);
        tallyIdx = i;
        break;
      }
      if (/^Yea\s+and\s+Nay\b/iu.test(flat)) {
        const dm = MA_HOUSE_DATE_RE.exec(flat);
        if (dm?.[1] !== undefined) date = usDate(dm[1]);
        continue;
      }
      if (billIdentifier === null) {
        const bm = MA_HOUSE_BILL_RE.exec(flat);
        if (bm !== null) {
          billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
          const rest = squash(flat.slice(bm[0].length).replace(/^,\s*/u, ''));
          if (rest !== '') motionText = rest;
          continue;
        }
      }
      if (motionText === '' && flat !== '') motionText = flat;
    }

    date ??= dateFromMaFilename(new URL(doc.url).pathname);
    if (date === null || rollNo === '' || statedYes === null || statedNo === null || tallyIdx < 0) {
      throw new OwnSiteFormatError('ma-journals House roll call missing date, number, or tally');
    }
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }

    const session = maSessionForDate(ctx, date, doc.url);
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const votes: { readonly option: string; readonly name: string }[] = [];
    const listed: Record<string, number> = { yes: 0, no: 0, 'not voting': 0, other: 0 };

    for (let i = tallyIdx + 1; i < block.length; i += 1) {
      const tokens = (block[i] ?? '')
        .split('\t')
        .map((t) => squash(t))
        .filter((t) => t !== '' && t !== '*');
      let j = 0;
      while (j < tokens.length) {
        const tok = tokens[j] ?? '';
        if (!MA_HOUSE_CODE_RE.test(tok)) {
          j += 1;
          continue;
        }
        const opt = maOptionForCode(tok);
        j += 1;
        const nameParts: string[] = [];
        while (j < tokens.length && !MA_HOUSE_CODE_RE.test(tokens[j] ?? '')) {
          nameParts.push(tokens[j] ?? '');
          j += 1;
        }
        const rawName = squash(nameParts.join(' ')).replace(/^--(.+)--$/u, '$1');
        if (opt !== null && rawName !== '') {
          votes.push({ option: opt, name: rawName });
          listed[opt] = (listed[opt] ?? 0) + 1;
        }
      }
    }

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
      { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
    ];
    if (statedNv > 0 || (listed['not voting'] ?? 0) > 0) {
      countPairs.push(['not voting', statedNv]);
      tallies.push({ option: 'not voting', stated: statedNv, listed: listed['not voting'] ?? 0 });
    }

    out.push({
      key: `${MA_JOURNALS_PARSER_ID}|${session.identifier}|${bodyKey}|${date.slice(0, 4)}-${rollNo}`,
      bodyKey,
      sessionId: session.id,
      motionText: motionText || 'Yea and Nay',
      motionClassification: '{passage}',
      startDate: date,
      result: statedYes > statedNo ? 'pass' : 'fail',
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: 'floor',
    });
  }
  return out;
}

const MA_SENATE_ROLL_RE =
  /\(yeas\s+(\d+)\s*[–—-]\s*nays\s+(\d+)\)\s*\[Yeas\s+and\s+Nays\s+No\.\s*(\d+)\]:?/iu;
const MA_SENATE_BILL_RE = /\((Senate|House),\s*No\.\s*(\d+)\)/giu;

function parseMaSenatePdf(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall[] {
  const bodyKey = 'ma-senate';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return [];
  }

  const lines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f');

  const date =
    dateFromMaFilename(new URL(doc.url).pathname) ??
    namedMonthDate(
      lines
        .slice(0, 20)
        .map((l) => squash(l))
        .join(' '),
    );
  if (date === null) {
    throw new OwnSiteFormatError('ma-journals Senate PDF missing date');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return [];
  }

  const session = maSessionForDate(ctx, date, doc.url);
  if (session === null) {
    bump(counts, 'session_unknown');
    return [];
  }

  const out: ParsedRollCall[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const flat = squash(lines[i] ?? '');
    const rm = MA_SENATE_ROLL_RE.exec(flat);
    if (rm === null) continue;

    const statedYes = Number(rm[1]);
    const statedNo = Number(rm[2]);
    const rollNo = rm[3] ?? '';

    const ctxText = lines
      .slice(Math.max(0, i - 10), i + 1)
      .map((l) => squash(l))
      .join(' ');
    let billIdentifier: string | null = null;
    for (const bm of ctxText.matchAll(MA_SENATE_BILL_RE)) {
      const prefix = (bm[1] ?? '').toLowerCase().startsWith('s') ? 'S' : 'H';
      billIdentifier = measureId(prefix, bm[2] ?? '');
    }

    const qMatch = /question\s+on\s+([^,;.]+?)\s+was\s+determined/iu.exec(ctxText);
    const motionText = qMatch?.[1] !== undefined ? squash(qMatch[1]) : 'Yeas and Nays';

    const votes: { readonly option: string; readonly name: string }[] = [];
    const listed: Record<string, number> = { yes: 0, no: 0, 'not voting': 0 };
    let section: 'yes' | 'no' | 'not voting' | null = null;
    let j = i + 1;

    for (; j < lines.length; j += 1) {
      const rawLine = lines[j] ?? '';
      const f = squash(rawLine);
      if (/^\d+$/.test(f)) continue; // page number
      if (MA_SENATE_ROLL_RE.test(f)) {
        j -= 1;
        break;
      }
      if (/^YEAS\.?$/iu.test(f)) {
        section = 'yes';
        continue;
      }
      if (/^NAYS\.?$/iu.test(f)) {
        section = 'no';
        continue;
      }
      if (/^ABSENT\s+OR\s+NOT\s+VOTING\.?$/iu.test(f)) {
        section = 'not voting';
        continue;
      }
      if (/^The\s+yeas\s+and\s+nays\s+having\s+been\s+completed/iu.test(f)) {
        break;
      }
      if (section === null) continue;
      if (/^None\.?$/iu.test(f)) continue;

      for (const part of rawLine.split('\t')) {
        const name = squash(part);
        if (name === '' || /^\d+$/.test(name)) continue;
        votes.push({ option: section, name });
        listed[section] = (listed[section] ?? 0) + 1;
      }
    }
    i = j;

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
      { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
    ];
    if ((listed['not voting'] ?? 0) > 0) {
      countPairs.push(['not voting', listed['not voting'] ?? 0]);
      tallies.push({
        option: 'not voting',
        stated: listed['not voting'] ?? 0,
        listed: listed['not voting'] ?? 0,
      });
    }

    out.push({
      key: `${MA_JOURNALS_PARSER_ID}|${session.identifier}|${bodyKey}|${date.slice(0, 4)}-${rollNo}`,
      bodyKey,
      sessionId: session.id,
      motionText,
      motionClassification: '{passage}',
      startDate: date,
      result: statedYes > statedNo ? 'pass' : 'fail',
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return out;
}

/**
 * Parses Massachusetts House RollCalls PDFs and Senate daily Journal PDFs (handed over as
 * `pdfItemLines` text) into Open States dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialMaUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const isHouse =
      /\/Journal\/House\//iu.test(doc.url) ||
      /MASSACHUSETTS\s+HOUSE\s+OF\s+REPRESENTATIVES/iu.test(doc.body.slice(0, 400));
    if (isHouse) {
      appendAll(parsedCalls, parseMaHousePdf(doc, ctx, counts));
    } else {
      appendAll(parsedCalls, parseMaSenatePdf(doc, ctx, counts));
    }
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? MA_HOUSE_JOURNAL_URL },
    counts,
  );
}
