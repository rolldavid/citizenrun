// Kansas Legislature HTML roll-call parser (`ks-votes`): reads chamber vote listing fragments
// (`https://www.kslegislature.gov/<biennium>/votes/fragment/?chamber=House|Senate&per_page=20&page=<n>`)
// and individual roll-call detail pages (`/<biennium>/vote/?apn=<path>`), parsing bill, roll call
// number, date, stated tally bar `aria-label`, and `<ul id="vote-list">` member votes with
// legislator slugs and party hints, verifying stated tallies against listed member votes.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const KS_VOTES_PARSER_ID = 'ks-votes';
export const KS_VOTES_HOST = 'www.kslegislature.gov';

const KS_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'www.kslegislature.gov',
  'kslegislature.gov',
]);

export type KsChamber = 'House' | 'Senate';

/**
 * Converts a Kansas Open States session identifier (`2025-2026`, `2027-2028`, or a year/biennium
 * slug) into the Kansas Legislature URL biennium prefix (`b2025_26`, `b2027_28`).
 */
export function ksBienniumCode(sessionId: string): string | null {
  const trimmed = sessionId.trim();
  const slugMatch = /^b(\d{4})_(\d{2})$/iu.exec(trimmed);
  if (slugMatch !== null) return `b${slugMatch[1] ?? ''}_${slugMatch[2] ?? ''}`;
  const rangeMatch = /^(\d{4})\s*-\s*(\d{4})$/u.exec(trimmed);
  if (rangeMatch !== null) {
    const startYear = Number(rangeMatch[1]);
    const endYear = Number(rangeMatch[2]);
    if (Number.isInteger(startYear) && Number.isInteger(endYear) && endYear >= startYear) {
      return `b${String(startYear)}_${String(endYear).slice(-2)}`;
    }
  }
  const yearMatch = /^(\d{4})/u.exec(trimmed);
  if (yearMatch !== null) {
    const year = Number(yearMatch[1]);
    const startYear = year % 2 === 1 ? year : year - 1;
    return `b${String(startYear)}_${String(startYear + 1).slice(-2)}`;
  }
  return null;
}

/** Official Kansas Legislature paginated chamber vote fragment URL. */
export function ksVotesFragmentUrl(
  biennium: string,
  chamber: KsChamber,
  opts: {
    readonly page?: number;
    readonly perPage?: number;
    readonly from?: string;
    readonly to?: string;
  } = {},
): string {
  const params = new URLSearchParams();
  params.set('chamber', chamber);
  params.set('per_page', String(opts.perPage ?? 20));
  if (opts.page !== undefined && opts.page > 1) params.set('page', String(opts.page));
  params.set('sort', 'date');
  params.set('dir', 'desc');
  if (opts.from !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(opts.from)) {
    params.set('from', opts.from);
  }
  if (opts.to !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(opts.to)) {
    params.set('to', opts.to);
  }
  return `https://${KS_VOTES_HOST}/${biennium}/votes/fragment/?${params.toString()}`;
}

/** Official Kansas Legislature individual vote detail page URL. */
export function ksVoteDetailUrl(biennium: string, apn: string): string {
  return `https://${KS_VOTES_HOST}/${biennium}/vote/?apn=${encodeURIComponent(apn)}`;
}

export type KsVoteLink = {
  readonly url: string;
  readonly apn: string;
  readonly date: string | null;
  readonly chamber: KsChamber | null;
  readonly measure: string | null;
};

export type KsVoteFragmentPage = {
  readonly links: readonly KsVoteLink[];
  readonly hasNextPage: boolean;
};

const BIENNIUM_PATH_RE = /^\/(b\d{4}_\d{2})\/vote\/?$/iu;
const APN_DATE_RE = /day\d+_(\d{4})(\d{2})(\d{2})/iu;
const ROLL_NUM_RE = /Roll\s+Call\s*#?\s*0*(\d+)/iu;
const MEASURE_RE = /^([A-Z]{2,5})\s*0*(\d+)$/iu;
const LEG_SLUG_RE = /\/legislators\/(?:rep|sen)_([a-z0-9_-]+?)(?:_\d+)?\/?$/iu;
const TALLY_PAIR_RE = /\b(Yea|Nay|Absent|Not Voting|Present)\s+(\d+)\b/giu;

function isOfficialKsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && KS_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeKsMeasure(raw: string): string | null {
  const match = MEASURE_RE.exec(squash(raw));
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

function capitalizeWord(word: string): string {
  return word
    .split('-')
    .map((part) =>
      part === '' ? '' : part.slice(0, 1).toUpperCase() + part.slice(1).toLowerCase(),
    )
    .join('-');
}

/**
 * Extracts a full legislator name from a Kansas vote list item by combining the visible name
 * (`Rep. Barrett`, `Rep. Brownlee Paige`) with the legislator profile slug
 * (`/b2025_26/legislators/rep_barrett_bradley_1/` -> `Bradley Barrett`).
 */
export function parseKsMemberName(visibleText: string, href: string | undefined): string {
  const display = squash(visibleText).replace(/^(?:Rep|Sen)\.\s*/iu, '');
  if (href !== undefined) {
    const slugMatch = LEG_SLUG_RE.exec(href.trim());
    if (slugMatch?.[1] !== undefined) {
      const parts = slugMatch[1]
        .split('_')
        .map((p) => p.trim())
        .filter((p) => p !== '');
      if (parts.length >= 2) {
        const slugLast = parts[0] ?? '';
        const slugGiven = parts.slice(1).map(capitalizeWord).join(' ');
        if (display !== '') {
          const displayLower = display.toLowerCase();
          if (
            displayLower === slugLast.toLowerCase() ||
            displayLower.endsWith(slugLast.toLowerCase())
          ) {
            return `${slugGiven} ${display}`;
          }
        }
        return `${slugGiven} ${capitalizeWord(slugLast)}`;
      }
    }
  }
  return display;
}

function voteOptionFromKs(raw: string): string | null {
  const norm = squash(raw).toLowerCase().replace(/[_-]+/gu, ' ');
  if (norm === 'yea' || norm === 'aye' || norm === 'yes') return 'yes';
  if (norm === 'nay' || norm === 'no') return 'no';
  if (norm === 'absent') return 'absent';
  if (norm === 'not voting' || norm === 'notvoting') return 'not voting';
  if (norm === 'present') return 'present';
  return null;
}

/**
 * Parses one Kansas Legislature `/votes/fragment/` HTML table into vote detail links and whether
 * a next pagination page is present. Drops rows dated before `from` when given.
 */
export function parseKsVoteFragment(
  html: string,
  baseUrl: string,
  from?: string,
): KsVoteFragmentPage {
  const $ = load(html);
  const root = $('body').first();
  const seen = new Set<string>();
  const links: KsVoteLink[] = [];

  root.find('table.site-table tbody tr').each((_, tr) => {
    const row = $(tr);
    const rawHref =
      row.attr('data-href') ??
      row.find('a[href*="/vote/?apn="], a[href*="/vote?apn="]').first().attr('href');
    if (rawHref === undefined || rawHref.trim() === '') return;

    let resolved: URL;
    try {
      resolved = new URL(rawHref.trim(), baseUrl);
    } catch {
      return;
    }
    if (!isOfficialKsUrl(resolved.href)) return;
    const apn = resolved.searchParams.get('apn') ?? '';
    if (apn === '') return;
    if (seen.has(resolved.href)) return;

    const dateTd = row.find('td[data-label="Date"]').first();
    const dateText = squash(dateTd.text());
    let date = namedMonthDate(dateText);
    if (date === null) {
      const apnDate = APN_DATE_RE.exec(apn);
      if (apnDate !== null) {
        date = isoDay(Number(apnDate[1]), Number(apnDate[2]), Number(apnDate[3]));
      }
    }
    if (from !== undefined && date !== null && date < from) return;

    const chamberText = squash(row.find('td[data-label="Chamber"]').first().text()).toLowerCase();
    const chamber: KsChamber | null =
      chamberText === 'house'
        ? 'House'
        : chamberText === 'senate'
          ? 'Senate'
          : /\/house\//iu.test(apn)
            ? 'House'
            : /\/senate\//iu.test(apn)
              ? 'Senate'
              : null;

    const measureRaw = squash(row.find('td[data-label="Measure"]').first().text());
    seen.add(resolved.href);
    links.push({
      url: resolved.href,
      apn,
      date,
      chamber,
      measure: normalizeKsMeasure(measureRaw),
    });
  });

  let hasNextPage = false;
  root.find('nav.site-table-pages a').each((_, a) => {
    if (squash($(a).text()).toLowerCase() === 'next') {
      hasNextPage = true;
    }
  });

  return { links, hasNextPage };
}

type StatedTally = {
  readonly yes: number;
  readonly no: number;
  readonly absent: number;
  readonly notVoting: number;
  readonly present: number;
};

function parseStatedTallyBar($: ReturnType<typeof load>): StatedTally | null {
  const root = $('body').first();
  const ariaLabel = root.find('.vote-tally-bar').first().attr('aria-label') ?? '';
  if (ariaLabel.trim() !== '') {
    let yes: number | null = null;
    let no: number | null = null;
    let absent = 0;
    let notVoting = 0;
    let present = 0;
    let matchedAny = false;
    TALLY_PAIR_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TALLY_PAIR_RE.exec(ariaLabel)) !== null) {
      const label = (match[1] ?? '').toLowerCase();
      const value = Number(match[2]);
      if (!Number.isInteger(value)) continue;
      matchedAny = true;
      if (label === 'yea') yes = value;
      else if (label === 'nay') no = value;
      else if (label === 'absent') absent = value;
      else if (label === 'not voting') notVoting = value;
      else if (label === 'present') present = value;
    }
    if (matchedAny && yes !== null && no !== null) {
      return { yes, no, absent, notVoting, present };
    }
  }

  // Fallback to tally chip buttons (`data-vote-filter="yea"` etc.) when aria-label is absent.
  const chipCount = (filter: string): number | null => {
    const text = squash(root.find(`#vote-tally-summary [data-vote-filter="${filter}"]`).text());
    const m = /(\d+)\s*$/u.exec(text);
    return m !== null ? Number(m[1]) : null;
  };
  const yes = chipCount('yea');
  const no = chipCount('nay');
  if (yes !== null && no !== null) {
    return {
      yes,
      no,
      absent: chipCount('absent') ?? 0,
      notVoting: chipCount('not_voting') ?? chipCount('not-voting') ?? 0,
      present: chipCount('present') ?? 0,
    };
  }
  return null;
}

