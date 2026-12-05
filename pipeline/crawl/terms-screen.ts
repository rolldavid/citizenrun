// The automatic terms screen of a unit site (D-331 rule 6, D-945): find the site's terms page on
// its home page, and hold the host for a person's reading when the terms text has an automation
// word near a prohibition. A held host is not crawled until its decision is recorded.
import { extractLinks } from '../crawlers/discover.ts';

/** A terms page by its anchor or path, the alternatives in order of preference. */
export const TERMS_LINK_RULE = /terms|legal|disclaimer|policies|privacy/i;
const PREFERENCE = ['terms', 'legal', 'disclaimer', 'policies', 'privacy'] as const;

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

/**
 * The URL of the site's terms page among the page's same-domain links: a link whose anchor or path
 * names terms, else legal, else a disclaimer, else policies, else privacy; the first such link in
 * the page. Null when the page has none, which is not a refusal (robots.txt then governs).
 */
export function findTermsLink(html: string, pageUrl: string): string | null {
  const links = extractLinks(html, pageUrl).filter((link) => link.url !== pageUrl);
  for (const word of PREFERENCE) {
    const pattern = new RegExp(word, 'i');
    const found = links.find((link) => pattern.test(link.anchor) || pattern.test(pathOf(link.url)));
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
 * Holds the host when an automation word (`automated`, `scrape`, `scraping`, `crawl`, `crawler`,
 * `robot`, `spider`, `harvest`) and a prohibition (`prohibit`, `prohibited`, `not permitted`,
 * `may not`, `must not`, `forbidden`) are at most 120 characters apart, with the sentence that
 * holds both; the first such pair in the text decides.
 */
export function screenTerms(text: string): { held: boolean; sentence: string | null } {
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
  return { held: true, sentence: sentenceAround(text, best.start, best.end) };
}
