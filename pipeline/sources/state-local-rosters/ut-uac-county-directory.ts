// Utah Association of Counties (UAC) weekly county officials directory
// (`https://www.utahcounties.org/about-pages/county-directory-by-title`).
//
// Covers elected county commissioners, county council members, and elected county row officers
// across all 29 Utah counties. The page embeds a public Airtable directory view whose CSV export
// includes Email and Office Phone columns; every request streams strictly in memory
// (`transientStream: true`) through the fetcher (respecting robots.txt on every host) and drops
// Email, Office Phone, and any non-elected staff entries immediately at parse.
//
// Pre-handover safety: the directory reflects officers who take office at noon on January 4, 2027
// (Utah Code § 17-66-202(1)(c)), so live fetches defer until `2027-01-04T19:00:00.000Z` (noon MST).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { rosterDue } from '../../stages/local/state.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ut-uac-county-directory'] as const;

export const UT_UAC_DIRECTORY_URL =
  'https://www.utahcounties.org/about-pages/county-directory-by-title';
export const UT_UAC_ACTIVE_FROM_ISO = '2027-01-04T19:00:00.000Z';
export const UT_UAC_DAILY_UNTIL = '2027-01-31';
export const UT_UAC_MIN_COUNTIES = 29;
export const UT_UAC_MIN_ROWS = 280;

