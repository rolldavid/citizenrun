import { memo } from 'react';
import type { JSX } from 'react';
import { Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { CANVAS, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import type { CanvasPage } from '../feed.ts';
import {
  isDeadlineModel,
  isHeadlineModel,
  isPosterModel,
  isRunAgainstModel,
} from '../model/page-model.ts';
import { DeadlineCanvas } from './deadline.tsx';
import { HeadlineCanvas } from './headline.tsx';
import { PosterCanvas } from './poster.tsx';
import { RunAgainstCanvas } from './run-against.tsx';

// CARD-feed-canvases (D-539): the one component that draws a page, whatever its template.

export type CardCanvasProps = { page: CanvasPage; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;

/** The paper alone: what a page draws when its model is not its template's. No builder makes such a page. */
function Ground(props: { colors: CanvasColors; width: number }): JSX.Element {
  return (
    <Svg
      width={props.width}
      height={round1((props.width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={props.colors.surface} />
    </Svg>
  );
}

/** One drawing per template. The type has a row for every template a page can name, so a new one does not compile without its canvas. */
const TEMPLATES: Readonly<
  Record<CanvasPage['template'], (props: CardCanvasProps) => JSX.Element | null>
> = {
  run_against: ({ page: { model }, colors, width }) =>
    isRunAgainstModel(model) ? (
      <RunAgainstCanvas model={model} colors={colors} width={width} />
    ) : null,
  poster: ({ page: { model }, colors, width }) =>
    isPosterModel(model) ? <PosterCanvas model={model} colors={colors} width={width} /> : null,
  deadline: ({ page: { model }, colors, width }) =>
    isDeadlineModel(model) ? <DeadlineCanvas model={model} colors={colors} width={width} /> : null,
  headline: ({ page: { model }, colors, width }) =>
    isHeadlineModel(model) ? <HeadlineCanvas model={model} colors={colors} width={width} /> : null,
};

/**
 * One page as a 4:5 canvas `width` wide. It takes no locale and no handler: a canvas is a still, so
 * the same page, colors and width are not drawn again when the card around it is.
 */
export const CardCanvas = memo(function CardCanvas(props: CardCanvasProps): JSX.Element {
  return (
    TEMPLATES[props.page.template](props) ?? <Ground colors={props.colors} width={props.width} />
  );
});
