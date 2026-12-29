import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type { ChatAttachment } from '../view-models/room.types';

import { fileSizeText } from './file-size';
import { useInboxT } from './inbox-t';

const CARD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.listRowMin,
  padding: space.x3,
  borderWidth: rule.hairline,
  borderRadius: radius.control,
};
const SIGN: ViewStyle = {
  width: size.avatar.md,
  height: size.avatar.md,
  borderRadius: radius.tile,
  alignItems: 'center',
  justifyContent: 'center',
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const BETWEEN = ' · ';

/** A file or a video in a room: what it is and how large. A press opens it. */
export function RoomAttachment({
  attachment,
  onOpen,
}: {
  attachment: ChatAttachment;
  /** Null while it is on its way. */
  onOpen: ((attachment: ChatAttachment) => void) | null;
}): JSX.Element {
  const theme = useTheme();
  const { t, locale } = useInboxT();
  const { kind, name, sizeBytes } = attachment;
  const what = kind === 'video' ? t('messages:attachment.video') : t('messages:attachment.file');
  const bytes = fileSizeText(sizeBytes, locale, t);
  const detail = name === null ? bytes : [what, bytes].join(BETWEEN);
  return (
    <Pressable
      role="button"
      label={t('messages:room.open', { name: name ?? what })}
      disabled={onOpen === null}
      radius={radius.control}
      within={true}
      testID="messages.file"
      {...(onOpen === null
        ? {}
        : {
            onPress: () => {
              onOpen(attachment);
            },
          })}
    >
      <View
        style={[CARD, { backgroundColor: theme.color.surface, borderColor: theme.color.ruleSoft }]}
      >
        <View style={[SIGN, { backgroundColor: theme.color.tintBlue }]}>
          <Icon name={kind === 'video' ? 'play' : 'doc'} tone="onTintBlue" />
        </View>
        <View style={WORDS}>
          <Text role="label" numberOfLines={2}>
            {name ?? what}
          </Text>
          <Text role="caption" tone="secondary" tabular={true} numberOfLines={1}>
            {detail}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}
