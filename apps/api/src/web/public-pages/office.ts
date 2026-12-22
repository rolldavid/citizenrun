// E-WEB-15 GET /office/:slug: the office page's head, its visible hero and its placeholder data.
import { officePageMeta, officePlace } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { loadOfficeDetail } from '../../services/offices/get-office.ts';
import { escapeHtml } from '../escape.ts';
import { buildPublicPageData, renderDataBlock, renderHeadTags } from '../inject.ts';
import type { PublicPageResult } from '../inject.ts';
import { officeImageMeta } from '../og.ts';
import type { OfficeImageMeta } from '../og.ts';
import { hasUpperCase, pageContextOf } from './context.ts';
import { heroImg, officeFacts } from './hero-format.ts';

const SHARE_WIDTH = 1080;
const SHARE_HEIGHT = 1350;

function shareSrc(id: string, theme: 'light' | 'dark', hash: string): string {
  return `/og/office/${id}.png?format=share&theme=${theme}&v=${hash}`;
}

// The office card in both themes and the card's alt-text lines after the first.
function cardParts(id: string, image: OfficeImageMeta): string {
  const img = heroImg(
    shareSrc(id, 'light', image.shareLightHash),
    SHARE_WIDTH,
    SHARE_HEIGHT,
    image.alt,
  );
  const picture =
    img === null
      ? ''
      : '<picture class="os-hero__media os-hero__media--card">' +
        `<source media="(prefers-color-scheme: dark)" srcset="${escapeHtml(shareSrc(id, 'dark', image.shareDarkHash))}">` +
        `${img}</picture>`;
  const lines = image.altSentences
    .slice(1)
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join('');
  return `${picture}<ul class="os-hero__lines">${lines}</ul>`;
}

/**
 * E-WEB-15: a slug with an upper-case letter answers 301 to its lower case; the office is read
 * through E-OFF-01's service with no viewer; an id answers 301 to the slug. The page names
 * officeholders and filed candidates, people from public records, and never a user (INV-56).
 */
export async function officePage(
  deps: Deps,
  env: ApiEnv,
  slugParam: string,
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
  const image = await officeImageMeta(deps, { id: detail.id, now });
  const meta = officePageMeta(detail, image?.altSentences ?? [], {
    t,
    origin: ctx.origin,
    appStoreId: ctx.appStoreId,
    image: image === null ? null : { hash: image.previewHash, alt: image.alt },
  });
  const head = renderHeadTags(meta, ctx.appName, {
    preloadSrc: image === null ? null : shareSrc(detail.id, 'light', image.shareLightHash),
    heroCss: true,
  });
  const facts = officeFacts(detail, t)
    .map((fact) => `<dt>${escapeHtml(fact.term)}</dt><dd>${fact.definition}</dd>`)
    .join('');
  const hero =
    '<div id="os-hero" class="os-hero os-hero--office">' +
    `<h1 class="os-hero__title">${escapeHtml(detail.title)}</h1>` +
    `<p class="os-hero__subtitle">${escapeHtml(officePlace(detail.jurisdiction.name, detail.jurisdiction.state))}</p>` +
    (image === null ? '' : cardParts(detail.id, image)) +
    `<section class="os-hero__facts" aria-label="${escapeHtml(t('office:publicPage.factsLabel'))}">` +
    `<dl>${facts}</dl>` +
    `<p class="os-hero__note">${escapeHtml(t('common:confirmBeforeFiling'))}</p>` +
    '</section></div>';
  const data = buildPublicPageData({ route: 'office', slug: detail.slug, data: detail });
  return { kind: 'page', head, body: hero + renderDataBlock(data), noindexHeader: false };
}
