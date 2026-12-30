// The automatic terms screen of a unit site (D-331 rule 6, D-945): find the site's terms page on
// its home page, and hold the host for a person's reading when the terms text has an automation
// word near a prohibition. A held host is not crawled until its decision is recorded.
import { extractLinks } from '../crawlers/discover.ts';

/** A legal/terms page by its anchor words, excluding generic board or rate policies. */
export const TERMS_LINK_RULE =
  /\b(?:terms\s+of\s+(?:use|service)|terms\s*(?:and|&)\s*conditions?|legal\s+notices?|disclaimer|copyright|privacy|terms)\b/i;

/** Non-terms documents (rate sheets, fee schedules, board rule books, terms of office) that must never stop a unit. */
const NOT_SITE_LEGAL =
  /\b(?:rate\s*sheets?|rates?\s+(?:and|&)\s+fees?|fee\s*schedules?|amenity\s+rates?|utility\s+rates?|water\s+rates?|board\s+polic(?:y|ies)|district\s+polic(?:y|ies)|school\s+polic(?:y|ies)|employee\s+polic(?:y|ies)|personnel\s+polic(?:y|ies)|policy\s+manual|rule\s*books?|rules?\s+(?:and|&)\s+(?:rates?|regulations?)|bylaws?|terms?\s+of\s+office|member\s+terms?|council\s+terms?|board\s+terms?|public\s+hearing|ordinances?)\b/i;

const ANCHOR_PREFERENCE: readonly RegExp[] = [
  /\b(?:terms\s+of\s+(?:use|service)|terms\s*(?:and|&)\s*conditions?|site\s+terms|website\s+terms|legal\s+terms)\b/i,
  /\bterms\b/i,
  /\b(?:legal\s+notices?|legal\s+disclaimer|legal\s+information)\b/i,
  /\blegal\b/i,
  /\b(?:disclaimer|copyright|site\s+polic(?:y|ies)|website\s+polic(?:y|ies))\b/i,
  /\bprivacy\b/i,
];

const EXPLICIT_PDF_ANCHOR =
  /\b(?:terms\s+of\s+(?:use|service)|terms\s*(?:and|&)\s*conditions?|legal\s+notices?|disclaimer|copyright|privacy\s+policy|website\s+polic(?:y|ies))\b/i;

const PATH_PREFERENCE: readonly RegExp[] = [
  /(?:^|[/._-])(?:terms[-_]?of[-_]?(?:use|service)|terms[-_]?(?:and[-_]?)?conditions?)(?:$|[/._-])/i,
  /(?:^|[/._-])legal[-_]?notices?(?:$|[/._-])/i,
  /(?:^|[/._-])(?:disclaimer|copyright)(?:$|[/._-])/i,
  /(?:^|[/._-])privacy[-_]?policy(?:$|[/._-])/i,
];

/** The automation words, each with its plural or verb endings. */
const AUTOMATION =
  /\b(?:automated|scrape|scraping|crawl|crawler|robot|spider|harvest)(?:s|es|ed|ing)?\b/gi;
/** The prohibition words. */
const PROHIBITION =
  /\b(?:prohibit(?:s|ed|ing)?|not\s+permitted|may\s+not|must\s+not|forbidden)\b/gi;
/** At most this many characters between an automation word and a prohibition. */
export const TERMS_WINDOW = 120;
/** The longest sentence kept with a held host. */
export const SENTENCE_MAX = 600;

const SENTENCE_END = /[.!?](?=\s|$)|\n/g;

type Match = { readonly start: number; readonly end: number };

