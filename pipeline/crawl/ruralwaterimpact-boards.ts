// RuralWaterImpact special-district board-of-directors extractor.
//
// Recognizes RuralWaterImpact (`ruralwaterimpact.com`, `rwi-*`, standard `/board-of-directors`
// and `/about-us` layouts used by hundreds of rural water, utility, and sanitation districts
// across TX, NY, VT, WI, CO, MT, CA, and nationwide). Extracts elected Board of Directors /
// Commissioners names, positions (`President`, `Vice President`, `Secretary/Treasurer`,
// `Director`, `Commissioner`), division/seat labels, and term-end dates while strictly
// excluding General Managers, Operators, Office Managers, billing staff, and all contact PII.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { z } from 'zod';
import { isQuoteGrounded } from '../extract/grounding.ts';
import type { TextKeys } from '../extract/grounding.ts';
import {
  cleanRows,
  directoryRow,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isNonPersonDirectoryPhrase,
  parseMonthDayYear,
  parseSlashDate,
  words,
} from '../sources/state-local-rosters/types.ts';
import type { DirectoryRow, HolderName } from '../sources/state-local-rosters/types.ts';

export const RURALWATERIMPACT_EXTRACTOR_KEY = 'ruralwaterimpact-boards';

const IsoDateSchema = z.iso.date();

const RWI_URL_RE = /(?:^|\.)ruralwaterimpact\.com$/iu;
const RWI_HTML_RE =
  /ruralwaterimpact\.com|powered\s+by\s+rural\s+water\s+impact|website\s+by\s+rural\s+water\s+impact|\brwi-(?:board|director|member|staff|content|container|header|footer|page|card|table)\b/iu;

const BOARD_SECTION_RE =
  /\b(?:board\s+of\s+(?:directors|commissioners|trustees|supervisors)|directors\s+board|board\s+members|elected\s+(?:board|directors|commissioners|officials)|commissioners)\b/iu;

const STOP_SECTION_RE =
  /\b(?:staff|employees?|operators?|management|district\s+(?:staff|office|management)|office\s+(?:staff|hours|personnel)|billing|customer\s+service|contact\s+us|meetings?|agendas?|minutes|rates?|pay\s+(?:your\s+)?bill|documents?|forms?|former|past)\b/iu;

const EXCLUDED_STAFF_TITLE_RE =
  /\b(?:general\s+manager|assistant\s+general\s+manager|district\s+manager|system\s+manager|utility\s+manager|water\s+manager|operations?\s+manager|office\s+manager|plant\s+manager|business\s+manager|project\s+manager|manager\b|operator|water\s+operator|wastewater\s+operator|chief\s+operator|field\s+operator|plant\s+operator|certified\s+operator|licensed\s+operator|system\s+operator|billing\s+(?:clerk|specialist|manager|coordinator|dept|department|staff)|customer\s+service|office\s+(?:clerk|assistant|administrator|staff|coordinator)|bookkeeper|accountant|cpa\b|auditor|administrative\s+assistant|executive\s+assistant|receptionist|maintenance|technician|field\s+tech|meter\s+reader|superintendent|engineer|attorney|general\s+counsel|legal\s+counsel|counsel|consultant|inspector|staff|employee|recording\s+secretary|secretary\s+to\s+(?:the\s+)?board)\b/iu;

