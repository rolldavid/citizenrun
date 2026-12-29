// E-WEB-15 GET /office/:slug: the office page's head, its visible hero and its placeholder data.
import { officePageMeta, officePlace } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { winLineText } from '@citizenrun/shared/win-path';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { loadOfficeDetail, loadPublicCandidates } from '../../services/offices/get-office.ts';
import { escapeHtml } from '../escape.ts';
import { buildPublicPageData, publicPageResult } from '../inject.ts';
import type { PublicPageResult } from '../inject.ts';
import { officeImageMeta } from '../og.ts';
import type { OfficeImageMeta } from '../og.ts';
import { hasUpperCase, pageContextOf } from './context.ts';
import { endedNotice, heroImg, officeFacts, officialLinks } from './hero-format.ts';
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

// The office card in both themes and the card's alt-text lines after the first. A browser takes
// the lossless WebP, about a third of the PNG's bytes, so the hero paints sooner; the PNG stays as
// the image's own source for one that cannot read WebP.
function cardParts(id: string, image: OfficeImageMeta, ended: boolean): string {
  const img = heroImg(
    shareSrc(id, 'light', image.shareLightHash, 'png'),
    SHARE_WIDTH,
    SHARE_HEIGHT,
    image.alt,
  );
  const picture =
    img === null
      ? ''
      : '<picture class="os-hero__media os-hero__media--card">' +
        `<source type="image/webp" media="(prefers-color-scheme: dark)" srcset="${escapeHtml(shareSrc(id, 'dark', image.shareDarkHash, 'webp'))}">` +
        `<source type="image/webp" srcset="${escapeHtml(shareSrc(id, 'light', image.shareLightHash, 'webp'))}">` +
        `<source media="(prefers-color-scheme: dark)" srcset="${escapeHtml(shareSrc(id, 'dark', image.shareDarkHash, 'png'))}">` +
        `${img}</picture>`;
  // The notice above has said all of it for an office whose government has ended (D-1111).
  if (ended) {
    return picture;
  }
  const lines = image.altSentences
    .slice(1)
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join('');
  return `${picture}<ul class="os-hero__lines">${lines}</ul>`;
}

/**
 * The office's win line for the page's description (D-949), longest form first: the last result,
 * turnout, money and record, then without the turnout, without the result, and the money or the
 * record alone. The votes to win and the filing facts are in the card's sentences already.
 */
function winLineForms(detail: OfficeDetail, t: TFunction): string[] {
  if (detail.ended !== null) {
    return [];
  }
  const line = { ...detail.winLine, votes: null, ballot: null };
  const bare = { ...line, turnout: null };
  const forms = [line, bare];
  if (line.money !== null || line.record !== null) {
    forms.push({ ...bare, result: null });
  }
  if (line.money !== null) {
    forms.push({ ...bare, result: null, record: null });
  }
  if (line.record !== null) {
    forms.push({ ...bare, result: null, money: null });
  }
  const texts = forms.flatMap((form) => winLineText(form, detail.seats, t, LOCALE) ?? []);
  return [...new Set(texts)].sort((a, b) => b.length - a.length);
}

/**
 * E-WEB-15: a slug with an upper-case letter answers 301 to its lower case; the office is read
 * through E-OFF-01's service with no viewer; an id answers 301 to the slug. The page names
 * officeholders and candidates, people from public records, and never a user (INV-56).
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
  const hero =
    '<div id="os-hero" class="os-hero os-hero--office">' +
    `<h1 class="os-hero__title">${escapeHtml(detail.title)}</h1>` +
    `<p class="os-hero__subtitle">${escapeHtml(officePlace(detail.jurisdiction.name, detail.jurisdiction.state))}</p>` +
    endedNotice(detail, t) +
    (image === null ? '' : cardParts(detail.id, image, detail.ended !== null)) +
    `<section class="os-hero__facts" aria-label="${escapeHtml(t('office:publicPage.factsLabel'))}">` +
    `<dl>${facts}</dl>` +
    officialLinks(detail, t) +
    (detail.ended === null
      ? `<p class="os-hero__note">${escapeHtml(t('common:confirmBeforeFiling'))}</p>`
      : '') +
    '</section></div>';
  return publicPageResult({
    meta,
    appName: ctx.appName,
    hero,
    // The two WebPs, each under the scheme in which a browser takes it from the picture.
    preloadSrc: image === null ? null : shareSrc(detail.id, 'light', image.shareLightHash, 'webp'),
    preloadDarkSrc:
      image === null ? null : shareSrc(detail.id, 'dark', image.shareDarkHash, 'webp'),
    data: buildPublicPageData({ route: 'office', slug: detail.slug, data: detail }),
    structuredData: officeStructuredData(detail, {
      url: meta.canonicalUrl,
      origin: ctx.origin,
      now,
    }),
    noindexHeader: false,
  });
}
