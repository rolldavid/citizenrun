// Michigan Legislature daily journal roll-call parser (`mi-journals`): reads the journals index
// (`https://legislature.mi.gov/Legislature/Journals`) and parses static daily House and Senate
// journal HTM files (`/documents/<session>/Journal/<House|Senate>/htm/<year>-<HJ|SJ>-<mm>-<dd>-<num>.htm`,
// allowed under robots.txt; `/Home/GetObject` is never fetched) with stated vs listed tally verification.
import { load } from 'cheerio';
import { appendAll } from '../../../../lib/arrays.ts';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const MI_JOURNALS_PARSER_ID = 'mi-journals';
export const MI_JOURNALS_HOST = 'legislature.mi.gov';

const MI_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'legislature.mi.gov',
  'www.legislature.mi.gov',
]);

export const MI_JOURNALS_LISTING_URL = `https://${MI_JOURNALS_HOST}/Legislature/Journals`;

export type MiChamber = 'House' | 'Senate';

export type MiJournalEntry = {
  readonly url: string;
  readonly chamber: MiChamber;
  readonly date: string;
  readonly journalNumber: string;
  readonly sessionFolder: string;
};

const OBJECT_NAME_RE = /^(\d{4})-(HJ|SJ)-(\d{2})-(\d{2})-(\d{3})$/iu;

function isOfficialMiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && MI_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Biennial session folder (`2025-2026`, `2027-2028`) for a calendar year. */
export function miSessionFolder(year: number): string {
  const start = year % 2 === 1 ? year : year - 1;
  return `${String(start)}-${String(start + 1)}`;
}

/** Direct robots-allowed static HTM URL for a Michigan daily House or Senate journal. */
export function miJournalHtmUrl(objectName: string): string | null {
  const m = OBJECT_NAME_RE.exec(objectName.trim());
  if (m === null) return null;
  const year = Number(m[1]);
  const code = (m[2] ?? '').toUpperCase();
  const chamber: MiChamber = code === 'HJ' ? 'House' : 'Senate';
  const session = miSessionFolder(year);
  return `https://${MI_JOURNALS_HOST}/documents/${session}/Journal/${chamber}/htm/${m[1] ?? ''}-${code}-${m[3] ?? ''}-${m[4] ?? ''}-${m[5] ?? ''}.htm`;
}

/**
 * Extracts daily House and Senate journal static HTM links from `/Legislature/Journals`.
 * Translates `objectName=YYYY-HJ-MM-DD-NNN` references into allowed `/documents/.../htm/*.htm` URLs
 * without requesting `/Home/GetObject`.
 */
export function parseMiJournalLinks(html: string, from?: string): MiJournalEntry[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: MiJournalEntry[] = [];

  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = ($(el).attr('href') ?? '').trim();
      let objName: string | null = null;

      const objMatch = /[?&]objectName=(\d{4}-(?:HJ|SJ)-\d{2}-\d{2}-\d{3})\b/iu.exec(href);
      if (objMatch?.[1] !== undefined) {
        objName = objMatch[1];
      } else {
        const directMatch = /\/(\d{4}-(?:HJ|SJ)-\d{2}-\d{2}-\d{3})\.htm$/iu.exec(href);
        if (directMatch?.[1] !== undefined) objName = directMatch[1];
      }
      if (objName === null) return;

      const parts = OBJECT_NAME_RE.exec(objName);
      if (parts === null) return;
      const year = Number(parts[1]);
      const month = Number(parts[3]);
      const day = Number(parts[4]);
      const date = isoDay(year, month, day);
      if (date === null) return;
      if (from !== undefined && date < from) return;

      const url = miJournalHtmUrl(objName);
      if (url === null || seen.has(url)) return;
      seen.add(url);

      const chamber: MiChamber = (parts[2] ?? '').toUpperCase() === 'HJ' ? 'House' : 'Senate';
      out.push({
        url,
        chamber,
        date,
        journalNumber: parts[5] ?? '',
        sessionFolder: miSessionFolder(year),
      });
    });

  return out;
}

const ROLL_HEADER_RE = /Roll\s+Call\s+No\.\s*(\d+)\s+Yeas[\s—–\uFFFD-]+(\d+)\b/giu;
const NAYS_HEADER_RE = /\bNays[\s—–\uFFFD-]+(\d+)\b/iu;
const EXCUSED_HEADER_RE = /\bExcused[\s—–\uFFFD-]+(\d+)\b/iu;
const NOT_VOTING_HEADER_RE = /\bNot\s+Voting[\s—–\uFFFD-]+(\d+)\b/iu;
const END_MARKER_RE =
  /\b(?:In\s+The\s+Chair:|The\s+(?:House|Senate)\s+(?:agreed|did\s+not|returned|referred|ordered)|The\s+bill\s+was|Senator\s+\S+\s+(?:moved|asked|protested)|Rep\.\s+\S+\s+(?:moved|asked)|Roll\s+Call\s+No\.\s*\d+)/iu;

