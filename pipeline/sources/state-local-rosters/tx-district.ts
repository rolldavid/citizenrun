// Texas district judges from the live Office of Court Administration register
// (`card.txcourts.gov/ajrdata.aspx`), reconciled court by court against certified
// Texas election canvass winners, last good stored rows, and two agreeing daily reads.
import { BResultSchema, SafeUrlSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  readRosterState,
  StoredDirectoriesSchema,
  type DirectoryHolder,
} from '../../stages/local/state.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../../stages/shared/office-ref.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { txCourtFile, txCourtName, txDistrictCourtPeriod, txSurnameKey } from './tx-courts.ts';
import type { PdfItem } from './va.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const TX_DISTRICT = 'tx-oca-district-judges';
export const txDistrictUrl = 'https://card.txcourts.gov/ajrdata.aspx';
export const TX_CANVASS_URL_PREFIX = 'https://results.texas-election.com/';
export const TX_SOS_CANVASS_2026_URL =
  'https://www.sos.texas.gov/sites/default/files/form-library/documents/governor-statement-of-canvass-nov-3-2026-general-elec.pdf';
export const TX_CANVASS_HANDOVER_DAYS = 60;
/** Minimum numbered district courts expected from a statewide Texas SOS Statement of Canvass PDF. */
export const TX_SOS_CANVASS_MIN_COURTS = 200;
const TX_DISTRICT_PENDING_KEY = 'pipeline-state/local-rosters/TX/tx-district-pending.json';

/** Raised when a fetched Texas Secretary of State Statement of Canvass PDF fails to parse. */
export class TxCanvassFormatError extends Error {
  override readonly name = 'TxCanvassFormatError';
  readonly sourceUrl: string;
  readonly courtsFound: number;
  readonly minCourts: number;

  constructor(message: string, sourceUrl: string, courtsFound: number, minCourts: number) {
    super(message);
    this.sourceUrl = sourceUrl;
    this.courtsFound = courtsFound;
    this.minCourts = minCourts;
  }
}

export function txDistrictOrdinal(id: string): string {
  const suffix = /1[123]$/u.test(id)
    ? 'th'
    : id.endsWith('1')
      ? 'st'
      : id.endsWith('2')
        ? 'nd'
        : id.endsWith('3')
          ? 'rd'
          : 'th';
  return id + suffix;
}

export function txDistrictSeatLabel(id: string): string {
  return `${txDistrictOrdinal(id)} District Court`;
}

export function txDistrictId(seat: string, county?: string): string | null {
  const trimmed = words(seat);
  if (/^1-?A\s+District\s+Court$/iu.test(trimmed)) return '1-a';
  if (/^(?:2nd|Second)\s+25th\s+District\s+Court$/iu.test(trimmed)) return 'second-25';

  const crim = /^Criminal\s+District\s+Court(?:\s+No\.?\s*([1-7]))?$/iu.exec(trimmed);
  if (crim) {
    const countyNorm = county ? words(county).toLowerCase() : '';
    const num = crim[1] ? Number(crim[1]) : null;
    if (countyNorm === 'dallas') {
      if (num === null || num === 1) return 'criminal-of-dallas-county';
      if (num >= 2 && num <= 7) return `dallas-county-criminal-no-${String(num)}`;
      return null;
    }
    if (countyNorm === 'tarrant') {
      if (num !== null && num >= 1 && num <= 4) return `tarrant-county-criminal-no-${String(num)}`;
      return null;
    }
    if (countyNorm === 'el paso') {
      if (num === null || num === 1) return 'el-paso-county-criminal-no-1';
      return null;
    }
    if (countyNorm === 'jefferson') {
      if (num === null || num === 1) return 'criminal-of-jefferson-county';
      return null;
    }
    return null;
  }

  const m = /^([1-9]\d{0,2})(st|nd|rd|th) District Court$/u.exec(trimmed);
  const id = m?.[1];
  if (!id) return null;
  return txDistrictOrdinal(id) === id + (m[2] ?? '') ? id : null;
}

/** Expected template office title and optional multi-county district key for a Texas district court id. */
export function txDistrictOfficeSpec(
  id: string,
  seat: string,
): { readonly title: string; readonly districtKey: string | null } {
  if (id === '1-a') {
    return {
      title: 'District Judge, Judicial District 1-A',
      districtKey: 'county_union:TX:judicial-district-1-a',
    };
  }
  if (id === 'second-25') {
    return {
      title: 'District Judge, Second 25th Judicial District',
      districtKey: 'county_union:TX:judicial-district-25',
    };
  }
  if (id === 'criminal-of-dallas-county') {
    return {
      title: 'District Judge, Criminal Judicial District of Dallas County',
      districtKey: 'county_union:TX:dallas-county',
    };
  }
  const dallasCrim = /^dallas-county-criminal-no-([2-7])$/u.exec(id);
  if (dallasCrim?.[1]) {
    return {
      title: `District Judge, Dallas County Criminal Judicial District No. ${dallasCrim[1]}`,
      districtKey: 'county_union:TX:dallas-county',
    };
  }
  if (id === 'el-paso-county-criminal-no-1') {
    return {
      title: 'District Judge, El Paso County Criminal Judicial District No. 1',
      districtKey: 'county_union:TX:el-paso-county',
    };
  }
  const tarrantCrim = /^tarrant-county-criminal-no-([1-4])$/u.exec(id);
  if (tarrantCrim?.[1]) {
    return {
      title: `District Judge, Tarrant County Criminal Judicial District No. ${tarrantCrim[1]}`,
      districtKey: 'county_union:TX:tarrant-county',
    };
  }
  if (id === 'criminal-of-jefferson-county') {
    return {
      title: 'District Judge, Criminal Judicial District of Jefferson County',
      districtKey: 'county_union:TX:jefferson-county',
    };
  }
  return {
    title: 'District Judge, ' + seat.replace(' District Court', ' Judicial District'),
    districtKey: 'county_union:TX:judicial-district-' + id,
  };
}

export function txDistrictQuote(seat: string, county: string, name: string) {
  return ['District', seat, county, name, 'Judge'].join(' … ');
}

export function txDistrictCanvassQuote(
  seat: string,
  county: string,
  name: string,
  electionDate: string,
) {
  return ['District', seat, county, name, 'Judge', `canvass ${electionDate}`].join(' … ');
}

