// E-WEB-18 GET /p/:id: the post page for the request's viewer, noindex, with its initial data.
import { feedOpen } from '@citizenrun/db';
import { sharedSentence } from '@citizenrun/cards/shared';
import { cutAtWord, postPageMeta } from '@citizenrun/shared';
import type { PostView, TFunction } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import type { Viewer } from '../../middleware/session.ts';
import { getPost } from '../../services/posts/get-post.ts';
import { escapeHtml } from '../escape.ts';
import { buildPublicPageData, publicPageResult } from '../inject.ts';
import type { PublicPageResult } from '../inject.ts';
import { previewImageMeta } from '../og.ts';
import { pageContextOf } from './context.ts';
import { heroImg } from './hero-format.ts';
import { isRefusal } from './user.ts';

/** The language the public pages are written in. */
const PAGE_LOCALE = 'en';

/** A caption in the hero is cut at a word to this many characters (03e section 10.3). */
const HERO_CAPTION_MAX = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function postFor(deps: Deps, viewer: Viewer | null, id: string): Promise<PostView | null> {
  try {
    return await getPost(deps, viewer, id);
  } catch (error) {
    if (isRefusal(error)) {
      return null;
    }
    throw error;
  }
}

// The first photo, or the first video's poster, when its key and both sizes are known.
function heroMedia(post: PostView, t: TFunction): { html: string; src: string } | null {
  const first = post.media[0];
  if (first === undefined) {
    return null;
  }
  const handle = post.author.handle;
  const drawn =
    first.kind === 'image'
      ? {
          key: first.display.key,
          width: first.display.width,
          height: first.display.height,
          alt: first.description ?? t('post:publicPage.mediaAlt', { handle }),
        }
      : first.display.poster === null
        ? null
        : {
            key: first.display.poster.key,
            width: first.display.poster.width,
            height: first.display.poster.height,
            alt: t('post:publicPage.videoAlt', { handle }),
          };
  if (drawn === null || drawn.key === '' || drawn.width === null || drawn.height === null) {
    return null;
  }
  const src = `/m/${drawn.key}`;
  const html = heroImg(src, drawn.width, drawn.height, drawn.alt, 'os-hero__media');
  return html === null ? null : { html, src };
}

/**
 * E-WEB-18: the post is E-POST-02's for this viewer; a repost answers 301 to its original. A share
 * says what it shares and leads to it (D-1160). A post that is not live reaches only its author, with
 * no image, the generic description and the author line alone (INV-54). Without the feed every address
 * is gone, for the author too.
 */
export async function postPage(
  deps: Deps,
  env: ApiEnv,
  idParam: string,
  viewer: Viewer | null,
  now: Date,
): Promise<PublicPageResult> {
  // One answer for every address, before the id is looked at: it says nothing of whether a post was there.
  if (!feedOpen()) {
    return { kind: 'gone' };
  }
  if (!UUID.test(idParam)) {
    return { kind: 'not_found' };
  }
  const post = await postFor(deps, viewer, idParam);
  if (post === null) {
    return { kind: 'not_found' };
  }
  if (post.kind === 'repost' && post.repostOf !== null) {
    return { kind: 'redirect', status: 301, location: `/p/${post.repostOf.id}` };
  }
  const ctx = pageContextOf(env);
  const { t } = ctx;
  const live = post.status === 'live';
  const image = live ? await previewImageMeta(deps, { type: 'post', id: post.id, now }) : null;
  // What a share says (D-1160), written from the record as it is now; null for any other post, and
  // while the thing is looked into or gone.
  const { shared = null } = post;
  const sentence = live && shared !== null ? sharedSentence(shared, t, PAGE_LOCALE) : null;
  // The preview's text is the statement; the author's words stand in the page itself.
  const described = sentence === null ? post : { ...post, caption: sentence };
  const meta = postPageMeta(described, {
    t,
    origin: ctx.origin,
    appStoreId: ctx.appStoreId,
    image,
  });
  const media = live ? heroMedia(post, t) : null;
  const handle = post.author.handle;
  const author = `${post.author.name ?? `@${handle}`} · @${handle}`;
  const caption = post.caption?.trim() ?? '';
  const captionLine =
    live && caption !== ''
      ? `<p class="os-hero__caption">${escapeHtml(cutAtWord(caption, HERO_CAPTION_MAX))}</p>`
      : '';
  const href = post.shared?.href ?? null;
  const sharedLine =
    sentence !== null && href !== null
      ? `<p class="os-hero__caption"><a href="${escapeHtml(href)}">${escapeHtml(sentence)}</a></p>`
      : '';
  const hero =
    '<div id="os-hero" class="os-hero os-hero--post" data-nosnippet>' +
    (media?.html ?? '') +
    `<p class="os-hero__author">${escapeHtml(author)}</p>` +
    captionLine +
    sharedLine +
    '</div>';
  return publicPageResult({
    meta,
    appName: ctx.appName,
    hero,
    preloadSrc: media?.src ?? null,
    data: buildPublicPageData({ route: 'post', id: post.id, data: post }),
    noindexHeader: true,
  });
}
