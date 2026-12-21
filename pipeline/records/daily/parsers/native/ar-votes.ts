// Arkansas's roll calls from the General Assembly's own site (`ar-votes`, DATA-records-daily,
// D-945). A bill's page (`/Bills/Detail?id=HB1001&ddBienniumSession=2025%2F2025R`) lists its
// status history, each action with its chamber and time and, for a recorded vote, a link to the
// vote's page (`/Bills/Votes?id=HB1001&rcs=29&chamber=House&ddBienniumSession=2025%2F2025R`). The
// vote's page names the chamber and the time in its heading and gives each tally (`Yeas: 99`,
// `Nays`, `Non Voting`, `Present`, `Excused`) followed by the members it lists under it. The
// action on the bill's page is the motion; a vote page read without its bill's page keeps the
// heading's words.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const AR_VOTES_PARSER_ID = 'ar-votes';
export const AR_VOTES_HOST = 'www.arkleg.state.ar.us';

/** A bill's page in a session (`2025/2025R`). */
export function billDetailUrl(bill: string, session: string): string {
  return `https://${AR_VOTES_HOST}/Bills/Detail?id=${encodeURIComponent(bill)}&ddBienniumSession=${encodeURIComponent(session)}`;
}

/** A vote's page. */
export function votePageUrl(
  bill: string,
  rcs: number,
  chamber: 'House' | 'Senate',
  session: string,
): string {
  return `https://${AR_VOTES_HOST}/Bills/Votes?id=${encodeURIComponent(bill)}&rcs=${String(rcs)}&chamber=${chamber}&ddBienniumSession=${encodeURIComponent(session)}`;
}

type VoteKey = { bill: string; rcs: string; chamber: string; session: string };

/** The bill, roll-call number, chamber and session a vote page's URL names, or null. */
export function voteKey(url: string): VoteKey | null {
  let parsed: URL;
  try {
    parsed = new URL(url, `https://${AR_VOTES_HOST}/`);
  } catch {
    return null;
  }
  if (parsed.pathname !== '/Bills/Votes') return null;
  const bill = parsed.searchParams.get('id') ?? '';
  const rcs = parsed.searchParams.get('rcs') ?? '';
  const chamber = parsed.searchParams.get('chamber') ?? '';
  const session = parsed.searchParams.get('ddBienniumSession') ?? '';
  if (
    !/^[A-Z]+\d+$/u.test(bill) ||
    !/^\d+$/u.test(rcs) ||
    !['House', 'Senate'].includes(chamber) ||
    !/^\d{4}\/\d{4}[A-Z0-9]+$/u.test(session)
  ) {
    return null;
  }
  return { bill, rcs, chamber, session };
}

const keyText = (key: VoteKey): string => `${key.session}|${key.bill}|${key.chamber}|${key.rcs}`;

export type ArHistoryVote = {
  readonly voteUrl: string;
  readonly chamber: string;
  /** The action as the history writes it. */
  readonly action: string;
};

/** The history rows of a bill's page that link a vote. */
export function parseBillHistory(body: string): ArHistoryVote[] {
  const $ = load(body);
  const out: ArHistoryVote[] = [];
  $('div[role="row"]').each((_, row) => {
    const cells = $(row).children('div[role="gridcell"]');
    const link = cells.find('a[href*="/Bills/Votes"]').attr('href');
    if (link === undefined || cells.length < 4) return;
    const key = voteKey(link);
    if (key === null) return;
    out.push({
      voteUrl: votePageUrl(
        key.bill,
        Number(key.rcs),
        key.chamber as 'House' | 'Senate',
        key.session,
      ),
      chamber: squash(cells.eq(0).text()),
      action: squash(cells.eq(2).text()),
    });
  });
  return out;
}

/** The page's tally labels to the option each is written as. */
const LABELS: Readonly<Record<string, string>> = {
  Yeas: 'yes',
  Nays: 'no',
  'Non Voting': 'not voting',
  Present: 'abstain',
  Excused: 'excused',
};

const BODY_KEYS: Readonly<Record<string, string>> = { House: 'ar-house', Senate: 'ar-senate' };

