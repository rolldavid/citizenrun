// New York 37 BOCES (Boards of Cooperative Educational Services) component-district Board of
// Education directory parser.
//
// Parses standardized NY BOCES component-district Board of Education tables, CSV exports, and
// JSON feeds (`https://www.boces.org/boces-directory/`):
// - Extracts elected component-district Board of Education members (`President`, `Vice President`,
//   `Trustee`/`Member`, optional term-end year aligned with June 30 under NY Educ. Law § 2105).
// - Strictly excludes Superintendents, District Superintendents, District Clerks (appointed
//   non-member officers under NY Educ. Law § 2130), District Treasurers, Student Ex-Officio
//   members, and BOCES cooperative boards themselves (which are appointed by component boards).
// - Strips all contact PII in memory.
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

export const SOURCE_IDS = ['ny-boces-school-boards'] as const;

export const NY_BOCES_SCHOOL_BOARDS_KEY = SOURCE_IDS[0];
export const NY_BOCES_DIRECTORY_URL = 'https://www.boces.org/boces-directory/';

/** All 37 New York State Boards of Cooperative Educational Services (BOCES). */
export const NY_37_BOCES: readonly string[] = Object.freeze([
  'Broome-Tioga BOCES',
  'Capital Region BOCES',
  'Cattaraugus-Allegany BOCES',
  'Cayuga-Onondaga BOCES',
  'Champlain Valley Educational Services (CVES)',
  'Delaware-Chenango-Madison-Otsego (DCMO) BOCES',
  'Dutchess BOCES',
  'Eastern Suffolk BOCES',
  'Erie 1 BOCES',
  'Erie 2-Chautauqua-Cattaraugus BOCES',
  'Franklin-Essex-Hamilton BOCES',
  'Genesee Valley BOCES',
  'Greater Southern Tier (GST) BOCES',
  'Hamilton-Fulton-Montgomery (HFM) BOCES',
  'Herkimer-Fulton-Hamilton-Otsego BOCES',
  'Jefferson-Lewis BOCES',
  'Madison-Oneida BOCES',
  'Monroe 1 BOCES',
  'Monroe 2-Orleans BOCES',
  'Nassau BOCES',
  'Oneida-Herkimer-Madison BOCES',
  'Onondaga-Cortland-Madison (OCM) BOCES',
  'Orange-Ulster BOCES',
  'Orleans/Niagara BOCES',
  'Oswego County BOCES (CiTi)',
  'Otsego Northern Catskills (ONC) BOCES',
  'Putnam/Northern Westchester BOCES',
  'Questar III BOCES',
  'Rockland BOCES',
  'St. Lawrence-Lewis BOCES',
  'Southern Westchester BOCES',
  'Sullivan BOCES',
  'Tompkins-Seneca-Tioga (TST) BOCES',
  'Ulster BOCES',
  'Washington-Saratoga-Warren-Hamilton-Essex (WSWHE) BOCES',
  'Wayne-Finger Lakes BOCES',
  'Western Suffolk BOCES',
]);

export const NY_BOCES_SCHOOL_BOARDS: DirectorySource = {
  key: NY_BOCES_SCHOOL_BOARDS_KEY,
  state: 'NY',
  name: 'New York 37 BOCES Component School District Board Directories',
  publisher: 'New York State BOCES',
  url: NY_BOCES_DIRECTORY_URL,
  hosts: ['www.boces.org', 'boces.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.boces.org/',
    sentence:
      'Public component school district Board of Education directories published across New York State BOCES regions; extracts elected school board trustees while excluding superintendents, district clerks, BOCES boards, and contact PII.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Standardized parser for New York 37 BOCES component-district Board of Education directories (President, Vice President, Trustee/Member, term-end year), strictly excluding Superintendents, District Clerks, District Treasurers, BOCES cooperative boards, and personal contact fields.',
};

const NY_BOCES_NON_MEMBER_RE =
  /\b(?:superintendent|district\s+superintendent|asst\.?\s*superintendent|assistant\s+superintendent|deputy\s+superintendent|district\s+clerk|board\s+clerk|clerk\s+of\s+the\s+board|clerk|district\s+treasurer|school\s+treasurer|treasurer|tax\s+collector|internal\s+claims\s+auditor|claims\s+auditor|business\s+official|business\s+administrator|school\s+attorney|counsel|executive\s+secretary|secretary\s+to\s+the\s+board|student\s+(?:ex-?officio|member|representative)|principal|staff)\b/iu;

const NY_NON_COMPONENT_DISTRICT_RE =
  /\b(?:boces|board\s+of\s+cooperative|cooperative\s+educational\s+services|regional\s+information\s+center)\b/iu;

const NY_TERM_YEAR_RE = /\b(20\d{2})\b/u;

/** Normalizes a New York component school district name; returns null for BOCES itself. */
export function normalizeNyComponentDistrictName(raw: string): string | null {
  const cleaned = cleanUnitLabel(raw);
  if (cleaned === null) return null;
  if (NY_NON_COMPONENT_DISTRICT_RE.test(cleaned)) return null;
  return words(
    cleaned
      .replace(/\bCSD\b/gu, 'Central School District')
      .replace(/\bUFSD\b/gu, 'Union Free School District')
      .replace(/\bEnlarged\s+City\s+SD\b/giu, 'Enlarged City School District'),
  );
}

function parseNyBoardRole(rawRole: string): {
  readonly role: string | null;
  readonly exclude: boolean;
} {
  const text = words(rawRole);
  if (text === '') return { role: null, exclude: false };
  if (NY_BOCES_NON_MEMBER_RE.test(text)) return { role: null, exclude: true };
  if (/\bvice[\s-]*president\b/iu.test(text)) return { role: 'Vice President', exclude: false };
  if (/\bpresident\b/iu.test(text)) return { role: 'President', exclude: false };
  if (/\b(?:trustee|member|board\s+member|board\s+of\s+education)\b/iu.test(text)) {
    return { role: null, exclude: false };
  }
  return { role: null, exclude: false };
}

type RawNyBocesRecord = {
  readonly district: string;
  readonly county: string;
  readonly memberName: string;
  readonly roleText: string;
  readonly termEndText: string;
  readonly unitSite: string;
};

export type NyBocesParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly districtsParsed: number;
  readonly excludedStaffCount: number;
  readonly excludedBocesBoardCount: number;
  readonly unreadLines: readonly string[];
};