export function isTxDistrictCanvassUrl(url: string): boolean {
  if (!SafeUrlSchema.safeParse(url).success) return false;
  if (url.startsWith(TX_CANVASS_URL_PREFIX)) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol !== 'https:' || (host !== 'www.sos.texas.gov' && host !== 'sos.texas.gov')) {
    return false;
  }
  const pathname = parsed.pathname.toLowerCase();
  return (
    (pathname.startsWith('/sites/default/files/') || pathname.startsWith('/elections/')) &&
    pathname.endsWith('.pdf') &&
    pathname.includes('canvass')
  );
}

/** True when a Texas OCA register name cell explicitly declares the seat vacant. */
export function isTxVacantName(value: string): boolean {
  return /^(?:position\s+)?vacan(?:t|cy)$/iu.test(words(value));
}

/** True when `today` lies within `windowDays` (default 60) on or after `termStart`. */
export function isWithinTxCanvassHandoverWindow(
  today: string,
  termStart: string,
  windowDays = TX_CANVASS_HANDOVER_DAYS,
): boolean {
  const todayMs = Date.parse(`${today}T00:00:00.000Z`);
  const startMs = Date.parse(`${termStart}T00:00:00.000Z`);
  if (!Number.isFinite(todayMs) || !Number.isFinite(startMs)) return false;
  const elapsed = (todayMs - startMs) / 86_400_000;
  return elapsed >= 0 && elapsed <= windowDays;
}

export function txJudgeTable(html: string) {
  const $ = load(html),
    tables = $('[id="tblSearchResults"]');
  if (tables.length !== 1) return null;
  const rows: string[][] = [];
  for (const [i, tr] of tables.find('tr').toArray().entries()) {
    const cells = $(tr).children('td');
    if (cells.length !== 8) return null;
    const fields = cells
      .slice(0, 5)
      .toArray()
      .map((cell) => words($(cell).text()));
    if (i === 0) {
      if (fields.join('|') !== 'Court Type|Court|County|Name|Title') return null;
      continue;
    }
    rows.push(fields);
  }
  return rows;
}

export type TxDistrictCanvassWinner = {
  readonly districtId: string;
  readonly electionDate: string;
  /** Date the winner takes office (`YYYY-01-01` following a November general election). */
  readonly termStart: string;
  readonly winnerName: string;
  readonly losers?: readonly string[];
  readonly sourceUrl: string;
  readonly county?: string;
};

export type TxDistrictPendingObservation = {
  readonly seat: string;
  readonly county: string;
  readonly name: string;
  readonly surname: string;
  readonly readOn: string;
  readonly vacant?: boolean | undefined;
};

const PendingObservationSchema = z.strictObject({
  seat: z.string().min(1).max(100),
  county: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  surname: z.string().min(1).max(100),
  readOn: z.iso.date(),
  vacant: z.boolean().optional(),
});

const PendingStateSchema = z.strictObject({
  entries: z.record(z.string(), PendingObservationSchema),
});

type LiveCourtEntry =
  | {
      readonly status: 'ok';
      readonly id: string;
      readonly seat: string;
      readonly county: string;
      readonly rawName: string;
      readonly holder: HolderName;
      readonly surname: string;
    }
  | {
      readonly status: 'vacant';
      readonly id: string;
      readonly seat: string;
      readonly county: string;
      readonly rawName: string;
    }
  | { readonly status: 'error' };

/**
 * Parses live OCA register rows strictly to `Court Type = District` and `Title = Judge`
 * (excluding Associate Judge, Visiting Judge, Senior Judge, etc.). Multi-county rows naming
 * the same judge deduplicate cleanly; explicit `Position Vacant` entries carry `'vacant'` status
 * with their court/county preserved; conflicting or unparseable rows error only their single court.
 */
export function txLiveDistrictJudges(html: string): {
  readonly courts: Map<string, LiveCourtEntry>;
  readonly liveCount: number;
} | null {
  const source = txJudgeTable(html);
  if (!source) return null;
  const courts = new Map<string, LiveCourtEntry>();
  for (const fields of source) {
    const [type, seat, county, value, title] = fields;
    if (type !== 'District' || title !== 'Judge' || !seat) continue;
    const id = txDistrictId(seat, county);
    if (!id) continue;
    if (county && value && isTxVacantName(value)) {
      const existing = courts.get(id);
      if (existing !== undefined) {
        if (existing.status === 'vacant') continue;
        courts.set(id, { status: 'error' });
        continue;
      }
      courts.set(id, { status: 'vacant', id, seat, county, rawName: value });
      continue;
    }
    const holder = value ? txCourtName(value) : null;
    const surname = holder ? txSurnameKey(holder.full) : null;
    if (!county || !holder || !surname || !value) {
      courts.set(id, { status: 'error' });
      continue;
    }
    const existing = courts.get(id);
    if (existing !== undefined) {
      if (existing.status === 'ok' && existing.surname === surname) {
        continue;
      }
      courts.set(id, { status: 'error' });
      continue;
    }
    courts.set(id, {
      status: 'ok',
      id,
      seat,
      county,
      rawName: value,
      holder,
      surname,
    });
  }
  return { courts, liveCount: courts.size };
}

function parseCanvassHolder(rawName: string): HolderName | null {
  const cleaned = words(rawName).replaceAll('’', "'");
  const strict = txCourtName(cleaned);
  if (strict) return strict;
  const parsed = holderName(cleaned);
  return parsed?.first && parsed.last ? parsed : null;
}

export function txDistrictTermStartForElection(electionDate: string): string | null {
  const match = /^(\d{4})-11-\d{2}$/u.exec(electionDate);
  if (!match?.[1]) return null;
  return `${String(Number(match[1]) + 1)}-01-01`;
}

export type ReconcileTexasDistrictInput = {
  readonly html: string;
  readonly today: string;
  readonly previous?: readonly DirectoryRow[] | undefined;
  readonly pending?: ReadonlyMap<string, TxDistrictPendingObservation> | undefined;
  readonly canvass?: ReadonlyMap<string, TxDistrictCanvassWinner> | undefined;
};

export type ReconcileTexasDistrictResult = {
  readonly rows: readonly DirectoryRow[];
  readonly nextPending: Map<string, TxDistrictPendingObservation>;
  readonly courtErrors: number;
  readonly vacantCourts: number;
  readonly liveCount: number;
  readonly replacedFromCanvass: number;
  readonly preservedPrevious: number;
};

const CANVASS_OFFICIAL_RE = /\b(?:official|certified|statement\s+of\s+canvass|canvass)\b/iu;
const CANVASS_UNOFFICIAL_RE = /\bunofficial\b/iu;

