// Pure parser for Indiana Form CAN-17 small-town candidate filings published by county election
// boards (covering small towns under 3,500 population whose town conventions / August CAN-17
// declarations are not included on the statewide Secretary of State list).
//
// Privacy and accuracy rules:
// - Residential and mailing addresses, PO boxes, emails, and phone numbers added by towns or
//   counties are stripped immediately in memory before writing any CSV snapshot or filing row.
// - Empty or pre-August county lists (or towns with no election in a given year) return cleanly
//   with `listedEmpty: true` rather than throwing a format error.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const IN_CAN17_SOURCE_ID = 'in-can17';
export const IN_STATE = 'IN';

export const IN_CAN17_COLUMNS: readonly string[] = [
  'County',
  'Town',
  'SourceUrl',
  'ElectionDate',
  'OfficeText',
  'DistrictText',
  'CandidateName',
  'Party',
  'DateFiled',
];

const COLUMN = {
  county: 0,
  town: 1,
  sourceUrl: 2,
  electionDate: 3,
  officeText: 4,
  districtText: 5,
  candidateName: 6,
  party: 7,
  dateFiled: 8,
} as const;

export type InCan17RawRecord = {
  readonly county: string;
  readonly town: string;
  readonly sourceUrl: string;
  readonly electionDate: string;
  readonly officeText: string;
  readonly districtText: string;
  readonly candidateName: string;
  readonly party: string;
  readonly dateFiled: string;
};

export type InCan17DiscoveredLink = {
  readonly url: string;
  readonly label: string;
  readonly format: 'pdf' | 'html';
};

export type ParseInCan17Meta = {
  readonly county: string;
  readonly sourceUrl: string;
  readonly electionDate?: string;
  readonly electionYear?: number;
};

