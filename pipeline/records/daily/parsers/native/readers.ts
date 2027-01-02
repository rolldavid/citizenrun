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
import {
  akActionsByDateUrl,
  akBillDetailUrl,
  parseAkBillIdentifiers,
  parseAkRollCallJournalLinks,
} from './ak-journals.ts';
import { AR_VOTES_HOST, billDetailUrl, parseBillHistory } from './ar-votes.ts';
import { pubinfoUrl, tableUrl } from './ca-pubinfo.ts';
import type { CaTable } from './ca-pubinfo.ts';
import { CO_BILL_SEARCH_URL, parseCoBillLinks, parseCoFloorVoteLinks } from './co-votes.ts';
import type { NativeContext, NativeDocument } from './common.ts';
import { DC_COUNCIL_SEARCH_URL, dcVoteSearchPayload } from './dc-council.ts';
import {
  DE_ROLLCALL_LIST_URL,
  DE_ROLLCALL_VOTE_URL,
  deRollCallListBody,
  deRollCallVoteUrl,
  parseDeRollCallList,
} from './de-votes.ts';
import type { DeChamberId } from './de-votes.ts';
import { FL_VOTES_HOST, billPageUrl as flBillPageUrl, parseFloorVoteLinks } from './fl-votes.ts';
import { iaFloorVotesTableUrl, parseIaFloorVoteLinks } from './ia-votes.ts';
import type { IaChamber } from './ia-votes.ts';
import { idBillPageUrl, idLegislationListUrl, parseIdBillLinks } from './id-votes.ts';
import { NATIVE_PARSERS } from './index.ts';
import type { NativeParserId } from './index.ts';
import { ksBienniumCode, ksVotesFragmentUrl, parseKsVoteFragment } from './ks-votes.ts';
import type { KsChamber } from './ks-votes.ts';
import {
  kyChamberBillsUrl,
  kySessionSlug,
  kyVoteHistoryUrl,
  parseKyBillSlugs,
} from './ky-votes.ts';
import {
  LA_BILL_SEARCH_URL,
  laBillInfoUrl,
  laSessionCode,
  parseLaBillVotesTabUrl,
  parseLaVotePdfLinks,
} from './la-votes.ts';
import {
  MA_HOUSE_JOURNAL_URL,
  MA_SENATE_JOURNAL_URL,
  parseMaHouseRollCallLinks,
  parseMaSenateJournalLinks,
} from './ma-journals.ts';
import {
  MD_INDEX_TABLE_URL,
  mdIndexTableBody,
  mdYearSessionCode,
  parseMdProceedingsLinks,
  parseMdVotePdfLinks,
} from './md-votes.ts';
import type { MdChamber } from './md-votes.ts';
import { meRollCallPdfIndexUrl, parseMeRollCallPdfLinks } from './me-rollcalls.ts';
import { MI_JOURNALS_LISTING_URL, parseMiJournalLinks } from './mi-journals.ts';
import {
  MN_HOUSE_VOTES_URL,
  MN_HOUSE_VOTE_SUMMARY_URL,
  MN_SENATE_JOURNALS_URL,
  mnHouseDetailsUrl,
  parseMnHouseSessions,
  parseMnHouseVoteSummary,
  parseMnSenateJournals,
} from './mn-votes.ts';
import { MO_JOURNAL_HOST, houseJournalUrl as moHouseJournalUrl } from './mo-journal.ts';
import {
  msAllMeasuresUrl,
  msSessionFolder,
  parseMsAllMeasures,
  parseMsHistoryVotes,
} from './ms-votes.ts';
import {
  MT_SESSIONS_URL,
  mtBillVotesUrl,
  mtBillsSearchUrl,
  mtLegislatorsUrl,
  parseMtBillSearchPage,
  parseMtSessions,
} from './mt-api.ts';
import { ndAssemblyRollCallsUrl } from './nd-rollcalls.ts';
import {
  neBillVotesListUrl,
  neSummarySheetUrl,
  parseNeBillVoteLinks,
  parseNeSummaryDocumentIds,
} from './ne-votes.ts';
import { nhBulkFileUrl } from './nh-rollcalls.ts';
import { njVotesZipUrl } from './nj-votes.ts';
import type { NjChamberCode } from './nj-votes.ts';
import { nmSessionFolder, nmVotesDirectoryUrl, parseNmVotesDirectory } from './nm-votes.ts';
import {
  nvBillVotesTabUrl,
  nvBillsTabUrl,
  nvSessionSlug,
  parseNvBillsTab,
  parseNvVoteSummaries,
  parseNvVoteTypeLinks,
} from './nv-votes.ts';
import { billApiUrl, parseVoteUpdates, voteUpdatesUrl } from './ny-openleg.ts';
import {
  ohBillActionsUrl,
  ohLegislationListUrl,
  ohLegislatorsUrl,
  parseOhLegislationList,
} from './oh-lis.ts';
import { OR_ODATA_HOST, orMeasureVotesUrl, parseOrOdataPage } from './or-odata.ts';
import { parseVotesFeed, votesFeedUrl } from './pa-rollcalls.ts';
import type { PaChamber } from './pa-rollcalls.ts';
import { pdfItemLines, pdfPositionedLines } from './pdf-lines.ts';
import { parseRiReportLinks, parseRiSessionDayLinks, riChamberYearUrl } from './ri-votes.ts';
import type { RiChamber } from './ri-votes.ts';
import { SC_SESSIONS_URL, parseScSessions, scChamberVotesUrl } from './sc-votes.ts';
import type { ScChamber } from './sc-votes.ts';
import {
  SD_SESSIONS_URL,
  parseSdActionLogVotes,
  parseSdBills,
  parseSdSessions,
  sdActionLogUrl,
  sdBillsUrl,
  sdVoteUrl,
} from './sd-api.ts';
import {
  formatTnBillCode,
  parseTnBillLinks,
  parseTnBillRangeLinks,
  tnBillInfoUrl,
  tnBillsByIndexUrl,
  tnGeneralAssembly,
} from './tn-votes.ts';
import { TX_JOURNAL_HOST, houseJournalUrl as txHouseJournalUrl } from './tx-journal.ts';
import { UT_JOURNALS_LISTING_URL, parseUtJournalLinks } from './ut-journals.ts';
import { vaFileUrl } from './va-lis.ts';
import type { VaFile } from './va-lis.ts';
import {
  parseVtBillStatus,
  parseVtBillsIntroduced,
  parseVtRollCallSummaries,
  vtBillRollCallsUrl,
  vtBillStatusUrl,
  vtBillsIntroducedUrl,
  vtRollCallDetailsUrl,
} from './vt-json.ts';
import { extractWiVoteDate, parseWiVoteLinks, wiChamberVotesUrl } from './wi-votes.ts';
import type { WiChamber } from './wi-votes.ts';
import { parseWvVoteLinks, wvVotesListingUrl } from './wv-votes.ts';
import { parseWyBillList, wyBillDetailUrl, wyBillInformationsUrl } from './wy-odata.ts';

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

/** Extracts all text entries matching `filePattern` from an in-memory zip archive. */
async function extractZipMatchingTextEntries(
  zipBytes: Uint8Array,
  filePattern: RegExp,
): Promise<{ readonly name: string; readonly text: string }[]> {
  const out: { readonly name: string; readonly text: string }[] = [];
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
        entry.fileName.endsWith('/') ||
        entry.fileName.includes('..') ||
        entry.fileName.startsWith('/') ||
        yauzl.validateFileName(entry.fileName) !== null
      ) {
        continue;
      }
      const base = entry.fileName.split('/').at(-1) ?? '';
      if (!filePattern.test(base)) continue;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      out.push({ name: base, text: Buffer.concat(chunks).toString('utf8') });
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

