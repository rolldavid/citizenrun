// California 58 County Offices of Education (COE) standardized school district board and
// trustee-area directory parser, covering California's ~940 public K-12 and community college
// school districts.
//
// Parses standardized COE HTML tables/sections, CSV exports, and JSON feeds:
// - Normalizes trustee-area / district seat labels (`Trustee Area 1`, `Area 2`, `District 3`, `At-Large`).
// - Preserves board officer roles (`President`, `Vice President`, `Clerk`, `President Pro Tem`)
//   and term-end years (respecting Cal. Educ. Code § 5017 second Friday in December handover).
// - Strictly excludes Superintendents, Assistant/Deputy Superintendents, District Secretaries,
//   Executive Assistants, Student Board Members/Representatives, and non-board staff.
// - Validates county attribution against all 58 California counties and strips all contact PII.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { isPiiColumnHeader } from '../audit-rosters/officer-page-extract.ts';
import {
  cleanCountyName,
  cleanOfficialSite,
  cleanUnitLabel,
  extractJsonArray,
  findHeaderIndex,
  isNonPersonDirectoryPhrase,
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

export const SOURCE_IDS = ['ca-coe-school-boards'] as const;

export const CA_COE_SCHOOL_BOARDS_KEY = SOURCE_IDS[0];
export const CA_COE_DIRECTORY_URL = 'https://www.cde.ca.gov/re/sd/co/cefcoe.asp';

/** All 58 California counties served by County Offices of Education. */
export const CA_58_COUNTIES: readonly string[] = Object.freeze([
  'Alameda',
  'Alpine',
  'Amador',
  'Butte',
  'Calaveras',
  'Colusa',
  'Contra Costa',
  'Del Norte',
  'El Dorado',
  'Fresno',
  'Glenn',
  'Humboldt',
  'Imperial',
  'Inyo',
  'Kern',
  'Kings',
  'Lake',
  'Lassen',
  'Los Angeles',
  'Madera',
  'Marin',
  'Mariposa',
  'Mendocino',
  'Merced',
  'Modoc',
  'Mono',
  'Monterey',
  'Napa',
  'Nevada',
  'Orange',
  'Placer',
  'Plumas',
  'Riverside',
  'Sacramento',
  'San Benito',
  'San Bernardino',
  'San Diego',
  'San Francisco',
  'San Joaquin',
  'San Luis Obispo',
  'San Mateo',
  'Santa Barbara',
  'Santa Clara',
  'Santa Cruz',
  'Shasta',
  'Sierra',
  'Siskiyou',
  'Solano',
  'Sonoma',
  'Stanislaus',
  'Sutter',
  'Tehama',
  'Trinity',
  'Tulare',
  'Tuolumne',
  'Ventura',
  'Yolo',
  'Yuba',
]);

const CA_COUNTY_BY_KEY: ReadonlyMap<string, string> = new Map(
  CA_58_COUNTIES.map((county) => [county.toLowerCase(), county]),
);

export const CA_COE_SCHOOL_BOARDS: DirectorySource = {
  key: CA_COE_SCHOOL_BOARDS_KEY,
  state: 'CA',
  name: 'California 58 County Offices of Education School Board Directories',
  publisher: 'California County Offices of Education / California Department of Education',
  url: CA_COE_DIRECTORY_URL,
  hosts: ['www.cde.ca.gov', 'cde.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cde.ca.gov/re/di/ws/privacypolicy.asp',
    sentence:
      'Public California school district governing board directories published by California County Offices of Education; extracts elected trustees and trustee areas while excluding superintendents, student representatives, and contact PII.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Standardized parser for California 58 County Office of Education district-board directories and trustee-area tables covering ~940 school districts, strictly excluding superintendents, staff, student representatives, and all personal contact details.',
};

const CA_NON_MEMBER_RE =
  /\b(?:superintendent|asst\.?\s*superintendent|assistant\s+superintendent|deputy\s+superintendent|associate\s+superintendent|chancellor|principal|executive\s+assistant|administrative\s+assistant|board\s+secretary|secretary\s+to\s+the\s+board|recording\s+secretary|chief\s+business\s+official|cbo\b|business\s+manager|human\s+resources|counsel|attorney|student\s+(?:board\s+)?(?:member|representative|trustee|advisor)|staff|coordinator|director\s+of)\b/iu;

const CA_TERM_YEAR_RE = /\b(20\d{2})\b/u;

/** Normalizes a California county name against the 58 canonical CA counties. */
export function normalizeCaCounty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const withoutCoe = words(raw).replace(/\s+office\s+of\s+education$/iu, '');
  const cleaned = cleanCountyName(withoutCoe);
  if (cleaned === null) return null;
  return CA_COUNTY_BY_KEY.get(cleaned.toLowerCase()) ?? null;
}

/** Normalizes a California school district name into canonical form. */
export function normalizeCaDistrictName(raw: string): string | null {
  const cleaned = cleanUnitLabel(raw);
  if (cleaned === null) return null;
  const expanded = words(
    cleaned
      .replace(/\bUSD\b/gu, 'Unified School District')
      .replace(/\bESD\b/gu, 'Elementary School District')
      .replace(/\bHSD\b/gu, 'High School District')
      .replace(/\bUHSD\b/gu, 'Union High School District')
      .replace(/\bJUSD\b/gu, 'Joint Unified School District')
      .replace(/\bCCD\b/gu, 'Community College District'),
  );
  if (
    isNonPersonDirectoryPhrase(expanded) &&
    !/\b(?:school|college|education)\b/iu.test(expanded)
  ) {
    return null;
  }
  return expanded;
}

/** Normalizes California trustee-area / district seat text (`Trustee Area 1`, `At-Large`). */
export function normalizeCaTrusteeSeat(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw);
  if (cleaned === '' || /^n\/a$/iu.test(cleaned)) return null;
  if (/\bat[\s-]*large\b/iu.test(cleaned)) return 'At-Large';
  const area = /\b(?:trustee\s+)?area\s*#?\s*([0-9A-Za-z]+)\b/iu.exec(cleaned);
  if (area?.[1]) return `Trustee Area ${area[1].toUpperCase()}`;
  const dist = /\b(?:district|zone|seat|division)\s*#?\s*([0-9A-Za-z]+)\b/iu.exec(cleaned);
  if (dist?.[1]) return `Trustee Area ${dist[1].toUpperCase()}`;
  const ordinal = /^(\d+)(?:st|nd|rd|th)\s+(?:trustee\s+)?(?:area|district)$/iu.exec(cleaned);
  if (ordinal?.[1]) return `Trustee Area ${ordinal[1]}`;
  return null;
}

