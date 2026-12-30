// Minnesota Office of the State Auditor (OSA) Local Government Roster & Annual Financial
// Report reader (~1,780 MN townships, cities, counties, and special districts).
//
// Parses public MN OSA entity and elected-official CSV, JSON, and HTML tables
// (`https://www.osa.state.mn.us/reports-data/data/local-government-data/`), retaining elected
// Town Supervisors, Town Clerks, Town Treasurers (Minn. Stat. § 367.03), Mayors, City Council
// Members, County Commissioners, and Special District Board Members while stripping private
// contact fields and excluding hired CPAs, auditors, preparers, and appointed administrators.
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

export const SOURCE_IDS = ['mn-osa-local-roster'] as const;

export const MN_OSA_LOCAL_ROSTER_KEY = SOURCE_IDS[0];
export const MN_OSA_LOCAL_ROSTER_URL =
  'https://www.osa.state.mn.us/reports-data/data/local-government-data/';
export const MN_OSA_LOCAL_ROSTER_HOSTS: readonly string[] = [
  'www.osa.state.mn.us',
  'osa.state.mn.us',
];

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(MN_OSA_LOCAL_ROSTER_HOSTS);

export const MN_OSA_LOCAL_ROSTER: DirectorySource = {
  key: MN_OSA_LOCAL_ROSTER_KEY,
  state: 'MN',
  name: 'Minnesota Office of the State Auditor Local Government Roster',
  publisher: 'Minnesota Office of the State Auditor',
  url: MN_OSA_LOCAL_ROSTER_URL,
  hosts: MN_OSA_LOCAL_ROSTER_HOSTS,
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.osa.state.mn.us/miscellaneous-content/privacy-policy/',
    sentence:
      'Public Minnesota local government financial reporting and official rosters published by the Office of the State Auditor under Minn. Stat. § 6.74; extracts elected officers and fiscal summaries while stripping private contact fields in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'unitSite', 'asOf'],
  notes:
    'Parses public Minnesota OSA local government roster and AFR CSV, JSON, and HTML tables (~1,780 MN townships, cities, and special districts), keeping elected Town Supervisors/Clerks/Treasurers, Mayors, Council Members, and District Board Members while excluding hired CPAs, preparers, and appointed staff.',
};

type MnTitleSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

/** Classifies a Minnesota local government unit into a canonical `DirectoryUnitKind`. */
export function classifyMnUnitKind(unitName: string, rawType?: string | null): DirectoryUnitKind {
  const combined = `${rawType ?? ''} ${unitName}`.toLowerCase();
  if (/\b(?:township|town\s+of|\btown$)\b/u.test(combined)) return 'township';
  if (
    /\b(?:watershed|soil\s+and\s+water|swcd|hospital\s+district|sanitary\s+district|fire\s+district|lake\s+improvement|housing\s+and\s+redevelopment|hra\b|economic\s+development\s+authority|eda\b|port\s+authority|regional\s+development|special\s+district)\b/u.test(
      combined,
    )
  ) {
    return 'special_district';
  }
  if (/\b(?:school\s+district|isd\s*#?\d+)\b/u.test(combined)) return 'school_district';
  if (/\bcity\b/u.test(combined)) return 'city';
  if (/\bcounty\b/u.test((rawType ?? '').toLowerCase())) return 'county';
  if (/\bmunicipal(?:ity)?\b/u.test(combined)) return 'municipality';
  return 'special_district';
}

/**
 * Classifies a Minnesota OSA officer title into a canonical elected office, excluding hired
 * CPAs, auditors, preparers, city administrators, and explicitly appointed clerical staff.
 */
export function classifyMnOsaTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind,
  rawSelection?: string | null,
): MnTitleSpec | null {
  const title = words(rawTitle);
  if (title === '') return null;
  if (rawSelection && /\b(?:appointed|hired|contract|staff|preparer)\b/iu.test(rawSelection)) {
    return null;
  }
  if (EXCLUDED_PREPARER_STAFF_RE.test(title)) return null;

  if (/\b(?:town(?:ship)?\s+)?supervisor\b/iu.test(title)) {
    if (unitKind === 'township') {
      const role = /\bchair\b/iu.test(title) ? 'Chair' : null;
      return { officeTitle: 'Town Supervisor', bodyName: 'Town Board', role };
    }
    if (unitKind === 'special_district') {
      return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors', role: null };
    }
  }
  if (/\b(?:town\s+board\s+chair|board\s+chair)\b/iu.test(title) && unitKind === 'township') {
    return { officeTitle: 'Town Supervisor', bodyName: 'Town Board', role: 'Chair' };
  }
  if (/\b(?:town(?:ship)?\s+)?clerk[-/\s]*treasurer\b/iu.test(title) && unitKind === 'township') {
    return { officeTitle: 'Town Clerk-Treasurer', bodyName: null, role: null };
  }
  if (/\b(?:town(?:ship)?\s+)?clerk\b/iu.test(title) && unitKind === 'township') {
    return { officeTitle: 'Town Clerk', bodyName: null, role: null };
  }
  if (/\b(?:town(?:ship)?\s+)?treasurer\b/iu.test(title) && unitKind === 'township') {
    return { officeTitle: 'Town Treasurer', bodyName: null, role: null };
  }
  if (
    /\b(?:mayor\s+pro\s*tem(?:pore)?|vice\s+mayor)\b/iu.test(title) &&
    (unitKind === 'city' || unitKind === 'municipality')
  ) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: /\bvice\b/iu.test(title) ? 'Vice Mayor' : 'Mayor Pro Tem',
    };
  }
  if (/\bmayor\b/iu.test(title) && (unitKind === 'city' || unitKind === 'municipality')) {
    return { officeTitle: 'Mayor', bodyName: 'City Council', role: 'Mayor' };
  }
  if (
    /\b(?:(?:city\s+)?council\s*(?:member|man|woman|person)?|councilmember|council(?:l)?or|alder(?:man|woman|person))\b/iu.test(
      title,
    )
  ) {
    return { officeTitle: 'Council Member', bodyName: 'City Council', role: null };
  }
  if (/\bcounty\s+commissioner\b/iu.test(title)) {
    return { officeTitle: 'County Commissioner', bodyName: 'County Board', role: null };
  }
  if (
    /\b(?:board\s+member|board\s+president|board\s+chair|director|trustee|commissioner)\b/iu.test(
      title,
    ) &&
    unitKind === 'special_district'
  ) {
    const role = /\bpresident\b/iu.test(title)
      ? 'President'
      : /\bchair\b/iu.test(title)
        ? 'Chair'
        : null;
    return { officeTitle: 'Board Member', bodyName: 'Governing Board', role };
  }
  return null;
}

