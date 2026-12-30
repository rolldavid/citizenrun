// New York State Comptroller (OSC) Open Book / Local Government Data reader (~1,600+ NY towns,
// villages, cities, counties, fire districts, and special districts).
//
// Parses public NY OSC Open Book / Local Government Data Annual Financial Report (AUD/AFR) CSV,
// JSON, and HTML tables (`https://www.osc.ny.gov/local-government/data`), keeping elected Town
// Supervisors, Town Council Members, Town Clerks, Highway Superintendents, Village Mayors and
// Trustees, Fire District Commissioners (NY Town Law § 174), and County/City officers while
// strictly excluding appointed Chief Fiscal Officer (CFO) contacts, AUD preparers, CPAs,
// bookkeepers, town attorneys, and private contact PII.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  directoryRow,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
} from '../state-local-rosters/types.ts';
import { isPiiColumnHeader } from './officer-page-extract.ts';
import {
  EXCLUDED_PREPARER_STAFF_RE,
  cleanCountyName,
  cleanOfficialSite,
  cleanUnitLabel,
  extractJsonArray,
  finalizeAfrDirectoryRead,
  findHeaderIndex,
  parseAfrAmount,
  parseAfrAsOf,
  parseAfrHolderName,
  parseCsvRows,
  parseFiscalYear,
  pickString,
  pickValue,
  streamAfrDocument,
  stripPiiRecordFields,
  type AfrBudgetSummary,
  type AfrParseOutput,
} from './state-afr-shared.ts';

export const SOURCE_IDS = ['ny-osc-local-officials'] as const;

export const NY_OSC_LOCAL_OFFICIALS_KEY = SOURCE_IDS[0];
export const NY_OSC_LOCAL_DATA_URL = 'https://www.osc.ny.gov/local-government/data';
export const NY_OSC_LOCAL_HOSTS: readonly string[] = [
  'www.osc.ny.gov',
  'osc.ny.gov',
  'wwe2.osc.state.ny.us',
  'wwe2.osc.ny.gov',
  'openbooknewyork.com',
  'www.openbooknewyork.com',
];

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(NY_OSC_LOCAL_HOSTS);

export const NY_OSC_LOCAL_OFFICIALS: DirectorySource = {
  key: NY_OSC_LOCAL_OFFICIALS_KEY,
  state: 'NY',
  name: 'New York State Comptroller Open Book & Local Government Data',
  publisher: 'Office of the New York State Comptroller',
  url: NY_OSC_LOCAL_DATA_URL,
  hosts: NY_OSC_LOCAL_HOSTS,
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.osc.ny.gov/privacy-policy',
    sentence:
      'Public municipal Annual Financial Reports and local government data published by the Office of the New York State Comptroller under NY General Municipal Law § 30; retains elected officers and official unit budgets while excluding appointed fiscal contacts and stripping contact PII.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'unitSite', 'asOf'],
  notes:
    'Parses public NY OSC Open Book and Local Government Data CSV, JSON, and HTML tables (~1,600+ NY towns, villages, fire districts, and special districts), keeping elected Town Supervisors, Council Members, Village Mayors/Trustees, and Fire Commissioners while excluding appointed fiscal contacts, bookkeepers, CPAs, and preparers.',
};

type NyTitleSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

/** Classifies a New York local government entity into a canonical `DirectoryUnitKind`. */
export function classifyNyUnitKind(unitName: string, rawType?: string | null): DirectoryUnitKind {
  const combined = `${rawType ?? ''} ${unitName}`.toLowerCase();
  if (
    /\b(?:fire\s+district|library\s+district|water\s+district|sewer\s+district|sanitation\s+district|park\s+district|lighting\s+district|garbage\s+district|special\s+district|public\s+library)\b/u.test(
      combined,
    )
  ) {
    return 'special_district';
  }
  if (/\b(?:school\s+district|central\s+school|union\s+free)\b/u.test(combined)) {
    return 'school_district';
  }
  if (/\bvillage\b/u.test(combined)) return 'village';
  if (/\btown\b/u.test(combined)) return 'town';
  if (/\bcity\b/u.test(combined)) return 'city';
  if (/\bcounty\b/u.test((rawType ?? '').toLowerCase())) return 'county';
  if (/\bmunicipal(?:ity)?\b/u.test(combined)) return 'municipality';
  return 'special_district';
}

