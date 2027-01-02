// West Virginia Legislature roll-call parser (`wv-votes`): reads the roll-call listing page
// (`https://www.wvlegislature.gov/Bill_Status/votes.cfm?year=<y>&sessiontype=RS&btype=bill&orig=&sortby=dateaction&sortorder=desc`)
// and parses both the Senate and House of Delegates Clerk PDF sheets (handed over as tab-separated
// `pdfItemLines` text) with stated vs listed tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const WV_VOTES_PARSER_ID = 'wv-votes';
export const WV_VOTES_HOST = 'www.wvlegislature.gov';

const WV_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'www.wvlegislature.gov',
  'wvlegislature.gov',
]);

/** Official West Virginia session roll-call listing URL, sorted newest first. */
export function wvVotesListingUrl(year: number, sessionType = 'RS'): string {
  return `https://${WV_VOTES_HOST}/Bill_Status/votes.cfm?year=${String(year)}&sessiontype=${encodeURIComponent(sessionType)}&btype=bill&orig=&sortby=dateaction&sortorder=desc`;
}

export type WvVoteLink = {
  readonly url: string;
  readonly chamber: 'house' | 'senate';
  readonly date: string | null;
};

const PDF_PATH_RE = /^\/legisdocs\/(\d{4})\/([^/]+)\/votes\/(house|senate)\/([^/]+\.pdf)$/iu;
const MEASURE_RE = /\b(HB|SB|HR|SR|HCR|SCR|HJR|SJR)\s*0*(\d+)\b/iu;
const SENATE_TALLY_RE = /^Yea:\s*(\d+)\tNay:\s*(\d+)\tAbsent:\s*(\d+)\tExcused:\s*(\d+)$/iu;
const HOUSE_TALLY_RE =
  /^Yeas:\s*(\d+)\tNays:\s*(\d+)\tAbsent:\s*(\d+)\tExc:\s*(\d+)(?:\t(PASSED|REJECTED|ADOPTED|FAILED))?$/iu;
const HOUSE_SECTION_RE = /^(YEAS|NAYS|NOT VOTING|ABSENT|EXCUSED):\s*(\d+)$/iu;
const SENATE_CODES: Readonly<Record<string, string>> = {
  Y: 'yes',
  N: 'no',
  A: 'absent',
  E: 'excused',
};

function isOfficialWvUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && WV_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts Clerk roll-call PDF links dated on or after `from` from `Bill_Status/votes.cfm`. */
export function parseWvVoteLinks(html: string, baseUrl: string, from?: string): WvVoteLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: WvVoteLink[] = [];
  $('table tr').each((_, tr) => {
    const anchor = $(tr).find('a[href*="/votes/"]').first();
    if (anchor.length === 0) return;
    const href = anchor.attr('href') ?? '';
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), baseUrl);
    } catch {
      return;
    }
    if (!isOfficialWvUrl(resolved.href)) return;
    const match = PDF_PATH_RE.exec(resolved.pathname);
    if (match === null) return;
    let rowDate: string | null = null;
    for (const td of $(tr).children('td').toArray()) {
      const parsed = usDate(squash($(td).text()));
      if (parsed !== null) {
        rowDate = parsed;
        break;
      }
    }
    if (from !== undefined && rowDate !== null && rowDate < from) return;
    if (seen.has(resolved.href)) return;
    seen.add(resolved.href);
    out.push({
      url: resolved.href,
      chamber: (match[3] ?? '').toLowerCase() as 'house' | 'senate',
      date: rowDate,
    });
  });
  return out;
}

function cleanWvName(raw: string): string {
  return squash(raw)
    .replace(/^Speaker\s+/iu, '')
    .replace(/^Mr\.?\s+President$/iu, 'President')
    .replace(/^Mr\.?\s+Speaker$/iu, 'Speaker');
}

