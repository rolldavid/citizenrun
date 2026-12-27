import { useState } from 'react';

import type { ExploreMapSheet } from '../view-models/explore.types';

export type LeavingSheet = {
  /** The sheet to draw: the chosen place's, or the last one's while it slides away. */
  drawn: ExploreMapSheet | null;
  leaving: boolean;
  onLeft: () => void;
};

/**
 * The sheet of a place outlives the choice by its slide: the place is let go at the press, so that the
 * map moves with the sheet. `slides` is false where the place is a panel, which goes at once.
 */
export function useLeavingSheet(sheet: ExploreMapSheet | null, slides: boolean): LeavingSheet {
  const [last, setLast] = useState(slides ? sheet : null);
  const kept = slides ? (sheet ?? last) : null;
  if (kept !== last) setLast(kept);
  return {
    drawn: sheet ?? kept,
    leaving: sheet === null && kept !== null,
    onLeft: () => {
      setLast(null);
    },
  };
}
