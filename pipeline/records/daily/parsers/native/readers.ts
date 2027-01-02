// Daily fetchers for the registered native roll-call parsers (`pipeline/records/daily/parsers/native/`).
// Each reader fetches documents strictly through `ctx.fetcher`, honors the per-run request budget
// and refusal policy, converts PDFs via `pdfItemLines` or zips via `yauzl`, and hands the
// documents to its `NATIVE_PARSERS[id].parseRollCalls` function.
import { load } from 'cheerio';
import yauzl from 'yauzl';
import { nyOpenLegKey } from '../../../../env.ts';
import { appendAll } from '../../../../lib/arrays.ts';
import { nyBillsRequest } from '../../../../lib/fetch/ny-openleg.ts';
import type { FetchRequest } from '../../../../lib/fetch/types.ts';
import type { RunContext } from '../../../../lib/runner.ts';
import type { DailyRecordsFile } from '../../../daily-file.ts';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError } from '../common.ts';
import type { OwnSiteReport, OwnSiteResult, OwnSiteRows } from '../common.ts';
import { AR_VOTES_HOST, billDetailUrl, parseBillHistory } from './ar-votes.ts';
import { pubinfoUrl, tableUrl } from './ca-pubinfo.ts';
import type { CaTable } from './ca-pubinfo.ts';
import type { NativeContext, NativeDocument } from './common.ts';
import { DC_COUNCIL_SEARCH_URL, dcVoteSearchPayload } from './dc-council.ts';
import { FL_VOTES_HOST, billPageUrl as flBillPageUrl, parseFloorVoteLinks } from './fl-votes.ts';
import { NATIVE_PARSERS } from './index.ts';
import type { NativeParserId } from './index.ts';
import { MO_JOURNAL_HOST, houseJournalUrl as moHouseJournalUrl } from './mo-journal.ts';
import { ndAssemblyRollCallsUrl } from './nd-rollcalls.ts';
import { nhBulkFileUrl } from './nh-rollcalls.ts';
import { billApiUrl, parseVoteUpdates, voteUpdatesUrl } from './ny-openleg.ts';
import { parseVotesFeed, votesFeedUrl } from './pa-rollcalls.ts';
import type { PaChamber } from './pa-rollcalls.ts';
import { pdfItemLines } from './pdf-lines.ts';
import { TX_JOURNAL_HOST, houseJournalUrl as txHouseJournalUrl } from './tx-journal.ts';
import { vaFileUrl } from './va-lis.ts';
import type { VaFile } from './va-lis.ts';

export type NativeReadSession = DailyRecordsFile['openstates']['sessions'][number];

export type NativeReaderInput = {
  readonly ctx: RunContext;
  readonly base: NativeContext;
  readonly daily: DailyRecordsFile;
  readonly from: string;
  readonly today: string;
  readonly budget: number;
  /** Optional known bill identifiers in the current context (for bill-page readers). */
  readonly billIdentifiers?: readonly string[];
};

export type NativeReadOutcome = {
  readonly rows: OwnSiteRows;
  readonly counts: Counts;
  readonly heldBackIds: ReadonlySet<string>;
  readonly reports: readonly OwnSiteReport[];
  readonly refused: boolean;
  readonly complete: boolean;
};

type FetchBytesResult =
  | { readonly kind: 'ok'; readonly bytes: Uint8Array; readonly finalUrl: string }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'failed' };

class NativeFetchSession {
  readonly rows: OwnSiteRows = {
    opencivicdata_voteevent: [],
    opencivicdata_votecount: [],
    opencivicdata_personvote: [],
    opencivicdata_votesource: [],
  };
  readonly counts: Counts = {};
  readonly heldBackIds = new Set<string>();
  readonly reports: OwnSiteReport[] = [];
  refused = false;
  complete = true;
  readonly #ctx: RunContext;
  readonly #state: string;
  #left: number;

  constructor(ctx: RunContext, state: string, budget: number) {
    this.#ctx = ctx;
    this.#state = state;
    this.#left = budget;
  }

  isStopped(): boolean {
    return this.refused || this.#left <= 0;
  }

