import { createContext } from 'react';

/** What a screen lays over the top of the C-List inside it. */
export type ListUnder = {
  /** How much of the list's top is covered: the list keeps that much free above its first item, and scrolls under it. */
  room: number;
  /** How much of that room is not covered now, because what lay there has slid away. Default 0. */
  away?: number;
  /** Where the list stands, at each move of it: the offset, and the most it can be. */
  onScroll: (offset: number, most: number) => void;
};

/** Null for a list that starts under what stands above it, as nearly every one does. */
export const ListUnderContext = createContext<ListUnder | null>(null);
