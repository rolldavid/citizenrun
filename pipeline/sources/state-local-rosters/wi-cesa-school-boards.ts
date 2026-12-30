// Wisconsin 12 CESA (Cooperative Educational Service Agency) standardized school district
// board directory parser covering CESA 1 through CESA 12 across Wisconsin's ~421 school districts.
//
// Wisconsin statutory board rules:
// - Under Wis. Stat. § 120.05, Wisconsin school board officers — President, Vice President,
//   Clerk, and Treasurer — ARE elected members of the school board!
// - Under Wis. Stat. § 120.01, Wisconsin school boards have 3 to 9 elected members (except
//   Milwaukee which has 9). Over-sized lists (> 9 members per district) are rejected as noise.
// - District Administrators, Superintendents, Board Secretaries/Recording Secretaries, Deputy
//   Clerks, and Business Managers are hired staff and are strictly excluded.
// - Strips all contact PII (emails, phones, street addresses, PO boxes) in memory.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { isPiiColumnHeader } from '../audit-rosters/officer-page-extract.ts';
import {
  cleanCountyName,
  cleanOfficialSite,
  cleanUnitLabel,
  extractJsonArray,
  findHeaderIndex,
  parseAfrHolderName,
  parseCsvRows,
  pickString,
  stripPiiRecordFields,
} from '../audit-rosters/state-afr-shared.ts';
import { finalizeDirectoryRead, streamTransient } from './batch23-shared.ts';
import {
  cleanRows,
  directoryRow,
  isTermEndBeyondReaderFloor,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['wi-cesa-school-boards'] as const;

export const WI_CESA_SCHOOL_BOARDS_KEY = SOURCE_IDS[0];
export const WI_CESA_NETWORK_URL = 'https://dpi.wi.gov/cesa';

/** Statutory Wisconsin school board member bounds under Wis. Stat. § 120.01. */
export const WI_CESA_MIN_BOARD_SEATS = 3;
export const WI_CESA_MAX_BOARD_SEATS = 9;

/** All 12 Wisconsin Cooperative Educational Service Agencies (CESA 1 through CESA 12). */
export const WI_12_CESAS: readonly {
  readonly number: number;
  readonly name: string;
  readonly host: string;
}[] = Object.freeze([
  { number: 1, name: 'CESA 1', host: 'www.cesa1.k12.wi.us' },
  { number: 2, name: 'CESA 2', host: 'www.cesa2.org' },
  { number: 3, name: 'CESA 3', host: 'www.cesa3.k12.wi.us' },
  { number: 4, name: 'CESA 4', host: 'www.cesa4.org' },
  { number: 5, name: 'CESA 5', host: 'www.cesa5.org' },
  { number: 6, name: 'CESA 6', host: 'www.cesa6.org' },
  { number: 7, name: 'CESA 7', host: 'www.cesa7.org' },
  { number: 8, name: 'CESA 8', host: 'www.cesa8.org' },
  { number: 9, name: 'CESA 9', host: 'www.cesa9.org' },
  { number: 10, name: 'CESA 10', host: 'www.cesa10.k12.wi.us' },
  { number: 11, name: 'CESA 11', host: 'www.cesa11.k12.wi.us' },
  { number: 12, name: 'CESA 12', host: 'www.cesa12.org' },
]);

export const WI_CESA_SCHOOL_BOARDS: DirectorySource = {
  key: WI_CESA_SCHOOL_BOARDS_KEY,
  state: 'WI',
  name: 'Wisconsin 12 CESA Regional School District Board Directories',
  publisher: 'Wisconsin Cooperative Educational Service Agencies / WI DPI',
  url: WI_CESA_NETWORK_URL,
  hosts: ['dpi.wi.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dpi.wi.gov/policy',
    sentence:
      'Public Wisconsin CESA regional school district directories; parses elected school board President, Vice President, Clerk, Treasurer, and Member seats (Wis. Stat. § 120.05) while excluding district administrators, board secretaries, and contact PII.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Standardized parser for all 12 Wisconsin CESA regional school-board member tables (HTML, CSV, JSON), explicitly retaining elected Clerk and Treasurer board members under Wis. Stat. § 120.05, enforcing the 3-to-9 seat statutory bound, and stripping all contact PII.',
};

const WI_NON_MEMBER_RE =
  /\b(?:district\s+administrator|superintendent|asst\.?\s*superintendent|assistant\s+superintendent|board\s+secretary|recording\s+secretary|secretary\s+to\s+the\s+board|executive\s+assistant|administrative\s+assistant|deputy\s+clerk|business\s+manager|finance\s+director|principal|student\s+(?:representative|member)|cesa\s+administrator|staff)\b/iu;

const WI_TERM_YEAR_RE = /\b(20\d{2})\b/u;

/** Normalizes a Wisconsin school district name into canonical `<Name> School District` form. */
export function normalizeWiDistrictName(raw: string): string | null {
  const cleaned = cleanUnitLabel(raw);
  if (cleaned === null) return null;
  let normalized = words(
    cleaned.replace(/^school\s+district\s+of\s+(.+)$/iu, '$1 School District'),
  );
  if (normalized === '') return null;
  if (!/school\s+district$/iu.test(normalized)) {
    normalized = `${normalized} School District`;
  }
  return normalized;
}

/**
 * Classifies a Wisconsin school board member's role under Wis. Stat. § 120.05.
 * Note that `Clerk` and `Treasurer` ARE elected board members on Wisconsin school boards!
 */
export function parseWiCesaBoardRole(rawRole: string): {
  readonly role: string | null;
  readonly exclude: boolean;
} {
  const text = words(rawRole);
  if (text === '') return { role: null, exclude: false };
  if (WI_NON_MEMBER_RE.test(text)) return { role: null, exclude: true };
  if (/\bvice[\s-]*president\b/iu.test(text)) return { role: 'Vice President', exclude: false };
  if (/\bpresident\b/iu.test(text)) return { role: 'President', exclude: false };
  if (/\bclerk\b/iu.test(text)) return { role: 'Clerk', exclude: false };
  if (/\btreasurer\b/iu.test(text)) return { role: 'Treasurer', exclude: false };
  if (/\b(?:member|board\s+member|director|representative|at[\s-]*large)\b/iu.test(text)) {
    return { role: null, exclude: false };
  }
  return { role: null, exclude: false };
}

type RawWiCesaRecord = {
  readonly district: string;
  readonly county: string;
  readonly cesaRegion: string;
  readonly memberName: string;
  readonly roleText: string;
  readonly seatText: string;
  readonly termEndText: string;
  readonly unitSite: string;
};

export type WiCesaParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly districtsParsed: number;
  readonly excludedStaffCount: number;
  readonly rejectedOversizedDistricts: readonly string[];
  readonly unreadLines: readonly string[];
};

function buildWiCesaRows(
  records: readonly RawWiCesaRecord[],
  options: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly enforceBoardBounds?: boolean;
  },
): WiCesaParseResult {
  const byDistrict = new Map<
    string,
    { readonly displayName: string; readonly rows: DirectoryRow[] }
  >();
  const unreadLines: string[] = [];
  const seen = new Set<string>();
  let excludedStaffCount = 0;

  for (const rec of records) {
    const district = normalizeWiDistrictName(rec.district);
    if (district === null) continue;

    if (WI_NON_MEMBER_RE.test(rec.roleText) || WI_NON_MEMBER_RE.test(rec.memberName)) {
      excludedStaffCount += 1;
      continue;
    }
    const roleParsed = parseWiCesaBoardRole(rec.roleText);
    if (roleParsed.exclude) {
      excludedStaffCount += 1;
      continue;
    }

    const termMatch = WI_TERM_YEAR_RE.exec(rec.termEndText) ?? WI_TERM_YEAR_RE.exec(rec.roleText);
    const termEnd = termMatch?.[1] ?? null;
    if (termEnd !== null && isTermEndBeyondReaderFloor(`${termEnd}-04-30`, options.readOn)) {
      continue;
    }

    const parsedName = parseAfrHolderName(rec.memberName);
    if (parsedName.holder === null && !parsedName.vacant) {
      if (rec.memberName.trim() !== '') {
        unreadLines.push(`${district} | ${rec.memberName}`);
      }
      continue;
    }

    const county = cleanCountyName(rec.county);
    const seat = rec.seatText.trim() !== '' ? cleanUnitLabel(rec.seatText) : null;
    const unitSite = cleanOfficialSite(rec.unitSite);
    const districtKey = district.toLowerCase();
    const dedupeKey = [
      districtKey,
      parsedName.holder?.full.toLowerCase() ?? `vacant:${seat ?? ''}`,
    ].join('|');
    if (seen.has(dedupeKey)) continue;

    const cesaLabel = rec.cesaRegion.trim() !== '' ? rec.cesaRegion.trim() : 'CESA';
    const quote = words(
      `WI ${cesaLabel} Directory | ${district} | School Board Member${roleParsed.role ? ` (${roleParsed.role})` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}${termEnd ? ` | term ends ${termEnd}` : ''}`,
    );

    const row = directoryRow({
      directory: WI_CESA_SCHOOL_BOARDS_KEY,
      unit: { state: 'WI', name: district, kind: 'school_district', county },
      officeTitle: 'Board Member',
      bodyName: 'School Board',
      seat,
      holder: parsedName.holder,
      role: roleParsed.role,
      termEnd,
      selection: 'elected',
      unitSite,
      sourceUrl: options.sourceUrl,
      quote,
      readOn: options.readOn,
      ...(parsedName.vacant ? { vacant: true } : {}),
    });

    if (rowCarriesContact(row)) continue;
    seen.add(dedupeKey);
    const bucket = byDistrict.get(districtKey);
    if (bucket === undefined) {
      byDistrict.set(districtKey, { displayName: district, rows: [row] });
    } else {
      bucket.rows.push(row);
    }
  }

  const enforceBounds = options.enforceBoardBounds ?? true;
  const keptRows: DirectoryRow[] = [];
  const rejectedOversizedDistricts: string[] = [];
  let districtsParsed = 0;

  for (const bucket of byDistrict.values()) {
    if (enforceBounds && bucket.rows.length > WI_CESA_MAX_BOARD_SEATS) {
      rejectedOversizedDistricts.push(bucket.displayName);
      continue;
    }
    if (enforceBounds && bucket.rows.length < WI_CESA_MIN_BOARD_SEATS) {
      continue;
    }
    districtsParsed += 1;
    keptRows.push(...bucket.rows);
  }

  const cleaned = cleanRows(keptRows);
  return {
    rows: cleaned.rows,
    districtsParsed,
    excludedStaffCount,
    rejectedOversizedDistricts,
    unreadLines: withoutContact(unreadLines),
  };
}

