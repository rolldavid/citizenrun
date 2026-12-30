import { useRef, useState } from 'react';
import type { JSX } from 'react';
import type { ViewInstance } from 'react-native';

import type { ExploreReadyData } from '../view-models/explore.types';

import { useExplorePanel } from './explore-choices-loader';
import { ExploreControlButton } from './explore-control-button';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { presentSortOption, presentSortShort } from './present-explore';
import { useExploreT } from './use-explore-t';

/** Sort: the button that names the order in force, and the menu of orders it opens. */
export function ExploreSort({
  data,
  form,
}: {
  data: ExploreReadyData;
  form: 'labeled' | 'icon';
}): JSX.Element {
  const { t } = useExploreT();
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const close = (): void => {
    setOpen(false);
  };
  const parts = useExplorePanel(open, close);
  const { sort } = data.filters;
  return (
    <>
      <ExploreControlButton
        icon="sort"
        label={t('explore:sort.button', {
          order: presentSortOption(sort, data.viewerIssueIds.length > 0, t),
        })}
        form={form}
        open={open}
        chevron={true}
        word={presentSortShort(sort, t)}
        anchor={anchor}
        testID={EXPLORE_TEST_IDS.sortOpen}
        onPress={() => {
          setOpen(true);
        }}
      />
      {parts === null ? null : (
        <parts.SortMenu data={data} open={open} onClose={close} anchor={anchor} />
      )}
    </>
  );
}
