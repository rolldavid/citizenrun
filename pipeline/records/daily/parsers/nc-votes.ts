// North Carolina's roll calls from the General Assembly's own vote pages (`nc-votes`,
// DATA-records-daily, D-945): a chamber's roll-call vote history lists each roll call of a session
// with its number and time, and each roll call's transcript page lists every member's vote by
// party. The rows mirror what the monthly dump holds for the same roll calls: the vote's
// motion as the page writes it, its time in Eastern time, the options yes, no, not voting, absent
// and excused, and the transcript's URL as both the source and the dump's dedupe key.
import { load } from 'cheerio';
import { bump } from '../../openstates-build.ts';
import type { Counts } from '../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from './common.ts';
import type { OwnSiteContext, OwnSiteResult, ParsedRollCall } from './common.ts';

export const NC_VOTES_PARSER_ID = 'nc-votes';
export const NC_VOTES_HOST = 'www.ncleg.gov';

export type NcChamber = 'H' | 'S';

const BODY_KEYS: Readonly<Record<NcChamber, string>> = { H: 'nc-house', S: 'nc-senate' };

/** A chamber's roll-call vote history for a session (`2025`, `2025E1`). */
export function voteHistoryUrl(session: string, chamber: NcChamber): string {
  return `https://${NC_VOTES_HOST}/Legislation/Votes/RollCallVoteHistory/${session}/${chamber}`;
}

/** A roll call's transcript page, the URL the dump records as its source and dedupe key. */
export function transcriptUrl(session: string, chamber: NcChamber, rollCall: number): string {
  return `https://${NC_VOTES_HOST}/Legislation/Votes/RollCallVoteTranscript/${session}/${chamber}/${String(rollCall)}`;
}

const TRANSCRIPT_PATH =
  /\/Legislation\/Votes\/RollCallVoteTranscript\/([0-9A-Za-z]+)\/([HS])\/(\d+)$/u;
const HISTORY_PATH = /\/Legislation\/Votes\/RollCallVoteHistory\/([0-9A-Za-z]+)\/([HS])$/u;

function pathOf(url: string): string {
  try {
    return new URL(url).pathname.replace(/\/+$/u, '');
  } catch {
    return '';
  }
}

const TIME = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*([ap])\.?\s*m\.?$/iu;

const EASTERN = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

const two = (n: number): string => String(n).padStart(2, '0');

/**
 * A time as the pages write it (`7/29/2026 11:25 a.m.`, `10/7/2026 1:19 PM`), in Eastern time,
 * as `YYYY-MM-DDTHH:MM:00-04:00` (or `-05:00` outside daylight time), or null.
 */
export function easternTime(value: string): string | null {
  const match = TIME.exec(value.trim().replace(/\s+/gu, ' '));
  if (match === null) return null;
  const [, mo, d, y, h12, mi, half] = match;
  let hour = Number(h12) % 12;
  if ((half ?? '').toLowerCase() === 'p') hour += 12;
  const local = `${y ?? ''}-${two(Number(mo))}-${two(Number(d))}T${two(hour)}:${mi ?? ''}`;
  for (const offset of [4, 5]) {
    const instant = new Date(`${local}:00-0${String(offset)}:00`);
    if (Number.isNaN(instant.getTime())) return null;
    const parts = Object.fromEntries(
      EASTERN.formatToParts(instant).map((part) => [part.type, part.value]),
    );
    const wall = `${parts['year'] ?? ''}-${parts['month'] ?? ''}-${parts['day'] ?? ''}T${parts['hour'] ?? ''}:${parts['minute'] ?? ''}`;
    if (wall === local) return `${local}:00-0${String(offset)}:00`;
  }
  return null;
}

const clean = (value: string): string => value.replace(/\s+/gu, ' ').trim();

function int(value: string, what: string): number {
  const text = clean(value);
  if (!/^\d+$/u.test(text)) throw new OwnSiteFormatError(`${what} is not a count`);
  return Number(text);
}

export type NcListedRollCall = {
  readonly session: string;
  readonly chamber: NcChamber;
  readonly rollCall: number;
  readonly transcriptUrl: string;
  /** The measure the roll call was on (`HB 3`), or null (a quorum call). */
  readonly billIdentifier: string | null;
  /** The local day of the vote, `YYYY-MM-DD`. */
  readonly voteDate: string;
};

/**
 * A chamber's roll-call vote history page (`voteHistoryUrl`): every roll call it lists, in the
 * page's order. `url` is the page's URL, which names the session and the chamber.
 */
export function parseVoteHistory(body: string, url: string): NcListedRollCall[] {
  const where = HISTORY_PATH.exec(pathOf(url));
  if (where === null) throw new OwnSiteFormatError('not a roll-call vote history URL');
  const session = where[1] ?? '';
  const chamber = (where[2] ?? 'H') as NcChamber;
  const $ = load(body);
  const table = $('table#vote-report');
  if (table.length === 0) throw new OwnSiteFormatError('no vote-report table');
  const out: NcListedRollCall[] = [];
  table.find('tbody > tr').each((_, tr) => {
    const cells = $(tr).children('td');
    if (cells.length < 13) {
      throw new OwnSiteFormatError('a vote-report row without its 13 cells');
    }
    const rollCall = int(cells.eq(0).text(), 'RCS');
    const bill = clean(cells.eq(3).find('a').first().text());
    const time = easternTime(cells.eq(5).text());
    if (time === null) throw new OwnSiteFormatError('a vote-report row without its time');
    out.push({
      session,
      chamber,
      rollCall,
      transcriptUrl: transcriptUrl(session, chamber, rollCall),
      billIdentifier: bill === '' ? null : bill,
      voteDate: time.slice(0, 10),
    });
  });
  return out;
}

