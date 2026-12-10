import type { JSX } from 'react';
import { View } from 'react-native';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { RecordSectionModel } from '../view-models/record-section.types';

/** A typed shell of the Record section inside a host screen; nothing for a null model. */
export function RecordSectionBlock({ model }: { model: RecordSectionModel }): JSX.Element | null {
  if (model === null) {
    return null;
  }
  return (
    <View testID="record.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </View>
  );
}

/** The pseudo-screen record-section: the section alone in a page-wide frame. */
export function RecordSectionScreenView(_props: { vm: RecordSectionModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="record.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}
