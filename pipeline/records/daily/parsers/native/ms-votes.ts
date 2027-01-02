// Mississippi Legislature roll-call parser (`ms-votes`): reads the official XML measure list
// (`https://billstatus.ls.state.ms.us/<year>/pdf/all_measures/allmsrs.xml`), per-measure history
// XML files (`/<year>/pdf/history/<TYPE>/<CODE>.xml`) linking each floor action's date and vote
// PDF, and House/Senate Clerk PDF roll-call sheets (as `pdfItemLines` text) with stated vs listed
// tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const MS_VOTES_PARSER_ID = 'ms-votes';
export const MS_VOTES_HOST = 'billstatus.ls.state.ms.us';

const MS_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'billstatus.ls.state.ms.us',
  'www.billstatus.ls.state.ms.us',
]);

/** Derives Mississippi's URL folder (`2027` -> `2027`, `20261E` -> `20261E`). */
export function msSessionFolder(sessionId: string): string | null {
  const clean = sessionId.trim().toUpperCase();
  return /^\d{4}(?:\dE)?$/u.test(clean) ? clean : null;
}

/** Official Mississippi session measure list XML URL. */
export function msAllMeasuresUrl(sessionFolder: string): string {
  return `https://${MS_VOTES_HOST}/${sessionFolder}/pdf/all_measures/allmsrs.xml`;
}

export type MsMeasureLink = {
  readonly billIdentifier: string | null;
  readonly historyUrl: string;
  readonly actionDate: string | null;
};

export type MsHistoryVoteLink = {
  readonly votePdfUrl: string;
  readonly date: string | null;
  readonly chamber: 'house' | 'senate' | null;
  readonly actionText: string;
  readonly billIdentifier: string | null;
};

const ACTION_DATE_RE = /^(\d{2})\/(\d{2})\b/u;
const VOTE_PDF_PATH_RE = /^\/(\d{4}(?:\dE)?)\/pdf\/votes\/(house|senate)\/([^/]+\.pdf)$/iu;
const MEASURE_HEADER_RE = /\b([HS])\.?\s*([BCRJ])\.?\s*(?:No\.?\s*)?0*(\d+)\b/iu;
const DISTRICT_SUFFIX_RE = /^(.+?)\s*\((\d+)(?:st|nd|rd|th)\)$/iu;
const SECTION_TOTAL_RE = /\.\s*Total--\s*(\d+)\.?$/iu;

function isOfficialMsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && MS_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseActionMonthDay(desc: string, year: number): string | null {
  const m = ACTION_DATE_RE.exec(desc.trim());
  if (m === null) return null;
  return isoDay(year, Number(m[1]), Number(m[2]));
}

/** Extracts per-measure history XML links from `allmsrs.xml`, optionally filtered to actions on/after `from`. */
export function parseMsAllMeasures(
  xml: string,
  baseUrl: string,
  year: number,
  from?: string,
): MsMeasureLink[] {
  const $ = load(xml, { xml: true });
  const seen = new Set<string>();
  const out: MsMeasureLink[] = [];
  $('MSRGROUP').each((_, group) => {
    const rel = squash($(group).children('ACTIONLINK').first().text());
    if (rel === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rel, baseUrl);
    } catch {
      return;
    }
    if (!isOfficialMsUrl(resolved.href)) return;
    const actionText = squash($(group).children('ACTION').first().text());
    const actionDate = parseActionMonthDay(actionText, year);
    if (from !== undefined && actionDate !== null && actionDate < from) return;
    if (seen.has(resolved.href)) return;
    seen.add(resolved.href);
    const rawMeasure = squash($(group).children('MEASURE').first().text());
    const mm = /^([A-Z]+)\s*0*(\d+)$/iu.exec(rawMeasure);
    out.push({
      billIdentifier: mm !== null ? measureId(mm[1] ?? '', mm[2] ?? '') : null,
      historyUrl: resolved.href,
      actionDate,
    });
  });
  return out;
}

