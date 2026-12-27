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
import { firstResult, openResult } from './search-rows';
import { useExploreT } from './use-explore-t';

/** What the screen holds for its search field, whichever layout draws it. */
export type ExploreFieldState = {
  /** What is typed. It lives in the screen, outside the field, and goes nowhere else. */
  text: string;
  onText: (text: string) => void;
  /** Which kind of result is shown, 'all' for every one. */
  kind: string;
  onKind: (kind: string) => void;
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
      // A phone's keyboard has a search key in Enter's place, which only puts the keyboard away.
      {...(breakpoint === 'compact'
        ? {}
        : {
            onSubmit: () => {
              const first = firstResult(search, field.kind);
              if (first !== null) openResult(search, first);
            },
          })}
      slashShortcut={field.slashShortcut}
      autoFocus={field.autoFocus}
      testID={EXPLORE_TEST_IDS.searchField}
    />
  );
}

/**
 * The row of controls: the search field, then Sort and Filters. On a phone and a tablet the two are
 * icon buttons, and while search is in use Cancel stands in their place; a desktop has the issues
 * between them and the field. The field and the two buttons are the same elements at every width, so
 * a window that changes its width keeps the focus in the field, and the sheet of filters open.
 */
export function ExploreControls({ data, field }: RowProps): JSX.Element {
  const { t } = useExploreT();
  const expanded = useBreakpoint().breakpoint === 'expanded';
  const form = expanded ? 'labeled' : 'icon';
  const button = expanded ? ROW_BUTTON : null;
  return (
    <View style={expanded ? CONTROL_ROW : ROW}>
      <View style={expanded ? ROW_FIELD : FIELD}>
        <ExploreSearchField data={data} field={field} />
      </View>
      {expanded ? (
        <View style={ROW_CHIPS}>
          <ExploreChipRow data={data} />
        </View>
      ) : null}
      {data.search.active && !expanded ? (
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
          <View style={button}>
            <ExploreSort data={data} form={form} />
          </View>
          <View style={button}>
            <ExploreFilters data={data} form={form} />
          </View>
        </>
      )}
    </View>
  );
}
