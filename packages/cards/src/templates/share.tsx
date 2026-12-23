import type { JSX } from 'react';
import { G, Path, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { MARK_BESIDE_NAME, MARK_SMALL, MarkOn } from '../brand/mark.ts';
import { WORDMARK } from '../brand/wordmark.ts';
import { CANVAS, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, measureText } from '../layout-text.ts';
import type { ShareModel } from '../model/share.ts';
import { CanvasText } from '../regions/canvas-text.tsx';
import { canDraw } from '../text/fold.ts';
import { RunAgainstBody } from './run-against.tsx';

// CARD-share-image (D-274, D-516): what Share sends. The office's run-against canvas, and in the
// place of its source lines the caution line, then the mark and the wordmark in the text color and
// the office's link in the brand's text color, the wordmark and the link on one baseline.
// It draws in whichever colors it is given; nothing here picks a theme.

export type ShareCanvasProps = { model: ShareModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;
const LEFT = CANVAS.margin;
const RIGHT = CANVAS.width - CANVAS.margin;

/** The caution line's baseline, and the baseline the wordmark and the link share. */
const CAUTION_BASELINE = 1228;
const FOOT_BASELINE = 1302;

const CAUTION_STYLE = { face: 'regular', size: CANVAS.type.share.caution } as const;

/**
 * The wordmark's scale from its outline's units, written with five decimals so the app and the
 * server write the same markup, and the top of its capitals over its baseline.
 */
const SCALE_DECIMALS = 100_000;
const WORDMARK_SCALE =
  Math.round((CANVAS.type.share.wordmarkCap / WORDMARK.height) * SCALE_DECIMALS) / SCALE_DECIMALS;
const WORDMARK_TOP = FOOT_BASELINE - CANVAS.type.share.wordmarkCap;

/** The width of the wordmark on a shared image, in units. */
export const SHARE_WORDMARK_WIDTH = round1(WORDMARK.width * WORDMARK_SCALE);

/**
 * The mark beside the wordmark, centred on its capitals. A shared image is read on a phone at a
 * third of its size, so this is the small drawing.
 */
const MARK_SIDE = CANVAS.type.share.wordmarkCap * MARK_BESIDE_NAME.side;
const MARK_TOP = WORDMARK_TOP - (MARK_SIDE - CANVAS.type.share.wordmarkCap) / 2;
const WORDMARK_LEFT = round1(
  LEFT + MARK_SIDE + CANVAS.type.share.wordmarkCap * MARK_BESIDE_NAME.gap,
);

/** The width of the mark and the wordmark together, in units. */
export const SHARE_LOCKUP_WIDTH = round1(WORDMARK_LEFT - LEFT + SHARE_WORDMARK_WIDTH);

const LINK_STYLE = { face: 'medium', size: CANVAS.type.share.link } as const;
/** The room a link has right of the wordmark, which keeps one cap height clear on every side. */
export const SHARE_LINK_ROOM = CANVAS.measure - SHARE_LOCKUP_WIDTH - CANVAS.type.share.wordmarkCap;

/**
 * The link as the image prints it, or null: a link the face cannot draw, or one wide enough to
 * reach the wordmark, is left off like one that is too long. The address travels with the image
 * as text.
 */
export function printedShareLink(link: string | null): string | null {
  if (link === null || !canDraw(link, LINK_STYLE.face)) {
    return null;
  }
  return measureText(link, LINK_STYLE) <= SHARE_LINK_ROOM ? link : null;
}

/** The shared image of one office as a 4:5 canvas `width` wide. */
export function ShareCanvas(props: ShareCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const caution = clipText(model.caution, CAUTION_STYLE, CANVAS.measure);
  const link = printedShareLink(model.link);
  return (
    <Svg
      width={width}
      height={round1((width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <RunAgainstBody model={model.canvas} colors={colors} />
      {caution === '' ? null : (
        <CanvasText
          x={LEFT}
          y={CAUTION_BASELINE}
          face={CAUTION_STYLE.face}
          size={CAUTION_STYLE.size}
          fill={colors.textSecondary}
        >
          {caution}
        </CanvasText>
      )}
      <MarkOn outline={MARK_SMALL} x={LEFT} y={MARK_TOP} size={MARK_SIDE} fill={colors.text} />
      <G
        transform={`translate(${String(WORDMARK_LEFT)} ${String(WORDMARK_TOP)}) scale(${String(WORDMARK_SCALE)})`}
      >
        <Path d={WORDMARK.d} fill={colors.text} />
      </G>
      {link === null ? null : (
        <CanvasText
          x={RIGHT}
          y={FOOT_BASELINE}
          face={LINK_STYLE.face}
          size={LINK_STYLE.size}
          fill={colors.brandText}
          anchor="end"
        >
          {link}
        </CanvasText>
      )}
    </Svg>
  );
}
