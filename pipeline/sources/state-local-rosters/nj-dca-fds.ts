// New Jersey Local Finance Board Financial Disclosure Statement search reader.
//
// Reads the public search grid of the New Jersey Department of Community Affairs
// Local Finance Board (`https://fds.dca.nj.gov/njdca_prod/fdssearch.aspx`), where
// local government officers file annual disclosure rosters under N.J.S.A. 40A:9-22.6.
//
// Streams every WebForms GET and paginated POST strictly in memory (`transientStream: true`).
// Never opens individual statement PDFs or links (which are CAPTCHA-gated and contain home
// contact details). Keeps only elected governing-body, county row officer, and fire
// commissioner rows while excluding appointed boards, authorities, planning/zoning boards,
// and legal counsel (such as "Corporation Council"), deduplicating "(Amended)" filings,
// and enforcing per-body seat caps.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['nj-dca-fds'] as const;

export const NJ_DCA_FDS_URL = 'https://fds.dca.nj.gov/njdca_prod/fdssearch.aspx';

export const NJ_DCA_FDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'New Jersey Local Finance Board Financial Disclosure Directory',
  publisher: 'New Jersey Department of Community Affairs',
  url: NJ_DCA_FDS_URL,
  hosts: ['fds.dca.nj.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nj.gov/nj/legal.html',
    sentence:
      'Local Government Ethics Law disclosures are public records under N.J.S.A. 40A:9-22.6; reads only the public search index grid in memory and never opens CAPTCHA-protected disclosure statements.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Streams paginated ASP.NET WebForms search results from the NJ Local Finance Board FDS index strictly in memory for elected municipal mayors/councils/township committees, county commissioners and row officers, and fire district commissioners, dropping appointed boards, authorities, legal counsel, and duplicate amended filings.',
};

const MAX_BYTES = 4_000_000;
const PAGE_SIZE = 25;
const MAX_PAGES_PER_QUERY = 250;
const IsoDateSchema = z.iso.date();

const DEFAULT_AGENCY_QUERIES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const SHOWING_RE = /Showing\s+Records\s+(\d+)\s+to\s+(\d+)\s+of\s+([\d,]+)/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former)\b/iu;

const APPOINTED_OR_NON_ELECTED_RE =
  /\b(?:corporation\s+coun(?:cil|sel)|municipal\s+attorney|township\s+attorney|borough\s+attorney|city\s+attorney|county\s+counsel|solicitor|prosecutor|planning\s+board|zoning\s+board|land\s+use\s+board|board\s+of\s+adjustment|housing\s+authority|parking\s+authority|utilities\s+authority|sewerage\s+authority|water\s+authority|redevelopment\s+authority|improvement\s+authority|municipal\s+authority|recreation\s+commission|environmental\s+commission|historic\s+preservation|shade\s+tree|library\s+board|board\s+of\s+health|chief\s+of\s+police|fire\s+chief|business\s+administrator|municipal\s+clerk|township\s+clerk|borough\s+clerk|city\s+clerk|chief\s+financial\s+officer|tax\s+collector|tax\s+assessor|engineer|auditor|construction\s+official|judge|magistrate|manager|superintendent|director|secretary|treasurer|inspector)\b/iu;

export type NjFdsGridRecord = {
  readonly name: string;
  readonly agency: string;
  readonly board: string;
  readonly position: string;
  readonly year: number;
};

export type NjFdsPageParse = {
  readonly records: readonly NjFdsGridRecord[];
  readonly hiddenFields: Readonly<Record<string, string>>;
  readonly showing: { readonly start: number; readonly end: number; readonly total: number } | null;
  readonly maxPage: number;
};

type ClassifiedNjOffice = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly county: string | null;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly maxSeats: number;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Extracts ASP.NET hidden form fields needed for WebForms postback pagination. */
export function extractWebFormsHiddenFields(html: string): Record<string, string> {
  const $ = load(html);
  const fields: Record<string, string> = {};
  for (const el of $('input[type="hidden"][name]').toArray()) {
    const name = $(el).attr('name');
    if (!name) continue;
    fields[name] = $(el).attr('value') ?? '';
  }
  return fields;
}

