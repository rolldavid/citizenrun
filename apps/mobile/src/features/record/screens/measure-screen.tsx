import type { JSX } from 'react';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { MeasureViewModel } from '../view-models/measure.types';
import type { ItemFocus } from '../view-models/shared.types';
import { useMeasureViewModel } from '../view-models/use-measure-view-model';

/** A typed shell of SCR-measures-slug: the frame alone, until the screen is drawn. */
export function MeasureScreenView(_props: { vm: MeasureViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="record.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function MeasureScreen(props: { slug: string; focus: ItemFocus }): JSX.Element {
  const vm = useMeasureViewModel(props);
  return <MeasureScreenView vm={vm} />;
}