/** The listed roll calls dated on or after `from`, by roll-call number. */
export function rollCallsFrom(
  listed: readonly NcListedRollCall[],
  from: string,
): NcListedRollCall[] {
  return listed.filter((rc) => rc.voteDate >= from).sort((a, b) => a.rollCall - b.rollCall);
}

/** A section of the transcript's member lists, and the dump's option for it. */
const SECTIONS: Readonly<Record<string, string>> = {
  Ayes: 'yes',
  Noes: 'no',
  'Not Voting': 'not voting',
  'Excused Absence': 'absent',
  'Excused Vote': 'excused',
};
/** The stated totals, in the dump's order of the vote counts. */
const TOTALS: readonly (readonly [string, string])[] = [
  ['Ayes:', 'yes'],
  ['Noes:', 'no'],
  ['Not Voting:', 'not voting'],
  ['Excused Absence:', 'absent'],
  ['Excused Vote:', 'excused'],
];
const SECTION = /^(Ayes|Noes|Not Voting|Excused Absence|Excused Vote) \(([^)]*)\)$/u;

/** A member's name as the list writes it, without a title in parentheses (`D. Hall (Speaker)`). */
function memberName(raw: string): string {
  return clean(raw.replace(/\([^)]*\)/gu, ''));
}

/**
 * Parses a roll call's transcript page (`ctx.url` is its `transcriptUrl`) to dump rows: the roll
 * call, its five counts and the linked member votes. A roll call dated before `ctx.from`, of a
 * chamber or session the context does not know, is left out and counted.
 */
export function parseRollCalls(body: string, ctx: OwnSiteContext): OwnSiteResult {
  const counts: Counts = {};
  const where = TRANSCRIPT_PATH.exec(pathOf(ctx.url));
  if (where === null) throw new OwnSiteFormatError('not a roll-call transcript URL');
  const sessionCode = where[1] ?? '';
  const chamber = (where[2] ?? 'H') as NcChamber;
  const rollCall = Number(where[3]);
  const $ = load(body);

  const fields = new Map<string, string>();
  const votes: { option: string; name: string }[] = [];
  const listed = new Map<string, number>();
  $('span.fw-bold').each((_, span) => {
    const label = clean($(span).text());
    const section = SECTION.exec(label);
    if (section !== null) {
      const option = SECTIONS[section[1] ?? ''] ?? '';
      const names = $(span).parent().next().text();
      for (const raw of names.split(';')) {
        const name = memberName(raw);
        if (name === '' || name === 'None') continue;
        votes.push({ option, name });
        listed.set(option, (listed.get(option) ?? 0) + 1);
      }
      return;
    }
    if (!fields.has(label)) {
      const whole = clean($(span).parent().text());
      fields.set(label, clean(whole.slice(whole.indexOf(label) + label.length)));
    }
  });

  const number = fields.get('Roll Call') ?? '';
  if (number !== `#${String(rollCall)}`) {
    throw new OwnSiteFormatError('the page is not the roll call its URL names');
  }
  const startDate = easternTime(fields.get('Time:') ?? '');
  const motion = fields.get('Vote:') ?? '';
  const outcome = fields.get('Outcome:') ?? '';
  if (startDate === null || motion === '' || outcome === '') {
    throw new OwnSiteFormatError('a transcript without its time, vote or outcome');
  }
  const stated = TOTALS.map(([label, option]) => {
    const value = fields.get(label);
    if (value === undefined) throw new OwnSiteFormatError(`no ${label} total`);
    return [option, int(value, label)] as const;
  });

  const done = (): OwnSiteResult => assembleRows([], ctx, counts);
  if (ctx.from !== undefined && startDate.slice(0, 10) < ctx.from) {
    bump(counts, 'before_from');
    return done();
  }
  const bodyKey = BODY_KEYS[chamber];
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return done();
  }
  const session = ctx.sessions.find((s) => s.identifier === sessionCode);
  if (session === undefined) {
    bump(counts, 'session_unknown');
    return done();
  }
  const bill = clean($('.section-sub-title a[href*="/BillLookup/"]').first().text());
  const sourceUrl = transcriptUrl(sessionCode, chamber, rollCall);
  const parsed: ParsedRollCall = {
    key: sourceUrl,
    bodyKey,
    sessionId: session.id,
    motionText: motion,
    motionClassification: '{passage}',
    startDate,
    result: outcome.toUpperCase().includes('PASS') ? 'pass' : 'fail',
    billIdentifier: bill === '' ? null : bill,
    counts: stated,
    votes,
    tallies: stated.map(([option, value]) => ({
      option,
      stated: value,
      listed: listed.get(option) ?? 0,
    })),
    sourceUrl,
    dedupeKey: sourceUrl,
  };
  return assembleRows([parsed], ctx, counts);
}
