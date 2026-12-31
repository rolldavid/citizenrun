// ParentSquare / SmartSites school-district board-page extractor.
//
// Recognizes ParentSquare / SmartSites school-district governing-board pages
// (`parentsquare.com`, `smartsiteshost.com`, `data-ps-*`, `.ps-staff-card`, `.ps-user-card`,
// `.board-member-card`, and board-scoped JSON-LD). Extracts elected school-board member names,
// board officer roles (`President`, `Vice President`, `Clerk` with California non-staff guard,
// `Trustee`), trustee-area / zone / district seat labels, and term-end years while strictly
// rejecting Superintendents, Secretaries to the Board, district staff, and all contact PII.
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
  words,
} from '../sources/state-local-rosters/types.ts';
import type { DirectoryRow, HolderName } from '../sources/state-local-rosters/types.ts';

export const PARENTSQUARE_EXTRACTOR_KEY = 'parentsquare-boards';

const IsoDateSchema = z.iso.date();

const PARENTSQUARE_URL_RE = /(?:^|\.)(?:parentsquare|smartsiteshost)\.com$/iu;
const PARENTSQUARE_HTML_RE =
  /parentsquare\.com|smartsiteshost\.com|\bdata-ps-[a-z0-9_-]+|\bps-(?:staff-card|user-card|board-member|directory|component)\b|\bboard-member-card\b[^<]*data-ps-/iu;

const BOARD_HEADING_RE =
  /\b(?:board\s+of\s+(?:education|trustees|school\s+(?:trustees|directors))|school\s+(?:board|committee|trustees)|governing\s+board|board\s+members|meet\s+(?:the|our|your)\s+board|trustees)\b/iu;

