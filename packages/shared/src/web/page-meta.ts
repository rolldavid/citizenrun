// L-public-page-meta: the heads the server writes into its pages and whose titles the app sets.
// Pure functions of the entity's data, `t` and the origin; `appName` is the translator's default
// variable (the brand module's display name). No clock, no environment.
import { PAGE_DESCRIPTION_MAX } from '../constants/form-choices.ts';
import { assertNever } from '../errors.ts';
import { formatDate } from '../i18n/format/date.ts';
import { formatMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { PublicPageMeta } from '../schemas/web.ts';
import { LANDING_PATH, START_PATH } from './moved-paths.ts';
import { officePlace } from './office-place.ts';
import type { PersonStatus } from './person-standing.ts';

/** A preview image of a page: the hash of its drawn data and its alt text. */
export type PageImage = { hash: string; alt: string };

/** What every builder of the public pages reads besides the entity. */
export type PageMetaContext = {
  t: TFunction;
  /** `PUBLIC_URL`, with no trailing slash. */
  origin: string;
  /** `appStoreIdFrom(APP_STORE_URL)`; the app passes null. */
  appStoreId: string | null;
  /** Null leaves out every image tag; the app passes null (D-165). */
  image: PageImage | null;
};

/** The office fields the office head reads; `OfficeDetail` satisfies it. */
export type OfficeMetaInput = {
  id: string;
  slug: string;
  title: string;
  jurisdiction: { name: string; state: string };
  retiredAt: string | null;
  /** The day the office's government ended, or null (D-1111). */
  endedOn: string | null;
};

/** The office of a candidacy or a seat, as the person head names it. */
export type MetaOfficeRef = { title: string; jurisdictionName: string; state: string };

/** The person fields the candidate head reads; `PersonDetail` satisfies it. */
export type PersonMetaInput = {
  id: string;
  slug: string;
  name: string;
  retiredAt: string | null;
};

/** What the candidate head says beside the name. */
export type PersonMetaSaid = {
  /** `personStanding` of the person; without it the description names no race and no seat. */
  standing?: { status: PersonStatus; office: MetaOfficeRef | null; ranTo?: string | null };
  /** The person's funding and record lines, null when not known. */
  lines?: readonly (string | null)[];
};

/** The user fields the user head reads; `UserProfile` satisfies it. */
export type UserMetaInput = { id: string; handle: string; name: string | null };

/** The post fields the post head reads; `PostView` satisfies it. */
export type PostMetaInput = {
  id: string;
  author: { handle: string };
  caption: string | null;
  /** The words each photo carries (D-1084); left out by a caller that reads the title alone. */
  media?: readonly { description?: string | null | undefined }[] | undefined;
  status: 'processing' | 'held' | 'live' | 'removed' | 'failed';
};

// The width and height of every preview image (E-WEB-14).
const OG_WIDTH = 1200;
const OG_HEIGHT = 630;
// A post head's caption is cut to this many characters (plan choice 38).
const POST_DESCRIPTION_MAX = 160;
const ELLIPSIS = '\u2026';
const SENTENCE_END = /[.!?]/;
const WHITESPACE = /\s/;

/** The text when it fits in `max` characters, else its head cut at a word, with an ellipsis. */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const head = text.slice(0, max - 1);
  let cut = head.length;
  for (let index = head.length - 1; index > 0; index -= 1) {
    if (WHITESPACE.test(head.charAt(index))) {
      cut = index;
      break;
    }
  }
  return `${head.slice(0, cut).trim()}${ELLIPSIS}`;
}

/**
 * The text when it fits in `max` characters, else its longest head of at most `max` characters
 * that ends a sentence (`.`, `!` or `?` followed by whitespace), else `cutAtWord(text, max)`.
 */
export function cutAtSentenceEnd(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  for (let end = max; end > 0; end -= 1) {
    if (SENTENCE_END.test(text.charAt(end - 1)) && WHITESPACE.test(text.charAt(end))) {
      return text.slice(0, end);
    }
  }
  return cutAtWord(text, max);
}