function normalizeFilerName(raw: string): string {
  const stripped = words(raw)
    .replace(/\s*\((?:Amended|Amendment|Original|Corrected|Initial)\)\s*/giu, ' ')
    .trim();
  const comma = /^([^,]+),\s*([^,]+)$/u.exec(stripped);
  if (comma !== null && !/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(comma[2] ?? '')) {
    return words(`${comma[2] ?? ''} ${comma[1] ?? ''}`);
  }
  return words(stripped);
}

function parseNjUnit(agency: string): { readonly name: string; readonly kind: DirectoryUnitKind } {
  const cleaned = words(agency);
  if (/\bCounty\b/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/\bCounty(?:\s+of)?\b/iu, '').replace(/^of\s+/iu, '')),
      kind: 'county',
    };
  }
  if (/\bTownship\b/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/\s+Township$/iu, '').replace(/^Township\s+of\s+/iu, '')),
      kind: 'township',
    };
  }
  if (/\bBorough\b/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/\s+Borough$/iu, '').replace(/^Borough\s+of\s+/iu, '')),
      kind: 'borough',
    };
  }
  if (/\bCity\b/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/\s+City$/iu, '').replace(/^City\s+of\s+/iu, '')),
      kind: 'city',
    };
  }
  if (/\bVillage\b/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/\s+Village$/iu, '').replace(/^Village\s+of\s+/iu, '')),
      kind: 'village',
    };
  }
  if (/\bTown\b/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/\s+Town$/iu, '').replace(/^Town\s+of\s+/iu, '')),
      kind: 'town',
    };
  }
  return { name: cleaned, kind: 'municipality' };
}

