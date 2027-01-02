// Louisiana Legislature roll-call PDF parser (`la-votes`): navigates `BillSearch.aspx` ->
// `BillInfo.aspx?s=<sess>&b=<bill>&sbi=y` -> `BillDocs.aspx?i=<id>&t=votes` -> `ViewDocument.aspx?d=<id>`
// roll-call PDFs (handed over as `pdfItemLines` text) for House and Senate with stated vs listed
// tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const LA_VOTES_PARSER_ID = 'la-votes';
export const LA_VOTES_HOST = 'legis.la.gov';

const LA_OFFICIAL_HOSTS: ReadonlySet<string> = new Set(['legis.la.gov', 'www.legis.la.gov']);

export const LA_BILL_SEARCH_URL = `https://${LA_VOTES_HOST}/legis/BillSearch.aspx?sid=current`;

/** Converts an Open States Louisiana session identifier (`2026`, `2025s1`) to its `BillInfo.aspx` `s=` code. */
export function laSessionCode(sessionId: string): string | null {
  const reg = /^(\d{4})$/u.exec(sessionId.trim());
  if (reg?.[1] !== undefined) return `${reg[1].slice(2)}RS`;
  const spec = /^(\d{4})s(\d+)$/iu.exec(sessionId.trim());
  if (spec?.[1] !== undefined && spec[2] !== undefined) return `${spec[1].slice(2)}ES${spec[2]}`;
  return null;
}

/** Official Louisiana `BillInfo.aspx` URL for a bill in a session (e.g. `26RS`, `HB1`). */
export function laBillInfoUrl(sessionCode: string, billSlug: string): string {
  const compact = billSlug.replace(/\s+/gu, '').toUpperCase();
  return `https://${LA_VOTES_HOST}/legis/BillInfo.aspx?s=${encodeURIComponent(sessionCode)}&b=${encodeURIComponent(compact)}&sbi=y`;
}

export type LaVotePdfLink = {
  readonly url: string;
  readonly chamber: 'house' | 'senate' | null;
  readonly label: string;
};

function isOfficialLaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && LA_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts the `BillDocs.aspx?i=<id>&t=votes` URL from a Louisiana `BillInfo.aspx` page. */
export function parseLaBillVotesTabUrl(html: string, baseUrl: string): string | null {
  const $ = load(html);
  for (const a of $('body').first().find('a[href*="BillDocs.aspx"]').toArray()) {
    const href = ($(a).attr('href') ?? '').trim();
    if (!/[?&]t=votes\b/iu.test(href)) continue;
    try {
      const resolved = new URL(href, baseUrl);
      if (isOfficialLaUrl(resolved.href)) return resolved.href;
    } catch {
      continue;
    }
  }
  return null;
}

/** Extracts official roll-call PDF links (`ViewDocument.aspx?d=<id>`) from `BillDocs.aspx?i=<id>&t=votes`. */
export function parseLaVotePdfLinks(html: string, baseUrl: string): LaVotePdfLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: LaVotePdfLink[] = [];
  $('body')
    .first()
    .find('a[href*="ViewDocument.aspx"]')
    .each((_, el) => {
      const href = ($(el).attr('href') ?? '').trim();
      const label = squash($(el).text());
      let resolved: URL;
      try {
        resolved = new URL(href, baseUrl);
      } catch {
        return;
      }
      if (!isOfficialLaUrl(resolved.href)) return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      const chamber: 'house' | 'senate' | null = /^House\s+Vote\b/iu.test(label)
        ? 'house'
        : /^Senate\s+Vote\b/iu.test(label)
          ? 'senate'
          : null;
      out.push({ url: resolved.href, chamber, label });
    });
  return out;
}

const LA_SESSION_RE =
  /^(\d{4})\s+(Regular|First\s+Extraordinary|Second\s+Extraordinary|Third\s+Extraordinary)\s+Session/iu;
const LA_SEQ_RE = /\bSequence:\s*(\d+)/iu;
const LA_DATE_RE = /\bDate:\s*(\d{1,2}\/\d{1,2}\/\d{4})\b/iu;
const LA_BILL_RE = /^(HB|SB|HCR|SCR|HR|SR|HSR|SSR)\s*0*(\d+)\b/iu;
const LA_TOTAL_RE = /^Total\s*--\s*(\d+)$/iu;

function laSectionKind(line: string): 'yes' | 'no' | 'absent' | null {
  const u = squash(line).toUpperCase();
  if (u === 'YEAS') return 'yes';
  if (u === 'NAYS') return 'no';
  if (u === 'ABSENT') return 'absent';
  return null;
}

