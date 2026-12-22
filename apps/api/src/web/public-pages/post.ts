// E-WEB-18 GET /p/:id: the post page for the request's viewer, noindex, with its initial data.
import { cutAtWord, postPageMeta } from '@citizenrun/shared';
import type { PostView, TFunction } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import type { Viewer } from '../../middleware/session.ts';
import { getPost } from '../../services/posts/get-post.ts';
import { escapeHtml } from '../escape.ts';
import { buildPublicPageData, renderDataBlock, renderHeadTags } from '../inject.ts';
import type { PublicPageResult } from '../inject.ts';
import { previewImageMeta } from '../og.ts';
import { pageContextOf } from './context.ts';
import { heroImg } from './hero-format.ts';
import { isRefusal } from './user.ts';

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
          alt: t('post:publicPage.mediaAlt', { handle }),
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
 * E-WEB-18: the post is E-POST-02's for this viewer; a repost answers 301 to its original and an
 * office share 302 to the office. A post that is not live reaches only its author, with no image,
 * the generic description and the author line alone (INV-54).
 */
export async function postPage(
  deps: Deps,
  env: ApiEnv,
  idParam: string,
  viewer: Viewer | null,
  now: Date,
): Promise<PublicPageResult> {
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
  if (post.kind === 'office_share' && post.sharedOffice !== null) {
    return { kind: 'redirect', status: 302, location: `/office/${post.sharedOffice.slug}` };
  }
  const ctx = pageContextOf(env);
  const { t } = ctx;
  const live = post.status === 'live';
  const image = live ? await previewImageMeta(deps, { type: 'post', id: post.id, now }) : null;
  const meta = postPageMeta(post, {
    t,
    origin: ctx.origin,
    appStoreId: ctx.appStoreId,
    image,
  });
  const media = live ? heroMedia(post, t) : null;
  const head = renderHeadTags(meta, ctx.appName, {
    preloadSrc: media?.src ?? null,
    heroCss: true,
  });
  const handle = post.author.handle;
  const author = `${post.author.name ?? `@${handle}`} · @${handle}`;
  const caption = post.caption?.trim() ?? '';
  const captionLine =
    live && caption !== ''
      ? `<p class="os-hero__caption">${escapeHtml(cutAtWord(caption, HERO_CAPTION_MAX))}</p>`
      : '';
  const hero =
    '<div id="os-hero" class="os-hero os-hero--post" data-nosnippet>' +
    (media?.html ?? '') +
    `<p class="os-hero__author">${escapeHtml(author)}</p>` +
    captionLine +
    '</div>';
  const data = buildPublicPageData({ route: 'post', id: post.id, data: post });
  return { kind: 'page', head, body: hero + renderDataBlock(data), noindexHeader: true };
}