/**
 * Parses Kansas Legislature vote detail HTML pages into Open States dump-shaped rows, verifying
 * the stated tally bar against `<ul id="vote-list">` member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialKsUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }

    const parsedUrl = new URL(doc.url);
    const pathMatch = BIENNIUM_PATH_RE.exec(parsedUrl.pathname);
    if (pathMatch === null) {
      throw new OwnSiteFormatError('ks-votes document URL is not a roll-call detail page');
    }
    const biennium = (pathMatch[1] ?? '').toLowerCase();
    const apn = parsedUrl.searchParams.get('apn') ?? '';

    const $ = load(doc.body);
    const root = $('body').first();
    const voteList = root.find('ul#vote-list');
    const stated = parseStatedTallyBar($);
    if (voteList.length === 0 || stated === null) {
      throw new OwnSiteFormatError('ks-votes detail page missing #vote-list or stated tally bar');
    }

    const kicker = squash(root.find('.list-kicker').first().text()).toLowerCase();
    const firstChamberAttr = squash(
      voteList.find('li.vote-member').first().attr('data-chamber') ?? '',
    ).toLowerCase();
    const bodyKey: 'ks-house' | 'ks-senate' | null =
      kicker.includes('house') || firstChamberAttr === 'house' || /\/house\//iu.test(apn)
        ? 'ks-house'
        : kicker.includes('senate') || firstChamberAttr === 'senate' || /\/senate\//iu.test(apn)
          ? 'ks-senate'
          : null;
    if (bodyKey === null || ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }

    let voteDate: string | null = null;
    for (const el of root.find('.vote-hero-meta-item').toArray()) {
      const found = namedMonthDate(squash($(el).text()));
      if (found !== null) {
        voteDate = found;
        break;
      }
    }
    if (voteDate === null) {
      const apnDate = APN_DATE_RE.exec(apn);
      if (apnDate !== null) {
        voteDate = isoDay(Number(apnDate[1]), Number(apnDate[2]), Number(apnDate[3]));
      }
    }
    if (voteDate === null) {
      bump(counts, 'rows_bad_date');
      continue;
    }
    if (ctx.from !== undefined && voteDate < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }

    const bienniumYears = /^b(\d{4})_(\d{2})$/iu.exec(biennium);
    const preferredSession =
      bienniumYears !== null
        ? `${bienniumYears[1] ?? ''}-${(bienniumYears[1] ?? '').slice(0, 2)}${bienniumYears[2] ?? ''}`
        : null;
    const session = sessionFor(
      ctx.sessions,
      voteDate,
      (s) => preferredSession === null || s.identifier === preferredSession,
      preferredSession,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const heroTitle = squash(root.find('h1.list-hero-title').first().text());
    const rollMatch = ROLL_NUM_RE.exec(heroTitle);
    const rollNumber = rollMatch?.[1] ?? '';

    const rawMotion = squash(root.find('p.list-hero-sub').first().text()).replace(/;\s*$/u, '');
    const motionText = rawMotion !== '' ? rawMotion : heroTitle || 'Roll Call Vote';

    let billIdentifier: string | null = null;
    for (const a of root.find('.vote-hero-meta-item a, nav.breadcrumbs a').toArray()) {
      const candidate = normalizeKsMeasure($(a).text());
      if (candidate !== null) {
        billIdentifier = candidate;
        break;
      }
    }

    const votes: {
      readonly option: string;
      readonly name: string;
      readonly hint?: NameResolveHint;
    }[] = [];
    const listed: Record<string, number> = {};

    voteList.find('li.vote-member').each((_, li) => {
      const item = $(li);
      const rawStatus = item.attr('data-status') ?? item.find('.vote-status-pill').first().text();
      const option = voteOptionFromKs(rawStatus);
      if (option === null) return;
      const link = item.find('.vote-member-name a').first();
      const visible = link.length > 0 ? link.text() : item.find('.vote-member-name').first().text();
      const name = parseKsMemberName(visible, link.attr('href'));
      if (name === '') return;
      const party = squash(item.attr('data-party') ?? '');
      votes.push({
        option,
        name,
        ...(party !== '' ? { hint: { party } } : {}),
      });
      listed[option] = (listed[option] ?? 0) + 1;
    });

    const countPairs: [string, number][] = [
      ['yes', stated.yes],
      ['no', stated.no],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: stated.yes, listed: listed['yes'] ?? 0 },
      { option: 'no', stated: stated.no, listed: listed['no'] ?? 0 },
    ];
    const extras: readonly (readonly [string, number])[] = [
      ['absent', stated.absent],
      ['not voting', stated.notVoting],
      ['present', stated.present],
    ];
    for (const [opt, count] of extras) {
      const listedCount = listed[opt] ?? 0;
      if (count > 0 || listedCount > 0) {
        countPairs.push([opt, count]);
        tallies.push({ option: opt, stated: count, listed: listedCount });
      }
    }

    const result: 'pass' | 'fail' = /\b(?:failed|not\s+adopted|defeated|rejected|lost)\b/iu.test(
      motionText,
    )
      ? 'fail'
      : /\b(?:adopted|passed|concurred|sustained|overridden)\b/iu.test(motionText)
        ? 'pass'
        : stated.yes > stated.no
          ? 'pass'
          : 'fail';

    const identity = apn !== '' ? apn : `${voteDate}|${rollNumber || motionText}`;
    parsedCalls.push({
      key: `${KS_VOTES_PARSER_ID}|${biennium}|${bodyKey}|${identity}`,
      bodyKey,
      sessionId: session.id,
      motionText,
      motionClassification:
        /\b(?:final\s+action|pass|adopt|concur|override|conference\s+committee\s+report)\b/iu.test(
          motionText,
        )
          ? '{passage}'
          : '{}',
      startDate: voteDate,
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

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? ksVotesFragmentUrl('b2027_28', 'House') },
    counts,
  );
}
