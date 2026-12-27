import { memo } from 'react';
import type { JSX } from 'react';
import { assertNever } from '@citizenrun/shared';
import type { CanvasColors } from '../colors.ts';
import type { SharedCardModel } from '../model/shared-card.ts';
import { useCanvasId } from '../primitives/gradients.tsx';
import { SharedRoot } from './shared-parts.tsx';
import { SharedPersonBody, SharedQuietBody } from './shared-person.tsx';
import { SharedPosterBody } from './shared-poster.tsx';
import { SharedStatementBody } from './shared-statement.tsx';

// CARD-shared: the one component that draws a shared thing's card, whatever its family.

export type SharedCardCanvasProps = { model: SharedCardModel; colors: CanvasColors; width: number };

function Body(props: { model: SharedCardModel; colors: CanvasColors; id: string }): JSX.Element {
  const { model, colors, id } = props;
  switch (model.kind) {
    case 'poster':
      return <SharedPosterBody model={model} colors={colors} id={id} />;
    case 'statement':
      return <SharedStatementBody model={model} colors={colors} id={id} />;
    case 'person':
      return <SharedPersonBody model={model} colors={colors} id={id} />;
    case 'quiet':
      return <SharedQuietBody model={model} colors={colors} id={id} />;
    default:
      return assertNever(model);
  }
}

/**
 * A shared thing's card as a 4:5 canvas `width` wide. It is hidden from screen readers: what holds
 * it carries `sharedCardAlt`.
 */
export const SharedCardCanvas = memo(function SharedCardCanvas(
  props: SharedCardCanvasProps,
): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  return (
    <SharedRoot width={width}>
      <Body model={model} colors={colors} id={id} />
    </SharedRoot>
  );
});
