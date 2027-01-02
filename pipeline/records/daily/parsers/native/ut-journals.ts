// Utah Legislature journal roll-call PDF parser (`ut-journals`): reads the journals listing
// (`https://le.utah.gov/asp/schedule/journal.asp`) and parses House and Senate journal PDFs
// (handed over as `pdfItemLines` text) with stated vs listed tally verification.
import { load } from 'cheerio';
import { appendAll } from '../../../../lib/arrays.ts';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const UT_JOURNALS_PARSER_ID = 'ut-journals';
export const UT_JOURNALS_HOST = 'le.utah.gov';

const UT_OFFICIAL_HOSTS: ReadonlySet<string> = new Set(['le.utah.gov', 'www.le.utah.gov']);

export const UT_JOURNALS_LISTING_URL = `https://${UT_JOURNALS_HOST}/asp/schedule/journal.asp`;

export type UtJournalLink = {
  readonly url: string;
  readonly chamber: 'house' | 'senate';
  readonly year: number;
  readonly label: string;
};

function isOfficialUtUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && UT_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts official House and Senate journal PDF links from `journal.asp`. */
export function parseUtJournalLinks(
  html: string,
  baseUrl: string,
  minYear?: number,
): UtJournalLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: UtJournalLink[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = ($(el).attr('href') ?? '').trim();
      const label = squash($(el).text());
      if (!/\.pdf(?:\?|$)/iu.test(href)) return;
      let resolved: URL;
      try {
        resolved = new URL(href, baseUrl);
      } catch {
        return;
      }
      if (!isOfficialUtUrl(resolved.href)) return;
      const chamber: 'house' | 'senate' | null = /\bHouse\b/iu.test(label)
        ? 'house'
        : /\bSenate\b/iu.test(label)
          ? 'senate'
          : null;
      if (chamber === null) return;
      const ym = /\b(20\d{2})\b/u.exec(label) ?? /\/(20\d{2})\//u.exec(resolved.pathname);
      if (ym?.[1] === undefined) return;
      const year = Number(ym[1]);
      if (minYear !== undefined && year < minYear) return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push({ url: resolved.href, chamber, year, label });
    });
  return out;
}

const UT_TALLY_RE =
  /^Yeas,\s*(\d+);\s*Nays,\s*(\d+);\s*Absent(?:\s+or\s+not\s+voting)?,\s*(\d+)\.?$/iu;
const UT_BILL_RE =
  /\b(H\.?B\.?|S\.?B\.?|H\.?J\.?R\.?|S\.?J\.?R\.?|H\.?C\.?R\.?|S\.?C\.?R\.?|H\.?R\.?|S\.?R\.?)\s*0*(\d+)\b/giu;
const UT_DAY_HEADER_RE = /\bDay\s+\d+\b.*?\b([A-Za-z]{3,9}\s+\d{1,2},\s*20\d{2})\b/iu;
const UT_AFFIRM_RE = /^Voting\s+in\s+the\s+affirmative\s+(?:were|was):/iu;
const UT_NEG_RE = /^Voting\s+in\s+the\s+negative\s+(?:were|was):/iu;
const UT_ABSENT_RE = /^Absent(?:\s+or\s+not\s+voting)?\s*(?:were|was)?:/iu;
const UT_PAGE_HEADER_RE = /^(?:\d+\s+)?(?:HOUSE|SENATE)\s+JOURNAL\b/iu;

function normalizeUtHyphenatedTokens(line: string): string[] {
  // Utah PDFs split hyphenated surnames across tabs with a minus sign: `Dailey\t−\tProvost J.`
  const joinedHyphens = line.replace(/\t[−–-]\t/gu, '-');
  const rawParts = joinedHyphens
    .split('\t')
    .map((p) => squash(p))
    .filter((p) => p !== '');
  const out: string[] = [];
  for (const part of rawParts) {
    if (/^(?:Senators?|Representatives?)$/iu.test(part)) continue;
    if (/^Senator\s*s$/iu.test(part)) continue;
    if (part === 's' && out.length === 0) continue;
    if (/^None\.?$/iu.test(part)) continue;
    out.push(part);
  }
  return out;
}

function lastUtBill(context: string): string | null {
  let last: string | null = null;
  for (const m of context.matchAll(UT_BILL_RE)) {
    const id = measureId(m[1] ?? '', m[2] ?? '');
    if (id !== null) last = id;
  }
  return last;
}

function inferUtChamber(docUrl: string, lines: readonly string[]): 'ut-house' | 'ut-senate' | null {
  const hash = new URL(docUrl).hash.toLowerCase();
  if (hash === '#house') return 'ut-house';
  if (hash === '#senate') return 'ut-senate';
  const head = lines.slice(0, 60).join('\n');
  if (/\bHOUSE\s+JOURNAL\b|\bRepresentatives\b/u.test(head)) return 'ut-house';
  if (/\bSENATE\s+JOURNAL\b|\bSenators\b/u.test(head)) return 'ut-senate';
  return null;
}