/** Extracts floor vote PDF links and dates from a measure's history XML file. */
export function parseMsHistoryVotes(
  xml: string,
  historyUrl: string,
  from?: string,
): MsHistoryVoteLink[] {
  const $ = load(xml, { xml: true });
  const yearNum = Number(squash($('YEAR').first().text()));
  const shortId = squash($('SHORT_MSRID').first().text());
  const idMatch = /^([A-Z]+)\s*0*(\d+)$/iu.exec(shortId);
  const billIdentifier = idMatch !== null ? measureId(idMatch[1] ?? '', idMatch[2] ?? '') : null;

  const out: MsHistoryVoteLink[] = [];
  const seen = new Set<string>();
  $('ACTION').each((_, act) => {
    const rel = squash($(act).children('ACT_VOTE').first().text());
    if (rel === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rel, historyUrl);
    } catch {
      return;
    }
    if (!isOfficialMsUrl(resolved.href)) return;
    const pathMatch = VOTE_PDF_PATH_RE.exec(resolved.pathname);
    if (pathMatch === null) return;
    const desc = squash($(act).children('ACT_DESC').first().text());
    const fallbackYear = Number((pathMatch[1] ?? '').slice(0, 4));
    const date = parseActionMonthDay(
      desc,
      Number.isInteger(yearNum) && yearNum > 2000 ? yearNum : fallbackYear,
    );
    if (from !== undefined && date !== null && date < from) return;
    if (seen.has(resolved.href)) return;
    seen.add(resolved.href);
    const chToken = (pathMatch[2] ?? '').toLowerCase();
    const actionClean = desc.replace(/^\d{2}\/\d{2}\s*\([HS]\)\s*/iu, '').trim();
    out.push({
      votePdfUrl: resolved.href,
      date,
      chamber: chToken === 'house' ? 'house' : chToken === 'senate' ? 'senate' : null,
      actionText: actionClean !== '' ? actionClean : desc,
      billIdentifier,
    });
  });
  return out;
}

/** Splits Mississippi's comma-separated voter list, preserving line-wrapped hyphenated surnames. */
function parseMsVoterList(
  rawBody: string,
): { readonly name: string; readonly hint?: NameResolveHint }[] {
  const cleaned = squash(rawBody.replace(/-\s+/gu, '-').replace(/\.$/u, ''));
  if (cleaned === '' || /^none$/iu.test(cleaned)) return [];
  const out: { readonly name: string; readonly hint?: NameResolveHint }[] = [];
  for (const part of cleaned.split(',')) {
    const token = squash(part).replace(/\.$/u, '');
    if (token === '' || /^none$/iu.test(token)) continue;
    const distMatch = DISTRICT_SUFFIX_RE.exec(token);
    if (distMatch !== null) {
      const name = squash(distMatch[1] ?? '');
      const district = distMatch[2] ?? '';
      if (name !== '') out.push({ name, hint: { district } });
      continue;
    }
    const normalized = /^Mr\.?\s+Speaker$/iu.test(token)
      ? 'Speaker'
      : /^Mr\.?\s+President$/iu.test(token)
        ? 'President'
        : token;
    out.push({ name: normalized });
  }
  return out;
}

type MsSectionKind = 'yes' | 'no' | 'absent' | 'not voting' | 'present';

const MS_SECTION_PREFIXES: readonly (readonly [RegExp, MsSectionKind])[] = [
  [/^Yeas--+\s*/iu, 'yes'],
  [/^Nays--+\s*/iu, 'no'],
  [/^Absent\s+(?:or|and)\s+those\s+not\s+voting--+\s*/iu, 'not voting'],
  [/^Voting\s+Present--+\s*/iu, 'present'],
  [/^Present--+\s*/iu, 'present'],
  [/^Absent--+\s*/iu, 'absent'],
];

