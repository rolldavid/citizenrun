// L-og-input's dataHash, shared by the image route and the page writers, so a page's `v` and the
// image's ETag are one computation (D-538). The template version is not hashed: it is the cache
// key's first segment only.
import { createHash } from 'node:crypto';

export type OgType = 'office' | 'person' | 'user' | 'post' | 'default';
export type OgHashParts = {
  type: OgType;
  format: 'preview' | 'share';
  theme: 'light' | 'dark';
  locale: string;
  asOf: string | null;
  data: unknown;
};

/** The fixed path of the default preview, the image of the landing and document pages. */
export const DEFAULT_PREVIEW_PATH = '/og/default/site.png';

const HASH_LENGTH = 16;

/**
 * The canonical JSON of a value: keys sorted at every depth, arrays in order, no white space,
 * `null` written. An `undefined` anywhere throws, so an absent value can never hash like a missing key.
 */
function canonicalJson(value: unknown): string {
  if (value === undefined) {
    throw new TypeError('undefined has no canonical JSON');
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item: unknown) => canonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

/** First 16 hex characters of the SHA-256 of the canonical JSON (keys sorted at every depth) of the parts (L-og-input). */
export function ogDataHash(parts: OgHashParts): string {
  const hashed = {
    type: parts.type,
    format: parts.format,
    theme: parts.theme,
    locale: parts.locale,
    asOf: parts.asOf,
    data: parts.data,
  };
  return createHash('sha256')
    .update(canonicalJson(hashed), 'utf8')
    .digest('hex')
    .slice(0, HASH_LENGTH);
}

/** The link a preview prints: the host of PUBLIC_URL (with its port, if any) and the page's path. */
export function previewLink(publicUrl: string, path: string): { host: string; path: string } {
  return { host: new URL(publicUrl).host, path };
}

/** The dataHash of /og/default/site.png for a locale: the `v` the document pages write. */
export function defaultPreviewDataHash(publicUrl: string, locale: string): string {
  return ogDataHash({
    type: 'default',
    format: 'preview',
    theme: 'light',
    locale,
    asOf: null,
    data: { link: previewLink(publicUrl, '/') },
  });
}