type RawMnOsaRecord = {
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

function buildMnOsaOutput(
  records: readonly RawMnOsaRecord[],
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
    const unitKind = classifyMnUnitKind(unitName, rec.rawType);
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
        state: 'MN',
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

    const titleSpec = classifyMnOsaTitle(rec.officerTitle, unitKind, rec.selection);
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
      `MN OSA Roster${fiscalYear ? ` FY${String(fiscalYear)}` : ''} | ${unitName}${county ? ` (${county} County)` : ''} | ${titleSpec.officeTitle}${titleSpec.role ? ` (${titleSpec.role})` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}`,
    );

    const row = directoryRow({
      directory: MN_OSA_LOCAL_ROSTER_KEY,
      unit: { state: 'MN', name: unitName, kind: unitKind, county },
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

/** Parses a Minnesota OSA local government roster CSV export. */
export function parseMnOsaLocalRosterCsv(
  csvText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? MN_OSA_LOCAL_ROSTER_URL;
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
    /\b(?:entity\s*name|town\s*name|city\s*name|unit\s*name|government\s*name)\b/u,
  );
  const typeCol = findHeaderIndex(
    headers,
    /\b(?:entity\s*type|government\s*type|unit\s*type|^type$)\b/u,
  );
  const countyCol = findHeaderIndex(headers, /\b(?:county|parententityname)\b/u);
  const codeCol = findHeaderIndex(headers, /\b(?:osa\s*id|entity\s*id|entity\s*code|^code$)\b/u);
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

  const records: RawMnOsaRecord[] = [];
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

  return buildMnOsaOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses a Minnesota OSA local government roster JSON payload. */
export function parseMnOsaLocalRosterJson(
  jsonText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? MN_OSA_LOCAL_ROSTER_URL;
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

  const items = extractJsonArray(parsed, ['entities', 'records', 'data']);
  if (items.length === 0) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const records: RawMnOsaRecord[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const unitName = pickString(safe, [
      'entity_name',
      'town_name',
      'city_name',
      'unit_name',
      'name',
    ]);
    const rawType = pickString(safe, ['entity_type', 'government_type', 'unit_type', 'type']);
    const county = pickString(safe, ['county', 'county_name', 'parententityname']);
    const entityCode = pickString(safe, ['osa_id', 'entity_id', 'entity_code', 'code']);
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

  return buildMnOsaOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses a Minnesota OSA HTML entity & elected-officials table. */
export function parseMnOsaLocalRosterHtml(
  html: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? MN_OSA_LOCAL_ROSTER_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const records: RawMnOsaRecord[] = [];
  const pageTitle = words($('h1, h2').first().text());

  $('table').each((_idx, table) => {
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const unitCol = findHeaderIndex(headers, /\b(?:entity|town|city|government|unit)\b/u);
    const typeCol = findHeaderIndex(headers, /\b(?:type|class|category)\b/u);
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

  return buildMnOsaOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Auto-detects CSV, JSON, or HTML and parses a Minnesota OSA roster document. */
export function parseMnOsaLocalRosterDocument(
  body: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseMnOsaLocalRosterJson(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseMnOsaLocalRosterHtml(body, options);
  }
  return parseMnOsaLocalRosterCsv(body, options);
}

/** Networked reader for the Minnesota Office of the State Auditor Local Government Roster. */
export async function readMnOsaLocalRoster(
  ctx: RunContext,
  options: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? MN_OSA_LOCAL_ROSTER_URL;
  const fetched = await streamAfrDocument(ctx, url, 'MN', ALLOWED_HOSTS);
  if (fetched.kind !== 'ok') return readFailure(MN_OSA_LOCAL_ROSTER_KEY, fetched);
  const parsed = parseMnOsaLocalRosterDocument(fetched.text, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  return finalizeAfrDirectoryRead(MN_OSA_LOCAL_ROSTER_KEY, fetched.finalUrl, parsed, 1);
}