const DISQUALIFYING_SECTION_RE =
  /\b(?:superintendent'?s?\s+office|district\s+(?:staff|administration|leadership|office)|cabinet|executive\s+team|former\s+(?:board|trustees|members)|past\s+(?:board|trustees|members)|retired|student\s+(?:board|rep(?:resentative)?s?|council)|advisory(?:\s+(?:board|committee|council))?|foundation|booster(?:s|\s+club)?|non[- ]?profit|pta\b|pto\b)\b/iu;

const PAGE_DISQUALIFYING_RE =
  /\b(?:foundation|booster(?:s|\s+club)?|non[- ]?profit|advisory(?:\s+(?:board|committee|council))?|pta\b|pto\b|parent[- ]teacher\s+(?:association|organization))\b/iu;

/**
 * Staff and non-voting titles strictly rejected on ParentSquare school board pages.
 * Note: "Clerk" / "Board Clerk" / "Clerk of the Board" is handled by `classifyParentSquareRole`
 * with the CA non-staff guard (rejecting Administrative/District/Confidential/Recording Clerk
 * and all Secretary to the Board variants).
 */
const REJECTED_STAFF_TITLE_RE =
  /\b(?:superintendent|assistant\s+superintendent|deputy\s+superintendent|associate\s+superintendent|interim\s+superintendent|acting\s+superintendent|secretary\s+to\s+(?:the\s+)?board|board\s+secretary|recording\s+secretary|executive\s+secretary|administrative\s+secretary|confidential\s+secretary|district\s+clerk|school\s+clerk|administrative\s+clerk|confidential\s+clerk|recording\s+clerk|account\s+clerk|chief\s+business\s+official|cbo\b|business\s+manager|business\s+administrator|finance\s+director|chief\s+(?:financial|operating|academic|human\s+resources|technology)\s+officer|principal|vice\s+principal|assistant\s+principal|director\s+of\s+(?!the\s+board\b)|general\s+counsel|board\s+counsel|board\s+attorney|attorney|legal\s+counsel|executive\s+assistant|administrative\s+assistant|coordinator|specialist|human\s+resources|communications|public\s+information|student\s+(?:board\s+)?(?:member|rep(?:resentative)?|trustee|liaison)|ex[- ]?officio|non[- ]?voting|emerit(?:us|a)|former|past|retired)\b/iu;

const SEAT_RE =
  /\b((?:Trustee\s+Area|Board\s+Area|Area|Zone|Sub-?District|District|Ward|Seat|Position|Region)\s+(?:[A-Z0-9]+(?:-[A-Z0-9]+)?)|At[- ]Large)\b/iu;

const TERM_END_RE =
  /(?:term(?:\s+of\s+office)?\s*(?:(?:expires?|ends?|ending|exp\.?)\s*:?|:)|(?:expires?|ends?)\s*:?|through|thru|until)\s*(?:[A-Za-z]+\.?\s+\d{1,2},?\s+|(?:[A-Za-z]+\.?\s+)|\d{1,2}\/\d{1,2}\/)?(20\d{2})\b|\b20\d{2}\s*[-–—]\s*(20\d{2})\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Trustee|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

const CONTACT_SELECTOR =
  'a[href^="mailto:"], a[href^="tel:"], a[href^="sms:"], .email, .phone, .address, .contact, .ps-email, .ps-phone, .ps-contact, [data-ps-email], [data-ps-phone], [data-ps-address]';

const CARD_SELECTOR =
  '.ps-staff-card, .ps-user-card, .ps-board-member, .board-member-card, [data-ps-member], [data-ps-card], [data-ps-staff-id]';

export type ParentSquareOfficerRole =
  'President' | 'Vice President' | 'Clerk' | 'Trustee' | 'Board Member';

export type ParentSquareBoardMember = {
  readonly holder: HolderName | null;
  readonly role: ParentSquareOfficerRole;
  readonly rawTitle: string;
  readonly seat: string | null;
  readonly termEnd: string | null;
  readonly vacant: boolean;
  readonly quote: string;
};

export type ParentSquareExtractOptions = {
  readonly url?: string;
  /** Optional 2-letter state code (e.g. `'CA'`), used for California non-staff Clerk handling. */
  readonly state?: string;
  /** When true, skips the ParentSquare platform marker requirement (for pre-routed pages). */
  readonly trustPlatform?: boolean;
};

export type ParentSquareBoardResult = {
  readonly isParentSquare: boolean;
  readonly members: readonly ParentSquareBoardMember[];
  readonly skippedStaff: number;
  readonly skippedNonPerson: number;
};

/** True when URL or HTML markup identifies a ParentSquare / SmartSites school-district page. */
export function isParentSquareBoardPage(input: {
  readonly url?: string;
  readonly html: string;
}): boolean {
  if (input.url) {
    try {
      const host = new URL(input.url).hostname.toLowerCase();
      if (PARENTSQUARE_URL_RE.test(host)) return true;
    } catch {
      // Ignore malformed URLs and fall through to HTML check.
    }
  }
  return PARENTSQUARE_HTML_RE.test(input.html);
}

/**
 * Classifies a ParentSquare school board role title.
 * Enforces the California non-staff Clerk guard: accepts elected board officers
 * (`President`, `Vice President`, `Clerk` / `Board Clerk` / `Clerk of the Board`, `Trustee`,
 * `Board Member`) while strictly rejecting Superintendents, Secretaries to the Board,
 * District/Administrative/Confidential Clerks, and non-voting student representatives.
 */
export function classifyParentSquareRole(
  rawTitle: string,
  opts: { readonly state?: string } = {},
): ParentSquareOfficerRole | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || REJECTED_STAFF_TITLE_RE.test(title)) {
    return null;
  }

  if (/\bVice[- ]?President\b|\bVice[- ]?Chair(?:man|woman|person)?\b/iu.test(title)) {
    return 'Vice President';
  }
  if (/\b(?:Board\s+)?President\b|\b(?:Board\s+)?Chair(?:man|woman|person)?\b/iu.test(title)) {
    return 'President';
  }
  // California non-staff guard: "Clerk", "Board Clerk", "Clerk of the Board" on a school board
  // roster is an elected trustee officer (Cal. Ed. Code § 35143), NOT district staff.
  if (
    /^(?:(?:School\s+)?Board\s+Clerk|Clerk\s+of\s+the\s+Board|Trustee\s+Clerk|Clerk)$/iu.test(
      title,
    ) ||
    /\b(?:Board\s+Clerk|Clerk\s+of\s+the\s+Board|Trustee\s*[,/-]\s*Clerk|Clerk\s*[,/-]\s*Trustee)\b/iu.test(
      title,
    )
  ) {
    if (opts.state && opts.state.toUpperCase() !== 'CA' && /^Clerk$/iu.test(title)) {
      // Outside CA, bare "Clerk" without "Board Clerk" / "Trustee" is still accepted only when
      // paired with board context, which the caller already verified.
      return 'Clerk';
    }
    return 'Clerk';
  }
  if (/\bTrustee\b/iu.test(title)) {
    return 'Trustee';
  }
  if (/\b(?:Board\s+Member|School\s+Board|Member|Director|Representative)\b/iu.test(title)) {
    return 'Board Member';
  }
  return null;
}