/** Ohio: keyless LIS legislators directory + legislation list -> bill action endpoints. */
const readOhio: NativeReader = async (session, { base, daily, from, today, billIdentifiers }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const ga = Number(/^\d+$/u.exec(s.id.trim())?.[0] ?? '');
    if (!Number.isInteger(ga) || ga <= 0) continue;

    const docs: NativeDocument[] = [];
    const legUrl = ohLegislatorsUrl(ga);
    const legBody = await session.getText(legUrl, { class: 'api', tolerateNotFound: true });
    if (legBody !== null) docs.push({ url: legUrl, body: legBody });

    const slugs: string[] = [];
    const seen = new Set<string>();
    const addSlug = (raw: string) => {
      const compact = raw.replace(/\s+/gu, '').toLowerCase();
      if (/^[a-z]+\d+$/u.test(compact) && !seen.has(compact)) {
        seen.add(compact);
        slugs.push(compact);
      }
    };
    const listUrl = ohLegislationListUrl(ga);
    const listBody = await session.getText(listUrl, { class: 'api', tolerateNotFound: true });
    if (listBody !== null) {
      try {
        for (const slug of parseOhLegislationList(listBody)) addSlug(slug);
      } catch (error) {
        if (!(error instanceof OwnSiteFormatError)) throw error;
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }
    for (const id of billIdentifiers ?? []) addSlug(id);

    for (const slug of slugs) {
      if (session.isStopped()) break;
      const actionsUrl = ohBillActionsUrl(ga, slug);
      const body = await session.getText(actionsUrl, { class: 'api', tolerateNotFound: true });
      if (body !== null) docs.push({ url: actionsUrl, body });
    }
    session.parseWith('oh-lis', docs, base);
  }
};

const OR_PAGE_SIZE = 500;
const OR_MAX_PAGES = 20;

function resolveOrNextUrl(nextLink: string, currentUrl: string): string | null {
  try {
    const resolved = new URL(nextLink, currentUrl);
    return resolved.protocol === 'https:' && resolved.hostname.toLowerCase() === OR_ODATA_HOST
      ? resolved.href
      : null;
  } catch {
    return null;
  }
}

/** Oregon: keyless OData `MeasureVotes` filtered by active session and `from` date. */
const readOregon: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const docs: NativeDocument[] = [];
    let nextUrl: string | null = orMeasureVotesUrl(s.id, from, 0, OR_PAGE_SIZE);
    for (let page = 0; page < OR_MAX_PAGES && nextUrl !== null; page += 1) {
      if (session.isStopped()) break;
      const currentUrl: string = nextUrl;
      const body = await session.getText(currentUrl, { class: 'api', tolerateNotFound: true });
      if (body === null) break;
      docs.push({ url: currentUrl, body });
      let parsedPage: ReturnType<typeof parseOrOdataPage>;
      try {
        parsedPage = parseOrOdataPage(body);
      } catch (error) {
        if (!(error instanceof OwnSiteFormatError)) throw error;
        session.complete = false;
        bump(session.counts, 'own_site_format');
        break;
      }
      if (parsedPage.nextLink !== null) {
        nextUrl = resolveOrNextUrl(parsedPage.nextLink, currentUrl);
      } else if (parsedPage.rows.length >= OR_PAGE_SIZE) {
        nextUrl = orMeasureVotesUrl(s.id, from, (page + 1) * OR_PAGE_SIZE, OR_PAGE_SIZE);
      } else {
        nextUrl = null;
      }
    }
    session.parseWith('or-odata', docs, base);
  }
};

/** New Jersey: daily-rebuilt Assembly (`A<year>.zip`) and Senate (`S<year>.zip`) CSV ZIPs. */
const readNewJersey: NativeReader = async (session, { base, from, today }) => {
  const startYear = Number(from.slice(0, 4));
  const endYear = Number(today.slice(0, 4));
  if (!Number.isInteger(startYear) || !Number.isInteger(endYear) || endYear < startYear) return;
  const years: number[] = [];
  for (let y = endYear; y >= startYear; y -= 1) years.push(y);
  const chambers: readonly NjChamberCode[] = ['A', 'S'];
  const docs: NativeDocument[] = [];
  for (const year of years) {
    for (const chamber of chambers) {
      if (session.isStopped()) break;
      const url = njVotesZipUrl(chamber, year);
      const res = await session.fetchBytes({ url, class: 'dataset' }, { tolerateNotFound: true });
      if (res.kind !== 'ok') continue;
      let entries: { readonly name: string; readonly text: string }[];
      try {
        entries = await extractZipMatchingTextEntries(res.bytes, /\.(?:txt|csv)$/iu);
      } catch {
        session.complete = false;
        bump(session.counts, 'own_site_format');
        continue;
      }
      for (const entry of entries) {
        docs.push({ url, body: entry.text });
      }
    }
  }
  session.parseWith('nj-votes', docs, base);
};

/** Derives Wisconsin's odd-numbered biennium start year (`2027` -> `2027`, `2026S1` -> `2025`). */
export function wiBienniumYear(sessionId: string): number | null {
  const match = /^(\d{4})/u.exec(sessionId.trim());
  if (match?.[1] === undefined) return null;
  const year = Number(match[1]);
  if (!Number.isInteger(year) || year < 2000) return null;
  return year % 2 === 1 ? year : year - 1;
}

/** Wisconsin: Assembly and Senate HTML vote index pages -> newest roll-call pages first. */
const readWisconsin: NativeReader = async (session, { base, daily, from, today }) => {
  const seenBiennia = new Set<number>();
  const chambers: readonly (readonly [WiChamber, string])[] = [
    ['assembly', 'wi-house'],
    ['senate', 'wi-senate'],
  ];
  for (const s of activeSessions(daily, from, today)) {
    const biennium = wiBienniumYear(s.id);
    if (biennium === null || seenBiennia.has(biennium)) continue;
    seenBiennia.add(biennium);
    const docs: NativeDocument[] = [];
    for (const [chamber, bodyKey] of chambers) {
      if (base.chambers[bodyKey] === undefined || session.isStopped()) continue;
      const indexUrl = wiChamberVotesUrl(biennium, chamber);
      const indexHtml = await session.getText(indexUrl, { tolerateNotFound: true });
      if (indexHtml === null) continue;
      const links = parseWiVoteLinks(indexHtml, indexUrl).reverse();
      let consecutiveBeforeFrom = 0;
      for (const link of links) {
        if (session.isStopped() || consecutiveBeforeFrom >= 3) break;
        const html = await session.getText(link.url, { tolerateNotFound: true });
        if (html === null) continue;
        const voteDate = extractWiVoteDate(html);
        if (voteDate !== null && voteDate < from) {
          consecutiveBeforeFrom += 1;
          continue;
        }
        consecutiveBeforeFrom = 0;
        docs.push({ url: link.url, body: html });
      }
    }
    session.parseWith('wi-votes', docs, base);
  }
};

