// L-public-page-meta: the head of the record pages (E-RWEB-01 to E-RWEB-04). Pure functions of the
// subject's name, the page's path, `t` and the origin; `appName` is the translator's default
// variable (the brand module's display name). Indexed (D-949), no image, no Smart App Banner.
import type { TFunction } from '../i18n/format/t-function.ts';
import type { PublicPageMeta } from '../schemas/web.ts';

/** The method pages of the record family. */
export type MethodPage = 'how_we_count' | 'corrections';

function recordHead(title: string, description: string, canonicalUrl: string): PublicPageMeta {
  return {
    title,
    description,
    canonicalUrl,
    robots: 'index',
    ogType: 'website',
    image: null,
    twitterCard: 'summary',
    appleItunesApp: null,
    locale: 'en_US',
  };
}

/** The head of `/c/:slug/funding` (E-RWEB-01). */
export function recordPageMeta(
  input: { name: string; path: string },
  t: TFunction,
  origin: string,
): PublicPageMeta {
  return recordHead(
    t('record:publicPage.title', { name: input.name }),
    t('record:publicPage.description'),
    `${origin}${input.path}`,
  );
}

/** The head of `/committees/:fecId` (E-RWEB-02). */
export function committeePageMeta(
  input: { name: string; path: string },
  t: TFunction,
  origin: string,
): PublicPageMeta {
  return recordHead(
    t('funding:publicPage.committeeTitle', { name: input.name }),
    t('funding:publicPage.committeeDescription'),
    `${origin}${input.path}`,
  );
}

/** The head of `/how-we-count` and `/corrections` (E-RWEB-03, E-RWEB-04). */
export function methodPageMeta(
  input: { page: MethodPage; path: string },
  t: TFunction,
  origin: string,
): PublicPageMeta {
  const canonical = `${origin}${input.path}`;
  return input.page === 'how_we_count'
    ? recordHead(
        t('method:publicPage.howWeCountTitle'),
        t('method:publicPage.howWeCountDescription'),
        canonical,
      )
    : recordHead(
        t('method:publicPage.correctionsTitle'),
        t('method:publicPage.correctionsDescription'),
        canonical,
      );
}
