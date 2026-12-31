// L-public-page-data and the head of the public pages (03e sections 9.5, 10.1, 10.2): the one place
// that writes a public page's head tags and its JSON data block (INV-55).
import {
  EXPLORE_HERO_CSS,
  LANDING_HERO_CSS,
  listOwnerMark,
  OFFICE_HERO_CSS,
  OFFICE_USER_CONTENT_KEYS,
  PAGE_HERO_CSS,
  PERSON_USER_CONTENT_KEYS,
  PUBLIC_HERO_CSS,
  PublicPageDataSchema,
} from '@citizenrun/shared';
import type {
  Issue,
  LandingHighlights,
  OfficeDetail,
  PersonDetail,
  PostView,
  PublicPageData,
  PublicPageMeta,
  UserProfile,
} from '@citizenrun/shared';
import { escapeHtml, isSafeHref, jsonForScript } from './escape.ts';
import type { ExploreFirstPage } from './public-pages/explore-first.ts';
import { PUBLIC_HERO_SUMMARY_ON } from './public-pages/summary.ts';

type PublicPersonData = Extract<PublicPageData, { route: 'person' }>;
/** What a person's page says of the office of their seat, and of its place. */
export type PublicSeat = NonNullable<PublicPersonData['seat']>;
type PublicPlace = NonNullable<PublicPersonData['place']>;

/** What a public page's data block is built from (L-public-page-data). */
export type PublicPageSource =
  | { route: 'office'; slug: string; data: OfficeDetail }
  | {
      route: 'person';
      slug: string;
      data: PersonDetail;
      seat: PublicSeat | null;
      place: PublicPlace | null;
    }
  | { route: 'user'; handle: string; data: UserProfile }
  | { route: 'post'; id: string; data: PostView }
  | { route: 'landing'; data: Pick<LandingHighlights, 'offices' | 'open'> }
  | {
      route: 'explore';
      data: ExploreFirstPage;
      issues: readonly Issue[];
      /** The account whose own list it is; null for a visitor's. */
      ownerId: string | null;
    };

/** What a public page answers: the filled parts, a redirect, the not-found shell, or the shell of a page that is gone for good. */
export type PublicPageResult =
  | {
      kind: 'page';
      head: string;
      body: string;
      /** The hero is written and has an image, which is painted before the app starts. */
      heroImage: boolean;
      noindexHeader: boolean;
    }
  | { kind: 'redirect'; status: 301 | 302; location: string }
  | { kind: 'not_found' }
  | { kind: 'gone' };

// A copy of the body without the keys that hold user accounts or user content (D-480).
function without(body: object, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => !keys.includes(key)));
}

/**
 * The page data of a public page (L-public-page-data, D-165): office and candidate pages carry
 * the logged-out body without its user-content keys as placeholder data; user and post pages the
 * viewer's own body unchanged as initial data; Explore the first
 * page of the reader's list and the topics; the landing its one office and what is open. The result is
 * parsed with the shape, so a defect throws and the error handler answers 500.
 */
export function buildPublicPageData(source: PublicPageSource): PublicPageData {
  switch (source.route) {
    case 'office':
      return PublicPageDataSchema.parse({
        v: 1,
        route: 'office',
        params: { slug: source.slug },
        mode: 'placeholder',
        data: without(source.data, OFFICE_USER_CONTENT_KEYS),
      });
    case 'person':
      return PublicPageDataSchema.parse({
        v: 1,
        route: 'person',
        params: { slug: source.slug },
        mode: 'placeholder',
        data: without(source.data, PERSON_USER_CONTENT_KEYS),
        seat: source.seat,
        place: source.place,
      });
    case 'user':
      return PublicPageDataSchema.parse({
        v: 1,
        route: 'user',
        params: { handle: source.handle },
        mode: 'initial',
        data: source.data,
      });
    case 'post':
      return PublicPageDataSchema.parse({
        v: 1,
        route: 'post',
        params: { id: source.id },
        mode: 'initial',
        data: source.data,
      });
    case 'landing':
      return PublicPageDataSchema.parse({
        v: 1,
        route: 'landing',
        params: {},
        mode: 'initial',
        data: source.data,
      });
    case 'explore':
      return PublicPageDataSchema.parse({
        v: 1,
        route: 'explore',
        params: {},
        mode: 'initial',
        data: source.data,
        issues: source.issues,
        ...(source.ownerId === null ? {} : { owner: listOwnerMark(source.ownerId) }),
      });
  }
}

