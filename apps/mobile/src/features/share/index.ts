// How a page shares a thing. `openShare` and `useShare` open the one window the root layout holds;
// `ShareButton` is its icon, and `ShareRow` gives a row the icon, the long press and the name.
// The other names draw what somebody shared where people read it.
export { openShare, useShare } from './view-models/share-store';
export { ShareButton } from './components/share-button';
export type { ShareButtonProps } from './components/share-button';
export { SeatLine, useSeatOffered } from './components/seat-line';
export { endSeatLine, offerSeat } from './view-models/seat-line';
export { ShareRow } from './components/share-row';
export type { ShareRowProps } from './components/share-row';
export { SharedThingBox, usePostSquares, useSharedWords } from './components/shared-thing';
export type { SharedWords } from './components/shared-thing';
export type { ShareTarget } from './view-models/share-sheet.types';