  get remaining(): number {
    return this.#left;
  }

  async fetchBytes(
    req: Omit<FetchRequest, 'class' | 'state'> & { readonly class?: FetchRequest['class'] },
    opts: { readonly tolerateNotFound?: boolean } = {},
  ): Promise<FetchBytesResult> {
    if (this.isStopped()) {
      this.complete = false;
      bump(this.counts, 'own_site_not_read');
      return { kind: 'failed' };
    }
    this.#left -= 1;
    bump(this.counts, 'own_site_requests');
    const result = await this.#ctx.fetcher.fetch({
      ...req,
      class: req.class ?? 'adapter',
      state: this.#state,
    });
    if (
      result.kind === 'challenge' ||
      (result.kind === 'disallowed' && result.reason === 'blocked_host') ||
      (result.kind === 'error' && result.status === 403)
    ) {
      this.refused = true;
      this.complete = false;
      bump(this.counts, 'own_site_refused');
      return { kind: 'failed' };
    }
    if (result.kind === 'error' && result.status === 404 && opts.tolerateNotFound === true) {
      return { kind: 'not_found' };
    }
    if (result.kind !== 'ok') {
      this.complete = false;
      bump(this.counts, 'own_site_failed');
      return { kind: 'failed' };
    }
    const bytes = await this.#ctx.bucket.getBytes(result.cacheKey);
    if (bytes === null) {
      this.complete = false;
      bump(this.counts, 'own_site_failed');
      return { kind: 'failed' };
    }
    return { kind: 'ok', bytes, finalUrl: result.finalUrl };
  }

  async getText(
    url: string,
    opts: { readonly tolerateNotFound?: boolean; readonly class?: FetchRequest['class'] } = {},
  ): Promise<string | null> {
    const res = await this.fetchBytes(
      { url, ...(opts.class === undefined ? {} : { class: opts.class }) },
      opts,
    );
    return res.kind === 'ok' ? Buffer.from(res.bytes).toString('utf8') : null;
  }

  addResult(result: OwnSiteResult): void {
    appendAll(this.rows.opencivicdata_voteevent, result.rows.opencivicdata_voteevent);
    appendAll(this.rows.opencivicdata_votecount, result.rows.opencivicdata_votecount);
    appendAll(this.rows.opencivicdata_personvote, result.rows.opencivicdata_personvote);
    appendAll(this.rows.opencivicdata_votesource, result.rows.opencivicdata_votesource);
    for (const [name, value] of Object.entries(result.counts)) bump(this.counts, name, value);
    bump(this.counts, 'own_site_reports', result.reports.length);
    for (const report of result.reports) {
      this.reports.push(report);
      this.heldBackIds.add(report.voteEventId);
    }
  }

  parseWith(id: NativeParserId, documents: readonly NativeDocument[], base: NativeContext): void {
    if (documents.length === 0) return;
    try {
      this.addResult(NATIVE_PARSERS[id].parseRollCalls(documents, base));
    } catch (error) {
      if (!(error instanceof OwnSiteFormatError)) throw error;
      this.complete = false;
      bump(this.counts, 'own_site_format');
    }
  }
}

type NativeReader = (session: NativeFetchSession, input: NativeReaderInput) => Promise<void>;

/** Active sessions overlapping `[from, today]`, newest start date first. */
function activeSessions(daily: DailyRecordsFile, from: string, today: string): NativeReadSession[] {
  return [...daily.openstates.sessions]
    .filter((s) => s.start <= today && (s.end === null || s.end >= from))
    .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0));
}

