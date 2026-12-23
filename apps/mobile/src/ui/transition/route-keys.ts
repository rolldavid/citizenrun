import type { HeroKind } from './types';

const OFFICE_PAGE = /^\/office\/[^/]+$/;
const POST_PAGE = /^\/p\/[^/]+$/;

/**
 * The key a source and its target share: `/office/<slug>` for cardToPage and `/p/<id>` for
 * gridToPost, without the query. Null for any other path, for a path with a hash (its page opens
 * scrolled away from its hero), and for anything that is not a path inside the app.
 */
export function heroKeyFor(href: string | null | undefined, kind: HeroKind): string | null {
  if (href === null || href === undefined || href === '') return null;
  if (!href.startsWith('/')) return null;
  const second = href.charAt(1);
  if (second === '/' || second === '\\') return null;
  if (href.includes('#')) return null;
  const query = href.indexOf('?');
  const path = query === -1 ? href : href.slice(0, query);
  const pattern = kind === 'cardToPage' ? OFFICE_PAGE : POST_PAGE;
  return pattern.test(path) ? path : null;
}