const BILL_MENTION_RE =
  /\b(House|Senate)\s+(Bill|Joint\s+Resolution|Concurrent\s+Resolution|Resolution)\s+No\.\s*(\d+)\b/giu;

function miMeasurePrefix(chamberWord: string, kindWord: string): string {
  const c = chamberWord.toLowerCase().startsWith('s') ? 'S' : 'H';
  const k = kindWord.toLowerCase();
  if (k.startsWith('joint')) return `${c}JR`;
  if (k.startsWith('concurrent')) return `${c}CR`;
  if (k.startsWith('resolution')) return `${c}R`;
  return `${c}B`;
}

function lastBillInContext(context: string): string | null {
  let last: string | null = null;
  for (const m of context.matchAll(BILL_MENTION_RE)) {
    const id = measureId(miMeasurePrefix(m[1] ?? '', m[2] ?? ''), m[3] ?? '');
    if (id !== null) last = id;
  }
  return last;
}

function extractMotionAndResult(context: string): {
  readonly motion: string;
  readonly result: 'pass' | 'fail' | null;
} {
  const flat = squash(context);
  const qMatch = /The\s+question\s+being\s+on\s+([^,.;]+)/giu;
  let motion = '';
  for (const m of flat.matchAll(qMatch)) {
    if (m[1] !== undefined) motion = squash(m[1]);
  }
  const tail = flat.slice(-400).toLowerCase();
  let result: 'pass' | 'fail' | null = null;
  if (
    /\b(?:was\s+not\s+passed|did\s+not\s+prevail|was\s+defeated|was\s+not\s+adopted|failed)\b/u.test(
      tail,
    )
  ) {
    result = 'fail';
  } else if (
    /\b(?:was\s+passed|was\s+adopted|was\s+concurred\s+in|prevailed|was\s+agreed\s+to|was\s+given\s+immediate\s+effect)\b/u.test(
      tail,
    )
  ) {
    result = 'pass';
  }
  return { motion: motion || 'Floor Roll Call', result };
}

/**
 * Extracts member name tokens from a Michigan journal HTM roll-call block.
 * Preserves table cell and `<p>`/`<br>`/tab/multi-space boundaries so hyphenated and comma-qualified
 * names (`Greene, J.`, `Carter, B.`, `St. Germaine`, `Myers-Phillips`) remain intact.
 */
function splitMiNames(block: string): string[] {
  const cleaned = block
    .replace(/\u00A0/gu, ' ')
    .replace(/\uFFFD+/gu, '\t')
    .replace(/[ ]{2,}/gu, '\t');
  const out: string[] = [];
  for (const line of cleaned.split(/\r?\n/u)) {
    for (const part of line.split('\t')) {
      const name = squash(part);
      if (name === '') continue;
      if (/^(?:Yeas|Nays|Excused|Not\s+Voting|Total)\b/iu.test(name)) continue;
      out.push(name);
    }
  }
  return out;
}

function htmlToStructuredText(html: string): string {
  const $ = load(html);
  const root = $('body').length > 0 ? $('body').first() : $('html').first();
  // Insert explicit separators at cell and block boundaries so Cheerio text keeps columns distinct.
  root.find('td, th').each((_, cell) => {
    $(cell).append('\t');
  });
  root.find('tr, p, div, br, li, h1, h2, h3, h4').each((_, el) => {
    $(el).append('\n');
  });
  return root.text();
}

function journalMetaFromUrl(
  url: string,
): { readonly chamber: MiChamber; readonly date: string; readonly sessionFolder: string } | null {
  const m = /\/(\d{4})-(HJ|SJ)-(\d{2})-(\d{2})-(\d{3})\.htm$/iu.exec(url);
  if (m === null) return null;
  const year = Number(m[1]);
  const date = isoDay(year, Number(m[3]), Number(m[4]));
  if (date === null) return null;
  return {
    chamber: (m[2] ?? '').toUpperCase() === 'HJ' ? 'House' : 'Senate',
    date,
    sessionFolder: miSessionFolder(year),
  };
}

