// E-WEB-17 GET /u/:handle: the user page for the request's viewer, noindex, with its initial data.
import { ApiError, userPageMeta } from '@citizenrun/shared';
import type { UserProfile } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import type { Viewer } from '../../middleware/session.ts';
import { getUserProfile } from '../../services/users/profile.ts';
import { escapeHtml } from '../escape.ts';
import { buildPublicPageData, renderDataBlock, renderHeadTags } from '../inject.ts';
import type { PublicPageResult } from '../inject.ts';
import { previewImageMeta } from '../og.ts';
import { hasUpperCase, pageContextOf } from './context.ts';
import { heroImg } from './hero-format.ts';

/** The avatar's drawn size on the page (03e section 10.3). */
const AVATAR_SIZE = 320;

/** Whether an error of a `/v1` read is the answer the page turns into its not-found shell. */
export function isRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.code === 'not_found' || error.code === 'invalid_request')
  );
}

async function profileFor(
  deps: Deps,
  viewer: Viewer | null,
  handle: string,
  now: Date,
): Promise<UserProfile | null> {
  try {
    return await getUserProfile(deps, viewer, handle, now);
  } catch (error) {
    if (isRefusal(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * E-WEB-17: an upper-case handle answers 301 to its lower case; the profile is E-USR-01's for this
 * viewer, so a block, a suspended or a deleting user is not found; a user who owns a claimed person
 * answers 302 to that person (a claim can be revoked). The bio is never written (plan choice 38).
 */
export async function userPage(
  deps: Deps,
  env: ApiEnv,
  handleParam: string,
  viewer: Viewer | null,
  now: Date,
): Promise<PublicPageResult> {
  if (hasUpperCase(handleParam)) {
    return { kind: 'redirect', status: 301, location: `/u/${handleParam.toLowerCase()}` };
  }
  const profile = await profileFor(deps, viewer, handleParam, now);
  if (profile === null) {
    return { kind: 'not_found' };
  }
  if (profile.claimedPerson !== null) {
    return { kind: 'redirect', status: 302, location: `/c/${profile.claimedPerson.slug}` };
  }
  const ctx = pageContextOf(env);
  const { t } = ctx;
  const image = await previewImageMeta(deps, { type: 'user', id: profile.id, now });
  const meta = userPageMeta(profile, {
    t,
    origin: ctx.origin,
    appStoreId: ctx.appStoreId,
    image,
  });
  const avatarSrc = profile.avatar === null ? null : `/m/${profile.avatar.key}`;
  const avatar =
    avatarSrc === null
      ? null
      : heroImg(
          avatarSrc,
          AVATAR_SIZE,
          AVATAR_SIZE,
          t('profile:publicPage.avatarAlt', { handle: profile.handle }),
          'os-hero__avatar',
        );
  const head = renderHeadTags(meta, ctx.appName, {
    preloadSrc: avatar === null ? null : avatarSrc,
    heroCss: true,
  });
  const hero =
    '<div id="os-hero" class="os-hero os-hero--user" data-nosnippet>' +
    (avatar ?? '') +
    `<h1 class="os-hero__title">${escapeHtml(profile.name ?? `@${profile.handle}`)}</h1>` +
    `<p class="os-hero__subtitle">${escapeHtml(`@${profile.handle}`)}</p>` +
    '</div>';
  const data = buildPublicPageData({ route: 'user', handle: profile.handle, data: profile });
  return { kind: 'page', head, body: hero + renderDataBlock(data), noindexHeader: true };
}