function inferLaChamber(docUrl: string, lines: readonly string[]): 'la-house' | 'la-senate' | null {
  const hash = new URL(docUrl).hash.toLowerCase();
  if (hash === '#house') return 'la-house';
  if (hash === '#senate') return 'la-senate';
  const joined = lines.join('\n');
  if (/\bMr\.\s+Speaker\b|\bSpeaker\b/u.test(joined)) return 'la-house';
  if (/\bMr\.\s+President\b/u.test(joined)) return 'la-senate';
  return null;
}

function parseLaPdf(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const lines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f');
  if (lines.length === 0) {
    throw new OwnSiteFormatError('la-votes PDF contains no lines');
  }

  let seqNo = '';
  let date: string | null = null;
  let billIdentifier: string | null = null;
  let sessionYear: string | null = null;
  let sessionSpecial: string | null = null;
  const motionLines: string[] = [];

  const stated: Record<string, number> = {};
  const listed: Record<string, number> = {};
  const votes: { readonly option: string; readonly name: string }[] = [];

  let section: 'yes' | 'no' | 'absent' | null = null;
  let pastRollCallHeader = false;

  for (const line of lines) {
    const flat = squash(line);
    if (!pastRollCallHeader) {
      const sm = LA_SESSION_RE.exec(flat);
      if (sm !== null) {
        sessionYear = sm[1] ?? null;
        const kind = (sm[2] ?? '').toLowerCase();
        sessionSpecial = kind.startsWith('first')
          ? 's1'
          : kind.startsWith('second')
            ? 's2'
            : kind.startsWith('third')
              ? 's3'
              : '';
        continue;
      }
      const seqM = LA_SEQ_RE.exec(flat);
      if (seqM?.[1] !== undefined) seqNo = seqM[1];
      const dateM = LA_DATE_RE.exec(flat);
      if (dateM?.[1] !== undefined) date = usDate(dateM[1]);
      const firstCell = squash(line.split('\t')[0] ?? '');
      if (billIdentifier === null) {
        const bm = LA_BILL_RE.exec(firstCell);
        if (bm !== null) {
          billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
          continue;
        }
      }
      if (/^ROLL\s+CALL$/iu.test(flat) || /^The\s+roll\s+was\s+called/iu.test(flat)) {
        pastRollCallHeader = true;
        continue;
      }
      if (seqM === null && dateM === null && !/^Time:/iu.test(flat) && !/^IN$/iu.test(flat)) {
        motionLines.push(firstCell);
      }
      continue;
    }

    if (/^The\s+roll\s+was\s+called/iu.test(flat)) continue;
    const sec = laSectionKind(flat);
    if (sec !== null) {
      section = sec;
      continue;
    }
    const tot = LA_TOTAL_RE.exec(flat);
    if (tot !== null && section !== null) {
      stated[section] = Number(tot[1]);
      section = null;
      continue;
    }
    if (section === null) continue;

    for (const part of line.split('\t')) {
      const name = squash(part);
      if (name === '') continue;
      votes.push({ option: section, name });
      listed[section] = (listed[section] ?? 0) + 1;
    }
  }

  const bodyKey = inferLaChamber(doc.url, lines);
  if (bodyKey === null) {
    throw new OwnSiteFormatError('la-votes PDF chamber could not be determined');
  }
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  if (date === null || stated['yes'] === undefined || stated['no'] === undefined) {
    throw new OwnSiteFormatError('la-votes PDF missing date or YEAS/NAYS totals');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const preferredSession =
    sessionYear !== null ? `${sessionYear}${sessionSpecial ?? ''}` : date.slice(0, 4);
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => s.identifier === preferredSession || s.identifier.startsWith(date.slice(0, 4)),
    preferredSession,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const statedYes = stated['yes'];
  const statedNo = stated['no'];
  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  const statedAbsent = stated['absent'] ?? 0;
  const listedAbsent = listed['absent'] ?? 0;
  if (statedAbsent > 0 || listedAbsent > 0) {
    countPairs.push(['absent', statedAbsent]);
    tallies.push({ option: 'absent', stated: statedAbsent, listed: listedAbsent });
  }

  const docId = new URL(doc.url).searchParams.get('d') ?? '';
  const cleanSourceUrl = doc.url.replace(/#.*$/u, '');
  const motionText = motionLines.filter((m) => m !== '').join(' - ') || 'Floor Roll Call';

  return {
    key: `${LA_VOTES_PARSER_ID}|${session.identifier}|${bodyKey}|${seqNo || docId}`,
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
    sourceUrl: cleanSourceUrl,
    dedupeKey: null,
    venue: 'floor',
  };
}

/**
 * Parses Louisiana House and Senate roll-call PDFs (handed over as `pdfItemLines` text) into
 * Open States dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialLaUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsed = parseLaPdf(doc, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? LA_BILL_SEARCH_URL },
    counts,
  );
}