function parseWvSenateDoc(
  doc: NativeDocument,
  lines: readonly string[],
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const dateLine = lines.find((line) => namedMonthDate(line) !== null);
  const date = dateLine !== undefined ? namedMonthDate(dateLine) : null;
  const tallyIdx = lines.findIndex((line) => SENATE_TALLY_RE.test(line));
  const tallyMatch = tallyIdx >= 0 ? SENATE_TALLY_RE.exec(lines[tallyIdx] ?? '') : null;
  if (date === null || tallyMatch === null) {
    throw new OwnSiteFormatError('wv-votes Senate PDF missing date or Yea/Nay tally');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }
  if (ctx.chambers['wv-senate'] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }
  const year = date.slice(0, 4);
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => s.identifier === year || s.identifier.startsWith(year),
    year,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  let billIdentifier: string | null = null;
  const headerSlice = lines.slice(0, tallyIdx);
  for (const line of headerSlice) {
    const m = MEASURE_RE.exec(line);
    if (m !== null) {
      billIdentifier = measureId(m[1] ?? '', m[2] ?? '');
      break;
    }
  }

  const votes: { readonly option: string; readonly name: string }[] = [];
  const listed: Record<string, number> = {};
  let motionText = '';
  let rcsNum = '';

  for (const line of lines.slice(tallyIdx + 1)) {
    const rcsMatch = /RCS\s*#\s*(\d+)/iu.exec(line);
    if (rcsMatch?.[1] !== undefined) {
      rcsNum = rcsMatch[1];
      continue;
    }
    if (/^SEQ\.\s*NO\./iu.test(line)) continue;
    const tokens = line.split('\t').map((t) => squash(t));
    if (tokens.length >= 2 && SENATE_CODES[(tokens[0] ?? '').toUpperCase()] !== undefined) {
      for (let i = 0; i + 1 < tokens.length; i += 2) {
        const option = SENATE_CODES[(tokens[i] ?? '').toUpperCase()];
        const name = cleanWvName(tokens[i + 1] ?? '');
        if (option === undefined || name === '') continue;
        votes.push({ option, name });
        listed[option] = (listed[option] ?? 0) + 1;
      }
      continue;
    }
    if (motionText === '' && line !== '') motionText = squash(line);
  }

  const statedYes = Number(tallyMatch[1]);
  const statedNo = Number(tallyMatch[2]);
  const statedAbsent = Number(tallyMatch[3]);
  const statedExcused = Number(tallyMatch[4]);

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
  if (statedExcused > 0 || (listed['excused'] ?? 0) > 0) {
    countPairs.push(['excused', statedExcused]);
    tallies.push({ option: 'excused', stated: statedExcused, listed: listed['excused'] ?? 0 });
  }

  const fileSlug = new URL(doc.url).pathname.split('/').at(-1) ?? '';
  return {
    key: `${WV_VOTES_PARSER_ID}|${year}|wv-senate|${rcsNum || fileSlug}`,
    bodyKey: 'wv-senate',
    sessionId: session.id,
    motionText: motionText || 'Senate Roll Call Vote',
    motionClassification: /\b(?:pass|adopt|concur|recede|override)\b/iu.test(motionText)
      ? '{passage}'
      : '{}',
    startDate: date,
    result: statedYes > statedNo ? 'pass' : 'fail',
    billIdentifier,
    counts: countPairs,
    votes,
    tallies,
    sourceUrl: doc.url,
    dedupeKey: null,
    venue: 'floor',
  };
}

