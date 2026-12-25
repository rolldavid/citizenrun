import { sentOrNull } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { CANVAS } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { displayLink } from '../text/display-link.ts';
import type { BrandNames } from '../text/display-link.ts';
import { buildRunAgainstModel } from './run-against.ts';
import type { RunAgainstData, RunAgainstModel } from './run-against.ts';

// CARD-share-image (D-274, D-516): the model of the image a person shares. It is the office's
// run-against canvas with its source lines replaced by the caution line, the wordmark and, when it
// is short enough to stand beside the wordmark, the office's link.

/** The most code points of a link a shared image prints (D-516): 22. */
export const SHARE_LINK_MAX_CHARS = CANVAS.budget.link;

export type ShareModel = {
  canvas: RunAgainstModel;
  /** The caution line; '' for an office whose government has ended, where nobody files (D-1111). */
  caution: string;
  /** The link as printed; null for one too long to print: the address travels with the image as text. */
  link: string | null;
};

/**
 * The model of the shared image. Pure: the day count comes from `ctx.now`, the photo and the link
 * from `options`. The path is the caller's and is never shortened.
 */
export function buildShareModel(
  data: RunAgainstData,
  t: TFunction,
  ctx: CardContext,
  options: {
    photoDataUri: string | null;
    link: { host: string; path: string };
    brand: BrandNames;
  },
): ShareModel {
  const canvas = buildRunAgainstModel(data, t, ctx, {
    stickerAllowed: true,
    photoHrefFor: () => options.photoDataUri,
  });
  const link = displayLink(options.link.host, options.link.path, options.brand);
  return {
    canvas: { ...canvas, sources: [] },
    caution: sentOrNull(data.office.endedOn) === null ? t('cards:caution.shared') : '',
    link: Array.from(link).length <= SHARE_LINK_MAX_CHARS ? link : null,
  };
}
