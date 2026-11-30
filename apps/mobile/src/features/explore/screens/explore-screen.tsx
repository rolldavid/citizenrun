import { useRef } from 'react';
import type { JSX, RefObject } from 'react';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { OfficeMapHandle } from '../map/office-map.types';
import type { ExploreViewModel } from '../view-models/explore.types';
import { useExploreViewModel } from '../view-models/use-explore-view-model';

export type ExploreScreenProps = { view: 'map' | null };

/** SCR-explore: every state of the screen, drawn from its view-model. */
export function ExploreScreenView(props: {
  vm: ExploreViewModel;
  mapRef?: RefObject<OfficeMapHandle | null>;
}): JSX.Element {
  return (
    <Screen testID="explore.screen">
      <Skeleton shape="row" />
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </Screen>
  );
}

/** SCR-explore: the route's screen. */
export function ExploreScreen({ view }: ExploreScreenProps): JSX.Element {
  const mapRef = useRef<OfficeMapHandle | null>(null);
  const vm = useExploreViewModel({ view, mapRef });
  return <ExploreScreenView vm={vm} mapRef={mapRef} />;
}