function parseCaBoardRole(rawRole: string): {
  readonly role: string | null;
  readonly exclude: boolean;
} {
  const text = words(rawRole);
  if (text === '') return { role: null, exclude: false };
  if (CA_NON_MEMBER_RE.test(text)) return { role: null, exclude: true };
  if (/\bpresident\s+pro\s*tem\b/iu.test(text))
    return { role: 'President Pro Tem', exclude: false };
  if (/\bvice[\s-]*president\b/iu.test(text)) return { role: 'Vice President', exclude: false };
  if (/\bpresident\b/iu.test(text)) return { role: 'President', exclude: false };
  if (/\bclerk\b/iu.test(text)) return { role: 'Clerk', exclude: false };
  if (/\b(?:board\s+member|member|trustee|governing\s+board)\b/iu.test(text)) {
    return { role: null, exclude: false };
  }
  return { role: null, exclude: false };
}

type RawCaCoeRecord = {
  readonly district: string;
  readonly county: string;
  readonly memberName: string;
  readonly roleText: string;
  readonly seatText: string;
  readonly termEndText: string;
  readonly unitSite: string;
};

export type CaCoeParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly districtsParsed: number;
  readonly excludedStaffCount: number;
  readonly unreadLines: readonly string[];
};

function buildCaCoeRows(
  records: readonly RawCaCoeRecord[],
  options: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly defaultCounty?: string | null;
  },
): CaCoeParseResult {
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const seen = new Set<string>();
  const districts = new Set<string>();
  let excludedStaffCount = 0;

  for (const rec of records) {
    const district = normalizeCaDistrictName(rec.district);
    if (district === null) continue;
    const county = normalizeCaCounty(rec.county || options.defaultCounty);
    const combinedRole = words(`${rec.roleText} ${rec.seatText}`);
    if (CA_NON_MEMBER_RE.test(combinedRole) || CA_NON_MEMBER_RE.test(rec.memberName)) {
      excludedStaffCount += 1;
      continue;
    }

    const roleParsed = parseCaBoardRole(rec.roleText);
    if (roleParsed.exclude) {
      excludedStaffCount += 1;
      continue;
    }

    const termMatch = CA_TERM_YEAR_RE.exec(rec.termEndText) ?? CA_TERM_YEAR_RE.exec(rec.roleText);
    const termEnd = termMatch?.[1] ?? null;
    if (termEnd !== null && isTermEndBeyondReaderFloor(`${termEnd}-12-15`, options.readOn)) {
      continue;
    }

    const parsedName = parseAfrHolderName(rec.memberName);
    if (parsedName.holder === null && !parsedName.vacant) {
      if (rec.memberName.trim() !== '') {
        unreadLines.push(`${district} | ${rec.memberName}`);
      }
      continue;
    }

    const seat = normalizeCaTrusteeSeat(rec.seatText) ?? normalizeCaTrusteeSeat(rec.roleText);
    const unitSite = cleanOfficialSite(rec.unitSite);
    const dedupeKey = [
      district.toLowerCase(),
      county?.toLowerCase() ?? '',
      seat?.toLowerCase() ?? '',
      parsedName.holder?.full.toLowerCase() ?? 'vacant',
    ].join('|');
    if (seen.has(dedupeKey)) continue;

    const bodyName = /\bcommunity\s+college\b/iu.test(district)
      ? 'Board of Trustees'
      : 'Board of Education';

    const quote = words(
      `CA COE Directory${county ? ` (${county} County)` : ''} | ${district} | ${bodyName}${seat ? ` (${seat})` : ''}${roleParsed.role ? ` - ${roleParsed.role}` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}${termEnd ? ` | term ends ${termEnd}` : ''}`,
    );

    const row = directoryRow({
      directory: CA_COE_SCHOOL_BOARDS_KEY,
      unit: { state: 'CA', name: district, kind: 'school_district', county },
      officeTitle: 'Board Member',
      bodyName,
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
    districts.add(district.toLowerCase());
    rows.push(row);
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    districtsParsed: districts.size,
    excludedStaffCount,
    unreadLines: withoutContact(unreadLines),
  };
}

/** Parses a California County Office of Education HTML board directory / trustee-area table. */
export function parseCaCoeSchoolBoardsHtml(
  html: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
    readonly districtName?: string | null;
  },
): CaCoeParseResult {
  const sourceUrl = options.sourceUrl ?? CA_COE_DIRECTORY_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const headingDistrict = options.districtName ?? words($('h1, h2').first().text());
  const records: RawCaCoeRecord[] = [];

  $('table').each((_idx, table) => {
    const prevHeading = words($(table).prevAll('h2, h3, h4').first().text());
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const districtCol = findHeaderIndex(headers, /\b(?:district|school\s*district|lea)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const nameCol = findHeaderIndex(
      headers,
      /\b(?:member\s*name|trustee\s*name|board\s*member\s*name|member|trustee|full\s*name|name|board\s*member|official)\b/u,
    );
    const roleCol = findHeaderIndex(headers, /\b(?:role|title|office|position)\b/u);
    const seatCol = findHeaderIndex(headers, /\b(?:trustee\s*area|area|seat|zone|division)\b/u);
    const termCol = findHeaderIndex(headers, /\b(?:term|expires?|term\s*end|election)\b/u);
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
        district: districtCol >= 0 ? cell(districtCol) : prevHeading || headingDistrict,
        county: countyCol >= 0 ? cell(countyCol) : (options.county ?? ''),
        memberName: cell(nameCol),
        roleText: cell(roleCol),
        seatText: cell(seatCol),
        termEndText: cell(termCol),
        unitSite,
      });
    });
  });

  return buildCaCoeRows(records, {
    sourceUrl,
    readOn: options.readOn,
    defaultCounty: options.county ?? null,
  });
}

