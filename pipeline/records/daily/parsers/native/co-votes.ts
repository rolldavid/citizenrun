// Colorado General Assembly roll-call parser (`co-votes`): reads the bill search page
// (`https://leg.colorado.gov/bills/bill-search`), discovers per-bill floor vote HTML pages
// (`https://leg.colorado.gov/bill_votes/<id>`), and parses member-level votes with stated vs
// listed tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const CO_VOTES_PARSER_ID = 'co-votes';
export const CO_VOTES_HOST = 'leg.colorado.gov';

const CO_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'leg.colorado.gov',
  'www.leg.colorado.gov',
]);

export const CO_BILL_SEARCH_URL = `https://${CO_VOTES_HOST}/bills/bill-search`;

function isOfficialCoUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && CO_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts official bill page URLs (`/bills/HB26-1116`, `/bills/SB26-080`, etc.) from bill search HTML. */
export function parseCoBillLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialCoUrl(resolved.href)) return;
      if (!/^\/bills\/[a-z]{2,4}\d{2}[a-z]?-\d+$/iu.test(resolved.pathname)) return;
      resolved.search = '';
      resolved.hash = '';
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

/** Extracts official floor vote URLs (`/bill_votes/<id>`) from a Colorado bill page. */
export function parseCoFloorVoteLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialCoUrl(resolved.href)) return;
      if (!/^\/bill_votes\/\d+$/iu.test(resolved.pathname)) return;
      resolved.search = '';
      resolved.hash = '';
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

const CO_BILL_CODE_RE = /\b(HB|SB|HCR|SCR|HJR|SJR|HR|SR|HJM|SJM|HM|SM)\d{2}[A-Z]?-0*(\d+)\b/iu;
const CO_TALLY_CELL_RE = /^(\d+)\s+(.+)$/u;

function coOptionForLabel(label: string): string | null {
  const low = squash(label).toLowerCase();
  if (low === 'yes' || low === 'aye' || low === 'yea') return 'yes';
  if (low === 'no' || low === 'nay') return 'no';
  if (low === 'absent') return 'absent';
  if (low === 'excused') return 'excused';
  if (low === 'not voting' || low === 'nv' || low === 'abstain') return 'not voting';
  if (low === '17c' || low === '17d' || low === 'present') return 'other';
  return null;
}

function parseCoVotePage(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const $ = load(doc.body);
  const root = $('main').length > 0 ? $('main').first() : $('body').first();

  const headings = root
    .find('h1, h2, h3, h4')
    .toArray()
    .map((h) => squash($(h).text()));
  const pageText = squash(root.text());

  const isHouse =
    headings.some((h) => /\bHouse\b/iu.test(h)) ||
    /\bVotes\s+by\s+House\s+member\b/iu.test(pageText);
  const isSenate =
    headings.some((h) => /\bSenate\b/iu.test(h)) ||
    /\bVotes\s+by\s+Senate\s+member\b/iu.test(pageText);
  if (!isHouse && !isSenate) {
    throw new OwnSiteFormatError('co-votes page missing House/Senate chamber heading');
  }
  const bodyKey = isHouse && !isSenate ? 'co-house' : 'co-senate';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  // Extract bill identifier from page headings, breadcrumb/bill links, or URL query/hash.
  let billIdentifier: string | null = null;
  const billCandidates = [
    ...headings,
    ...root
      .find('a[href*="/bills/"]')
      .toArray()
      .map((a) => `${$(a).text()} ${$(a).attr('href') ?? ''}`),
    doc.url,
    pageText.slice(0, 600),
  ];
  for (const cand of billCandidates) {
    const bm = CO_BILL_CODE_RE.exec(cand);
    if (bm !== null) {
      billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
      if (billIdentifier !== null) break;
    }
  }

  let date: string | null = null;
  let calendar = '';
  let motion = '';
  const stated: Record<string, number> = {};
  const listed: Record<string, number> = {};
  const votes: { readonly option: string; readonly name: string }[] = [];

  for (const tbl of root.find('table').toArray()) {
    const rows = $(tbl)
      .find('tr')
      .toArray()
      .map((tr) =>
        $(tr)
          .find('th, td')
          .toArray()
          .map((cell) => squash($(cell).text())),
      )
      .filter((r) => r.length > 0);
    if (rows.length === 0) continue;

    const firstRow = rows[0] ?? [];
    const headerKey = firstRow.join('|').toLowerCase();

    // Summary metadata table: Calendar | Motion | Voted on
    if (headerKey.includes('voted on') || headerKey.includes('calendar')) {
      const dataRow = rows[1] ?? [];
      const calIdx = firstRow.findIndex((c) => c.toLowerCase().includes('calendar'));
      const motIdx = firstRow.findIndex((c) => c.toLowerCase().includes('motion'));
      const dateIdx = firstRow.findIndex((c) => c.toLowerCase().includes('voted on'));
      if (calIdx >= 0) calendar = dataRow[calIdx] ?? '';
      if (motIdx >= 0) motion = dataRow[motIdx] ?? '';
      if (dateIdx >= 0) {
        const rawDate = (dataRow[dateIdx] ?? '').split(/\s+/u)[0] ?? '';
        date = usDate(rawDate);
      }
      continue;
    }

    // Vote Count table: 1-column cells like "33 Yes", "2 No", "0 Absent", "0 Excused"
    if (rows.every((r) => r.length === 1 && CO_TALLY_CELL_RE.test(r[0] ?? ''))) {
      for (const r of rows) {
        const m = CO_TALLY_CELL_RE.exec(r[0] ?? '');
        if (m === null) continue;
        const opt = coOptionForLabel(m[2] ?? '');
        if (opt !== null) {
          stated[opt] = (stated[opt] ?? 0) + Number(m[1]);
        }
      }
      continue;
    }

    // Member vote table: 2 columns [MemberName, Vote]
    if (rows.every((r) => r.length === 2)) {
      for (const r of rows) {
        const name = r[0] ?? '';
        const val = r[1] ?? '';
        if (name === '' || /^(?:member|legislator|representative|senator|name)$/iu.test(name)) {
          continue;
        }
        const opt = coOptionForLabel(val);
        if (opt === null) continue;
        votes.push({ option: opt, name });
        listed[opt] = (listed[opt] ?? 0) + 1;
      }
    }
  }

  if (date === null || stated['yes'] === undefined || stated['no'] === undefined) {
    throw new OwnSiteFormatError('co-votes page missing date or Yes/No tally');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const year = date.slice(0, 4);
  const preferredSession = `${year}A`;
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => s.identifier.startsWith(year),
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
  for (const opt of ['absent', 'excused', 'not voting', 'other'] as const) {
    const sVal = stated[opt] ?? 0;
    const lVal = listed[opt] ?? 0;
    if (sVal > 0 || lVal > 0) {
      countPairs.push([opt, sVal]);
      tallies.push({ option: opt, stated: sVal, listed: lVal });
    }
  }

  const voteId = /\/bill_votes\/(\d+)/iu.exec(doc.url)?.[1] ?? `${date}-${String(statedYes)}`;
  const motionParts = [calendar, motion].filter((p) => p !== '');
  return {
    key: `${CO_VOTES_PARSER_ID}|${session.identifier}|${bodyKey}|${voteId}`,
    bodyKey,
    sessionId: session.id,
    motionText: motionParts.join(' - ') || 'Floor Vote',
    motionClassification: '{passage}',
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
 * Parses Colorado General Assembly floor vote HTML pages into Open States dump-shaped rows with
 * stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialCoUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsed = parseCoVotePage(doc, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? CO_BILL_SEARCH_URL },
    counts,
  );
}
