// Illinois Office of the Comptroller Local Government Warehouse Annual Financial Report (AFR)
// officer and budget reader (~6,900 IL local units including townships, fire protection, park,
// library, drainage, water, sanitary, cemetery, and municipal districts).
//
// Parses public Comptroller Warehouse CSV, JSON, and HTML officer rosters and fiscal summaries
// (`https://warehouse.illinoiscomptroller.gov/`), separating elected governing-board officers
// (Supervisors, Trustees, Mayors, Village Presidents, Commissioners, Clerks, Treasurers, Highway
// Commissioners, Assessors) from hired CPAs, accounting firms, attorneys, preparers, and clerical
// staff. Streams transiently in memory and strips all contact PII on read.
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

export const SOURCE_IDS = ['il-comptroller-afr'] as const;

export const IL_COMPTROLLER_AFR_KEY = SOURCE_IDS[0];
export const IL_COMPTROLLER_WAREHOUSE_URL = 'https://warehouse.illinoiscomptroller.gov/';
export const IL_COMPTROLLER_AFR_HOSTS: readonly string[] = [
  'warehouse.illinoiscomptroller.gov',
  'illinoiscomptroller.gov',
  'www.illinoiscomptroller.gov',
  'files.illinoiscomptroller.gov',
];

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(IL_COMPTROLLER_AFR_HOSTS);

export const IL_COMPTROLLER_AFR: DirectorySource = {
  key: IL_COMPTROLLER_AFR_KEY,
  state: 'IL',
  name: 'Illinois Comptroller Local Government Warehouse Annual Financial Reports',
  publisher: 'Illinois Office of the Comptroller',
  url: IL_COMPTROLLER_WAREHOUSE_URL,
  hosts: IL_COMPTROLLER_AFR_HOSTS,
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://illinoiscomptroller.gov/privacy-policy/',
    sentence:
      'Public Annual Financial Report filings submitted under the Illinois Governmental Account Audit Act (50 ILCS 310/) and Comptroller Local Government Warehouse; reads elected board officers and official unit budgets while discarding all contact PII in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'unitSite', 'asOf'],
  notes:
    'Parses Illinois Comptroller Local Government Warehouse AFR CSV, JSON, and HTML officer rosters across ~6,900 Illinois townships, municipalities, and fire/park/library/drainage/water/cemetery special districts, separating elected board members and officers from hired CPAs, attorneys, and clerical preparers.',
};

type IlTitleSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

/** Classifies an Illinois local government unit type into a canonical `DirectoryUnitKind`. */
export function classifyIlUnitKind(unitName: string, rawType?: string | null): DirectoryUnitKind {
  const combined = `${rawType ?? ''} ${unitName}`.toLowerCase();
  if (
    /\b(?:fire\s+protection|fire\s+district|park\s+district|library\s+district|public\s+library|drainage|levee|water\s+district|sanitary\s+district|cemetery\s+district|forest\s+preserve|conservation\s+district|mosquito\s+abatement|river\s+conservancy|street\s+lighting|hospital\s+district|mass\s+transit|water\s+commission|airport\s+authority|special\s+district|multi-?township)\b/u.test(
      combined,
    )
  ) {
    return 'special_district';
  }
  if (/\bschool\s+district\b/u.test(combined)) return 'school_district';
  if (/\btownship\b/u.test(combined)) return 'township';
  if (/\bvillage\b/u.test(combined)) return 'village';
  if (/\bcity\b/u.test(combined)) return 'city';
  if (/\bcounty\b/u.test((rawType ?? '').toLowerCase())) return 'county';
  if (/\btown\b/u.test(combined)) return 'town';
  if (/\bmunicipal(?:ity)?\b/u.test(combined)) return 'municipality';
  return 'special_district';
}

/**
 * Classifies an Illinois AFR officer title, accepting only elected local officers/trustees/board
 * members and strictly rejecting hired CPAs, preparers, attorneys, and appointed staff.
 */