/** Extracts requested `.dat` text entries from an in-memory zip archive. */
async function extractZipTextEntries(
  zipBytes: Uint8Array,
  wantedBaseNames: readonly string[],
): Promise<Map<string, string>> {
  const wanted = new Set(wantedBaseNames.map((n) => n.toUpperCase()));
  const out = new Map<string, string>();
  const zip = await yauzl.fromBufferPromise(
    Buffer.from(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength),
    { lazyEntries: true, autoClose: true },
  );
  const entries: yauzl.Entry[] = await new Promise((resolve, reject) => {
    const seen: yauzl.Entry[] = [];
    zip.on('error', reject);
    zip.on('end', () => {
      resolve(seen);
    });
    zip.on('entry', (entry: yauzl.Entry) => {
      seen.push(entry);
      zip.readEntry();
    });
    zip.readEntry();
  });
  try {
    for (const entry of entries) {
      if (
        entry.fileName.includes('..') ||
        entry.fileName.startsWith('/') ||
        yauzl.validateFileName(entry.fileName) !== null
      ) {
        continue;
      }
      const base = (entry.fileName.split('/').at(-1) ?? '').toUpperCase();
      if (!wanted.has(base)) continue;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      out.set(base, Buffer.concat(chunks).toString('utf8'));
    }
  } finally {
    zip.close();
  }
  return out;
}

const CA_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const CA_TABLES: readonly CaTable[] = [
  'BILL_SUMMARY_VOTE_TBL',
  'BILL_DETAIL_VOTE_TBL',
  'BILL_MOTION_TBL',
];

/** Weekdays (`Mon`..`Sat`) covered by `[from, today]`, newest first (deduplicated). */
function caDailyEditions(from: string, today: string): string[] {
  const startMs = Date.parse(`${from}T00:00:00Z`);
  const endMs = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const dayMs = 86_400_000;
  for (let ms = endMs; ms >= startMs && out.length < 6; ms -= dayMs) {
    const dayName = CA_DAY_NAMES[new Date(ms).getUTCDay()];
    if (dayName === undefined || dayName === 'Sun' || seen.has(dayName)) continue;
    seen.add(dayName);
    out.push(dayName);
  }
  return out;
}

/** California: daily pubinfo zips (`pubinfo_daily_<Mon..Sat>.zip`). */
const readCalifornia: NativeReader = async (session, { base, from, today }) => {
  for (const edition of caDailyEditions(from, today)) {
    if (session.isStopped()) return;
    const res = await session.fetchBytes(
      { url: pubinfoUrl(edition), class: 'dataset' },
      { tolerateNotFound: true },
    );
    if (res.kind !== 'ok') continue;
    let extracted: Map<string, string>;
    try {
      extracted = await extractZipTextEntries(
        res.bytes,
        CA_TABLES.map((t) => `${t}.dat`),
      );
    } catch {
      session.complete = false;
      bump(session.counts, 'own_site_format');
      continue;
    }
    const docs: NativeDocument[] = [];
    for (const table of CA_TABLES) {
      const text = extracted.get(`${table}.DAT`);
      if (text !== undefined) {
        docs.push({ url: tableUrl(edition, table), body: text });
      }
    }
    if (docs.length === CA_TABLES.length) {
      session.parseWith('ca-pubinfo', docs, base);
    }
  }
};

/** North Dakota: single-file bulk assembly JSON (`roll_call.json`). */
const readNorthDakota: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const assemblyNum = Number(/^\d+$/u.exec(s.id)?.[0] ?? '');
    const startYear = Number(s.start.slice(0, 4));
    if (!Number.isInteger(assemblyNum) || !Number.isInteger(startYear)) continue;
    const url = ndAssemblyRollCallsUrl(assemblyNum, startYear);
    const body = await session.getText(url, { class: 'api', tolerateNotFound: true });
    if (body !== null) {
      session.parseWith('nd-rollcalls', [{ url, body }], base);
    }
  }
};

/** New Hampshire: pipe-delimited bulk roll-call summary, history, and legislator files. */
const readNewHampshire: NativeReader = async (session, { base }) => {
  const files = ['RollCallSummary.txt', 'RollCallHistory.txt', 'legislators.txt'] as const;
  const docs: NativeDocument[] = [];
  for (const file of files) {
    if (session.isStopped()) return;
    const url = nhBulkFileUrl(file);
    const body = await session.getText(url);
    if (body === null) return;
    docs.push({ url, body });
  }
  session.parseWith('nh-rollcalls', docs, base);
};

