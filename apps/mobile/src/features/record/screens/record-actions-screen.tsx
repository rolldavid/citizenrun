import type { JSX } from 'react';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { RecordActionsViewModel } from '../view-models/record-actions.types';
import { useRecordActions } from '../view-models/use-record-actions';

/** A typed shell of SCR-c-slug-record-actions: the frame alone, until the screen is drawn. */
export function RecordActionsScreenView(_props: { vm: RecordActionsViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="record.actions-typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function RecordActionsScreen(props: { slug: string; issueId: string | null }): JSX.Element {
  const vm = useRecordActions(props);
  return <RecordActionsScreenView vm={vm} />;
}