/**
 * Classifies a New York OSC officer title into an elected office, strictly excluding appointed
 * Chief Fiscal Officer (CFO) contacts, village/city appointed clerks-treasurers, CPAs, and preparers.
 */
export function classifyNyOscTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind,
  rawSelection?: string | null,
): NyTitleSpec | null {
  const title = words(rawTitle);
  if (title === '') return null;
  if (rawSelection && /\b(?:appointed|hired|contract|staff|preparer)\b/iu.test(rawSelection)) {
    return null;
  }
  // Under NY Village Law § 4-400, a Village Deputy Mayor is an elected Village Trustee;
  // in NY cities (e.g. NYC), Deputy Mayors are appointed staff and remain excluded below.
  if (unitKind === 'village' && /^\s*(?:village\s+)?deputy\s+mayor\s*$/iu.test(title)) {
    return { officeTitle: 'Village Trustee', bodyName: 'Board of Trustees', role: 'Deputy Mayor' };
  }
  if (EXCLUDED_PREPARER_STAFF_RE.test(title)) return null;
  // NY Village Clerks/Treasurers and Fire District Secretaries are appointed unless stated elected.
  if (
    /\b(?:village\s+clerk|village\s+treasurer|city\s+clerk|fire\s+(?:district\s+)?secretary|fiscal\s+officer|aud\s+contact|budget\s+officer)\b/iu.test(
      title,
    )
  ) {
    return null;
  }

  if (
    /\b(?:town\s+)?supervisor\b/iu.test(title) &&
    (unitKind === 'town' || unitKind === 'county')
  ) {
    return {
      officeTitle: unitKind === 'town' ? 'Town Supervisor' : 'Supervisor',
      bodyName: unitKind === 'town' ? 'Town Board' : 'Board of Supervisors',
      role: unitKind === 'town' ? 'Supervisor' : null,
    };
  }
  if (
    /\b(?:town\s+)?council\s*(?:member|person|man|woman)\b/iu.test(title) &&
    unitKind === 'town'
  ) {
    return { officeTitle: 'Town Council Member', bodyName: 'Town Board', role: null };
  }
  if (/\btown\s+clerk\b/iu.test(title) && unitKind === 'town') {
    return { officeTitle: 'Town Clerk', bodyName: null, role: null };
  }
  if (
    /\b(?:superintendent\s+of\s+highways|highway\s+superintendent)\b/iu.test(title) &&
    unitKind === 'town'
  ) {
    return { officeTitle: 'Highway Superintendent', bodyName: null, role: null };
  }
  if (/\breceiver\s+of\s+taxes\b/iu.test(title) && unitKind === 'town') {
    return { officeTitle: 'Receiver of Taxes', bodyName: null, role: null };
  }
  if (
    /\bdeputy\s+mayor\b/iu.test(title) &&
    (unitKind === 'village' || unitKind === 'city' || unitKind === 'municipality')
  ) {
    return {
      officeTitle: unitKind === 'village' ? 'Village Trustee' : 'Council Member',
      bodyName: unitKind === 'village' ? 'Board of Trustees' : 'City Council',
      role: 'Deputy Mayor',
    };
  }
  if (
    /\bmayor\b/iu.test(title) &&
    (unitKind === 'village' || unitKind === 'city' || unitKind === 'municipality')
  ) {
    return {
      officeTitle: 'Mayor',
      bodyName: unitKind === 'village' ? 'Board of Trustees' : 'City Council',
      role: 'Mayor',
    };
  }
  if (
    /\b(?:village\s+)?trustee\b/iu.test(title) &&
    (unitKind === 'village' || unitKind === 'special_district')
  ) {
    return {
      officeTitle: unitKind === 'village' ? 'Village Trustee' : 'Trustee',
      bodyName: 'Board of Trustees',
      role: null,
    };
  }
  if (
    /\b(?:(?:city\s+|common\s+)?council\s*(?:member|person|man|woman)|councilmember|council(?:l)?or|alder(?:person|man|woman))\b/iu.test(
      title,
    ) &&
    (unitKind === 'city' || unitKind === 'municipality')
  ) {
    return { officeTitle: 'Council Member', bodyName: 'City Council', role: null };
  }
  if (
    /\b(?:fire\s+(?:district\s+)?)?commissioner\b/iu.test(title) &&
    unitKind === 'special_district'
  ) {
    const role = /\bchair\b/iu.test(title) ? 'Chair' : null;
    return {
      officeTitle: /\bfire\b/iu.test(title) ? 'Fire Commissioner' : 'Commissioner',
      bodyName: 'Board of Commissioners',
      role,
    };
  }
  if (/\bcounty\s+executive\b/iu.test(title)) {
    return { officeTitle: 'County Executive', bodyName: null, role: null };
  }
  if (/\b(?:county\s+)?legislator\b/iu.test(title) && unitKind === 'county') {
    return { officeTitle: 'County Legislator', bodyName: 'County Legislature', role: null };
  }
  if (/\b(?:county|city)\s+comptroller\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'county' ? 'County Comptroller' : 'City Comptroller',
      bodyName: null,
      role: null,
    };
  }
  if (/\b(?:county\s+clerk|county\s+treasurer)\b/iu.test(title) && unitKind === 'county') {
    return {
      officeTitle: /\bclerk\b/iu.test(title) ? 'County Clerk' : 'County Treasurer',
      bodyName: null,
      role: null,
    };
  }
  return null;
}

