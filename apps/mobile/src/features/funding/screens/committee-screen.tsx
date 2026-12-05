import type { JSX } from 'react';

import type { ItemFocus } from '@/features/record';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { CommitteeViewModel } from '../view-models/committee.types';
import { useCommitteeViewModel } from '../view-models/use-committee-view-model';

/** A typed shell of SCR-committees-id: the frame alone, until the screen is drawn. */
export function CommitteeScreenView(_props: { vm: CommitteeViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="funding.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function CommitteeScreen(props: { fecId: string; focus: ItemFocus }): JSX.Element {
  const vm = useCommitteeViewModel(props);
  return <CommitteeScreenView vm={vm} />;
}