export const UT_UAC_COUNTY_DIRECTORY: DirectorySource = {
  key: 'ut-uac-county-directory',
  state: 'UT',
  name: 'Utah Association of Counties County Directory',
  publisher: 'Utah Association of Counties',
  url: UT_UAC_DIRECTORY_URL,
  hosts: ['www.utahcounties.org', 'airtable.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Weekly county officials directory from the Utah Association of Counties covering all 29 Utah counties. Streams in memory without caching, drops Email and Office Phone immediately at parse, skips staff entries, and defers until noon MST on January 4, 2027.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_CSV_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const UTAH_COUNTIES: ReadonlyMap<string, string> = new Map(
  [
    'Beaver',
    'Box Elder',
    'Cache',
    'Carbon',
    'Daggett',
    'Davis',
    'Duchesne',
    'Emery',
    'Garfield',
    'Grand',
    'Iron',
    'Juab',
    'Kane',
    'Millard',
    'Morgan',
    'Piute',
    'Rich',
    'Salt Lake',
    'San Juan',
    'Sanpete',
    'Sevier',
    'Summit',
    'Tooele',
    'Uintah',
    'Utah',
    'Wasatch',
    'Washington',
    'Wayne',
    'Weber',
  ].map((base) => [base.toLowerCase(), `${base} County`]),
);

const COUNCIL_COUNTIES: ReadonlySet<string> = new Set([
  'Cache County',
  'Salt Lake County',
  'Summit County',
  'Tooele County',
  'Wasatch County',
]);

const DISTRICT_COMMISSION_COUNTIES: ReadonlySet<string> = new Set([
  'Grand County',
  'Morgan County',
]);

const CLERK_AUDITOR_COUNTIES: ReadonlySet<string> = new Set([
  'Beaver County',
  'Carbon County',
  'Duchesne County',
  'Emery County',
  'Garfield County',
  'Grand County',
  'Juab County',
  'Kane County',
  'Morgan County',
  'Piute County',
  'Rich County',
  'San Juan County',
  'Sevier County',
  'Uintah County',
  'Wasatch County',
  'Washington County',
  'Wayne County',
  'Weber County',
]);

const RECORDER_SURVEYOR_COUNTIES: ReadonlySet<string> = new Set([
  'Iron County',
  'Juab County',
  'Rich County',
  'Tooele County',
  'Weber County',
]);

const RECORDER_TREASURER_COUNTIES: ReadonlySet<string> = new Set([
  'Daggett County',
  'Piute County',
  'Wayne County',
]);

const NON_SITTING_NAME_RE =
  /\b(?:vacan(?:t|cy)|unknown|unfilled|interim|acting|pending|none|tbd|open|staff|position)\b/iu;

const STAFF_OFFICE_RE =
  /\b(?:staff|deputy|assistant|chief\s+deputy|director|manager|administrator|coordinator|secretary|human\s+resources|information\s+technology|public\s+works|economic\s+development|emergency|planning|zoning|justice\s+court|constable|bailiff|chief\s+executive\s+officer)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True on or after noon MST (`19:00:00Z`) on January 4, 2027 when Utah county terms take effect. */
export function isUtUacDirectoryActive(now: Date): boolean {
  return now.toISOString() >= UT_UAC_ACTIVE_FROM_ISO;
}

/**
 * True when the UAC directory is due for a daily transition refresh (January 4 through January 31,
 * 2027 after noon MST on January 4); outside that window the normal weekly schedule applies.
 */
export function isUtUacDailyRefreshDue(checked: string | undefined, now: Date): boolean {
  if (!isUtUacDirectoryActive(now)) return false;
  const today = now.toISOString().slice(0, 10);
  if (today > UT_UAC_DAILY_UNTIL) return false;
  if (checked === undefined) return true;
  if (checked < UT_UAC_ACTIVE_FROM_ISO) return true;
  return rosterDue(checked.slice(0, 10), today, 1);
}

/** Parses RFC 4180 CSV text into rows of string cells without touching disk. */
export function parseCsvRecords(csvText: string): string[][] {
  const input = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function normalizeUtahCounty(raw: string): string | null {
  const base = words(raw)
    .replace(/\s+county$/iu, '')
    .trim()
    .toLowerCase();
  return UTAH_COUNTIES.get(base) ?? null;
}

function normalizeBoardSeat(
  countyName: string,
  detail: string,
): { readonly seat: string | null; readonly role: string | null } {
  const cleaned = words(detail);
  const roleMatch = /\b(Vice\s+Chair(?:person|man)?|Chair(?:person|man)?)\b/iu.exec(cleaned);
  const role =
    roleMatch?.[1] === undefined ? null : /^vice/iu.test(roleMatch[1]) ? 'Vice Chair' : 'Chair';

  if (countyName === 'Cache County') {
    const logan = /\bLogan\s*(?:Seat\s*)?([1-3])\b/iu.exec(cleaned);
    if (logan?.[1] !== undefined) return { seat: `Logan ${logan[1]}`, role };
    const dir = /\b(Northeast|Southeast|North|South)\b/iu.exec(cleaned);
    if (dir?.[1] !== undefined) {
      const label = dir[1].slice(0, 1).toUpperCase() + dir[1].slice(1).toLowerCase();
      return { seat: label, role };
    }
  }

  if (countyName === 'Grand County') {
    if (/\bAt[-\s]?Large\b/iu.test(cleaned)) return { seat: 'At-Large', role };
    const dist = /\bDistrict\s*([1-5])\b/iu.exec(cleaned);
    if (dist?.[1] !== undefined) return { seat: `District ${dist[1]}`, role };
  }

  if (countyName === 'Morgan County') {
    const atLarge = /\bAt[-\s]?Large\s*([AB])\b/iu.exec(cleaned);
    if (atLarge?.[1] !== undefined) return { seat: `At-Large ${atLarge[1].toUpperCase()}`, role };
    const dist = /\bDistrict\s*([1-3])\b/iu.exec(cleaned);
    if (dist?.[1] !== undefined) return { seat: `District ${dist[1]}`, role };
  }

  if (countyName === 'Salt Lake County') {
    const atLarge = /\bAt[-\s]?Large\s*([A-C])\b/iu.exec(cleaned);
    if (atLarge?.[1] !== undefined) return { seat: `At-Large ${atLarge[1].toUpperCase()}`, role };
    const dist = /\bDistrict\s*([1-6])\b/iu.exec(cleaned);
    if (dist?.[1] !== undefined) return { seat: `District ${dist[1]}`, role };
  }

  if (countyName === 'Summit County' || countyName === 'Tooele County') {
    const dist = /\bDistrict\s*([1-5])\b/iu.exec(cleaned);
    if (dist?.[1] !== undefined) return { seat: `District ${dist[1]}`, role };
  }

  if (countyName === 'Wasatch County') {
    const seatMatch = /\bSeat\s*([A-G])\b/iu.exec(cleaned);
    if (seatMatch?.[1] !== undefined) return { seat: `Seat ${seatMatch[1].toUpperCase()}`, role };
    const dist = /\bDistrict\s*([A-G])\b/iu.exec(cleaned);
    if (dist?.[1] !== undefined) return { seat: `Seat ${dist[1].toUpperCase()}`, role };
  }

  return { seat: null, role };
}

type MappedUtahOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
};

function mapUtahCountyOffice(
  countyName: string,
  rawOffice: string,
  rawDetail: string,
): MappedUtahOffice | null {
  const office = words(rawOffice);
  const detail = words(rawDetail);
  const combined = `${office} ${detail}`.trim();
  if (office === '' || STAFF_OFFICE_RE.test(office) || /\bstaff\b/iu.test(detail)) return null;

  const lower = office.toLowerCase();

  if (/\b(?:county\s+)?commissioner\b|\bcommission\b|\bcouncil\b/iu.test(lower)) {
    const { seat, role } = normalizeBoardSeat(countyName, combined);
    if (COUNCIL_COUNTIES.has(countyName)) {
      if (seat === null) return null;
      return {
        officeTitle: `Council, ${seat}`,
        bodyName: `${countyName} Council`,
        seat,
        role,
      };
    }
    if (DISTRICT_COMMISSION_COUNTIES.has(countyName)) {
      if (seat === null) return null;
      return {
        officeTitle: `Commission, ${seat}`,
        bodyName: `${countyName} Commission`,
        seat,
        role,
      };
    }
    return {
      officeTitle: 'Commission',
      bodyName: `${countyName} Commission`,
      seat: null,
      role,
    };
  }

  if (/\bexecutive\b/iu.test(lower) && /\bsurveyor\b/iu.test(lower)) {
    return countyName === 'Cache County'
      ? { officeTitle: 'Executive/Surveyor', bodyName: null, seat: null, role: null }
      : null;
  }
  if (/\bcounty\s+executive\b|\bcounty\s+mayor\b|^executive$/iu.test(lower)) {
    if (countyName === 'Cache County') {
      return { officeTitle: 'Executive/Surveyor', bodyName: null, seat: null, role: null };
    }
    if (countyName === 'Salt Lake County') {
      return { officeTitle: 'Executive', bodyName: null, seat: null, role: null };
    }
    return null;
  }

  if (/\bclerk\b/iu.test(lower) && /\bauditor\b/iu.test(lower)) {
    return { officeTitle: 'Clerk/Auditor', bodyName: null, seat: null, role: null };
  }
  if (/\brecorder\b/iu.test(lower) && /\bsurveyor\b/iu.test(lower)) {
    return { officeTitle: 'Recorder/Surveyor', bodyName: null, seat: null, role: null };
  }
  if (/\brecorder\b/iu.test(lower) && /\btreasurer\b/iu.test(lower)) {
    return { officeTitle: 'Recorder/Treasurer', bodyName: null, seat: null, role: null };
  }

  if (/\bcontroller\b/iu.test(lower)) {
    return countyName === 'Davis County'
      ? { officeTitle: 'Controller', bodyName: null, seat: null, role: null }
      : null;
  }

  if (/\bclerk\b/iu.test(lower)) {
    return {
      officeTitle: CLERK_AUDITOR_COUNTIES.has(countyName) ? 'Clerk/Auditor' : 'Clerk',
      bodyName: null,
      seat: null,
      role: null,
    };
  }

  if (/\bauditor\b/iu.test(lower)) {
    if (countyName === 'Davis County') {
      return { officeTitle: 'Controller', bodyName: null, seat: null, role: null };
    }
    return {
      officeTitle: CLERK_AUDITOR_COUNTIES.has(countyName) ? 'Clerk/Auditor' : 'Auditor',
      bodyName: null,
      seat: null,
      role: null,
    };
  }

  if (/\brecorder\b/iu.test(lower)) {
    if (RECORDER_SURVEYOR_COUNTIES.has(countyName)) {
      return { officeTitle: 'Recorder/Surveyor', bodyName: null, seat: null, role: null };
    }
    if (RECORDER_TREASURER_COUNTIES.has(countyName)) {
      return { officeTitle: 'Recorder/Treasurer', bodyName: null, seat: null, role: null };
    }
    return { officeTitle: 'Recorder', bodyName: null, seat: null, role: null };
  }

  if (/\btreasurer\b/iu.test(lower)) {
    if (RECORDER_TREASURER_COUNTIES.has(countyName)) {
      return { officeTitle: 'Recorder/Treasurer', bodyName: null, seat: null, role: null };
    }
    return { officeTitle: 'Treasurer', bodyName: null, seat: null, role: null };
  }

  if (/\bsurveyor\b/iu.test(lower)) {
    if (countyName === 'Cache County') {
      return { officeTitle: 'Executive/Surveyor', bodyName: null, seat: null, role: null };
    }
    if (RECORDER_SURVEYOR_COUNTIES.has(countyName)) {
      return { officeTitle: 'Recorder/Surveyor', bodyName: null, seat: null, role: null };
    }
    return { officeTitle: 'Surveyor', bodyName: null, seat: null, role: null };
  }

  if (/\bassessor\b/iu.test(lower)) {
    return { officeTitle: 'Assessor', bodyName: null, seat: null, role: null };
  }

  if (/\bsheriff\b/iu.test(lower)) {
    return { officeTitle: 'Sheriff', bodyName: null, seat: null, role: null };
  }

  if (/\bdistrict\s+attorney\b|\bcounty\s+attorney\b|^attorney$/iu.test(lower)) {
    // Rich County does not elect a county attorney (marked as staff in the UAC directory).
    if (countyName === 'Rich County') return null;
    return {
      officeTitle: countyName === 'Salt Lake County' ? 'District Attorney' : 'Attorney',
      bodyName: null,
      seat: null,
      role: null,
    };
  }

  return null;
}

/** Canonical Utah county office title matching `data/templates/ut/counties.yaml`. */
export function utUacCountyTitle(unitName: string, role: string): string | null {
  if (!UTAH_COUNTIES.has(unitName.replace(/\s+County$/u, '').toLowerCase())) return null;
  if (role.trim() === '') return null;
  return `${unitName} ${role}`;
}

/** Extracts the embedded Airtable view URL from the UAC directory HTML page. */
export function extractUtUacEmbedUrl(html: string): string | null {
  const $ = load(html);
  for (const el of $('iframe[src]').toArray()) {
    const src = words($(el).attr('src') ?? '');
    if (/^https:\/\/airtable\.com\/embed\/app[A-Za-z0-9]+\/shr[A-Za-z0-9]+/u.test(src)) {
      return src;
    }
  }
  return null;
}

export type AirtableCsvRequest = {
  readonly csvUrl: string;
  readonly headers: Readonly<Record<string, string>>;
};

/**
 * Extracts the public Airtable `downloadCsv` URL and required `x-` headers from an Airtable
 * embed page HTML payload. Returns null when required view parameters are absent.
 */
export function extractAirtableCsvRequest(embedHtml: string): AirtableCsvRequest | null {
  const urlWithParamsMatch = /"urlWithParams"\s*:\s*"([^"]+)"/u.exec(embedHtml);
  const appIdMatch = /"applicationId"\s*:\s*"(app[A-Za-z0-9]+)"/u.exec(embedHtml);
  const pageLoadMatch = /"pageLoadId"\s*:\s*"(pgl[A-Za-z0-9]+)"/u.exec(embedHtml);
  if (!urlWithParamsMatch?.[1] || !appIdMatch?.[1] || !pageLoadMatch?.[1]) return null;

  let decodedPath: string;
  try {
    decodedPath = JSON.parse(`"${urlWithParamsMatch[1]}"`) as string;
  } catch {
    return null;
  }
  const viewMatch = /\/v0\.3\/view\/(viw[A-Za-z0-9]+)\/readSharedViewData\?(.+)$/u.exec(
    decodedPath,
  );
  if (!viewMatch?.[1] || !viewMatch[2]) return null;

  const params = new URLSearchParams(viewMatch[2]);
  const accessPolicy = params.get('accessPolicy');
  const requestId = params.get('requestId');
  if (!accessPolicy) return null;

  const csvParams = new URLSearchParams();
  csvParams.set('accessPolicy', accessPolicy);
  if (requestId) csvParams.set('requestId', requestId);
  const csvUrl = `https://airtable.com/v0.3/view/${viewMatch[1]}/downloadCsv?${csvParams.toString()}`;

  return {
    csvUrl,
    headers: {
      'x-airtable-application-id': appIdMatch[1],
      'x-airtable-inter-service-client': 'webClient',
      'x-airtable-page-load-id': pageLoadMatch[1],
      'x-requested-with': 'XMLHttpRequest',
    },
  };
}

