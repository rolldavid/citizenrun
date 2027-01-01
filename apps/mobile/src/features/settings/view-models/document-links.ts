import { links } from '@/platform/links';

/** The nine server pages (L-legal-docs) and the notices file, keyed by the About screen's link id. */
export const DOCUMENT_PATHS = {
  privacy: '/privacy',
  terms: '/terms',
  contentPolicy: '/content-policy',
  childSafety: '/child-safety',
  deleteAccount: '/delete-account',
  dmca: '/dmca',
  support: '/support',
  reportIntimateImage: '/report-intimate-image',
  credits: '/credits',
  notices: '/notices.txt',
} as const;

export type DocumentId = keyof typeof DOCUMENT_PATHS;

/** The order of the server pages' footer (L-legal-docs), then the notices, used for About's list. */
export const DOCUMENT_ORDER: readonly DocumentId[] = [
  'privacy',
  'terms',
  'contentPolicy',
  'childSafety',
  'deleteAccount',
  'dmca',
  'support',
  'reportIntimateImage',
  'credits',
  'notices',
];

/** origin + path: a same-origin path on the web (origin ''), an absolute URL on phones (session.apiOrigin). */
export function documentUrl(id: DocumentId, origin: string): string {
  return `${origin}${DOCUMENT_PATHS[id]}`;
}

/**
 * Opens a document URL: a path (the web) loads the server page in this tab through
 * links.followAppTarget; an absolute URL (phones) goes through links.openExternal, which refuses
 * anything but https. The answer is ignored: a refused or failed open shows nothing (PM-links).
 * The URL's shape decides, never the platform.
 */
export function openDocument(url: string): void {
  if (url.startsWith('/')) {
    links.followAppTarget({ kind: 'link', href: url });
    return;
  }
  void links.openExternal(url);
}
