import type { JSX } from 'react';

import type { ItemFocus } from '@/features/record';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { PersonFundingViewModel } from '../view-models/person-funding.types';
import { usePersonFundingViewModel } from '../view-models/use-person-funding-view-model';

/** A typed shell of SCR-c-slug-funding: the frame alone, until the screen is drawn. */
export function PersonFundingScreenView(_props: { vm: PersonFundingViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="funding.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function PersonFundingScreen(props: {
  slug: string;
  focus: ItemFocus;
  cycle: number | null;
}): JSX.Element {
  const vm = usePersonFundingViewModel(props);
  return <PersonFundingScreenView vm={vm} />;
}