/** Parses a Wisconsin CESA regional school board HTML table/directory. */
export function parseWiCesaSchoolBoardsHtml(
  html: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly cesaRegion?: string;
    readonly enforceBoardBounds?: boolean;
  },
): WiCesaParseResult {
  const sourceUrl = options.sourceUrl ?? WI_CESA_NETWORK_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const records: RawWiCesaRecord[] = [];
  const pageHeading = words($('h1, h2').first().text());

  $('table').each((_idx, table) => {
    const prevHeading = words($(table).prevAll('h2, h3, h4').first().text());
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const districtCol = findHeaderIndex(headers, /\b(?:district|school\s*district)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const cesaCol = findHeaderIndex(headers, /\bcesa\b/u);
    const nameCol = findHeaderIndex(
      headers,
      /\b(?:member\s*name|board\s*member\s*name|member|name|board\s*member|official)\b/u,
    );
    const roleCol = findHeaderIndex(headers, /\b(?:role|title|office|position)\b/u);
    const seatCol = findHeaderIndex(headers, /\b(?:seat|area|zone|representation)\b/u);
    const termCol = findHeaderIndex(headers, /\b(?:term|expires?|term\s*end)\b/u);
    const siteCol = findHeaderIndex(headers, /\b(?:website|url)\b/u);

    if (nameCol < 0) return;

    const bodyRows = $(table).find('tbody tr');
    const targetRows = bodyRows.length > 0 ? bodyRows : $(table).find('tr').slice(1);
    targetRows.each((_rIdx, tr) => {
      const cells = $(tr).children('td');
      if (cells.length === 0) return;
      const cell = (col: number): string => {
        if (col < 0 || col >= cells.length) return '';
        if (isPiiColumnHeader(headers[col] ?? '')) return '';
        return words($(cells[col]).text());
      };
      const unitSite =
        siteCol >= 0
          ? ($(cells[siteCol]).find('a[href]').first().attr('href') ?? cell(siteCol))
          : '';
      records.push({
        district: districtCol >= 0 ? cell(districtCol) : prevHeading || pageHeading,
        county: cell(countyCol),
        cesaRegion: cesaCol >= 0 ? cell(cesaCol) : (options.cesaRegion ?? ''),
        memberName: cell(nameCol),
        roleText: cell(roleCol),
        seatText: cell(seatCol),
        termEndText: cell(termCol),
        unitSite,
      });
    });
  });

  return buildWiCesaRows(records, {
    sourceUrl,
    readOn: options.readOn,
    ...(options.enforceBoardBounds !== undefined
      ? { enforceBoardBounds: options.enforceBoardBounds }
      : {}),
  });
}

/** Parses a Wisconsin CESA regional school board CSV export. */
export function parseWiCesaSchoolBoardsCsv(
  csvText: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly cesaRegion?: string;
    readonly enforceBoardBounds?: boolean;
  },
): WiCesaParseResult {
  const sourceUrl = options.sourceUrl ?? WI_CESA_NETWORK_URL;
  const grid = parseCsvRows(csvText);
  if (grid.length < 2) {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      rejectedOversizedDistricts: [],
      unreadLines: [],
    };
  }
  const headers = (grid[0] ?? []).map((h) => words(h).toLowerCase());

  const districtCol = findHeaderIndex(headers, /\b(?:district|school\s*district)\b/u);
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const cesaCol = findHeaderIndex(headers, /\bcesa\b/u);
  const nameCol = findHeaderIndex(
    headers,
    /\b(?:member\s*name|board\s*member\s*name|member|full\s*name|name)\b/u,
  );
  const roleCol = findHeaderIndex(headers, /\b(?:role|title|office|position)\b/u);
  const seatCol = findHeaderIndex(headers, /\b(?:seat|area|zone|representation)\b/u);
  const termCol = findHeaderIndex(headers, /\b(?:term|expires?|term\s*end)\b/u);
  const siteCol = findHeaderIndex(headers, /\b(?:website|url)\b/u);

  if (districtCol < 0 || nameCol < 0) {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      rejectedOversizedDistricts: [],
      unreadLines: [],
    };
  }

  const records: RawWiCesaRecord[] = [];
  for (const row of grid.slice(1)) {
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';
    records.push({
      district: cell(districtCol),
      county: cell(countyCol),
      cesaRegion: cesaCol >= 0 ? cell(cesaCol) : (options.cesaRegion ?? ''),
      memberName: cell(nameCol),
      roleText: cell(roleCol),
      seatText: cell(seatCol),
      termEndText: cell(termCol),
      unitSite: cell(siteCol),
    });
  }

  return buildWiCesaRows(records, {
    sourceUrl,
    readOn: options.readOn,
    ...(options.enforceBoardBounds !== undefined
      ? { enforceBoardBounds: options.enforceBoardBounds }
      : {}),
  });
}

