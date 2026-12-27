import type { JSX } from 'react';

import { ShareSheet } from '../components/share-sheet';
import type { ShareOpening } from '../view-models/share-store';
import { useShareSheet } from '../view-models/use-share-sheet';
import type { ShareNews } from '../view-models/use-share-sheet';

export type ShareWindowProps = {
  opening: ShareOpening;
  open: boolean;
  onNews: (news: ShareNews) => void;
};

/** The share window with its view-model. The host loads it, with the cards, on the first press. */
export function ShareWindow({ opening, open, onNews }: ShareWindowProps): JSX.Element {
  return <ShareSheet vm={useShareSheet(opening, open, onNews)} />;
}
