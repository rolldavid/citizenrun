// Arkansas Division of Elementary and Secondary Education: My School Info
// public school district board directory reader.
//
// Reads per-district detail pages (`https://myschoolinfo.arkansas.gov/Districts/Detail/<LEA>?FY=<fy>`)
// directly from the 233 operating regular Arkansas public school district LEA codes
// grounded in the NCES CCD LEA universe directory (`ST_LEAID`), trying the current
// fiscal year first (`FY=37` for 2026-27) and falling back to the prior fiscal year
// (`FY=36` for 2025-26, `asOf: '2026-06-30'`) when the current year answers "No data".
//
// Streams every response strictly in memory (`transientStream: true`) and strips
// any emails, phones, or street addresses at parse time. Keeps boards of 3 to 9
// members, emits `bodySize` only for statutory 5- or 7-member boards under
// A.C.A. § 6-13-608, excludes charters, cooperatives, non-member staff, and
// districts under state takeover/control, and fails closed on outages or empty reads
// so previously stored rosters are never dropped.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { AR_SCHOOL_DISTRICTS } from './ar-school-districts.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const SOURCE_IDS = ['ar-ade-school-boards'] as const;

export const AR_ADE_DISTRICTS_URL = 'https://myschoolinfo.arkansas.gov/Districts';
export const AR_ADE_DETAIL_BASE_URL = 'https://myschoolinfo.arkansas.gov/Districts/Detail/';
export const DEFAULT_AR_FISCAL_YEAR = 36;
export const PRIMARY_FY_PROBE_LIMIT = 5;

const MAX_HTML_BYTES = 4_000_000;

export const AR_ADE_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AR',
  name: 'Arkansas Division of Elementary and Secondary Education My School Info School Boards',
  publisher: 'Arkansas Division of Elementary and Secondary Education',
  url: AR_ADE_DISTRICTS_URL,
  hosts: ['myschoolinfo.arkansas.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://portal.arkansas.gov/acceptable-use/',
    sentence:
      'Arkansas state portal acceptable use policy and ADE privacy policy place no restriction on automated reading or public reuse of official directories.',
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'electedFrom',
    'bodySize',
    'selection',
    'asOf',
  ],
  notes:
    'Streams Arkansas My School Info per-district detail pages by the 233 NCES-grounded public school district LEA codes strictly in memory (`transientStream: true`), trying the current fiscal year first and falling back to the prior fiscal year when unpublished, recording statutory 5- or 7-member board sizes under A.C.A. § 6-13-608 while excluding charters, staff, state-controlled districts, and contact details.',
};

/**
 * Arkansas school districts under state action/control whose local elected board
 * governance is suspended or modified; held until local governance is confirmed.
 */
export const AR_STATE_CONTROL_DISTRICTS: ReadonlySet<string> = new Set([
  'blytheville school district',
  'helena-west helena school district',
  'helena/west helena school district',
  'helena west helena school district',
  'lee county school district',
  'marvell-elaine school district',
  'marvell elaine school district',
  'marvell school district',
]);

const NON_PUBLIC_DISTRICT_RE =
  /\b(?:charter|academy|academies|cooperative|coop|co-op|virtual|prep|preparatory|stem\s+public|institute|lighthouse|exalt|estem|kipp|lisa|haas\s+hall|imboden\s+area\s+charter|arkansas\s+school\s+for\s+the)\b/iu;

const NON_MEMBER_STAFF_RE =
  /\b(?:superintendent|asst\.?\s+superintendent|assistant\s+superintendent|business\s+manager|attorney|counsel|ex[\s-]*officio|student\s+rep|vacant|vacancy|tbd|pending|unknown|none|no\s+data|unfilled|interim|acting)\b/iu;

const BOARD_ROLE_RE =
  /\b(President|Vice\s+President|Vice-President|Secretary|Disbursing\s+Officer|Legislative\s+Liaison|Treasurer|Board\s+Member|Member)\b/iu;

const ZONE_OR_SEAT_RE = /\b(Zone\s+\d+[A-Z]?|Position\s+\d+|At[\s-]*Large)\b/iu;

const CHROME_HEADING_RE =
  /^(?:state\s*\/\s*educator\s+login|welcome|share\s+report|leave\s+us\s+feedback)$/iu;