/** South Dakota: `/api/Sessions` -> `/api/Bills/Session/<id>` -> `ActionLog` -> `Votes`. */
const readSouthDakota: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  const active = activeSessions(daily, from, today);
  if (active.length === 0 || session.isStopped()) return;

  const sessionsBody = await session.getText(SD_SESSIONS_URL, {
    class: 'api',
    tolerateNotFound: true,
  });
  if (sessionsBody === null) return;
  let sessionMap: Map<string, number>;
  try {
    sessionMap = parseSdSessions(sessionsBody);
  } catch (error) {
    if (!(error instanceof OwnSiteFormatError)) throw error;
    session.complete = false;
    bump(session.counts, 'own_site_format');
    return;
  }

  const wantedBills = new Set(
    (billIdentifiers ?? []).map((id) => id.trim().replace(/\s+/gu, ' ').toUpperCase()),
  );

  for (const s of active) {
    if (session.isStopped()) return;
    const sdSessionId = sessionMap.get(s.id.trim().toLowerCase());
    if (sdSessionId === undefined) continue;
    const billsBody = await session.getText(sdBillsUrl(sdSessionId), {
      class: 'api',
      tolerateNotFound: true,
    });
    if (billsBody === null) continue;
    let bills: { readonly billId: number; readonly identifier: string | null }[];
    try {
      bills = parseSdBills(billsBody);
    } catch (error) {
      if (!(error instanceof OwnSiteFormatError)) throw error;
      session.complete = false;
      bump(session.counts, 'own_site_format');
      continue;
    }
    if (wantedBills.size > 0) {
      bills.sort((a, b) => {
        const aHit = a.identifier !== null && wantedBills.has(a.identifier) ? 0 : 1;
        const bHit = b.identifier !== null && wantedBills.has(b.identifier) ? 0 : 1;
        return aHit - bHit || a.billId - b.billId;
      });
    }

    const docs: NativeDocument[] = [];
    const seenVotes = new Set<number>();
    for (const bill of bills) {
      if (session.isStopped()) break;
      const logUrl = sdActionLogUrl(bill.billId);
      const logBody = await session.getText(logUrl, { class: 'api', tolerateNotFound: true });
      if (logBody === null) continue;
      let actions;
      try {
        actions = parseSdActionLogVotes(logBody, from);
      } catch (error) {
        if (!(error instanceof OwnSiteFormatError)) throw error;
        session.complete = false;
        bump(session.counts, 'own_site_format');
        continue;
      }
      if (actions.length === 0) continue;
      docs.push({ url: logUrl, body: logBody });
      for (const act of actions) {
        if (session.isStopped()) break;
        if (seenVotes.has(act.voteId)) continue;
        seenVotes.add(act.voteId);
        const voteUrl = sdVoteUrl(act.voteId);
        const voteBody = await session.getText(voteUrl, { class: 'api', tolerateNotFound: true });
        if (voteBody !== null) docs.push({ url: voteUrl, body: voteBody });
      }
    }
    session.parseWith('sd-api', docs, base);
  }
};

/** Wyoming: OData `BillInformations` active since `from` -> LSO bill detail JSON (`rollCalls`). */
const readWyoming: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const year = Number(/^(\d{4})/u.exec(s.id.trim())?.[1] ?? s.start.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000) continue;

    const listUrl = wyBillInformationsUrl(year);
    const listBody = await session.getText(listUrl, { class: 'api', tolerateNotFound: true });
    if (listBody === null) continue;
    let bills: {
      readonly year: number;
      readonly billNum: string;
      readonly lastActionDate: string;
    }[];
    try {
      bills = parseWyBillList(listBody, from);
    } catch (error) {
      if (!(error instanceof OwnSiteFormatError)) throw error;
      session.complete = false;
      bump(session.counts, 'own_site_format');
      continue;
    }

    const docs: NativeDocument[] = [];
    for (const bill of bills) {
      if (session.isStopped()) break;
      const detailUrl = wyBillDetailUrl(bill.year, bill.billNum);
      const body = await session.getText(detailUrl, { class: 'api', tolerateNotFound: true });
      if (body !== null) docs.push({ url: detailUrl, body });
    }
    session.parseWith('wy-odata', docs, base);
  }
};

const MT_SEARCH_PAGE_SIZE = 250;
const MT_MAX_SEARCH_PAGES = 20;

/**
 * Montana: `/legislators/v1/sessions` -> `legislators/findBySessionId` -> paginated
 * `bills/search` filtered to bills with votes on/after `from` -> `votes/findByBillId`.
 * Conservative filtering honors `api.legmt.gov` `Crawl-delay: 10`.
 */
const readMontana: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  const active = activeSessions(daily, from, today);
  if (active.length === 0 || session.isStopped()) return;

  const sessionsBody = await session.getText(MT_SESSIONS_URL, {
    class: 'api',
    tolerateNotFound: true,
  });
  if (sessionsBody === null) return;
  let sessionMap: Map<string, number>;
  try {
    sessionMap = parseMtSessions(sessionsBody);
  } catch (error) {
    if (!(error instanceof OwnSiteFormatError)) throw error;
    session.complete = false;
    bump(session.counts, 'own_site_format');
    return;
  }

  const wantedBills = new Set(
    (billIdentifiers ?? []).map((id) => id.trim().replace(/\s+/gu, ' ').toUpperCase()),
  );

  for (const s of active) {
    if (session.isStopped()) return;
    const mtSessionId =
      sessionMap.get(s.id.trim().toLowerCase()) ?? sessionMap.get(s.start.slice(0, 4));
    if (mtSessionId === undefined) continue;

    const docs: NativeDocument[] = [];
    const legUrl = mtLegislatorsUrl(mtSessionId);
    const legBody = await session.getText(legUrl, { class: 'api', tolerateNotFound: true });
    if (legBody !== null) docs.push({ url: legUrl, body: legBody });

    const billIds: number[] = [];
    const seenBillIds = new Set<number>();
    for (let page = 0; page < MT_MAX_SEARCH_PAGES; page += 1) {
      if (session.isStopped()) break;
      const searchUrl = mtBillsSearchUrl(MT_SEARCH_PAGE_SIZE, page * MT_SEARCH_PAGE_SIZE);
      const res = await session.fetchBytes(
        {
          url: searchUrl,
          class: 'api',
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: new TextEncoder().encode(JSON.stringify({ sessionIds: [mtSessionId] })),
        },
        { tolerateNotFound: true },
      );
      if (res.kind !== 'ok') break;
      let parsedPage: ReturnType<typeof parseMtBillSearchPage>;
      try {
        parsedPage = parseMtBillSearchPage(
          Buffer.from(res.bytes).toString('utf8'),
          from,
          wantedBills.size > 0 ? wantedBills : undefined,
        );
      } catch (error) {
        if (!(error instanceof OwnSiteFormatError)) throw error;
        session.complete = false;
        bump(session.counts, 'own_site_format');
        break;
      }
      for (const c of parsedPage.candidates) {
        if (!seenBillIds.has(c.billId)) {
          seenBillIds.add(c.billId);
          billIds.push(c.billId);
        }
      }
      if (parsedPage.isLast) break;
    }

    for (const billId of billIds) {
      if (session.isStopped()) break;
      const votesUrl = mtBillVotesUrl(billId);
      const body = await session.getText(votesUrl, { class: 'api', tolerateNotFound: true });
      if (body !== null) docs.push({ url: votesUrl, body });
    }
    session.parseWith('mt-api', docs, base);
  }
};

/** Rhode Island: chamber year index -> session-day vote listings -> vote report HTML pages. */
const readRhodeIsland: NativeReader = async (session, { base, daily, from, today }) => {
  const chambers: readonly (readonly [RiChamber, string])[] = [
    ['House', 'ri-house'],
    ['Senate', 'ri-senate'],
  ];
  for (const s of activeSessions(daily, from, today)) {
    const year = Number(/^(\d{4})/u.exec(s.id.trim())?.[1] ?? s.start.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000) continue;
    const docs: NativeDocument[] = [];
    for (const [chamber, bodyKey] of chambers) {
      if (base.chambers[bodyKey] === undefined || session.isStopped()) continue;
      const indexUrl = riChamberYearUrl(chamber, year);
      const indexHtml = await session.getText(indexUrl, { tolerateNotFound: true });
      if (indexHtml === null) continue;
      const dayLinks = parseRiSessionDayLinks(indexHtml, indexUrl, from);
      for (const day of dayLinks) {
        if (session.isStopped()) break;
        const dayHtml = await session.getText(day.url, { tolerateNotFound: true });
        if (dayHtml === null) continue;
        for (const rep of parseRiReportLinks(dayHtml, day.url)) {
          if (session.isStopped()) break;
          const repHtml = await session.getText(rep.url, { tolerateNotFound: true });
          if (repHtml !== null) docs.push({ url: rep.url, body: repHtml });
        }
      }
    }
    session.parseWith('ri-votes', docs, base);
  }
};

/** Derives Vermont's even biennium end year (`2025-2026` -> `2026`, `2027-2028` -> `2028`). */
export function vtBienniumEndYear(sessionId: string): number | null {
  const range = /^(\d{4})-(\d{4})$/u.exec(sessionId.trim());
  if (range?.[2] !== undefined) return Number(range[2]);
  const single = /^(\d{4})$/u.exec(sessionId.trim());
  if (single?.[1] !== undefined) {
    const y = Number(single[1]);
    return y % 2 === 0 ? y : y + 1;
  }
  return null;
}

