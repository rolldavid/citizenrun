// Rhode Island General Assembly HTML roll-call parser (`ri-votes`): reads House and Senate
// session-day index pages (`https://votes.rilegislature.gov/Votes/{House,Senate}[/<year>]`),
// session-day vote listings (`/Votes/{House,Senate}/Session/<YYYYMMDD>`), and individual vote
// report pages (`/Votes/{House,Senate}/Report/<id>`) with stated tallies and member votes.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const RI_VOTES_PARSER_ID = 'ri-votes';
export const RI_VOTES_HOST = 'votes.rilegislature.gov';

const RI_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'votes.rilegislature.gov',
  'www.rilegislature.gov',
  'status.rilegislature.gov',
]);

export type RiChamber = 'House' | 'Senate';

const BODY_KEYS: Readonly<Record<RiChamber, 'ri-house' | 'ri-senate'>> = {
  House: 'ri-house',
  Senate: 'ri-senate',
};

/** Official Rhode Island chamber session-days listing URL for a year. */
export function riChamberYearUrl(chamber: RiChamber, year?: number): string {
  return year === undefined
    ? `https://${RI_VOTES_HOST}/Votes/${chamber}`
    : `https://${RI_VOTES_HOST}/Votes/${chamber}/${String(year)}`;
}

/** Official Rhode Island session-day vote listing URL. */
export function riSessionDayUrl(chamber: RiChamber, yyyymmdd: string): string {
  return `https://${RI_VOTES_HOST}/Votes/${chamber}/Session/${yyyymmdd}`;
}

/** Official Rhode Island individual vote report URL. */
export function riVoteReportUrl(chamber: RiChamber, reportId: number | string): string {
  return `https://${RI_VOTES_HOST}/Votes/${chamber}/Report/${String(reportId)}`;
}

export type RiSessionDayLink = {
  readonly url: string;
  readonly chamber: RiChamber;
  readonly date: string;
};

export type RiReportLink = {
  readonly url: string;
  readonly chamber: RiChamber;
  readonly reportId: string;
};

const SESSION_DAY_PATH_RE = /^\/Votes\/(House|Senate)\/Session\/(\d{4})(\d{2})(\d{2})\/?$/iu;
const REPORT_PATH_RE = /^\/Votes\/(House|Senate)\/Report\/(\d+)\/?$/iu;
const BILL_CAPTION_RE = /\b\d{4}-([HS])\s*0*(\d+)\b/iu;

function isOfficialRiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && RI_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeChamber(raw: string): RiChamber {
  return raw.toLowerCase() === 'senate' ? 'Senate' : 'House';
}

/** Extracts official session-day links dated on or after `from` from a chamber year page. */
export function parseRiSessionDayLinks(
  html: string,
  baseUrl: string,
  from?: string,
): RiSessionDayLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: RiSessionDayLink[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href === undefined) return;
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), baseUrl);
    } catch {
      return;
    }
    if (!isOfficialRiUrl(resolved.href)) return;
    const match = SESSION_DAY_PATH_RE.exec(resolved.pathname);
    if (match === null) return;
    const date = isoDay(Number(match[2]), Number(match[3]), Number(match[4]));
    if (date === null) return;
    if (from !== undefined && date < from) return;
    const chamber = normalizeChamber(match[1] ?? '');
    const yyyymmdd = `${match[2] ?? ''}${match[3] ?? ''}${match[4] ?? ''}`;
    const canonical = riSessionDayUrl(chamber, yyyymmdd);
    if (seen.has(canonical)) return;
    seen.add(canonical);
    out.push({ url: canonical, chamber, date });
  });
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return out;
}

/** Extracts individual vote report links from a Rhode Island session-day page. */
export function parseRiReportLinks(html: string, baseUrl: string): RiReportLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: RiReportLink[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href === undefined) return;
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), baseUrl);
    } catch {
      return;
    }
    if (!isOfficialRiUrl(resolved.href)) return;
    const match = REPORT_PATH_RE.exec(resolved.pathname);
    if (match === null) return;
    const chamber = normalizeChamber(match[1] ?? '');
    const reportId = match[2] ?? '';
    const canonical = riVoteReportUrl(chamber, reportId);
    if (seen.has(canonical)) return;
    seen.add(canonical);
    out.push({ url: canonical, chamber, reportId });
  });
  return out;
}

function voteOptionFromRi(code: string): string {
  const upper = squash(code).toUpperCase();
  if (upper === 'Y') return 'yes';
  if (upper === 'N') return 'no';
  if (upper === 'R' || upper === 'REC' || upper === 'RECUSED') return 'abstain';
  return 'not voting';
}