function parseUtPdf(doc: NativeDocument, ctx: NativeContext, counts: Counts): ParsedRollCall[] {
  const lines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f');
  if (lines.length === 0) {
    throw new OwnSiteFormatError('ut-journals PDF contains no lines');
  }

  const bodyKey = inferUtChamber(doc.url, lines);
  if (bodyKey === null) {
    throw new OwnSiteFormatError('ut-journals PDF chamber could not be determined');
  }
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return [];
  }

  const cleanUrl = doc.url.replace(/#.*$/u, '');
  const out: ParsedRollCall[] = [];
  let currentDate: string | null = null;
  let rollOrdinal = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const flat = squash(lines[i] ?? '');
    const dayHeader = UT_DAY_HEADER_RE.exec(flat);
    if (dayHeader?.[1] !== undefined) {
      const parsed = namedMonthDate(dayHeader[1]);
      if (parsed !== null) currentDate = parsed;
    } else if (/^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),/iu.test(flat)) {
      const parsed = namedMonthDate(flat);
      if (parsed !== null) currentDate = parsed;
    }

    const tallyMatch = UT_TALLY_RE.exec(flat);
    if (tallyMatch === null) continue;

    rollOrdinal += 1;
    const statedYes = Number(tallyMatch[1]);
    const statedNo = Number(tallyMatch[2]);
    const statedAbsent = Number(tallyMatch[3]);

    // Extract context lines before the tally for bill identifier, motion, result, and fallback date.
    const ctxLines = lines.slice(Math.max(0, i - 10), i).map((l) => squash(l));
    const ctxText = ctxLines.join(' ');
    const billIdentifier = lastUtBill(ctxText);
    const voteDate = currentDate ?? namedMonthDate(ctxText);
    if (voteDate === null) {
      throw new OwnSiteFormatError(`ut-journals roll call #${String(rollOrdinal)} missing date`);
    }
    if (ctx.from !== undefined && voteDate < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }

    const year = voteDate.slice(0, 4);
    const session = sessionFor(ctx.sessions, voteDate, (s) => s.identifier.startsWith(year), year);
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const lowerCtx = ctxText.toLowerCase();
    const result: 'pass' | 'fail' = /\b(?:failed|did\s+not\s+pass|lost)\b/u.test(lowerCtx)
      ? 'fail'
      : /\b(?:passed|adopted|concurred|prevailed)\b/u.test(lowerCtx)
        ? 'pass'
        : statedYes > statedNo
          ? 'pass'
          : 'fail';
    const motionLine = ctxLines.at(-1) ?? 'Floor Roll Call';

    const votes: { readonly option: string; readonly name: string }[] = [];
    const listed: Record<string, number> = { yes: 0, no: 0, absent: 0 };
    let section: 'yes' | 'no' | 'absent' | null = null;
    let j = i + 1;

    for (; j < lines.length; j += 1) {
      const rawLine = lines[j] ?? '';
      const f = squash(rawLine);
      if (UT_PAGE_HEADER_RE.test(f)) continue;
      if (UT_DAY_HEADER_RE.test(f)) {
        const d = namedMonthDate(f);
        if (d !== null) currentDate = d;
        continue;
      }
      if (UT_TALLY_RE.test(f)) {
        j -= 1;
        break;
      }
      if (UT_AFFIRM_RE.test(f)) {
        section = 'yes';
        continue;
      }
      if (UT_NEG_RE.test(f)) {
        section = 'no';
        continue;
      }
      if (UT_ABSENT_RE.test(f)) {
        section = 'absent';
        continue;
      }
      if (section === null) break;

      // Narrative sentence after the final section terminates this roll call.
      if (
        /[.!?]$/.test(f) &&
        /\b(?:was\s+(?:signed|returned|transmitted|referred|placed|filed)|having\s+received|on\s+motion\s+of|the\s+(?:House|Senate)\s+(?:sauntered|adjourned|recessed|voted))\b/iu.test(
          f,
        )
      ) {
        j -= 1;
        break;
      }
      if (
        /^(?:MISCELLANEOUS\s+BUSINESS|UNFINISHED\s+BUSINESS|SPECIAL\s+ORDERS|\*\s*\*\s*\*)/iu.test(
          f,
        )
      ) {
        j -= 1;
        break;
      }

      const names = normalizeUtHyphenatedTokens(rawLine);
      for (const name of names) {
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
    if (statedAbsent > 0 || (listed['absent'] ?? 0) > 0) {
      countPairs.push(['absent', statedAbsent]);
      tallies.push({ option: 'absent', stated: statedAbsent, listed: listed['absent'] ?? 0 });
    }

    out.push({
      key: `${UT_JOURNALS_PARSER_ID}|${session.identifier}|${bodyKey}|${voteDate}|${String(rollOrdinal)}`,
      bodyKey,
      sessionId: session.id,
      motionText: motionLine,
      motionClassification: '{passage}',
      startDate: voteDate,
      result,
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: cleanUrl,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return out;
}

/**
 * Parses Utah House and Senate journal PDFs (handed over as `pdfItemLines` text) into Open States
 * dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialUtUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    appendAll(parsedCalls, parseUtPdf(doc, ctx, counts));
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? UT_JOURNALS_LISTING_URL },
    counts,
  );
}