type RawNyOscRecord = {
  readonly unitName: string;
  readonly rawType: string;
  readonly county: string;
  readonly entityCode: string;
  readonly officerName: string;
  readonly officerTitle: string;
  readonly selection: string;
  readonly seat: string;
  readonly fiscalYear: unknown;
  readonly filedDate: unknown;
  readonly totalRevenue: unknown;
  readonly totalExpenditure: unknown;
  readonly compensationTotal: unknown;
  readonly unitSite: unknown;
};

function buildNyOscOutput(
  records: readonly RawNyOscRecord[],
  options: { readonly sourceUrl: string; readonly readOn: string },
): AfrParseOutput {
  const rows: DirectoryRow[] = [];
  const budgets: AfrBudgetSummary[] = [];
  const unreadLines: string[] = [];
  const seenRow = new Set<string>();
  const seenBudget = new Set<string>();
  let excludedStaffCount = 0;
  let droppedContactCount = 0;

  for (const rec of records) {
    const unitName = cleanUnitLabel(rec.unitName);
    if (unitName === null) continue;
    const unitKind = classifyNyUnitKind(unitName, rec.rawType);
    const county = cleanCountyName(rec.county);
    const fiscalYear = parseFiscalYear(rec.fiscalYear);
    const asOf = parseAfrAsOf(rec.filedDate, fiscalYear);
    const unitSite = cleanOfficialSite(rec.unitSite);
    const entityCode = rec.entityCode.trim() !== '' ? rec.entityCode.trim() : null;

    const totalRevenue = parseAfrAmount(rec.totalRevenue);
    const totalExpenditure = parseAfrAmount(rec.totalExpenditure);
    const compensationTotal = parseAfrAmount(rec.compensationTotal);
    const budgetKey = `${unitName.toLowerCase()}|${county?.toLowerCase() ?? ''}|${String(fiscalYear ?? '')}`;
    if (
      !seenBudget.has(budgetKey) &&
      (totalRevenue !== null ||
        totalExpenditure !== null ||
        compensationTotal !== null ||
        unitSite !== null)
    ) {
      seenBudget.add(budgetKey);
      budgets.push({
        state: 'NY',
        unitName,
        unitKind,
        county,
        entityCode,
        fiscalYear,
        totalRevenue,
        totalExpenditure,
        compensationTotal,
        unitSite,
        sourceUrl: options.sourceUrl,
      });
    }

    const titleSpec = classifyNyOscTitle(rec.officerTitle, unitKind, rec.selection);
    if (titleSpec === null) {
      if (rec.officerTitle.trim() !== '') excludedStaffCount += 1;
      continue;
    }

    const parsedName = parseAfrHolderName(rec.officerName);
    if (parsedName.holder === null && !parsedName.vacant) {
      if (rec.officerName.trim() !== '') {
        unreadLines.push(`${unitName} | ${rec.officerTitle} | ${rec.officerName}`);
      }
      continue;
    }

    const seat = rec.seat.trim() !== '' ? cleanUnitLabel(rec.seat) : null;
    const dedupeKey = [
      unitName.toLowerCase(),
      county?.toLowerCase() ?? '',
      titleSpec.officeTitle.toLowerCase(),
      seat?.toLowerCase() ?? '',
      parsedName.holder?.full.toLowerCase() ?? 'vacant',
    ].join('|');
    if (seenRow.has(dedupeKey)) continue;

    const quote = words(
      `NY OSC Local Data${fiscalYear ? ` FY${String(fiscalYear)}` : ''} | ${unitName}${county ? ` (${county} County)` : ''} | ${titleSpec.officeTitle}${titleSpec.role ? ` (${titleSpec.role})` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}`,
    );

    const row = directoryRow({
      directory: NY_OSC_LOCAL_OFFICIALS_KEY,
      unit: { state: 'NY', name: unitName, kind: unitKind, county },
      officeTitle: titleSpec.officeTitle,
      bodyName: titleSpec.bodyName,
      seat,
      holder: parsedName.holder,
      role: titleSpec.role,
      selection: 'elected',
      unitSite,
      asOf,
      sourceUrl: options.sourceUrl,
      quote,
      readOn: options.readOn,
      ...(parsedName.vacant ? { vacant: true } : {}),
    });

    if (rowCarriesContact(row)) {
      droppedContactCount += 1;
      continue;
    }
    seenRow.add(dedupeKey);
    rows.push(row);
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    budgets,
    unreadLines: withoutContact(unreadLines),
    excludedStaffCount,
    droppedContactCount: droppedContactCount + cleaned.droppedContact,
  };
}