function extractSeat(text: string): string | null {
  const m = SEAT_RE.exec(text);
  if (!m?.[1]) return null;
  const cleaned = words(m[1]);
  if (/^At[- ]Large$/iu.test(cleaned)) return 'At Large';
  return cleaned;
}

function extractTermEnd(text: string): string | null {
  const m = TERM_END_RE.exec(text);
  return m?.[1] ?? m?.[2] ?? null;
}

type RawCard = {
  readonly name: string;
  readonly title: string;
  readonly seat: string | null;
  readonly term: string | null;
};

function extractJsonLdMembers($: CheerioAPI): RawCard[] {
  const out: RawCard[] = [];
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    const raw = $(script).text().trim();
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const queue: unknown[] = Array.isArray(parsed) ? (parsed as unknown[]).slice() : [parsed];
    while (queue.length > 0) {
      const node = queue.shift();
      if (node === null || typeof node !== 'object') continue;
      const obj = node as Record<string, unknown>;
      for (const key of ['@graph', 'itemListElement', 'member'] as const) {
        const list = obj[key];
        if (Array.isArray(list)) {
          for (const item of list as unknown[]) queue.push(item);
        }
      }
      if (obj['item'] && typeof obj['item'] === 'object') queue.push(obj['item']);

      const typeVal = obj['@type'];
      const isPerson =
        typeVal === 'Person' || (Array.isArray(typeVal) && typeVal.includes('Person'));
      if (!isPerson) continue;

      const name = typeof obj['name'] === 'string' ? words(obj['name']) : '';
      const jobTitle = typeof obj['jobTitle'] === 'string' ? words(obj['jobTitle']) : '';
      const description = typeof obj['description'] === 'string' ? words(obj['description']) : '';
      if (name === '' || jobTitle === '') continue;

      out.push({
        name,
        title: jobTitle,
        seat: extractSeat(`${jobTitle} ${description}`),
        term: extractTermEnd(`${jobTitle} ${description}`),
      });
    }
  }
  return out;
}

function hasDisqualifyingPageOrBreadcrumb($: CheerioAPI, url?: string): boolean {
  if (url) {
    try {
      const path = new URL(url).pathname;
      if (
        /\/(?:[a-z0-9_-]*foundation[a-z0-9_-]*|booster[a-z0-9_-]*|pta|pto|nonprofit)\b/iu.test(path)
      ) {
        return true;
      }
    } catch {
      // Ignore malformed URL.
    }
  }
  const titleText = words($('title').first().text());
  if (PAGE_DISQUALIFYING_RE.test(titleText)) return true;
  const spacedText = (el: Parameters<typeof $>[0]): string => {
    const clone = $(el).clone();
    clone.find('li, a, span, div, p, h1, h2, h3, h4, h5, h6').each((_, child) => {
      $(child).prepend(' ').append(' ');
    });
    return words(clone.text());
  };
  for (const el of $(
    'h1, .breadcrumb, .breadcrumbs, [itemtype*="BreadcrumbList"], nav [aria-current="page"], nav .active > a, nav .current-menu-item > a',
  ).toArray()) {
    const text = spacedText(el);
    if (text !== '' && PAGE_DISQUALIFYING_RE.test(text)) return true;
  }
  for (const el of $('[aria-label]').toArray()) {
    const aria = $(el).attr('aria-label') ?? '';
    if (!/breadcrumb/i.test(aria)) continue;
    const text = spacedText(el);
    if (text !== '' && PAGE_DISQUALIFYING_RE.test(text)) return true;
  }
  return false;
}

