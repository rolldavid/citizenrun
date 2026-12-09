// L-public-page-meta: the head of the record pages (E-RWEB-01 to E-RWEB-07). Pure functions of the
// subject's name, the page's summary values, its path, `t` and the origin; `appName` is the
// translator's default variable (the brand module's display name). Indexed (D-949), no image, no
// Smart App Banner. A description is the page's summary line when its values are known, and the
// plain word otherwise.
import { formatDate } from '../i18n/format/date.ts';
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

/**
 * The head of `/c/:slug/funding`, `/c/:slug/record` and `/c/:slug/record/:issueId` (E-RWEB-01,
 * E-RWEB-05, E-RWEB-06): `line` is the page's summary line (`personRecordLine`, `topicRecordLine`)
 * when its values are known, else the description is the plain word.
 */
export function recordPageMeta(
  input: { name: string; path: string; line?: string | null },
  t: TFunction,
  origin: string,
): PublicPageMeta {
  return recordHead(
    t('record:publicPage.title', { name: input.name }),
    input.line ?? t('record:publicPage.description'),
    `${origin}${input.path}`,
  );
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
