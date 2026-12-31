import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { ThreadStamp } from '@/ui/components/message-bubble';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { useInboxT } from './inbox-t';
import type { NoteRow } from './seal-rows';

// A button stands at the start of its line; in a row of its own it is in the middle.
const WAY: ViewStyle = { flexDirection: 'row', justifyContent: 'center' };
const LOCKED: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x1,
  paddingTop: space.x3,
};

/** A quiet line between two messages, like the time over them, with a way on where it has one. */
export function SealedNote({ row }: { row: NoteRow }): JSX.Element {
  const { t } = useInboxT();
  if (row.hasLock) {
    return (
      <View style={LOCKED} testID="messages.encrypted">
        <Icon name="lock" size="small" tone="secondary" />
        <Text role="caption" tone="secondary">
          {row.text}
        </Text>
      </View>
    );
  }
  return (
    <View>
      <ThreadStamp text={row.text} align="center" testID="messages.note" />
      {row.compare === null ? null : (
        <View style={WAY}>
          <Button
            variant="quiet"
            size="sm"
            label={t('sealed:line.compare')}
            accessibilityLabel={row.compare.label}
            onPress={row.compare.onPress}
            testID="messages.note-compare"
          />
        </View>
      )}
    </View>
  );
}