type HeadParts = {
  title: string;
  description: string;
  canonicalUrl: string;
  robots: PublicPageMeta['robots'];
  ogType: PublicPageMeta['ogType'];
  /** The image's path under the origin, without its query. */
  imagePath: string;
};

function publicHead(parts: HeadParts, ctx: PageMetaContext): PublicPageMeta {
  const image =
    ctx.image === null
      ? null
      : ({
          url: `${ctx.origin}${parts.imagePath}?v=${ctx.image.hash}`,
          width: OG_WIDTH,
          height: OG_HEIGHT,
          alt: ctx.image.alt,
        } as const);
  return {
    title: parts.title,
    description: parts.description,
    canonicalUrl: parts.canonicalUrl,
    robots: parts.robots,
    ogType: parts.ogType,
    image,
    twitterCard: image === null ? 'summary' : 'summary_large_image',
    appleItunesApp:
      ctx.appStoreId === null
        ? null
        : `app-id=${ctx.appStoreId}, app-argument=${parts.canonicalUrl}`,
    locale: 'en_US',
  };
}

// The civic sentences and the win line in the longest of its forms that fits after them; where none
// fits, the last sentences give way to its shortest form, but never the first.
function withWinLine(sentences: readonly string[], winLines: readonly string[]): string {
  const civic = sentences.join(' ');
  const shortest = winLines.at(-1);
  if (civic === '' || shortest === undefined) {
    return cutAtSentenceEnd(civic === '' ? (winLines[0] ?? '') : civic, PAGE_DESCRIPTION_MAX);
  }
  const fits = (head: string, line: string): boolean =>
    head.length + 1 + line.length <= PAGE_DESCRIPTION_MAX;
  const whole = winLines.find((line) => fits(civic, line));
  if (whole !== undefined) {
    return `${civic} ${whole}`;
  }
  for (let count = sentences.length - 1; count > 0; count -= 1) {
    const head = sentences.slice(0, count).join(' ');
    if (fits(head, shortest)) {
      return `${head} ${shortest}`;
    }
  }
  return cutAtSentenceEnd(civic, PAGE_DESCRIPTION_MAX);
}

/**
 * The head of `/office/:slug` (E-WEB-15): the description is the card's alt-text sentences after
 * the first (the first alone when there is no other), then the office's win line (`winLines`: its
 * forms, longest first), cut at a sentence end; noindex once retired or its government ended.
 */
export function officePageMeta(
  office: OfficeMetaInput,
  altSentences: readonly string[],
  ctx: PageMetaContext,
  winLines: readonly string[] = [],
): PublicPageMeta {
  const rest = altSentences.slice(1);
  const lines = rest.length > 0 ? rest : altSentences.slice(0, 1);
  return publicHead(
    {
      title: ctx.t('office:publicPage.title', {
        office: office.title,
        place: officePlace(office.jurisdiction.name, office.jurisdiction.state),
      }),
      description: withWinLine(lines, winLines),
      canonicalUrl: `${ctx.origin}/office/${office.slug}`,
      robots: office.retiredAt === null && office.endedOn === null ? 'index' : 'noindex',
      ogType: 'website',
      imagePath: `/og/office/${office.id}.png`,
    },
    ctx,
  );
}

function officeVars(name: string, office: MetaOfficeRef): Record<string, string> {
  return {
    name,
    office: office.title,
    place: officePlace(office.jurisdictionName, office.state),
  };
}