const BOOLEAN_ZONED_RE = /^(?:yes|no|n\/a|none|no\s+data)$/iu;

const STREET_ADDRESS_RE =
  /\b\d{1,6}\s+(?:[NESW]\.?\s+)?[A-Za-z0-9'.-]+(?:\s+[A-Za-z0-9'.-]+){0,3}\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Blvd|Boulevard|Ln|Lane|Way|Pkwy|Parkway|Hwy|Highway|Cir|Circle|Ct|Court|Pl|Place)\b\.?/giu;

export type ArDistrictTarget = {
  readonly lea: string;
  readonly name: string;
};

/** Grounded 233 operating regular Arkansas public school district targets from NCES CCD LEA. */
export const AR_DISTRICT_TARGETS: readonly ArDistrictTarget[] = AR_SCHOOL_DISTRICTS.map(
  ({ lea, name }) => ({ lea, name }),
);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeDistrictKey(name: string): string {
  return words(name).toLowerCase().replace(/[-/]+/gu, ' ').replace(/\s+/gu, ' ').trim();
}

function isStateControlDistrict(districtName: string): boolean {
  const lower = districtName.toLowerCase();
  return (
    AR_STATE_CONTROL_DISTRICTS.has(lower) ||
    AR_STATE_CONTROL_DISTRICTS.has(normalizeDistrictKey(districtName))
  );
}

function titleCasePart(part: string, idx: number): string {
  let prefix = '';
  let rest = part;
  while (rest.startsWith('(')) {
    prefix += '(';
    rest = rest.slice(1);
  }
  let suffix = '';
  while (rest.endsWith(')')) {
    suffix = `)${suffix}`;
    rest = rest.slice(0, -1);
  }
  if (rest === '') return `${prefix}${suffix}`;
  let core: string;
  if (/^(?:AR|K12|ISD|SD)$/iu.test(rest)) {
    core = rest.toUpperCase();
  } else if (idx > 0 && prefix === '' && /^(?:of|and|the)$/iu.test(rest)) {
    core = rest.toLowerCase();
  } else {
    core = rest.charAt(0).toUpperCase() + rest.slice(1).toLowerCase();
  }
  return `${prefix}${core}${suffix}`;
}

function titleCaseArDistrict(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s*\(\d{7}\)\s*$/u, '')
    .replace(/\s*-\s*\d{7}\s*$/u, '')
    .trim();
  if (cleaned === '') return '';
  const withSuffix = /\bSchool\s+District\b/iu.test(cleaned)
    ? cleaned
    : `${cleaned} School District`;
  return withSuffix
    .split(' ')
    .map((word, idx) =>
      word
        .split('-')
        .map((part) => titleCasePart(part, idx))
        .join('-'),
    )
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
}

/** Builds the My School Info district detail URL for a 7-digit LEA code and fiscal year. */
export function buildArDetailUrl(lea: string, fiscalYear: number = DEFAULT_AR_FISCAL_YEAR): string {
  return `${AR_ADE_DETAIL_BASE_URL}${encodeURIComponent(lea)}?FY=${String(fiscalYear)}`;
}

/**
 * Computes the Arkansas ADE fiscal-year index for a given ISO date (`YYYY-MM-DD`).
 * Arkansas school fiscal years run July 1 through June 30 (`FY=36` is 2025-26, `FY=37` is 2026-27).
 */
export function arCurrentFiscalYear(todayIso: string): number {
  const match = /^(\d{4})-(\d{2})-\d{2}$/u.exec(todayIso.trim());
  if (!match?.[1] || !match[2]) return DEFAULT_AR_FISCAL_YEAR + 1;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return DEFAULT_AR_FISCAL_YEAR + 1;
  }
  const endYear = month >= 7 ? year + 1 : year;
  return endYear - 1990;
}

/**
 * Maps an Arkansas ADE fiscal-year index (`FY=36` → 2025-26 school year, `FY=37` → 2026-27)
 * to its conservative school-year end ISO date (`2026-06-30` for FY=36). When `readOn` is
 * provided and the fiscal year's end date is still in the future relative to `readOn`, returns
 * `null` so active-year listings use the read date instead of a future `asOf`.
 */
