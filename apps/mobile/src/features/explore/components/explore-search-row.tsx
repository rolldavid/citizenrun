import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { SearchField } from '@/ui/components/search-field';
import { useTight } from '@/ui/shells/use-tight';
import { space } from '@/ui/tokens';

import type { ExploreReadyData, ExploreSearch } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { presentFilterButtonLabel } from './present-explore';
import { useExploreT } from './use-explore-t';

/** What the screen holds for its search field, whichever layout draws it. */
export type ExploreFieldState = {
  /** What is typed. It lives in the screen, outside the field, and goes nowhere else. */
  text: string;
  onText: (text: string) => void;
  /** A new key mounts the field again. */
  fieldKey: string;
  /** The field takes focus as it mounts. */
  autoFocus: boolean;
  /** Explore is the screen in front: `/` focuses the field. */
  slashShortcut: boolean;
  /** Empties the field, lets go of it and closes search. */
  onCancel: () => void;
};

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  paddingVertical: space.x2,
};
const FIELD: ViewStyle = { flex: 1, minWidth: 0 };

/** The search field of Explore, as both layouts draw it. */
export function ExploreSearchField({
  search,
  field,
}: {
  search: ExploreSearch;
  field: ExploreFieldState;
}): JSX.Element {
  const { t } = useExploreT();
  const tight = useTight();
  return (
    <SearchField
      key={field.fieldKey}
      label={t('explore:search.label')}
      placeholder={tight ? t('explore:search.shortPlaceholder') : t('explore:search.placeholder')}
      value={field.text}
      onChangeText={(text) => {
        field.onText(text);
        search.onQueryChange(text);
      }}
      busy={search.status === 'loading'}
      onFocusChange={search.onFocusChange}
      slashShortcut={field.slashShortcut}
      autoFocus={field.autoFocus}
      testID={EXPLORE_TEST_IDS.searchField}
    />
  );
}

/**
 * Row 1 on a phone and a tablet: the search field, then the filter button with the number of
 * filters in force. While search is in use, Cancel stands in the filter button's place.
 */
export function ExploreSearchRow({
  data,
  field,
}: {
  data: ExploreReadyData;
  field: ExploreFieldState;
}): JSX.Element {
  const { t } = useExploreT();
  const { search, activeFilterCount } = data;
  return (
    <View style={ROW}>
      <View style={FIELD}>
        <ExploreSearchField search={search} field={field} />
      </View>
      {search.active ? (
        <Button
          variant="quiet"
          label={t('common:cancel')}
          onPress={field.onCancel}
          testID={EXPLORE_TEST_IDS.searchCancel}
        />
      ) : (
        <IconButton
          icon="filter"
          variant="framed"
          label={presentFilterButtonLabel(activeFilterCount, t)}
          onPress={data.onOpenFilters}
          testID={EXPLORE_TEST_IDS.filterOpen}
          {...(activeFilterCount > 0 ? { badge: activeFilterCount } : {})}
        />
      )}
    </View>
  );
}
