// Maryland General Assembly roll-call parser (`md-votes`): reads per-chamber Floor Actions daily
// proceedings tables (`POST https://mgaleg.maryland.gov/mgawebsite/FloorActions/GetFloorActionIndexTable`),
// daily proceedings HTML pages linking roll-call PDFs, and House/Senate roll-call PDF sheets
// (handed over as `pdfItemLines` text) with stated vs listed tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const MD_VOTES_PARSER_ID = 'md-votes';
export const MD_VOTES_HOST = 'mgaleg.maryland.gov';

const MD_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'mgaleg.maryland.gov',
  'www.mgaleg.maryland.gov',
]);

export const MD_INDEX_TABLE_URL = `https://${MD_VOTES_HOST}/mgawebsite/FloorActions/GetFloorActionIndexTable`;

export type MdChamber = 'House' | 'Senate';

/** Derives Maryland's `ys` form code (`2027` -> `2027rs`, `2026s1` -> `2026s1`). */
export function mdYearSessionCode(sessionId: string): string | null {
  const regular = /^(\d{4})$/u.exec(sessionId.trim());
  if (regular?.[1] !== undefined) return `${regular[1]}rs`;
  const special = /^(\d{4}s\d+)$/iu.exec(sessionId.trim());
  return special?.[1] !== undefined ? special[1].toLowerCase() : null;
}

/** Form body for `POST /mgawebsite/FloorActions/GetFloorActionIndexTable`. */
export function mdIndexTableBody(ys: string, chamber: MdChamber): string {
  return new URLSearchParams({ ys, chamber }).toString();
}

export type MdProceedingsLink = {
  readonly url: string;
  readonly date: string | null;
};

const VOTE_PDF_PATH_RE = /^\/(\d{4}(?:RS|S\d+))\/votes\/(house|senate)\/(\d+\.pdf)$/iu;
const SEQ_DATE_RE =
  /SEQ\s+NO\.\s*(\d+)\tCalendar\s+Date:\s*([A-Za-z]{3,9}\.?\s+\d{1,2},\s*\d{4})/iu;
const TALLY_LINE_RE =
  /^(\d+)\s+Yeas\t(\d+)\s+Nays\t(\d+)\s+Not\s+Voting\t(\d+)\s+Excused\t(\d+)\s+Absent$/iu;
const SECTION_RE =
  /^(Voting Yea|Voting Nay|Not Voting|Excused from Voting|Excused \(Absent\))\s*-\s*(\d+)$/iu;
const MEASURE_ONLY_RE = /^(HB|SB|HJ|SJ|HR|SR)\s*0*(\d+)$/iu;

function isOfficialMdUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && MD_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts daily proceedings page links dated on or after `from` from `GetFloorActionIndexTable` HTML. */
export function parseMdProceedingsLinks(
  html: string,
  baseUrl: string,
  from?: string,
): MdProceedingsLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: MdProceedingsLink[] = [];
  $('body')
    .first()
    .find('table#proceedindex tbody tr, table tbody tr')
    .each((_, tr) => {
      const anchor = $(tr).find('a[href*="/FloorActions/Media/"]').first();
      const href = anchor.attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialMdUrl(resolved.href)) return;
      const dateText = squash($(tr).children('td').first().text());
      const date = namedMonthDate(dateText);
      if (from !== undefined && date !== null && date < from) return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push({ url: resolved.href, date });
    });
  // Reverse so newest proceedings dates are fetched first within the daily budget.
  return out.reverse();
}

/** Extracts roll-call PDF links from a Maryland daily proceedings page. */
export function parseMdVotePdfLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href*="/votes/"]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialMdUrl(resolved.href)) return;
      if (!VOTE_PDF_PATH_RE.test(resolved.pathname)) return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

function cleanMdName(raw: string): string {
  return squash(raw)
    .replace(/\*+$/u, '')
    .replace(/^Mr\.?\s+President$/iu, 'President')
    .replace(/^Mr\.?\s+Speaker$/iu, 'Speaker')
    .trim();
}

function mapMdSection(label: string): string {
  const low = label.toLowerCase();
  if (low === 'voting yea') return 'yes';
  if (low === 'voting nay') return 'no';
  if (low === 'not voting') return 'not voting';
  if (low === 'excused from voting') return 'excused';
  return 'absent';
}