const SEAT_RE =
  /\b((?:Division|Div\.?|District|Dist\.?|Ward|Zone|Sub-?District|Seat|Position|Pos\.?|Precinct)\s+(?:[A-Z0-9]+(?:-[A-Z0-9]+)?)|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Director|Commissioner|President|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

const CONTACT_SELECTOR =
  'a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"], .email, .phone, .address, .contact, .rwi-email, .rwi-phone, .rwi-contact';

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

export type RuralWaterPosition =
  | 'President'
  | 'Vice President'
  | 'Secretary/Treasurer'
  | 'Secretary'
  | 'Treasurer'
  | 'Chair'
  | 'Vice Chair'
  | 'Commissioner'
  | 'Director'
  | 'Trustee';

export type RuralWaterBoardMember = {
  readonly holder: HolderName | null;
  readonly position: RuralWaterPosition;
  readonly rawTitle: string;
  readonly seat: string | null;
  readonly termEnd: string | null;
  readonly vacant: boolean;
  readonly quote: string;
};

export type RuralWaterImpactExtractOptions = {
  readonly url?: string;
  /** When true, skips the RuralWaterImpact platform marker requirement (for pre-routed pages). */
  readonly trustPlatform?: boolean;
};

export type RuralWaterImpactBoardResult = {
  readonly isRuralWaterImpact: boolean;
  readonly members: readonly RuralWaterBoardMember[];
  readonly skippedStaff: number;
  readonly skippedNonPerson: number;
};

/** True when URL or HTML markup identifies a RuralWaterImpact special-district site. */
export function isRuralWaterImpactPage(input: {
  readonly url?: string;
  readonly html: string;
}): boolean {
  if (input.url) {
    try {
      const host = new URL(input.url).hostname.toLowerCase();
      if (RWI_URL_RE.test(host)) return true;
    } catch {
      // Ignore malformed URLs and fall through to HTML check.
    }
  }
  return RWI_HTML_RE.test(input.html);
}

/**
 * Classifies a RuralWaterImpact board position title, strictly rejecting General Managers,
 * Operators, Office Managers, billing clerks, and other district staff.
 */
export function classifyRuralWaterPosition(rawTitle: string): RuralWaterPosition | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || EXCLUDED_STAFF_TITLE_RE.test(title)) {
    return null;
  }

  if (/\bVice[- ]?President\b|\bV\.?P\.?\b/iu.test(title)) return 'Vice President';
  if (/\bPresident\b|\bPres\.?\b/iu.test(title)) return 'President';
  if (
    /\bSecretary\s*[-/&]\s*Treasurer\b|\bSecretary\s+and\s+Treasurer\b|\bSec\.?\s*[-/&]\s*Treas\.?\b/iu.test(
      title,
    )
  ) {
    return 'Secretary/Treasurer';
  }
  if (/\bVice[- ]?Chair(?:man|woman|person)?\b/iu.test(title)) return 'Vice Chair';
  if (/\bChair(?:man|woman|person)?\b/iu.test(title)) return 'Chair';
  if (/\bSecretary\b/iu.test(title)) return 'Secretary';
  if (/\bTreasurer\b/iu.test(title)) return 'Treasurer';
  if (/\bCommissioner\b/iu.test(title)) return 'Commissioner';
  if (/\bTrustee\b/iu.test(title)) return 'Trustee';
  if (/\b(?:Board\s+)?(?:Director|Member)\b/iu.test(title)) return 'Director';
  return null;
}

/** Parses a printed RuralWaterImpact term-end string into `YYYY-MM-DD`, `YYYY-MM`, or `YYYY`. */
export function parseRuralWaterTermEnd(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = words(raw);
  if (text === '') return null;

  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(text);
  if (iso?.[1]) return iso[1];

  const slashFull = /\b(\d{1,2}\/\d{1,2}\/20\d{2})\b/u.exec(text);
  if (slashFull?.[1]) {
    const parsed = parseSlashDate(slashFull[1]);
    if (parsed !== null) return parsed;
  }

  const mdy = /\b([A-Za-z]+\s+\d{1,2},\s*20\d{2})\b/u.exec(text);
  if (mdy?.[1]) {
    const parsed = parseMonthDayYear(mdy[1]);
    if (parsed !== null) return parsed;
  }

  const slashMonthYear = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(text);
  if (slashMonthYear?.[1] && slashMonthYear[2]) {
    return `${slashMonthYear[2]}-${slashMonthYear[1].padStart(2, '0')}`;
  }

  const monthYear =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const mm = MONTHS[monthYear[1].toLowerCase()];
    if (mm) return `${monthYear[2]}-${mm}`;
  }

  const rangeYear = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  if (rangeYear?.[1]) return rangeYear[1];

  const expYear =
    /(?:term(?:\s+expires?|\s+ends?|:)?|expires?|ends?|through|thru|until)\s*(20\d{2})\b/iu.exec(
      text,
    );
  if (expYear?.[1]) return expYear[1];

  const bareYear = /^\s*(20\d{2})\s*$/u.exec(text);
  return bareYear?.[1] ?? null;
}

function extractSeat(text: string): string | null {
  const m = SEAT_RE.exec(text);
  if (!m?.[1]) return null;
  const cleaned = words(
    m[1]
      .replace(/\bDiv\.?\s+/iu, 'Division ')
      .replace(/\bDist\.?\s+/iu, 'District ')
      .replace(/\bPos\.?\s+/iu, 'Position '),
  );
  if (/^At[- ]Large$/iu.test(cleaned)) return 'At Large';
  return cleaned;
}

type RawCandidate = {
  readonly name: string;
  readonly title: string;
  readonly seat: string | null;
  readonly term: string | null;
};