/** Vermont: `loadBillsIntroduced` -> bill status pages -> `loadBillRollCalls` -> `loadBillRollCallDetails`. */
const readVermont: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const biennium = vtBienniumEndYear(s.id);
    if (biennium === null) continue;

    const billNums: string[] = [];
    const seenBills = new Set<string>();
    const addBill = (raw: string) => {
      const normalized = raw.trim().replace(/\s+/gu, '.');
      if (normalized !== '' && !seenBills.has(normalized)) {
        seenBills.add(normalized);
        billNums.push(normalized);
      }
    };
    for (const id of billIdentifiers ?? []) addBill(id);

    const listUrl = vtBillsIntroducedUrl(biennium);
    const listBody = await session.getText(listUrl, { class: 'api', tolerateNotFound: true });
    if (listBody !== null) {
      try {
        for (const bn of parseVtBillsIntroduced(listBody)) addBill(bn);
      } catch (error) {
        if (!(error instanceof OwnSiteFormatError)) throw error;
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }

    const docs: NativeDocument[] = [];
    const seenDetails = new Set<string>();
    for (const billNum of billNums) {
      if (session.isStopped()) break;
      const statusUrl = vtBillStatusUrl(biennium, billNum);
      const statusHtml = await session.getText(statusUrl, { tolerateNotFound: true });
      if (statusHtml === null) continue;
      const info = parseVtBillStatus(statusHtml, statusUrl);
      if (info === null || info.rollCallCount === 0) continue;
      docs.push({ url: statusUrl, body: statusHtml });

      const sumUrl = vtBillRollCallsUrl(biennium, info.billId);
      const sumBody = await session.getText(sumUrl, { class: 'api', tolerateNotFound: true });
      if (sumBody === null) continue;
      let refs: ReturnType<typeof parseVtRollCallSummaries>;
      try {
        refs = parseVtRollCallSummaries(sumBody, from);
      } catch (error) {
        if (!(error instanceof OwnSiteFormatError)) throw error;
        session.complete = false;
        bump(session.counts, 'own_site_format');
        continue;
      }
      if (refs.length === 0) continue;
      docs.push({ url: sumUrl, body: sumBody });

      for (const ref of refs) {
        if (session.isStopped()) break;
        const detUrl = vtRollCallDetailsUrl(biennium, ref.voteHeaderId);
        if (seenDetails.has(detUrl)) continue;
        seenDetails.add(detUrl);
        const detBody = await session.getText(detUrl, { class: 'api', tolerateNotFound: true });
        if (detBody !== null) docs.push({ url: detUrl, body: detBody });
      }
    }
    session.parseWith('vt-json', docs, base);
  }
};

/** Inclusive ISO dates from `today` down to `from`, capped at 14 days for daily runs. */
function recentIsoDays(from: string, today: string, maxDays = 14): string[] {
  const startMs = Date.parse(`${from}T00:00:00Z`);
  const endMs = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return [];
  const out: string[] = [];
  const dayMs = 86_400_000;
  for (let ms = endMs; ms >= startMs && out.length < maxDays; ms -= dayMs) {
    out.push(new Date(ms).toISOString().slice(0, 10));
  }
  return out;
}

/** Nebraska: daily summary sheets -> bill `view_all_votes.php` -> individual `view_votes.php` pages. */
const readNebraska: NativeReader = async (session, { base, from, today }) => {
  if (base.chambers['ne-legislature'] === undefined || session.isStopped()) return;

  const docIds = new Set<string>();
  for (const day of recentIsoDays(from, today)) {
    if (session.isStopped()) break;
    const summaryUrl = neSummarySheetUrl(day);
    const html = await session.getText(summaryUrl, { tolerateNotFound: true });
    if (html === null) continue;
    for (const docId of parseNeSummaryDocumentIds(html, summaryUrl)) docIds.add(docId);
  }

  const docs: NativeDocument[] = [];
  const seenKeys = new Set<string>();
  for (const docId of [...docIds]) {
    if (session.isStopped()) break;
    const listUrl = neBillVotesListUrl(docId);
    const listHtml = await session.getText(listUrl, { tolerateNotFound: true });
    if (listHtml === null) continue;
    for (const vote of parseNeBillVoteLinks(listHtml, listUrl, from)) {
      if (session.isStopped()) break;
      if (seenKeys.has(vote.keyId)) continue;
      seenKeys.add(vote.keyId);
      const detailHtml = await session.getText(vote.url, { tolerateNotFound: true });
      if (detailHtml !== null) docs.push({ url: vote.url, body: detailHtml });
    }
  }
  session.parseWith('ne-votes', docs, base);
};

/** Idaho: session legislation listing -> individual bill status pages with embedded floor roll calls. */
const readIdaho: NativeReader = async (session, { base, daily, from, today, billIdentifiers }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const year = Number(/^(\d{4})/u.exec(s.id.trim())?.[1] ?? s.start.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000) continue;

    const billUrls: string[] = [];
    const seen = new Set<string>();
    const addUrl = (url: string) => {
      if (!seen.has(url)) {
        seen.add(url);
        billUrls.push(url);
      }
    };
    for (const id of billIdentifiers ?? []) {
      const m = /^([HS][A-Z]*)\s*0*(\d+)$/iu.exec(id.trim());
      if (m?.[1] !== undefined && m[2] !== undefined) {
        const padded = m[2].padStart(4, '0');
        addUrl(idBillPageUrl(year, `${m[1].toUpperCase()}${padded}`));
      }
    }

    const listUrl = idLegislationListUrl(year);
    const listHtml = await session.getText(listUrl, { tolerateNotFound: true });
    if (listHtml !== null) {
      for (const link of parseIdBillLinks(listHtml, listUrl)) addUrl(link.url);
    }

    const docs: NativeDocument[] = [];
    for (const url of billUrls) {
      if (session.isStopped()) break;
      const html = await session.getText(url, { tolerateNotFound: true });
      if (html !== null) docs.push({ url, body: html });
    }
    session.parseWith('id-votes', docs, base);
  }
};

/** South Carolina: REST `/sessions` -> bulk `/vote/<sess>/house` and `/vote/<sess>/senate` JSON. */
const readSouthCarolina: NativeReader = async (session, { base, daily, from, today }) => {
  const active = activeSessions(daily, from, today);
  if (active.length === 0 || session.isStopped()) return;

  const sessionsBody = await session.getText(SC_SESSIONS_URL, {
    class: 'api',
    tolerateNotFound: true,
  });
  if (sessionsBody === null) return;
  let sessionMap: Map<string, number>;
  try {
    sessionMap = parseScSessions(sessionsBody);
  } catch (error) {
    if (!(error instanceof OwnSiteFormatError)) throw error;
    session.complete = false;
    bump(session.counts, 'own_site_format');
    return;
  }

  const chambers: readonly (readonly [ScChamber, string])[] = [
    ['house', 'sc-house'],
    ['senate', 'sc-senate'],
  ];
  for (const s of active) {
    if (session.isStopped()) return;
    const scSess = sessionMap.get(s.id.trim());
    if (scSess === undefined) continue;
    const docs: NativeDocument[] = [];
    for (const [chamber, bodyKey] of chambers) {
      if (base.chambers[bodyKey] === undefined || session.isStopped()) continue;
      const url = scChamberVotesUrl(scSess, chamber);
      const body = await session.getText(url, { class: 'api', tolerateNotFound: true });
      if (body !== null) docs.push({ url, body });
    }
    session.parseWith('sc-votes', docs, base);
  }
};

/** Derives West Virginia's `sessiontype` query value (`2027` -> `RS`, `2026S1` -> `1X`). */
export function wvSessionType(sessionId: string): string {
  const special = /S(\d+)$/iu.exec(sessionId.trim());
  return special?.[1] !== undefined ? `${special[1]}X` : 'RS';
}