// The one sentence about a person, by the race or the seat they are named by (D-356, D-1144).
function personDescription(
  name: string,
  standing: PersonMetaSaid['standing'],
  t: TFunction,
): string {
  const office = standing?.office ?? null;
  if (standing === undefined || office === null) {
    return t('profile:publicPage.personOther', { name });
  }
  switch (standing.status) {
    case 'committee':
      return t('profile:publicPage.personCommittee', officeVars(name, office));
    case 'filed':
      return t('profile:publicPage.personFiled', officeVars(name, office));
    case 'won':
      return t('profile:publicPage.personWon', officeVars(name, office));
    case 'holds':
      return t('profile:publicPage.personHolder', officeVars(name, office));
    case 'term_ran': {
      const on = standing.ranTo ?? null;
      return on === null
        ? t('profile:publicPage.personLastKnown', officeVars(name, office))
        : t('profile:publicPage.personTermRan', {
            ...officeVars(name, office),
            date: formatDate(on, 'en', 'medium'),
          });
    }
    case 'term_ended':
      return t('profile:publicPage.personTermEnded', officeVars(name, office));
    case 'none':
      return t('profile:publicPage.personOther', { name });
    default:
      return assertNever(standing.status);
  }
}

/**
 * The head of `/c/:slug` (E-WEB-16): one sentence about the race or the seat
 * the person is named by, then each of the lines that fits whole; noindex once retired.
 */
export function personPageMeta(
  person: PersonMetaInput,
  ctx: PageMetaContext,
  { standing, lines = [] }: PersonMetaSaid = {},
): PublicPageMeta {
  let description = cutAtSentenceEnd(
    personDescription(person.name, standing, ctx.t),
    PAGE_DESCRIPTION_MAX,
  );
  for (const line of lines) {
    if (line !== null && description.length + 1 + line.length <= PAGE_DESCRIPTION_MAX) {
      description = `${description} ${line}`;
    }
  }
  return publicHead(
    {
      title: ctx.t('profile:publicPage.personTitle', { name: person.name }),
      description,
      canonicalUrl: `${ctx.origin}/c/${person.slug}`,
      robots: person.retiredAt === null ? 'index' : 'noindex',
      ogType: 'profile',
      imagePath: `/og/person/${person.id}.png`,
    },
    ctx,
  );
}

/** The head of `/u/:handle` (E-WEB-17): never the bio (plan choice 38); always noindex. */
export function userPageMeta(user: UserMetaInput, ctx: PageMetaContext): PublicPageMeta {
  return publicHead(
    {
      title: ctx.t('profile:publicPage.userTitle', {
        displayName: user.name ?? user.handle,
        handle: user.handle,
      }),
      description: ctx.t('profile:publicPage.userDescription', { handle: user.handle }),
      canonicalUrl: `${ctx.origin}/u/${user.handle}`,
      robots: 'noindex',
      ogType: 'profile',
      imagePath: `/og/user/${user.id}.png`,
    },
    ctx,
  );
}

/**
 * The head of `/p/:id` (E-WEB-18): a live post's caption, or with none the words of its first slide,
 * cut at a word, else the generic sentence;
 * always noindex.
 */
export function postPageMeta(post: PostMetaInput, ctx: PageMetaContext): PublicPageMeta {
  const slide = post.media?.find((item) => typeof item.description === 'string')?.description;
  const caption = (post.caption?.trim() ?? '') || (slide?.replaceAll('\n', ' ') ?? '');
  const handle = post.author.handle;
  return publicHead(
    {
      title: ctx.t('post:publicPage.title', { handle }),
      description:
        post.status === 'live' && caption !== ''
          ? cutAtWord(caption, POST_DESCRIPTION_MAX)
          : ctx.t('post:publicPage.description', { handle }),
      canonicalUrl: `${ctx.origin}/p/${post.id}`,
      robots: 'noindex',
      ogType: 'article',
      imagePath: `/og/post/${post.id}.png`,
    },
    ctx,
  );
}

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
      title: ctx.t('common:explorePage.title'),
      description: ctx.t('common:explorePage.description'),
      canonicalUrl: `${ctx.origin}${START_PATH}`,
      robots: 'index',
      ogType: 'website',
      imagePath: '/og/default/site.png',
    },
    ctx,
  );
}