function resultOf(motion: string, yes: number, no: number): 'pass' | 'fail' {
  if (/\b(failed|fails|defeated|not adopted|not passed)\b/iu.test(motion)) return 'fail';
  if (/\b(passed|adopted|concurred|carried)\b/iu.test(motion)) return 'pass';
  return yes > no ? 'pass' : 'fail';
}

/**
 * Parses vote pages, with the bill pages that link them, to dump rows: each vote of a known
 * chamber and session dated on or after `ctx.from`, every stated tally beside the members listed
 * under it, and the linked member votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const actions = new Map<string, string>();
  for (const doc of documents) {
    if (!/\/Bills\/Detail\?/u.test(doc.url)) continue;
    for (const row of parseBillHistory(doc.body)) {
      const key = voteKey(row.voteUrl);
      if (key !== null) actions.set(keyText(key), row.action);
    }
  }
  const counts: Counts = {};
  const parsed: ParsedRollCall[] = [];
  for (const doc of documents) {
    if (/\/Bills\/Detail\?/u.test(doc.url)) continue;
    const key = voteKey(doc.url);
    if (key === null) throw new OwnSiteFormatError('not a vote page URL');
    const $ = load(doc.body);
    const heading = squash($('h1').first().text());
    const head = /^(House|Senate) Vote - (.+)$/u.exec(heading);
    const date = head === null ? null : namedMonthDate(head[2] ?? '');
    if (head === null || date === null || head[1] !== key.chamber) {
      throw new OwnSiteFormatError('a vote page without its chamber and day');
    }
    const stated: Record<string, number> = {};
    const listed: Record<string, number> = {};
    const votes: { option: string; name: string }[] = [];
    $('b').each((_, el) => {
      const tally = /^(Yeas|Nays|Non Voting|Present|Excused): (\d+)$/u.exec(squash($(el).text()));
      if (tally === null) return;
      const option = LABELS[tally[1] ?? ''] ?? 'other';
      stated[option] = Number(tally[2]);
      // The members of a tally are the grid that follows its row, before the next tally's row.
      const grid = $(el).closest('div.row').next('div[role="grid"]');
      grid.find('a[href*="/Legislators/Detail"]').each((__, link) => {
        listed[option] = (listed[option] ?? 0) + 1;
        votes.push({ option, name: squash($(link).text()) });
      });
    });
    if (stated['yes'] === undefined || stated['no'] === undefined) {
      throw new OwnSiteFormatError('a vote page without its yeas and nays');
    }
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    const bodyKey = BODY_KEYS[key.chamber] ?? '';
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const code = key.session.slice(key.session.indexOf('/') + 1);
    const year = code.slice(0, 4);
    const session = sessionFor(
      ctx.sessions,
      date,
      (s) => s.identifier.startsWith(year),
      code.endsWith('R') ? year : code,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }
    const action = actions.get(keyText(key));
    if (action === undefined) bump(counts, 'motion_from_heading');
    const motion = action ?? `${key.chamber} Vote`;
    const bill = /^([A-Z]+)(\d+)$/u.exec(key.bill);
    const options = Object.values(LABELS);
    parsed.push({
      key: `${AR_VOTES_PARSER_ID}|${keyText(key)}`,
      bodyKey,
      sessionId: session.id,
      motionText: motion,
      motionClassification: '{}',
      startDate: date,
      result: resultOf(motion, stated['yes'], stated['no']),
      billIdentifier: bill === null ? null : measureId(bill[1] ?? '', bill[2] ?? ''),
      counts: options
        .filter((option) => stated[option] !== undefined)
        .map((option) => [option, stated[option] ?? 0] as const),
      votes,
      tallies: options
        .filter((option) => stated[option] !== undefined || listed[option] !== undefined)
        .map((option) => ({ option, stated: stated[option] ?? 0, listed: listed[option] ?? 0 })),
      sourceUrl: votePageUrl(
        key.bill,
        Number(key.rcs),
        key.chamber as 'House' | 'Senate',
        key.session,
      ),
      dedupeKey: null,
    });
  }
  return assembleRows(parsed, { ...ctx, url: documents[0]?.url ?? '' }, counts);
}