/** West Virginia: `Bill_Status/votes.cfm` listing -> Clerk Senate and House PDF roll-call sheets. */
const readWestVirginia: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const year = Number(/^(\d{4})/u.exec(s.id.trim())?.[1] ?? s.start.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000) continue;

    const listUrl = wvVotesListingUrl(year, wvSessionType(s.id));
    const listHtml = await session.getText(listUrl, { tolerateNotFound: true });
    if (listHtml === null) continue;
    const links = parseWvVoteLinks(listHtml, listUrl, from);
    const docs: NativeDocument[] = [];
    for (const link of links) {
      if (session.isStopped()) break;
      const res = await session.fetchBytes({ url: link.url }, { tolerateNotFound: true });
      if (res.kind !== 'ok') continue;
      try {
        docs.push({ url: link.url, body: await pdfItemLines(res.bytes) });
      } catch {
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }
    session.parseWith('wv-votes', docs, base);
  }
};

/** New Mexico: session `votes/` directory -> Clerk PDF roll-call sheets via `pdfPositionedLines`. */
const readNewMexico: NativeReader = async (session, { base, daily, from, today }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const folder = nmSessionFolder(s.id);
    if (folder === null) continue;
    const dirUrl = nmVotesDirectoryUrl(folder);
    const dirHtml = await session.getText(dirUrl, { tolerateNotFound: true });
    if (dirHtml === null) continue;
    const links = parseNmVotesDirectory(dirHtml, dirUrl, from);
    const docs: NativeDocument[] = [];
    for (const link of links) {
      if (session.isStopped()) break;
      const res = await session.fetchBytes({ url: link.url }, { tolerateNotFound: true });
      if (res.kind !== 'ok') continue;
      try {
        docs.push({ url: link.url, body: await pdfPositionedLines(res.bytes) });
      } catch {
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }
    session.parseWith('nm-votes', docs, base);
  }
};

/** Mississippi: `allmsrs.xml` -> per-measure history XMLs -> House/Senate Clerk vote PDFs. */
const readMississippi: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  const wanted = new Set(
    (billIdentifiers ?? []).map((id) => id.trim().replace(/\s+/gu, ' ').toUpperCase()),
  );
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const folder = msSessionFolder(s.id);
    if (folder === null) continue;
    const year = Number(folder.slice(0, 4));
    const listUrl = msAllMeasuresUrl(folder);
    const listXml = await session.getText(listUrl, { tolerateNotFound: true });
    if (listXml === null) continue;

    const measures = parseMsAllMeasures(listXml, listUrl, year, from);
    if (wanted.size > 0) {
      measures.sort((a, b) => {
        const ah = a.billIdentifier !== null && wanted.has(a.billIdentifier) ? 0 : 1;
        const bh = b.billIdentifier !== null && wanted.has(b.billIdentifier) ? 0 : 1;
        return ah - bh;
      });
    }

    const docs: NativeDocument[] = [];
    const seenPdfs = new Set<string>();
    for (const measure of measures) {
      if (session.isStopped()) break;
      const histXml = await session.getText(measure.historyUrl, { tolerateNotFound: true });
      if (histXml === null) continue;
      const voteLinks = parseMsHistoryVotes(histXml, measure.historyUrl, from);
      if (voteLinks.length === 0) continue;
      docs.push({ url: measure.historyUrl, body: histXml });
      for (const link of voteLinks) {
        if (session.isStopped()) break;
        if (seenPdfs.has(link.votePdfUrl)) continue;
        seenPdfs.add(link.votePdfUrl);
        const res = await session.fetchBytes({ url: link.votePdfUrl }, { tolerateNotFound: true });
        if (res.kind !== 'ok') continue;
        try {
          docs.push({ url: link.votePdfUrl, body: await pdfItemLines(res.bytes) });
        } catch {
          session.complete = false;
          bump(session.counts, 'own_site_format');
        }
      }
    }
    session.parseWith('ms-votes', docs, base);
  }
};

/** Kentucky: chamber bill index HTML -> consolidated per-bill `vote_history.pdf` (`pdfItemLines`). */
const readKentucky: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const slug = kySessionSlug(s.id);
    if (slug === null) continue;

    const billSlugs: string[] = [];
    const seen = new Set<string>();
    const addSlug = (raw: string) => {
      const compact = raw.replace(/\s+/gu, '').toLowerCase();
      if (/^[a-z]+\d+$/u.test(compact) && !seen.has(compact)) {
        seen.add(compact);
        billSlugs.push(compact);
      }
    };
    for (const id of billIdentifiers ?? []) addSlug(id);

    for (const chamber of ['house', 'senate'] as const) {
      if (session.isStopped()) break;
      const html = await session.getText(kyChamberBillsUrl(slug, chamber), {
        tolerateNotFound: true,
      });
      if (html !== null) {
        for (const bs of parseKyBillSlugs(html)) addSlug(bs);
      }
    }

    const docs: NativeDocument[] = [];
    for (const bs of billSlugs) {
      if (session.isStopped()) break;
      const pdfUrl = kyVoteHistoryUrl(slug, bs);
      const res = await session.fetchBytes({ url: pdfUrl }, { tolerateNotFound: true });
      if (res.kind !== 'ok') continue;
      try {
        docs.push({ url: pdfUrl, body: await pdfItemLines(res.bytes) });
      } catch {
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }
    session.parseWith('ky-votes', docs, base);
  }
};

/** Iowa: House and Senate floor-votes table fragments -> individual vote PDFs (`pdfItemLines`). */
const readIowa: NativeReader = async (session, { base, from }) => {
  const chambers: readonly (readonly [IaChamber, string])[] = [
    ['H', 'ia-house'],
    ['S', 'ia-senate'],
  ];
  const docs: NativeDocument[] = [];
  const seenPdfs = new Set<string>();

  for (const [chamber, bodyKey] of chambers) {
    if (base.chambers[bodyKey] === undefined || session.isStopped()) continue;
    const listUrl = iaFloorVotesTableUrl(chamber);
    const listHtml = await session.getText(listUrl, { tolerateNotFound: true });
    if (listHtml === null) continue;
    for (const link of parseIaFloorVoteLinks(listHtml, listUrl, from)) {
      if (session.isStopped()) break;
      if (seenPdfs.has(link.url)) continue;
      seenPdfs.add(link.url);
      const res = await session.fetchBytes({ url: link.url }, { tolerateNotFound: true });
      if (res.kind !== 'ok') continue;
      try {
        docs.push({ url: link.url, body: await pdfItemLines(res.bytes) });
      } catch {
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }
  }
  session.parseWith('ia-votes', docs, base);
};

const DE_PAGE_SIZE = 100;
const DE_MAX_PAGES = 10;

/** Delaware: keyless POST `GetAllRollCallsByChamberId` -> POST `GetRollCallVoteByRollCallId`. */
const readDelaware: NativeReader = async (session, { base, daily, from, today }) => {
  const chambers: readonly (readonly [DeChamberId, string])[] = [
    [2, 'de-house'],
    [1, 'de-senate'],
  ];
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const ga = Number(/^\d+$/u.exec(s.id.trim())?.[0] ?? '');
    if (!Number.isInteger(ga) || ga <= 0) continue;

    const docs: NativeDocument[] = [];
    const seenIds = new Set<number>();
    for (const [chamberId, bodyKey] of chambers) {
      if (base.chambers[bodyKey] === undefined || session.isStopped()) continue;
      const rollCallIds: number[] = [];
      for (let page = 1; page <= DE_MAX_PAGES; page += 1) {
        if (session.isStopped()) break;
        const res = await session.fetchBytes(
          {
            url: DE_ROLLCALL_LIST_URL,
            class: 'api',
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: new TextEncoder().encode(deRollCallListBody(ga, chamberId, page, DE_PAGE_SIZE)),
          },
          { tolerateNotFound: true },
        );
        if (res.kind !== 'ok') break;
        let parsed: ReturnType<typeof parseDeRollCallList>;
        try {
          parsed = parseDeRollCallList(Buffer.from(res.bytes).toString('utf8'), from);
        } catch (error) {
          if (!(error instanceof OwnSiteFormatError)) throw error;
          session.complete = false;
          bump(session.counts, 'own_site_format');
          break;
        }
        for (const item of parsed.items) {
          if (!seenIds.has(item.rollCallId)) {
            seenIds.add(item.rollCallId);
            rollCallIds.push(item.rollCallId);
          }
        }
        if (parsed.rawCount < DE_PAGE_SIZE || page * DE_PAGE_SIZE >= parsed.total) break;
      }

      for (const rollCallId of rollCallIds) {
        if (session.isStopped()) break;
        const res = await session.fetchBytes(
          {
            url: DE_ROLLCALL_VOTE_URL,
            class: 'api',
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'X-Requested-With': 'XMLHttpRequest',
            },
            body: new TextEncoder().encode(`rollCallId=${String(rollCallId)}`),
          },
          { tolerateNotFound: true },
        );
        if (res.kind === 'ok') {
          docs.push({
            url: deRollCallVoteUrl(rollCallId),
            body: Buffer.from(res.bytes).toString('utf8'),
          });
        }
      }
    }
    session.parseWith('de-votes', docs, base);
  }
};