function extractFireDistrictLabel(agencyName: string, board: string, position: string): string {
  const combined = `${board} ${position}`;
  const numMatch =
    /\b(?:Fire\s+)?(?:District|Dist\.?|FD)\s*(?:No\.?|Number|#)?\s*(\d{1,2})\b/iu.exec(combined) ??
    /#\s*(\d{1,2})\b/u.exec(combined);
  if (numMatch !== null) {
    return `${agencyName} Fire District No. ${numMatch[1] ?? ''}`;
  }
  const cleanedBoard = words(board);
  if (/\bFire\b/iu.test(cleanedBoard)) {
    return cleanedBoard.toLowerCase().includes(agencyName.toLowerCase())
      ? cleanedBoard
      : `${agencyName} ${cleanedBoard}`;
  }
  return `${agencyName} Fire District`;
}

/** Classifies a single NJ Local Finance Board FDS grid row into an elected office, or null to exclude. */
export function classifyNjFdsRecord(record: NjFdsGridRecord): ClassifiedNjOffice | null {
  const agency = words(record.agency);
  const board = words(record.board);
  const position = words(record.position);
  if (agency === '' || position === '') return null;

  const combined = `${board} ${position}`;

  // Reject appointed authorities, planning/zoning boards, legal counsel, and municipal staff.
  if (APPOINTED_OR_NON_ELECTED_RE.test(combined)) return null;
  if (/\bAuthority\b/iu.test(agency) || /\bAuthority\b/iu.test(board)) return null;
  if (/\bSchool\b/iu.test(board) || /\bBoard\s+of\s+Education\b/iu.test(board)) return null;

  const unit = parseNjUnit(agency);

  // Fire districts (often listed under their parent municipality).
  if (
    (/\bFire\b/iu.test(board) ||
      /\bFire\s+District\b/iu.test(position) ||
      /\bFire\s+Comm?is+ioner\b/iu.test(position)) &&
    /\bComm?is+ioner\b/iu.test(position)
  ) {
    return {
      unitName: extractFireDistrictLabel(unit.name, board, position),
      unitKind: 'special_district',
      county: null,
      officeTitle: 'Fire Commissioner',
      bodyName: 'Board of Fire Commissioners',
      maxSeats: 5,
    };
  }

  // County elected offices.
  if (unit.kind === 'county') {
    if (/\b(?:County\s+)?Executive\b/iu.test(position)) {
      return {
        unitName: unit.name,
        unitKind: 'county',
        county: unit.name,
        officeTitle: 'County Executive',
        bodyName: null,
        maxSeats: 1,
      };
    }
    if (/\bSheriff\b/iu.test(position) && !/\b(?:Under|Deputy|Assistant)\b/iu.test(position)) {
      return {
        unitName: unit.name,
        unitKind: 'county',
        county: unit.name,
        officeTitle: 'Sheriff',
        bodyName: null,
        maxSeats: 1,
      };
    }
    if (/\bSurrogate\b/iu.test(position) && !/\b(?:Deputy|Assistant)\b/iu.test(position)) {
      return {
        unitName: unit.name,
        unitKind: 'county',
        county: unit.name,
        officeTitle: 'Surrogate',
        bodyName: null,
        maxSeats: 1,
      };
    }
    if (/\bCounty\s+Clerk\b/iu.test(position) && !/\b(?:Deputy|Assistant)\b/iu.test(position)) {
      return {
        unitName: unit.name,
        unitKind: 'county',
        county: unit.name,
        officeTitle: 'County Clerk',
        bodyName: null,
        maxSeats: 1,
      };
    }
    if (
      /\bRegister\s+of\s+Deeds\b/iu.test(position) &&
      !/\b(?:Deputy|Assistant)\b/iu.test(position)
    ) {
      return {
        unitName: unit.name,
        unitKind: 'county',
        county: unit.name,
        officeTitle: 'Register of Deeds and Mortgages',
        bodyName: null,
        maxSeats: 1,
      };
    }
    if (
      /\b(?:County\s+Commissioners?|Freeholders?|Chosen\s+Freeholders?|Commissioner(?:\s+Director|\s+Deputy\s+Director)?)\b/iu.test(
        position,
      ) &&
      (board === '' || /\b(?:Commissioners?|Freeholders?|Governing\s+Body)\b/iu.test(board))
    ) {
      return {
        unitName: unit.name,
        unitKind: 'county',
        county: unit.name,
        officeTitle: 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        maxSeats: 9,
      };
    }
    return null;
  }

  // Municipal Mayor (excluding Deputy Mayor / Mayor Pro Tem handled as council members below).
  if (
    /^Mayor$/iu.test(position) ||
    (/\bMayor\b/iu.test(position) &&
      !/\b(?:Deputy|Vice|Acting|Pro\s+Tem|Assistant)\b/iu.test(position) &&
      (board === '' ||
        /\b(?:Governing\s+Body|Mayor|Council|Township\s+Committee|Commission|Borough|City|Town|Village)\b/iu.test(
          board,
        )))
  ) {
    return {
      unitName: unit.name,
      unitKind: unit.kind,
      county: null,
      officeTitle: 'Mayor',
      bodyName: null,
      maxSeats: 1,
    };
  }

  // Township Committee.
  if (
    /\b(?:Township\s+Committee|Committeeman|Committeewoman|Committee\s+Member|Committee\s+Person)\b/iu.test(
      combined,
    ) &&
    !/\b(?:Advisory|Subcommittee|Republican|Democratic)\b/iu.test(combined)
  ) {
    return {
      unitName: unit.name,
      unitKind: unit.kind === 'municipality' ? 'township' : unit.kind,
      county: null,
      officeTitle: 'Township Committee Member',
      bodyName: 'Township Committee',
      maxSeats: 5,
    };
  }

  // Municipal Council / Board of Commissioners / Aldermen.
  if (
    /\b(?:Council\s*Member|Councilman|Councilwoman|Councilperson|Council\s+President|Deputy\s+Mayor|Alderman|Alderwoman|Board\s+of\s+Commissioners|Municipal\s+Commissioner|Commissioner)\b/iu.test(
      position,
    ) &&
    (board === '' ||
      /\b(?:Governing\s+Body|Council|Board\s+of\s+Commissioners|Commission|Aldermen|Mayor\s*(?:&|and)\s*Council)\b/iu.test(
        board,
      ))
  ) {
    return {
      unitName: unit.name,
      unitKind: unit.kind,
      county: null,
      officeTitle: 'Council Member',
      bodyName: 'Municipal Council',
      maxSeats: 9,
    };
  }

  return null;
}

/** Parses one HTML page returned by the NJ DCA FDS search grid. */
export function parseNjFdsSearchHtml(html: string, fallbackYear: number): NjFdsPageParse {
  const $ = load(html);
  const hiddenFields = extractWebFormsHiddenFields(html);

  const pageText = words($.text());
  const showMatch = SHOWING_RE.exec(pageText);
  const showing =
    showMatch !== null
      ? {
          start: Number(showMatch[1]),
          end: Number(showMatch[2]),
          total: Number((showMatch[3] ?? '0').replace(/,/gu, '')),
        }
      : null;

  const table = $(
    '#ContentPlaceHolder1_gvFDSSearch, table[id*="gvFDSSearch"], table.gridview',
  ).first();
  if (table.length === 0) {
    return { records: [], hiddenFields, showing, maxPage: 1 };
  }

  const rows = table.find('tr').toArray();
  if (rows.length < 2) {
    return { records: [], hiddenFields, showing, maxPage: 1 };
  }

  const headerCells = $(rows[0])
    .find('th, td')
    .toArray()
    .map((el) => words($(el).text()).toLowerCase());

  const findCol = (patterns: readonly RegExp[]): number =>
    headerCells.findIndex((h) => patterns.some((re) => re.test(h)));

  const nameCol = findCol([/\bname\b/u, /\bofficial\b/u, /\bfiler\b/u]);
  const agencyCol = findCol([/\bagency\b/u, /\bmunicipality\b/u, /\blocal\s+gov/u, /\bcounty\b/u]);
  const boardCol = findCol([/\bboard\b/u, /\bbody\b/u, /\bdepartment\b/u, /\bentity\b/u]);
  const positionCol = findCol([/\bposition\b/u, /\btitle\b/u, /\boffice\b/u]);
  const yearCol = findCol([/\byear\b/u]);

  const records: NjFdsGridRecord[] = [];
  let maxPage = showing !== null ? Math.max(1, Math.ceil(showing.total / PAGE_SIZE)) : 1;

  for (const tr of rows.slice(1)) {
    const rowEl = $(tr);
    // Detect pager row links (`Page$2`, `Page$3`, ...).
    const pagerLinks = rowEl.find('a[href*="Page$"]').toArray();
    if (pagerLinks.length > 0) {
      for (const a of pagerLinks) {
        const href = $(a).attr('href') ?? '';
        const m = /Page\$(\d+)/u.exec(href);
        if (m !== null) maxPage = Math.max(maxPage, Number(m[1]));
      }
      continue;
    }

    const cells = rowEl
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length < 3) continue;

    const rawName = cells[nameCol >= 0 ? nameCol : 0] ?? '';
    const rawAgency = cells[agencyCol >= 0 ? agencyCol : 1] ?? '';
    const rawBoard = boardCol >= 0 ? (cells[boardCol] ?? '') : '';
    const rawPosition = cells[positionCol >= 0 ? positionCol : Math.min(3, cells.length - 1)] ?? '';
    const rawYear = yearCol >= 0 ? (cells[yearCol] ?? '') : '';
    const parsedYear = /^\d{4}$/u.test(rawYear) ? Number(rawYear) : fallbackYear;

    if (rawName === '' || rawAgency === '') continue;
    records.push({
      name: normalizeFilerName(rawName),
      agency: rawAgency,
      board: rawBoard,
      position: rawPosition,
      year: parsedYear,
    });
  }

  return { records, hiddenFields, showing, maxPage };
}