function parseWvHouseDoc(
  doc: NativeDocument,
  lines: readonly string[],
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const tallyIdx = lines.findIndex((line) => HOUSE_TALLY_RE.test(line));
  const tallyMatch = tallyIdx >= 0 ? HOUSE_TALLY_RE.exec(lines[tallyIdx] ?? '') : null;
  if (tallyMatch === null) {
    throw new OwnSiteFormatError('wv-votes House PDF missing Yeas/Nays tally');
  }

  let date: string | null = null;
  let billIdentifier: string | null = null;
  let rcsNum = '';
  let motionText = '';
  for (let i = 0; i < tallyIdx; i += 1) {
    const line = lines[i] ?? '';
    const rcsMatch = /RCS#\s*(\d+)/iu.exec(line);
    if (rcsMatch?.[1] !== undefined) rcsNum = rcsMatch[1];
    if (billIdentifier === null) {
      const m = MEASURE_RE.exec(line);
      if (m !== null) billIdentifier = measureId(m[1] ?? '', m[2] ?? '');
    }
    if (date === null) {
      const dm = /\b(\d{1,2}\/\d{1,2}\/\d{4})\b/u.exec(line);
      if (dm?.[1] !== undefined) date = usDate(dm[1]);
    }
  }
  if (tallyIdx > 0) {
    const prev = squash(lines[tallyIdx - 1] ?? '');
    if (prev !== '' && !/\b\d{1,2}\/\d{1,2}\/\d{4}\b/u.test(prev)) {
      motionText = prev;
    }
  }
  if (date === null) {
    throw new OwnSiteFormatError('wv-votes House PDF missing date');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }
  if (ctx.chambers['wv-house'] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }
  const year = date.slice(0, 4);
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => s.identifier === year || s.identifier.startsWith(year),
    year,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  let section: string | null = null;
  const votes: { readonly option: string; readonly name: string }[] = [];
  const listed: Record<string, number> = {};
  for (const line of lines.slice(tallyIdx + 1)) {
    const secMatch = HOUSE_SECTION_RE.exec(line);
    if (secMatch !== null) {
      const head = (secMatch[1] ?? '').toUpperCase();
      section =
        head === 'YEAS'
          ? 'yes'
          : head === 'NAYS'
            ? 'no'
            : head === 'EXCUSED'
              ? 'excused'
              : head === 'ABSENT'
                ? 'absent'
                : 'not voting';
      continue;
    }
    if (section === null) continue;
    for (const token of line.split('\t')) {
      const name = cleanWvName(token);
      if (name === '') continue;
      votes.push({ option: section, name });
      listed[section] = (listed[section] ?? 0) + 1;
    }
  }

  const statedYes = Number(tallyMatch[1]);
  const statedNo = Number(tallyMatch[2]);
  const statedAbsent = Number(tallyMatch[3]);
  const statedExc = Number(tallyMatch[4]);
  const statedNotVotingTotal = statedAbsent + statedExc;
  const listedNotVotingTotal =
    (listed['not voting'] ?? 0) + (listed['absent'] ?? 0) + (listed['excused'] ?? 0);

  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  if (statedNotVotingTotal > 0 || listedNotVotingTotal > 0) {
    countPairs.push(['not voting', statedNotVotingTotal]);
    tallies.push({
      option: 'not voting',
      stated: statedNotVotingTotal,
      listed: listedNotVotingTotal,
    });
  }

  const outcomeToken = (tallyMatch[5] ?? '').toUpperCase();
  const result: 'pass' | 'fail' =
    outcomeToken !== ''
      ? outcomeToken === 'PASSED' || outcomeToken === 'ADOPTED'
        ? 'pass'
        : 'fail'
      : statedYes > statedNo
        ? 'pass'
        : 'fail';

  const fileSlug = new URL(doc.url).pathname.split('/').at(-1) ?? '';
  return {
    key: `${WV_VOTES_PARSER_ID}|${year}|wv-house|${rcsNum || fileSlug}`,
    bodyKey: 'wv-house',
    sessionId: session.id,
    motionText: motionText || 'House Roll Call Vote',
    motionClassification: /\b(?:passage|adopt|concur|override)\b/iu.test(motionText)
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
 * Parses West Virginia House and Senate roll-call PDF documents (as `pdfItemLines` text) into
 * Open States dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialWvUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const lines = doc.body
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && line !== '\f');
    const isHouse = lines.some((l) => /West Virginia House of Delegates/iu.test(l));
    const isSenate = lines.some((l) => /West Virginia Senate/iu.test(l));
    if (!isHouse && !isSenate) {
      throw new OwnSiteFormatError('wv-votes PDF missing West Virginia chamber header');
    }
    const parsed = isHouse
      ? parseWvHouseDoc(doc, lines, ctx, counts)
      : parseWvSenateDoc(doc, lines, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? wvVotesListingUrl(2027) },
    counts,
  );
}
