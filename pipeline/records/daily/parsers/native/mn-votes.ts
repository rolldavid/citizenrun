// Minnesota Legislature roll-call parser (`mn-votes`): reads both Minnesota House HTML roll-call
// detail pages (`https://www.house.mn.gov/Votes/Details?SessionKey=<k>&BillNumber=<n>`) and
// Minnesota Senate daily journal PDFs (`https://www.mnsenate.gov/journals/<session>/<file>.pdf`,
// handed over as `pdfItemLines` text) with stated vs listed tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, namedMonthDate, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const MN_VOTES_PARSER_ID = 'mn-votes';
export const MN_VOTES_HOST = 'www.house.mn.gov';
export const MN_SENATE_HOST = 'www.mnsenate.gov';

const MN_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'www.house.mn.gov',
  'house.mn.gov',
  'www.mnsenate.gov',
  'mnsenate.gov',
]);

export const MN_HOUSE_VOTES_URL = `https://${MN_VOTES_HOST}/Votes`;
export const MN_HOUSE_VOTE_SUMMARY_URL = `https://${MN_VOTES_HOST}/Votes/GetVoteSummary`;
export const MN_SENATE_JOURNALS_URL = `https://${MN_SENATE_HOST}/journals/journal_list.html`;

/** Official Minnesota House per-bill roll-call detail page URL. */
export function mnHouseDetailsUrl(sessionKey: number, billNumber: string): string {
  return `https://${MN_VOTES_HOST}/Votes/Details?SessionKey=${String(sessionKey)}&BillNumber=${encodeURIComponent(billNumber)}`;
}

export type MnHouseSessionLink = {
  readonly sessionKey: number;
  readonly label: string;
};

export type MnSenateJournalLink = {
  readonly url: string;
  readonly date: string;
  readonly sessionFolder: string;
};

const HOUSE_SUMMARY_HREF_RE = /\/Votes\/Summary\/(\d+)\b/iu;
const SENATE_JOURNAL_PATH_RE = /\/journals\/+([^/]+)\/(\d{4})(\d{2})(\d{2})(\d+)\.pdf$/iu;
const BILL_COMPACT_RE = /^([HS]F)0*(\d+)$/iu;
const BILL_PROSE_RE = /\b([HS])\.?\s*F\.?\s*(?:No\.?\s*)?0*(\d+)\b/iu;
const SENATE_ROLL_RE =
  /The\s+roll\s+was\s+called,\s+and\s+there\s+were\s+yeas\s+(\d+)\s+and\s+nays\s+(\d+)/iu;
const SENATE_PAGE_HEADER_RE = /^\d+(?:ST|ND|RD|TH)\s+DAY\]/iu;

function isOfficialMnUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && MN_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts `(sessionKey, label)` links from `https://www.house.mn.gov/Votes`. */
export function parseMnHouseSessions(html: string): MnHouseSessionLink[] {
  const $ = load(html);
  const seen = new Set<number>();
  const out: MnHouseSessionLink[] = [];
  $('body')
    .first()
    .find('a[href*="/Votes/Summary/"]')
    .each((_, el) => {
      const href = $(el).attr('href') ?? '';
      const m = HOUSE_SUMMARY_HREF_RE.exec(href);
      if (m?.[1] === undefined) return;
      const sessionKey = Number(m[1]);
      if (!Number.isSafeInteger(sessionKey) || seen.has(sessionKey)) return;
      seen.add(sessionKey);
      out.push({ sessionKey, label: squash($(el).text()) });
    });
  return out;
}

