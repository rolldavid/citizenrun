import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { provideStatePaths } from '../art/state-path-store.ts';
import { STATE_PATHS } from '../art/state-paths.ts';
import type { CanvasColors } from '../colors.ts';
import type { ThumbModel } from '../model/thumbnail.ts';
import { CandidateThumbnailCanvas } from '../templates/thumbnail-candidate.tsx';
import { ThumbnailCanvas } from '../templates/thumbnail.tsx';

// The tiles of Explore as the server writes them into a page: the same drawings as the app's, in the
// colors the caller names, which may be the custom properties of a stylesheet.

/** The tiles a list of offices and candidates is drawn from. */
export type GridTile = Extract<ThumbModel, { kind: 'office' | 'candidate' }>;

/** One `<svg>` a tile, in their order. The names of their gradients start with `prefix`. */
export function renderTiles(
  tiles: readonly GridTile[],
  colors: CanvasColors,
  options: { width: number; prefix: string },
): string[] {
  provideStatePaths(STATE_PATHS);
  const { width, prefix } = options;
  return tiles.map((model, index) =>
    renderToStaticMarkup(
      model.kind === 'office'
        ? createElement(ThumbnailCanvas, { model, colors, width })
        : createElement(CandidateThumbnailCanvas, { model, colors, width }),
      { identifierPrefix: `${prefix}${String(index)}` },
    ),
  );
}
