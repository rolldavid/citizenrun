// What the server writes of `/explore` before the app starts (E-WEB-05): the first page of the list a
// visitor opens it with, and the image of its link preview. Offices and candidates alone: a page kept
// for everyone holds nothing a person of the app wrote. It names no reader, so one answer is
// everybody's, kept a few minutes per app.
import type { ExploreItem, PageImage } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { EXPLORE_LIMIT_DEFAULT, exploreGrid } from '../../services/explore/explore-grid.ts';
import { previewImageMeta } from '../og.ts';
import { pageContextOf } from './context.ts';

/** How long a first page is handed out before it is read again. */
export const EXPLORE_FIRST_KEEP_MS = 300_000;
/** How long after that it is still handed out while the next one is read. */
export const EXPLORE_FIRST_STALE_MS = 3_600_000;
/** How long after a failed read the list is read again. */
export const EXPLORE_FIRST_RETRY_MS = 60_000;

/** An office or a candidate of the first page. */
export type ExploreFirstItem = Exclude<ExploreItem, { kind: 'post' }>;

/** The first page as `GET /v1/explore` answers a visitor, without its posts. */
export type ExploreFirstPage = { items: ExploreFirstItem[]; nextCursor: string | null };

/** `page` is null while the list could not be read: the app asks for it itself. */
export type ExploreFirst = { page: ExploreFirstPage | null; image: PageImage; readAt: Date };

/** The kept first page of one app. */
export type ExploreFirstSource = {
  get(now: Date): Promise<ExploreFirst>;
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

async function pageOf(deps: Deps, now: Date): Promise<ExploreFirstPage> {
  const { items, nextCursor } = await exploreGrid(deps, {
    viewerId: null,
    home: null,
    issue: null,
    scope: null,
    state: null,
    cursor: null,
    limit: EXPLORE_LIMIT_DEFAULT,
    now,
  });
  return { items: items.filter((item) => item.kind !== 'post'), nextCursor };
}

/**
 * The first page of an app. Requests that miss together share one read. An old one is handed out for
 * an hour while the next is read, so nobody waits for it; when that read fails, the last page stays.
 */
export function exploreFirstSource(deps: Deps, env: ApiEnv): ExploreFirstSource {
  const existing = sources.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  let kept: ExploreFirst | null = null;
  let freshUntil = 0;
  let reading: Promise<ExploreFirst> | null = null;
  const read = async (from: Deps, now: Date): Promise<ExploreFirst> => {
    const image = await imageOf(from, env, now);
    try {
      kept = { page: await pageOf(from, now), image, readAt: now };
      freshUntil = now.getTime() + EXPLORE_FIRST_KEEP_MS;
    } catch (error) {
      deps.logger.warn('web.explore_first_failed', {
        errorClass: errorClassOf(error),
        served: kept?.page?.items.length ?? 0,
      });
      kept ??= { page: null, image, readAt: now };
      freshUntil = now.getTime() + EXPLORE_FIRST_RETRY_MS;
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
      if (kept !== null && now.getTime() < freshUntil) {
        return Promise.resolve(kept);
      }
      const next = reading ?? start(deps, now);
      const last = kept;
      if (last === null || now.getTime() >= last.readAt.getTime() + EXPLORE_FIRST_STALE_MS) {
        return next;
      }
      next.catch(() => {
        // The last page is out already; the next request reads again.
      });
      return Promise.resolve(last);
    },
    async fill(own, now) {
      await start(own, now);
    },
  };
  sources.set(deps, source);
  return source;
}