const CANVASS_MONTH_NOV_RE =
  /\b(?:november|nov\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b|\b(20\d{2})\s+(?:november|nov\.?)\s+(\d{1,2})(?:st|nd|rd|th)?\b|\b11\/(\d{1,2})\/(20\d{2})\b|\b(20\d{2})-11-(\d{2})\b/iu;

const CANVASS_OTHER_CONTEST_RE =
  /^(?:united\s+states|u\.?\s*s\.?|governor|lieutenant\s+governor|attorney\s+general|comptroller|commissioner\b|railroad\s+commissioner|chief\s+justice|justice\b|judge,\s+court\s+of|presiding\s+judge|state\s+senator|state\s+representative|member,\s+state\s+board|criminal\s+district|district\s+attorney|district\s+clerk|county\b|proposition\b)/iu;

const CANVASS_TOTAL_OR_BOILERPLATE_RE =
  /^(?:total(?:\s+votes)?|race\s+total|contest\s+total|statewide\s+total|votes\s+cast|undervotes?|overvotes?|write[- ]in|total\s+write[- ]in|scattering|registered\s+voters|ballots?\s+cast|turnout|precincts?\s+reporting|candidate\b|party\b|early\s+voting|election\s+day|mail\b|provisional|page\s+\d+|run\s+date|printed\b|official\b|statement\s+of\s+canvass|canvass\b|governor'?s\s+statement)/iu;

const CANVASS_NON_CANDIDATE_NAME_RE =
  /\b(?:total|county|precinct|ballots?|voters?|write[- ]in|undervotes?|overvotes?|turnout|district|judge|court|election|page|early|mail|provisional|canvass|official|statement)\b/iu;

const CANVASS_PARTY_PREFIX_RE =
  /^(?:REP|DEM|LIB|GRN|IND|WRI|REPUBLICAN|DEMOCRAT(?:IC)?|LIBERTARIAN|GREEN|INDEPENDENT|WRITE[- ]?IN)\s+/iu;

const CANVASS_PARTY_SUFFIX_RE =
  /\s*(?:\((?:REP|DEM|LIB|GRN|IND|WRI|R|D|L|G)\)|\b(?:REP|DEM|LIB|GRN|IND|WRI|REPUBLICAN|DEMOCRAT(?:IC)?|LIBERTARIAN|GREEN|INDEPENDENT|WRITE[- ]?IN|R|D|L|G))$/iu;

const CANVASS_ROTATED_PARTY_RE =
  /^(?:REP|DEM|LIB|GRN|IND|WRI|REPUBLICAN|DEMOCRAT(?:IC)?|LIBERTARIAN|GREEN|INDEPENDENT|WRITE[- ]?IN|R|D|L|G)$/iu;

/** Positioned PDF text item with optional orientation metadata from the PDF page transform. */
export type TxCanvassPdfItem = PdfItem & {
  readonly rotated?: boolean;
};

/**
 * Extracts positioned text items from every page of a Texas Statement of Canvass PDF, preserving
 * whether each page or text run is rotated sideways (90°/270°).
 */
export async function txCanvassPdfPages(bytes: Uint8Array): Promise<TxCanvassPdfItem[][]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const pages: TxCanvassPdfItem[][] = [];
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n);
    const pageRotated = page.rotate === 90 || page.rotate === 270;
    const content = await page.getTextContent();
    const items: TxCanvassPdfItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = words(item.str);
      if (str === '') continue;
      const transform = item.transform as readonly number[];
      const a = transform[0] ?? 0;
      const b = transform[1] ?? 0;
      const itemRotated = pageRotated || Math.abs(b) > Math.abs(a);
      items.push({
        str,
        x: Math.round((transform[4] ?? 0) * 10) / 10,
        y: Math.round((transform[5] ?? 0) * 10) / 10,
        width: Math.round(item.width),
        ...(itemRotated ? { rotated: true } : {}),
      });
    }
    pages.push(items);
  }
  return pages;
}

function isRotatedCanvassPage(page: readonly TxCanvassPdfItem[]): boolean {
  if (page.some((item) => item.rotated === true)) return true;
  const officeHeader = page.find((item) => /^office\s+name$/iu.test(words(item.str)));
  if (officeHeader !== undefined) {
    const sameRowHeader = page.some(
      (item) =>
        item !== officeHeader &&
        /^(?:canvass|votes|percent|turnout)$/iu.test(words(item.str)) &&
        Math.abs(item.x - officeHeader.x) <= 8 &&
        Math.abs(item.y - officeHeader.y) >= 100,
    );
    if (sameRowHeader) return true;
  }
  return false;
}

function cleanCanvassCandidateName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s*\(I\)\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || CANVASS_NON_CANDIDATE_NAME_RE.test(cleaned)) return null;
  const holder = parseCanvassHolder(cleaned);
  if (!holder || txSurnameKey(cleaned) === null) return null;
  return cleaned;
}

/**
 * Parses positioned PDF pages from the Texas Secretary of State Statement of Canvass into numbered
 * district-court winners keyed by district number. Handles sideways (90°-rotated) tabular canvass
 * pages by column (`office`, `name`, `party`, `votes`, `registration`/`turnout`) as well as
 * portrait pages, carrying multi-line wrapped names and contests across page breaks.
 */