function hasBoardContext($: CheerioAPI, url?: string): boolean {
  if (
    url &&
    /\/(?:board-of-directors|board-of-commissioners|board|directors|commissioners)\b/iu.test(url)
  ) {
    return true;
  }
  const titleText = words($('title').first().text());
  if (BOARD_SECTION_RE.test(titleText)) return true;
  for (const h of $('h1, h2, h3').toArray()) {
    if (BOARD_SECTION_RE.test(words($(h).text()))) return true;
  }
  return false;
}

function collectCandidates($: CheerioAPI): RawCandidate[] {
  const candidates: RawCandidate[] = [];

  // 1. Dedicated RuralWaterImpact board cards
  for (const el of $(
    '.rwi-board-member, .rwi-director-card, .rwi-member, .board-member, .director-card',
  ).toArray()) {
    const card = $(el);
    if (card.closest('nav, header, footer, aside, [hidden]').length > 0) continue;
    const secHead = words(card.closest('section, .rwi-section').find('h2, h3').first().text());
    if (secHead !== '' && STOP_SECTION_RE.test(secHead) && !BOARD_SECTION_RE.test(secHead)) {
      continue;
    }
    const clone = card.clone();
    clone.find(CONTACT_SELECTOR).remove();

    const name = words(
      clone.find('.rwi-name, .member-name, .director-name, .name, h3, h4').first().text(),
    );
    const title = words(
      clone.find('.rwi-position, .rwi-title, .position, .title, .role').first().text(),
    );
    const termText = words(clone.find('.rwi-term, .term, .term-end').first().text());
    const seatText = words(clone.find('.rwi-seat, .seat, .division, .district').first().text());
    const fullCardText = words(clone.text());

    if (name !== '') {
      candidates.push({
        name,
        title: title || 'Director',
        seat: extractSeat(`${seatText} ${title} ${fullCardText}`),
        term: parseRuralWaterTermEnd(termText || fullCardText),
      });
    }
  }
  if (candidates.length > 0) return candidates;

  // 2. Board-scoped tables (stop before staff/operator sections)
  let inBoard = BOARD_SECTION_RE.test(words($('h1, title').first().text()));
  const root = $('main, [role="main"], .rwi-content, #content, body').first();
  for (const el of root.find('h1, h2, h3, h4, table, ul, ol, dl').toArray()) {
    const tag = el.tagName.toLowerCase();
    const node = $(el);
    if (node.closest('nav, header, footer, aside').length > 0) continue;

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const text = words(node.text());
      if (BOARD_SECTION_RE.test(text)) inBoard = true;
      else if (STOP_SECTION_RE.test(text)) inBoard = false;
      continue;
    }

    if (!inBoard) continue;

    if (tag === 'table') {
      const headers = node
        .find('tr')
        .first()
        .find('th, td')
        .toArray()
        .map((c) => words($(c).text()).toLowerCase());
      const nameIdx = headers.findIndex((h) =>
        /\b(?:name|director|member|commissioner|official)\b/iu.test(h),
      );
      const posIdx = headers.findIndex((h) => /\b(?:position|title|office|role)\b/iu.test(h));
      const seatIdx = headers.findIndex((h) =>
        /\b(?:division|district|seat|ward|zone|precinct)\b/iu.test(h),
      );
      const termIdx = headers.findIndex((h) => /\b(?:term|expir|ends?)\b/iu.test(h));

      const hasHeader = nameIdx >= 0 || posIdx >= 0;
      const rows = node
        .find('tr')
        .slice(hasHeader ? 1 : 0)
        .toArray();
      for (const tr of rows) {
        const tds = $(tr).find('td').toArray();
        if (tds.length < 2) continue;
        const cell = (idx: number): string => {
          if (idx < 0 || !tds[idx]) return '';
          const clone = $(tds[idx]).clone();
          clone.find(CONTACT_SELECTOR).remove();
          return words(clone.text());
        };
        let name = '';
        let title = '';
        if (hasHeader) {
          name = cell(nameIdx >= 0 ? nameIdx : 0);
          title = posIdx >= 0 ? cell(posIdx) : 'Director';
        } else {
          const c0 = cell(0);
          const c1 = cell(1);
          if (classifyRuralWaterPosition(c0) !== null || EXCLUDED_STAFF_TITLE_RE.test(c0)) {
            title = c0;
            name = c1;
          } else {
            name = c0;
            title = c1;
          }
        }
        const seatRaw = seatIdx >= 0 ? cell(seatIdx) : '';
        const termRaw = termIdx >= 0 ? cell(termIdx) : tds.length >= 3 ? cell(2) : '';
        if (name !== '' && title !== '') {
          candidates.push({
            name,
            title,
            seat: extractSeat(`${seatRaw} ${title}`),
            term: parseRuralWaterTermEnd(termRaw || title),
          });
        }
      }
      continue;
    }

    if (tag === 'dl') {
      let currentTitle = '';
      for (const child of node.children('dt, dd').toArray()) {
        const cTag = child.tagName.toLowerCase();
        const clone = $(child).clone();
        clone.find(CONTACT_SELECTOR).remove();
        const text = words(clone.text());
        if (cTag === 'dt') {
          currentTitle = text;
        } else if (cTag === 'dd' && currentTitle !== '' && text !== '') {
          candidates.push({
            name: text.replace(/\s*\([^)]*term[^)]*\)/iu, '').trim(),
            title: currentTitle,
            seat: extractSeat(`${currentTitle} ${text}`),
            term: parseRuralWaterTermEnd(text),
          });
        }
      }
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      for (const li of node.children('li').toArray()) {
        const clone = $(li).clone();
        clone.find(CONTACT_SELECTOR).remove();
        const line = words(clone.text());
        if (line === '') continue;
        const term = parseRuralWaterTermEnd(line);
        const withoutTerm = words(
          line
            .replace(/\s*\([^)]*(?:term|expir|20\d{2})[^)]*\)/iu, '')
            .replace(/\s*[,|–—-]\s*(?:term|expir)[^|]*$/iu, ''),
        );
        const split = /^([^,–—:-]+(?:,\s*(?:Jr\.?|Sr\.?|II|III|IV))?)\s*(?:,|[-–—:])\s*(.+)$/u.exec(
          withoutTerm,
        );
        if (!split?.[1] || !split[2]) continue;
        const left = words(split[1]);
        const right = words(split[2]);
        if (classifyRuralWaterPosition(left) !== null || EXCLUDED_STAFF_TITLE_RE.test(left)) {
          candidates.push({
            name: right,
            title: left,
            seat: extractSeat(`${left} ${line}`),
            term,
          });
        } else {
          candidates.push({
            name: left,
            title: right,
            seat: extractSeat(`${right} ${line}`),
            term,
          });
        }
      }
    }
  }

  return candidates;
}

