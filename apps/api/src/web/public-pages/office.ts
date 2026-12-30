// E-WEB-15 GET /office/:slug: the office page's head, its visible hero and its placeholder data.
import { officePageMeta, officePlace } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { winLineText } from '@citizenrun/shared/win-path';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { loadOfficeDetail, loadPublicCandidates } from '../../services/offices/get-office.ts';
import { escapeHtml, isSafeHref } from '../escape.ts';
import { buildPublicPageData, publicPageResult } from '../inject.ts';
import type { PublicPageResult } from '../inject.ts';
import { officeImageMeta } from '../og.ts';
import type { OfficeImageMeta } from '../og.ts';
import { hasUpperCase, pageContextOf } from './context.ts';
import type { FrameViewer } from './frame-view.ts';
import { endedNotice, officeFacts, officialLinks } from './hero-format.ts';
import { officeView } from './office-view.ts';
import { officeStructuredData } from './structured-data.ts';

const LOCALE = 'en-US';
const SHARE_WIDTH = 1080;
const SHARE_HEIGHT = 1350;

function shareSrc(
  id: string,
  theme: 'light' | 'dark',
  hash: string,
  encoding: 'png' | 'webp',
): string {
  return `/og/office/${id}.${encoding}?format=share&theme=${theme}&v=${hash}`;
}

// The office card in both themes; what it says stands in the facts under it. A browser takes the
// lossless WebP, about a third of the PNG's bytes; the PNG stays as the image's own source for one
// that cannot read WebP. It is read where the summary is drawn, so the first screen never loads it.
function cardPicture(id: string, image: OfficeImageMeta): string {
  const src = shareSrc(id, 'light', image.shareLightHash, 'png');
  return !isSafeHref(src)
    ? ''
    : '<picture class="os-hero__media os-hero__media--card">' +
        `<source type="image/webp" media="(prefers-color-scheme: dark)" srcset="${escapeHtml(shareSrc(id, 'dark', image.shareDarkHash, 'webp'))}">` +
        `<source type="image/webp" srcset="${escapeHtml(shareSrc(id, 'light', image.shareLightHash, 'webp'))}">` +
        `<source media="(prefers-color-scheme: dark)" srcset="${escapeHtml(shareSrc(id, 'dark', image.shareDarkHash, 'png'))}">` +
        `<img src="${escapeHtml(src)}" width="${String(SHARE_WIDTH)}" height="${String(SHARE_HEIGHT)}" alt="${escapeHtml(image.alt)}" loading="lazy" decoding="async"></picture>`;
}

/**
 * The office's win line for the page's description (D-949), longest form first: the last result with
 * its turnout, then the result alone. The votes to win and the filing day are in the card's sentences
 * already; the money and the record of a person stand on that person's page (D-1179).
 */
function winLineForms(detail: OfficeDetail, t: TFunction): string[] {
  if (detail.ended !== null) {
    return [];
  }
  const line = { ...detail.winLine, votes: null, ballot: null };
  const texts = [line, { ...line, turnout: null }].flatMap(
    (form) => winLineText(form, t, LOCALE) ?? [],
  );
  return [...new Set(texts)];
}

/**
 * E-WEB-15: a slug with an upper-case letter answers 301 to its lower case; the office is read
 * through E-OFF-01's service with no viewer; an id answers 301 to the slug. The page names
 * officeholders and candidates, people from public records, and never a user (INV-56). `viewer` chooses
 * the frame alone.
 */
export async function officePage(
  deps: Deps,
  env: ApiEnv,
  slugParam: string,
  viewer: FrameViewer,
  now: Date,
): Promise<PublicPageResult> {
  if (hasUpperCase(slugParam)) {
    return { kind: 'redirect', status: 301, location: `/office/${slugParam.toLowerCase()}` };
  }
  const detail = await loadOfficeDetail(deps, {
    idOrSlug: slugParam,
    viewerId: null,
    singleIssueId: null,
    now,
    publicPage: true,
  });
  if (detail === null) {
    return { kind: 'not_found' };
  }
  if (detail.slug !== slugParam) {
    return { kind: 'redirect', status: 301, location: `/office/${detail.slug}` };
  }
  const ctx = pageContextOf(env);
  const { t } = ctx;
  const [image, candidates] = await Promise.all([
    officeImageMeta(deps, { id: detail.id, now }),
    loadPublicCandidates(deps, detail, now),
  ]);
  const meta = officePageMeta(
    detail,
    image?.altSentences ?? [],
    {
      t,
      origin: ctx.origin,
      appStoreId: ctx.appStoreId,
      image: image === null ? null : { hash: image.previewHash, alt: image.alt },
    },
    winLineForms(detail, t),
  );
  const facts = officeFacts(detail, t, now, candidates)
    .map((fact) => `<dt>${escapeHtml(fact.term)}</dt><dd>${fact.definition}</dd>`)
    .join('');
  const links = officialLinks(detail, t);
  // The page's summary, for whoever reads it without scripts, stands after the app's own first screen.
  const hero =
    '<div id="os-hero" class="os-hero os-hero--office">' +
    officeView({ viewer, office: detail, now }, ctx) +
    `<h1 class="os-hero__title">${escapeHtml(detail.title)}</h1>` +
    `<p class="os-hero__subtitle">${escapeHtml(officePlace(detail.jurisdiction.name, detail.jurisdiction.state))}</p>` +
    endedNotice(detail, t) +
    (image === null ? '' : cardPicture(detail.id, image)) +
    (facts === '' && links === ''
      ? ''
      : `<section class="os-hero__facts" aria-label="${escapeHtml(t('office:publicPage.factsLabel'))}">` +
        (facts === '' ? '' : `<dl>${facts}</dl>`) +
        `${links}</section>`) +
    '</div>';
  return publicPageResult({
    meta,
    appName: ctx.appName,
    hero,
    preloadSrc: null,
    data: buildPublicPageData({ route: 'office', slug: detail.slug, data: detail }),
    structuredData: officeStructuredData(detail, {
      url: meta.canonicalUrl,
      origin: ctx.origin,
      now,
    }),
    noindexHeader: false,
    heroCss: 'office',
  });
}
