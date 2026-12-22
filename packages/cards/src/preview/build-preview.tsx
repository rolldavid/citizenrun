import type { ReactElement } from 'react';
import type { TFunction } from '@citizenrun/shared';
import { CANVAS } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import type { CardContext } from '../feed.ts';
import { altText as runAgainstAltText } from '../model/run-against.ts';
import { buildShareModel } from '../model/share.ts';
import { PreviewFrameCanvas } from '../templates/preview-frame.tsx';
import { ShareCanvas } from '../templates/share.tsx';
import { buildPreviewFrameModel } from './preview-model.ts';
import type { PreviewFrameInput, PreviewInput } from './types.ts';

// CARD-preview-element (D-274, D-538): the one function a server calls for the image of a page. It
// reads no session, no viewer, no clock and no environment: everything it draws is in its input.

export type { PreviewInput, PreviewLink } from './types.ts';

/** The shared image: 4:5, at one pixel per unit of the canvas. */
const SHARE_SIZE = { width: 1080, height: 1350 } as const;
/** The link preview, at one pixel per unit of its frame. */
const PREVIEW_SIZE = { width: CANVAS.preview.width, height: CANVAS.preview.height } as const;

/** True for the one input that is not a link preview: an office's shared image. */
function isShare(
  input: PreviewInput,
): input is Extract<PreviewInput, { type: 'office' }> & { format: 'share' } {
  return input.type === 'office' && input.format === 'share';
}

/**
 * The element of an image, its pixel size and its alt text. An office's shared image is drawn in
 * the colors of the theme asked for; every other input is a link preview, which is always drawn in
 * the light theme's colors, whatever theme its input names.
 */
export function buildPreviewElement(
  input: PreviewInput,
  colors: { light: CanvasColors; dark: CanvasColors },
  t: TFunction,
  ctx: CardContext,
  brand: { displayName: string; slug: string },
): { element: ReactElement; width: number; height: number; alt: string } {
  if (isShare(input)) {
    const model = buildShareModel(input.data, t, ctx, {
      photoDataUri: input.photoDataUri,
      link: input.link,
      brand,
    });
    return {
      element: <ShareCanvas model={model} colors={colors[input.theme]} width={SHARE_SIZE.width} />,
      width: SHARE_SIZE.width,
      height: SHARE_SIZE.height,
      alt: runAgainstAltText(input.data, t, ctx),
    };
  }
  const frame: PreviewFrameInput =
    input.type === 'office' ? { ...input, format: 'preview' } : input;
  const model = buildPreviewFrameModel(frame, t, ctx, brand);
  return {
    element: <PreviewFrameCanvas model={model} colors={colors.light} width={PREVIEW_SIZE.width} />,
    width: PREVIEW_SIZE.width,
    height: PREVIEW_SIZE.height,
    alt: model.alt,
  };
}