/** The head of a not-found page: its title, noindex, no image and no banner. */
export function notFoundPageMeta(ctx: Pick<PageMetaContext, 't' | 'origin'>): PublicPageMeta {
  return publicHead(
    {
      title: ctx.t('common:notFound.title'),
      description: '',
      canonicalUrl: `${ctx.origin}/`,
      robots: 'noindex',
      ogType: 'website',
      imagePath: '',
    },
    { ...ctx, appStoreId: null, image: null },
  );
}

// The record pages (E-RWEB-01 to E-RWEB-07): indexed (D-949), no image, no Smart App Banner. A
// description is the page's summary line when its values are known, and the plain word otherwise.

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

/**
 * The head of `/c/:slug/funding`, `/c/:slug/record` and `/c/:slug/record/:issueId` (E-RWEB-01,
 * E-RWEB-05, E-RWEB-06): `line` is the page's summary line (`personRecordLine`, `topicRecordLine`)
 * when its values are known, else the page's own words for what is missing, else the plain word.
 */
export function recordPageMeta(
  input: { name: string; path: string; line?: string | null },
  t: TFunction,
  origin: string,
): PublicPageMeta {
  return recordHead(
    t('record:publicPage.title', { name: input.name }),
    input.line == null
      ? t('record:publicPage.description')
      : cutAtSentenceEnd(input.line, PAGE_DESCRIPTION_MAX),
    `${origin}${input.path}`,
  );
}

/** What a person's campaign took in: a two-year period's total, or a window as it was filed. */
export type FundingFigure =
  { cents: number; cycle: number } | { cents: number; from: string; to: string };

/** A person's funding line: the total of the period their Funding opens on. */
export function personFundingLine(figure: FundingFigure, t: TFunction): string {
  const amount = formatMoney(figure.cents, 'en-US');
  return 'cycle' in figure
    ? t('record:publicPage.personFunding', { amount, cycle: figure.cycle })
    : t('record:publicPage.personContributions', {
        amount,
        from: formatDate(figure.from, 'en-US', 'long'),
        to: formatDate(figure.to, 'en-US', 'long'),
      });
}

/** A person's record line: the number of recorded votes listed on the record page. */
export function personRecordLine(input: { count: number }, t: TFunction): string {
  return t('record:publicPage.personRecord', { count: input.count });
}

/** A topic's record line: the number of recorded votes listed under one topic. */
export function topicRecordLine(input: { count: number; topic: string }, t: TFunction): string {
  return t('record:publicPage.topicRecord', { count: input.count, topic: input.topic });
}

/**
 * The head of `/measures/:slug` (E-RWEB-07): the measure's identifier as written; the description
 * is the measure's line when its title and vote date (YYYY-MM-DD) are known, else the plain word.
 */
export function measurePageMeta(
  input: { identifier: string; path: string; title?: string | null; votedOn?: string | null },
  t: TFunction,
  origin: string,
): PublicPageMeta {
  const title = input.title ?? null;
  const votedOn = input.votedOn ?? null;
  const description =
    title === null || votedOn === null
      ? t('record:publicPage.measureDescription')
      : t('record:publicPage.measureLine', {
          identifier: input.identifier,
          title,
          date: formatDate(votedOn, 'en-US', 'long'),
        });
  return recordHead(
    t('record:publicPage.measureTitle', { identifier: input.identifier }),
    description,
    `${origin}${input.path}`,
  );
}

/**
 * The head of `/committees/:fecId` (E-RWEB-02): the committee's facts line when its receipts of a
 * two-year period are known, else the plain word.
 */
export function committeePageMeta(
  input: { name: string; path: string; receipts?: { cents: number; cycle: number } | null },
  t: TFunction,
  origin: string,
): PublicPageMeta {
  return recordHead(
    t('funding:publicPage.committeeTitle', { name: input.name }),
    input.receipts == null
      ? t('funding:publicPage.committeeDescription')
      : t('funding:publicPage.committeeFacts', {
          name: input.name,
          amount: formatMoney(input.receipts.cents, 'en-US'),
          cycle: input.receipts.cycle,
        }),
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