function parseMsPdf(
  doc: NativeDocument,
  meta: MsHistoryVoteLink | undefined,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const pathMatch = VOTE_PDF_PATH_RE.exec(new URL(doc.url).pathname);
  const rawLines = doc.body
    .split('\n')
    .map((line) => line.replace(/\t+/gu, ' ').trim())
    .filter((line) => line !== '' && line !== '\f');

  const disclaimerIdx = rawLines.findIndex((line) => /^DISCLAIMER\b/iu.test(line));
  const lines = disclaimerIdx >= 0 ? rawLines.slice(0, disclaimerIdx) : rawLines;
  if (lines.length === 0) {
    throw new OwnSiteFormatError('ms-votes PDF contains no vote text');
  }

  const isHouse =
    lines.some((l) => /Mississippi House of Representatives/iu.test(l)) ||
    meta?.chamber === 'house' ||
    pathMatch?.[2]?.toLowerCase() === 'house';
  const isSenate =
    lines.some((l) => /Mississippi State Senate/iu.test(l)) ||
    meta?.chamber === 'senate' ||
    pathMatch?.[2]?.toLowerCase() === 'senate';
  if (!isHouse && !isSenate) {
    throw new OwnSiteFormatError('ms-votes PDF missing chamber header');
  }
  const bodyKey = isHouse ? 'ms-house' : 'ms-senate';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  const date = meta?.date ?? null;
  if (date === null) {
    bump(counts, 'rows_bad_date');
    return null;
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const sessionFolder = pathMatch?.[1] ?? date.slice(0, 4);
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => s.identifier.toUpperCase() === sessionFolder.toUpperCase(),
    sessionFolder,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const preambleLines: string[] = [];
  const sectionBuffers: { kind: MsSectionKind; lines: string[] }[] = [];
  let current: { kind: MsSectionKind; lines: string[] } | null = null;

  for (const line of lines) {
    let matchedPrefix = false;
    for (const [re, kind] of MS_SECTION_PREFIXES) {
      if (re.test(line)) {
        const rest = line.replace(re, '');
        current = { kind, lines: [rest] };
        sectionBuffers.push(current);
        matchedPrefix = true;
        break;
      }
    }
    if (matchedPrefix) continue;
    if (current !== null) current.lines.push(line);
    else preambleLines.push(line);
  }

  if (sectionBuffers.length === 0) {
    throw new OwnSiteFormatError('ms-votes PDF missing Yeas/Nays sections');
  }

  const preamble = squash(preambleLines.join(' '));
  let billIdentifier = meta?.billIdentifier ?? null;
  if (billIdentifier === null) {
    const m = MEASURE_HEADER_RE.exec(preamble);
    if (m !== null) {
      billIdentifier = measureId(`${m[1] ?? ''}${m[2] ?? ''}`, m[3] ?? '');
    }
  }

  const votes: {
    readonly option: string;
    readonly name: string;
    readonly hint?: NameResolveHint;
  }[] = [];
  const stated: Record<string, number> = {};
  const listed: Record<string, number> = {};

  for (const sec of sectionBuffers) {
    let joined = '';
    for (const part of sec.lines) {
      if (joined === '') joined = part;
      else if (joined.endsWith('-')) joined += part;
      else joined += ` ${part}`;
    }
    joined = squash(joined);
    let statedCount = 0;
    const totalMatch = SECTION_TOTAL_RE.exec(joined);
    let bodyText = joined;
    if (totalMatch !== null) {
      statedCount = Number(totalMatch[1]);
      bodyText = joined.slice(0, totalMatch.index).trim();
    } else if (/^none\.?$/iu.test(joined)) {
      statedCount = 0;
      bodyText = '';
    } else {
      throw new OwnSiteFormatError(`ms-votes PDF section ${sec.kind} missing Total--N`);
    }

    const parsedMembers = parseMsVoterList(bodyText);
    const option = sec.kind === 'present' ? 'other' : sec.kind;
    stated[option] = (stated[option] ?? 0) + statedCount;
    for (const member of parsedMembers) {
      votes.push({
        option,
        name: member.name,
        ...(member.hint ? { hint: member.hint } : {}),
      });
      listed[option] = (listed[option] ?? 0) + 1;
    }
  }

  const statedYes = stated['yes'] ?? 0;
  const statedNo = stated['no'] ?? 0;
  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  for (const opt of ['not voting', 'absent', 'other'] as const) {
    const sVal = stated[opt] ?? 0;
    const lVal = listed[opt] ?? 0;
    if (sVal > 0 || lVal > 0) {
      countPairs.push([opt, sVal]);
      tallies.push({ option: opt, stated: sVal, listed: lVal });
    }
  }

  const motionText = meta?.actionText || preamble || 'Floor Roll Call';
  const result: 'pass' | 'fail' = /\b(?:failed|defeated|rejected|lost)\b/iu.test(
    `${motionText} ${preamble}`,
  )
    ? 'fail'
    : /\b(?:passed|adopted|concurred)\b/iu.test(`${motionText} ${preamble}`)
      ? 'pass'
      : statedYes > statedNo
        ? 'pass'
        : 'fail';

  const fileSlug = new URL(doc.url).pathname.split('/').at(-1) ?? '';
  return {
    key: `${MS_VOTES_PARSER_ID}|${sessionFolder}|${bodyKey}|${fileSlug}`,
    bodyKey,
    sessionId: session.id,
    motionText,
    motionClassification: /\b(?:pass|adopt|concur|recede|override)\b/iu.test(motionText)
      ? '{passage}'
      : '{}',
    startDate: date,
    result,
    billIdentifier,
    counts: countPairs,
    votes,
    tallies,
    sourceUrl: doc.url,
    dedupeKey: null,
    venue: 'floor',
  };
}

/**
 * Parses Mississippi measure history XMLs (for vote dates/actions) paired with Clerk PDF roll-call
 * sheets (as `pdfItemLines` text) into Open States dump-shaped rows with stated tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const voteMeta = new Map<string, MsHistoryVoteLink>();
  const pdfDocs: NativeDocument[] = [];

  for (const doc of documents) {
    if (!isOfficialMsUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathname = new URL(doc.url).pathname.toLowerCase();
    if (pathname.endsWith('.xml')) {
      for (const link of parseMsHistoryVotes(doc.body, doc.url)) {
        voteMeta.set(link.votePdfUrl, link);
      }
    } else if (pathname.endsWith('.pdf')) {
      pdfDocs.push(doc);
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const doc of pdfDocs) {
    const parsed = parseMsPdf(doc, voteMeta.get(doc.url), ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? msAllMeasuresUrl('2027') },
    counts,
  );
}
