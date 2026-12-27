// The `@citizenrun/cards/shared` entry: the card of a thing somebody shared, its tile in a grid, its
// row in a message, and its words. It stands apart from the root entry because Metro does not
// tree-shake: a page that shows no share loads none of it.
export { SHARED_LEAST_WORDS } from './canvas.ts';
export {
  APP_PICTURES,
  buildSharedCard,
  buildSharedRow,
  sharedCardAlt,
  sharedSentence,
} from './model/shared-card.ts';
export type { SharedCardModel, SharedCardOptions, SharedRowModel } from './model/shared-card.ts';
export { shareTitle } from './model/shared-words.ts';
export { SharedCardCanvas } from './templates/shared-card.tsx';
export type { SharedCardCanvasProps } from './templates/shared-card.tsx';
export { SharedThumbnailCanvas } from './templates/shared-thumbnail.tsx';