/**
 * Parses Rhode Island House and Senate HTML vote report pages into Open States dump-shaped rows,
 * checking stated YEAS/NAYS/NOT VOTING/RECUSED tallies against listed member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialRiUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathMatch = REPORT_PATH_RE.exec(new URL(doc.url).pathname);
    if (pathMatch === null) {
      throw new OwnSiteFormatError('ri-votes document URL is not a vote report page');
    }
    const chamber = normalizeChamber(pathMatch[1] ?? '');
    const reportId = pathMatch[2] ?? '';
    const bodyKey = BODY_KEYS[chamber];

    const $ = load(doc.body);
    const bodyRoot = $('body').first();
    const spacedText = squash(
      load(doc.body.replace(/<br\s*\/?>/giu, ' '))('body')
        .first()
        .text(),
    );

    const date = namedMonthDate(spacedText);
    if (date === null) {
      throw new OwnSiteFormatError('ri-votes report missing vote date');
    }
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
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
      continue;
    }

    const tallyMatch =
      /YEAS\s*-\s*(\d+)\s+NAYS\s*-\s*(\d+)\s+NOT VOTING\s*-\s*(\d+)(?:\s+RECUSED\s*-\s*(\d+))?/iu.exec(
        spacedText,
      );
    if (tallyMatch === null) {
      throw new OwnSiteFormatError('ri-votes report missing YEAS/NAYS/NOT VOTING tally');
    }
    const statedYes = Number(tallyMatch[1]);
    const statedNo = Number(tallyMatch[2]);
    const statedNotVoting = Number(tallyMatch[3]);
    const statedRecused = tallyMatch[4] !== undefined ? Number(tallyMatch[4]) : 0;

    // Caption row uses monospace font with <br>-separated lines (bill number, title, motion).
    let billIdentifier: string | null = null;
    let motionText = 'Roll Call Vote';
    const captionTr = bodyRoot.find('tr[style*="monospace"]').first();
    if (captionTr.length > 0) {
      const rawHtml = captionTr.find('td').first().html() ?? '';
      const lines = rawHtml
        .split(/<br\s*\/?>/iu)
        .map((part) => squash(load(`<div>${part}</div>`)('div').first().text()))
        .filter((line) => line !== '');
      for (const line of lines) {
        const bm = BILL_CAPTION_RE.exec(line);
        if (bm !== null && billIdentifier === null) {
          billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
        }
      }
      const lastLine = lines.at(-1);
      if (lastLine !== undefined && lastLine !== '') {
        motionText = lastLine;
      }
    }

    // Member list table has 3 columns of `<span style="width: 40px...">CODE</span><span>Name</span>`.
    const votes: { readonly option: string; readonly name: string }[] = [];
    let listedYes = 0;
    let listedNo = 0;
    let listedNotVoting = 0;
    let listedRecused = 0;

    bodyRoot.find('table').each((_, table) => {
      const codeSpans = $(table).find(
        'td span[style*="width: 40px"], td span[style*="width:40px"]',
      );
      if (codeSpans.length === 0) return;
      codeSpans.each((__, codeEl) => {
        const code = squash($(codeEl).text());
        const nameEl = $(codeEl).next('span');
        if (nameEl.length === 0) return;
        const name = squash(nameEl.text());
        if (name === '' || code === '') return;
        if (/^(?:YEAS|NAYS|NOT VOTING|RECUSED)/iu.test(code)) return;
        const option = voteOptionFromRi(code);
        votes.push({ option, name });
        if (option === 'yes') listedYes += 1;
        else if (option === 'no') listedNo += 1;
        else if (option === 'abstain') listedRecused += 1;
        else listedNotVoting += 1;
      });
    });

    if (votes.length === 0 && statedYes + statedNo + statedNotVoting + statedRecused > 0) {
      throw new OwnSiteFormatError('ri-votes report has stated totals but no member votes');
    }

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
      ['not voting', statedNotVoting],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: listedYes },
      { option: 'no', stated: statedNo, listed: listedNo },
      { option: 'not voting', stated: statedNotVoting, listed: listedNotVoting },
    ];
    if (statedRecused > 0 || listedRecused > 0) {
      countPairs.push(['abstain', statedRecused]);
      tallies.push({ option: 'abstain', stated: statedRecused, listed: listedRecused });
    }

    parsedCalls.push({
      key: `${RI_VOTES_PARSER_ID}|${year}|${bodyKey}|${reportId}`,
      bodyKey,
      sessionId: session.id,
      motionText,
      motionClassification: /\b(?:passage|adoption|concur|override)\b/iu.test(motionText)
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
    });
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? riChamberYearUrl('House') },
    counts,
  );
}