export function arFiscalYearAsOf(fiscalYear: number, readOn?: string): string | null {
  if (!Number.isInteger(fiscalYear) || fiscalYear < 20 || fiscalYear > 60) return null;
  const endYear = 1990 + fiscalYear;
  const endDate = `${String(endYear)}-06-30`;
  if (readOn !== undefined && endDate > readOn) return null;
  return endDate;
}

/**
 * Extracts public school district `(lea, name)` targets from My School Info
 * listing HTML when links or select options are present, skipping charters and cooperatives.
 */
export function parseArDistrictIndex(html: string): readonly ArDistrictTarget[] {
  const $ = load(html);
  const byLea = new Map<string, ArDistrictTarget>();

  const register = (rawLea: string, rawName: string): void => {
    const lea = rawLea.trim();
    if (!/^\d{7}$/u.test(lea)) return;
    const cleanedRaw = words(rawName);
    if (cleanedRaw === '' || NON_PUBLIC_DISTRICT_RE.test(cleanedRaw)) return;
    const name = titleCaseArDistrict(cleanedRaw);
    if (name === '' || NON_PUBLIC_DISTRICT_RE.test(name)) return;
    if (!byLea.has(lea)) {
      byLea.set(lea, { lea, name });
    }
  };

  $('a[href*="/Districts/Detail/"]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const match = /\/Districts\/Detail\/(\d{7})\b/iu.exec(href);
    if (match?.[1]) {
      register(match[1], $(el).text());
    }
  });

  $('option[value]').each((_, el) => {
    const val = $(el).attr('value') ?? '';
    if (/^\d{7}$/u.test(val.trim())) {
      register(val, $(el).text());
    }
  });

  return [...byLea.values()].sort((a, b) => byteOrder(a.lea, b.lea));
}

function stripContact(raw: string): string {
  return words(
    raw
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, ' ')
      .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/gu, ' ')
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' ')
      .replace(STREET_ADDRESS_RE, ' '),
  );
}

type ParsedMember = {
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly full: string;
  readonly role: string | null;
  readonly seat: string | null;
};

function parseMemberEntry(rawEntry: string): ParsedMember | null {
  let working = stripContact(rawEntry);
  if (working === '' || NON_MEMBER_STAFF_RE.test(working)) return null;

  let seat: string | null = null;
  const seatMatch = ZONE_OR_SEAT_RE.exec(working);
  if (seatMatch?.[1]) {
    seat = words(seatMatch[1]).replace(/^At[\s-]*Large$/iu, 'At-Large');
    working = words(working.replace(seatMatch[0], ' '));
  }

  let role: string | null = null;
  const roleMatch = BOARD_ROLE_RE.exec(working);
  if (roleMatch?.[1]) {
    const matchedRole = words(roleMatch[1]).replace(/^Vice-President$/iu, 'Vice President');
    if (!/^(?:Board\s+)?Member$/iu.test(matchedRole)) {
      role = matchedRole;
    }
    working = words(working.replace(roleMatch[0], ' '));
  }

  // Strip parenthetical annotations, leading bullets, colons, dashes, and title prefixes.
  working = words(
    working
      .replace(/\([^)]*\)/gu, ' ')
      .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.)\s+/iu, '')
      .replace(/^[-•*:,;.\s]+|[-•*:,;\s]+$/gu, ''),
  );
  if (working === '' || NON_MEMBER_STAFF_RE.test(working)) return null;

  const parsed = holderName(working);
  if (parsed === null || hasUnsafeComma(working, parsed)) return null;
  return { holder: parsed, full: parsed.full, role, seat };
}

function extractDistrictHeading($: ReturnType<typeof load>): string {
  const blueHeading = $('h1.text-blue').first();
  if (blueHeading.length > 0) {
    const cloned = blueHeading.clone();
    cloned.find('#comparing, .hidden, .label').remove();
    const text = words(cloned.text());
    if (text !== '' && !CHROME_HEADING_RE.test(text)) return text;
  }

  let fallback = '';
  $('h1, h2, .district-name, #districtName').each((_, el) => {
    if (fallback !== '') return;
    const cloned = $(el).clone();
    cloned.find('#comparing, .hidden, .label').remove();
    const text = words(cloned.text());
    if (text !== '' && !CHROME_HEADING_RE.test(text)) {
      fallback = text;
    }
  });
  return fallback;
}

export type ParseArDetailOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly fiscalYear: number;
  readonly districtName?: string;
};