/** Derives Virginia LIS 5-digit session code (`2027` -> `20271`, `2026S1` -> `20262`). */
export function vaLisSessionCode(sessionId: string): string | null {
  const regular = /^(\d{4})$/u.exec(sessionId.trim());
  if (regular?.[1] !== undefined) return `${regular[1]}1`;
  const special = /^(\d{4})S(\d)$/iu.exec(sessionId.trim());
  if (special?.[1] !== undefined && special[2] !== undefined) {
    return `${special[1]}${String(Number(special[2]) + 1)}`;
  }
  return null;
}

/** Virginia: LIS CSV files (`HISTORY.CSV`, `VOTE.CSV`, `Members.csv`, `Committees.csv`). */
const readVirginia: NativeReader = async (session, { base, daily, from, today }) => {
  const required: readonly VaFile[] = ['HISTORY.CSV', 'VOTE.CSV', 'Members.csv'];
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const code = vaLisSessionCode(s.id);
    if (code === null) continue;
    const docs: NativeDocument[] = [];
    let ok = true;
    for (const file of required) {
      const url = vaFileUrl(code, file);
      const body = await session.getText(url, { tolerateNotFound: true });
      if (body === null) {
        ok = false;
        break;
      }
      docs.push({ url, body });
    }
    if (!ok) continue;
    const committeesUrl = vaFileUrl(code, 'Committees.csv');
    const committeesBody = await session.getText(committeesUrl, { tolerateNotFound: true });
    if (committeesBody !== null) {
      docs.push({ url: committeesUrl, body: committeesBody });
    }
    session.parseWith('va-lis', docs, base);
  }
};

/** Pennsylvania: House and Senate vote RSS feeds, then each listed summary page. */
const readPennsylvania: NativeReader = async (session, { base }) => {
  const chambers: readonly (readonly [PaChamber, string])[] = [
    ['house', 'pa-house'],
    ['senate', 'pa-senate'],
  ];
  for (const [chamber, bodyKey] of chambers) {
    if (base.chambers[bodyKey] === undefined || session.isStopped()) continue;
    const feedBody = await session.getText(votesFeedUrl(chamber));
    if (feedBody === null) {
      if (session.isStopped()) return;
      continue;
    }
    let listed;
    try {
      listed = parseVotesFeed(feedBody);
    } catch (error) {
      if (!(error instanceof OwnSiteFormatError)) throw error;
      session.complete = false;
      bump(session.counts, 'own_site_format');
      continue;
    }
    const docs: NativeDocument[] = [];
    for (const item of listed) {
      if (session.isStopped()) break;
      const html = await session.getText(item.url);
      if (html !== null) docs.push({ url: item.url, body: html });
    }
    session.parseWith('pa-rollcalls', docs, base);
  }
};

const DC_PAGE_SIZE = 500;
const DC_MAX_PAGES = 20;

/** District of Columbia: paginated keyless JSON voting search POST endpoint. */
const readDcCouncil: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    const period = Number(/^\d+$/u.exec(s.id)?.[0] ?? '');
    if (!Number.isInteger(period)) continue;
    const docs: NativeDocument[] = [];
    for (let page = 1; page <= DC_MAX_PAGES; page += 1) {
      if (session.isStopped()) break;
      const payload = dcVoteSearchPayload(period, from, today, page, DC_PAGE_SIZE);
      const res = await session.fetchBytes({
        url: DC_COUNCIL_SEARCH_URL,
        class: 'api',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: new TextEncoder().encode(JSON.stringify(payload)),
      });
      if (res.kind !== 'ok') break;
      const body = Buffer.from(res.bytes).toString('utf8');
      docs.push({ url: DC_COUNCIL_SEARCH_URL, body });
      let rowCount = 0;
      try {
        const parsed: unknown = JSON.parse(body);
        if (Array.isArray(parsed)) rowCount = parsed.length;
        else if (typeof parsed === 'object' && parsed !== null) {
          const obj = parsed as Record<string, unknown>;
          for (const field of ['data', 'Data', 'results', 'Results', 'votes', 'Votes']) {
            if (Array.isArray(obj[field])) {
              rowCount = (obj[field] as unknown[]).length;
              break;
            }
          }
        }
      } catch {
        break;
      }
      if (rowCount < DC_PAGE_SIZE) break;
    }
    session.parseWith('dc-council', docs, base);
  }
};