/**
 * Parses the UAC County Directory CSV into `DirectoryRow` records.
 * Drops Email and Office Phone immediately at parse, skips staff/non-elected rows, and deduplicates
 * repeated entries (such as Salt Lake County Auditor listed twice).
 */
export function parseUtUacCountyCsv(
  csvText: string,
  source: { readonly readOn: string; readonly sourceUrl?: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly countyCount: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const records = parseCsvRecords(csvText);
  if (records.length < 2) return null;

  const headers = (records[0] ?? []).map((h) => words(h).toLowerCase());
  const nameCol = headers.indexOf('name');
  const countyCol = headers.indexOf('county');
  const officeCol = headers.indexOf('office');
  const detailCol = headers.indexOf('office detail');
  if (nameCol < 0 || countyCol < 0 || officeCol < 0) return null;

  const sourceUrl = source.sourceUrl ?? UT_UAC_DIRECTORY_URL;
  const countiesSeen = new Set<string>();
  const dedupeSeen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const record of records.slice(1)) {
    const rawName = words(record[nameCol] ?? '');
    const rawCounty = words(record[countyCol] ?? '');
    const rawOffice = words(record[officeCol] ?? '');
    const rawDetail = detailCol >= 0 ? words(record[detailCol] ?? '') : '';
    if (rawName === '' && rawCounty === '' && rawOffice === '') continue;

    const countyName = normalizeUtahCounty(rawCounty);
    if (countyName === null) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }

    const mapped = mapUtahCountyOffice(countyName, rawOffice, rawDetail);
    if (mapped === null) continue;

    if (rawName === '' || NON_SITTING_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | non_sitting`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | invalid_name:${rawName}`);
      continue;
    }

    const dedupeKey = `${countyName.toLowerCase()}|${mapped.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (dedupeSeen.has(dedupeKey)) continue;
    dedupeSeen.add(dedupeKey);
    countiesSeen.add(countyName);

    const countyBase = countyName.replace(/\s+County$/u, '');
    rows.push(
      directoryRow({
        directory: UT_UAC_COUNTY_DIRECTORY.key,
        unit: { state: 'UT', name: countyName, kind: 'county', county: countyBase },
        officeTitle: mapped.officeTitle,
        bodyName: mapped.bodyName,
        seat: mapped.seat,
        holder,
        role: mapped.role,
        selection: 'elected',
        sourceUrl,
        quote: `${countyName} — ${mapped.officeTitle}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.officeTitle ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${b.unit.name.toLowerCase()}|${(b.officeTitle ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );
  return { rows, countyCount: countiesSeen.size, unread };
}

