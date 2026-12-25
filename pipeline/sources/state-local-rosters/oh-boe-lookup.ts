// Ohio County Boards of Elections shared elected-officials lookup on lookup.boe.ohio.gov.
// Posts the public screen form with category X3 (all officials excluding central committee
// members) across the 64 Ohio counties served on the shared host, streaming each HTML response
// strictly in memory so session tokens and contact divs never reach disk or cache.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, titleCasePlace } from './pdf-roster-helpers.ts';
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
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
  FetchFailure,
} from './types.ts';

export const SOURCE_IDS = ['oh-boe-lookup'] as const;

export const OH_BOE_DEFAULT_CATEGORY = 'X3';
const HIDDEN_FIELDS = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'] as const;
const MAX_BYTES = 8_000_000;
const MAX_STALE_DAYS = 14;
const SEP = ' | ';

export type OhioBoeCounty = {
  readonly fips: string;
  readonly county: string;
  readonly slug: string;
};

/** The 64 Ohio counties hosted on lookup.boe.ohio.gov/vtrapp/<slug>/cnm.aspx. */
export const OH_BOE_LOOKUP_COUNTIES: readonly OhioBoeCounty[] = (
  [
    ['39001', 'Adams'],
    ['39003', 'Allen'],
    ['39005', 'Ashland'],
    ['39009', 'Athens'],
    ['39011', 'Auglaize'],
    ['39013', 'Belmont'],
    ['39015', 'Brown'],
    ['39019', 'Carroll'],
    ['39021', 'Champaign'],
    ['39023', 'Clark'],
    ['39027', 'Clinton'],
    ['39029', 'Columbiana'],
    ['39031', 'Coshocton'],
    ['39037', 'Darke'],
    ['39039', 'Defiance'],
    ['39041', 'Delaware'],
    ['39043', 'Erie'],
    ['39045', 'Fairfield'],
    ['39047', 'Fayette'],
    ['39051', 'Fulton'],
    ['39053', 'Gallia'],
    ['39055', 'Geauga'],
    ['39059', 'Guernsey'],
    ['39065', 'Hardin'],
    ['39067', 'Harrison'],
    ['39071', 'Highland'],
    ['39073', 'Hocking'],
    ['39075', 'Holmes'],
    ['39077', 'Huron'],
    ['39079', 'Jackson'],
    ['39081', 'Jefferson'],
    ['39083', 'Knox'],
    ['39087', 'Lawrence'],
    ['39089', 'Licking'],
    ['39091', 'Logan'],
    ['39095', 'Lucas'],
    ['39097', 'Madison'],
    ['39101', 'Marion'],
    ['39103', 'Medina'],
    ['39105', 'Meigs'],
    ['39109', 'Miami'],
    ['39111', 'Monroe'],
    ['39113', 'Montgomery'],
    ['39119', 'Muskingum'],
    ['39121', 'Noble'],
    ['39125', 'Paulding'],
    ['39127', 'Perry'],
    ['39129', 'Pickaway'],
    ['39131', 'Pike'],
    ['39135', 'Preble'],
    ['39137', 'Putnam'],
    ['39139', 'Richland'],
    ['39141', 'Ross'],
    ['39145', 'Scioto'],
    ['39147', 'Seneca'],
    ['39149', 'Shelby'],
    ['39153', 'Summit'],
    ['39157', 'Tuscarawas'],
    ['39159', 'Union'],
    ['39161', 'Van Wert'],
    ['39163', 'Vinton'],
    ['39165', 'Warren'],
    ['39167', 'Washington'],
    ['39169', 'Wayne'],
  ] as const
).map(([fips, county]) => ({
  fips,
  county,
  slug: county.toLowerCase().replace(/\s+/gu, ''),
}));

export function ohioBoeCountyUrl(slug: string): string {
  return `https://lookup.boe.ohio.gov/vtrapp/${slug}/cnm.aspx`;
}

export const OH_BOE_LOOKUP: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Ohio County Boards of Elections — Elected Officials Lookup (All Local Officials)',
  publisher: 'Ohio County Boards of Elections',
  url: ohioBoeCountyUrl('lucas'),
  hosts: ['lookup.boe.ohio.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
    'bodySize',
    'electionYears',
    'asOf',
  ],
  notes:
    'Public county board of elections elected-officials report on lookup.boe.ohio.gov using category X3 across 64 Ohio counties. Streams responses in memory, drops contact divs at parse time, enforces seat counts, skips expired or future-start rows, and flags appointed village roles safely.',
};

