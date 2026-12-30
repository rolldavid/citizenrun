import type { SharedItem } from '@citizenrun/shared';
import type { JSX } from 'react';

import { NewChatSheet } from '../components/new-chat-sheet';
import { useNewChatViewModel } from '../view-models/use-new-chat-view-model';

/** New chat over the list and the open chat. What draws it comes with the first press. */
export function NewChat(props: {
  open: boolean;
  sharing: SharedItem | null;
  onClose: () => void;
}): JSX.Element {
  return <NewChatSheet vm={useNewChatViewModel(props)} />;
}
