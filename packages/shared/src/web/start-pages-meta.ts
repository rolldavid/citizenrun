// The heads of the landing and of Explore. The app's pages read page-meta.ts, whose words come with
// each of them; only the server writes these two.
import type { PublicPageMeta } from '../schemas/web.ts';
import { LANDING_PATH, START_PATH } from './moved-paths.ts';
import { publicHead } from './page-meta.ts';
import type { PageMetaContext } from './page-meta.ts';

/** The head of `/`, the landing (D-1184); the caller gives the image's alt text. */
export function landingPageMeta(ctx: PageMetaContext): PublicPageMeta {
  return publicHead(
    {
      title: ctx.t('landing:page.title'),
      description: ctx.t('landing:page.description'),
      canonicalUrl: `${ctx.origin}${LANDING_PATH}`,
      robots: 'index',
      ogType: 'website',
      imagePath: '/og/default/site.png',
    },
    ctx,
  );
}

/** The head of `/explore`, the first page (E-WEB-05); the caller gives the image's alt text. */
export function explorePageMeta(ctx: PageMetaContext): PublicPageMeta {
  return publicHead(
    {
      title: ctx.t('explore:page.title'),
      description: ctx.t('explore:page.description'),
      canonicalUrl: `${ctx.origin}${START_PATH}`,
      robots: 'index',
      ogType: 'website',
      imagePath: '/og/default/site.png',
    },
    ctx,
  );
}