/** Parses a New York OSC Open Book / Local Government Data CSV export. */
export function parseNyOscLocalOfficialsCsv(
  csvText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? NY_OSC_LOCAL_DATA_URL;
  const grid = parseCsvRows(csvText);
  if (grid.length < 2) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }
  const headers = (grid[0] ?? []).map((h) => words(h).toLowerCase());

  const unitCol = findHeaderIndex(
    headers,
    /\b(?:entity\s*name|municipality|local\s*government|unit\s*name|district\s*name)\b/u,
  );
  const typeCol = findHeaderIndex(
    headers,
    /\b(?:class\s*description|entity\s*class|entity\s*type|municipality\s*type|^class$|^type$)\b/u,
  );
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const codeCol = findHeaderIndex(
    headers,
    /\b(?:muni\s*code|municipal\s*code|osc\s*code|^code$)\b/u,
  );
  const fullNameCol = findHeaderIndex(
    headers,
    /\b(?:official\s*name|officer\s*name|full\s*name|^name$)\b/u,
  );
  const firstCol = findHeaderIndex(headers, /\b(?:first\s*name|fname)\b/u);
  const lastCol = findHeaderIndex(headers, /\b(?:last\s*name|lname)\b/u);
  const titleCol = findHeaderIndex(headers, /\b(?:title|office|position|role)\b/u);
  const selCol = findHeaderIndex(headers, /\b(?:selection|elected|appointed)\b/u);
  const seatCol = findHeaderIndex(headers, /\b(?:seat|ward|district)\b/u);
  const fyCol = findHeaderIndex(headers, /\b(?:fiscal\s*year|^fy$|report\s*year|^year$)\b/u);
  const filedCol = findHeaderIndex(headers, /\b(?:filed\s*date|filing\s*date|fy\s*end|as\s*of)\b/u);
  const revCol = findHeaderIndex(headers, /\b(?:total\s*revenue|revenues?)\b/u);
  const expCol = findHeaderIndex(headers, /\b(?:total\s*expenditure|expenditures?|budget)\b/u);
  const compCol = findHeaderIndex(headers, /\b(?:compensation|payroll|salaries)\b/u);
  const siteCol = findHeaderIndex(headers, /\b(?:website|web\s*site|official\s*url|^url$)\b/u);

  if (unitCol < 0 || titleCol < 0 || (fullNameCol < 0 && (firstCol < 0 || lastCol < 0))) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const records: RawNyOscRecord[] = [];
  for (const row of grid.slice(1)) {
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';
    const officerName =
      fullNameCol >= 0 ? cell(fullNameCol) : words(`${cell(firstCol)} ${cell(lastCol)}`);
    records.push({
      unitName: cell(unitCol),
      rawType: cell(typeCol),
      county: cell(countyCol),
      entityCode: cell(codeCol),
      officerName,
      officerTitle: cell(titleCol),
      selection: cell(selCol),
      seat: cell(seatCol),
      fiscalYear: cell(fyCol),
      filedDate: cell(filedCol),
      totalRevenue: cell(revCol),
      totalExpenditure: cell(expCol),
      compensationTotal: cell(compCol),
      unitSite: cell(siteCol),
    });
  }

  return buildNyOscOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses a New York OSC Open Book / Local Government Data JSON payload. */
