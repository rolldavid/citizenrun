import { useRef } from 'react';
import type { JSX } from 'react';
import type { ViewInstance } from 'react-native';

import type { ExploreReadyData } from '../view-models/explore.types';

import { useExplorePanel } from './explore-choices-loader';
import { ExploreControlButton } from './explore-control-button';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { presentFilterButtonLabel } from './present-explore';
import { useExploreT } from './use-explore-t';

/** Filters: the button, with the number of filters in force, and the panel it opens. */
export function ExploreFilters({
  data,
  form,
}: {
  data: ExploreReadyData;
  form: 'labeled' | 'icon';
}): JSX.Element {
  const { t } = useExploreT();
  const anchor = useRef<ViewInstance>(null);
  const { filtersOpen, activeFilterCount } = data;
  const parts = useExplorePanel(filtersOpen, data.onCloseFilters);
  return (
    <>
      <ExploreControlButton
        icon="filter"
        label={presentFilterButtonLabel(activeFilterCount, t)}
        form={form}
        open={filtersOpen}
        badge={activeFilterCount}
        anchor={anchor}
        testID={EXPLORE_TEST_IDS.filterOpen}
        onPress={data.onOpenFilters}
      />
      {parts === null ? null : <parts.FiltersPanel data={data} anchor={anchor} />}
    </>
  );
}