function buildNyBocesRows(
  records: readonly RawNyBocesRecord[],
  options: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly defaultCounty?: string | null;
  },
): NyBocesParseResult {
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const seen = new Set<string>();
  const districts = new Set<string>();
  let excludedStaffCount = 0;
  let excludedBocesBoardCount = 0;

  for (const rec of records) {
    if (NY_NON_COMPONENT_DISTRICT_RE.test(rec.district)) {
      excludedBocesBoardCount += 1;
      continue;
    }
    const district = normalizeNyComponentDistrictName(rec.district);
    if (district === null) continue;

    if (NY_BOCES_NON_MEMBER_RE.test(rec.roleText) || NY_BOCES_NON_MEMBER_RE.test(rec.memberName)) {
      excludedStaffCount += 1;
      continue;
    }
    const roleParsed = parseNyBoardRole(rec.roleText);
    if (roleParsed.exclude) {
      excludedStaffCount += 1;
      continue;
    }

    const termMatch = NY_TERM_YEAR_RE.exec(rec.termEndText) ?? NY_TERM_YEAR_RE.exec(rec.roleText);
    const termEnd = termMatch?.[1] ?? null;
    if (termEnd !== null && isTermEndBeyondReaderFloor(`${termEnd}-06-30`, options.readOn)) {
      continue;
    }

    const parsedName = parseAfrHolderName(rec.memberName);
    if (parsedName.holder === null && !parsedName.vacant) {
      if (rec.memberName.trim() !== '') {
        unreadLines.push(`${district} | ${rec.memberName}`);
      }
      continue;
    }

    const county = cleanCountyName(rec.county || options.defaultCounty);
    const unitSite = cleanOfficialSite(rec.unitSite);
    const dedupeKey = [
      district.toLowerCase(),
      county?.toLowerCase() ?? '',
      parsedName.holder?.full.toLowerCase() ?? 'vacant',
    ].join('|');
    if (seen.has(dedupeKey)) continue;

    const quote = words(
      `NY BOCES Directory | ${district}${county ? ` (${county} County)` : ''} | Board of Education${roleParsed.role ? ` (${roleParsed.role})` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}${termEnd ? ` | term ends ${termEnd}` : ''}`,
    );

    const row = directoryRow({
      directory: NY_BOCES_SCHOOL_BOARDS_KEY,
      unit: { state: 'NY', name: district, kind: 'school_district', county },
      officeTitle: 'Board Member',
      bodyName: 'Board of Education',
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
    districts.add(district.toLowerCase());
    rows.push(row);
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    districtsParsed: districts.size,
    excludedStaffCount,
    excludedBocesBoardCount,
    unreadLines: withoutContact(unreadLines),
  };
}

/** Parses a New York BOCES component-district Board of Education HTML table/directory. */
export function parseNyBocesSchoolBoardsHtml(
  html: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
  },
): NyBocesParseResult {
  const sourceUrl = options.sourceUrl ?? NY_BOCES_DIRECTORY_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const records: RawNyBocesRecord[] = [];
  const pageHeading = words($('h1, h2').first().text());

  $('table').each((_idx, table) => {
    const prevHeading = words($(table).prevAll('h2, h3, h4').first().text());
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const districtCol = findHeaderIndex(headers, /\b(?:district|school\s*district|component)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const nameCol = findHeaderIndex(
      headers,
      /\b(?:member\s*name|trustee\s*name|board\s*member\s*name|member|trustee|name|board\s*member)\b/u,
    );
    const roleCol = findHeaderIndex(headers, /\b(?:role|title|office|position)\b/u);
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
        county: countyCol >= 0 ? cell(countyCol) : (options.county ?? ''),
        memberName: cell(nameCol),
        roleText: cell(roleCol),
        termEndText: cell(termCol),
        unitSite,
      });
    });
  });

  return buildNyBocesRows(records, {
    sourceUrl,
    readOn: options.readOn,
    defaultCounty: options.county ?? null,
  });
}

