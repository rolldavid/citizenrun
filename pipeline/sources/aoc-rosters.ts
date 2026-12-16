// State court administrators' published directories of judges: the verified directory pages,
// their readers, and the cross-check of CourtListener's judges against them. Only the judge's
// name, title, division and stated start reach a record; phone numbers, email addresses and
// street addresses on a page are never read (D-084). Portraits are never read either: a judge's
// photo comes only through the photo stage's licence check (D-333). Pages are fetched through the
// fetcher only.
import { nameKey, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import type { JudgeEntry, JudgeOfficeType, JudgeRecord } from './courtlistener.ts';

export const SOURCE_IDS = ['aoc-rosters'] as const;

/** A reader of one page family. */
export type AocFamily = 'jcc-submenu' | 'jcc-profile-cards';

/** One verified directory page: the court it lists and the CourtListener courts it covers. */
export type AocDirectory = {
  readonly key: string;
  readonly state: string;
  readonly url: string;
  /** The court's name as its own site writes it. */
  readonly court: string;
  readonly officeTypeId: JudgeOfficeType;
  readonly family: AocFamily;
  /** The CourtListener court ids whose current judges this page lists in full. */
  readonly courtListenerCourts: readonly string[];
};

const CA_APPELLATE_DISTRICTS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'] as const;

/**
 * The verified directories: each was read on its official site, lists the court's sitting
 * judges in full, and is on a host whose terms the courts registry records as allowing a crawl
 * or as stating none. California's pages are the templates' roster pages.
 */
export const AOC_DIRECTORIES: readonly AocDirectory[] = Object.freeze([
  {
    key: 'ca-supreme-court',
    state: 'CA',
    url: 'https://supreme.courts.ca.gov/about-court/justices-court',
    court: 'Supreme Court of California',
    officeTypeId: 'state-appellate-judge',
    family: 'jcc-submenu',
    courtListenerCourts: ['cal'],
  },
  ...CA_APPELLATE_DISTRICTS.map((ordinal, i): AocDirectory => ({
    key: `ca-court-of-appeal-${String(i + 1)}`,
    state: 'CA',
    url: `https://appellate.courts.ca.gov/district-courts/${String(i + 1)}dca/justices`,
    court: `Court of Appeal, ${ordinal} Appellate District`,
    officeTypeId: 'state-appellate-judge',
    family: 'jcc-profile-cards',
    courtListenerCourts: [`calctapp${String(i + 1)}d`],
  })),
]);

/** The directories of the states in scope. */
export function directoriesFor(states: ReadonlySet<string> | 'all'): readonly AocDirectory[] {
  return AOC_DIRECTORIES.filter((dir) => states === 'all' || states.has(dir.state));
}

export type AocPageCounts = {
  /** Entries left out because they are not sitting judges (former, assigned or retired). */
  readonly not_sitting: number;
  /** Entries whose name could not be read as a person's name. */
  readonly unreadable: number;
};

/** A name holds letters, spaces and the punctuation of names only: never a digit or an `@`. */
const PERSON_NAME = /^[\p{L}][\p{L}\p{M}'’.,\- ]{1,118}[\p{L}.]$/u;

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** An https link on the page's own host, resolved; null otherwise. */
function memberLink(href: string | undefined, pageUrl: string): string | null {
  if (href === undefined || href === '') {
    return null;
  }
  let url: URL;
  try {
    url = new URL(href, pageUrl);
  } catch {
    return null;
  }
  const page = new URL(pageUrl);
  if (url.protocol !== 'https:' || url.host !== page.host) {
    return null;
  }
  url.hash = '';
  url.search = '';
  return url.toString();
}

function record(
  dir: AocDirectory,
  fields: {
    readonly name: string;
    readonly role: string | null;
    readonly seatLabel: string | null;
    readonly sinceYear: number | null;
    readonly memberUrl: string | null;
    readonly quote: string;
  },
): JudgeRecord {
  const parts = parseName(fields.name, 'first_last');
  return {
    source: 'aoc',
    courtRef: dir.key,
    personRef: fields.memberUrl === null ? fields.name : new URL(fields.memberUrl).pathname,
    state: dir.state,
    court: dir.court,
    officeTypeId: dir.officeTypeId,
    name: fields.name,
    first: parts.first,
    middle: parts.middle,
    last: parts.last,
    suffix: parts.suffix,
    role: fields.role,
    seatLabel: fields.seatLabel,
    since: null,
    sinceYear: fields.sinceYear,
    termEnd: null,
    seatedBy: null,
    memberUrl: fields.memberUrl,
    sourceUrl: dir.url,
    quote: fields.quote,
  };
}

const SUBMENU_ENTRY = /^(Chief Justice|Associate Justice|Justice)\s+(.+)$/;

/**
 * The Judicial Council's supreme court page: the "Justices of the Court" submenu, one link per
 * sitting justice (`Associate Justice Carol A. Corrigan`) to the justice's page under the
 * directory's own path. Other links of the submenu (past justices) name no title and are skipped.
 */
function readSubmenu(
  $: CheerioAPI,
  dir: AocDirectory,
): { judges: JudgeRecord[]; counts: AocPageCounts } {
  const base = new URL(dir.url).pathname.replace(/\/$/, '');
  const seen = new Map<string, JudgeRecord>();
  let unreadable = 0;
  $('a[href]').each((_, element) => {
    const link = $(element);
    const memberUrl = memberLink(link.attr('href'), dir.url);
    if (memberUrl === null || !new URL(memberUrl).pathname.startsWith(`${base}/`)) {
      return;
    }
    const text = clean(link.text());
    const found = SUBMENU_ENTRY.exec(text);
    if (found?.[1] === undefined || found[2] === undefined || seen.has(memberUrl)) {
      return;
    }
    const name = found[2];
    if (!PERSON_NAME.test(name)) {
      unreadable += 1;
      return;
    }
    seen.set(
      memberUrl,
      record(dir, {
        name,
        role: found[1],
        seatLabel: null,
        sinceYear: null,
        memberUrl,
        quote: text,
      }),
    );
  });
  return { judges: [...seen.values()], counts: { not_sitting: 0, unreadable } };
}

/** A heading over entries that are not sitting judges. */
const NOT_SITTING = /\b(former|assigned|retired|emeritus|past)\b/i;
const DIVISION = /^Division\s+[A-Za-z0-9]+$/i;
const SINCE = /^Since\s+(\d{4})\b/;

/**
 * The Judicial Council's appellate district pages: profile cards (name, title, `Since <year>`)
 * under a `Division <n>` heading, in sections headed by an h2. Cards under a heading for former
 * or assigned judges are skipped, as is a card whose title names no justice.
 */
function readProfileCards(
  $: CheerioAPI,
  dir: AocDirectory,
): { judges: JudgeRecord[]; counts: AocPageCounts } {
  const judges: JudgeRecord[] = [];
  let section = '';
  let division: string | null = null;
  let notSitting = 0;
  let unreadable = 0;
  $('h2, h3, .profile-card').each((_, element) => {
    const node = $(element);
    if (!node.hasClass('profile-card')) {
      const heading = clean(node.text());
      if (element.tagName === 'h2') {
        section = heading;
        division = null;
      } else {
        division = DIVISION.test(heading) ? heading : null;
      }
      return;
    }
    const title = clean(node.find('.profile-card__title').first().text());
    if (NOT_SITTING.test(section) || !/\bJustice\b/.test(title)) {
      notSitting += 1;
      return;
    }
    const name = clean(node.find('.profile-card__name').first().text());
    if (!PERSON_NAME.test(name)) {
      unreadable += 1;
      return;
    }
    const since = SINCE.exec(clean(node.find('.profile-card__content').first().text()));
    const sinceYear = since?.[1] === undefined ? null : Number(since[1]);
    const memberUrl = memberLink(node.find('a[href]').first().attr('href'), dir.url);
    const quote = [name, title, sinceYear === null ? null : `Since ${String(sinceYear)}`]
      .filter((part): part is string => part !== null && part !== '')
      .join(' ');
    judges.push(
      record(dir, {
        name,
        role: title === '' ? null : title,
        seatLabel: division,
        sinceYear,
        memberUrl,
        quote,
      }),
    );
  });
  return { judges, counts: { not_sitting: notSitting, unreadable } };
}

/** The sitting judges a saved directory page lists. */
export function parseDirectoryPage(
  html: string,
  dir: AocDirectory,
): { readonly judges: readonly JudgeRecord[]; readonly counts: AocPageCounts } {
  const $ = load(html);
  switch (dir.family) {
    case 'jcc-submenu':
      return readSubmenu($, dir);
    case 'jcc-profile-cards':
      return readProfileCards($, dir);
  }
}

/** How one directory page fared: `challenged` pages wait for a hand save (OI-local-fetches). */
export type AocPageStatus = 'read' | 'challenged' | 'deferred' | 'failed' | 'empty';

export type AocPageResult = {
  readonly key: string;
  readonly url: string;
  readonly status: AocPageStatus;
  /** The fetcher's reason when the page was deferred or failed. */
  readonly reason: string | null;
  readonly judges: number;
};

/** Refusals that leave the page to a local fetch or a hand save (OI-local-fetches). */
const WAITS_FOR_HAND_SAVE: ReadonlySet<string> = new Set(['local_only', 'blocked_host']);
/** Refusals that only put the page off to a later run. */
const DEFERRED: ReadonlySet<string> = new Set([
  'daily_cap',
  'retry_later',
  'host_cap',
  'election_night',
  'election_night_pace',
  'needs_browser',
  'terms_unread',
]);

/**
 * Every directory of the states in scope, read through the fetcher (`crawl` class, with the
 * state). A challenge, or a host left to a local fetch, is listed `challenged` for a hand save; a
 * refusal for the day's cap, the pace or the run's means is `deferred`; any other answer
 * `failed`. A page that lists no judge is `empty`: its layout has changed, and its court keeps
 * no roster this run.
 */
export async function readAocDirectories(
  ctx: RunContext,
  states: ReadonlySet<string> | 'all',
): Promise<{ readonly judges: readonly JudgeRecord[]; readonly pages: readonly AocPageResult[] }> {
  const judges: JudgeRecord[] = [];
  const pages: AocPageResult[] = [];
  for (const dir of directoriesFor(states)) {
    const result = await ctx.fetcher.fetch({ url: dir.url, class: 'crawl', state: dir.state });
    if (result.kind === 'challenge') {
      pages.push({ key: dir.key, url: dir.url, status: 'challenged', reason: null, judges: 0 });
      continue;
    }
    if (result.kind === 'disallowed') {
      const status: AocPageStatus = WAITS_FOR_HAND_SAVE.has(result.reason)
        ? 'challenged'
        : DEFERRED.has(result.reason)
          ? 'deferred'
          : 'failed';
      pages.push({ key: dir.key, url: dir.url, status, reason: result.reason, judges: 0 });
      continue;
    }
    if (result.kind !== 'ok') {
      pages.push({
        key: dir.key,
        url: dir.url,
        status: 'failed',
        reason: result.kind === 'error' ? result.reason : result.kind,
        judges: 0,
      });
      continue;
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    if (bytes === null) {
      pages.push({ key: dir.key, url: dir.url, status: 'failed', reason: 'not_cached', judges: 0 });
      continue;
    }
    const read = parseDirectoryPage(Buffer.from(bytes).toString('utf8'), dir);
    judges.push(...read.judges);
    pages.push({
      key: dir.key,
      url: dir.url,
      status: read.judges.length === 0 ? 'empty' : 'read',
      reason: null,
      judges: read.judges.length,
    });
  }
  return { judges, pages };
}

// --- the cross-check ---

function lastKey(judge: JudgeRecord): string | null {
  return judge.last === null ? null : nameKey(null, judge.last);
}

function firstInitial(judge: JudgeRecord): string | null {
  const first = judge.first === null ? null : nameKey(judge.first, null);
  return first === null || first === '' ? null : first.slice(0, 1);
}

/** The one judge of `pool` with the same last name and first initial as `judge`, or null. */
function sameJudge(judge: JudgeRecord, pool: readonly JudgeRecord[]): JudgeRecord | null {
  const last = lastKey(judge);
  const initial = firstInitial(judge);
  if (last === null || initial === null) {
    return null;
  }
  const found = pool.filter((other) => lastKey(other) === last && firstInitial(other) === initial);
  return found.length === 1 ? (found[0] ?? null) : null;
}

export type CombinedJudges = {
  readonly entries: readonly JudgeEntry[];
  /** CourtListener judges of a court whose directory was read and does not list them. */
  readonly notOnRoster: readonly JudgeRecord[];
  readonly counts: Readonly<Record<string, number>>;
};

/**
 * One entry per judge. A directory that was read speaks for the court's current bench: each of
 * its judges is an entry, with the CourtListener record of the same court, last name and first
 * initial as the second source when exactly one matches; a CourtListener judge of a court whose
 * directory was read but does not list them is left out and listed (`notOnRoster`). Judges of
 * courts no directory read covers are entries from CourtListener alone.
 */
export function combineJudges(
  courtListener: readonly JudgeRecord[],
  roster: readonly JudgeRecord[],
  pages: readonly AocPageResult[],
): CombinedJudges {
  const readKeys = new Set(pages.filter((page) => page.status === 'read').map((page) => page.key));
  const covered = new Map<string, string>();
  for (const dir of AOC_DIRECTORIES) {
    if (readKeys.has(dir.key)) {
      for (const court of dir.courtListenerCourts) {
        covered.set(court, dir.key);
      }
    }
  }
  const counts: Record<string, number> = {
    roster_only: 0,
    both_sources: 0,
    courtlistener_only: 0,
    not_on_roster: 0,
  };
  const entries: JudgeEntry[] = [];
  const confirmed = new Set<JudgeRecord>();
  for (const judge of roster) {
    if (!readKeys.has(judge.courtRef)) {
      continue;
    }
    const pool = courtListener.filter((other) => covered.get(other.courtRef) === judge.courtRef);
    const second = sameJudge(judge, pool);
    // The match must be mutual, so two roster judges never share one CourtListener record.
    const mutual =
      second !== null &&
      sameJudge(
        second,
        roster.filter((other) => other.courtRef === judge.courtRef),
      ) === judge
        ? second
        : null;
    if (mutual !== null) {
      confirmed.add(mutual);
      counts['both_sources'] = (counts['both_sources'] ?? 0) + 1;
    } else {
      counts['roster_only'] = (counts['roster_only'] ?? 0) + 1;
    }
    entries.push({ judge, second: mutual });
  }
  const notOnRoster: JudgeRecord[] = [];
  for (const judge of courtListener) {
    if (confirmed.has(judge)) {
      continue;
    }
    if (covered.has(judge.courtRef)) {
      notOnRoster.push(judge);
      counts['not_on_roster'] = (counts['not_on_roster'] ?? 0) + 1;
      continue;
    }
    counts['courtlistener_only'] = (counts['courtlistener_only'] ?? 0) + 1;
    entries.push({ judge, second: null });
  }
  return { entries, notOnRoster, counts };
}