function parseMdPdf(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const lines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f' && !/^\*\s*Indicates Vote Change/iu.test(line));
  if (lines.length === 0) {
    throw new OwnSiteFormatError('md-votes PDF contains no lines');
  }

  const isHouse = lines.some((l) => /Maryland House of Delegates/iu.test(l));
  const isSenate = lines.some((l) => /Senate of Maryland/iu.test(l));
  if (!isHouse && !isSenate) {
    throw new OwnSiteFormatError('md-votes PDF missing Maryland chamber header');
  }
  const bodyKey = isHouse ? 'md-house' : 'md-senate';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  let seqNo = '';
  let date: string | null = null;
  for (const line of lines.slice(0, 6)) {
    const sm = SEQ_DATE_RE.exec(line);
    if (sm !== null) {
      seqNo = sm[1] ?? '';
      date = namedMonthDate(sm[2] ?? '');
      break;
    }
  }
  const tallyIdx = lines.findIndex((line) => TALLY_LINE_RE.test(line));
  const tallyMatch = tallyIdx >= 0 ? TALLY_LINE_RE.exec(lines[tallyIdx] ?? '') : null;
  if (date === null || tallyMatch === null) {
    throw new OwnSiteFormatError('md-votes PDF missing date or Yeas/Nays tally line');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const year = date.slice(0, 4);
  const pathMatch = VOTE_PDF_PATH_RE.exec(new URL(doc.url).pathname);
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
  for (let i = 0; i < tallyIdx; i += 1) {
    const line = lines[i] ?? '';
    const mm = MEASURE_ONLY_RE.exec(line);
    if (mm !== null) {
      billIdentifier = measureId(mm[1] ?? '', mm[2] ?? '');
      break;
    }
  }
  const motionLine = tallyIdx > 0 ? squash(lines[tallyIdx - 1] ?? '') : '';
  const motionText =
    motionLine !== '' && !/Regular Session/iu.test(motionLine) ? motionLine : 'Floor Roll Call';

  const votes: { readonly option: string; readonly name: string }[] = [];
  const listed: Record<string, number> = {};
  let activeOption: string | null = null;

  for (const line of lines.slice(tallyIdx + 1)) {
    const secMatch = SECTION_RE.exec(line);
    if (secMatch !== null) {
      activeOption = mapMdSection(secMatch[1] ?? '');
      continue;
    }
    if (activeOption === null) continue;
    for (const token of line.split('\t')) {
      const name = cleanMdName(token);
      if (name === '') continue;
      votes.push({ option: activeOption, name });
      listed[activeOption] = (listed[activeOption] ?? 0) + 1;
    }
  }

  const statedYes = Number(tallyMatch[1]);
  const statedNo = Number(tallyMatch[2]);
  const statedNv = Number(tallyMatch[3]);
  const statedExcused = Number(tallyMatch[4]);
  const statedAbsent = Number(tallyMatch[5]);

  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  for (const [opt, sVal] of [
    ['not voting', statedNv],
    ['excused', statedExcused],
    ['absent', statedAbsent],
  ] as const) {
    const lVal = listed[opt] ?? 0;
    if (sVal > 0 || lVal > 0) {
      countPairs.push([opt, sVal]);
      tallies.push({ option: opt, stated: sVal, listed: lVal });
    }
  }

  const fileSlug = pathMatch?.[3] ?? new URL(doc.url).pathname.split('/').at(-1) ?? '';
  return {
    key: `${MD_VOTES_PARSER_ID}|${year}|${bodyKey}|${seqNo || fileSlug}`,
    bodyKey,
    sessionId: session.id,
    motionText,
    motionClassification: /\b(?:third reading|passage|concur|adopt|override|final)\b/iu.test(
      motionText,
    )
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

/**
 * Parses Maryland House and Senate roll-call PDF documents (as `pdfItemLines` text) into Open
 * States dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialMdUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsed = parseMdPdf(doc, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    {
      ...ctx,
      url: documents[0]?.url ?? `https://${MD_VOTES_HOST}/mgawebsite/FloorActions/Index/house`,
    },
    counts,
  );
}
