import type { JSX } from 'react';

import type { HowWeCountViewModel } from '@/features/method/view-models/how-we-count.types';
import { useHowWeCountViewModel } from '@/features/method/view-models/use-how-we-count-view-model';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

/** A typed shell of SCR-how-we-count: the frame alone, until the screen is drawn. */
export function HowWeCountScreenView(_props: { vm: HowWeCountViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="longForm" testID="method.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function HowWeCountScreen(): JSX.Element {
  const vm = useHowWeCountViewModel();
  return <HowWeCountScreenView vm={vm} />;
}
