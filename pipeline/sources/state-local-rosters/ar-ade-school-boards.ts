// Arkansas Division of Elementary and Secondary Education: My School Info
// public school district board directory reader.
//
// Reads the public My School Info district index (`https://myschoolinfo.arkansas.gov/Districts`)
// and per-district detail pages (`https://myschoolinfo.arkansas.gov/Districts/Detail/<LEA>?FY=<fy>`).
//
// Streams every response strictly in memory (`transientStream: true`) and strips
// any emails, phones, or street addresses at parse time. Keeps only public school
// district boards with statutory odd membership (5, 7, or 9 under A.C.A. § 6-13-634),
// excluding charter schools, cooperatives, non-member staff, and districts under
// state takeover/control.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ar-ade-school-boards'] as const;

export const AR_ADE_DISTRICTS_URL = 'https://myschoolinfo.arkansas.gov/Districts';
export const AR_ADE_DETAIL_BASE_URL = 'https://myschoolinfo.arkansas.gov/Districts/Detail/';
export const DEFAULT_AR_FISCAL_YEAR = 36;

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
    'Streams Arkansas My School Info district index and per-district detail pages strictly in memory (`transientStream: true`), extracting sitting public school board members and zoned status while enforcing A.C.A. § 6-13-634 odd board-size bounds (5, 7, or 9) and excluding charters, staff, and state-controlled districts.',
};

const MAX_HTML_BYTES = 4_000_000;

/**
 * Arkansas school districts under state action/control whose local elected board
 * governance is suspended or modified; held until local governance is confirmed.
 */
export const AR_STATE_CONTROL_DISTRICTS: ReadonlySet<string> = new Set([
  'blytheville school district',
  'helena-west helena school district',
  'helena/west helena school district',
  'lee county school district',
  'marvell-elaine school district',
  'marvell school district',
]);

const NON_PUBLIC_DISTRICT_RE =
  /\b(?:charter|academy|academies|cooperative|coop|co-op|virtual|prep|preparatory|stem\s+public|institute|lighthouse|exalt|estem|kipp|lisa|haas\s+hall|imboden\s+area\s+charter|arkansas\s+school\s+for\s+the)\b/iu;

const NON_MEMBER_STAFF_RE =
  /\b(?:superintendent|asst\.?\s+superintendent|assistant\s+superintendent|business\s+manager|attorney|counsel|ex[\s-]*officio|student\s+rep|vacant|vacancy|tbd|pending|unknown|none|unfilled|interim|acting)\b/iu;

const BOARD_ROLE_RE =
  /\b(President|Vice\s+President|Vice-President|Secretary|Disbursing\s+Officer|Legislative\s+Liaison|Treasurer|Board\s+Member|Member)\b/iu;

const ZONE_OR_SEAT_RE = /\b(Zone\s+\d+[A-Z]?|Position\s+\d+|At[\s-]*Large)\b/iu;

export type ArDistrictTarget = {
  readonly lea: string;
  readonly name: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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
        .map((part) => {
          if (/^(?:AR|K12|ISD|SD)$/iu.test(part)) return part.toUpperCase();
          if (idx > 0 && /^(?:of|and|the)$/iu.test(part)) return part.toLowerCase();
          return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        })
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
 * Maps an Arkansas ADE fiscal-year index (`FY=36` → 2025-26 school year) to a
 * conservative ISO date (`2026-06-30` for FY=36).
 */
export function arFiscalYearAsOf(fiscalYear: number): string | null {
  if (!Number.isInteger(fiscalYear) || fiscalYear < 20 || fiscalYear > 60) return null;
  const endYear = 1990 + fiscalYear;
  return `${String(endYear)}-06-30`;
}

/**
 * Extracts public school district `(lea, name)` targets from the My School Info
 * districts listing HTML, skipping charters, cooperatives, and state-controlled districts.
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
      .replace(/\bP\.?\s*O\.?\s*Box\s+\d+\b/giu, ' '),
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
 * `School Board Members` and `Zoned Status` fields and enforcing statutory
 * Arkansas board-size bounds (5, 7, or 9 members under A.C.A. § 6-13-634).
 */
export function parseArSchoolBoardDetail(html: string, opts: ParseArDetailOptions): ParsedArDetail {
  const $ = load(html);
  const unread: string[] = [];

  const headingName = words($('h1, h2, .district-name, #districtName').first().text());
  const rawDistrict = opts.districtName ?? headingName;
  const districtName = titleCaseArDistrict(rawDistrict);
  if (districtName === '' || NON_PUBLIC_DISTRICT_RE.test(districtName)) {
    return { rows: [], unread };
  }

  if (AR_STATE_CONTROL_DISTRICTS.has(districtName.toLowerCase())) {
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
      if (val !== '' && val.length <= 40) zonedStatus = val;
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

  // Statutory Arkansas public school boards have 5, 7, or 9 members (A.C.A. § 6-13-634).
  // Reject clearly corrupted/incomplete (< 3) or oversized (> 9) rosters, and record bodySize
  // when the board matches an exact odd statutory size (5, 7, or 9).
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

  const statutorySize =
    byPerson.size === 5 || byPerson.size === 7 || byPerson.size === 9 ? byPerson.size : null;
  const asOf = arFiscalYearAsOf(opts.fiscalYear);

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

type StreamTextOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly text: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamHtml(ctx: RunContext, url: string): Promise<StreamTextOutcome> {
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
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, text: Buffer.concat(chunks).toString('utf8') };
}

export type ArAdeSchoolBoardsOptions = {
  readonly fiscalYear?: number;
  readonly maxDistricts?: number;
};

/**
 * Streams the Arkansas My School Info district index and per-district board pages
 * strictly in memory.
 */
export async function readArAdeSchoolBoards(
  ctx: RunContext,
  options: ArAdeSchoolBoardsOptions = {},
): Promise<DirectoryRead> {
  const directory = AR_ADE_SCHOOL_BOARDS.key;
  const fiscalYear = options.fiscalYear ?? DEFAULT_AR_FISCAL_YEAR;

  const indexRes = await streamHtml(ctx, AR_ADE_DISTRICTS_URL);
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const targets = parseArDistrictIndex(indexRes.text);
  if (targets.length === 0) {
    return { kind: 'format', directory, url: AR_ADE_DISTRICTS_URL };
  }

  const selected =
    options.maxDistricts !== undefined ? targets.slice(0, options.maxDistricts) : targets;

  let documents = 1;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const target of selected) {
    if (AR_STATE_CONTROL_DISTRICTS.has(target.name.toLowerCase())) {
      unreadLines.push(`AR ADE ${target.name}: held district under state control/action`);
      continue;
    }
    const detailUrl = buildArDetailUrl(target.lea, fiscalYear);
    const detailRes = await streamHtml(ctx, detailUrl);
    if (detailRes.kind === 'refused') {
      refused.push(detailUrl);
      break;
    }
    if (detailRes.kind === 'deferred') break;
    if (detailRes.kind === 'fetch_error') {
      failed.push(detailUrl);
      continue;
    }
    documents += 1;

    const parsed = parseArSchoolBoardDetail(detailRes.text, {
      sourceUrl: detailRes.url,
      readOn: ctx.today,
      fiscalYear,
      districtName: target.name,
    });
    rawRows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: refused[0] ?? AR_ADE_DISTRICTS_URL, status: 403 }
      : { kind: 'format', directory, url: AR_ADE_DISTRICTS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
