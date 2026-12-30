import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { ThreadStamp } from '@/ui/components/message-bubble';

import { useInboxT } from './inbox-t';
import type { NoteRow } from './seal-rows';

const NOTE: ViewStyle = { alignItems: 'center' };

/** A quiet line between two messages, like the time over them, with a way on where it has one. */
export function SealedNote({ row }: { row: NoteRow }): JSX.Element {
  const { t } = useInboxT();
  return (
    <View style={NOTE}>
      <ThreadStamp text={row.text} align="center" testID="messages.note" />
      {row.compare === null ? null : (
        <Button
          variant="quiet"
          size="sm"
          label={t('sealed:line.compare')}
          accessibilityLabel={row.compare.label}
          onPress={row.compare.onPress}
          testID="messages.note-compare"
        />
      )}
    </View>
  );
}
