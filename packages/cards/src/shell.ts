// The `@citizenrun/cards/shell` entry: the drawings the app's shell draws on every route, the
// wordmark and the empty chair. Metro does not tree-shake the root entry, so the shell imports
// them from here and the card canvases load only with the pages that draw them. The root entry
// exports them too.
export { EmptyChairSvg } from './art/empty-chair.tsx';
export type { EmptyChairSvgProps } from './art/empty-chair.tsx';
export { MONOGRAM, WORDMARK, WordmarkSvg } from './brand/wordmark.ts';
export type { WordmarkSvgProps } from './brand/wordmark.ts';