/**
 * Extracts elected special-district Board of Directors / Commissioners from a RuralWaterImpact
 * page (`/board-of-directors`, `/about-us`, etc.) while strictly rejecting staff and contact PII.
 */
export function extractRuralWaterImpactBoardMembers(
  html: string,
  opts: RuralWaterImpactExtractOptions = {},
): RuralWaterImpactBoardResult {
  const isRwi = isRuralWaterImpactPage({ ...(opts.url ? { url: opts.url } : {}), html });
  if (!isRwi && !opts.trustPlatform) {
    return { isRuralWaterImpact: false, members: [], skippedStaff: 0, skippedNonPerson: 0 };
  }

  const $ = load(html);
  $('script, style, noscript, template').remove();

  if (!hasBoardContext($, opts.url)) {
    return { isRuralWaterImpact: isRwi, members: [], skippedStaff: 0, skippedNonPerson: 0 };
  }

  const candidates = collectCandidates($);
  const members: RuralWaterBoardMember[] = [];
  const seen = new Set<string>();
  let skippedStaff = 0;
  let skippedNonPerson = 0;

  for (const cand of candidates) {
    if (EXCLUDED_STAFF_TITLE_RE.test(cand.title) || EXCLUDED_STAFF_TITLE_RE.test(cand.name)) {
      skippedStaff += 1;
      continue;
    }

    const position = classifyRuralWaterPosition(cand.title);
    if (position === null) {
      skippedStaff += 1;
      continue;
    }

    if (isExplicitVacancyText(cand.name)) {
      const vacKey = `${position}|${cand.seat ?? ''}|vacant`;
      if (seen.has(vacKey)) continue;
      seen.add(vacKey);
      const quote = words(
        `Vacant | ${cand.title}${cand.seat ? ` | ${cand.seat}` : ''}${cand.term ? ` | Term Expires ${cand.term}` : ''}`,
      );
      if (looksPersonal(quote)) continue;
      members.push({
        holder: null,
        position,
        rawTitle: cand.title,
        seat: cand.seat,
        termEnd: cand.term,
        vacant: true,
        quote,
      });
      continue;
    }

    const cleanName = words(cand.name.replace(HONORIFIC_RE, ''));
    if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
      skippedNonPerson += 1;
      continue;
    }

    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      skippedNonPerson += 1;
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (seen.has(personId)) continue;
    seen.add(personId);

    const quote = words(
      `${holder.full} | ${cand.title}${cand.seat ? ` | ${cand.seat}` : ''}${cand.term ? ` | Term Expires ${cand.term}` : ''}`,
    );
    if (looksPersonal(quote)) {
      skippedNonPerson += 1;
      continue;
    }

    members.push({
      holder,
      position,
      rawTitle: cand.title,
      seat: cand.seat,
      termEnd: cand.term,
      vacant: false,
      quote,
    });
  }

  return {
    isRuralWaterImpact: isRwi,
    members,
    skippedStaff,
    skippedNonPerson,
  };
}

