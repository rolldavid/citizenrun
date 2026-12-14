// PIPE-own-words step 5 (PC12B-51; PC12C-10): the date a page gives for itself, from its own
// metadata only. A quote whose page gives no date is never written.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/** The calendar date a value starts with, as written (never moved to another zone); null when it is not a real date. */
function calendarDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = ISO_DATE.exec(value.trim());
  if (match === null) return null;
  const [, y = '', m = '', d = ''] = match;
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    month < 1 ||
    month > 12 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${y}-${m}-${d}`;
}

/** Every `datePublished` of a JSON-LD value in document order: an object, an array or an `@graph`. */
function* publishedValues(node: unknown): Generator {
  if (Array.isArray(node)) {
    for (const item of node) yield* publishedValues(item);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  const record = node as Record<string, unknown>;
  if ('datePublished' in record) yield record['datePublished'];
  if ('@graph' in record) yield* publishedValues(record['@graph']);
}

function jsonLdDate($: CheerioAPI): string | null {
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse($(script).text());
    } catch {
      continue;
    }
    for (const value of publishedValues(parsed)) {
      const date = calendarDate(value);
      if (date !== null) return date;
    }
  }
  return null;
}

// The elements PIPE-text-extract removes before it reads the main text.
const REMOVED =
  'script, style, noscript, template, svg, iframe, nav, header, footer, aside, input, select, textarea, button, option, [role=navigation], [aria-hidden="true"]';

/** The `datetime` of the first `<time>` inside the element the text extract reads (main, else the main region or a lone article, else body). */
function mainTimeDate(html: string): string | null {
  const $ = load(html);
  $(REMOVED).remove();
  let root = $('main').first();
  if (root.length === 0) {
    const region = $('[role=main]').first();
    const articles = $('article');
    const article = articles.length === 1 ? articles.first() : null;
    if (region.length > 0 && (article === null || region.text().length >= article.text().length)) {
      root = region;
    } else if (article !== null) {
      root = article;
    } else {
      root = $('body').first();
    }
  }
  const time = root.find('time[datetime]').first();
  return time.length === 0 ? null : calendarDate(time.attr('datetime'));
}

/**
 * The page's own date as YYYY-MM-DD, the first of these that gives a real calendar date:
 * `<meta property="article:published_time">`, then `datePublished` of a JSON-LD object (a script
 * that does not parse is skipped), then the `datetime` of the first `<time>` in the main text.
 * Null when none does; a PDF has no page date.
 */
export function pageDate(html: string): string | null {
  const $ = load(html);
  for (const meta of $('meta[property="article:published_time"]').toArray()) {
    const date = calendarDate($(meta).attr('content'));
    if (date !== null) return date;
  }
  return jsonLdDate($) ?? mainTimeDate(html);
}