/**
 * Deduplicates and validates collected NJ FDS records into `DirectoryRow` entries.
 * Enforces per-office seat caps (holding any over-capacity body cleanly).
 */
export function buildNjFdsDirectoryRows(
  records: readonly NjFdsGridRecord[],
  opts: { readonly sourceUrl: string; readonly readOn: string; readonly filingYear: number },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return { rows: [], unread: [] };

  const asOf = `${String(opts.filingYear)}-04-30`;
  const grouped = new Map<
    string,
    {
      readonly office: ClassifiedNjOffice;
      readonly members: Map<string, { readonly name: string; readonly row: DirectoryRow }>;
    }
  >();
  const unread: string[] = [];

  for (const record of records) {
    if (record.year !== opts.filingYear) continue;
    const classified = classifyNjFdsRecord(record);
    if (classified === null) continue;

    if (BLOCKED_NAME_RE.test(record.name)) {
      unread.push(`NJ FDS ${classified.unitName} ${classified.officeTitle}: skipped placeholder`);
      continue;
    }

    const holder = holderName(record.name);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(record.name, holder)
    ) {
      unread.push(`NJ FDS ${classified.unitName} ${classified.officeTitle}: unparsed name`);
      continue;
    }

    const groupKey = [
      classified.unitKind,
      classified.unitName.toLowerCase(),
      classified.officeTitle.toLowerCase(),
    ].join('|');

    let group = grouped.get(groupKey);
    if (group === undefined) {
      group = { office: classified, members: new Map() };
      grouped.set(groupKey, group);
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (group.members.has(personId)) continue;

    group.members.set(personId, {
      name: holder.full,
      row: directoryRow({
        directory: NJ_DCA_FDS.key,
        unit: {
          state: 'NJ',
          name: classified.unitName,
          kind: classified.unitKind,
          county: classified.county,
        },
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${classified.unitName} | ${classified.officeTitle} | ${holder.full} | ${String(opts.filingYear)}`,
        ),
        readOn: opts.readOn,
        asOf,
      }),
    });
  }

  const out: DirectoryRow[] = [];
  for (const group of grouped.values()) {
    if (group.members.size > group.office.maxSeats) {
      unread.push(
        `NJ FDS ${group.office.unitName} ${group.office.officeTitle}: held oversized group (${String(group.members.size)} > ${String(group.office.maxSeats)})`,
      );
      continue;
    }
    for (const entry of group.members.values()) {
      out.push(entry.row);
    }
  }

  out.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  return { rows: out, unread };
}

function buildPostForm(
  hiddenFields: Readonly<Record<string, string>>,
  extra: Readonly<Record<string, string>>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(hiddenFields)) {
    params.set(key, value);
  }
  for (const [key, value] of Object.entries(extra)) {
    params.set(key, value);
  }
  return params.toString();
}

type StreamHtmlOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly html: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamHtml(
  ctx: RunContext,
  url: string,
  formBody?: string,
): Promise<StreamHtmlOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NJ',
      maxBytes: MAX_BYTES,
      transientStream: true,
      ...(formBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(formBody, 'utf8'),
          }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, html: Buffer.concat(chunks).toString('utf8') };
}

export const FILING_YEAR_ROLLOVER_MIN_SHARE = 0.8;

/** Returns true when the prior filing year should be retained because the new year has fewer than 80% as many filers. */
export function shouldKeepPriorFilingYear(currentCount: number, priorCount: number): boolean {
  return priorCount > 0 && currentCount < priorCount * FILING_YEAR_ROLLOVER_MIN_SHARE;
}

export type NjDcaFdsOptions = {
  /** Target disclosure filing year (defaults to `ctx.today` year, falling back to prior year until >=80% populated). */
  readonly filingYear?: number;
  /** Agency search prefix queries (defaults to A–Z). */
  readonly agencyQueries?: readonly string[];
  /** Upper bound on pages read per agency query. */
  readonly maxPagesPerQuery?: number;
};

async function readNjDcaFdsYear(
  ctx: RunContext,
  initialHidden: Record<string, string>,
  filingYear: number,
  queries: readonly string[],
  maxPages: number,
): Promise<{
  readonly hidden: Record<string, string>;
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unreadLines: string[];
  readonly refused: string[];
  readonly failed: string[];
  readonly documents: number;
}> {
  let hidden = initialHidden;
  let documents = 0;
  const collected: NjFdsGridRecord[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];

  for (const agencyQuery of queries) {
    const searchBody = buildPostForm(hidden, {
      ctl00$ContentPlaceHolder1$txtAgency: agencyQuery,
      ctl00$ContentPlaceHolder1$ddYear: String(filingYear),
      ctl00$ContentPlaceHolder1$btnSearch: 'Search',
    });
    const firstPage = await streamHtml(ctx, NJ_DCA_FDS_URL, searchBody);
    if (firstPage.kind === 'refused') {
      refused.push(NJ_DCA_FDS_URL);
      break;
    }
    if (firstPage.kind === 'deferred') break;
    if (firstPage.kind === 'fetch_error') {
      failed.push(`${NJ_DCA_FDS_URL}#agency=${encodeURIComponent(agencyQuery)}`);
      continue;
    }
    documents += 1;

    const parsedFirst = parseNjFdsSearchHtml(firstPage.html, filingYear);
    if (parsedFirst.hiddenFields['__VIEWSTATE']) {
      hidden = parsedFirst.hiddenFields;
    }
    collected.push(...parsedFirst.records);

    const expectedTotal = parsedFirst.showing?.total ?? parsedFirst.records.length;
    const totalPages = Math.min(parsedFirst.maxPage, maxPages);
    let queryCount = parsedFirst.records.length;
    let queryStopped = false;

    for (let page = 2; page <= totalPages; page += 1) {
      const pageBody = buildPostForm(hidden, {
        __EVENTTARGET: 'ctl00$ContentPlaceHolder1$gvFDSSearch',
        __EVENTARGUMENT: `Page$${String(page)}`,
        ctl00$ContentPlaceHolder1$txtAgency: agencyQuery,
        ctl00$ContentPlaceHolder1$ddYear: String(filingYear),
      });
      const nextRes = await streamHtml(ctx, NJ_DCA_FDS_URL, pageBody);
      if (nextRes.kind === 'refused') {
        refused.push(NJ_DCA_FDS_URL);
        queryStopped = true;
        break;
      }
      if (nextRes.kind === 'deferred') {
        queryStopped = true;
        break;
      }
      if (nextRes.kind === 'fetch_error') {
        failed.push(
          `${NJ_DCA_FDS_URL}#agency=${encodeURIComponent(agencyQuery)}&page=${String(page)}`,
        );
        break;
      }
      documents += 1;

      const parsedPage = parseNjFdsSearchHtml(nextRes.html, filingYear);
      if (parsedPage.hiddenFields['__VIEWSTATE']) {
        hidden = parsedPage.hiddenFields;
      }
      if (parsedPage.records.length === 0) break;
      collected.push(...parsedPage.records);
      queryCount += parsedPage.records.length;
    }

    if (expectedTotal > 0 && queryCount < expectedTotal && totalPages < parsedFirst.maxPage) {
      unreadLines.push(
        `NJ FDS query "${agencyQuery}": read ${String(queryCount)} of ${String(expectedTotal)} records`,
      );
    }
    if (queryStopped) break;
  }

  const built = buildNjFdsDirectoryRows(collected, {
    sourceUrl: NJ_DCA_FDS_URL,
    readOn: ctx.today,
    filingYear,
  });
  const cleaned = cleanRows(built.rows);
  return {
    hidden,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unreadLines: [...unreadLines, ...built.unread],
    refused,
    failed,
    documents,
  };
}

/**
 * Streams paginated NJ Local Finance Board Financial Disclosure search results in memory.
 * Verifies pagination totals via the grid's "Showing Records" banner and never opens statement links.
 */
export async function readNjDcaFds(
  ctx: RunContext,
  options: NjDcaFdsOptions = {},
): Promise<DirectoryRead> {
  const directory = NJ_DCA_FDS.key;
  const currentYear = options.filingYear ?? Number(ctx.today.slice(0, 4));
  const queries = options.agencyQueries ?? DEFAULT_AGENCY_QUERIES;
  const maxPages = options.maxPagesPerQuery ?? MAX_PAGES_PER_QUERY;

  const landing = await streamHtml(ctx, NJ_DCA_FDS_URL);
  if (landing.kind !== 'ok') return readFailure(directory, landing);

  const initialHidden = extractWebFormsHiddenFields(landing.html);
  if (!initialHidden['__VIEWSTATE']) {
    return { kind: 'format', directory, url: NJ_DCA_FDS_URL };
  }

  const primary = await readNjDcaFdsYear(ctx, initialHidden, currentYear, queries, maxPages);
  let chosen = primary;
  let totalDocuments = 1 + primary.documents;
  let allRefused = primary.refused;
  let allFailed = primary.failed;

  // On calendar rollover, keep reading the prior filing year until the new year has at least 80% as many filers.
  if (options.filingYear === undefined && primary.refused.length === 0) {
    const prior = await readNjDcaFdsYear(ctx, primary.hidden, currentYear - 1, queries, maxPages);
    totalDocuments += prior.documents;
    if (shouldKeepPriorFilingYear(primary.rows.length, prior.rows.length)) {
      chosen = prior;
      allRefused = prior.refused;
      allFailed = prior.failed;
    }
  }

  if (chosen.rows.length === 0) {
    return allRefused.length > 0
      ? { kind: 'refused', directory, url: NJ_DCA_FDS_URL, status: 403 }
      : { kind: 'format', directory, url: NJ_DCA_FDS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: chosen.rows,
    counts: countsOf(chosen.rows, totalDocuments, chosen.droppedContact, chosen.unreadLines.length),
    refused: allRefused,
    failed: allFailed,
    unreadLines: chosen.unreadLines,
  };
}