/** Parses a Wisconsin CESA regional school board JSON feed. */
export function parseWiCesaSchoolBoardsJson(
  jsonText: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly cesaRegion?: string;
    readonly enforceBoardBounds?: boolean;
  },
): WiCesaParseResult {
  const sourceUrl = options.sourceUrl ?? WI_CESA_NETWORK_URL;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      rejectedOversizedDistricts: [],
      unreadLines: [],
    };
  }
  const items = extractJsonArray(parsed, ['districts', 'data']);
  if (items.length === 0) {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      rejectedOversizedDistricts: [],
      unreadLines: [],
    };
  }

  const records: RawWiCesaRecord[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const district = pickString(safe, ['district', 'district_name', 'school_district', 'name']);
    const county = pickString(safe, ['county', 'county_name']);
    const cesaRegion = pickString(safe, ['cesa', 'cesa_region']) || (options.cesaRegion ?? '');
    const unitSite = pickString(safe, ['website', 'url', 'official_url']);
    const nested = safe['board_members'] ?? safe['members'];
    if (Array.isArray(nested)) {
      for (const m of nested) {
        if (typeof m !== 'object' || m === null) continue;
        const sm = stripPiiRecordFields(m as Record<string, unknown>);
        records.push({
          district,
          county,
          cesaRegion,
          memberName: pickString(sm, ['name', 'full_name', 'member_name']),
          roleText: pickString(sm, ['role', 'title', 'office', 'position']),
          seatText: pickString(sm, ['seat', 'area', 'zone']),
          termEndText: pickString(sm, ['term_end', 'term_expires', 'term']),
          unitSite,
        });
      }
    } else {
      records.push({
        district,
        county,
        cesaRegion,
        memberName: pickString(safe, ['member_name', 'full_name']),
        roleText: pickString(safe, ['role', 'title', 'position']),
        seatText: pickString(safe, ['seat', 'area', 'zone']),
        termEndText: pickString(safe, ['term_end', 'term_expires', 'term']),
        unitSite,
      });
    }
  }

  return buildWiCesaRows(records, {
    sourceUrl,
    readOn: options.readOn,
    ...(options.enforceBoardBounds !== undefined
      ? { enforceBoardBounds: options.enforceBoardBounds }
      : {}),
  });
}

