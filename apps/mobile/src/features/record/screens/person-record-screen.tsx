import type { JSX } from 'react';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { PersonRecordViewModel } from '../view-models/person-record.types';
import { usePersonRecordViewModel } from '../view-models/use-person-record-view-model';

/** A typed shell of SCR-c-slug-record: the frame alone, until the screen is drawn. */
export function PersonRecordScreenView(_props: { vm: PersonRecordViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="record.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function PersonRecordScreen(props: { slug: string }): JSX.Element {
  const vm = usePersonRecordViewModel(props);
  return <PersonRecordScreenView vm={vm} />;
}
