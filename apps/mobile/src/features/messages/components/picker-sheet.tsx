import { useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Avatar } from '@/ui/components/avatar';
import { WordSpace } from '@/ui/components/fact-row';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { ROW_ROOM } from '@/ui/components/row-room';
import { SearchField } from '@/ui/components/search-field';
import { Sheet } from '@/ui/components/sheet';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { size, space } from '@/ui/tokens';

import type { InboxReady } from '../view-models/inbox.types';

import { useInboxT } from './inbox-t';
import { presentPickerRow } from './present-picker-row';
import type { PickerRow } from './present-picker-row';

const FULL = ['full'] as const;
/** The rows that stand in for the accounts a search is looking for. */
const WAITING = [0, 1, 2] as const;

/** A handle as it is written. */
const AT = '@';

// A sheet fills its frame, so the accounts take what the field leaves and scroll in it. A dialog
// has no height of its own: the accounts keep six rows' room, so it does not change size as the
// search goes, and give way in a short window.
const SHEET_BODY: ViewStyle = { flex: 1, minHeight: 0 };
const DIALOG_BODY: ViewStyle = { height: size.listRowMin * 6, flexShrink: 1, minHeight: 0 };
// The accounts scroll under the field. Each stands on the sheet's own surface, with no card of its
// own and no line between two.
const ACCOUNTS: ViewStyle = {
  flex: 1,
  minHeight: 0,
  ...ROW_ROOM.area,
  marginTop: space.x3 + ROW_ROOM.area.marginVertical,
};
const ROWS: ViewStyle = { ...ROW_ROOM.content, paddingBottom: space.x4 };
// The handle takes the room the name leaves, and is cut short before the name is.
const HANDLE: ViewStyle = { flex: 1, minWidth: 0 };

/**
 * One account of the picker, drawn as a person's row is: a round avatar, the name with the handle
 * after it, or the handle alone for an account with no name. It is no link: a press picks the
 * account, and what opens then is decided by a lookup.
 */
function PickerAccount({
  row,
  onPick,
}: {
  row: PickerRow;
  onPick: (userId: string) => void;
}): JSX.Element {
  const written = AT + row.handle;
  return (
    // The row's name says the handle too, as it is printed after the name.
    <RowNameContext.Provider value={row.name === null ? written : `${row.name}. ${written}`}>
      <ListRow
        size="regular"
        // The name is printed beside it.
        leading={
          <Avatar
            size="sm"
            image={row.image}
            name={row.name}
            handle={row.handle}
            decorative={true}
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

/**
 * The recipient picker of "New message" and of "Send in a message": a full sheet on a phone and a
 * small dialog on a wider screen. A search field, then the people written to lately, or the
 * accounts the search found. What is typed stays in the field and goes to the view-model alone.
 */
export function PickerSheet({ picker }: { picker: InboxReady['picker'] }): JSX.Element {
  const { t } = useInboxT();
  const isSheet = useKeptForm(picker.open);
  // A picker that is open as its list is drawn anew has the text that was typed in it.
  const [text, setText] = useState(picker.open ? (picker.text ?? '') : '');
  const [wasOpen, setWasOpen] = useState(picker.open);
  // The title the picker opened with stays while it leaves.
  const [sharing, setSharing] = useState(picker.sharing !== null);
  if (picker.open !== wasOpen) {
    setWasOpen(picker.open);
    // A picker opened again starts with an empty field.
    if (!picker.open) {
      setText('');
    }
  }
  if (picker.open && sharing !== (picker.sharing !== null)) {
    setSharing(picker.sharing !== null);
  }

  const rowsOf = (entries: InboxReady['picker']['recent']): JSX.Element | null =>
    entries.length === 0 ? null : (
      <>
        {entries.map((entry) => (
          <PickerAccount key={entry.user.id} row={presentPickerRow(entry)} onPick={picker.onPick} />
        ))}
      </>
    );

  const accounts = (): JSX.Element | null => {
    switch (picker.status) {
      case 'idle':
        return rowsOf(picker.recent);
      case 'ready':
        return rowsOf(picker.results);
      case 'loading':
        return (
          <>
            {WAITING.map((row) => (
              <Skeleton key={row} shape="row" />
            ))}
          </>
        );
      case 'empty':
        return (
          <Text role="caption" tone="secondary" testID="messages.picker-none">
            {t('messages:picker.none')}
          </Text>
        );
    }
  };
  return (
    <Sheet
      open={picker.open}
      onClose={picker.onClose}
      detents={FULL}
      title={sharing ? t('messages:share.title') : t('messages:new')}
      testID="messages.picker"
    >
      <View style={isSheet ? SHEET_BODY : DIALOG_BODY}>
        <SearchField
          label={t('messages:picker.search')}
          placeholder={t('messages:picker.search')}
          value={text}
          onChangeText={(next) => {
            setText(next);
            picker.onQueryChange(next);
          }}
          busy={picker.status === 'loading'}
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
    </Sheet>
  );
}
