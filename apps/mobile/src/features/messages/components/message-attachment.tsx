import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type {
  AttachmentAccess,
  ChatAttachment,
  LocalAttachment,
} from '../view-models/thread.types';

import { useInboxT } from './inbox-t';
import { fileDetail, fileName } from './present-attachment';
import { VideoClip } from './video-clip';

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
const UNDER: ViewStyle = { gap: space.x1 };

/** A file in a message: its name, what it is and how large. A press saves it; nothing opens here. */
function FileCard({
  file,
  hasNote,
  onSave,
}: {
  file: ChatAttachment;
  /** Says what was checked of it: nothing, where nobody could. */
  hasNote: boolean;
  /** Null while it is on its way: the device that sends it holds it already. */
  onSave: AttachmentAccess['onSaveFile'] | null;
}): JSX.Element {
  const theme = useTheme();
  const { t, locale } = useInboxT();
  const [saving, setSaving] = useState(false);
  const name = fileName(file, t);
  const under = saving ? t('messages:attachment.saving') : fileDetail(file, locale, t);
  const card = (
    <View
      style={[CARD, { backgroundColor: theme.color.surface, borderColor: theme.color.ruleSoft }]}
    >
      <View style={[SIGN, { backgroundColor: theme.color.tintBlue }]}>
        <Icon name="doc" tone="onTintBlue" />
      </View>
      <View style={WORDS}>
        <Text role="label" numberOfLines={2}>
          {name}
        </Text>
        <WordSpace />
        <Text role="caption" tone="secondary" tabular={true} numberOfLines={1}>
          {under}
        </Text>
      </View>
    </View>
  );
  if (onSave === null) return <View testID="messages.file">{card}</View>;
  const button = (
    <Pressable
      role="button"
      label={`${t('messages:attachment.save', { name })}, ${under}`}
      state={{ busy: saving }}
      radius={radius.control}
      within={true}
      testID="messages.file"
      onPress={() => {
        setSaving(true);
        void onSave(file).finally(() => {
          setSaving(false);
        });
      }}
    >
      {card}
    </Pressable>
  );
  if (!hasNote) return button;
  return (
    <View style={UNDER}>
      {button}
      <Text role="caption" tone="secondary" testID="messages.file-note">
        {t('messages:attachment.fileNote')}
      </Text>
    </View>
  );
}

/** The file or the video of a message, the same between two people and in a room. */
export function MessageAttachment({
  messageKey,
  attachment,
  local,
  isOwn,
  isSent,
  name,
  access,
}: {
  messageKey: string;
  attachment: ChatAttachment;
  local: LocalAttachment | null;
  isOwn: boolean;
  isSent: boolean;
  name: string;
  access: AttachmentAccess;
}): JSX.Element {
  if (attachment.kind === 'file') {
    return (
      <FileCard
        key={messageKey}
        file={attachment}
        hasNote={!isOwn && access.isPrivate?.(attachment.id) !== true}
        onSave={isSent ? access.onSaveFile : null}
      />
    );
  }
  return (
    <VideoClip
      // A cell that is used for another message begins anew.
      key={messageKey}
      clipKey={messageKey}
      attachment={attachment}
      local={local}
      posterUrl={local?.still?.uri ?? access.links[`${attachment.id}:poster`] ?? null}
      name={name}
      onAskVideo={access.onAskVideo}
      onBrokenPoster={() => {
        access.onBrokenLink({ attachmentId: attachment.id, variant: 'poster' });
      }}
    />
  );
}
