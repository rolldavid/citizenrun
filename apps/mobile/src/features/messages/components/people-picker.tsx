import type { JSX, ReactElement } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { UserEntry } from '@/lib/view-models/common.types';
import { Avatar } from '@/ui/components/avatar';
import { Checkbox } from '@/ui/components/checkbox';
import { WordSpace } from '@/ui/components/fact-row';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { ROW_ROOM } from '@/ui/components/row-room';
import { SearchField } from '@/ui/components/search-field';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { ChosenPeople, PeopleSearch } from '../view-models/new-chat.types';

import { useInboxT } from './inbox-t';
import { presentPickerRow } from './present-picker-row';

/** The rows that stand in for the accounts a search is looking for. */
const WAITING = [0, 1, 2] as const;

/** A handle as it is written. */
const AT = '@';

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// The accounts scroll under the field. Each stands on the sheet's own surface, with no card of its
// own and no line between two.
const ACCOUNTS: ViewStyle = {
  ...FILL,
  ...ROW_ROOM.area,
  marginTop: space.x3 + ROW_ROOM.area.marginVertical,
};
const ROWS: ViewStyle = { ...ROW_ROOM.content, paddingBottom: space.x4 };
// The handle takes the room the name leaves, and is cut short before the name is.
const HANDLE: ViewStyle = { flex: 1, minWidth: 0 };
// A row to choose is as high as a row to press: the checkbox keeps a step of room over and under it.
const CHOICE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin - space.x2 * 2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * One account, drawn as a person's row is: a round avatar, the name with the handle after it, or the
 * handle alone for an account with no name.
 */
function PersonPick({
  entry,
  onPick,
}: {
  entry: UserEntry;
  onPick: (userId: string) => void;
}): JSX.Element {
  const row = presentPickerRow(entry);
  const written = AT + row.handle;
  return (
    // The row's name says the handle too, as it is printed after the name.
    <RowNameContext.Provider value={row.name === null ? written : `${row.name}. ${written}`}>
      <ListRow
        size="regular"
        leading={
          // The name is printed beside it.
          <Avatar
            size="sm"
            image={row.image}
            name={row.name}
            handle={row.handle}
            decorative
            ground="tint"
          />
        }
        title={row.name ?? written}
        {...(row.name === null
          ? {}
          : {
              titleSuffix: (
                <View style={HANDLE}>
                  <WordSpace />
                  <Text role="meta" tone="secondary" numberOfLines={1}>
                    {written}
                  </Text>
                </View>
              ),
            })}
        onPress={() => {
          onPick(row.userId);
        }}
        testID={row.testID}
      />
    </RowNameContext.Provider>
  );
}

/** The same account to choose or leave out, with its box at the end. */
function PersonChoice({ entry, chosen }: { entry: UserEntry; chosen: ChosenPeople }): JSX.Element {
  const row = presentPickerRow(entry);
  const written = AT + row.handle;
  const isChosen = chosen.entries.some(({ user }) => user.id === row.userId);
  return (
    <Checkbox
      checked={isChosen}
      position="end"
      disabled={chosen.isFull && !isChosen}
      labelText={row.name === null ? written : `${row.name}. ${written}`}
      label={
        // The checkbox says the row's words; the row under it takes the press.
        <View
          style={CHOICE}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <Avatar
            size="sm"
            image={row.image}
            name={row.name}
            handle={row.handle}
            decorative
            ground="tint"
          />
          <View style={WORDS}>
            <Text role="label" numberOfLines={1}>
              {row.name ?? written}
            </Text>
            {row.name === null ? null : (
              <Text role="caption" tone="secondary" numberOfLines={1}>
                {written}
              </Text>
            )}
          </View>
        </View>
      }
      onChange={() => {
        chosen.onToggle(row.userId);
      }}
      testID={row.testID}
    />
  );
}

/**
 * Finds people: a search field, then who was written to lately, or the accounts the search found. A
 * press picks one, or with `chosen` chooses several. What is typed goes to the view-model alone.
 */
export function PeoplePicker({
  people,
  ...way
}: { people: PeopleSearch } & (
  { onPick: (userId: string) => void } | { chosen: ChosenPeople }
)): JSX.Element {
  const { t } = useInboxT();
  const rowsOf = (entries: readonly UserEntry[]): ReactElement[] =>
    entries.map((entry) =>
      'chosen' in way ? (
        <PersonChoice key={entry.user.id} entry={entry} chosen={way.chosen} />
      ) : (
        <PersonPick key={entry.user.id} entry={entry} onPick={way.onPick} />
      ),
    );
  const accounts = (): ReactElement | ReactElement[] => {
    switch (people.status) {
      case 'idle':
        return rowsOf(people.recent);
      case 'ready':
        return rowsOf(people.results);
      case 'loading':
        return WAITING.map((row) => <Skeleton key={row} shape="row" />);
      case 'empty':
        return (
          <Text role="caption" tone="secondary" testID="messages.picker-none">
            {t('messages:picker.none')}
          </Text>
        );
    }
  };
  return (
    <View style={FILL}>
      <SearchField
        label={t('messages:picker.search')}
        placeholder={t('messages:picker.search')}
        value={people.text}
        onChangeText={people.onQueryChange}
        busy={people.status === 'loading'}
        testID="messages.picker-search"
      />
      <ScrollView
        style={ACCOUNTS}
        contentContainerStyle={ROWS}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {accounts()}
      </ScrollView>
    </View>
  );
}