/** New York Senate: Open Legislation API vote updates, then each updated bill (requires key). */
const readNewYork: NativeReader = async (session, { ctx, base, from, today }) => {
  if (nyOpenLegKey(ctx.env) === undefined) {
    bump(session.counts, 'ny_openleg_no_key');
    return;
  }
  const updatesUrl = voteUpdatesUrl(`${from}T00:00:00`, `${today}T23:59:59`);
  const updatesRes = await session.fetchBytes(nyBillsRequest(updatesUrl));
  if (updatesRes.kind !== 'ok') return;
  let bills: { session: number; basePrintNo: string }[];
  try {
    bills = parseVoteUpdates(Buffer.from(updatesRes.bytes).toString('utf8'));
  } catch (error) {
    if (!(error instanceof OwnSiteFormatError)) throw error;
    session.complete = false;
    bump(session.counts, 'own_site_format');
    return;
  }
  const docs: NativeDocument[] = [];
  for (const bill of bills) {
    if (session.isStopped()) break;
    const url = billApiUrl(bill.session, bill.basePrintNo);
    const res = await session.fetchBytes(nyBillsRequest(url));
    if (res.kind === 'ok') {
      docs.push({ url, body: Buffer.from(res.bytes).toString('utf8') });
    }
  }
  session.parseWith('ny-openleg', docs, base);
};

/** Derives Arkansas biennium session parameter (`2027` -> `2027/2027R`, `2026F` -> `2025/2026F`). */
export function arSessionParam(sessionId: string): string | null {
  const m = /^(\d{4})([A-Z0-9]*)$/iu.exec(sessionId.trim());
  if (m === null) return null;
  const year = Number(m[1]);
  const suffix = (m[2] ?? '').toUpperCase();
  const bienniumStart = year % 2 === 1 ? year : year - 1;
  const code = suffix === '' ? `${String(year)}R` : `${String(year)}${suffix}`;
  return `${String(bienniumStart)}/${code}`;
}

/** Arkansas: recent activities listing -> bill detail pages -> recorded vote pages. */
const readArkansas: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  const active = activeSessions(daily, from, today);
  const current = active[0];
  if (current === undefined) return;
  const sessionParam = arSessionParam(current.id);
  if (sessionParam === null) return;

  const billIds = new Set<string>();
  const listingHtml = await session.getText(daily.own_source.listing_url);
  if (listingHtml !== null) {
    const $ = load(listingHtml);
    $('a[href*="/Bills/Detail"]').each((_, el) => {
      const href = $(el).attr('href') ?? '';
      try {
        const parsed = new URL(href, `https://${AR_VOTES_HOST}/`);
        const id = parsed.searchParams.get('id')?.trim().toUpperCase();
        if (id !== undefined && /^[A-Z]+\d+$/u.test(id)) billIds.add(id);
      } catch {
        // Ignore malformed links.
      }
    });
  }
  for (const id of billIdentifiers ?? []) {
    const compact = id.replace(/\s+/gu, '').toUpperCase();
    if (/^[A-Z]+\d+$/u.test(compact)) billIds.add(compact);
  }

  const docs: NativeDocument[] = [];
  const seenVoteUrls = new Set<string>();
  for (const bill of [...billIds].sort()) {
    if (session.isStopped()) break;
    const detailUrl = billDetailUrl(bill, sessionParam);
    const detailHtml = await session.getText(detailUrl, { tolerateNotFound: true });
    if (detailHtml === null) continue;
    docs.push({ url: detailUrl, body: detailHtml });
    const historyVotes = parseBillHistory(detailHtml);
    for (const hv of historyVotes) {
      if (session.isStopped()) break;
      if (seenVoteUrls.has(hv.voteUrl)) continue;
      seenVoteUrls.add(hv.voteUrl);
      const voteHtml = await session.getText(hv.voteUrl, { tolerateNotFound: true });
      if (voteHtml !== null) docs.push({ url: hv.voteUrl, body: voteHtml });
    }
  }
  session.parseWith('ar-votes', docs, base);
};

