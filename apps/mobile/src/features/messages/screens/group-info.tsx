import type { RoomView } from '@citizenrun/shared';
import type { JSX } from 'react';

import { GroupSheet } from '../components/group-sheet';
import type { GroupPanel } from '../view-models/room.types';
import { useGroupViewModel } from '../view-models/use-group-view-model';

/** The sheet of a group over its open chat. Its code comes with what draws the chat. */
export function GroupInfo({
  room,
  panel: { open, entry, onClose, onLeave },
}: {
  room: RoomView;
  panel: GroupPanel;
}): JSX.Element {
  return <GroupSheet vm={useGroupViewModel({ room, open, entry, onClose, onLeave })} />;
}