/** How the block of a page's first view starts, whichever page it is. */
const HERO_OPEN = '<div id="os-hero" ';

/** The opening tag of that block, whole. */
const HERO_TAG = /<div id="os-hero" ([^>]*>)/;

/**
 * A page's body with the announcement bar over its first view, and the bar's height kept, which
 * `data-app-bar` asks the hero's stylesheet for: written only for a visitor whom the app will show the
 * bar. A body with no hero stays as it is (the data block holds no `<`).
 */
export function withAppBar(body: string, bar: string): string {
  return body.replace(HERO_TAG, (_tag, rest: string) => `${HERO_OPEN}data-app-bar ${rest}${bar}`);
}

/** The end of the document's head. A page's own text holds no `<`, so the first one is the head's. */
const HEAD_END = '</head>';

/**
 * A shell that says whether its request came with a session, so that the app draws the right frame
 * at once instead of moving the page when E-ME-01 answers. It names nobody and opens nothing: what a
 * person may see is decided by each answer of the API.
 */
export function withViewer(html: string, viewer: 'account' | 'visitor'): string {
  return html.replace(
    HEAD_END,
    `<meta id="os-viewer" name="os-viewer" content="${viewer}">${HEAD_END}`,
  );
}

/** A path to a WebP file, with or without a query. */
const WEBP_PATH = /^[^?#]*\.webp(?:[?#]|$)/;

/** The media condition the hero pictures' dark sources stand under. */
const DARK_SCHEME = '(prefers-color-scheme: dark)';

// One `<meta>` element; the value through escapeHtml (L-html-escape).
function metaTag(attribute: 'name' | 'property', key: string, content: string): string {
  return `<meta ${attribute}="${key}" content="${escapeHtml(content)}">`;
}

/** Whose stylesheet a page's first view has: `true` is the plain summary's. */
export type HeroCss = true | 'explore' | 'landing' | 'office' | 'page';

function heroCssOf(page: HeroCss): string {
  switch (page) {
    case 'office':
      return OFFICE_HERO_CSS;
    case 'page':
      return PAGE_HERO_CSS;
    case 'landing':
      return LANDING_HERO_CSS;
    case 'explore':
      return EXPLORE_HERO_CSS;
    case true:
      return PUBLIC_HERO_CSS;
  }
}

/**
 * The head tags of 03e section 10.2, in that order, one per line, every value through escapeHtml:
 * the image tags only with an image, the Smart App Banner only when set, the hero image's preload
 * only for a safe link, and the page's hero stylesheet written raw so its hash in the policy matches.
 */
export function renderHeadTags(
  meta: PublicPageMeta,
  appName: string,
  hero: {
    preloadSrc: string | null;
    /** The picture of the dark scheme, where the hero has one: each browser then loads its own. */
    preloadDarkSrc?: string | null;
    heroCss: HeroCss | false;
  },
): string {
  const lines = [
    `<title>${escapeHtml(meta.title)}</title>`,
    metaTag('name', 'description', meta.description),
    `<link rel="canonical" href="${escapeHtml(meta.canonicalUrl)}">`,
    metaTag('name', 'robots', meta.robots),
    metaTag('property', 'og:site_name', appName),
    metaTag('property', 'og:type', meta.ogType),
    metaTag('property', 'og:title', meta.title),
    metaTag('property', 'og:description', meta.description),
    metaTag('property', 'og:url', meta.canonicalUrl),
    metaTag('property', 'og:locale', meta.locale),
  ];
  if (meta.image !== null) {
    lines.push(
      metaTag('property', 'og:image', meta.image.url),
      metaTag('property', 'og:image:width', String(meta.image.width)),
      metaTag('property', 'og:image:height', String(meta.image.height)),
      metaTag('property', 'og:image:type', 'image/png'),
      metaTag('property', 'og:image:alt', meta.image.alt),
      metaTag('name', 'twitter:image', meta.image.url),
      metaTag('name', 'twitter:image:alt', meta.image.alt),
    );
  }
  lines.push(
    metaTag('name', 'twitter:card', meta.twitterCard),
    metaTag('name', 'twitter:title', meta.title),
    metaTag('name', 'twitter:description', meta.description),
  );
  if (meta.appleItunesApp !== null) {
    lines.push(metaTag('name', 'apple-itunes-app', meta.appleItunesApp));
  }
  const dark = hero.preloadDarkSrc ?? null;
  const preloads = [
    { src: hero.preloadSrc, media: dark === null ? '' : ` media="not all and ${DARK_SCHEME}"` },
    { src: dark, media: ` media="${DARK_SCHEME}"` },
  ];
  for (const { src, media } of preloads) {
    if (src !== null && isSafeHref(src)) {
      // A WebP preload names its type, so a browser that cannot read WebP skips it and loads the
      // picture's PNG instead.
      const type = WEBP_PATH.test(src) ? ' type="image/webp"' : '';
      lines.push(
        `<link rel="preload" as="image" href="${escapeHtml(src)}"${type}${media} fetchpriority="high">`,
      );
    }
  }
  if (hero.heroCss !== false) {
    // A constant, written byte for byte: escaping would break its selectors and its hash.
    lines.push(`<style>${heroCssOf(hero.heroCss)}</style>`);
  }
  return lines.join('\n');
}

/** The head of a not-found page (03e section 10.3): its title and `noindex`, nothing else. */
export function renderNotFoundHead(meta: PublicPageMeta): string {
  return [
    `<title>${escapeHtml(meta.title)}</title>`,
    '<meta name="robots" content="noindex">',
  ].join('\n');
}

/** The data block (INV-55): JSON only through jsonForScript, never executed. */
export function renderDataBlock(data: PublicPageData): string {
  return `<script type="application/json" id="os-page-data">${jsonForScript(data)}</script>`;
}

/** A page's structured data in its head: a data block like the one above, never executed. */
export function renderStructuredData(value: object): string {
  return `<script type="application/ld+json">${jsonForScript(value)}</script>`;
}

/** What one of the four public pages is filled from. */
export type PublicPageParts = {
  meta: PublicPageMeta;
  appName: string;
  /** The `#os-hero` block, every value in it already escaped. */
  hero: string;
  /** The hero's largest image, preloaded with the hero; null without one. */
  preloadSrc: string | null;
  /** The same image drawn for the dark scheme, where there is one. */
  preloadDarkSrc?: string | null;
  data: PublicPageData;
  /** What the page says in schema.org's words, last in its head; null or left out for none. */
  structuredData?: object | null;
  /** The stylesheet of the hero; the plain summary's unless given. */
  heroCss?: HeroCss;
  noindexHeader: boolean;
};

/**
 * A public page's filled parts: the head tags and the data block always; the visible summary (the
 * `#os-hero` block, `PUBLIC_HERO_CSS` and the hero image's preload) only when `summaryOn`, which is
 * `PUBLIC_HERO_SUMMARY_ON` unless given.
 */
export function publicPageResult(
  parts: PublicPageParts,
  summaryOn: boolean = PUBLIC_HERO_SUMMARY_ON,
): PublicPageResult {
  const tags = renderHeadTags(parts.meta, parts.appName, {
    preloadSrc: summaryOn ? parts.preloadSrc : null,
    preloadDarkSrc: summaryOn ? (parts.preloadDarkSrc ?? null) : null,
    heroCss: summaryOn ? (parts.heroCss ?? true) : false,
  });
  const structured = parts.structuredData ?? null;
  const head = structured === null ? tags : `${tags}\n${renderStructuredData(structured)}`;
  const body = (summaryOn ? parts.hero : '') + renderDataBlock(parts.data);
  return {
    kind: 'page',
    head,
    body,
    // The image is what a visitor waits for longest. An app that starts beside it keeps it off the
    // screen, so the app starts once it is painted, and in any case after HERO_FIRST_LIMIT_MS.
    heroImage: summaryOn && parts.preloadSrc !== null,
    noindexHeader: parts.noindexHeader,
  };
}