function hasBoardHeadingContext($: CheerioAPI, url?: string): boolean {
  if (hasDisqualifyingPageOrBreadcrumb($, url)) return false;
  const titleText = words($('title').first().text());
  if (BOARD_HEADING_RE.test(titleText) && !DISQUALIFYING_SECTION_RE.test(titleText)) return true;
  for (const h of $('h1, h2, h3').toArray()) {
    const text = words($(h).text());
    if (BOARD_HEADING_RE.test(text) && !DISQUALIFYING_SECTION_RE.test(text)) return true;
  }
  return false;
}

function extractCardCandidates($: CheerioAPI): RawCard[] {
  const cards: RawCard[] = [];
  for (const el of $(CARD_SELECTOR).toArray()) {
    const card = $(el);
    if (card.closest('nav, header, footer, aside, [hidden], [aria-hidden="true"]').length > 0) {
      continue;
    }
    const sectionHeading = words(
      card
        .closest('section, .ps-section')
        .find('h2, h3')
        .filter((_, h) => $(h).closest(CARD_SELECTOR).length === 0)
        .first()
        .text(),
    );
    if (sectionHeading !== '' && DISQUALIFYING_SECTION_RE.test(sectionHeading)) continue;

    const clone = card.clone();
    clone.find(CONTACT_SELECTOR).remove();

    const name = words(
      clone
        .find(
          '.ps-staff-name, .ps-user-name, .ps-name, .member-name, .board-member-name, .name, [data-ps-name], h2, h3, h4',
        )
        .first()
        .text(),
    );
    const title = words(
      clone
        .find(
          '.ps-staff-title, .ps-user-title, .ps-role, .member-role, .board-member-role, .title, .role, .position, [data-ps-role], [data-ps-title]',
        )
        .first()
        .text(),
    );
    const seatAttr =
      card.attr('data-ps-area') ?? card.attr('data-ps-zone') ?? card.attr('data-ps-seat');
    const seatEl = words(
      clone
        .find('.ps-area, .ps-zone, .ps-seat, .trustee-area, .area, .zone, .seat, .district')
        .first()
        .text(),
    );
    const termAttr = card.attr('data-ps-term-end') ?? card.attr('data-ps-term');
    const termEl = words(clone.find('.ps-term, .term, .term-end').first().text());

    const metaText = words(clone.text());
    const seat = extractSeat(words([seatAttr ?? '', seatEl, title, metaText].join(' ')));
    const term = extractTermEnd(words([termAttr ?? '', termEl, metaText].join(' ')));

    if (name !== '') {
      cards.push({
        name,
        title: title !== '' ? title : 'Trustee',
        seat,
        term,
      });
    }
  }
  return cards;
}

/**
 * Extracts elected school-board members from a ParentSquare / SmartSites board page,
 * strictly stripping staff, non-person phrases, and all contact PII.
 */