async function streamText(
  ctx: RunContext,
  url: string,
  maxBytes: number,
  headers?: Readonly<Record<string, string>>,
): Promise<
  | { readonly kind: 'ok'; readonly text: string; readonly finalUrl: string }
  | { readonly kind: 'fail'; readonly read: DirectoryRead }
> {
  const directory = UT_UAC_COUNTY_DIRECTORY.key;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'UT',
      transientStream: true,
      maxBytes,
      ...(headers !== undefined ? { headers } : {}),
    },
    async (stream) => {
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > maxBytes) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { kind: 'fail', read: readFailure(directory, failureOf(url, result)) };
  }
  if (result.status !== 200 || result.aborted) {
    return { kind: 'fail', read: { kind: 'fetch_error', directory, url } };
  }
  return {
    kind: 'ok',
    text: new TextDecoder('utf-8').decode(Buffer.concat(chunks)),
    finalUrl: result.finalUrl,
  };
}

/**
 * Reads the Utah Association of Counties weekly directory strictly through the fetcher
 * (`transientStream: true`, respecting robots.txt on every host). Defers before noon MST on
 * January 4, 2027 so incoming January officers are never seated early.
 */
export async function readUtUacCountyDirectory(ctx: RunContext): Promise<DirectoryRead> {
  const directory = UT_UAC_COUNTY_DIRECTORY.key;
  if (!isUtUacDirectoryActive(ctx.now)) {
    return { kind: 'deferred', directory };
  }

  const landing = await streamText(ctx, UT_UAC_DIRECTORY_URL, MAX_HTML_BYTES);
  if (landing.kind === 'fail') return landing.read;

  const embedUrl = extractUtUacEmbedUrl(landing.text);
  if (embedUrl === null) {
    return { kind: 'format', directory, url: landing.finalUrl };
  }

  const embed = await streamText(ctx, embedUrl, MAX_HTML_BYTES);
  if (embed.kind === 'fail') return embed.read;

  const csvReq = extractAirtableCsvRequest(embed.text);
  if (csvReq === null) {
    return { kind: 'format', directory, url: embed.finalUrl };
  }

  const csv = await streamText(ctx, csvReq.csvUrl, MAX_CSV_BYTES, csvReq.headers);
  if (csv.kind === 'fail') return csv.read;

  const parsed = parseUtUacCountyCsv(csv.text, {
    readOn: ctx.today,
    sourceUrl: UT_UAC_DIRECTORY_URL,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: UT_UAC_DIRECTORY_URL };
  }

  const clean = cleanRows(parsed.rows);
  if (parsed.countyCount < UT_UAC_MIN_COUNTIES || clean.rows.length < UT_UAC_MIN_ROWS) {
    ctx.log.warn('local.ut_uac_directory_incomplete', {
      directory,
      counties: parsed.countyCount,
      rows: clean.rows.length,
    });
    return { kind: 'format', directory, url: UT_UAC_DIRECTORY_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 3, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