export type ParsedArDetail = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses one Arkansas My School Info district detail page, reading the
 * `County`, `Zoned Status`, and `School Board Members` fields, keeping boards
 * of 3 to 9 members, and setting `bodySize` only for statutory 5- or 7-member
 * boards under A.C.A. § 6-13-608.
 */
export function parseArSchoolBoardDetail(html: string, opts: ParseArDetailOptions): ParsedArDetail {
  const $ = load(html);
  const unread: string[] = [];

  const headingName = extractDistrictHeading($);
  const rawDistrict = opts.districtName ?? headingName;
  let districtName = titleCaseArDistrict(rawDistrict);
  if (districtName === '' || NON_PUBLIC_DISTRICT_RE.test(districtName)) {
    return { rows: [], unread };
  }

  if (isStateControlDistrict(districtName)) {
    return {
      rows: [],
      unread: [`AR ADE ${districtName}: held district under state control/action`],
    };
  }

  // Check if the page itself flags state takeover / Level 5 / fiscal distress control.
  const fullText = words($('body').text());
  if (
    /\b(?:under\s+state\s+(?:control|authority|takeover)|board\s+reconstituted)\b/iu.test(fullText)
  ) {
    return {
      rows: [],
      unread: [`AR ADE ${districtName}: held district flagged as under state control`],
    };
  }

  let county: string | null = null;
  let zonedStatus: string | null = null;
  let memberEntries: string[] = [];

  const inspectLabelValue = (labelRaw: string, valueEl: ReturnType<typeof $>): void => {
    const label = words(labelRaw).replace(/:$/u, '').toLowerCase();
    if (label === 'county') {
      const val = words(valueEl.text()).replace(/\s+County$/iu, '');
      if (val !== '' && /^[A-Za-z .'-]{2,40}$/u.test(val)) county = val;
      return;
    }
    if (label === 'zoned status' || label === 'board election type') {
      const val = words(valueEl.text());
      if (val !== '' && val.length <= 40 && !BOOLEAN_ZONED_RE.test(val)) {
        zonedStatus = val;
      }
      return;
    }
    if (label === 'school board members' || label === 'board members') {
      const liTexts: string[] = [];
      valueEl.find('li').each((_, li) => {
        const t = words($(li).text());
        if (t !== '') liTexts.push(t);
      });
      if (liTexts.length > 0) {
        memberEntries = liTexts;
        return;
      }
      // Preserve `<br>` line breaks before splitting on newlines, semicolons, or commas.
      const cloned = valueEl.clone();
      cloned.find('br').replaceWith('\n');
      const rawText = cloned.text();
      const lines = rawText
        .split(/\r?\n|;\s*/u)
        .map((line) => words(line))
        .filter((line) => line !== '');
      if (lines.length > 1) {
        memberEntries = lines;
      } else if (lines.length === 1) {
        const single = lines[0] ?? '';
        memberEntries = single
          .split(
            /,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV|V|VI|President|Vice\s+President|Vice-President|Secretary|Disbursing\s+Officer|Treasurer|Member|Zone\s+\d+|Position\s+\d+|At[\s-]*Large)\b)/iu,
          )
          .map((s) => words(s))
          .filter((s) => s !== '');
      }
    }
  };

  $('tr').each((_, tr) => {
    const cells = $(tr).children('th, td');
    if (cells.length >= 2) {
      inspectLabelValue(cells.eq(0).text(), cells.eq(1));
    }
  });

  $('dt').each((_, dt) => {
    const dd = $(dt).next('dd');
    if (dd.length > 0) {
      inspectLabelValue($(dt).text(), dd);
    }
  });

  // Disambiguate same-named districts like "Harmony Grove School District (Ouachita)"
  // into canonical unit name + county so downstream unit matching succeeds uniquely.
  const parenCountyMatch = /\s*\(([A-Za-z][A-Za-z .'-]{1,30})\)\s*$/u.exec(districtName);
  if (parenCountyMatch?.[1]) {
    county ??= words(parenCountyMatch[1]).replace(/\s+County$/iu, '');
    districtName = words(districtName.slice(0, parenCountyMatch.index));
  }

  if (memberEntries.length === 0) {
    return { rows: [], unread };
  }

  const byPerson = new Map<string, ParsedMember>();
  for (const entry of memberEntries) {
    const parsed = parseMemberEntry(entry);
    if (parsed === null) continue;
    const key = nameKey(parsed.holder.first, parsed.holder.last) ?? parsed.full.toLowerCase();
    if (!byPerson.has(key)) {
      byPerson.set(key, parsed);
    }
  }

  // Keep boards with 3 to 9 members (accepting vacancies and 9-seat boards such as Little Rock).
  // Reject clearly corrupted/incomplete (< 3) or oversized (> 9) rosters, and record bodySize
  // only when the count matches the statewide statutory sizes (5 or 7 under A.C.A. § 6-13-608).
  if (byPerson.size === 0) {
    return { rows: [], unread };
  }
  if (byPerson.size > 9) {
    return {
      rows: [],
      unread: [`AR ADE ${districtName}: held oversized board (${String(byPerson.size)} > 9)`],
    };
  }
  if (byPerson.size < 3) {
    return {
      rows: [],
      unread: [`AR ADE ${districtName}: held undersized board (${String(byPerson.size)} < 3)`],
    };
  }

  const statutorySize = byPerson.size === 5 || byPerson.size === 7 ? byPerson.size : null;
  const asOf = arFiscalYearAsOf(opts.fiscalYear, opts.readOn);

  const sorted = [...byPerson.values()].sort((a, b) => byteOrder(a.full, b.full));
  const rows: DirectoryRow[] = [];
  for (const member of sorted) {
    const parsedHolder = holderName(member.full);
    if (parsedHolder === null) continue;
    rows.push(
      directoryRow({
        directory: AR_ADE_SCHOOL_BOARDS.key,
        unit: {
          state: 'AR',
          name: districtName,
          kind: 'school_district',
          county,
        },
        officeTitle: 'School Board Member',
        bodyName: 'Board of Education',
        seat: member.seat,
        holder: parsedHolder,
        role: member.role,
        electedFrom: zonedStatus,
        bodySize: statutorySize,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${districtName} | School Board Member | ${parsedHolder.full}`,
        readOn: opts.readOn,
        asOf,
      }),
    );
  }

  return { rows, unread };
}

type StreamHtmlResult =
  { readonly kind: 'ok'; readonly url: string; readonly text: string } | FetchFailure;

async function streamHtml(ctx: RunContext, url: string): Promise<StreamHtmlResult> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'AR',
      maxBytes: MAX_HTML_BYTES,
      transientStream: true,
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
  if (res.aborted || res.status !== 200) {
    return res.status === 403
      ? { kind: 'refused', url, status: 403 }
      : { kind: 'fetch_error', url };
  }
  return {
    kind: 'ok',
    url: res.finalUrl,
    text: Buffer.concat(chunks).toString('utf8'),
  };
}

export type ArAdeSchoolBoardsOptions = {
  /** Primary fiscal year to try first (defaults to current Arkansas fiscal year from `ctx.today`). */
  readonly fiscalYear?: number;
  /** Fallback fiscal year when the primary year prints "No data" (defaults to `primary - 1`; pass `null` to disable). */
  readonly fallbackFiscalYear?: number | null;
  /** Optional subset of district targets (defaults to all 233 NCES-grounded Arkansas districts). */
  readonly districts?: readonly ArDistrictTarget[];
  /** Optional cap on number of districts read (for bounded runs and tests). */
  readonly maxDistricts?: number;
};

/**
 * Reads Arkansas public school district board rosters from My School Info by iterating
 * the 233 NCES-grounded Arkansas district LEA codes directly.
 *
 * Always probes the current fiscal year first (`FY=37` for 2026-27) and falls back to the
 * prior fiscal year (`FY=36` for 2025-26, `asOf: '2026-06-30'`) when the current year answers
 * `"No data"`. Fails closed (returning a non-`ok` outcome rather than an empty or collapsed
 * roster) on network errors, refusals, or empty reads so stored rosters are preserved.
 */
export async function readArAdeSchoolBoards(
  ctx: RunContext,
  options: ArAdeSchoolBoardsOptions = {},
): Promise<DirectoryRead> {
  const directory = AR_ADE_SCHOOL_BOARDS.key;
  const primaryFy = options.fiscalYear ?? arCurrentFiscalYear(ctx.today);
  const fallbackFy =
    options.fallbackFiscalYear === undefined
      ? primaryFy > 20
        ? primaryFy - 1
        : null
      : options.fallbackFiscalYear;

  const allTargets = options.districts ?? AR_DISTRICT_TARGETS;
  const selected =
    options.maxDistricts !== undefined ? allTargets.slice(0, options.maxDistricts) : allTargets;
  if (selected.length === 0) {
    return { kind: 'format', directory, url: AR_ADE_DISTRICTS_URL };
  }

  const totalEligible = selected.filter((t) => !isStateControlDistrict(t.name)).length;

  let documents = 0;
  let succeededDistricts = 0;
  let primaryPopulated = false;
  let primaryEmptyProbes = 0;
  let abortedKind: 'refused' | 'deferred' | null = null;
  let refusedStatus: number | null = null;

  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const target of selected) {
    if (isStateControlDistrict(target.name)) {
      unreadLines.push(`AR ADE ${target.name}: held district under state control/action`);
      continue;
    }

    let handled = false;
    const shouldTryPrimary =
      fallbackFy === null || primaryPopulated || primaryEmptyProbes < PRIMARY_FY_PROBE_LIMIT;

    if (shouldTryPrimary) {
      const primaryUrl = buildArDetailUrl(target.lea, primaryFy);
      const primaryRes = await streamHtml(ctx, primaryUrl);
      if (primaryRes.kind === 'refused') {
        refused.push(primaryUrl);
        refusedStatus = primaryRes.status;
        abortedKind = 'refused';
        break;
      }
      if (primaryRes.kind === 'deferred') {
        abortedKind = 'deferred';
        break;
      }
      if (primaryRes.kind === 'fetch_error') {
        failed.push(primaryUrl);
        continue;
      }

      documents += 1;
      const parsed = parseArSchoolBoardDetail(primaryRes.text, {
        sourceUrl: primaryRes.url,
        readOn: ctx.today,
        fiscalYear: primaryFy,
        districtName: target.name,
      });
      if (parsed.rows.length > 0) {
        primaryPopulated = true;
        succeededDistricts += 1;
        rawRows.push(...parsed.rows);
        unreadLines.push(...parsed.unread);
        handled = true;
      } else if (parsed.unread.length > 0) {
        succeededDistricts += 1;
        unreadLines.push(...parsed.unread);
        handled = true;
      } else {
        primaryEmptyProbes += 1;
      }
    }

    if (!handled && fallbackFy !== null) {
      const fallbackUrl = buildArDetailUrl(target.lea, fallbackFy);
      const fallbackRes = await streamHtml(ctx, fallbackUrl);
      if (fallbackRes.kind === 'refused') {
        refused.push(fallbackUrl);
        refusedStatus = fallbackRes.status;
        abortedKind = 'refused';
        break;
      }
      if (fallbackRes.kind === 'deferred') {
        abortedKind = 'deferred';
        break;
      }
      if (fallbackRes.kind === 'fetch_error') {
        failed.push(fallbackUrl);
        continue;
      }

      documents += 1;
      const parsed = parseArSchoolBoardDetail(fallbackRes.text, {
        sourceUrl: fallbackRes.url,
        readOn: ctx.today,
        fiscalYear: fallbackFy,
        districtName: target.name,
      });
      if (parsed.rows.length > 0 || parsed.unread.length > 0) {
        succeededDistricts += 1;
        rawRows.push(...parsed.rows);
        unreadLines.push(...parsed.unread);
      }
    }
  }

  const cleaned = cleanRows(rawRows);
  const safeUnread = withoutContact(unreadLines);
  const minDistrictsRequired = totalEligible >= 10 ? Math.ceil(totalEligible * 0.5) : 1;

  if (cleaned.rows.length === 0 || succeededDistricts < minDistrictsRequired) {
    if (abortedKind === 'refused' || refused.length > 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? AR_ADE_DISTRICTS_URL,
        status: refusedStatus,
      };
    }
    if (abortedKind === 'deferred') {
      return { kind: 'deferred', directory };
    }
    if (failed.length > 0) {
      return { kind: 'fetch_error', directory, url: failed[0] ?? AR_ADE_DISTRICTS_URL };
    }
    return { kind: 'format', directory, url: AR_ADE_DISTRICTS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, safeUnread.length),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