/** Minnesota: House `/Votes` + `GetVoteSummary` + `Details`, and Senate daily journal PDFs. */
const readMinnesota: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  const active = activeSessions(daily, from, today);
  const docs: NativeDocument[] = [];

  if (base.chambers['mn-house'] !== undefined && !session.isStopped()) {
    const indexHtml = await session.getText(MN_HOUSE_VOTES_URL, { tolerateNotFound: true });
    if (indexHtml !== null) {
      const links = parseMnHouseSessions(indexHtml);
      const wantedKeys = new Set<number>();
      for (const s of active) {
        const startYear = s.start.slice(0, 4);
        const isSpecial = /s\d+/iu.test(s.id);
        const hit = links.find((l) => {
          const low = l.label.toLowerCase();
          return low.includes(startYear) && low.includes('special') === isSpecial;
        });
        if (hit !== undefined) wantedKeys.add(hit.sessionKey);
      }
      if (wantedKeys.size === 0 && links[0] !== undefined) wantedKeys.add(links[0].sessionKey);

      const wantedBills = new Set(
        (billIdentifiers ?? []).map((id) => id.replace(/\s+/gu, '').toUpperCase()),
      );
      for (const sessionKey of wantedKeys) {
        if (session.isStopped()) break;
        const res = await session.fetchBytes(
          {
            url: MN_HOUSE_VOTE_SUMMARY_URL,
            class: 'api',
            method: 'POST',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body: new TextEncoder().encode(
              JSON.stringify({ SessionKey: sessionKey, sortOption: 'BillNumber' }),
            ),
          },
          { tolerateNotFound: true },
        );
        if (res.kind !== 'ok') continue;
        let bills: string[];
        try {
          bills = parseMnHouseVoteSummary(Buffer.from(res.bytes).toString('utf8'));
        } catch (error) {
          if (!(error instanceof OwnSiteFormatError)) throw error;
          session.complete = false;
          bump(session.counts, 'own_site_format');
          continue;
        }
        if (wantedBills.size > 0) {
          bills.sort((a, b) => {
            const ah = wantedBills.has(a) ? 0 : 1;
            const bh = wantedBills.has(b) ? 0 : 1;
            return ah - bh;
          });
        }
        for (const billNum of bills) {
          if (session.isStopped()) break;
          const detUrl = mnHouseDetailsUrl(sessionKey, billNum);
          const detHtml = await session.getText(detUrl, { tolerateNotFound: true });
          if (detHtml !== null) docs.push({ url: detUrl, body: detHtml });
        }
      }
    }
  }

  if (base.chambers['mn-senate'] !== undefined && !session.isStopped()) {
    const listHtml = await session.getText(MN_SENATE_JOURNALS_URL, { tolerateNotFound: true });
    if (listHtml !== null) {
      const journals = parseMnSenateJournals(listHtml, MN_SENATE_JOURNALS_URL, from).slice(0, 15);
      for (const j of journals) {
        if (session.isStopped()) break;
        const res = await session.fetchBytes({ url: j.url }, { tolerateNotFound: true });
        if (res.kind !== 'ok') continue;
        try {
          docs.push({ url: j.url, body: await pdfItemLines(res.bytes) });
        } catch {
          session.complete = false;
          bump(session.counts, 'own_site_format');
        }
      }
    }
  }

  session.parseWith('mn-votes', docs, base);
};

/** Maryland: `GetFloorActionIndexTable` -> daily proceedings pages -> vote PDFs (`pdfItemLines`). */
const readMaryland: NativeReader = async (session, { base, daily, from, today }) => {
  const chambers: readonly (readonly [MdChamber, string])[] = [
    ['House', 'md-house'],
    ['Senate', 'md-senate'],
  ];
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const ys = mdYearSessionCode(s.id);
    if (ys === null) continue;

    const docs: NativeDocument[] = [];
    const seenPdfs = new Set<string>();
    for (const [chamber, bodyKey] of chambers) {
      if (base.chambers[bodyKey] === undefined || session.isStopped()) continue;
      const res = await session.fetchBytes(
        {
          url: MD_INDEX_TABLE_URL,
          class: 'adapter',
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest',
          },
          body: new TextEncoder().encode(mdIndexTableBody(ys, chamber)),
        },
        { tolerateNotFound: true },
      );
      if (res.kind !== 'ok') continue;
      const procLinks = parseMdProceedingsLinks(
        Buffer.from(res.bytes).toString('utf8'),
        MD_INDEX_TABLE_URL,
        from,
      );
      for (const proc of procLinks) {
        if (session.isStopped()) break;
        const procHtml = await session.getText(proc.url, { tolerateNotFound: true });
        if (procHtml === null) continue;
        for (const pdfUrl of parseMdVotePdfLinks(procHtml, proc.url)) {
          if (session.isStopped()) break;
          if (seenPdfs.has(pdfUrl)) continue;
          seenPdfs.add(pdfUrl);
          const pdfRes = await session.fetchBytes({ url: pdfUrl }, { tolerateNotFound: true });
          if (pdfRes.kind !== 'ok') continue;
          try {
            docs.push({ url: pdfUrl, body: await pdfItemLines(pdfRes.bytes) });
          } catch {
            session.complete = false;
            bump(session.counts, 'own_site_format');
          }
        }
      }
    }
    session.parseWith('md-votes', docs, base);
  }
};

const NV_MAX_BILL_PAGES = 10;

/** Nevada: NELIS `BillsTab` -> `FillSelectedBillTab?selectedTab=Votes` -> `GetBillVotes` + `GetBillVoteMembers`. */
const readNevada: NativeReader = async (session, { base, daily, from, today, billIdentifiers }) => {
  const wanted = new Set(
    (billIdentifiers ?? []).map((id) => id.trim().replace(/\s+/gu, ' ').toUpperCase()),
  );
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const startYear = Number(s.start.slice(0, 4));
    const slug = nvSessionSlug(s.id, startYear);
    if (slug === null) continue;

    const docs: NativeDocument[] = [];
    const bills: { readonly billKey: number; readonly billIdentifier: string | null }[] = [];
    const seenKeys = new Set<number>();

    for (let page = 1; page <= NV_MAX_BILL_PAGES; page += 1) {
      if (session.isStopped()) break;
      const tabUrl = nvBillsTabUrl(slug, page);
      const tabHtml = await session.getText(tabUrl, { tolerateNotFound: true });
      if (tabHtml === null) break;
      const entries = parseNvBillsTab(tabHtml);
      if (entries.length === 0) break;
      docs.push({ url: tabUrl, body: tabHtml });
      for (const entry of entries) {
        if (!seenKeys.has(entry.billKey)) {
          seenKeys.add(entry.billKey);
          bills.push(entry);
        }
      }
      if (entries.length < 50) break;
    }

    if (wanted.size > 0) {
      bills.sort((a, b) => {
        const ah = a.billIdentifier !== null && wanted.has(a.billIdentifier) ? 0 : 1;
        const bh = b.billIdentifier !== null && wanted.has(b.billIdentifier) ? 0 : 1;
        return ah - bh;
      });
    }

    const seenVoteUrls = new Set<string>();
    const seenMemberUrls = new Set<string>();
    for (const bill of bills) {
      if (session.isStopped()) break;
      const vtUrl = nvBillVotesTabUrl(slug, bill.billKey);
      const vtHtml = await session.getText(vtUrl, { tolerateNotFound: true });
      if (vtHtml === null) continue;
      for (const voteUrl of parseNvVoteTypeLinks(vtHtml, vtUrl)) {
        if (session.isStopped()) break;
        if (seenVoteUrls.has(voteUrl)) continue;
        seenVoteUrls.add(voteUrl);
        const voteHtml = await session.getText(voteUrl, { tolerateNotFound: true });
        if (voteHtml === null) continue;
        const summaries = parseNvVoteSummaries(voteHtml, voteUrl);
        if (summaries.length === 0) continue;
        const relevant = summaries.filter((sum) => sum.date === null || sum.date >= from);
        if (relevant.length === 0) continue;
        docs.push({ url: voteUrl, body: voteHtml });
        for (const sum of relevant) {
          if (session.isStopped()) break;
          if (seenMemberUrls.has(sum.membersUrl)) continue;
          seenMemberUrls.add(sum.membersUrl);
          const memHtml = await session.getText(sum.membersUrl, { tolerateNotFound: true });
          if (memHtml !== null) docs.push({ url: sum.membersUrl, body: memHtml });
        }
      }
    }
    session.parseWith('nv-votes', docs, base);
  }
};