/** Converts RuralWaterImpact extracted board members into verified, contact-free `DirectoryRow`s. */
export function toRuralWaterImpactDirectoryRows(
  result: RuralWaterImpactBoardResult,
  meta: {
    readonly state: string;
    readonly districtName: string;
    readonly county?: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly directory?: string;
  },
): readonly DirectoryRow[] {
  if (!IsoDateSchema.safeParse(meta.readOn).success) return [];
  const rawRows: DirectoryRow[] = result.members.map((m) =>
    directoryRow({
      directory: meta.directory ?? RURALWATERIMPACT_EXTRACTOR_KEY,
      unit: {
        state: meta.state,
        name: words(meta.districtName),
        kind: 'special_district',
        county: meta.county ?? null,
      },
      officeTitle: m.position === 'Commissioner' ? 'Commissioner' : 'Director',
      bodyName: m.position === 'Commissioner' ? 'Board of Commissioners' : 'Board of Directors',
      seat: m.seat,
      holder: m.holder,
      role:
        m.position === 'Director' || m.position === 'Commissioner' || m.position === 'Trustee'
          ? null
          : m.position,
      termEnd: m.termEnd,
      selection: 'elected',
      sourceUrl: meta.sourceUrl,
      quote: m.quote,
      readOn: meta.readOn,
      ...(m.vacant ? { vacant: true as const } : {}),
    }),
  );
  return cleanRows(rawRows).rows;
}

export type RuralWaterImpactFoundMember = {
  readonly family: 'ruralwaterimpact';
  readonly nameText: string;
  readonly titleText: string | null;
  readonly seatText: string | null;
  readonly term: { readonly start: string | null; readonly end: string | null } | null;
  readonly memberPage: null;
  readonly quote: string;
  readonly termQuote: string | null;
};

/**
 * Adapter for `pipeline/crawlers/parsers/bodies/members.ts` so `readBodyPage()` extracts
 * grounded board members directly from RuralWaterImpact pages.
 */
export function readRuralWaterImpactFoundMembers(
  html: string,
  pageUrl: string,
  keys: TextKeys,
): RuralWaterImpactFoundMember[] {
  const result = extractRuralWaterImpactBoardMembers(html, { url: pageUrl });
  if (!result.isRuralWaterImpact || result.members.length === 0) return [];

  const out: RuralWaterImpactFoundMember[] = [];
  for (const m of result.members) {
    if (m.vacant || m.holder === null) continue;
    const groundedQuote = isQuoteGrounded(`${m.holder.full} ${m.rawTitle}`, keys)
      ? `${m.holder.full} ${m.rawTitle}`
      : isQuoteGrounded(m.holder.full, keys)
        ? m.holder.full
        : null;
    if (groundedQuote === null || looksPersonal(groundedQuote)) continue;

    const termQuote =
      m.termEnd !== null && isQuoteGrounded(`${m.holder.full} ${m.termEnd}`, keys)
        ? `${m.holder.full} ${m.termEnd}`
        : m.termEnd !== null && isQuoteGrounded(m.termEnd, keys)
          ? m.termEnd
          : m.termEnd !== null && isQuoteGrounded(m.termEnd.slice(0, 4), keys)
            ? m.termEnd.slice(0, 4)
            : null;

    out.push({
      family: 'ruralwaterimpact',
      nameText: m.holder.full,
      titleText: m.position,
      seatText: m.seat,
      term: termQuote !== null && m.termEnd !== null ? { start: null, end: m.termEnd } : null,
      memberPage: null,
      quote: groundedQuote,
      termQuote,
    });
  }
  return out;
}