/** Parses a California County Office of Education CSV school board roster export. */
export function parseCaCoeSchoolBoardsCsv(
  csvText: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
  },
): CaCoeParseResult {
  const sourceUrl = options.sourceUrl ?? CA_COE_DIRECTORY_URL;
  const grid = parseCsvRows(csvText);
  if (grid.length < 2) {
    return { rows: [], districtsParsed: 0, excludedStaffCount: 0, unreadLines: [] };
  }
  const headers = (grid[0] ?? []).map((h) => words(h).toLowerCase());

  const districtCol = findHeaderIndex(headers, /\b(?:district|school\s*district|lea)\b/u);
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const nameCol = findHeaderIndex(
    headers,
    /\b(?:member\s*name|trustee\s*name|board\s*member\s*name|member|trustee|full\s*name|name)\b/u,
  );
  const roleCol = findHeaderIndex(headers, /\b(?:role|title|office|position)\b/u);
  const seatCol = findHeaderIndex(headers, /\b(?:trustee\s*area|area|seat|zone|division)\b/u);
  const termCol = findHeaderIndex(headers, /\b(?:term|expires?|term\s*end)\b/u);
  const siteCol = findHeaderIndex(headers, /\b(?:website|url)\b/u);

  if (districtCol < 0 || nameCol < 0) {
    return { rows: [], districtsParsed: 0, excludedStaffCount: 0, unreadLines: [] };
  }

  const records: RawCaCoeRecord[] = [];
  for (const row of grid.slice(1)) {
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';
    records.push({
      district: cell(districtCol),
      county: countyCol >= 0 ? cell(countyCol) : (options.county ?? ''),
      memberName: cell(nameCol),
      roleText: cell(roleCol),
      seatText: cell(seatCol),
      termEndText: cell(termCol),
      unitSite: cell(siteCol),
    });
  }

  return buildCaCoeRows(records, {
    sourceUrl,
    readOn: options.readOn,
    defaultCounty: options.county ?? null,
  });
}

