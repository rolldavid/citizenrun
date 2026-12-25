import type { JSX } from 'react';
import { Image, Rect } from '@citizenrun/cards/primitives';
import { CANVAS, CAP_HEIGHT } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText } from '../layout-text.ts';
import { TILE_MARGIN, TILE_MEASURE, TILE_WORDS } from '../model/thumbnail.ts';
import type { CandidateThumbModel } from '../model/thumbnail-candidate.ts';
import { CanvasText } from '../regions/canvas-text.tsx';
import { capitals } from '../regions/kicker.tsx';
import { CornerPill, Frame, layoutTileTitle, TILE_FOOT, TileTitle } from './thumbnail.tsx';

// CARD-thumbnail, the candidate kind: the person's photo across the top, or their initials where
// they have none, with where the candidacy stands over it; then the name, the office with its place,
// and the word that says what the tile is of. Every candidate's tile is drawn alike.

export type CandidateThumbnailCanvasProps = {
  model: CandidateThumbModel;
  colors: CanvasColors;
  width: number;
};

const PHOTO_HEIGHT = 842;

/**
 * A candidate's thumbnail as a 4:5 canvas `width` wide. It is hidden from screen readers: the cell
 * around it carries the alt text of the card it stands for.
 */
export function CandidateThumbnailCanvas(props: CandidateThumbnailCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const { words, initials } = CANVAS.type.gridTile;
  const name = layoutTileTitle(model.name, PHOTO_HEIGHT, CANVAS.type.gridTile.name);
  return (
    <Frame width={width}>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <Rect x={0} y={0} width={CANVAS.width} height={PHOTO_HEIGHT} fill={colors.well} />
      {model.photoHref !== null ? (
        <Image
          x={0}
          y={0}
          width={CANVAS.width}
          height={PHOTO_HEIGHT}
          href={model.photoHref}
          preserveAspectRatio="xMidYMid slice"
        />
      ) : model.initials === '' ? null : (
        <CanvasText
          x={CANVAS.width / 2}
          y={PHOTO_HEIGHT / 2 + (CAP_HEIGHT * initials) / 2}
          face="title"
          size={initials}
          fill={colors.textSecondary}
          anchor="middle"
        >
          {model.initials}
        </CanvasText>
      )}
      {model.tag === null ? null : (
        <CornerPill
          text={capitals(model.tag)}
          face="label"
          // On the ground of the initials the tint would not show.
          fill={model.photoHref === null ? colors.surface : colors.tintBlue}
          ink={colors.onTintBlue}
        />
      )}
      <TileTitle title={name} fill={colors.text} />
      <CanvasText
        x={TILE_MARGIN}
        y={name.under}
        face={TILE_WORDS.face}
        size={TILE_WORDS.size}
        fill={colors.textSecondary}
      >
        {clipText(model.line, TILE_WORDS, TILE_MEASURE)}
      </CanvasText>
      <CanvasText
        x={TILE_MARGIN}
        y={TILE_FOOT}
        face="label"
        size={words}
        tracking={CANVAS.track.caps}
        fill={colors.textSecondary}
      >
        {capitals(model.word)}
      </CanvasText>
    </Frame>
  );
}