function matches(text: string, pattern: RegExp): Match[] {
  return [...text.matchAll(pattern)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

function pathOf(url: string): string {
  try {
    const path = new URL(url).pathname;
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  } catch {
    return '';
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isPdfPath(path: string): boolean {
  return /\.pdf$/i.test(path);
}

/**
 * The URL of the site's legal/terms page among the page's same-domain links, chosen by explicit
 * anchor words first (terms of use, terms and conditions, legal notice, disclaimer, copyright,
 * privacy), preferring pages on the same host. Rejects rate sheets, fee schedules, board rule
 * books, and generic `/policies/` paths so non-legal files never stop a unit. Null when the page
 * has no site legal link, which is not a refusal.
 */
export function findTermsLink(html: string, pageUrl: string): string | null {
  const pageHost = hostOf(pageUrl);
  const links = extractLinks(html, pageUrl).filter((link) => {
    if (link.url === pageUrl) return false;
    const path = pathOf(link.url);
    if (NOT_SITE_LEGAL.test(link.anchor) || NOT_SITE_LEGAL.test(path)) return false;
    if (isPdfPath(path) && !EXPLICIT_PDF_ANCHOR.test(link.anchor)) return false;
    return true;
  });
  const sameHost = links.filter((link) => hostOf(link.url) === pageHost);
  const otherHost = links.filter((link) => hostOf(link.url) !== pageHost);
  const ordered = [...sameHost, ...otherHost];

  for (const pattern of ANCHOR_PREFERENCE) {
    const found = ordered.find((link) => pattern.test(link.anchor));
    if (found !== undefined) {
      return found.url;
    }
  }
  for (const pattern of PATH_PREFERENCE) {
    const found = ordered.find((link) => {
      const path = pathOf(link.url);
      return !isPdfPath(path) && pattern.test(path);
    });
    if (found !== undefined) {
      return found.url;
    }
  }
  return null;
}

/** The sentence boundaries around [start, end): after the previous end mark, through the next. */
function sentenceAround(text: string, start: number, end: number): string {
  let from = 0;
  let to = text.length;
  for (const mark of text.matchAll(SENTENCE_END)) {
    const markEnd = mark.index + mark[0].length;
    if (markEnd <= start) {
      from = markEnd;
    } else if (mark.index >= end) {
      to = markEnd;
      break;
    }
  }
  let sentence = text.slice(from, to).replace(/\s+/g, ' ').trim();
  if (sentence.length > SENTENCE_MAX) {
    sentence = text
      .slice(Math.max(0, start - TERMS_WINDOW), Math.min(text.length, end + TERMS_WINDOW))
      .replace(/\s+/g, ' ')
      .trim();
  }
  return sentence;
}

/**
 * Inspects terms-of-use text for an automation word (`automated`, `scrape`, `scraping`, `crawl`,
 * `crawler`, `robot`, `spider`, `harvest`) within 120 characters of a prohibition (`prohibit`,
 * `prohibited`, `not permitted`, `may not`, `must not`, `forbidden`), returning the first matching
 * sentence as a note.
 *
 * Pass `{ hold: false }` for public government sites where terms-of-use prose is recorded as a
 * note and never blocks crawling (only technical refusals, challenges, or logins stop a site).
 * Callers that omit `options` preserve `held: true` when a sentence matches (e.g. member co-op
 * elections that remain on hold).
 */
export function screenTerms(
  text: string,
  options?: { readonly hold?: boolean },
): { held: boolean; sentence: string | null } {
  const automation = matches(text, AUTOMATION);
  const prohibition = matches(text, PROHIBITION);
  let best: { start: number; end: number } | null = null;
  for (const a of automation) {
    for (const p of prohibition) {
      const gap = Math.max(0, Math.max(a.start, p.start) - Math.min(a.end, p.end));
      if (gap > TERMS_WINDOW) {
        continue;
      }
      const span = { start: Math.min(a.start, p.start), end: Math.max(a.end, p.end) };
      if (best === null || span.start < best.start) {
        best = span;
      }
    }
  }
  if (best === null) {
    return { held: false, sentence: null };
  }
  return {
    held: options?.hold !== false,
    sentence: sentenceAround(text, best.start, best.end),
  };
}

/**
 * Records any automation-prohibition sentence from a public site's terms-of-use page as a note
 * while always returning `held: false` so terms prose alone never blocks crawling.
 */
export function noteTermsProse(text: string): { held: false; sentence: string | null } {
  const result = screenTerms(text, { hold: false });
  return { held: false, sentence: result.sentence };
}
