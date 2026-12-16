import type { ReactElement } from 'react';
import type { TFunction } from '@citizenrun/shared';
import type { CanvasColors, CardTheme } from '../colors.ts';
import type { CardContext } from '../feed.ts';
import { altText as runAgainstAltText } from '../model/run-against.ts';
import type { RunAgainstData } from '../model/run-against.ts';
import { buildShareModel } from '../model/share.ts';
import { ShareCanvas } from '../templates/share.tsx';

// CARD-preview-element (D-274, D-538): the one function a server calls for the image of a page. It
// reads no session, no viewer, no clock and no environment: everything it draws is in its input.

/** The site host of the environment, and the page's path. */
export type PreviewLink = { host: string; path: string };

export type PreviewInput =
  | {
      type: 'office';
      format: 'share' | 'preview';
      theme: CardTheme;
      data: RunAgainstData;
      photoDataUri: string | null;
      link: PreviewLink;
    }
  | {
      type: 'person';
      format: 'preview';
      name: string;
      status: 'committee' | 'filed' | 'won' | 'holds' | 'none';
      officeTitle: string | null;
      officeCard: RunAgainstData | null;
      photoDataUri: string | null;
      link: PreviewLink;
    }
  | { type: 'user'; format: 'preview'; handle: string; name: string | null; link: PreviewLink }
  | {
      type: 'post';
      format: 'preview';
      handle: string;
      name: string | null;
      imageDataUri: string | null;
      caption: string | null;
      link: PreviewLink;
    }
  | { type: 'default'; format: 'preview'; link: PreviewLink };

/** The shared image: 4:5, at one pixel per unit of the canvas. */
const SHARE_SIZE = { width: 1080, height: 1350 } as const;

/**
 * The element of an image, its pixel size and its alt text. An office's shared image is drawn in
 * the colors of the theme asked for; every other input is not drawn yet and throws.
 */
export function buildPreviewElement(
  input: PreviewInput,
  colors: { light: CanvasColors; dark: CanvasColors },
  t: TFunction,
  ctx: CardContext,
  brand: { displayName: string; slug: string },
): { element: ReactElement; width: number; height: number; alt: string } {
  if (input.type === 'office' && input.format === 'share') {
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
  throw new Error(`preview kind not drawn: ${input.type}/${input.format}`);
}