/** Extracts bill numbers from `POST /Votes/GetVoteSummary` JSON. */
export function parseMnHouseVoteSummary(jsonText: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new OwnSiteFormatError('mn-votes GetVoteSummary is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new OwnSiteFormatError('mn-votes GetVoteSummary is not an array');
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of parsed as readonly { readonly Number?: unknown }[]) {
    if (typeof item.Number !== 'string') continue;
    const clean = item.Number.trim().toUpperCase();
    if (clean !== '' && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

/** Extracts daily Senate journal PDF links dated on/after `from` from `journal_list.html`. */
export function parseMnSenateJournals(
  html: string,
  baseUrl: string,
  from?: string,
): MnSenateJournalLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: MnSenateJournalLink[] = [];
  $('body')
    .first()
    .find('a[href*=".pdf"]')
    .each((_, el) => {
      const href = $(el).attr('href') ?? '';
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialMnUrl(resolved.href)) return;
      const match = SENATE_JOURNAL_PATH_RE.exec(resolved.pathname);
      if (match === null) return;
      const date = isoDay(Number(match[2]), Number(match[3]), Number(match[4]));
      if (date === null) return;
      if (from !== undefined && date < from) return;
      // Collapse duplicate slashes in `/journals//2025-2026/...` into canonical URLs.
      resolved.pathname = resolved.pathname.replace(/\/{2,}/gu, '/');
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push({ url: resolved.href, date, sessionFolder: match[1] ?? '' });
    });
  return out;
}

function normalizeMnBill(raw: string): string | null {
  const compact = raw.replace(/\s+/gu, '').toUpperCase();
  const cm = BILL_COMPACT_RE.exec(compact);
  if (cm !== null) return measureId(cm[1] ?? '', cm[2] ?? '');
  const pm = BILL_PROSE_RE.exec(raw);
  return pm !== null ? measureId(`${pm[1] ?? ''}F`, pm[2] ?? '') : null;
}

function parseMnHouseDetailsDoc(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall[] {
  if (ctx.chambers['mn-house'] === undefined) {
    bump(counts, 'chamber_unknown');
    return [];
  }
  const $ = load(doc.body);
  const tables = $('body').first().find('table').toArray();
  const parsedUrl = new URL(doc.url);
  const sessionKey = parsedUrl.searchParams.get('SessionKey') ?? '';
  const billParam = parsedUrl.searchParams.get('BillNumber') ?? '';

  const out: ParsedRollCall[] = [];
  let voteSeq = 0;

  for (let i = 0; i < tables.length; i += 1) {
    const tbl = tables[i];
    if (tbl === undefined) continue;
    const headers = $(tbl)
      .find('thead th')
      .toArray()
      .map((th) => squash($(th).text()).toLowerCase());
    if (!headers.includes('yeas') || !headers.includes('nays') || !headers.includes('date')) {
      continue;
    }
    const cells = $(tbl)
      .find('tbody tr')
      .first()
      .children('td')
      .toArray()
      .map((td) => squash($(td).text()));
    if (cells.length < 7) continue;

    const billText = cells[0] || billParam;
    const descText = cells[1] ?? '';
    const amendText = cells[2] ?? '';
    const statedYes = Number(cells[3]);
    const statedNo = Number(cells[4]);
    const journalPage = cells[5] ?? '';
    const date = usDate(cells[6] ?? '');
    if (!Number.isInteger(statedYes) || !Number.isInteger(statedNo) || date === null) {
      bump(counts, 'rows_bad_date');
      continue;
    }
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }

    const year = Number(date.slice(0, 4));
    const bienniumStart = year % 2 === 1 ? year : year - 1;
    const preferred = `${String(bienniumStart)}-${String(bienniumStart + 1)}`;
    const session = sessionFor(
      ctx.sessions,
      date,
      (s) => s.identifier === preferred || s.identifier.startsWith(String(bienniumStart)),
      preferred,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const yeasTbl = tables[i + 1];
    const naysTbl = tables[i + 2];
    const readNames = (tableEl: (typeof tables)[number] | undefined): string[] => {
      if (tableEl === undefined) return [];
      const hasHeader = $(tableEl).find('thead th').length > 0;
      if (hasHeader) return [];
      return $(tableEl)
        .find('td')
        .toArray()
        .map((td) => squash($(td).text()))
        .filter((name) => name !== '');
    };
    const yesNames = readNames(yeasTbl);
    const noNames = readNames(naysTbl);
    if (yeasTbl !== undefined && $(yeasTbl).find('thead th').length === 0) i += 1;
    if (naysTbl !== undefined && $(naysTbl).find('thead th').length === 0) i += 1;

    voteSeq += 1;
    const votes = [
      ...yesNames.map((name) => ({ option: 'yes', name })),
      ...noNames.map((name) => ({ option: 'no', name })),
    ];
    const motionParts = [descText, amendText].filter((p) => p !== '');
    const motionText = motionParts.join(' - ') || 'House Floor Roll Call';

    out.push({
      key: `${MN_VOTES_PARSER_ID}|${sessionKey || session.identifier}|mn-house|${billText}|${journalPage || String(voteSeq)}|${String(voteSeq)}`,
      bodyKey: 'mn-house',
      sessionId: session.id,
      motionText,
      motionClassification: /\b(?:passage|pass|adopt|concur|repass)\b/iu.test(motionText)
        ? '{passage}'
        : '{}',
      startDate: date,
      result: statedYes > statedNo ? 'pass' : 'fail',
      billIdentifier: normalizeMnBill(billText),
      counts: [
        ['yes', statedYes],
        ['no', statedNo],
      ],
      votes,
      tallies: [
        { option: 'yes', stated: statedYes, listed: yesNames.length },
        { option: 'no', stated: statedNo, listed: noNames.length },
      ],
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return out;
}

function parseMnSenateJournalDoc(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall[] {
  if (ctx.chambers['mn-senate'] === undefined) {
    bump(counts, 'chamber_unknown');
    return [];
  }
  const pathMatch = SENATE_JOURNAL_PATH_RE.exec(new URL(doc.url).pathname);
  const urlDate =
    pathMatch !== null
      ? isoDay(Number(pathMatch[2]), Number(pathMatch[3]), Number(pathMatch[4]))
      : null;
  const sessionFolder = pathMatch?.[1] ?? '';

  const lines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f');

  const out: ParsedRollCall[] = [];
  let currentBill: string | null = null;
  let currentMotion = '';
  let currentDate = urlDate;
  let rollSeq = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (SENATE_PAGE_HEADER_RE.test(line)) {
      const headerDate = namedMonthDate(line);
      if (headerDate !== null) currentDate = headerDate;
      continue;
    }
    const billMatch = BILL_PROSE_RE.exec(line);
    if (billMatch !== null) {
      currentBill = measureId(`${billMatch[1] ?? ''}F`, billMatch[2] ?? '');
      currentMotion = squash(line);
    }

    const rollMatch = SENATE_ROLL_RE.exec(line);
    if (rollMatch === null) continue;
    rollSeq += 1;

    const statedYes = Number(rollMatch[1]);
    const statedNo = Number(rollMatch[2]);
    let section: 'yes' | 'no' | null = null;
    const yesNames: string[] = [];
    const noNames: string[] = [];
    let outcomeLine = '';

    let j = i + 1;
    for (; j < lines.length; j += 1) {
      const next = lines[j] ?? '';
      if (SENATE_PAGE_HEADER_RE.test(next)) {
        const headerDate = namedMonthDate(next);
        if (headerDate !== null) currentDate = headerDate;
        continue;
      }
      if (/^Those\s+who\s+voted\s+in\s+the\s+affirmative\s+were:/iu.test(next)) {
        section = 'yes';
        continue;
      }
      if (/^Those\s+who\s+voted\s+in\s+the\s+negative\s+were:/iu.test(next)) {
        section = 'no';
        continue;
      }
      if (
        /^(?:Pursuant\s+to\s+Rule|The\s+(?:bill|motion|amendment|resolution|conference|question)|So\s+the\s+bill)/iu.test(
          next,
        )
      ) {
        if (/\b(?:passed|prevailed|adopted|not\s+prevail|failed|defeated)\b/iu.test(next)) {
          outcomeLine = next;
          break;
        }
        section = null;
        continue;
      }
      if (SENATE_ROLL_RE.test(next)) {
        j -= 1;
        break;
      }
      if (section === null) continue;
      for (const token of next.split('\t')) {
        const name = squash(token);
        if (name === '') continue;
        if (section === 'yes') yesNames.push(name);
        else noNames.push(name);
      }
    }
    i = j;

    if (currentDate === null) {
      bump(counts, 'rows_bad_date');
      continue;
    }
    if (ctx.from !== undefined && currentDate < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }

    const session = sessionFor(
      ctx.sessions,
      currentDate,
      (s) =>
        s.identifier === sessionFolder || s.identifier.startsWith(currentDate?.slice(0, 4) ?? ''),
      sessionFolder || null,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const result: 'pass' | 'fail' =
      /\b(?:did\s+not\s+prevail|failed|defeated|not\s+passed)\b/iu.test(outcomeLine)
        ? 'fail'
        : /\b(?:passed|prevailed|adopted)\b/iu.test(outcomeLine)
          ? 'pass'
          : statedYes > statedNo
            ? 'pass'
            : 'fail';

    const fileSlug = new URL(doc.url).pathname.split('/').at(-1) ?? '';
    const motionText = currentMotion || 'Senate Floor Roll Call';
    out.push({
      key: `${MN_VOTES_PARSER_ID}|${session.identifier}|mn-senate|${fileSlug}|${String(rollSeq)}`,
      bodyKey: 'mn-senate',
      sessionId: session.id,
      motionText,
      motionClassification: /\b(?:passage|pass|adopt|concur|repass)\b/iu.test(
        `${motionText} ${outcomeLine}`,
      )
        ? '{passage}'
        : '{}',
      startDate: currentDate,
      result,
      billIdentifier: currentBill,
      counts: [
        ['yes', statedYes],
        ['no', statedNo],
      ],
      votes: [
        ...yesNames.map((name) => ({ option: 'yes', name })),
        ...noNames.map((name) => ({ option: 'no', name })),
      ],
      tallies: [
        { option: 'yes', stated: statedYes, listed: yesNames.length },
        { option: 'no', stated: statedNo, listed: noNames.length },
      ],
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return out;
}

/**
 * Parses Minnesota House HTML vote detail pages and Minnesota Senate journal PDFs (as
 * `pdfItemLines` text) into Open States dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialMnUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const host = new URL(doc.url).hostname.toLowerCase();
    const calls = host.includes('mnsenate.gov')
      ? parseMnSenateJournalDoc(doc, ctx, counts)
      : parseMnHouseDetailsDoc(doc, ctx, counts);
    for (const call of calls) parsedCalls.push(call);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? MN_HOUSE_VOTES_URL },
    counts,
  );
}
