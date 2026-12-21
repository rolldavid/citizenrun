import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import { CANVAS, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { layoutBigNumber } from './big-number.tsx';
import { CanvasText } from './canvas-text.tsx';
import { capitals } from './kicker.tsx';
import {
  holderLineClear,
  layoutOfficeTop,
  STICKER,
  STICKER_MAX_WIDTH,
  stickerWidth,
  TITLE_LINES_NO_HOLDER,
} from './office-top.tsx';
import type { StickerPlacement } from './office-top.tsx';

// CARD-region-sticker: the coral pill for a rare status that comes from data. It stands in the
// holder slot of a run-against canvas and nowhere else, level, with no outline. Every rule that
// says whether a canvas has one is here, so a canvas and the feed's spacing never disagree.

/**
 * Where the sticker of a run-against canvas goes, or null when it is not drawn: the card has no
 * status or no holder block; a fact carries the deadline flag, since a canvas has one coral block
 * and the deadline wins it; the canvas shows a photo; the title took four lines; the label in
 * capitals is over its budget or wider than the holder column; or the pill would not clear the
 * figure tile.
 */
export function stickerPlacement(model: RunAgainstModel): StickerPlacement | null {
  const { top } = model;
  if (top.sticker === null || top.holder === null) {
    return null;
  }
  if (model.facts.some((fact) => fact.kind === 'figure' && fact.flag)) {
    return null;
  }
  if (top.photoHref !== null) {
    return null;
  }
  const { capTop } = layoutBigNumber(model.big);
  const layout = layoutOfficeTop(top, capTop);
  if (layout.title.lines.length >= TITLE_LINES_NO_HOLDER) {
    return null;
  }
  const text = capitals(top.sticker);
  if (Array.from(text).length > CANVAS.budget.sticker || stickerWidth(text) > STICKER_MAX_WIDTH) {
    return null;
  }
  if (!holderLineClear(layout.holderTop + STICKER.clearLine, capTop)) {
    return null;
  }
  return { x: CANVAS.margin, y: layout.holderTop + STICKER.top, text };
}

export type StickerProps = { text: string; x: number; y: number; colors: CanvasColors };

/** The pill at (x, y) round its label, which is already in capitals. Never tilted: no group, no transform. */
export function Sticker(props: StickerProps): JSX.Element {
  const { text, x, y, colors } = props;
  return (
    <>
      <Rect
        x={round1(x)}
        y={round1(y)}
        width={round1(stickerWidth(text))}
        height={STICKER.height}
        fill={colors.highlight}
        rx={CANVAS.radius.pill}
      />
      <CanvasText
        x={x + STICKER.padding}
        y={y + STICKER.baseline}
        face="label"
        size={CANVAS.type.small}
        tracking={CANVAS.track.caps}
        fill={colors.onHighlight}
      >
        {text}
      </CanvasText>
    </>
  );
}