/** Auto-detects JSON, HTML, or CSV and parses a Wisconsin CESA school board document. */
export function parseWiCesaSchoolBoardsDocument(
  body: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly cesaRegion?: string;
    readonly enforceBoardBounds?: boolean;
  },
): WiCesaParseResult {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseWiCesaSchoolBoardsJson(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseWiCesaSchoolBoardsHtml(body, options);
  }
  return parseWiCesaSchoolBoardsCsv(body, options);
}

/** Networked reader for Wisconsin 12 CESA school board directories. */
export async function readWiCesaSchoolBoards(
  ctx: RunContext,
  options: { readonly url?: string; readonly cesaRegion?: string } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? WI_CESA_NETWORK_URL;
  const fetched = await streamTransient(ctx, url, 'WI', 10_000_000);
  if (fetched.kind !== 'ok') return readFailure(WI_CESA_SCHOOL_BOARDS_KEY, fetched);
  const parsed = parseWiCesaSchoolBoardsDocument(fetched.bytes.toString('utf8'), {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    ...(options.cesaRegion !== undefined ? { cesaRegion: options.cesaRegion } : {}),
  });
  return finalizeDirectoryRead(
    WI_CESA_SCHOOL_BOARDS_KEY,
    fetched.finalUrl,
    parsed.rows,
    1,
    parsed.unreadLines,
  );
}