/** Parses a New York BOCES component-district Board of Education CSV export. */
export function parseNyBocesSchoolBoardsCsv(
  csvText: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
  },
): NyBocesParseResult {
  const sourceUrl = options.sourceUrl ?? NY_BOCES_DIRECTORY_URL;
  const grid = parseCsvRows(csvText);
  if (grid.length < 2) {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      excludedBocesBoardCount: 0,
      unreadLines: [],
    };
  }
  const headers = (grid[0] ?? []).map((h) => words(h).toLowerCase());

  const districtCol = findHeaderIndex(headers, /\b(?:district|school\s*district|component)\b/u);
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const nameCol = findHeaderIndex(
    headers,
    /\b(?:member\s*name|trustee\s*name|board\s*member\s*name|member|trustee|full\s*name|name)\b/u,
  );
  const roleCol = findHeaderIndex(headers, /\b(?:role|title|office|position)\b/u);
  const termCol = findHeaderIndex(headers, /\b(?:term|expires?|term\s*end)\b/u);
  const siteCol = findHeaderIndex(headers, /\b(?:website|url)\b/u);

  if (districtCol < 0 || nameCol < 0) {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      excludedBocesBoardCount: 0,
      unreadLines: [],
    };
  }

  const records: RawNyBocesRecord[] = [];
  for (const row of grid.slice(1)) {
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';
    records.push({
      district: cell(districtCol),
      county: countyCol >= 0 ? cell(countyCol) : (options.county ?? ''),
      memberName: cell(nameCol),
      roleText: cell(roleCol),
      termEndText: cell(termCol),
      unitSite: cell(siteCol),
    });
  }

  return buildNyBocesRows(records, {
    sourceUrl,
    readOn: options.readOn,
    defaultCounty: options.county ?? null,
  });
}

/** Parses a New York BOCES component-district Board of Education JSON feed. */
export function parseNyBocesSchoolBoardsJson(
  jsonText: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
  },
): NyBocesParseResult {
  const sourceUrl = options.sourceUrl ?? NY_BOCES_DIRECTORY_URL;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      excludedBocesBoardCount: 0,
      unreadLines: [],
    };
  }
  const items = extractJsonArray(parsed, ['districts', 'data']);
  if (items.length === 0) {
    return {
      rows: [],
      districtsParsed: 0,
      excludedStaffCount: 0,
      excludedBocesBoardCount: 0,
      unreadLines: [],
    };
  }

  const records: RawNyBocesRecord[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const district = pickString(safe, ['district', 'district_name', 'school_district', 'name']);
    const county = pickString(safe, ['county', 'county_name']) || (options.county ?? '');
    const unitSite = pickString(safe, ['website', 'url', 'official_url']);
    const nested = safe['board_members'] ?? safe['trustees'] ?? safe['members'];
    if (Array.isArray(nested)) {
      for (const m of nested) {
        if (typeof m !== 'object' || m === null) continue;
        const sm = stripPiiRecordFields(m as Record<string, unknown>);
        records.push({
          district,
          county,
          memberName: pickString(sm, ['name', 'full_name', 'member_name']),
          roleText: pickString(sm, ['role', 'title', 'office', 'position']),
          termEndText: pickString(sm, ['term_end', 'term_expires', 'term']),
          unitSite,
        });
      }
    } else {
      records.push({
        district,
        county,
        memberName: pickString(safe, ['member_name', 'trustee_name', 'full_name']),
        roleText: pickString(safe, ['role', 'title', 'position']),
        termEndText: pickString(safe, ['term_end', 'term_expires', 'term']),
        unitSite,
      });
    }
  }

  return buildNyBocesRows(records, {
    sourceUrl,
    readOn: options.readOn,
    defaultCounty: options.county ?? null,
  });
}

/** Auto-detects JSON, HTML, or CSV and parses a New York BOCES school board document. */
export function parseNyBocesSchoolBoardsDocument(
  body: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
  },
): NyBocesParseResult {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseNyBocesSchoolBoardsJson(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseNyBocesSchoolBoardsHtml(body, options);
  }
  return parseNyBocesSchoolBoardsCsv(body, options);
}

/** Networked reader for New York 37 BOCES component-district school board directories. */
export async function readNyBocesSchoolBoards(
  ctx: RunContext,
  options: { readonly url?: string; readonly county?: string | null } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? NY_BOCES_DIRECTORY_URL;
  const fetched = await streamTransient(ctx, url, 'NY', 10_000_000);
  if (fetched.kind !== 'ok') return readFailure(NY_BOCES_SCHOOL_BOARDS_KEY, fetched);
  const parsed = parseNyBocesSchoolBoardsDocument(fetched.bytes.toString('utf8'), {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    county: options.county ?? null,
  });
  return finalizeDirectoryRead(
    NY_BOCES_SCHOOL_BOARDS_KEY,
    fetched.finalUrl,
    parsed.rows,
    1,
    parsed.unreadLines,
  );
}