const BOM = String.fromCharCode(0xfeff);

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/gu;
const PO_BOX_RE =
  /(?:,?\s*)?\bp\.?\s*o\.?\s*box\s+\d+(?:,\s*[A-Za-z.\s'-]+,?\s*(?:IN|Indiana)\s*\d{5}(?:-\d{4})?)?/giu;
const RURAL_ROUTE_RE =
  /(?:,?\s*)?\b(?:r\.?r\.?|cr|county\s+road|state\s+road|sr)\s*#?\d+[a-z]?\b(?:[^,|;\t]*)?/giu;
const STREET_ADDRESS_RE =
  /(?:,?\s*)?\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:(?:[A-Za-z0-9'.-]+)\s+){1,4}(?:street|st\.?|avenue|ave\.?|road|rd\.?|drive|dr\.?|lane|ln\.?|boulevard|blvd\.?|court|ct\.?|place|pl\.?|way|highway|hwy\.?|parkway|pkwy\.?|circle|cir\.?|terrace|ter\.?|trail|trl\.?|pike|loop)\b(?:,?\s*(?:apt\.?|suite|ste\.?|unit|lot|#)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.\s'-]+,?\s*(?:IN|Indiana)\s*\d{5}(?:-\d{4})?)?/giu;
const CITY_STATE_ZIP_RE = /,?\s+[A-Za-z.\s'-]+,\s*(?:IN|Indiana)\s+\d{5}(?:-\d{4})?\b/giu;

const CAN17_LINK_TEXT_RE =
  /\b(?:can[- ]?17|small[\s-]?town|town\s+(?:convention|council|election|candidate|filing)s?|municipal\s+(?:candidate|filing)s?|august\s+(?:filing|candidate|town)|candidate\s+list)\b/iu;
const CAN17_LINK_PATH_RE =
  /(?:can[-_]?17|small[-_]?town|town[-_]?(?:convention|council|candidate|filing|election)|municipal[-_]?(?:candidate|filing)|candidate[-_]?list)/iu;
const BLANK_FORM_RE =
  /\b(?:blank\s+form|download\s+form|instructions?|declaration\s+form|fillable|form\s+can[- ]?17\s*\(blank\)|sample\s+form)\b/iu;

const EXPLICIT_TOWN_RE =
  /\bTown\s+of\s+([A-Z][A-Za-z.' -]{1,35}?)(?=\s*(?:[-–—:,|]|Town\s+Council|Clerk|Judge|\(|$))/iu;

const OFFICE_RE =
  /\b((?:Town\s+Council(?:\s+Member)?|Council\s+Member|Town\s+Clerk[\s-]*Treasurer|Clerk[\s-]*Treasurer|Town\s+Judge)(?:\s*[,–—-]?\s*(?:Ward\s*\d+|District\s*\d+|At[- ]Large))?)\b/iu;
const DISTRICT_RE = /\b((?:Ward|District)\s*#?\d+|At[- ]Large)\b/iu;

const PARTY_TOKEN_RE =
  /^(?:Republican|Rep\.?|R|Democrat(?:ic)?|Dem\.?|D|Libertarian|Lib\.?|L|Independent|Ind\.?|I|Non[- ]?Partisan|NP)$/iu;

const SLASH_DATE_RE = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u;
const ISO_DATE_RE = /\b(20\d{2})-(\d{2})-(\d{2})\b/u;
const MONTH_DAY_YEAR_RE =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu;

const MONTH_INDEX: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const NOISE_LINE_RE =
  /^(?:page\s+\d+|form\s+can[- ]?17|declaration\s+of\s+candidacy|office\s+candidate|town\s+office\s+candidate|candidate\s+name\s+address|printed\s+on|no\s+(?:candidates?|filings?|town\s+elections?)\s+(?:filed|received|scheduled)|none\s+filed|state\s+of\s+indiana|indiana\s+election\s+division)/iu;

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function validCalendarDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** Computes the Indiana November general election date (first Tuesday after first Monday in Nov). */
export function indianaGeneralElectionDate(year: number): string {
  const nov1 = new Date(Date.UTC(year, 10, 1));
  const dayOfWeek = nov1.getUTCDay(); // 0=Sun..6=Sat
  const firstMonday = dayOfWeek === 1 ? 1 : ((8 - dayOfWeek) % 7) + 1;
  const electionDay = firstMonday + 1;
  return `${String(year).padStart(4, '0')}-11-${String(electionDay).padStart(2, '0')}`;
}

/** Parses a CAN-17 filing date (`M/D/YYYY`, `YYYY-MM-DD`, or `Month D, YYYY`) into ISO `YYYY-MM-DD`. */
export function parseInCan17Date(raw: string): string | null {
  const text = clean(raw);
  if (text === '') return null;
  const iso = ISO_DATE_RE.exec(text);
  if (iso !== null) {
    return validCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const slash = SLASH_DATE_RE.exec(text);
  if (slash !== null) {
    return validCalendarDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  }
  const mdy = MONTH_DAY_YEAR_RE.exec(text);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const month = MONTH_INDEX[mdy[1].toLowerCase().replace(/\.$/u, '')];
    if (month !== undefined) {
      return validCalendarDate(Number(mdy[3]), month, Number(mdy[2]));
    }
  }
  return null;
}

/**
 * Strips residential/mailing street addresses, rural routes, PO boxes, city/state/ZIP tails,
 * emails, and phone numbers immediately in memory so personal contact data added by small towns
 * never enters snapshots or parsed filing rows.
 */
export function stripInCan17PersonalData(raw: string): string {
  let out = raw
    .replace(EMAIL_RE, ' ')
    .replace(PHONE_RE, ' ')
    .replace(PO_BOX_RE, ' ')
    .replace(STREET_ADDRESS_RE, ' ')
    .replace(RURAL_ROUTE_RE, ' ')
    .replace(CITY_STATE_ZIP_RE, ' ');
  const segments = out
    .split(/\t|\s{3,}/u)
    .map(clean)
    .filter((segment) => segment !== '' && !looksPersonal(segment));
  out = clean(segments[0] ?? out)
    .replace(/[,;|]+$/u, '')
    .trim();
  return out;
}

function normalizePartyLabel(raw: string): string | null {
  const trimmed = clean(raw);
  if (trimmed === '' || /^(?:non[- ]?partisan|np|none|n\/a|-|—)$/iu.test(trimmed)) {
    return null;
  }
  if (/^(?:r|rep\.?)$/iu.test(trimmed)) return filingParty('Republican');
  if (/^(?:d|dem\.?)$/iu.test(trimmed)) return filingParty('Democratic');
  if (/^(?:l|lib\.?)$/iu.test(trimmed)) return filingParty('Libertarian');
  if (/^(?:i|ind\.?)$/iu.test(trimmed)) return filingParty('Independent');
  return filingParty(trimmed);
}

function isValidCandidateName(raw: string): boolean {
  const cleaned = clean(raw);
  if (cleaned.length < 4 || cleaned.length > 80 || /\d/u.test(cleaned)) return false;
  if (looksPersonal(cleaned)) return false;
  if (OFFICE_RE.test(cleaned) || PARTY_TOKEN_RE.test(cleaned)) return false;
  if (/^(?:no\s+candidates?|none|vacant|tbd|n\/a|write[- ]?in)$/iu.test(cleaned)) return false;
  const tokens = cleaned.split(/\s+/u).filter(Boolean);
  return tokens.length >= 2 && tokens.length <= 5;
}

function normalizeOfficeAndDistrict(
  rawOffice: string,
  town: string,
): {
  readonly officeText: string;
  readonly districtText: string;
} {
  const cleanedOffice = clean(rawOffice);
  const districtMatch = DISTRICT_RE.exec(cleanedOffice);
  const districtText = districtMatch?.[1] ? clean(districtMatch[1]) : '';
  const hasTownPrefix = town !== '' && cleanedOffice.toLowerCase().includes(town.toLowerCase());
  const officeText = hasTownPrefix
    ? cleanedOffice
    : town !== ''
      ? `${town} ${cleanedOffice}`
      : cleanedOffice;
  return { officeText, districtText };
}

function inferElectionDateFromText(text: string, meta: ParseInCan17Meta): string {
  if (meta.electionDate !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(meta.electionDate)) {
    return meta.electionDate;
  }
  const explicitNov = /\bNovember\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(text);
  if (explicitNov?.[1] !== undefined && explicitNov[2] !== undefined) {
    const parsed = validCalendarDate(Number(explicitNov[2]), 11, Number(explicitNov[1]));
    if (parsed !== null) return parsed;
  }
  const yearMatch = /\b(202[5-9]|203\d)\s+(?:General|Municipal|Town)\s+Election\b/iu.exec(text);
  if (yearMatch?.[1] !== undefined) {
    return indianaGeneralElectionDate(Number(yearMatch[1]));
  }
  return indianaGeneralElectionDate(meta.electionYear ?? 2026);
}

/**
 * Discovers Indiana Form CAN-17 / small-town candidate list links (PDF or HTML) on a county
 * election page without relying on any fixed URL pattern. Restricts links to HTTPS on the
 * county's allowed hosts and skips blank CAN-17 template downloads.
 */
export function discoverCan17Links(
  html: string,
  baseUrl: string,
  allowedHosts?: readonly string[],
): InCan17DiscoveredLink[] {
  let baseParsed: URL;
  try {
    baseParsed = new URL(baseUrl);
  } catch {
    return [];
  }
  const baseHost = baseParsed.hostname.toLowerCase().replace(/^www\./u, '');
  const allowedSet =
    allowedHosts !== undefined && allowedHosts.length > 0
      ? new Set(allowedHosts.map((h) => h.toLowerCase()))
      : null;

  const $ = load(html);
  const byUrl = new Map<string, InCan17DiscoveredLink>();

  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '' || /^(?:mailto|tel|javascript|#)/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, baseParsed);
    } catch {
      continue;
    }
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    if (resolved.protocol !== 'https:') continue;

    const host = resolved.hostname.toLowerCase();
    const bareHost = host.replace(/^www\./u, '');
    const hostAllowed =
      allowedSet !== null
        ? allowedSet.has(host) || allowedSet.has(bareHost)
        : bareHost === baseHost || bareHost.endsWith(`.${baseHost}`);
    if (!hostAllowed) continue;

    const label = clean($(el).text());
    const combined = `${label} ${resolved.pathname}`;
    if (BLANK_FORM_RE.test(combined)) continue;
    if (!CAN17_LINK_TEXT_RE.test(label) && !CAN17_LINK_PATH_RE.test(resolved.pathname)) {
      continue;
    }

    const format: 'pdf' | 'html' = /\.pdf(?:$|\?)/iu.test(resolved.pathname) ? 'pdf' : 'html';
    if (!byUrl.has(resolved.href)) {
      byUrl.set(resolved.href, {
        url: resolved.href,
        label: label || resolved.pathname.split('/').pop() || 'CAN-17',
        format,
      });
    }
  }

  return [...byUrl.values()].sort((a, b) => byteOrder(a.url, b.url));
}

/**
 * Parses extracted text from an Indiana county CAN-17 small-town candidate list PDF or text dump.
 * Supports tabular columns, town-sectioned lists, and multi-line Form CAN-17 field blocks.
 * Strips all residential/mailing addresses and contact PII in memory and returns `[]` gracefully
 * for empty or no-election counties.
 */
export function parseInCan17Text(text: string, meta: ParseInCan17Meta): InCan17RawRecord[] {
  const electionDate = inferElectionDateFromText(text, meta);
  const records: InCan17RawRecord[] = [];
  const seen = new Set<string>();

  const pushRecord = (input: {
    readonly town: string;
    readonly office: string;
    readonly candidateRaw: string;
    readonly partyRaw: string;
    readonly dateRaw: string;
  }) => {
    const town = clean(input.town)
      .replace(/^Town\s+of\s+/iu, '')
      .replace(/[:–—-]+$/u, '')
      .trim();
    const candidateName = stripInCan17PersonalData(input.candidateRaw);
    if (town === '' || !isValidCandidateName(candidateName)) return;

    const { officeText, districtText } = normalizeOfficeAndDistrict(input.office, town);
    if (officeText === '' || looksPersonal(officeText)) return;

    const party = clean(input.partyRaw);
    const dateFiled = parseInCan17Date(input.dateRaw) ?? '';

    const dedupe = `${town.toLowerCase()}|${officeText.toLowerCase()}|${candidateName.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    records.push({
      county: meta.county,
      town,
      sourceUrl: meta.sourceUrl,
      electionDate,
      officeText,
      districtText,
      candidateName,
      party,
      dateFiled,
    });
  };

  let currentTown = '';
  let currentOffice = '';
  // Form CAN-17 labeled field block accumulator
  let blockTown = '';
  let blockOffice = '';
  let blockName = '';
  let blockParty = '';
  let blockDate = '';

  const flushBlock = () => {
    if (
      blockName !== '' &&
      (blockTown !== '' || currentTown !== '') &&
      (blockOffice !== '' || currentOffice !== '')
    ) {
      pushRecord({
        town: blockTown || currentTown,
        office: blockOffice || currentOffice,
        candidateRaw: blockName,
        partyRaw: blockParty,
        dateRaw: blockDate,
      });
    }
    blockTown = '';
    blockOffice = '';
    blockName = '';
    blockParty = '';
    blockDate = '';
  };

  for (const rawLine of text.replace(/\r\n?/gu, '\n').split('\n')) {
    const trimmed = clean(rawLine);
    if (trimmed === '') {
      flushBlock();
      continue;
    }
    if (NOISE_LINE_RE.test(trimmed)) continue;

    // 1. Labeled Form CAN-17 field lines (`Town:`, `Office:`, `Candidate Name:`, `Party:`, `Date Filed:`)
    const fieldMatch =
      /^(Town(?:\s+Name)?|Municipality|Office(?:\s+Sought)?|Candidate(?:\s+Name)?|Name|Political\s+Party|Party|Date\s+Filed|Filed(?:\s+Date)?|Residential\s+Address|Mailing\s+Address|Address|Email|Phone)\s*:\s*(.+)$/iu.exec(
        trimmed,
      );
    if (fieldMatch?.[1] !== undefined && fieldMatch[2] !== undefined) {
      const label = fieldMatch[1].toLowerCase();
      const val = fieldMatch[2].trim();
      if (label.includes('address') || label === 'email' || label === 'phone') {
        // Drop personal contact fields immediately in memory.
        continue;
      }
      if (label.startsWith('town') || label === 'municipality') {
        if (blockName !== '') flushBlock();
        blockTown = val;
        currentTown = val;
      } else if (label.startsWith('office')) {
        blockOffice = val;
      } else if (label.startsWith('candidate') || label === 'name') {
        if (blockName !== '') flushBlock();
        blockName = val;
      } else if (label.includes('party')) {
        blockParty = val;
      } else if (label.includes('date') || label.startsWith('filed')) {
        blockDate = val;
      }
      continue;
    }

    // 2. Explicit town section heading (`Town of Galveston`, `Town of Rockville - General Election`)
    const explicitTown = EXPLICIT_TOWN_RE.exec(trimmed);
    const hasTabOrMultiSpace = /\t|\s{2,}|\|/u.test(rawLine);
    if (explicitTown?.[1] !== undefined && !hasTabOrMultiSpace && !OFFICE_RE.test(trimmed)) {
      flushBlock();
      currentTown = clean(explicitTown[1]);
      currentOffice = '';
      continue;
    }

    // 3. Standalone office heading under a town (`Town Council, Ward 2`, `Clerk-Treasurer`)
    if (!hasTabOrMultiSpace && OFFICE_RE.test(trimmed) && currentTown !== '') {
      const strippedCheck = trimmed.replace(OFFICE_RE, '').trim();
      if (strippedCheck === '' || /^[-–—:(),\s]+$/u.test(strippedCheck)) {
        flushBlock();
        currentOffice = trimmed;
        continue;
      }
    }

    // 4. Tabular / pipe / multi-space rows
    const cols = rawLine
      .split(/\t+|\s*\|\s*|\s{2,}/u)
      .map(clean)
      .filter(Boolean);

    if (cols.length >= 2) {
      let rowTown = '';
      let office = currentOffice;
      let candidateRaw = '';
      let partyRaw = '';
      let dateRaw = '';
      const unassigned: string[] = [];

      for (const col of cols) {
        const tMatch = EXPLICIT_TOWN_RE.exec(col);
        if (tMatch?.[1] !== undefined && !OFFICE_RE.test(col)) {
          rowTown = clean(tMatch[1]);
          continue;
        }
        const maybeDate = parseInCan17Date(col);
        if (maybeDate !== null && col.length <= 24) {
          dateRaw = dateRaw || col;
          continue;
        }
        if (PARTY_TOKEN_RE.test(col)) {
          partyRaw = partyRaw || col;
          continue;
        }
        const offMatch = OFFICE_RE.exec(col);
        if (offMatch !== null) {
          if (tMatch?.[1] !== undefined) rowTown = clean(tMatch[1]);
          office = col;
          continue;
        }
        const strippedCandidate = stripInCan17PersonalData(col);
        if (strippedCandidate === '' || looksPersonal(strippedCandidate)) continue;
        if (candidateRaw === '' && isValidCandidateName(strippedCandidate)) {
          candidateRaw = strippedCandidate;
          continue;
        }
        unassigned.push(strippedCandidate);
      }

      // If row has an explicit leading town column (e.g. `Onward | Town Judge | Taylor Cole | ...`),
      // prefer that explicit town over a stale `currentTown` from an earlier section.
      if (rowTown === '' && cols.length >= 4 && unassigned.length > 0) {
        const firstUnassigned = unassigned[0] ?? '';
        if (
          /^[A-Z][A-Za-z.' -]{2,30}$/u.test(firstUnassigned) &&
          !PARTY_TOKEN_RE.test(firstUnassigned) &&
          !OFFICE_RE.test(firstUnassigned)
        ) {
          rowTown = firstUnassigned;
        }
      }
      const town = rowTown || currentTown;

      if (town !== '' && office !== '' && candidateRaw !== '') {
        pushRecord({ town, office, candidateRaw, partyRaw, dateRaw });
        continue;
      }
    }

    // 5. Under an active town + office heading, a single candidate line with optional party/date/address
    if (currentTown !== '' && currentOffice !== '') {
      const dateMatch =
        SLASH_DATE_RE.exec(trimmed) ?? ISO_DATE_RE.exec(trimmed) ?? MONTH_DAY_YEAR_RE.exec(trimmed);
      const dateRaw = dateMatch?.[0] ?? '';
      let remainder = (dateRaw !== '' ? trimmed.replace(dateRaw, ' ') : trimmed)
        .replace(/[\s,–—-]+$/u, '')
        .trim();
      let partyRaw = '';
      const partyParen =
        /\((Republican|Rep\.?|R|Democrat(?:ic)?|Dem\.?|D|Libertarian|Lib\.?|L|Independent|Ind\.?|I|Non[- ]?Partisan)\)/iu.exec(
          remainder,
        );
      if (partyParen?.[1] !== undefined) {
        partyRaw = partyParen[1];
        remainder = remainder.replace(partyParen[0], ' ');
      } else {
        const partyTail =
          /(?:[-–—,]|\s)\s*(Republican|Democratic|Democrat|Libertarian|Independent|Non[- ]?Partisan)\s*$/iu.exec(
            remainder,
          );
        if (partyTail?.[1] !== undefined) {
          partyRaw = partyTail[1];
          remainder = remainder.slice(0, partyTail.index);
        }
      }
      const candidateClean = stripInCan17PersonalData(remainder.replace(/[\s,–—-]+$/u, '').trim());
      if (isValidCandidateName(candidateClean)) {
        pushRecord({
          town: currentTown,
          office: currentOffice,
          candidateRaw: candidateClean,
          partyRaw,
          dateRaw,
        });
      }
    }
  }

  flushBlock();
  return records;
}

/** Parses an HTML county CAN-17 small-town candidate list page into normalized records. */
export function parseInCan17Html(html: string, meta: ParseInCan17Meta): InCan17RawRecord[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer, aside').remove();
  const lines: string[] = [];

  const root = $('main, article, [role="main"], #content, .content, body').first();
  root.find('h1, h2, h3, h4, tr, p, li').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .children('th, td')
        .toArray()
        .map((c) => clean($(c).text()))
        .filter(Boolean);
      if (cells.length > 0) lines.push(cells.join('\t'));
      return;
    }
    if ((tag === 'p' || tag === 'li') && $(el).closest('table').length > 0) return;
    if (tag === 'p' && $(el).closest('li').length > 0) return;
    const text = clean($(el).text());
    if (text !== '') lines.push(text);
  });

  return parseInCan17Text(lines.join('\n'), meta);
}

/** Serializes normalized CAN-17 records into one deterministic CSV snapshot body. */
export function combineInCan17Records(records: readonly InCan17RawRecord[]): Uint8Array {
  const sorted = [...records].sort(
    (a, b) =>
      byteOrder(a.county, b.county) ||
      byteOrder(a.town, b.town) ||
      byteOrder(a.officeText, b.officeText) ||
      byteOrder(a.candidateName, b.candidateName),
  );
  const lines = [IN_CAN17_COLUMNS.map(quoted).join(',')];
  for (const r of sorted) {
    lines.push(
      [
        r.county,
        r.town,
        r.sourceUrl,
        r.electionDate,
        r.officeText,
        r.districtText,
        r.candidateName,
        r.party,
        r.dateFiled,
      ]
        .map(quoted)
        .join(','),
    );
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/**
 * Pure: parses the combined Indiana CAN-17 CSV snapshot into allow-listed filing rows.
 * A valid header with 0 rows returns `listedEmpty: true` (gracefully handling pre-August periods
 * or years with no town filings rather than throwing `FilingFormatError`).
 */
export function parseInCan17Csv(raw: Uint8Array): ParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is an HTML page, not the combined Indiana CAN-17 CSV');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== IN_CAN17_COLUMNS.length ||
    header.some((col, idx) => col.trim() !== IN_CAN17_COLUMNS[idx])
  ) {
    throw new FilingFormatError('the header does not match the Indiana CAN-17 CSV columns');
  }

  if (data.length === 0) {
    return {
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
      listedEmpty: true,
    };
  }

  const rows: ParsedFiling[] = [];
  const partyLabels = new Set<string>();
  const seen = new Map<string, string>();
  let errors = 0;

  for (const record of data) {
    if (record.length !== IN_CAN17_COLUMNS.length) {
      errors += 1;
      continue;
    }
    const county = clean(record[COLUMN.county]);
    const town = clean(record[COLUMN.town]);
    const sourceUrlRaw = clean(record[COLUMN.sourceUrl]);
    const electionDate = clean(record[COLUMN.electionDate]);
    const officeText = clean(record[COLUMN.officeText]);
    const districtText = clean(record[COLUMN.districtText]) || null;
    const candidateName = stripInCan17PersonalData(clean(record[COLUMN.candidateName]));
    const partyRaw = clean(record[COLUMN.party]);
    const dateFiledRaw = clean(record[COLUMN.dateFiled]);

    if (partyRaw !== '') partyLabels.add(partyRaw);

    let sourceUrl: string;
    try {
      sourceUrl = new URL(sourceUrlRaw).href;
    } catch {
      errors += 1;
      continue;
    }

    if (
      county === '' ||
      town === '' ||
      officeText === '' ||
      !/^\d{4}-\d{2}-\d{2}$/u.test(electionDate) ||
      !isValidCandidateName(candidateName) ||
      looksPersonal(officeText)
    ) {
      errors += 1;
      continue;
    }

    const filedOn = dateFiledRaw === '' ? null : parseInCan17Date(dateFiledRaw);
    if (dateFiledRaw !== '' && filedOn === null) {
      errors += 1;
      continue;
    }

    const row: AllowedFilingRow = {
      name: candidateName,
      ...nameParts(candidateName, 'first_last'),
      office_text: officeText,
      district_text: districtText,
      jurisdiction_text: `${town} (${county})`,
      party: normalizePartyLabel(partyRaw),
      filed_on: filedOn,
      status: 'filed',
      election_date: electionDate,
      source_url: sourceUrl,
    };

    const key = filingKey({
      state: IN_STATE,
      source: IN_CAN17_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const plain = JSON.stringify({ row, electionKind: 'general', officeHint: null });
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) errors += 1;
      continue;
    }
    seen.set(key, plain);
    rows.push({
      row,
      electionKind: 'general',
      officeHint: null,
      facts: [],
    });
  }

  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}
