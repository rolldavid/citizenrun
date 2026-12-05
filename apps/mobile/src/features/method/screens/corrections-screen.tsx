import type { JSX } from 'react';

import type { CorrectionsViewModel } from '@/features/method/view-models/corrections.types';
import { useCorrectionsViewModel } from '@/features/method/view-models/use-corrections-view-model';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

/** A typed shell of SCR-corrections: the frame alone, until the screen is drawn. */
export function CorrectionsScreenView(_props: { vm: CorrectionsViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="longForm" testID="corrections.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function CorrectionsScreen(): JSX.Element {
  const vm = useCorrectionsViewModel();
  return <CorrectionsScreenView vm={vm} />;
}
