import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import { CANVAS } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, fitNumber, fitOneLine, measureText } from '../layout-text.ts';
import { bigNumberPrefix, HERO_INNER_WIDTH, HERO_PADDING } from '../model/figures.ts';
import type { BigNumberModel } from '../model/region-models.ts';
import { gradientLine, LinearGradientDef, paintOf, twoStops } from '../primitives/gradients.tsx';
import { CanvasText } from './canvas-text.tsx';

// CARD-region-big-number: the one heavy thing on a card, in a wash tile across the measure with its
// caption under it. The figure is fitted to the tile's inner width, not stepped, and every fit is
// measured at zero tracking, so it is the same on every target.

/** The top of the figure tile. */
export const FIGURE_TILE_TOP = 620;
const TILE = { y: FIGURE_TILE_TOP, height: 292 } as const;
const BASELINE = 798;
const CAPTION_BASELINE = 872;
/** The share of its size a figure moves left, so its left side bearing meets the tile's padding. */
const BEARING = 0.02;
const INNER_X = CANVAS.margin + HERO_PADDING;

export type BigNumberLayout = {
  /** The figure tile's box. */
  tile: { x: number; y: number; width: number; height: number };
  /** The top of the tile: what the holder block above gives way to. */
  capTop: number;
  baseline: number;
  /** The fitted figure; null when the tile holds a phrase. */
  figure: { text: string; x: number; size: number; width: number } | null;
  /** The estimate word before the figure. */
  about: { text: string; x: number; size: number; width: number } | null;
  /** The width the estimate word and its gap take; 0 without a word. */
  prefix: number;
  /** A phrase in the figure's place. */
  phrase: { text: string; x: number; size: number; width: number } | null;
  caption: { text: string; x: number; baseline: number; width: number; cut: boolean };
};

/**
 * Where the tiles of an office canvas start: no line of the top zone reaches past it. No bound
 * without a tile.
 */
export function lowerTop(model: { big: BigNumberModel | null; facts: readonly unknown[] }): number {
  return model.big === null && model.facts.length === 0 ? Number.POSITIVE_INFINITY : TILE.y;
}

function layoutCaption(caption: string): BigNumberLayout['caption'] {
  const style = { face: 'medium', size: CANVAS.type.caption } as const;
  const text = clipText(caption, style, HERO_INNER_WIDTH);
  return {
    text,
    x: INNER_X,
    baseline: CAPTION_BASELINE,
    width: measureText(text, style),
    cut: measureText(caption, style) > HERO_INNER_WIDTH,
  };
}

/** The sizes and positions of the figure tile's lines, with the measured width of each. */
export function layoutBigNumber(model: BigNumberModel): BigNumberLayout {
  const base = {
    tile: { x: CANVAS.margin, y: TILE.y, width: CANVAS.measure, height: TILE.height },
    capTop: TILE.y,
    baseline: BASELINE,
    caption: layoutCaption(model.caption),
  };
  if (model.kind === 'unknown') {
    const size = fitOneLine(model.phrase, 'medium', CANVAS.type.heroUnknown, HERO_INNER_WIDTH);
    return {
      ...base,
      figure: null,
      about: null,
      prefix: 0,
      phrase: {
        text: model.phrase,
        x: INNER_X,
        size,
        width: measureText(model.phrase, { face: 'medium', size }),
      },
    };
  }
  const prefix = bigNumberPrefix(model.aboutWord);
  const size = fitNumber(model.value, HERO_INNER_WIDTH - prefix, CANVAS.type.hero);
  return {
    ...base,
    figure: {
      text: model.value,
      x: model.aboutWord === null ? INNER_X - BEARING * size : INNER_X + prefix,
      size,
      width: measureText(model.value, { face: 'bold', size }),
    },
    about:
      model.aboutWord === null
        ? null
        : {
            text: model.aboutWord,
            x: INNER_X,
            size: CANVAS.type.heroAbout,
            width: measureText(model.aboutWord, { face: 'medium', size: CANVAS.type.heroAbout }),
          },
    prefix,
    phrase: null,
  };
}

export type BigNumberRegionProps = {
  model: BigNumberModel;
  colors: CanvasColors;
  /** The id of the wash's gradient: one no other gradient of the canvas has. */
  gradientId: string;
};

/** The figure tile on paper: the wash, then the figure or the phrase, then the caption. */
export function BigNumberRegion(props: BigNumberRegionProps): JSX.Element {
  const { model, colors, gradientId } = props;
  const layout = layoutBigNumber(model);
  const { tile, about, figure, phrase, caption } = layout;
  const ink = colors.text;
  return (
    <>
      <LinearGradientDef
        id={gradientId}
        line={gradientLine(CANVAS.gradient.wash, tile)}
        stops={twoStops(colors.tintBlue, colors.tintViolet)}
      />
      <Rect
        x={tile.x}
        y={tile.y}
        width={tile.width}
        height={tile.height}
        fill={paintOf(gradientId)}
        rx={CANVAS.radius.panel}
      />
      {about === null ? null : (
        <CanvasText x={about.x} y={layout.baseline} face="medium" size={about.size} fill={ink}>
          {about.text}
        </CanvasText>
      )}
      {figure === null ? null : (
        <CanvasText
          x={figure.x}
          y={layout.baseline}
          face="bold"
          size={figure.size}
          tracking={CANVAS.track.number}
          fill={ink}
        >
          {figure.text}
        </CanvasText>
      )}
      {phrase === null ? null : (
        <CanvasText x={phrase.x} y={layout.baseline} face="medium" size={phrase.size} fill={ink}>
          {phrase.text}
        </CanvasText>
      )}
      {caption.text === '' ? null : (
        <CanvasText
          x={caption.x}
          y={caption.baseline}
          face="medium"
          size={CANVAS.type.caption}
          fill={ink}
        >
          {caption.text}
        </CanvasText>
      )}
    </>
  );
}
