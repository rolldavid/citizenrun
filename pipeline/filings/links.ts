// The campaign website a candidate list or finance registration publishes (PIPE-campaign-links
// source 2). An adapter whose source has a website column exports a `LinkSource` from its own
// `links.ts`: `parseLinks` reads that column and the row's identity columns only, and returns the
// filing key the adapter's own `parse` gives the row with the website as an https URL. An email,
// a phone number or an address is never returned (D-084); a cell that holds an email is refused.
import { EMAIL, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import type { ParseContext } from './types.ts';

/** One website read from a list row. */
export type ParsedLink = {
  readonly filing_key: string;
  /** The website as an https URL. */
  readonly url: string;
  /** The page or file of the list the row was read on. */
  readonly source_url: string;
  /** The cell as the source wrote it, for the row's field_meta quote. */
  readonly quote: string;
};

export type LinksResult = {
  readonly links: readonly ParsedLink[];
  /** Cells that held an email address or other personal data, never returned. */
  readonly refused: number;
  /** Cells that are not a web address, and rows whose identity could not be read. */
  readonly errors: number;
};

/** The adapter-side half of source 2: one per adapter whose source has a website column. */
export interface LinkSource {
  /** The adapter id, the `source` of its filing rows. */
  readonly source: string;
  readonly state: string;
  readonly sourceKind: 'state_list' | 'state_finance';
  /** Pure: the bytes of the source's raw snapshot (its last `full` snapshot's body) to its rows' websites. */
  parseLinks(raw: Uint8Array, ctx: ParseContext): LinksResult;
}

export type WebsiteCell =
  | { readonly kind: 'empty' }
  | { readonly kind: 'url'; readonly url: string }
  | { readonly kind: 'refused' }
  | { readonly kind: 'invalid' };

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const BARE_HOST =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i;

/**
 * A website cell as an https URL: a bare host (`www.example.org`) gets `https://`, `http://` is
 * written `https://` (R-124; the fetcher's check then confirms https answers, 7.1 rule 9), the
 * fragment is dropped. An email or `mailto:` is refused, and so is a URL with a phone number or
 * another personal-data pattern in it; any other scheme or text is invalid.
 */
export function websiteUrl(cell: string): WebsiteCell {
  const text = cell.trim();
  if (text === '') {
    return { kind: 'empty' };
  }
  if (/^mailto:/i.test(text) || EMAIL.test(text)) {
    return { kind: 'refused' };
  }
  let candidate: string;
  if (/^https:\/\//i.test(text)) {
    candidate = text;
  } else if (/^http:\/\//i.test(text)) {
    candidate = `https://${text.slice('http://'.length)}`;
  } else if (!SCHEME.test(text) && BARE_HOST.test(text)) {
    candidate = `https://${text}`;
  } else {
    return { kind: 'invalid' };
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { kind: 'invalid' };
  }
  url.hash = '';
  const href = url.href;
  if (looksPersonal(href)) {
    return { kind: 'refused' };
  }
  return SafeUrlSchema.safeParse(href).success ? { kind: 'url', url: href } : { kind: 'invalid' };
}