/** Maine: House `/house/Documents/RollCallPDF` index -> per-roll-call PDFs (`pdfItemLines`). */
const readMaine: NativeReader = async (session, { base, daily, from, today }) => {
  if (base.chambers['me-house'] === undefined) return;
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const indexUrl = meRollCallPdfIndexUrl(s.id);
    const html = await session.getText(indexUrl, { tolerateNotFound: true });
    if (html === null) continue;
    const docs: NativeDocument[] = [];
    for (const pdfUrl of parseMeRollCallPdfLinks(html, indexUrl)) {
      if (session.isStopped()) break;
      const res = await session.fetchBytes({ url: pdfUrl }, { tolerateNotFound: true });
      if (res.kind !== 'ok') continue;
      try {
        docs.push({ url: pdfUrl, body: await pdfItemLines(res.bytes) });
      } catch {
        session.complete = false;
        bump(session.counts, 'own_site_format');
      }
    }
    session.parseWith('me-rollcalls', docs, base);
  }
};

/** Michigan: `/Legislature/Journals` -> static robots-allowed daily House & Senate HTM files. */
const readMichigan: NativeReader = async (session, { base, from }) => {
  const indexHtml = await session.getText(MI_JOURNALS_LISTING_URL, { tolerateNotFound: true });
  if (indexHtml === null) return;
  const links = parseMiJournalLinks(indexHtml, from);
  const docs: NativeDocument[] = [];
  for (const entry of links) {
    if (session.isStopped()) break;
    const bodyKey = entry.chamber === 'House' ? 'mi-house' : 'mi-senate';
    if (base.chambers[bodyKey] === undefined) continue;
    const html = await session.getText(entry.url, { tolerateNotFound: true });
    if (html !== null) docs.push({ url: entry.url, body: html });
  }
  session.parseWith('mi-journals', docs, base);
};

/** Colorado: `/bills/bill-search` -> per-bill pages -> `/bill_votes/<id>` HTML pages. */
const readColorado: NativeReader = async (session, { base, billIdentifiers }) => {
  const searchHtml = await session.getText(CO_BILL_SEARCH_URL, { tolerateNotFound: true });
  if (searchHtml === null) return;
  const billUrls = parseCoBillLinks(searchHtml, CO_BILL_SEARCH_URL);
  const wanted = new Set(
    (billIdentifiers ?? []).map((id) => id.replace(/\s+/gu, '').toUpperCase()),
  );
  if (wanted.size > 0) {
    billUrls.sort((a, b) => {
      const ah = [...wanted].some((w) => a.toUpperCase().includes(w)) ? 0 : 1;
      const bh = [...wanted].some((w) => b.toUpperCase().includes(w)) ? 0 : 1;
      return ah - bh;
    });
  }
  const seenVotes = new Set<string>();
  const docs: NativeDocument[] = [];
  for (const billUrl of billUrls) {
    if (session.isStopped()) break;
    const billHtml = await session.getText(billUrl, { tolerateNotFound: true });
    if (billHtml === null) continue;
    for (const voteUrl of parseCoFloorVoteLinks(billHtml, billUrl)) {
      if (session.isStopped()) break;
      if (seenVotes.has(voteUrl)) continue;
      seenVotes.add(voteUrl);
      const voteHtml = await session.getText(voteUrl, { tolerateNotFound: true });
      if (voteHtml !== null) docs.push({ url: voteUrl, body: voteHtml });
    }
  }
  session.parseWith('co-votes', docs, base);
};

/** Louisiana: `BillSearch.aspx` / known bills -> `BillInfo.aspx` -> `BillDocs.aspx?t=votes` -> PDFs. */
const readLouisiana: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  const candidates = (billIdentifiers ?? []).filter((id) => id.trim() !== '');
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const code = laSessionCode(s.id);
    if (code === null) continue;
    if (candidates.length === 0) {
      await session.getText(LA_BILL_SEARCH_URL, { tolerateNotFound: true });
      return;
    }
    const docs: NativeDocument[] = [];
    const seenPdfs = new Set<string>();
    for (const billId of candidates) {
      if (session.isStopped()) break;
      const infoUrl = laBillInfoUrl(code, billId);
      const infoHtml = await session.getText(infoUrl, { tolerateNotFound: true });
      if (infoHtml === null) continue;
      const tabUrl = parseLaBillVotesTabUrl(infoHtml, infoUrl);
      if (tabUrl === null) continue;
      const tabHtml = await session.getText(tabUrl, { tolerateNotFound: true });
      if (tabHtml === null) continue;
      for (const link of parseLaVotePdfLinks(tabHtml, tabUrl)) {
        if (session.isStopped()) break;
        if (seenPdfs.has(link.url)) continue;
        seenPdfs.add(link.url);
        const res = await session.fetchBytes({ url: link.url }, { tolerateNotFound: true });
        if (res.kind !== 'ok') continue;
        try {
          const taggedUrl = link.chamber !== null ? `${link.url}#${link.chamber}` : link.url;
          docs.push({ url: taggedUrl, body: await pdfItemLines(res.bytes) });
        } catch {
          session.complete = false;
          bump(session.counts, 'own_site_format');
        }
      }
    }
    session.parseWith('la-votes', docs, base);
  }
};

/** Utah: `journal.asp` -> House & Senate journal PDFs (`pdfItemLines`). */
const readUtah: NativeReader = async (session, { base, from }) => {
  const indexHtml = await session.getText(UT_JOURNALS_LISTING_URL, { tolerateNotFound: true });
  if (indexHtml === null) return;
  const minYear = Number(from.slice(0, 4));
  const links = parseUtJournalLinks(
    indexHtml,
    UT_JOURNALS_LISTING_URL,
    Number.isFinite(minYear) ? minYear : undefined,
  );
  const docs: NativeDocument[] = [];
  for (const link of links) {
    if (session.isStopped()) break;
    const bodyKey = link.chamber === 'house' ? 'ut-house' : 'ut-senate';
    if (base.chambers[bodyKey] === undefined) continue;
    const res = await session.fetchBytes({ url: link.url }, { tolerateNotFound: true });
    if (res.kind !== 'ok') continue;
    try {
      docs.push({ url: `${link.url}#${link.chamber}`, body: await pdfItemLines(res.bytes) });
    } catch {
      session.complete = false;
      bump(session.counts, 'own_site_format');
    }
  }
  session.parseWith('ut-journals', docs, base);
};