export function classifyIlAfrTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind,
  rawSelection?: string | null,
): IlTitleSpec | null {
  const title = words(rawTitle);
  if (title === '') return null;
  if (rawSelection && /\b(?:appointed|hired|contract|staff|preparer)\b/iu.test(rawSelection)) {
    return null;
  }
  if (EXCLUDED_PREPARER_STAFF_RE.test(title)) return null;

  if (/\b(?:township\s+)?supervisor\b/iu.test(title) && unitKind === 'township') {
    return { officeTitle: 'Supervisor', bodyName: 'Township Board', role: 'Supervisor' };
  }
  if (/\bhighway\s+commissioner\b/iu.test(title)) {
    return { officeTitle: 'Highway Commissioner', bodyName: null, role: null };
  }
  if (/\b(?:multi-?township\s+)?assessor\b/iu.test(title)) {
    return { officeTitle: 'Assessor', bodyName: null, role: null };
  }
  if (/\btownship\s+collector\b/iu.test(title)) {
    return { officeTitle: 'Collector', bodyName: null, role: null };
  }
  if (/\b(?:mayor\s+pro\s*tem(?:pore)?|vice\s+mayor)\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'village' ? 'Trustee' : 'Alderperson',
      bodyName: unitKind === 'village' ? 'Board of Trustees' : 'City Council',
      role: /\bvice\b/iu.test(title) ? 'Vice Mayor' : 'Mayor Pro Tem',
    };
  }
  if (/\bmayor\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'village' ? 'Village President' : 'Mayor',
      bodyName: unitKind === 'village' ? 'Board of Trustees' : 'City Council',
      role: unitKind === 'village' ? 'President' : 'Mayor',
    };
  }
  if (/\b(?:village|town)\s+(?:board\s+)?president\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'town' ? 'Town President' : 'Village President',
      bodyName: 'Board of Trustees',
      role: 'President',
    };
  }
  if (
    /\b(?:alderman|alderwoman|alderperson|council\s*(?:member|man|woman|person)|councilmember|council(?:l)?or)\b/iu.test(
      title,
    )
  ) {
    return { officeTitle: 'Alderperson', bodyName: 'City Council', role: null };
  }
  if (/\b(?:township\s+)?clerk\b/iu.test(title) && unitKind === 'township') {
    return { officeTitle: 'Township Clerk', bodyName: null, role: null };
  }
  if (/\b(?:city|village|town)\s+clerk\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'village' ? 'Village Clerk' : 'City Clerk',
      bodyName: null,
      role: null,
    };
  }
  if (/\b(?:city|village)\s+treasurer\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'village' ? 'Village Treasurer' : 'City Treasurer',
      bodyName: null,
      role: null,
    };
  }
  if (/\bvice[\s-]*president\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'special_district' ? 'Trustee' : 'Board Member',
      bodyName: unitKind === 'special_district' ? 'Board of Trustees' : 'Governing Board',
      role: 'Vice President',
    };
  }
  if (/\b(?:board\s+|district\s+|library\s+|park\s+|fire\s+)?president\b/iu.test(title)) {
    if (unitKind === 'village') {
      return { officeTitle: 'Village President', bodyName: 'Board of Trustees', role: 'President' };
    }
    return {
      officeTitle: unitKind === 'special_district' ? 'Trustee' : 'Board Member',
      bodyName: unitKind === 'special_district' ? 'Board of Trustees' : 'Governing Board',
      role: 'President',
    };
  }
  if (
    /\b(?:township\s+|village\s+|fire\s+|library\s+|park\s+|district\s+)?trustee\b/iu.test(title)
  ) {
    return {
      officeTitle: unitKind === 'township' ? 'Township Trustee' : 'Trustee',
      bodyName: unitKind === 'township' ? 'Township Board' : 'Board of Trustees',
      role: null,
    };
  }
  if (/\b(?:park|drainage|water|sanitary|county|district)?\s*commissioner\b/iu.test(title)) {
    return {
      officeTitle: 'Commissioner',
      bodyName: unitKind === 'county' ? 'County Board' : 'Board of Commissioners',
      role: null,
    };
  }
  if (
    /\b(?:board\s+member|board\s+director|director|board\s+treasurer|board\s+secretary|secretary\/treasurer|treasurer)\b/iu.test(
      title,
    )
  ) {
    if (unitKind === 'special_district') {
      const role = /\btreasurer\b/iu.test(title)
        ? 'Treasurer'
        : /\bsecretary\b/iu.test(title)
          ? 'Secretary'
          : null;
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role };
    }
    if (/\bboard\s+member\b/iu.test(title)) {
      return {
        officeTitle: 'Board Member',
        bodyName: unitKind === 'county' ? 'County Board' : 'Governing Board',
        role: null,
      };
    }
  }
  return null;
}