export function parseTxDistrictCanvassPages(
  pages: readonly (readonly TxCanvassPdfItem[])[],
  options: { readonly sourceUrl: string; readonly electionDate?: string },
): Map<string, TxDistrictCanvassWinner> {
  const out = new Map<string, TxDistrictCanvassWinner>();
  if (!isTxDistrictCanvassUrl(options.sourceUrl)) return out;

  const hasRotated = pages.some((page) => isRotatedCanvassPage(page));
  if (!hasRotated) {
    return parseTxDistrictCanvassText(txCanvassLinesFromPages(pages).join('\n'), options);
  }

  // Extract official certification marker and election date from all pages (including cover pages).
  const metadataLines: string[] = [];
  for (const page of pages) {
    if (isRotatedCanvassPage(page)) {
      const sorted = [...page].sort((a, b) => a.x - b.x || a.y - b.y);
      const headerItems = sorted.filter((item) => item.x < 155);
      for (const item of headerItems) metadataLines.push(item.str);
    } else {
      for (const line of txCanvassLinesFromPages([page])) metadataLines.push(line);
    }
  }
  const metadataText = metadataLines.join('\n');
  if (CANVASS_UNOFFICIAL_RE.test(metadataText) || !CANVASS_OFFICIAL_RE.test(metadataText)) {
    return out;
  }
  const electionDate = options.electionDate ?? extractNovElectionDate(metadataText);
  if (!electionDate) return out;
  const termStart = txDistrictTermStartForElection(electionDate);
  if (!termStart) return out;

  type CandidateDraft = {
    name: string;
    readonly votes: number;
    readonly pageIndex: number;
    readonly rowX: number;
  };
  let activeDistrict: string | null = null;
  let candidates: CandidateDraft[] = [];
  let lastCandidate: CandidateDraft | null = null;

  const flush = () => {
    if (activeDistrict === null || candidates.length === 0) {
      activeDistrict = null;
      candidates = [];
      lastCandidate = null;
      return;
    }
    const cleanedCandidates: { readonly name: string; readonly votes: number }[] = [];
    const seenNames = new Set<string>();
    let duplicate = false;
    for (const draft of candidates) {
      const cleanName = cleanCanvassCandidateName(draft.name);
      if (cleanName === null) continue;
      const norm = cleanName.toLowerCase();
      if (seenNames.has(norm)) {
        duplicate = true;
        break;
      }
      seenNames.add(norm);
      cleanedCandidates.push({ name: cleanName, votes: draft.votes });
    }
    if (!duplicate && cleanedCandidates.length > 0) {
      const ranked = [...cleanedCandidates].sort((a, b) => b.votes - a.votes);
      const top = ranked[0];
      const second = ranked[1];
      if (
        top !== undefined &&
        top.votes > 0 &&
        (second === undefined || top.votes > second.votes)
      ) {
        out.set(activeDistrict, {
          districtId: activeDistrict,
          electionDate,
          termStart,
          winnerName: top.name,
          losers: ranked.slice(1).map((c) => c.name),
          sourceUrl: options.sourceUrl,
        });
      }
    }
    activeDistrict = null;
    candidates = [];
    lastCandidate = null;
  };

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex += 1) {
    const page = pages[pageIndex];
    if (page === undefined || !isRotatedCanvassPage(page)) continue;

    // Group items by row coordinate (`x` increases top-to-bottom on 90°-rotated pages).
    const sorted = [...page].sort((a, b) => a.x - b.x || a.y - b.y);
    const rows: TxCanvassPdfItem[][] = [];
    for (const item of sorted) {
      const lastRow = rows.at(-1);
      const anchor = lastRow?.[0];
      if (lastRow !== undefined && anchor !== undefined && Math.abs(anchor.x - item.x) <= 3.5) {
        lastRow.push(item);
      } else {
        rows.push([item]);
      }
    }

    // Locate header row to establish column boundaries and body start dynamically.
    let headerBottomX = 155;
    let partyColMinY = 190;
    let votesColMinY = 260;
    let pctColMinY = 365;
    let regColMinY = 430;
    let turnoutColMinY = 520;
    for (const row of rows) {
      row.sort((a, b) => a.y - b.y);
      const officeCell = row.find((item) => /^office\s+name$/iu.test(words(item.str)));
      if (officeCell !== undefined) {
        headerBottomX = Math.max(headerBottomX, officeCell.x + 25);
        const votesCell = row.find((item) => /^(?:canvass|votes)$/iu.test(words(item.str)));
        const pctCell = row.find(
          (item) =>
            item !== votesCell && /^(?:canvass|percent)$/iu.test(words(item.str)) && item.y > 340,
        );
        const turnoutCell = row.find((item) => /^turnout$/iu.test(words(item.str)));
        if (votesCell !== undefined) votesColMinY = Math.max(220, votesCell.y - 35);
        if (pctCell !== undefined) pctColMinY = Math.max(votesColMinY + 50, pctCell.y - 15);
        if (turnoutCell !== undefined) {
          turnoutColMinY = Math.max(pctColMinY + 60, turnoutCell.y - 10);
          regColMinY = Math.max(pctColMinY + 45, turnoutColMinY - 95);
        }
        partyColMinY = Math.min(votesColMinY - 30, 190);
        break;
      }
    }

    for (const row of rows) {
      row.sort((a, b) => a.y - b.y);
      const rx = row[0]?.x ?? 0;
      if (rx < headerBottomX || rx > 800) continue;

      const joinedAll = words(row.map((item) => item.str).join(' '));
      if (
        /^page\s+\d+\s+of\s+\d+/iu.test(joinedAll) ||
        /^\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}/u.test(joinedAll)
      ) {
        continue;
      }

      const colName = words(
        row
          .filter((item) => item.y < partyColMinY)
          .map((item) => item.str)
          .join(' '),
      );
      const colParty = words(
        row
          .filter((item) => item.y >= partyColMinY && item.y < votesColMinY)
          .map((item) => item.str)
          .join(' '),
      );
      const colVotes = words(
        row
          .filter((item) => item.y >= votesColMinY && item.y < pctColMinY)
          .map((item) => item.str)
          .join(' '),
      );
      const colReg = words(
        row
          .filter((item) => item.y >= regColMinY && item.y < turnoutColMinY)
          .map((item) => item.str)
          .join(' '),
      );
      const colTurnout = words(
        row
          .filter((item) => item.y >= turnoutColMinY)
          .map((item) => item.str)
          .join(' '),
      );

      // Contest total row terminates the active contest.
      if (/^total$/iu.test(colName) && /^(?:\d{1,3}(?:,\d{3})+|\d+)$/u.test(colVotes)) {
        flush();
        continue;
      }

      // Contest heading row carries voter registration count or turnout in the right columns.
      if ((colReg !== '' || colTurnout !== '') && colVotes === '') {
        flush();
        const headingText = words(
          row
            .filter((item) => item.y < regColMinY)
            .map((item) => item.str)
            .join(' '),
        );
        const districtId = parseDistrictCanvassHeading(headingText);
        if (districtId !== null) {
          activeDistrict = districtId;
        }
        continue;
      }

      if (activeDistrict === null) continue;

      // Candidate row: name + party + integer vote count in the canvass votes column.
      if (/^(?:\d{1,3}(?:,\d{3})+|\d+)$/u.test(colVotes)) {
        if (colParty !== '' && !CANVASS_ROTATED_PARTY_RE.test(colParty)) continue;
        const votes = Number(colVotes.replaceAll(',', ''));
        if (!Number.isSafeInteger(votes) || votes < 0) continue;
        if (colName === '' || CANVASS_TOTAL_OR_BOILERPLATE_RE.test(colName)) continue;
        const draft: CandidateDraft = {
          name: colName,
          votes,
          pageIndex,
          rowX: rx,
        };
        candidates.push(draft);
        lastCandidate = draft;
        continue;
      }

      // Wrapped continuation line directly beneath a candidate name (e.g. wrapped surname or "(I)").
      if (
        colName !== '' &&
        colParty === '' &&
        colVotes === '' &&
        colReg === '' &&
        colTurnout === '' &&
        lastCandidate !== null &&
        lastCandidate.pageIndex === pageIndex &&
        rx - lastCandidate.rowX <= 18
      ) {
        lastCandidate.name = words(`${lastCandidate.name} ${colName}`);
      }
    }
  }
  flush();

  return out;
}

