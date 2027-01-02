import type { RoomView } from '@citizenrun/shared';
import type { JSX } from 'react';

import { GroupSheet } from '../components/group-sheet';
import type { GroupPanel } from '../view-models/room.types';
import { useGroupViewModel } from '../view-models/use-group-view-model';
import type { GroupByKeys } from '../view-models/use-group-view-model';

/** The sheet of a group over its open chat. Its code comes with what draws the chat. */
export function GroupInfo({
  room,
  panel: { open, entry, onClose, onLeave, onAnswer, onReport },
  byKeys = null,
}: {
  room: RoomView;
  panel: GroupPanel;
  /** Null for a group that is not private. */
  byKeys?: GroupByKeys | null;
}): JSX.Element {
  const vm = useGroupViewModel({
    room,
    open,
    entry,
    onClose,
    onLeave,
    onAnswer,
    onReport,
    byKeys,
  });
  return <GroupSheet vm={vm} />;
}
