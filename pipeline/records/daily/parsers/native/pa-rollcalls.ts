// Pennsylvania's roll calls from the General Assembly's site (`pa-rollcalls`, DATA-records-daily,
// D-945). Each chamber publishes an RSS feed of its latest floor roll calls (`/house/rss/session/
// votes`, `/senate/rss/session/votes`), one item per roll call with its title, its tally and the
// link to its summary page; the summary page names the vote date, the bill and the action, gives
// each member's vote as a badge (Yea, Nay, Leave, No Vote) and states the totals in a script line
// (`const rcVoteTotals = {"total":203.0,"E":1.0,"X":0,"Y":200.0,"N":2.0};`, E on leave, X not
// voting). The Senate's page shows its members on leave under No Vote, so there the two are one.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { parseXml } from '../../../../lib/xml.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const PA_ROLLCALLS_PARSER_ID = 'pa-rollcalls';
export const PA_ROLLCALLS_HOST = 'www.palegis.us';

export type PaChamber = 'house' | 'senate';

const BODY_KEYS: Readonly<Record<PaChamber, string>> = { house: 'pa-house', senate: 'pa-senate' };

/** A chamber's feed of its latest roll calls. */
export function votesFeedUrl(chamber: PaChamber): string {
  return `https://${PA_ROLLCALLS_HOST}/${chamber}/rss/session/votes`;
}

/** A roll call's summary page: session year, session index (0 regular, n the n-th special). */
export function summaryUrl(chamber: PaChamber, year: number, index: number, rcNum: number): string {
  return `https://${PA_ROLLCALLS_HOST}/${chamber}/roll-calls/summary?sessYr=${String(year)}&sessInd=${String(index)}&rcNum=${String(rcNum)}`;
}

/** The chamber, session year, session index and roll-call number of a summary URL, or null. */
export function summaryKey(
  url: string,
): { chamber: PaChamber; year: number; index: number; rcNum: number } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const match = /^\/(house|senate)\/roll-calls\/summary$/u.exec(parsed.pathname);
  const year = Number(parsed.searchParams.get('sessYr'));
  const index = Number(parsed.searchParams.get('sessInd'));
  const rcNum = Number(parsed.searchParams.get('rcNum'));
  if (
    match === null ||
    !Number.isInteger(year) ||
    year < 1900 ||
    !Number.isInteger(index) ||
    index < 0 ||
    !Number.isInteger(rcNum) ||
    rcNum <= 0
  ) {
    return null;
  }
  return { chamber: match[1] as PaChamber, year, index, rcNum };
}

export type PaListedRollCall = {
  readonly url: string;
  /** The item's title after its date (`HR 654 PN 4051`). */
  readonly title: string;
  readonly yeas: number;
  readonly nays: number;
};

type Node = Record<string, unknown>;

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A feed's items: each roll call's summary URL, title and the yeas and nays it states. */
export function parseVotesFeed(body: string): PaListedRollCall[] {
  let doc: unknown;
  try {
    doc = parseXml(body);
  } catch {
    throw new OwnSiteFormatError('not RSS XML');
  }
  const channel = isNode(doc) && isNode(doc['rss']) ? doc['rss']['channel'] : undefined;
  if (!isNode(channel)) throw new OwnSiteFormatError('no RSS channel');
  const items = channel['item'];
  const out: PaListedRollCall[] = [];
  for (const item of Array.isArray(items) ? items : items === undefined ? [] : [items]) {
    if (!isNode(item)) continue;
    const url = squash(textOf(item['link']));
    const tally = /(\d+) YEAS \*\*\* (\d+) NAYS/u.exec(textOf(item['description']));
    if (summaryKey(url) === null || tally === null) {
      throw new OwnSiteFormatError('a feed item without its summary link or tally');
    }
    out.push({
      url,
      title: squash(textOf(item['title']).replace(/^[^-]*\d{4}\s+-\s+/u, '')),
      yeas: Number(tally[1]),
      nays: Number(tally[2]),
    });
  }
  return out;
}

const TOTALS = /const rcVoteTotals = (\{[^}]*\});/u;

/** The page's stated totals: Y, N, E (on leave) and X (not voting). */
function totalsOf(body: string): { Y: number; N: number; E: number; X: number } {
  const match = TOTALS.exec(body);
  let parsed: unknown;
  try {
    parsed = JSON.parse(match?.[1] ?? '');
  } catch {
    throw new OwnSiteFormatError('a summary page without its vote totals');
  }
  const totals = isNode(parsed) ? parsed : {};
  const n = (key: string): number => {
    const value = totals[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new OwnSiteFormatError('a summary page without its vote totals');
    }
    return value;
  };
  return { Y: n('Y'), N: n('N'), E: n('E'), X: n('X') };
}