function extractNovElectionDate(text: string): string | null {
  const m = CANVASS_MONTH_NOV_RE.exec(text);
  if (!m) return null;
  let year: number;
  let day: number;
  if (m[1] && m[2]) {
    day = Number(m[1]);
    year = Number(m[2]);
  } else if (m[3] && m[4]) {
    year = Number(m[3]);
    day = Number(m[4]);
  } else if (m[5] && m[6]) {
    day = Number(m[5]);
    year = Number(m[6]);
  } else if (m[7] && m[8]) {
    year = Number(m[7]);
    day = Number(m[8]);
  } else {
    return null;
  }
  const dt = new Date(Date.UTC(year, 10, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== 10 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-11-${String(day).padStart(2, '0')}`;
}

function parseDistrictCanvassHeading(line: string): string | null {
  const cleaned = words(line);
  if (/\b(?:criminal|appeals|supreme|attorney|clerk|county)\b/iu.test(cleaned)) return null;
  if (
    /^(?:(?:state\s+)?district\s+judge|judge)\s*,?\s*(?:judicial\s+district\s+1-?A|1-?A\s+judicial\s+district)(?:\s*(?:[-–—(].*)?)?$/iu.test(
      cleaned,
    )
  ) {
    return '1-a';
  }
  if (
    /^(?:(?:state\s+)?district\s+judge|judge)\s*,?\s*(?:2nd|second)\s+25th\s+judicial\s+district(?:\s*(?:[-–—(].*)?)?$/iu.test(
      cleaned,
    )
  ) {
    return 'second-25';
  }
  const match =
    /^(?:(?:state\s+)?district\s+judge|judge)\s*,?\s*([1-9]\d{0,2})(st|nd|rd|th)\s+judicial\s+district(?:\s*(?:[-–—(].*)?)?$/iu.exec(
      cleaned,
    ) ??
    /^([1-9]\d{0,2})(st|nd|rd|th)\s+judicial\s+district\s+(?:court\s+)?judge(?:\s*(?:[-–—(].*)?)?$/iu.exec(
      cleaned,
    );
  if (!match?.[1] || !match[2]) return null;
  const seat = `${match[1]}${match[2].toLowerCase()} District Court`;
  return txDistrictId(seat);
}

function parseCanvassCandidateLine(
  line: string,
): { readonly name: string; readonly votes: number } | null {
  const cleaned = words(line);
  if (cleaned === '' || CANVASS_TOTAL_OR_BOILERPLATE_RE.test(cleaned)) return null;

  const withoutPct = cleaned.replace(/\s+\d{1,3}(?:\.\d+)?%\s*$/u, '').trim();
  const voteTail = /\s+((?:\d{1,3}(?:,\d{3})+|\d+)(?:\s+(?:\d{1,3}(?:,\d{3})+|\d+))*)$/u.exec(
    withoutPct,
  );
  if (!voteTail?.[1]) return null;

  const voteTokens = voteTail[1].split(/\s+/u);
  const lastVoteToken = voteTokens.at(-1);
  if (!lastVoteToken) return null;
  const votes = Number(lastVoteToken.replaceAll(',', ''));
  if (!Number.isSafeInteger(votes) || votes < 0) return null;

  let namePart = withoutPct.slice(0, voteTail.index).trim();
  let hadParty = false;
  if (CANVASS_PARTY_PREFIX_RE.test(namePart)) {
    namePart = namePart.replace(CANVASS_PARTY_PREFIX_RE, '').trim();
    hadParty = true;
  }
  if (CANVASS_PARTY_SUFFIX_RE.test(namePart)) {
    namePart = namePart.replace(CANVASS_PARTY_SUFFIX_RE, '').trim();
    hadParty = true;
  }
  // Multi-column numeric rows without a party tag (such as county breakdown rows) are not candidates.
  if (!hadParty && voteTokens.length > 1) return null;

  namePart = namePart
    .replace(/\s*\(I\)\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (namePart === '' || CANVASS_NON_CANDIDATE_NAME_RE.test(namePart)) return null;
  const holder = parseCanvassHolder(namePart);
  if (!holder || txSurnameKey(namePart) === null) return null;
  return { name: namePart, votes };
}

/** Converts positioned PDF text items from each page into reading-order lines. */
export function txCanvassLinesFromPages(pages: readonly (readonly PdfItem[])[]): string[] {
  const lines: string[] = [];
  for (const page of pages) {
    const sorted = [...page].sort((a, b) => b.y - a.y || a.x - b.x);
    const groups: PdfItem[][] = [];
    for (const item of sorted) {
      const lastGroup = groups.at(-1);
      const anchor = lastGroup?.[0];
      if (lastGroup !== undefined && anchor !== undefined && Math.abs(anchor.y - item.y) <= 2) {
        lastGroup.push(item);
      } else {
        groups.push([item]);
      }
    }
    for (const group of groups) {
      group.sort((a, b) => a.x - b.x);
      const text = words(group.map((item) => item.str).join(' '));
      if (text !== '') lines.push(text);
    }
  }
  return lines;
}

/**
 * Parses certified Texas Secretary of State Statement of Canvass text into numbered district-court
 * winners keyed by district number, independent of the statewide ENR feed and office schedules.
 */
export function parseTxDistrictCanvassText(
  text: string,
  options: { readonly sourceUrl: string; readonly electionDate?: string },
): Map<string, TxDistrictCanvassWinner> {
  const out = new Map<string, TxDistrictCanvassWinner>();
  if (!isTxDistrictCanvassUrl(options.sourceUrl)) return out;
  if (CANVASS_UNOFFICIAL_RE.test(text) || !CANVASS_OFFICIAL_RE.test(text)) return out;

  const electionDate = options.electionDate ?? extractNovElectionDate(text);
  if (!electionDate) return out;
  const termStart = txDistrictTermStartForElection(electionDate);
  if (!termStart) return out;

  type CandidateTotal = { readonly name: string; readonly votes: number };
  let activeDistrict: string | null = null;
  let candidates: CandidateTotal[] = [];
  let duplicateCandidate = false;

  const flush = () => {
    if (activeDistrict === null || duplicateCandidate || candidates.length === 0) {
      activeDistrict = null;
      candidates = [];
      duplicateCandidate = false;
      return;
    }
    const ranked = [...candidates].sort((a, b) => b.votes - a.votes);
    const top = ranked[0];
    const second = ranked[1];
    if (top !== undefined && top.votes > 0 && (second === undefined || top.votes > second.votes)) {
      out.set(activeDistrict, {
        districtId: activeDistrict,
        electionDate,
        termStart,
        winnerName: top.name,
        losers: ranked.slice(1).map((c) => c.name),
        sourceUrl: options.sourceUrl,
      });
    }
    activeDistrict = null;
    candidates = [];
    duplicateCandidate = false;
  };

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = words(rawLine);
    if (line === '') continue;

    const districtId = parseDistrictCanvassHeading(line);
    if (districtId !== null) {
      flush();
      activeDistrict = districtId;
      continue;
    }

    if (activeDistrict === null) continue;

    if (CANVASS_OTHER_CONTEST_RE.test(line)) {
      flush();
      continue;
    }

    if (
      /^(?:total(?:\s+votes(?:\s+cast)?)?|race\s+total|contest\s+total|statewide\s+total)\b/iu.test(
        line,
      )
    ) {
      flush();
      continue;
    }

    const parsed = parseCanvassCandidateLine(line);
    if (!parsed) continue;
    const norm = parsed.name.toLowerCase();
    if (candidates.some((c) => c.name.toLowerCase() === norm)) {
      duplicateCandidate = true;
      continue;
    }
    candidates.push(parsed);
  }
  flush();

  return out;
}

/**
 * Reconciles the live OCA district-court register court by court against:
 *  1) certified Texas election canvass winners (only within 60 days of `termStart`, only while
 *     the register still prints the earlier holder or has not updated to the winner, and falling
 *     through to the normal path whenever the canvass URL is not accepted),
 *  2) explicit `'Position Vacant'` entries (dropped after two agreeing daily reads rather than
 *     retaining the old judge indefinitely),
 *  3) last good stored rows (preserved per court on single-court unreadable/error reads), and
 *  4) two agreeing daily reads (matched by court number + surname across distinct dates).
 */
export function reconcileTexasDistrictJudges(
  input: ReconcileTexasDistrictInput,
): ReconcileTexasDistrictResult | null {
  const parsed = txLiveDistrictJudges(input.html);
  if (parsed === null) return null;

  const prevByCourt = new Map<string, DirectoryRow>();
  for (const row of input.previous ?? []) {
    const id = row.seat ? txDistrictId(row.seat, row.unit.name) : null;
    if (id !== null && !prevByCourt.has(id)) {
      prevByCourt.set(id, row);
    }
  }

  const allIds = new Set<string>([
    ...parsed.courts.keys(),
    ...prevByCourt.keys(),
    ...(input.canvass?.keys() ?? []),
  ]);

  const rows: DirectoryRow[] = [];
  const nextPending = new Map<string, TxDistrictPendingObservation>();
  let courtErrors = 0;
  let vacantCourts = 0;
  let replacedFromCanvass = 0;
  let preservedPrevious = 0;

  const compareIds = (a: string, b: string): number => {
    const na = /^\d+$/u.test(a) ? Number(a) : Number.POSITIVE_INFINITY;
    const nb = /^\d+$/u.test(b) ? Number(b) : Number.POSITIVE_INFINITY;
    if (na !== nb) return na - nb;
    return a < b ? -1 : a > b ? 1 : 0;
  };

  for (const id of [...allIds].sort(compareIds)) {
    const live = parsed.courts.get(id);
    const prev = prevByCourt.get(id);
    const prevSurname = prev?.holder ? txSurnameKey(prev.holder.full) : null;
    const contest = input.canvass?.get(id);
    const winnerSurname = contest ? txSurnameKey(contest.winnerName) : null;
    const canvassUrlAccepted = contest !== undefined && isTxDistrictCanvassUrl(contest.sourceUrl);
    const inHandoverWindow =
      canvassUrlAccepted &&
      winnerSurname !== null &&
      isWithinTxCanvassHandoverWindow(input.today, contest.termStart);

    if (inHandoverWindow) {
      if (live?.status === 'ok' && live.surname === winnerSurname) {
        rows.push(
          directoryRow({
            directory: TX_DISTRICT,
            unit: { state: 'TX', kind: 'county', name: live.county, county: null },
            officeTitle: 'Judge',
            seat: live.seat,
            holder: live.holder,
            sourceUrl: txDistrictUrl,
            readOn: input.today,
            quote: txDistrictQuote(live.seat, live.county, live.rawName),
          }),
        );
        continue;
      }

      const loserSurnames = new Set(
        (contest.losers ?? [])
          .map((name) => txSurnameKey(name))
          .filter((s): s is string => s !== null),
      );
      const registerUpdatedToWinner =
        prev !== undefined && prev.sourceUrl === txDistrictUrl && prevSurname === winnerSurname;
      const registerStillPrintsEarlierHolder =
        !registerUpdatedToWinner &&
        (live?.status === 'ok'
          ? loserSurnames.has(live.surname) ||
            (prev !== undefined && prevSurname === live.surname && prevSurname !== winnerSurname) ||
            (prev !== undefined &&
              isTxDistrictCanvassUrl(prev.sourceUrl) &&
              prevSurname === winnerSurname) ||
            prev === undefined
          : true);

      if (registerStillPrintsEarlierHolder) {
        const winnerHolder = parseCanvassHolder(contest.winnerName);
        const seat =
          live?.status === 'ok' || live?.status === 'vacant'
            ? live.seat
            : (prev?.seat ?? txDistrictSeatLabel(id));
        const county =
          live?.status === 'ok' || live?.status === 'vacant'
            ? live.county
            : (prev?.unit.name ?? contest.county ?? null);
        if (winnerHolder && county) {
          rows.push(
            directoryRow({
              directory: TX_DISTRICT,
              unit: { state: 'TX', kind: 'county', name: county, county: null },
              officeTitle: 'Judge',
              seat,
              holder: winnerHolder,
              sourceUrl: contest.sourceUrl,
              readOn: input.today,
              quote: txDistrictCanvassQuote(seat, county, winnerHolder.full, contest.electionDate),
            }),
          );
          replacedFromCanvass += 1;
          continue;
        }
      }
      // Fall through to the normal reconciliation path when the register has already moved on
      // from the earlier holder or canvass metadata is incomplete.
    }

    if (live?.status === 'vacant') {
      vacantCourts += 1;
      const priorPending = input.pending?.get(id);
      if (priorPending?.vacant === true && priorPending.readOn < input.today) {
        // Confirmed vacant on a second equal daily read: drop any stored judge cleanly.
        continue;
      }
      nextPending.set(id, {
        seat: live.seat,
        county: live.county,
        name: live.rawName,
        surname: '__vacant__',
        readOn: priorPending?.vacant === true ? priorPending.readOn : input.today,
        vacant: true,
      });
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      continue;
    }

    if (live?.status === 'error') {
      courtErrors += 1;
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      const priorPending = input.pending?.get(id);
      if (priorPending !== undefined) nextPending.set(id, priorPending);
      continue;
    }

    if (live === undefined) {
      if (prev !== undefined) {
        rows.push(prev);
        preservedPrevious += 1;
      }
      continue;
    }

    const matchesCanvassWinner =
      canvassUrlAccepted &&
      winnerSurname !== null &&
      live.surname === winnerSurname &&
      input.today >= contest.electionDate &&
      (input.today < contest.termStart ||
        isWithinTxCanvassHandoverWindow(input.today, contest.termStart));
    const matchesPrevious = prevSurname !== null && live.surname === prevSurname;
    const priorPending = input.pending?.get(id);
    const matchesTwoDailyReads =
      priorPending !== undefined &&
      priorPending.vacant !== true &&
      priorPending.readOn < input.today &&
      priorPending.surname === live.surname;

    if (matchesCanvassWinner || matchesPrevious || matchesTwoDailyReads) {
      rows.push(
        directoryRow({
          directory: TX_DISTRICT,
          unit: { state: 'TX', kind: 'county', name: live.county, county: null },
          officeTitle: 'Judge',
          seat: live.seat,
          holder: live.holder,
          sourceUrl: txDistrictUrl,
          readOn: input.today,
          quote: txDistrictQuote(live.seat, live.county, live.rawName),
        }),
      );
      continue;
    }

    // First sighting of a new name without canvass or prior confirmation: record for tomorrow's
    // second daily read and keep any last good stored row in the meantime.
    nextPending.set(id, {
      seat: live.seat,
      county: live.county,
      name: live.rawName,
      surname: live.surname,
      readOn: input.today,
    });
    if (prev !== undefined) {
      rows.push(prev);
      preservedPrevious += 1;
    }
  }

  return {
    rows,
    nextPending,
    courtErrors,
    vacantCourts,
    liveCount: parsed.liveCount,
    replacedFromCanvass,
    preservedPrevious,
  };
}

function holderToDirectoryRow(row: DirectoryHolder): DirectoryRow | null {
  if (!row.name || !row.seat) return null;
  const parsed = parseCanvassHolder(row.name);
  if (!parsed) return null;
  return directoryRow({
    directory: row.directory,
    unit: {
      state: 'TX',
      kind: row.unit_kind ?? 'county',
      name: row.unit_name,
      county: row.unit_county ?? null,
    },
    officeTitle: row.office_title,
    seat: row.seat,
    holder: {
      ...parsed,
      first: row.first,
      middle: row.middle,
      last: row.last,
      suffix: row.suffix,
    },
    sourceUrl: row.source_url,
    readOn: row.read_on,
    quote: row.quote,
  });
}

function bucketOf(ctx: RunContext): RunContext['bucket'] | undefined {
  return (ctx as Partial<RunContext>).bucket;
}

async function loadStoredDistrictRows(ctx: RunContext): Promise<readonly DirectoryRow[]> {
  if (bucketOf(ctx) === undefined) return [];
  const stored = await readRosterState(ctx, 'TX', 'directories', StoredDirectoriesSchema).catch(
    () => null,
  );
  if (!stored) return [];
  return stored.payload.rows
    .filter((r) => r.directory === TX_DISTRICT)
    .map(holderToDirectoryRow)
    .filter((r): r is DirectoryRow => r !== null);
}

async function loadDistrictPending(
  ctx: RunContext,
): Promise<Map<string, TxDistrictPendingObservation>> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return new Map();
  const data = await bucket.getJson(TX_DISTRICT_PENDING_KEY, PendingStateSchema).catch(() => null);
  return new Map(Object.entries(data?.entries ?? {}));
}

async function saveDistrictPending(
  ctx: RunContext,
  pending: ReadonlyMap<string, TxDistrictPendingObservation>,
): Promise<void> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return;
  await bucket
    .putJson(
      TX_DISTRICT_PENDING_KEY,
      { entries: Object.fromEntries(pending.entries()) },
      PendingStateSchema,
    )
    .catch(() => undefined);
}

export type LoadTxSosCanvassOptions = {
  readonly url?: string;
  readonly electionDate?: string;
  readonly readPdf?: (bytes: Uint8Array) => Promise<readonly (readonly TxCanvassPdfItem[])[]>;
  /** Minimum numbered district courts required; defaults to `TX_SOS_CANVASS_MIN_COURTS` (200). */
  readonly minCourts?: number;
};

/**
 * Fetches and parses the certified Texas Secretary of State Statement of Canvass PDF into
 * numbered district-court winners without relying on the statewide ENR feed or stage 7 certification.
 * Throws `TxCanvassFormatError` when the fetched PDF cannot be parsed or yields fewer than
 * `minCourts` (default 200) numbered district courts so layout drift never fails silently.
 */
export async function loadTxSosDistrictCanvass(
  ctx: RunContext,
  options?: LoadTxSosCanvassOptions,
): Promise<Map<string, TxDistrictCanvassWinner>> {
  const url = options?.url ?? TX_SOS_CANVASS_2026_URL;
  const minCourts = options?.minCourts ?? TX_SOS_CANVASS_MIN_COURTS;
  const fetcher = (ctx as Partial<RunContext>).fetcher;
  if (!isTxDistrictCanvassUrl(url) || fetcher === undefined) return new Map();

  const chunks: Uint8Array[] = [];
  const res = await fetcher
    .stream(
      {
        url,
        state: 'TX',
        class: 'adapter',
        maxBytes: 25_000_000,
        transientStream: true,
        followRedirect: () => false,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    )
    .catch(() => null);

  if (
    !res ||
    res.kind !== 'streamed' ||
    res.status !== 200 ||
    res.aborted ||
    res.finalUrl !== url
  ) {
    return new Map();
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length === 0) {
    throw new TxCanvassFormatError('Texas SOS canvass PDF response was empty', url, 0, minCourts);
  }
  if (options?.readPdf === undefined && bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new TxCanvassFormatError(
      'Texas SOS canvass response is not a valid PDF document',
      url,
      0,
      minCourts,
    );
  }
  let pages: readonly (readonly TxCanvassPdfItem[])[];
  try {
    pages = await (options?.readPdf ?? txCanvassPdfPages)(bytes);
  } catch (error) {
    const errorClass = error instanceof Error ? error.name : 'UnknownError';
    (ctx as Partial<RunContext>).log?.error('tx_district.canvass_pdf_parse_failed', {
      directory: TX_DISTRICT,
      errorClass,
    });
    throw new TxCanvassFormatError(
      `Texas SOS canvass PDF failed to parse: ${errorClass}`,
      url,
      0,
      minCourts,
    );
  }
  const winners = parseTxDistrictCanvassPages(pages, {
    sourceUrl: url,
    ...(options?.electionDate === undefined ? {} : { electionDate: options.electionDate }),
  });
  if (winners.size < minCourts) {
    (ctx as Partial<RunContext>).log?.error('tx_district.canvass_court_count_low', {
      directory: TX_DISTRICT,
      courtsFound: winners.size,
      minCourts,
    });
    throw new TxCanvassFormatError(
      `Texas SOS canvass PDF parsed only ${String(winners.size)} numbered district courts (expected at least ${String(minCourts)})`,
      url,
      winners.size,
      minCourts,
    );
  }
  return winners;
}

async function loadDistrictCanvass(
  ctx: RunContext,
  options?: LoadTxSosCanvassOptions,
): Promise<Map<string, TxDistrictCanvassWinner>> {
  const out = new Map<string, TxDistrictCanvassWinner>();

  // 1) Secondary source: certified general results from stage 7 (when available).
  if (bucketOf(ctx) !== undefined) {
    const [refs, results] = await Promise.all([
      loadStageRows(ctx, 's04-expand', 'TX', OFFICE_REFS_FILE, OfficeRefRowSchema).catch(
        () => null,
      ),
      loadStageRows(ctx, 's07-results', 'TX', 'results', BResultSchema).catch(() => null),
    ]);
    if (refs && results) {
      const districtBySlug = new Map<string, string>();
      for (const ref of refs) {
        const m =
          /^district-judge-([1-9]\d{0,2}|1-a|second-25|criminal-of-(?:dallas|jefferson)-county|(?:dallas|tarrant|el-paso)-county-criminal-no-[1-7])$/u.exec(
            ref.template_key ?? '',
          );
        if (m?.[1]) {
          districtBySlug.set(ref.slug, m[1]);
        }
      }

      for (const r of results) {
        if (!r.certified || r.kind !== 'general' || !r.candidates || !r.source_url) continue;
        const districtId = districtBySlug.get(r.office_key);
        if (!districtId) continue;
        const termStart = txDistrictTermStartForElection(r.election_date);
        if (!termStart) continue;
        const winners = r.candidates.filter((c) => c.winner && c.name);
        if (winners.length !== 1 || !winners[0]?.name) continue;
        const existing = out.get(districtId);
        if (existing !== undefined && existing.electionDate >= r.election_date) continue;
        out.set(districtId, {
          districtId,
          electionDate: r.election_date,
          termStart,
          winnerName: winners[0].name,
          losers: r.candidates.filter((c) => !c.winner && c.name).map((c) => c.name),
          sourceUrl: r.source_url,
        });
      }
    }
  }

  // 2) Primary source for November 2026 district courts: Texas Secretary of State Statement of
  // Canvass PDF (independent of the ENR feed and office schedules).
  if (ctx.today >= '2026-11-03' || options?.url !== undefined) {
    const pdfWinners = await loadTxSosDistrictCanvass(ctx, options);
    for (const [districtId, winner] of pdfWinners) {
      const existing = out.get(districtId);
      if (existing === undefined || winner.electionDate >= existing.electionDate) {
        out.set(districtId, winner);
      }
    }
  }

  return out;
}

export type ReadTexasDistrictOptions = {
  readonly previous?: readonly DirectoryRow[];
  readonly pending?: ReadonlyMap<string, TxDistrictPendingObservation>;
  readonly canvass?: ReadonlyMap<string, TxDistrictCanvassWinner>;
  readonly canvassPdf?: LoadTxSosCanvassOptions;
};

export async function readTexasDistrictJudges(
  ctx: RunContext,
  options?: ReadTexasDistrictOptions,
): Promise<DirectoryRead> {
  const directory = TX_DISTRICT,
    url = txDistrictUrl;
  if (!txDistrictCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const live = await txCourtFile(ctx, url, directory);
  if (live.kind !== 'body') return live;

  const previous = options?.previous ?? (await loadStoredDistrictRows(ctx));
  const pending = options?.pending ?? (await loadDistrictPending(ctx));
  let canvass: ReadonlyMap<string, TxDistrictCanvassWinner>;
  try {
    canvass = options?.canvass ?? (await loadDistrictCanvass(ctx, options?.canvassPdf));
  } catch (error) {
    if (error instanceof TxCanvassFormatError) {
      return { kind: 'format', directory, url: error.sourceUrl };
    }
    throw error;
  }

  const reconciled = reconcileTexasDistrictJudges({
    html: live.bytes.toString('utf8'),
    today: ctx.today,
    previous,
    pending,
    canvass,
  });
  if (!reconciled) return { kind: 'format', directory, url };
  if (reconciled.liveCount === 0 && reconciled.rows.length === 0) {
    return { kind: 'format', directory, url };
  }

  await saveDistrictPending(ctx, reconciled.nextPending);

  const { rows, droppedContact } = cleanRows(reconciled.rows);
  if (rows.length === 0 && reconciled.nextPending.size === 0) {
    return { kind: 'format', directory, url };
  }
  const totalObserved = Math.max(reconciled.liveCount, rows.length);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalObserved - rows.length)),
    unreadLines: [],
    failed: [],
    refused: [],
  };
}