export function parseNyOscLocalOfficialsJson(
  jsonText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? NY_OSC_LOCAL_DATA_URL;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const items = extractJsonArray(parsed, ['entities', 'municipalities', 'data']);
  if (items.length === 0) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const records: RawNyOscRecord[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const unitName = pickString(safe, [
      'entity_name',
      'municipality',
      'local_government',
      'unit_name',
      'name',
    ]);
    const rawType = pickString(safe, [
      'class_description',
      'entity_class',
      'entity_type',
      'class',
      'type',
    ]);
    const county = pickString(safe, ['county', 'county_name']);
    const entityCode = pickString(safe, ['muni_code', 'municipal_code', 'osc_code', 'code']);
    const fiscalYear = pickValue(safe, ['fiscal_year', 'fy', 'report_year', 'year']);
    const filedDate = pickValue(safe, ['filed_date', 'filing_date', 'fy_end', 'as_of']);
    const totalRevenue = pickValue(safe, ['total_revenue', 'revenues']);
    const totalExpenditure = pickValue(safe, ['total_expenditure', 'expenditures']);
    const compensationTotal = pickValue(safe, ['compensation_total', 'compensation']);
    const unitSite = pickValue(safe, ['website', 'unit_site', 'official_url', 'url']);

    const nested = safe['officials'] ?? safe['officers'] ?? safe['board'];
    if (Array.isArray(nested)) {
      for (const off of nested) {
        if (typeof off !== 'object' || off === null) continue;
        const safeOff = stripPiiRecordFields(off as Record<string, unknown>);
        const officerName =
          pickString(safeOff, ['name', 'full_name', 'official_name']) ||
          words(
            `${pickString(safeOff, ['first_name', 'first'])} ${pickString(safeOff, ['last_name', 'last'])}`,
          );
        records.push({
          unitName,
          rawType,
          county,
          entityCode,
          officerName,
          officerTitle: pickString(safeOff, ['title', 'office', 'position', 'role']),
          selection: pickString(safeOff, ['selection', 'elected_status']),
          seat: pickString(safeOff, ['seat', 'ward', 'district']),
          fiscalYear,
          filedDate,
          totalRevenue,
          totalExpenditure,
          compensationTotal,
          unitSite,
        });
      }
    } else {
      const officerName =
        pickString(safe, ['official_name', 'officer_name', 'full_name']) ||
        words(
          `${pickString(safe, ['first_name', 'fname'])} ${pickString(safe, ['last_name', 'lname'])}`,
        );
      records.push({
        unitName,
        rawType,
        county,
        entityCode,
        officerName,
        officerTitle: pickString(safe, ['title', 'office_title', 'position', 'role']),
        selection: pickString(safe, ['selection', 'elected_status']),
        seat: pickString(safe, ['seat', 'ward', 'district']),
        fiscalYear,
        filedDate,
        totalRevenue,
        totalExpenditure,
        compensationTotal,
        unitSite,
      });
    }
  }

  return buildNyOscOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses a New York OSC Open Book / Local Government Data HTML table. */
export function parseNyOscLocalOfficialsHtml(
  html: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? NY_OSC_LOCAL_DATA_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const records: RawNyOscRecord[] = [];
  const pageTitle = words($('h1, h2').first().text());

  $('table').each((_idx, table) => {
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const unitCol = findHeaderIndex(
      headers,
      /\b(?:entity|municipality|local\s*government|unit|district)\b/u,
    );
    const typeCol = findHeaderIndex(headers, /\b(?:class|type|category)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const nameCol = findHeaderIndex(headers, /\b(?:official|officer|name)\b/u);
    const titleCol = findHeaderIndex(headers, /\b(?:title|office|position|role)\b/u);
    const fyCol = findHeaderIndex(headers, /\b(?:fy|fiscal\s*year|year)\b/u);
    const expCol = findHeaderIndex(headers, /\b(?:expenditure|budget)\b/u);
    const revCol = findHeaderIndex(headers, /\b(?:revenue)\b/u);
    const siteCol = findHeaderIndex(headers, /\b(?:website|url)\b/u);

    if (nameCol < 0 || titleCol < 0) return;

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
        unitName: unitCol >= 0 ? cell(unitCol) : pageTitle,
        rawType: cell(typeCol),
        county: cell(countyCol),
        entityCode: '',
        officerName: cell(nameCol),
        officerTitle: cell(titleCol),
        selection: '',
        seat: '',
        fiscalYear: cell(fyCol),
        filedDate: '',
        totalRevenue: cell(revCol),
        totalExpenditure: cell(expCol),
        compensationTotal: '',
        unitSite,
      });
    });
  });

  return buildNyOscOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Auto-detects CSV, JSON, or HTML and parses a New York OSC Local Government Data document. */
export function parseNyOscLocalOfficialsDocument(
  body: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseNyOscLocalOfficialsJson(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseNyOscLocalOfficialsHtml(body, options);
  }
  return parseNyOscLocalOfficialsCsv(body, options);
}

/** Networked reader for the New York State Comptroller Open Book / Local Government Data roster. */
export async function readNyOscLocalOfficials(
  ctx: RunContext,
  options: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? NY_OSC_LOCAL_DATA_URL;
  const fetched = await streamAfrDocument(ctx, url, 'NY', ALLOWED_HOSTS);
  if (fetched.kind !== 'ok') return readFailure(NY_OSC_LOCAL_OFFICIALS_KEY, fetched);
  const parsed = parseNyOscLocalOfficialsDocument(fetched.text, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  return finalizeAfrDirectoryRead(NY_OSC_LOCAL_OFFICIALS_KEY, fetched.finalUrl, parsed, 1);
}
