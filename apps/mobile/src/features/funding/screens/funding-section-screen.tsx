import type { JSX } from 'react';
import { View } from 'react-native';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { FundingSectionModel } from '../view-models/funding-section.types';

/** A typed shell of the Funding section inside a host screen; nothing for a null model. */
export function FundingSectionBlock({ model }: { model: FundingSectionModel }): JSX.Element | null {
  if (model === null) {
    return null;
  }
  return (
    <View testID="funding.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </View>
  );
}

/** The pseudo-screen funding-section: the section alone in a page-wide frame. */
export function FundingSectionScreenView(_props: { vm: FundingSectionModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="funding.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}
