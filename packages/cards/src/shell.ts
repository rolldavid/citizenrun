// The `@citizenrun/cards/shell` entry: the drawings the app's shell draws on every route, the
// mark, the wordmark and the empty chair. Metro does not tree-shake the root entry, so the shell
// imports them from here and the card canvases load only with the pages that draw them. The root
// entry exports them too.
export { EmptyChairSvg } from './art/empty-chair.tsx';
export type { EmptyChairSvgProps } from './art/empty-chair.tsx';
export {
  MARK,
  MARK_BESIDE_NAME,
  MARK_SMALL,
  MARK_SMALL_UNDER,
  MARK_TILE,
  MarkOn,
  MarkSvg,
  markFor,
  markSizeOnTile,
} from './brand/mark.ts';
export type { MarkGradient, MarkOnProps, MarkOutline, MarkSvgProps } from './brand/mark.ts';
export { WORDMARK, WordmarkSvg } from './brand/wordmark.ts';
export type { WordmarkSvgProps } from './brand/wordmark.ts';