type RawIlOfficerRecord = {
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

function buildIlAfrOutput(
  records: readonly RawIlOfficerRecord[],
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
    const unitKind = classifyIlUnitKind(unitName, rec.rawType);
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
        state: 'IL',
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

    const titleSpec = classifyIlAfrTitle(rec.officerTitle, unitKind, rec.selection);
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
      `IL Comptroller AFR${fiscalYear ? ` FY${String(fiscalYear)}` : ''} | ${unitName}${county ? ` (${county} County)` : ''} | ${titleSpec.officeTitle}${titleSpec.role ? ` (${titleSpec.role})` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}`,
    );

    const row = directoryRow({
      directory: IL_COMPTROLLER_AFR_KEY,
      unit: { state: 'IL', name: unitName, kind: unitKind, county },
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

/** Parses an Illinois Comptroller Local Government Warehouse AFR CSV export. */
export function parseIlComptrollerAfrCsv(
  csvText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? IL_COMPTROLLER_WAREHOUSE_URL;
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
    /\b(?:unit\s*name|government\s*name|entity\s*name|district\s*name|municipality)\b/u,
  );
  const typeCol = findHeaderIndex(
    headers,
    /\b(?:unit\s*type|description|government\s*type|entity\s*type|type)\b/u,
  );
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const codeCol = findHeaderIndex(
    headers,
    /\b(?:unit\s*code|comptroller\s*code|^code$|entity\s*id)\b/u,
  );
  const fullNameCol = findHeaderIndex(
    headers,
    /\b(?:officer\s*name|official\s*name|full\s*name|member\s*name|^name$)\b/u,
  );
  const firstCol = findHeaderIndex(headers, /\b(?:first\s*name|fname|officer\s*first)\b/u);
  const lastCol = findHeaderIndex(headers, /\b(?:last\s*name|lname|officer\s*last)\b/u);
  const titleCol = findHeaderIndex(
    headers,
    /\b(?:officer\s*title|official\s*title|office\s*title|position|^title$|role)\b/u,
  );
  const selCol = findHeaderIndex(headers, /\b(?:selection|elected|appointed|status)\b/u);
  const seatCol = findHeaderIndex(headers, /\b(?:seat|ward|district|subdistrict|zone)\b/u);
  const fyCol = findHeaderIndex(headers, /\b(?:fiscal\s*year|^fy$|report\s*year|^year$)\b/u);
  const filedCol = findHeaderIndex(headers, /\b(?:filed\s*date|filing\s*date|fy\s*end|as\s*of)\b/u);
  const revCol = findHeaderIndex(headers, /\b(?:total\s*revenue|revenues?)\b/u);
  const expCol = findHeaderIndex(
    headers,
    /\b(?:total\s*expenditure|expenditures?|total\s*budget|budget)\b/u,
  );
  const compCol = findHeaderIndex(headers, /\b(?:compensation|payroll|salaries|officer\s*pay)\b/u);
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

  const records: RawIlOfficerRecord[] = [];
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

  return buildIlAfrOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses an Illinois Comptroller Local Government Warehouse AFR JSON payload. */
export function parseIlComptrollerAfrJson(
  jsonText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? IL_COMPTROLLER_WAREHOUSE_URL;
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

  const items = extractJsonArray(parsed, ['units', 'records', 'data']);
  if (items.length === 0) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const records: RawIlOfficerRecord[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const unitName = pickString(safe, [
      'unit_name',
      'unitname',
      'government_name',
      'entity_name',
      'name',
    ]);
    const rawType = pickString(safe, [
      'unit_type',
      'unittype',
      'description',
      'government_type',
      'entity_type',
      'type',
    ]);
    const county = pickString(safe, ['county', 'county_name']);
    const entityCode = pickString(safe, ['code', 'unit_code', 'comptroller_code', 'entity_id']);
    const fiscalYear = pickValue(safe, ['fiscal_year', 'fy', 'report_year', 'year']);
    const filedDate = pickValue(safe, ['filed_date', 'filing_date', 'fy_end', 'as_of']);
    const totalRevenue = pickValue(safe, ['total_revenue', 'revenue', 'revenues']);
    const totalExpenditure = pickValue(safe, [
      'total_expenditure',
      'expenditure',
      'expenditures',
      'total_budget',
    ]);
    const compensationTotal = pickValue(safe, [
      'compensation_total',
      'compensation',
      'officer_compensation',
    ]);
    const unitSite = pickValue(safe, ['website', 'unit_site', 'official_url', 'url']);

    const nestedOfficers = safe['officers'] ?? safe['officials'] ?? safe['board_members'];
    if (Array.isArray(nestedOfficers)) {
      for (const off of nestedOfficers) {
        if (typeof off !== 'object' || off === null) continue;
        const safeOff = stripPiiRecordFields(off as Record<string, unknown>);
        const officerName =
          pickString(safeOff, ['name', 'full_name', 'officer_name']) ||
          words(
            `${pickString(safeOff, ['first_name', 'first'])} ${pickString(safeOff, ['last_name', 'last'])}`,
          );
        records.push({
          unitName,
          rawType,
          county,
          entityCode,
          officerName,
          officerTitle: pickString(safeOff, ['title', 'office_title', 'position', 'role']),
          selection: pickString(safeOff, ['selection', 'elected_status', 'method']),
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
        pickString(safe, ['officer_name', 'official_name', 'full_name']) ||
        words(
          `${pickString(safe, ['first_name', 'fname'])} ${pickString(safe, ['last_name', 'lname'])}`,
        );
      records.push({
        unitName,
        rawType,
        county,
        entityCode,
        officerName,
        officerTitle: pickString(safe, ['officer_title', 'official_title', 'title', 'position']),
        selection: pickString(safe, ['selection', 'elected_status', 'method']),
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

  return buildIlAfrOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses an Illinois Comptroller Warehouse AFR HTML officer roster table. */
export function parseIlComptrollerAfrHtml(
  html: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? IL_COMPTROLLER_WAREHOUSE_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const records: RawIlOfficerRecord[] = [];
  const pageTitle = words($('h1, h2').first().text());
  const fyMatch = /\b(?:FY|Fiscal\s+Year)\s*(20\d{2})\b/iu.exec($.text());
  const pageFy = fyMatch?.[1] ?? '';

  $('table').each((_idx, table) => {
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const unitCol = findHeaderIndex(headers, /\b(?:unit|government|entity|district)\b/u);
    const typeCol = findHeaderIndex(headers, /\b(?:type|description|category)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const nameCol = findHeaderIndex(headers, /\b(?:officer|official|member|name)\b/u);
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
        const header = headers[col] ?? '';
        if (isPiiColumnHeader(header)) return '';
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
        fiscalYear: fyCol >= 0 ? cell(fyCol) : pageFy,
        filedDate: '',
        totalRevenue: cell(revCol),
        totalExpenditure: cell(expCol),
        compensationTotal: '',
        unitSite,
      });
    });
  });

  return buildIlAfrOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Auto-detects CSV, JSON, or HTML and parses an Illinois Comptroller Warehouse AFR document. */
export function parseIlComptrollerAfrDocument(
  body: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseIlComptrollerAfrJson(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseIlComptrollerAfrHtml(body, options);
  }
  return parseIlComptrollerAfrCsv(body, options);
}

/** Networked reader for the Illinois Comptroller Local Government Warehouse AFR officer roster. */
export async function readIlComptrollerAfr(
  ctx: RunContext,
  options: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? IL_COMPTROLLER_WAREHOUSE_URL;
  const fetched = await streamAfrDocument(ctx, url, 'IL', ALLOWED_HOSTS);
  if (fetched.kind !== 'ok') return readFailure(IL_COMPTROLLER_AFR_KEY, fetched);
  const parsed = parseIlComptrollerAfrDocument(fetched.text, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  return finalizeAfrDirectoryRead(IL_COMPTROLLER_AFR_KEY, fetched.finalUrl, parsed, 1);
}