/** Massachusetts: `/Journal/House` RollCalls PDFs and `/Journal/Senate` daily Journal PDFs. */
const readMassachusetts: NativeReader = async (session, { base, from }) => {
  const docs: NativeDocument[] = [];
  const seen = new Set<string>();

  if (base.chambers['ma-house'] !== undefined && !session.isStopped()) {
    const html = await session.getText(MA_HOUSE_JOURNAL_URL, { tolerateNotFound: true });
    if (html !== null) {
      for (const link of parseMaHouseRollCallLinks(html, MA_HOUSE_JOURNAL_URL, from)) {
        if (session.isStopped()) break;
        if (seen.has(link.url)) continue;
        seen.add(link.url);
        const res = await session.fetchBytes({ url: link.url }, { tolerateNotFound: true });
        if (res.kind !== 'ok') continue;
        try {
          docs.push({ url: link.url, body: await pdfItemLines(res.bytes) });
        } catch {
          session.complete = false;
          bump(session.counts, 'own_site_format');
        }
      }
    }
  }

  if (base.chambers['ma-senate'] !== undefined && !session.isStopped()) {
    const html = await session.getText(MA_SENATE_JOURNAL_URL, { tolerateNotFound: true });
    if (html !== null) {
      for (const link of parseMaSenateJournalLinks(html, MA_SENATE_JOURNAL_URL, from)) {
        if (session.isStopped()) break;
        if (seen.has(link.url)) continue;
        seen.add(link.url);
        const res = await session.fetchBytes({ url: link.url }, { tolerateNotFound: true });
        if (res.kind !== 'ok') continue;
        try {
          docs.push({ url: link.url, body: await pdfItemLines(res.bytes) });
        } catch {
          session.complete = false;
          bump(session.counts, 'own_site_format');
        }
      }
    }
  }

  session.parseWith('ma-journals', docs, base);
};

/** Alaska: BASIS `ActionsByDate/<leg>` -> `Bill/Detail/<leg>?Root=<bill>` -> `Journal/Pages/<leg>`. */
const readAlaska: NativeReader = async (session, { base, daily, from, today, billIdentifiers }) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const actionsUrl = akActionsByDateUrl(s.id);
    const actionsHtml = await session.getText(actionsUrl, { tolerateNotFound: true });
    const discovered = actionsHtml !== null ? parseAkBillIdentifiers(actionsHtml) : [];
    const bills = [...new Set([...(billIdentifiers ?? []), ...discovered])];

    const docs: NativeDocument[] = [];
    const seenPages = new Set<string>();
    for (const billId of bills) {
      if (session.isStopped()) break;
      const billUrl = akBillDetailUrl(s.id, billId);
      const billHtml = await session.getText(billUrl, { tolerateNotFound: true });
      if (billHtml === null) continue;
      for (const link of parseAkRollCallJournalLinks(billHtml, billUrl, from)) {
        if (session.isStopped()) break;
        if (seenPages.has(link.url)) continue;
        seenPages.add(link.url);
        const pageHtml = await session.getText(link.url, { tolerateNotFound: true });
        if (pageHtml !== null) docs.push({ url: link.url, body: pageHtml });
      }
    }
    session.parseWith('ak-journals', docs, base);
  }
};

/** Kansas: `/<biennium>/votes/fragment/?chamber=House|Senate` -> `/<biennium>/vote/?apn=...`. */
const readKansas: NativeReader = async (session, { base, daily, from, today }) => {
  const seenDetailUrls = new Set<string>();
  const maxPages = 40;
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const biennium = ksBienniumCode(s.id);
    if (biennium === null) continue;
    const docs: NativeDocument[] = [];

    for (const chamber of ['House', 'Senate'] as const satisfies readonly KsChamber[]) {
      const bodyKey = chamber === 'House' ? 'ks-house' : 'ks-senate';
      if (base.chambers[bodyKey] === undefined) continue;
      for (let page = 1; page <= maxPages; page += 1) {
        if (session.isStopped()) break;
        const fragUrl = ksVotesFragmentUrl(biennium, chamber, { page, perPage: 20, from });
        const fragHtml = await session.getText(fragUrl, { tolerateNotFound: true });
        if (fragHtml === null) break;
        const parsed = parseKsVoteFragment(fragHtml, fragUrl, from);
        for (const link of parsed.links) {
          if (session.isStopped()) break;
          if (seenDetailUrls.has(link.url)) continue;
          seenDetailUrls.add(link.url);
          const detailHtml = await session.getText(link.url, { tolerateNotFound: true });
          if (detailHtml !== null) docs.push({ url: link.url, body: detailHtml });
        }
        if (!parsed.hasNextPage || parsed.links.length === 0) break;
      }
    }
    session.parseWith('ks-votes', docs, base);
  }
};

/** Tennessee: `BillsByIndex?ga=<ga>` -> `BillIndex` ranges -> `BillInfo/Default?BillNumber=...`. */
const readTennessee: NativeReader = async (
  session,
  { base, daily, from, today, billIdentifiers },
) => {
  for (const s of activeSessions(daily, from, today)) {
    if (session.isStopped()) return;
    const ga = tnGeneralAssembly(s.id);
    if (ga === null) continue;

    const indexUrl = tnBillsByIndexUrl(ga);
    const indexHtml = await session.getText(indexUrl, { tolerateNotFound: true });

    const candidateUrls: string[] = [];
    const seen = new Set<string>();
    const addCandidate = (url: string) => {
      if (!seen.has(url)) {
        seen.add(url);
        candidateUrls.push(url);
      }
    };

    for (const rawId of billIdentifiers ?? []) {
      const code = formatTnBillCode(rawId);
      if (code !== null) addCandidate(tnBillInfoUrl(code, ga));
    }

    if (indexHtml !== null && candidateUrls.length === 0) {
      for (const rangeUrl of parseTnBillRangeLinks(indexHtml, indexUrl)) {
        if (session.isStopped()) break;
        const rangeHtml = await session.getText(rangeUrl, { tolerateNotFound: true });
        if (rangeHtml === null) continue;
        for (const bill of parseTnBillLinks(rangeHtml, rangeUrl)) {
          addCandidate(bill.url);
        }
      }
    }

    const docs: NativeDocument[] = [];
    for (const billUrl of candidateUrls) {
      if (session.isStopped()) break;
      const html = await session.getText(billUrl, { tolerateNotFound: true });
      if (html !== null) docs.push({ url: billUrl, body: html });
    }
    session.parseWith('tn-votes', docs, base);
  }
};

export const NATIVE_READERS: Readonly<Record<NativeParserId, NativeReader>> = {
  'ak-journals': readAlaska,
  'ar-votes': readArkansas,
  'ca-pubinfo': readCalifornia,
  'co-votes': readColorado,
  'dc-council': readDcCouncil,
  'de-votes': readDelaware,
  'fl-votes': readFlorida,
  'ia-votes': readIowa,
  'id-votes': readIdaho,
  'ks-votes': readKansas,
  'ky-votes': readKentucky,
  'la-votes': readLouisiana,
  'ma-journals': readMassachusetts,
  'md-votes': readMaryland,
  'me-rollcalls': readMaine,
  'mi-journals': readMichigan,
  'mn-votes': readMinnesota,
  'mo-journal': readMissouri,
  'ms-votes': readMississippi,
  'mt-api': readMontana,
  'nd-rollcalls': readNorthDakota,
  'ne-votes': readNebraska,
  'nh-rollcalls': readNewHampshire,
  'nj-votes': readNewJersey,
  'nm-votes': readNewMexico,
  'nv-votes': readNevada,
  'ny-openleg': readNewYork,
  'oh-lis': readOhio,
  'or-odata': readOregon,
  'pa-rollcalls': readPennsylvania,
  'ri-votes': readRhodeIsland,
  'sc-votes': readSouthCarolina,
  'sd-api': readSouthDakota,
  'tn-votes': readTennessee,
  'tx-journal': readTexas,
  'ut-journals': readUtah,
  'va-lis': readVirginia,
  'vt-json': readVermont,
  'wi-votes': readWisconsin,
  'wv-votes': readWestVirginia,
  'wy-odata': readWyoming,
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