function parseMiDocument(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall[] {
  const text = /<[a-z][\s\S]*>/iu.test(doc.body) ? htmlToStructuredText(doc.body) : doc.body;
  const meta = journalMetaFromUrl(doc.url);

  const head = text.slice(0, 1500);
  const chamber: MiChamber | null =
    meta?.chamber ??
    (/HOUSE\s+OF\s+REPRESENTATIVES|Journal\s+of\s+the\s+House/iu.test(head)
      ? 'House'
      : /SENATE\s+JOURNAL|Journal\s+of\s+the\s+Senate/iu.test(head)
        ? 'Senate'
        : null);
  const date = meta?.date ?? namedMonthDate(head);

  if (chamber === null || date === null) {
    throw new OwnSiteFormatError('mi-journals document missing chamber or date');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return [];
  }

  const bodyKey = chamber === 'House' ? 'mi-house' : 'mi-senate';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return [];
  }

  const preferredSession = meta?.sessionFolder ?? miSessionFolder(Number(date.slice(0, 4)));
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => s.identifier === preferredSession || s.identifier.includes(date.slice(0, 4)),
    preferredSession,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return [];
  }

  const matches = [...text.matchAll(ROLL_HEADER_RE)];
  const out: ParsedRollCall[] = [];

  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    if (match === undefined) continue;
    const rollNo = match[1] ?? '';
    const statedYes = Number(match[2]);
    const headerEnd = match.index + match[0].length;
    const nextStart = matches[i + 1]?.index ?? text.length;
    const rawBody = text.slice(headerEnd, nextStart);

    // Cut body at the first post-roll-call narrative sentence.
    const endMatch = END_MARKER_RE.exec(rawBody);
    const body = endMatch !== null ? rawBody.slice(0, endMatch.index) : rawBody;

    const contextBefore = text.slice(Math.max(0, match.index - 1500), match.index);
    const billIdentifier = lastBillInContext(contextBefore);
    const { motion, result: inferredResult } = extractMotionAndResult(contextBefore);

    const naysMatch = NAYS_HEADER_RE.exec(body);
    if (naysMatch === null) {
      throw new OwnSiteFormatError(`mi-journals Roll Call No. ${rollNo} missing Nays header`);
    }
    const statedNo = Number(naysMatch[1]);
    const yeasBlock = body.slice(0, naysMatch.index);

    const afterNays = body.slice(naysMatch.index + naysMatch[0].length);
    const excMatch = EXCUSED_HEADER_RE.exec(afterNays);
    const nvMatch = NOT_VOTING_HEADER_RE.exec(afterNays);

    // Split optional Excused / Not Voting sections in order of appearance.
    const tailSections: {
      kind: 'excused' | 'not voting';
      idx: number;
      end: number;
      count: number;
    }[] = [];
    if (excMatch !== null) {
      tailSections.push({
        kind: 'excused',
        idx: excMatch.index,
        end: excMatch.index + excMatch[0].length,
        count: Number(excMatch[1]),
      });
    }
    if (nvMatch !== null) {
      tailSections.push({
        kind: 'not voting',
        idx: nvMatch.index,
        end: nvMatch.index + nvMatch[0].length,
        count: Number(nvMatch[1]),
      });
    }
    tailSections.sort((a, b) => a.idx - b.idx);

    const naysBlock =
      tailSections[0] !== undefined ? afterNays.slice(0, tailSections[0].idx) : afterNays;
    const yesNames = splitMiNames(yeasBlock);
    const noNames = splitMiNames(naysBlock);

    const votes: { readonly option: string; readonly name: string }[] = [];
    for (const name of yesNames) votes.push({ option: 'yes', name });
    for (const name of noNames) votes.push({ option: 'no', name });

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: yesNames.length },
      { option: 'no', stated: statedNo, listed: noNames.length },
    ];

    for (let s = 0; s < tailSections.length; s += 1) {
      const sec = tailSections[s];
      if (sec === undefined) continue;
      const nextIdx = tailSections[s + 1]?.idx ?? afterNays.length;
      const names = splitMiNames(afterNays.slice(sec.end, nextIdx));
      for (const name of names) votes.push({ option: sec.kind, name });
      countPairs.push([sec.kind, sec.count]);
      tallies.push({ option: sec.kind, stated: sec.count, listed: names.length });
    }

    const result: 'pass' | 'fail' = inferredResult ?? (statedYes > statedNo ? 'pass' : 'fail');
    out.push({
      key: `${MI_JOURNALS_PARSER_ID}|${date.slice(0, 4)}|${bodyKey}|${rollNo}`,
      bodyKey,
      sessionId: session.id,
      motionText: motion,
      motionClassification: '{passage}',
      startDate: date,
      result,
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
 * Parses Michigan House and Senate daily HTM journals into Open States dump-shaped rows with
 * stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialMiUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    appendAll(parsedCalls, parseMiDocument(doc, ctx, counts));
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? MI_JOURNALS_LISTING_URL },
    counts,
  );
}