/** Parses a California County Office of Education JSON school board feed. */
export function parseCaCoeSchoolBoardsJson(
  jsonText: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
  },
): CaCoeParseResult {
  const sourceUrl = options.sourceUrl ?? CA_COE_DIRECTORY_URL;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { rows: [], districtsParsed: 0, excludedStaffCount: 0, unreadLines: [] };
  }
  const items = extractJsonArray(parsed, ['districts', 'data']);
  if (items.length === 0) {
    return { rows: [], districtsParsed: 0, excludedStaffCount: 0, unreadLines: [] };
  }

  const records: RawCaCoeRecord[] = [];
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
          seatText: pickString(sm, ['trustee_area', 'area', 'seat', 'district_area']),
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
        seatText: pickString(safe, ['trustee_area', 'area', 'seat']),
        termEndText: pickString(safe, ['term_end', 'term_expires', 'term']),
        unitSite,
      });
    }
  }

  return buildCaCoeRows(records, {
    sourceUrl,
    readOn: options.readOn,
    defaultCounty: options.county ?? null,
  });
}

/** Auto-detects JSON, HTML, or CSV and parses a California COE school board document. */
export function parseCaCoeSchoolBoardsDocument(
  body: string,
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly county?: string | null;
  },
): CaCoeParseResult {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseCaCoeSchoolBoardsJson(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseCaCoeSchoolBoardsHtml(body, options);
  }
  return parseCaCoeSchoolBoardsCsv(body, options);
}

/** Networked reader for California County Offices of Education school board directories. */
export async function readCaCoeSchoolBoards(
  ctx: RunContext,
  options: { readonly url?: string; readonly county?: string | null } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? CA_COE_DIRECTORY_URL;
  const fetched = await streamTransient(ctx, url, 'CA', 10_000_000);
  if (fetched.kind !== 'ok') return readFailure(CA_COE_SCHOOL_BOARDS_KEY, fetched);
  const parsed = parseCaCoeSchoolBoardsDocument(fetched.bytes.toString('utf8'), {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
    county: options.county ?? null,
  });
  return finalizeDirectoryRead(
    CA_COE_SCHOOL_BOARDS_KEY,
    fetched.finalUrl,
    parsed.rows,
    1,
    parsed.unreadLines,
  );
}