const BADGES: Readonly<Record<string, string>> = {
  Yea: 'yes',
  Nay: 'no',
  Leave: 'excused',
  'No Vote': 'not voting',
};

/** `/legislation/bills/2025/hr654` as `HR 654`. */
function billOf(href: string): string | null {
  const match = /\/legislation\/bills\/\d{4}\/([a-z]+)(\d+)$/u.exec(href);
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

/**
 * Parses summary pages (and, for a page that names no action, the feed that lists it) to dump
 * rows: each roll call of a known chamber and session dated on or after `ctx.from`, its stated
 * totals beside the members' badges, and the linked member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const titles = new Map<string, string>();
  for (const doc of documents) {
    if (!/\/rss\/session\/votes$/u.test(doc.url)) continue;
    for (const item of parseVotesFeed(doc.body)) {
      const key = summaryKey(item.url);
      if (key !== null) titles.set(`${key.chamber}|${String(key.rcNum)}`, item.title);
    }
  }
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const doc of documents) {
    if (/\/rss\/session\/votes$/u.test(doc.url)) continue;
    const key = summaryKey(doc.url);
    if (key === null) throw new OwnSiteFormatError('not a roll-call summary URL');
    const $ = load(doc.body);
    const main = $('.col-main').first();
    const field = (label: string) =>
      main
        .find('div.h6')
        .filter((_, el) => squash($(el).text()) === label)
        .first()
        .parent();
    const dateHref = field('Vote Date').find('a').attr('href') ?? '';
    const date = /[?&]date=(\d{4}-\d{2}-\d{2})/u.exec(dateHref)?.[1] ?? null;
    if (date === null) throw new OwnSiteFormatError('a summary page without its vote date');
    const totals = totalsOf(doc.body);
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    const bodyKey = BODY_KEYS[key.chamber];
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const years = `${String(key.year)}-${String(key.year + 1)}`;
    const session = sessionFor(
      ctx.sessions,
      date,
      (s) => s.identifier.startsWith(years),
      key.index === 0 ? years : null,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }
    const billField = field('Bill');
    const bill = billOf(billField.find('a').attr('href') ?? '');
    const action = squash(field('Action').children('div').not('.h6').text());
    const motion =
      action !== ''
        ? action
        : (titles.get(`${key.chamber}|${String(key.rcNum)}`) ??
          squash(billField.text()).replace(/^Bill\s+/u, ''));
    const listed: Record<string, number> = {};
    const votes: { option: string; name: string }[] = [];
    main.find('.rc-member').each((_, el) => {
      const badge = $(el).find('span.badge[title]').attr('title') ?? '';
      const name = squash($(el).find('strong a').first().text()).replace(/^(Rep|Sen)\.\s+/u, '');
      listed[badge] = (listed[badge] ?? 0) + 1;
      votes.push({ option: BADGES[badge] ?? 'other', name });
    });
    const house = key.chamber === 'house';
    parsed.push({
      key: `${PA_ROLLCALLS_PARSER_ID}|${key.chamber}|${String(key.year)}|${String(key.index)}|${String(key.rcNum)}`,
      bodyKey,
      sessionId: session.id,
      motionText: motion,
      motionClassification: '{}',
      startDate: date,
      result: totals.Y > totals.N ? 'pass' : 'fail',
      billIdentifier: bill,
      counts: house
        ? [
            ['yes', totals.Y],
            ['no', totals.N],
            ['excused', totals.E],
            ['not voting', totals.X],
          ]
        : [
            ['yes', totals.Y],
            ['no', totals.N],
            ['not voting', totals.E + totals.X],
          ],
      votes,
      tallies: [
        { option: 'yes', stated: totals.Y, listed: listed['Yea'] ?? 0 },
        { option: 'no', stated: totals.N, listed: listed['Nay'] ?? 0 },
        ...(house
          ? [
              { option: 'excused', stated: totals.E, listed: listed['Leave'] ?? 0 },
              { option: 'not voting', stated: totals.X, listed: listed['No Vote'] ?? 0 },
            ]
          : [
              {
                option: 'not voting',
                stated: totals.E + totals.X,
                listed: (listed['No Vote'] ?? 0) + (listed['Leave'] ?? 0),
              },
            ]),
        ...Object.entries(listed)
          .filter(([badge]) => BADGES[badge] === undefined)
          .map(([, n]) => ({ option: 'unknown', stated: 0, listed: n })),
      ],
      sourceUrl: doc.url,
      dedupeKey: null,
    });
  }
  return assembleRows(parsed, { ...ctx, url: documents[0]?.url ?? '' }, counts);
}
