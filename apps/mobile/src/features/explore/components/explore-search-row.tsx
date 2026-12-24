import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { SearchField } from '@/ui/components/search-field';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTight } from '@/ui/shells/use-tight';
import { size, space } from '@/ui/tokens';

import type { ExploreReadyData } from '../view-models/explore.types';

import { ExploreChipRow } from './explore-chip-row';
import { ExploreFilters } from './explore-filters';
import { ExploreSort } from './explore-sort';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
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

type RowProps = { data: ExploreReadyData; field: ExploreFieldState };

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  paddingVertical: space.x2,
};
const FIELD: ViewStyle = { flex: 1, minWidth: 0 };

// The one control row of a desktop: 76 high around the search field.
const CONTROL_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingVertical: space.x3,
};
// The field and the chips give way together, the field down to its least; the buttons keep theirs.
const ROW_FIELD: ViewStyle = {
  flexGrow: 0,
  flexShrink: 1,
  flexBasis: size.explore.fieldMax,
  minWidth: size.explore.fieldMin,
};
const ROW_CHIPS: ViewStyle = {
  flexGrow: 1,
  flexShrink: 1,
  flexBasis: size.explore.fieldMin,
  minWidth: size.target * 2,
};
const ROW_BUTTON: ViewStyle = { flexShrink: 0 };

/** The search field of Explore, as every layout draws it. */
function ExploreSearchField({ data, field }: RowProps): JSX.Element {
  const { t } = useExploreT();
  const tight = useTight();
  const { breakpoint } = useBreakpoint();
  // Beside two buttons a phone's field has no room for the whole sentence, and a cut one says less.
  const short = tight || breakpoint === 'compact';
  const { search, visitor } = data;
  return (
    <SearchField
      key={field.fieldKey}
      label={t('explore:search.label')}
      placeholder={
        short
          ? t('explore:search.shortPlaceholder')
          : visitor === null
            ? t('explore:search.placeholder')
            : t('explore:search.visitorPlaceholder')
      }
      value={field.text}
      onChangeText={(text) => {
        field.onText(text);
        search.onQueryChange(text);
      }}
      busy={search.status === 'loading' || visitor?.zip.status === 'looking'}
      onFocusChange={search.onFocusChange}
      slashShortcut={field.slashShortcut}
      autoFocus={field.autoFocus}
      testID={EXPLORE_TEST_IDS.searchField}
    />
  );
}

/**
 * Row 1 on a phone and a tablet: the search field, then Sort and Filters as icon buttons. While
 * search is in use, Cancel stands in their place.
 */
export function ExploreSearchRow({ data, field }: RowProps): JSX.Element {
  const { t } = useExploreT();
  return (
    <View style={ROW}>
      <View style={FIELD}>
        <ExploreSearchField data={data} field={field} />
      </View>
      {data.search.active ? (
        <View>
          <Button
            variant="quiet"
            label={t('common:cancel')}
            onPress={field.onCancel}
            testID={EXPLORE_TEST_IDS.searchCancel}
          />
        </View>
      ) : (
        <>
          <ExploreSort data={data} form="icon" />
          <ExploreFilters data={data} form="icon" />
        </>
      )}
    </View>
  );
}

/** A desktop's one row of controls: the search field, the issues, Sort and Filters. */
export function ExploreControlRow({ data, field }: RowProps): JSX.Element {
  return (
    <View style={CONTROL_ROW}>
      <View style={ROW_FIELD}>
        <ExploreSearchField data={data} field={field} />
      </View>
      <View style={ROW_CHIPS}>
        <ExploreChipRow data={data} />
      </View>
      <View style={ROW_BUTTON}>
        <ExploreSort data={data} form="labeled" />
      </View>
      <View style={ROW_BUTTON}>
        <ExploreFilters data={data} form="labeled" />
      </View>
    </View>
  );
}