/** Derives Texas House Journal legislature & session code (`90R` -> `90`, `r`; `891` -> `89`, `1`). */
export function txJournalSessionParts(
  sessionId: string,
): { readonly legislature: number; readonly session: string } | null {
  const m = /^(\d{2,3})([R1-9])$/iu.exec(sessionId.trim());
  if (m === null) return null;
  return { legislature: Number(m[1]), session: (m[2] ?? 'r').toLowerCase() };
}

/** Texas House: journal directory links (or sequential day probe) -> HTML journal pages. */
const readTexas: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const parts = txJournalSessionParts(s.id);
    if (parts === null) continue;
    const code = `${String(parts.legislature)}${parts.session}`;
    const indexUrl = `https://${TX_JOURNAL_HOST}/hjrnl/${code}/html/`;
    const indexHtml = await session.getText(indexUrl, { tolerateNotFound: true });
    const journalUrls: string[] = [];
    if (indexHtml !== null) {
      const $ = load(indexHtml);
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href') ?? '';
        if (!/DAY\d+FINAL\.HTM$/iu.test(href)) return;
        try {
          journalUrls.push(new URL(href, indexUrl).href);
        } catch {
          // Ignore malformed links.
        }
      });
    }
    const docs: NativeDocument[] = [];
    if (journalUrls.length > 0) {
      // Newest journal days first so daily budget reads the most recent floor votes.
      const recent = [...new Set(journalUrls)].sort().reverse().slice(0, 30);
      for (const url of recent) {
        if (session.isStopped()) break;
        const html = await session.getText(url, { tolerateNotFound: true });
        if (html !== null) docs.push({ url, body: html });
      }
    } else {
      let misses = 0;
      for (let day = 1; day <= 140 && misses < 3; day += 1) {
        if (session.isStopped()) break;
        const url = txHouseJournalUrl(parts.legislature, parts.session, day);
        const res = await session.fetchBytes({ url }, { tolerateNotFound: true });
        if (res.kind === 'not_found') {
          misses += 1;
          continue;
        }
        if (res.kind !== 'ok') break;
        misses = 0;
        docs.push({ url, body: Buffer.from(res.bytes).toString('utf8') });
      }
    }
    session.parseWith('tx-journal', docs, base);
  }
};

/** Derives Missouri House Journal folder (`2027` -> `bills271`, `2026S1` -> `bills262`). */
export function moJournalFolder(sessionId: string): string | null {
  const regular = /^20(\d{2})$/u.exec(sessionId.trim());
  if (regular?.[1] !== undefined) return `bills${regular[1]}1`;
  const special = /^20(\d{2})S(\d)$/iu.exec(sessionId.trim());
  if (special?.[1] !== undefined && special[2] !== undefined) {
    return `bills${special[1]}${String(Number(special[2]) + 1)}`;
  }
  return null;
}

/** Missouri House: journal PDF directory links (or sequential day probe) -> `pdfItemLines`. */
const readMissouri: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const folder = moJournalFolder(s.id);
    if (folder === null) continue;
    const indexUrl = `https://${MO_JOURNAL_HOST}/billtracking/${folder}/jrnpdf/`;
    const indexHtml = await session.getText(indexUrl, { tolerateNotFound: true });
    const pdfUrls: string[] = [];
    if (indexHtml !== null) {
      const $ = load(indexHtml);
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href') ?? '';
        if (!/jrn\d{3}\.pdf$/iu.test(href)) return;
        try {
          pdfUrls.push(new URL(href, indexUrl).href);
        } catch {
          // Ignore malformed links.
        }
      });
    }
    const docs: NativeDocument[] = [];
    if (pdfUrls.length > 0) {
      const recent = [...new Set(pdfUrls)].sort().reverse().slice(0, 15);
      for (const url of recent) {
        if (session.isStopped()) break;
        const res = await session.fetchBytes({ url }, { tolerateNotFound: true });
        if (res.kind !== 'ok') continue;
        try {
          docs.push({ url, body: await pdfItemLines(res.bytes) });
        } catch {
          session.complete = false;
          bump(session.counts, 'own_site_format');
        }
      }
    } else {
      let misses = 0;
      for (let day = 1; day <= 120 && misses < 3; day += 1) {
        if (session.isStopped()) break;
        const url = moHouseJournalUrl(folder, day);
        const res = await session.fetchBytes({ url }, { tolerateNotFound: true });
        if (res.kind === 'not_found') {
          misses += 1;
          continue;
        }
        if (res.kind !== 'ok') break;
        misses = 0;
        try {
          docs.push({ url, body: await pdfItemLines(res.bytes) });
        } catch {
          session.complete = false;
          bump(session.counts, 'own_site_format');
        }
      }
    }
    session.parseWith('mo-journal', docs, base);
  }
};

