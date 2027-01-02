import type { RoomView } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useEffect } from 'react';

import { showToast } from '@/ui/components/toast';

import type { GroupPanel } from '../view-models/room.types';
import type { GroupByKeys } from '../view-models/use-group-view-model';

import { useGroupSheet } from './group-code';
import { useInboxT } from './inbox-t';

/**
 * The sheet of a group over its open chat, whose code comes once the page is quiet, or with the press. Where
 * it does not come the sheet closes and says so; the next press asks again.
 */
export function GroupLayer({
  room,
  panel,
  byKeys = null,
}: {
  room: RoomView;
  panel: GroupPanel;
  /** Null for a group that is not private. */
  byKeys?: GroupByKeys | null;
}): JSX.Element | null {
  const { t } = useInboxT();
  const { parts, failed, retry } = useGroupSheet(panel.open);
  const { onClose } = panel;
  const text = t('common:states.errorTitle');
  useEffect(() => {
    if (!failed) return;
    showToast({ kind: 'error', text });
    onClose();
    retry();
  }, [failed, retry, onClose, text]);
  return parts === null ? null : <parts.GroupInfo room={room} panel={panel} byKeys={byKeys} />;
}