export type ParsedOhioBoeRow = {
  readonly officeCode: string | null;
  readonly dedupeKey: string;
  readonly row: DirectoryRow;
};

export type ParsedOhioBoeReport = {
  readonly asOf: string | null;
  readonly rows: readonly ParsedOhioBoeRow[];
  readonly counts: {
    readonly offices: number;
    readonly vacant: number;
    readonly skippedNonLocal: number;
    readonly skippedAppointedStaff: number;
    readonly overSeats: number;
    readonly invalid: number;
    readonly accepted: number;
  };
};

function isValidIsoDate(day: string): boolean {
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return false;
  const parsed = Date.parse(day);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === day;
}

function parseUsDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/((?:19|20)?\d\d)$/u.exec(raw.trim());
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  const day = `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return isValidIsoDate(day) ? day : null;
}

const MAINTENANCE_RE =
  /\b(?:under\s+maintenance|temporarily\s+unavailable|not\s+a\s+customer|service\s+unavailable|application\s+error)\b/iu;

/** True when a 200 response is a maintenance notice or non-customer error page. */
export function isOhioBoeMaintenancePage(html: string): boolean {
  const $ = load(html);
  const text = words($('body').text());
  return (
    $('form select[name="cmbDistrictCat"]').length === 0 &&
    (MAINTENANCE_RE.test(text) || text.length < 40)
  );
}

/** Builds the WebForms POST payload for a confirmed category (default `X3`). */
export function buildOhioBoeFormBody(
  html: string,
  category: string = OH_BOE_DEFAULT_CATEGORY,
): string | null {
  const $ = load(html);
  const form = $('form');
  const select = form.find('select[name="cmbDistrictCat"]');
  const option = select.find(`option[value="${category}"]`);
  if (
    form.length !== 1 ||
    !/(?:^|\/)cnm\.aspx$/iu.test(form.attr('action') ?? '') ||
    form.attr('method')?.toLowerCase() !== 'post' ||
    select.length !== 1 ||
    option.length !== 1 ||
    form.find('input[type=radio][name=output][value=rdo_screen]').length !== 1 ||
    form.find('input[type=submit][name=btnsubmit][value="Display Officials"]').length !== 1
  ) {
    return null;
  }
  const params = new URLSearchParams();
  for (const fieldName of HIDDEN_FIELDS) {
    const field = form.find(`input[type=hidden][name="${fieldName}"]`);
    const value = field.attr('value');
    if (field.length !== 1 || !value) return null;
    params.set(fieldName, value);
  }
  params.set('output', 'rdo_screen');
  params.set('cmbDistrictCat', category);
  params.set('btnsubmit', 'Display Officials');
  return params.toString();
}

const NON_LOCAL_OFFICE_RE =
  /\b(?:president\s+of\s+the\s+united\s+states|u\.?\s*s\.?\s*senator|united\s+states\s+senator|representative\s+to\s+congress|u\.?\s*s\.?\s*representative|governor|lieutenant\s+governor|attorney\s+general|secretary\s+of\s+state|auditor\s+of\s+state|treasurer\s+of\s+state|state\s+senator|state\s+representative|justice\s+of\s+the\s+supreme\s+court|supreme\s+court|court\s+of\s+appeals|state\s+board\s+of\s+education|central\s+comm(?:ittee)?|state\s+central)\b/iu;

const APPOINTED_STAFF_TITLE_RE =
  /\b(?:solicitor|village\s+administrator|city\s+manager|township\s+administrator|finance\s+director|director\s+of\s+finance|safety\s+director|service\s+director|planning\s+director|assistant\s+law\s+director)\b/iu;

const AMBIGUOUS_VILLAGE_OFFICE_RE = /\b(?:clerk|fiscal\s+officer|clerk[\s/-]+treasurer)\b/iu;

const PARTY_MAP: Readonly<Record<string, string>> = {
  D: 'Democratic',
  DEM: 'Democratic',
  R: 'Republican',
  REP: 'Republican',
  I: 'Independent',
  IND: 'Independent',
  L: 'Libertarian',
  LIB: 'Libertarian',
  G: 'Green',
  N: 'Nonpartisan',
  NP: 'Nonpartisan',
};

const BLOCKED_HOLDER_RE =
  /\b(?:vacant|vacancy|unfilled|unknown|resigned|deceased|disputed|pending|office|address|phone|email|none|no\s+candidate|seat)\b/iu;

const HOLDER_LINE_RE = /^(.+?)(?:\s+\(([A-Za-z]{1,3})\))?(?:\s+\*Appointed\*)?$/u;

type ClassifiedOffice = {
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly defaultSelection: 'elected' | null;
};

function cleanUnitLabel(raw: string): string {
  return titleCasePlace(
    words(raw)
      .replace(/^[-–—:,\s]+|[-–—:,\s]+$/gu, '')
      .replace(/\bTW[NP]\.?\b/giu, 'Township')
      .replace(/\bTOWNSHP\b/giu, 'Township')
      .replace(/\bVLG\.?\b/giu, 'Village')
      .replace(/\bLSD\b/gu, 'Local School District')
      .replace(/\bCSD\b/gu, 'City School District')
      .replace(/\bEVSD\b/gu, 'Exempted Village School District')
      .replace(/\bESC\b/gu, 'Educational Service Center'),
  );
}

/**
 * Classifies an Ohio BOE office heading into unit kind, normalized unit name, office title,
 * optional body name, and seat label while respecting appointed-officer safety for village roles.
 */
export function classifyOhioOfficeHeading(
  rawTitle: string,
  countyName: string,
): ClassifiedOffice | 'non_local' | 'appointed_staff' | null {
  const title = words(rawTitle)
    .replace(/\s*\(TERM\s+\d+\)\s*/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (title === '') return null;
  if (NON_LOCAL_OFFICE_RE.test(title)) return 'non_local';
  if (APPOINTED_STAFF_TITLE_RE.test(title)) return 'appointed_staff';

  const countyLabel = `${countyName} County`;

  // Board of Trustees of Public Affairs (villages)
  const bpa =
    /^(?:VILLAGE\s+OF\s+)?(.+?)\s+(?:VILLAGE|VLG\.?)\s+(?:BOARD\s+OF\s+(?:TRUSTEES\s+OF\s+)?PUBLIC\s+AFFAIRS|PUBLIC\s+AFFAIRS(?:\s+BOARD)?)(.*)$/iu.exec(
      title,
    ) ??
    /^(?:BOARD\s+OF\s+(?:TRUSTEES\s+OF\s+)?PUBLIC\s+AFFAIRS)\s*[-–:,]\s*(?:VILLAGE\s+OF\s+)?(.+?)(?:\s+(?:VILLAGE|VLG\.?))?$/iu.exec(
      title,
    );
  if (bpa?.[1]) {
    const place = cleanUnitLabel(bpa[1].replace(/\b(?:VILLAGE|VLG\.?)\b/giu, ''));
    return {
      unit: { state: 'OH', name: place, kind: 'village', county: countyLabel },
      officeTitle: 'Member, Board of Trustees of Public Affairs',
      bodyName: 'Board of Trustees of Public Affairs',
      seat: null,
      defaultSelection: 'elected',
    };
  }

  // School districts and educational service centers
  const school =
    /^(.+?\s+(?:LOCAL\s+SCHOOL\s+DISTRICT|CITY\s+SCHOOL\s+DISTRICT|EXEMPTED\s+VILLAGE\s+SCHOOL\s+DISTRICT|JOINT\s+VOCATIONAL\s+SCHOOL\s+DISTRICT|SCHOOL\s+DISTRICT|LSD|CSD|EVSD|EDUCATIONAL\s+SERVICE\s+CENTER|ESC))\b(.*)$/iu.exec(
      title,
    ) ?? /^(?:MEMBER\s+OF\s+)?BOARD\s+OF\s+EDUCATION\s*[-–:,]\s*(.+)$/iu.exec(title);
  if (school?.[1]) {
    const unitName = cleanUnitLabel(school[1]);
    const rest = words(school[2] ?? '').replace(/^[-–—:,\s]+/u, '');
    const seatMatch = /\b((?:SUBDISTRICT|DISTRICT|WARD)\s+[A-Z0-9-]+|UNEXPIRED\s+TERM)\b/iu.exec(
      rest,
    );
    return {
      unit: { state: 'OH', name: unitName, kind: 'school_district', county: countyLabel },
      officeTitle: 'Member, Board of Education',
      bodyName: 'Board of Education',
      seat: seatMatch?.[1] ? titleCasePlace(seatMatch[1]) : null,
      defaultSelection: 'elected',
    };
  }

  // Townships (handles typos like TOWNSHP, TWP, TWP.)
  const twp =
    /^(.+?)\s+(?:TOWNSHIP|TOWNSHP|TW[NP]\.?)\s+(?:TOWNSHIP\s+|TOWNSHP\s+)?(.+)$/iu.exec(title) ??
    /^(?:TOWNSHIP|TOWNSHP|TW[NP]\.?)\s+(TRUSTEE|FISCAL\s+OFFICER)\s*[-–:,]\s*(.+)$/iu.exec(title);
  if (twp?.[1] && twp[2]) {
    const reversed = /^(?:TRUSTEE|FISCAL\s+OFFICER)$/iu.test(twp[1]);
    const rawPlace = reversed ? twp[2] : twp[1];
    const rawRole = reversed ? twp[1] : twp[2];
    const place = cleanUnitLabel(rawPlace.replace(/\b(?:TOWNSHIP|TOWNSHP|TW[NP]\.?)\b/giu, ''));
    const roleLower = rawRole.toLowerCase();
    const isFiscal = /fiscal\s+officer/u.test(roleLower);
    const isTrustee = /trustee/u.test(roleLower);
    const officeTitle = isFiscal
      ? 'Township Fiscal Officer'
      : isTrustee
        ? 'Township Trustee'
        : titleCasePlace(rawRole);
    return {
      unit: { state: 'OH', name: `${place} Township`, kind: 'township', county: countyLabel },
      officeTitle,
      bodyName: isTrustee ? 'Board of Township Trustees' : null,
      seat: null,
      defaultSelection: isTrustee || isFiscal ? 'elected' : null,
    };
  }

  // Villages
  const village =
    /^VILLAGE\s+OF\s+(.+?)\s*[-–:,]?\s+(MAYOR|COUNCIL(?:\s+MEMBER|\s+AT\s+LARGE)?|MEMBER\s+OF\s+COUNCIL|PRESIDENT\s+OF\s+COUNCIL|CLERK[\s/-]+TREASURER|CLERK|FISCAL\s+OFFICER|TREASURER|MARSHAL)(.*)$/iu.exec(
      title,
    ) ??
    /^(.+?)\s+(?:VILLAGE|VLG\.?)\s+(MAYOR|COUNCIL(?:\s+MEMBER|\s+AT\s+LARGE)?|MEMBER\s+OF\s+COUNCIL|PRESIDENT\s+OF\s+COUNCIL|CLERK[\s/-]+TREASURER|CLERK|FISCAL\s+OFFICER|TREASURER|MARSHAL)(.*)$/iu.exec(
      title,
    );
  if (village?.[1] && village[2]) {
    const place = cleanUnitLabel(village[1]);
    const roleRaw = words(`${village[2]} ${village[3] ?? ''}`);
    const isCouncil = /council/iu.test(roleRaw) && !/president/iu.test(roleRaw);
    const isAmbiguous = AMBIGUOUS_VILLAGE_OFFICE_RE.test(roleRaw);
    const seatMatch = /\b(WARD\s+[A-Z0-9-]+|AT\s+LARGE)\b/iu.exec(roleRaw);
    return {
      unit: { state: 'OH', name: place, kind: 'village', county: countyLabel },
      officeTitle: isCouncil ? 'Village Council Member' : titleCasePlace(roleRaw),
      bodyName: isCouncil ? 'Village Council' : null,
      seat: seatMatch?.[1] ? titleCasePlace(seatMatch[1]) : null,
      // Village clerks and fiscal officers may be appointed under Ohio law; do not assume elected.
      defaultSelection: isAmbiguous ? null : 'elected',
    };
  }

  // Cities
  const city =
    /^CITY\s+OF\s+(.+?)\s*[-–:,]?\s+(MAYOR|PRESIDENT\s+OF\s+COUNCIL|COUNCIL(?:\s+MEMBER|\s+AT\s+LARGE|\s+WARD\s+[A-Z0-9-]+)?|MEMBER\s+OF\s+COUNCIL.*|WARD\s+[A-Z0-9-]+\s+COUNCIL.*|AUDITOR|TREASURER|LAW\s+DIRECTOR|DIRECTOR\s+OF\s+LAW|CLERK\s+OF\s+COUNCIL|MUNICIPAL\s+COURT.*)$/iu.exec(
      title,
    ) ??
    /^(.+?)\s+CITY\s+(MAYOR|PRESIDENT\s+OF\s+COUNCIL|COUNCIL(?:\s+MEMBER|\s+AT\s+LARGE|\s+WARD\s+[A-Z0-9-]+)?|MEMBER\s+OF\s+COUNCIL.*|WARD\s+[A-Z0-9-]+\s+COUNCIL.*|AUDITOR|TREASURER|LAW\s+DIRECTOR|DIRECTOR\s+OF\s+LAW|MUNICIPAL\s+COURT.*)$/iu.exec(
      title,
    );
  if (city?.[1] && city[2]) {
    const place = cleanUnitLabel(city[1]);
    const roleRaw = words(city[2]);
    const isCouncil = /council/iu.test(roleRaw) && !/president|clerk/iu.test(roleRaw);
    const isLawDir = /\blaw\s+director|director\s+of\s+law|clerk\s+of\s+council\b/iu.test(roleRaw);
    const seatMatch = /\b(WARD\s+[A-Z0-9-]+|DISTRICT\s+[A-Z0-9-]+|AT\s+LARGE)\b/iu.exec(roleRaw);
    return {
      unit: { state: 'OH', name: place, kind: 'city', county: countyLabel },
      officeTitle: isCouncil ? 'City Council Member' : titleCasePlace(roleRaw),
      bodyName: isCouncil ? 'City Council' : null,
      seat: seatMatch?.[1] ? titleCasePlace(seatMatch[1]) : null,
      defaultSelection: isLawDir ? null : 'elected',
    };
  }

  // County offices and local courts
  if (
    /\b(?:COUNTY\s+(?:COMMISSIONER|AUDITOR|TREASURER|RECORDER|ENGINEER|CORONER|SHERIFF|EXECUTIVE|COUNCIL)|PROSECUTING\s+ATTORNEY|CLERK\s+OF\s+(?:THE\s+)?COURT(?:S|\s+OF\s+COMMON\s+PLEAS)?|COURT\s+OF\s+COMMON\s+PLEAS|PROBATE\s+(?:COURT|JUDGE)|JUVENILE\s+(?:COURT|JUDGE)|DOMESTIC\s+RELATIONS|MUNICIPAL\s+COURT\s+JUDGE|COUNTY\s+COURT\s+JUDGE|JUDGE\s+OF\s+(?:THE\s+)?(?:COURT|MUNICIPAL|COUNTY))\b/iu.test(
      title,
    )
  ) {
    const isCommissioner = /commissioner/iu.test(title);
    const isCourt = /\b(?:judge|court)\b/iu.test(title) && !/clerk\s+of/iu.test(title);
    const unitKind: DirectoryUnitKind = 'county';
    return {
      unit: { state: 'OH', name: countyLabel, kind: unitKind, county: null },
      officeTitle: titleCasePlace(title),
      bodyName: isCommissioner ? 'Board of County Commissioners' : null,
      seat: isCourt ? null : null,
      defaultSelection: 'elected',
    };
  }

  // Fallback for special districts (park, library, fire, water, sewer, conservancy)
  if (
    /\b(?:PARK|LIBRARY|FIRE|WATER|SEWER|SANITARY|CONSERVANCY|HOSPITAL)\s+DISTRICT\b/iu.test(title)
  ) {
    const m = /^(.+?\s+DISTRICT)\b(.*)$/iu.exec(title);
    const unitName = cleanUnitLabel(m?.[1] ?? title);
    const roleRaw = words(m?.[2] ?? '').replace(/^[-–—:,\s]+/u, '');
    return {
      unit: { state: 'OH', name: unitName, kind: 'special_district', county: countyLabel },
      officeTitle: roleRaw === '' ? 'Board Member' : titleCasePlace(roleRaw),
      bodyName: 'Board of Trustees',
      seat: null,
      defaultSelection: null,
    };
  }

  return null;
}

type OfficeBlock = {
  readonly title: string;
  readonly headerText: string;
  readonly officeCode: string | null;
  readonly holderBlocks: readonly ReturnType<CheerioAPI>[];
};

function extractOfficeBlocks($: CheerioAPI): OfficeBlock[] {
  const wraps = $('.officeWrap').toArray();
  if (wraps.length > 0) {
    return wraps.map((el) => {
      const node = $(el);
      const heading = node.find('.officeHeader h2').first();
      const litSpan = heading.find('span[id$="lit_office"]').first();
      const titleSpan = litSpan.length > 0 ? litSpan : heading.find('span').first();
      const title = words(titleSpan.text());
      const headerText = words(heading.text());
      const hidInput = node
        .find('input[type=hidden][id$="hid_office"], input[type=hidden][name$="hid_office"]')
        .first();
      const officeCode = words(hidInput.attr('value') ?? '') || null;
      const holderBlocks = node
        .find('.officeData')
        .toArray()
        .map((d) => $(d));
      return { title, headerText, officeCode, holderBlocks };
    });
  }

  // Fallback for county layouts that delimit offices with <hr class='officeBreak'/>.
  const bodyHtml = $('form').html() ?? $('body').html() ?? '';
  if (!/<hr[^>]+officeBreak/iu.test(bodyHtml)) return [];
  const chunks = bodyHtml.split(/<hr[^>]*class=['"]?officeBreak['"]?[^>]*\/?>/iu);
  const blocks: OfficeBlock[] = [];
  for (const chunk of chunks) {
    const sub = load(`<div>${chunk}</div>`);
    const heading = sub('.officeHeader h2, h2').first();
    const litSpan = heading.find('span[id$="lit_office"]').first();
    const titleSpan = litSpan.length > 0 ? litSpan : heading.find('span').first();
    const title = words(titleSpan.text() || heading.text());
    if (title === '') continue;
    const headerText = words(heading.text());
    const hidInput = sub(
      'input[type=hidden][id$="hid_office"], input[type=hidden][name$="hid_office"]',
    ).first();
    const officeCode = words(hidInput.attr('value') ?? '') || null;
    const holderBlocks = sub('.officeData')
      .toArray()
      .map((d) => sub(d));
    blocks.push({ title, headerText, officeCode, holderBlocks });
  }
  return blocks;
}

/**
 * Parses an Ohio lookup.boe.ohio.gov X3 (or compatible) HTML report into validated `DirectoryRow`
 * records, stripping all address/phone/email divs strictly in memory.
 */
export function parseOhioBoeLookupHtml(
  html: string,
  opts: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly category?: string;
    readonly maxStaleDays?: number;
  },
): ParsedOhioBoeReport {
  const counts = {
    offices: 0,
    vacant: 0,
    skippedNonLocal: 0,
    skippedAppointedStaff: 0,
    overSeats: 0,
    invalid: 0,
    accepted: 0,
  };
  const empty: ParsedOhioBoeReport = { asOf: null, rows: [], counts };
  if (!isValidIsoDate(opts.readOn) || isOhioBoeMaintenancePage(html)) return empty;

  const $ = load(html);
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated:\s*(\d{1,2}\/\d{1,2}\/(?:20)?\d\d)\s+\d{1,2}:\d\d:\d\d\s+[AP]M/gu,
    ),
  ];
  const asOf = parseUsDate(stamps[0]?.[1] ?? '');
  const maxStaleDays = opts.maxStaleDays ?? MAX_STALE_DAYS;
  if (
    stamps.length !== 1 ||
    asOf === null ||
    asOf > opts.readOn ||
    Date.parse(opts.readOn) - Date.parse(asOf) > maxStaleDays * 86_400_000
  ) {
    return empty;
  }

  const blocks = extractOfficeBlocks($);
  counts.offices = blocks.length;
  if (blocks.length === 0) return { asOf, rows: [], counts };

  const parsedRows: ParsedOhioBoeRow[] = [];

  for (const block of blocks) {
    const classified = classifyOhioOfficeHeading(block.title, opts.county);
    if (classified === 'non_local') {
      counts.skippedNonLocal += 1;
      continue;
    }
    if (classified === 'appointed_staff') {
      counts.skippedAppointedStaff += 1;
      continue;
    }
    if (classified === null) {
      counts.invalid += 1;
      continue;
    }

    const headerRest = block.headerText.startsWith(block.title)
      ? block.headerText.slice(block.title.length)
      : block.headerText;
    const termYearsMatch = /\((\d{1,2})\s+Year\s+Term\)/iu.exec(headerRest);
    const termYears = termYearsMatch?.[1] ? Number.parseInt(termYearsMatch[1], 10) : null;
    const totalSeatsMatch = /Total\s+Seats:\s*(\d+)/iu.exec(headerRest);
    const totalSeats = totalSeatsMatch?.[1] ? Number.parseInt(totalSeatsMatch[1], 10) : null;
    const bodySize = totalSeats !== null && totalSeats >= 1 && totalSeats <= 50 ? totalSeats : null;

    const officeCandidates: ParsedOhioBoeRow[] = [];
    const seenInOffice = new Set<string>();

    for (const dataBlock of block.holderBlocks) {
      const children = dataBlock.children();
      if (children.length < 2) {
        counts.invalid += 1;
        continue;
      }
      // Read ONLY first child (name/party/appointed) and last child (term dates);
      // all middle divs hold residential/office addresses, phones, and emails and are ignored.
      const personText = words(children.first().text());
      const datesText = words(children.last().text());

      if (/\b(?:vacant|vacancy)\b/iu.test(personText)) {
        counts.vacant += 1;
        continue;
      }

      const personMatch = HOLDER_LINE_RE.exec(personText);
      const rawName = words(personMatch?.[1] ?? '');
      const rawPartyCode = personMatch?.[2]?.toUpperCase() ?? null;
      const isAppointed = /\*Appointed\*/iu.test(personText);

      if (rawName === '' || BLOCKED_HOLDER_RE.test(rawName)) {
        counts.invalid += 1;
        continue;
      }
      const holder = holderName(rawName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(rawName, holder)
      ) {
        counts.invalid += 1;
        continue;
      }

      const commMatch = /Commences:\s*(\d{1,2}\/\d{1,2}\/(?:19|20)?\d\d)/iu.exec(datesText);
      const expMatch = /Expires:\s*(\d{1,2}\/\d{1,2}\/(?:19|20)?\d\d)/iu.exec(datesText);
      const nextMatch = /Next\s+Election:\s*(\d{1,2}\/\d{1,2}\/(?:19|20)?\d\d)/iu.exec(datesText);

      const termStart = commMatch?.[1] ? parseUsDate(commMatch[1]) : null;
      const termEnd = expMatch?.[1] ? parseUsDate(expMatch[1]) : null;
      const nextElection = nextMatch?.[1] ? parseUsDate(nextMatch[1]) : null;

      // Require an explicit, unexpired term end date, and do not emit future-commencing officers-elect.
      if (termEnd === null || termEnd <= opts.readOn) {
        counts.invalid += 1;
        continue;
      }
      if (termStart !== null && termStart > opts.readOn) {
        counts.invalid += 1;
        continue;
      }

      const party = rawPartyCode !== null ? (PARTY_MAP[rawPartyCode] ?? null) : null;
      const selection = isAppointed ? 'appointed' : classified.defaultSelection;
      const electionYears =
        nextElection !== null ? [Number.parseInt(nextElection.slice(0, 4), 10)] : [];
      const electionMonth =
        nextElection !== null ? Number.parseInt(nextElection.slice(5, 7), 10) : null;

      const nameKey = holder.full.toLowerCase();
      if (seenInOffice.has(nameKey)) continue;
      seenInOffice.add(nameKey);

      const safeDatesQuote = [
        termStart !== null ? `Commences: ${termStart}` : null,
        `Expires: ${termEnd}`,
      ]
        .filter((part): part is string => part !== null)
        .join(' ');
      const quote = [block.title, personText, safeDatesQuote].join(SEP);

      const dedupeKey = [
        classified.unit.kind ?? '',
        classified.unit.name.toLowerCase(),
        classified.officeTitle.toLowerCase(),
        (classified.seat ?? '').toLowerCase(),
        nameKey,
      ].join('|');

      officeCandidates.push({
        officeCode: block.officeCode,
        dedupeKey,
        row: directoryRow({
          directory: OH_BOE_LOOKUP.key,
          unit: classified.unit,
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder,
          party,
          termStart: isAppointed ? null : termStart,
          termEnd,
          termYears,
          selection,
          electionMonth,
          electionYears,
          bodySize,
          sourceUrl: opts.sourceUrl,
          quote,
          readOn: opts.readOn,
          asOf,
        }),
      });
    }

    // Board-size safety: withhold an office block when parsed active holders exceed declared seats.
    if (bodySize !== null && officeCandidates.length > bodySize) {
      counts.overSeats += officeCandidates.length;
      continue;
    }

    parsedRows.push(...officeCandidates);
  }

  counts.accepted = parsedRows.length;
  return { asOf, rows: parsedRows, counts };
}

/**
 * Deduplicates multi-county districts (such as cross-county school districts) across county reports,
 * keeping the row with the latest termStart (or latest termEnd as tie-breaker).
 */
export function mergeOhioBoeCountyRows(rows: readonly ParsedOhioBoeRow[]): DirectoryRow[] {
  const best = new Map<string, DirectoryRow>();
  for (const item of rows) {
    const existing = best.get(item.dedupeKey);
    if (existing === undefined) {
      best.set(item.dedupeKey, item.row);
      continue;
    }
    const existingStart = existing.termStart ?? '';
    const candidateStart = item.row.termStart ?? '';
    const existingEnd = existing.termEnd ?? '';
    const candidateEnd = item.row.termEnd ?? '';
    if (
      candidateStart > existingStart ||
      (candidateStart === existingStart && candidateEnd > existingEnd)
    ) {
      best.set(item.dedupeKey, item.row);
    }
  }
  return [...best.values()].sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
}

async function fetchOhioBoeScreen(
  ctx: RunContext,
  url: string,
  county: string,
  form?: string,
): Promise<{ readonly kind: 'ok'; readonly html: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      transientStream: true,
      state: 'OH',
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
      ...(form === undefined
        ? {}
        : {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(form),
          }),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.finalUrl !== url || result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', url };
  }
  const html = new TextDecoder().decode(Buffer.concat(chunks));
  const $ = load(html);
  const title = words($('title').text()).replace(/\s*,\s*Ohio,?$/u, '');
  if (
    isOhioBoeMaintenancePage(html) ||
    (title !== '' && title !== `Elected Officials - ${county}`) ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  ) {
    return { kind: 'refused', url, status: 200 };
  }
  return { kind: 'ok', html };
}

/** Reads Ohio county BOE lookup X3 reports across the configured counties. */
export async function readOhioBoeLookup(
  ctx: RunContext,
  opts?: {
    readonly counties?: readonly OhioBoeCounty[];
    readonly category?: string;
  },
): Promise<DirectoryRead> {
  const directory = OH_BOE_LOOKUP.key;
  const counties = opts?.counties ?? OH_BOE_LOOKUP_COUNTIES;
  const category = opts?.category ?? OH_BOE_DEFAULT_CATEGORY;

  const collected: ParsedOhioBoeRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let unread = 0;

  for (const entry of counties) {
    const url = ohioBoeCountyUrl(entry.slug);
    const first = await fetchOhioBoeScreen(ctx, url, entry.county);
    if (first.kind !== 'ok') {
      if (first.kind === 'deferred') return { kind: 'deferred', directory };
      if (first.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    const form = buildOhioBoeFormBody(first.html, category);
    if (form === null) {
      failed.push(url);
      continue;
    }
    const second = await fetchOhioBoeScreen(ctx, url, entry.county, form);
    if (second.kind !== 'ok') {
      if (second.kind === 'deferred') return { kind: 'deferred', directory };
      if (second.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 2;
    const parsed = parseOhioBoeLookupHtml(second.html, {
      county: entry.county,
      sourceUrl: url,
      readOn: ctx.today,
      category,
    });
    unread += parsed.counts.invalid + parsed.counts.overSeats;
    collected.push(...parsed.rows);
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return readFailure(directory, {
        kind: 'refused',
        url: refused[0] ?? OH_BOE_LOOKUP.url,
        status: null,
      });
    }
    return readFailure(directory, { kind: 'fetch_error', url: failed[0] ?? OH_BOE_LOOKUP.url });
  }

  const merged = mergeOhioBoeCountyRows(collected);
  const { rows, droppedContact } = cleanRows(merged);
  if (rows.length === 0) {
    return { kind: 'format', directory, url: OH_BOE_LOOKUP.url };
  }
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