/** Florida: Senate bill listing -> bill pages -> PDF floor vote records (`pdfItemLines`). */
const readFlorida: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  const active = activeSessions(daily, from, today);
  const current = active[0];
  if (current === undefined) return;
  const year = Number(/^(\d{4})/.exec(current.id)?.[1] ?? current.start.slice(0, 4));
  if (!Number.isInteger(year)) return;

  const billNumbers = new Set<number>();
  const listingUrl = `https://${FL_VOTES_HOST}/Session/Bills/${String(year)}`;
  const listingHtml = await session.getText(listingUrl, { tolerateNotFound: true });
  if (listingHtml !== null) {
    const $ = load(listingHtml);
    $(`a[href*="/Session/Bill/${String(year)}/"]`).each((_, el) => {
      const href = $(el).attr('href') ?? '';
      const m = new RegExp(`/Session/Bill/${String(year)}/(\\d+)\\b`, 'u').exec(href);
      if (m?.[1] !== undefined) billNumbers.add(Number(m[1]));
    });
  }
  for (const id of billIdentifiers ?? []) {
    const m = /(\d+)$/u.exec(id.trim());
    if (m?.[1] !== undefined) billNumbers.add(Number(m[1]));
  }

  const docs: NativeDocument[] = [];
  const seenPdfs = new Set<string>();
  for (const num of [...billNumbers].sort((a, b) => a - b)) {
    if (session.isStopped()) break;
    const pageHtml = await session.getText(flBillPageUrl(year, num), { tolerateNotFound: true });
    if (pageHtml === null) continue;
    for (const vote of parseFloorVoteLinks(pageHtml)) {
      if (session.isStopped()) break;
      if (seenPdfs.has(vote.url)) continue;
      seenPdfs.add(vote.url);
      const res = await session.fetchBytes({ url: vote.url }, { tolerateNotFound: true });
      if (res.kind !== 'ok') continue;
      try {
        docs.push({ url: vote.url, body: await pdfItemLines(res.bytes) });
      } catch {
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }
  }
  session.parseWith('fl-votes', docs, base);
};

export const NATIVE_READERS: Readonly<Record<NativeParserId, NativeReader>> = {
  'ar-votes': readArkansas,
  'ca-pubinfo': readCalifornia,
  'dc-council': readDcCouncil,
  'fl-votes': readFlorida,
  'mo-journal': readMissouri,
  'nd-rollcalls': readNorthDakota,
  'nh-rollcalls': readNewHampshire,
  'ny-openleg': readNewYork,
  'pa-rollcalls': readPennsylvania,
  'tx-journal': readTexas,
  'va-lis': readVirginia,
};

/** Runs the registered native roll-call reader `id` within `input.budget` requests. */
export async function runNativeReader(
  id: NativeParserId,
  input: NativeReaderInput,
): Promise<NativeReadOutcome> {
  const session = new NativeFetchSession(input.ctx, NATIVE_PARSERS[id].state, input.budget);
  await NATIVE_READERS[id](session, input);
  return {
    rows: session.rows,
    counts: session.counts,
    heldBackIds: session.heldBackIds,
    reports: session.reports,
    refused: session.refused,
    complete: session.complete,
  };
}
