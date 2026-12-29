// What the server writes of `/explore` before the app starts (E-WEB-05): the first page of the list a
// visitor opens it with, and the image of its link preview. Offices and candidates alone: a page kept
// for everyone holds nothing a person of the app wrote. It names no reader, so one answer is
// everybody's, kept a few minutes per app.
import type { ExploreItem, ExploreItemPage, PageImage } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { EXPLORE_LIMIT_DEFAULT, exploreGrid } from '../../services/explore/explore-grid.ts';
import { previewImageMeta } from '../og.ts';
import { pageContextOf } from './context.ts';

/** The age no first page reaches in an answer: what is taken down is gone from it by then. */
export const EXPLORE_FIRST_KEEP_MS = 300_000;
/** The age from which the next one is read while the last is still handed out. */
export const EXPLORE_FIRST_RENEW_MS = 240_000;
/** How long after a failed read the list is read again. */
export const EXPLORE_FIRST_RETRY_MS = 60_000;

/** An office or a candidate of the first page. */
export type ExploreFirstItem = Exclude<ExploreItem, { kind: 'post' }>;

/** The first page as `GET /v1/explore` answers a visitor, without its posts. */
export type ExploreFirstPage = Omit<ExploreItemPage, 'items'> & { items: ExploreFirstItem[] };

/** `page` is null while the list could not be read: the app asks for it itself. */
export type ExploreFirst = { page: ExploreFirstPage | null; image: PageImage; readAt: Date };

/** The kept first page of one app. */
export type ExploreFirstSource = {
  get(now: Date): Promise<ExploreFirst>;
  /** The image of the preview alone, for a reader who gets no list. */
  image(now: Date): Promise<PageImage>;
  /** Reads it over `own`'s connection and keeps it, as `get` does. */
  fill(own: Deps, now: Date): Promise<void>;
};

// One source per deps object, so each app, and each test app, has its own.
const sources = new WeakMap<Deps, ExploreFirstSource>();

async function imageOf(deps: Deps, env: ApiEnv, now: Date): Promise<PageImage> {
  const preview = await previewImageMeta(deps, { type: 'default', id: null, now });
  if (preview === null) {
    throw new Error('The default preview is always served.');
  }
  return { hash: preview.hash, alt: pageContextOf(env).t('cards:preview.defaultTitle') };
}

/** The answer to the request the app makes for a visitor who chose nothing. */
async function pageOf(deps: Deps, now: Date): Promise<ExploreFirstPage> {
  const page = await exploreGrid(deps, {
    viewerId: null,
    home: null,
    issue: null,
    allIssues: true,
    scope: null,
    state: null,
    cursor: null,
    limit: EXPLORE_LIMIT_DEFAULT,
    now,
  });
  return { ...page, items: page.items.filter((item) => item.kind !== 'post') };
}

/**
 * The first page of an app. Requests that miss together share one read. In the last minute of a page
 * the next one is read while the page still goes out, so on a busy site nobody waits for it. A page
 * that has reached its age goes out to no one: the request waits for the read, and where that fails
 * the answer holds no list.
 */
export function exploreFirstSource(deps: Deps, env: ApiEnv): ExploreFirstSource {
  const existing = sources.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  let kept: ExploreFirst | null = null;
  let image: { is: PageImage; readAt: number } | null = null;
  let nextRead = 0;
  let reading: Promise<ExploreFirst> | null = null;
  const isYoung = (readAt: number, now: Date): boolean =>
    now.getTime() < readAt + EXPLORE_FIRST_KEEP_MS;
  const imageAt = async (from: Deps, now: Date): Promise<PageImage> => {
    if (image === null || !isYoung(image.readAt, now)) {
      image = { is: await imageOf(from, env, now), readAt: now.getTime() };
    }
    return image.is;
  };
  const read = async (from: Deps, now: Date): Promise<ExploreFirst> => {
    const is = await imageAt(from, now);
    try {
      kept = { page: await pageOf(from, now), image: is, readAt: now };
      nextRead = now.getTime() + EXPLORE_FIRST_RENEW_MS;
    } catch (error) {
      if (kept === null || !isYoung(kept.readAt.getTime(), now)) {
        kept = { page: null, image: is, readAt: now };
      }
      nextRead = now.getTime() + EXPLORE_FIRST_RETRY_MS;
      deps.logger.warn('web.explore_first_failed', {
        errorClass: errorClassOf(error),
        served: kept.page?.items.length ?? 0,
      });
    }
    return kept;
  };
  const start = (from: Deps, now: Date): Promise<ExploreFirst> => {
    const started = read(from, now).finally(() => {
      if (reading === started) {
        reading = null;
      }
    });
    reading = started;
    return started;
  };
  const source: ExploreFirstSource = {
    get(now) {
      const last = kept !== null && isYoung(kept.readAt.getTime(), now) ? kept : null;
      if (last !== null && now.getTime() < nextRead) {
        return Promise.resolve(last);
      }
      const next = reading ?? start(deps, now);
      // Without a list there is nothing to hand out meanwhile.
      if (last === null || last.page === null) {
        return next;
      }
      next.catch(() => {
        // The last page is out already; the next request reads again.
      });
      return Promise.resolve(last);
    },
    image: (now) => imageAt(deps, now),
    async fill(own, now) {
      await start(own, now);
    },
  };
  sources.set(deps, source);
  return source;
}
