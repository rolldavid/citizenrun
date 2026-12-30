import { gzipSync } from 'node:zlib';

// The sitemap files (sitemaps.org 0.9): pure writers, no bucket and no database.

/** The most URLs one urlset may hold (sitemaps.org 0.9). */
export const SITEMAP_PART_URLS = 50_000;

/** One page address and the UTC date it last changed, `YYYY-MM-DD`; null when no date is known. */
export type SitemapEntry = { loc: string; lastmod: string | null };

/** The kinds of part the job writes. */
export type SitemapKind = 'pages' | 'offices' | 'people' | 'records';

/** The folder of the media bucket that holds the index and its parts. */
export const SITEMAP_PREFIX = 'sitemaps/';

/** The key of the sitemap index. */
export const SITEMAP_INDEX_KEY = `${SITEMAP_PREFIX}sitemap.xml`;

/** The name of a part, after the folder. */
export const SITEMAP_PART_NAME = /^(pages|offices|people|records)-\d{4}\.xml\.gz$/;

const DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';
const NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const GZIP_LEVEL = 9;

/** The name of the `index`th part of a kind, counted from 1: `offices-0001.xml.gz`. */
export function partName(kind: SitemapKind, index: number): string {
  return `${kind}-${String(index).padStart(4, '0')}.xml.gz`;
}

/** The text with `&`, `<`, `>`, `"` and `'` written as entities. */
export function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** A urlset with one `<url>` line per entry; an entry with no date has no `<lastmod>`. */
export function urlsetXml(entries: readonly SitemapEntry[]): string {
  const lines = entries.map(({ loc, lastmod }) => {
    const changed = lastmod === null ? '' : `<lastmod>${escapeXml(lastmod)}</lastmod>`;
    return `<url><loc>${escapeXml(loc)}</loc>${changed}</url>\n`;
  });
  return `${DECLARATION}<urlset xmlns="${NAMESPACE}">\n${lines.join('')}</urlset>\n`;
}

/** A sitemap index listing each part under `{publicUrl}/sitemaps/`. */
export function sitemapIndexXml(
  parts: readonly { name: string; lastmod: string }[],
  publicUrl: string,
): string {
  const lines = parts.map(
    (part) =>
      `<sitemap><loc>${escapeXml(`${publicUrl}/sitemaps/${part.name}`)}</loc><lastmod>${escapeXml(part.lastmod)}</lastmod></sitemap>\n`,
  );
  return `${DECLARATION}<sitemapindex xmlns="${NAMESPACE}">\n${lines.join('')}</sitemapindex>\n`;
}

/**
 * Writes the entries as gzipped urlsets of at most SITEMAP_PART_URLS each, in order, calling
 * `touch` after each part; one part is held in memory at a time. Zero entries write nothing.
 * Returns the names written, in order.
 */
export async function writeParts(
  kind: SitemapKind,
  entries: AsyncIterable<SitemapEntry> | Iterable<SitemapEntry>,
  put: (key: string, body: Uint8Array, contentType: string) => Promise<void>,
  touch: () => Promise<void>,
): Promise<string[]> {
  const names: string[] = [];
  let chunk: SitemapEntry[] = [];
  const flush = async (): Promise<void> => {
    const name = partName(kind, names.length + 1);
    const body = gzipSync(urlsetXml(chunk), { level: GZIP_LEVEL });
    chunk = [];
    await put(`${SITEMAP_PREFIX}${name}`, body, 'application/gzip');
    names.push(name);
    await touch();
  };
  for await (const entry of entries) {
    chunk.push(entry);
    if (chunk.length === SITEMAP_PART_URLS) {
      await flush();
    }
  }
  if (chunk.length > 0) {
    await flush();
  }
  return names;
}