export function extractParentSquareBoardMembers(
  html: string,
  opts: ParentSquareExtractOptions = {},
): ParentSquareBoardResult {
  const isPs = isParentSquareBoardPage({ ...(opts.url ? { url: opts.url } : {}), html });
  if (!isPs && !opts.trustPlatform) {
    return { isParentSquare: false, members: [], skippedStaff: 0, skippedNonPerson: 0 };
  }

  const $ = load(html);
  const jsonLdCandidates = extractJsonLdMembers($);
  $('script, style, noscript, template').remove();

  if (!hasBoardHeadingContext($, opts.url)) {
    return { isParentSquare: isPs, members: [], skippedStaff: 0, skippedNonPerson: 0 };
  }

  const domCandidates = extractCardCandidates($);
  const candidates = domCandidates.length > 0 ? domCandidates : jsonLdCandidates;

  const members: ParentSquareBoardMember[] = [];
  const seen = new Set<string>();
  let skippedStaff = 0;
  let skippedNonPerson = 0;

  for (const cand of candidates) {
    if (REJECTED_STAFF_TITLE_RE.test(cand.title) || REJECTED_STAFF_TITLE_RE.test(cand.name)) {
      skippedStaff += 1;
      continue;
    }
    const role = classifyParentSquareRole(cand.title, {
      ...(opts.state ? { state: opts.state } : {}),
    });
    if (role === null) {
      skippedStaff += 1;
      continue;
    }

    if (isExplicitVacancyText(cand.name)) {
      const vacKey = `${role}|${cand.seat ?? ''}|vacant`;
      if (seen.has(vacKey)) continue;
      seen.add(vacKey);
      const quote = words(
        `Vacant | ${cand.title}${cand.seat ? ` | ${cand.seat}` : ''}${cand.term ? ` | Term Expires ${cand.term}` : ''}`,
      );
      if (looksPersonal(quote)) continue;
      members.push({
        holder: null,
        role,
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
      role,
      rawTitle: cand.title,
      seat: cand.seat,
      termEnd: cand.term,
      vacant: false,
      quote,
    });
  }

  return {
    isParentSquare: isPs,
    members,
    skippedStaff,
    skippedNonPerson,
  };
}

/** Converts ParentSquare extracted board members into verified, contact-free `DirectoryRow`s. */
export function toParentSquareDirectoryRows(
  result: ParentSquareBoardResult,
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
      directory: meta.directory ?? PARENTSQUARE_EXTRACTOR_KEY,
      unit: {
        state: meta.state,
        name: words(meta.districtName),
        kind: 'school_district',
        county: meta.county ?? null,
      },
      officeTitle: 'School Board Trustee',
      bodyName: 'Board of Education',
      seat: m.seat,
      holder: m.holder,
      role: m.role === 'Trustee' || m.role === 'Board Member' ? null : m.role,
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

export type ParentSquareFoundMember = {
  readonly family: 'parentsquare';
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
 * grounded board members directly from ParentSquare / SmartSites pages.
 */
export function readParentSquareFoundMembers(
  html: string,
  pageUrl: string,
  keys: TextKeys,
): ParentSquareFoundMember[] {
  const result = extractParentSquareBoardMembers(html, { url: pageUrl });
  if (!result.isParentSquare || result.members.length === 0) return [];

  const out: ParentSquareFoundMember[] = [];
  for (const m of result.members) {
    if (m.vacant || m.holder === null) continue;
    const groundedQuote = isQuoteGrounded(`${m.holder.full} ${m.rawTitle}`, keys)
      ? `${m.holder.full} ${m.rawTitle}`
      : isQuoteGrounded(m.holder.full, keys)
        ? m.holder.full
        : null;
    if (groundedQuote === null || looksPersonal(groundedQuote)) continue;

    // Map verified CA/school-board elected "Clerk" to "Trustee" so members.ts's generic
    // staff filter (which excludes bare municipal clerks) retains the elected trustee.
    const titleForGeneric = m.role === 'Clerk' ? 'Trustee' : m.role;
    const termQuote =
      m.termEnd !== null && isQuoteGrounded(`${m.holder.full} ${m.termEnd}`, keys)
        ? `${m.holder.full} ${m.termEnd}`
        : m.termEnd !== null && isQuoteGrounded(m.termEnd, keys)
          ? m.termEnd
          : null;

    out.push({
      family: 'parentsquare',
      nameText: m.holder.full,
      titleText: titleForGeneric,
      seatText: m.seat,
      term: termQuote !== null && m.termEnd !== null ? { start: null, end: m.termEnd } : null,
      memberPage: null,
      quote: groundedQuote,
      termQuote,
    });
  }
  return out;
}
